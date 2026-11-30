use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender, TryRecvError},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const MAX_WORKER_LINE: u64 = 128 * 1024;
const MAX_EVENTS: usize = 64;

#[derive(Default)]
pub struct Workbench {
    current: Mutex<Option<Operation>>,
}

struct Operation {
    id: String,
    session_id: String,
    child: Child,
    #[cfg(windows)]
    job: Option<std::os::windows::io::OwnedHandle>,
    #[cfg(windows)]
    stop_watchdog: Option<Sender<()>>,
    rx: Receiver<Value>,
    path: PathBuf,
    created: Instant,
    completed_after: Option<Duration>,
    timeout: Duration,
    state: OperationState,
    result: Option<Value>,
    stopping: bool,
    cancelled: bool,
    timed_out: Arc<AtomicBool>,
}

#[derive(Clone, Copy, PartialEq)]
enum OperationState {
    Preparing,
    Running,
    Complete,
}

impl Workbench {
    pub fn worker_path() -> Option<PathBuf> {
        let executable = std::env::current_exe().ok()?;
        let directory = executable.parent()?;
        let resource = directory.join("resources").join("sidecar");
        let worker = resource.join("workbench.cjs").canonicalize().ok()?;
        let resource = resource.canonicalize().ok()?;
        let dependencies = [
            "@playwright/test/cli.js",
            "playwright/package.json",
            "playwright-core/package.json",
        ];
        if worker.starts_with(&resource)
            && worker.is_file()
            && dependencies.iter().all(|path| {
                resource
                    .join("node_modules")
                    .join(path)
                    .canonicalize()
                    .is_ok_and(|file| file.starts_with(&resource) && file.is_file())
            })
        {
            Some(worker)
        } else {
            None
        }
    }

    pub fn ready(workspace: &Path, kind: &str) -> bool {
        Self::worker_path().is_some()
            && crate::preflight::verified_workbench_pack(workspace, "nodejs").is_some()
            && crate::preflight::verified_workbench_pack(workspace, tool_pack(kind)).is_some()
    }

    pub fn dispatch(
        &self,
        workspace: &Path,
        method: &str,
        payload: &Value,
    ) -> Result<Value, String> {
        let mut state = self.current.lock().map_err(|error| error.to_string())?;
        match method {
            "workbench.start" => {
                if let Some(run) = state
                    .as_mut()
                    .filter(|run| run.state != OperationState::Complete)
                {
                    if run
                        .child
                        .try_wait()
                        .map_err(|error| error.to_string())?
                        .is_some()
                    {
                        for _ in 0..10 {
                            run.poll()?;
                            if run.state == OperationState::Complete {
                                break;
                            }
                        }
                    }
                    if run.state != OperationState::Complete {
                        return Err(
                            "A native workbench operation is already active or finishing cleanup."
                                .to_owned(),
                        );
                    }
                }
                let run = Operation::start(workspace, payload)?;
                let summary = run.snapshot(Vec::new());
                *state = Some(run);
                Ok(summary)
            }
            _ => {
                let run = state
                    .as_mut()
                    .filter(|run| payload["runId"].as_str() == Some(run.id.as_str()))
                    .ok_or("Unknown native workbench run.")?;
                match method {
                    "workbench.status" => run.poll(),
                    "workbench.stop" => {
                        if !run.stopping && run.state != OperationState::Complete {
                            run.send("stop")?;
                            run.stopping = true;
                        }
                        Ok(json!({ "runId": run.id }))
                    }
                    "workbench.inspect" => {
                        if run.state != OperationState::Running || run.stopping {
                            return Err("An active browser recording is required.".to_owned());
                        }
                        run.send("inspect")?;
                        Ok(json!({ "runId": run.id }))
                    }
                    "workbench.cancel" => {
                        if run.state != OperationState::Complete && !run.cancelled {
                            run.cancelled = true;
                            run.terminate();
                        }
                        Ok(json!({ "runId": run.id }))
                    }
                    _ => Err("Unsupported native workbench operation.".to_owned()),
                }
            }
        }
    }
}

impl Operation {
    fn start(workspace: &Path, payload: &Value) -> Result<Self, String> {
        let kind = payload["kind"]
            .as_str()
            .filter(|kind| matches!(*kind, "record" | "web" | "k6"))
            .ok_or("Choose a supported native workbench operation.")?;
        let session_id = payload["session"]["id"]
            .as_str()
            .filter(|id| id.len() == 36)
            .ok_or("A canonical session ID is required.")?
            .to_owned();
        let worker =
            Workbench::worker_path().ok_or("The bundled native workbench sidecar is missing.")?;
        let node = crate::preflight::verified_workbench_pack(workspace, "nodejs")
            .ok_or("Install the catalog-verified Node.js runtime first.")?;
        let pack_id = tool_pack(kind);
        let tool = crate::preflight::verified_workbench_pack(workspace, pack_id)
            .ok_or_else(|| format!("Install the catalog-verified {pack_id} runtime first."))?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|error| error.to_string())?;
        let id = format!("native-{}-{}", std::process::id(), now.as_nanos());
        let canonical_workspace = workspace
            .canonicalize()
            .map_err(|error| error.to_string())?;
        let runs = canonical_workspace
            .join(".automate-plus")
            .join("native-runs");
        fs::create_dir_all(&runs).map_err(|error| error.to_string())?;
        let runs = runs.canonicalize().map_err(|error| error.to_string())?;
        if !runs.starts_with(&canonical_workspace) {
            return Err("The native run directory must remain inside the workspace.".to_owned());
        }
        let path = runs.join(&id);
        fs::create_dir(&path).map_err(|error| error.to_string())?;
        let mut command = Command::new(node);
        command
            .arg(windows_cli_path(&worker))
            .current_dir(&path)
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        for key in [
            "SystemRoot",
            "SystemDrive",
            "WINDIR",
            "TEMP",
            "TMP",
            "LOCALAPPDATA",
            "APPDATA",
            "ProgramData",
            "ALLUSERSPROFILE",
            "USERPROFILE",
        ] {
            if let Some(value) = std::env::var_os(key) {
                command.env(key, value);
            }
        }
        if kind != "k6" && payload["online"].as_bool() == Some(true) {
            command.env("AUTOMATEPLUS_ONLINE_E2E", "1");
        }
        forward_secret_references(&payload["session"], &mut command);
        let tool_env = if kind == "k6" {
            "AUTOMATEPLUS_K6_EXECUTABLE"
        } else {
            "AUTOMATEPLUS_BROWSER_EXECUTABLE"
        };
        command.env(tool_env, windows_cli_path(&tool));
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut child = command.spawn().map_err(|error| error.to_string())?;
        // The worker cannot launch a framework before it receives its request.
        #[cfg(windows)]
        let job = match assign_job(&child) {
            Ok(job) => Some(job),
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error);
            }
        };
        let stdout = child
            .stdout
            .take()
            .ok_or("Native worker stdout is unavailable.")?;
        let (tx, rx) = mpsc::sync_channel(MAX_EVENTS * 2);
        thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut bytes = Vec::new();
            loop {
                bytes.clear();
                let result = (&mut reader)
                    .take(MAX_WORKER_LINE + 1)
                    .read_until(b'\n', &mut bytes);
                if !matches!(result, Ok(size) if size > 0 && (size as u64) <= MAX_WORKER_LINE && bytes.ends_with(b"\n"))
                {
                    break;
                }
                let Ok(event) = serde_json::from_slice::<Value>(&bytes) else {
                    break;
                };
                if event["protocolVersion"] != "1.0" || tx.send(event).is_err() {
                    break;
                }
            }
        });
        let timeout = Duration::from_secs(match kind {
            "record" => 1800,
            "k6" => 180,
            _ => 660,
        });
        let timed_out = Arc::new(AtomicBool::new(false));
        #[cfg(windows)]
        let stop_watchdog = if let Some(job) = &job {
            let deadline_job = job.try_clone().map_err(|error| error.to_string())?;
            let deadline_elapsed = Arc::clone(&timed_out);
            let (stop, watch) = mpsc::channel();
            thread::spawn(move || {
                if matches!(
                    watch.recv_timeout(timeout),
                    Err(mpsc::RecvTimeoutError::Timeout)
                ) {
                    deadline_elapsed.store(true, Ordering::Release);
                    terminate_job(&deadline_job);
                }
            });
            Some(stop)
        } else {
            None
        };
        let mut run = Self {
            id,
            session_id,
            child,
            #[cfg(windows)]
            job,
            #[cfg(windows)]
            stop_watchdog,
            rx,
            path,
            created: Instant::now(),
            completed_after: None,
            timeout,
            state: OperationState::Preparing,
            result: None,
            stopping: false,
            cancelled: false,
            timed_out,
        };
        run.send(&serde_json::to_string(payload).map_err(|error| error.to_string())?)?;
        if kind != "record" {
            run.child.stdin.take();
        }
        Ok(run)
    }

    fn send(&mut self, line: &str) -> Result<(), String> {
        let stdin = self
            .child
            .stdin
            .as_mut()
            .ok_or("Native worker cannot receive this operation.")?;
        stdin
            .write_all(line.as_bytes())
            .and_then(|_| stdin.write_all(b"\n"))
            .map_err(|error| error.to_string())
    }

    fn poll(&mut self) -> Result<Value, String> {
        if self.state == OperationState::Complete {
            return Ok(self.snapshot(Vec::new()));
        }
        let mut events = Vec::new();
        let mut stdout_closed = false;
        for _ in 0..MAX_EVENTS {
            let event = match self.rx.try_recv() {
                Ok(event) => event,
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => {
                    stdout_closed = true;
                    break;
                }
            };
            match event["type"].as_str() {
                Some("ready") => {
                    self.state = OperationState::Running;
                    events.push(event);
                }
                Some("result") => self.result = Some(event["data"].clone()),
                Some("action" | "inspection" | "log" | "metric") => events.push(event),
                _ => {}
            }
        }
        if !self.cancelled && self.created.elapsed() >= self.timeout {
            self.timed_out.store(true, Ordering::Release);
            self.terminate();
        }
        if stdout_closed {
            if let Some(exit) = self.child.try_wait().map_err(|error| error.to_string())? {
                self.finish(exit.code());
            }
        }
        Ok(self.snapshot(events))
    }

    fn finish(&mut self, exit: Option<i32>) {
        if self.cancelled || self.timed_out.load(Ordering::Acquire) {
            self.result = Some(if self.cancelled {
                json!({ "status": "cancelled", "exitCode": exit })
            } else {
                json!({ "status": "failed", "exitCode": exit, "error": "Native operation exceeded its time limit." })
            });
        }
        if self.result.is_none() {
            self.result = Some(
                json!({ "status": "failed", "exitCode": exit, "error": "Native worker exited without a terminal report." }),
            );
        }
        self.state = OperationState::Complete;
        self.completed_after = Some(self.created.elapsed());
        if let Ok(mut report) = File::create(self.path.join("run-summary.json")) {
            let _ = serde_json::to_writer_pretty(&mut report, &self.snapshot(Vec::new()));
        }
        self.terminate();
    }

    fn snapshot(&self, events: Vec<Value>) -> Value {
        let result = self
            .result
            .as_ref()
            .filter(|_| self.state == OperationState::Complete);
        let status = result
            .and_then(|value| value["status"].as_str())
            .unwrap_or_else(|| {
                if self.state == OperationState::Preparing {
                    "queued"
                } else {
                    "running"
                }
            });
        let get = |key: &str| result.and_then(|value| value.get(key)).cloned();
        json!({
            "runId": self.id, "sessionId": self.session_id, "status": status,
            "durationMs": self.completed_after.unwrap_or_else(|| self.created.elapsed()).as_millis(),
            "passedSteps": get("passedSteps").unwrap_or(json!(0)), "failedSteps": get("failedSteps").unwrap_or(json!(0)),
            "totalSteps": get("totalSteps").unwrap_or(json!(0)),
            "error": get("error"), "metrics": get("metrics"), "exitCode": get("exitCode"),
            "events": events, "artifacts": get("artifacts"), "artifactDirectory": self.path,
        })
    }

    fn terminate(&mut self) {
        #[cfg(windows)]
        {
            if let Some(job) = self.job.take() {
                terminate_job(&job);
            }
            if let Some(stop) = self.stop_watchdog.take() {
                let _ = stop.send(());
            }
        }
        let _ = self.child.kill();
    }
}

impl Drop for Operation {
    fn drop(&mut self) {
        if self.state != OperationState::Complete {
            self.terminate();
            let _ = self.child.wait();
        }
    }
}

fn tool_pack(kind: &str) -> &str {
    if kind == "k6" {
        "k6"
    } else {
        "browser-chromium"
    }
}

fn forward_secret_references(value: &Value, command: &mut Command) {
    if let Some(fields) = value.as_object() {
        if let Some(key) = fields.get("key").and_then(Value::as_str).filter(|key| {
            fields.get("kind").and_then(Value::as_str) == Some("secret")
                && key.starts_with("WEB_SECRET_")
                && key
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
        }) {
            if let Some(secret) = std::env::var_os(key) {
                command.env(key, secret);
            }
        }
        for field in fields.values() {
            forward_secret_references(field, command);
        }
    } else if let Some(values) = value.as_array() {
        for field in values {
            forward_secret_references(field, command);
        }
    }
}

fn windows_cli_path(path: &Path) -> String {
    let path = path.to_string_lossy();
    path.strip_prefix(r"\\?\")
        .filter(|value| value.as_bytes().get(1) == Some(&b':'))
        .unwrap_or(&path)
        .to_owned()
}

#[cfg(windows)]
fn terminate_job(job: &std::os::windows::io::OwnedHandle) {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::System::JobObjects::TerminateJobObject;
    // SAFETY: the owned job handle is valid for the entire call.
    unsafe { TerminateJobObject(job.as_raw_handle(), 1) };
}

#[cfg(windows)]
fn assign_job(child: &Child) -> Result<std::os::windows::io::OwnedHandle, String> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    // SAFETY: the handle is adopted exactly once, and each pointer is valid for the duration of its call.
    unsafe {
        let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if raw.is_null() {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let handle = OwnedHandle::from_raw_handle(raw);
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            raw,
            JobObjectExtendedLimitInformation,
            (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        ) == 0
            || AssignProcessToJobObject(raw, child.as_raw_handle()) == 0
        {
            return Err(format!(
                "Unable to own the native process tree: {}",
                std::io::Error::last_os_error()
            ));
        }
        Ok(handle)
    }
}
