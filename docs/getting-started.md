# Getting Started & User Guide

This guide covers installing SlimDock from scratch on a clean Windows machine, attaching it to an existing WSL2 distribution, running alongside Docker Desktop, and using every UI view.

---

## 1. System Requirements

- **Windows**: Windows 10 (64-bit, build `19041`+) or Windows 11 (64-bit) with CPU virtualization (`VT-x` / `AMD-V`) enabled in BIOS/UEFI.
- **macOS**: macOS 13+ (Apple Silicon `arm64` or Intel `x86_64`) with [Homebrew](https://brew.sh) installed for 1-click Lima + Docker CLI provisioning.
- **Linux**: Any modern systemd-based distribution (`Ubuntu`, `Debian`, `Fedora`, `Arch`) with `pkexec` (Polkit) or rootless Docker.
- **Network**: Internet access during initial setup to download the VM rootfs/packages and CLI binaries.
- **Privileges**: Administrator approval (UAC on Windows / `pkexec` on Linux) is only needed when installing system components (`WSL2` or `docker.io` / `/etc/docker/daemon.json`). Daily usage runs as a standard user.

---

## 2. macOS & Linux Quick Setup

### macOS (Apple `Virtualization.framework` via Lima)
1. Open **SlimDock**. If `limactl` or `docker` CLI is missing, the Setup Wizard runs `brew install lima docker docker-compose docker-buildx` automatically.
2. Click **1-Click Auto-Setup Everything** to provision the `slimdock` Apple VZ VM (`vmType: vz`, `virtiofs`, Rosetta on Apple Silicon, RAM capped at 25% of host RAM clamped to `2–6 GB`, anti-bloat `/etc/docker/daemon.json`) and set `docker context use slimdock`.
3. In Terminal:
   ```bash
   docker context use slimdock
   docker ps
   ```
   *(If you already run **Colima**, **OrbStack**, or **Rancher Desktop**, you can attach to their socket under **Engine & VM**.)*

### Linux (Native Docker Engine)
1. Open **SlimDock**. On first launch, SlimDock probes `/var/run/docker.sock` (or `$XDG_RUNTIME_DIR/docker.sock` for rootless Docker) and checks `/etc/docker/daemon.json` hygiene.
2. Click **1-Click Setup & Optimize Docker (`pkexec`)** to install `docker` + `docker-compose-v2` + `docker-buildx-plugin` (if missing), add your user to the `docker` group, merge anti-bloat log rotation (`10m × 3`) and BuildKit GC (`2GB`) into `/etc/docker/daemon.json`, and enable `docker.socket` + `docker.service`.
3. Auto-Sleep on Linux stops `docker.service` while keeping `docker.socket` active so systemd wakes Docker automatically on the next `docker` command!

---

## 2. Three Setup Scenarios

### Scenario A: Clean Windows PC (Zero-to-Docker Auto-Setup)

When launching SlimDock for the first time on a machine without WSL2 or Docker, the **SlimDock Zero-to-Docker Auto-Setup** wizard (`SetupWizard`) opens automatically and checks four components:

1. **Windows Subsystem for Linux (WSL2)**
2. **Anti-Bloat `.wslconfig` (RAM Cap & Sparse VHD)**
3. **Docker Engine (Alpine Micro-VM)**
4. **Windows Docker CLI, Compose & PATH**

**Step-by-step:**

1. Open **SlimDock** (via the `.exe` / `.msi` installer from [Releases](https://github.com/maiductuan/SlimDock/releases/latest) or `pnpm tauri dev` from source).
2. If **WSL2** is missing:
   - Click **Auto-Install WSL2 (Admin UAC)** and approve the Windows UAC prompt.
   - SlimDock runs `wsl.exe --install --no-distribution` (falling back to `dism.exe` to enable `Microsoft-Windows-Subsystem-Linux` + `VirtualMachinePlatform` + `wsl.exe --set-default-version 2`).
   - **If Windows requires a reboot**: SlimDock displays *Windows Reboot Required* and persists `pending_setup_after_reboot`. Restart Windows and reopen SlimDock to continue automatically.
   - **If WSL2 activates immediately without reboot**: SlimDock automatically proceeds to provisioning.
3. Once WSL2 is ready, click **1-Click Auto-Setup Everything**:
   - **Step 1 — Optimize `.wslconfig`**: Creates or updates `%USERPROFILE%\.wslconfig` with a RAM cap equal to **25% of host RAM** (clamped to `2GB`–`6GB`), `swap=1GB`, `autoMemoryReclaim=gradual`, and `sparseVhd=true`.
   - **Step 2 — Provision `slimdock` Alpine Micro-VM**: Downloads Alpine Linux `latest-stable` minirootfs, imports it into `%LOCALAPPDATA%\SlimDock\vm\slimdock`, enables **Sparse VHD**, installs `docker`, `docker-cli-compose`, `docker-cli-buildx`, `util-linux` (`fstrim`), and `socat`, writes `/etc/wsl.conf` and `/etc/docker/daemon.json`, and starts `dockerd`.
   - **Step 3 — Install Windows Docker CLI**: Downloads the latest stable `docker.exe` into `%LOCALAPPDATA%\SlimDock\bin`, installs `docker-compose.exe` and `docker-buildx.exe` into `%USERPROFILE%\.docker\cli-plugins`, adds `bin` to User `PATH` (`HKCU\Environment\Path`), and broadcasts `WM_SETTINGCHANGE`.
4. **Verify & run a project**: Open a **new** PowerShell or Command Prompt window (so it picks up the updated `PATH`) and test:
   ```powershell
   docker version
   docker compose version
   docker ps
   # Then navigate to a project with compose.yaml / docker-compose.yml:
   # cd path\to\your-project
   # docker compose up -d
   ```

---

### Scenario B: Existing WSL2 Distro (e.g., Ubuntu) with Docker

If you already run Docker inside an existing WSL2 distribution such as `Ubuntu` and want to keep your current images and containers in place:

1. On first launch without an existing config file, SlimDock detects a running WSL2 distro with Docker installed and defaults to `WslDistro("<distro_name>")`.
2. Alternatively, open **Engine & VM** → **Detected WSL2 Distributions** → click **Attach** on your preferred distro.
3. If Windows `docker.exe` or `compose` is missing on the host, click **Install / Update Docker CLI** in **Engine & VM** (or **Attach to `<distro>` + Install CLI** in the Setup Wizard).
4. **Behavior & safety in `WslDistro` mode**:
   - The target distro must have Docker Engine (`/var/run/docker.sock`) installed, plus `util-linux` if you use `fstrim` (included by default on Ubuntu/Debian).
   - Clicking **Start Engine** attempts `systemctl start docker` or `service docker start` if `dockerd` is stopped.
   - Clicking **Sleep** or **Stop** in `WslDistro` mode **never** executes `wsl --terminate` on your Ubuntu/Debian distro, so open WSL terminal sessions stay intact. (**Auto-Sleep 0% CPU** applies only to the dedicated `slimdock` Micro-VM.)
   - *Exception*: Clicking **Enable Sparse (Re-mounts VM)** in **Disk Optimizer** intentionally runs `wsl --terminate <distro>` once so WSL2 can apply the NTFS Sparse attribute to `ext4.vhdx`.

---

### Scenario C: Running Alongside Docker Desktop

SlimDock always listens on `\\.\pipe\slimdock_engine` and also binds `\\.\pipe\docker_engine` when **Bind default `\\.\pipe\docker_engine` Named Pipe** is enabled and available.

- **While Docker Desktop is running**: Docker Desktop owns `\\.\pipe\docker_engine`, so SlimDock's default pipe card shows `STANDBY`. You can target SlimDock directly from any terminal using `DOCKER_HOST` *(note: setting `DOCKER_HOST` in a shell applies to the current terminal session only; persist it via Windows User Environment Variables or `docker context` if needed)*:
  - **PowerShell**:
    ```powershell
    $env:DOCKER_HOST="npipe:////./pipe/slimdock_engine"
    docker ps
    ```
  - **Command Prompt (CMD)**:
    ```bat
    set DOCKER_HOST=npipe:////./pipe/slimdock_engine
    docker ps
    ```
  - *(Note: Running `docker` inside a WSL2 Linux shell uses `/var/run/docker.sock` rather than Windows `npipe://`. If Docker Desktop's `docker.exe` appears earlier in System `PATH`, it remains fully compatible when `DOCKER_HOST` points to SlimDock.)*
- **After closing Docker Desktop**: Open **Engine & VM** and click **Retry `docker_engine` Pipe** so SlimDock claims `\\.\pipe\docker_engine` immediately without restarting.

---

## 3. UI Walkthrough

### Dashboard
- Displays Engine state (`Running`, `Sleeping`, `Stopped`, `NotInstalled`, `Provisioning`), running/total containers, image/volume counts, and host `ext4.vhdx` disk size vs. active Docker data.
- **1-Click Disk Shrink (`fstrim`)**: Click **Reclaim Disk Now** to immediately return unallocated ext4 blocks back to Windows NTFS.
- **Windows Named Pipe Bridge**: Live `LISTENING` / `STANDBY` status for both named pipes.
- Displays the **Environment Auto-Setup Required** banner with an **Open Auto-Setup** button whenever prerequisites are missing.

### Containers
- **Docker Compose Grouping (`Group Compose`)**: Containers sharing `com.docker.compose.project` are grouped into collapsible application cards with 1-click **Start App**, **Restart**, and **Stop App** controls.
- **Search & Filter**: Filter by `All / Running / Stopped` or search by name, image, short ID, or Compose project.
- **Click-to-Copy Port URLs**: Click any published port badge (e.g., `8080:80`) to copy `http://localhost:8080`.
- **Container Slide-Over Drawer** (click a container name or **Logs**):
  - **Logs**: Select `100 / 150 / 300 / 500` tail lines with timestamps and **Copy** button.
  - **Exec**: Run `sh -c <command>` inside the container.
  - **Inspect**: Formatted `docker inspect` JSON.

### Images
- **Filter & Pull**: Search local images by repo/tag/ID or pull images with live progress events.
- **Image Details Drawer**: Click any image row or its **Details** button to open a slide-over drawer with three tabs:
  - **Overview**: Platform (`os/arch`), Size, Created, Docker Version, WorkingDir, User, Copy Image ID, Tags/Digests, **Used by Containers**, `ENTRYPOINT`/`CMD`/`PORTS`/`VOLUMES`, **Environment Variables** table (with Copy ENV), and **Labels**.
  - **Layers**: Every layer with size badge, timestamp, proportional size bar (amber highlight for layers `>= 50 MB`), and cleaned Dockerfile instruction.
  - **Inspect JSON**: Pretty-printed raw inspect output with Copy JSON.
- **Remove & Force Remove**: If normal removal fails because a container references the image, a **Force Remove** button appears directly on the error banner.

### Volumes
- Lists persistent volumes, drivers, usage sizes, and mountpoints with per-volume removal.

### Disk Optimizer
- Stacked bar breakdown of **Images**, **Containers RW**, **Volumes**, **Build Cache**, and **VHDX Overhead** (unreclaimed free blocks).
- **Sparse VHD Toggle**: View and toggle `Sparse VHD: ON/OFF` for the active distro.
- **Selective Prune & Shrink**: Choose any combination of stopped containers, dangling/unused images, BuildKit cache, and unused anonymous volumes, with an option to run `fstrim -v /` immediately afterward.

### Engine & VM (Settings) & System Tray
- **Environment & Windows CLI Readiness**: Live status badges for `WSL2`, `.wslconfig`, `Engine VM`, `docker.exe`, `compose`, and `User PATH`, plus **Install / Update Docker CLI** and **Auto-Setup / Repair Wizard**.
- **Global WSL2 Resource Caps (`.wslconfig`)**: Edit `memory`, `processors`, `swap`, `sparseVhd=true`, `Auto-Sleep (minutes, 0=off)`, `Minimize window to System Tray on close`, `Bind default \\.\pipe\docker_engine Named Pipe`, and **Launch SlimDock minimized at Windows startup**.
- **System Tray**: Right-click tray icon for **Open SlimDock**, **Start Engine**, **Sleep Engine (0% CPU)**, **Reclaim Disk (`fstrim`)**, or **Quit SlimDock**. *(Unlike Auto-Sleep, manually clicking **Sleep Engine** stops `dockerd` and terminates the `slimdock` Micro-VM immediately.)*
