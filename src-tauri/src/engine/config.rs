use crate::engine::{AppConfig, EngineMode, WslConfigSettings};
use std::fs;
use std::path::PathBuf;

pub fn app_data_dir() -> PathBuf {
    let base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("SlimDock")
}

pub fn config_file_path() -> PathBuf {
    app_data_dir().join("config.json")
}

pub fn wslconfig_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".wslconfig")
}

pub fn load_app_config() -> AppConfig {
    let path = config_file_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(cfg) = serde_json::from_str::<AppConfig>(&raw) {
            return cfg;
        }
    }

    let mut cfg = AppConfig::default();

    #[cfg(target_os = "windows")]
    {
        if let Ok(distros) = crate::engine::wsl::list_wsl_distros_sync(false) {
            let has_managed = distros
                .iter()
                .any(|d| d.name.eq_ignore_ascii_case("slimdock"));
            if !has_managed {
                if let Some(running_docker) = distros
                    .iter()
                    .find(|d| d.wsl_version == 2 && d.state.eq_ignore_ascii_case("Running"))
                {
                    if crate::engine::wsl::distro_has_docker(&running_docker.name) {
                        cfg.engine_mode = EngineMode::WslDistro(running_docker.name.clone());
                    }
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        if !crate::engine::macos::lima_instance_exists() {
            if let Some((_, sock_path)) = crate::engine::macos::detect_external_sockets()
                .into_iter()
                .find(|(_, p)| crate::engine::macos::is_socket_reachable(p))
            {
                cfg.engine_mode = EngineMode::ExternalSocket(sock_path.to_string_lossy().to_string());
            }
        }
    }

    let _ = save_app_config(&cfg);
    cfg
}

pub fn save_app_config(cfg: &AppConfig) -> Result<(), String> {
    let path = config_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create config dir: {e}"))?;
    }
    let json =
        serde_json::to_string_pretty(cfg).map_err(|e| format!("Failed to serialize config: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Failed to write config: {e}"))
}

pub fn parse_wslconfig(content: &str) -> WslConfigSettings {
    let mut settings = WslConfigSettings::default();
    let mut current_section = String::new();

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            current_section = line[1..line.len() - 1].trim().to_ascii_lowercase();
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim();
            match (current_section.as_str(), key.as_str()) {
                ("wsl2", "memory") => settings.memory = val.to_string(),
                ("wsl2", "processors") => {
                    if let Ok(p) = val.parse::<u32>() {
                        settings.processors = Some(p);
                    }
                }
                ("wsl2", "swap") => settings.swap = val.to_string(),
                ("experimental", "automemoryreclaim") => {
                    settings.auto_memory_reclaim = val.to_string()
                }
                ("experimental", "sparsevhd") => {
                    settings.sparse_vhd = val.eq_ignore_ascii_case("true") || val == "1";
                }
                _ => {}
            }
        }
    }

    settings
}

pub fn update_wslconfig_content(existing: &str, settings: &WslConfigSettings) -> String {
    let mut lines: Vec<String> = existing.lines().map(|l| l.to_string()).collect();

    let mut set_key = |section: &str, key: &str, value: Option<String>| {
        let target_sec = format!("[{}]", section.to_ascii_lowercase());
        let key_lower = key.to_ascii_lowercase();

        let mut sec_start: Option<usize> = None;
        let mut sec_end: usize = lines.len();

        for (i, line) in lines.iter().enumerate() {
            let trimmed = line.trim();
            if trimmed.starts_with('[') && trimmed.ends_with(']') {
                if sec_start.is_some() {
                    sec_end = i;
                    break;
                }
                if trimmed.to_ascii_lowercase() == target_sec {
                    sec_start = Some(i);
                }
            }
        }

        if let Some(start) = sec_start {
            let mut found_idx: Option<usize> = None;
            for i in (start + 1)..sec_end {
                let trimmed = lines[i].trim();
                if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with(';') {
                    continue;
                }
                if let Some((k, _)) = trimmed.split_once('=') {
                    if k.trim().to_ascii_lowercase() == key_lower {
                        found_idx = Some(i);
                        break;
                    }
                }
            }

            match (found_idx, value) {
                (Some(idx), Some(val)) => {
                    lines[idx] = format!("{key}={val}");
                }
                (Some(idx), None) => {
                    lines.remove(idx);
                }
                (None, Some(val)) => {
                    lines.insert(sec_end, format!("{key}={val}"));
                }
                (None, None) => {}
            }
        } else if let Some(val) = value {
            if !lines.is_empty() && !lines.last().map(|l| l.trim().is_empty()).unwrap_or(true) {
                lines.push(String::new());
            }
            lines.push(format!("[{section}]"));
            lines.push(format!("{key}={val}"));
        }
    };

    set_key("wsl2", "memory", Some(settings.memory.clone()));
    set_key(
        "wsl2",
        "processors",
        settings.processors.map(|p| p.to_string()),
    );
    set_key("wsl2", "swap", Some(settings.swap.clone()));
    set_key(
        "experimental",
        "autoMemoryReclaim",
        Some(settings.auto_memory_reclaim.clone()),
    );
    set_key(
        "experimental",
        "sparseVhd",
        Some(if settings.sparse_vhd {
            "true".to_string()
        } else {
            "false".to_string()
        }),
    );

    let mut out = lines.join("\n");
    if !out.ends_with('\n') {
        out.push('\n');
    }
    out
}

pub fn load_wsl_config() -> WslConfigSettings {
    let path = wslconfig_path();
    match fs::read_to_string(path) {
        Ok(content) => parse_wslconfig(&content),
        Err(_) => WslConfigSettings::default(),
    }
}

pub fn save_wsl_config(settings: &WslConfigSettings) -> Result<(), String> {
    let path = wslconfig_path();
    let existing = fs::read_to_string(&path).unwrap_or_default();
    let updated = update_wslconfig_content(&existing, settings);
    fs::write(&path, updated).map_err(|e| format!("Failed to write .wslconfig: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_existing_wslconfig_preserving_defaults() {
        let raw = r#"
[wsl2]
memory=6GB
swap=4GB
vmIdleTimeout=-1

[experimental]
autoMemoryReclaim=gradual

[general]
instanceIdleTimeout=-1
"#;
        let parsed = parse_wslconfig(raw);
        assert_eq!(parsed.memory, "6GB");
        assert_eq!(parsed.swap, "4GB");
        assert_eq!(parsed.processors, None);
        assert_eq!(parsed.auto_memory_reclaim, "gradual");
        assert!(parsed.sparse_vhd);
    }

    #[test]
    fn updates_wslconfig_without_losing_unrelated_keys() {
        let raw = "[wsl2]\nmemory=6GB\nvmIdleTimeout=-1\n\n[general]\ninstanceIdleTimeout=-1\n";
        let settings = WslConfigSettings {
            memory: "4GB".to_string(),
            processors: Some(4),
            swap: "1GB".to_string(),
            auto_memory_reclaim: "dropcache".to_string(),
            sparse_vhd: true,
        };
        let out = update_wslconfig_content(raw, &settings);
        assert!(out.contains("memory=4GB"));
        assert!(out.contains("processors=4"));
        assert!(out.contains("swap=1GB"));
        assert!(out.contains("vmIdleTimeout=-1"));
        assert!(out.contains("instanceIdleTimeout=-1"));
        assert!(out.contains("[experimental]"));
        assert!(out.contains("autoMemoryReclaim=dropcache"));
        assert!(out.contains("sparseVhd=true"));
    }
}
