use crate::engine::bootstrap::{self, CliInstallResult, EnvironmentStatus, WslInstallOutcome};
use crate::engine::config::{
    load_wsl_config, save_app_config, save_wsl_config, wslconfig_path,
};
use crate::engine::{
    active_backend, current_platform, current_platform_label, AppConfig, DiskOverview, EngineMode,
    EngineState, ReclaimResult, WslConfigSettings, WslDistroInfo,
};
use crate::proxy::{
    primary_endpoint_label, secondary_endpoint_label, AppState, ProxyStatus,
};
use bollard::container::{
    InspectContainerOptions, ListContainersOptions, LogsOptions, MemoryStatsStats,
    PruneContainersOptions, RemoveContainerOptions, RestartContainerOptions, StartContainerOptions,
    Stats, StatsOptions, StopContainerOptions,
};
use bollard::exec::{CreateExecOptions, StartExecOptions, StartExecResults};
use bollard::image::{
    CreateImageOptions, ListImagesOptions, PruneImagesOptions, RemoveImageOptions,
};
use bollard::models::{EndpointSettings, Ipam, IpamConfig, MountPointTypeEnum};
use bollard::network::{
    ConnectNetworkOptions, CreateNetworkOptions, DisconnectNetworkOptions, InspectNetworkOptions,
    ListNetworksOptions, PruneNetworksOptions,
};
use bollard::volume::{
    CreateVolumeOptions, ListVolumesOptions, PruneVolumesOptions, RemoveVolumeOptions,
};
use bollard::Docker;
use futures_util::future::{join_all, try_join_all};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

#[cfg(target_os = "windows")]
use crate::engine::wsl::{
    get_vhdx_info, list_wsl_distros_sync, provision_alpine_vm as wsl_provision_alpine,
    set_distro_sparse,
};

#[cfg(target_os = "windows")]
use crate::proxy::PRIMARY_PIPE_NAME;

pub fn connect_docker() -> Result<Docker, String> {
    #[cfg(target_os = "windows")]
    {
        Docker::connect_with_named_pipe(PRIMARY_PIPE_NAME, 120, bollard::API_DEFAULT_VERSION)
            .map_err(|e| format!("Failed to connect Docker named pipe: {e}"))
    }
    #[cfg(target_os = "macos")]
    {
        let proxy_sock = crate::engine::macos::slimdock_proxy_socket_path();
        if proxy_sock.exists() {
            Docker::connect_with_unix(
                &proxy_sock.to_string_lossy(),
                120,
                bollard::API_DEFAULT_VERSION,
            )
            .map_err(|e| format!("Failed to connect SlimDock macOS socket: {e}"))
        } else {
            Docker::connect_with_socket_defaults()
                .map_err(|e| format!("Failed to connect macOS Docker socket: {e}"))
        }
    }
    #[cfg(target_os = "linux")]
    {
        let sock = crate::engine::linux::resolve_docker_socket_str();
        Docker::connect_with_unix(&sock, 120, bollard::API_DEFAULT_VERSION)
            .map_err(|e| format!("Failed to connect Linux Docker socket: {e}"))
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Docker::connect_with_socket_defaults()
            .map_err(|e| format!("Failed to connect Docker socket: {e}"))
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct OverviewInfo {
    pub app_version: String,
    pub platform: String,
    pub platform_label: String,
    pub engine_state: EngineState,
    pub engine_mode: EngineMode,
    pub active_distro: String,
    pub docker_version: Option<String>,
    pub api_version: Option<String>,
    pub storage_driver: Option<String>,
    pub total_containers: usize,
    pub running_containers: usize,
    pub images_count: usize,
    pub volumes_count: usize,
    pub networks_count: usize,
    pub mem_total_bytes: Option<i64>,
    pub ncpu: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PortMapping {
    pub ip: Option<String>,
    pub private_port: u16,
    pub public_port: Option<u16>,
    pub protocol: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ContainerSummaryDto {
    pub id: String,
    pub short_id: String,
    pub name: String,
    pub image: String,
    pub state: String,
    pub status: String,
    pub created: i64,
    pub compose_project: Option<String>,
    pub ports: Vec<PortMapping>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImageSummaryDto {
    pub id: String,
    pub short_id: String,
    pub repo_tags: Vec<String>,
    pub size: i64,
    pub created: i64,
    pub containers: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct VolumeSummaryDto {
    pub name: String,
    pub driver: String,
    pub mountpoint: String,
    pub created_at: Option<String>,
    pub size_bytes: Option<i64>,
    pub ref_count: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PruneRequest {
    pub containers: bool,
    pub images: bool,
    pub all_unused_images: bool,
    pub volumes: bool,
    pub build_cache: bool,
    pub run_fstrim_after: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct PruneReport {
    pub containers_deleted: usize,
    pub images_deleted: usize,
    pub volumes_deleted: usize,
    pub docker_reclaimed_bytes: u64,
    pub fstrim_result: Option<ReclaimResult>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PullProgressEvent {
    pub image: String,
    pub status: String,
    pub detail: Option<String>,
}

const OVERVIEW_COUNTS_CACHE_TTL_SECS: u64 = 30;
const OVERVIEW_TIMEOUT_SECS: u64 = 6;
const MAX_STATS_CONTAINERS: usize = 25;

fn empty_overview(
    engine_state: EngineState,
    cfg: &AppConfig,
    active_distro: String,
) -> OverviewInfo {
    OverviewInfo {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        platform: current_platform().to_string(),
        platform_label: current_platform_label().to_string(),
        engine_state,
        engine_mode: cfg.engine_mode.clone(),
        active_distro,
        docker_version: None,
        api_version: None,
        storage_driver: None,
        total_containers: 0,
        running_containers: 0,
        images_count: 0,
        volumes_count: 0,
        networks_count: 0,
        mem_total_bytes: None,
        ncpu: None,
    }
}

async fn update_cached_counts(
    state: &AppState,
    volumes_count: Option<usize>,
    networks_count: Option<usize>,
) {
    let mut guard = state.cached_counts.write().await;
    let prev_vol = guard.as_ref().and_then(|(v, _, _)| *v);
    let prev_net = guard.as_ref().and_then(|(_, n, _)| *n);
    *guard = Some((
        volumes_count.or(prev_vol),
        networks_count.or(prev_net),
        crate::proxy::now_epoch_secs(),
    ));
}

#[tauri::command]
pub async fn get_overview(state: State<'_, Arc<AppState>>) -> Result<OverviewInfo, String> {
    let cfg = state.config.read().await.clone();
    let active_distro = state.active_distro().await;
    let timeout_dur = std::time::Duration::from_secs(OVERVIEW_TIMEOUT_SECS);

    let cached_state = state.engine_state.read().await.clone();
    let wake_busy = state.wake_lock.try_lock().is_err();
    if matches!(
        cached_state,
        EngineState::Starting | EngineState::Provisioning
    ) || (wake_busy && !matches!(cached_state, EngineState::Running))
    {
        let fast_state = if matches!(cached_state, EngineState::Provisioning) {
            EngineState::Provisioning
        } else {
            EngineState::Starting
        };
        return Ok(empty_overview(fast_state, &cfg, active_distro));
    }

    let cached_running = matches!(cached_state, EngineState::Running);
    if cached_running {
        if let Ok(docker) = state.docker().await {
            let cached_ver = state.cached_docker_version.read().await.clone();
            if let Some((docker_version, api_version)) = cached_ver {
                let fresh_counts = {
                    let guard = state.cached_counts.read().await;
                    guard.as_ref().and_then(|(vc, nc, ts)| {
                        if crate::proxy::now_epoch_secs().saturating_sub(*ts)
                            < OVERVIEW_COUNTS_CACHE_TTL_SECS
                        {
                            vc.zip(*nc)
                        } else {
                            None
                        }
                    })
                };

                let (info_res, counts_res) = if let Some((vc, nc)) = fresh_counts {
                    let info = tokio::time::timeout(timeout_dur, docker.info())
                        .await
                        .ok()
                        .and_then(|r| r.ok());
                    (info, Some((vc, nc)))
                } else {
                    match tokio::time::timeout(timeout_dur, async {
                        tokio::join!(
                            docker.info(),
                            docker.list_volumes(None::<ListVolumesOptions<String>>),
                            docker.list_networks(None::<ListNetworksOptions<String>>)
                        )
                    })
                    .await
                    {
                        Ok((i_res, v_res, n_res)) => {
                            let vc = v_res
                                .ok()
                                .and_then(|v| v.volumes)
                                .map(|v| v.len())
                                .unwrap_or(0);
                            let nc = n_res.ok().map(|n| n.len()).unwrap_or(0);
                            update_cached_counts(&state, Some(vc), Some(nc)).await;
                            (i_res.ok(), Some((vc, nc)))
                        }
                        Err(_) => (None, None),
                    }
                };

                if let Some(info) = info_res {
                    let (volumes_count, networks_count) = counts_res.unwrap_or((0, 0));
                    return Ok(OverviewInfo {
                        app_version: env!("CARGO_PKG_VERSION").to_string(),
                        platform: current_platform().to_string(),
                        platform_label: current_platform_label().to_string(),
                        engine_state: EngineState::Running,
                        engine_mode: cfg.engine_mode,
                        active_distro,
                        docker_version,
                        api_version,
                        storage_driver: info.driver.clone(),
                        total_containers: info.containers.unwrap_or(0).max(0) as usize,
                        running_containers: info.containers_running.unwrap_or(0).max(0) as usize,
                        images_count: info.images.unwrap_or(0).max(0) as usize,
                        volumes_count,
                        networks_count,
                        mem_total_bytes: info.mem_total,
                        ncpu: info.ncpu,
                    });
                }
            } else if let Ok((ver_res, info_res, vol_res, net_res)) =
                tokio::time::timeout(timeout_dur, async {
                    tokio::join!(
                        docker.version(),
                        docker.info(),
                        docker.list_volumes(None::<ListVolumesOptions<String>>),
                        docker.list_networks(None::<ListNetworksOptions<String>>)
                    )
                })
                .await
            {
                if let Ok(info) = info_res {
                    let version = ver_res.ok();
                    let docker_version = version.as_ref().and_then(|v| v.version.clone());
                    let api_version = version.as_ref().and_then(|v| v.api_version.clone());
                    *state.cached_docker_version.write().await =
                        Some((docker_version.clone(), api_version.clone()));
                    let volumes_count = vol_res
                        .ok()
                        .and_then(|v| v.volumes)
                        .map(|v| v.len())
                        .unwrap_or(0);
                    let networks_count = net_res.ok().map(|n| n.len()).unwrap_or(0);
                    update_cached_counts(&state, Some(volumes_count), Some(networks_count)).await;
                    return Ok(OverviewInfo {
                        app_version: env!("CARGO_PKG_VERSION").to_string(),
                        platform: current_platform().to_string(),
                        platform_label: current_platform_label().to_string(),
                        engine_state: EngineState::Running,
                        engine_mode: cfg.engine_mode,
                        active_distro,
                        docker_version,
                        api_version,
                        storage_driver: info.driver.clone(),
                        total_containers: info.containers.unwrap_or(0).max(0) as usize,
                        running_containers: info.containers_running.unwrap_or(0).max(0) as usize,
                        images_count: info.images.unwrap_or(0).max(0) as usize,
                        volumes_count,
                        networks_count,
                        mem_total_bytes: info.mem_total,
                        ncpu: info.ncpu,
                    });
                }
            }
            // Cached client failed or timed out — clear stale client & version cache
            state.reset_docker_client().await;
        }
    }

    let engine_state = match tokio::time::timeout(timeout_dur, active_backend().status(&cfg)).await
    {
        Ok(Ok(st)) => st,
        Ok(Err(e)) => return Err(e),
        Err(_) => {
            let fallback = if state.wake_lock.try_lock().is_err()
                || cfg.auto_start_engine_on_launch
            {
                EngineState::Starting
            } else {
                cached_state
            };
            return Ok(empty_overview(fallback, &cfg, active_distro));
        }
    };

    *state.engine_state.write().await = engine_state.clone();

    if !matches!(engine_state, EngineState::Running) {
        return Ok(empty_overview(engine_state, &cfg, active_distro));
    }

    let docker = state.docker().await?;
    let Ok((ver_res, info_res, vol_res, net_res)) = tokio::time::timeout(timeout_dur, async {
        tokio::join!(
            docker.version(),
            docker.info(),
            docker.list_volumes(None::<ListVolumesOptions<String>>),
            docker.list_networks(None::<ListNetworksOptions<String>>)
        )
    })
    .await
    else {
        state.reset_docker_client().await;
        return Ok(empty_overview(EngineState::Running, &cfg, active_distro));
    };
    let version = ver_res.ok();
    let info = info_res.ok();
    let docker_version = version.as_ref().and_then(|v| v.version.clone());
    let api_version = version.as_ref().and_then(|v| v.api_version.clone());
    if docker_version.is_some() || api_version.is_some() {
        *state.cached_docker_version.write().await =
            Some((docker_version.clone(), api_version.clone()));
    }
    let volumes_count = vol_res
        .ok()
        .and_then(|v| v.volumes)
        .map(|v| v.len())
        .unwrap_or(0);
    let networks_count = net_res.ok().map(|n| n.len()).unwrap_or(0);
    update_cached_counts(&state, Some(volumes_count), Some(networks_count)).await;

    Ok(OverviewInfo {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        platform: current_platform().to_string(),
        platform_label: current_platform_label().to_string(),
        engine_state,
        engine_mode: cfg.engine_mode,
        active_distro,
        docker_version,
        api_version,
        storage_driver: info.as_ref().and_then(|i| i.driver.clone()),
        total_containers: info
            .as_ref()
            .and_then(|i| i.containers)
            .unwrap_or(0)
            .max(0) as usize,
        running_containers: info
            .as_ref()
            .and_then(|i| i.containers_running)
            .unwrap_or(0)
            .max(0) as usize,
        images_count: info
            .as_ref()
            .and_then(|i| i.images)
            .unwrap_or(0)
            .max(0) as usize,
        volumes_count,
        networks_count,
        mem_total_bytes: info.as_ref().and_then(|i| i.mem_total),
        ncpu: info.as_ref().and_then(|i| i.ncpu),
    })
}

#[tauri::command]
pub async fn list_containers(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<ContainerSummaryDto>, String> {
    let docker = state.docker().await?;
    let list = docker
        .list_containers(Some(ListContainersOptions::<String> {
            all: true,
            ..Default::default()
        }))
        .await
        .map_err(|e| format!("Failed to list containers: {e}"))?;

    Ok(list
        .into_iter()
        .map(|c| {
            let id = c.id.unwrap_or_default();
            let short_id: String = id.chars().take(12).collect();
            let name = c
                .names
                .unwrap_or_default()
                .first()
                .map(|n| n.trim_start_matches('/').to_string())
                .unwrap_or_else(|| short_id.clone());
            let compose_project = c
                .labels
                .as_ref()
                .and_then(|l| l.get("com.docker.compose.project").cloned());
            let ports = c
                .ports
                .unwrap_or_default()
                .into_iter()
                .map(|p| PortMapping {
                    ip: p.ip,
                    private_port: p.private_port,
                    public_port: p.public_port,
                    protocol: p
                        .typ
                        .map(|t| format!("{t:?}").to_lowercase())
                        .unwrap_or_else(|| "tcp".to_string()),
                })
                .collect();

            ContainerSummaryDto {
                id,
                short_id,
                name,
                image: c.image.unwrap_or_default(),
                state: c.state.unwrap_or_else(|| "unknown".to_string()),
                status: c.status.unwrap_or_default(),
                created: c.created.unwrap_or(0),
                compose_project,
                ports,
            }
        })
        .collect())
}

#[tauri::command]
pub async fn container_action(
    state: State<'_, Arc<AppState>>,
    id: String,
    action: String,
) -> Result<(), String> {
    state.touch_activity();
    let docker = state.docker().await?;
    match action.as_str() {
        "start" => docker
            .start_container(&id, None::<StartContainerOptions<String>>)
            .await
            .map_err(|e| format!("Start failed: {e}")),
        "stop" => docker
            .stop_container(&id, Some(StopContainerOptions { t: 10 }))
            .await
            .map_err(|e| format!("Stop failed: {e}")),
        "restart" => docker
            .restart_container(&id, Some(RestartContainerOptions { t: 10 }))
            .await
            .map_err(|e| format!("Restart failed: {e}")),
        "pause" => docker
            .pause_container(&id)
            .await
            .map_err(|e| format!("Pause failed: {e}")),
        "unpause" => docker
            .unpause_container(&id)
            .await
            .map_err(|e| format!("Unpause failed: {e}")),
        "remove" => docker
            .remove_container(
                &id,
                Some(RemoveContainerOptions {
                    force: false,
                    v: false,
                    ..Default::default()
                }),
            )
            .await
            .map_err(|e| format!("Remove failed: {e}")),
        "force_remove" => docker
            .remove_container(
                &id,
                Some(RemoveContainerOptions {
                    force: true,
                    v: false,
                    ..Default::default()
                }),
            )
            .await
            .map_err(|e| format!("Force remove failed: {e}")),
        other => Err(format!("Unsupported container action: {other}")),
    }
}

#[tauri::command]
pub async fn compose_action(
    state: State<'_, Arc<AppState>>,
    project: String,
    action: String,
) -> Result<usize, String> {
    state.touch_activity();
    let docker = state.docker().await?;
    let mut filters = HashMap::new();
    filters.insert(
        "label".to_string(),
        vec![format!("com.docker.compose.project={project}")],
    );

    let list = docker
        .list_containers(Some(ListContainersOptions {
            all: true,
            filters,
            ..Default::default()
        }))
        .await
        .map_err(|e| format!("Failed to list compose containers: {e}"))?;

    let mut futs = Vec::new();
    for c in list {
        let Some(id) = c.id else { continue };
        let is_running = c.state.as_deref() == Some("running");
        match action.as_str() {
            "stop" if is_running => {
                let d = docker.clone();
                futs.push(tokio::spawn(async move {
                    d.stop_container(&id, Some(StopContainerOptions { t: 10 }))
                        .await
                        .map_err(|e| format!("Stop {id} failed: {e}"))
                }));
            }
            "start" if !is_running => {
                let d = docker.clone();
                futs.push(tokio::spawn(async move {
                    d.start_container(&id, None::<StartContainerOptions<String>>)
                        .await
                        .map_err(|e| format!("Start {id} failed: {e}"))
                }));
            }
            "restart" => {
                let d = docker.clone();
                futs.push(tokio::spawn(async move {
                    d.restart_container(&id, Some(RestartContainerOptions { t: 10 }))
                        .await
                        .map_err(|e| format!("Restart {id} failed: {e}"))
                }));
            }
            "stop" | "start" => {}
            other => return Err(format!("Unsupported compose action: {other}")),
        }
    }

    let count = futs.len();
    let results = try_join_all(futs)
        .await
        .map_err(|e| format!("Compose task join error: {e}"))?;
    for r in results {
        r?;
    }
    Ok(count)
}

#[tauri::command]
pub async fn get_container_logs(
    state: State<'_, Arc<AppState>>,
    id: String,
    tail: Option<usize>,
) -> Result<String, String> {
    let docker = state.docker().await?;
    let tail_str = tail.unwrap_or(200).to_string();
    let mut stream = docker.logs(
        &id,
        Some(LogsOptions::<String> {
            stdout: true,
            stderr: true,
            tail: tail_str,
            timestamps: true,
            ..Default::default()
        }),
    );

    let mut out = String::new();
    while let Some(item) = stream.next().await {
        match item {
            Ok(log) => out.push_str(&log.to_string()),
            Err(e) => return Err(format!("Log stream error: {e}")),
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn exec_container_command(
    state: State<'_, Arc<AppState>>,
    id: String,
    command: String,
) -> Result<String, String> {
    state.touch_activity();
    let docker = state.docker().await?;
    let exec = docker
        .create_exec(
            &id,
            CreateExecOptions {
                attach_stdout: Some(true),
                attach_stderr: Some(true),
                cmd: Some(vec!["sh".to_string(), "-c".to_string(), command]),
                ..Default::default()
            },
        )
        .await
        .map_err(|e| format!("Create exec failed: {e}"))?;

    let started = docker
        .start_exec(&exec.id, None::<StartExecOptions>)
        .await
        .map_err(|e| format!("Start exec failed: {e}"))?;

    let mut output_str = String::new();
    if let StartExecResults::Attached { mut output, .. } = started {
        while let Some(chunk) = output.next().await {
            match chunk {
                Ok(msg) => output_str.push_str(&msg.to_string()),
                Err(e) => return Err(format!("Exec stream error: {e}")),
            }
        }
    }
    Ok(output_str)
}

#[tauri::command]
pub async fn inspect_container(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<String, String> {
    let docker = state.docker().await?;
    let info = docker
        .inspect_container(&id, None::<InspectContainerOptions>)
        .await
        .map_err(|e| format!("Inspect failed: {e}"))?;
    serde_json::to_string_pretty(&info).map_err(|e| format!("Serialize error: {e}"))
}

#[derive(Debug, Clone, Serialize)]
pub struct ContainerStatsDto {
    pub id: String,
    pub cpu_percent: f64,
    pub mem_usage_bytes: u64,
    pub mem_limit_bytes: u64,
    pub mem_percent: f64,
    pub net_rx_bytes: u64,
    pub net_tx_bytes: u64,
    pub block_read_bytes: u64,
    pub block_write_bytes: u64,
    pub pids: u64,
}

pub fn compute_cpu_and_mem_percents(
    cpu_delta: u64,
    system_delta: u64,
    online_cpus: u64,
    mem_usage: u64,
    mem_limit: u64,
) -> (f64, f64) {
    let cpu_percent = if system_delta > 0 && cpu_delta > 0 {
        let cpus = online_cpus.max(1) as f64;
        ((cpu_delta as f64) / (system_delta as f64)) * cpus * 100.0
    } else {
        0.0
    };
    let mem_percent = if mem_limit > 0 {
        ((mem_usage as f64) / (mem_limit as f64)) * 100.0
    } else {
        0.0
    };
    (cpu_percent, mem_percent)
}

fn map_bollard_stats(id: String, s: Stats) -> ContainerStatsDto {
    let cpu_delta = s
        .cpu_stats
        .cpu_usage
        .total_usage
        .saturating_sub(s.precpu_stats.cpu_usage.total_usage);
    let system_delta = s
        .cpu_stats
        .system_cpu_usage
        .unwrap_or(0)
        .saturating_sub(s.precpu_stats.system_cpu_usage.unwrap_or(0));
    let online_cpus = s
        .cpu_stats
        .online_cpus
        .filter(|&c| c > 0)
        .or_else(|| {
            s.cpu_stats
                .cpu_usage
                .percpu_usage
                .as_ref()
                .map(|v| v.len() as u64)
        })
        .unwrap_or(1);

    let raw_mem_usage = s.memory_stats.usage.unwrap_or(0);
    let cache_bytes = match s.memory_stats.stats {
        Some(MemoryStatsStats::V2(v2)) => v2.inactive_file,
        Some(MemoryStatsStats::V1(v1)) => v1.total_inactive_file,
        None => 0,
    };
    let mem_usage_bytes = raw_mem_usage.saturating_sub(cache_bytes);
    let mem_limit_bytes = s.memory_stats.limit.unwrap_or(0);

    let (cpu_percent, mem_percent) = compute_cpu_and_mem_percents(
        cpu_delta,
        system_delta,
        online_cpus,
        mem_usage_bytes,
        mem_limit_bytes,
    );

    let (net_rx_bytes, net_tx_bytes) = if let Some(nets) = s.networks {
        nets.values()
            .fold((0u64, 0u64), |(rx, tx), n| (rx + n.rx_bytes, tx + n.tx_bytes))
    } else if let Some(n) = s.network {
        (n.rx_bytes, n.tx_bytes)
    } else {
        (0, 0)
    };

    let (block_read_bytes, block_write_bytes) = s
        .blkio_stats
        .io_service_bytes_recursive
        .unwrap_or_default()
        .into_iter()
        .fold((0u64, 0u64), |(r, w), entry| {
            if entry.op.eq_ignore_ascii_case("read") {
                (r + entry.value, w)
            } else if entry.op.eq_ignore_ascii_case("write") {
                (r, w + entry.value)
            } else {
                (r, w)
            }
        });

    ContainerStatsDto {
        id,
        cpu_percent,
        mem_usage_bytes,
        mem_limit_bytes,
        mem_percent,
        net_rx_bytes,
        net_tx_bytes,
        block_read_bytes,
        block_write_bytes,
        pids: s.pids_stats.current.unwrap_or(0),
    }
}

#[tauri::command]
pub async fn get_container_stats(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<ContainerStatsDto, String> {
    let docker = state.docker().await?;
    let mut stream = docker.stats(
        &id,
        Some(StatsOptions {
            stream: false,
            one_shot: false,
        }),
    );
    match stream.next().await {
        Some(Ok(stats)) => Ok(map_bollard_stats(id, stats)),
        Some(Err(e)) => Err(format!("Failed to read container stats: {e}")),
        None => Err("Container stats stream returned no data".to_string()),
    }
}

#[tauri::command]
pub async fn list_running_container_stats(
    state: State<'_, Arc<AppState>>,
    ids: Option<Vec<String>>,
) -> Result<HashMap<String, ContainerStatsDto>, String> {
    let docker = state.docker().await?;

    let target_ids: Vec<String> = match ids {
        Some(list) => {
            let mut seen = std::collections::HashSet::new();
            list.into_iter()
                .filter(|id| !id.trim().is_empty() && seen.insert(id.clone()))
                .take(MAX_STATS_CONTAINERS)
                .collect()
        }
        None => {
            let mut filters = HashMap::new();
            filters.insert("status".to_string(), vec!["running".to_string()]);
            let running = docker
                .list_containers(Some(ListContainersOptions {
                    all: false,
                    filters,
                    ..Default::default()
                }))
                .await
                .map_err(|e| format!("Failed to list running containers: {e}"))?;
            running
                .into_iter()
                .filter_map(|c| c.id)
                .take(MAX_STATS_CONTAINERS)
                .collect()
        }
    };

    if target_ids.is_empty() {
        return Ok(HashMap::new());
    }

    let tasks = target_ids.into_iter().map(|id| {
        let d = docker.clone();
        async move {
            let fut = async {
                let mut stream = d.stats(
                    &id,
                    Some(StatsOptions {
                        stream: false,
                        one_shot: false,
                    }),
                );
                match stream.next().await {
                    Some(Ok(s)) => Some((id.clone(), map_bollard_stats(id, s))),
                    _ => None,
                }
            };
            tokio::time::timeout(std::time::Duration::from_secs(5), fut)
                .await
                .unwrap_or(None)
        }
    });

    let results = join_all(tasks).await;
    Ok(results.into_iter().flatten().collect())
}

#[tauri::command]
pub async fn list_images(state: State<'_, Arc<AppState>>) -> Result<Vec<ImageSummaryDto>, String> {
    let docker = state.docker().await?;
    let images = docker
        .list_images(Some(ListImagesOptions::<String>::default()))
        .await
        .map_err(|e| format!("Failed to list images: {e}"))?;

    Ok(images
        .into_iter()
        .map(|img| {
            let short_id = img
                .id
                .strip_prefix("sha256:")
                .unwrap_or(&img.id)
                .chars()
                .take(12)
                .collect();
            ImageSummaryDto {
                id: img.id,
                short_id,
                repo_tags: img.repo_tags,
                size: img.size,
                created: img.created,
                containers: img.containers,
            }
        })
        .collect())
}

#[tauri::command]
pub async fn pull_image(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    image: String,
) -> Result<(), String> {
    state.touch_activity();
    let docker = state.docker().await?;
    let mut stream = docker.create_image(
        Some(CreateImageOptions {
            from_image: image.clone(),
            ..Default::default()
        }),
        None,
        None,
    );

    while let Some(item) = stream.next().await {
        match item {
            Ok(info) => {
                let _ = app.emit(
                    "pull-progress",
                    PullProgressEvent {
                        image: image.clone(),
                        status: info.status.unwrap_or_default(),
                        detail: info.progress,
                    },
                );
            }
            Err(e) => return Err(format!("Pull failed: {e}")),
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
pub struct ImageLayerDto {
    pub id: String,
    pub created: i64,
    pub created_by: String,
    pub size: i64,
    pub comment: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImageContainerRefDto {
    pub id: String,
    pub short_id: String,
    pub name: String,
    pub state: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImageDetailsDto {
    pub id: String,
    pub short_id: String,
    pub repo_tags: Vec<String>,
    pub repo_digests: Vec<String>,
    pub created: Option<String>,
    pub size: i64,
    pub architecture: Option<String>,
    pub os: Option<String>,
    pub docker_version: Option<String>,
    pub author: Option<String>,
    pub user: Option<String>,
    pub working_dir: Option<String>,
    pub entrypoint: Vec<String>,
    pub cmd: Vec<String>,
    pub env: Vec<String>,
    pub exposed_ports: Vec<String>,
    pub volumes: Vec<String>,
    pub labels: Vec<(String, String)>,
    pub layers: Vec<ImageLayerDto>,
    pub used_by_containers: Vec<ImageContainerRefDto>,
    pub raw_inspect_json: String,
}

#[tauri::command]
pub async fn get_image_details(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<ImageDetailsDto, String> {
    let docker = state.docker().await?;
    let (inspect_res, history_res, containers_res) = tokio::join!(
        docker.inspect_image(&id),
        docker.image_history(&id),
        docker.list_containers(Some(ListContainersOptions::<String> {
            all: true,
            ..Default::default()
        }))
    );

    let inspect = inspect_res.map_err(|e| format!("Inspect image failed: {e}"))?;
    let inspect_val =
        serde_json::to_value(&inspect).map_err(|e| format!("Serialize error: {e}"))?;
    let raw_inspect_json =
        serde_json::to_string_pretty(&inspect).map_err(|e| format!("Serialize error: {e}"))?;

    let full_id = inspect.id.clone().unwrap_or_else(|| id.clone());
    let short_id = full_id
        .strip_prefix("sha256:")
        .unwrap_or(&full_id)
        .chars()
        .take(12)
        .collect();

    let created = inspect_val
        .get("Created")
        .and_then(|v| v.as_str())
        .map(str::to_string);

    let cfg = inspect.config.as_ref();
    let user = cfg
        .and_then(|c| c.user.as_deref())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let working_dir = cfg
        .and_then(|c| c.working_dir.as_deref())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let entrypoint = cfg.and_then(|c| c.entrypoint.clone()).unwrap_or_default();
    let cmd = cfg.and_then(|c| c.cmd.clone()).unwrap_or_default();
    let env = cfg.and_then(|c| c.env.clone()).unwrap_or_default();

    let mut exposed_ports: Vec<String> = cfg
        .and_then(|c| c.exposed_ports.as_ref())
        .map(|m| m.keys().cloned().collect())
        .unwrap_or_default();
    exposed_ports.sort();

    let mut volumes: Vec<String> = cfg
        .and_then(|c| c.volumes.as_ref())
        .map(|m| m.keys().cloned().collect())
        .unwrap_or_default();
    volumes.sort();

    let mut labels: Vec<(String, String)> = cfg
        .and_then(|c| c.labels.as_ref())
        .map(|m| m.iter().map(|(k, v)| (k.clone(), v.clone())).collect())
        .unwrap_or_default();
    labels.sort_by(|a, b| a.0.cmp(&b.0));

    let layers: Vec<ImageLayerDto> = history_res
        .unwrap_or_default()
        .into_iter()
        .map(|h| ImageLayerDto {
            id: h.id,
            created: h.created,
            created_by: h.created_by,
            size: h.size,
            comment: h.comment,
        })
        .collect();

    let used_by_containers: Vec<ImageContainerRefDto> = containers_res
        .unwrap_or_default()
        .into_iter()
        .filter(|c| c.image_id.as_deref() == Some(full_id.as_str()))
        .map(|c| {
            let cid = c.id.unwrap_or_default();
            let cshort: String = cid.chars().take(12).collect();
            let cname = c
                .names
                .unwrap_or_default()
                .first()
                .map(|n| n.trim_start_matches('/').to_string())
                .unwrap_or_else(|| cshort.clone());
            ImageContainerRefDto {
                id: cid,
                short_id: cshort,
                name: cname,
                state: c.state.unwrap_or_else(|| "unknown".to_string()),
                status: c.status.unwrap_or_default(),
            }
        })
        .collect();

    Ok(ImageDetailsDto {
        id: full_id,
        short_id,
        repo_tags: inspect.repo_tags.unwrap_or_default(),
        repo_digests: inspect.repo_digests.unwrap_or_default(),
        created,
        size: inspect.size.unwrap_or(0),
        architecture: inspect.architecture.filter(|s| !s.is_empty()),
        os: inspect.os.filter(|s| !s.is_empty()),
        docker_version: inspect.docker_version.filter(|s| !s.is_empty()),
        author: inspect.author.filter(|s| !s.is_empty()),
        user,
        working_dir,
        entrypoint,
        cmd,
        env,
        exposed_ports,
        volumes,
        labels,
        layers,
        used_by_containers,
        raw_inspect_json,
    })
}

#[tauri::command]
pub async fn remove_image(
    state: State<'_, Arc<AppState>>,
    id: String,
    force: bool,
) -> Result<(), String> {
    state.touch_activity();
    let docker = state.docker().await?;
    docker
        .remove_image(
            &id,
            Some(RemoveImageOptions {
                force,
                noprune: false,
            }),
            None,
        )
        .await
        .map(|_| ())
        .map_err(|e| format!("Remove image failed: {e}"))
}

#[tauri::command]
pub async fn list_volumes(state: State<'_, Arc<AppState>>) -> Result<Vec<VolumeSummaryDto>, String> {
    let docker = state.docker().await?;
    let res = docker
        .list_volumes(None::<ListVolumesOptions<String>>)
        .await
        .map_err(|e| format!("Failed to list volumes: {e}"))?;

    let vols = res.volumes.unwrap_or_default();
    update_cached_counts(&state, Some(vols.len()), None).await;
    Ok(vols
        .into_iter()
        .map(|v| {
            let size_bytes = v
                .usage_data
                .as_ref()
                .map(|u| u.size)
                .filter(|&s| s >= 0);
            let ref_count = v
                .usage_data
                .as_ref()
                .map(|u| u.ref_count)
                .filter(|&r| r >= 0);
            VolumeSummaryDto {
                name: v.name,
                driver: v.driver,
                mountpoint: v.mountpoint,
                created_at: v.created_at,
                size_bytes,
                ref_count,
            }
        })
        .collect())
}

#[derive(Debug, Clone, Serialize)]
pub struct VolumeContainerRefDto {
    pub id: String,
    pub short_id: String,
    pub name: String,
    pub state: String,
    pub status: String,
    pub destination: String,
    pub rw: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct VolumeDetailsDto {
    pub name: String,
    pub driver: String,
    pub scope: String,
    pub mountpoint: String,
    pub created_at: Option<String>,
    pub size_bytes: Option<i64>,
    pub ref_count: Option<i64>,
    pub options: Vec<(String, String)>,
    pub labels: Vec<(String, String)>,
    pub used_by_containers: Vec<VolumeContainerRefDto>,
    pub raw_inspect_json: String,
}

#[tauri::command]
pub async fn create_volume(
    state: State<'_, Arc<AppState>>,
    name: String,
    driver: Option<String>,
) -> Result<VolumeSummaryDto, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Volume name cannot be empty".to_string());
    }
    state.touch_activity();
    let docker = state.docker().await?;
    let drv = driver
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("local");

    let v = docker
        .create_volume(CreateVolumeOptions {
            name: trimmed.to_string(),
            driver: drv.to_string(),
            ..Default::default()
        })
        .await
        .map_err(|e| format!("Failed to create volume `{trimmed}`: {e}"))?;

    Ok(VolumeSummaryDto {
        name: v.name,
        driver: v.driver,
        mountpoint: v.mountpoint,
        created_at: v.created_at,
        size_bytes: v.usage_data.as_ref().map(|u| u.size),
        ref_count: v.usage_data.as_ref().map(|u| u.ref_count),
    })
}

#[tauri::command]
pub async fn get_volume_details(
    state: State<'_, Arc<AppState>>,
    name: String,
) -> Result<VolumeDetailsDto, String> {
    let docker = state.docker().await?;
    let (vol_res, containers_res, df_res) = tokio::join!(
        docker.inspect_volume(&name),
        docker.list_containers(Some(ListContainersOptions::<String> {
            all: true,
            ..Default::default()
        })),
        docker.df()
    );

    let vol = vol_res.map_err(|e| format!("Inspect volume `{name}` failed: {e}"))?;
    let raw_inspect_json =
        serde_json::to_string_pretty(&vol).map_err(|e| format!("Serialize error: {e}"))?;

    let df_entry = df_res
        .ok()
        .and_then(|d| d.volumes)
        .unwrap_or_default()
        .into_iter()
        .find(|v| v.name == vol.name)
        .and_then(|v| v.usage_data);

    let size_bytes = vol
        .usage_data
        .as_ref()
        .map(|u| u.size)
        .filter(|&s| s >= 0)
        .or_else(|| df_entry.as_ref().map(|u| u.size));
    let ref_count = vol
        .usage_data
        .as_ref()
        .map(|u| u.ref_count)
        .filter(|&r| r >= 0)
        .or_else(|| df_entry.as_ref().map(|u| u.ref_count));

    let mut options: Vec<(String, String)> =
        vol.options.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
    options.sort_by(|a, b| a.0.cmp(&b.0));

    let mut labels: Vec<(String, String)> =
        vol.labels.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
    labels.sort_by(|a, b| a.0.cmp(&b.0));

    let mut used_by_containers = Vec::new();
    for c in containers_res.unwrap_or_default() {
        let Some(mounts) = c.mounts else { continue };
        let matched = mounts.into_iter().find(|m| {
            m.typ == Some(MountPointTypeEnum::VOLUME) && m.name.as_deref() == Some(name.as_str())
        });
        if let Some(m) = matched {
            let cid = c.id.unwrap_or_default();
            let cshort: String = cid.chars().take(12).collect();
            let cname = c
                .names
                .unwrap_or_default()
                .first()
                .map(|n| n.trim_start_matches('/').to_string())
                .unwrap_or_else(|| cshort.clone());
            used_by_containers.push(VolumeContainerRefDto {
                id: cid,
                short_id: cshort,
                name: cname,
                state: c.state.unwrap_or_else(|| "unknown".to_string()),
                status: c.status.unwrap_or_default(),
                destination: m.destination.unwrap_or_default(),
                rw: m.rw.unwrap_or(true),
            });
        }
    }

    Ok(VolumeDetailsDto {
        name: vol.name,
        driver: vol.driver,
        scope: vol
            .scope
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "local".to_string()),
        mountpoint: vol.mountpoint,
        created_at: vol.created_at,
        size_bytes,
        ref_count,
        options,
        labels,
        used_by_containers,
        raw_inspect_json,
    })
}

#[derive(Debug, Clone, Serialize)]
pub struct NetworkIpamConfigDto {
    pub subnet: Option<String>,
    pub gateway: Option<String>,
    pub ip_range: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct NetworkContainerDto {
    pub id: String,
    pub short_id: String,
    pub name: String,
    pub ipv4_address: String,
    pub ipv6_address: String,
    pub mac_address: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct NetworkSummaryDto {
    pub id: String,
    pub short_id: String,
    pub name: String,
    pub driver: String,
    pub scope: String,
    pub internal: bool,
    pub attachable: bool,
    pub enable_ipv6: bool,
    pub containers_count: usize,
    pub subnet: Option<String>,
    pub gateway: Option<String>,
    pub is_system: bool,
    pub created: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct NetworkDetailsDto {
    pub id: String,
    pub short_id: String,
    pub name: String,
    pub driver: String,
    pub scope: String,
    pub internal: bool,
    pub attachable: bool,
    pub enable_ipv6: bool,
    pub is_system: bool,
    pub created: Option<String>,
    pub ipam_driver: Option<String>,
    pub ipam_configs: Vec<NetworkIpamConfigDto>,
    pub containers: Vec<NetworkContainerDto>,
    pub options: Vec<(String, String)>,
    pub labels: Vec<(String, String)>,
    pub raw_inspect_json: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateNetworkRequest {
    pub name: String,
    pub driver: String,
    pub subnet: Option<String>,
    pub gateway: Option<String>,
    pub internal: bool,
    pub attachable: bool,
    pub enable_ipv6: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct PruneNetworksReport {
    pub networks_deleted: Vec<String>,
}

#[tauri::command]
pub async fn list_networks(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<NetworkSummaryDto>, String> {
    let docker = state.docker().await?;
    let list = docker
        .list_networks(None::<ListNetworksOptions<String>>)
        .await
        .map_err(|e| format!("Failed to list networks: {e}"))?;

    let mut out: Vec<NetworkSummaryDto> = list
        .into_iter()
        .map(|n| {
            let id = n.id.unwrap_or_default();
            let short_id: String = id.chars().take(12).collect();
            let name = n.name.unwrap_or_else(|| short_id.clone());
            let first_cfg = n
                .ipam
                .as_ref()
                .and_then(|ipam| ipam.config.as_ref())
                .and_then(|cfgs| cfgs.first());
            let subnet = first_cfg.and_then(|c| c.subnet.clone());
            let gateway = first_cfg.and_then(|c| c.gateway.clone());
            let containers_count = n.containers.as_ref().map(|c| c.len()).unwrap_or(0);
            let is_system = crate::migration::is_system_network(&name);
            NetworkSummaryDto {
                id,
                short_id,
                name,
                driver: n.driver.unwrap_or_else(|| "bridge".to_string()),
                scope: n.scope.unwrap_or_else(|| "local".to_string()),
                internal: n.internal.unwrap_or(false),
                attachable: n.attachable.unwrap_or(false),
                enable_ipv6: n.enable_ipv6.unwrap_or(false),
                containers_count,
                subnet,
                gateway,
                is_system,
                created: n.created,
            }
        })
        .collect();
    out.sort_by(|a, b| a.is_system.cmp(&b.is_system).then_with(|| a.name.cmp(&b.name)));
    update_cached_counts(&state, None, Some(out.len())).await;
    Ok(out)
}

#[tauri::command]
pub async fn get_network_details(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<NetworkDetailsDto, String> {
    let docker = state.docker().await?;
    let net = docker
        .inspect_network(
            &id,
            Some(InspectNetworkOptions::<String> {
                verbose: true,
                ..Default::default()
            }),
        )
        .await
        .map_err(|e| format!("Inspect network `{id}` failed: {e}"))?;

    let raw_inspect_json =
        serde_json::to_string_pretty(&net).map_err(|e| format!("Serialize error: {e}"))?;
    let full_id = net.id.unwrap_or_else(|| id.clone());
    let short_id: String = full_id.chars().take(12).collect();
    let name = net.name.unwrap_or_else(|| short_id.clone());
    let is_system = crate::migration::is_system_network(&name);

    let ipam_driver = net.ipam.as_ref().and_then(|i| i.driver.clone());
    let ipam_configs: Vec<NetworkIpamConfigDto> = net
        .ipam
        .and_then(|i| i.config)
        .unwrap_or_default()
        .into_iter()
        .map(|c| NetworkIpamConfigDto {
            subnet: c.subnet,
            gateway: c.gateway,
            ip_range: c.ip_range,
        })
        .collect();

    let mut containers: Vec<NetworkContainerDto> = net
        .containers
        .unwrap_or_default()
        .into_iter()
        .map(|(cid, c)| {
            let cshort: String = cid.chars().take(12).collect();
            NetworkContainerDto {
                id: cid,
                short_id: cshort.clone(),
                name: c.name.unwrap_or(cshort),
                ipv4_address: c.ipv4_address.unwrap_or_default(),
                ipv6_address: c.ipv6_address.unwrap_or_default(),
                mac_address: c.mac_address.unwrap_or_default(),
            }
        })
        .collect();
    containers.sort_by(|a, b| a.name.cmp(&b.name));

    let mut options: Vec<(String, String)> = net
        .options
        .unwrap_or_default()
        .into_iter()
        .collect();
    options.sort_by(|a, b| a.0.cmp(&b.0));

    let mut labels: Vec<(String, String)> = net
        .labels
        .unwrap_or_default()
        .into_iter()
        .collect();
    labels.sort_by(|a, b| a.0.cmp(&b.0));

    Ok(NetworkDetailsDto {
        id: full_id,
        short_id,
        name,
        driver: net.driver.unwrap_or_else(|| "bridge".to_string()),
        scope: net.scope.unwrap_or_else(|| "local".to_string()),
        internal: net.internal.unwrap_or(false),
        attachable: net.attachable.unwrap_or(false),
        enable_ipv6: net.enable_ipv6.unwrap_or(false),
        is_system,
        created: net.created,
        ipam_driver,
        ipam_configs,
        containers,
        options,
        labels,
        raw_inspect_json,
    })
}

#[tauri::command]
pub async fn create_network(
    state: State<'_, Arc<AppState>>,
    req: CreateNetworkRequest,
) -> Result<String, String> {
    let trimmed = req.name.trim();
    if trimmed.is_empty() {
        return Err("Network name cannot be empty".to_string());
    }
    state.touch_activity();
    let docker = state.docker().await?;

    let subnet = req
        .subnet
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let gateway = req
        .gateway
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let ipam = if subnet.is_some() || gateway.is_some() {
        Ipam {
            driver: Some("default".to_string()),
            config: Some(vec![IpamConfig {
                subnet,
                gateway,
                ..Default::default()
            }]),
            options: None,
        }
    } else {
        Ipam::default()
    };

    let driver = if req.driver.trim().is_empty() {
        "bridge".to_string()
    } else {
        req.driver.trim().to_string()
    };

    let res = docker
        .create_network(CreateNetworkOptions {
            name: trimmed.to_string(),
            check_duplicate: true,
            driver,
            internal: req.internal,
            attachable: req.attachable,
            ingress: false,
            ipam,
            enable_ipv6: req.enable_ipv6,
            options: HashMap::new(),
            labels: HashMap::new(),
        })
        .await
        .map_err(|e| format!("Failed to create network `{trimmed}`: {e}"))?;

    Ok(res.id)
}

#[tauri::command]
pub async fn remove_network(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    if crate::migration::is_system_network(&id) {
        return Err(format!("Cannot remove built-in system network `{id}`"));
    }
    state.touch_activity();
    let docker = state.docker().await?;
    if let Ok(net) = docker
        .inspect_network(&id, None::<InspectNetworkOptions<String>>)
        .await
    {
        if let Some(name) = net.name.as_deref() {
            if crate::migration::is_system_network(name) {
                return Err(format!("Cannot remove built-in system network `{name}`"));
            }
        }
    }
    docker
        .remove_network(&id)
        .await
        .map_err(|e| format!("Remove network failed: {e}"))
}

#[tauri::command]
pub async fn connect_network(
    state: State<'_, Arc<AppState>>,
    network_id: String,
    container_id: String,
) -> Result<(), String> {
    state.touch_activity();
    let docker = state.docker().await?;
    docker
        .connect_network(
            &network_id,
            ConnectNetworkOptions {
                container: container_id,
                endpoint_config: EndpointSettings::default(),
            },
        )
        .await
        .map_err(|e| format!("Connect container to network failed: {e}"))
}

#[tauri::command]
pub async fn disconnect_network(
    state: State<'_, Arc<AppState>>,
    network_id: String,
    container_id: String,
    force: bool,
) -> Result<(), String> {
    state.touch_activity();
    let docker = state.docker().await?;
    docker
        .disconnect_network(
            &network_id,
            DisconnectNetworkOptions {
                container: container_id,
                force,
            },
        )
        .await
        .map_err(|e| format!("Disconnect container from network failed: {e}"))
}

#[tauri::command]
pub async fn prune_networks(
    state: State<'_, Arc<AppState>>,
) -> Result<PruneNetworksReport, String> {
    state.touch_activity();
    let docker = state.docker().await?;
    let res = docker
        .prune_networks(None::<PruneNetworksOptions<String>>)
        .await
        .map_err(|e| format!("Prune networks failed: {e}"))?;
    Ok(PruneNetworksReport {
        networks_deleted: res.networks_deleted.unwrap_or_default(),
    })
}

#[tauri::command]
pub async fn remove_volume(
    state: State<'_, Arc<AppState>>,
    name: String,
    force: bool,
) -> Result<(), String> {
    state.touch_activity();
    let docker = state.docker().await?;
    docker
        .remove_volume(&name, Some(RemoveVolumeOptions { force }))
        .await
        .map_err(|e| format!("Remove volume failed: {e}"))
}

#[tauri::command]
pub async fn get_disk_overview(state: State<'_, Arc<AppState>>) -> Result<DiskOverview, String> {
    let distro = state.active_distro().await;

    #[cfg(target_os = "windows")]
    let (vhdx_path, vhdx_size_opt, is_sparse_opt) = tokio::task::spawn_blocking({
        let d = distro.clone();
        move || get_vhdx_info(&d)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?;

    #[cfg(target_os = "macos")]
    let (vhdx_path, vhdx_size_opt, is_sparse_opt) = {
        let (p, sz, sp) = tokio::task::spawn_blocking(crate::engine::macos::get_apfs_disk_info)
            .await
            .map_err(|e| format!("Task join error: {e}"))?;
        (p, Some(sz), Some(sp))
    };

    #[cfg(target_os = "linux")]
    let (vhdx_path, vhdx_size_opt, is_sparse_opt): (Option<String>, Option<u64>, Option<bool>) = {
        let sock = crate::engine::linux::resolve_docker_socket();
        let dir = crate::engine::linux::data_dir_path(&sock);
        (Some(dir.to_string_lossy().to_string()), None, Some(true))
    };

    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    let (vhdx_path, vhdx_size_opt, is_sparse_opt): (Option<String>, Option<u64>, Option<bool>) =
        (None, None, Some(true));

    let vhdx_size_bytes = vhdx_size_opt.unwrap_or(0);
    let is_sparse = is_sparse_opt.unwrap_or(false);

    let docker = state.docker().await?;
    let df = docker
        .df()
        .await
        .map_err(|e| format!("Failed to query Docker /system/df: {e}"))?;

    let df_images = df.images.unwrap_or_default();
    let images_bytes: u64 = df_images.iter().map(|i| i.size.max(0) as u64).sum();
    let reclaimable_images: u64 = df_images
        .iter()
        .filter(|i| i.containers == 0)
        .map(|i| i.size.max(0) as u64)
        .sum();

    let containers_bytes: u64 = df
        .containers
        .unwrap_or_default()
        .iter()
        .map(|c| c.size_rw.unwrap_or(0).max(0) as u64)
        .sum();

    let df_volumes = df.volumes.unwrap_or_default();
    let volumes_bytes: u64 = df_volumes
        .iter()
        .map(|v| {
            v.usage_data
                .as_ref()
                .map(|u| u.size.max(0) as u64)
                .unwrap_or(0)
        })
        .sum();
    let reclaimable_volumes: u64 = df_volumes
        .iter()
        .filter(|v| {
            v.usage_data
                .as_ref()
                .map(|u| u.ref_count == 0)
                .unwrap_or(false)
        })
        .map(|v| {
            v.usage_data
                .as_ref()
                .map(|u| u.size.max(0) as u64)
                .unwrap_or(0)
        })
        .sum();

    let df_build_cache = df.build_cache.unwrap_or_default();
    let build_cache_bytes: u64 = df_build_cache
        .iter()
        .map(|b| b.size.unwrap_or(0).max(0) as u64)
        .sum();
    let reclaimable_build_cache: u64 = df_build_cache
        .iter()
        .filter(|b| b.in_use != Some(true))
        .map(|b| b.size.unwrap_or(0).max(0) as u64)
        .sum();

    let docker_active_bytes = images_bytes + containers_bytes + volumes_bytes + build_cache_bytes;
    let docker_reclaimable_bytes =
        reclaimable_images + reclaimable_volumes + reclaimable_build_cache;
    let vhdx_overhead_bytes = vhdx_size_bytes.saturating_sub(docker_active_bytes);

    Ok(DiskOverview {
        distro_name: distro,
        vhdx_path,
        vhdx_size_bytes,
        is_sparse,
        images_bytes,
        containers_bytes,
        volumes_bytes,
        build_cache_bytes,
        docker_active_bytes,
        docker_reclaimable_bytes,
        vhdx_overhead_bytes,
    })
}

#[tauri::command]
pub async fn prune_storage(
    state: State<'_, Arc<AppState>>,
    req: PruneRequest,
) -> Result<PruneReport, String> {
    state.touch_activity();
    let docker = state.docker().await?;
    let mut containers_deleted = 0usize;
    let mut images_deleted = 0usize;
    let mut volumes_deleted = 0usize;
    let mut reclaimed = 0u64;

    if req.containers {
        let res = docker
            .prune_containers(None::<PruneContainersOptions<String>>)
            .await
            .map_err(|e| format!("Prune containers failed: {e}"))?;
        containers_deleted = res.containers_deleted.map(|v| v.len()).unwrap_or(0);
        reclaimed += res.space_reclaimed.unwrap_or(0).max(0) as u64;
    }

    if req.images {
        let mut filters = HashMap::new();
        if req.all_unused_images {
            filters.insert("dangling".to_string(), vec!["false".to_string()]);
        } else {
            filters.insert("dangling".to_string(), vec!["true".to_string()]);
        }
        let res = docker
            .prune_images(Some(PruneImagesOptions { filters }))
            .await
            .map_err(|e| format!("Prune images failed: {e}"))?;
        images_deleted = res.images_deleted.map(|v| v.len()).unwrap_or(0);
        reclaimed += res.space_reclaimed.unwrap_or(0).max(0) as u64;
    }

    if req.volumes {
        let res = docker
            .prune_volumes(None::<PruneVolumesOptions<String>>)
            .await
            .map_err(|e| format!("Prune volumes failed: {e}"))?;
        volumes_deleted = res.volumes_deleted.map(|v| v.len()).unwrap_or(0);
        reclaimed += res.space_reclaimed.unwrap_or(0).max(0) as u64;
    }

    if req.build_cache {
        let cache_before: u64 = docker
            .df()
            .await
            .ok()
            .and_then(|d| d.build_cache)
            .unwrap_or_default()
            .iter()
            .map(|b| b.size.unwrap_or(0).max(0) as u64)
            .sum();

        #[cfg(target_os = "windows")]
        {
            let distro = state.active_distro().await;
            let out = crate::engine::wsl::wsl_async_command()
                .args([
                    "-d",
                    &distro,
                    "-u",
                    "root",
                    "--",
                    "docker",
                    "builder",
                    "prune",
                    "-af",
                ])
                .output()
                .await
                .map_err(|e| format!("Prune build cache failed: {e}"))?;
            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr);
                return Err(format!("Prune build cache failed: {err}"));
            }
        }

        #[cfg(target_os = "macos")]
        {
            let cfg_now = state.config.read().await.clone();
            let out = if matches!(cfg_now.engine_mode, EngineMode::ManagedAlpine) {
                let lima_bin = crate::engine::macos::find_bin_path("limactl")
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_else(|| "limactl".to_string());
                tokio::process::Command::new(lima_bin)
                    .args([
                        "shell",
                        crate::engine::macos::MANAGED_LIMA_NAME,
                        "docker",
                        "builder",
                        "prune",
                        "-af",
                    ])
                    .output()
                    .await
            } else {
                let docker_bin = crate::engine::macos::find_bin_path("docker")
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_else(|| "docker".to_string());
                tokio::process::Command::new(docker_bin)
                    .args(["builder", "prune", "-af"])
                    .output()
                    .await
            }
            .map_err(|e| format!("Prune build cache failed: {e}"))?;
            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr);
                return Err(format!("Prune build cache failed: {err}"));
            }
        }

        #[cfg(target_os = "linux")]
        {
            let out = tokio::process::Command::new("docker")
                .args(["builder", "prune", "-af"])
                .output()
                .await
                .map_err(|e| format!("Prune build cache failed: {e}"))?;
            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr);
                return Err(format!("Prune build cache failed: {err}"));
            }
        }

        let cache_after: u64 = docker
            .df()
            .await
            .ok()
            .and_then(|d| d.build_cache)
            .unwrap_or_default()
            .iter()
            .map(|b| b.size.unwrap_or(0).max(0) as u64)
            .sum();
        reclaimed += cache_before.saturating_sub(cache_after);
    }

    let cfg_now = state.config.read().await.clone();
    // External runtimes (OrbStack, Colima, Docker Desktop, ...) manage their own
    // VM disk; skip the trim instead of failing after a successful prune.
    let trim_supported = !matches!(cfg_now.engine_mode, EngineMode::ExternalSocket(_));
    let fstrim_result = if req.run_fstrim_after && trim_supported {
        match active_backend().reclaim_disk(&cfg_now).await {
            Ok(res) => Some(res),
            Err(_) if cfg!(target_os = "linux") => None,
            Err(e) => return Err(e),
        }
    } else {
        None
    };

    Ok(PruneReport {
        containers_deleted,
        images_deleted,
        volumes_deleted,
        docker_reclaimed_bytes: reclaimed,
        fstrim_result,
    })
}

#[tauri::command]
pub async fn run_fstrim(state: State<'_, Arc<AppState>>) -> Result<ReclaimResult, String> {
    state.touch_activity();
    let cfg = state.config.read().await.clone();
    active_backend().reclaim_disk(&cfg).await
}

#[tauri::command]
pub async fn toggle_sparse_vhd(
    state: State<'_, Arc<AppState>>,
    distro: String,
    enable: bool,
) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        let res = set_distro_sparse(&distro, enable).await?;
        if distro.eq_ignore_ascii_case(&state.active_distro().await) {
            let _ = state.ensure_awake().await;
        }
        Ok(res)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (state, distro, enable);
        Err("Sparse VHD toggle is only needed on Windows WSL2".to_string())
    }
}

#[tauri::command]
pub async fn list_wsl_distros() -> Result<Vec<WslDistroInfo>, String> {
    #[cfg(target_os = "windows")]
    {
        tokio::task::spawn_blocking(|| list_wsl_distros_sync(true))
            .await
            .map_err(|e| format!("Task join error: {e}"))?
    }
    #[cfg(target_os = "macos")]
    {
        tokio::task::spawn_blocking(|| {
            let mut list = Vec::new();
            if crate::engine::macos::lima_instance_exists() {
                let (path, size, sparse) = crate::engine::macos::get_apfs_disk_info();
                list.push(WslDistroInfo {
                    name: crate::engine::macos::MANAGED_LIMA_NAME.to_string(),
                    state: "Configured".to_string(),
                    wsl_version: 2,
                    is_default: true,
                    vhdx_path: path,
                    vhdx_size_bytes: Some(size),
                    is_sparse: Some(sparse),
                    has_docker: true,
                });
            }
            for (label, sock) in crate::engine::macos::detect_external_sockets() {
                let reachable = crate::engine::macos::is_socket_reachable(&sock);
                list.push(WslDistroInfo {
                    name: sock.to_string_lossy().to_string(),
                    state: if reachable {
                        format!("{label} (Running)")
                    } else {
                        format!("{label} (Stopped)")
                    },
                    wsl_version: 2,
                    is_default: false,
                    vhdx_path: None,
                    vhdx_size_bytes: None,
                    is_sparse: None,
                    has_docker: reachable,
                });
            }
            list
        })
        .await
        .map_err(|e| format!("Task join error: {e}"))
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        Ok(vec![])
    }
}

#[tauri::command]
pub async fn switch_engine(
    state: State<'_, Arc<AppState>>,
    mode: EngineMode,
) -> Result<(), String> {
    let mut cfg = state.config.write().await;
    cfg.engine_mode = mode;
    save_app_config(&cfg)?;
    drop(cfg);
    let distro = state.active_distro().await;
    state.invalidate_distro_socat(&distro).await;
    state.reset_docker_client().await;
    *state.engine_state.write().await = EngineState::Stopped;
    Ok(())
}

#[tauri::command]
pub async fn provision_alpine_vm(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    force_reinstall: bool,
) -> Result<(), String> {
    *state.engine_state.write().await = EngineState::Provisioning;
    let cfg = state.config.read().await.clone();

    #[cfg(target_os = "windows")]
    let res = wsl_provision_alpine(Some(&app), &cfg, force_reinstall).await;
    #[cfg(target_os = "macos")]
    let res = crate::engine::macos::provision_lima_vm(Some(&app), &cfg, force_reinstall).await;
    #[cfg(target_os = "linux")]
    let res = {
        let _ = force_reinstall;
        bootstrap::run_auto_setup(Some(&app), &cfg, true, true, false)
            .await
            .map(|_| ())
    };
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    let res: Result<(), String> = {
        let _ = (app, force_reinstall, cfg);
        Err("Unsupported operating system".to_string())
    };

    match res {
        Ok(()) => {
            let mut cfg_w = state.config.write().await;
            cfg_w.engine_mode = EngineMode::default();
            save_app_config(&cfg_w)?;
            drop(cfg_w);
            let distro = state.active_distro().await;
            state.invalidate_distro_socat(&distro).await;
            state.reset_docker_client().await;
            *state.engine_state.write().await = EngineState::Running;
            Ok(())
        }
        Err(e) => {
            *state.engine_state.write().await = EngineState::Error(e.clone());
            Err(e)
        }
    }
}

#[tauri::command]
pub async fn start_engine(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    state.ensure_awake().await
}

#[tauri::command]
pub async fn stop_engine(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let cfg = state.config.read().await.clone();
    active_backend().stop(&cfg).await?;
    state.reset_docker_client().await;
    *state.engine_state.write().await = EngineState::Stopped;
    Ok(())
}

#[tauri::command]
pub async fn sleep_engine(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let cfg = state.config.read().await.clone();
    active_backend().sleep(&cfg).await?;
    state.reset_docker_client().await;
    *state.engine_state.write().await =
        if matches!(cfg.engine_mode, EngineMode::ManagedAlpine | EngineMode::NativeLinux) {
            EngineState::Sleeping
        } else {
            EngineState::Stopped
        };
    Ok(())
}

#[tauri::command]
pub async fn get_wsl_config() -> Result<(WslConfigSettings, String), String> {
    Ok((
        load_wsl_config(),
        wslconfig_path().to_string_lossy().to_string(),
    ))
}

#[tauri::command]
pub async fn save_wsl_config_cmd(settings: WslConfigSettings) -> Result<(), String> {
    save_wsl_config(&settings)
}

#[tauri::command]
pub async fn get_app_config(state: State<'_, Arc<AppState>>) -> Result<AppConfig, String> {
    Ok(state.config.read().await.clone())
}

#[tauri::command]
pub async fn save_app_config_cmd(
    state: State<'_, Arc<AppState>>,
    config: AppConfig,
) -> Result<(), String> {
    save_app_config(&config)?;
    state
        .minimize_to_tray
        .store(config.minimize_to_tray, Ordering::Relaxed);
    let want_default_pipe = config.bind_default_docker_pipe;
    *state.config.write().await = config;
    if want_default_pipe {
        AppState::ensure_default_pipe_listener(state.inner().clone()).await;
    }
    Ok(())
}

#[tauri::command]
pub async fn get_proxy_status(state: State<'_, Arc<AppState>>) -> Result<ProxyStatus, String> {
    #[cfg(target_os = "linux")]
    let primary_listening = {
        let ok = tokio::task::spawn_blocking(|| {
            let sock = crate::engine::linux::resolve_docker_socket();
            crate::engine::linux::socket_reachable(&sock)
        })
        .await
        .unwrap_or(false);
        state.primary_listening.store(ok, Ordering::Relaxed);
        ok
    };
    #[cfg(not(target_os = "linux"))]
    let primary_listening = state.primary_listening.load(Ordering::Relaxed);

    Ok(ProxyStatus {
        primary_pipe: primary_endpoint_label(),
        primary_listening,
        default_pipe: secondary_endpoint_label(),
        default_pipe_listening: state.default_pipe_listening.load(Ordering::Relaxed),
        default_pipe_note: state.default_pipe_note.read().await.clone(),
        active_connections: state.active_connections.load(Ordering::Relaxed),
    })
}

#[tauri::command]
pub async fn retry_default_pipe(state: State<'_, Arc<AppState>>) -> Result<ProxyStatus, String> {
    AppState::ensure_default_pipe_listener(state.inner().clone()).await;
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    get_proxy_status(state).await
}

#[tauri::command]
pub async fn check_environment(
    state: State<'_, Arc<AppState>>,
) -> Result<EnvironmentStatus, String> {
    let cfg = state.config.read().await.clone();
    tokio::task::spawn_blocking(move || bootstrap::check_environment_status(&cfg))
        .await
        .map_err(|e| format!("Task join error: {e}"))
}

#[tauri::command]
pub async fn install_wsl2(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<WslInstallOutcome, String> {
    let outcome = bootstrap::install_wsl2_elevated(Some(&app)).await?;
    let mut cfg = state.config.write().await;
    cfg.pending_setup_after_reboot = outcome.needs_reboot;
    save_app_config(&cfg)?;
    Ok(outcome)
}

#[tauri::command]
pub async fn auto_setup_environment(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    install_vm: bool,
    install_cli: bool,
    force_cli: bool,
) -> Result<EnvironmentStatus, String> {
    if install_vm {
        *state.engine_state.write().await = EngineState::Provisioning;
    }
    let cfg = state.config.read().await.clone();
    let res = bootstrap::run_auto_setup(Some(&app), &cfg, install_vm, install_cli, force_cli).await;

    match res {
        Ok(status) => {
            let mut cfg_w = state.config.write().await;
            if install_vm {
                cfg_w.engine_mode = EngineMode::default();
            }
            cfg_w.pending_setup_after_reboot = false;
            save_app_config(&cfg_w)?;
            drop(cfg_w);

            if install_vm {
                let distro = state.active_distro().await;
                state.invalidate_distro_socat(&distro).await;
                state.reset_docker_client().await;
                *state.engine_state.write().await = EngineState::Running;
            }
            Ok(status)
        }
        Err(e) => {
            if install_vm {
                *state.engine_state.write().await = EngineState::Error(e.clone());
            }
            Err(e)
        }
    }
}

#[tauri::command]
pub async fn install_docker_cli(
    app: AppHandle,
    force: bool,
) -> Result<CliInstallResult, String> {
    bootstrap::install_windows_docker_cli(Some(&app), force).await
}

#[tauri::command]
pub async fn get_launch_at_startup() -> Result<bool, String> {
    tokio::task::spawn_blocking(bootstrap::get_launch_at_startup)
        .await
        .map_err(|e| format!("Task join error: {e}"))
}

#[tauri::command]
pub async fn set_launch_at_startup(enable: bool, minimized: Option<bool>) -> Result<(), String> {
    let min = minimized.unwrap_or(true);
    tokio::task::spawn_blocking(move || bootstrap::set_launch_at_startup(enable, min))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[cfg(test)]
mod stats_tests {
    use super::*;

    #[test]
    fn computes_container_cpu_and_mem_percents() {
        let (cpu, mem) = compute_cpu_and_mem_percents(50_000_000, 100_000_000, 4, 256, 1024);
        assert!((cpu - 200.0).abs() < 0.01);
        assert!((mem - 25.0).abs() < 0.01);

        let (cpu_zero, mem_zero) = compute_cpu_and_mem_percents(0, 0, 2, 100, 0);
        assert_eq!(cpu_zero, 0.0);
        assert_eq!(mem_zero, 0.0);
    }
}
