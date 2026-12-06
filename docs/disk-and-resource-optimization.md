# Disk & Resource Optimization in SlimDock

This document explains the **six primary causes of Docker disk bloat and resource drain on Windows** and how SlimDock eliminates each one by design.

---

## 1. Why Traditional Docker Setups Bloat Disk & Drain Resources

1. **`ext4.vhdx` grows monotonically and never shrinks**: WSL2 stores the Linux filesystem inside a virtual hard disk (`ext4.vhdx`) on Windows NTFS. Running `docker rmi` or `docker system prune` frees ext4 blocks inside Linux, but NTFS never reclaims them automatically — leaving 30–100+ GB allocated on your SSD.
2. **`vmmemWSL` holds background RAM & CPU continuously**: By default, WSL2 can claim up to 50% of host RAM and keeps background daemons running even when zero containers are active.
3. **Electron UI overhead**: Desktop Docker wrappers built on Electron bundle Chromium and Node.js, consuming hundreds of megabytes of RAM just to display the dashboard.
4. **Unbounded container logs (`json-file`)**: A noisy or crash-looping container can silently write tens of gigabytes of JSON logs inside `/var/lib/docker/containers`.
5. **Unchecked BuildKit build cache**: Repeated `docker build` runs accumulate multi-gigabyte intermediate layer caches unless garbage collection is configured.
6. **Opaque image layer sizes**: Standard lists only show total image size (e.g., 1.2 GB), making it tedious to pinpoint which `RUN` or `COPY` step in a `Dockerfile` caused the bloat.

---

## 2. How SlimDock Solves Each Bottleneck

### 2.1. Eliminating Disk Bloat: Sparse VHD + 1-Click `fstrim`

- **Sparse VHD enabled by default**:
  - During `slimdock` Micro-VM provisioning, SlimDock executes `wsl.exe --manage slimdock --set-sparse true` and sets `sparseVhd=true` under `[experimental]` in `%USERPROFILE%\.wslconfig`.
  - In **Disk Optimizer**, SlimDock inspects the NTFS `FILE_ATTRIBUTE_SPARSE_FILE` flag (`Sparse VHD: ON/OFF`) on any WSL2 distro and lets you toggle it in one click. *(Enabling Sparse temporarily shuts down the target distro once so WSL2 can remount the VHDX with sparse support, then wakes it back up if active.)*
- **1-Click `fstrim -v /` & VHDX Overhead tracking**:
  - SlimDock resolves the exact `ext4.vhdx` path from the Windows Registry (`HKCU\Software\Microsoft\Windows\CurrentVersion\Lxss\<GUID>\BasePath`) and compares it with Docker `/system/df` to calculate **VHDX Overhead** (`vhdx_size_bytes - docker_active_bytes`).
  - Clicking **Reclaim Disk Now** (Dashboard), **Run `fstrim` Only** / **Prune & Trim Now** (Disk Optimizer), or **Reclaim Disk (`fstrim`)** (System Tray) runs `fstrim -v /` inside WSL2 (using pre-installed `util-linux`) and reports exact NTFS bytes reclaimed.
- **Accurate reclaimable reporting**:
  - `docker_reclaimable_bytes` accounts for unused images (`containers == 0`), unreferenced volumes (`ref_count == 0`), and unused BuildKit cache (`in_use != true`), and `prune_storage` measures exact BuildKit cache bytes freed before/after `docker builder prune -af`.

---

### 2.2. Dropping Idle RAM & CPU to 0%: Auto-Sleep & `.wslconfig` Tuning

- **Auto-Sleep (0% CPU) for `slimdock` Micro-VM**:
  - After the configured idle window (default `10` minutes via `auto_sleep_minutes`, or `0` to disable), the **Auto-Sleep Watchdog** (30-second interval) gracefully stops `dockerd` and `containerd` and runs `wsl --terminate slimdock` when all **three safety conditions** hold:
    1. Engine mode is `ManagedAlpine` (`slimdock` Micro-VM).
    2. Idle elapsed time `>= auto_sleep_minutes` and `active_connections == 0`.
    3. **Zero running containers** (`docker.list_containers(None)` is empty). Auto-Sleep **never** stops running containers (whereas manually clicking **Sleep Engine** stops the Micro-VM immediately).
  - Read-only UI polling commands (`list_containers`, `list_images`, `list_volumes`, `get_disk_overview`, `get_container_logs`, `inspect_container`) intentionally do **not** reset the idle timer; only active mutations and Named Pipe CLI sessions refresh it.
- **Host-aware `.wslconfig` resource caps**:
  - During initial auto-setup, SlimDock queries physical RAM via `GlobalMemoryStatusEx` and calculates `memory` = **25% of host RAM clamped to `2GB`–`6GB`** (e.g., 8 GB host → `2GB`, 16 GB host → `4GB`, 32+ GB host → `6GB`), alongside `swap=1GB`, `autoMemoryReclaim=gradual`, and `sparseVhd=true`.
  - If `%USERPROFILE%\.wslconfig` already exists, SlimDock preserves your custom `memory`/`processors`/`swap` values and unrelated INI sections while ensuring `sparseVhd=true` and `autoMemoryReclaim` are enabled.

---

### 2.3. Minimal Runtime Footprint: Tauri 2 + Rust + Alpine Minirootfs

- **Tauri 2 + OS WebView2 instead of Electron**: Zero bundled Chromium or Node.js runtime. Release builds in `src-tauri/Cargo.toml` enable `opt-level = "s"`, `lto = true`, `codegen-units = 1`, `panic = "abort"`, and `strip = true`, producing a ~6.93 MiB binary and ~2.48 MiB NSIS installer.
- **Alpine Linux Micro-VM**: Downloads `alpine-minirootfs` (~3.5 MB) from official Alpine `latest-stable` mirrors, installs only `docker`, `docker-cli-compose`, `docker-cli-buildx`, `util-linux`, `socat`, and `ca-certificates`, and disables `systemd` in `/etc/wsl.conf`.
- **Visibility-aware adaptive polling**:
  - Polls every `5s` when `Running`, backs off to `15s` when `Sleeping`/`Stopped`, and **pauses completely when hidden in the System Tray** (`document.hidden === true`).
  - Caches `docker.version()` in `AppState.cached_docker_version` and only queries `/system/df` on Dashboard/Disk Optimizer visits or explicit refreshes.

---

### 2.4. Anti-Bloat Engine Hygiene (`/etc/docker/daemon.json`)

When provisioning the `slimdock` Micro-VM, SlimDock writes `/etc/docker/daemon.json` automatically:

```json
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "10m",
    "max-file": "3"
  },
  "features": {
    "buildkit": true,
    "containerd-snapshotter": true
  },
  "builder": {
    "gc": {
      "enabled": true,
      "defaultKeepStorage": "2GB"
    }
  },
  "hosts": ["unix:///var/run/docker.sock"]
}
```

- Container JSON logs are capped at **30 MB per container** (`10m × 3` rotated files).
- **BuildKit GC** retains `2GB` by default instead of growing unbounded.
- **`containerd-snapshotter`** provides cleaner layer storage and reclamation.

---

### 2.5. Layer-Level Image Inspection (`Images → Details → Layers`)

Opening any image's **Layers** tab displays each layer's size, relative width bar (highlighting heavy layers `>= 50 MB` in amber), timestamp, and cleaned Dockerfile command so you can spot oversized build steps immediately.

---

## 3. Long-Term Hygiene Checklist

1. Keep **Auto-Sleep** enabled (default `10` min) and **Minimize window to System Tray on close** checked.
2. Confirm **Sparse VHD: ON** in **Disk Optimizer** (especially if attaching an older Ubuntu WSL2 distro).
3. Run **Prune & Trim Now** in **Disk Optimizer** after finishing large projects or multi-image builds.
4. Run `wsl --shutdown` once after changing RAM or CPU caps in **Engine & VM** so `.wslconfig` takes full effect.
