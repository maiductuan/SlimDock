use crate::engine::{AppConfig, BoxFuture, EngineState, ReclaimResult, RuntimeBackend};

pub struct LinuxNativeBackend;

pub fn parse_meminfo_ram_gb(content: &str) -> u64 {
    for line in content.lines() {
        if let Some(rest) = line.strip_prefix("MemTotal:") {
            let kb: u64 = rest
                .split_whitespace()
                .next()
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0);
            if kb > 0 {
                return ((kb as f64) / (1024.0 * 1024.0)).round().max(1.0) as u64;
            }
        }
    }
    8
}

pub fn build_linux_daemon_json(
    existing: Option<&str>,
    log_max_size: &str,
    log_max_file: &str,
    keep_storage: &str,
) -> Result<String, String> {
    let mut root = match existing {
        Some(raw) if !raw.trim().is_empty() => serde_json::from_str::<serde_json::Value>(raw)
            .map_err(|e| format!("Invalid existing /etc/docker/daemon.json: {e}"))?,
        _ => serde_json::json!({}),
    };

    let obj = root
        .as_object_mut()
        .ok_or_else(|| "/etc/docker/daemon.json root must be a JSON object".to_string())?;

    obj.entry("log-driver".to_string())
        .or_insert_with(|| serde_json::Value::String("json-file".to_string()));

    let log_opts = obj
        .entry("log-opts".to_string())
        .or_insert_with(|| serde_json::json!({}));
    if let Some(opts_obj) = log_opts.as_object_mut() {
        opts_obj
            .entry("max-size".to_string())
            .or_insert_with(|| serde_json::Value::String(log_max_size.to_string()));
        opts_obj
            .entry("max-file".to_string())
            .or_insert_with(|| serde_json::Value::String(log_max_file.to_string()));
    }

    let features = obj
        .entry("features".to_string())
        .or_insert_with(|| serde_json::json!({}));
    if let Some(feat_obj) = features.as_object_mut() {
        feat_obj
            .entry("buildkit".to_string())
            .or_insert(serde_json::Value::Bool(true));
    }

    let builder = obj
        .entry("builder".to_string())
        .or_insert_with(|| serde_json::json!({}));
    if let Some(builder_obj) = builder.as_object_mut() {
        let gc = builder_obj
            .entry("gc".to_string())
            .or_insert_with(|| serde_json::json!({}));
        if let Some(gc_obj) = gc.as_object_mut() {
            gc_obj
                .entry("enabled".to_string())
                .or_insert(serde_json::Value::Bool(true));
            gc_obj
                .entry("defaultKeepStorage".to_string())
                .or_insert_with(|| serde_json::Value::String(keep_storage.to_string()));
        }
    }

    serde_json::to_string_pretty(&root).map_err(|e| format!("Failed to serialize daemon.json: {e}"))
}

pub fn build_xdg_autostart_desktop(exe_path: &str, minimized: bool) -> String {
    let flag = if minimized { " --minimized" } else { "" };
    format!(
        "[Desktop Entry]\nType=Application\nName=SlimDock\nComment=Ultra-lightweight Docker desktop client\nExec=\"{exe_path}\"{flag}\nTerminal=false\nX-GNOME-Autostart-enabled=true\n"
    )
}

#[cfg(target_os = "linux")]
mod platform {
    use super::*;
    use std::os::unix::net::UnixStream;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};
    use std::time::Duration;
    use tokio::process::Command as AsyncCommand;

    pub fn resolve_docker_socket() -> PathBuf {
        if let Ok(host) = std::env::var("DOCKER_HOST") {
            if let Some(path) = host.strip_prefix("unix://") {
                if !path.is_empty() {
                    return PathBuf::from(path);
                }
            }
        }
        if let Ok(xdg) = std::env::var("XDG_RUNTIME_DIR") {
            let rootless = PathBuf::from(xdg).join("docker.sock");
            if rootless.exists() {
                return rootless;
            }
        }
        PathBuf::from("/var/run/docker.sock")
    }

    pub fn resolve_docker_socket_str() -> String {
        resolve_docker_socket().to_string_lossy().to_string()
    }

    pub fn is_rootless_socket(path: &Path) -> bool {
        path.to_string_lossy().starts_with("/run/user/")
    }

    pub fn command_exists(name: &str) -> bool {
        Command::new("which")
            .arg(name)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    }

    pub fn socket_reachable(path: &Path) -> bool {
        path.exists() && UnixStream::connect(path).is_ok()
    }

    pub fn detect_host_ram_gb() -> u64 {
        std::fs::read_to_string("/proc/meminfo")
            .map(|c| parse_meminfo_ram_gb(&c))
            .unwrap_or(8)
    }

    pub fn is_daemon_json_hygienic() -> bool {
        let Ok(raw) = std::fs::read_to_string("/etc/docker/daemon.json") else {
            return false;
        };
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
            return false;
        };
        let has_log_size = val
            .get("log-opts")
            .and_then(|o| o.get("max-size"))
            .and_then(|v| v.as_str())
            .map(|s| !s.is_empty())
            .unwrap_or(false);
        let has_gc = val
            .get("builder")
            .and_then(|b| b.get("gc"))
            .and_then(|g| g.get("enabled"))
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        has_log_size && has_gc
    }

    pub fn data_dir_path(sock: &Path) -> PathBuf {
        if is_rootless_socket(sock) {
            dirs::data_local_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join("docker")
        } else {
            PathBuf::from("/var/lib/docker")
        }
    }

    pub async fn status(config: &AppConfig) -> Result<EngineState, String> {
        let sock = match &config.engine_mode {
            crate::engine::EngineMode::ExternalSocket(p) => PathBuf::from(p),
            _ => resolve_docker_socket(),
        };

        let sock_clone = sock.clone();
        let reachable = tokio::task::spawn_blocking(move || socket_reachable(&sock_clone))
            .await
            .unwrap_or(false);
        if reachable {
            return Ok(EngineState::Running);
        }

        let has_docker = tokio::task::spawn_blocking(|| {
            command_exists("dockerd") || command_exists("docker")
        })
        .await
        .unwrap_or(false);

        if !has_docker {
            Ok(EngineState::NotInstalled)
        } else {
            Ok(EngineState::Stopped)
        }
    }

    async fn run_systemctl_action(rootless: bool, action: &str, units: &[&str]) -> Result<(), String> {
        if rootless {
            let mut args = vec!["--user", action];
            args.extend_from_slice(units);
            let out = AsyncCommand::new("systemctl")
                .args(&args)
                .output()
                .await
                .map_err(|e| format!("Failed to run systemctl --user {action}: {e}"))?;
            if out.status.success() {
                return Ok(());
            }
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(format!("systemctl --user {action} failed: {err}"));
        }

        let units_joined = units.join(" ");
        let script = format!(
            "if command -v systemctl >/dev/null 2>&1; then systemctl {action} {units_joined}; elif command -v service >/dev/null 2>&1; then service docker {action}; else exit 1; fi"
        );
        let out = AsyncCommand::new("pkexec")
            .args(["sh", "-c", &script])
            .output()
            .await
            .map_err(|e| format!("Failed to launch pkexec: {e}"))?;

        if out.status.success() {
            Ok(())
        } else {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            Err(if err.is_empty() {
                format!("Privilege escalation cancelled or failed during `docker {action}`")
            } else {
                format!("Failed to {action} Docker service: {err}")
            })
        }
    }

    pub async fn start(_config: &AppConfig) -> Result<(), String> {
        let sock = resolve_docker_socket();
        if socket_reachable(&sock) {
            return Ok(());
        }
        let rootless = is_rootless_socket(&sock);
        run_systemctl_action(rootless, "start", &["docker"]).await?;

        for _ in 0..30 {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let s = sock.clone();
            let ok = tokio::task::spawn_blocking(move || socket_reachable(&s))
                .await
                .unwrap_or(false);
            if ok {
                return Ok(());
            }
        }
        Err("Timed out waiting for Docker socket on Linux".to_string())
    }

    pub async fn stop(_config: &AppConfig) -> Result<(), String> {
        let sock = resolve_docker_socket();
        let rootless = is_rootless_socket(&sock);
        run_systemctl_action(rootless, "stop", &["docker.service", "docker.socket"]).await
    }

    pub async fn sleep(_config: &AppConfig) -> Result<(), String> {
        // Stop docker.service while leaving docker.socket active for systemd socket activation
        let sock = resolve_docker_socket();
        let rootless = is_rootless_socket(&sock);
        run_systemctl_action(rootless, "stop", &["docker.service"]).await
    }

    pub async fn reclaim_disk(_config: &AppConfig) -> Result<ReclaimResult, String> {
        let out = AsyncCommand::new("docker")
            .args(["builder", "prune", "-af"])
            .output()
            .await
            .map_err(|e| format!("Failed to run docker builder prune: {e}"))?;
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        if !out.status.success() {
            return Err(format!("docker builder prune failed: {stderr} {stdout}"));
        }
        Ok(ReclaimResult {
            trimmed_output: if stdout.is_empty() {
                "Pruned unused BuildKit cache on native Linux".to_string()
            } else {
                stdout.lines().last().unwrap_or("Pruned BuildKit cache").to_string()
            },
            vhdx_before_bytes: 0,
            vhdx_after_bytes: 0,
            reclaimed_bytes: 0,
            is_sparse: true,
        })
    }
}

#[cfg(not(target_os = "linux"))]
mod platform {
    use super::*;

    pub async fn status(_config: &AppConfig) -> Result<EngineState, String> {
        Ok(EngineState::NotInstalled)
    }

    pub async fn start(_config: &AppConfig) -> Result<(), String> {
        Err("Linux native backend is only active on Linux".to_string())
    }

    pub async fn stop(_config: &AppConfig) -> Result<(), String> {
        Err("Linux native backend is only active on Linux".to_string())
    }

    pub async fn sleep(_config: &AppConfig) -> Result<(), String> {
        Ok(())
    }

    pub async fn reclaim_disk(_config: &AppConfig) -> Result<ReclaimResult, String> {
        Err("Linux native backend is only active on Linux".to_string())
    }
}

#[cfg(target_os = "linux")]
pub use platform::{
    command_exists, data_dir_path, detect_host_ram_gb, is_daemon_json_hygienic,
    resolve_docker_socket, resolve_docker_socket_str, socket_reachable,
};

impl RuntimeBackend for LinuxNativeBackend {
    fn active_distro_name(&self, config: &AppConfig) -> String {
        match &config.engine_mode {
            crate::engine::EngineMode::ExternalSocket(p) => p.clone(),
            _ => "linux-native".to_string(),
        }
    }

    fn status<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, EngineState> {
        Box::pin(async move { platform::status(config).await })
    }

    fn start<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, ()> {
        Box::pin(async move { platform::start(config).await })
    }

    fn stop<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, ()> {
        Box::pin(async move { platform::stop(config).await })
    }

    fn sleep<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, ()> {
        Box::pin(async move { platform::sleep(config).await })
    }

    fn reclaim_disk<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, ReclaimResult> {
        Box::pin(async move { platform::reclaim_disk(config).await })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_proc_meminfo_gb() {
        let sample = "MemTotal:       16384000 kB\nMemFree:         2048000 kB\n";
        assert_eq!(parse_meminfo_ram_gb(sample), 16);
    }

    #[test]
    fn merges_linux_daemon_json_preserving_existing_keys() {
        let existing = r#"{"registry-mirrors":["https://mirror.example.com"],"log-opts":{"max-size":"50m"}}"#;
        let out = build_linux_daemon_json(Some(existing), "10m", "3", "2GB").unwrap();
        let val: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(val["registry-mirrors"][0], "https://mirror.example.com");
        assert_eq!(val["log-opts"]["max-size"], "50m");
        assert_eq!(val["log-opts"]["max-file"], "3");
        assert_eq!(val["builder"]["gc"]["enabled"], true);
        assert_eq!(val["builder"]["gc"]["defaultKeepStorage"], "2GB");
    }

    #[test]
    fn generates_xdg_autostart_desktop_entry() {
        let desktop_min = build_xdg_autostart_desktop("/usr/bin/slimdock", true);
        assert!(desktop_min.contains("Exec=\"/usr/bin/slimdock\" --minimized"));
        assert!(desktop_min.contains("X-GNOME-Autostart-enabled=true"));

        let desktop_norm = build_xdg_autostart_desktop("/usr/bin/slimdock", false);
        assert!(desktop_norm.contains("Exec=\"/usr/bin/slimdock\"\n"));
        assert!(!desktop_norm.contains("--minimized"));
    }
}
