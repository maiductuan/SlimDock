use crate::engine::config::app_data_dir;
use crate::engine::{
    AppConfig, BoxFuture, EngineMode, EngineState, ProvisionProgress, ReclaimResult,
    RuntimeBackend, WslDistroInfo,
};
use futures_util::StreamExt;
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::os::windows::fs::MetadataExt;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;
use tokio::process::Command as AsyncCommand;
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

pub const CREATE_NO_WINDOW: u32 = 0x08000000;
pub const FILE_ATTRIBUTE_SPARSE_FILE: u32 = 0x0200;
pub const MANAGED_DISTRO_NAME: &str = "slimdock";

const START_SLIMDOCK_SCRIPT: &str = r#"#!/bin/sh
set -e
mkdir -p /var/run /var/log /run/containerd
if ! pgrep -x containerd >/dev/null 2>&1; then
  nohup setsid containerd </dev/null >/var/log/containerd.log 2>&1 &
  for i in $(seq 1 40); do
    [ -S /run/containerd/containerd.sock ] && break
    sleep 0.25
  done
fi
if ! pgrep -x dockerd >/dev/null 2>&1; then
  rm -f /var/run/docker.pid /var/run/docker.sock
  nohup setsid dockerd </dev/null >/var/log/dockerd.log 2>&1 &
  for i in $(seq 1 40); do
    [ -S /var/run/docker.sock ] && break
    sleep 0.25
  done
fi
"#;

pub struct WslBackend;

pub fn wsl_command() -> Command {
    let mut cmd = Command::new("wsl.exe");
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

pub fn wsl_async_command() -> AsyncCommand {
    let mut cmd = AsyncCommand::new("wsl.exe");
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

/// WSL2 metadata commands (`wsl --list -v`, `wsl --help`, `wsl --manage`) emit UTF-16LE.
/// Commands executed *inside* Linux (`wsl -d ... -- ...`) emit UTF-8.
pub fn decode_wsl_meta_output(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return String::new();
    }

    // UTF-16LE BOM check
    if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&u16s)
            .replace(['\0', '\r'], "")
            .trim()
            .to_string();
    }

    // Heuristic: alternating zero bytes typical of UTF-16LE ASCII text from wsl.exe
    let sample_len = bytes.len().min(64);
    let odd_zeros = bytes[..sample_len]
        .iter()
        .skip(1)
        .step_by(2)
        .filter(|&&b| b == 0)
        .count();

    if bytes.len() >= 4 && odd_zeros * 3 >= sample_len {
        let u16s: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&u16s)
            .replace(['\0', '\r'], "")
            .trim()
            .to_string();
    }

    String::from_utf8_lossy(bytes)
        .replace(['\0', '\r'], "")
        .trim()
        .to_string()
}

fn read_lxss_registry_paths() -> HashMap<String, PathBuf> {
    let mut map = HashMap::new();
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(lxss) = hkcu.open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Lxss") else {
        return map;
    };

    for subkey_name in lxss.enum_keys().flatten() {
        if let Ok(subkey) = lxss.open_subkey(&subkey_name) {
            let name: Result<String, _> = subkey.get_value("DistributionName");
            let base_path: Result<String, _> = subkey.get_value("BasePath");
            if let (Ok(dname), Ok(bpath)) = (name, base_path) {
                let clean = bpath.trim_start_matches(r"\\?\").to_string();
                map.insert(dname.to_ascii_lowercase(), PathBuf::from(clean));
            }
        }
    }
    map
}

pub fn get_vhdx_info(distro: &str) -> (Option<String>, Option<u64>, Option<bool>) {
    let paths = read_lxss_registry_paths();
    let Some(base) = paths.get(&distro.to_ascii_lowercase()) else {
        return (None, None, None);
    };
    let vhdx = base.join("ext4.vhdx");
    if !vhdx.exists() {
        return (Some(vhdx.to_string_lossy().to_string()), None, None);
    }
    match fs::metadata(&vhdx) {
        Ok(meta) => {
            let size = meta.len();
            let is_sparse = (meta.file_attributes() & FILE_ATTRIBUTE_SPARSE_FILE) != 0;
            (
                Some(vhdx.to_string_lossy().to_string()),
                Some(size),
                Some(is_sparse),
            )
        }
        Err(_) => (Some(vhdx.to_string_lossy().to_string()), None, None),
    }
}

pub fn distro_has_docker(distro: &str) -> bool {
    let out = wsl_command()
        .args(["-d", distro, "--", "sh", "-c", "command -v docker >/dev/null 2>&1"])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    matches!(out, Ok(s) if s.success())
}

pub fn distro_docker_running(distro: &str) -> bool {
    let out = wsl_command()
        .args([
            "-d",
            distro,
            "-u",
            "root",
            "--",
            "sh",
            "-c",
            "test -S /var/run/docker.sock && docker info >/dev/null 2>&1",
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    matches!(out, Ok(s) if s.success())
}

#[derive(Debug, Clone)]
struct ParsedWslRow {
    name: String,
    state: String,
    wsl_version: u8,
    is_default: bool,
}

fn parse_wsl_list_output(decoded: &str) -> Vec<ParsedWslRow> {
    let mut rows = Vec::new();
    for line in decoded.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("NAME")
            || trimmed.starts_with("Windows Subsystem")
            || trimmed.contains("---")
        {
            continue;
        }
        let is_default = trimmed.starts_with('*');
        let clean = trimmed.trim_start_matches('*').trim();
        let parts: Vec<&str> = clean.split_whitespace().collect();
        if parts.len() >= 3 {
            let version_str = parts.last().unwrap_or(&"2");
            let state_str = parts[parts.len() - 2];
            let name = parts[..parts.len() - 2].join(" ");
            let wsl_version = version_str.parse::<u8>().unwrap_or(2);
            rows.push(ParsedWslRow {
                name,
                state: state_str.to_string(),
                wsl_version,
                is_default,
            });
        }
    }
    rows
}

pub fn list_wsl_distros_sync(check_docker: bool) -> Result<Vec<WslDistroInfo>, String> {
    let output = wsl_command()
        .args(["--list", "-v"])
        .output()
        .map_err(|e| format!("Failed to invoke wsl.exe: {e}"))?;

    let decoded = decode_wsl_meta_output(&output.stdout);
    let decoded_err = decode_wsl_meta_output(&output.stderr);
    let combined_lower = format!("{decoded}\n{decoded_err}").to_ascii_lowercase();
    if combined_lower.contains("no installed distributions") {
        return Ok(vec![]);
    }

    let parsed = parse_wsl_list_output(&decoded);
    if !output.status.success() && parsed.is_empty() {
        if combined_lower.contains("not enabled") || combined_lower.contains("0x80370102") {
            return Err(format!("WSL2 is not enabled: {decoded} {decoded_err}"));
        }
        return Ok(vec![]);
    }

    let lxss_paths = read_lxss_registry_paths();

    let mut result = Vec::with_capacity(parsed.len());
    for row in parsed {
        let (vhdx_path, vhdx_size_bytes, is_sparse) =
            if let Some(base) = lxss_paths.get(&row.name.to_ascii_lowercase()) {
                let vhdx = base.join("ext4.vhdx");
                if let Ok(meta) = fs::metadata(&vhdx) {
                    (
                        Some(vhdx.to_string_lossy().to_string()),
                        Some(meta.len()),
                        Some((meta.file_attributes() & FILE_ATTRIBUTE_SPARSE_FILE) != 0),
                    )
                } else {
                    (Some(vhdx.to_string_lossy().to_string()), None, None)
                }
            } else {
                (None, None, None)
            };

        let has_docker = if check_docker
            && row.wsl_version == 2
            && row.state.eq_ignore_ascii_case("Running")
        {
            distro_has_docker(&row.name)
        } else {
            row.name.eq_ignore_ascii_case(MANAGED_DISTRO_NAME)
        };

        result.push(WslDistroInfo {
            name: row.name,
            state: row.state,
            wsl_version: row.wsl_version,
            is_default: row.is_default,
            vhdx_path,
            vhdx_size_bytes,
            is_sparse,
            has_docker,
        });
    }

    Ok(result)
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

async fn resolve_alpine_rootfs_url() -> (String, String) {
    let arch = if cfg!(target_arch = "aarch64") {
        "aarch64"
    } else {
        "x86_64"
    };
    let latest_base = format!("https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/{arch}");
    let v321_base = format!("https://dl-cdn.alpinelinux.org/alpine/v3.21/releases/{arch}");
    let fallback_file = format!("alpine-minirootfs-3.21.3-{arch}.tar.gz");
    let suffix = format!("-{arch}.tar.gz");

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
    {
        Ok(c) => c,
        Err(_) => return (format!("{v321_base}/{fallback_file}"), fallback_file),
    };

    for base_url in [&latest_base, &v321_base] {
        if let Ok(resp) = client.get(format!("{base_url}/latest-releases.yaml")).send().await {
            if resp.status().is_success() {
                if let Ok(body) = resp.text().await {
                    for line in body.lines() {
                        let trimmed = line.trim();
                        if let Some(file_part) = trimmed.strip_prefix("file:") {
                            let fname = file_part.trim();
                            if fname.starts_with("alpine-minirootfs-") && fname.ends_with(&suffix) {
                                return (format!("{base_url}/{fname}"), fname.to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    (format!("{v321_base}/{fallback_file}"), fallback_file)
}

pub fn sanitize_wsl_script(script: &str) -> String {
    script.replace("\r\n", "\n").replace('\r', "")
}

async fn run_wsl_root_script(distro: &str, script: &str) -> Result<String, String> {
    let mut clean_script = sanitize_wsl_script(script);
    if !clean_script.ends_with('\n') {
        clean_script.push('\n');
    }

    let mut child = wsl_async_command()
        .args(["-d", distro, "-u", "root", "--", "sh", "-s"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to spawn script in {distro}: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(clean_script.as_bytes())
            .await
            .map_err(|e| format!("Failed to write script stdin in {distro}: {e}"))?;
        stdin
            .shutdown()
            .await
            .map_err(|e| format!("Failed to close script stdin in {distro}: {e}"))?;
    }

    let output = child
        .wait_with_output()
        .await
        .map_err(|e| format!("Failed to execute script in {distro}: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if output.status.success() {
        Ok(stdout)
    } else {
        Err(format!(
            "WSL script failed (exit {:?}): {} {}",
            output.status.code(),
            stderr,
            stdout
        ))
    }
}

pub async fn set_distro_sparse(distro: &str, enable: bool) -> Result<bool, String> {
    let _ = wsl_async_command()
        .args(["--terminate", distro])
        .output()
        .await;

    let flag = if enable { "true" } else { "false" };
    let out = wsl_async_command()
        .args(["--manage", distro, "--set-sparse", flag])
        .output()
        .await
        .map_err(|e| format!("Failed to run wsl --manage: {e}"))?;

    if out.status.success() {
        return Ok(enable);
    }

    let retry = wsl_async_command()
        .args(["--manage", distro, "--set-sparse", flag, "--allow-unsafe"])
        .output()
        .await
        .map_err(|e| format!("Failed to run wsl --manage --allow-unsafe: {e}"))?;

    if retry.status.success() {
        Ok(enable)
    } else {
        let msg = decode_wsl_meta_output(&retry.stderr);
        let msg_out = decode_wsl_meta_output(&retry.stdout);
        Err(format!("Failed to set sparse={flag} on {distro}: {msg} {msg_out}"))
    }
}

pub async fn provision_alpine_vm(
    app: Option<&AppHandle>,
    config: &AppConfig,
    force_reinstall: bool,
) -> Result<(), String> {
    let total_steps = 7;
    emit_progress(app, 1, total_steps, "Checking existing slimdock Micro-VM...");

    let distros = tokio::task::spawn_blocking(|| list_wsl_distros_sync(false))
        .await
        .map_err(|e| format!("Task join error: {e}"))??;

    let already_exists = distros
        .iter()
        .any(|d| d.name.eq_ignore_ascii_case(MANAGED_DISTRO_NAME));

    if already_exists && force_reinstall {
        emit_progress(app, 1, total_steps, "Unregistering existing slimdock Micro-VM...");
        let _ = wsl_async_command()
            .args(["--unregister", MANAGED_DISTRO_NAME])
            .output()
            .await;
    }

    if !already_exists || force_reinstall {
        emit_progress(app, 2, total_steps, "Downloading Alpine Linux minirootfs (~3.5 MB)...");
        let cache_dir = app_data_dir().join("cache");
        let vm_dir = app_data_dir().join("vm").join(MANAGED_DISTRO_NAME);
        fs::create_dir_all(&cache_dir).map_err(|e| format!("Failed to create cache dir: {e}"))?;
        fs::create_dir_all(&vm_dir).map_err(|e| format!("Failed to create VM dir: {e}"))?;

        let (url, filename) = resolve_alpine_rootfs_url().await;
        let tar_path = cache_dir.join(&filename);

        if !tar_path.exists() {
            let tmp_path = cache_dir.join(format!("{filename}.tmp"));
            let client = reqwest::Client::builder()
                .timeout(Duration::from_secs(120))
                .build()
                .map_err(|e| format!("HTTP client error: {e}"))?;
            let resp = client
                .get(&url)
                .send()
                .await
                .map_err(|e| format!("Failed to download Alpine rootfs: {e}"))?;
            if !resp.status().is_success() {
                return Err(format!("Alpine mirror returned HTTP {}", resp.status()));
            }
            let mut file = fs::File::create(&tmp_path)
                .map_err(|e| format!("Failed to create temp Alpine tarball: {e}"))?;
            let mut stream = resp.bytes_stream();
            let mut total_bytes = 0u64;
            while let Some(chunk) = stream.next().await {
                let chunk = chunk.map_err(|e| format!("Download stream error: {e}"))?;
                file.write_all(&chunk)
                    .map_err(|e| format!("Failed to write Alpine tarball: {e}"))?;
                total_bytes += chunk.len() as u64;
            }
            file.flush()
                .map_err(|e| format!("Failed to flush Alpine tarball: {e}"))?;
            drop(file);

            if total_bytes == 0 {
                let _ = fs::remove_file(&tmp_path);
                return Err("Downloaded Alpine tarball was empty".to_string());
            }
            fs::rename(&tmp_path, &tar_path)
                .map_err(|e| format!("Failed to finalize Alpine tarball: {e}"))?;
        }

        emit_progress(app, 3, total_steps, "Importing WSL2 Alpine Micro-VM & enabling Sparse VHD...");
        let vm_dir_str = vm_dir.to_string_lossy().to_string();
        let tar_str = tar_path.to_string_lossy().to_string();
        let import_out = wsl_async_command()
            .args([
                "--import",
                MANAGED_DISTRO_NAME,
                &vm_dir_str,
                &tar_str,
                "--version",
                "2",
            ])
            .output()
            .await
            .map_err(|e| format!("Failed to import WSL distro: {e}"))?;

        if !import_out.status.success() {
            let err_msg = decode_wsl_meta_output(&import_out.stderr);
            let out_msg = decode_wsl_meta_output(&import_out.stdout);
            return Err(format!("wsl --import failed: {err_msg} {out_msg}"));
        }

        let _ = set_distro_sparse(MANAGED_DISTRO_NAME, true).await;
    }

    emit_progress(
        app,
        4,
        total_steps,
        "Installing Docker Engine, Compose, Buildx & util-linux (fstrim)...",
    );
    run_wsl_root_script(
        MANAGED_DISTRO_NAME,
        "apk update && apk add --no-cache docker docker-cli-compose docker-cli-buildx util-linux socat ca-certificates",
    )
    .await?;

    emit_progress(
        app,
        5,
        total_steps,
        "Configuring log rotation, containerd snapshotter & BuildKit GC...",
    );

    let daemon_json = serde_json::json!({
        "log-driver": "json-file",
        "log-opts": {
            "max-size": config.log_max_size,
            "max-file": config.log_max_file
        },
        "features": {
            "buildkit": true,
            "containerd-snapshotter": true
        },
        "builder": {
            "gc": {
                "enabled": true,
                "defaultKeepStorage": config.buildkit_gc_keep_storage
            }
        },
        "hosts": ["unix:///var/run/docker.sock"]
    });
    let daemon_json_str = serde_json::to_string_pretty(&daemon_json)
        .map_err(|e| format!("JSON serialize error: {e}"))?;

    let wsl_conf = r#"[boot]
systemd=false

[automount]
enabled=true
options="metadata"

[interop]
enabled=true
"#;

    let setup_cmd = format!(
        "mkdir -p /etc/docker /usr/local/bin && cat << 'EOF' > /etc/wsl.conf\n{wsl_conf}\nEOF\ncat << 'EOF' > /etc/docker/daemon.json\n{daemon_json_str}\nEOF\ncat << 'EOF' > /usr/local/bin/start-slimdock.sh\n{START_SLIMDOCK_SCRIPT}\nEOF\nchmod +x /usr/local/bin/start-slimdock.sh"
    );
    run_wsl_root_script(MANAGED_DISTRO_NAME, &setup_cmd).await?;

    emit_progress(app, 6, total_steps, "Starting ultra-lightweight Docker Engine...");
    start_managed_alpine().await?;
    emit_progress(app, 7, total_steps, "SlimDock Alpine Micro-VM is ready!");
    Ok(())
}

async fn start_managed_alpine() -> Result<(), String> {
    let start_cmd = format!(
        "mkdir -p /usr/local/bin && cat << 'EOF' > /usr/local/bin/start-slimdock.sh\n{START_SLIMDOCK_SCRIPT}\nEOF\nchmod +x /usr/local/bin/start-slimdock.sh && /usr/local/bin/start-slimdock.sh"
    );
    run_wsl_root_script(MANAGED_DISTRO_NAME, &start_cmd).await?;

    for _ in 0..30 {
        let check = tokio::task::spawn_blocking(|| distro_docker_running(MANAGED_DISTRO_NAME))
            .await
            .unwrap_or(false);
        if check {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }

    let log_tail = run_wsl_root_script(
        MANAGED_DISTRO_NAME,
        "tail -n 20 /var/log/dockerd.log 2>/dev/null || true",
    )
    .await
    .unwrap_or_default();

    if log_tail.is_empty() {
        Err("Timed out waiting for dockerd in slimdock Micro-VM".to_string())
    } else {
        Err(format!(
            "Timed out waiting for dockerd in slimdock Micro-VM. Last dockerd.log lines:\n{log_tail}"
        ))
    }
}

pub async fn start_distro_docker(config: &AppConfig) -> Result<(), String> {
    match &config.engine_mode {
        EngineMode::ManagedAlpine => start_managed_alpine().await,
        EngineMode::WslDistro(name) => {
            let ready = tokio::task::spawn_blocking({
                let name = name.clone();
                move || distro_docker_running(&name)
            })
            .await
            .unwrap_or(false);
            if ready {
                return Ok(());
            }

            let start_cmd = "if command -v systemctl >/dev/null 2>&1 && systemctl is-system-running >/dev/null 2>&1; then systemctl start docker; elif command -v service >/dev/null 2>&1; then service docker start; fi";
            let _ = run_wsl_root_script(name, start_cmd).await;

            for _ in 0..20 {
                tokio::time::sleep(Duration::from_millis(500)).await;
                let ok = tokio::task::spawn_blocking({
                    let name = name.clone();
                    move || distro_docker_running(&name)
                })
                .await
                .unwrap_or(false);
                if ok {
                    return Ok(());
                }
            }
            Err(format!("Docker daemon did not become ready inside WSL2 distro '{name}'"))
        }
        EngineMode::NativeLinux | EngineMode::ExternalSocket(_) => start_managed_alpine().await,
    }
}

pub async fn stop_distro_docker(config: &AppConfig) -> Result<(), String> {
    match &config.engine_mode {
        EngineMode::ManagedAlpine => {
            let _ = run_wsl_root_script(
                MANAGED_DISTRO_NAME,
                "pkill -TERM dockerd >/dev/null 2>&1 || true; sleep 1; pkill -TERM containerd >/dev/null 2>&1 || true",
            )
            .await;
            let _ = wsl_async_command()
                .args(["--terminate", MANAGED_DISTRO_NAME])
                .output()
                .await;
            Ok(())
        }
        EngineMode::WslDistro(_) | EngineMode::NativeLinux | EngineMode::ExternalSocket(_) => {
            // Never kill user's general-purpose Ubuntu/WSL distro from SlimDock
            Ok(())
        }
    }
}

pub async fn run_fstrim_on_distro(distro: &str) -> Result<ReclaimResult, String> {
    let (_, before_opt, sparse_opt) = tokio::task::spawn_blocking({
        let d = distro.to_string();
        move || get_vhdx_info(&d)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?;

    let vhdx_before = before_opt.unwrap_or(0);
    let trimmed_output = run_wsl_root_script(distro, "fstrim -v /").await?;

    tokio::time::sleep(Duration::from_millis(700)).await;

    let (_, after_opt, sparse_after) = tokio::task::spawn_blocking({
        let d = distro.to_string();
        move || get_vhdx_info(&d)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?;

    let vhdx_after = after_opt.unwrap_or(vhdx_before);
    let reclaimed_bytes = vhdx_before.saturating_sub(vhdx_after);

    Ok(ReclaimResult {
        trimmed_output,
        vhdx_before_bytes: vhdx_before,
        vhdx_after_bytes: vhdx_after,
        reclaimed_bytes,
        is_sparse: sparse_after.or(sparse_opt).unwrap_or(false),
    })
}

impl RuntimeBackend for WslBackend {
    fn active_distro_name(&self, config: &AppConfig) -> String {
        match &config.engine_mode {
            EngineMode::WslDistro(name) => name.clone(),
            EngineMode::ManagedAlpine
            | EngineMode::NativeLinux
            | EngineMode::ExternalSocket(_) => MANAGED_DISTRO_NAME.to_string(),
        }
    }

    fn status<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, EngineState> {
        Box::pin(async move {
            let distro = self.active_distro_name(config);
            let distros = tokio::task::spawn_blocking(|| list_wsl_distros_sync(false))
                .await
                .map_err(|e| format!("Task join error: {e}"))??;

            let Some(found) = distros
                .iter()
                .find(|d| d.name.eq_ignore_ascii_case(&distro))
            else {
                return Ok(EngineState::NotInstalled);
            };

            if !found.state.eq_ignore_ascii_case("Running") {
                return Ok(if matches!(config.engine_mode, EngineMode::ManagedAlpine) {
                    EngineState::Sleeping
                } else {
                    EngineState::Stopped
                });
            }

            let running = tokio::task::spawn_blocking(move || distro_docker_running(&distro))
                .await
                .unwrap_or(false);

            if running {
                Ok(EngineState::Running)
            } else {
                Ok(EngineState::Stopped)
            }
        })
    }

    fn start<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, ()> {
        Box::pin(async move { start_distro_docker(config).await })
    }

    fn stop<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, ()> {
        Box::pin(async move { stop_distro_docker(config).await })
    }

    fn sleep<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, ()> {
        Box::pin(async move { stop_distro_docker(config).await })
    }

    fn reclaim_disk<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, ReclaimResult> {
        Box::pin(async move {
            let distro = self.active_distro_name(config);
            run_fstrim_on_distro(&distro).await
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_utf16le_with_bom() {
        let text = "  NAME      STATE           VERSION\r\n* Ubuntu    Running         2\r\n";
        let mut bytes = vec![0xFF, 0xFE];
        for unit in text.encode_utf16() {
            bytes.extend_from_slice(&unit.to_le_bytes());
        }
        let decoded = decode_wsl_meta_output(&bytes);
        assert!(decoded.contains("Ubuntu"));
        assert!(!decoded.contains('\r'));
        assert!(!decoded.contains('\0'));
    }

    #[test]
    fn decodes_utf16le_without_bom() {
        let text = "Ubuntu Running 2";
        let mut bytes = Vec::new();
        for unit in text.encode_utf16() {
            bytes.extend_from_slice(&unit.to_le_bytes());
        }
        assert_eq!(decode_wsl_meta_output(&bytes), "Ubuntu Running 2");
    }

    #[test]
    fn parses_wsl_list_rows() {
        let sample = "  NAME            STATE           VERSION\n* Ubuntu          Running         2\n  slimdock        Stopped         2\n";
        let rows = parse_wsl_list_output(sample);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].name, "Ubuntu");
        assert_eq!(rows[0].state, "Running");
        assert_eq!(rows[0].wsl_version, 2);
        assert!(rows[0].is_default);
        assert_eq!(rows[1].name, "slimdock");
        assert_eq!(rows[1].state, "Stopped");
        assert!(!rows[1].is_default);
    }

    #[test]
    fn strips_crlf_from_wsl_scripts() {
        let crlf = "for i in 1 2; do\r\n  echo $i\r\ndone\r\n";
        let clean = sanitize_wsl_script(crlf);
        assert!(!clean.contains('\r'));
        assert_eq!(clean, "for i in 1 2; do\n  echo $i\ndone\n");
        assert!(!sanitize_wsl_script(START_SLIMDOCK_SCRIPT).contains('\r'));
    }
}
