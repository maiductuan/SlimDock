import { useEffect, useState } from "react";
import {
  ArrowDownToLine,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { api, formatBytes } from "../api";
import type {
  UpdateInfo,
  UpdateInstallOutcome,
  UpdateProgressEvent,
} from "../types";

interface UpdateModalProps {
  updateInfo: UpdateInfo | null;
  checking: boolean;
  updateProgress: UpdateProgressEvent | null;
  onCheckAgain: () => Promise<UpdateInfo | null>;
  onClose: () => void;
}

export function UpdateModal({
  updateInfo,
  checking,
  updateProgress,
  onCheckAgain,
  onClose,
}: UpdateModalProps) {
  const [installing, setInstalling] = useState(false);
  const [outcome, setOutcome] = useState<UpdateInstallOutcome | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !installing) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [installing, onClose]);

  async function handleInstall() {
    if (!updateInfo?.asset) return;
    setInstalling(true);
    setErrorMsg(null);
    setOutcome(null);
    try {
      const res = await api.downloadAndInstallUpdate(
        updateInfo.asset.download_url,
        updateInfo.asset.name
      );
      setOutcome(res);
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setInstalling(false);
    }
  }

  return (
    <div
      onClick={() => !installing && onClose()}
      className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-950 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                SlimDock Software Update
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Download and install directly from GitHub Releases
              </p>
            </div>
          </div>
          {!installing && (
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

          {outcome && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200 p-3.5 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {outcome.restarted
                  ? "Updating & Restarting..."
                  : "Update Downloaded"}
              </div>
              <div className="text-[11px]">{outcome.message}</div>
              <div className="font-mono text-[10px] opacity-80 break-all">
                {outcome.file_path}
              </div>
            </div>
          )}

          {!updateInfo ? (
            <div className="py-8 text-center text-slate-500 dark:text-zinc-500 font-mono">
              Checking GitHub Releases for latest version...
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-mono">
                    <span className="px-2 py-0.5 rounded bg-slate-200/80 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300">
                      Current: v{updateInfo.current_version}
                    </span>
                    <span className="text-slate-400">→</span>
                    <span
                      className={`px-2 py-0.5 rounded font-semibold ${
                        updateInfo.has_update
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                          : "bg-slate-200/80 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300"
                      }`}
                    >
                      Latest: {updateInfo.latest_tag}
                    </span>
                  </div>
                  {updateInfo.asset && (
                    <div className="font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                      Package: {updateInfo.asset.name}
                      {updateInfo.asset.size_bytes
                        ? ` (${formatBytes(updateInfo.asset.size_bytes)})`
                        : ""}
                    </div>
                  )}
                </div>

                <a
                  href={updateInfo.release_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300"
                >
                  Release Page
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              {!updateInfo.has_update ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200 p-3.5 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  You are running the latest version of SlimDock (v
                  {updateInfo.current_version}).
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-800 dark:text-zinc-200">
                    Release Notes ({updateInfo.latest_tag})
                  </div>
                  <pre className="whitespace-pre-wrap break-words font-sans text-xs text-slate-700 dark:text-zinc-300 rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3.5 max-h-52 overflow-auto leading-relaxed">
                    {updateInfo.release_notes || "No release notes provided."}
                  </pre>
                </div>
              )}

              {(installing || updateProgress) && (
                <div className="space-y-2 rounded-xl border border-sky-200 bg-sky-50/70 dark:border-cyan-500/25 dark:bg-cyan-500/10 p-3.5">
                  <div className="flex justify-between font-mono text-[11px] text-sky-900 dark:text-cyan-200">
                    <span>{updateProgress?.message ?? "Preparing..."}</span>
                    <span>
                      {updateProgress
                        ? `${formatBytes(updateProgress.downloaded_bytes)}${
                            updateProgress.total_bytes
                              ? ` / ${formatBytes(updateProgress.total_bytes)}`
                              : ""
                          } (${updateProgress.percent}%)`
                        : ""}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-sky-200 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all duration-200"
                      style={{ width: `${updateProgress?.percent ?? 12}%` }}
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-2 bg-slate-50/60 dark:bg-zinc-900/40">
          <button
            disabled={checking || installing}
            onClick={() => onCheckAgain()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300 disabled:opacity-40"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`}
            />
            {checking ? "Checking..." : "Check Again"}
          </button>

          <div className="flex items-center gap-2">
            {!installing && (
              <button
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300"
              >
                Close
              </button>
            )}
            {updateInfo?.has_update && updateInfo.asset && !outcome && (
              <button
                disabled={installing}
                onClick={handleInstall}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 disabled:opacity-40"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                {installing
                  ? "Updating..."
                  : updateInfo.can_auto_restart
                  ? "Download, Install & Restart"
                  : "Download & Open Installer"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
