import { invoke } from "@tauri-apps/api/core";
import type {
  AppConfig,
  CliInstallResult,
  ContainerStats,
  ContainerSummary,
  CreateNetworkRequest,
  DiskOverview,
  EngineMode,
  EnvironmentStatus,
  ImageDetails,
  ImageSummary,
  MigrationInventory,
  MigrationReport,
  MigrationRequest,
  MigrationSource,
  NetworkDetails,
  NetworkSummary,
  OverviewInfo,
  ProxyStatus,
  PruneNetworksReport,
  PruneReport,
  PruneRequest,
  ReclaimResult,
  UpdateInfo,
  UpdateInstallOutcome,
  VolumeDetails,
  VolumeExportResult,
  VolumeFileEntry,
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
  getContainerStats: (id: string) =>
    invoke<ContainerStats>("get_container_stats", { id }),
  listRunningContainerStats: (ids?: string[]) =>
    invoke<Record<string, ContainerStats>>("list_running_container_stats", {
      ids,
    }),
  listImages: () => invoke<ImageSummary[]>("list_images"),
  getImageDetails: (id: string) =>
    invoke<ImageDetails>("get_image_details", { id }),
  pullImage: (image: string) => invoke<void>("pull_image", { image }),
  removeImage: (id: string, force = false) =>
    invoke<void>("remove_image", { id, force }),
  listVolumes: () => invoke<VolumeSummary[]>("list_volumes"),
  createVolume: (name: string, driver?: string) =>
    invoke<VolumeSummary>("create_volume", { name, driver }),
  getVolumeDetails: (name: string) =>
    invoke<VolumeDetails>("get_volume_details", { name }),
  browseVolumeFiles: (name: string, subpath?: string) =>
    invoke<VolumeFileEntry[]>("browse_volume_files", { name, subpath }),
  exportVolumeTar: (name: string) =>
    invoke<VolumeExportResult>("export_volume_tar", { name }),
  removeVolume: (name: string, force = false) =>
    invoke<void>("remove_volume", { name, force }),
  listNetworks: () => invoke<NetworkSummary[]>("list_networks"),
  getNetworkDetails: (id: string) =>
    invoke<NetworkDetails>("get_network_details", { id }),
  createNetwork: (req: CreateNetworkRequest) =>
    invoke<string>("create_network", { req }),
  removeNetwork: (id: string) => invoke<void>("remove_network", { id }),
  connectNetwork: (networkId: string, containerId: string) =>
    invoke<void>("connect_network", { networkId, containerId }),
  disconnectNetwork: (networkId: string, containerId: string, force = false) =>
    invoke<void>("disconnect_network", { networkId, containerId, force }),
  pruneNetworks: () => invoke<PruneNetworksReport>("prune_networks"),
  discoverMigrationSources: () =>
    invoke<MigrationSource[]>("discover_migration_sources"),
  inspectMigrationSource: (endpoint: string) =>
    invoke<MigrationInventory>("inspect_migration_source", { endpoint }),
  runMigration: (req: MigrationRequest) =>
    invoke<MigrationReport>("run_migration", { req }),
  checkForUpdates: () => invoke<UpdateInfo>("check_for_updates"),
  downloadAndInstallUpdate: (downloadUrl: string, assetName: string) =>
    invoke<UpdateInstallOutcome>("download_and_install_update", {
      downloadUrl,
      assetName,
    }),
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
  setLaunchAtStartup: (enable: boolean, minimized = true) =>
    invoke<void>("set_launch_at_startup", { enable, minimized }),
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
