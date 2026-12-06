import { useEffect, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Database,
  Layers,
  RefreshCw,
  Server,
  UploadCloud,
  X,
} from "lucide-react";
import { api, formatBytes } from "../api";
import type {
  MigrationInventory,
  MigrationProgressEvent,
  MigrationReport,
  MigrationSource,
} from "../types";

interface MigrationModalProps {
  migrationProgress: MigrationProgressEvent | null;
  onCompleted: () => void;
  onClose: () => void;
}

type Step = "source" | "select" | "running" | "report";

export function MigrationModal({
  migrationProgress,
  onCompleted,
  onClose,
}: MigrationModalProps) {
  const [step, setStep] = useState<Step>("source");
  const [sources, setSources] = useState<MigrationSource[]>([]);
  const [discovering, setDiscovering] = useState(true);
  const [selectedEndpoint, setSelectedEndpoint] = useState("");
  const [customEndpoint, setCustomEndpoint] = useState("");

  const [inventory, setInventory] = useState<MigrationInventory | null>(null);
  const [inspectBusy, setInspectBusy] = useState(false);

  const [pickedVolumes, setPickedVolumes] = useState<Set<string>>(new Set());
  const [pickedImages, setPickedImages] = useState<Set<string>>(new Set());
  const [overwriteVolumes, setOverwriteVolumes] = useState(false);

  const [report, setReport] = useState<MigrationReport | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function scanSources() {
    setDiscovering(true);
    setErrorMsg(null);
    try {
      const list = await api.discoverMigrationSources();
      setSources(list);
      const firstReachable = list.find((s) => s.reachable);
      if (firstReachable) {
        setSelectedEndpoint(firstReachable.endpoint);
      }
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setDiscovering(false);
    }
  }

  useEffect(() => {
    scanSources();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && step !== "running") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, onClose]);

  async function handleInspectEndpoint(endpointToUse: string) {
    const ep = endpointToUse.trim();
    if (!ep) return;
    setInspectBusy(true);
    setErrorMsg(null);
    try {
      const inv = await api.inspectMigrationSource(ep);
      setInventory(inv);
      setSelectedEndpoint(ep);
      setPickedVolumes(
        new Set(
          inv.volumes.filter((v) => !v.exists_in_target).map((v) => v.name)
        )
      );
      setPickedImages(
        new Set(
          inv.images.filter((i) => !i.exists_in_target).map((i) => i.repo_tag)
        )
      );
      setStep("select");
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setInspectBusy(false);
    }
  }

  async function handleStartMigration() {
    if (!inventory) return;
    setStep("running");
    setErrorMsg(null);
    try {
      const rep = await api.runMigration({
        source_endpoint: inventory.endpoint,
        volumes: Array.from(pickedVolumes),
        images: Array.from(pickedImages),
        overwrite_existing_volumes: overwriteVolumes,
      });
      setReport(rep);
      setStep("report");
      onCompleted();
    } catch (e) {
      setErrorMsg(String(e));
      setStep("select");
    }
  }

  function toggleVolume(name: string) {
    setPickedVolumes((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function toggleImage(tag: string) {
    setPickedImages((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  }

  return (
    <div
      onClick={() => step !== "running" && onClose()}
      className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[90vh] rounded-2xl border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-950 shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <UploadCloud className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                Docker Data Migration Wizard
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Stream Volumes & Images from Docker Desktop, Colima, OrbStack, or
                another daemon directly into SlimDock
              </p>
            </div>
          </div>
          {step !== "running" && (
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 dark:hover:bg-zinc-900 dark:text-zinc-400"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-auto p-5 text-xs space-y-4">
          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 px-3 py-2 break-all">
              {errorMsg}
            </div>
          )}

          {step === "source" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800 dark:text-zinc-200">
                  1. Detected Docker Runtimes
                </span>
                <button
                  disabled={discovering}
                  onClick={scanSources}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300 disabled:opacity-40"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${discovering ? "animate-spin" : ""}`}
                  />
                  Re-scan
                </button>
              </div>

              {discovering ? (
                <div className="py-8 text-center text-slate-500 dark:text-zinc-500 font-mono">
                  Probing Docker Desktop / external sockets...
                </div>
              ) : sources.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-4 text-slate-500 dark:text-zinc-400">
                  No external Docker Desktop or socket runtime was auto-detected.
                  You can paste a custom Docker endpoint below (for example{" "}
                  <code className="font-mono">
                    npipe:////./pipe/dockerDesktopLinuxEngine
                  </code>{" "}
                  or <code className="font-mono">unix:///var/run/docker.sock</code>
                  ).
                </div>
              ) : (
                <div className="space-y-2">
                  {sources.map((src) => (
                    <div
                      key={src.id}
                      onClick={() =>
                        src.reachable && setSelectedEndpoint(src.endpoint)
                      }
                      className={`rounded-xl border p-3.5 transition-colors ${
                        selectedEndpoint === src.endpoint && src.reachable
                          ? "border-emerald-500 bg-emerald-50/60 dark:border-emerald-500/60 dark:bg-emerald-500/10"
                          : src.reachable
                          ? "border-slate-200 bg-white hover:bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900/40 dark:hover:bg-zinc-900/80 cursor-pointer"
                          : "border-slate-200 bg-slate-50/50 dark:border-zinc-800/70 dark:bg-zinc-900/20 opacity-75"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Server className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span className="font-semibold text-slate-900 dark:text-zinc-100">
                            {src.label}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                              src.reachable
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
                                : "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                            }`}
                          >
                            {src.reachable ? "Reachable" : "Stopped"}
                          </span>
                        </div>
                        {src.reachable && (
                          <button
                            disabled={inspectBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleInspectEndpoint(src.endpoint);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 shrink-0"
                          >
                            Inspect
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-zinc-400 break-all">
                        {src.endpoint}
                        {src.docker_version
                          ? ` · Docker ${src.docker_version} · ${src.volumes_count} volumes · ${src.images_count} images`
                          : ""}
                      </div>
                      {src.note && (
                        <div className="mt-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                          {src.note}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3.5 space-y-2">
                <div className="font-medium text-slate-800 dark:text-zinc-200">
                  Or enter custom source Docker endpoint:
                </div>
                <div className="flex items-center gap-2">
                  <input
                    value={customEndpoint}
                    onChange={(e) => setCustomEndpoint(e.target.value)}
                    placeholder="\\.\pipe\dockerDesktopLinuxEngine  or  unix:///path/to/docker.sock  or  tcp://127.0.0.1:2375"
                    className="flex-1 px-3 py-1.5 rounded-lg bg-white border border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 font-mono text-slate-800 dark:text-zinc-200"
                  />
                  <button
                    disabled={
                      inspectBusy ||
                      !(customEndpoint.trim() || selectedEndpoint.trim())
                    }
                    onClick={() =>
                      handleInspectEndpoint(
                        customEndpoint.trim() || selectedEndpoint
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 disabled:opacity-40"
                  >
                    {inspectBusy ? "Scanning..." : "Next"}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {step === "select" && inventory && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-slate-800 dark:text-zinc-200">
                    2. Select Volumes & Images to Migrate
                  </span>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 mt-0.5">
                    Source: {inventory.endpoint}
                    {inventory.docker_version
                      ? ` (Docker ${inventory.docker_version})`
                      : ""}
                  </div>
                </div>
                <button
                  onClick={() => setStep("source")}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300"
                >
                  Change Source
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-zinc-800 flex flex-col overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-zinc-900/70 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1.5">
                      <Database className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      Volumes ({pickedVolumes.size}/{inventory.volumes.length})
                    </span>
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        onClick={() =>
                          setPickedVolumes(
                            new Set(
                              inventory.volumes
                                .filter((v) => !v.exists_in_target)
                                .map((v) => v.name)
                            )
                          )
                        }
                        className="text-emerald-600 dark:text-emerald-400 hover:underline"
                      >
                        Missing
                      </button>
                      <button
                        onClick={() =>
                          setPickedVolumes(
                            new Set(inventory.volumes.map((v) => v.name))
                          )
                        }
                        className="text-slate-600 dark:text-zinc-400 hover:underline"
                      >
                        All
                      </button>
                      <button
                        onClick={() => setPickedVolumes(new Set())}
                        className="text-slate-500 dark:text-zinc-500 hover:underline"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <div className="max-h-60 overflow-auto divide-y divide-slate-100 dark:divide-zinc-800/60">
                    {inventory.volumes.length === 0 ? (
                      <div className="p-4 text-center text-slate-500 dark:text-zinc-500">
                        No volumes on source engine.
                      </div>
                    ) : (
                      inventory.volumes.map((v) => (
                        <label
                          key={v.name}
                          className="px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-zinc-900/50 cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={pickedVolumes.has(v.name)}
                              onChange={() => toggleVolume(v.name)}
                              className="accent-emerald-600 shrink-0"
                            />
                            <span className="font-mono text-slate-800 dark:text-zinc-200 truncate">
                              {v.name}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {v.exists_in_target && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-700 dark:bg-cyan-500/10 dark:border-cyan-500/25 dark:text-cyan-300 text-[10px]">
                                exists
                              </span>
                            )}
                            <span className="font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                              {v.size_bytes !== null && v.size_bytes >= 0
                                ? formatBytes(v.size_bytes)
                                : "—"}
                            </span>
                          </div>
                        </label>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-zinc-800 flex flex-col overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-zinc-900/70 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                      Images ({pickedImages.size}/{inventory.images.length})
                    </span>
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        onClick={() =>
                          setPickedImages(
                            new Set(
                              inventory.images
                                .filter((i) => !i.exists_in_target)
                                .map((i) => i.repo_tag)
                            )
                          )
                        }
                        className="text-emerald-600 dark:text-emerald-400 hover:underline"
                      >
                        Missing
                      </button>
                      <button
                        onClick={() =>
                          setPickedImages(
                            new Set(inventory.images.map((i) => i.repo_tag))
                          )
                        }
                        className="text-slate-600 dark:text-zinc-400 hover:underline"
                      >
                        All
                      </button>
                      <button
                        onClick={() => setPickedImages(new Set())}
                        className="text-slate-500 dark:text-zinc-500 hover:underline"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <div className="max-h-60 overflow-auto divide-y divide-slate-100 dark:divide-zinc-800/60">
                    {inventory.images.length === 0 ? (
                      <div className="p-4 text-center text-slate-500 dark:text-zinc-500">
                        No tagged images on source engine.
                      </div>
                    ) : (
                      inventory.images.map((img) => (
                        <label
                          key={img.repo_tag}
                          className="px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-zinc-900/50 cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={pickedImages.has(img.repo_tag)}
                              onChange={() => toggleImage(img.repo_tag)}
                              className="accent-emerald-600 shrink-0"
                            />
                            <span className="font-mono text-slate-800 dark:text-zinc-200 truncate">
                              {img.repo_tag}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {img.exists_in_target && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-700 dark:bg-cyan-500/10 dark:border-cyan-500/25 dark:text-cyan-300 text-[10px]">
                                exists
                              </span>
                            )}
                            <span className="font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                              {formatBytes(img.size_bytes)}
                            </span>
                          </div>
                        </label>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 text-slate-700 dark:text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={overwriteVolumes}
                  onChange={(e) => setOverwriteVolumes(e.target.checked)}
                  className="accent-emerald-600"
                />
                Overwrite existing volumes in SlimDock with the same name
              </label>

              <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-zinc-800">
                <span className="text-slate-500 dark:text-zinc-400">
                  Tip: Containers are recreated by running{" "}
                  <code className="font-mono">docker compose up -d</code> after
                  volumes & images finish migrating.
                </span>
                <button
                  disabled={pickedVolumes.size + pickedImages.size === 0}
                  onClick={handleStartMigration}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 disabled:opacity-40 shrink-0"
                >
                  <UploadCloud className="w-3.5 h-3.5" />
                  Migrate {pickedVolumes.size + pickedImages.size} Item(s)
                </button>
              </div>
            </div>
          )}

          {step === "running" && (
            <div className="py-8 space-y-4">
              <div className="text-center space-y-1">
                <div className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  Migrating Data to SlimDock...
                </div>
                <div className="font-mono text-slate-500 dark:text-zinc-400">
                  {migrationProgress?.message ??
                    "Preparing cross-engine stream..."}
                </div>
              </div>
              <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${migrationProgress?.percent ?? 10}%` }}
                />
              </div>
              <div className="flex justify-between font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                <span>
                  {migrationProgress?.phase
                    ? `Phase: ${migrationProgress.phase}`
                    : "Streaming..."}
                </span>
                <span>
                  {migrationProgress
                    ? `${migrationProgress.completed_items}/${migrationProgress.total_items} (${migrationProgress.percent}%)`
                    : ""}
                </span>
              </div>
            </div>
          )}

          {step === "report" && report && (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200 p-3.5 flex items-center gap-2.5">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <div>
                  <div className="font-semibold">Migration Complete</div>
                  <div className="text-[11px]">
                    {report.volumes_migrated.length} volume(s) and{" "}
                    {report.images_migrated.length} image(s) transferred to
                    SlimDock.
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-[11px]">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3 space-y-1">
                  <div className="font-sans font-semibold text-xs text-slate-800 dark:text-zinc-200">
                    Volumes Migrated ({report.volumes_migrated.length})
                  </div>
                  {report.volumes_migrated.length === 0 ? (
                    <div className="text-slate-500">None</div>
                  ) : (
                    report.volumes_migrated.map((v) => (
                      <div key={v} className="text-emerald-700 dark:text-emerald-300">
                        ✓ {v}
                      </div>
                    ))
                  )}
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3 space-y-1">
                  <div className="font-sans font-semibold text-xs text-slate-800 dark:text-zinc-200">
                    Images Migrated ({report.images_migrated.length})
                  </div>
                  {report.images_migrated.length === 0 ? (
                    <div className="text-slate-500">None</div>
                  ) : (
                    report.images_migrated.map((i) => (
                      <div key={i} className="text-emerald-700 dark:text-emerald-300">
                        ✓ {i}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {report.skipped.length > 0 && (
                <div className="rounded-xl border border-sky-200 bg-sky-50 text-sky-800 dark:border-cyan-500/30 dark:bg-cyan-500/10 dark:text-cyan-200 p-3 font-mono text-[11px] space-y-1">
                  <div className="font-sans font-semibold text-xs">
                    Skipped ({report.skipped.length})
                  </div>
                  {report.skipped.map((s) => (
                    <div key={s}>• {s}</div>
                  ))}
                </div>
              )}

              {report.errors.length > 0 && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 p-3 font-mono text-[11px] space-y-1">
                  <div className="font-sans font-semibold text-xs">
                    Errors ({report.errors.length})
                  </div>
                  {report.errors.map((err, idx) => (
                    <div key={idx}>✗ {err}</div>
                  ))}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950"
                >
                  Done & Refresh
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
