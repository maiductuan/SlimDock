import {
  Box,
  Cpu,
  HardDrive,
  Layers,
  Moon,
  Play,
  RefreshCw,
  Sparkles,
  Zap,
} from "lucide-react";
import { formatBytes } from "../api";
import type {
  DiskOverview,
  EnvironmentStatus,
  NavTab,
  OverviewInfo,
  ProxyStatus,
  ReclaimResult,
} from "../types";

interface DashboardProps {
  overview: OverviewInfo | null;
  disk: DiskOverview | null;
  proxyStatus: ProxyStatus | null;
  envStatus: EnvironmentStatus | null;
  loading?: boolean;
  refreshing?: boolean;
  busyEngine: boolean;
  trimBusy: boolean;
  lastTrim: ReclaimResult | null;
  onRefresh: () => void;
  onStartEngine: () => void;
  onSleepEngine: () => void;
  onQuickTrim: () => void;
  onOpenSetup: () => void;
  onNavigate: (tab: NavTab) => void;
}

export function Dashboard({
  overview,
  disk,
  proxyStatus,
  envStatus,
  loading = false,
  refreshing = false,
  busyEngine,
  trimBusy,
  lastTrim,
  onRefresh,
  onStartEngine,
  onSleepEngine,
  onQuickTrim,
  onOpenSetup,
  onNavigate,
}: DashboardProps) {
  const platform = overview?.platform ?? envStatus?.platform ?? "windows";
  const isWindows = platform === "windows";
  const isMac = platform === "macos";
  const isLinux = platform === "linux";
  const isRunning = overview?.engine_state.state === "Running";
  const isStarting =
    overview?.engine_state.state === "Starting" ||
    overview?.engine_state.state === "Provisioning";
  const isManagedAlpine =
    overview?.engine_mode.type === "ManagedAlpine" ||
    overview?.engine_mode.type === "NativeLinux";

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
            Dashboard
          </h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            Real-time engine telemetry, disk bloat & instant power controls
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-800 transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
            Refresh
          </button>
          {isRunning ? (
            <button
              disabled={busyEngine}
              onClick={onSleepEngine}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-100 text-sky-700 border border-slate-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:text-cyan-300 dark:border-zinc-800 transition-colors disabled:opacity-50"
            >
              <Moon className="w-3.5 h-3.5" />
              Sleep
            </button>
          ) : (
            <button
              disabled={busyEngine || isStarting}
              onClick={onStartEngine}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 transition-colors disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {isStarting ? "Starting..." : "Start Engine"}
            </button>
          )}
        </div>
      </div>

      {envStatus &&
        envStatus.recommended_action !== "Ready" &&
        envStatus.recommended_action !== "InstallCliOnly" && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/80 dark:border-amber-500/30 dark:bg-amber-500/10 p-4 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300 shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-medium text-amber-900 dark:text-amber-200">
                {envStatus.recommended_action === "RebootRequired"
                  ? "Windows Reboot Required to Activate WSL2"
                  : "Environment Auto-Setup Required"}
              </div>
              <p className="text-xs text-amber-800/90 dark:text-zinc-300 mt-0.5">
                {envStatus.issues[0] ??
                  "Container runtime or Docker CLI needs automatic setup."}
              </p>
            </div>
          </div>
          <button
            onClick={onOpenSetup}
            className="shrink-0 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 transition-colors"
          >
            Open Auto-Setup
          </button>
        </div>
      )}

      {overview &&
        !isManagedAlpine &&
        (!envStatus || envStatus.recommended_action === "Ready") && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 dark:border-emerald-500/30 dark:bg-emerald-500/5 p-4 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400 shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-medium text-emerald-900 dark:text-emerald-200">
                {isMac
                  ? "Attached to external macOS runtime: "
                  : "Attached to existing WSL2 distro: "}
                <span className="font-mono">{overview?.active_distro}</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5">
                {isMac
                  ? "You can manage containers & images now, or switch to the dedicated slimdock Apple VZ Micro-VM in Engine & VM settings."
                  : "You can inspect & reclaim disk right now, or switch to the dedicated slimdock Alpine Micro-VM (~45 MB rootfs, Auto-Sleep 0% CPU, Sparse VHD) in Engine & VM settings."}
              </p>
            </div>
          </div>
          <button
            onClick={() => onNavigate("settings")}
            className="shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 transition-colors"
          >
            Setup Alpine Micro-VM
          </button>
        </div>
      )}

      {loading && !overview ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 animate-pulse">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={`dk-${i}`}
              className="rounded-xl border border-slate-200 bg-white dark:border-zinc-800/90 dark:bg-zinc-900/50 p-4 space-y-2.5"
            >
              <div className="h-3.5 w-24 rounded bg-slate-200 dark:bg-zinc-800" />
              <div className="h-7 w-28 rounded bg-slate-200 dark:bg-zinc-800" />
              <div className="h-3 w-36 rounded bg-slate-100 dark:bg-zinc-800/70" />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:shadow-none p-4">
          <div className="flex items-center justify-between text-slate-500 dark:text-zinc-400 text-xs">
            <span>Engine & Memory</span>
            <Cpu className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono text-slate-900 dark:text-zinc-100">
            {isStarting
              ? "Starting..."
              : overview?.engine_state.state ?? "Connecting..."}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-zinc-500 font-mono">
            {overview?.ncpu ? `${overview.ncpu} vCPU` : "—"} ·{" "}
            {overview?.mem_total_bytes
              ? `${formatBytes(overview.mem_total_bytes)} cap`
              : isStarting
              ? "Waking container runtime..."
              : "Idle 0% CPU"}
          </div>
        </div>

        <div
          onClick={() => onNavigate("containers")}
          className="cursor-pointer rounded-xl border border-slate-200 bg-white shadow-xs hover:border-slate-300 dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:hover:border-zinc-700 dark:shadow-none transition-colors p-4"
        >
          <div className="flex items-center justify-between text-slate-500 dark:text-zinc-400 text-xs">
            <span>Containers</span>
            <Box className="w-4 h-4 text-sky-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono text-slate-900 dark:text-zinc-100">
            {overview?.running_containers ?? 0}{" "}
            <span className="text-sm font-normal text-slate-500 dark:text-zinc-500">
              / {overview?.total_containers ?? 0} total
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-zinc-500">
            Click to manage & view logs
          </div>
        </div>

        <div
          onClick={() => onNavigate("images")}
          className="cursor-pointer rounded-xl border border-slate-200 bg-white shadow-xs hover:border-slate-300 dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:hover:border-zinc-700 dark:shadow-none transition-colors p-4"
        >
          <div className="flex items-center justify-between text-slate-500 dark:text-zinc-400 text-xs">
            <span>Images, Volumes &amp; Networks</span>
            <Layers className="w-4 h-4 text-violet-600 dark:text-violet-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono text-slate-900 dark:text-zinc-100">
            {overview?.images_count ?? 0}{" "}
            <span className="text-sm font-normal text-slate-500 dark:text-zinc-500">
              images
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-zinc-500 font-mono">
            {overview?.volumes_count ?? 0} volumes ·{" "}
            {overview?.networks_count ?? 0} networks
            {disk ? ` · ${formatBytes(disk.images_bytes)}` : ""}
          </div>
        </div>

        <div
          onClick={() => onNavigate("disk")}
          className="cursor-pointer rounded-xl border border-slate-200 bg-white shadow-xs hover:border-slate-300 dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:hover:border-zinc-700 dark:shadow-none transition-colors p-4"
        >
          <div className="flex items-center justify-between text-slate-500 dark:text-zinc-400 text-xs">
            <span>
              {isMac
                ? "VM Disk (APFS Sparse)"
                : isLinux
                ? "Docker Data Footprint"
                : "VHDX Host Disk"}
            </span>
            <HardDrive className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono text-slate-900 dark:text-zinc-100">
            {disk
              ? formatBytes(
                  isLinux ? disk.docker_active_bytes : disk.vhdx_size_bytes
                )
              : "—"}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-zinc-500 font-mono">
            Active: {disk ? formatBytes(disk.docker_active_bytes) : "—"} ·{" "}
            {isMac
              ? "APFS Sparse"
              : isLinux
              ? "Native FS"
              : disk?.is_sparse
              ? "Sparse ON"
              : "Sparse OFF"}
          </div>
        </div>
      </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:shadow-none p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {isLinux ? "1-Click Cache Reclaim" : "1-Click Disk Shrink (`fstrim`)"}
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                {isMac
                  ? "Return unallocated ext4 blocks inside Lima VM back to macOS APFS."
                  : isLinux
                  ? "Prune unused BuildKit cache directly on native Linux."
                  : "Return unallocated ext4 blocks inside WSL2 back to Windows NTFS."}
              </p>
            </div>
            <button
              disabled={!isRunning || trimBusy}
              onClick={onQuickTrim}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 dark:text-amber-300 dark:border-amber-500/30 transition-colors disabled:opacity-40"
            >
              {trimBusy ? "Trimming..." : "Reclaim Disk Now"}
            </button>
          </div>

          {disk && (
            <div className="space-y-2 text-xs">
              <div className="flex justify-between text-slate-500 dark:text-zinc-400">
                <span>VHDX File Size vs Active Docker Data</span>
                <span className="font-mono text-slate-800 dark:text-zinc-200">
                  {formatBytes(disk.vhdx_size_bytes)} /{" "}
                  {formatBytes(disk.docker_active_bytes)}
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden flex">
                {disk.vhdx_size_bytes > 0 && (
                  <>
                    <div
                      className="bg-emerald-500 h-full"
                      style={{
                        width: `${Math.min(
                          100,
                          (disk.docker_active_bytes / disk.vhdx_size_bytes) * 100
                        )}%`,
                      }}
                    />
                    <div
                      className="bg-amber-400 dark:bg-amber-500/60 h-full"
                      style={{
                        width: `${Math.min(
                          100,
                          (disk.vhdx_overhead_bytes / disk.vhdx_size_bytes) * 100
                        )}%`,
                      }}
                    />
                  </>
                )}
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-500">
                <span>
                  Estimated bloat / OS overhead:{" "}
                  <span className="font-mono text-amber-700 dark:text-amber-300">
                    {formatBytes(disk.vhdx_overhead_bytes)}
                  </span>
                </span>
                <button
                  onClick={() => onNavigate("disk")}
                  className="text-emerald-600 dark:text-emerald-400 hover:underline font-medium"
                >
                  Open Disk Optimizer →
                </button>
              </div>
            </div>
          )}

          {lastTrim && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-200 px-3 py-2 text-xs font-mono">
              {lastTrim.trimmed_output} · VHDX delta:{" "}
              {formatBytes(lastTrim.reclaimed_bytes)} freed
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:shadow-none p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {isWindows ? "Windows Named Pipe Bridge" : "Unix Socket Bridge"}
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                {isLinux
                  ? "Connects directly to native Linux Docker socket."
                  : "Auto-wakes sleeping Micro-VM when Docker CLI connects."}
              </p>
            </div>
            <Zap className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>

          <div className="space-y-2 text-xs font-mono">
            <div className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950/70 dark:border-zinc-800 px-3 py-2">
              <span className="text-slate-700 dark:text-zinc-300">
                {proxyStatus?.primary_pipe ?? "\\\\.\\pipe\\slimdock_engine"}
              </span>
              <span
                className={
                  proxyStatus?.primary_listening
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }
              >
                {proxyStatus?.primary_listening ? "LISTENING" : "OFFLINE"}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950/70 dark:border-zinc-800 px-3 py-2">
              <span className="text-slate-700 dark:text-zinc-300">
                {proxyStatus?.default_pipe ?? "\\\\.\\pipe\\docker_engine"}
              </span>
              <span
                className={
                  proxyStatus?.default_pipe_listening
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-amber-600 dark:text-amber-400"
                }
              >
                {proxyStatus?.default_pipe_listening ? "LISTENING" : "STANDBY"}
              </span>
            </div>
            {proxyStatus?.default_pipe_note && (
              <p className="text-[11px] font-sans text-slate-500 dark:text-zinc-500">
                {proxyStatus.default_pipe_note}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
