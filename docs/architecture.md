# Kiến trúc kỹ thuật SlimDock

Tài liệu này mô tả kiến trúc nội bộ, các thành phần cốt lõi, luồng dữ liệu qua Windows Named Pipe và cấu trúc file/Registry của SlimDock.

---

## 1. Sơ đồ thành phần hệ thống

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

    subgraph WSL2["WSL2 VM (slimdock Alpine hoặc Distro có sẵn)"]
        StartSh["/usr/local/bin/start-slimdock.sh"]
        Containerd["containerd (/run/containerd/containerd.sock)"]
        Dockerd["dockerd (/var/run/docker.sock)"]
        Bridge["socat / docker system dial-stdio"]
    end

    ReactUI <-->|"Tauri invoke & events"| TauriCore
    TauriCore --> DockerAPI
    TauriCore --> Bootstrap
    DockerAPI -->|"npipe:////./pipe/slimdock_engine"| PipeProxy
    WinCLI -->|"npipe:////./pipe/docker_engine hoặc slimdock_engine"| PipeProxy
    PipeProxy -->|"ensure_awake() khi Sleeping/Stopped"| WslMgr
    WslMgr -->|"wsl.exe -d slimdock"| StartSh
    StartSh --> Containerd --> Dockerd
    PipeProxy <-->|"stdin/stdout half-close stream"| Bridge
    Bridge <-->|"UNIX-CONNECT"| Dockerd
```

---

## 2. Cấu trúc thư mục mã nguồn

```text
SlimDock/
├── src/                        # Frontend React 19 + TypeScript + Tailwind v4
│   ├── App.tsx                 # Điều phối tab, adaptive polling, Auto-Setup trigger
│   ├── api.ts                  # Wrapper gọi Tauri invoke() + formatBytes/TimeAgo
│   ├── types.ts                # Kiểu dữ liệu khớp với DTO từ Rust
│   ├── components/
│   │   ├── Sidebar.tsx         # Thanh điều hướng, trạng thái Engine, nút Wake/Sleep, Theme
│   │   └── SetupWizard.tsx     # Wizard Zero-to-Docker cho máy mới
│   └── pages/
│       ├── Dashboard.tsx       # Telemetry, VHDX vs Active bar, 1-click fstrim, Pipe status
│       ├── Containers.tsx      # Compose grouping, Logs, Exec, Inspect JSON
│       ├── Images.tsx          # Filter, Pull progress, Force Remove, Details Drawer
│       ├── Volumes.tsx         # Danh sách & xóa Volumes
│       ├── DiskOptimizer.tsx   # Sparse VHD toggle, Selective Prune & fstrim
│       └── Settings.tsx        # Readiness, WSL distro switch, .wslconfig, Startup, Pipes
└── src-tauri/                  # Backend Rust (Tauri 2)
    ├── Cargo.toml              # Dependencies tối giản + [profile.release] (LTO, strip)
    └── src/
        ├── lib.rs              # Khởi tạo Tauri, System Tray, --minimized, Window close hook
        ├── docker_api.rs       # Tất cả #[tauri::command] giao tiếp Docker & Environment
        ├── proxy.rs            # Named Pipe server, Wake-on-Connect, Auto-Sleep Watchdog
        └── engine/
            ├── mod.rs          # Trait RuntimeBackend, AppConfig, EngineMode, EngineState
            ├── config.rs       # Đọc/ghi config.json & parser bảo toàn .wslconfig
            ├── bootstrap.rs    # Kiểm tra & tự cài WSL2 (UAC), .wslconfig, Docker CLI, Startup
            ├── wsl.rs          # Triển khai WslBackend cho Windows (Alpine VM, fstrim, VHDX)
            ├── linux.rs        # Scaffold LinuxNativeBackend
            └── macos.rs        # Scaffold MacVzBackend
```

---

## 3. Windows Named Pipe Proxy & Wake-on-Connect (`proxy.rs`)

SlimDock không cần mở cổng TCP (`2375`) gây rủi ro bảo mật. Thay vào đó, backend mở hai Named Pipes cục bộ:

- **Pipe chính**: `\\.\pipe\slimdock_engine` — luôn lắng nghe để phục vụ cả UI (`bollard`) lẫn các CLI truyền `DOCKER_HOST=npipe:////./pipe/slimdock_engine`.
- **Pipe mặc định**: `\\.\pipe\docker_engine` — tự bind nếu `bind_default_docker_pipe = true` và chưa bị ứng dụng khác (như Docker Desktop) chiếm giữ; có thể thử bind lại ngay tại runtime qua `retry_default_pipe`.

### Cơ chế xử lý mỗi kết nối (`handle_pipe_connection`)

1. Tăng `active_connections` và gắn `ConnGuard` (khi kết nối đóng sẽ giảm biến đếm và gọi `touch_activity()` để bắt đầu đếm idle từ lúc lệnh CLI kết thúc).
2. Gọi `state.ensure_awake().await` (được khóa tuần tự bởi `wake_lock: Mutex<()>`): nếu Micro-VM đang `Sleeping` hoặc `Stopped`, hệ thống khởi động `containerd` + `dockerd` trước rồi mới chuyển tiếp dữ liệu.
3. Kiểm tra cache `distro_has_socat`: ưu tiên chạy `socat - UNIX-CONNECT:/var/run/docker.sock` (nhanh, nhẹ), fallback sang `docker system dial-stdio` nếu distro ngoài không có sẵn `socat`.
4. **Truyền hai chiều hỗ trợ Half-Close**:
   - Dùng `tokio::select!` trên hai future đã pin (`to_wsl` và `from_wsl`).
   - Khi client đóng chiều ghi (`to_wsl` xong), backend gọi `child_stdin.shutdown().await` và tiếp tục chờ tối đa **10 giây** cho `from_wsl` trả hết dữ liệu HTTP/stream về client trước khi kết thúc. Tránh hoàn toàn lỗi cụt response khi tải log hoặc inspect JSON lớn.

---

## 4. Vòng đời Alpine Micro-VM (`engine/wsl.rs`)

Khi provision `slimdock` Micro-VM:
1. Dò kiến trúc CPU (`x86_64` / `aarch64`), truy vấn `latest-releases.yaml` trên kênh `latest-stable` (fallback `v3.21`) của Alpine Linux, tải stream trực tiếp xuống file `.tmp` rồi `rename` atomic.
2. Thực thi `wsl.exe --import slimdock <vm_dir> <tar_path> --version 2` và bật ngay `wsl.exe --manage slimdock --set-sparse true`.
3. Cài đặt gói qua `apk add --no-cache docker docker-cli-compose docker-cli-buildx util-linux socat ca-certificates`.
4. Ghi `/etc/wsl.conf` (`systemd=false`, `automount` với `metadata`, `interop=true`), `/etc/docker/daemon.json` (log rotation + `containerd-snapshotter` + BuildKit GC), và `/usr/local/bin/start-slimdock.sh`.
5. `start-slimdock.sh` tách session bằng `setsid ... </dev/null`, chờ `/run/containerd/containerd.sock` sẵn sàng (tối đa 5 giây) rồi mới khởi chạy `dockerd`. Nếu timeout, backend tự đọc 20 dòng cuối `/var/log/dockerd.log` đưa vào thông báo lỗi.

---

## 5. Auto-Sleep Watchdog & Tối ưu Polling

- **Watchdog (`run_auto_sleep_watchdog`)**: Chạy định kỳ mỗi `30` giây. Chỉ gọi `WslBackend.sleep(&cfg)` (gửi `SIGTERM` cho `dockerd`/`containerd` rồi `wsl --terminate slimdock`) và reset `docker_client` + `cached_docker_version` khi:
  - `engine_mode == EngineMode::ManagedAlpine`
  - `auto_sleep_minutes > 0`
  - Thời gian từ lần `touch_activity()` cuối `>= auto_sleep_minutes * 60`
  - `active_connections == 0`
  - Số container đang chạy (`docker.list_containers(None)`) bằng `0`.
- **Tại sao UI polling không đánh thức VM đang ngủ & không phá Auto-Sleep**:
  1. Ở mỗi chu kỳ poll (`5s` khi `Running`, `15s` khi `Sleeping`/`Stopped`, tạm dừng khi `document.hidden === true`), frontend gọi `get_overview` trước. Khi trạng thái chưa phải `Running`, `get_overview` kiểm tra qua `WslBackend.status()` (`wsl.exe --list -v`) chứ **không** kết nối vào `PipeProxy`, nên không bao giờ vô tình đánh thức VM đang ngủ.
  2. Chỉ khi `engine_state == Running`, UI mới gọi `list_containers` / `list_images` / `list_volumes`. Các lệnh đọc này dùng lại client `bollard` đã pool sẵn trong `AppState.docker_client` (không tạo/đóng `ConnGuard` mới mỗi 5s) và cố ý không gọi `state.touch_activity()`.
- **Tối ưu trên Frontend & `AppState`**:
  - `AppState` giữ `minimize_to_tray: AtomicBool` để event đóng cửa sổ không cần `block_on` async lock.
  - `AppState` cache `cached_docker_version` để các lần poll `get_overview` không phải gọi `docker.version()` lặp lại.
  - Mọi `Command` trên Windows đều gắn cờ `CREATE_NO_WINDOW` (`0x08000000`) để không bao giờ nháy cửa sổ console đen.

---

## 6. Vị trí lưu dữ liệu & Registry trên Windows

| Thành phần | Vị trí / Khóa | Mục đích |
| :--- | :--- | :--- |
| Cấu hình SlimDock | `%LOCALAPPDATA%\SlimDock\config.json` | Lưu `engine_mode`, `auto_sleep_minutes`, `pending_setup_after_reboot`, v.v. |
| Cache tarball & archive | `%LOCALAPPDATA%\SlimDock\cache\` | Lưu `alpine-minirootfs-*.tar.gz`, `docker-*.zip` |
| Dữ liệu Micro-VM | `%LOCALAPPDATA%\SlimDock\vm\slimdock\ext4.vhdx` | Đĩa ảo WSL2 (Sparse VHD) của Micro-VM `slimdock` |
| Windows Docker CLI | `%LOCALAPPDATA%\SlimDock\bin\docker.exe` | Binary Docker CLI chính thức |
| Docker CLI Plugins | `%USERPROFILE%\.docker\cli-plugins\` | `docker-compose.exe`, `docker-buildx.exe` |
| Cấu hình WSL2 toàn cục | `%USERPROFILE%\.wslconfig` | Giới hạn RAM, CPU, Swap, `autoMemoryReclaim`, `sparseVhd` |
| User `PATH` | `HKCU\Environment\Path` (`REG_EXPAND_SZ`) | Thêm `%LOCALAPPDATA%\SlimDock\bin` không làm hỏng biến `%...%` |
| Khởi động cùng Windows | `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\SlimDock` | Chạy `"<path>\slimdock.exe" --minimized` khi bật tùy chọn |

---

## 7. Trừu tượng hóa đa nền tảng (`RuntimeBackend`)

`src-tauri/src/engine/mod.rs` định nghĩa trait `RuntimeBackend` (`status`, `start`, `stop`, `sleep`, `reclaim_disk`, `active_distro_name`):
- **Windows**: `WslBackend` (`wsl.rs`) — đã triển khai đầy đủ.
- **Linux**: `LinuxNativeBackend` (`linux.rs`) — kiểm tra `/var/run/docker.sock` (scaffold).
- **macOS**: `MacVzBackend` (`macos.rs`) — dự kiến cho Apple `Virtualization.framework` (scaffold).

---

## 8. Kiểm thử & Build

```powershell
# Kiểm tra TypeScript và bundle Vite
pnpm build

# Chạy toàn bộ unit tests Rust (không phụ thuộc WSL2 đang chạy)
cargo test --manifest-path src-tauri\Cargo.toml -- --skip live_named_pipe

# Chạy live Named Pipe smoke test (yêu cầu distro Ubuntu đang chạy Docker)
cargo test --manifest-path src-tauri\Cargo.toml live_named_pipe_proxy_smoke_test_readonly -- --nocapture

# Build ứng dụng release (.exe / .msi / NSIS)
pnpm tauri build
```
