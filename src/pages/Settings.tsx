import { useEffect, useState } from "react";
import {
  ArrowDownToLine,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  DownloadCloud,
  Power,
  RefreshCw,
  Save,
  Sparkles,
  Terminal,
  UploadCloud,
  Wrench,
} from "lucide-react";
import { api, formatBytes } from "../api";
import type {
  AppConfig,
  EnvironmentStatus,
  ProvisionProgress,
  ProxyStatus,
  UpdateInfo,
  WslConfigSettings,
  WslDistroInfo,
} from "../types";

interface SettingsProps {
  appConfig: AppConfig | null;
  proxyStatus: ProxyStatus | null;
  envStatus: EnvironmentStatus | null;
  provisionProgress: ProvisionProgress | null;
  updateInfo: UpdateInfo | null;
  checkingUpdate: boolean;
  appVersion: string;
  onEngineChanged: () => void;
  onOpenSetup: () => void;
  onOpenMigration: () => void;
  onCheckUpdates: () => void;
  onOpenUpdate: () => void;
}

export function Settings({
  appConfig,
  proxyStatus,
  envStatus,
  provisionProgress,
  updateInfo,
  checkingUpdate,
  appVersion,
  onEngineChanged,
  onOpenSetup,
  onOpenMigration,
  onCheckUpdates,
  onOpenUpdate,
}: SettingsProps) {
  const [distros, setDistros] = useState<WslDistroInfo[]>([]);
  const [wslCfg, setWslCfg] = useState<WslConfigSettings | null>(null);
  const [wslCfgPath, setWslCfgPath] = useState("");
  const [localAppCfg, setLocalAppCfg] = useState<AppConfig | null>(appConfig);
  const [launchAtStartup, setLaunchAtStartup] = useState(false);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [startupBusy, setStartupBusy] = useState(false);

  const [provisioning, setProvisioning] = useState(false);
  const [provisionStatus, setProvisionStatus] = useState<string | null>(null);
  const [provisionError, setProvisionError] = useState<string | null>(null);
  const [cliBusy, setCliBusy] = useState(false);
  const [pipeBusy, setPipeBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setLocalAppCfg(appConfig);
  }, [appConfig]);

  async function loadAll() {
    setSettingsLoading(true);
    try {
      const [dList, [wCfg, wPath], startup] = await Promise.all([
        api.listWslDistros(),
        api.getWslConfig(),
        api.getLaunchAtStartup(),
      ]);
      setDistros(dList);
      setWslCfg(wCfg);
      setWslCfgPath(wPath);
      setLaunchAtStartup(startup);
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setSettingsLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  const platform = envStatus?.platform ?? "windows";
  const isWindows = platform === "windows";
  const isMac = platform === "macos";
  const isLinux = platform === "linux";

  const hasAlpineVm = distros.some(
    (d) => d.name.toLowerCase() === "slimdock"
  );

  async function handleProvision(forceReinstall = false) {
    setProvisioning(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setProvisionError(null);
    setProvisionStatus(null);
    try {
      await api.provisionAlpineVm(forceReinstall);
      const okMsg =
        "slimdock Alpine Micro-VM provisioned and running with Sparse VHD!";
      setStatusMsg(okMsg);
      setProvisionStatus(okMsg);
      onEngineChanged();
    } catch (e) {
      const errStr = String(e);
      setErrorMsg(errStr);
      setProvisionError(errStr);
    } finally {
      await loadAll();
      setProvisioning(false);
    }
  }

  async function handleSelectDistro(name: string) {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const mode =
        name === "slimdock"
          ? { type: "ManagedAlpine" as const }
          : isMac
          ? { type: "ExternalSocket" as const, name }
          : { type: "WslDistro" as const, name };
      await api.switchEngine(mode);
      setStatusMsg(`Switched active engine to '${name}'`);
      onEngineChanged();
    } catch (e) {
      setErrorMsg(String(e));
    }
  }

  async function handleSaveSettings() {
    if (!localAppCfg || !wslCfg) return;
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const minAtLogin = localAppCfg.start_minimized_at_login ?? true;
      await Promise.all([
        api.saveAppConfig(localAppCfg),
        api.saveWslConfig(wslCfg),
        api.setLaunchAtStartup(launchAtStartup, minAtLogin),
      ]);
      setStatusMsg(
        "Settings saved. Note: .wslconfig changes take full effect after `wsl --shutdown`."
      );
      onEngineChanged();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStartup(nextLaunch: boolean) {
    setStartupBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const minAtLogin = localAppCfg?.start_minimized_at_login ?? true;
    try {
      await api.setLaunchAtStartup(nextLaunch, minAtLogin);
      setLaunchAtStartup(nextLaunch);
      setStatusMsg(
        nextLaunch
          ? "Added SlimDock to system startup."
          : "Removed SlimDock from system startup."
      );
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setStartupBusy(false);
    }
  }

  async function handleSaveStartupPrefs(patch: Partial<AppConfig>) {
    if (!localAppCfg) return;
    const nextCfg: AppConfig = { ...localAppCfg, ...patch };
    setLocalAppCfg(nextCfg);
    setStartupBusy(true);
    setErrorMsg(null);
    try {
      await api.saveAppConfig(nextCfg);
      if (
        patch.start_minimized_at_login !== undefined &&
        launchAtStartup
      ) {
        await api.setLaunchAtStartup(
          true,
          nextCfg.start_minimized_at_login ?? true
        );
      }
      onEngineChanged();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setStartupBusy(false);
    }
  }

  async function handleInstallOrUpdateCli() {
    setCliBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await api.installDockerCli(true);
      const warnText =
        res.warnings.length > 0 ? ` (${res.warnings.join("; ")})` : "";
      setStatusMsg(
        `Docker CLI installed at ${res.docker_exe_path}. Compose: ${
          res.compose_installed ? "OK" : "missing"
        }, Buildx: ${res.buildx_installed ? "OK" : "skipped"}${warnText}`
      );
      onEngineChanged();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setCliBusy(false);
    }
  }

  async function handleRetryDefaultPipe() {
    setPipeBusy(true);
    setErrorMsg(null);
    try {
      const pxy = await api.retryDefaultPipe();
      setStatusMsg(
        pxy.default_pipe_listening
          ? "Default docker_engine Named Pipe is now LISTENING!"
          : pxy.default_pipe_note ?? "Default docker_engine pipe still unavailable."
      );
      onEngineChanged();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setPipeBusy(false);
    }
  }

  function copySnippet(text: string) {
    navigator.clipboard.writeText(text);
    setCopiedCmd(text);
    setTimeout(() => setCopiedCmd(null), 1500);
  }

  const psSnippet = `$env:DOCKER_HOST="npipe:////./pipe/slimdock_engine"`;
  const cmdSnippet = `set DOCKER_HOST=npipe:////./pipe/slimdock_engine`;
  const macContextSnippet = `docker context use slimdock`;
  const macHostSnippet = `export DOCKER_HOST="unix://$HOME/.slimdock/docker.sock"`;
  const linuxHostSnippet = `export DOCKER_HOST="unix:///var/run/docker.sock"`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
          {isMac
            ? "Engine & Apple VZ Micro-VM Settings"
            : isLinux
            ? "Engine & Native Linux Settings"
            : "Engine & WSL2 Micro-VM Settings"}
        </h1>
        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
          {isMac
            ? "Provision the Lima Apple VZ Micro-VM, switch runtimes, or configure RAM & CPU"
            : isLinux
            ? "Manage native Docker Engine hygiene, auto-sleep & socket settings"
            : "Provision the ultra-light Alpine Micro-VM, switch distros, or cap WSL2 RAM & CPU"}
        </p>
      </div>

      {statusMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200 px-3 py-2 text-xs">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 px-3 py-2 text-xs">
          {errorMsg}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:shadow-none p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {isWindows
                  ? "Environment & Windows CLI Readiness"
                  : "Environment & CLI Readiness"}
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {isMac
                  ? "Auto-bootstrap Lima (Apple VZ), `slimdock` VM, and macOS Docker CLI + Context."
                  : isLinux
                  ? "Auto-bootstrap Native Docker Engine, Compose, and anti-bloat `/etc/docker/daemon.json`."
                  : "Auto-bootstrap WSL2, `.wslconfig`, Alpine Micro-VM, and standalone `docker.exe` + `compose` + `buildx`."}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              disabled={cliBusy}
              onClick={handleInstallOrUpdateCli}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-200 disabled:opacity-50"
            >
              <DownloadCloud className="w-3.5 h-3.5" />
              {cliBusy ? "Installing CLI..." : "Install / Update Docker CLI"}
            </button>
            <button
              onClick={onOpenSetup}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Auto-Setup / Repair Wizard
            </button>
          </div>
        </div>

        {settingsLoading && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 animate-pulse">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={`st-sk-${i}`}
                className="h-8 rounded-lg bg-slate-100 dark:bg-zinc-800/80"
              />
            ))}
          </div>
        )}

        {envStatus && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px] font-mono">
            {(() => {
              const engineReady =
                envStatus.has_managed_vm ||
                envStatus.existing_docker_distros.length > 0;
              const cliOptional = engineReady;
              return [
                {
                  label: isMac ? "Lima VZ" : isLinux ? "Linux" : "WSL2",
                  ok: envStatus.wsl2_ready,
                  optional: false,
                },
                {
                  label: isMac
                    ? "VM Sizing"
                    : isLinux
                    ? "daemon.json"
                    : ".wslconfig",
                  ok: envStatus.wslconfig_optimized,
                  optional: false,
                },
                {
                  label: isLinux ? "dockerd" : "Engine VM",
                  ok: engineReady,
                  optional: false,
                },
                {
                  label: isWindows ? "docker.exe" : "docker CLI",
                  ok: envStatus.docker_cli_installed,
                  optional: cliOptional,
                },
                {
                  label: "compose",
                  ok: envStatus.docker_compose_installed,
                  optional: cliOptional,
                },
                {
                  label: isWindows ? "User PATH" : "buildx",
                  ok: isWindows
                    ? envStatus.slimdock_bin_in_path ||
                      (envStatus.docker_cli_installed &&
                        !(envStatus.docker_cli_path ?? "")
                          .toLowerCase()
                          .includes("slimdock"))
                    : envStatus.docker_buildx_installed,
                  optional: cliOptional,
                },
              ];
            })().map((item) => (
              <div
                key={item.label}
                title={
                  !item.ok && item.optional
                    ? "Optional when managing containers via SlimDock UI or WSL/container terminal"
                    : undefined
                }
                className={`rounded-lg border px-2.5 py-1.5 flex items-center justify-between ${
                  item.ok
                    ? "border-emerald-200 bg-emerald-50/60 text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300"
                    : item.optional
                    ? "border-slate-200 bg-slate-50 text-slate-500 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-400"
                    : "border-amber-200 bg-amber-50/70 text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300"
                }`}
              >
                <span>{item.label}</span>
                {item.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : item.optional ? (
                  <span>Optional</span>
                ) : (
                  <span>MISSING</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:shadow-none p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Power className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                Startup &amp; System Tray
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {isMac
                  ? "Configure macOS LaunchAgent login startup & tray behavior (applies immediately)."
                  : isLinux
                  ? "Configure Linux XDG autostart & tray behavior (applies immediately)."
                  : "Configure Windows startup registry entry & tray behavior (applies immediately)."}
              </p>
            </div>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[11px] font-mono border ${
              launchAtStartup
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                : "border-slate-200 bg-slate-50 text-slate-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
            }`}
          >
            {launchAtStartup ? "Startup Enabled" : "Startup Disabled"}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-1">
          <label className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-950/50 px-3 py-2.5 flex items-center gap-2.5 cursor-pointer text-slate-800 dark:text-zinc-200">
            <input
              type="checkbox"
              disabled={startupBusy}
              checked={launchAtStartup}
              onChange={(e) => handleToggleStartup(e.target.checked)}
              className="accent-emerald-600 dark:accent-emerald-500"
            />
            <div>
              <div className="font-medium">Launch SlimDock at system login</div>
              <div className="text-[11px] text-slate-500 dark:text-zinc-500">
                {isMac
                  ? "Writes ~/Library/LaunchAgents/com.slimdock.desktop.plist"
                  : isLinux
                  ? "Writes ~/.config/autostart/slimdock.desktop"
                  : "Writes HKCU\\...\\CurrentVersion\\Run\\SlimDock"}
              </div>
            </div>
          </label>

          <label className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-950/50 px-3 py-2.5 flex items-center gap-2.5 cursor-pointer text-slate-800 dark:text-zinc-200">
            <input
              type="checkbox"
              disabled={startupBusy || !localAppCfg}
              checked={localAppCfg?.start_minimized_at_login ?? true}
              onChange={(e) =>
                handleSaveStartupPrefs({
                  start_minimized_at_login: e.target.checked,
                })
              }
              className="accent-emerald-600 dark:accent-emerald-500"
            />
            <div>
              <div className="font-medium">
                Start minimized to System Tray (--minimized)
              </div>
              <div className="text-[11px] text-slate-500 dark:text-zinc-500">
                Keep UI hidden in tray when launched automatically at boot
              </div>
            </div>
          </label>

          <label className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-950/50 px-3 py-2.5 flex items-center gap-2.5 cursor-pointer text-slate-800 dark:text-zinc-200">
            <input
              type="checkbox"
              disabled={startupBusy || !localAppCfg}
              checked={localAppCfg?.minimize_to_tray ?? true}
              onChange={(e) =>
                handleSaveStartupPrefs({
                  minimize_to_tray: e.target.checked,
                })
              }
              className="accent-emerald-600 dark:accent-emerald-500"
            />
            <div>
              <div className="font-medium">
                Minimize window to System Tray on close
              </div>
              <div className="text-[11px] text-slate-500 dark:text-zinc-500">
                Keep Wake-on-Connect proxy &amp; Auto-Sleep watchdog alive
              </div>
            </div>
          </label>

          <label className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-zinc-800 dark:bg-zinc-950/50 px-3 py-2.5 flex items-center gap-2.5 cursor-pointer text-slate-800 dark:text-zinc-200">
            <input
              type="checkbox"
              disabled={startupBusy || !localAppCfg}
              checked={localAppCfg?.auto_start_engine_on_launch ?? false}
              onChange={(e) =>
                handleSaveStartupPrefs({
                  auto_start_engine_on_launch: e.target.checked,
                })
              }
              className="accent-emerald-600 dark:accent-emerald-500"
            />
            <div>
              <div className="font-medium">
                Auto-start Docker Engine when SlimDock launches
              </div>
              <div className="text-[11px] text-slate-500 dark:text-zinc-500">
                Off by default (0% CPU via Wake-on-Connect proxy)
              </div>
            </div>
          </label>
        </div>
      </div>

      {!isLinux && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:shadow-none p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {isMac
                  ? "Dedicated `slimdock` Apple VZ Micro-VM (Lima)"
                  : "Dedicated `slimdock` Alpine Micro-VM"}
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                {isMac
                  ? "Apple Virtualization.framework + virtiofs + containerd-snapshotter + APFS Sparse + Auto-Sleep (0% CPU)."
                  : "Alpine Linux (~45 MB) + pure `dockerd` + `containerd-snapshotter` + Sparse VHD + Auto-Sleep (0% CPU)."}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {hasAlpineVm ? (
                <>
                  <button
                    disabled={provisioning}
                    onClick={() => handleSelectDistro("slimdock")}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 dark:border-emerald-500/30 dark:text-emerald-300"
                  >
                    Use slimdock VM
                  </button>
                  <button
                    disabled={provisioning}
                    onClick={() => handleProvision(true)}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300"
                  >
                    Reinstall VM
                  </button>
                </>
              ) : (
                <button
                  disabled={provisioning}
                  onClick={() => handleProvision(false)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 disabled:opacity-50"
                >
                  <DownloadCloud className="w-4 h-4" />
                  {provisioning
                    ? "Provisioning Micro-VM..."
                    : isMac
                    ? "1-Click Install Apple VZ Micro-VM"
                    : "1-Click Install Alpine Micro-VM"}
                </button>
              )}
            </div>
          </div>

          {provisioning && provisionProgress && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-mono text-sky-700 dark:text-cyan-300">
                <span>
                  Step {provisionProgress.step}/{provisionProgress.total}:{" "}
                  {provisionProgress.message}
                </span>
                <span>{provisionProgress.percent}%</span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${provisionProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {provisionStatus && !provisioning && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200 px-3 py-2 text-xs">
              {provisionStatus}
            </div>
          )}
          {provisionError && !provisioning && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 px-3 py-2 text-xs whitespace-pre-wrap break-words">
              {provisionError}
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 dark:border-zinc-800/80">
            <div className="text-xs font-medium text-slate-700 dark:text-zinc-300 mb-2">
              {isMac
                ? "Detected macOS Container Runtimes"
                : "Detected WSL2 Distributions"}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {distros.map((d) => {
                const isSelected =
                  (localAppCfg?.engine_mode.type === "ManagedAlpine" &&
                    d.name.toLowerCase() === "slimdock") ||
                  (localAppCfg?.engine_mode.type === "WslDistro" &&
                    localAppCfg.engine_mode.name === d.name) ||
                  (localAppCfg?.engine_mode.type === "ExternalSocket" &&
                    localAppCfg.engine_mode.name === d.name);

                return (
                  <div
                    key={d.name}
                    className={`rounded-lg border p-3 flex items-center justify-between gap-2 ${
                      isSelected
                        ? "border-emerald-300 bg-emerald-50/60 dark:border-emerald-500/40 dark:bg-emerald-500/5"
                        : "border-slate-200 bg-slate-50 dark:border-zinc-800 dark:bg-zinc-950/60"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-medium text-slate-900 dark:text-zinc-100">
                        <span className="truncate">{d.name}</span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 dark:bg-zinc-800 dark:text-zinc-400 shrink-0">
                          {isWindows
                            ? `WSL${d.wsl_version} · ${d.state}`
                            : d.state}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-zinc-500 mt-1">
                        {isMac ? "APFS Disk: " : "VHDX: "}
                        {d.vhdx_size_bytes
                          ? formatBytes(d.vhdx_size_bytes)
                          : "—"}
                        {d.is_sparse !== null
                          ? ` · ${d.is_sparse ? "Sparse" : "Non-Sparse"}`
                          : ""}
                      </div>
                    </div>
                    <button
                      disabled={!d.has_docker || isSelected}
                      onClick={() => handleSelectDistro(d.name)}
                      className={`px-2.5 py-1 rounded text-xs font-medium shrink-0 ${
                        isSelected
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                          : d.has_docker
                          ? "bg-slate-200 hover:bg-slate-300 text-slate-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-200"
                          : "bg-slate-100 text-slate-400 dark:bg-zinc-900 dark:text-zinc-600 cursor-not-allowed"
                      }`}
                    >
                      {isSelected
                        ? "Active"
                        : d.has_docker
                        ? "Attach"
                        : "No Docker"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:shadow-none p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-sky-600 dark:text-cyan-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
              {isWindows
                ? "Global WSL2 Resource Caps (`.wslconfig`)"
                : isMac
                ? "Apple VZ VM Sizing & App Preferences"
                : "Native Engine & App Preferences"}
            </h2>
          </div>
          {isWindows && (
            <div className="text-[11px] font-mono text-slate-500 dark:text-zinc-500 truncate">
              {wslCfgPath}
            </div>
          )}

          {wslCfg && localAppCfg && (
            <div className="space-y-3 text-xs">
              {isWindows && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1 block">
                      <span className="text-slate-600 dark:text-zinc-400">
                        Max RAM (`memory`)
                      </span>
                      <input
                        value={wslCfg.memory}
                        onChange={(e) =>
                          setWslCfg({ ...wslCfg, memory: e.target.value })
                        }
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-slate-900 dark:bg-zinc-950 dark:border-zinc-800 dark:text-zinc-200"
                      />
                    </label>
                    <label className="space-y-1 block">
                      <span className="text-slate-600 dark:text-zinc-400">
                        CPU Cores (`processors`)
                      </span>
                      <input
                        type="number"
                        min={1}
                        placeholder="Auto"
                        value={wslCfg.processors ?? ""}
                        onChange={(e) =>
                          setWslCfg({
                            ...wslCfg,
                            processors: e.target.value
                              ? Number(e.target.value)
                              : null,
                          })
                        }
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-slate-900 dark:bg-zinc-950 dark:border-zinc-800 dark:text-zinc-200"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1 block">
                      <span className="text-slate-600 dark:text-zinc-400">
                        Swap (`swap`)
                      </span>
                      <input
                        value={wslCfg.swap}
                        onChange={(e) =>
                          setWslCfg({ ...wslCfg, swap: e.target.value })
                        }
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-slate-900 dark:bg-zinc-950 dark:border-zinc-800 dark:text-zinc-200"
                      />
                    </label>
                    <label className="space-y-1 block">
                      <span className="text-slate-600 dark:text-zinc-400">
                        Auto-Sleep (minutes, 0=off)
                      </span>
                      <input
                        type="number"
                        min={0}
                        value={localAppCfg.auto_sleep_minutes}
                        onChange={(e) =>
                          setLocalAppCfg({
                            ...localAppCfg,
                            auto_sleep_minutes: Number(e.target.value) || 0,
                          })
                        }
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-slate-900 dark:bg-zinc-950 dark:border-zinc-800 dark:text-zinc-200"
                      />
                    </label>
                  </div>

                  <label className="flex items-center gap-2 text-slate-700 dark:text-zinc-300 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={wslCfg.sparse_vhd}
                      onChange={(e) =>
                        setWslCfg({ ...wslCfg, sparse_vhd: e.target.checked })
                      }
                      className="accent-emerald-600 dark:accent-emerald-500"
                    />
                    Enable `sparseVhd=true` in `[experimental]`
                  </label>
                </>
              )}

              {isMac && (
                <div className="grid grid-cols-3 gap-3">
                  <label className="space-y-1 block">
                    <span className="text-slate-600 dark:text-zinc-400">
                      VM RAM (GB)
                    </span>
                    <input
                      type="number"
                      min={2}
                      placeholder="Auto"
                      value={localAppCfg.vm_memory_gb ?? ""}
                      onChange={(e) =>
                        setLocalAppCfg({
                          ...localAppCfg,
                          vm_memory_gb: e.target.value
                            ? Number(e.target.value)
                            : null,
                        })
                      }
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-slate-900 dark:bg-zinc-950 dark:border-zinc-800 dark:text-zinc-200"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-slate-600 dark:text-zinc-400">
                      vCPU Cores
                    </span>
                    <input
                      type="number"
                      min={1}
                      placeholder="Auto"
                      value={localAppCfg.vm_cpus ?? ""}
                      onChange={(e) =>
                        setLocalAppCfg({
                          ...localAppCfg,
                          vm_cpus: e.target.value
                            ? Number(e.target.value)
                            : null,
                        })
                      }
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-slate-900 dark:bg-zinc-950 dark:border-zinc-800 dark:text-zinc-200"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-slate-600 dark:text-zinc-400">
                      Auto-Sleep (min)
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={localAppCfg.auto_sleep_minutes}
                      onChange={(e) =>
                        setLocalAppCfg({
                          ...localAppCfg,
                          auto_sleep_minutes: Number(e.target.value) || 0,
                        })
                      }
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-slate-900 dark:bg-zinc-950 dark:border-zinc-800 dark:text-zinc-200"
                    />
                  </label>
                </div>
              )}

              {isLinux && (
                <label className="space-y-1 block">
                  <span className="text-slate-600 dark:text-zinc-400">
                    Auto-Sleep `docker.service` (minutes, 0=off)
                  </span>
                  <input
                    type="number"
                    min={0}
                    value={localAppCfg.auto_sleep_minutes}
                    onChange={(e) =>
                      setLocalAppCfg({
                        ...localAppCfg,
                        auto_sleep_minutes: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-slate-900 dark:bg-zinc-950 dark:border-zinc-800 dark:text-zinc-200"
                  />
                </label>
              )}

              {isWindows && (
                <label className="flex items-center gap-2 text-slate-700 dark:text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={localAppCfg.bind_default_docker_pipe}
                    onChange={(e) =>
                      setLocalAppCfg({
                        ...localAppCfg,
                        bind_default_docker_pipe: e.target.checked,
                      })
                    }
                    className="accent-emerald-600 dark:accent-emerald-500"
                  />
                  Bind default `\\.\pipe\docker_engine` Named Pipe
                </label>
              )}

              <button
                disabled={saving}
                onClick={handleSaveSettings}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? "Saving..." : "Save Configuration"}
              </button>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:shadow-none p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
              {isWindows
                ? "CLI & Named Pipe Integration"
                : "CLI & Unix Socket Integration"}
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            {isMac
              ? "Point macOS Docker CLI or Testcontainers to SlimDock with zero Docker Desktop installed:"
              : isLinux
              ? "Connect Linux Docker CLI directly to the native Docker daemon socket:"
              : "Point Windows Docker CLI (`docker.exe`) or Testcontainers to SlimDock with zero Docker Desktop installed:"}
          </p>

          <div className="space-y-2 text-xs font-mono">
            {(isWindows
              ? [psSnippet, cmdSnippet]
              : isMac
              ? [macContextSnippet, macHostSnippet]
              : [linuxHostSnippet]
            ).map((snippet) => (
              <div
                key={snippet}
                className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 p-2.5 flex items-center justify-between gap-2"
              >
                <span className="text-slate-700 dark:text-zinc-300 truncate">
                  {snippet}
                </span>
                <button
                  onClick={() => copySnippet(snippet)}
                  className="p-1 rounded hover:bg-slate-200 text-slate-500 dark:hover:bg-zinc-800 dark:text-zinc-400 shrink-0"
                  title="Copy command"
                >
                  {copiedCmd === snippet ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            ))}
          </div>

          {proxyStatus && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-zinc-500 pt-1">
              <span>
                Active proxy clients:{" "}
                <span className="font-mono text-slate-700 dark:text-zinc-300">
                  {proxyStatus.active_connections}
                </span>
              </span>
              {isWindows &&
                !proxyStatus.default_pipe_listening &&
                localAppCfg?.bind_default_docker_pipe && (
                  <button
                    disabled={pipeBusy}
                    onClick={handleRetryDefaultPipe}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300 disabled:opacity-40"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${pipeBusy ? "animate-spin" : ""}`}
                    />
                    Retry `docker_engine` Pipe
                  </button>
                )}
            </div>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:shadow-none p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
            <UploadCloud className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
              Migrate Data from Docker Desktop / Other Runtime
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Copy Volumes and Images from Docker Desktop, Colima, OrbStack, or
              an external daemon into SlimDock before uninstalling Docker Desktop.
            </p>
          </div>
        </div>
        <button
          onClick={onOpenMigration}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 shrink-0"
        >
          <UploadCloud className="w-3.5 h-3.5" />
          Open Migration Wizard
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:shadow-none p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-600 dark:text-cyan-400 shrink-0">
            <ArrowDownToLine className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
              Application Updates (v{appVersion})
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {updateInfo?.has_update
                ? `New version ${updateInfo.latest_tag} is available on GitHub Releases.`
                : updateInfo
                ? `You are up to date (${updateInfo.latest_tag}).`
                : "Check GitHub Releases and download/install updates inside SlimDock."}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            disabled={checkingUpdate}
            onClick={onCheckUpdates}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300 disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${checkingUpdate ? "animate-spin" : ""}`}
            />
            {checkingUpdate ? "Checking..." : "Check for Updates"}
          </button>
          {updateInfo?.has_update && (
            <button
              onClick={onOpenUpdate}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              Update to {updateInfo.latest_tag}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
