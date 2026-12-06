# Changelog

All notable changes to **SlimDock** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
