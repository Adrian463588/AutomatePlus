mod adb;
mod agent_bridge;
mod contracts;
mod farm;
mod native_dialog;
mod persistence;
mod ports;
mod preflight;
mod process;
mod release_links;
mod runtime;
mod runtime_catalog;
mod workbench;

use contracts::{
    DeviceGroupCommandArgs, DeviceGroupDeleteArgs, FarmCommandArgs, NativeDialogPickArgs,
    NativeRequest, NativeResponse, NativeRunArgs, PortAllocateArgs, PortReleaseArgs,
    PortValidateArgs, RecordingCommandArgs, RecordingPlan,
};
use persistence::Database;
use ports::PortLeaseManager;
use preflight::Preflight;
use process::ProcessSupervisor;
use runtime::RuntimeManager;
use serde_json::{json, Value};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
#[cfg(windows)]
use std::process::Command;
use std::sync::Mutex;
use tauri::{State, Window};

const MAX_DEVICE_GROUP_MEMBERS: usize = 64;
const MAX_GROUP_ID_CHARS: usize = 128;
const MAX_GROUP_NAME_CHARS: usize = 128;
const MAX_DEVICE_ID_CHARS: usize = 256;
const MAX_INSTANCE_LOCK_BYTES: u64 = 64;

pub struct AppState {
    pub ports: PortLeaseManager,
    pub(crate) farm: farm::FarmRunManager,
    pub database: Mutex<Option<Database>>,
    pub processes: ProcessSupervisor,
    pub runtime: RuntimeManager,
    dialog_open: Mutex<bool>,
    agent: Mutex<agent_bridge::AgentBridge>,
    workbench: workbench::Workbench,
    instance_lock: Option<InstanceLock>,
}

impl AppState {
    fn new() -> Self {
        let workspace = workspace_root();
        let instance_lock = InstanceLock::acquire(&workspace).ok();
        let database = instance_lock
            .as_ref()
            .and_then(|_| Database::open_at(&workspace).ok());
        if let Some(database) = &database {
            let _ = database.recover_stale_leases();
        }
        Self {
            ports: PortLeaseManager::default(),
            farm: farm::FarmRunManager::default(),
            database: Mutex::new(database),
            processes: ProcessSupervisor::default(),
            runtime: RuntimeManager::new(workspace),
            dialog_open: Mutex::new(false),
            agent: Mutex::default(),
            workbench: workbench::Workbench::default(),
            instance_lock,
        }
    }

    async fn dispatch_dialog(&self, window: &Window, request: NativeRequest) -> NativeResponse {
        if let Err(message) = request.validate() {
            return NativeResponse::failure(request, "PROTOCOL_ERROR", message, json!({}));
        }
        let args = match request.decode_payload::<NativeDialogPickArgs>() {
            Ok(args) => args,
            Err(message) => {
                return NativeResponse::failure(request, "PROTOCOL_ERROR", message, json!({}));
            }
        };
        if let Err(message) = args.validate() {
            return NativeResponse::failure(request, "PROTOCOL_ERROR", message, json!({}));
        }

        {
            let mut gate = match self.dialog_open.lock() {
                Ok(gate) => gate,
                Err(_) => {
                    return NativeResponse::failure(
                        request,
                        "DIALOG_ERROR",
                        "Native dialog state is unavailable.",
                        json!({ "state": "blocked" }),
                    )
                }
            };
            if *gate {
                return NativeResponse::failure(
                    request,
                    "DIALOG_BUSY",
                    "Another native dialog is already open.",
                    json!({ "state": "busy" }),
                );
            }
            *gate = true;
        }

        let result = native_dialog::pick(window, args).await;
        if let Ok(mut gate) = self.dialog_open.lock() {
            *gate = false;
        }
        match result {
            Ok(data) => NativeResponse::success(request, data),
            Err(message) => NativeResponse::failure(
                request,
                "DIALOG_ERROR",
                message,
                json!({ "state": "blocked" }),
            ),
        }
    }

    fn preflight(&self) -> preflight::PreflightReport {
        let workspace = workspace_root();
        let mut report = preflight::run(&workspace, self.runtime.configured_root().as_deref());
        if self.instance_lock.is_some() && report.components.host_ready {
            let caps = &mut report.components.capabilities;
            caps.web_recording = workbench::Workbench::ready(&workspace, "web");
            caps.native_execution |= caps.web_recording;
            caps.k6_execution = workbench::Workbench::ready(&workspace, "k6");
        }
        report
    }

    fn health(&self) -> contracts::NativeHealth {
        let mut health = Preflight::health(self.preflight());
        if self.instance_lock.is_none() {
            health.state = "blocked".to_owned();
            health.status = "blocked".to_owned();
            health.available = false;
            health.reason =
                "Another AutomatePlus instance owns the local workspace lock.".to_owned();
            health
                .missing_prerequisites
                .push("single_instance_lock".to_owned());
            health.capabilities.device_discovery = false;
        }
        health
    }

    fn dispatch(&self, request: NativeRequest) -> NativeResponse {
        if let Err(message) = request.validate() {
            return NativeResponse::failure(request, "PROTOCOL_ERROR", message, json!({}));
        }

        if request.method.starts_with("agent.") {
            if self.instance_lock.is_none() {
                return NativeResponse::failure(
                    request,
                    "CAPABILITY_ERROR",
                    "Open the primary desktop instance to share a session.".to_owned(),
                    json!({}),
                );
            }
            let result = self
                .agent
                .lock()
                .map_err(|_| "Agent access is unavailable.".to_owned())
                .and_then(|mut agent| {
                    agent.dispatch(&request.method, &request.payload, &workspace_root())
                });
            return match result {
                Ok(data) => NativeResponse::success(request, data),
                Err(message) => {
                    NativeResponse::failure(request, "CAPABILITY_ERROR", message, json!({}))
                }
            };
        }

        if request.method.starts_with("workbench.") {
            let result = if self.instance_lock.is_some() {
                self.workbench
                    .dispatch(&workspace_root(), &request.method, &request.payload)
            } else {
                Err("Open the primary desktop instance to use the native workbench.".to_owned())
            };
            return match result {
                Ok(data) => NativeResponse::success(request, data),
                Err(message) => NativeResponse::failure(
                    request,
                    "CAPABILITY_ERROR",
                    message,
                    json!({"state":"blocked"}),
                ),
            };
        }

        if request.method.starts_with("runtime.") {
            let method = request.method.clone();
            return match self.runtime.dispatch(&method, request.payload.clone()) {
                Ok(data) => NativeResponse::success(request, data),
                Err(message) => NativeResponse::failure(
                    request,
                    if message.starts_with("NeedsReview:") {
                        "NEEDS_REVIEW"
                    } else {
                        "RUNTIME_BLOCKED"
                    },
                    message,
                    json!({ "state": "blocked" }),
                ),
            };
        }

        match request.method.as_str() {
            "native.release.open" => {
                let url = request
                    .payload
                    .get("url")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                match release_links::open(url) {
                    Ok(()) => NativeResponse::success(request, json!({ "opened": true })),
                    Err(message) => {
                        NativeResponse::failure(request, "CAPABILITY_ERROR", message, json!({}))
                    }
                }
            }
            "native.health" => NativeResponse::success(
                request,
                serde_json::to_value(self.health()).unwrap_or_else(|_| json!({})),
            ),
            "native.capabilities" => {
                let health = self.health();
                NativeResponse::success(
                    request,
                    serde_json::to_value(health.capabilities).unwrap_or_else(|_| json!({})),
                )
            }
            "devices.discover" => match self.discover() {
                Ok(devices) => NativeResponse::success(request, json!({ "devices": devices })),
                Err(message) => NativeResponse::failure(
                    request,
                    "DEVICE_UNAVAILABLE",
                    message,
                    json!({ "state": "blocked" }),
                ),
            },
            "device-groups.list" => match self.list_groups() {
                Ok(groups) => NativeResponse::success(request, json!({ "groups": groups })),
                Err(message) => {
                    NativeResponse::failure(request, "RUNTIME_MISSING", message, json!({}))
                }
            },
            "device-groups.create" => {
                let args = match request.decode_payload::<DeviceGroupCommandArgs>() {
                    Ok(args) => args,
                    Err(message) => {
                        return NativeResponse::failure(
                            request,
                            "PROTOCOL_ERROR",
                            message,
                            json!({}),
                        )
                    }
                };
                match self.save_group(args.group) {
                    Ok(group) => NativeResponse::success(request, group),
                    Err(message) => {
                        NativeResponse::failure(request, "DEVICE_UNAVAILABLE", message, json!({}))
                    }
                }
            }
            "device-groups.delete" => {
                let args = match request.decode_payload::<DeviceGroupDeleteArgs>() {
                    Ok(args) => args,
                    Err(message) => {
                        return NativeResponse::failure(
                            request,
                            "PROTOCOL_ERROR",
                            message,
                            json!({}),
                        )
                    }
                };
                match self.delete_group(&args.group_id) {
                    Ok(deleted) => NativeResponse::success(request, json!({ "deleted": deleted })),
                    Err(message) => {
                        NativeResponse::failure(request, "RUNTIME_MISSING", message, json!({}))
                    }
                }
            }
            "ports.validate" => {
                let args = match request.decode_payload::<PortValidateArgs>() {
                    Ok(args) => args,
                    Err(message) => {
                        return NativeResponse::failure(
                            request,
                            "PROTOCOL_ERROR",
                            message,
                            json!({}),
                        )
                    }
                };
                match self.ports.validate(&args.ports) {
                    Ok(()) => NativeResponse::success(request, json!({ "valid": true })),
                    Err(message) => NativeResponse::failure(
                        request,
                        "RUNTIME_MISSING",
                        message,
                        json!({ "valid": false }),
                    ),
                }
            }
            "ports.allocate" => {
                let args = match request.decode_payload::<PortAllocateArgs>() {
                    Ok(args) => args,
                    Err(message) => {
                        return NativeResponse::failure(
                            request,
                            "PROTOCOL_ERROR",
                            message,
                            json!({}),
                        )
                    }
                };
                match self
                    .ports
                    .reserve(&args.run_id, &args.device_id, args.count)
                {
                    Ok((lease_id, ports)) => NativeResponse::success(
                        request,
                        json!({ "leaseId": lease_id, "ports": ports }),
                    ),
                    Err(message) => {
                        NativeResponse::failure(request, "RUNTIME_MISSING", message, json!({}))
                    }
                }
            }
            "ports.release" => {
                let args = match request.decode_payload::<PortReleaseArgs>() {
                    Ok(args) => args,
                    Err(message) => {
                        return NativeResponse::failure(
                            request,
                            "PROTOCOL_ERROR",
                            message,
                            json!({}),
                        )
                    }
                };
                match self.ports.release(&args.lease_id) {
                    Ok(released) => {
                        NativeResponse::success(request, json!({ "released": released }))
                    }
                    Err(message) => {
                        NativeResponse::failure(request, "RUNTIME_MISSING", message, json!({}))
                    }
                }
            }
            "process.start" | "process.stop" => NativeResponse::failure(
                request,
                "CAPABILITY_ERROR",
                "Native process operations are internal to verified runners.".to_owned(),
                json!({ "state": "blocked" }),
            ),
            "recording.start" => {
                let args = match request.decode_payload::<RecordingCommandArgs>() {
                    Ok(args) => args,
                    Err(message) => {
                        return NativeResponse::failure(
                            request,
                            "PROTOCOL_ERROR",
                            message,
                            json!({}),
                        )
                    }
                };
                match self.start_recording(args) {
                    Ok(value) => NativeResponse::success(request, value),
                    Err((code, message, details)) => {
                        NativeResponse::failure(request, code, message, details)
                    }
                }
            }
            "recording.stop" => NativeResponse::failure(
                request,
                "RUNTIME_MISSING",
                "No Android recording executor is available in the verified offline host.",
                json!({ "state": "blocked" }),
            ),
            "farm.run.start" => {
                let args = match request.decode_payload::<FarmCommandArgs>() {
                    Ok(args) => args,
                    Err(message) => {
                        return NativeResponse::failure(
                            request,
                            "PROTOCOL_ERROR",
                            message,
                            json!({}),
                        )
                    }
                };
                match self.start_farm(args) {
                    Ok(value) => NativeResponse::success(request, value),
                    Err((code, message, details)) => {
                        NativeResponse::failure(request, code, message, details)
                    }
                }
            }
            "farm.run.cancel" => {
                let run_id = request
                    .payload
                    .get("runId")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned();
                match self.farm.cancel(&run_id) {
                    Ok(cancelled) => NativeResponse::success(
                        request,
                        json!({ "runId": run_id, "cancelled": cancelled }),
                    ),
                    Err(message) => NativeResponse::failure(
                        request,
                        "PROTOCOL_ERROR",
                        message,
                        json!({ "runId": run_id }),
                    ),
                }
            }
            "farm.run.status" => {
                let run_id = request
                    .payload
                    .get("runId")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned();
                match self.farm.status(&run_id) {
                    Ok(summary) => NativeResponse::success(
                        request,
                        serde_json::to_value(summary).unwrap_or_else(|_| json!({})),
                    ),
                    Err(message) => NativeResponse::failure(
                        request,
                        "PROTOCOL_ERROR",
                        message,
                        json!({ "runId": run_id }),
                    ),
                }
            }
            "artifacts.list" => {
                let run_id = request.payload.get("runId").and_then(Value::as_str);
                match self.list_artifacts(run_id) {
                    Ok(artifacts) => {
                        NativeResponse::success(request, json!({ "artifacts": artifacts }))
                    }
                    Err(message) => NativeResponse::failure(
                        request,
                        "RUNTIME_MISSING",
                        message,
                        json!({ "state": "blocked" }),
                    ),
                }
            }
            "native.run" => {
                let args = match request.decode_payload::<NativeRunArgs>() {
                    Ok(args) => args,
                    Err(message) => {
                        return NativeResponse::failure(
                            request,
                            "PROTOCOL_ERROR",
                            message,
                            json!({}),
                        )
                    }
                };
                let health = self.health();
                let code = if health.capabilities.native_execution {
                    "CAPABILITY_ERROR"
                } else {
                    "RUNTIME_MISSING"
                };
                NativeResponse::failure(
                    request,
                    code,
                    if health.missing_prerequisites.is_empty() {
                        "Native execution has no verified executor implementation.".to_owned()
                    } else {
                        format_blocked(&health)
                    },
                    json!({
                        "sessionId": args.session_id(),
                        "framework": args.framework,
                        "language": args.language,
                        "state": "blocked"
                    }),
                )
            }
            _ => NativeResponse::failure(
                request,
                "PROTOCOL_ERROR",
                "Unsupported native method.",
                json!({}),
            ),
        }
    }

    fn discover(&self) -> Result<Vec<contracts::DeviceProfile>, String> {
        if self.instance_lock.is_none() {
            return Err("Another AutomatePlus instance owns the local workspace lock.".to_owned());
        }
        let report = self.preflight();
        let adb = report
            .adb_path
            .ok_or_else(|| "ADB is unavailable in the verified offline runtime pack.".to_owned())?;
        let devices = adb::AdbClient::new(adb).discover()?;
        if let Ok(guard) = self.database.lock() {
            if let Some(database) = guard.as_ref() {
                database
                    .save_devices(&devices)
                    .map_err(|error| error.to_string())?;
            }
        }
        Ok(devices)
    }

    fn list_groups(&self) -> Result<Vec<Value>, String> {
        let guard = self
            .database
            .lock()
            .map_err(|_| "Database state is unavailable.".to_owned())?;
        guard
            .as_ref()
            .ok_or_else(|| "SQLite database is unavailable; device groups are blocked.".to_owned())?
            .list_groups()
            .map_err(|error| error.to_string())
    }

    fn save_group(&self, group: Value) -> Result<Value, String> {
        let id = group
            .get("id")
            .and_then(Value::as_str)
            .filter(|value| !value.trim().is_empty())
            .ok_or_else(|| "Device group id is required.".to_owned())?;
        let name = group
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| "Device group name is required.".to_owned())?;
        if id.chars().count() > MAX_GROUP_ID_CHARS || name.chars().count() > MAX_GROUP_NAME_CHARS {
            return Err("Device group id or name exceeds its safety limit.".to_owned());
        }
        let device_ids = group
            .get("deviceIds")
            .and_then(Value::as_array)
            .ok_or_else(|| "Device group deviceIds must be an array.".to_owned())?;
        if device_ids.len() > MAX_DEVICE_GROUP_MEMBERS {
            return Err(format!(
                "Device group cannot contain more than {MAX_DEVICE_GROUP_MEMBERS} devices."
            ));
        }
        let ids = device_ids
            .iter()
            .map(|value| {
                value
                    .as_str()
                    .filter(|id| !id.trim().is_empty() && id.chars().count() <= MAX_DEVICE_ID_CHARS)
                    .map(str::to_owned)
                    .ok_or_else(|| "Device group contains an invalid device id.".to_owned())
            })
            .collect::<Result<Vec<_>, _>>()?;
        if ids.is_empty() || ids.iter().collect::<std::collections::HashSet<_>>().len() != ids.len()
        {
            return Err("Device group must contain unique real device ids.".to_owned());
        }
        if let Some(primary) = group.get("primaryDeviceId").and_then(Value::as_str) {
            if !ids.iter().any(|id| id == primary) {
                return Err("Primary device must belong to the device group.".to_owned());
            }
        }
        let guard = self
            .database
            .lock()
            .map_err(|_| "Database state is unavailable.".to_owned())?;
        let database = guard.as_ref().ok_or_else(|| {
            "SQLite database is unavailable; device groups are blocked.".to_owned()
        })?;
        let known_ids = database
            .known_device_ids()
            .map_err(|error| error.to_string())?;
        if ids.iter().any(|id| !known_ids.contains(id)) {
            return Err(
                "Every device group member must exist in the latest real ADB snapshot.".to_owned(),
            );
        }
        database
            .save_group(
                id,
                name,
                &ids,
                group.get("primaryDeviceId").and_then(Value::as_str),
            )
            .map_err(|error| error.to_string())
    }

    fn delete_group(&self, group_id: &str) -> Result<bool, String> {
        if group_id.trim().is_empty() {
            return Err("Device group id is required.".to_owned());
        }
        let guard = self
            .database
            .lock()
            .map_err(|_| "Database state is unavailable.".to_owned())?;
        guard
            .as_ref()
            .ok_or_else(|| "SQLite database is unavailable; device groups are blocked.".to_owned())?
            .delete_group(group_id)
            .map_err(|error| error.to_string())
    }

    fn list_artifacts(&self, run_id: Option<&str>) -> Result<Vec<Value>, String> {
        let guard = self
            .database
            .lock()
            .map_err(|_| "Database state is unavailable.".to_owned())?;
        guard
            .as_ref()
            .ok_or_else(|| "SQLite database is unavailable; artifacts are blocked.".to_owned())?
            .list_artifacts(run_id)
            .map_err(|error| error.to_string())
    }

    fn start_recording(
        &self,
        args: RecordingCommandArgs,
    ) -> Result<Value, (&'static str, String, Value)> {
        if args.session.get("platform").and_then(Value::as_str) != Some("android") {
            return Err((
                "PROTOCOL_ERROR",
                "Android recording requires an Android SessionIR.".to_owned(),
                json!({}),
            ));
        }
        let health = self.health();
        let devices = self
            .discover()
            .map_err(|message| ("DEVICE_UNAVAILABLE", message, json!({})))?;
        let plan = RecordingPlan::from_args(args, &devices)
            .map_err(|message| ("DEVICE_UNAVAILABLE", message, json!({})))?;
        if !health.capabilities.android_recording {
            return Err((
                "RUNTIME_MISSING",
                format_blocked(&health),
                json!({ "recording": plan }),
            ));
        }
        Err((
            "CAPABILITY_ERROR",
            "Android recording executor is not bundled in this verified offline host.".to_owned(),
            json!({ "recording": plan }),
        ))
    }

    fn start_farm(&self, args: FarmCommandArgs) -> Result<Value, (&'static str, String, Value)> {
        if self.instance_lock.is_none() {
            return Err((
                "CAPABILITY_ERROR",
                "The primary AutomatePlus instance owns the local workspace.".to_owned(),
                json!({}),
            ));
        }
        if let Err(message) = farm::validate_spec(&args.spec) {
            return Err(("PROTOCOL_ERROR", message, json!({})));
        }
        let root = workspace_root();
        let report = self.preflight();
        if !report.components.capabilities.farm_replay {
            return Err((
                "RUNTIME_MISSING",
                format_blocked(&Preflight::health(report)),
                json!({ "strategy": args.spec.strategy.clone() }),
            ));
        }
        let adb_path = report.components.adb_path.ok_or_else(|| {
            (
                "RUNTIME_MISSING",
                "Verified ADB is unavailable for the Android farm.".to_owned(),
                json!({ "state": "blocked" }),
            )
        })?;
        let devices = report.devices;
        let mut spec = args.spec;
        if spec.device_ids.is_none() {
            let group_id = spec.device_group_id.as_deref().ok_or_else(|| {
                (
                    "PROTOCOL_ERROR",
                    "Farm deviceIds or deviceGroupId is required.".to_owned(),
                    json!({}),
                )
            })?;
            let groups = self
                .list_groups()
                .map_err(|message| ("RUNTIME_MISSING", message, json!({ "groupId": group_id })))?;
            let group = groups
                .into_iter()
                .find(|group| group.get("id").and_then(Value::as_str) == Some(group_id))
                .ok_or_else(|| {
                    (
                        "PROTOCOL_ERROR",
                        format!("Device group '{group_id}' was not found."),
                        json!({ "groupId": group_id }),
                    )
                })?;
            let device_ids = group
                .get("deviceIds")
                .and_then(Value::as_array)
                .ok_or_else(|| {
                    (
                        "PROTOCOL_ERROR",
                        format!("Device group '{group_id}' has no deviceIds."),
                        json!({ "groupId": group_id }),
                    )
                })?
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect::<Vec<_>>();
            if device_ids.is_empty() {
                return Err((
                    "PROTOCOL_ERROR",
                    format!("Device group '{group_id}' has no devices."),
                    json!({ "groupId": group_id }),
                ));
            }
            spec.device_ids = Some(device_ids);
            spec.device_group_id = None;
        }
        let summary = self
            .farm
            .start(
                args.session,
                spec,
                devices,
                PathBuf::from(adb_path),
                root,
                self.ports.clone(),
                self.processes.clone(),
            )
            .map_err(|message| {
                let code = if message.starts_with("BLOCKED:") {
                    "RUNTIME_MISSING"
                } else {
                    "CAPABILITY_ERROR"
                };
                (code, message, json!({ "state": "blocked" }))
            })?;
        serde_json::to_value(summary).map_err(|error| {
            (
                "PROTOCOL_ERROR",
                format!("Unable to serialize farm run summary: {error}"),
                json!({}),
            )
        })
    }
}

struct InstanceLock {
    path: PathBuf,
    _file: File,
}

impl InstanceLock {
    fn acquire(root: &Path) -> std::io::Result<Self> {
        let directory = root.join(".automate-plus");
        fs::create_dir_all(&directory)?;
        let path = directory.join("instance.lock");
        let mut file = match Self::create(&path) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                if !Self::is_stale(&path) {
                    return Err(error);
                }
                fs::remove_file(&path)?;
                Self::create(&path)?
            }
            Err(error) => return Err(error),
        };
        writeln!(file, "{}", std::process::id())?;
        Ok(Self { path, _file: file })
    }

    fn create(path: &Path) -> std::io::Result<File> {
        OpenOptions::new().write(true).create_new(true).open(path)
    }

    fn is_stale(path: &Path) -> bool {
        let Ok(file) = File::open(path) else {
            return false;
        };
        let mut contents = String::new();
        if file
            .take(MAX_INSTANCE_LOCK_BYTES + 1)
            .read_to_string(&mut contents)
            .is_err()
            || contents.len() as u64 > MAX_INSTANCE_LOCK_BYTES
        {
            return false;
        }
        let Ok(pid) = contents.trim().parse::<u32>() else {
            return false;
        };
        !process_is_running(pid)
    }
}

fn process_is_running(pid: u32) -> bool {
    #[cfg(windows)]
    {
        let filter = format!("PID eq {pid}");
        Command::new(r"C:\Windows\System32\tasklist.exe")
            .args(["/FI", filter.as_str(), "/FO", "CSV", "/NH"])
            .output()
            .map(|output| {
                output.status.success()
                    && String::from_utf8_lossy(&output.stdout)
                        .lines()
                        .any(|line| !line.trim().is_empty() && !line.contains("No tasks"))
            })
            .unwrap_or(true)
    }
    #[cfg(not(windows))]
    {
        PathBuf::from(format!("/proc/{pid}")).is_dir()
    }
}

impl Drop for InstanceLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

fn workspace_root() -> std::path::PathBuf {
    std::env::var_os("AUTOMATE_PLUS_WORKSPACE")
        .map(std::path::PathBuf::from)
        .or_else(|| {
            let executable = std::env::current_exe().ok()?;
            let directory = executable.parent()?;
            let packaged_root = directory.parent().filter(|parent| {
                directory.file_name().is_some_and(|name| name == "release")
                    && parent.join("release-manifest.json").is_file()
            });
            Some(packaged_root.unwrap_or(directory).to_path_buf())
        })
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_else(|| std::path::PathBuf::from("."))
}

fn format_blocked(health: &contracts::NativeHealth) -> String {
    if health.missing_prerequisites.is_empty() {
        health.reason.clone()
    } else {
        format!(
            "{} Missing: {}",
            health.reason,
            health.missing_prerequisites.join(", ")
        )
    }
}

#[tauri::command]
async fn automate_plus_dispatch(
    state: State<'_, AppState>,
    window: Window,
    ipc_request: tauri::ipc::Request<'_>,
) -> Result<NativeResponse, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = ipc_request.body() else {
        return Err("AutomatePlus native IPC requires a bounded raw JSON request body.".to_owned());
    };
    let request = NativeRequest::from_bounded_slice(bytes)?;
    if request.method == "native.dialog.pick" {
        Ok(state.dispatch_dialog(&window, request).await)
    } else {
        Ok(state.dispatch(request))
    }
}

pub fn run() -> tauri::Result<()> {
    tauri::Builder::default()
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![automate_plus_dispatch])
        .run(tauri::generate_context!())
}

#[cfg(test)]
mod tests {
    use super::contracts::{NativeDialogPickArgs, NativeRequest};
    use super::{InstanceLock, MAX_INSTANCE_LOCK_BYTES};
    use serde_json::json;
    use std::fs::{self, File};

    #[test]
    fn rejects_non_versioned_requests() {
        let request = NativeRequest {
            protocol_version: "0.9".to_owned(),
            kind: "request".to_owned(),
            correlation_id: "not-a-uuid".to_owned(),
            method: "native.health".to_owned(),
            payload: json!({}),
        };
        assert!(request.validate().is_err());
    }

    #[test]
    fn validates_native_dialog_pick_contract() {
        let request = NativeRequest {
            protocol_version: "1.0".to_owned(),
            kind: "request".to_owned(),
            correlation_id: "550e8400-e29b-41d4-a716-446655440000".to_owned(),
            method: "native.dialog.pick".to_owned(),
            payload: json!({
                "mode": "file",
                "title": "Import runtime archive",
                "filters": [{ "name": "AutomatePlus Runtime ZIP", "extensions": ["zip"] }]
            }),
        };
        assert!(request.validate().is_ok());
        let args: NativeDialogPickArgs = request.decode_payload().expect("valid dialog payload");
        assert!(args.validate().is_ok());
    }

    #[test]
    fn rejects_filters_for_folder_picker() {
        let request = NativeRequest {
            protocol_version: "1.0".to_owned(),
            kind: "request".to_owned(),
            correlation_id: "550e8400-e29b-41d4-a716-446655440000".to_owned(),
            method: "native.dialog.pick".to_owned(),
            payload: json!({
                "mode": "folder",
                "title": "Choose workspace",
                "filters": [{ "name": "ZIP", "extensions": ["zip"] }]
            }),
        };
        let args: NativeDialogPickArgs =
            request.decode_payload().expect("decodable dialog payload");
        assert!(args.validate().is_err());
    }

    #[test]
    fn oversized_instance_lock_is_not_read_or_deleted_as_stale() {
        let path = std::env::temp_dir().join(format!(
            "automate-plus-instance-lock-{}",
            std::process::id()
        ));
        let file = File::create(&path).expect("temporary lock");
        file.set_len(MAX_INSTANCE_LOCK_BYTES + 1)
            .expect("sparse lock size");

        assert!(!InstanceLock::is_stale(&path));

        let _ = fs::remove_file(path);
    }
}
