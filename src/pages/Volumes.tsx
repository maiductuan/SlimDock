import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Box,
  Check,
  Copy,
  Database,
  Eye,
  File,
  Folder,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { api, formatBytes, formatTimeAgo } from "../api";
import { Pagination } from "../components/Pagination";
import type {
  VolumeDetails,
  VolumeExportResult,
  VolumeFileEntry,
  VolumeSummary,
} from "../types";

interface VolumesProps {
  volumes: VolumeSummary[];
  loading?: boolean;
  refreshing?: boolean;
  onRefresh: () => void;
  onOpenMigration: () => void;
}

type VolumeDrawerTab = "overview" | "files" | "inspect";

function formatIsoDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

export function Volumes({
  volumes,
  loading = false,
  refreshing = false,
  onRefresh,
  onOpenMigration,
}: VolumesProps) {
  const [search, setSearch] = useState("");
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [busyName, setBusyName] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selected, setSelected] = useState<VolumeSummary | null>(null);
  const [drawerTab, setDrawerTab] = useState<VolumeDrawerTab>("overview");
  const [details, setDetails] = useState<VolumeDetails | null>(null);
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [drawerErr, setDrawerErr] = useState<string | null>(null);

  const [subpath, setSubpath] = useState("");
  const [files, setFiles] = useState<VolumeFileEntry[] | null>(null);
  const [filesBusy, setFilesBusy] = useState(false);
  const [filesErr, setFilesErr] = useState<string | null>(null);

  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState<VolumeExportResult | null>(
    null
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelected(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  const filteredVolumes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return volumes;
    return volumes.filter(
      (v) =>
        v.name.toLowerCase().includes(q) ||
        v.driver.toLowerCase().includes(q) ||
        v.mountpoint.toLowerCase().includes(q)
    );
  }, [volumes, search]);

  useEffect(() => {
    setPage(1);
  }, [search]);

  const totalPages = Math.max(1, Math.ceil(filteredVolumes.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedVolumes = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredVolumes.slice(start, start + pageSize);
  }, [filteredVolumes, safePage, pageSize]);

  function copyValue(key: string, value: string) {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1300);
  }

  async function loadFiles(volumeName: string, nextPath: string) {
    setFilesBusy(true);
    setFilesErr(null);
    try {
      const entries = await api.browseVolumeFiles(volumeName, nextPath || undefined);
      setSubpath(nextPath);
      setFiles(entries);
    } catch (e) {
      setFilesErr(String(e));
    } finally {
      setFilesBusy(false);
    }
  }

  async function openDrawer(
    vol: VolumeSummary,
    tab: VolumeDrawerTab = "overview"
  ) {
    const isNew = selected?.name !== vol.name;
    setSelected(vol);
    setDrawerTab(tab);
    setDrawerErr(null);
    if (isNew) {
      setDetails(null);
      setSubpath("");
      setFiles(null);
      setFilesErr(null);
      setExportResult(null);
    }

    setDrawerBusy(true);
    try {
      const data = await api.getVolumeDetails(vol.name);
      setDetails(data);
    } catch (e) {
      setDrawerErr(String(e));
    } finally {
      setDrawerBusy(false);
    }

    if (tab === "files" && (isNew || files === null)) {
      loadFiles(vol.name, "");
    }
  }

  function handleSelectDrawerTab(tab: VolumeDrawerTab) {
    setDrawerTab(tab);
    if (tab === "files" && selected && files === null && !filesBusy) {
      loadFiles(selected.name, subpath);
    }
  }

  async function handleCreateVolume() {
    if (!newName.trim()) return;
    setCreating(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await api.createVolume(newName.trim());
      setNoticeMsg(`Created volume '${newName.trim()}'.`);
      setNewName("");
      onRefresh();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setCreating(false);
    }
  }

  async function handleRemove(name: string) {
    setBusyName(name);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await api.removeVolume(name, false);
      if (selected?.name === name) {
        setSelected(null);
        setDetails(null);
      }
      setNoticeMsg(`Removed volume '${name}'.`);
      onRefresh();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setBusyName(null);
    }
  }

  async function handleExportTar(volumeName: string) {
    setExporting(true);
    setDrawerErr(null);
    setExportResult(null);
    try {
      const res = await api.exportVolumeTar(volumeName);
      setExportResult(res);
    } catch (e) {
      setDrawerErr(String(e));
    } finally {
      setExporting(false);
    }
  }

  const breadcrumbs = useMemo(() => {
    if (!subpath) return [];
    const parts = subpath.split("/").filter(Boolean);
    return parts.map((part, idx) => ({
      label: part,
      path: parts.slice(0, idx + 1).join("/"),
    }));
  }, [subpath]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
            Volumes
          </h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            {volumes.length} persistent Docker volumes · Click any volume for
            details, file browser &amp; `.tar` backup
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 dark:text-zinc-500 absolute left-2.5 top-2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter volumes..."
              className="pl-8 pr-3 py-1.5 rounded-lg text-xs bg-white border border-slate-200 text-slate-800 placeholder:text-slate-400 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-200 dark:placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/50 w-40"
            />
          </div>
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleCreateVolume()}
            placeholder="New volume name..."
            className="px-3 py-1.5 rounded-lg text-xs bg-white border border-slate-200 text-slate-800 placeholder:text-slate-400 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-200 dark:placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/50 w-44 font-mono"
          />
          <button
            disabled={creating || !newName.trim()}
            onClick={handleCreateVolume}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" />
            {creating ? "Creating..." : "Create"}
          </button>
          <button
            onClick={onOpenMigration}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300"
          >
            <UploadCloud className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            Migrate Data
          </button>
          <button
            onClick={onRefresh}
            className="p-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300"
            title="Refresh"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
          </button>
        </div>
      </div>

      {noticeMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200 px-3 py-2 text-xs">
          {noticeMsg}
        </div>
      )}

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
              <th className="px-4 py-2.5 font-medium">Refs</th>
              <th className="px-4 py-2.5 font-medium">Mountpoint</th>
              <th className="px-4 py-2.5 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60">
            {loading && volumes.length === 0 ? (
              Array.from({ length: 4 }).map((_, i) => (
                <tr key={`sk-${i}`} className="animate-pulse">
                  <td className="px-4 py-3.5">
                    <div className="h-3.5 w-40 rounded bg-slate-200 dark:bg-zinc-800" />
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="h-3.5 w-14 rounded bg-slate-200 dark:bg-zinc-800" />
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="h-3.5 w-16 rounded bg-slate-200 dark:bg-zinc-800" />
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="h-3.5 w-8 rounded bg-slate-200 dark:bg-zinc-800" />
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="h-3.5 w-48 rounded bg-slate-200 dark:bg-zinc-800" />
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    <div className="h-6 w-20 rounded bg-slate-200 dark:bg-zinc-800 ml-auto" />
                  </td>
                </tr>
              ))
            ) : filteredVolumes.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="p-6 text-center text-slate-500 dark:text-zinc-500"
                >
                  No volumes found.
                </td>
              </tr>
            ) : (
              paginatedVolumes.map((v) => (
                <tr
                  key={v.name}
                  onClick={() => openDrawer(v, "overview")}
                  className="cursor-pointer hover:bg-slate-50/80 dark:hover:bg-zinc-900/60 transition-colors"
                >
                  <td className="px-4 py-3 font-mono text-slate-800 dark:text-zinc-200 max-w-xs truncate">
                    <span className="hover:text-emerald-600 dark:hover:text-emerald-300 font-medium">
                      {v.name}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-500 dark:text-zinc-400">
                    {v.driver}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-700 dark:text-zinc-300">
                    {v.size_bytes !== null && v.size_bytes >= 0
                      ? formatBytes(v.size_bytes)
                      : "—"}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-600 dark:text-zinc-400">
                    {v.ref_count !== null && v.ref_count >= 0
                      ? v.ref_count
                      : "—"}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-500 dark:text-zinc-500 max-w-xs truncate">
                    {v.mountpoint}
                  </td>
                  <td
                    className="px-4 py-3 text-right"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        onClick={() => openDrawer(v, "overview")}
                        className="px-2 py-1 rounded-md text-xs bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300 inline-flex items-center gap-1"
                        title="Inspect volume details & files"
                      >
                        <Eye className="w-3 h-3" />
                        Details
                      </button>
                      <button
                        disabled={busyName === v.name}
                        onClick={() => handleRemove(v.name)}
                        className="p-1.5 rounded-md bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 dark:bg-zinc-900 dark:hover:bg-rose-500/20 dark:border-zinc-800 dark:text-rose-400 disabled:opacity-40"
                        title="Remove volume"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {!loading && (
        <Pagination
          page={safePage}
          pageSize={pageSize}
          totalItems={filteredVolumes.length}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          itemLabel="volumes"
        />
      )}

      {selected && (
        <div
          onClick={() => setSelected(null)}
          className="fixed inset-0 z-50 bg-slate-900/35 dark:bg-black/60 backdrop-blur-xs flex justify-end"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-white border-l border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 flex flex-col h-full shadow-2xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-zinc-100 font-mono truncate">
                  <Database className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate">{selected.name}</span>
                </div>
                <div className="text-xs font-mono text-slate-500 dark:text-zinc-500 mt-0.5">
                  {selected.driver} ·{" "}
                  {details?.size_bytes !== null &&
                  details?.size_bytes !== undefined &&
                  details.size_bytes >= 0
                    ? formatBytes(details.size_bytes)
                    : selected.size_bytes !== null && selected.size_bytes >= 0
                    ? formatBytes(selected.size_bytes)
                    : "Size unknown"}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  disabled={drawerBusy}
                  onClick={() => openDrawer(selected, drawerTab)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 dark:hover:bg-zinc-900 dark:text-zinc-400 disabled:opacity-40"
                  title="Refresh volume details"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${drawerBusy ? "animate-spin" : ""}`}
                  />
                </button>
                <button
                  disabled={busyName === selected.name}
                  onClick={() => handleRemove(selected.name)}
                  className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600 dark:hover:bg-rose-500/15 dark:text-rose-400 disabled:opacity-40"
                  title="Remove volume"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setSelected(null)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 dark:hover:bg-zinc-900 dark:text-zinc-400"
                  title="Close (Esc)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="px-5 pt-2 border-b border-slate-200 dark:border-zinc-800 flex gap-5 text-xs">
              {(
                [
                  { id: "overview", label: "Overview" },
                  { id: "files", label: "Files" },
                  { id: "inspect", label: "Inspect JSON" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  onClick={() => handleSelectDrawerTab(t.id)}
                  className={`pb-2.5 border-b-2 transition-colors ${
                    drawerTab === t.id
                      ? "border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300 font-medium"
                      : "border-transparent text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-auto p-5 text-xs space-y-5">
              {drawerErr && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 px-3 py-2">
                  {drawerErr}
                </div>
              )}

              {drawerBusy && !details && drawerTab !== "files" && (
                <div className="py-12 text-center text-slate-500 dark:text-zinc-500 font-mono">
                  Inspecting volume metadata...
                </div>
              )}

              {details && drawerTab === "overview" && (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <MetaBox label="Driver" value={details.driver} />
                    <MetaBox label="Scope" value={details.scope} />
                    <MetaBox
                      label="Created"
                      value={formatIsoDate(details.created_at)}
                    />
                    <MetaBox
                      label="Size"
                      value={
                        details.size_bytes !== null && details.size_bytes >= 0
                          ? formatBytes(details.size_bytes)
                          : "—"
                      }
                    />
                    <MetaBox
                      label="Ref Count"
                      value={
                        details.ref_count !== null && details.ref_count >= 0
                          ? String(details.ref_count)
                          : String(details.used_by_containers.length)
                      }
                    />
                    <MetaBox
                      label="Mounted By"
                      value={`${details.used_by_containers.length} container(s)`}
                    />
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-zinc-200">
                        Mountpoint &amp; Backup
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() =>
                            copyValue("mountpoint", details.mountpoint)
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300"
                        >
                          {copiedKey === "mountpoint" ? (
                            <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          {copiedKey === "mountpoint" ? "Copied" : "Copy Path"}
                        </button>
                        <button
                          disabled={exporting}
                          onClick={() => handleExportTar(details.name)}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 font-medium disabled:opacity-40"
                        >
                          <Archive className="w-3 h-3" />
                          {exporting ? "Exporting..." : "Export Backup (.tar)"}
                        </button>
                      </div>
                    </div>
                    <div className="font-mono text-[11px] text-slate-600 dark:text-zinc-400 break-all">
                      {details.mountpoint}
                    </div>
                    {exportResult && (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200 px-3 py-2 font-mono text-[11px] break-all">
                        Saved {formatBytes(exportResult.size_bytes)} to:{" "}
                        {exportResult.output_path}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-zinc-200">
                      <Box className="w-3.5 h-3.5 text-sky-600 dark:text-cyan-400" />
                      Used by Containers ({details.used_by_containers.length})
                    </div>
                    {details.used_by_containers.length === 0 ? (
                      <div className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 px-3 py-2.5 text-slate-500 dark:text-zinc-500">
                        Not currently mounted by any container.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {details.used_by_containers.map((c) => (
                          <div
                            key={`${c.id}-${c.destination}`}
                            className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 px-3 py-2 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${
                                    c.state === "running"
                                      ? "bg-emerald-500 dark:bg-emerald-400"
                                      : "bg-slate-300 dark:bg-zinc-600"
                                  }`}
                                />
                                <span className="font-medium text-slate-900 dark:text-zinc-100 truncate">
                                  {c.name}
                                </span>
                                <span className="font-mono text-[11px] text-slate-400 dark:text-zinc-500">
                                  {c.short_id}
                                </span>
                              </div>
                              <div className="font-mono text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                                Mounted at: {c.destination}
                              </div>
                            </div>
                            <span
                              className={`font-mono text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
                                c.rw
                                  ? "bg-emerald-50 border border-emerald-200 text-emerald-700 dark:bg-emerald-500/10 dark:border-emerald-500/25 dark:text-emerald-300"
                                  : "bg-amber-50 border border-amber-200 text-amber-700 dark:bg-amber-500/10 dark:border-amber-500/25 dark:text-amber-300"
                              }`}
                            >
                              {c.rw ? "rw" : "ro"}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {details.options.length > 0 && (
                    <KeyValueSection title="Driver Options" rows={details.options} />
                  )}

                  {details.labels.length > 0 && (
                    <KeyValueSection title="Labels" rows={details.labels} />
                  )}
                </div>
              )}

              {drawerTab === "files" && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 flex-wrap font-mono text-[11px]">
                      <button
                        onClick={() => loadFiles(selected.name, "")}
                        className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:text-zinc-200"
                      >
                        /
                      </button>
                      {breadcrumbs.map((b) => (
                        <span key={b.path} className="inline-flex items-center gap-1">
                          <span className="text-slate-400">/</span>
                          <button
                            onClick={() => loadFiles(selected.name, b.path)}
                            className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:text-zinc-200"
                          >
                            {b.label}
                          </button>
                        </span>
                      ))}
                    </div>

                    <button
                      disabled={filesBusy}
                      onClick={() => loadFiles(selected.name, subpath)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300 disabled:opacity-40"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${filesBusy ? "animate-spin" : ""}`}
                      />
                      Refresh
                    </button>
                  </div>

                  {filesErr && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 px-3 py-2">
                      {filesErr}
                    </div>
                  )}

                  {filesBusy ? (
                    <div className="py-10 text-center text-slate-500 dark:text-zinc-500 font-mono">
                      Reading volume filesystem via lightweight Alpine probe...
                    </div>
                  ) : !files || files.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-8 text-center text-slate-500 dark:text-zinc-500">
                      This directory is empty.
                    </div>
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/40 overflow-hidden">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-zinc-800/80 dark:bg-zinc-900/80 dark:text-zinc-400">
                          <tr>
                            <th className="px-3.5 py-2 font-medium">Name</th>
                            <th className="px-3.5 py-2 font-medium">Mode</th>
                            <th className="px-3.5 py-2 font-medium">Size</th>
                            <th className="px-3.5 py-2 font-medium text-right">
                              Modified
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60">
                          {files.map((entry) => (
                            <tr
                              key={entry.name}
                              onClick={() => {
                                if (entry.is_dir) {
                                  const next = subpath
                                    ? `${subpath}/${entry.name}`
                                    : entry.name;
                                  loadFiles(selected.name, next);
                                }
                              }}
                              className={
                                entry.is_dir
                                  ? "cursor-pointer hover:bg-slate-50 dark:hover:bg-zinc-900/70"
                                  : "hover:bg-slate-50/50 dark:hover:bg-zinc-900/40"
                              }
                            >
                              <td className="px-3.5 py-2 font-mono text-slate-800 dark:text-zinc-200 flex items-center gap-2">
                                {entry.is_dir ? (
                                  <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                ) : (
                                  <File className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                )}
                                <span
                                  className={
                                    entry.is_dir
                                      ? "font-medium text-emerald-700 dark:text-emerald-300"
                                      : ""
                                  }
                                >
                                  {entry.name}
                                  {entry.is_dir ? "/" : ""}
                                </span>
                              </td>
                              <td className="px-3.5 py-2 font-mono text-[11px] text-slate-500 dark:text-zinc-500">
                                {entry.permissions}
                              </td>
                              <td className="px-3.5 py-2 font-mono text-slate-600 dark:text-zinc-400">
                                {entry.is_dir ? "—" : formatBytes(entry.size_bytes)}
                              </td>
                              <td className="px-3.5 py-2 text-right font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                                {formatTimeAgo(entry.modified_epoch)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {details && drawerTab === "inspect" && (
                <div className="space-y-2.5">
                  <div className="flex justify-end">
                    <button
                      onClick={() =>
                        copyValue("inspect", details.raw_inspect_json)
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 border border-slate-200 text-slate-700 hover:bg-slate-200 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    >
                      {copiedKey === "inspect" ? (
                        <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      {copiedKey === "inspect" ? "Copied JSON" : "Copy JSON"}
                    </button>
                  </div>
                  <pre className="whitespace-pre-wrap break-all font-mono text-[11px] text-slate-800 bg-slate-50 border border-slate-200 dark:text-zinc-300 dark:bg-zinc-900/60 dark:border-zinc-800 p-3.5 rounded-xl leading-relaxed">
                    {details.raw_inspect_json}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MetaBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-2.5">
      <div className="text-[11px] text-slate-500 dark:text-zinc-500">
        {label}
      </div>
      <div className="mt-0.5 font-mono text-xs text-slate-900 dark:text-zinc-100 truncate">
        {value}
      </div>
    </div>
  );
}

function KeyValueSection({
  title,
  rows,
}: {
  title: string;
  rows: Array<[string, string]>;
}) {
  return (
    <div className="space-y-2">
      <div className="font-semibold text-slate-800 dark:text-zinc-200">
        {title} ({rows.length})
      </div>
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 divide-y divide-slate-200/70 dark:divide-zinc-800/70 max-h-48 overflow-auto font-mono text-[11px]">
        {rows.map(([k, v]) => (
          <div key={k} className="px-3 py-1.5 grid grid-cols-12 gap-2">
            <span className="col-span-5 text-slate-500 dark:text-zinc-400 break-all">
              {k}
            </span>
            <span className="col-span-7 text-slate-800 dark:text-zinc-200 break-all">
              {v}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
