use crate::engine::config::app_data_dir;
use crate::proxy::AppState;
use bollard::container::{
    Config as ContainerConfig, CreateContainerOptions, DownloadFromContainerOptions, LogsOptions,
    RemoveContainerOptions, StartContainerOptions, UploadToContainerOptions, WaitContainerOptions,
};
use bollard::image::{CreateImageOptions, ImportImageOptions};
use bollard::models::HostConfig;
use bollard::volume::CreateVolumeOptions;
use bollard::Docker;
use bytes::Bytes;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{BufWriter, Write};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};

#[derive(Debug, Clone, Serialize)]
pub struct VolumeFileEntryDto {
    pub name: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    pub modified_epoch: i64,
    pub permissions: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct VolumeExportResult {
    pub volume_name: String,
    pub output_path: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct MigrationSourceDto {
    pub id: String,
    pub label: String,
    pub endpoint: String,
    pub kind: String,
    pub reachable: bool,
    pub docker_version: Option<String>,
    pub volumes_count: usize,
    pub images_count: usize,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MigrationVolumeItem {
    pub name: String,
    pub driver: String,
    pub size_bytes: Option<i64>,
    pub exists_in_target: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct MigrationImageItem {
    pub id: String,
    pub repo_tag: String,
    pub size_bytes: i64,
    pub exists_in_target: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct MigrationInventoryDto {
    pub endpoint: String,
    pub docker_version: Option<String>,
    pub volumes: Vec<MigrationVolumeItem>,
    pub images: Vec<MigrationImageItem>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct MigrationRequest {
    pub source_endpoint: String,
    pub volumes: Vec<String>,
    pub images: Vec<String>,
    pub overwrite_existing_volumes: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct MigrationProgressEvent {
    pub phase: String,
    pub current_item: String,
    pub completed_items: usize,
    pub total_items: usize,
    pub percent: u8,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct MigrationReportDto {
    pub volumes_migrated: Vec<String>,
    pub images_migrated: Vec<String>,
    pub skipped: Vec<String>,
    pub errors: Vec<String>,
}

pub fn sanitize_volume_subpath(subpath: Option<&str>) -> Result<String, String> {
    let raw = subpath.unwrap_or("").trim();
    if raw.is_empty() || raw == "/" {
        return Ok(String::new());
    }
    if raw.contains('\0') || raw.contains('\\') || raw.chars().any(|c| c.is_control()) {
        return Err("Invalid characters in volume subpath".to_string());
    }
    let mut clean_parts = Vec::new();
    for part in raw.split('/') {
        let p = part.trim();
        if p.is_empty() || p == "." {
            continue;
        }
        if p == ".." {
            return Err("Parent directory traversal ('..') is not allowed".to_string());
        }
        clean_parts.push(p);
    }
    Ok(clean_parts.join("/"))
}

pub fn parse_volume_file_entries(stat_output: &str) -> Vec<VolumeFileEntryDto> {
    let mut entries = Vec::new();
    for line in stat_output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let parts: Vec<&str> = trimmed.splitn(5, '|').collect();
        if parts.len() != 5 {
            continue;
        }
        let file_type = parts[0].to_ascii_lowercase();
        let size_bytes = parts[1].trim().parse::<u64>().unwrap_or(0);
        let modified_epoch = parts[2].trim().parse::<i64>().unwrap_or(0);
        let permissions = parts[3].trim().to_string();
        let full_path = parts[4].trim();
        let name = full_path
            .rsplit('/')
            .next()
            .unwrap_or(full_path)
            .to_string();
        if name.is_empty() || name == "." || name == ".." {
            continue;
        }
        entries.push(VolumeFileEntryDto {
            name,
            is_dir: file_type.contains("directory"),
            size_bytes,
            modified_epoch,
            permissions,
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
    });
    entries
}

pub fn normalize_docker_endpoint(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("npipe:////./pipe/") {
        return format!(r"\\.\pipe\{}", rest.replace('/', "\\"));
    }
    if let Some(rest) = trimmed.strip_prefix("npipe:////./") {
        return format!(r"\\.\{}", rest.replace('/', "\\"));
    }
    if let Some(rest) = trimmed.strip_prefix("npipe://") {
        return rest.replace('/', "\\");
    }
    trimmed.to_string()
}

pub fn is_system_network(name: &str) -> bool {
    matches!(name, "bridge" | "host" | "none")
}

pub fn connect_docker_endpoint(raw_endpoint: &str) -> Result<Docker, String> {
    let norm = normalize_docker_endpoint(raw_endpoint);
    if norm.is_empty() {
        return Err("Docker endpoint cannot be empty".to_string());
    }

    #[cfg(target_os = "windows")]
    if norm.starts_with(r"\\.\pipe\") {
        return Docker::connect_with_named_pipe(&norm, 600, bollard::API_DEFAULT_VERSION)
            .map_err(|e| format!("Failed to connect named pipe `{norm}`: {e}"));
    }

    #[cfg(unix)]
    if norm.starts_with("unix://") || norm.starts_with('/') {
        let sock_path = norm.strip_prefix("unix://").unwrap_or(&norm);
        return Docker::connect_with_unix(sock_path, 600, bollard::API_DEFAULT_VERSION)
            .map_err(|e| format!("Failed to connect unix socket `{sock_path}`: {e}"));
    }

    if norm.starts_with("tcp://") || norm.starts_with("http://") {
        let http_addr = if let Some(rest) = norm.strip_prefix("tcp://") {
            format!("http://{rest}")
        } else {
            norm.clone()
        };
        return Docker::connect_with_http(&http_addr, 600, bollard::API_DEFAULT_VERSION)
            .map_err(|e| format!("Failed to connect HTTP Docker endpoint `{http_addr}`: {e}"));
    }

    Err(format!(
        "Unsupported Docker endpoint `{raw_endpoint}` for this OS"
    ))
}

async fn ensure_helper_image(docker: &Docker) -> Result<(), String> {
    if docker.inspect_image("alpine:latest").await.is_ok() {
        return Ok(());
    }
    let mut stream = docker.create_image(
        Some(CreateImageOptions {
            from_image: "alpine:latest",
            ..Default::default()
        }),
        None,
        None,
    );
    while let Some(item) = stream.next().await {
        item.map_err(|e| format!("Failed to pull helper image `alpine:latest`: {e}"))?;
    }
    Ok(())
}

async fn cleanup_temp_container(docker: &Docker, id: &str) {
    let _ = docker
        .remove_container(
            id,
            Some(RemoveContainerOptions {
                force: true,
                v: false,
                ..Default::default()
            }),
        )
        .await;
}

fn emit_migration_progress(
    app: Option<&AppHandle>,
    phase: &str,
    current_item: &str,
    completed_items: usize,
    total_items: usize,
    message: &str,
) {
    if let Some(handle) = app {
        let percent = if total_items == 0 {
            100
        } else {
            ((completed_items as f32 / total_items as f32) * 100.0)
                .round()
                .min(100.0) as u8
        };
        let _ = handle.emit(
            "migration-progress",
            MigrationProgressEvent {
                phase: phase.to_string(),
                current_item: current_item.to_string(),
                completed_items,
                total_items,
                percent,
                message: message.to_string(),
            },
        );
    }
}

#[tauri::command]
pub async fn browse_volume_files(
    state: State<'_, Arc<AppState>>,
    name: String,
    subpath: Option<String>,
) -> Result<Vec<VolumeFileEntryDto>, String> {
    state.touch_activity();
    let clean_sub = sanitize_volume_subpath(subpath.as_deref())?;
    let target_dir = if clean_sub.is_empty() {
        "/vol".to_string()
    } else {
        format!("/vol/{clean_sub}")
    };

    let docker = state.docker().await?;
    ensure_helper_image(&docker).await?;

    let list_script = r#"if [ -d "$TARGET_DIR" ]; then
  for f in "$TARGET_DIR"/* "$TARGET_DIR"/.[!.]* "$TARGET_DIR"/..?*; do
    [ -e "$f" ] || [ -L "$f" ] || continue
    stat -c '%F|%s|%Y|%A|%n' "$f" 2>/dev/null || true
  done
fi"#;

    let created = docker
        .create_container(
            None::<CreateContainerOptions<String>>,
            ContainerConfig {
                image: Some("alpine:latest".to_string()),
                env: Some(vec![format!("TARGET_DIR={target_dir}")]),
                cmd: Some(vec![
                    "sh".to_string(),
                    "-c".to_string(),
                    list_script.to_string(),
                ]),
                host_config: Some(HostConfig {
                    binds: Some(vec![format!("{name}:/vol:ro")]),
                    ..Default::default()
                }),
                ..Default::default()
            },
        )
        .await
        .map_err(|e| format!("Failed to create volume browser container: {e}"))?;

    let cid = created.id;
    let res = async {
        docker
            .start_container(&cid, None::<StartContainerOptions<String>>)
            .await
            .map_err(|e| format!("Failed to start volume browser container: {e}"))?;

        let mut wait_stream = docker.wait_container(&cid, None::<WaitContainerOptions<String>>);
        while let Some(w) = wait_stream.next().await {
            if let Err(e) = w {
                return Err(format!("Volume browser wait error: {e}"));
            }
        }

        let mut log_stream = docker.logs(
            &cid,
            Some(LogsOptions::<String> {
                stdout: true,
                stderr: false,
                ..Default::default()
            }),
        );
        let mut out = String::new();
        while let Some(chunk) = log_stream.next().await {
            match chunk {
                Ok(msg) => out.push_str(&msg.to_string()),
                Err(e) => return Err(format!("Failed reading volume directory listing: {e}")),
            }
        }
        Ok(parse_volume_file_entries(&out))
    }
    .await;

    cleanup_temp_container(&docker, &cid).await;
    res
}

#[tauri::command]
pub async fn export_volume_tar(
    state: State<'_, Arc<AppState>>,
    name: String,
) -> Result<VolumeExportResult, String> {
    state.touch_activity();
    let docker = state.docker().await?;
    ensure_helper_image(&docker).await?;

    let safe_name: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let export_dir = dirs::download_dir().unwrap_or_else(|| app_data_dir().join("backups"));
    fs::create_dir_all(&export_dir)
        .map_err(|e| format!("Failed to create export directory: {e}"))?;
    let out_path = export_dir.join(format!("slimdock-volume-{safe_name}-{ts}.tar"));

    let created = docker
        .create_container(
            None::<CreateContainerOptions<String>>,
            ContainerConfig {
                image: Some("alpine:latest".to_string()),
                cmd: Some(vec!["sleep".to_string(), "300".to_string()]),
                host_config: Some(HostConfig {
                    binds: Some(vec![format!("{name}:/vol:ro")]),
                    ..Default::default()
                }),
                ..Default::default()
            },
        )
        .await
        .map_err(|e| format!("Failed to create volume export container: {e}"))?;

    let cid = created.id;
    let res = async {
        docker
            .start_container(&cid, None::<StartContainerOptions<String>>)
            .await
            .map_err(|e| format!("Failed to start volume export container: {e}"))?;

        let file = fs::File::create(&out_path)
            .map_err(|e| format!("Failed to create backup file: {e}"))?;
        let mut writer = BufWriter::new(file);
        let mut total_bytes = 0u64;

        let mut stream = docker.download_from_container(
            &cid,
            Some(DownloadFromContainerOptions { path: "/vol/." }),
        );
        while let Some(item) = stream.next().await {
            let chunk = item.map_err(|e| format!("Volume export stream error: {e}"))?;
            writer
                .write_all(&chunk)
                .map_err(|e| format!("Failed writing backup tar: {e}"))?;
            total_bytes += chunk.len() as u64;
        }
        writer
            .flush()
            .map_err(|e| format!("Failed flushing backup tar: {e}"))?;

        Ok(VolumeExportResult {
            volume_name: name,
            output_path: out_path.to_string_lossy().to_string(),
            size_bytes: total_bytes,
        })
    }
    .await;

    cleanup_temp_container(&docker, &cid).await;
    if res.is_err() {
        let _ = fs::remove_file(&out_path);
    }
    res
}

async fn probe_migration_source(
    id: &str,
    label: &str,
    endpoint: &str,
    kind: &str,
    stopped_note: &str,
) -> MigrationSourceDto {
    let mut dto = MigrationSourceDto {
        id: id.to_string(),
        label: label.to_string(),
        endpoint: endpoint.to_string(),
        kind: kind.to_string(),
        reachable: false,
        docker_version: None,
        volumes_count: 0,
        images_count: 0,
        note: Some(stopped_note.to_string()),
    };

    let Ok(client) = connect_docker_endpoint(endpoint) else {
        return dto;
    };

    let probe = tokio::time::timeout(Duration::from_secs(3), async {
        let (ver, vols, imgs) = tokio::join!(
            client.version(),
            client.list_volumes(None::<bollard::volume::ListVolumesOptions<String>>),
            client.list_images(None::<bollard::image::ListImagesOptions<String>>)
        );
        (ver, vols, imgs)
    })
    .await;

    if let Ok((Ok(ver), vols_res, imgs_res)) = probe {
        dto.reachable = true;
        dto.docker_version = ver.version;
        dto.volumes_count = vols_res
            .ok()
            .and_then(|v| v.volumes)
            .map(|v| v.len())
            .unwrap_or(0);
        dto.images_count = imgs_res.map(|i| i.len()).unwrap_or(0);
        dto.note = None;
    }

    dto
}

#[tauri::command]
pub async fn discover_migration_sources(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<MigrationSourceDto>, String> {
    let mut sources = Vec::new();

    #[cfg(target_os = "windows")]
    {
        let desktop = probe_migration_source(
            "docker-desktop",
            "Docker Desktop (Windows)",
            r"\\.\pipe\dockerDesktopLinuxEngine",
            "Docker Desktop",
            "Docker Desktop pipe not active. Start Docker Desktop temporarily if you want to migrate its volumes or images.",
        )
        .await;

        let has_desktop_distro = tokio::task::spawn_blocking(|| {
            crate::engine::wsl::list_wsl_distros_sync(false)
                .map(|list| {
                    list.iter()
                        .any(|d| d.name.eq_ignore_ascii_case("docker-desktop"))
                })
                .unwrap_or(false)
        })
        .await
        .unwrap_or(false);

        if desktop.reachable || has_desktop_distro {
            sources.push(desktop);
        }

        if !state.default_pipe_listening.load(std::sync::atomic::Ordering::Relaxed) {
            let ext = probe_migration_source(
                "external-docker-pipe",
                "Default Docker Named Pipe",
                r"\\.\pipe\docker_engine",
                "External Pipe",
                "Default docker_engine pipe is not currently reachable.",
            )
            .await;
            if ext.reachable {
                sources.push(ext);
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let cfg = state.config.read().await.clone();
        let active_upstream = crate::engine::macos::resolve_upstream_socket(&cfg);
        let proxy_sock = crate::engine::macos::slimdock_proxy_socket_path();
        let home = dirs::home_dir().unwrap_or_else(|| std::path::PathBuf::from("."));

        let candidates = vec![
            (
                "docker-desktop",
                "Docker Desktop (macOS)",
                home.join(".docker").join("run").join("docker.sock"),
                "Docker Desktop",
                "Start Docker Desktop temporarily to read its volumes & images.",
            ),
            (
                "colima",
                "Colima",
                home.join(".colima").join("default").join("docker.sock"),
                "Colima",
                "Colima socket not running.",
            ),
            (
                "orbstack",
                "OrbStack",
                home.join(".orbstack").join("run").join("docker.sock"),
                "OrbStack",
                "OrbStack socket not running.",
            ),
            (
                "rancher",
                "Rancher Desktop",
                home.join(".rd").join("docker.sock"),
                "Rancher Desktop",
                "Rancher Desktop socket not running.",
            ),
            (
                "var-run",
                "Default Unix Socket",
                std::path::PathBuf::from("/var/run/docker.sock"),
                "Unix Socket",
                "No active daemon at /var/run/docker.sock.",
            ),
        ];

        for (id, label, path, kind, note) in candidates {
            if path == active_upstream || path == proxy_sock {
                continue;
            }
            let desktop_app_present =
                id == "docker-desktop" && std::path::Path::new("/Applications/Docker.app").exists();
            if path.exists() || desktop_app_present {
                let endpoint = format!("unix://{}", path.to_string_lossy());
                sources
                    .push(probe_migration_source(id, label, &endpoint, kind, note).await);
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        let _ = &state;
        let active_sock = crate::engine::linux::resolve_docker_socket();
        let xdg = std::env::var("XDG_RUNTIME_DIR").ok().map(std::path::PathBuf::from);
        let mut candidates = vec![
            (
                "linux-rootful",
                "System Docker Daemon",
                std::path::PathBuf::from("/var/run/docker.sock"),
                "Docker",
            ),
            (
                "podman-rootful",
                "Podman System Socket",
                std::path::PathBuf::from("/run/podman/podman.sock"),
                "Podman",
            ),
        ];
        if let Some(dir) = xdg {
            candidates.push((
                "linux-rootless",
                "Rootless Docker",
                dir.join("docker.sock"),
                "Docker Rootless",
            ));
            candidates.push((
                "podman-rootless",
                "Podman Rootless Socket",
                dir.join("podman").join("podman.sock"),
                "Podman",
            ));
        }

        for (id, label, path, kind) in candidates {
            if path == active_sock || !path.exists() {
                continue;
            }
            let endpoint = format!("unix://{}", path.to_string_lossy());
            sources.push(
                probe_migration_source(id, label, &endpoint, kind, "Socket is not reachable.")
                    .await,
            );
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = &state;
    }

    Ok(sources)
}

#[tauri::command]
pub async fn inspect_migration_source(
    state: State<'_, Arc<AppState>>,
    endpoint: String,
) -> Result<MigrationInventoryDto, String> {
    let source = connect_docker_endpoint(&endpoint)?;
    let target = state.docker().await?;

    let (src_ver, src_vols, src_imgs, src_df, tgt_vols, tgt_imgs) = tokio::join!(
        source.version(),
        source.list_volumes(None::<bollard::volume::ListVolumesOptions<String>>),
        source.list_images(None::<bollard::image::ListImagesOptions<String>>),
        source.df(),
        target.list_volumes(None::<bollard::volume::ListVolumesOptions<String>>),
        target.list_images(None::<bollard::image::ListImagesOptions<String>>)
    );

    let docker_version = src_ver
        .map_err(|e| format!("Failed to reach source Docker endpoint `{endpoint}`: {e}"))?
        .version;

    let mut df_vol_sizes: HashMap<String, i64> = HashMap::new();
    if let Ok(df) = src_df {
        for v in df.volumes.unwrap_or_default() {
            if let Some(u) = v.usage_data {
                df_vol_sizes.insert(v.name, u.size);
            }
        }
    }

    let target_vol_names: HashSet<String> = tgt_vols
        .ok()
        .and_then(|v| v.volumes)
        .unwrap_or_default()
        .into_iter()
        .map(|v| v.name)
        .collect();

    let mut volumes: Vec<MigrationVolumeItem> = src_vols
        .map_err(|e| format!("Failed to list source volumes: {e}"))?
        .volumes
        .unwrap_or_default()
        .into_iter()
        .map(|v| {
            let size_bytes = v
                .usage_data
                .as_ref()
                .map(|u| u.size)
                .filter(|&s| s >= 0)
                .or_else(|| df_vol_sizes.get(&v.name).copied().filter(|&s| s >= 0));
            let exists_in_target = target_vol_names.contains(&v.name);
            MigrationVolumeItem {
                name: v.name,
                driver: v.driver,
                size_bytes,
                exists_in_target,
            }
        })
        .collect();
    volumes.sort_by(|a, b| a.name.cmp(&b.name));

    let target_tags: HashSet<String> = tgt_imgs
        .unwrap_or_default()
        .into_iter()
        .flat_map(|img| {
            let mut keys = img.repo_tags;
            keys.push(img.id);
            keys
        })
        .collect();

    let mut seen_tags = HashSet::new();
    let mut images = Vec::new();
    for img in src_imgs.map_err(|e| format!("Failed to list source images: {e}"))? {
        for tag in img.repo_tags {
            if tag.is_empty() || tag == "<none>:<none>" || !seen_tags.insert(tag.clone()) {
                continue;
            }
            let exists_in_target = target_tags.contains(&tag) || target_tags.contains(&img.id);
            images.push(MigrationImageItem {
                id: img.id.clone(),
                repo_tag: tag,
                size_bytes: img.size,
                exists_in_target,
            });
        }
    }
    images.sort_by(|a, b| a.repo_tag.cmp(&b.repo_tag));

    Ok(MigrationInventoryDto {
        endpoint,
        docker_version,
        volumes,
        images,
    })
}

async fn migrate_single_volume(
    source: &Docker,
    target: &Docker,
    vol_name: &str,
) -> Result<(), String> {
    target
        .create_volume(CreateVolumeOptions {
            name: vol_name.to_string(),
            driver: "local".to_string(),
            ..Default::default()
        })
        .await
        .map_err(|e| format!("Failed to create target volume `{vol_name}`: {e}"))?;

    let src_created = source
        .create_container(
            None::<CreateContainerOptions<String>>,
            ContainerConfig {
                image: Some("alpine:latest".to_string()),
                cmd: Some(vec!["sleep".to_string(), "600".to_string()]),
                host_config: Some(HostConfig {
                    binds: Some(vec![format!("{vol_name}:/vol:ro")]),
                    ..Default::default()
                }),
                ..Default::default()
            },
        )
        .await
        .map_err(|e| format!("Failed to create source reader container for `{vol_name}`: {e}"))?;
    let src_cid = src_created.id;

    let dst_created = match target
        .create_container(
            None::<CreateContainerOptions<String>>,
            ContainerConfig {
                image: Some("alpine:latest".to_string()),
                cmd: Some(vec!["sleep".to_string(), "600".to_string()]),
                host_config: Some(HostConfig {
                    binds: Some(vec![format!("{vol_name}:/vol:rw")]),
                    ..Default::default()
                }),
                ..Default::default()
            },
        )
        .await
    {
        Ok(c) => c,
        Err(e) => {
            cleanup_temp_container(source, &src_cid).await;
            return Err(format!(
                "Failed to create target writer container for `{vol_name}`: {e}"
            ));
        }
    };
    let dst_cid = dst_created.id;

    let transfer_res = async {
        source
            .start_container(&src_cid, None::<StartContainerOptions<String>>)
            .await
            .map_err(|e| format!("Failed starting source container for `{vol_name}`: {e}"))?;
        target
            .start_container(&dst_cid, None::<StartContainerOptions<String>>)
            .await
            .map_err(|e| format!("Failed starting target container for `{vol_name}`: {e}"))?;

        let (tx, rx) = tokio::sync::mpsc::channel::<Bytes>(32);
        let src_clone = source.clone();
        let src_cid_clone = src_cid.clone();
        let producer = tokio::spawn(async move {
            let mut stream = src_clone.download_from_container(
                &src_cid_clone,
                Some(DownloadFromContainerOptions { path: "/vol/." }),
            );
            while let Some(item) = stream.next().await {
                match item {
                    Ok(chunk) => {
                        if tx.send(chunk).await.is_err() {
                            return Err("Target upload receiver closed unexpectedly".to_string());
                        }
                    }
                    Err(e) => return Err(format!("Source archive stream error: {e}")),
                }
            }
            Ok::<(), String>(())
        });

        let upload_stream = futures_util::stream::unfold(rx, |mut rx| async move {
            rx.recv().await.map(|chunk| (chunk, rx))
        });

        let upload_res = target
            .upload_to_container_streaming(
                &dst_cid,
                Some(UploadToContainerOptions {
                    path: "/vol",
                    no_overwrite_dir_non_dir: "",
                }),
                upload_stream,
            )
            .await
            .map_err(|e| format!("Target volume upload failed for `{vol_name}`: {e}"));

        let prod_res = producer
            .await
            .map_err(|e| format!("Source transfer task failed: {e}"))?;

        upload_res?;
        prod_res?;
        Ok(())
    }
    .await;

    cleanup_temp_container(source, &src_cid).await;
    cleanup_temp_container(target, &dst_cid).await;
    transfer_res
}

async fn migrate_single_image(
    source: &Docker,
    target: &Docker,
    repo_tag: &str,
) -> Result<(), String> {
    let (tx, rx) = tokio::sync::mpsc::channel::<Bytes>(32);
    let src_clone = source.clone();
    let tag_clone = repo_tag.to_string();

    let producer = tokio::spawn(async move {
        let mut stream = src_clone.export_image(&tag_clone);
        while let Some(item) = stream.next().await {
            match item {
                Ok(chunk) => {
                    if tx.send(chunk).await.is_err() {
                        return Err("Target image load receiver closed".to_string());
                    }
                }
                Err(e) => return Err(format!("Source image export error: {e}")),
            }
        }
        Ok::<(), String>(())
    });

    let import_stream = futures_util::stream::unfold(rx, |mut rx| async move {
        rx.recv().await.map(|chunk| (chunk, rx))
    });

    let mut load_stream =
        target.import_image_stream(ImportImageOptions { quiet: true }, import_stream, None);
    let mut load_err: Option<String> = None;
    while let Some(item) = load_stream.next().await {
        match item {
            Ok(info) => {
                if let Some(err) = info.error {
                    load_err = Some(err);
                    break;
                }
            }
            Err(e) => {
                load_err = Some(format!("Target image import error: {e}"));
                break;
            }
        }
    }

    let prod_res = producer
        .await
        .map_err(|e| format!("Image export task failed: {e}"))?;

    if let Some(err) = load_err {
        return Err(err);
    }
    prod_res
}

#[tauri::command]
pub async fn run_migration(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    req: MigrationRequest,
) -> Result<MigrationReportDto, String> {
    state.touch_activity();
    let source = connect_docker_endpoint(&req.source_endpoint)?;
    let target = state.docker().await?;

    let total_items = req.volumes.len() + req.images.len();
    let mut completed = 0usize;
    let mut report = MigrationReportDto {
        volumes_migrated: Vec::new(),
        images_migrated: Vec::new(),
        skipped: Vec::new(),
        errors: Vec::new(),
    };

    if !req.volumes.is_empty() {
        emit_migration_progress(
            Some(&app),
            "prepare",
            "alpine:latest",
            0,
            total_items,
            "Ensuring lightweight `alpine:latest` helper image is available on both engines...",
        );
        if let Err(e) = ensure_helper_image(&source).await {
            return Err(format!("Source engine helper setup failed: {e}"));
        }
        if let Err(e) = ensure_helper_image(&target).await {
            return Err(format!("Target SlimDock helper setup failed: {e}"));
        }

        let target_vol_names: HashSet<String> = target
            .list_volumes(None::<bollard::volume::ListVolumesOptions<String>>)
            .await
            .ok()
            .and_then(|v| v.volumes)
            .unwrap_or_default()
            .into_iter()
            .map(|v| v.name)
            .collect();

        for vol in &req.volumes {
            emit_migration_progress(
                Some(&app),
                "volume",
                vol,
                completed,
                total_items,
                &format!("Migrating volume `{vol}`..."),
            );

            if target_vol_names.contains(vol) && !req.overwrite_existing_volumes {
                report.skipped.push(format!("volume:{vol} (already exists)"));
                completed += 1;
                continue;
            }

            match migrate_single_volume(&source, &target, vol).await {
                Ok(()) => report.volumes_migrated.push(vol.clone()),
                Err(e) => report.errors.push(format!("volume `{vol}`: {e}")),
            }
            completed += 1;
        }
    }

    for tag in &req.images {
        emit_migration_progress(
            Some(&app),
            "image",
            tag,
            completed,
            total_items,
            &format!("Streaming image `{tag}` to SlimDock..."),
        );
        match migrate_single_image(&source, &target, tag).await {
            Ok(()) => report.images_migrated.push(tag.clone()),
            Err(e) => report.errors.push(format!("image `{tag}`: {e}")),
        }
        completed += 1;
    }

    emit_migration_progress(
        Some(&app),
        "done",
        "",
        total_items,
        total_items,
        "Migration finished.",
    );

    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_volume_subpath_safely() {
        assert_eq!(sanitize_volume_subpath(None).unwrap(), "");
        assert_eq!(sanitize_volume_subpath(Some("")).unwrap(), "");
        assert_eq!(sanitize_volume_subpath(Some("/")).unwrap(), "");
        assert_eq!(
            sanitize_volume_subpath(Some("/pgdata/base/")).unwrap(),
            "pgdata/base"
        );
        assert!(sanitize_volume_subpath(Some("../etc")).is_err());
        assert!(sanitize_volume_subpath(Some("a/../../b")).is_err());
        assert!(sanitize_volume_subpath(Some(r"a\b")).is_err());
    }

    #[test]
    fn parses_volume_file_entries_dirs_first() {
        let sample = "\
regular file|2048|1700000100|-rw-r--r--| /vol/config.yml
directory|4096|1700000200|drwxr-xr-x|/vol/data
regular empty file|0|1700000000|-rw-r--r--|/vol/my app.log
";
        let list = parse_volume_file_entries(sample);
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].name, "data");
        assert!(list[0].is_dir);
        assert_eq!(list[1].name, "config.yml");
        assert!(!list[1].is_dir);
        assert_eq!(list[1].size_bytes, 2048);
        assert_eq!(list[2].name, "my app.log");
    }

    #[test]
    fn normalizes_docker_endpoints() {
        assert_eq!(
            normalize_docker_endpoint("  npipe:////./pipe/dockerDesktopLinuxEngine "),
            r"\\.\pipe\dockerDesktopLinuxEngine"
        );
        assert_eq!(
            normalize_docker_endpoint("unix:///var/run/docker.sock"),
            "unix:///var/run/docker.sock"
        );
        assert_eq!(
            normalize_docker_endpoint("tcp://127.0.0.1:2375"),
            "tcp://127.0.0.1:2375"
        );
    }

    #[test]
    fn identifies_system_networks() {
        assert!(is_system_network("bridge"));
        assert!(is_system_network("host"));
        assert!(is_system_network("none"));
        assert!(!is_system_network("slimdock_net"));
    }
}
