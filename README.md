# SlimDock

**Docker Desktop thay thế siêu nhẹ cho Windows WSL2 — giải quyết triệt để tình trạng ngốn RAM/CPU nền, phình đĩa ảo `ext4.vhdx` hàng chục GB và cài đặt rườm rà trên máy mới.**

Được xây dựng bằng **Tauri 2 (Rust backend + WebView2 hệ thống)** và **React 19**, SlimDock đóng gói một **Alpine Linux Micro-VM** tối giản (~3.5 MB tải về, ~45 MB rootfs) tích hợp sẵn **Auto-Sleep 0% CPU**, **Sparse VHD + 1-Click `fstrim`**, **Anti-Bloat Engine Hygiene**, và **Zero-to-Docker Auto-Setup** cho máy trắng chưa cài gì.

---

## Tại sao SlimDock ra đời?

Docker Desktop trên Windows truyền thống thường gặp 4 nút thắt lớn:

1. **Phình ổ cứng (`ext4.vhdx` Bloat)**: Khi xóa image, container hoặc build cache bên trong WSL2, file đĩa ảo `ext4.vhdx` trên NTFS **không tự thu nhỏ lại** — dễ dàng chiếm 30–100+ GB dù dữ liệu thực tế chỉ còn vài GB.
2. **Ngốn RAM & CPU nền (`vmmemWSL` + Electron)**: VM Linux chạy ngầm liên tục ngay cả khi không có container nào đang chạy, cộng thêm giao diện Electron tiêu tốn hàng trăm MB RAM.
3. **Rác tích tụ âm thầm**: Log container (`json-file`) mặc định không giới hạn kích thước, BuildKit build cache phình không phanh, và khó biết layer nào trong image đang chiếm dung lượng lớn.
4. **Cài đặt phức tạp trên máy mới**: Developer phải tự bật WSL2, tự viết `.wslconfig`, tự cài Docker Engine trong Linux hoặc cài bộ Docker Desktop nặng nề, rồi cấu hình biến môi trường CLI.

**SlimDock xử lý trực tiếp từng điểm nghẽn này ngay từ thiết kế mặc định.**

---

## So sánh nhanh: Docker Desktop vs SlimDock

| Tiêu chí | Docker Desktop (Windows) | SlimDock |
| :--- | :--- | :--- |
| **Giao diện & Runtime** | Electron (nhúng Chromium + Node.js) | **Tauri 2** (WebView2 sẵn có của Windows + Rust native) |
| **Hệ điều hành VM** | LinuxKit (~nhiều GB) | **Alpine Linux minirootfs** (~3.5 MB tải về, ~45 MB rootfs) |
| **Khi không chạy container** | VM & daemon vẫn chạy nền | **Auto-Sleep (0% CPU)** — tự tắt Micro-VM sau N phút rảnh |
| **Tự đánh thức khi dùng CLI** | Không cần (luôn chạy) | **Wake-on-Connect** qua Windows Named Pipe Proxy |
| **Thu hồi đĩa ảo `ext4.vhdx`** | Phải chạy tay `Optimize-VHD` / `diskpart` | **Sparse VHD mặc định + nút 1-Click `fstrim -v /`** |
| **Giới hạn log & Build Cache** | Cần tự cấu hình `daemon.json` | **Cấu hình sẵn**: log rotation `10m × 3`, BuildKit GC `2GB` |
| **Giới hạn RAM WSL2** | Chỉnh thủ công `.wslconfig` | **Tự tính 25% RAM host (2–6 GB)** + `autoMemoryReclaim=gradual` |
| **Máy trắng chưa có WSL2/Docker** | Cài bộ cài lớn | **1-Click Zero-to-Docker Auto-Setup** (WSL2 + VM + CLI + PATH) |
| **Dùng với WSL2 Ubuntu có sẵn** | Tích hợp WSL Integration | **Attach trực tiếp** vào distro sẵn có, không di dời dữ liệu |

---

## Tính năng nổi bật

- **Zero-to-Docker Auto-Setup (Cho máy trắng hoàn toàn)**:
  - Tự kiểm tra WSL2, `.wslconfig`, Micro-VM và Windows Docker CLI (`docker.exe`, `docker compose`, `docker buildx`, User `PATH`).
  - Tự xin quyền Administrator (UAC) cài WSL2, phát hiện máy cần reboot và tự nối tiếp quy trình sau khi khởi động lại.
  - Tự tải `docker.exe`, `docker-compose.exe`, `docker-buildx.exe` bản chính thức và thêm vào `HKCU\Environment\Path` an toàn (dạng `REG_EXPAND_SZ`).
- **Auto-Sleep (0% CPU) & Wake-on-Connect**:
  - Watchdog theo dõi thông minh: chỉ ngủ khi hết thời gian chờ (mặc định 10 phút), không có CLI đang kết nối và **0 container đang chạy**.
  - Các lệnh đọc dữ liệu hiển thị UI không làm reset đồng hồ nghỉ.
  - Khi gõ `docker ps` hoặc `docker compose up` từ terminal, Named Pipe Proxy tự động đánh thức Micro-VM và chuyển tiếp kết nối mượt mà.
- **Disk Optimizer & Anti-Bloat Hygiene**:
  - Trực quan hóa dung lượng thực tế của `ext4.vhdx` so với Images, Containers RW, Volumes, Build Cache và **VHDX Overhead** (phần đĩa ảo phình dư).
  - Bật/tắt **Sparse VHD** trực tiếp, dọn chọn lọc (containers, dangling/unused images, build cache, volumes) kèm tự động chạy `fstrim -v /` trả dung lượng về NTFS ngay lập tức.
- **Quản lý Containers, Images, Volumes đầy đủ**:
  - **Containers**: Gom nhóm theo **Docker Compose project** (Start/Stop/Restart cả app chỉ với 1 click), click badge port để copy `http://localhost:<port>`, xem Logs (tùy chọn 100–500 dòng + Copy), chạy lệnh `Exec`, và xem Inspect JSON.
  - **Images**: Tìm kiếm, Pull theo dõi tiến trình realtime, Force Remove, và ngăn kéo **Image Details** gồm **Overview** (metadata, container đang dùng, ENV, Labels), **Layers** (biểu đồ kích thước từng layer + lệnh Dockerfile) và **Inspect JSON**.
  - **System Tray & Khởi động cùng Windows**: Thu nhỏ xuống khay hệ thống (0% tốn giao diện), hỗ trợ khởi động ẩn (`--minimized`) cùng Windows.

---

## Kiến trúc tổng quan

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

## Bắt đầu nhanh

### Cách 1: Cài đặt & chạy trên máy Windows sạch
1. Mở **SlimDock** (từ bộ cài `.exe` / `.msi` tạo bởi `pnpm tauri build` ở `src-tauri/target/release/bundle/`, hoặc chạy từ nguồn qua `pnpm tauri dev`).
2. Nếu máy chưa có WSL2, Docker Engine hoặc Docker CLI, hộp thoại **SlimDock Zero-to-Docker Auto-Setup** sẽ tự mở ra:
   - Bấm **Auto-Install WSL2 (Admin UAC)** nếu chưa bật WSL2 (khởi động lại Windows nếu được yêu cầu).
   - Bấm **1-Click Auto-Setup Everything** để SlimDock tự tối ưu `.wslconfig`, cài `slimdock` Alpine Micro-VM và cài `docker.exe` + `docker compose` + `docker buildx` vào `PATH`.
3. Mở một cửa sổ PowerShell/Terminal mới và chạy thử:
   ```powershell
   docker version
   docker compose version
   docker run --rm alpine:latest echo "SlimDock Ready!"
   ```
   *(Để chạy stack của dự án, `cd` vào thư mục chứa `compose.yaml` / `docker-compose.yml` và chạy `docker compose up`.)*

### Cách 2: Build & chạy từ mã nguồn (Development)
Yêu cầu: **Node.js 20+**, **pnpm**, **Rust toolchain (`cargo` / `rustc`)**, và **Microsoft Visual Studio C++ Build Tools** (WebView2 có sẵn trên Windows 10/11).

```powershell
# 1. Cài đặt dependencies frontend
pnpm install

# 2. Chạy chế độ dev (Tauri + Vite HMR)
pnpm tauri dev

# 3. Kiểm tra unit tests backend Rust (bỏ qua live smoke test nếu không có distro Ubuntu chạy sẵn)
cargo test --manifest-path src-tauri\Cargo.toml -- --skip live_named_pipe

# 4. Build bộ cài release tối ưu dung lượng (LTO + strip)
pnpm tauri build
```

---

## Hệ thống tài liệu

- [**Hướng dẫn cài đặt & sử dụng (Getting Started)**](docs/getting-started.md) — Chi tiết cài đặt cho máy trắng, gắn vào WSL2 Ubuntu có sẵn, chạy song song Docker Desktop và hướng dẫn từng màn hình.
- [**Tối ưu Disk & Resource (Disk & Resource Optimization)**](docs/disk-and-resource-optimization.md) — Giải thích 6 nguyên nhân Docker nặng máy/phình đĩa và cơ chế SlimDock xử lý triệt để.
- [**Kiến trúc kỹ thuật (Architecture)**](docs/architecture.md) — Chi tiết Named Pipe Proxy, vòng đời Alpine Micro-VM, Auto-Sleep Watchdog, đường dẫn file/Registry và build pipeline.
- [**Xử lý sự cố & FAQ (Troubleshooting)**](docs/troubleshooting.md) — Cách xử lý nhanh các lỗi WSL2, `PATH`, xung đột pipe `docker_engine`, `fstrim` không giảm dung lượng và cách gỡ bỏ sạch.

---

## Hỗ trợ nền tảng & Lộ trình

- **Windows 10 (build 19041+) / Windows 11 (WSL2)**: Đã hoàn thiện đầy đủ (`WslBackend` + `bootstrap`).
- **Linux Native (`/var/run/docker.sock`) & macOS (`Apple Virtualization.framework`)**: Đã tách sẵn interface `RuntimeBackend` trong `src-tauri/src/engine/`, đang ở trạng thái scaffold cho các phiên bản tiếp theo.

---

## Giấy phép (License)

SlimDock được phát hành mã nguồn mở theo giấy phép **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** — xem chi tiết trong [LICENSE](LICENSE) và [NOTICE](NOTICE).

- Mọi bản phân phối lại, bản chỉnh sửa, đóng gói lại hoặc cung cấp qua dịch vụ mạng đều **bắt buộc giữ nguyên thông báo bản quyền gốc (`maiductuan`)** và **công khai toàn bộ mã nguồn tương ứng dưới cùng giấy phép GNU AGPL-3.0**.
- Không cho phép sao chép, đổi tên thương hiệu (rebrand) thành phần mềm đóng mã nguồn hoặc phân phối thương mại độc quyền nếu chưa có giấy phép thương mại riêng từ tác giả.
