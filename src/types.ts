export type PlatformKind = "windows" | "linux" | "macos";

export type EngineMode =
  | { type: "ManagedAlpine" }
  | { type: "WslDistro"; name: string }
  | { type: "NativeLinux" }
  | { type: "ExternalSocket"; name: string };

export type EngineState =
  | { state: "NotInstalled" }
  | { state: "Stopped" }
  | { state: "Starting" }
  | { state: "Running" }
  | { state: "Sleeping" }
  | { state: "Provisioning" }
  | { state: "Error"; detail: string };

export interface OverviewInfo {
  app_version: string;
  platform: PlatformKind;
  platform_label: string;
  engine_state: EngineState;
  engine_mode: EngineMode;
  active_distro: string;
  docker_version: string | null;
  api_version: string | null;
  storage_driver: string | null;
  total_containers: number;
  running_containers: number;
  images_count: number;
  volumes_count: number;
  networks_count: number;
  mem_total_bytes: number | null;
  ncpu: number | null;
}

export interface PortMapping {
  ip: string | null;
  private_port: number;
  public_port: number | null;
  protocol: string;
}

export interface ContainerSummary {
  id: string;
  short_id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  created: number;
  compose_project: string | null;
  ports: PortMapping[];
}

export interface ContainerStats {
  id: string;
  cpu_percent: number;
  mem_usage_bytes: number;
  mem_limit_bytes: number;
  mem_percent: number;
  net_rx_bytes: number;
  net_tx_bytes: number;
  block_read_bytes: number;
  block_write_bytes: number;
  pids: number;
}

export interface ImageSummary {
  id: string;
  short_id: string;
  repo_tags: string[];
  size: number;
  created: number;
  containers: number;
}

export interface ImageLayer {
  id: string;
  created: number;
  created_by: string;
  size: number;
  comment: string;
}

export interface ImageContainerRef {
  id: string;
  short_id: string;
  name: string;
  state: string;
  status: string;
}

export interface ImageDetails {
  id: string;
  short_id: string;
  repo_tags: string[];
  repo_digests: string[];
  created: string | null;
  size: number;
  architecture: string | null;
  os: string | null;
  docker_version: string | null;
  author: string | null;
  user: string | null;
  working_dir: string | null;
  entrypoint: string[];
  cmd: string[];
  env: string[];
  exposed_ports: string[];
  volumes: string[];
  labels: Array<[string, string]>;
  layers: ImageLayer[];
  used_by_containers: ImageContainerRef[];
  raw_inspect_json: string;
}

export interface VolumeSummary {
  name: string;
  driver: string;
  mountpoint: string;
  created_at: string | null;
  size_bytes: number | null;
  ref_count: number | null;
}

export interface VolumeContainerRef {
  id: string;
  short_id: string;
  name: string;
  state: string;
  status: string;
  destination: string;
  rw: boolean;
}

export interface VolumeDetails {
  name: string;
  driver: string;
  scope: string;
  mountpoint: string;
  created_at: string | null;
  size_bytes: number | null;
  ref_count: number | null;
  options: Array<[string, string]>;
  labels: Array<[string, string]>;
  used_by_containers: VolumeContainerRef[];
  raw_inspect_json: string;
}

export interface VolumeFileEntry {
  name: string;
  is_dir: boolean;
  size_bytes: number;
  modified_epoch: number;
  permissions: string;
}

export interface VolumeExportResult {
  volume_name: string;
  output_path: string;
  size_bytes: number;
}

export interface NetworkIpamConfig {
  subnet: string | null;
  gateway: string | null;
  ip_range: string | null;
}

export interface NetworkContainerRef {
  id: string;
  short_id: string;
  name: string;
  ipv4_address: string;
  ipv6_address: string;
  mac_address: string;
}

export interface NetworkSummary {
  id: string;
  short_id: string;
  name: string;
  driver: string;
  scope: string;
  internal: boolean;
  attachable: boolean;
  enable_ipv6: boolean;
  containers_count: number;
  subnet: string | null;
  gateway: string | null;
  is_system: boolean;
  created: string | null;
}

export interface NetworkDetails {
  id: string;
  short_id: string;
  name: string;
  driver: string;
  scope: string;
  internal: boolean;
  attachable: boolean;
  enable_ipv6: boolean;
  is_system: boolean;
  created: string | null;
  ipam_driver: string | null;
  ipam_configs: NetworkIpamConfig[];
  containers: NetworkContainerRef[];
  options: Array<[string, string]>;
  labels: Array<[string, string]>;
  raw_inspect_json: string;
}

export interface CreateNetworkRequest {
  name: string;
  driver: string;
  subnet: string | null;
  gateway: string | null;
  internal: boolean;
  attachable: boolean;
  enable_ipv6: boolean;
}

export interface PruneNetworksReport {
  networks_deleted: string[];
}

export interface MigrationSource {
  id: string;
  label: string;
  endpoint: string;
  kind: string;
  reachable: boolean;
  docker_version: string | null;
  volumes_count: number;
  images_count: number;
  note: string | null;
}

export interface MigrationVolumeItem {
  name: string;
  driver: string;
  size_bytes: number | null;
  exists_in_target: boolean;
}

export interface MigrationImageItem {
  id: string;
  repo_tag: string;
  size_bytes: number;
  exists_in_target: boolean;
}

export interface MigrationInventory {
  endpoint: string;
  docker_version: string | null;
  volumes: MigrationVolumeItem[];
  images: MigrationImageItem[];
}

export interface MigrationRequest {
  source_endpoint: string;
  volumes: string[];
  images: string[];
  overwrite_existing_volumes: boolean;
}

export interface MigrationProgressEvent {
  phase: string;
  current_item: string;
  completed_items: number;
  total_items: number;
  percent: number;
  message: string;
}

export interface MigrationReport {
  volumes_migrated: string[];
  images_migrated: string[];
  skipped: string[];
  errors: string[];
}

export interface ReleaseAssetInfo {
  name: string;
  download_url: string;
  size_bytes: number | null;
}

export interface UpdateInfo {
  current_version: string;
  latest_version: string;
  latest_tag: string;
  has_update: boolean;
  release_url: string;
  release_notes: string;
  asset: ReleaseAssetInfo | null;
  can_auto_restart: boolean;
}

export interface UpdateProgressEvent {
  phase: string;
  downloaded_bytes: number;
  total_bytes: number | null;
  percent: number;
  message: string;
}

export interface UpdateInstallOutcome {
  restarted: boolean;
  message: string;
  file_path: string;
}

export interface DiskOverview {
  distro_name: string;
  vhdx_path: string | null;
  vhdx_size_bytes: number;
  is_sparse: boolean;
  images_bytes: number;
  containers_bytes: number;
  volumes_bytes: number;
  build_cache_bytes: number;
  docker_active_bytes: number;
  docker_reclaimable_bytes: number;
  vhdx_overhead_bytes: number;
}

export interface ReclaimResult {
  trimmed_output: string;
  vhdx_before_bytes: number;
  vhdx_after_bytes: number;
  reclaimed_bytes: number;
  is_sparse: boolean;
}

export interface PruneRequest {
  containers: boolean;
  images: boolean;
  all_unused_images: boolean;
  volumes: boolean;
  build_cache: boolean;
  run_fstrim_after: boolean;
}

export interface PruneReport {
  containers_deleted: number;
  images_deleted: number;
  volumes_deleted: number;
  docker_reclaimed_bytes: number;
  fstrim_result: ReclaimResult | null;
}

export interface WslDistroInfo {
  name: string;
  state: string;
  wsl_version: number;
  is_default: boolean;
  vhdx_path: string | null;
  vhdx_size_bytes: number | null;
  is_sparse: boolean | null;
  has_docker: boolean;
}

export interface WslConfigSettings {
  memory: string;
  processors: number | null;
  swap: string;
  auto_memory_reclaim: string;
  sparse_vhd: boolean;
}

export interface AppConfig {
  engine_mode: EngineMode;
  auto_sleep_minutes: number;
  bind_default_docker_pipe: boolean;
  minimize_to_tray: boolean;
  log_max_size: string;
  log_max_file: string;
  buildkit_gc_keep_storage: string;
  pending_setup_after_reboot?: boolean;
  vm_memory_gb?: number | null;
  vm_cpus?: number | null;
  start_minimized_at_login?: boolean;
  auto_start_engine_on_launch?: boolean;
}

export type BootstrapAction =
  | "InstallWsl2"
  | "RebootRequired"
  | "ProvisionAll"
  | "InstallCliOnly"
  | "Ready";

export interface EnvironmentStatus {
  platform: PlatformKind;
  platform_label: string;
  wsl_installed: boolean;
  wsl2_ready: boolean;
  wsl_version_info: string | null;
  needs_reboot: boolean;
  pending_setup_after_reboot: boolean;
  has_managed_vm: boolean;
  existing_docker_distros: string[];
  wslconfig_exists: boolean;
  wslconfig_optimized: boolean;
  host_ram_gb: number;
  recommended_ram_gb: number;
  docker_cli_installed: boolean;
  docker_cli_path: string | null;
  docker_compose_installed: boolean;
  docker_buildx_installed: boolean;
  slimdock_bin_in_path: boolean;
  recommended_action: BootstrapAction;
  issues: string[];
}

export interface SetupProgress {
  phase: string;
  step: number;
  total: number;
  message: string;
  percent: number;
}

export interface WslInstallOutcome {
  wsl2_ready: boolean;
  needs_reboot: boolean;
  message: string;
}

export interface CliInstallResult {
  docker_exe_path: string;
  compose_installed: boolean;
  buildx_installed: boolean;
  path_updated: boolean;
  warnings: string[];
}

export interface ProxyStatus {
  primary_pipe: string;
  primary_listening: boolean;
  default_pipe: string;
  default_pipe_listening: boolean;
  default_pipe_note: string | null;
  active_connections: number;
}

export interface ProvisionProgress {
  step: number;
  total: number;
  message: string;
  percent: number;
}

export interface PullProgressEvent {
  image: string;
  status: string;
  detail: string | null;
}

export type NavTab =
  | "dashboard"
  | "containers"
  | "images"
  | "volumes"
  | "networks"
  | "disk"
  | "settings";
