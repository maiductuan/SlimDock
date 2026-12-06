pub mod docker_api;
pub mod engine;
pub mod migration;
pub mod proxy;
pub mod updater;
pub mod wsl_mux;

use crate::engine::config::load_app_config;
use crate::engine::{active_backend, EngineMode, EngineState};
use crate::proxy::{spawn_proxy_and_watchdog, AppState};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, WindowEvent};

pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "slimdock=info".into()),
        )
        .init();

    let app_config = load_app_config();
    let auto_start_engine = app_config.auto_start_engine_on_launch;
    let app_state = AppState::new(app_config);

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .manage(app_state.clone())
        .setup(move |app| {
            let state_clone = app_state.clone();
            tauri::async_runtime::spawn(async move {
                spawn_proxy_and_watchdog(state_clone);
            });

            if auto_start_engine {
                let state_boot = app_state.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = state_boot.ensure_awake().await;
                });
            }

            setup_tray(app, app_state.clone())?;
            if std::env::args().any(|a| a == "--minimized") {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.hide();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<Arc<AppState>>();
                if state.minimize_to_tray.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            docker_api::get_overview,
            docker_api::list_containers,
            docker_api::container_action,
            docker_api::compose_action,
            docker_api::get_container_logs,
            docker_api::exec_container_command,
            docker_api::inspect_container,
            docker_api::get_container_stats,
            docker_api::list_running_container_stats,
            docker_api::list_images,
            docker_api::get_image_details,
            docker_api::pull_image,
            docker_api::remove_image,
            docker_api::list_volumes,
            docker_api::create_volume,
            docker_api::get_volume_details,
            docker_api::remove_volume,
            docker_api::list_networks,
            docker_api::get_network_details,
            docker_api::create_network,
            docker_api::remove_network,
            docker_api::connect_network,
            docker_api::disconnect_network,
            docker_api::prune_networks,
            migration::browse_volume_files,
            migration::export_volume_tar,
            migration::discover_migration_sources,
            migration::inspect_migration_source,
            migration::run_migration,
            updater::check_for_updates,
            updater::download_and_install_update,
            docker_api::get_disk_overview,
            docker_api::prune_storage,
            docker_api::run_fstrim,
            docker_api::toggle_sparse_vhd,
            docker_api::list_wsl_distros,
            docker_api::switch_engine,
            docker_api::provision_alpine_vm,
            docker_api::start_engine,
            docker_api::stop_engine,
            docker_api::sleep_engine,
            docker_api::get_wsl_config,
            docker_api::save_wsl_config_cmd,
            docker_api::get_app_config,
            docker_api::save_app_config_cmd,
            docker_api::get_proxy_status,
            docker_api::retry_default_pipe,
            docker_api::check_environment,
            docker_api::install_wsl2,
            docker_api::auto_setup_environment,
            docker_api::install_docker_cli,
            docker_api::get_launch_at_startup,
            docker_api::set_launch_at_startup,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SlimDock");
}

fn setup_tray(app: &tauri::App, state: Arc<AppState>) -> tauri::Result<()> {
    let header_i = MenuItem::with_id(app, "header", "SlimDock Engine", false, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let open_i = MenuItem::with_id(app, "open", "Open SlimDock", true, None::<&str>)?;
    let start_i = MenuItem::with_id(app, "start", "Start Engine", true, None::<&str>)?;
    let sleep_i = MenuItem::with_id(app, "sleep", "Sleep Engine (0% CPU)", true, None::<&str>)?;
    let trim_i = MenuItem::with_id(app, "trim", "Reclaim Disk (fstrim)", true, None::<&str>)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_i = MenuItem::with_id(app, "quit", "Quit SlimDock", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[&header_i, &sep1, &open_i, &start_i, &sleep_i, &trim_i, &sep2, &quit_i],
    )?;

    let icon = app
        .default_window_icon()
        .cloned()
        .expect("default window icon must exist");

    TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .tooltip("SlimDock — Ultra-lightweight Container Engine")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| {
            let st = state.clone();
            match event.id.as_ref() {
                "open" => {
                    if let Some(win) = app.get_webview_window("main") {
                        let _ = win.unminimize();
                        let _ = win.show();
                        let _ = win.set_focus();
                    }
                }
                "start" => {
                    tauri::async_runtime::spawn(async move {
                        let _ = st.ensure_awake().await;
                    });
                }
                "sleep" => {
                    tauri::async_runtime::spawn(async move {
                        let cfg = st.config.read().await.clone();
                        let _ = active_backend().sleep(&cfg).await;
                        st.reset_docker_client().await;
                        *st.engine_state.write().await = if matches!(
                            cfg.engine_mode,
                            EngineMode::ManagedAlpine | EngineMode::NativeLinux
                        ) {
                            EngineState::Sleeping
                        } else {
                            EngineState::Stopped
                        };
                    });
                }
                "trim" => {
                    tauri::async_runtime::spawn(async move {
                        let cfg = st.config.read().await.clone();
                        let _ = active_backend().reclaim_disk(&cfg).await;
                    });
                }
                "quit" => {
                    app.exit(0);
                }
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
        })
        .build(app)?;

    Ok(())
}
