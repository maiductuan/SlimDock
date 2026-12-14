import {
  Activity,
  ArrowDownToLine,
  Box,
  Database,
  HardDrive,
  Layers,
  Moon,
  Network,
  Play,
  Settings,
  Sun,
} from "lucide-react";
import type { ThemeMode } from "../App";
import type { NavTab, OverviewInfo, UpdateInfo } from "../types";

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  overview: OverviewInfo | null;
  busyEngine: boolean;
  onStartEngine: () => void;
  onSleepEngine: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  updateInfo: UpdateInfo | null;
  onOpenUpdate: () => void;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  overview,
  busyEngine,
  onStartEngine,
  onSleepEngine,
  theme,
  onToggleTheme,
  updateInfo,
  onOpenUpdate,
}: SidebarProps) {
  const stateTag = overview?.engine_state.state ?? "Stopped";
  const isRunning = stateTag === "Running";
  const isSleeping = stateTag === "Sleeping";

  const statusColor =
    stateTag === "Running"
      ? "bg-emerald-500 dark:bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.5)] dark:shadow-[0_0_8px_rgba(52,211,153,0.7)]"
      : stateTag === "Sleeping"
      ? "bg-sky-500 dark:bg-cyan-400"
      : stateTag === "Starting" || stateTag === "Provisioning"
      ? "bg-amber-500 dark:bg-amber-400 animate-pulse"
      : stateTag === "Error"
      ? "bg-rose-500"
      : "bg-slate-400 dark:bg-zinc-500";

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: typeof Activity;
    badge?: number;
  }> = [
    { id: "dashboard", label: "Dashboard", icon: Activity },
    {
      id: "containers",
      label: "Containers",
      icon: Box,
      badge: overview?.running_containers,
    },
    {
      id: "images",
      label: "Images",
      icon: Layers,
      badge: overview?.images_count,
    },
    {
      id: "volumes",
      label: "Volumes",
      icon: Database,
      badge: overview?.volumes_count,
    },
    {
      id: "networks",
      label: "Networks",
      icon: Network,
      badge: overview?.networks_count,
    },
    { id: "disk", label: "Disk Optimizer", icon: HardDrive },
    { id: "settings", label: "Engine & VM", icon: Settings },
  ];

  return (
    <aside className="w-60 h-full shrink-0 border-r border-slate-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-950/90 flex flex-col select-none">
      <div className="shrink-0 px-4 py-4 border-b border-slate-200 dark:border-zinc-800/80 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/logo.png"
            alt="SlimDock"
            className="w-8 h-8 rounded-lg shadow-sm shrink-0 object-contain"
          />
          <div className="min-w-0">
            <div className="text-sm font-semibold tracking-tight text-slate-900 dark:text-zinc-100 truncate">
              SlimDock
            </div>
            <div className="text-[11px] text-slate-500 dark:text-zinc-500 font-mono truncate">
              {overview
                ? `v${overview.app_version} · ${overview.platform_label}`
                : "Connecting..."}
            </div>
          </div>
        </div>

        <button
          onClick={onToggleTheme}
          title={
            theme === "light" ? "Switch to dark theme" : "Switch to light theme"
          }
          className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-400 transition-colors shrink-0"
        >
          {theme === "light" ? (
            <Moon className="w-3.5 h-3.5" />
          ) : (
            <Sun className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto min-h-0 p-3">
        <div className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/60 p-2.5 mb-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full ${statusColor}`} />
              <span className="text-xs font-medium text-slate-800 dark:text-zinc-200">
                {stateTag}
              </span>
            </div>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-zinc-800 text-slate-700 dark:text-zinc-400">
              {overview?.active_distro ?? "—"}
            </span>
          </div>
          {overview?.docker_version && (
            <div className="mt-1.5 text-[11px] font-mono text-slate-500 dark:text-zinc-500 truncate">
              Docker {overview.docker_version} ·{" "}
              {overview.storage_driver ?? "overlay"}
            </div>
          )}
        </div>

        <nav className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                  active
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/12 dark:text-emerald-300 dark:border-emerald-500/25"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-zinc-400 dark:hover:text-zinc-200 dark:hover:bg-zinc-900/70 border border-transparent"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4" />
                  {item.label}
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`font-mono text-[11px] px-1.5 py-0.5 rounded ${
                      active
                        ? "bg-emerald-100 text-emerald-800 dark:bg-zinc-800/80 dark:text-emerald-300"
                        : "bg-slate-100 text-slate-600 dark:bg-zinc-800/80 dark:text-zinc-300"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="shrink-0 p-3 border-t border-slate-200 dark:border-zinc-800/80 space-y-2">
        {updateInfo?.has_update && (
          <button
            onClick={onOpenUpdate}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/12 dark:hover:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30 transition-colors"
          >
            <ArrowDownToLine className="w-3.5 h-3.5" />
            Update {updateInfo.latest_tag}
          </button>
        )}
        {isRunning ? (
          <button
            disabled={busyEngine}
            onClick={onSleepEngine}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-sky-700 border border-slate-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:text-cyan-300 dark:border-zinc-800 transition-colors disabled:opacity-50"
          >
            <Moon className="w-3.5 h-3.5" />
            {busyEngine ? "Working..." : "Sleep Engine (0% CPU)"}
          </button>
        ) : (
          <button
            disabled={busyEngine || stateTag === "Starting" || stateTag === "Provisioning"}
            onClick={onStartEngine}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 transition-colors disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            {busyEngine
              ? "Waking..."
              : stateTag === "Starting" || stateTag === "Provisioning"
              ? "Starting..."
              : isSleeping
              ? "Wake Engine"
              : "Start Engine"}
          </button>
        )}
      </div>
    </aside>
  );
}
