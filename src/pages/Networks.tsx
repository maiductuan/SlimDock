import { useEffect, useMemo, useState } from "react";
import {
  Box,
  Check,
  Copy,
  Eye,
  Link2,
  Network,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import { api } from "../api";
import { Pagination } from "../components/Pagination";
import type {
  ContainerSummary,
  NetworkDetails,
  NetworkSummary,
} from "../types";

interface NetworksProps {
  networks: NetworkSummary[];
  containers: ContainerSummary[];
  loading?: boolean;
  refreshing?: boolean;
  onRefresh: () => void;
}

type NetworkDrawerTab = "overview" | "containers" | "inspect";

function formatIsoDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

export function Networks({
  networks,
  containers,
  loading = false,
  refreshing = false,
  onRefresh,
}: NetworksProps) {
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDriver, setNewDriver] = useState("bridge");
  const [newSubnet, setNewSubnet] = useState("");
  const [newGateway, setNewGateway] = useState("");
  const [newInternal, setNewInternal] = useState(false);
  const [newAttachable, setNewAttachable] = useState(true);
  const [newIpv6, setNewIpv6] = useState(false);
  const [creating, setCreating] = useState(false);
  const [pruning, setPruning] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selected, setSelected] = useState<NetworkSummary | null>(null);
  const [drawerTab, setDrawerTab] = useState<NetworkDrawerTab>("overview");
  const [details, setDetails] = useState<NetworkDetails | null>(null);
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [drawerErr, setDrawerErr] = useState<string | null>(null);
  const [connectTargetId, setConnectTargetId] = useState("");
  const [attachBusy, setAttachBusy] = useState(false);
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

  const filteredNetworks = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return networks;
    return networks.filter(
      (n) =>
        n.name.toLowerCase().includes(q) ||
        n.driver.toLowerCase().includes(q) ||
        (n.subnet ?? "").toLowerCase().includes(q) ||
        n.short_id.toLowerCase().includes(q)
    );
  }, [networks, search]);

  useEffect(() => {
    setPage(1);
  }, [search]);

  const totalPages = Math.max(1, Math.ceil(filteredNetworks.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedNetworks = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredNetworks.slice(start, start + pageSize);
  }, [filteredNetworks, safePage, pageSize]);

  const availableContainersToConnect = useMemo(() => {
    if (!details) return containers;
    const connectedIds = new Set(details.containers.map((c) => c.id));
    return containers.filter((c) => !connectedIds.has(c.id));
  }, [containers, details]);

  function copyValue(key: string, value: string) {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1300);
  }

  async function openDrawer(
    net: NetworkSummary,
    tab: NetworkDrawerTab = "overview"
  ) {
    const isNew = selected?.id !== net.id;
    setSelected(net);
    setDrawerTab(tab);
    setDrawerErr(null);
    if (isNew) {
      setDetails(null);
      setConnectTargetId("");
    }

    setDrawerBusy(true);
    try {
      const data = await api.getNetworkDetails(net.id);
      setDetails(data);
    } catch (e) {
      setDrawerErr(String(e));
    } finally {
      setDrawerBusy(false);
    }
  }

  async function handleCreate() {
    if (!newName.trim()) return;
    setCreating(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await api.createNetwork({
        name: newName.trim(),
        driver: newDriver,
        subnet: newSubnet.trim() || null,
        gateway: newGateway.trim() || null,
        internal: newInternal,
        attachable: newAttachable,
        enable_ipv6: newIpv6,
      });
      setNoticeMsg(`Created network '${newName.trim()}'.`);
      setNewName("");
      setNewSubnet("");
      setNewGateway("");
      setShowCreate(false);
      onRefresh();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setCreating(false);
    }
  }

  async function handleRemove(net: NetworkSummary) {
    setBusyId(net.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await api.removeNetwork(net.id);
      if (selected?.id === net.id) {
        setSelected(null);
        setDetails(null);
      }
      setNoticeMsg(`Removed network '${net.name}'.`);
      onRefresh();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function handlePrune() {
    setPruning(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await api.pruneNetworks();
      setNoticeMsg(
        res.networks_deleted.length > 0
          ? `Pruned ${res.networks_deleted.length} unused network(s): ${res.networks_deleted.join(", ")}`
          : "No unused networks to prune."
      );
      onRefresh();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setPruning(false);
    }
  }

  async function handleConnectContainer() {
    if (!details || !connectTargetId) return;
    setAttachBusy(true);
    setDrawerErr(null);
    try {
      await api.connectNetwork(details.id, connectTargetId);
      setConnectTargetId("");
      const updated = await api.getNetworkDetails(details.id);
      setDetails(updated);
      onRefresh();
    } catch (e) {
      setDrawerErr(String(e));
    } finally {
      setAttachBusy(false);
    }
  }

  async function handleDisconnectContainer(containerId: string) {
    if (!details) return;
    setAttachBusy(true);
    setDrawerErr(null);
    try {
      await api.disconnectNetwork(details.id, containerId, false);
      const updated = await api.getNetworkDetails(details.id);
      setDetails(updated);
      onRefresh();
    } catch (e) {
      setDrawerErr(String(e));
    } finally {
      setAttachBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
            Networks
          </h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            {networks.length} Docker networks · Click any network for IPAM &
            connected containers
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 dark:text-zinc-500 absolute left-2.5 top-2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter networks..."
              className="pl-8 pr-3 py-1.5 rounded-lg text-xs bg-white border border-slate-200 text-slate-800 placeholder:text-slate-400 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-200 dark:placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/50 w-44"
            />
          </div>
          <button
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950"
          >
            <Plus className="w-3.5 h-3.5" />
            Create Network
          </button>
          <button
            disabled={pruning}
            onClick={handlePrune}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300 disabled:opacity-40"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            {pruning ? "Pruning..." : "Prune Unused"}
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

      {showCreate && (
        <div className="rounded-xl border border-emerald-200 bg-white dark:border-emerald-500/30 dark:bg-zinc-900/60 p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-900 dark:text-zinc-100">
              Create Docker Network
            </span>
            <button
              onClick={() => setShowCreate(false)}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-500"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                Network Name *
              </span>
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. app_backend"
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 font-mono text-slate-900 dark:text-zinc-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                Driver
              </span>
              <select
                value={newDriver}
                onChange={(e) => setNewDriver(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 font-mono text-slate-900 dark:text-zinc-100"
              >
                <option value="bridge">bridge</option>
                <option value="overlay">overlay</option>
                <option value="macvlan">macvlan</option>
                <option value="ipvlan">ipvlan</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                Subnet (optional)
              </span>
              <input
                value={newSubnet}
                onChange={(e) => setNewSubnet(e.target.value)}
                placeholder="172.28.0.0/16"
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 font-mono text-slate-900 dark:text-zinc-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                Gateway (optional)
              </span>
              <input
                value={newGateway}
                onChange={(e) => setNewGateway(e.target.value)}
                placeholder="172.28.0.1"
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 font-mono text-slate-900 dark:text-zinc-100"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-zinc-300">
                <input
                  type="checkbox"
                  checked={newAttachable}
                  onChange={(e) => setNewAttachable(e.target.checked)}
                  className="accent-emerald-600"
                />
                Attachable
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-zinc-300">
                <input
                  type="checkbox"
                  checked={newInternal}
                  onChange={(e) => setNewInternal(e.target.checked)}
                  className="accent-emerald-600"
                />
                Internal only
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-zinc-300">
                <input
                  type="checkbox"
                  checked={newIpv6}
                  onChange={(e) => setNewIpv6(e.target.checked)}
                  className="accent-emerald-600"
                />
                Enable IPv6
              </label>
            </div>
            <button
              disabled={creating || !newName.trim()}
              onClick={handleCreate}
              className="px-3.5 py-1.5 rounded-lg font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 disabled:opacity-40"
            >
              {creating ? "Creating..." : "Create"}
            </button>
          </div>
        </div>
      )}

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
              <th className="px-4 py-2.5 font-medium">Scope</th>
              <th className="px-4 py-2.5 font-medium">Subnet / Gateway</th>
              <th className="px-4 py-2.5 font-medium">Containers</th>
              <th className="px-4 py-2.5 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60">
            {loading && networks.length === 0 ? (
              Array.from({ length: 4 }).map((_, i) => (
                <tr key={`sk-${i}`} className="animate-pulse">
                  <td className="px-4 py-3.5">
                    <div className="h-3.5 w-36 rounded bg-slate-200 dark:bg-zinc-800" />
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="h-3.5 w-16 rounded bg-slate-200 dark:bg-zinc-800" />
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="h-3.5 w-14 rounded bg-slate-200 dark:bg-zinc-800" />
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="h-3.5 w-36 rounded bg-slate-200 dark:bg-zinc-800" />
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="h-3.5 w-8 rounded bg-slate-200 dark:bg-zinc-800" />
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    <div className="h-6 w-20 rounded bg-slate-200 dark:bg-zinc-800 ml-auto" />
                  </td>
                </tr>
              ))
            ) : filteredNetworks.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="p-6 text-center text-slate-500 dark:text-zinc-500"
                >
                  No networks found.
                </td>
              </tr>
            ) : (
              paginatedNetworks.map((n) => (
                <tr
                  key={n.id}
                  onClick={() => openDrawer(n, "overview")}
                  className="cursor-pointer hover:bg-slate-50/80 dark:hover:bg-zinc-900/60 transition-colors"
                >
                  <td className="px-4 py-3 font-mono text-slate-800 dark:text-zinc-200">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="hover:text-emerald-600 dark:hover:text-emerald-300 font-medium">
                        {n.name}
                      </span>
                      {n.is_system && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-600 dark:bg-zinc-800 dark:border-zinc-700 dark:text-zinc-400 text-[10px]">
                          <Shield className="w-2.5 h-2.5" />
                          system
                        </span>
                      )}
                      {n.internal && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-700 dark:bg-amber-500/10 dark:border-amber-500/25 dark:text-amber-300 text-[10px]">
                          internal
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-600 dark:text-zinc-400">
                    {n.driver}
                  </td>
                  <td className="px-4 py-3 text-slate-500 dark:text-zinc-400">
                    {n.scope}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-600 dark:text-zinc-400">
                    {n.subnet ? (
                      <span>
                        {n.subnet}
                        {n.gateway ? ` (gw ${n.gateway})` : ""}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-700 dark:text-zinc-300">
                    {n.containers_count}
                  </td>
                  <td
                    className="px-4 py-3 text-right"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        onClick={() => openDrawer(n, "overview")}
                        className="px-2 py-1 rounded-md text-xs bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300 inline-flex items-center gap-1"
                        title="Inspect network details"
                      >
                        <Eye className="w-3 h-3" />
                        Details
                      </button>
                      <button
                        disabled={n.is_system || busyId === n.id}
                        onClick={() => handleRemove(n)}
                        className="p-1.5 rounded-md bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 dark:bg-zinc-900 dark:hover:bg-rose-500/20 dark:border-zinc-800 dark:text-rose-400 disabled:opacity-35"
                        title={
                          n.is_system
                            ? "Built-in system networks cannot be removed"
                            : "Remove network"
                        }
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
          totalItems={filteredNetworks.length}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          itemLabel="networks"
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
                  <Network className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate">{selected.name}</span>
                </div>
                <div className="text-xs font-mono text-slate-500 dark:text-zinc-500 mt-0.5">
                  {selected.short_id} · {selected.driver} · {selected.scope}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  disabled={drawerBusy}
                  onClick={() => openDrawer(selected, drawerTab)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 dark:hover:bg-zinc-900 dark:text-zinc-400 disabled:opacity-40"
                  title="Refresh network details"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${drawerBusy ? "animate-spin" : ""}`}
                  />
                </button>
                <button
                  disabled={selected.is_system || busyId === selected.id}
                  onClick={() => handleRemove(selected)}
                  className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600 dark:hover:bg-rose-500/15 dark:text-rose-400 disabled:opacity-35"
                  title="Remove network"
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
                    id: "containers",
                    label: details
                      ? `Containers (${details.containers.length})`
                      : "Containers",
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
                  Inspecting network configuration...
                </div>
              )}

              {details && drawerTab === "overview" && (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <MetaBox label="Driver" value={details.driver} />
                    <MetaBox label="Scope" value={details.scope} />
                    <MetaBox
                      label="Created"
                      value={formatIsoDate(details.created)}
                    />
                    <MetaBox
                      label="Internal"
                      value={details.internal ? "Yes" : "No"}
                    />
                    <MetaBox
                      label="Attachable"
                      value={details.attachable ? "Yes" : "No"}
                    />
                    <MetaBox
                      label="IPv6 Enabled"
                      value={details.enable_ipv6 ? "Yes" : "No"}
                    />
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800 dark:text-zinc-200">
                        Network ID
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
                  </div>

                  <div className="space-y-2">
                    <div className="font-semibold text-slate-800 dark:text-zinc-200">
                      IPAM Configuration ({details.ipam_driver ?? "default"})
                    </div>
                    {details.ipam_configs.length === 0 ? (
                      <div className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 px-3 py-2.5 text-slate-500 dark:text-zinc-500">
                        No IPAM subnet pools configured.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {details.ipam_configs.map((cfg, idx) => (
                          <div
                            key={idx}
                            className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3 grid grid-cols-3 gap-2 font-mono text-[11px]"
                          >
                            <div>
                              <span className="text-slate-500 dark:text-zinc-500 block">
                                Subnet
                              </span>
                              <span className="text-slate-800 dark:text-zinc-200">
                                {cfg.subnet ?? "—"}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-500 dark:text-zinc-500 block">
                                Gateway
                              </span>
                              <span className="text-slate-800 dark:text-zinc-200">
                                {cfg.gateway ?? "—"}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-500 dark:text-zinc-500 block">
                                IP Range
                              </span>
                              <span className="text-slate-800 dark:text-zinc-200">
                                {cfg.ip_range ?? "—"}
                              </span>
                            </div>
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

              {details && drawerTab === "containers" && (
                <div className="space-y-4">
                  {details.name !== "host" && details.name !== "none" && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3.5 space-y-2">
                      <div className="font-semibold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                        <Link2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        Connect Container to `{details.name}`
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={connectTargetId}
                          onChange={(e) => setConnectTargetId(e.target.value)}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 font-mono text-slate-800 dark:text-zinc-200"
                        >
                          <option value="">
                            Select a container ({availableContainersToConnect.length}{" "}
                            available)...
                          </option>
                          {availableContainersToConnect.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.short_id} · {c.state})
                            </option>
                          ))}
                        </select>
                        <button
                          disabled={attachBusy || !connectTargetId}
                          onClick={handleConnectContainer}
                          className="px-3 py-1.5 rounded-lg font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 disabled:opacity-40"
                        >
                          {attachBusy ? "Connecting..." : "Connect"}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="font-semibold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                      <Box className="w-3.5 h-3.5 text-sky-600 dark:text-cyan-400" />
                      Connected Containers ({details.containers.length})
                    </div>
                    {details.containers.length === 0 ? (
                      <div className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 px-3 py-4 text-center text-slate-500 dark:text-zinc-500">
                        No containers currently attached to this network.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {details.containers.map((c) => (
                          <div
                            key={c.id}
                            className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 px-3.5 py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="font-medium text-slate-900 dark:text-zinc-100 truncate">
                                  {c.name}
                                </span>
                                <span className="font-mono text-[11px] text-slate-400 dark:text-zinc-500">
                                  {c.short_id}
                                </span>
                              </div>
                              <div className="font-mono text-[11px] text-slate-500 dark:text-zinc-400 flex flex-wrap gap-x-3">
                                {c.ipv4_address && <span>IPv4: {c.ipv4_address}</span>}
                                {c.ipv6_address && <span>IPv6: {c.ipv6_address}</span>}
                                {c.mac_address && <span>MAC: {c.mac_address}</span>}
                              </div>
                            </div>
                            <button
                              disabled={attachBusy}
                              onClick={() => handleDisconnectContainer(c.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 dark:bg-zinc-900 dark:hover:bg-rose-500/20 dark:border-zinc-800 dark:text-rose-400 shrink-0 disabled:opacity-40"
                              title="Disconnect container"
                            >
                              <Unlink className="w-3 h-3" />
                              Disconnect
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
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
