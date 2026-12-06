import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  DownloadCloud,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Terminal,
  X,
} from "lucide-react";
import { api } from "../api";
import type {
  EnvironmentStatus,
  ProvisionProgress,
  SetupProgress,
} from "../types";

interface SetupWizardProps {
  envStatus: EnvironmentStatus;
  setupProgress: SetupProgress | null;
  provisionProgress: ProvisionProgress | null;
  onRefreshEnv: () => Promise<EnvironmentStatus | null>;
  onCompleted: () => void;
  onClose: () => void;
}

export function SetupWizard({
  envStatus,
  setupProgress,
  provisionProgress,
  onRefreshEnv,
  onCompleted,
  onClose,
}: SetupWizardProps) {
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const activeProgress = provisionProgress
    ? {
        label: `Micro-VM Step ${provisionProgress.step}/${provisionProgress.total}: ${provisionProgress.message}`,
        percent: provisionProgress.percent,
      }
    : setupProgress
    ? {
        label: `${setupProgress.message}`,
        percent: setupProgress.percent,
      }
    : null;

  async function handleRecheck() {
    setChecking(true);
    setErrorMessage(null);
    try {
      await onRefreshEnv();
    } catch (e) {
      setErrorMessage(String(e));
    } finally {
      setChecking(false);
    }
  }

  async function handleInstallWsl2() {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const outcome = await api.installWsl2();
      setStatusMessage(outcome.message);
      if (outcome.wsl2_ready) {
        const nextEnv = await api.autoSetupEnvironment(true, true, false);
        await onRefreshEnv();
        if (nextEnv.recommended_action === "Ready") {
          setStatusMessage(
            "WSL2, Alpine Micro-VM, and Windows Docker CLI are all ready!"
          );
          onCompleted();
        }
      } else {
        await onRefreshEnv();
      }
    } catch (e) {
      setErrorMessage(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleProvisionAll(installVm: boolean, installCli: boolean) {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const nextEnv = await api.autoSetupEnvironment(installVm, installCli, false);
      await onRefreshEnv();
      setStatusMessage(
        nextEnv.recommended_action === "Ready"
          ? "Environment setup completed! Docker Engine & CLI are ready."
          : "Setup step finished. Review remaining items below."
      );
      onCompleted();
    } catch (e) {
      setErrorMessage(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleAttachExistingAndInstallCli(distro: string) {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await api.switchEngine({ type: "WslDistro", name: distro });
      await api.autoSetupEnvironment(false, true, false);
      await onRefreshEnv();
      setStatusMessage(
        `Attached to '${distro}' and installed Windows Docker CLI!`
      );
      onCompleted();
    } catch (e) {
      setErrorMessage(String(e));
    } finally {
      setBusy(false);
    }
  }

  const platform = envStatus.platform ?? "windows";
  const isMac = platform === "macos";
  const isLinux = platform === "linux";

  const cliReady =
    envStatus.docker_cli_installed && envStatus.docker_compose_installed;
  const engineReady =
    envStatus.has_managed_vm || envStatus.existing_docker_distros.length > 0;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-950 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                SlimDock Zero-to-Docker Auto-Setup
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {isMac
                  ? "Automatically sets up Lima (Apple VZ), Docker Engine VM, CLI & Context"
                  : isLinux
                  ? "Automatically installs Native Docker Engine & anti-bloat /etc/docker/daemon.json"
                  : "Automatically installs WSL2, anti-bloat `.wslconfig`, Alpine Micro-VM & Windows Docker CLI"}
              </p>
            </div>
          </div>
          <button
            disabled={busy}
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 dark:hover:bg-zinc-900 dark:text-zinc-400 disabled:opacity-40"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {statusMessage && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200 px-3.5 py-2.5 text-xs">
              {statusMessage}
            </div>
          )}

          {errorMessage && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 px-3.5 py-2.5 text-xs whitespace-pre-wrap">
              {errorMessage}
            </div>
          )}

          {envStatus.recommended_action === "RebootRequired" && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10 p-4 flex items-start gap-3">
              <RotateCcw className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <div className="font-semibold text-amber-900 dark:text-amber-200">
                  Windows Reboot Required
                </div>
                <p className="text-amber-800 dark:text-amber-300/90">
                  WSL2 / Virtual Machine Platform features were enabled, but
                  Windows requires a restart before Linux Micro-VMs can boot.
                  Reboot your PC and reopen SlimDock to resume automatically.
                </p>
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            <CheckRow
              icon={<Cpu className="w-4 h-4" />}
              title={
                isMac
                  ? "1. Apple Virtualization.framework (Lima)"
                  : isLinux
                  ? "1. Native Linux Kernel (Zero-VM)"
                  : "1. Windows Subsystem for Linux (WSL2)"
              }
              ok={envStatus.wsl2_ready}
              warn={envStatus.needs_reboot}
              detail={
                envStatus.wsl2_ready
                  ? envStatus.wsl_version_info ?? "Runtime ready"
                  : isMac
                  ? envStatus.wsl_installed
                    ? "Lima (`limactl`) not installed yet (will install via Homebrew)"
                    : "Homebrew (`brew`) & Lima (`limactl`) required"
                  : envStatus.needs_reboot
                  ? "Enabled — reboot Windows to activate"
                  : envStatus.wsl_installed
                  ? "WSL2 kernel or Virtual Machine Platform disabled"
                  : "Not installed yet (will auto-install via UAC)"
              }
            />

            <CheckRow
              icon={<ShieldAlert className="w-4 h-4" />}
              title={
                isMac
                  ? "2. Anti-Bloat VM Sizing (25% RAM Cap & APFS Sparse)"
                  : isLinux
                  ? "2. Anti-Bloat /etc/docker/daemon.json Hygiene"
                  : "2. Anti-Bloat .wslconfig (RAM Cap & Sparse VHD)"
              }
              ok={envStatus.wslconfig_optimized}
              detail={
                isMac
                  ? `Targets ${envStatus.recommended_ram_gb} GB cap (25% of ${envStatus.host_ram_gb} GB host RAM) + APFS sparse disk`
                  : isLinux
                  ? envStatus.wslconfig_optimized
                    ? "Configured (10m × 3 log rotation + BuildKit GC)"
                    : "Will configure 10m × 3 log rotation & 2GB BuildKit GC in /etc/docker/daemon.json"
                  : envStatus.wslconfig_optimized
                  ? `Optimized (Sparse VHD + gradual reclaim · Host ${envStatus.host_ram_gb} GB)`
                  : `Will configure ${envStatus.recommended_ram_gb} GB cap (25% of ${envStatus.host_ram_gb} GB host RAM) + Sparse VHD`
              }
            />

            <CheckRow
              icon={<DownloadCloud className="w-4 h-4" />}
              title={
                isMac
                  ? "3. Docker Engine (Apple VZ Micro-VM)"
                  : isLinux
                  ? "3. Native Docker Engine (dockerd & socket)"
                  : "3. Docker Engine (Alpine Micro-VM)"
              }
              ok={engineReady}
              detail={
                isMac
                  ? envStatus.has_managed_vm
                    ? "Dedicated 'slimdock' Apple VZ VM installed"
                    : envStatus.existing_docker_distros.length > 0
                    ? `Detected existing Docker runtime: ${envStatus.existing_docker_distros.join(", ")}`
                    : "Will provision lightweight Lima Apple VZ VM with Docker + fstrim"
                  : isLinux
                  ? envStatus.has_managed_vm
                    ? "Docker Engine (`dockerd`) installed"
                    : "Will install Docker Engine + Compose + Buildx via pkexec"
                  : envStatus.has_managed_vm
                  ? "Dedicated 'slimdock' Alpine Micro-VM installed"
                  : envStatus.existing_docker_distros.length > 0
                  ? `Found existing Docker in WSL2: ${envStatus.existing_docker_distros.join(", ")}`
                  : "Will download ~3.5 MB Alpine rootfs & install Docker Engine + Compose + fstrim"
              }
            />

            <CheckRow
              icon={<Terminal className="w-4 h-4" />}
              title={
                isMac
                  ? "4. macOS Docker CLI, Compose & Context"
                  : isLinux
                  ? "4. Linux Docker CLI & Compose v2"
                  : "4. Windows Docker CLI, Compose & PATH"
              }
              ok={cliReady}
              detail={
                cliReady
                  ? `${envStatus.docker_cli_path ?? "docker"} · Compose ${
                      envStatus.docker_compose_installed ? "OK" : "missing"
                    } · Buildx ${
                      envStatus.docker_buildx_installed ? "OK" : "optional"
                    }`
                  : isMac
                  ? "Will install docker, docker-compose & docker-buildx via Homebrew"
                  : isLinux
                  ? "Will install docker-compose-v2 & docker-buildx-plugin"
                  : "Will install official docker.exe, docker-compose.exe & docker-buildx.exe to User PATH"
              }
            />
          </div>

          {busy && activeProgress && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900/60 p-3.5 space-y-2">
              <div className="flex justify-between text-xs font-mono text-emerald-700 dark:text-emerald-300">
                <span className="truncate pr-2">{activeProgress.label}</span>
                <span className="shrink-0">{activeProgress.percent}%</span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${activeProgress.percent}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/40 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              disabled={busy || checking}
              onClick={handleRecheck}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300 disabled:opacity-40"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`}
              />
              Re-Check
            </button>
            <button
              disabled={busy}
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200 disabled:opacity-40"
            >
              {envStatus.recommended_action === "Ready" ? "Close" : "Skip for now"}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {envStatus.recommended_action === "InstallWsl2" && (
              <button
                disabled={busy}
                onClick={handleInstallWsl2}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 disabled:opacity-50"
              >
                <DownloadCloud className="w-4 h-4" />
                {busy
                  ? isMac
                    ? "Installing Lima..."
                    : "Installing WSL2..."
                  : isMac
                  ? "Auto-Install Lima & CLI (Homebrew)"
                  : "Auto-Install WSL2 (Admin UAC)"}
              </button>
            )}

            {envStatus.recommended_action === "RebootRequired" && (
              <button
                disabled={busy || checking}
                onClick={handleRecheck}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-50"
              >
                <RotateCcw className="w-4 h-4" />
                I Have Rebooted — Re-Check
              </button>
            )}

            {envStatus.recommended_action === "ProvisionAll" && (
              <>
                {platform === "windows" &&
                  envStatus.existing_docker_distros.length > 0 && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        handleAttachExistingAndInstallCli(
                          envStatus.existing_docker_distros[0]
                        )
                      }
                      className="px-3 py-2 rounded-lg text-xs font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-200 disabled:opacity-50"
                    >
                      Attach to {envStatus.existing_docker_distros[0]} + Install CLI
                    </button>
                  )}
                <button
                  disabled={busy}
                  onClick={() => handleProvisionAll(true, !cliReady)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 disabled:opacity-50"
                >
                  <Sparkles className="w-4 h-4" />
                  {busy
                    ? "Setting Up..."
                    : isLinux
                    ? "1-Click Setup & Optimize Docker (pkexec)"
                    : "1-Click Auto-Setup Everything"}
                </button>
              </>
            )}

            {envStatus.recommended_action === "InstallCliOnly" && (
              <button
                disabled={busy}
                onClick={() => handleProvisionAll(false, true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950 disabled:opacity-50"
              >
                <Terminal className="w-4 h-4" />
                {busy
                  ? "Installing Docker CLI..."
                  : isMac
                  ? "Install macOS Docker CLI & Compose"
                  : isLinux
                  ? "Install Linux Compose & Hygiene"
                  : "Auto-Install Windows Docker CLI & Compose"}
              </button>
            )}

            {envStatus.recommended_action === "Ready" && (
              <button
                onClick={onClose}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-zinc-950"
              >
                All Set! Done
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function CheckRow({
  icon,
  title,
  ok,
  warn = false,
  detail,
}: {
  icon: React.ReactNode;
  title: string;
  ok: boolean;
  warn?: boolean;
  detail: string;
}) {
  return (
    <div
      className={`rounded-xl border p-3.5 flex items-start justify-between gap-3 ${
        ok
          ? "border-emerald-200 bg-emerald-50/50 dark:border-emerald-500/25 dark:bg-emerald-500/5"
          : warn
          ? "border-amber-200 bg-amber-50/60 dark:border-amber-500/30 dark:bg-amber-500/5"
          : "border-slate-200 bg-slate-50/80 dark:border-zinc-800 dark:bg-zinc-900/50"
      }`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <div
          className={`mt-0.5 shrink-0 ${
            ok
              ? "text-emerald-600 dark:text-emerald-400"
              : warn
              ? "text-amber-600 dark:text-amber-400"
              : "text-slate-500 dark:text-zinc-400"
          }`}
        >
          {icon}
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-900 dark:text-zinc-100">
            {title}
          </div>
          <div className="text-[11px] text-slate-600 dark:text-zinc-400 mt-0.5 break-all">
            {detail}
          </div>
        </div>
      </div>
      <div className="shrink-0 mt-0.5">
        {ok ? (
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
        ) : (
          <AlertTriangle
            className={`w-4 h-4 ${
              warn
                ? "text-amber-600 dark:text-amber-400"
                : "text-slate-400 dark:text-zinc-500"
            }`}
          />
        )}
      </div>
    </div>
  );
}
