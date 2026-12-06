# SlimDock Technical Architecture

This document details SlimDock's internal architecture, Windows Named Pipe proxy, Alpine Micro-VM lifecycle, Auto-Sleep Watchdog, and filesystem/Registry footprint.

---

## 1. Component Architecture

```mermaid
flowchart TD
    subgraph WindowsHost["Windows Host (User Space)"]
        ReactUI["React 19 + Tailwind CSS v4 (WebView2)"]
        TauriCore["Tauri 2 Core + System Tray"]
        DockerAPI["docker_api.rs (Bollard Client)"]
        PipeProxy["proxy.rs (Named Pipe Listener + Watchdog)"]
        Bootstrap["engine/bootstrap.rs (WSL2 + CLI + PATH + RAM Detect)"]
        WslMgr["engine/wsl.rs (WslBackend)"]
        WinCLI["Windows Docker CLI (docker.exe / compose / buildx)"]
    end

    subgraph WSL2["WSL2 VM (slimdock Alpine or Attached Distro)"]
        StartSh["/usr/local/bin/start-slimdock.sh"]
        Containerd["containerd (/run/containerd/containerd.sock)"]
        Dockerd["dockerd (/var/run/docker.sock)"]
        Bridge["socat / docker system dial-stdio"]
    end

    ReactUI <-->|"Tauri invoke & events"| TauriCore
    TauriCore --> DockerAPI
    TauriCore --> Bootstrap
    DockerAPI -->|"npipe:////./pipe/slimdock_engine"| PipeProxy
    WinCLI -->|"npipe:////./pipe/docker_engine or slimdock_engine"| PipeProxy
    PipeProxy -->|"ensure_awake() when Sleeping/Stopped"| WslMgr
    WslMgr -->|"wsl.exe -d slimdock"| StartSh
    StartSh --> Containerd --> Dockerd
    PipeProxy <-->|"stdin/stdout half-close stream"| Bridge
    Bridge <-->|"UNIX-CONNECT"| Dockerd
```

---

## 2. Source Tree Layout

```text
SlimDock/
├── src/                        # Frontend (React 19 + TypeScript + Tailwind CSS v4)
│   ├── App.tsx                 # Tab routing, adaptive polling, Auto-Setup prompt
│   ├── api.ts                  # Typed Tauri invoke() bindings + formatters
│   ├── types.ts                  # Frontend DTOs matching Rust structs
│   ├── components/
│   │   ├── Sidebar.tsx         # Navigation, Engine status pill, Wake/Sleep, Theme toggle
│   │   └── SetupWizard.tsx     # Zero-to-Docker first-run auto-setup modal
│   └── pages/
│       ├── Dashboard.tsx       # Telemetry, VHDX bar, 1-click fstrim, Pipe status
│       ├── Containers.tsx      # Compose grouping, Logs, Exec, Inspect JSON
│       ├── Images.tsx          # Filter, Pull progress, Force Remove, Details Drawer
│       ├── Volumes.tsx         # Volume list & removal
│       ├── DiskOptimizer.tsx   # Sparse VHD toggle, Selective Prune & fstrim
│       └── Settings.tsx        # Readiness badges, distro switch, .wslconfig, Startup, Pipes
└── src-tauri/                  # Backend (Rust + Tauri 2)
    ├── Cargo.toml              # Minimal Tokio features, zip crate, LTO release profile
    └── src/
        ├── lib.rs              # Tauri builder, System Tray, --minimized, window close hook
        ├── docker_api.rs       # All #[tauri::command] Docker & Environment endpoints
        ├── proxy.rs            # Named Pipe server, Wake-on-Connect, Auto-Sleep Watchdog
        └── engine/
            ├── mod.rs          # RuntimeBackend trait, AppConfig, EngineMode, EngineState
            ├── config.rs       # config.json persistence & non-destructive .wslconfig parser
            ├── bootstrap.rs    # WSL2 UAC installer, .wslconfig optimizer, CLI/PATH/Startup
            ├── wsl.rs          # Windows WslBackend (Alpine VM, fstrim, VHDX metrics)
            ├── linux.rs        # LinuxNativeBackend scaffold
            └── macos.rs        # MacVzBackend scaffold
```

---

## 3. Windows Named Pipe Proxy & Wake-on-Connect (`proxy.rs`)

SlimDock avoids exposing insecure TCP port `2375` and instead exposes two local Windows Named Pipes:

- **Primary pipe**: `\\.\pipe\slimdock_engine` — always bound for both the SlimDock UI (`bollard`) and external tools using `DOCKER_HOST=npipe:////./pipe/slimdock_engine`.
- **Default pipe**: `\\.\pipe\docker_engine` — bound when `bind_default_docker_pipe = true` and unoccupied by another runtime (such as Docker Desktop). Can be re-attempted at runtime via `retry_default_pipe` without restarting SlimDock.

### Per-Connection Lifecycle (`handle_pipe_connection`)

1. Increments `active_connections` and creates a `ConnGuard` (on drop, decrements `active_connections` and calls `touch_activity()` so the idle timer resets when a CLI command completes).
2. Calls `state.ensure_awake().await` (serialized via `wake_lock: Mutex<()>`): if the Micro-VM is `Sleeping` or `Stopped`, `WslBackend::start` boots `containerd` and `dockerd` before forwarding bytes.
3. Checks cached `distro_has_socat`: prefers `socat - UNIX-CONNECT:/var/run/docker.sock` inside WSL2, falling back to `docker system dial-stdio` on distros without `socat`.
4. **Bidirectional Half-Close Streaming**:
   - Uses `tokio::select!` over two pinned futures (`to_wsl` and `from_wsl`).
   - When the client half-closes its write stream (`to_wsl` completes), SlimDock calls `child_stdin.shutdown().await` and drains `from_wsl` for up to **10 seconds** so large JSON inspect responses and log streams are never truncated.

---

## 4. Alpine Micro-VM Lifecycle (`engine/wsl.rs`)

When provisioning the `slimdock` Micro-VM:
1. Detects host CPU architecture (`x86_64` / `aarch64`), resolves `latest-stable` (fallback `v3.21`) from Alpine's `latest-releases.yaml`, and streams the tarball atomically via a `.tmp` file before renaming.
2. Imports via `wsl.exe --import slimdock <vm_dir> <tar_path> --version 2` and sets `wsl.exe --manage slimdock --set-sparse true`.
3. Installs `docker docker-cli-compose docker-cli-buildx util-linux socat ca-certificates` via `apk add --no-cache`.
4. Writes `/etc/wsl.conf` (`systemd=false`, `automount` with `metadata`, `interop=true`), `/etc/docker/daemon.json` (log rotation + `containerd-snapshotter` + BuildKit GC), and `/usr/local/bin/start-slimdock.sh`.
5. `start-slimdock.sh` detaches `containerd` and `dockerd` with `setsid ... </dev/null`, polling `/run/containerd/containerd.sock` (up to 5s) before starting `dockerd`. On startup timeout, SlimDock tails the last 20 lines of `/var/log/dockerd.log` into the error message.

---

## 5. Auto-Sleep Watchdog & Polling Efficiency

- **Watchdog (`run_auto_sleep_watchdog`)**: Runs every `30` seconds and terminates `slimdock` (`SIGTERM` to `dockerd`/`containerd` followed by `wsl --terminate slimdock`, clearing `docker_client` and `cached_docker_version`) only when:
  - `engine_mode == EngineMode::ManagedAlpine`
  - `auto_sleep_minutes > 0`
  - Elapsed idle time since `touch_activity()` `>= auto_sleep_minutes * 60`
  - `active_connections == 0`
  - Running containers (`docker.list_containers(None)`) == `0`.
- **Why UI polling never wakes a sleeping VM or breaks Auto-Sleep**:
  1. Each frontend poll cycle (`5s` when `Running`, `15s` when `Sleeping`/`Stopped`, paused when `document.hidden === true`) calls `get_overview` first. When not `Running`, `get_overview` queries `WslBackend::status()` (`wsl.exe --list -v`) directly without touching `PipeProxy`, so sleeping VMs stay asleep.
  2. Only when `engine_state == Running` does the UI call `list_containers` / `list_images` / `list_volumes`. Those calls reuse the pooled `bollard` client in `AppState.docker_client` (without opening/closing per-request `ConnGuard` sessions) and do not call `touch_activity()`.
- **Zero console flashes**: Every `Command` / `AsyncCommand` spawned on Windows sets `CREATE_NO_WINDOW` (`0x08000000`).

---

## 6. Windows Filesystem & Registry Footprint

| Component | Path / Registry Key | Purpose |
| :--- | :--- | :--- |
| App configuration | `%LOCALAPPDATA%\SlimDock\config.json` | Stores `engine_mode`, `auto_sleep_minutes`, `pending_setup_after_reboot`, etc. |
| Download cache | `%LOCALAPPDATA%\SlimDock\cache\` | Caches `alpine-minirootfs-*.tar.gz` and `docker-*.zip` |
| Micro-VM disk | `%LOCALAPPDATA%\SlimDock\vm\slimdock\ext4.vhdx` | WSL2 Sparse VHD for the `slimdock` Micro-VM |
| Windows Docker CLI | `%LOCALAPPDATA%\SlimDock\bin\docker.exe` | Official standalone Docker CLI binary |
| Docker CLI Plugins | `%USERPROFILE%\.docker\cli-plugins\` | `docker-compose.exe` and `docker-buildx.exe` |
| Global WSL2 config | `%USERPROFILE%\.wslconfig` | Caps RAM, CPU, Swap, `autoMemoryReclaim`, `sparseVhd` |
| User `PATH` | `HKCU\Environment\Path` (`REG_EXPAND_SZ`) | Appends `%LOCALAPPDATA%\SlimDock\bin` safely without expanding `%...%` |
| Launch at startup | `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\SlimDock` | Runs `"<path>\slimdock.exe" --minimized` when enabled |

---

## 7. Cross-Platform `RuntimeBackend` Implementations

`src-tauri/src/engine/mod.rs` defines the `RuntimeBackend` trait (`active_distro_name`, `status`, `start`, `stop`, `sleep`, `reclaim_disk`) dispatched via `active_backend()`:

- **Windows (`WslBackend` in `engine/wsl.rs`)**: Manages the `slimdock` Alpine WSL2 Micro-VM or attached WSL2 distros (`WslDistro`), Named Pipe Proxy (`\\.\pipe\slimdock_engine` / `\\.\pipe\docker_engine`), NTFS Sparse VHD, `fstrim -v /`, and Registry startup (`HKCU\...\Run`).
- **macOS (`MacVzBackend` in `engine/macos.rs`)**: Manages a Lima Apple `Virtualization.framework` (`vmType: vz`, `virtiofs`, Rosetta) Micro-VM or attached external sockets (Colima/OrbStack/Rancher Desktop), Unix domain socket Wake-on-Connect proxy (`~/.slimdock/docker.sock` → `~/.lima/slimdock/sock/docker.sock`) with half-close draining, APFS sparse block accounting (`st_blocks * 512`) + `fstrim -v /`, and `~/Library/LaunchAgents/com.slimdock.desktop.plist`.
- **Linux (`LinuxNativeBackend` in `engine/linux.rs`)**: Connects natively to `/var/run/docker.sock` or rootless `$XDG_RUNTIME_DIR/docker.sock`, uses `systemctl`/`pkexec` for start/stop, leverages systemd socket-activation Sleep (stops `docker.service` while keeping `docker.socket` alive), merges `/etc/docker/daemon.json` safely, and writes `~/.config/autostart/slimdock.desktop`.

---

## 8. Testing & Building

```powershell
# Type-check & build frontend bundle
pnpm build

# Run Rust unit tests (offline/headless safe)
cargo test --manifest-path src-tauri\Cargo.toml -- --skip live_named_pipe

# Run live Named Pipe smoke test (requires an active Ubuntu WSL2 distro with Docker)
cargo test --manifest-path src-tauri\Cargo.toml live_named_pipe_proxy_smoke_test_readonly -- --nocapture

# Build production executable & NSIS/MSI installers
pnpm tauri build
```
