import { invoke } from "@tauri-apps/api/core";
import type {
  AppConfig,
  CliInstallResult,
  ContainerSummary,
  DiskOverview,
  EngineMode,
  EnvironmentStatus,
  ImageDetails,
  ImageSummary,
  OverviewInfo,
  ProxyStatus,
  PruneReport,
  PruneRequest,
  ReclaimResult,
  VolumeSummary,
  WslConfigSettings,
  WslDistroInfo,
  WslInstallOutcome,
} from "./types";

export const api = {
  getOverview: () => invoke<OverviewInfo>("get_overview"),
  listContainers: () => invoke<ContainerSummary[]>("list_containers"),
  containerAction: (id: string, action: string) =>
    invoke<void>("container_action", { id, action }),
  composeAction: (project: string, action: "stop" | "start" | "restart") =>
    invoke<number>("compose_action", { project, action }),
  getContainerLogs: (id: string, tail = 150) =>
    invoke<string>("get_container_logs", { id, tail }),
  execContainerCommand: (id: string, command: string) =>
    invoke<string>("exec_container_command", { id, command }),
  inspectContainer: (id: string) =>
    invoke<string>("inspect_container", { id }),
  listImages: () => invoke<ImageSummary[]>("list_images"),
  getImageDetails: (id: string) =>
    invoke<ImageDetails>("get_image_details", { id }),
  pullImage: (image: string) => invoke<void>("pull_image", { image }),
  removeImage: (id: string, force = false) =>
    invoke<void>("remove_image", { id, force }),
  listVolumes: () => invoke<VolumeSummary[]>("list_volumes"),
  removeVolume: (name: string, force = false) =>
    invoke<void>("remove_volume", { name, force }),
  getDiskOverview: () => invoke<DiskOverview>("get_disk_overview"),
  pruneStorage: (req: PruneRequest) =>
    invoke<PruneReport>("prune_storage", { req }),
  runFstrim: () => invoke<ReclaimResult>("run_fstrim"),
  toggleSparseVhd: (distro: string, enable: boolean) =>
    invoke<boolean>("toggle_sparse_vhd", { distro, enable }),
  listWslDistros: () => invoke<WslDistroInfo[]>("list_wsl_distros"),
  switchEngine: (mode: EngineMode) =>
    invoke<void>("switch_engine", { mode }),
  provisionAlpineVm: (forceReinstall = false) =>
    invoke<void>("provision_alpine_vm", { forceReinstall }),
  startEngine: () => invoke<void>("start_engine"),
  stopEngine: () => invoke<void>("stop_engine"),
  sleepEngine: () => invoke<void>("sleep_engine"),
  getWslConfig: () => invoke<[WslConfigSettings, string]>("get_wsl_config"),
  saveWslConfig: (settings: WslConfigSettings) =>
    invoke<void>("save_wsl_config_cmd", { settings }),
  getAppConfig: () => invoke<AppConfig>("get_app_config"),
  saveAppConfig: (config: AppConfig) =>
    invoke<void>("save_app_config_cmd", { config }),
  getProxyStatus: () => invoke<ProxyStatus>("get_proxy_status"),
  retryDefaultPipe: () => invoke<ProxyStatus>("retry_default_pipe"),
  checkEnvironment: () => invoke<EnvironmentStatus>("check_environment"),
  installWsl2: () => invoke<WslInstallOutcome>("install_wsl2"),
  autoSetupEnvironment: (
    installVm: boolean,
    installCli: boolean,
    forceCli = false
  ) =>
    invoke<EnvironmentStatus>("auto_setup_environment", {
      installVm,
      installCli,
      forceCli,
    }),
  installDockerCli: (force = false) =>
    invoke<CliInstallResult>("install_docker_cli", { force }),
  getLaunchAtStartup: () => invoke<boolean>("get_launch_at_startup"),
  setLaunchAtStartup: (enable: boolean) =>
    invoke<void>("set_launch_at_startup", { enable }),
};

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  );
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatTimeAgo(epochSec: number): string {
  if (!epochSec) return "—";
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - epochSec));
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}
