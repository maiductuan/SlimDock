# Hướng dẫn Cài đặt & Sử dụng SlimDock

Tài liệu này hướng dẫn bạn cài đặt SlimDock từ con số 0 (máy Windows trắng chưa có gì), gắn vào distro WSL2 có sẵn, dùng song song với Docker Desktop, và sử dụng toàn bộ các màn hình chức năng.

---

## 1. Yêu cầu hệ thống

- **Hệ điều hành**: Windows 10 (64-bit, build `19041` trở lên) hoặc Windows 11 (64-bit).
- **Phần cứng**: CPU hỗ trợ ảo hóa (Intel VT-x / AMD-V) đã được bật trong BIOS/UEFI.
- **Kết nối mạng**: Cần Internet trong lần đầu chạy Auto-Setup để tải Alpine Linux minirootfs (~3.5 MB), các gói Docker Engine (`apk`) và Windows Docker CLI.
- **Quyền hạn**: Chỉ cần quyền Administrator (UAC) **duy nhất 1 lần** nếu máy chưa cài WSL2. Các bước cài Alpine Micro-VM, Docker CLI và vận hành hàng ngày chạy dưới quyền user bình thường.

---

## 2. Ba kịch bản thiết lập phổ biến

### Kịch bản A: Máy Windows mới chưa cài WSL2 hay Docker (Zero-to-Docker)

Khi mở SlimDock lần đầu trên máy trắng, màn hình **SlimDock Zero-to-Docker Auto-Setup** (`SetupWizard`) sẽ tự động bật lên và kiểm tra 4 mục:

1. **Windows Subsystem for Linux (WSL2)**
2. **Anti-Bloat `.wslconfig` (RAM Cap & Sparse VHD)**
3. **Docker Engine (Alpine Micro-VM)**
4. **Windows Docker CLI, Compose & PATH**

**Các bước thực hiện:**

0. Mở ứng dụng **SlimDock** (cài từ bộ cài `.exe` / `.msi` trong `src-tauri/target/release/bundle/` sau khi build bằng `pnpm tauri build`, hoặc chạy dev bằng `pnpm tauri dev`).
1. Nếu mục **WSL2** báo chưa cài:
   - Bấm **Auto-Install WSL2 (Admin UAC)** và chọn **Yes** trên hộp thoại UAC của Windows.
   - SlimDock tự chạy `wsl.exe --install --no-distribution` (hoặc tự fallback sang `dism.exe` bật `Microsoft-Windows-Subsystem-Linux` + `VirtualMachinePlatform` + `wsl.exe --set-default-version 2`).
   - **Trường hợp Windows yêu cầu khởi động lại**: SlimDock sẽ hiện thông báo *Windows Reboot Required* và tự lưu trạng thái chờ. Bạn chỉ cần **Restart Windows**, mở lại SlimDock, wizard sẽ tự hiện lại ở bước tiếp theo.
   - **Trường hợp WSL2 kích hoạt được ngay không cần reboot**: SlimDock tự động chuyển thẳng sang bước cài VM & CLI.
2. Khi WSL2 đã sẵn sàng, bấm **1-Click Auto-Setup Everything**:
   - **Bước 1 — Tối ưu `.wslconfig`**: Tạo (hoặc bổ sung an toàn) file `%USERPROFILE%\.wslconfig` với mức giới hạn RAM = **25% tổng RAM máy** (trong khoảng `2GB` – `6GB`), `swap=1GB`, `autoMemoryReclaim=gradual`, `sparseVhd=true`.
   - **Bước 2 — Tạo `slimdock` Alpine Micro-VM**: Tải Alpine Linux `latest-stable` minirootfs, import vào `%LOCALAPPDATA%\SlimDock\vm\slimdock`, bật **Sparse VHD**, cài `docker`, `docker-cli-compose`, `docker-cli-buildx`, `util-linux` (`fstrim`), `socat`, ghi `/etc/wsl.conf` và `/etc/docker/daemon.json` chống phình đĩa, rồi khởi động `dockerd`.
   - **Bước 3 — Cài Windows Docker CLI**: Tải bản stable mới nhất của `docker.exe` vào `%LOCALAPPDATA%\SlimDock\bin`, tải `docker-compose.exe` và `docker-buildx.exe` vào `%USERPROFILE%\.docker\cli-plugins`, thêm thư mục `bin` vào User `PATH` (`HKCU\Environment\Path`) và phát tín hiệu `WM_SETTINGCHANGE`.
3. **Kiểm tra & chạy dự án**: Mở một cửa sổ PowerShell hoặc Command Prompt **mới** (để nhận `PATH` mới), kiểm tra CLI và chạy thử `docker compose up` trong thư mục dự án có file `compose.yaml` / `docker-compose.yml`:
   ```powershell
   docker version
   docker compose version
   docker ps
   # Sau đó vào thư mục dự án của bạn:
   # cd path\to\your-project
   # docker compose up -d
   ```

---

### Kịch bản B: Máy đã có sẵn WSL2 (VD: Ubuntu) cài sẵn Docker

Nếu bạn đã cài Docker bên trong một distro WSL2 như `Ubuntu` và không muốn di chuyển image/container cũ:

1. Ở lần chạy đầu tiên không có file config cũ, SlimDock tự phát hiện distro WSL2 đang chạy có cài Docker và tự động chọn ở chế độ `WslDistro("<tên_distro>")`.
2. Hoặc bạn có thể vào tab **Engine & VM** → mục **Detected WSL2 Distributions** → bấm **Attach** vào distro bạn muốn.
3. Nếu máy chưa có `docker.exe` bản Windows (hoặc thiếu `compose`), bấm **Install / Update Docker CLI** trong **Engine & VM** (hoặc nút **Attach to `<distro>` + Install CLI** trên Setup Wizard).
4. **Cách vận hành & cam kết an toàn ở chế độ `WslDistro`**:
   - Distro của bạn cần cài sẵn Docker Engine (`/var/run/docker.sock`) và gói `util-linux` nếu muốn dùng `fstrim` (có sẵn mặc định trên Ubuntu/Debian).
   - Khi bấm **Start Engine**, nếu `dockerd` chưa chạy bên trong distro, SlimDock thử gọi `systemctl start docker` hoặc `service docker start`.
   - Các nút **Sleep** hoặc **Stop** ở chế độ `WslDistro` sẽ **không bao giờ** chạy `wsl --terminate` lên distro Ubuntu/Debian của bạn để tránh ngắt phiên terminal WSL đang mở. (Chế độ **Auto-Sleep 0% CPU** chỉ áp dụng cho Micro-VM `slimdock` chuyên dụng.)
   - *Ngoại lệ lưu ý*: Thao tác **Enable Sparse (Re-mounts VM)** trong **Disk Optimizer** bắt buộc chạy `wsl --terminate <distro>` một lần để WSL2 áp dụng cờ Sparse lên `ext4.vhdx`.

---

### Kịch bản C: Dùng song song với Docker Desktop

SlimDock luôn lắng nghe trên pipe chính `\\.\pipe\slimdock_engine` và cố gắng lắng nghe thêm trên pipe mặc định `\\.\pipe\docker_engine` (nếu tùy chọn **Bind default `\\.\pipe\docker_engine` Named Pipe** được bật).

- **Khi Docker Desktop đang chạy**: Docker Desktop đã giữ quyền sở hữu `\\.\pipe\docker_engine`, nên pipe mặc định trên SlimDock sẽ hiển thị trạng thái `STANDBY`. Bạn vẫn dùng Windows CLI trỏ thẳng vào SlimDock bằng biến môi trường `DOCKER_HOST` *(lưu ý biến này chỉ có hiệu lực trong phiên terminal hiện tại; nếu muốn cố định giữa các phiên hãy thêm vào Windows User Environment Variables hoặc tạo Docker context)*:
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
  - *(Lưu ý: Nếu bạn gõ lệnh `docker` từ bên trong shell Linux WSL2, Linux CLI dùng socket `/var/run/docker.sock` nội bộ thay vì Windows `npipe://`. Ngoài ra nếu máy đã có `docker.exe` của Docker Desktop trong System `PATH`, Windows ưu tiên System `PATH` trước User `PATH`, và `docker.exe` đó vẫn tương thích hoàn toàn với `DOCKER_HOST` trỏ về SlimDock.)*
- **Khi bạn tắt Docker Desktop**: Vào **Engine & VM** → bấm **Retry `docker_engine` Pipe** (hoặc lưu lại cấu hình) để SlimDock tiếp quản `\\.\pipe\docker_engine` ngay lập tức mà không cần khởi động lại app.

---

## 3. Hướng dẫn sử dụng các màn hình

### Dashboard
- Hiển thị trạng thái Engine (`Running`, `Sleeping`, `Stopped`, `NotInstalled`, `Provisioning`), số container đang chạy, số image/volume, và kích thước thực tế của file `ext4.vhdx` trên Windows so với dữ liệu Docker đang sử dụng.
- **1-Click Disk Shrink (`fstrim`)**: Bấm nút **Reclaim Disk Now** để thu hồi ngay các block trống trên `ext4.vhdx` về lại ổ NTFS của Windows.
- **Windows Named Pipe Bridge**: Theo dõi trạng thái `LISTENING` / `STANDBY` của cả 2 named pipes.
- Nếu môi trường chưa đầy đủ, banner **Environment Auto-Setup Required** sẽ xuất hiện ở trên cùng kèm nút **Open Auto-Setup**.

### Containers
- **Gom nhóm theo Docker Compose (`Group Compose`)**: Các container thuộc cùng một `com.docker.compose.project` được gộp thành một app. Bạn có thể **Start App**, **Restart** hoặc **Stop App** cho toàn bộ stack chỉ bằng 1 lần bấm.
- **Tìm kiếm & Lọc**: Lọc nhanh theo `All / Running / Stopped` hoặc tìm theo tên container, image, short ID, tên project Compose.
- **Click copy Port URL**: Bấm trực tiếp vào badge port (ví dụ `8080:80`) để copy nhanh `http://localhost:8080`.
- **Ngăn kéo chi tiết Container** (bấm vào tên container hoặc nút **Logs**):
  - **Logs**: Tùy chọn xem `100 / 150 / 300 / 500` dòng cuối kèm timestamp và nút **Copy**.
  - **Exec**: Chạy trực tiếp lệnh `sh -c <command>` bên trong container.
  - **Inspect**: Xem toàn bộ JSON inspect cấu hình container.

### Images
- **Tìm kiếm & Pull**: Lọc danh sách image local theo tên/tag/ID hoặc nhập tên image (ví dụ `alpine:latest`) để Pull với thanh tiến trình realtime.
- **Xem chi tiết Image (Image Details)**: Bấm vào bất kỳ dòng image nào hoặc bấm nút **Details** để mở ngăn kéo gồm 3 tab:
  - **Overview**: Platform (`os/arch`), Size, Created, WorkingDir, User, Copy Image ID, Tags/Digests, danh sách **Containers đang sử dụng image này**, `ENTRYPOINT`/`CMD`/`PORTS`/`VOLUMES`, bảng **Environment Variables** (có nút Copy ENV) và **Labels**.
  - **Layers**: Liệt kê từng layer từ mới đến cũ kèm dung lượng, thanh tỉ lệ kích thước (tô màu cam với các layer nặng `>= 50 MB`) và lệnh Dockerfile đã làm sạch để dễ nhận ra nguyên nhân phình image.
  - **Inspect JSON**: Toàn bộ dữ liệu `docker inspect` thô và nút Copy JSON.
- **Xóa & Force Remove**: Nếu xóa thường thất bại vì image đang được container tham chiếu, thanh báo lỗi sẽ hiện nút **Force Remove** để xử lý nhanh.

### Volumes
- Liệt kê các Docker volumes hiện có, driver, dung lượng (nếu có) và mountpoint, hỗ trợ xóa từng volume không còn dùng.

### Disk Optimizer
- Thanh phân bổ trực quan chia rõ: **Images**, **Containers RW**, **Volumes**, **Build Cache**, và **VHDX Overhead** (dung lượng đĩa ảo bị phình do block đã xóa nhưng chưa trả về NTFS).
- **Sparse VHD Toggle**: Bật/tắt chế độ Sparse VHD trực tiếp trên distro đang chọn (`wsl --manage <distro> --set-sparse`).
- **Selective Prune & Shrink**: Tích chọn từng loại rác cần dọn (Stopped containers, Dangling images, All unused images, BuildKit build cache, Unused anonymous volumes) và tùy chọn tự động chạy `fstrim -v /` ngay sau khi prune.

### Engine & VM (Settings) & System Tray
- **Environment & Windows CLI Readiness**: Xem nhanh 6 chỉ số (`WSL2`, `.wslconfig`, `Engine VM`, `docker.exe`, `compose`, `User PATH`), nút **Install / Update Docker CLI** và **Auto-Setup / Repair Wizard**.
- **Global WSL2 Resource Caps (`.wslconfig`)**: Chỉnh `memory`, `processors`, `swap`, bật/tắt `sparseVhd=true`, cấu hình `Auto-Sleep (minutes, 0=off)`, `Minimize window to System Tray on close`, `Bind default \\.\pipe\docker_engine`, và **Launch SlimDock minimized at Windows startup**.
- **System Tray**: Click phải biểu tượng khay hệ thống để **Open SlimDock**, **Start Engine**, **Sleep Engine (0% CPU)**, **Reclaim Disk (`fstrim`)**, hoặc **Quit SlimDock**. *(Lưu ý: Khác với Auto-Sleep chỉ ngủ khi 0 container đang chạy, bấm thủ công **Sleep Engine** ở chế độ `ManagedAlpine` sẽ dừng `dockerd` và terminate Micro-VM ngay lập tức.)*
