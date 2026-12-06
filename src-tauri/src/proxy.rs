use crate::engine::{active_backend, AppConfig, EngineMode, EngineState};
use bollard::Docker;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::{Mutex, RwLock};

#[cfg(target_os = "windows")]
use crate::engine::wsl::wsl_async_command;

pub const PRIMARY_PIPE_NAME: &str = r"\\.\pipe\slimdock_engine";
pub const DEFAULT_DOCKER_PIPE_NAME: &str = r"\\.\pipe\docker_engine";

pub fn primary_endpoint_label() -> String {
    #[cfg(target_os = "windows")]
    {
        PRIMARY_PIPE_NAME.to_string()
    }
    #[cfg(target_os = "macos")]
    {
        crate::engine::macos::slimdock_proxy_socket_path()
            .to_string_lossy()
            .to_string()
    }
    #[cfg(target_os = "linux")]
    {
        crate::engine::linux::resolve_docker_socket_str()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        "/var/run/docker.sock".to_string()
    }
}

pub fn secondary_endpoint_label() -> String {
    #[cfg(target_os = "windows")]
    {
        DEFAULT_DOCKER_PIPE_NAME.to_string()
    }
    #[cfg(target_os = "macos")]
    {
        "Lima Apple VZ upstream socket".to_string()
    }
    #[cfg(target_os = "linux")]
    {
        "systemd docker.socket".to_string()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        "—".to_string()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ProxyStatus {
    pub primary_pipe: String,
    pub primary_listening: bool,
    pub default_pipe: String,
    pub default_pipe_listening: bool,
    pub default_pipe_note: Option<String>,
    pub active_connections: u64,
}

pub struct AppState {
    pub config: RwLock<AppConfig>,
    pub engine_state: RwLock<EngineState>,
    pub wake_lock: Mutex<()>,
    pub last_activity_epoch_secs: AtomicU64,
    pub primary_listening: AtomicBool,
    pub default_pipe_listening: AtomicBool,
    pub default_pipe_note: RwLock<Option<String>>,
    pub active_connections: AtomicU64,
    pub docker_client: RwLock<Option<Docker>>,
    pub cached_docker_version: RwLock<Option<(Option<String>, Option<String>)>>,
    pub cached_counts: RwLock<Option<(Option<usize>, Option<usize>, u64)>>,
    pub minimize_to_tray: AtomicBool,
    pub distro_has_socat: RwLock<HashMap<String, bool>>,
    #[cfg(target_os = "windows")]
    pub wsl_mux: crate::wsl_mux::WslMuxPool,
}

impl AppState {
    pub fn new(config: AppConfig) -> Arc<Self> {
        let minimize = config.minimize_to_tray;
        Arc::new(Self {
            config: RwLock::new(config),
            engine_state: RwLock::new(EngineState::Stopped),
            wake_lock: Mutex::new(()),
            last_activity_epoch_secs: AtomicU64::new(now_epoch_secs()),
            primary_listening: AtomicBool::new(false),
            default_pipe_listening: AtomicBool::new(false),
            default_pipe_note: RwLock::new(None),
            active_connections: AtomicU64::new(0),
            docker_client: RwLock::new(None),
            cached_docker_version: RwLock::new(None),
            cached_counts: RwLock::new(None),
            minimize_to_tray: AtomicBool::new(minimize),
            distro_has_socat: RwLock::new(HashMap::new()),
            #[cfg(target_os = "windows")]
            wsl_mux: crate::wsl_mux::WslMuxPool::new(),
        })
    }

    pub async fn docker(&self) -> Result<Docker, String> {
        {
            let guard = self.docker_client.read().await;
            if let Some(client) = guard.as_ref() {
                return Ok(client.clone());
            }
        }
        let mut guard = self.docker_client.write().await;
        if let Some(client) = guard.as_ref() {
            return Ok(client.clone());
        }
        let client = crate::docker_api::connect_docker()?;
        *guard = Some(client.clone());
        Ok(client)
    }

    pub async fn reset_docker_client(&self) {
        *self.docker_client.write().await = None;
        *self.cached_docker_version.write().await = None;
        *self.cached_counts.write().await = None;
        #[cfg(target_os = "windows")]
        self.wsl_mux.reset().await;
    }

    pub async fn invalidate_distro_socat(&self, distro: &str) {
        self.distro_has_socat.write().await.remove(distro);
    }

    pub async fn ensure_default_pipe_listener(state: Arc<Self>) {
        #[cfg(target_os = "windows")]
        {
            if state.default_pipe_listening.load(Ordering::Relaxed) {
                return;
            }
            let bind_default = state.config.read().await.bind_default_docker_pipe;
            if !bind_default {
                *state.default_pipe_note.write().await =
                    Some("Disabled in Settings".to_string());
                return;
            }
            tokio::spawn(async move {
                run_named_pipe_listener(DEFAULT_DOCKER_PIPE_NAME, false, state).await;
            });
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = state;
        }
    }

    pub fn touch_activity(&self) {
        self.last_activity_epoch_secs
            .store(now_epoch_secs(), Ordering::Relaxed);
    }

    pub async fn active_distro(&self) -> String {
        let cfg = self.config.read().await;
        active_backend().active_distro_name(&cfg)
    }

    pub async fn ensure_awake(&self) -> Result<(), String> {
        if matches!(*self.engine_state.read().await, EngineState::Running) {
            self.touch_activity();
            return Ok(());
        }

        let _guard = self.wake_lock.lock().await;
        if matches!(*self.engine_state.read().await, EngineState::Running) {
            self.touch_activity();
            return Ok(());
        }
        self.touch_activity();

        let cfg = self.config.read().await.clone();
        let backend = active_backend();
        let st = backend.status(&cfg).await?;
        match st {
            EngineState::Running => {
                *self.engine_state.write().await = EngineState::Running;
                Ok(())
            }
            EngineState::NotInstalled => {
                *self.engine_state.write().await = EngineState::NotInstalled;
                Err("Container runtime is not installed yet".to_string())
            }
            EngineState::Stopped | EngineState::Sleeping | EngineState::Error(_) => {
                *self.engine_state.write().await = EngineState::Starting;
                match backend.start(&cfg).await {
                    Ok(()) => {
                        *self.engine_state.write().await = EngineState::Running;
                        Ok(())
                    }
                    Err(e) => {
                        *self.engine_state.write().await = EngineState::Error(e.clone());
                        Err(e)
                    }
                }
            }
            EngineState::Starting | EngineState::Provisioning => Ok(()),
        }
    }
}

pub fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

pub fn spawn_proxy_and_watchdog(state: Arc<AppState>) {
    #[cfg(target_os = "windows")]
    {
        let st_primary = state.clone();
        tokio::spawn(async move {
            run_named_pipe_listener(PRIMARY_PIPE_NAME, true, st_primary).await;
        });

        let st_default = state.clone();
        tokio::spawn(async move {
            AppState::ensure_default_pipe_listener(st_default).await;
        });
    }

    #[cfg(target_os = "macos")]
    {
        let st_unix = state.clone();
        tokio::spawn(async move {
            run_macos_unix_proxy(st_unix).await;
        });
    }

    #[cfg(target_os = "linux")]
    {
        let sock = crate::engine::linux::resolve_docker_socket();
        state
            .primary_listening
            .store(crate::engine::linux::socket_reachable(&sock), Ordering::Relaxed);
    }

    let st_watchdog = state;
    tokio::spawn(async move {
        run_auto_sleep_watchdog(st_watchdog).await;
    });
}

#[cfg(target_os = "macos")]
async fn run_macos_unix_proxy(state: Arc<AppState>) {
    use tokio::net::UnixListener;

    let sock_path = crate::engine::macos::slimdock_proxy_socket_path();
    if let Some(parent) = sock_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if sock_path.exists() {
        let _ = std::fs::remove_file(&sock_path);
    }

    let listener = match UnixListener::bind(&sock_path) {
        Ok(l) => {
            state.primary_listening.store(true, Ordering::Relaxed);
            *state.default_pipe_note.write().await =
                Some("Run `docker context use slimdock` or export DOCKER_HOST".to_string());
            l
        }
        Err(e) => {
            tracing::error!("Failed to bind macOS proxy socket {:?}: {e}", sock_path);
            return;
        }
    };

    loop {
        match listener.accept().await {
            Ok((client_stream, _)) => {
                let st = state.clone();
                tokio::spawn(async move {
                    if let Err(e) = handle_unix_proxy_connection(client_stream, st).await {
                        tracing::debug!("macOS unix proxy session ended: {e}");
                    }
                });
            }
            Err(e) => {
                tracing::warn!("macOS unix proxy accept error: {e}");
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        }
    }
}

#[cfg(target_os = "macos")]
async fn handle_unix_proxy_connection(
    mut client: tokio::net::UnixStream,
    state: Arc<AppState>,
) -> Result<(), String> {
    use tokio::io::{self, AsyncWriteExt};
    use tokio::net::UnixStream;

    state.active_connections.fetch_add(1, Ordering::Relaxed);
    struct ConnGuard(Arc<AppState>);
    impl Drop for ConnGuard {
        fn drop(&mut self) {
            self.0.touch_activity();
            self.0.active_connections.fetch_sub(1, Ordering::Relaxed);
        }
    }
    let _conn_guard = ConnGuard(state.clone());

    state
        .ensure_awake()
        .await
        .map_err(|e| format!("Engine wake failed: {e}"))?;

    let cfg = state.config.read().await.clone();
    let upstream_path = crate::engine::macos::resolve_upstream_socket(&cfg);
    let mut upstream = UnixStream::connect(&upstream_path)
        .await
        .map_err(|e| format!("Failed to connect upstream socket {:?}: {e}", upstream_path))?;

    let (mut client_read, mut client_write) = client.split();
    let (mut up_read, mut up_write) = upstream.split();

    let mut to_up = std::pin::pin!(async {
        let _ = io::copy(&mut client_read, &mut up_write).await;
        let _ = up_write.shutdown().await;
    });
    let mut from_up = std::pin::pin!(async {
        let _ = io::copy(&mut up_read, &mut client_write).await;
        let _ = client_write.shutdown().await;
    });

    tokio::select! {
        _ = &mut to_up => {
            let _ = tokio::time::timeout(Duration::from_secs(10), &mut from_up).await;
        }
        _ = &mut from_up => {}
    }

    Ok(())
}

#[cfg(target_os = "windows")]
async fn run_named_pipe_listener(pipe_name: &'static str, is_primary: bool, state: Arc<AppState>) {
    use tokio::net::windows::named_pipe::ServerOptions;

    let mut server = match ServerOptions::new()
        .first_pipe_instance(true)
        .create(pipe_name)
    {
        Ok(s) => {
            if is_primary {
                state.primary_listening.store(true, Ordering::Relaxed);
            } else {
                state.default_pipe_listening.store(true, Ordering::Relaxed);
                *state.default_pipe_note.write().await = None;
            }
            s
        }
        Err(e) => {
            if !is_primary {
                // Retry without first_pipe_instance in case another instance is allowed,
                // otherwise record friendly notice (e.g. Docker Desktop already holds docker_engine).
                *state.default_pipe_note.write().await = Some(format!(
                    "Default docker_engine pipe unavailable ({e}); CLI can use DOCKER_HOST=npipe:////./pipe/slimdock_engine"
                ));
            } else {
                tracing::error!("Failed to bind primary named pipe {pipe_name}: {e}");
            }
            return;
        }
    };

    loop {
        if let Err(e) = server.connect().await {
            tracing::warn!("Named pipe connect error on {pipe_name}: {e}");
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        }

        let client_pipe = server;
        match ServerOptions::new().create(pipe_name) {
            Ok(next_server) => {
                server = next_server;
            }
            Err(e) => {
                tracing::error!("Failed to create next named pipe instance on {pipe_name}: {e}");
                break;
            }
        }

        let st = state.clone();
        tokio::spawn(async move {
            if let Err(e) = handle_pipe_connection(client_pipe, st).await {
                tracing::debug!("Pipe bridge session ended: {e}");
            }
        });
    }
}

#[cfg(target_os = "windows")]
async fn handle_pipe_connection(
    pipe: tokio::net::windows::named_pipe::NamedPipeServer,
    state: Arc<AppState>,
) -> Result<(), String> {
    use std::process::Stdio;
    use tokio::io::{self, AsyncWriteExt};

    state.active_connections.fetch_add(1, Ordering::Relaxed);
    struct ConnGuard(Arc<AppState>);
    impl Drop for ConnGuard {
        fn drop(&mut self) {
            self.0.touch_activity();
            self.0.active_connections.fetch_sub(1, Ordering::Relaxed);
        }
    }
    let _conn_guard = ConnGuard(state.clone());

    let cfg = state.config.read().await.clone();
    if !cfg.bind_default_docker_pipe {
        // Primary pipe always serves the UI; if someone connects here it still works.
    }

    if let Err(e) = state.ensure_awake().await {
        return Err(format!("Engine wake failed: {e}"));
    }

    let distro = state.active_distro().await;
    match state.wsl_mux.open_stream(&distro).await {
        Ok(mux_stream) => {
            use tokio_util::compat::FuturesAsyncReadCompatExt;
            let mut mux_io = mux_stream.compat();
            let (mut mux_read, mut mux_write) = io::split(&mut mux_io);
            let (mut pipe_read, mut pipe_write) = io::split(pipe);

            let mut to_mux = std::pin::pin!(async {
                let _ = io::copy(&mut pipe_read, &mut mux_write).await;
                let _ = mux_write.shutdown().await;
            });
            let mut from_mux = std::pin::pin!(async {
                let _ = io::copy(&mut mux_read, &mut pipe_write).await;
                let _ = pipe_write.shutdown().await;
            });

            tokio::select! {
                _ = &mut to_mux => {
                    let _ = tokio::time::timeout(Duration::from_secs(10), &mut from_mux).await;
                }
                _ = &mut from_mux => {}
            }
            return Ok(());
        }
        Err(e) => {
            tracing::debug!(
                "Persistent yamux relay unavailable for `{distro}` ({e}); falling back to stdio bridge"
            );
        }
    }

    let has_socat = {
        let cached = state.distro_has_socat.read().await.get(&distro).copied();
        match cached {
            Some(val) => val,
            None => {
                let detected = wsl_async_command()
                    .args(["-d", &distro, "-u", "root", "--", "which", "socat"])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .await
                    .map(|s| s.success())
                    .unwrap_or(false);
                state
                    .distro_has_socat
                    .write()
                    .await
                    .insert(distro.clone(), detected);
                detected
            }
        }
    };

    let mut cmd = wsl_async_command();
    if has_socat {
        cmd.args([
            "-d",
            &distro,
            "-u",
            "root",
            "--",
            "socat",
            "-",
            "UNIX-CONNECT:/var/run/docker.sock",
        ]);
    } else {
        cmd.args([
            "-d",
            &distro,
            "-u",
            "root",
            "--",
            "docker",
            "system",
            "dial-stdio",
        ]);
    }

    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to spawn WSL stdio bridge: {e}"))?;

    let mut child_stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Missing child stdin".to_string())?;
    let mut child_stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Missing child stdout".to_string())?;

    let (mut pipe_read, mut pipe_write) = io::split(pipe);

    let mut to_wsl = std::pin::pin!(async {
        let _ = io::copy(&mut pipe_read, &mut child_stdin).await;
        let _ = child_stdin.shutdown().await;
    });
    let mut from_wsl = std::pin::pin!(async {
        let _ = io::copy(&mut child_stdout, &mut pipe_write).await;
        let _ = pipe_write.shutdown().await;
    });

    tokio::select! {
        _ = &mut to_wsl => {
            // Client finished sending (half-close); let server finish streaming response
            let _ = tokio::time::timeout(Duration::from_secs(10), &mut from_wsl).await;
        }
        _ = &mut from_wsl => {}
    }

    let _ = child.kill().await;
    let _ = child.wait().await;
    Ok(())
}

async fn run_auto_sleep_watchdog(state: Arc<AppState>) {
    let mut interval = tokio::time::interval(Duration::from_secs(30));
    loop {
        interval.tick().await;
        let cfg = state.config.read().await.clone();
        let sleep_supported = matches!(
            cfg.engine_mode,
            EngineMode::ManagedAlpine | EngineMode::NativeLinux
        );
        if !sleep_supported || cfg.auto_sleep_minutes == 0 {
            continue;
        }

        let current_state = state.engine_state.read().await.clone();
        if !matches!(current_state, EngineState::Running) {
            continue;
        }

        let idle_secs = now_epoch_secs().saturating_sub(
            state.last_activity_epoch_secs.load(Ordering::Relaxed),
        );
        if idle_secs < cfg.auto_sleep_minutes * 60 {
            continue;
        }

        if state.active_connections.load(Ordering::Relaxed) > 0 {
            continue;
        }

        // Only sleep if 0 containers are running
        if let Ok(docker) = state.docker().await {
            if let Ok(containers) = docker.list_containers::<String>(None).await {
                if !containers.is_empty() {
                    continue;
                }
            }
        }

        let _ = active_backend().sleep(&cfg).await;
        state.reset_docker_client().await;
        *state.engine_state.write().await = EngineState::Sleeping;
    }
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::*;
    use crate::engine::wsl::get_vhdx_info;
    use bollard::container::ListContainersOptions;
    use bollard::Docker;

    #[tokio::test]
    async fn live_named_pipe_proxy_smoke_test_readonly() {
        // Attach read-only to existing running Ubuntu distro if present, without modifying anything.
        if !crate::engine::wsl::distro_docker_running("Ubuntu") {
            return;
        }
        let mut cfg = AppConfig::default();
        cfg.engine_mode = EngineMode::WslDistro("Ubuntu".to_string());
        cfg.bind_default_docker_pipe = false;
        let state = AppState::new(cfg);

        let test_pipe = r"\\.\pipe\slimdock_test_smoke";
        let st_clone = state.clone();
        let server_handle = tokio::spawn(async move {
            use tokio::net::windows::named_pipe::ServerOptions;
            let mut server = ServerOptions::new()
                .first_pipe_instance(true)
                .create(test_pipe)
                .expect("create test named pipe");
            loop {
                if server.connect().await.is_err() {
                    break;
                }
                let client = server;
                server = ServerOptions::new()
                    .create(test_pipe)
                    .expect("create next test pipe instance");
                let st = st_clone.clone();
                tokio::spawn(async move {
                    let _ = handle_pipe_connection(client, st).await;
                });
            }
        });

        tokio::time::sleep(Duration::from_millis(150)).await;

        let docker =
            Docker::connect_with_named_pipe(test_pipe, 30, bollard::API_DEFAULT_VERSION)
                .expect("bollard connect_with_named_pipe");

        let version = docker.version().await.expect("docker version via pipe");
        assert!(version.version.is_some());

        let containers = docker
            .list_containers(Some(ListContainersOptions::<String> {
                all: true,
                ..Default::default()
            }))
            .await
            .expect("list containers via pipe");
        assert!(!containers.is_empty());

        let df = docker.df().await.expect("docker df via pipe");
        assert!(df.images.is_some());

        let (vhdx_path, vhdx_size, is_sparse) = get_vhdx_info("Ubuntu");
        assert!(
            state.wsl_mux.is_connected_for("Ubuntu").await,
            "expected persistent yamux WSL bridge to be active"
        );

        // Measure pooled reuse performance on inspect + logs + 10-way parallel burst
        if let Some(first_id) = containers.first().and_then(|c| c.id.as_deref()) {
            use bollard::container::{InspectContainerOptions, LogsOptions};
            use futures_util::future::join_all;
            use futures_util::StreamExt;
            let t0 = std::time::Instant::now();
            let _ = docker
                .inspect_container(first_id, None::<InspectContainerOptions>)
                .await
                .expect("inspect via pipe");
            let inspect_ms = t0.elapsed().as_millis();

            let t1 = std::time::Instant::now();
            let mut log_stream = docker.logs(
                first_id,
                Some(LogsOptions::<String> {
                    stdout: true,
                    stderr: true,
                    tail: "50".to_string(),
                    timestamps: true,
                    ..Default::default()
                }),
            );
            while let Some(Ok(_)) = log_stream.next().await {}
            let logs_ms = t1.elapsed().as_millis();

            // Force 10 distinct connections simultaneously via separate Docker clients
            let t2 = std::time::Instant::now();
            let par_tasks = (0..10).map(|_| async {
                let c =
                    Docker::connect_with_named_pipe(test_pipe, 30, bollard::API_DEFAULT_VERSION)
                        .expect("parallel named pipe client");
                c.inspect_container(first_id, None::<InspectContainerOptions>)
                    .await
                    .expect("parallel inspect via mux");
            });
            join_all(par_tasks).await;
            let parallel_10_ms = t2.elapsed().as_millis();

            println!(
                "Smoke OK: Docker={}, containers={}, vhdx={:?}, size={:?}, sparse={:?}, inspect_ms={}, logs_ms={}, parallel_10_ms={}",
                version.version.unwrap_or_default(),
                containers.len(),
                vhdx_path,
                vhdx_size,
                is_sparse,
                inspect_ms,
                logs_ms,
                parallel_10_ms
            );
        } else {
            println!(
                "Smoke OK: Docker={}, containers={}, vhdx={:?}, size={:?}, sparse={:?}",
                version.version.unwrap_or_default(),
                containers.len(),
                vhdx_path,
                vhdx_size,
                is_sparse
            );
        }

        server_handle.abort();
    }
}
