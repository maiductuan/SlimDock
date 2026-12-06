use crate::engine::{AppConfig, BoxFuture, EngineState, ReclaimResult, RuntimeBackend};

pub struct MacVzBackend;

impl RuntimeBackend for MacVzBackend {
    fn active_distro_name(&self, _config: &AppConfig) -> String {
        "macos-vz".to_string()
    }

    fn status<'a>(&'a self, _config: &'a AppConfig) -> BoxFuture<'a, EngineState> {
        Box::pin(async { Ok(EngineState::NotInstalled) })
    }

    fn start<'a>(&'a self, _config: &'a AppConfig) -> BoxFuture<'a, ()> {
        Box::pin(async { Err("macOS Virtualization.framework backend pending".to_string()) })
    }

    fn stop<'a>(&'a self, _config: &'a AppConfig) -> BoxFuture<'a, ()> {
        Box::pin(async { Err("macOS Virtualization.framework backend pending".to_string()) })
    }

    fn sleep<'a>(&'a self, _config: &'a AppConfig) -> BoxFuture<'a, ()> {
        Box::pin(async { Err("macOS Virtualization.framework backend pending".to_string()) })
    }

    fn reclaim_disk<'a>(&'a self, _config: &'a AppConfig) -> BoxFuture<'a, ReclaimResult> {
        Box::pin(async { Err("macOS Virtualization.framework backend pending".to_string()) })
    }
}
