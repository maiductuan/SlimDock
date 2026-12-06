use crate::engine::{AppConfig, BoxFuture, EngineState, ReclaimResult, RuntimeBackend};

pub struct LinuxNativeBackend;

impl RuntimeBackend for LinuxNativeBackend {
    fn active_distro_name(&self, _config: &AppConfig) -> String {
        "linux-native".to_string()
    }

    fn status<'a>(&'a self, _config: &'a AppConfig) -> BoxFuture<'a, EngineState> {
        Box::pin(async {
            if std::path::Path::new("/var/run/docker.sock").exists() {
                Ok(EngineState::Running)
            } else {
                Ok(EngineState::Stopped)
            }
        })
    }

    fn start<'a>(&'a self, _config: &'a AppConfig) -> BoxFuture<'a, ()> {
        Box::pin(async { Err("Linux backend auto-start not implemented yet".to_string()) })
    }

    fn stop<'a>(&'a self, _config: &'a AppConfig) -> BoxFuture<'a, ()> {
        Box::pin(async { Err("Linux backend stop not implemented yet".to_string()) })
    }

    fn sleep<'a>(&'a self, _config: &'a AppConfig) -> BoxFuture<'a, ()> {
        Box::pin(async { Ok(()) })
    }

    fn reclaim_disk<'a>(&'a self, _config: &'a AppConfig) -> BoxFuture<'a, ReclaimResult> {
        Box::pin(async { Err("Disk trim not applicable on native Linux".to_string()) })
    }
}
