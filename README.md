<p align="center">
  <img src="docs/assets/social-preview.png" alt="SlimDock — Ultra-Lightweight Docker Desktop Alternative for Windows (WSL2), macOS & Linux" width="760" />
</p>

<h1 align="center">SlimDock</h1>

<p align="center">
  <strong>An ultra-lightweight Docker Desktop alternative for Windows (WSL2), macOS (Apple Virtualization.framework), and Linux (Native) — engineered to eliminate runaway disk bloat, idle RAM/CPU drain, and painful clean-machine setup.</strong>
</p>

<p align="center">
  <a href="https://github.com/maiductuan/SlimDock/releases/latest"><img src="https://img.shields.io/github/v/release/maiductuan/SlimDock?include_prereleases&style=flat-square&color=10b981" alt="Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat-square" alt="License: AGPL-3.0" /></a>
  <a href="https://github.com/maiductuan/SlimDock"><img src="https://img.shields.io/badge/platform-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-0078d6?style=flat-square" alt="Platform" /></a>
  <a href="https://tauri.app"><img src="https://img.shields.io/badge/built%20with-Tauri%202%20%2B%20Rust%20%2B%20React%2019-f97316?style=flat-square" alt="Built with Tauri 2 + Rust + React 19" /></a>
</p>

Built with **Tauri 2 (Rust backend + native WebView)** and **React 19**, SlimDock provisions a minimal **Alpine / Lima Micro-VM** (or connects natively on Linux) with **Auto-Sleep (0% CPU)**, **Sparse Disk + 1-Click `fstrim`**, **Anti-Bloat Engine Hygiene**, and **Zero-to-Docker Auto-Setup**.

---

## Download & Quick Setup (`v0.4.3`)

Browse all assets on [**GitHub Releases (`v0.4.3`)**](https://github.com/maiductuan/SlimDock/releases/tag/v0.4.3) ([Latest Release](https://github.com/maiductuan/SlimDock/releases/latest)):

| Platform | Runtime Backend | Direct Installer Downloads |
| :--- | :--- | :--- |
| **Windows 10/11 (x64)** | WSL2 Alpine Micro-VM (~45 MB) or Existing WSL2 Distro | [**`.exe` (NSIS Setup, 3.09 MB)**](https://github.com/maiductuan/SlimDock/releases/download/v0.4.3/SlimDock_0.4.3_x64-setup.exe) · [**`.msi` (3.96 MB)**](https://github.com/maiductuan/SlimDock/releases/download/v0.4.3/SlimDock_0.4.3_x64_en-US.msi) |
| **macOS (Apple Silicon)** | Apple `Virtualization.framework` (`vz` + `virtiofs` + Rosetta) | [**`aarch64.dmg`**](https://github.com/maiductuan/SlimDock/releases/download/v0.4.3/SlimDock_0.4.3_aarch64.dmg) · [`.app.tar.gz`](https://github.com/maiductuan/SlimDock/releases/download/v0.4.3/SlimDock_aarch64.app.tar.gz) |
| **macOS (Intel x64)** | Apple `Virtualization.framework` (`vz` + `virtiofs`) | [**`x64.dmg`**](https://github.com/maiductuan/SlimDock/releases/download/v0.4.3/SlimDock_0.4.3_x64.dmg) · [`.app.tar.gz`](https://github.com/maiductuan/SlimDock/releases/download/v0.4.3/SlimDock_x64.app.tar.gz) |
| **Linux (x64 / amd64)** | Native Docker Engine (`/var/run/docker.sock` / rootless + systemd sleep) | [**`.deb`**](https://github.com/maiductuan/SlimDock/releases/download/v0.4.3/SlimDock_0.4.3_amd64.deb) · [**`.rpm`**](https://github.com/maiductuan/SlimDock/releases/download/v0.4.3/SlimDock-0.4.3-1.x86_64.rpm) · [**`.AppImage`**](https://github.com/maiductuan/SlimDock/releases/download/v0.4.3/SlimDock_0.4.3_amd64.AppImage) |

### Quick Setup by OS

<details open>
<summary><b>Windows (10/11 WSL2)</b></summary>

1. Download and run [`SlimDock_0.4.3_x64-setup.exe`](https://github.com/maiductuan/SlimDock/releases/download/v0.4.3/SlimDock_0.4.3_x64-setup.exe) (or `.msi`).
2. Launch **SlimDock** — the **Zero-to-Docker Setup Wizard** opens automatically:
   - Click **Auto-Install WSL2 (Admin UAC)** if WSL2 is missing (reboot if prompted).
   - Click **1-Click Auto-Setup Everything** to tune `.wslconfig`, provision the `slimdock` Alpine Micro-VM, and install `docker.exe`, `docker compose`, and `docker buildx` into your User `PATH`.
3. Open a **new** PowerShell/Terminal and verify: `docker version && docker run --rm alpine:latest echo "SlimDock Ready!"`

</details>

<details open>
<summary><b>macOS (Apple Silicon &amp; Intel)</b></summary>

**Recommended — one-line install (no Gatekeeper prompt):**

```bash
curl -fsSL https://raw.githubusercontent.com/maiductuan/SlimDock/main/install.sh | bash
```

The [installer script](install.sh) picks the right build for Apple Silicon or Intel, downloads the latest `.dmg` from GitHub Releases, copies **SlimDock** into **Applications**, and launches it. Files downloaded with `curl` are not quarantined, so macOS does not block the first launch.

**Or install manually from the `.dmg`:**

1. Download [`SlimDock_0.4.3_aarch64.dmg`](https://github.com/maiductuan/SlimDock/releases/download/v0.4.3/SlimDock_0.4.3_aarch64.dmg) (Apple Silicon) or [`SlimDock_0.4.3_x64.dmg`](https://github.com/maiductuan/SlimDock/releases/download/v0.4.3/SlimDock_0.4.3_x64.dmg) (Intel), open it, and drag **SlimDock** to **Applications**.
2. Releases are ad-hoc signed but not notarized, so macOS blocks the first launch of a browser download. Either click **Open Anyway** in **System Settings → Privacy & Security**, or clear the quarantine attribute once:
   ```bash
   xattr -cr /Applications/SlimDock.app
   ```

Then launch **SlimDock** and click **1-Click Auto-Setup** (requires [Homebrew](https://brew.sh)) to install `lima`, `docker`, `docker-compose`, and `docker-buildx`, boot the Apple VZ Micro-VM, and configure `docker context use slimdock`.
*(Existing **Colima**, **OrbStack**, or **Rancher Desktop** sockets are also detected automatically.)*

</details>

<details open>
<summary><b>Linux (Debian/Ubuntu, Fedora/RHEL, Universal AppImage)</b></summary>

1. Install via package manager or run the AppImage:
   ```bash
   # Debian / Ubuntu
   sudo apt install ./SlimDock_0.4.3_amd64.deb

   # Fedora / RHEL
   sudo rpm -i ./SlimDock-0.4.3-1.x86_64.rpm

   # Universal AppImage
   chmod +x SlimDock_0.4.3_amd64.AppImage && ./SlimDock_0.4.3_amd64.AppImage
   ```
2. Launch **SlimDock** and click **1-Click Auto-Setup** (`pkexec` installs Docker Engine/Compose/Buildx if needed, merges anti-bloat log rotation & BuildKit GC into `/etc/docker/daemon.json`, and adds your user to the `docker` group).

</details>

---

## Why SlimDock?

Traditional Docker Desktop setups on Windows suffer from four compounding bottlenecks:

1. **Runaway `ext4.vhdx` Disk Bloat**: Deleting images, containers, or build caches inside WSL2 frees ext4 blocks inside Linux, but Windows NTFS never shrinks `ext4.vhdx` automatically — leaving 30–100+ GB locked on disk.
2. **Constant Idle RAM & CPU Drain (`vmmemWSL` + Electron)**: A background Linux VM keeps consuming memory and CPU even with zero running containers, compounded by an Electron/Chromium UI.
3. **Silent Garbage Accumulation**: Unbounded `json-file` container logs and BuildKit caches grow unchecked, while standard UIs make it hard to spot which image layers cause bloat.
4. **Painful Clean-Machine Onboarding**: Developers manually enable WSL2, tune `.wslconfig`, install Docker inside Linux or install a multi-GB desktop suite, and configure `PATH`.

**SlimDock solves all four out of the box.**

---

## SlimDock vs. Docker Desktop, OrbStack, Podman & Rancher Desktop

| Capability | SlimDock | Docker Desktop | OrbStack | Podman Desktop | Rancher Desktop |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Supported OS** | **Windows (WSL2), macOS, Linux** | Windows, macOS, Linux | macOS only | Windows, macOS, Linux | Windows, macOS, Linux |
| **UI Runtime** | **Tauri 2** (OS WebView + Rust) | Electron (Chromium + Node.js) | Native Swift | Electron (Chromium + Node.js) | Electron (Chromium + Node.js) |
| **Engine / VM Base** | **Alpine Micro-VM (~45 MB)** / Lima VZ / Native Linux | LinuxKit (multi-GB VM) | Custom lightweight Linux VM | Podman Machine (QEMU/VZ/WSL2) | Lima / WSL2 (Moby or containerd + K3s) |
| **Idle CPU & RAM** | **Auto-Sleep (0% CPU)** + Wake-on-Connect | VM & daemon keep running | Fast dynamic scaling, low idle | VM stays running unless stopped | VM + optional K3s stay running |
| **Windows `ext4.vhdx` Reclaim** | **Sparse VHD + 1-Click `fstrim -v /`** | Manual `Optimize-VHD` / `diskpart` | N/A (macOS only) | Manual WSL2 compact | Manual WSL2 compact |
| **Anti-Bloat Hygiene** | **Built-in**: `10m × 3` log rotation & `2GB` BuildKit GC | Manual `daemon.json` tuning | Managed defaults | Manual configuration | Manual configuration |
| **Zero-to-Docker Setup** | **1-Click** (WSL2 + `.wslconfig` + VM + CLI + `PATH`) | Heavy installer | Fast macOS setup | Guided machine setup | Standard installer |
| **License & Pricing** | **AGPL-3.0** (Free & Open Source) | Proprietary (Paid for larger orgs) | Proprietary (Paid for commercial use) | **Apache-2.0** (Free & Open Source) | **Apache-2.0** (Free & Open Source) |

> **Using an existing setup?** SlimDock can **Direct Attach** to your existing WSL2 distro (Ubuntu/Debian) or macOS runtime socket (**Colima**, **OrbStack**, **Rancher Desktop**), or migrate volumes and images from Docker Desktop directly inside the UI.

---

## Key Features

- **Zero-to-Docker Auto-Setup (Fresh Windows PCs)**:
  - Probes WSL2, `.wslconfig`, Micro-VM, and Windows Docker CLI (`docker.exe`, `docker compose`, `docker buildx`, User `PATH`).
  - Elevates via UAC once to install WSL2 when absent, detects pending reboots, and automatically resumes setup after reboot.
  - Downloads official standalone `docker.exe`, `docker-compose.exe`, and `docker-buildx.exe`, updates `HKCU\Environment\Path` safely (`REG_EXPAND_SZ`), and broadcasts `WM_SETTINGCHANGE`.
- **Auto-Sleep (0% CPU) & Wake-on-Connect**:
  - Idle watchdog checks every 30s and puts the `slimdock` Micro-VM to sleep only when idle time exceeds the threshold (default 10 min), active CLI pipe connections equal `0`, and **0 containers are running**.
  - Read-only UI polling never resets the idle timer and pauses completely when minimized to the System Tray.
  - Running `docker ps` or `docker compose up` from any terminal automatically wakes the Micro-VM through the Named Pipe Proxy.
- **Disk Optimizer & Anti-Bloat Hygiene**:
  - Visualizes host `ext4.vhdx` footprint vs. Images, Containers RW, Volumes, Build Cache, and **VHDX Overhead**.
  - Toggles **Sparse VHD** (`wsl --manage --set-sparse`), performs selective pruning, and triggers `fstrim -v /` with exact before/after NTFS bytes reclaimed.
- **Complete Container, Compose, Image & Volume Management**:
  - **Containers**: Automatic **Docker Compose project grouping** (1-click Start/Stop/Restart App), clickable port badges to copy `http://localhost:<port>`, Logs drawer (100–500 lines + Copy), interactive `Exec`, and Inspect JSON.
  - **Images**: Filter, live Pull progress, Force Remove, and an **Image Details** drawer with **Overview** (metadata, containers using the image, ENV, Labels), **Layers** (proportional size bars highlighting layers `>= 50 MB` + cleaned Dockerfile commands), and **Inspect JSON**.
  - **System Tray & Startup**: Minimize to tray, quick engine power/trim menu, Light/Dark themes, and optional launch-minimized at Windows startup (`--minimized`).

---

## Architecture

```mermaid
flowchart LR
    CLI["Windows Docker CLI / Testcontainers"] -->|"npipe: docker_engine / slimdock_engine"| Proxy["Rust Named Pipe Proxy & Wake-on-Connect"]
    UI["React 19 UI (WebView2)"] -->|"Tauri IPC"| Backend["Rust Backend (AppState & docker_api)"]
    Backend -->|"Bollard Client"| Proxy
    Backend -->|"Auto-Setup / Power / Trim"| Engine["WSL2 & Bootstrap Engine"]
    Proxy -->|"Wake if Sleeping"| Engine
    Proxy -->|"wsl -d distro socat / dial-stdio"| Sock["/var/run/docker.sock (Alpine Micro-VM / WSL2)"]
    Watchdog["Auto-Sleep Watchdog (30s tick)"] -->|"Terminate when 0 containers & idle"| Engine
```

---

## Quick Start

### Option 1: End-User Installers
See [**Download & Quick Setup (`v0.4.3`)**](#download--quick-setup-v043) at the top of this page for direct `.exe`/`.msi`, `.dmg`, and `.deb`/`.rpm`/`.AppImage` links, then verify from a new terminal:
```bash
docker version
docker compose version
docker run --rm alpine:latest echo "SlimDock Ready!"
```

### Option 2: Build from Source (Development)
Prerequisites: **Node.js 20+**, **pnpm**, **Rust (`cargo` / `rustc`)**, and **Microsoft Visual Studio C++ Build Tools**.

```powershell
# 1. Install frontend dependencies
pnpm install

# 2. Run in development mode (Tauri + Vite HMR)
pnpm tauri dev

# 3. Run Rust unit tests (skipping live Ubuntu named-pipe smoke test if unavailable)
cargo test --manifest-path src-tauri\Cargo.toml -- --skip live_named_pipe

# 4. Build optimized release binaries & installers (LTO + strip)
pnpm tauri build
```

---

## Documentation

- [**Getting Started & User Guide**](docs/getting-started.md) — Clean-machine Zero-to-Docker, attaching existing WSL2 distros, running alongside Docker Desktop, and UI walkthrough.
- [**Disk & Resource Optimization**](docs/disk-and-resource-optimization.md) — Deep dive into the 6 causes of Docker bloat on Windows and how SlimDock eliminates each one.
- [**Technical Architecture**](docs/architecture.md) — Named Pipe Proxy with half-close streaming, Alpine Micro-VM lifecycle, Auto-Sleep Watchdog, Windows filesystem/Registry footprint, and build pipeline.
- [**Troubleshooting & FAQ**](docs/troubleshooting.md) — Solutions for WSL2 reboot/virtualization errors, `PATH` refresh, `docker_engine` pipe conflicts, non-sparse VHDX, and clean uninstall.

---

## Platform Support

- **Windows 10 (build 19041+) / Windows 11 (WSL2)**: `WslBackend` — dedicated Alpine Micro-VM (`slimdock`), existing WSL2 distro attach, Named Pipe Proxy (`\\.\pipe\slimdock_engine` & `\\.\pipe\docker_engine`), Sparse VHD + `fstrim`, Zero-to-Docker auto-setup.
- **macOS (Apple Silicon & Intel)**: `MacVzBackend` — Apple `Virtualization.framework` (`vmType: vz`, `virtiofs`, Rosetta) via Lima, Unix socket Wake-on-Connect proxy (`~/.slimdock/docker.sock`), APFS sparse `diffdisk` + `fstrim`, Colima/OrbStack external runtime attach, Homebrew auto-setup & LaunchAgent startup.
- **Linux (Native)**: `LinuxNativeBackend` — zero-VM native `/var/run/docker.sock` & rootless Docker support, systemd socket-activation Sleep (`docker.service` stopped while `docker.socket` remains active), `pkexec` auto-setup + anti-bloat `/etc/docker/daemon.json`, XDG autostart.

---

## Frequently Asked Questions (FAQ)

### Can I run Docker on Windows without Docker Desktop?
**Yes.** On Windows 10/11, SlimDock installs WSL2 (if missing), provisions a ~45 MB Alpine Linux Micro-VM running standard Docker Engine, configures `.wslconfig`, and adds official `docker.exe`, `docker compose`, and `docker buildx` binaries to your User `PATH`. Existing workflows, `docker compose` commands, and Testcontainers work transparently through SlimDock's Named Pipe Proxy (`\\.\pipe\docker_engine` and `\\.\pipe\slimdock_engine`).

### Is SlimDock an OrbStack alternative for Windows?
**Yes — and cross-platform.** While OrbStack is macOS-only and proprietary, SlimDock brings a similarly fast, minimal, resource-conscious experience to **Windows (WSL2)**, **macOS (Apple Virtualization.framework)**, and **Linux (Native)** as a free, open-source Tauri 2 + Rust desktop app.

### How does SlimDock fix `vmmemWSL` high memory usage and shrink `ext4.vhdx`?
SlimDock addresses both bottlenecks automatically:
- **RAM & CPU (`vmmemWSL`)**: Configures `.wslconfig` with an auto-calculated memory cap (25% of host RAM, clamped to 2–6 GB) plus `autoMemoryReclaim=gradual`, and runs an **Auto-Sleep Watchdog** that terminates the idle Micro-VM (dropping CPU & RAM to 0) when 0 containers are running and wakes it automatically on your next `docker` CLI command.
- **Disk (`ext4.vhdx`)**: Enables **Sparse VHD** (`wsl --manage --set-sparse`) and provides a **1-Click `fstrim -v /`** button in the **Disk Optimizer** alongside pre-configured `10m × 3` container log rotation and `2GB` BuildKit garbage collection.

### How is SlimDock different from SlimToolkit (DockerSlim)?
They solve different layers and work together rather than competing:
- **SlimDock** is a **lightweight Docker Desktop alternative** (container runtime, Micro-VM manager, and desktop GUI for running containers on Windows/macOS/Linux).
- **SlimToolkit** (formerly *DockerSlim*) is a **CLI tool for shrinking and hardening container images** (`slim build`, `slim xray`) and requires an existing Docker runtime to run.

### Can I migrate existing images or volumes from Docker Desktop?
**Yes.** SlimDock includes a built-in **Data Migration** wizard (`Engine & VM → Migrate from Docker Desktop`) that discovers running external Docker daemons and lets you selectively transfer **volumes** and **images** into SlimDock. On Windows and macOS, you can also attach directly to an existing WSL2 distro or Colima/OrbStack/Rancher Desktop socket without migrating data.

---

## Contributing & Security

- Contributions are welcome! Read [**CONTRIBUTING.md**](CONTRIBUTING.md) before opening a Pull Request.
- Track changes in [**CHANGELOG.md**](CHANGELOG.md).
- To report a security vulnerability privately, see [**SECURITY.md**](SECURITY.md).

---

## License

SlimDock is licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** — see [LICENSE](LICENSE) and [NOTICE](NOTICE) for full terms.

- All redistributions, modifications, derivative works, or modified network-accessible deployments **must preserve the original copyright notice (`maiductuan`)** and **disclose full corresponding source code under GNU AGPL-3.0**.
- Proprietary/closed-source rebranding or commercial redistribution without disclosing source under AGPL-3.0 is prohibited unless a separate commercial license is obtained from the author.
