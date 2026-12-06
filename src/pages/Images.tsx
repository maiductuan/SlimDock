import { useEffect, useMemo, useState } from "react";
import {
  Box,
  Check,
  Copy,
  Download,
  Eye,
  Layers,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { api, formatBytes, formatTimeAgo } from "../api";
import { Pagination } from "../components/Pagination";
import type { ImageDetails, ImageSummary, PullProgressEvent } from "../types";

interface ImagesProps {
  images: ImageSummary[];
  pullProgress: PullProgressEvent | null;
  loading?: boolean;
  refreshing?: boolean;
  onRefresh: () => void;
}

type ImageDrawerTab = "overview" | "layers" | "inspect";

function cleanLayerCommand(cmd: string): string {
  return cmd
    .replace(/^\/bin\/sh\s+-c\s+#\(nop\)\s*/i, "")
    .replace(/^\/bin\/sh\s+-c\s+/i, "RUN ")
    .trim();
}

function formatIsoDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

export function Images({
  images,
  pullProgress,
  loading = false,
  refreshing = false,
  onRefresh,
}: ImagesProps) {
  const [search, setSearch] = useState("");
  const [pullName, setPullName] = useState("");
  const [pulling, setPulling] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [forceRemoveId, setForceRemoveId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selected, setSelected] = useState<ImageSummary | null>(null);
  const [drawerTab, setDrawerTab] = useState<ImageDrawerTab>("overview");
  const [details, setDetails] = useState<ImageDetails | null>(null);
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [drawerErr, setDrawerErr] = useState<string | null>(null);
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

  const filteredImages = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return images;
    return images.filter(
      (img) =>
        img.repo_tags.some((t) => t.toLowerCase().includes(q)) ||
        img.short_id.toLowerCase().includes(q)
    );
  }, [images, search]);

  useEffect(() => {
    setPage(1);
  }, [search]);

  const totalPages = Math.max(1, Math.ceil(filteredImages.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedImages = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredImages.slice(start, start + pageSize);
  }, [filteredImages, safePage, pageSize]);

  function copyValue(key: string, value: string) {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1300);
  }

  async function openImageDrawer(
    img: ImageSummary,
    tab: ImageDrawerTab = "overview"
  ) {
    const isNew = selected?.id !== img.id;
    setSelected(img);
    setDrawerTab(tab);
    setDrawerErr(null);
    if (isNew) {
      setDetails(null);
    }

    setDrawerBusy(true);
    try {
      const data = await api.getImageDetails(img.id);
      setDetails(data);
    } catch (e) {
      setDrawerErr(String(e));
    } finally {
      setDrawerBusy(false);
    }
  }

  async function handlePull() {
    if (!pullName.trim()) return;
    setPulling(true);
    setErrorMsg(null);
    try {
      await api.pullImage(pullName.trim());
      setPullName("");
      onRefresh();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setPulling(false);
    }
  }

  async function handleRemove(id: string, force = false) {
    setBusyId(id);
    setErrorMsg(null);
    setForceRemoveId(null);
    try {
      await api.removeImage(id, force);
      if (selected?.id === id) {
        setSelected(null);
        setDetails(null);
      }
      onRefresh();
    } catch (e) {
      setErrorMsg(String(e));
      if (!force) {
        setForceRemoveId(id);
      }
    } finally {
      setBusyId(null);
    }
  }

  const totalSize = images.reduce((acc, i) => acc + Math.max(0, i.size), 0);
  const maxLayerSize = useMemo(() => {
    if (!details || details.layers.length === 0) return 1;
    return Math.max(1, ...details.layers.map((l) => Math.max(0, l.size)));
  }, [details]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
            Images
          </h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            {images.length} local images · {formatBytes(totalSize)} total · Click
            any image for details & layers
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 dark:text-zinc-500 absolute left-2.5 top-2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter images..."
              className="pl-8 pr-3 py-1.5 rounded-lg text-xs bg-white border border-slate-200 text-slate-800 placeholder:text-slate-400 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-200 dark:placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/50 w-48"
            />
          </div>
          <input
            value={pullName}
            onChange={(e) => setPullName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handlePull()}
            placeholder="Pull image (e.g. alpine:latest)"
            className="px-3 py-1.5 rounded-lg text-xs bg-white border border-slate-200 text-slate-800 placeholder:text-slate-400 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-200 dark:placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/50 w-64 font-mono"
          />
          <button
            disabled={pulling || !pullName.trim()}
            onClick={handlePull}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            {pulling ? "Pulling..." : "Pull"}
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

      {pulling && pullProgress && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 text-sky-800 dark:border-cyan-500/30 dark:bg-cyan-500/10 dark:text-cyan-200 px-3 py-2 text-xs font-mono">
          {pullProgress.image}: {pullProgress.status}{" "}
          {pullProgress.detail ?? ""}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 px-3 py-2 text-xs flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          {forceRemoveId && (
            <button
              onClick={() => handleRemove(forceRemoveId, true)}
              className="shrink-0 px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-medium"
            >
              Force Remove
            </button>
          )}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/40 dark:shadow-none overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-zinc-800/80 dark:bg-zinc-900/80 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-2.5 font-medium">Repository / Tag</th>
              <th className="px-4 py-2.5 font-medium">ID</th>
              <th className="px-4 py-2.5 font-medium">Size</th>
              <th className="px-4 py-2.5 font-medium">Created</th>
              <th className="px-4 py-2.5 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60">
            {loading && images.length === 0 ? (
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={`sk-${i}`} className="animate-pulse">
                  <td className="px-4 py-3.5">
                    <div className="h-3.5 w-48 rounded bg-slate-200 dark:bg-zinc-800" />
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="h-3.5 w-20 rounded bg-slate-200 dark:bg-zinc-800" />
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="h-3.5 w-16 rounded bg-slate-200 dark:bg-zinc-800" />
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="h-3.5 w-16 rounded bg-slate-200 dark:bg-zinc-800" />
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    <div className="h-6 w-20 rounded bg-slate-200 dark:bg-zinc-800 ml-auto" />
                  </td>
                </tr>
              ))
            ) : filteredImages.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="p-6 text-center text-slate-500 dark:text-zinc-500"
                >
                  No images found.
                </td>
              </tr>
            ) : (
              paginatedImages.map((img) => {
                const displayTag =
                  img.repo_tags.length > 0
                    ? img.repo_tags.join(", ")
                    : "<none>:<none>";
                return (
                  <tr
                    key={img.id}
                    onClick={() => openImageDrawer(img, "overview")}
                    className="cursor-pointer hover:bg-slate-50/80 dark:hover:bg-zinc-900/60 transition-colors"
                  >
                    <td className="px-4 py-3 font-mono text-slate-800 dark:text-zinc-200">
                      <span className="hover:text-emerald-600 dark:hover:text-emerald-300">
                        {displayTag}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-500 dark:text-zinc-400">
                      {img.short_id}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 dark:text-zinc-300">
                      {formatBytes(img.size)}
                    </td>
                    <td className="px-4 py-3 text-slate-500 dark:text-zinc-400">
                      {formatTimeAgo(img.created)}
                    </td>
                    <td
                      className="px-4 py-3 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => openImageDrawer(img, "overview")}
                          className="px-2 py-1 rounded-md text-xs bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300 inline-flex items-center gap-1"
                          title="Inspect image details & layers"
                        >
                          <Eye className="w-3 h-3" />
                          Details
                        </button>
                        <button
                          disabled={busyId === img.id}
                          onClick={() => handleRemove(img.id)}
                          className="p-1.5 rounded-md bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 dark:bg-zinc-900 dark:hover:bg-rose-500/20 dark:border-zinc-800 dark:text-rose-400 disabled:opacity-40"
                          title="Remove image"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {!loading && (
        <Pagination
          page={safePage}
          pageSize={pageSize}
          totalItems={filteredImages.length}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          itemLabel="images"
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
                <div className="text-sm font-semibold text-slate-900 dark:text-zinc-100 truncate font-mono">
                  {selected.repo_tags.length > 0
                    ? selected.repo_tags[0]
                    : "<none>:<none>"}
                </div>
                <div className="text-xs font-mono text-slate-500 dark:text-zinc-500 mt-0.5">
                  {selected.short_id} · {formatBytes(selected.size)}
                  {details?.os && details?.architecture
                    ? ` · ${details.os}/${details.architecture}`
                    : ""}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  disabled={drawerBusy}
                  onClick={() => openImageDrawer(selected, drawerTab)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 dark:hover:bg-zinc-900 dark:text-zinc-400 disabled:opacity-40"
                  title="Refresh image details"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${drawerBusy ? "animate-spin" : ""}`}
                  />
                </button>
                <button
                  disabled={busyId === selected.id}
                  onClick={() => handleRemove(selected.id, false)}
                  className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600 dark:hover:bg-rose-500/15 dark:text-rose-400 disabled:opacity-40"
                  title="Remove image"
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
                  {
                    id: "layers",
                    label: details
                      ? `Layers (${details.layers.length})`
                      : "Layers",
                  },
                  { id: "inspect", label: "Inspect JSON" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  onClick={() => setDrawerTab(t.id)}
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

              {drawerBusy && !details && (
                <div className="py-12 text-center text-slate-500 dark:text-zinc-500 font-mono">
                  Inspecting image metadata & layers...
                </div>
              )}

              {details && drawerTab === "overview" && (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <MetaBox
                      label="Platform"
                      value={
                        details.os || details.architecture
                          ? `${details.os ?? "—"} / ${
                              details.architecture ?? "—"
                            }`
                          : "—"
                      }
                    />
                    <MetaBox label="Size" value={formatBytes(details.size)} />
                    <MetaBox
                      label="Created"
                      value={formatIsoDate(details.created)}
                    />
                    <MetaBox
                      label="Docker Version"
                      value={details.docker_version ?? "—"}
                    />
                    <MetaBox
                      label="Working Dir"
                      value={details.working_dir ?? "/"}
                    />
                    <MetaBox label="User" value={details.user ?? "root"} />
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800 dark:text-zinc-200">
                        Image ID & Tags
                      </span>
                      <button
                        onClick={() => copyValue("id", details.id)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300"
                      >
                        {copiedKey === "id" ? (
                          <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedKey === "id" ? "Copied" : "Copy ID"}
                      </button>
                    </div>
                    <div className="font-mono text-[11px] text-slate-600 dark:text-zinc-400 break-all">
                      {details.id}
                    </div>
                    {details.repo_tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {details.repo_tags.map((tag) => (
                          <span
                            key={tag}
                            className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 dark:bg-emerald-500/10 dark:border-emerald-500/25 dark:text-emerald-300 font-mono text-[11px]"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                    {details.repo_digests.length > 0 && (
                      <div className="pt-1 space-y-1">
                        <div className="text-[11px] text-slate-500 dark:text-zinc-500">
                          Repo Digests:
                        </div>
                        {details.repo_digests.map((dig) => (
                          <div
                            key={dig}
                            className="font-mono text-[11px] text-slate-500 dark:text-zinc-400 break-all"
                          >
                            {dig}
                          </div>
                        ))}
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
                        Not referenced by any container.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {details.used_by_containers.map((c) => (
                          <div
                            key={c.id}
                            className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 px-3 py-2 flex items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2 min-w-0">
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
                            <span className="font-mono text-[11px] text-slate-500 dark:text-zinc-400 shrink-0">
                              {c.status || c.state}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="font-semibold text-slate-800 dark:text-zinc-200">
                      Runtime Configuration
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3.5 space-y-2.5 font-mono text-[11px]">
                      <div>
                        <span className="text-slate-500 dark:text-zinc-500">
                          ENTRYPOINT:{" "}
                        </span>
                        <span className="text-slate-800 dark:text-zinc-200 break-all">
                          {details.entrypoint.length > 0
                            ? JSON.stringify(details.entrypoint)
                            : "—"}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-zinc-500">
                          CMD:{" "}
                        </span>
                        <span className="text-slate-800 dark:text-zinc-200 break-all">
                          {details.cmd.length > 0
                            ? JSON.stringify(details.cmd)
                            : "—"}
                        </span>
                      </div>
                      {details.exposed_ports.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-slate-500 dark:text-zinc-500">
                            PORTS:
                          </span>
                          {details.exposed_ports.map((p) => (
                            <span
                              key={p}
                              className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-700 dark:bg-cyan-500/10 dark:border-cyan-500/20 dark:text-cyan-300"
                            >
                              {p}
                            </span>
                          ))}
                        </div>
                      )}
                      {details.volumes.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-slate-500 dark:text-zinc-500">
                            VOLUMES:
                          </span>
                          {details.volumes.map((v) => (
                            <span
                              key={v}
                              className="px-1.5 py-0.5 rounded bg-violet-50 border border-violet-200 text-violet-700 dark:bg-violet-500/10 dark:border-violet-500/20 dark:text-violet-300"
                            >
                              {v}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {details.env.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-800 dark:text-zinc-200">
                          Environment Variables ({details.env.length})
                        </span>
                        <button
                          onClick={() =>
                            copyValue("env", details.env.join("\n"))
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 hover:bg-slate-200 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300"
                        >
                          {copiedKey === "env" ? (
                            <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          {copiedKey === "env" ? "Copied" : "Copy ENV"}
                        </button>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 divide-y divide-slate-200/70 dark:divide-zinc-800/70 max-h-56 overflow-auto font-mono text-[11px]">
                        {details.env.map((entry, idx) => {
                          const eq = entry.indexOf("=");
                          const k = eq >= 0 ? entry.slice(0, eq) : entry;
                          const v = eq >= 0 ? entry.slice(eq + 1) : "";
                          return (
                            <div
                              key={`${k}-${idx}`}
                              className="px-3 py-1.5 grid grid-cols-12 gap-2"
                            >
                              <span className="col-span-5 text-emerald-700 dark:text-emerald-300 break-all">
                                {k}
                              </span>
                              <span className="col-span-7 text-slate-700 dark:text-zinc-300 break-all">
                                {v}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {details.labels.length > 0 && (
                    <div className="space-y-2">
                      <div className="font-semibold text-slate-800 dark:text-zinc-200">
                        Labels ({details.labels.length})
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 divide-y divide-slate-200/70 dark:divide-zinc-800/70 max-h-48 overflow-auto font-mono text-[11px]">
                        {details.labels.map(([k, v]) => (
                          <div
                            key={k}
                            className="px-3 py-1.5 grid grid-cols-12 gap-2"
                          >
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
                  )}
                </div>
              )}

              {details && drawerTab === "layers" && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-slate-500 dark:text-zinc-400">
                    <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-zinc-200">
                      <Layers className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                      {details.layers.length} image layers
                    </span>
                    <span className="font-mono">
                      Total: {formatBytes(details.size)}
                    </span>
                  </div>

                  {details.layers.length === 0 ? (
                    <div className="p-6 text-center text-slate-500 dark:text-zinc-500">
                      No layer history returned by Docker.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {details.layers.map((layer, index) => {
                        const pct = Math.max(
                          0,
                          Math.min(100, (layer.size / maxLayerSize) * 100)
                        );
                        const isHeavy = layer.size >= 50 * 1024 * 1024;
                        return (
                          <div
                            key={`${layer.id}-${index}`}
                            className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 font-mono text-[11px]">
                                <span className="px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300">
                                  #{details.layers.length - index}
                                </span>
                                <span className="text-slate-500 dark:text-zinc-500">
                                  {formatTimeAgo(layer.created)}
                                </span>
                              </div>
                              <span
                                className={`font-mono text-[11px] font-semibold px-2 py-0.5 rounded ${
                                  layer.size === 0
                                    ? "bg-slate-100 text-slate-500 dark:bg-zinc-900 dark:text-zinc-500"
                                    : isHeavy
                                    ? "bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25"
                                    : "bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25"
                                }`}
                              >
                                {formatBytes(layer.size)}
                              </span>
                            </div>

                            {layer.size > 0 && (
                              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                                <div
                                  className={`h-full ${
                                    isHeavy ? "bg-amber-500" : "bg-emerald-500"
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            )}

                            <pre className="whitespace-pre-wrap break-all font-mono text-[11px] text-slate-800 dark:text-zinc-200 leading-relaxed">
                              {cleanLayerCommand(layer.created_by) ||
                                layer.comment ||
                                "(empty layer metadata)"}
                            </pre>
                          </div>
                        );
                      })}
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
