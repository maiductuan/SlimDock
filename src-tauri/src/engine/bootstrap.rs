use crate::engine::{current_platform, current_platform_label, AppConfig};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum BootstrapAction {
    InstallWsl2,
    RebootRequired,
    ProvisionAll,
    InstallCliOnly,
    Ready,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvironmentStatus {
    pub platform: String,
    pub platform_label: String,
    pub wsl_installed: bool,
    pub wsl2_ready: bool,
    pub wsl_version_info: Option<String>,
    pub needs_reboot: bool,
    pub pending_setup_after_reboot: bool,
    pub has_managed_vm: bool,
    pub existing_docker_distros: Vec<String>,
    pub wslconfig_exists: bool,
    pub wslconfig_optimized: bool,
    pub host_ram_gb: u64,
    pub recommended_ram_gb: u64,
    pub docker_cli_installed: bool,
    pub docker_cli_path: Option<String>,
    pub docker_compose_installed: bool,
    pub docker_buildx_installed: bool,
    pub slimdock_bin_in_path: bool,
    pub recommended_action: BootstrapAction,
    pub issues: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SetupProgress {
    pub phase: String,
    pub step: u32,
    pub total: u32,
    pub message: String,
    pub percent: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WslInstallOutcome {
    pub wsl2_ready: bool,
    pub needs_reboot: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CliInstallResult {
    pub docker_exe_path: String,
    pub compose_installed: bool,
    pub buildx_installed: bool,
    pub path_updated: bool,
    pub warnings: Vec<String>,
}

pub fn recommended_wsl_ram_gb(host_gb: u64) -> u64 {
    if host_gb == 0 {
        return 4;
    }
    (host_gb / 4).clamp(2, 6)
}

pub fn classify_recommended_action(
    wsl2_ready: bool,
    needs_reboot: bool,
    has_managed_vm: bool,
    has_existing_docker: bool,
    docker_cli_installed: bool,
    docker_compose_installed: bool,
) -> BootstrapAction {
    if needs_reboot && !wsl2_ready {
        return BootstrapAction::RebootRequired;
    }
    if !wsl2_ready {
        return BootstrapAction::InstallWsl2;
    }
    if !has_managed_vm && !has_existing_docker {
        return BootstrapAction::ProvisionAll;
    }
    if !docker_cli_installed || !docker_compose_installed {
        return BootstrapAction::InstallCliOnly;
    }
    BootstrapAction::Ready
}

pub fn parse_latest_docker_zip_from_html(html: &str) -> Option<String> {
    let mut best: Option<((u32, u32, u32), String)> = None;
    let mut rest = html;
    while let Some(idx) = rest.find("docker-") {
        rest = &rest[idx..];
        if let Some(end) = rest.find(".zip") {
            let candidate = &rest[..end + 4];
            if candidate.len() <= 24 {
                if let Some(ver_str) = candidate
                    .strip_prefix("docker-")
                    .and_then(|s| s.strip_suffix(".zip"))
                {
                    let nums: Vec<u32> = ver_str
                        .split('.')
                        .filter_map(|p| p.parse::<u32>().ok())
                        .collect();
                    if nums.len() == 3 && ver_str.chars().all(|c| c.is_ascii_digit() || c == '.') {
                        let ver = (nums[0], nums[1], nums[2]);
                        if best.as_ref().map(|(b, _)| ver > *b).unwrap_or(true) {
                            best = Some((ver, candidate.to_string()));
                        }
                    }
                }
            }
            rest = &rest[7..];
        } else {
            break;
        }
    }
    best.map(|(_, fname)| fname)
}

pub fn append_dir_to_path_value(existing: &str, dir: &str) -> (String, bool) {
    let norm_dir = dir.trim().trim_end_matches(['\\', '/']);
    let already = existing.split(';').any(|entry| {
        let norm_entry = entry.trim().trim_end_matches(['\\', '/']);
        !norm_entry.is_empty() && norm_entry.eq_ignore_ascii_case(norm_dir)
    });
    if already {
        return (existing.to_string(), false);
    }
    let trimmed = existing.trim_end_matches(';');
    let updated = if trimmed.is_empty() {
        dir.to_string()
    } else {
        format!("{trimmed};{dir}")
    };
    (updated, true)
}

fn emit_setup_progress(
    app: Option<&AppHandle>,
    phase: &str,
    step: u32,
    total: u32,
    message: &str,
) {
    if let Some(handle) = app {
        let percent = if total == 0 {
            0
        } else {
            ((step as f32 / total as f32) * 100.0).round().min(100.0) as u8
        };
        let _ = handle.emit(
            "setup-progress",
            SetupProgress {
                phase: phase.to_string(),
                step,
                total,
                message: message.to_string(),
                percent,
            },
        );
    }
}

#[cfg(target_os = "windows")]
mod imp {
    use super::*;
    use crate::engine::config::{
        app_data_dir, load_wsl_config, save_wsl_config, wslconfig_path,
    };
    use crate::engine::wsl::{
        decode_wsl_meta_output, list_wsl_distros_sync, provision_alpine_vm, CREATE_NO_WINDOW,
        MANAGED_DISTRO_NAME,
    };
    use crate::engine::WslConfigSettings;
    use futures_util::StreamExt;
    use std::fs;
    use std::io::Write;
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};
    use std::time::Duration;
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, REG_EXPAND_SZ};
    use winreg::{RegKey, RegValue};

    const DOCKER_STATIC_BASE_URL: &str = "https://download.docker.com/win/static/stable/x86_64";
    const FALLBACK_DOCKER_ZIP: &str = "docker-28.1.1.zip";
    const COMPOSE_RELEASE_URL: &str =
        "https://github.com/docker/compose/releases/latest/download/docker-compose-windows-x86_64.exe";
    const BUILDX_API_URL: &str = "https://api.github.com/repos/docker/buildx/releases/latest";

    #[repr(C)]
    #[allow(non_snake_case)]
    struct MemoryStatusEx {
        dwLength: u32,
        dwMemoryLoad: u32,
        ullTotalPhys: u64,
        ullAvailPhys: u64,
        ullTotalPageFile: u64,
        ullAvailPageFile: u64,
        ullTotalVirtual: u64,
        ullAvailVirtual: u64,
        ullAvailExtendedVirtual: u64,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalMemoryStatusEx(lpBuffer: *mut MemoryStatusEx) -> i32;
    }

    #[link(name = "user32")]
    extern "system" {
        fn SendMessageTimeoutW(
            hwnd: isize,
            msg: u32,
            wparam: usize,
            lparam: *const u16,
            flags: u32,
            timeout: u32,
            lpdw_result: *mut usize,
        ) -> usize;
    }

    pub fn detect_host_ram_gb() -> u64 {
        let mut status = MemoryStatusEx {
            dwLength: std::mem::size_of::<MemoryStatusEx>() as u32,
            dwMemoryLoad: 0,
            ullTotalPhys: 0,
            ullAvailPhys: 0,
            ullTotalPageFile: 0,
            ullAvailPageFile: 0,
            ullTotalVirtual: 0,
            ullAvailVirtual: 0,
            ullAvailExtendedVirtual: 0,
        };
        let ok = unsafe { GlobalMemoryStatusEx(&mut status) };
        if ok != 0 && status.ullTotalPhys > 0 {
            ((status.ullTotalPhys as f64) / (1024.0 * 1024.0 * 1024.0)).round() as u64
        } else {
            16
        }
    }

    pub fn slimdock_bin_dir() -> PathBuf {
        app_data_dir().join("bin")
    }

    pub fn docker_cli_plugins_dir() -> PathBuf {
        dirs::home_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join(".docker")
            .join("cli-plugins")
    }

    fn no_window_cmd(program: &str) -> Command {
        let mut cmd = Command::new(program);
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd
    }

    fn probe_wsl2() -> (bool, bool, Option<String>) {
        let ver_out = no_window_cmd("wsl.exe").arg("--version").output();
        let status_out = no_window_cmd("wsl.exe").arg("--status").output();

        let spawned = ver_out.is_ok() || status_out.is_ok();
        if !spawned {
            return (false, false, None);
        }

        let mut version_summary: Option<String> = None;
        let mut ver_ok = false;
        if let Ok(out) = ver_out {
            let text = format!(
                "{}\n{}",
                decode_wsl_meta_output(&out.stdout),
                decode_wsl_meta_output(&out.stderr)
            );
            if out.status.success() {
                let mut wsl_ver = None;
                let mut kernel_ver = None;
                for line in text.lines() {
                    let lower = line.to_ascii_lowercase();
                    if let Some((_, val)) = line.split_once(':') {
                        let v = val.trim();
                        if lower.contains("wsl version") && wsl_ver.is_none() {
                            wsl_ver = Some(v.to_string());
                        } else if lower.contains("kernel version") && kernel_ver.is_none() {
                            kernel_ver = Some(v.to_string());
                        }
                    }
                }
                if wsl_ver.is_some() || kernel_ver.is_some() {
                    ver_ok = true;
                    version_summary = Some(match (wsl_ver, kernel_ver) {
                        (Some(w), Some(k)) => format!("WSL {w} · Kernel {k}"),
                        (Some(w), None) => format!("WSL {w}"),
                        (None, Some(k)) => format!("Kernel {k}"),
                        (None, None) => String::new(),
                    });
                }
            }
        }

        let mut status_ok = false;
        let mut explicit_blocker = false;
        if let Ok(out) = status_out {
            let text = format!(
                "{}\n{}",
                decode_wsl_meta_output(&out.stdout),
                decode_wsl_meta_output(&out.stderr)
            );
            let lower = text.to_ascii_lowercase();
            let blocker_phrases = [
                "not enabled",
                "0x80370102",
                "kernel component",
                "update to its kernel",
                "virtual machine platform",
                "wsl --install",
                "enable the optional feature",
            ];
            if blocker_phrases.iter().any(|p| lower.contains(p)) {
                explicit_blocker = true;
            }
            if out.status.success() && !explicit_blocker {
                status_ok = true;
            }
        }

        let wsl2_ready = (ver_ok || status_ok) && !explicit_blocker;
        (true, wsl2_ready, version_summary)
    }

    fn check_windows_reboot_pending() -> bool {
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        let cbs_pending = hklm
            .open_subkey(
                r"SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending",
            )
            .is_ok();
        let wu_pending = hklm
            .open_subkey(
                r"SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired",
            )
            .is_ok();
        cbs_pending || wu_pending
    }

    fn find_docker_cli_path() -> Option<String> {
        let local_exe = slimdock_bin_dir().join("docker.exe");
        if local_exe.exists() {
            return Some(local_exe.to_string_lossy().to_string());
        }
        let out = no_window_cmd("where.exe").arg("docker").output().ok()?;
        if !out.status.success() {
            return None;
        }
        let first = String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty() && l.to_ascii_lowercase().ends_with("docker.exe"))?
            .to_string();
        Some(first)
    }

    fn check_cli_plugin(docker_exe: Option<&str>, plugin_filename: &str, subcommand: &str) -> bool {
        let plugin_path = docker_cli_plugins_dir().join(plugin_filename);
        if plugin_path.exists() {
            return true;
        }
        if let Some(exe) = docker_exe {
            let ok = no_window_cmd(exe)
                .args([subcommand, "version"])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            if ok {
                return true;
            }
        }
        false
    }

    fn is_dir_in_user_path(dir: &Path) -> bool {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let Ok(env_key) = hkcu.open_subkey("Environment") else {
            return false;
        };
        let path_val: String = env_key.get_value("Path").unwrap_or_default();
        let target = dir.to_string_lossy();
        let (_, changed) = append_dir_to_path_value(&path_val, &target);
        !changed
    }

    fn ensure_dir_in_user_path(dir: &Path) -> Result<bool, String> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (env_key, _) = hkcu
            .create_subkey("Environment")
            .map_err(|e| format!("Failed to open HKCU\\Environment: {e}"))?;

        let existing: String = env_key.get_value("Path").unwrap_or_default();
        let target_str = dir.to_string_lossy().to_string();
        let (updated, changed) = append_dir_to_path_value(&existing, &target_str);
        if !changed {
            return Ok(false);
        }

        let mut utf16: Vec<u16> = updated.encode_utf16().collect();
        utf16.push(0);
        let bytes: Vec<u8> = utf16.iter().flat_map(|u| u.to_le_bytes()).collect();
        let reg_val = RegValue {
            bytes,
            vtype: REG_EXPAND_SZ,
        };
        env_key
            .set_raw_value("Path", &reg_val)
            .map_err(|e| format!("Failed to update user PATH: {e}"))?;

        let env_wide: Vec<u16> = "Environment\0".encode_utf16().collect();
        let mut res: usize = 0;
        unsafe {
            SendMessageTimeoutW(
                0xFFFF, // HWND_BROADCAST
                0x001A, // WM_SETTINGCHANGE
                0,
                env_wide.as_ptr(),
                0x0002, // SMTO_ABORTIFHUNG
                5000,
                &mut res,
            );
        }

        Ok(true)
    }

    pub fn check_environment_status(config: &AppConfig) -> EnvironmentStatus {
        let host_ram_gb = detect_host_ram_gb();
        let recommended_ram_gb = recommended_wsl_ram_gb(host_ram_gb);
        let (wsl_installed, wsl2_ready, wsl_version_info) = probe_wsl2();
        let reg_reboot = check_windows_reboot_pending();
        let needs_reboot = !wsl2_ready && (config.pending_setup_after_reboot || reg_reboot);

        let mut has_managed_vm = false;
        let mut existing_docker_distros = Vec::new();
        if wsl2_ready {
            if let Ok(distros) = list_wsl_distros_sync(true) {
                for d in distros {
                    if d.name.eq_ignore_ascii_case(MANAGED_DISTRO_NAME) {
                        has_managed_vm = true;
                    } else if d.has_docker {
                        existing_docker_distros.push(d.name);
                    }
                }
            }
        }

        let wsl_cfg_path = wslconfig_path();
        let wslconfig_exists = wsl_cfg_path.exists();
        let wslconfig_optimized = if wslconfig_exists {
            let parsed = load_wsl_config();
            parsed.sparse_vhd && !parsed.auto_memory_reclaim.trim().is_empty()
        } else {
            false
        };

        let docker_cli_path = find_docker_cli_path();
        let docker_cli_installed = docker_cli_path.is_some();
        let docker_compose_installed =
            check_cli_plugin(docker_cli_path.as_deref(), "docker-compose.exe", "compose");
        let docker_buildx_installed =
            check_cli_plugin(docker_cli_path.as_deref(), "docker-buildx.exe", "buildx");
        let slimdock_bin_in_path = is_dir_in_user_path(&slimdock_bin_dir());

        let mut issues = Vec::new();
        if !wsl_installed {
            issues.push("WSL2 is not installed on this Windows machine.".to_string());
        } else if needs_reboot {
            issues.push(
                "Windows needs a reboot to complete WSL2 / Virtual Machine Platform activation."
                    .to_string(),
            );
        } else if !wsl2_ready {
            issues.push("WSL2 kernel or Virtual Machine Platform is not enabled.".to_string());
        }
        if !wslconfig_optimized {
            issues.push(format!(
                ".wslconfig is missing anti-bloat optimization (recommended {}GB RAM cap + Sparse VHD).",
                recommended_ram_gb
            ));
        }
        if wsl2_ready && !has_managed_vm && existing_docker_distros.is_empty() {
            issues.push(
                "No Docker engine found. SlimDock will provision the ~45 MB Alpine Micro-VM."
                    .to_string(),
            );
        }
        if !docker_cli_installed {
            issues.push("Windows Docker CLI (`docker.exe`) is not installed.".to_string());
        }
        if !docker_compose_installed {
            issues.push("Docker Compose v2 plugin (`docker compose`) is missing.".to_string());
        }

        let recommended_action = classify_recommended_action(
            wsl2_ready,
            needs_reboot,
            has_managed_vm,
            !existing_docker_distros.is_empty(),
            docker_cli_installed,
            docker_compose_installed,
        );

        EnvironmentStatus {
            platform: current_platform().to_string(),
            platform_label: current_platform_label().to_string(),
            wsl_installed,
            wsl2_ready,
            wsl_version_info,
            needs_reboot,
            pending_setup_after_reboot: config.pending_setup_after_reboot,
            has_managed_vm,
            existing_docker_distros,
            wslconfig_exists,
            wslconfig_optimized,
            host_ram_gb,
            recommended_ram_gb,
            docker_cli_installed,
            docker_cli_path,
            docker_compose_installed,
            docker_buildx_installed,
            slimdock_bin_in_path,
            recommended_action,
            issues,
        }
    }

    pub fn ensure_optimal_wslconfig() -> Result<(), String> {
        let host_ram_gb = detect_host_ram_gb();
        let rec_ram = recommended_wsl_ram_gb(host_ram_gb);
        let path = wslconfig_path();

        let settings = if path.exists() {
            let mut existing = load_wsl_config();
            existing.sparse_vhd = true;
            if existing.auto_memory_reclaim.trim().is_empty() {
                existing.auto_memory_reclaim = "gradual".to_string();
            }
            existing
        } else {
            WslConfigSettings {
                memory: format!("{rec_ram}GB"),
                processors: None,
                swap: "1GB".to_string(),
                auto_memory_reclaim: "gradual".to_string(),
                sparse_vhd: true,
            }
        };

        save_wsl_config(&settings)
    }

    pub async fn install_wsl2_elevated(app: Option<&AppHandle>) -> Result<WslInstallOutcome, String> {
        emit_setup_progress(
            app,
            "wsl2",
            1,
            3,
            "Requesting Administrator permission (UAC) to install WSL2...",
        );

        let ps_script = r#"
$ErrorActionPreference = 'Continue'
wsl.exe --install --no-distribution
if ($LASTEXITCODE -ne 0) {
    dism.exe /online /enable-feature /featurename:Microsoft-Windows-Subsystem-Linux /all /norestart | Out-Null
    dism.exe /online /enable-feature /featurename:VirtualMachinePlatform /all /norestart | Out-Null
    wsl.exe --set-default-version 2 | Out-Null
}
"#;
        let tmp_script = app_data_dir().join("cache").join("install-wsl2.ps1");
        if let Some(parent) = tmp_script.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create cache dir: {e}"))?;
        }
        fs::write(&tmp_script, ps_script)
            .map_err(|e| format!("Failed to write WSL2 setup script: {e}"))?;

        let script_str = tmp_script.to_string_lossy().replace('\'', "''");
        let launcher_cmd = format!(
            "$p = Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','{}' -Verb RunAs -Wait -PassThru; exit $p.ExitCode",
            script_str
        );

        emit_setup_progress(
            app,
            "wsl2",
            2,
            3,
            "Enabling WSL2 & Virtual Machine Platform (this may take 1-2 minutes)...",
        );

        let output = tokio::task::spawn_blocking(move || {
            no_window_cmd("powershell.exe")
                .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &launcher_cmd])
                .output()
        })
        .await
        .map_err(|e| format!("Task join error: {e}"))?
        .map_err(|e| format!("Failed to launch elevated WSL2 installer: {e}"))?;

        let _ = fs::remove_file(&tmp_script);

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(if stderr.is_empty() {
                "UAC prompt was cancelled or WSL2 installation failed.".to_string()
            } else {
                format!("WSL2 installer failed: {stderr}")
            });
        }

        emit_setup_progress(app, "wsl2", 3, 3, "Verifying WSL2 availability...");
        let (_, wsl2_ready, _) = tokio::task::spawn_blocking(probe_wsl2)
            .await
            .map_err(|e| format!("Task join error: {e}"))?;

        if wsl2_ready {
            Ok(WslInstallOutcome {
                wsl2_ready: true,
                needs_reboot: false,
                message: "WSL2 is installed and ready! Continuing setup...".to_string(),
            })
        } else {
            Ok(WslInstallOutcome {
                wsl2_ready: false,
                needs_reboot: true,
                message: "WSL2 features enabled. Please reboot Windows, then reopen SlimDock to complete Docker setup.".to_string(),
            })
        }
    }

    async fn resolve_latest_docker_zip(client: &reqwest::Client) -> (String, String) {
        if let Ok(resp) = client.get(format!("{DOCKER_STATIC_BASE_URL}/")).send().await {
            if let Ok(html) = resp.text().await {
                if let Some(fname) = parse_latest_docker_zip_from_html(&html) {
                    return (format!("{DOCKER_STATIC_BASE_URL}/{fname}"), fname);
                }
            }
        }
        (
            format!("{DOCKER_STATIC_BASE_URL}/{FALLBACK_DOCKER_ZIP}"),
            FALLBACK_DOCKER_ZIP.to_string(),
        )
    }

    async fn resolve_latest_buildx_url(client: &reqwest::Client) -> Result<String, String> {
        let resp = client
            .get(BUILDX_API_URL)
            .header("User-Agent", "SlimDock")
            .send()
            .await
            .map_err(|e| format!("Buildx GitHub API request failed: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Buildx GitHub API returned HTTP {}", resp.status()));
        }
        let body = resp
            .text()
            .await
            .map_err(|e| format!("Failed to read Buildx release response: {e}"))?;
        let json: serde_json::Value = serde_json::from_str(&body)
            .map_err(|e| format!("Failed to parse Buildx release JSON: {e}"))?;
        let assets = json["assets"]
            .as_array()
            .ok_or_else(|| "Buildx release missing assets list".to_string())?;
        for asset in assets {
            let name = asset["name"].as_str().unwrap_or("");
            if name.ends_with("windows-amd64.exe") {
                if let Some(url) = asset["browser_download_url"].as_str() {
                    return Ok(url.to_string());
                }
            }
        }
        Err("No windows-amd64.exe asset found in Buildx latest release".to_string())
    }

    async fn stream_download_atomic(
        client: &reqwest::Client,
        url: &str,
        dest: &Path,
        label: &str,
    ) -> Result<(), String> {
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create directory for {label}: {e}"))?;
        }
        let tmp_path = dest.with_extension("tmp");
        let resp = client
            .get(url)
            .send()
            .await
            .map_err(|e| format!("Failed to download {label}: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("{label} mirror returned HTTP {}", resp.status()));
        }

        let mut file = fs::File::create(&tmp_path)
            .map_err(|e| format!("Failed to create temp file for {label}: {e}"))?;
        let mut stream = resp.bytes_stream();
        let mut total_bytes = 0u64;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| format!("{label} download stream error: {e}"))?;
            file.write_all(&chunk)
                .map_err(|e| format!("Failed to write {label}: {e}"))?;
            total_bytes += chunk.len() as u64;
        }
        file.flush()
            .map_err(|e| format!("Failed to flush {label}: {e}"))?;
        drop(file);

        if total_bytes == 0 {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("Downloaded empty file for {label}"));
        }

        if dest.exists() {
            let _ = fs::remove_file(dest);
        }
        fs::rename(&tmp_path, dest)
            .map_err(|e| format!("Failed to finalize {label}: {e}"))?;
        Ok(())
    }

    fn extract_docker_exe_from_zip(zip_path: &Path, dest_exe: &Path) -> Result<(), String> {
        let file = fs::File::open(zip_path)
            .map_err(|e| format!("Failed to open Docker CLI archive: {e}"))?;
        let mut archive = zip::ZipArchive::new(file)
            .map_err(|e| format!("Invalid Docker CLI zip archive: {e}"))?;

        let mut entry_idx = None;
        for i in 0..archive.len() {
            if let Ok(entry) = archive.by_index(i) {
                let name = entry.name().replace('\\', "/");
                if name == "docker.exe" || name.ends_with("/docker.exe") {
                    entry_idx = Some(i);
                    break;
                }
            }
        }
        let idx = entry_idx.ok_or_else(|| "docker.exe not found inside archive".to_string())?;
        let mut entry = archive
            .by_index(idx)
            .map_err(|e| format!("Failed to read docker.exe from archive: {e}"))?;

        let tmp_exe = dest_exe.with_extension("exe.tmp");
        let mut out_file = fs::File::create(&tmp_exe)
            .map_err(|e| format!("Failed to create temp docker.exe: {e}"))?;
        std::io::copy(&mut entry, &mut out_file)
            .map_err(|e| format!("Failed to extract docker.exe: {e}"))?;
        out_file
            .flush()
            .map_err(|e| format!("Failed to flush docker.exe: {e}"))?;
        drop(out_file);

        if dest_exe.exists() {
            let _ = fs::remove_file(dest_exe);
        }
        fs::rename(&tmp_exe, dest_exe)
            .map_err(|e| format!("Failed to install docker.exe: {e}"))?;
        Ok(())
    }

    pub async fn install_windows_docker_cli(
        app: Option<&AppHandle>,
        force: bool,
    ) -> Result<CliInstallResult, String> {
        let bin_dir = slimdock_bin_dir();
        let plugins_dir = docker_cli_plugins_dir();
        let cache_dir = app_data_dir().join("cache");
        fs::create_dir_all(&bin_dir).map_err(|e| format!("Failed to create bin dir: {e}"))?;
        fs::create_dir_all(&plugins_dir)
            .map_err(|e| format!("Failed to create cli-plugins dir: {e}"))?;
        fs::create_dir_all(&cache_dir)
            .map_err(|e| format!("Failed to create cache dir: {e}"))?;

        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(180))
            .build()
            .map_err(|e| format!("HTTP client error: {e}"))?;

        let mut warnings = Vec::new();
        let docker_exe = bin_dir.join("docker.exe");

        emit_setup_progress(
            app,
            "cli",
            1,
            4,
            "Downloading official Windows Docker CLI (docker.exe)...",
        );
        if force || !docker_exe.exists() {
            let (zip_url, zip_name) = resolve_latest_docker_zip(&client).await;
            let zip_path = cache_dir.join(&zip_name);
            if force || !zip_path.exists() {
                stream_download_atomic(&client, &zip_url, &zip_path, "Docker CLI zip").await?;
            }
            let z_clone = zip_path.clone();
            let d_clone = docker_exe.clone();
            tokio::task::spawn_blocking(move || extract_docker_exe_from_zip(&z_clone, &d_clone))
                .await
                .map_err(|e| format!("Task join error: {e}"))??;
        }

        emit_setup_progress(
            app,
            "cli",
            2,
            4,
            "Installing Docker Compose v2 CLI plugin...",
        );
        let compose_exe = plugins_dir.join("docker-compose.exe");
        let compose_installed = if force || !compose_exe.exists() {
            match stream_download_atomic(
                &client,
                COMPOSE_RELEASE_URL,
                &compose_exe,
                "Docker Compose",
            )
            .await
            {
                Ok(()) => true,
                Err(e) => {
                    warnings.push(format!("Docker Compose install skipped: {e}"));
                    compose_exe.exists()
                }
            }
        } else {
            true
        };

        emit_setup_progress(
            app,
            "cli",
            3,
            4,
            "Installing Docker Buildx CLI plugin...",
        );
        let buildx_exe = plugins_dir.join("docker-buildx.exe");
        let buildx_installed = if force || !buildx_exe.exists() {
            match resolve_latest_buildx_url(&client).await {
                Ok(url) => match stream_download_atomic(
                    &client,
                    &url,
                    &buildx_exe,
                    "Docker Buildx",
                )
                .await
                {
                    Ok(()) => true,
                    Err(e) => {
                        warnings.push(format!("Docker Buildx install skipped: {e}"));
                        buildx_exe.exists()
                    }
                },
                Err(e) => {
                    warnings.push(format!("Docker Buildx lookup skipped: {e}"));
                    buildx_exe.exists()
                }
            }
        } else {
            true
        };

        emit_setup_progress(
            app,
            "cli",
            4,
            4,
            "Updating Windows User PATH environment...",
        );
        let b_clone = bin_dir.clone();
        let path_updated = tokio::task::spawn_blocking(move || ensure_dir_in_user_path(&b_clone))
            .await
            .map_err(|e| format!("Task join error: {e}"))??;

        Ok(CliInstallResult {
            docker_exe_path: docker_exe.to_string_lossy().to_string(),
            compose_installed,
            buildx_installed,
            path_updated,
            warnings,
        })
    }

    pub async fn run_auto_setup(
        app: Option<&AppHandle>,
        config: &AppConfig,
        install_vm: bool,
        install_cli: bool,
        force_cli: bool,
    ) -> Result<EnvironmentStatus, String> {
        emit_setup_progress(
            app,
            "wslconfig",
            1,
            3,
            "Applying anti-bloat .wslconfig (RAM cap, Sparse VHD, Auto Memory Reclaim)...",
        );
        tokio::task::spawn_blocking(ensure_optimal_wslconfig)
            .await
            .map_err(|e| format!("Task join error: {e}"))??;

        if install_vm {
            emit_setup_progress(
                app,
                "vm",
                2,
                3,
                "Provisioning Alpine Linux Micro-VM & Docker Engine...",
            );
            provision_alpine_vm(app, config, false).await?;
        }

        if install_cli {
            emit_setup_progress(
                app,
                "cli",
                3,
                3,
                "Installing Windows Docker CLI, Compose & updating PATH...",
            );
            install_windows_docker_cli(app, force_cli).await?;
        }

        let cfg_clone = config.clone();
        let status = tokio::task::spawn_blocking(move || check_environment_status(&cfg_clone))
            .await
            .map_err(|e| format!("Task join error: {e}"))?;
        Ok(status)
    }

    pub fn get_launch_at_startup() -> bool {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let Ok(run_key) = hkcu.open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run") else {
            return false;
        };
        let val: Result<String, _> = run_key.get_value("SlimDock");
        val.is_ok()
    }

    pub fn set_launch_at_startup(enable: bool, minimized: bool) -> Result<(), String> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (run_key, _) = hkcu
            .create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run")
            .map_err(|e| format!("Failed to open Windows Run registry key: {e}"))?;

        if enable {
            let exe = std::env::current_exe()
                .map_err(|e| format!("Failed to locate SlimDock executable: {e}"))?;
            let value = if minimized {
                format!("\"{}\" --minimized", exe.to_string_lossy())
            } else {
                format!("\"{}\"", exe.to_string_lossy())
            };
            run_key
                .set_value("SlimDock", &value)
                .map_err(|e| format!("Failed to enable startup entry: {e}"))?;
        } else {
            let _ = run_key.delete_value("SlimDock");
        }
        Ok(())
    }
}

#[cfg(target_os = "linux")]
mod imp {
    use super::*;
    use crate::engine::linux::{
        build_linux_daemon_json, build_xdg_autostart_desktop, command_exists,
        detect_host_ram_gb, is_daemon_json_hygienic, resolve_docker_socket, socket_reachable,
    };
    use std::fs;
    use std::path::PathBuf;
    use std::process::{Command, Stdio};
    use tokio::process::Command as AsyncCommand;

    fn autostart_desktop_path() -> PathBuf {
        dirs::config_dir()
            .unwrap_or_else(|| {
                dirs::home_dir()
                    .unwrap_or_else(|| PathBuf::from("."))
                    .join(".config")
            })
            .join("autostart")
            .join("slimdock.desktop")
    }

    fn find_docker_path() -> Option<String> {
        let out = Command::new("which").arg("docker").output().ok()?;
        if out.status.success() {
            let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !p.is_empty() {
                return Some(p);
            }
        }
        None
    }

    fn check_docker_subcmd(sub: &str) -> bool {
        Command::new("docker")
            .args([sub, "version"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    }

    pub fn check_environment_status(config: &AppConfig) -> EnvironmentStatus {
        let host_ram_gb = detect_host_ram_gb();
        let recommended_ram_gb = recommended_wsl_ram_gb(host_ram_gb);
        let has_dockerd = command_exists("dockerd");
        let docker_cli_path = find_docker_path();
        let docker_cli_installed = docker_cli_path.is_some();
        let docker_compose_installed = docker_cli_installed && check_docker_subcmd("compose");
        let docker_buildx_installed = docker_cli_installed && check_docker_subcmd("buildx");
        let daemon_hygienic = is_daemon_json_hygienic();
        let sock = resolve_docker_socket();
        let sock_ready = socket_reachable(&sock);

        let mut issues = Vec::new();
        if !has_dockerd {
            issues.push("Docker Engine (`dockerd`) is not installed on this Linux machine.".to_string());
        } else if !sock_ready {
            issues.push(format!(
                "Docker socket `{}` is not active or accessible by the current user.",
                sock.to_string_lossy()
            ));
        }
        if !daemon_hygienic {
            issues.push(
                "/etc/docker/daemon.json is missing anti-bloat log rotation & BuildKit GC defaults."
                    .to_string(),
            );
        }
        if !docker_compose_installed {
            issues.push("Docker Compose v2 plugin (`docker compose`) is missing.".to_string());
        }

        let recommended_action = if !has_dockerd || !daemon_hygienic || !docker_cli_installed {
            BootstrapAction::ProvisionAll
        } else if !docker_compose_installed {
            BootstrapAction::InstallCliOnly
        } else {
            BootstrapAction::Ready
        };

        EnvironmentStatus {
            platform: current_platform().to_string(),
            platform_label: current_platform_label().to_string(),
            wsl_installed: true,
            wsl2_ready: true,
            wsl_version_info: Some("Linux Native Kernel (Zero-VM)".to_string()),
            needs_reboot: false,
            pending_setup_after_reboot: config.pending_setup_after_reboot,
            has_managed_vm: has_dockerd,
            existing_docker_distros: vec![],
            wslconfig_exists: daemon_hygienic,
            wslconfig_optimized: daemon_hygienic,
            host_ram_gb,
            recommended_ram_gb,
            docker_cli_installed,
            docker_cli_path,
            docker_compose_installed,
            docker_buildx_installed,
            slimdock_bin_in_path: docker_cli_installed,
            recommended_action,
            issues,
        }
    }

    pub async fn install_wsl2_elevated(
        _app: Option<&AppHandle>,
    ) -> Result<WslInstallOutcome, String> {
        Ok(WslInstallOutcome {
            wsl2_ready: true,
            needs_reboot: false,
            message: "Native Linux kernel does not require WSL2.".to_string(),
        })
    }

    pub async fn install_windows_docker_cli(
        app: Option<&AppHandle>,
        _force: bool,
    ) -> Result<CliInstallResult, String> {
        let status = run_auto_setup(app, &AppConfig::default(), false, true, false).await?;
        Ok(CliInstallResult {
            docker_exe_path: status.docker_cli_path.unwrap_or_else(|| "docker".to_string()),
            compose_installed: status.docker_compose_installed,
            buildx_installed: status.docker_buildx_installed,
            path_updated: false,
            warnings: vec![],
        })
    }

    pub async fn run_auto_setup(
        app: Option<&AppHandle>,
        config: &AppConfig,
        _install_vm: bool,
        _install_cli: bool,
        _force_cli: bool,
    ) -> Result<EnvironmentStatus, String> {
        emit_setup_progress(
            app,
            "linux",
            1,
            3,
            "Preparing anti-bloat /etc/docker/daemon.json configuration...",
        );

        let existing_daemon = fs::read_to_string("/etc/docker/daemon.json").ok();
        let merged_json = build_linux_daemon_json(
            existing_daemon.as_deref(),
            &config.log_max_size,
            &config.log_max_file,
            &config.buildkit_gc_keep_storage,
        )?;

        let current_user = std::env::var("USER").unwrap_or_default();
        let tmp_json = std::env::temp_dir().join("slimdock-daemon.json");
        fs::write(&tmp_json, &merged_json)
            .map_err(|e| format!("Failed to write temp daemon.json: {e}"))?;

        let tmp_str = tmp_json.to_string_lossy().replace('\'', "'\"'\"'");
        let user_esc = current_user.replace('\'', "");
        let install_script = format!(
            r#"set -e
if ! command -v dockerd >/dev/null 2>&1; then
  if command -v apt-get >/dev/null 2>&1; then
    apt-get update && apt-get install -y docker.io docker-compose-v2 docker-buildx-plugin || true
  fi
  if ! command -v dockerd >/dev/null 2>&1 && command -v curl >/dev/null 2>&1; then
    curl -fsSL https://get.docker.com | sh
  fi
fi
mkdir -p /etc/docker
cp '{tmp_str}' /etc/docker/daemon.json
chmod 644 /etc/docker/daemon.json
if [ -n '{user_esc}' ] && getent group docker >/dev/null 2>&1; then
  usermod -aG docker '{user_esc}' || true
fi
if command -v systemctl >/dev/null 2>&1; then
  systemctl enable docker.socket docker.service || true
  systemctl restart docker.socket docker.service || systemctl start docker
elif command -v service >/dev/null 2>&1; then
  service docker restart || service docker start
fi
"#
        );

        emit_setup_progress(
            app,
            "linux",
            2,
            3,
            "Requesting Administrator permission (pkexec) to configure Docker Engine...",
        );

        let out = AsyncCommand::new("pkexec")
            .args(["sh", "-c", &install_script])
            .output()
            .await
            .map_err(|e| format!("Failed to launch pkexec: {e}"))?;
        let _ = fs::remove_file(&tmp_json);

        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() {
                "Privilege prompt cancelled or Linux Docker setup failed.".to_string()
            } else {
                format!("Linux Docker setup failed: {err}")
            });
        }

        emit_setup_progress(app, "linux", 3, 3, "Verifying Linux Docker Engine...");
        let cfg_clone = config.clone();
        tokio::task::spawn_blocking(move || check_environment_status(&cfg_clone))
            .await
            .map_err(|e| format!("Task join error: {e}"))
    }

    pub fn get_launch_at_startup() -> bool {
        autostart_desktop_path().exists()
    }

    pub fn set_launch_at_startup(enable: bool, minimized: bool) -> Result<(), String> {
        let path = autostart_desktop_path();
        if enable {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create autostart dir: {e}"))?;
            }
            let exe = std::env::current_exe()
                .map_err(|e| format!("Failed to locate SlimDock executable: {e}"))?;
            let content = build_xdg_autostart_desktop(&exe.to_string_lossy(), minimized);
            fs::write(&path, content)
                .map_err(|e| format!("Failed to write autostart desktop entry: {e}"))
        } else {
            if path.exists() {
                let _ = fs::remove_file(&path);
            }
            Ok(())
        }
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use super::*;
    use crate::engine::macos::{
        build_launch_agent_plist, command_exists, detect_external_sockets, detect_host_ram_gb,
        find_bin_path, lima_instance_exists, provision_lima_vm, slimdock_proxy_socket_path,
    };
    use std::fs;
    use std::path::PathBuf;
    use std::process::{Command, Stdio};
    use tokio::process::Command as AsyncCommand;

    fn launch_agent_plist_path() -> PathBuf {
        dirs::home_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("Library")
            .join("LaunchAgents")
            .join("com.slimdock.desktop.plist")
    }

    fn check_docker_subcmd(docker_bin: Option<&str>, sub: &str) -> bool {
        let Some(exe) = docker_bin else {
            return false;
        };
        Command::new(exe)
            .args([sub, "version"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    }

    fn lima_version_string() -> Option<String> {
        let bin = find_bin_path("limactl")?;
        let out = Command::new(bin).arg("--version").output().ok()?;
        if out.status.success() {
            let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !s.is_empty() {
                return Some(format!("Apple Virtualization.framework · {s}"));
            }
        }
        Some("Apple Virtualization.framework (Lima)".to_string())
    }

    pub fn check_environment_status(config: &AppConfig) -> EnvironmentStatus {
        let host_ram_gb = detect_host_ram_gb();
        let recommended_ram_gb = recommended_wsl_ram_gb(host_ram_gb);
        let has_brew = command_exists("brew");
        let has_lima = command_exists("limactl");
        let wsl_version_info = lima_version_string();
        let has_managed_vm = has_lima && lima_instance_exists();
        let external: Vec<String> = detect_external_sockets()
            .into_iter()
            .map(|(label, path)| format!("{label} ({})", path.to_string_lossy()))
            .collect();

        let docker_cli_path = find_bin_path("docker").map(|p| p.to_string_lossy().to_string());
        let docker_cli_installed = docker_cli_path.is_some();
        let docker_compose_installed =
            command_exists("docker-compose") || check_docker_subcmd(docker_cli_path.as_deref(), "compose");
        let docker_buildx_installed = check_docker_subcmd(docker_cli_path.as_deref(), "buildx");

        let mut issues = Vec::new();
        if !has_brew && !has_lima {
            issues.push(
                "Homebrew (`brew`) and Lima (`limactl`) are not installed yet on this Mac."
                    .to_string(),
            );
        } else if !has_lima {
            issues.push("Lima (`limactl`) for Apple Virtualization.framework is not installed.".to_string());
        }
        if has_lima && !has_managed_vm && external.is_empty() {
            issues.push(
                "No Docker VM found. SlimDock will provision a lightweight Apple VZ Micro-VM."
                    .to_string(),
            );
        }
        if !docker_cli_installed {
            issues.push("Docker CLI (`docker`) is not installed.".to_string());
        }
        if !docker_compose_installed {
            issues.push("Docker Compose (`docker-compose` / `docker compose`) is missing.".to_string());
        }

        let recommended_action = if !has_lima {
            BootstrapAction::InstallWsl2
        } else if !has_managed_vm && external.is_empty() {
            BootstrapAction::ProvisionAll
        } else if !docker_cli_installed || !docker_compose_installed {
            BootstrapAction::InstallCliOnly
        } else {
            BootstrapAction::Ready
        };

        EnvironmentStatus {
            platform: current_platform().to_string(),
            platform_label: current_platform_label().to_string(),
            wsl_installed: has_brew || has_lima,
            wsl2_ready: has_lima,
            wsl_version_info,
            needs_reboot: false,
            pending_setup_after_reboot: config.pending_setup_after_reboot,
            has_managed_vm,
            existing_docker_distros: external,
            wslconfig_exists: true,
            wslconfig_optimized: true,
            host_ram_gb,
            recommended_ram_gb,
            docker_cli_installed,
            docker_cli_path,
            docker_compose_installed,
            docker_buildx_installed,
            slimdock_bin_in_path: docker_cli_installed,
            recommended_action,
            issues,
        }
    }

    pub async fn install_wsl2_elevated(
        app: Option<&AppHandle>,
    ) -> Result<WslInstallOutcome, String> {
        let Some(brew) = find_bin_path("brew") else {
            return Err(
                "Homebrew is required to auto-install Lima & Docker CLI on macOS. Install Homebrew from https://brew.sh and click Re-Check."
                    .to_string(),
            );
        };

        emit_setup_progress(
            app,
            "macos-brew",
            1,
            2,
            "Installing Lima (Apple Virtualization.framework) & Docker CLI via Homebrew...",
        );

        let out = AsyncCommand::new(&brew)
            .args(["install", "lima", "docker", "docker-compose", "docker-buildx"])
            .output()
            .await
            .map_err(|e| format!("Failed to run brew install: {e}"))?;

        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(format!("Homebrew install failed: {err}"));
        }

        emit_setup_progress(app, "macos-brew", 2, 2, "Lima & Docker CLI installed.");
        Ok(WslInstallOutcome {
            wsl2_ready: true,
            needs_reboot: false,
            message: "Lima (Apple VZ) and Docker CLI installed cleanly via Homebrew!".to_string(),
        })
    }

    pub async fn install_windows_docker_cli(
        app: Option<&AppHandle>,
        _force: bool,
    ) -> Result<CliInstallResult, String> {
        let Some(brew) = find_bin_path("brew") else {
            return Err("Homebrew (`brew`) not found. Install Homebrew from https://brew.sh first.".to_string());
        };
        emit_setup_progress(
            app,
            "cli",
            1,
            2,
            "Installing Docker CLI, Compose & Buildx via Homebrew...",
        );
        let out = AsyncCommand::new(&brew)
            .args(["install", "docker", "docker-compose", "docker-buildx"])
            .output()
            .await
            .map_err(|e| format!("brew install failed: {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(format!("brew install failed: {err}"));
        }

        emit_setup_progress(app, "cli", 2, 2, "Configuring slimdock Docker context...");
        if let Some(docker_bin) = find_bin_path("docker") {
            let proxy_sock = slimdock_proxy_socket_path();
            let host_uri = format!("host=unix://{}", proxy_sock.to_string_lossy());
            let _ = AsyncCommand::new(&docker_bin)
                .args(["context", "create", "slimdock", "--docker", &host_uri])
                .output()
                .await;
            let _ = AsyncCommand::new(&docker_bin)
                .args(["context", "use", "slimdock"])
                .output()
                .await;
        }

        let cfg_clone = AppConfig::default();
        let st = tokio::task::spawn_blocking(move || check_environment_status(&cfg_clone))
            .await
            .map_err(|e| format!("Task join error: {e}"))?;

        Ok(CliInstallResult {
            docker_exe_path: st.docker_cli_path.unwrap_or_else(|| "docker".to_string()),
            compose_installed: st.docker_compose_installed,
            buildx_installed: st.docker_buildx_installed,
            path_updated: false,
            warnings: vec![],
        })
    }

    pub async fn run_auto_setup(
        app: Option<&AppHandle>,
        config: &AppConfig,
        install_vm: bool,
        install_cli: bool,
        _force_cli: bool,
    ) -> Result<EnvironmentStatus, String> {
        if !command_exists("limactl") || (install_cli && !command_exists("docker")) {
            install_wsl2_elevated(app).await?;
        }

        if install_vm {
            emit_setup_progress(
                app,
                "vm",
                2,
                3,
                "Provisioning slimdock Apple VZ Micro-VM via Lima...",
            );
            provision_lima_vm(app, config, false).await?;
        }

        let cfg_clone = config.clone();
        tokio::task::spawn_blocking(move || check_environment_status(&cfg_clone))
            .await
            .map_err(|e| format!("Task join error: {e}"))
    }

    pub fn get_launch_at_startup() -> bool {
        launch_agent_plist_path().exists()
    }

    pub fn set_launch_at_startup(enable: bool, minimized: bool) -> Result<(), String> {
        let path = launch_agent_plist_path();
        if enable {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create LaunchAgents dir: {e}"))?;
            }
            let exe = std::env::current_exe()
                .map_err(|e| format!("Failed to locate SlimDock executable: {e}"))?;
            let plist = build_launch_agent_plist(&exe.to_string_lossy(), minimized);
            fs::write(&path, plist)
                .map_err(|e| format!("Failed to write LaunchAgent plist: {e}"))
        } else {
            if path.exists() {
                let _ = fs::remove_file(&path);
            }
            Ok(())
        }
    }
}

#[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
mod imp {
    use super::*;

    pub fn check_environment_status(config: &AppConfig) -> EnvironmentStatus {
        EnvironmentStatus {
            platform: current_platform().to_string(),
            platform_label: current_platform_label().to_string(),
            wsl_installed: false,
            wsl2_ready: false,
            wsl_version_info: None,
            needs_reboot: false,
            pending_setup_after_reboot: config.pending_setup_after_reboot,
            has_managed_vm: false,
            existing_docker_distros: vec![],
            wslconfig_exists: false,
            wslconfig_optimized: false,
            host_ram_gb: 0,
            recommended_ram_gb: 4,
            docker_cli_installed: false,
            docker_cli_path: None,
            docker_compose_installed: false,
            docker_buildx_installed: false,
            slimdock_bin_in_path: false,
            recommended_action: BootstrapAction::Ready,
            issues: vec![],
        }
    }

    pub async fn install_wsl2_elevated(
        _app: Option<&AppHandle>,
    ) -> Result<WslInstallOutcome, String> {
        Err("Unsupported OS".to_string())
    }

    pub async fn install_windows_docker_cli(
        _app: Option<&AppHandle>,
        _force: bool,
    ) -> Result<CliInstallResult, String> {
        Err("Unsupported OS".to_string())
    }

    pub async fn run_auto_setup(
        _app: Option<&AppHandle>,
        _config: &AppConfig,
        _install_vm: bool,
        _install_cli: bool,
        _force_cli: bool,
    ) -> Result<EnvironmentStatus, String> {
        Err("Unsupported OS".to_string())
    }

    pub fn get_launch_at_startup() -> bool {
        false
    }

    pub fn set_launch_at_startup(_enable: bool, _minimized: bool) -> Result<(), String> {
        Err("Unsupported OS".to_string())
    }
}

pub use imp::{
    check_environment_status, get_launch_at_startup, install_windows_docker_cli,
    install_wsl2_elevated, run_auto_setup, set_launch_at_startup,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_sorts_docker_static_zip_semver() {
        let html = r#"
            <a href="docker-27.5.1.zip">docker-27.5.1.zip</a>
            <a href="docker-29.9.3.zip">docker-29.9.3.zip</a>
            <a href="docker-29.10.1.zip">docker-29.10.1.zip</a>
            <a href="docker-28.0.0-rc.1.zip">docker-28.0.0-rc.1.zip</a>
        "#;
        assert_eq!(
            parse_latest_docker_zip_from_html(html),
            Some("docker-29.10.1.zip".to_string())
        );
    }

    #[test]
    fn appends_path_without_duplicates_case_insensitive() {
        let existing = r"C:\Windows\System32;%USERPROFILE%\AppData\Local\SlimDock\bin\";
        let (same, changed1) =
            append_dir_to_path_value(existing, r"%USERPROFILE%\appdata\local\slimdock\bin");
        assert!(!changed1);
        assert_eq!(same, existing);

        let (updated, changed2) =
            append_dir_to_path_value(r"C:\Tools;", r"C:\Users\pc\AppData\Local\SlimDock\bin");
        assert!(changed2);
        assert_eq!(
            updated,
            r"C:\Tools;C:\Users\pc\AppData\Local\SlimDock\bin"
        );
    }

    #[test]
    fn calculates_recommended_wsl_ram_gb() {
        assert_eq!(recommended_wsl_ram_gb(0), 4);
        assert_eq!(recommended_wsl_ram_gb(4), 2);
        assert_eq!(recommended_wsl_ram_gb(8), 2);
        assert_eq!(recommended_wsl_ram_gb(16), 4);
        assert_eq!(recommended_wsl_ram_gb(32), 6);
        assert_eq!(recommended_wsl_ram_gb(64), 6);
    }

    #[test]
    fn classifies_recommended_bootstrap_action() {
        assert_eq!(
            classify_recommended_action(false, false, false, false, false, false),
            BootstrapAction::InstallWsl2
        );
        assert_eq!(
            classify_recommended_action(false, true, false, false, false, false),
            BootstrapAction::RebootRequired
        );
        assert_eq!(
            classify_recommended_action(true, false, false, false, false, false),
            BootstrapAction::ProvisionAll
        );
        assert_eq!(
            classify_recommended_action(true, false, true, false, false, false),
            BootstrapAction::InstallCliOnly
        );
        assert_eq!(
            classify_recommended_action(true, false, false, true, true, true),
            BootstrapAction::Ready
        );
    }
}
