use serde::{Deserialize, Serialize};
use std::future::Future;
use std::pin::Pin;

pub mod bootstrap;
pub mod config;
pub mod linux;
pub mod macos;

#[cfg(target_os = "windows")]
pub mod wsl;

pub use bootstrap::{
    BootstrapAction, CliInstallResult, EnvironmentStatus, SetupProgress, WslInstallOutcome,
};

pub fn current_platform() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

pub fn current_platform_label() -> &'static str {
    if cfg!(target_os = "windows") {
        "Windows WSL2"
    } else if cfg!(target_os = "macos") {
        "macOS Apple VZ"
    } else {
        "Linux Native"
    }
}

pub fn active_backend() -> &'static dyn RuntimeBackend {
    #[cfg(target_os = "windows")]
    {
        &wsl::WslBackend
    }
    #[cfg(target_os = "macos")]
    {
        &macos::MacVzBackend
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        &linux::LinuxNativeBackend
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", content = "name")]
pub enum EngineMode {
    ManagedAlpine,
    WslDistro(String),
    NativeLinux,
    ExternalSocket(String),
}

impl Default for EngineMode {
    fn default() -> Self {
        if cfg!(target_os = "linux") {
            Self::NativeLinux
        } else {
            Self::ManagedAlpine
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "state", content = "detail")]
pub enum EngineState {
    NotInstalled,
    Stopped,
    Starting,
    Running,
    Sleeping,
    Provisioning,
    Error(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WslDistroInfo {
    pub name: String,
    pub state: String,
    pub wsl_version: u8,
    pub is_default: bool,
    pub vhdx_path: Option<String>,
    pub vhdx_size_bytes: Option<u64>,
    pub is_sparse: Option<bool>,
    pub has_docker: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WslConfigSettings {
    pub memory: String,
    pub processors: Option<u32>,
    pub swap: String,
    pub auto_memory_reclaim: String,
    pub sparse_vhd: bool,
}

impl Default for WslConfigSettings {
    fn default() -> Self {
        Self {
            memory: "4GB".to_string(),
            processors: None,
            swap: "1GB".to_string(),
            auto_memory_reclaim: "gradual".to_string(),
            sparse_vhd: true,
        }
    }
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    pub engine_mode: EngineMode,
    pub auto_sleep_minutes: u64,
    pub bind_default_docker_pipe: bool,
    pub minimize_to_tray: bool,
    pub log_max_size: String,
    pub log_max_file: String,
    pub buildkit_gc_keep_storage: String,
    #[serde(default)]
    pub pending_setup_after_reboot: bool,
    #[serde(default)]
    pub vm_memory_gb: Option<u32>,
    #[serde(default)]
    pub vm_cpus: Option<u32>,
    #[serde(default = "default_true")]
    pub start_minimized_at_login: bool,
    #[serde(default)]
    pub auto_start_engine_on_launch: bool,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            engine_mode: EngineMode::default(),
            auto_sleep_minutes: 10,
            bind_default_docker_pipe: true,
            minimize_to_tray: true,
            log_max_size: "10m".to_string(),
            log_max_file: "3".to_string(),
            buildkit_gc_keep_storage: "2GB".to_string(),
            pending_setup_after_reboot: false,
            vm_memory_gb: None,
            vm_cpus: None,
            start_minimized_at_login: true,
            auto_start_engine_on_launch: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiskOverview {
    pub distro_name: String,
    pub vhdx_path: Option<String>,
    pub vhdx_size_bytes: u64,
    pub is_sparse: bool,
    pub images_bytes: u64,
    pub containers_bytes: u64,
    pub volumes_bytes: u64,
    pub build_cache_bytes: u64,
    pub docker_active_bytes: u64,
    pub docker_reclaimable_bytes: u64,
    pub vhdx_overhead_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReclaimResult {
    pub trimmed_output: String,
    pub vhdx_before_bytes: u64,
    pub vhdx_after_bytes: u64,
    pub reclaimed_bytes: u64,
    pub is_sparse: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProvisionProgress {
    pub step: u32,
    pub total: u32,
    pub message: String,
    pub percent: u8,
}

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, String>> + Send + 'a>>;

/// Cross-platform container runtime backend abstraction.
/// Windows uses WSL2 (`wsl.rs`), while Linux (`linux.rs`) and macOS (`macos.rs`)
/// implement native socket / Apple Virtualization.framework backends.
pub trait RuntimeBackend: Send + Sync {
    fn active_distro_name(&self, config: &AppConfig) -> String;
    fn status<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, EngineState>;
    fn start<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, ()>;
    fn stop<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, ()>;
    fn sleep<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, ()>;
    fn reclaim_disk<'a>(&'a self, config: &'a AppConfig) -> BoxFuture<'a, ReclaimResult>;
}
