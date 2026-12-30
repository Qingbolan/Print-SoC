use crate::mcp_server::MCP_PROTOCOL_VERSION;
use crate::types::ApiResponse;
use serde::Serialize;
use serde_json::{json, Value};
use std::env;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const VIRTUAL_PRINTER_NAME: &str = "PrintAtSoC";
const CUPS_BACKEND_NAME: &str = "printatsoc";

#[derive(Debug, Serialize)]
pub struct CliIntegrationStatus {
    pub available: bool,
    pub command: Option<String>,
    pub detail: String,
}

#[derive(Debug, Serialize)]
pub struct VirtualPrinterStatus {
    pub supported: bool,
    pub registered: bool,
    pub backend_installed: bool,
    pub configured: bool,
    pub backend_path: Option<String>,
    pub detail: String,
}

#[derive(Debug, Serialize)]
pub struct McpIntegrationStatus {
    pub available: bool,
    pub command: String,
    pub protocol_version: String,
    pub detail: String,
}

#[derive(Debug, Serialize)]
pub struct RuntimeIntegrationStatus {
    pub debug_build: bool,
    pub devtools_available: bool,
    pub plugins: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct IntegrationStatus {
    pub platform: String,
    pub cli: CliIntegrationStatus,
    pub virtual_printer: VirtualPrinterStatus,
    pub mcp_server: McpIntegrationStatus,
    pub runtime: RuntimeIntegrationStatus,
}

fn command_path(command: &str) -> Option<PathBuf> {
    let lookup = if cfg!(target_os = "windows") {
        "where"
    } else {
        "which"
    };

    if let Ok(output) = Command::new(lookup).arg(command).output() {
        if output.status.success() {
            if let Some(path) = String::from_utf8_lossy(&output.stdout).lines().next() {
                let candidate = PathBuf::from(path.trim());
                if candidate.exists() {
                    return Some(candidate);
                }
            }
        }
    }

    let mut candidates = Vec::new();
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(".local/bin").join(command));
        if let Ok(entries) = std::fs::read_dir(home.join("Library/Python")) {
            let mut python_bins: Vec<_> = entries
                .flatten()
                .map(|entry| entry.path().join("bin").join(command))
                .collect();
            python_bins.sort();
            python_bins.reverse();
            candidates.extend(python_bins);
        }
    }
    candidates.push(PathBuf::from("/opt/homebrew/bin").join(command));
    candidates.push(PathBuf::from("/usr/local/bin").join(command));

    candidates.into_iter().find(|path| path.exists())
}

fn find_cli() -> Option<PathBuf> {
    command_path("print-soc").or_else(|| command_path("psoc"))
}

fn cups_backend_path() -> Option<PathBuf> {
    let candidates = [
        PathBuf::from("/usr/libexec/cups/backend").join(CUPS_BACKEND_NAME),
        PathBuf::from("/usr/lib/cups/backend").join(CUPS_BACKEND_NAME),
    ];

    candidates.into_iter().find(|path| path.exists())
}

fn virtual_printer_registered() -> bool {
    Command::new("lpstat")
        .args(["-v", VIRTUAL_PRINTER_NAME])
        .output()
        .map(|output| {
            output.status.success()
                && String::from_utf8_lossy(&output.stdout).contains("printatsoc://default")
        })
        .unwrap_or(false)
}

fn printer_receipt() -> Option<Value> {
    // Read only the public receipt, never the credential or forwarding token.
    if !Path::new(crate::native_wire::CONFIG).exists() { return None; }
    let bytes = std::fs::read("/etc/print-at-soc/status.json").ok()?;
    serde_json::from_slice::<Value>(&bytes).ok().filter(|v| {
        v["configured"] == true && v["account_source"] == "native-rust-v1"
    })
}

#[tauri::command]
pub fn desktop_update_policy() -> ApiResponse<Value> {
    let Some(home) = dirs::home_dir() else {
        return ApiResponse::error("Home directory unavailable".into());
    };
    let root = home.join(".PrintAtSoC");
    let settings = root.join("maintenance.json");
    let preferences = if !settings.exists() {
        json!({})
    } else if !settings.is_symlink() {
        std::fs::read(&settings).ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or(Value::Null)
    } else { Value::Null };
    let enabled = preferences.is_object()
        && matches!(preferences["mode"].as_str().unwrap_or("notify"), "notify" | "apply")
        && env::var("PRINT_AT_SOC_NO_UPDATES").as_deref() != Ok("1")
        && !env::args().any(|arg| arg == "--no-check");
    let binary = env::var_os("APPIMAGE").map(PathBuf::from).or_else(|| env::current_exe().ok());
    let managed = binary.is_some_and(|file| file.starts_with(root.join("bin"))
        || (cfg!(target_os="macos") && file.starts_with(home.join("Applications/Print@SoC.app"))
            && root.join("receipt.json").is_file()));
    let printer = printer_receipt();
    ApiResponse::success(json!({
        "enabled": enabled, "managed": managed, "platform": env::consts::OS, "arch": env::consts::ARCH,
        "lastChecked": preferences["last_checked"].as_f64().unwrap_or_default(),
        "latest": preferences["latest_version"].as_str(),
        "printerVersion": printer.map(|receipt| receipt["version"].as_str().unwrap_or("").to_owned()),
    }))
}

fn shell_argument(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

#[tauri::command]
pub fn integration_add_virtual_printer(
    username: String,
    host: String,
    port: u16,
    printer: String,
) -> ApiResponse<String> {
    if username.trim().is_empty() || host.trim().is_empty() || port == 0 {
        return ApiResponse::error("Enter your SSH account, host and port first".to_string());
    }
    let cli = match env::var_os("APPIMAGE").map(PathBuf::from).map(Ok).unwrap_or_else(env::current_exe) { Ok(path) => path, Err(error) => return ApiResponse::error(error.to_string()) };
    // During a repair the installed service owns the queue and paper defaults.
    let mut command = format!(
        "{} --install-system-printer --username {} --host {} --port {}",
        shell_argument(&cli.to_string_lossy()), shell_argument(&username),
        shell_argument(&host), port,
    );
    if !crate::native_service::config_path().is_ok_and(|path| path.is_file()) {
        command.push_str(&format!(" --printer {}", shell_argument(&printer)));
    }
    let result = if cfg!(target_os = "macos") {
        // Pass the shell command as an AppleScript argument, never as source.
        Command::new("osascript")
            .args([
                "-e",
                "on run argv",
                "-e",
                "tell application \"Terminal\"",
                "-e",
                "activate",
                "-e",
                "do script (item 1 of argv)",
                "-e",
                "end tell",
                "-e",
                "end run",
                &command,
            ])
            .output()
    } else if cfg!(target_os = "linux") {
        let (terminal, separator) = if let Some(path) = command_path("x-terminal-emulator") {
            (path, "-e")
        } else if let Some(path) = command_path("gnome-terminal") {
            (path, "--")
        } else {
            return ApiResponse::error(
                "No supported terminal found. Use the copied setup command in your terminal"
                    .to_string(),
            );
        };
        // Keep the setup result visible when the terminal would otherwise close.
        let script = format!("{}; setup_status=$?; printf '\nPress Enter to close this setup window...'; read -r setup_done; exit \"$setup_status\"", command);
        return match Command::new(terminal)
            .args([separator, "sh", "-c", &script])
            .spawn()
        {
            Ok(mut child) => {
                std::thread::spawn(move || {
                    let _ = child.wait();
                });
                ApiResponse::success(
                    "Setup opened in Terminal. Complete authentication, then refresh status"
                        .to_string(),
                )
            }
            Err(error) => ApiResponse::error(format!("Cannot open Terminal: {}", error)),
        };
    } else {
        return ApiResponse::error(
            "System printer registration supports macOS and Linux".to_string(),
        );
    };
    match result {
        Ok(output) if output.status.success() => ApiResponse::success(
            "Setup opened in Terminal. Complete authentication, then refresh status".to_string(),
        ),
        Ok(output) => {
            ApiResponse::error(String::from_utf8_lossy(&output.stderr).trim().to_string())
        }
        Err(error) => ApiResponse::error(format!("Cannot open Terminal: {}", error)),
    }
}

#[tauri::command]
pub fn integration_get_status() -> ApiResponse<IntegrationStatus> {
    let platform = env::consts::OS.to_string();
    let virtual_printer_supported = matches!(env::consts::OS, "macos" | "linux");
    let cli_path = find_cli();
    let backend_path = cups_backend_path();
    let registered = virtual_printer_supported && virtual_printer_registered();
    let configured = printer_receipt().is_some();
    let current_executable = env::current_exe()
        .map(|path| path.to_string_lossy().to_string())
        .unwrap_or_else(|_| "print-soc".to_string());

    let virtual_printer_detail = if !virtual_printer_supported {
        "CUPS registration is available on macOS and Linux.".to_string()
    } else if registered && backend_path.is_some() && configured {
        "Queue, CUPS backend, and forwarding configuration are ready.".to_string()
    } else if registered || backend_path.is_some() || configured {
        "Registration is incomplete. Repair the missing queue, backend, or configuration."
            .to_string()
    } else {
        "The system virtual printer is not registered.".to_string()
    };

    ApiResponse::success(IntegrationStatus {
        platform,
        cli: CliIntegrationStatus {
            available: cli_path.is_some(),
            command: cli_path
                .as_ref()
                .map(|path| path.to_string_lossy().to_string()),
            detail: if cli_path.is_some() {
                "Print@SoC CLI bridge detected.".to_string()
            } else {
                "Optional CLI launcher is not installed; native printer setup is built into this desktop app.".to_string()
            },
        },
        virtual_printer: VirtualPrinterStatus {
            supported: virtual_printer_supported,
            registered,
            backend_installed: backend_path.is_some(),
            configured,
            backend_path: backend_path.map(|path| path.to_string_lossy().to_string()),
            detail: virtual_printer_detail,
        },
        mcp_server: McpIntegrationStatus {
            available: true,
            command: current_executable,
            protocol_version: MCP_PROTOCOL_VERSION.to_string(),
            detail: "The stdio server starts on demand when an MCP client connects.".to_string(),
        },
        runtime: RuntimeIntegrationStatus {
            debug_build: cfg!(debug_assertions),
            devtools_available: cfg!(debug_assertions),
            plugins: vec![
                "Dialog".to_string(),
                "Filesystem".to_string(),
                "Geolocation".to_string(),
                "Process".to_string(),
                "Shell".to_string(),
            ],
        },
    })
}

#[tauri::command]
pub fn integration_test_mcp() -> ApiResponse<String> {
    let executable = match env::current_exe() {
        Ok(path) => path,
        Err(error) => return ApiResponse::error(format!("Cannot locate executable: {}", error)),
    };

    let mut child = match Command::new(executable)
        .arg("mcp")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    {
        Ok(child) => child,
        Err(error) => return ApiResponse::error(format!("Cannot start MCP server: {}", error)),
    };

    let request = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": MCP_PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": {
                "name": "Print@SoC Settings",
                "version": env!("CARGO_PKG_VERSION")
            }
        }
    });

    if let Some(mut stdin) = child.stdin.take() {
        if writeln!(stdin, "{}", request).is_err() {
            let _ = child.kill();
            return ApiResponse::error("Cannot write MCP health-check request".to_string());
        }
    }

    let output = match child.wait_with_output() {
        Ok(output) => output,
        Err(error) => return ApiResponse::error(format!("MCP health check failed: {}", error)),
    };

    let response_line = String::from_utf8_lossy(&output.stdout)
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or_default()
        .to_string();
    let response: Value = match serde_json::from_str(&response_line) {
        Ok(value) => value,
        Err(error) => {
            return ApiResponse::error(format!("Invalid MCP response: {}", error));
        }
    };

    if response.get("result").is_some() {
        ApiResponse::success(format!(
            "MCP handshake succeeded with protocol {}",
            MCP_PROTOCOL_VERSION
        ))
    } else {
        ApiResponse::error("MCP server returned an initialization error".to_string())
    }
}

#[tauri::command]
pub fn app_open_devtools(window: tauri::WebviewWindow) -> ApiResponse<String> {
    #[cfg(debug_assertions)]
    {
        window.open_devtools();
        ApiResponse::success("Developer console opened".to_string())
    }

    #[cfg(not(debug_assertions))]
    {
        let _ = window;
        ApiResponse::error("Developer tools are disabled in release builds".to_string())
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn terminal_arguments_remain_single_literal_arguments() {
        for value in [
            "a'b",
            "$(touch /tmp/unwanted)",
            "line\nbreak",
            "a; exit 1",
            "path with spaces",
        ] {
            let output = Command::new("sh")
                .args(["-c", &format!("printf %s {}", shell_argument(value))])
                .output()
                .unwrap();
            assert!(output.status.success());
            assert_eq!(String::from_utf8(output.stdout).unwrap(), value);
        }
    }
}
