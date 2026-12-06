use crate::engine::{AppConfig, BoxFuture, EngineMode, EngineState, ReclaimResult, RuntimeBackend};

pub const MANAGED_LIMA_NAME: &str = "slimdock";

pub struct MacVzBackend;

pub fn build_lima_vm_yaml(
    cpus: u32,
    memory_gb: u64,
    disk_gb: u32,
    log_max_size: &str,
    log_max_file: &str,
    keep_storage: &str,
    is_arm64: bool,
) -> String {
    let rosetta_block = if is_arm64 {
        "vmOpts:\n  vz:\n    rosetta:\n      enabled: true\n      binfmt: true\n"
    } else {
        ""
    };

    let daemon_json = serde_json::json!({
        "log-driver": "json-file",
        "log-opts": {
            "max-size": log_max_size,
            "max-file": log_max_file
        },
        "features": {
            "buildkit": true,
            "containerd-snapshotter": true
        },
        "builder": {
            "gc": {
                "enabled": true,
                "defaultKeepStorage": keep_storage
            }
        },
        "hosts": ["unix:///var/run/docker.sock"]
    });
    let daemon_json_pretty = serde_json::to_string_pretty(&daemon_json)
        .unwrap_or_else(|_| "{}".to_string());
    let indented_json: String = daemon_json_pretty
        .lines()
        .map(|l| format!("      {l}\n"))
        .collect();

    format!(
        r#"vmType: "vz"
mountType: "virtiofs"
{rosetta_block}cpus: {cpus}
memory: "{memory_gb}GiB"
disk: "{disk_gb}GiB"

images:
  - location: "https://cloud-images.ubuntu.com/releases/24.04/release/ubuntu-24.04-server-cloudimg-arm64.img"
    arch: "aarch64"
  - location: "https://cloud-images.ubuntu.com/releases/24.04/release/ubuntu-24.04-server-cloudimg-amd64.img"
    arch: "x86_64"

mounts:
  - location: "~"
    writable: true
  - location: "/tmp/slimdock"
    writable: true

containerd:
  system: false
  user: false

portForwards:
  - guestSocket: "/var/run/docker.sock"
    hostSocket: "{{{{.Dir}}}}/sock/docker.sock"

provision:
  - mode: system
    script: |
      #!/bin/bash
      set -eux
      mkdir -p /etc/docker
      cat << 'EOF' > /etc/docker/daemon.json
{indented_json}      EOF
      if ! command -v dockerd >/dev/null 2>&1; then
        curl -fsSL https://get.docker.com | sh
      fi
      systemctl enable --now docker
      usermod -aG docker "${{LIMA_CIDATA_USER:-ubuntu}}" || true

probes:
  - description: "dockerd socket ready"
    script: |
      #!/bin/bash
      test -S /var/run/docker.sock && docker info >/dev/null 2>&1
    hint: "Waiting for Docker Engine inside slimdock Apple VZ VM..."
"#
    )
}

pub fn build_launch_agent_plist(exe_path: &str, minimized: bool) -> String {
    let escaped = exe_path
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let min_arg = if minimized {
        "\n    <string>--minimized</string>"
    } else {
        ""
    };
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.slimdock.desktop</string>
  <key>ProgramArguments</key>
  <array>
    <string>{escaped}</string>{min_arg}
  </array>
  <key>RunAtLoad</key>
  <true/>
</dict>
</plist>
"#
    )
}

pub fn parse_lima_instance_status(json_lines: &str, instance_name: &str) -> Option<String> {
    for line in json_lines.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
            if let Some(arr) = val.as_array() {
                for item in arr {
                    if item.get("name").and_then(|v| v.as_str()) == Some(instance_name) {
                        return item
                            .get("status")
                            .and_then(|v| v.as_str())
                            .map(str::to_string);
                    }
                }
            } else if val.get("name").and_then(|v| v.as_str()) == Some(instance_name) {
                return val
                    .get("status")
                    .and_then(|v| v.as_str())
                    .map(str::to_string);
            }
        }
    }
    None
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use crate::engine::config::app_data_dir;
    use crate::engine::ProvisionProgress;
    use std::fs;
    use std::os::unix::fs::MetadataExt;
    use std::os::unix::net::UnixStream;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};
    use std::time::Duration;
    use tauri::{AppHandle, Emitter};
    use tokio::process::Command as AsyncCommand;

    pub fn home_dir() -> PathBuf {
        dirs::home_dir().unwrap_or_else(|| PathBuf::from("."))
    }

    pub fn slimdock_proxy_socket_path() -> PathBuf {
        home_dir().join(".slimdock").join("docker.sock")
    }

    pub fn lima_vm_socket_path() -> PathBuf {
        home_dir()
            .join(".lima")
            .join(MANAGED_LIMA_NAME)
            .join("sock")
            .join("docker.sock")
    }

    pub fn lima_diffdisk_path() -> PathBuf {
        home_dir()
            .join(".lima")
            .join(MANAGED_LIMA_NAME)
            .join("diffdisk")
    }

    pub fn detect_external_sockets() -> Vec<(String, PathBuf)> {
        let h = home_dir();
        let candidates = vec![
            ("Colima".to_string(), h.join(".colima").join("default").join("docker.sock")),
            ("OrbStack".to_string(), h.join(".orbstack").join("run").join("docker.sock")),
            ("Rancher Desktop".to_string(), h.join(".rd").join("docker.sock")),
            ("Default Unix Socket".to_string(), PathBuf::from("/var/run/docker.sock")),
        ];
        candidates
            .into_iter()
            .filter(|(_, p)| p.exists())
            .collect()
    }

    pub fn is_socket_reachable(path: &Path) -> bool {
        path.exists() && UnixStream::connect(path).is_ok()
    }

    pub fn resolve_upstream_socket(config: &AppConfig) -> PathBuf {
        match &config.engine_mode {
            EngineMode::ExternalSocket(p) => PathBuf::from(p),
            _ => lima_vm_socket_path(),
        }
    }

    pub fn command_exists(bin: &str) -> bool {
        if find_bin_path(bin).is_some() {
            return true;
        }
        Command::new("which")
            .arg(bin)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    }

    pub fn find_bin_path(bin: &str) -> Option<PathBuf> {
        let candidates = [
            format!("/opt/homebrew/bin/{bin}"),
            format!("/usr/local/bin/{bin}"),
            format!("/usr/bin/{bin}"),
        ];
        for c in candidates {
            let p = PathBuf::from(&c);
            if p.exists() {
                return Some(p);
            }
        }
        if let Ok(out) = Command::new("which").arg(bin).output() {
            if out.status.success() {
                let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !s.is_empty() {
                    return Some(PathBuf::from(s));
                }
            }
        }
        None
    }

    fn limactl_cmd() -> AsyncCommand {
        let program = find_bin_path("limactl")
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| "limactl".to_string());
        AsyncCommand::new(program)
    }

    pub fn detect_host_ram_gb() -> u64 {
        if let Ok(out) = Command::new("sysctl").args(["-n", "hw.memsize"]).output() {
            if out.status.success() {
                if let Ok(bytes) = String::from_utf8_lossy(&out.stdout).trim().parse::<u64>() {
                    return ((bytes as f64) / (1024.0 * 1024.0 * 1024.0)).round().max(1.0) as u64;
                }
            }
        }
        16
    }

    pub fn detect_host_cpus() -> u32 {
        if let Ok(out) = Command::new("sysctl").args(["-n", "hw.ncpu"]).output() {
            if out.status.success() {
                if let Ok(n) = String::from_utf8_lossy(&out.stdout).trim().parse::<u32>() {
                    return (n / 2).clamp(2, 6);
                }
            }
        }
        4
    }

    pub fn lima_instance_exists() -> bool {
        let program = find_bin_path("limactl")
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| "limactl".to_string());
        let Ok(out) = Command::new(program).args(["list", "--json"]).output() else {
            return false;
        };
        let text = String::from_utf8_lossy(&out.stdout);
        parse_lima_instance_status(&text, MANAGED_LIMA_NAME).is_some()
    }

    pub fn get_apfs_disk_info() -> (Option<String>, u64, bool) {
        let diffdisk = lima_diffdisk_path();
        if !diffdisk.exists() {
            return (None, 0, true);
        }
        let path_str = Some(diffdisk.to_string_lossy().to_string());
        match fs::metadata(&diffdisk) {
            Ok(meta) => {
                // On APFS, st_blocks * 512 reflects actual sparse allocated disk blocks
                let allocated = meta.blocks().saturating_mul(512);
                (path_str, allocated, true)
            }
            Err(_) => (path_str, 0, true),
        }
    }

    fn emit_progress(app: Option<&AppHandle>, step: u32, total: u32, message: &str) {
        if let Some(handle) = app {
            let percent = ((step as f32 / total as f32) * 100.0).round() as u8;
            let _ = handle.emit(
                "provision-progress",
                ProvisionProgress {
                    step,
                    total,
                    message: message.to_string(),
                    percent,
                },
            );
        }
    }

    pub async fn status(config: &AppConfig) -> Result<EngineState, String> {
        if let EngineMode::ExternalSocket(p) = &config.engine_mode {
            let path = PathBuf::from(p);
            let ok = tokio::task::spawn_blocking(move || is_socket_reachable(&path))
                .await
                .unwrap_or(false);
            return Ok(if ok {
                EngineState::Running
            } else {
                EngineState::Stopped
            });
        }

        let out = limactl_cmd().args(["list", "--json"]).output().await;
        let Ok(out) = out else {
            return Ok(EngineState::NotInstalled);
        };
        let text = String::from_utf8_lossy(&out.stdout);
        match parse_lima_instance_status(&text, MANAGED_LIMA_NAME).as_deref() {
            None => Ok(EngineState::NotInstalled),
            Some("Running") => {
                let sock = lima_vm_socket_path();
                let ready = tokio::task::spawn_blocking(move || is_socket_reachable(&sock))
                    .await
                    .unwrap_or(false);
                Ok(if ready {
                    EngineState::Running
                } else {
                    EngineState::Starting
                })
            }
            Some(_) => Ok(EngineState::Sleeping),
        }
    }

    pub async fn start(config: &AppConfig) -> Result<(), String> {
        if let EngineMode::ExternalSocket(p) = &config.engine_mode {
            let path = PathBuf::from(p);
            if is_socket_reachable(&path) {
                return Ok(());
            }
            return Err(format!("External Docker socket at {p} is not responding"));
        }

        let out = limactl_cmd()
            .args(["start", "--tty=false", MANAGED_LIMA_NAME])
            .output()
            .await
            .map_err(|e| format!("Failed to start Lima Apple VZ VM: {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(format!("limactl start failed: {err}"));
        }

        let sock = lima_vm_socket_path();
        for _ in 0..40 {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let s = sock.clone();
            if tokio::task::spawn_blocking(move || is_socket_reachable(&s))
                .await
                .unwrap_or(false)
            {
                return Ok(());
            }
        }
        Err("Timed out waiting for Docker socket inside slimdock Apple VZ VM".to_string())
    }

    pub async fn stop(config: &AppConfig) -> Result<(), String> {
        if matches!(config.engine_mode, EngineMode::ExternalSocket(_)) {
            return Ok(());
        }
        let out = limactl_cmd()
            .args(["stop", MANAGED_LIMA_NAME])
            .output()
            .await
            .map_err(|e| format!("Failed to stop Lima VM: {e}"))?;
        if out.status.success() {
            Ok(())
        } else {
            let err = String::from_utf8_lossy(&out.stderr);
            Err(format!("limactl stop failed: {err}"))
        }
    }

    pub async fn sleep(config: &AppConfig) -> Result<(), String> {
        stop(config).await
    }

    pub async fn reclaim_disk(config: &AppConfig) -> Result<ReclaimResult, String> {
        if matches!(config.engine_mode, EngineMode::ExternalSocket(_)) {
            return Err("Disk trim is managed by the external runtime".to_string());
        }
        let (_, before, is_sparse) =
            tokio::task::spawn_blocking(get_apfs_disk_info)
                .await
                .map_err(|e| format!("Task join error: {e}"))?;

        let out = limactl_cmd()
            .args(["shell", MANAGED_LIMA_NAME, "sudo", "fstrim", "-v", "/"])
            .output()
            .await
            .map_err(|e| format!("Failed to run fstrim inside Lima VM: {e}"))?;
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        if !out.status.success() {
            return Err(format!("fstrim failed: {stderr} {stdout}"));
        }

        tokio::time::sleep(Duration::from_millis(700)).await;
        let (_, after, _) = tokio::task::spawn_blocking(get_apfs_disk_info)
            .await
            .map_err(|e| format!("Task join error: {e}"))?;

        Ok(ReclaimResult {
            trimmed_output: stdout,
            vhdx_before_bytes: before,
            vhdx_after_bytes: after,
            reclaimed_bytes: before.saturating_sub(after),
            is_sparse,
        })
    }

    pub async fn provision_lima_vm(
        app: Option<&AppHandle>,
        config: &AppConfig,
        force_reinstall: bool,
    ) -> Result<(), String> {
        let total_steps = 4;
        emit_progress(app, 1, total_steps, "Checking existing slimdock Apple VZ VM...");

        if !command_exists("limactl") {
            return Err("Lima (`limactl`) is not installed. Run Auto-Setup or `brew install lima` first.".to_string());
        }

        if force_reinstall && lima_instance_exists() {
            emit_progress(app, 1, total_steps, "Removing existing slimdock Lima VM...");
            let _ = limactl_cmd()
                .args(["delete", "-f", MANAGED_LIMA_NAME])
                .output()
                .await;
        }

        let host_ram = detect_host_ram_gb();
        let rec_ram = if host_ram == 0 {
            4
        } else {
            (host_ram / 4).clamp(2, 6)
        };
        let mem_gb = config.vm_memory_gb.map(|v| v as u64).unwrap_or(rec_ram);
        let cpus = config.vm_cpus.unwrap_or_else(detect_host_cpus);
        let is_arm64 = cfg!(target_arch = "aarch64");

        emit_progress(app, 2, total_steps, "Writing Apple VZ + virtiofs Lima configuration...");
        let vm_dir = app_data_dir().join("vm");
        fs::create_dir_all(&vm_dir).map_err(|e| format!("Failed to create VM dir: {e}"))?;
        let yaml_path = vm_dir.join("slimdock.yaml");
        let yaml = build_lima_vm_yaml(
            cpus,
            mem_gb,
            60,
            &config.log_max_size,
            &config.log_max_file,
            &config.buildkit_gc_keep_storage,
            is_arm64,
        );
        fs::write(&yaml_path, yaml).map_err(|e| format!("Failed to write slimdock.yaml: {e}"))?;

        emit_progress(
            app,
            3,
            total_steps,
            "Booting Apple Virtualization.framework Micro-VM & installing Docker Engine...",
        );
        if lima_instance_exists() {
            start(config).await?;
        } else {
            let yaml_str = yaml_path.to_string_lossy().to_string();
            let out = limactl_cmd()
                .args(["start", "--name", MANAGED_LIMA_NAME, "--tty=false", &yaml_str])
                .output()
                .await
                .map_err(|e| format!("Failed to launch limactl start: {e}"))?;
            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr);
                return Err(format!("Lima provisioning failed: {err}"));
            }
        }

        emit_progress(app, 4, total_steps, "Configuring slimdock Docker CLI context...");
        if let Some(docker_bin) = find_bin_path("docker") {
            let proxy_sock = slimdock_proxy_socket_path();
            let host_uri = format!("host=unix://{}", proxy_sock.to_string_lossy());
            let _ = AsyncCommand::new(&docker_bin)
                .args(["context", "create", "slimdock", "--docker", &host_uri])
                .output()
                .await;
            let _ = AsyncCommand::new(&docker_bin)
                .args(["context", "update", "slimdock", "--docker", &host_uri])
                .output()
                .await;
            let _ = AsyncCommand::new(&docker_bin)
                .args(["context", "use", "slimdock"])
                .output()
                .await;
        }

        Ok(())
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    use super::*;

    pub async fn status(_config: &AppConfig) -> Result<EngineState, String> {
        Ok(EngineState::NotInstalled)
    }

    pub async fn start(_config: &AppConfig) -> Result<(), String> {
        Err("macOS Apple VZ backend is only active on macOS".to_string())
    }

    pub async fn stop(_config: &AppConfig) -> Result<(), String> {
        Err("macOS Apple VZ backend is only active on macOS".to_string())
    }

    pub async fn sleep(_config: &AppConfig) -> Result<(), String> {
        Ok(())
    }

    pub async fn reclaim_disk(_config: &AppConfig) -> Result<ReclaimResult, String> {
        Err("macOS Apple VZ backend is only active on macOS".to_string())
    }
}

#[cfg(target_os = "macos")]
pub use platform::{
    command_exists, detect_external_sockets, detect_host_cpus, detect_host_ram_gb,
    find_bin_path, get_apfs_disk_info, is_socket_reachable, lima_instance_exists,
    provision_lima_vm, resolve_upstream_socket, slimdock_proxy_socket_path,
};

impl RuntimeBackend for MacVzBackend {
    fn active_distro_name(&self, config: &AppConfig) -> String {
        match &config.engine_mode {
            EngineMode::ExternalSocket(p) => p.clone(),
            _ => MANAGED_LIMA_NAME.to_string(),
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
    fn generates_apple_vz_lima_yaml() {
        let yaml = build_lima_vm_yaml(4, 4, 60, "10m", "3", "2GB", true);
        assert!(yaml.contains("vmType: \"vz\""));
        assert!(yaml.contains("mountType: \"virtiofs\""));
        assert!(yaml.contains("vmOpts:\n  vz:\n    rosetta:\n      enabled: true\n      binfmt: true"));
        assert!(yaml.contains("memory: \"4GiB\""));
        assert!(yaml.contains("\"containerd-snapshotter\": true"));
        assert!(yaml.contains("\"defaultKeepStorage\": \"2GB\""));
    }

    #[test]
    fn generates_macos_launch_agent_plist() {
        let plist_min =
            build_launch_agent_plist("/Applications/SlimDock.app/Contents/MacOS/slimdock", true);
        assert!(plist_min.contains("<string>com.slimdock.desktop</string>"));
        assert!(plist_min.contains("<string>--minimized</string>"));
        assert!(plist_min.contains("<true/>"));

        let plist_normal =
            build_launch_agent_plist("/Applications/SlimDock.app/Contents/MacOS/slimdock", false);
        assert!(!plist_normal.contains("--minimized"));
    }

    #[test]
    fn parses_lima_instance_status_json_lines() {
        let sample = "{\"name\":\"default\",\"status\":\"Stopped\"}\n{\"name\":\"slimdock\",\"status\":\"Running\"}\n";
        assert_eq!(
            parse_lima_instance_status(sample, "slimdock"),
            Some("Running".to_string())
        );
        assert_eq!(parse_lima_instance_status(sample, "missing"), None);
    }
}
