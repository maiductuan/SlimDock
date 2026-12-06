# Changelog

All notable changes to **SlimDock** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
