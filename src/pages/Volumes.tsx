import { useState } from "react";
import { RefreshCw, Trash2 } from "lucide-react";
import { api, formatBytes } from "../api";
import type { VolumeSummary } from "../types";

interface VolumesProps {
  volumes: VolumeSummary[];
  onRefresh: () => void;
}

export function Volumes({ volumes, onRefresh }: VolumesProps) {
  const [busyName, setBusyName] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleRemove(name: string) {
    setBusyName(name);
    setErrorMsg(null);
    try {
      await api.removeVolume(name, false);
      onRefresh();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setBusyName(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
            Volumes
          </h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            {volumes.length} persistent Docker volumes
          </p>
        </div>
        <button
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 px-3 py-2 text-xs">
          {errorMsg}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/40 dark:shadow-none overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-zinc-800/80 dark:bg-zinc-900/80 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-2.5 font-medium">Name</th>
              <th className="px-4 py-2.5 font-medium">Driver</th>
              <th className="px-4 py-2.5 font-medium">Size</th>
              <th className="px-4 py-2.5 font-medium">Mountpoint</th>
              <th className="px-4 py-2.5 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60">
            {volumes.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="p-6 text-center text-slate-500 dark:text-zinc-500"
                >
                  No volumes found.
                </td>
              </tr>
            ) : (
              volumes.map((v) => (
                <tr
                  key={v.name}
                  className="hover:bg-slate-50/80 dark:hover:bg-zinc-900/60"
                >
                  <td className="px-4 py-3 font-mono text-slate-800 dark:text-zinc-200 max-w-xs truncate">
                    {v.name}
                  </td>
                  <td className="px-4 py-3 text-slate-500 dark:text-zinc-400">
                    {v.driver}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-700 dark:text-zinc-300">
                    {v.size_bytes !== null && v.size_bytes >= 0
                      ? formatBytes(v.size_bytes)
                      : "—"}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-500 dark:text-zinc-500 max-w-sm truncate">
                    {v.mountpoint}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      disabled={busyName === v.name}
                      onClick={() => handleRemove(v.name)}
                      className="p-1.5 rounded-md bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 dark:bg-zinc-900 dark:hover:bg-rose-500/20 dark:border-zinc-800 dark:text-rose-400 disabled:opacity-40"
                      title="Remove volume"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
