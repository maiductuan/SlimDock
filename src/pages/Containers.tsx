import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Layers,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { api, formatBytes, formatTimeAgo } from "../api";
import { Pagination } from "../components/Pagination";
import type { ContainerStats, ContainerSummary } from "../types";

interface ContainersProps {
  containers: ContainerSummary[];
  loading?: boolean;
  refreshing?: boolean;
  onRefresh: () => void;
}

interface ContainerGroup {
  key: string;
  label: string;
  composeProject: string | null;
  items: ContainerSummary[];
}

export function Containers({
  containers,
  loading = false,
  refreshing = false,
  onRefresh,
}: ContainersProps) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "running" | "stopped">("all");
  const [groupCompose, setGroupCompose] = useState(true);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(
    {}
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyGroup, setBusyGroup] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [statsMap, setStatsMap] = useState<Record<string, ContainerStats>>({});
  const [statsLoading, setStatsLoading] = useState(false);
  const [liveStatsEnabled, setLiveStatsEnabled] = useState(() => {
    try {
      return localStorage.getItem("slimdock.liveStats") !== "false";
    } catch {
      return true;
    }
  });
  const statsInFlightRef = useRef(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [expandedFullGroups, setExpandedFullGroups] = useState<
    Record<string, boolean>
  >({});

  useEffect(() => {
    try {
      localStorage.setItem("slimdock.liveStats", String(liveStatsEnabled));
    } catch {
      // Ignore storage errors
    }
  }, [liveStatsEnabled]);

  const [selected, setSelected] = useState<ContainerSummary | null>(null);
  const [drawerTab, setDrawerTab] = useState<
    "logs" | "stats" | "exec" | "inspect"
  >("logs");
  const [logTail, setLogTail] = useState(150);
  const [logsText, setLogsText] = useState("");
  const [inspectText, setInspectText] = useState("");
  const [drawerStats, setDrawerStats] = useState<ContainerStats | null>(null);
  const [execCmd, setExecCmd] = useState("ls -la");
  const [execOut, setExecOut] = useState("");
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [copiedPort, setCopiedPort] = useState<string | null>(null);

  const filtered = useMemo(() => {
    return containers.filter((c) => {
      if (filter === "running" && c.state !== "running") return false;
      if (filter === "stopped" && c.state === "running") return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          c.name.toLowerCase().includes(q) ||
          c.image.toLowerCase().includes(q) ||
          c.short_id.toLowerCase().includes(q) ||
          (c.compose_project ?? "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [containers, filter, search]);

  useEffect(() => {
    setPage(1);
  }, [search, filter, groupCompose]);

  function copyPortUrl(port: string) {
    const cleanPort = port.split(":")[0];
    navigator.clipboard.writeText(`http://localhost:${cleanPort}`);
    setCopiedPort(port);
    setTimeout(() => setCopiedPort(null), 1200);
  }

  function handleCopyLogs() {
    if (!logsText) return;
    navigator.clipboard.writeText(logsText);
    setCopiedLogs(true);
    setTimeout(() => setCopiedLogs(false), 1200);
  }

  const grouped: ContainerGroup[] = useMemo(() => {
    if (!groupCompose) {
      return [
        {
          key: "__all__",
          label: "All Containers",
          composeProject: null,
          items: filtered,
        },
      ];
    }
    const map = new Map<string, ContainerGroup>();
    for (const c of filtered) {
      const key = c.compose_project
        ? `compose:${c.compose_project}`
        : "__standalone__";
      const existing = map.get(key);
      if (existing) {
        existing.items.push(c);
      } else {
        map.set(key, {
          key,
          label: c.compose_project ?? "Standalone",
          composeProject: c.compose_project,
          items: [c],
        });
      }
    }
    return Array.from(map.values());
  }, [filtered, groupCompose]);

  const totalPagedItems = groupCompose ? grouped.length : filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalPagedItems / pageSize));
  const safePage = Math.min(page, totalPages);

  const paginatedGroups: ContainerGroup[] = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    if (groupCompose) {
      return grouped.slice(start, start + pageSize);
    }
    const flatSlice = filtered.slice(start, start + pageSize);
    if (flatSlice.length === 0) return [];
    return [
      {
        key: "__all__",
        label: "All Containers",
        composeProject: null,
        items: flatSlice,
      },
    ];
  }, [groupCompose, grouped, filtered, safePage, pageSize]);

  const visibleRunningIds = useMemo(() => {
    const ids: string[] = [];
    for (const group of paginatedGroups) {
      for (const c of group.items) {
        if (c.state === "running") {
          ids.push(c.id);
          if (ids.length >= 25) return ids;
        }
      }
    }
    return ids;
  }, [paginatedGroups]);

  const visibleRunningIdsKey = useMemo(
    () => visibleRunningIds.join(","),
    [visibleRunningIds]
  );

  useEffect(() => {
    if (!liveStatsEnabled) {
      setStatsMap({});
      setStatsLoading(false);
      return;
    }
    if (!visibleRunningIdsKey) {
      setStatsLoading(false);
      return;
    }
    let cancelled = false;
    const ids = visibleRunningIdsKey.split(",").filter(Boolean);

    async function pullStats() {
      if (document.hidden || statsInFlightRef.current || ids.length === 0) {
        return;
      }
      statsInFlightRef.current = true;
      setStatsLoading(true);
      try {
        const res = await api.listRunningContainerStats(ids);
        if (!cancelled) {
          setStatsMap((prev) => ({ ...prev, ...res }));
        }
      } catch {
        // Ignore transient stats errors while daemon warms up
      } finally {
        statsInFlightRef.current = false;
        if (!cancelled) {
          setStatsLoading(false);
        }
      }
    }

    pullStats();
    const timer = setInterval(pullStats, 12000);
    const onVisibility = () => {
      if (!document.hidden) {
        pullStats();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [liveStatsEnabled, visibleRunningIdsKey]);

  const anyExpanded = useMemo(() => {
    return grouped.some((g) => Boolean(expandedGroups[g.key]));
  }, [grouped, expandedGroups]);

  function toggleGroup(key: string) {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function toggleAllGroups() {
    const nextState = !anyExpanded;
    const next: Record<string, boolean> = {};
    for (const g of grouped) {
      next[g.key] = nextState;
    }
    setExpandedGroups(next);
  }

  async function handleAction(id: string, action: string) {
    setBusyId(id);
    setErrorMsg(null);
    try {
      await api.containerAction(id, action);
      onRefresh();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function handleComposeAction(
    project: string,
    action: "stop" | "start" | "restart"
  ) {
    setBusyGroup(project);
    setErrorMsg(null);
    try {
      await api.composeAction(project, action);
      onRefresh();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setBusyGroup(null);
    }
  }

  async function openDrawer(
    c: ContainerSummary,
    tab: "logs" | "stats" | "exec" | "inspect",
    tailOverride?: number
  ) {
    const isNewContainer = selected?.id !== c.id;
    setSelected(c);
    setDrawerTab(tab);
    setErrorMsg(null);

    if (isNewContainer) {
      setLogsText("");
      setInspectText("");
      setExecOut("");
      setDrawerStats(statsMap[c.id] ?? null);
    }

    if (tab === "exec") {
      return;
    }

    setDrawerBusy(true);
    try {
      if (tab === "logs") {
        const text = await api.getContainerLogs(c.id, tailOverride ?? logTail);
        setLogsText(text || "(no logs yet)");
      } else if (tab === "stats") {
        if (c.state === "running") {
          const st = await api.getContainerStats(c.id);
          setDrawerStats(st);
          setStatsMap((prev) => ({ ...prev, [c.id]: st }));
        } else {
          setDrawerStats(null);
        }
      } else if (tab === "inspect") {
        const json = await api.inspectContainer(c.id);
        setInspectText(json);
      }
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setDrawerBusy(false);
    }
  }

  async function runExec() {
    if (!selected || !execCmd.trim()) return;
    setDrawerBusy(true);
    try {
      const out = await api.execContainerCommand(selected.id, execCmd);
      setExecOut(out || "(command finished with empty output)");
    } catch (e) {
      setExecOut(`Error: ${String(e)}`);
    } finally {
      setDrawerBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
            Containers
          </h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            {containers.length} total ·{" "}
            {containers.filter((c) => c.state === "running").length} running
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 dark:text-zinc-500 absolute left-2.5 top-2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, image, project..."
              className="pl-8 pr-3 py-1.5 rounded-lg text-xs bg-white border border-slate-200 text-slate-800 placeholder:text-slate-400 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-200 dark:placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/50 w-56"
            />
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900 p-0.5 text-xs">
            {(["all", "running", "stopped"] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`px-2.5 py-1 rounded-md capitalize transition-colors ${
                  filter === f
                    ? "bg-slate-900 text-white dark:bg-zinc-800 dark:text-zinc-100"
                    : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          {groupCompose && grouped.length > 0 && (
            <button
              onClick={toggleAllGroups}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300"
              title={anyExpanded ? "Collapse all apps" : "Expand all apps"}
            >
              {anyExpanded ? (
                <>
                  <ChevronsDownUp className="w-3.5 h-3.5" />
                  Collapse All
                </>
              ) : (
                <>
                  <ChevronsUpDown className="w-3.5 h-3.5" />
                  Expand All
                </>
              )}
            </button>
          )}

          <button
            onClick={() => setLiveStatsEnabled((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border transition-colors ${
              liveStatsEnabled
                ? "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/10 dark:border-emerald-500/30 dark:text-emerald-300"
                : "bg-white border-slate-200 text-slate-600 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-400"
            }`}
            title="Toggle live CPU & RAM badges for visible containers"
          >
            <Activity className="w-3.5 h-3.5" />
            Live Stats
          </button>

          <button
            onClick={() => setGroupCompose((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg text-xs border transition-colors ${
              groupCompose
                ? "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/10 dark:border-emerald-500/30 dark:text-emerald-300"
                : "bg-white border-slate-200 text-slate-600 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-400"
            }`}
          >
            Group Compose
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

      {errorMsg && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 px-3 py-2 text-xs">
          {errorMsg}
        </div>
      )}

      {loading && containers.length === 0 ? (
        <div className="space-y-3 animate-pulse">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={`csk-${i}`}
              className="rounded-xl border border-slate-200 bg-white dark:border-zinc-800/90 dark:bg-zinc-900/40 p-4 flex items-center justify-between gap-4"
            >
              <div className="space-y-2 flex-1">
                <div className="h-4 w-44 rounded bg-slate-200 dark:bg-zinc-800" />
                <div className="h-3 w-72 rounded bg-slate-100 dark:bg-zinc-800/70" />
              </div>
              <div className="h-7 w-28 rounded bg-slate-200 dark:bg-zinc-800" />
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
        {paginatedGroups.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white dark:border-zinc-800/90 dark:bg-zinc-900/40 p-6 text-center text-xs text-slate-500 dark:text-zinc-500">
            No matching containers.
          </div>
        ) : (
          paginatedGroups.map((group) => {
          const isExpanded =
            !groupCompose ||
            Boolean(search.trim()) ||
            Boolean(expandedGroups[group.key]);

          const runningCount = group.items.filter(
            (c) => c.state === "running"
          ).length;
          const totalCount = group.items.length;
          const isGroupBusy =
            group.composeProject !== null && busyGroup === group.composeProject;

          let groupCpu = 0;
          let groupMemBytes = 0;
          let groupMemLimit = 0;
          let groupStatsCount = 0;
          for (const c of group.items) {
            if (c.state === "running") {
              const st = statsMap[c.id];
              if (st) {
                groupCpu += st.cpu_percent;
                groupMemBytes += st.mem_usage_bytes;
                if (st.mem_limit_bytes > groupMemLimit) {
                  groupMemLimit = st.mem_limit_bytes;
                }
                groupStatsCount += 1;
              }
            }
          }
          const groupMemPct =
            groupMemLimit > 0 ? (groupMemBytes / groupMemLimit) * 100 : null;

          const groupPorts = Array.from(
            new Set(
              group.items.flatMap((c) =>
                c.ports
                  .filter((p) => p.public_port)
                  .map((p) => `${p.public_port}`)
              )
            )
          );

          const groupDot =
            runningCount === totalCount && totalCount > 0
              ? "bg-emerald-500 dark:bg-emerald-400"
              : runningCount > 0
              ? "bg-amber-500 dark:bg-amber-400"
              : "bg-slate-300 dark:bg-zinc-600";

          const showAllInGroup =
            !groupCompose || Boolean(expandedFullGroups[group.key]);
          const displayedItems =
            showAllInGroup || group.items.length <= 25
              ? group.items
              : group.items.slice(0, 25);

          return (
            <div
              key={group.key}
              className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/40 dark:shadow-none overflow-hidden"
            >
              {groupCompose && (
                <div
                  onClick={() => toggleGroup(group.key)}
                  className="cursor-pointer px-4 py-3 bg-slate-50/90 hover:bg-slate-100/80 dark:bg-zinc-900/80 dark:hover:bg-zinc-900 flex flex-wrap items-center justify-between gap-3 select-none transition-colors"
                >
                  <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                    {isExpanded ? (
                      <ChevronDown className="w-4 h-4 text-slate-400 dark:text-zinc-500 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400 dark:text-zinc-500 shrink-0" />
                    )}
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${groupDot}`}
                    />
                    {group.composeProject && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-200/80 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300">
                        <Layers className="w-2.5 h-2.5" />
                        Compose
                      </span>
                    )}
                    <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100 truncate">
                      {group.label}
                    </span>
                    <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-600 dark:bg-zinc-950 dark:border-zinc-800 dark:text-zinc-400">
                      {runningCount}/{totalCount} running
                    </span>

                    {groupPorts.slice(0, 4).map((port) => (
                      <span
                        key={port}
                        className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-700 dark:bg-cyan-500/10 dark:border-cyan-500/20 dark:text-cyan-300 font-mono text-[11px]"
                      >
                        :{port}
                      </span>
                    ))}
                    {groupPorts.length > 4 && (
                      <span className="hidden sm:inline-block text-[11px] font-mono text-slate-400 dark:text-zinc-500">
                        +{groupPorts.length - 4}
                      </span>
                    )}

                    {liveStatsEnabled &&
                      runningCount > 0 &&
                      (groupStatsCount > 0 ? (
                        <span
                          title={`App total across ${groupStatsCount}/${runningCount} running container${
                            runningCount === 1 ? "" : "s"
                          }`}
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-mono text-[11px] ${
                            groupCpu >= 80 || (groupMemPct ?? 0) >= 80
                              ? "bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-500/10 dark:border-amber-500/25 dark:text-amber-300"
                              : "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-500/10 dark:border-emerald-500/25 dark:text-emerald-300"
                          }`}
                        >
                          <Activity className="w-3 h-3 shrink-0" />
                          <span>
                            Total {groupCpu.toFixed(1)}% CPU ·{" "}
                            {formatBytes(groupMemBytes)}
                            {groupMemPct !== null
                              ? ` (${groupMemPct.toFixed(1)}%)`
                              : ""}
                          </span>
                        </span>
                      ) : statsLoading ? (
                        <span className="h-5 w-28 rounded-md bg-slate-200 dark:bg-zinc-800 animate-pulse inline-block" />
                      ) : null)}
                  </div>

                  {group.composeProject && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center gap-1.5 shrink-0"
                    >
                      {runningCount < totalCount && (
                        <button
                          disabled={isGroupBusy}
                          onClick={() =>
                            handleComposeAction(group.composeProject!, "start")
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 dark:border-emerald-500/30 dark:text-emerald-300 disabled:opacity-40"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          {isGroupBusy ? "Working..." : "Start App"}
                        </button>
                      )}
                      {runningCount > 0 && (
                        <>
                          <button
                            disabled={isGroupBusy}
                            onClick={() =>
                              handleComposeAction(
                                group.composeProject!,
                                "restart"
                              )
                            }
                            className="p-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-950 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300 disabled:opacity-40"
                            title="Restart all containers in Compose app"
                          >
                            <RotateCw
                              className={`w-3.5 h-3.5 ${
                                isGroupBusy ? "animate-spin" : ""
                              }`}
                            />
                          </button>
                          <button
                            disabled={isGroupBusy}
                            onClick={() =>
                              handleComposeAction(group.composeProject!, "stop")
                            }
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 dark:border-amber-500/30 dark:text-amber-300 disabled:opacity-40"
                            title="Stop entire Compose app"
                          >
                            <Square className="w-3 h-3 fill-current" />
                            {isGroupBusy ? "Stopping..." : "Stop App"}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {isExpanded && (
                <div
                  className={`divide-y divide-slate-100 dark:divide-zinc-800/60 ${
                    groupCompose
                      ? "border-t border-slate-200 dark:border-zinc-800/80"
                      : ""
                  }`}
                >
                  {group.items.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500 dark:text-zinc-500">
                      No matching containers.
                    </div>
                  ) : (
                    displayedItems.map((c) => {
                      const isRunning = c.state === "running";
                      const isBusy = busyId === c.id;
                      const uniquePorts = Array.from(
                        new Set(
                          c.ports
                            .filter((p) => p.public_port)
                            .map((p) => `${p.public_port}:${p.private_port}`)
                        )
                      );

                      return (
                        <div
                          key={c.id}
                          className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-slate-50/80 dark:hover:bg-zinc-900/60 transition-colors"
                        >
                          <div className="min-w-0 flex-1 pl-2">
                            <div className="flex items-center gap-2.5">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  isRunning
                                    ? "bg-emerald-500 dark:bg-emerald-400"
                                    : c.state === "paused"
                                    ? "bg-amber-500 dark:bg-amber-400"
                                    : "bg-slate-300 dark:bg-zinc-600"
                                }`}
                              />
                              <button
                                onClick={() => openDrawer(c, "logs")}
                                className="text-sm font-medium text-slate-900 hover:text-emerald-600 dark:text-zinc-100 dark:hover:text-emerald-300 truncate"
                              >
                                {c.name}
                              </button>
                              <span className="text-[11px] font-mono text-slate-400 dark:text-zinc-500">
                                {c.short_id}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
                              <span className="font-mono text-slate-700 dark:text-zinc-300 truncate max-w-xs">
                                {c.image}
                              </span>
                              <span className="text-slate-300 dark:text-zinc-600">
                                •
                              </span>
                              <span>{c.status || c.state}</span>
                              <span className="text-slate-300 dark:text-zinc-600">
                                •
                              </span>
                              <span>{formatTimeAgo(c.created)}</span>
                              {uniquePorts.map((p) => (
                                <button
                                  key={p}
                                  type="button"
                                  onClick={() => copyPortUrl(p)}
                                  title={`Copy http://localhost:${p.split(":")[0]}`}
                                  className="px-1.5 py-0.5 rounded bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 dark:bg-cyan-500/10 dark:hover:bg-cyan-500/20 dark:border-cyan-500/20 dark:text-cyan-300 font-mono text-[11px] transition-colors"
                                >
                                  {copiedPort === p ? "Copied!" : p}
                                </button>
                              ))}
                              {isRunning &&
                                (statsMap[c.id] ? (
                                  <button
                                    type="button"
                                    onClick={() => openDrawer(c, "stats")}
                                    className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 dark:bg-emerald-500/10 dark:border-emerald-500/25 dark:text-emerald-300 font-mono text-[11px]"
                                    title="View live CPU, RAM & I/O stats"
                                  >
                                    <Activity className="w-3 h-3" />
                                    <span>
                                      {statsMap[c.id].cpu_percent.toFixed(1)}%
                                      CPU
                                    </span>
                                    <span className="opacity-50">·</span>
                                    <span>
                                      {formatBytes(
                                        statsMap[c.id].mem_usage_bytes
                                      )}
                                    </span>
                                  </button>
                                ) : statsLoading ? (
                                  <span className="h-4 w-24 rounded bg-slate-200 dark:bg-zinc-800 animate-pulse inline-block" />
                                ) : null)}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              onClick={() => openDrawer(c, "logs")}
                              className="px-2 py-1 rounded-md text-xs bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300 inline-flex items-center gap-1"
                              title="Logs & Exec"
                            >
                              <Terminal className="w-3 h-3" />
                              Logs
                            </button>

                            {isRunning ? (
                              <>
                                <button
                                  disabled={isBusy}
                                  onClick={() => handleAction(c.id, "restart")}
                                  className="p-1.5 rounded-md bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300 disabled:opacity-40"
                                  title="Restart"
                                >
                                  <RotateCw className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  disabled={isBusy}
                                  onClick={() => handleAction(c.id, "stop")}
                                  className="p-1.5 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-700 dark:bg-zinc-900 dark:hover:bg-amber-500/20 dark:border-zinc-800 dark:text-amber-300 disabled:opacity-40"
                                  title="Stop"
                                >
                                  <Square className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : (
                              <button
                                disabled={isBusy}
                                onClick={() => handleAction(c.id, "start")}
                                className="p-1.5 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 dark:border-emerald-500/30 dark:text-emerald-300 disabled:opacity-40"
                                title="Start"
                              >
                                <Play className="w-3.5 h-3.5" />
                              </button>
                            )}

                            <button
                              disabled={isBusy}
                              onClick={() =>
                                handleAction(
                                  c.id,
                                  isRunning ? "force_remove" : "remove"
                                )
                              }
                              className="p-1.5 rounded-md bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 dark:bg-zinc-900 dark:hover:bg-rose-500/20 dark:border-zinc-800 dark:text-rose-400 disabled:opacity-40"
                              title={isRunning ? "Force Remove" : "Remove"}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                  {groupCompose &&
                    !showAllInGroup &&
                    group.items.length > 25 && (
                      <div className="px-4 py-2 bg-slate-50/70 dark:bg-zinc-900/50 flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400">
                        <span>
                          Showing 25 of {group.items.length} containers in{" "}
                          {group.label}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedFullGroups((prev) => ({
                              ...prev,
                              [group.key]: true,
                            }))
                          }
                          className="font-medium text-emerald-600 hover:text-emerald-500 dark:text-emerald-400 dark:hover:text-emerald-300"
                        >
                          Show all {group.items.length}
                        </button>
                      </div>
                    )}
                </div>
              )}
            </div>
          );
        })
        )}
        </div>
      )}

      {!loading && (
        <Pagination
          page={safePage}
          pageSize={pageSize}
          totalItems={totalPagedItems}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          itemLabel={groupCompose ? "apps / groups" : "containers"}
        />
      )}

      {selected && (
        <div className="fixed inset-0 z-50 bg-slate-900/35 dark:bg-black/60 backdrop-blur-xs flex justify-end">
          <div className="w-full max-w-2xl bg-white border-l border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 flex flex-col h-full shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  {selected.name}
                </div>
                <div className="text-xs font-mono text-slate-500 dark:text-zinc-500">
                  {selected.image} · {selected.short_id}
                </div>
              </div>
              <button
                onClick={() => setSelected(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 dark:hover:bg-zinc-900 dark:text-zinc-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-2 border-b border-slate-200 dark:border-zinc-800 flex gap-4 text-xs">
              {(["logs", "stats", "exec", "inspect"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => openDrawer(selected, t)}
                  className={`pb-2.5 capitalize border-b-2 transition-colors ${
                    drawerTab === t
                      ? "border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300 font-medium"
                      : "border-transparent text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-auto p-4 font-mono text-xs">
              {drawerTab === "logs" && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <span className="text-slate-500 dark:text-zinc-500 font-sans">
                        Lines:
                      </span>
                      {[100, 150, 300, 500].map((n) => (
                        <button
                          key={n}
                          onClick={() => {
                            setLogTail(n);
                            openDrawer(selected, "logs", n);
                          }}
                          className={`px-2 py-0.5 rounded text-[11px] border ${
                            logTail === n
                              ? "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/15 dark:border-emerald-500/30 dark:text-emerald-300"
                              : "bg-slate-50 border-slate-200 text-slate-600 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-400"
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        disabled={!logsText}
                        onClick={handleCopyLogs}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 border border-slate-200 text-slate-700 hover:bg-slate-200 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800 disabled:opacity-40"
                      >
                        {copiedLogs ? (
                          <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedLogs ? "Copied" : "Copy"}
                      </button>
                      <button
                        onClick={() => openDrawer(selected, "logs")}
                        className="px-2.5 py-1 rounded bg-slate-100 border border-slate-200 text-slate-700 hover:bg-slate-200 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800"
                      >
                        {drawerBusy ? "Loading..." : `Refresh (${logTail})`}
                      </button>
                    </div>
                  </div>
                  <pre className="whitespace-pre-wrap break-all text-slate-800 bg-slate-50 border border-slate-200 dark:text-zinc-300 dark:bg-zinc-900/60 dark:border-zinc-800 p-3 rounded-lg leading-relaxed">
                    {drawerBusy && !logsText ? "Fetching logs..." : logsText}
                  </pre>
                </div>
              )}

              {drawerTab === "stats" && (
                <div className="space-y-4 font-sans">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      Live Resource Usage
                    </span>
                    <button
                      disabled={drawerBusy || selected.state !== "running"}
                      onClick={() => openDrawer(selected, "stats")}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 border border-slate-200 text-slate-700 hover:bg-slate-200 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300 disabled:opacity-40"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${drawerBusy ? "animate-spin" : ""}`}
                      />
                      Sample Now
                    </button>
                  </div>

                  {selected.state !== "running" ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-6 text-center text-slate-500 dark:text-zinc-500">
                      Container is not running (`{selected.state}`). Start it to
                      measure live CPU, RAM &amp; I/O.
                    </div>
                  ) : drawerBusy && !drawerStats ? (
                    <div className="py-10 text-center text-slate-500 dark:text-zinc-500 font-mono">
                      Sampling container metrics...
                    </div>
                  ) : drawerStats ? (
                    <div className="space-y-4">
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3.5 space-y-2">
                        <div className="flex justify-between font-mono text-xs">
                          <span className="text-slate-600 dark:text-zinc-400">
                            CPU Utilization
                          </span>
                          <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                            {drawerStats.cpu_percent.toFixed(2)}%
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                          <div
                            className="h-full bg-emerald-500 transition-all"
                            style={{
                              width: `${Math.min(100, drawerStats.cpu_percent)}%`,
                            }}
                          />
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3.5 space-y-2">
                        <div className="flex justify-between font-mono text-xs">
                          <span className="text-slate-600 dark:text-zinc-400">
                            Memory Usage
                          </span>
                          <span className="font-semibold text-sky-700 dark:text-cyan-300">
                            {formatBytes(drawerStats.mem_usage_bytes)} /{" "}
                            {formatBytes(drawerStats.mem_limit_bytes)} (
                            {drawerStats.mem_percent.toFixed(1)}%)
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                          <div
                            className="h-full bg-sky-500 dark:bg-cyan-400 transition-all"
                            style={{
                              width: `${Math.min(100, drawerStats.mem_percent)}%`,
                            }}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2.5 font-mono text-xs">
                        <div className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3">
                          <div className="text-[11px] font-sans text-slate-500 dark:text-zinc-500">
                            Network RX / TX
                          </div>
                          <div className="mt-1 text-slate-900 dark:text-zinc-100">
                            {formatBytes(drawerStats.net_rx_bytes)} /{" "}
                            {formatBytes(drawerStats.net_tx_bytes)}
                          </div>
                        </div>
                        <div className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3">
                          <div className="text-[11px] font-sans text-slate-500 dark:text-zinc-500">
                            Block Read / Write
                          </div>
                          <div className="mt-1 text-slate-900 dark:text-zinc-100">
                            {formatBytes(drawerStats.block_read_bytes)} /{" "}
                            {formatBytes(drawerStats.block_write_bytes)}
                          </div>
                        </div>
                        <div className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3">
                          <div className="text-[11px] font-sans text-slate-500 dark:text-zinc-500">
                            PIDs
                          </div>
                          <div className="mt-1 text-slate-900 dark:text-zinc-100">
                            {drawerStats.pids}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}

              {drawerTab === "exec" && (
                <div className="space-y-3">
                  <div className="flex gap-2">
                    <input
                      value={execCmd}
                      onChange={(e) => setExecCmd(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && runExec()}
                      placeholder="sh -c command..."
                      className="flex-1 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-900 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-100 focus:outline-none focus:border-emerald-500/50"
                    />
                    <button
                      disabled={drawerBusy}
                      onClick={runExec}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 font-sans font-medium disabled:opacity-50"
                    >
                      {drawerBusy ? "Running..." : "Run"}
                    </button>
                  </div>
                  <pre className="whitespace-pre-wrap break-all text-slate-800 bg-slate-50 border border-slate-200 dark:text-zinc-300 dark:bg-zinc-900/60 dark:border-zinc-800 p-3 rounded-lg min-h-48">
                    {drawerBusy
                      ? "Executing command..."
                      : execOut ||
                        "Enter a shell command to run inside the container."}
                  </pre>
                </div>
              )}

              {drawerTab === "inspect" && (
                <pre className="whitespace-pre-wrap break-all text-slate-800 bg-slate-50 border border-slate-200 dark:text-zinc-300 dark:bg-zinc-900/60 dark:border-zinc-800 p-3 rounded-lg">
                  {drawerBusy && !inspectText
                    ? "Loading inspect JSON..."
                    : inspectText}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
