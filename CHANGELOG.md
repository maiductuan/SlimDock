# Changelog

All notable changes to **SlimDock** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.4] - 2026-12-15

### Fixed
- **WSL2 Alpine Micro-VM `start-slimdock.sh` syntax error**: Passing `cat << 'EOF'` through `wsl.exe ... -- sh -c` caused `wsl.exe` on Windows to strip the single quotes around `'EOF'`, expanding `$(seq 1 40)` at heredoc write time and failing with `line 7: syntax error: unexpected word (expecting "do")`. `run_wsl_root_script` now pipes LF-sanitized script bytes directly into `sh -s` over `stdin`, `sanitize_wsl_script` strips any `\r`, and `.gitattributes` enforces `eol=lf` on source and shell files.

## [0.4.3] - 2026-12-14

### Added
- **Brand Identity & Native Icons**: replaced placeholder icons with the SlimDock squircle logo across Windows (`.ico`), macOS (`.icns`), Linux PNGs, webview favicon, boot splash, sidebar, Setup Wizard, and Update Modal; added a 1280×640 GitHub hero banner / Social Preview (`docs/assets/social-preview.png`).
- **Expanded README Comparison & FAQ**: added cross-platform comparison table (SlimDock vs. Docker Desktop, OrbStack, Podman Desktop, Rancher Desktop) and high-intent FAQ section.

### Fixed
- **Windows Auto-Updater**: matched `.msi` vs `-setup.exe` selection to the active install path (`Program Files` vs `%LOCALAPPDATA%`), relaunched the newly installed executable instead of a stale copy, waited for the parent PID to exit before running the installer, staged update downloads in `%TEMP%\slimdock-updates` outside NSIS `$INSTDIR`, and wrote diagnostics to `%TEMP%\slimdock-update.log`.
- **Instant Startup & Loading UX**: removed the persistent top indeterminate loading bar, returned `EngineState::Starting` immediately from `get_overview()` while WSL2 wakes, added 6s timeouts on status/Docker overview probes, decoupled `proxyStatus`/`appConfig`/`diskOverview` loading, and polled every 1.5s while starting.
- **Alpine Micro-VM (`dockerd` Startup)**: added `nohup setsid` with a `/var/run/docker.sock` readiness loop in `/usr/local/bin/start-slimdock.sh` (auto-refreshed on engine start) so WSL2 `/init` does not terminate `dockerd` before initialization finishes, updated provisioning progress to 7 steps, refreshed the WSL2 distro list in `finally`, and displayed provisioning status/errors inline inside the VM card.

## [0.4.2] - 2026-12-07

### Fixed
- **Disk Optimizer with external runtimes (OrbStack, Colima, Rancher Desktop, Docker Desktop)**: "Prune & Trim Now" no longer fails with "Disk trim is managed by the external runtime" after a successful prune — the `fstrim` step is skipped for external sockets. The page now shows the Docker active footprint and "VM disk managed by <runtime>" instead of "0 B / Disk path unavailable", and hides the `fstrim` controls and VM overhead card.
- **Disk usage bar proportions**: segments are scaled against the real Docker footprint, so they no longer render as equal-width blocks when the VM disk size is unknown.
- **macOS wording**: "VHDX Overhead" / "shrink VHDX" are shown as "VM Disk Overhead" / "shrink the VM disk" on macOS.

### Added
- **macOS one-line installer (`install.sh`)**: `curl -fsSL https://raw.githubusercontent.com/maiductuan/SlimDock/main/install.sh | bash` downloads the latest `.dmg` for Apple Silicon or Intel, installs `SlimDock.app` into `/Applications` without a quarantine attribute (no Gatekeeper prompt), and launches it.

## [0.4.1] - 2026-12-07

### Fixed
- **macOS "SlimDock is damaged and can't be opened"**: macOS bundles are now fully ad-hoc signed (`bundle.macOS.signingIdentity: "-"`). Previous releases shipped only a linker-generated signature with no sealed resources, so Gatekeeper rejected quarantined downloads (notably on macOS 15) as damaged. Unsigned/un-notarized builds still require `xattr -cr /Applications/SlimDock.app` or **System Settings → Privacy & Security → Open Anyway** on first launch.

## [0.4.0] - 2026-12-06

### Performance
- **Persistent Multiplexed WSL2 Bridge (`yamux` + embedded `slimdock-relay`)**:
  - Eliminated per-connection `wsl.exe` process spawn overhead on Windows by introducing a single persistent `yamux`-multiplexed stdio session (`WslMuxPool` + static `x86_64-unknown-linux-musl` `slimdock-relay` guest agent cross-compiled seamlessly via Rust's bundled `rust-lld`).
  - Requires **zero Admin/UAC permissions** and opens **zero local TCP ports**, while preserving clean teardown on Auto-Sleep (`reset_docker_client`) and automatic fallback to `socat` / `docker system dial-stdio` when needed.
  - Measured on live WSL2 Docker (`29.10.1`): single-request inspect dropped from `344 ms` → **`3 ms`** (~114× faster), container log streaming dropped from `398 ms` → **`13 ms`** (~30× faster), and a 10-way concurrent Named Pipe burst completed in **`558 ms`**.

## [0.3.0] - 2026-12-06

### Added
- **Docker Networks Management**:
  - Full **Networks** page with filtering, **Create Network** (`bridge`, `overlay`, `macvlan`, `ipvlan`, custom IPAM subnet/gateway, `attachable`, `internal`, IPv6), **Prune Unused Networks**, system network deletion guard (`bridge`, `host`, `none`), and **Network Details Drawer** (Overview, Connected Containers with Connect/Disconnect, Inspect JSON).
- **Volume Details, File Explorer & Backup**:
  - Added `create_volume`, on-demand volume size inspection in **Volume Details** and **Disk Optimizer**, and a 3-tab **Volume Details Drawer** (**Overview** with mounted containers & 1-click **Export Backup `.tar`**, interactive **Files** explorer with breadcrumb navigation, and **Inspect JSON**).
- **Docker Data Migration Wizard**:
  - Auto-discovers Docker Desktop, Colima, OrbStack, Rancher Desktop, and Linux/Podman sockets (plus custom endpoints) and streams Volumes (`tar`) & Images directly into SlimDock with live progress reporting.
- **In-App GitHub Releases Auto-Updater**:
  - Automatic background check & 1-click **Download, Install & Restart** (`UpdateModal`) with GitHub HTML fallback when API rate limits apply, supporting Windows silent NSIS/MSI install + relaunch, macOS `.app.tar.gz`/`.dmg`, and Linux AppImage/DEB/RPM.
- **Live Container Stats, App Group Totals & Pagination**:
  - Live `CPU %`, `RAM`, Network RX/TX, Block I/O, and PIDs badges + **Stats** tab in Containers; aggregated **Total CPU% & RAM (%)** pill on Compose/group headers (updated even when collapsed); page-scoped **Live Stats** toggle (up to 25 visible containers on a 12s cadence).
  - Reusable **Pagination (`15 / 25 / 50`)** across Containers (Compose groups + flat list + 25-row per-group cap), Images, Volumes, and Networks.
- **Startup Controls, UX Polish & Single-Instance**:
  - `tauri-plugin-single-instance` focus guard and dedicated **Startup & System Tray** instant toggles (including optional `--minimized` and auto-start engine on launch).
  - Pre-paint theme script + splash loader in `index.html`, top loading bar, shimmer table skeletons, and non-intrusive `Optional` badges for host Docker CLI when an Engine VM is already running.

### Performance
- Removed `docker.df()` from `list_volumes()` so opening the Volumes tab is near-instant; added a 30-second `volumes_count`/`networks_count` cache in `get_overview`, decoupled non-blocking tab switching with a 15-second freshness cache, and lowered visibility-aware background polling overhead.

## [0.2.0] - 2026-12-06

### Added
- **Cross-Platform Runtime Backends (`Windows`, `macOS`, `Linux`)**:
  - **Windows (WSL2)**: Unified under the `RuntimeBackend` trait alongside dedicated Alpine Micro-VM (`slimdock`), existing WSL2 distro attach, Named Pipe proxy, Sparse VHD + `fstrim`, and Windows Registry startup integration.
  - **macOS (Apple Virtualization.framework via Lima)**: Dedicated `slimdock` VM (`vmType: vz`, `virtiofs`, Rosetta on Apple Silicon), Wake-on-Connect Unix socket proxy (`~/.slimdock/docker.sock`), APFS sparse block accounting + `fstrim`, Colima/OrbStack/Rancher Desktop external socket detection, Homebrew auto-setup, and `LaunchAgent` startup.
  - **Linux (Native)**: Zero-VM `/var/run/docker.sock` & rootless support, systemd socket-activation Auto-Sleep (`docker.service` stopped with `docker.socket` kept alive), `pkexec` Docker Engine & `/etc/docker/daemon.json` hygiene auto-setup, and XDG `.desktop` autostart.
- **Cross-Platform UI & CI/Release Automation**:
  - Dynamic platform adaptation in `SetupWizard`, `Sidebar`, `Dashboard`, `DiskOptimizer`, `Settings` (including Apple VZ VM RAM/CPU sizing), and cross-platform CLI snippets.
  - GitHub Actions CI (`ci.yml`) and multi-target Release matrix (`release.yml`) for `windows-latest`, `ubuntu-22.04`, and `macos-latest` (`aarch64-apple-darwin` & `x86_64-apple-darwin`).

## [0.1.0] - 2026-12-06

### Added
- **Zero-to-Docker Auto-Setup (`SetupWizard`)**:
  - Automatic readiness probe for WSL2, `.wslconfig`, Docker Engine VM, and Windows Docker CLI (`docker.exe`, `docker compose`, `docker buildx`, User `PATH`).
  - One-click elevated WSL2 installer (`wsl --install --no-distribution` with DISM fallback), Windows pending-reboot detection, and automatic post-reboot resume (`pending_setup_after_reboot`).
  - Host-RAM-aware `.wslconfig` auto-tuning (25% of physical RAM clamped to `2GB`–`6GB`, `swap=1GB`, `autoMemoryReclaim=gradual`, `sparseVhd=true`).
  - Standalone Windows CLI installer (`docker.exe`, `docker-compose.exe`, `docker-buildx.exe`) with safe `REG_EXPAND_SZ` User `PATH` registration and `WM_SETTINGCHANGE` broadcast.
- **Dedicated Alpine Micro-VM & Existing Distro Mode**:
  - Provisions an ultra-light Alpine Linux WSL2 Micro-VM (`slimdock`) with `dockerd`, `containerd-snapshotter`, `util-linux` (`fstrim`), `socat`, `10m × 3` log rotation, `2GB` BuildKit GC, and Sparse VHD enabled by default.
  - Supports attaching directly to existing Docker-enabled WSL2 distributions (`WslDistro`) without migrating data or terminating user distros.
- **Named Pipe Proxy & Auto-Sleep (0% CPU)**:
  - Dual Windows Named Pipe bridge (`\\.\pipe\slimdock_engine` and `\\.\pipe\docker_engine`) with Wake-on-Connect, `socat` / `dial-stdio` bridging, and bidirectional half-close response draining.
  - 30-second Auto-Sleep Watchdog that terminates the `slimdock` Micro-VM only when idle, zero CLI connections are active, and zero containers are running.
- **UI & Observability**:
  - **Dashboard**, **Containers** (Compose grouping, batch Start/Stop/Restart App, clickable port URL copy, Logs + Copy, Exec, Inspect JSON), **Images** (search, live Pull progress, Force Remove, **Image Details** drawer with Overview, Layers bloat analyzer & Inspect JSON), **Volumes**, **Disk Optimizer** (VHDX overhead bar, Sparse VHD toggle, selective prune & `fstrim`), **Engine & VM Settings**, Light/Dark themes, and **System Tray** (`--minimized` startup option).
- **Open-Source Release**:
  - Licensed under **GNU AGPL-3.0 (`AGPL-3.0-only`)** with full documentation suite.
