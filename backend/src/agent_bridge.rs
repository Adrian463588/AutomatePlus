use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    path::Path,
    time::{Duration, Instant},
};

const REQUEST_LIMIT: usize = 64 * 1024;
const RESPONSE_LIMIT: usize = 512 * 1024;
const SOCKET_TIMEOUT: Duration = Duration::from_millis(250);

#[derive(Default)]
pub struct AgentBridge {
    listener: Option<TcpListener>,
    token: String,
    active: Option<TcpStream>,
}

impl AgentBridge {
    pub fn dispatch(
        &mut self,
        method: &str,
        payload: &Value,
        root: &Path,
    ) -> Result<Value, String> {
        if method != "agent.open"
            && payload.get("grantToken").is_some()
            && payload["grantToken"].as_str() != Some(self.token.as_str())
        {
            return Err("This request belongs to a different agent grant.".to_owned());
        }
        match method {
            "agent.open" => self.open(payload, root),
            "agent.poll" => self.poll(),
            "agent.finish" => {
                let response = if payload.get("grantToken").is_some() {
                    payload.get("response").ok_or("Missing agent response.")?
                } else {
                    payload
                };
                self.finish(response)
            }
            "agent.connected" => Ok(json!(self.connected())),
            "agent.close" => {
                *self = Self::default();
                Ok(Value::Null)
            }
            _ => Err("Unknown agent operation.".into()),
        }
    }

    fn open(&mut self, payload: &Value, root: &Path) -> Result<Value, String> {
        let token = payload["token"]
            .as_str()
            .filter(|token| token.len() == 64 && token.bytes().all(|byte| byte.is_ascii_hexdigit()))
            .ok_or("Invalid agent access token.")?;
        let script = root
            .join("scripts")
            .join("mcp-server.mjs")
            .canonicalize()
            .map_err(|_| "The MCP entrypoint is missing from this installation.".to_owned())?;
        let canonical_root = root.canonicalize().map_err(|error| error.to_string())?;
        if !script.starts_with(canonical_root) || !script.is_file() {
            return Err("The MCP entrypoint must be inside this installation.".to_owned());
        }
        let script = script
            .to_str()
            .ok_or("The MCP entrypoint path is not valid Unicode.")?;
        // Windows canonical paths may carry a namespace prefix that Node's CLI rejects.
        let entrypoint = script
            .strip_prefix(r"\\?\")
            .filter(|path| path.as_bytes().get(1) == Some(&b':'))
            .unwrap_or(script);
        let listener =
            TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|error| error.to_string())?;
        listener
            .set_nonblocking(true)
            .map_err(|error| error.to_string())?;
        let address = listener.local_addr().map_err(|error| error.to_string())?;
        *self = Self {
            listener: Some(listener),
            token: token.to_owned(),
            active: None,
        };
        Ok(json!({ "port": address.port(), "entrypoint": entrypoint }))
    }

    fn poll(&mut self) -> Result<Value, String> {
        if self.active.is_some() {
            return Ok(Value::Null);
        }
        let listener = self.listener.as_ref().ok_or("Agent access is disabled.")?;
        let mut stream = match listener.accept() {
            Ok((stream, _)) => stream,
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => return Ok(Value::Null),
            Err(error) => return Err(error.to_string()),
        };
        stream
            .set_write_timeout(Some(SOCKET_TIMEOUT))
            .map_err(|error| error.to_string())?;
        let envelope = match read_frame(&mut stream) {
            Ok(envelope) => envelope,
            Err(_) => return Ok(Value::Null),
        };
        if envelope["token"].as_str() != Some(&self.token) {
            let _ = write_frame(
                &mut stream,
                &json!({ "status": "blocked", "reason": "Agent access denied." }),
            );
            return Ok(Value::Null);
        }
        let Some(request) = envelope["request"].as_object() else {
            return Ok(Value::Null);
        };
        self.active = Some(stream);
        Ok(Value::Object(request.clone()))
    }

    fn finish(&mut self, response: &Value) -> Result<Value, String> {
        let mut stream = self.active.take().ok_or("No agent call is active.")?;
        write_frame(&mut stream, response).map_err(|error| error.to_string())?;
        Ok(Value::Null)
    }

    fn connected(&self) -> bool {
        let Some(stream) = &self.active else {
            return false;
        };
        if stream.set_nonblocking(true).is_err() {
            return false;
        }
        let mut byte = [0];
        let connected = matches!(stream.peek(&mut byte), Err(error) if error.kind() == std::io::ErrorKind::WouldBlock);
        stream.set_nonblocking(false).is_ok() && connected
    }
}

fn read_frame(stream: &mut TcpStream) -> Result<Value, String> {
    let deadline = Instant::now() + SOCKET_TIMEOUT;
    let mut frame = Vec::new();
    let mut buffer = [0_u8; 4096];
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err("Agent request timed out.".into());
        }
        stream
            .set_read_timeout(Some(remaining))
            .map_err(|error| error.to_string())?;
        let size = stream
            .read(&mut buffer)
            .map_err(|error| error.to_string())?;
        if size == 0 {
            return Err("Incomplete agent request.".into());
        }
        let newline = buffer[..size].iter().position(|byte| *byte == b'\n');
        let end = newline.unwrap_or(size);
        if frame.len() + end > REQUEST_LIMIT {
            return Err("Agent request too large.".into());
        }
        frame.extend_from_slice(&buffer[..end]);
        if newline.is_some() {
            return serde_json::from_slice(&frame).map_err(|error| error.to_string());
        }
    }
}

fn write_frame(stream: &mut TcpStream, response: &Value) -> std::io::Result<()> {
    let mut frame = serde_json::to_vec(response)?;
    if frame.len() > RESPONSE_LIMIT {
        frame =
            br#"{"status":"blocked","reason":"Agent response exceeds the size limit."}"#.to_vec();
    }
    frame.push(b'\n');
    stream.write_all(&frame)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};

    #[test]
    fn delayed_lifecycle_request_cannot_close_replacement_grant() {
        let mut bridge = AgentBridge {
            token: "12".repeat(32),
            ..AgentBridge::default()
        };
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        for method in [
            "agent.close",
            "agent.finish",
            "agent.poll",
            "agent.connected",
        ] {
            assert!(bridge
                .dispatch(method, &json!({"grantToken": "34".repeat(32)}), root)
                .is_err());
        }
        assert_eq!(bridge.token, "12".repeat(32));
        assert!(bridge
            .dispatch("agent.close", &json!({"grantToken": "12".repeat(32)}), root)
            .is_ok());
        assert!(bridge.token.is_empty());
    }

    #[test]
    fn brokers_only_authenticated_loopback_requests() {
        let workspace = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("workspace");
        let token = "ab".repeat(32);
        let mut bridge = AgentBridge::default();
        let config = bridge
            .open(&json!({ "token": token }), workspace)
            .expect("open");
        let script = config["entrypoint"].as_str().expect("entrypoint");
        assert!(!script.starts_with(r"\\?\"));
        assert!(Path::new(script).is_file());
        let port = config["port"].as_u64().expect("port") as u16;
        let connect = || {
            let stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).expect("connect");
            stream
                .set_read_timeout(Some(Duration::from_secs(1)))
                .expect("read timeout");
            stream
        };
        let mut denied = connect();
        write_frame(
            &mut denied,
            &json!({ "token": "wrong", "request": { "name": "test" } }),
        )
        .expect("denied request");
        assert!(bridge.poll().expect("reject token").is_null());
        let mut response = String::new();
        BufReader::new(denied)
            .read_line(&mut response)
            .expect("denial");
        assert_eq!(
            serde_json::from_str::<Value>(&response).expect("JSON")["status"],
            "blocked"
        );

        let mut allowed = connect();
        let request = json!({ "name": "generate_runnable_test_script", "arguments": {} });
        write_frame(&mut allowed, &json!({ "token": token, "request": request }))
            .expect("allowed request");
        assert_eq!(bridge.poll().expect("read request"), request);
        assert!(bridge.connected());
        bridge
            .finish(&json!({ "status": "generated" }))
            .expect("finish");
        response.clear();
        BufReader::new(allowed)
            .read_line(&mut response)
            .expect("response");
        assert_eq!(
            serde_json::from_str::<Value>(&response).expect("JSON")["status"],
            "generated"
        );
        assert!(!bridge.connected());
    }
}
