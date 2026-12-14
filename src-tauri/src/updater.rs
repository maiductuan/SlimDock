#[cfg(not(target_os = "windows"))]
use crate::engine::config::app_data_dir;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const REPO_OWNER: &str = "maiductuan";
const REPO_NAME: &str = "SlimDock";
const DOWNLOAD_URL_PREFIX: &str = "https://github.com/maiductuan/SlimDock/releases/download/";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ReleaseAssetInfo {
    pub name: String,
    pub download_url: String,
    pub size_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub latest_tag: String,
    pub has_update: bool,
    pub release_url: String,
    pub release_notes: String,
    pub asset: Option<ReleaseAssetInfo>,
    pub can_auto_restart: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateProgressEvent {
    pub phase: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: u8,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateInstallOutcome {
    pub restarted: bool,
    pub message: String,
    pub file_path: String,
}

pub fn parse_semver(ver: &str) -> Option<(u32, u32, u32)> {
    let trimmed = ver.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split(['-', '+']).next().unwrap_or(trimmed);
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    let minor = parts.next()?.parse::<u32>().ok()?;
    let patch = parts.next()?.parse::<u32>().ok()?;
    Some((major, minor, patch))
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_semver(current), parse_semver(latest)) {
        (Some(c), Some(l)) => l > c,
        _ => false,
    }
}

pub fn parse_tag_from_release_url(url: &str) -> Option<String> {
    let marker = "/releases/tag/";
    let idx = url.find(marker)?;
    let raw = &url[idx + marker.len()..];
    let tag = raw.split(['?', '#', '/']).next()?.trim();
    if tag.is_empty() {
        None
    } else {
        Some(tag.to_string())
    }
}

pub fn parse_assets_from_expanded_html(html: &str, tag: &str) -> Vec<ReleaseAssetInfo> {
    let prefix = format!("/{REPO_OWNER}/{REPO_NAME}/releases/download/{tag}/");
    let mut seen = std::collections::HashSet::new();
    let mut assets = Vec::new();
    let mut rest = html;

    while let Some(idx) = rest.find(&prefix) {
        rest = &rest[idx + prefix.len()..];
        let end = rest
            .find(|c: char| c == '"' || c == '\'' || c == '<' || c.is_whitespace())
            .unwrap_or(rest.len());
        let name = rest[..end].trim();
        if !name.is_empty() && seen.insert(name.to_string()) {
            assets.push(ReleaseAssetInfo {
                name: name.to_string(),
                download_url: format!("{DOWNLOAD_URL_PREFIX}{tag}/{name}"),
                size_bytes: None,
            });
        }
        rest = &rest[end..];
    }

    assets
}

pub fn is_program_files_path(path: &Path) -> bool {
    let normalized = path.to_string_lossy().replace('/', "\\").to_lowercase();
    for env_key in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(val) = std::env::var_os(env_key) {
            let prefix = val
                .to_string_lossy()
                .replace('/', "\\")
                .trim_end_matches('\\')
                .to_lowercase();
            if !prefix.is_empty()
                && (normalized == prefix || normalized.starts_with(&format!("{prefix}\\")))
            {
                return true;
            }
        }
    }
    normalized.contains("\\program files\\") || normalized.contains("\\program files (x86)\\")
}

pub fn select_update_asset(
    assets: &[ReleaseAssetInfo],
    os: &str,
    arch: &str,
    prefer_windows_msi: bool,
    prefer_macos_tar_gz: bool,
    prefer_appimage: bool,
    has_apt: bool,
    has_rpm: bool,
) -> Option<ReleaseAssetInfo> {
    match os {
        "windows" => {
            let exe = assets.iter().find(|a| a.name.ends_with("-setup.exe"));
            let msi = assets.iter().find(|a| a.name.ends_with(".msi"));
            if prefer_windows_msi {
                msi.or(exe).cloned()
            } else {
                exe.or(msi).cloned()
            }
        }
        "macos" => {
            let is_arm = arch == "aarch64" || arch == "arm64";
            let arch_matches = |name: &str| {
                if is_arm {
                    name.contains("aarch64") || name.contains("arm64")
                } else {
                    name.contains("_x64") || name.contains("x86_64")
                }
            };
            let tar_match = assets
                .iter()
                .find(|a| a.name.ends_with(".app.tar.gz") && arch_matches(&a.name));
            let dmg_match = assets
                .iter()
                .find(|a| a.name.ends_with(".dmg") && arch_matches(&a.name));
            if prefer_macos_tar_gz {
                tar_match.or(dmg_match).cloned()
            } else {
                dmg_match.or(tar_match).cloned()
            }
        }
        "linux" => {
            let appimage = assets.iter().find(|a| a.name.ends_with(".AppImage"));
            let deb = assets.iter().find(|a| a.name.ends_with(".deb"));
            let rpm = assets.iter().find(|a| a.name.ends_with(".rpm"));
            if prefer_appimage {
                appimage.or(deb).or(rpm).cloned()
            } else if has_apt {
                deb.or(appimage).or(rpm).cloned()
            } else if has_rpm {
                rpm.or(appimage).or(deb).cloned()
            } else {
                appimage.or(deb).or(rpm).cloned()
            }
        }
        _ => None,
    }
}

pub fn validate_release_download_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with(DOWNLOAD_URL_PREFIX) {
        return Err(format!(
            "Untrusted update URL: must start with {DOWNLOAD_URL_PREFIX}"
        ));
    }
    if trimmed.contains("..") || trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Invalid characters in update download URL".to_string());
    }
    Ok(())
}

fn sanitize_asset_filename(name: &str) -> Result<String, String> {
    let base = Path::new(name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .trim();
    if base.is_empty()
        || !base
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    {
        return Err(format!("Invalid update asset filename `{name}`"));
    }
    Ok(base.to_string())
}

fn emit_update_progress(
    app: Option<&AppHandle>,
    phase: &str,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    message: &str,
) {
    if let Some(handle) = app {
        let percent = match total_bytes {
            Some(total) if total > 0 => ((downloaded_bytes as f64 / total as f64) * 100.0)
                .round()
                .min(100.0) as u8,
            _ if phase == "restarting" || phase == "done" => 100,
            _ => 0,
        };
        let _ = handle.emit(
            "update-progress",
            UpdateProgressEvent {
                phase: phase.to_string(),
                downloaded_bytes,
                total_bytes,
                percent,
                message: message.to_string(),
            },
        );
    }
}

#[cfg(target_os = "macos")]
fn current_macos_app_bundle() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let app_dir = exe.parent()?.parent()?.parent()?;
    if app_dir.extension().and_then(|e| e.to_str()) == Some("app") {
        Some(app_dir.to_path_buf())
    } else {
        None
    }
}

#[cfg(target_os = "macos")]
fn is_macos_bundle_writable() -> bool {
    let Some(app_dir) = current_macos_app_bundle() else {
        return false;
    };
    let Some(parent) = app_dir.parent() else {
        return false;
    };
    let probe = parent.join(format!(".slimdock-write-probe-{}", std::process::id()));
    if File::create(&probe).is_ok() {
        let _ = fs::remove_file(&probe);
        true
    } else {
        false
    }
}

#[cfg(target_os = "linux")]
fn linux_command_exists(cmd: &str) -> bool {
    std::process::Command::new("which")
        .arg(cmd)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn runtime_selection_flags() -> (bool, bool, bool, bool, bool) {
    #[cfg(target_os = "windows")]
    let prefer_windows_msi = std::env::current_exe()
        .ok()
        .map(|p| is_program_files_path(&p))
        .unwrap_or(false);
    #[cfg(not(target_os = "windows"))]
    let prefer_windows_msi = false;

    #[cfg(target_os = "macos")]
    let prefer_macos_tar_gz = is_macos_bundle_writable();
    #[cfg(not(target_os = "macos"))]
    let prefer_macos_tar_gz = false;

    #[cfg(target_os = "linux")]
    let (prefer_appimage, has_apt, has_rpm) = (
        std::env::var("APPIMAGE").is_ok(),
        linux_command_exists("apt-get") || linux_command_exists("dpkg"),
        linux_command_exists("rpm"),
    );
    #[cfg(not(target_os = "linux"))]
    let (prefer_appimage, has_apt, has_rpm) = (false, false, false);

    (
        prefer_windows_msi,
        prefer_macos_tar_gz,
        prefer_appimage,
        has_apt,
        has_rpm,
    )
}

fn update_download_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        std::env::temp_dir().join("slimdock-updates")
    }
    #[cfg(not(target_os = "windows"))]
    {
        app_data_dir().join("updates")
    }
}

fn asset_supports_auto_restart(asset: Option<&ReleaseAssetInfo>) -> bool {
    let Some(a) = asset else {
        return false;
    };
    #[cfg(target_os = "windows")]
    {
        a.name.ends_with(".exe") || a.name.ends_with(".msi")
    }
    #[cfg(target_os = "macos")]
    {
        a.name.ends_with(".app.tar.gz") && is_macos_bundle_writable()
    }
    #[cfg(target_os = "linux")]
    {
        (a.name.ends_with(".AppImage") && std::env::var("APPIMAGE").is_ok())
            || a.name.ends_with(".deb")
            || a.name.ends_with(".rpm")
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = a;
        false
    }
}

async fn fetch_release_via_html_fallback(
    client: &reqwest::Client,
) -> Result<(String, String, Vec<ReleaseAssetInfo>), String> {
    let latest_url = format!("https://github.com/{REPO_OWNER}/{REPO_NAME}/releases/latest");
    let resp = client
        .get(&latest_url)
        .send()
        .await
        .map_err(|e| format!("Failed to reach GitHub Releases: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("GitHub Releases returned HTTP {}", resp.status()));
    }
    let final_url = resp.url().to_string();
    let tag = parse_tag_from_release_url(&final_url)
        .ok_or_else(|| "No published release tag found on GitHub Releases yet.".to_string())?;

    let expanded_url =
        format!("https://github.com/{REPO_OWNER}/{REPO_NAME}/releases/expanded_assets/{tag}");
    let assets_resp = client
        .get(&expanded_url)
        .send()
        .await
        .map_err(|e| format!("Failed to fetch release assets page: {e}"))?;
    let assets_html = assets_resp.text().await.unwrap_or_default();
    let assets = parse_assets_from_expanded_html(&assets_html, &tag);
    Ok((tag.clone(), final_url, assets))
}

#[tauri::command]
pub async fn check_for_updates() -> Result<UpdateInfo, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent(format!("SlimDock/{current_version}"))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let api_url = format!("https://api.github.com/repos/{REPO_OWNER}/{REPO_NAME}/releases/latest");

    let (latest_tag, release_url, release_notes, assets) = match client.get(&api_url).send().await {
        Ok(resp) if resp.status().is_success() => {
            let body = resp
                .text()
                .await
                .map_err(|e| format!("Failed to read GitHub release response: {e}"))?;
            let json: serde_json::Value = serde_json::from_str(&body)
                .map_err(|e| format!("Failed to parse GitHub release JSON: {e}"))?;
            let tag = json["tag_name"]
                .as_str()
                .unwrap_or("")
                .trim()
                .to_string();
            if tag.is_empty() {
                return Err("GitHub release response is missing tag_name".to_string());
            }
            let html_url = json["html_url"]
                .as_str()
                .map(str::to_string)
                .unwrap_or_else(|| {
                    format!("https://github.com/{REPO_OWNER}/{REPO_NAME}/releases/tag/{tag}")
                });
            let notes = json["body"].as_str().unwrap_or("").to_string();
            let parsed_assets: Vec<ReleaseAssetInfo> = json["assets"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|item| {
                            let name = item["name"].as_str()?.to_string();
                            let download_url = item["browser_download_url"].as_str()?.to_string();
                            let size_bytes = item["size"].as_u64();
                            Some(ReleaseAssetInfo {
                                name,
                                download_url,
                                size_bytes,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            (tag, html_url, notes, parsed_assets)
        }
        _ => {
            let (tag, html_url, fallback_assets) = fetch_release_via_html_fallback(&client).await?;
            (
                tag,
                html_url,
                "Open the release page on GitHub to view full release notes.".to_string(),
                fallback_assets,
            )
        }
    };

    let (prefer_windows_msi, prefer_macos_tar_gz, prefer_appimage, has_apt, has_rpm) =
        runtime_selection_flags();
    let selected_asset = select_update_asset(
        &assets,
        std::env::consts::OS,
        std::env::consts::ARCH,
        prefer_windows_msi,
        prefer_macos_tar_gz,
        prefer_appimage,
        has_apt,
        has_rpm,
    );

    let has_update = is_newer_version(&current_version, &latest_tag);
    let latest_version = latest_tag.trim_start_matches(['v', 'V']).to_string();
    let can_auto_restart = asset_supports_auto_restart(selected_asset.as_ref());

    Ok(UpdateInfo {
        current_version,
        latest_version,
        latest_tag,
        has_update,
        release_url,
        release_notes,
        asset: selected_asset,
        can_auto_restart,
    })
}

#[cfg(target_os = "windows")]
fn install_and_restart_platform(
    app: &AppHandle,
    downloaded_file: &Path,
    asset_name: &str,
) -> Result<UpdateInstallOutcome, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x00000200;

    let parent_pid = std::process::id();
    let current_exe = std::env::current_exe()
        .map_err(|e| format!("Failed to locate current SlimDock executable: {e}"))?;
    let nsis_exe = dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("SlimDock")
        .join("slimdock.exe");
    let msi_exe = std::env::var_os("ProgramFiles")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Program Files"))
        .join("SlimDock")
        .join("slimdock.exe");

    let is_msi = asset_name.ends_with(".msi");
    let (primary_exe, fallback_exe) = if is_msi {
        let primary = if is_program_files_path(&current_exe) {
            current_exe.clone()
        } else {
            msi_exe
        };
        (primary, nsis_exe)
    } else {
        (nsis_exe, current_exe.clone())
    };

    let file_esc = downloaded_file.to_string_lossy().replace('\'', "''");
    let cur_esc = current_exe.to_string_lossy().replace('\'', "''");
    let pri_esc = primary_exe.to_string_lossy().replace('\'', "''");
    let fb_esc = fallback_exe.to_string_lossy().replace('\'', "''");

    let install_cmd = if is_msi {
        format!(
            "$proc = Start-Process -FilePath 'msiexec.exe' -ArgumentList '/i','{file_esc}','/passive' -Wait -PassThru"
        )
    } else {
        format!(
            "$proc = Start-Process -FilePath '{file_esc}' -ArgumentList '/S' -Wait -PassThru"
        )
    };

    let ps_script = format!(
        r#"$ErrorActionPreference = 'Continue'
$logPath = Join-Path $env:TEMP 'slimdock-update.log'
function Log($msg) {{
  Add-Content -Path $logPath -Value ("[" + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + "] " + $msg) -ErrorAction SilentlyContinue
}}
Log "Starting self-update (parentPid={parent_pid}, asset={asset_name})"

$waitedMs = 0
while ($waitedMs -lt 15000) {{
  $p = Get-Process -Id {parent_pid} -ErrorAction SilentlyContinue
  if (-not $p) {{ break }}
  if ($waitedMs -ge 5000) {{
    Log "Parent PID {parent_pid} still running after 5s; forcing stop"
    Stop-Process -Id {parent_pid} -Force -ErrorAction SilentlyContinue
  }}
  Start-Sleep -Milliseconds 250
  $waitedMs += 250
}}

$targets = @('{pri_esc}', '{cur_esc}') | Select-Object -Unique
Get-Process -Name 'slimdock' -ErrorAction SilentlyContinue | ForEach-Object {{
  try {{
    $procPath = $_.Path
    if ($procPath -and ($targets -contains $procPath)) {{
      Log "Stopping leftover SlimDock process $($_.Id) at $procPath"
      Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
    }}
  }} catch {{}}
}}
Start-Sleep -Milliseconds 300

Log "Running installer: {file_esc}"
{install_cmd}
$exitCode = if ($proc) {{ $proc.ExitCode }} else {{ -1 }}
Log "Installer exited with code $exitCode"

if ($exitCode -eq 0 -or $exitCode -eq 3010) {{
  if (Test-Path '{pri_esc}') {{
    Log "Launching updated exe: {pri_esc}"
    Start-Process -FilePath '{pri_esc}'
  }} elseif (Test-Path '{fb_esc}') {{
    Log "Primary missing; launching fallback: {fb_esc}"
    Start-Process -FilePath '{fb_esc}'
  }}
}} else {{
  Log "Installer did not succeed ($exitCode); relaunching existing app"
  if (Test-Path '{cur_esc}') {{
    Start-Process -FilePath '{cur_esc}'
  }} elseif (Test-Path '{fb_esc}') {{
    Start-Process -FilePath '{fb_esc}'
  }}
}}
Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue
"#
    );

    let script_path = std::env::temp_dir().join("slimdock-self-update.ps1");
    fs::write(&script_path, ps_script)
        .map_err(|e| format!("Failed to write Windows update helper script: {e}"))?;

    std::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-WindowStyle",
            "Hidden",
            "-File",
            &script_path.to_string_lossy(),
        ])
        .creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP)
        .spawn()
        .map_err(|e| format!("Failed to launch Windows installer: {e}"))?;

    let app_handle = app.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(350)).await;
        app_handle.exit(0);
    });

    Ok(UpdateInstallOutcome {
        restarted: true,
        message: "Installer launched silently. SlimDock is updating and will restart automatically..."
            .to_string(),
        file_path: downloaded_file.to_string_lossy().to_string(),
    })
}

#[cfg(target_os = "macos")]
fn install_and_restart_platform(
    app: &AppHandle,
    downloaded_file: &Path,
    asset_name: &str,
) -> Result<UpdateInstallOutcome, String> {
    if asset_name.ends_with(".app.tar.gz") {
        if let Some(target_app) = current_macos_app_bundle() {
            if is_macos_bundle_writable() {
                let stage_dir = app_data_dir().join("updates").join("stage");
                if stage_dir.exists() {
                    let _ = fs::remove_dir_all(&stage_dir);
                }
                fs::create_dir_all(&stage_dir)
                    .map_err(|e| format!("Failed to create macOS update staging dir: {e}"))?;

                let status = std::process::Command::new("tar")
                    .args([
                        "-xzf",
                        &downloaded_file.to_string_lossy(),
                        "-C",
                        &stage_dir.to_string_lossy(),
                    ])
                    .status()
                    .map_err(|e| format!("Failed to extract macOS update archive: {e}"))?;
                if !status.success() {
                    return Err("Failed to extract .app.tar.gz update archive".to_string());
                }

                let mut extracted_app: Option<PathBuf> = None;
                if let Ok(entries) = fs::read_dir(&stage_dir) {
                    for entry in entries.flatten() {
                        let p = entry.path();
                        if p.extension().and_then(|e| e.to_str()) == Some("app") {
                            extracted_app = Some(p);
                            break;
                        }
                    }
                }
                let src_app = extracted_app.ok_or_else(|| {
                    "Extracted macOS update archive did not contain a .app bundle".to_string()
                })?;

                let src_esc = src_app.to_string_lossy().replace('\'', "'\"'\"'");
                let dst_esc = target_app.to_string_lossy().replace('\'', "'\"'\"'");
                let cmd = format!(
                    "sleep 1; rm -rf '{dst_esc}'; mv '{src_esc}' '{dst_esc}'; xattr -cr '{dst_esc}' 2>/dev/null || true; open -n '{dst_esc}'"
                );

                std::process::Command::new("sh")
                    .args(["-c", &cmd])
                    .spawn()
                    .map_err(|e| format!("Failed to launch macOS updater helper: {e}"))?;

                let app_handle = app.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(350)).await;
                    app_handle.exit(0);
                });

                return Ok(UpdateInstallOutcome {
                    restarted: true,
                    message: "Replacing SlimDock.app and restarting automatically...".to_string(),
                    file_path: downloaded_file.to_string_lossy().to_string(),
                });
            }
        }
    }

    std::process::Command::new("open")
        .arg(downloaded_file)
        .spawn()
        .map_err(|e| format!("Failed to open downloaded macOS installer: {e}"))?;

    Ok(UpdateInstallOutcome {
        restarted: false,
        message: "Downloaded and opened the macOS `.dmg` installer. Drag SlimDock to Applications to finish updating.".to_string(),
        file_path: downloaded_file.to_string_lossy().to_string(),
    })
}

#[cfg(target_os = "linux")]
fn install_and_restart_platform(
    app: &AppHandle,
    downloaded_file: &Path,
    asset_name: &str,
) -> Result<UpdateInstallOutcome, String> {
    if asset_name.ends_with(".AppImage") {
        if let Ok(appimage_path) = std::env::var("APPIMAGE") {
            let src_esc = downloaded_file.to_string_lossy().replace('\'', "'\"'\"'");
            let dst_esc = appimage_path.replace('\'', "'\"'\"'");
            let script = format!(
                "sleep 1; mv -f '{src_esc}' '{dst_esc}'; chmod +x '{dst_esc}'; nohup '{dst_esc}' >/dev/null 2>&1 &"
            );
            std::process::Command::new("sh")
                .args(["-c", &script])
                .spawn()
                .map_err(|e| format!("Failed to launch AppImage swap helper: {e}"))?;

            let app_handle = app.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(350)).await;
                app_handle.exit(0);
            });

            return Ok(UpdateInstallOutcome {
                restarted: true,
                message: "Replacing AppImage and restarting SlimDock...".to_string(),
                file_path: downloaded_file.to_string_lossy().to_string(),
            });
        }
    }

    if asset_name.ends_with(".deb") {
        let deb_esc = downloaded_file.to_string_lossy().replace('\'', "'\"'\"'");
        let out = std::process::Command::new("pkexec")
            .args([
                "sh",
                "-c",
                &format!("apt-get install -y '{deb_esc}' || dpkg -i '{deb_esc}'"),
            ])
            .output()
            .map_err(|e| format!("Failed to launch pkexec for .deb update: {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(format!("Failed to install .deb update: {err}"));
        }
        let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("slimdock"));
        let _ = std::process::Command::new(exe).spawn();
        let app_handle = app.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(350)).await;
            app_handle.exit(0);
        });
        return Ok(UpdateInstallOutcome {
            restarted: true,
            message: "Installed .deb package. Restarting SlimDock...".to_string(),
            file_path: downloaded_file.to_string_lossy().to_string(),
        });
    }

    if asset_name.ends_with(".rpm") {
        let out = std::process::Command::new("pkexec")
            .args(["rpm", "-Uvh", "--replacepkgs", &downloaded_file.to_string_lossy()])
            .output()
            .map_err(|e| format!("Failed to launch pkexec for .rpm update: {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(format!("Failed to install .rpm update: {err}"));
        }
        let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("slimdock"));
        let _ = std::process::Command::new(exe).spawn();
        let app_handle = app.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(350)).await;
            app_handle.exit(0);
        });
        return Ok(UpdateInstallOutcome {
            restarted: true,
            message: "Installed .rpm package. Restarting SlimDock...".to_string(),
            file_path: downloaded_file.to_string_lossy().to_string(),
        });
    }

    if let Some(parent) = downloaded_file.parent() {
        let _ = std::process::Command::new("xdg-open").arg(parent).spawn();
    }

    Ok(UpdateInstallOutcome {
        restarted: false,
        message: "Update downloaded. Open the downloaded file to complete installation."
            .to_string(),
        file_path: downloaded_file.to_string_lossy().to_string(),
    })
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn install_and_restart_platform(
    _app: &AppHandle,
    downloaded_file: &Path,
    _asset_name: &str,
) -> Result<UpdateInstallOutcome, String> {
    Ok(UpdateInstallOutcome {
        restarted: false,
        message: "Update downloaded.".to_string(),
        file_path: downloaded_file.to_string_lossy().to_string(),
    })
}

#[tauri::command]
pub async fn download_and_install_update(
    app: AppHandle,
    download_url: String,
    asset_name: String,
) -> Result<UpdateInstallOutcome, String> {
    validate_release_download_url(&download_url)?;
    let safe_name = sanitize_asset_filename(&asset_name)?;

    let updates_dir = update_download_dir();
    fs::create_dir_all(&updates_dir)
        .map_err(|e| format!("Failed to create updates directory: {e}"))?;
    let dest_path = updates_dir.join(&safe_name);
    let tmp_path = updates_dir.join(format!("{safe_name}.tmp"));

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(600))
        .user_agent(format!("SlimDock/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    emit_update_progress(
        Some(&app),
        "downloading",
        0,
        None,
        &format!("Connecting to GitHub Releases ({safe_name})..."),
    );

    let resp = client
        .get(&download_url)
        .send()
        .await
        .map_err(|e| format!("Failed to download update: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("GitHub download returned HTTP {}", resp.status()));
    }

    let total_bytes = resp.content_length();
    let file = File::create(&tmp_path)
        .map_err(|e| format!("Failed to create temporary update file: {e}"))?;
    let mut writer = BufWriter::new(file);
    let mut stream = resp.bytes_stream();
    let mut downloaded = 0u64;
    let mut last_emitted = 0u64;

    while let Some(item) = stream.next().await {
        let chunk = match item {
            Ok(c) => c,
            Err(e) => {
                drop(writer);
                let _ = fs::remove_file(&tmp_path);
                return Err(format!("Update download stream interrupted: {e}"));
            }
        };
        if let Err(e) = writer.write_all(&chunk) {
            drop(writer);
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("Failed writing downloaded update: {e}"));
        }
        downloaded += chunk.len() as u64;
        if downloaded.saturating_sub(last_emitted) >= 131_072 {
            last_emitted = downloaded;
            emit_update_progress(
                Some(&app),
                "downloading",
                downloaded,
                total_bytes,
                &format!("Downloading {safe_name}..."),
            );
        }
    }

    writer
        .flush()
        .map_err(|e| format!("Failed flushing downloaded update: {e}"))?;
    drop(writer);

    if downloaded == 0 {
        let _ = fs::remove_file(&tmp_path);
        return Err("Downloaded update file was empty".to_string());
    }

    if dest_path.exists() {
        let _ = fs::remove_file(&dest_path);
    }
    fs::rename(&tmp_path, &dest_path)
        .map_err(|e| format!("Failed to finalize downloaded update: {e}"))?;

    emit_update_progress(
        Some(&app),
        "installing",
        downloaded,
        total_bytes.or(Some(downloaded)),
        &format!("Launching installer for {safe_name}..."),
    );

    let outcome = install_and_restart_platform(&app, &dest_path, &safe_name)?;

    emit_update_progress(
        Some(&app),
        if outcome.restarted {
            "restarting"
        } else {
            "done"
        },
        downloaded,
        total_bytes.or(Some(downloaded)),
        &outcome.message,
    );

    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_versions_correctly() {
        assert!(is_newer_version("0.2.0", "v0.3.0"));
        assert!(is_newer_version("0.2.0", "0.10.0"));
        assert!(!is_newer_version("0.2.0", "v0.2.0"));
        assert!(!is_newer_version("0.3.0", "v0.2.9"));
        assert!(is_newer_version("0.2.0", "v0.2.1-rc.1"));
    }

    #[test]
    fn extracts_tag_from_github_release_redirect_url() {
        assert_eq!(
            parse_tag_from_release_url(
                "https://github.com/maiductuan/SlimDock/releases/tag/v0.2.0"
            ),
            Some("v0.2.0".to_string())
        );
        assert_eq!(
            parse_tag_from_release_url("https://github.com/maiductuan/SlimDock/releases"),
            None
        );
    }

    #[test]
    fn parses_assets_from_expanded_html_and_selects_per_os() {
        let html = r#"
          <a href="/maiductuan/SlimDock/releases/download/v0.2.0/SlimDock_0.2.0_x64-setup.exe">exe</a>
          <a href="/maiductuan/SlimDock/releases/download/v0.2.0/SlimDock_0.2.0_x64_en-US.msi">msi</a>
          <a href="/maiductuan/SlimDock/releases/download/v0.2.0/SlimDock_0.2.0_aarch64.dmg">dmg-arm</a>
          <a href="/maiductuan/SlimDock/releases/download/v0.2.0/SlimDock_aarch64.app.tar.gz">tar-arm</a>
          <a href="/maiductuan/SlimDock/releases/download/v0.2.0/SlimDock_0.2.0_x64.dmg">dmg-x64</a>
          <a href="/maiductuan/SlimDock/releases/download/v0.2.0/SlimDock_0.2.0_amd64.deb">deb</a>
          <a href="/maiductuan/SlimDock/releases/download/v0.2.0/SlimDock_0.2.0_amd64.AppImage">appimage</a>
          <a href="/maiductuan/SlimDock/releases/download/v0.2.0/SlimDock-0.2.0-1.x86_64.rpm">rpm</a>
        "#;
        let assets = parse_assets_from_expanded_html(html, "v0.2.0");
        assert_eq!(assets.len(), 8);

        assert_eq!(
            select_update_asset(&assets, "windows", "x86_64", false, false, false, false, false)
                .unwrap()
                .name,
            "SlimDock_0.2.0_x64-setup.exe"
        );
        assert_eq!(
            select_update_asset(&assets, "windows", "x86_64", true, false, false, false, false)
                .unwrap()
                .name,
            "SlimDock_0.2.0_x64_en-US.msi"
        );
        assert_eq!(
            select_update_asset(&assets, "macos", "aarch64", false, true, false, false, false)
                .unwrap()
                .name,
            "SlimDock_aarch64.app.tar.gz"
        );
        assert_eq!(
            select_update_asset(&assets, "macos", "x86_64", false, false, false, false, false)
                .unwrap()
                .name,
            "SlimDock_0.2.0_x64.dmg"
        );
        assert_eq!(
            select_update_asset(&assets, "linux", "x86_64", false, false, false, true, false)
                .unwrap()
                .name,
            "SlimDock_0.2.0_amd64.deb"
        );
        assert_eq!(
            select_update_asset(&assets, "linux", "x86_64", false, false, true, true, false)
                .unwrap()
                .name,
            "SlimDock_0.2.0_amd64.AppImage"
        );
    }

    #[test]
    fn detects_program_files_paths_case_insensitively() {
        assert!(is_program_files_path(Path::new(
            r"C:\Program Files\SlimDock\slimdock.exe"
        )));
        assert!(is_program_files_path(Path::new(
            r"C:\Program Files (x86)\SlimDock\slimdock.exe"
        )));
        assert!(!is_program_files_path(Path::new(
            r"C:\Users\pc\AppData\Local\SlimDock\slimdock.exe"
        )));
    }

    #[test]
    fn rejects_untrusted_download_urls() {
        assert!(validate_release_download_url(
            "https://github.com/maiductuan/SlimDock/releases/download/v0.2.0/SlimDock_0.2.0_x64-setup.exe"
        )
        .is_ok());
        assert!(validate_release_download_url("https://evil.example.com/payload.exe").is_err());
        assert!(validate_release_download_url(
            "https://github.com/maiductuan/SlimDock/releases/download/v0.2.0/../foo.exe"
        )
        .is_err());
    }
}
