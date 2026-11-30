use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;
use std::io::{self, Write};

pub const CONTRACT_VERSION: u32 = 1;
pub const PROTOCOL_VERSION: &str = "1.0";
const MAX_NATIVE_REQUEST_BYTES: usize = 8 * 1024 * 1024;

struct RequestSizeWriter {
    bytes_written: usize,
}

impl Write for RequestSizeWriter {
    fn write(&mut self, buffer: &[u8]) -> io::Result<usize> {
        if self.bytes_written.saturating_add(buffer.len()) > MAX_NATIVE_REQUEST_BYTES {
            return Err(io::Error::other("native request size limit exceeded"));
        }
        self.bytes_written += buffer.len();
        Ok(buffer.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Resolution {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeviceProfile {
    pub schema_version: u32,
    pub device_id: String,
    pub adb_serial: String,
    pub model: String,
    pub manufacturer: String,
    pub product: String,
    pub android_version: String,
    pub sdk_version: u32,
    pub is_emulator: bool,
    pub resolution: Resolution,
    pub density: u32,
    pub orientation: String,
    pub transport: String,
    pub status: String,
    pub health_state: String,
    pub last_seen_at: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FarmRunSpec {
    pub schema_version: u32,
    pub session_id: String,
    pub strategy: String,
    pub device_group_id: Option<String>,
    pub device_ids: Option<Vec<String>>,
    pub iterations_per_device: Option<u32>,
    pub total_iterations: Option<u32>,
    pub max_parallel_devices: u32,
    pub iteration_delay_ms: u64,
    pub failure_policy: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FarmCommandArgs {
    pub session: Value,
    pub spec: FarmRunSpec,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceGroupCommandArgs {
    pub group: Value,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceGroupDeleteArgs {
    pub group_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortValidateArgs {
    pub ports: Vec<u16>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortAllocateArgs {
    pub run_id: String,
    pub device_id: String,
    pub count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortReleaseArgs {
    pub lease_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingCommandArgs {
    #[serde(rename = "session")]
    pub session: Value,
    pub plan: RecordingPlanInput,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingPlanInput {
    pub primary_device_id: String,
    #[serde(default)]
    pub follower_device_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RecordingPlan {
    pub primary_device_id: String,
    pub follower_device_ids: Vec<String>,
}

impl RecordingPlan {
    pub fn from_args(
        args: RecordingCommandArgs,
        devices: &[DeviceProfile],
    ) -> Result<Self, String> {
        let available = devices
            .iter()
            .filter(|device| device.status == "device")
            .map(|device| device.device_id.as_str())
            .collect::<std::collections::HashSet<_>>();
        if !available.contains(args.plan.primary_device_id.as_str()) {
            return Err(
                "Primary device is not present and authorized in the real ADB snapshot.".to_owned(),
            );
        }
        if args
            .plan
            .follower_device_ids
            .iter()
            .any(|id| !available.contains(id.as_str()))
        {
            return Err(
                "Every follower must be present and authorized in the real ADB snapshot."
                    .to_owned(),
            );
        }
        let primary_device_id = args.plan.primary_device_id;
        let follower_device_ids = args
            .plan
            .follower_device_ids
            .into_iter()
            .filter(|id| id != &primary_device_id)
            .collect();
        Ok(Self {
            primary_device_id,
            follower_device_ids,
        })
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeCapabilities {
    pub device_discovery: bool,
    pub android_recording: bool,
    pub farm_replay: bool,
    pub native_execution: bool,
    pub web_recording: bool,
    pub k6_execution: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeHealth {
    pub protocol_version: String,
    pub host: String,
    pub state: String,
    pub available: bool,
    pub status: String,
    pub reason: String,
    pub missing_prerequisites: Vec<String>,
    pub capabilities: NativeCapabilities,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRunArgs {
    pub session: Value,
    pub framework: String,
    pub language: String,
}
impl NativeRunArgs {
    pub fn session_id(&self) -> String {
        self.session
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("unknown-session")
            .to_owned()
    }
}

const MAX_DIALOG_FILTERS: usize = 16;
const MAX_DIALOG_EXTENSIONS_PER_FILTER: usize = 32;
const MAX_DIALOG_TITLE_CHARS: usize = 128;
const MAX_DIALOG_FILTER_NAME_CHARS: usize = 128;
const MAX_DIALOG_EXTENSION_CHARS: usize = 64;

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum NativeDialogPickMode {
    Folder,
    File,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NativeDialogFilter {
    pub name: String,
    #[serde(default)]
    pub extensions: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NativeDialogPickArgs {
    pub mode: NativeDialogPickMode,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub initial_path: Option<String>,
    #[serde(default)]
    pub filters: Vec<NativeDialogFilter>,
}

impl NativeDialogPickArgs {
    pub fn validate(&self) -> Result<(), String> {
        if let Some(title) = &self.title {
            validate_dialog_text("title", title, MAX_DIALOG_TITLE_CHARS)?;
        }
        if let Some(initial_path) = &self.initial_path {
            validate_dialog_initial_path(initial_path)?;
        }
        if self.filters.len() > MAX_DIALOG_FILTERS {
            return Err(format!(
                "Native dialog accepts at most {MAX_DIALOG_FILTERS} filters."
            ));
        }
        if matches!(&self.mode, NativeDialogPickMode::Folder) && !self.filters.is_empty() {
            return Err("Folder dialogs cannot include file filters.".to_owned());
        }
        for filter in &self.filters {
            validate_dialog_text("filter name", &filter.name, MAX_DIALOG_FILTER_NAME_CHARS)?;
            if filter.extensions.is_empty() {
                return Err("Every native dialog filter must include an extension.".to_owned());
            }
            if filter.extensions.len() > MAX_DIALOG_EXTENSIONS_PER_FILTER {
                return Err(format!(
                    "Native dialog filters accept at most {MAX_DIALOG_EXTENSIONS_PER_FILTER} extensions."
                ));
            }
            for extension in &filter.extensions {
                validate_dialog_extension(extension)?;
            }
        }
        Ok(())
    }
}

fn validate_dialog_text(field: &str, value: &str, max_chars: usize) -> Result<(), String> {
    if value.trim().is_empty() {
        return Err(format!("Native dialog {field} cannot be empty."));
    }
    if value.chars().count() > max_chars {
        return Err(format!("Native dialog {field} is too long."));
    }
    if value.chars().any(char::is_control) {
        return Err(format!(
            "Native dialog {field} contains control characters."
        ));
    }
    Ok(())
}

fn validate_dialog_initial_path(value: &str) -> Result<(), String> {
    if value.trim().is_empty() {
        return Err("Native dialog initialPath cannot be empty.".to_owned());
    }
    if value.chars().any(char::is_control) {
        return Err("Native dialog initialPath contains control characters.".to_owned());
    }
    if value.starts_with("\\\\") || value.starts_with("//") {
        return Err("Native dialog initialPath cannot be a network path.".to_owned());
    }
    let path = std::path::Path::new(value);
    if !path.is_absolute()
        || path
            .components()
            .any(|component| matches!(component, std::path::Component::ParentDir))
    {
        return Err(
            "Native dialog initialPath must be an absolute local path without parent traversal."
                .to_owned(),
        );
    }
    Ok(())
}

fn validate_dialog_extension(value: &str) -> Result<(), String> {
    let extension = value.strip_prefix('.').unwrap_or(value);
    if extension.is_empty()
        || extension.chars().count() > MAX_DIALOG_EXTENSION_CHARS
        || extension.starts_with('.')
        || extension.ends_with('.')
        || extension.contains("..")
        || !extension.chars().all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '-')
        })
    {
        return Err(format!(
            "Native dialog extension '{value}' is invalid; use a simple local extension."
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceRunResult {
    pub device_run_id: String,
    pub device_id: String,
    pub adb_serial: String,
    pub model: String,
    pub status: String,
    pub planned_iterations: u32,
    pub completed_iterations: u32,
    pub passed_iterations: u32,
    pub failed_iterations: u32,
    pub duration_ms: u64,
    pub iterations: Vec<Value>,
    #[serde(default)]
    pub artifacts: Vec<Value>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyFarmSummary {
    pub farm_run_id: String,
    pub session_id: String,
    pub strategy: String,
    pub failure_policy: String,
    pub status: String,
    pub total_planned_iterations: u32,
    pub total_completed_iterations: u32,
    pub total_passed_iterations: u32,
    pub total_failed_iterations: u32,
    pub duration_ms: u64,
    pub device_runs: Vec<DeviceRunResult>,
    pub started_at: u64,
    pub finished_at: u64,
    pub error_summary: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRequest {
    pub protocol_version: String,
    pub kind: String,
    pub correlation_id: String,
    pub method: String,
    pub payload: Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeResponse {
    pub protocol_version: String,
    pub kind: String,
    pub correlation_id: String,
    pub method: String,
    pub payload: Value,
}

impl NativeRequest {
    pub fn from_bounded_slice(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() > MAX_NATIVE_REQUEST_BYTES {
            return Err(format!(
                "Native request exceeds the {MAX_NATIVE_REQUEST_BYTES}-byte payload limit."
            ));
        }
        serde_json::from_slice(bytes)
            .map_err(|error| format!("Native request JSON is invalid: {error}"))
    }

    pub fn validate(&self) -> Result<(), String> {
        let mut size_writer = RequestSizeWriter { bytes_written: 0 };
        serde_json::to_writer(&mut size_writer, self).map_err(|_| {
            format!("Native request exceeds the {MAX_NATIVE_REQUEST_BYTES}-byte payload limit.")
        })?;
        if self.protocol_version != PROTOCOL_VERSION {
            return Err(format!(
                "Unsupported native protocol version '{}'.",
                self.protocol_version
            ));
        }
        if self.kind != "request" || !is_uuid(&self.correlation_id) {
            return Err("Native request envelope is invalid.".to_owned());
        }
        if !matches!(
            self.method.as_str(),
            "native.health"
                | "native.capabilities"
                | "agent.open"
                | "agent.poll"
                | "agent.finish"
                | "agent.close"
                | "agent.connected"
                | "devices.discover"
                | "device-groups.list"
                | "device-groups.create"
                | "device-groups.delete"
                | "ports.validate"
                | "ports.allocate"
                | "ports.release"
                | "process.start"
                | "process.stop"
                | "recording.start"
                | "recording.stop"
                | "farm.run.start"
                | "farm.run.status"
                | "farm.run.cancel"
                | "artifacts.list"
                | "native.run"
                | "workbench.start"
                | "workbench.status"
                | "workbench.stop"
                | "workbench.cancel"
                | "workbench.inspect"
                | "runtime.catalog.list"
                | "runtime.roots.scan"
                | "runtime.root.select"
                | "runtime.install.start"
                | "runtime.install.status"
                | "runtime.install.cancel"
                | "runtime.import"
                | "runtime.verify"
                | "runtime.health"
                | "runtime.open-folder"
                | "native.dialog.pick"
                | "native.release.open"
        ) {
            return Err(format!("Unsupported native method '{}'.", self.method));
        }
        Ok(())
    }
    pub fn decode_payload<T: DeserializeOwned>(&self) -> Result<T, String> {
        T::deserialize(&self.payload)
            .map_err(|error| format!("Invalid payload for '{}': {error}", self.method))
    }
}

impl NativeResponse {
    pub fn success(request: NativeRequest, data: Value) -> Self {
        Self {
            protocol_version: PROTOCOL_VERSION.to_owned(),
            kind: "response".to_owned(),
            correlation_id: request.correlation_id,
            method: request.method,
            payload: serde_json::json!({"ok": true, "data": data}),
        }
    }

    pub fn failure(
        request: NativeRequest,
        code: &str,
        message: impl Into<String>,
        details: Value,
    ) -> Self {
        Self {
            protocol_version: PROTOCOL_VERSION.to_owned(),
            kind: "response".to_owned(),
            correlation_id: request.correlation_id,
            method: request.method,
            payload: serde_json::json!({
                "ok": false,
                "error": {
                    "code": code,
                    "name": "NativeHostError",
                    "message": message.into(),
                    "details": details
                }
            }),
        }
    }
}

fn is_uuid(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 36
        && [8, 13, 18, 23].iter().all(|index| bytes[*index] == b'-')
        && bytes
            .iter()
            .enumerate()
            .all(|(index, byte)| [8, 13, 18, 23].contains(&index) || byte.is_ascii_hexdigit())
}

pub fn runtime_id(prefix: &str) -> String {
    format!(
        "{prefix}-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_request_rejects_oversized_payload_before_dispatch_clone() {
        let request = NativeRequest {
            protocol_version: PROTOCOL_VERSION.to_owned(),
            kind: "request".to_owned(),
            correlation_id: "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11".to_owned(),
            method: "native.health".to_owned(),
            payload: Value::String("x".repeat(MAX_NATIVE_REQUEST_BYTES + 1)),
        };

        assert!(request
            .validate()
            .is_err_and(|message| message.contains("payload limit")));
    }

    #[test]
    fn bounded_decoder_rejects_before_json_deserialization() {
        let bytes = vec![b'x'; MAX_NATIVE_REQUEST_BYTES + 1];
        let error = NativeRequest::from_bounded_slice(&bytes).expect_err("oversized request");
        assert!(error.contains("payload limit"));
    }

    #[test]
    fn bounded_decoder_accepts_valid_envelope() {
        let bytes = br#"{"protocolVersion":"1.0","kind":"request","correlationId":"00000000-0000-4000-8000-000000000000","method":"native.health","payload":{}}"#;
        let request = NativeRequest::from_bounded_slice(bytes).expect("valid request");
        request.validate().expect("valid envelope");
    }
}
