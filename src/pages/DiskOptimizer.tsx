import { useState } from "react";
import { HardDrive, RefreshCw, Scissors, ShieldCheck } from "lucide-react";
import { api, formatBytes } from "../api";
import type {
  AppConfig,
  DiskOverview,
  PlatformKind,
  PruneReport,
  ReclaimResult,
} from "../types";

interface DiskOptimizerProps {
  disk: DiskOverview | null;
  appConfig: AppConfig | null;
  platform: PlatformKind;
  loading?: boolean;
  refreshing?: boolean;
  onRefresh: () => void;
}

function externalRuntimeLabel(socketPath: string): string {
  const p = socketPath.toLowerCase();
  if (p.includes("orbstack")) return "OrbStack";
  if (p.includes("colima")) return "Colima";
  if (p.includes("/.rd/") || p.includes("rancher")) return "Rancher Desktop";
  if (p.includes("/.docker/")) return "Docker Desktop";
  return "the external runtime";
}

export function DiskOptimizer({
  disk,
  appConfig,
  platform,
  loading = false,
  refreshing = false,
  onRefresh,
}: DiskOptimizerProps) {
  const isWindows = platform === "windows";
  const isMac = platform === "macos";
  const isLinux = platform === "linux";
  const engineMode = appConfig?.engine_mode;
  const externalRuntime =
    engineMode?.type === "ExternalSocket"
      ? externalRuntimeLabel(engineMode.name)
      : null;
  // fstrim / VM-disk accounting only applies to the engine SlimDock manages.
  const canTrim = !externalRuntime;
  const overheadLabel = isMac ? "VM Disk Overhead" : "VHDX Overhead";
  const diskLabel = isMac ? "VM disk" : "VHDX";
  const [pruneContainers, setPruneContainers] = useState(true);
  const [pruneImages, setPruneImages] = useState(true);
  const [allUnusedImages, setAllUnusedImages] = useState(false);
  const [pruneVolumes, setPruneVolumes] = useState(false);
  const [pruneBuildCache, setPruneBuildCache] = useState(true);
  const [runFstrimAfter, setRunFstrimAfter] = useState(true);

  const [busy, setBusy] = useState(false);
  const [sparseBusy, setSparseBusy] = useState(false);
  const [pruneReport, setPruneReport] = useState<PruneReport | null>(null);
  const [trimOnlyResult, setTrimOnlyResult] = useState<ReclaimResult | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handlePruneAndTrim() {
    setBusy(true);
    setErrorMsg(null);
    setTrimOnlyResult(null);
    try {
      const report = await api.pruneStorage({
        containers: pruneContainers,
        images: pruneImages,
        all_unused_images: allUnusedImages,
        volumes: pruneVolumes,
        build_cache: pruneBuildCache,
        run_fstrim_after: runFstrimAfter && canTrim,
      });
      setPruneReport(report);
      onRefresh();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleFstrimOnly() {
    setBusy(true);
    setErrorMsg(null);
    setPruneReport(null);
    try {
      const res = await api.runFstrim();
      setTrimOnlyResult(res);
      onRefresh();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleSparse() {
    if (!disk) return;
    setSparseBusy(true);
    setErrorMsg(null);
    try {
      await api.toggleSparseVhd(disk.distro_name, !disk.is_sparse);
      onRefresh();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setSparseBusy(false);
    }
  }

  const showActiveFootprint = isLinux || !!externalRuntime;
  const effectiveDiskBytes = showActiveFootprint
    ? disk?.docker_active_bytes ?? 0
    : disk?.vhdx_size_bytes ?? 0;
  // Scale against whichever is larger so segments stay proportional even when
  // the VM disk size is unknown (0 B).
  const totalBar = Math.max(
    effectiveDiskBytes,
    (disk?.docker_active_bytes ?? 0) +
      (canTrim ? disk?.vhdx_overhead_bytes ?? 0 : 0),
    1
  );
  const pct = (val: number) => `${Math.min(100, (val / totalBar) * 100)}%`;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
            Disk Optimizer
          </h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            {isMac
              ? "Eliminate Apple VZ diffdisk bloat, prune dead caches & reclaim APFS space"
              : isLinux
              ? "Prune unused images, volumes & BuildKit caches on native Linux"
              : "Eliminate WSL2 `ext4.vhdx` bloat, prune dead caches & reclaim NTFS space"}
          </p>
        </div>
        <button
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`}
          />
          Analyze Disk
        </button>
      </div>

      {loading && !disk && (
        <div className="rounded-xl border border-slate-200 bg-white dark:border-zinc-800/90 dark:bg-zinc-900/50 p-5 space-y-3 animate-pulse">
          <div className="h-4 w-56 rounded bg-slate-200 dark:bg-zinc-800" />
          <div className="h-3 w-full rounded-full bg-slate-200 dark:bg-zinc-800" />
          <div className="grid grid-cols-4 gap-3 pt-1">
            <div className="h-12 rounded-lg bg-slate-100 dark:bg-zinc-800/70" />
            <div className="h-12 rounded-lg bg-slate-100 dark:bg-zinc-800/70" />
            <div className="h-12 rounded-lg bg-slate-100 dark:bg-zinc-800/70" />
            <div className="h-12 rounded-lg bg-slate-100 dark:bg-zinc-800/70" />
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 px-3 py-2 text-xs">
          {errorMsg}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:shadow-none p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
              {showActiveFootprint
                ? "Docker Active Footprint: "
                : isMac
                ? "APFS Sparse Disk Footprint: "
                : "VHDX Footprint: "}
              {disk ? formatBytes(effectiveDiskBytes) : "—"}
            </div>
            <div className="text-xs font-mono text-slate-500 dark:text-zinc-500 mt-0.5 truncate max-w-2xl">
              {externalRuntime
                ? `VM disk managed by ${externalRuntime}`
                : disk?.vhdx_path ??
                  (isLinux ? "Native Linux filesystem" : "Disk path unavailable")}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-medium border ${
                isWindows && !disk?.is_sparse
                  ? "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30"
                  : "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30"
              }`}
            >
              {externalRuntime
                ? `External: ${externalRuntime}`
                : isMac
                ? "APFS Native Sparse"
                : isLinux
                ? "Native Linux FS"
                : `Sparse VHD: ${disk?.is_sparse ? "ON" : "OFF"}`}
            </span>
            {isWindows && (
              <button
                disabled={!disk || sparseBusy}
                onClick={handleToggleSparse}
                className="px-3 py-1 rounded-lg text-xs bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-200 disabled:opacity-40"
              >
                {sparseBusy
                  ? "Updating..."
                  : disk?.is_sparse
                  ? "Disable Sparse"
                  : "Enable Sparse (Re-mounts VM)"}
              </button>
            )}
          </div>
        </div>

        <div className="h-3.5 w-full rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden flex">
          {disk && (
            <>
              <div
                className="bg-emerald-500 h-full"
                style={{ width: pct(disk.images_bytes) }}
                title={`Images: ${formatBytes(disk.images_bytes)}`}
              />
              <div
                className="bg-sky-500 dark:bg-cyan-500 h-full"
                style={{ width: pct(disk.containers_bytes) }}
                title={`Containers: ${formatBytes(disk.containers_bytes)}`}
              />
              <div
                className="bg-violet-500 h-full"
                style={{ width: pct(disk.volumes_bytes) }}
                title={`Volumes: ${formatBytes(disk.volumes_bytes)}`}
              />
              <div
                className="bg-amber-400 h-full"
                style={{ width: pct(disk.build_cache_bytes) }}
                title={`Build Cache: ${formatBytes(disk.build_cache_bytes)}`}
              />
              {canTrim && (
                <div
                  className="bg-rose-400 dark:bg-rose-500/50 h-full"
                  style={{ width: pct(disk.vhdx_overhead_bytes) }}
                  title={`${overheadLabel} / Unreclaimed Free Blocks: ${formatBytes(
                    disk.vhdx_overhead_bytes
                  )}`}
                />
              )}
            </>
          )}
        </div>

        <div
          className={`grid grid-cols-2 gap-3 text-xs ${
            canTrim ? "md:grid-cols-5" : "md:grid-cols-4"
          }`}
        >
          <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950/60 dark:border-zinc-800/80 p-3">
            <div className="flex items-center gap-1.5 text-slate-500 dark:text-zinc-400">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              Images
            </div>
            <div className="mt-1 font-mono text-sm text-slate-900 dark:text-zinc-100">
              {disk ? formatBytes(disk.images_bytes) : "—"}
            </div>
          </div>
          <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950/60 dark:border-zinc-800/80 p-3">
            <div className="flex items-center gap-1.5 text-slate-500 dark:text-zinc-400">
              <span className="w-2 h-2 rounded-full bg-sky-500 dark:bg-cyan-500" />
              Containers RW
            </div>
            <div className="mt-1 font-mono text-sm text-slate-900 dark:text-zinc-100">
              {disk ? formatBytes(disk.containers_bytes) : "—"}
            </div>
          </div>
          <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950/60 dark:border-zinc-800/80 p-3">
            <div className="flex items-center gap-1.5 text-slate-500 dark:text-zinc-400">
              <span className="w-2 h-2 rounded-full bg-violet-500" />
              Volumes
            </div>
            <div className="mt-1 font-mono text-sm text-slate-900 dark:text-zinc-100">
              {disk ? formatBytes(disk.volumes_bytes) : "—"}
            </div>
          </div>
          <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950/60 dark:border-zinc-800/80 p-3">
            <div className="flex items-center gap-1.5 text-slate-500 dark:text-zinc-400">
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              Build Cache
            </div>
            <div className="mt-1 font-mono text-sm text-slate-900 dark:text-zinc-100">
              {disk ? formatBytes(disk.build_cache_bytes) : "—"}
            </div>
          </div>
          {canTrim && (
            <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950/60 dark:border-zinc-800/80 p-3">
              <div className="flex items-center gap-1.5 text-slate-500 dark:text-zinc-400">
                <span className="w-2 h-2 rounded-full bg-rose-500/80" />
                {overheadLabel}
              </div>
              <div className="mt-1 font-mono text-sm text-slate-900 dark:text-zinc-100">
                {disk ? formatBytes(disk.vhdx_overhead_bytes) : "—"}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:shadow-none p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Scissors className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
              Selective Prune & Shrink
            </h2>
          </div>

          <div className="space-y-2.5 text-xs">
            <label className="flex items-center gap-2.5 text-slate-700 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={pruneContainers}
                onChange={(e) => setPruneContainers(e.target.checked)}
                className="accent-emerald-600 dark:accent-emerald-500"
              />
              Stopped containers
            </label>
            <label className="flex items-center gap-2.5 text-slate-700 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={pruneImages}
                onChange={(e) => setPruneImages(e.target.checked)}
                className="accent-emerald-600 dark:accent-emerald-500"
              />
              Dangling images (`&lt;none&gt;`)
            </label>
            {pruneImages && (
              <label className="flex items-center gap-2.5 text-amber-700 dark:text-amber-300 pl-6 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allUnusedImages}
                  onChange={(e) => setAllUnusedImages(e.target.checked)}
                  className="accent-amber-600 dark:accent-amber-500"
                />
                Include ALL unused images (not referenced by any container)
              </label>
            )}
            <label className="flex items-center gap-2.5 text-slate-700 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={pruneBuildCache}
                onChange={(e) => setPruneBuildCache(e.target.checked)}
                className="accent-emerald-600 dark:accent-emerald-500"
              />
              BuildKit build cache
            </label>
            <label className="flex items-center gap-2.5 text-rose-700 dark:text-rose-300 cursor-pointer">
              <input
                type="checkbox"
                checked={pruneVolumes}
                onChange={(e) => setPruneVolumes(e.target.checked)}
                className="accent-rose-600 dark:accent-rose-500"
              />
              Unused anonymous volumes (destructive for unattached data)
            </label>
            {canTrim ? (
              <label className="flex items-center gap-2.5 text-sky-700 dark:text-cyan-300 cursor-pointer pt-2 border-t border-slate-200 dark:border-zinc-800">
                <input
                  type="checkbox"
                  checked={runFstrimAfter}
                  onChange={(e) => setRunFstrimAfter(e.target.checked)}
                  className="accent-sky-600 dark:accent-cyan-500"
                />
                Run `fstrim -v /` immediately after pruning to shrink the{" "}
                {diskLabel}
              </label>
            ) : (
              externalRuntime && (
                <p className="pt-2 border-t border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400">
                  {externalRuntime} manages and reclaims its own VM disk, so
                  `fstrim` is not available here.
                </p>
              )
            )}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              disabled={busy}
              onClick={handlePruneAndTrim}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 disabled:opacity-40"
            >
              {busy
                ? "Working..."
                : canTrim && runFstrimAfter
                ? "Prune & Trim Now"
                : "Prune Now"}
            </button>
            {canTrim && (
              <button
                disabled={busy}
                onClick={handleFstrimOnly}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-200 disabled:opacity-40 inline-flex items-center gap-1.5"
              >
                <HardDrive className="w-3.5 h-3.5" />
                Run `fstrim` Only
              </button>
            )}
          </div>

          {pruneReport && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200 p-3 text-xs font-mono space-y-1">
              <div>
                Deleted: {pruneReport.containers_deleted} containers,{" "}
                {pruneReport.images_deleted} images,{" "}
                {pruneReport.volumes_deleted} volumes
              </div>
              <div>
                Docker space reclaimed:{" "}
                {formatBytes(pruneReport.docker_reclaimed_bytes)}
              </div>
              {pruneReport.fstrim_result && (
                <div>
                  fstrim: {pruneReport.fstrim_result.trimmed_output} ({diskLabel}{" "}
                  {formatBytes(pruneReport.fstrim_result.vhdx_before_bytes)} →{" "}
                  {formatBytes(pruneReport.fstrim_result.vhdx_after_bytes)})
                </div>
              )}
            </div>
          )}

          {trimOnlyResult && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 text-sky-800 dark:border-cyan-500/30 dark:bg-cyan-500/10 dark:text-cyan-200 p-3 text-xs font-mono space-y-1">
              <div>{trimOnlyResult.trimmed_output}</div>
              <div>
                {diskLabel}: {formatBytes(trimOnlyResult.vhdx_before_bytes)} →{" "}
                {formatBytes(trimOnlyResult.vhdx_after_bytes)} (
                {formatBytes(trimOnlyResult.reclaimed_bytes)} freed)
              </div>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:shadow-none p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-sky-600 dark:text-cyan-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
              Anti-Bloat Engine Hygiene Defaults
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            {externalRuntime
              ? `Applied when SlimDock provisions its own engine VM. ${externalRuntime} uses its own Docker daemon settings.`
              : isLinux
              ? "Merged into `/etc/docker/daemon.json` during Auto-Setup:"
              : "Applied automatically when provisioning the `slimdock` Micro-VM:"}
          </p>
          <div className="space-y-2 text-xs font-mono">
            <div className="flex justify-between rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950/60 dark:border-zinc-800 px-3 py-2">
              <span className="text-slate-500 dark:text-zinc-400">
                json-file log rotation
              </span>
              <span className="text-emerald-700 dark:text-emerald-300">
                {appConfig?.log_max_size ?? "10m"} ×{" "}
                {appConfig?.log_max_file ?? "3"} files
              </span>
            </div>
            <div className="flex justify-between rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950/60 dark:border-zinc-800 px-3 py-2">
              <span className="text-slate-500 dark:text-zinc-400">
                BuildKit GC Keep Storage
              </span>
              <span className="text-emerald-700 dark:text-emerald-300">
                {appConfig?.buildkit_gc_keep_storage ?? "2GB"}
              </span>
            </div>
            <div className="flex justify-between rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950/60 dark:border-zinc-800 px-3 py-2">
              <span className="text-slate-500 dark:text-zinc-400">
                Image Store Driver
              </span>
              <span className="text-sky-700 dark:text-cyan-300">
                containerd-snapshotter
              </span>
            </div>
            <div className="flex justify-between rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950/60 dark:border-zinc-800 px-3 py-2">
              <span className="text-slate-500 dark:text-zinc-400">
                {isMac
                  ? "macOS VM Disk Mode"
                  : isLinux
                  ? "Host Storage Mode"
                  : "WSL2 VHD Mode"}
              </span>
              <span className="text-sky-700 dark:text-cyan-300">
                {isMac
                  ? "APFS Sparse + virtiofs"
                  : isLinux
                  ? "Native Filesystem"
                  : "Sparse Auto-Reclaim"}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
