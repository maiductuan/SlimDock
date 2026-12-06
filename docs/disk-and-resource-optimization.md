# Tối ưu Disk & Resource trong SlimDock

Tài liệu này phân tích **6 nguyên nhân cốt lõi khiến Docker trên Windows ngốn đĩa cứng và tài nguyên hệ thống**, đồng thời giải thích chính xác từng cơ chế mà SlimDock sử dụng để xử lý triệt để các vấn đề đó.

---

## 1. Tại sao Docker truyền thống lại nặng và phình đĩa?

1. **Đĩa ảo `ext4.vhdx` chỉ phình ra, không tự thu nhỏ**: WSL2 lưu toàn bộ filesystem Linux vào file `ext4.vhdx` trên Windows NTFS. Khi bạn chạy `docker rmi` hoặc `docker system prune`, ext4 bên trong Linux đánh dấu các block là trống, nhưng Windows NTFS không biết nên file `ext4.vhdx` vẫn giữ nguyên kích thước đỉnh (30–100+ GB).
2. **`vmmemWSL` ngốn RAM & CPU nền liên tục**: Máy ảo Linux mặc định có thể chiếm tới 50% tổng RAM vật lý (hoặc hơn trên các bản Windows cũ) và tiếp tục chạy daemon ngầm ngay cả khi bạn đã tắt hết container.
3. **Giao diện Electron tốn hàng trăm MB RAM**: Docker Desktop đóng gói cả trình duyệt Chromium + Node.js chỉ để render giao diện quản lý.
4. **Log container (`json-file`) không giới hạn**: Một container bị lỗi vòng lặp hoặc ghi log nhiều có thể tạo ra file log hàng chục GB ngay bên trong `/var/lib/docker/containers`.
5. **BuildKit build cache tích tụ âm thầm**: Qua nhiều lần `docker build`, cache layer trung gian dễ phình hàng chục GB mà không tự dọn.
6. **Không nhìn rõ layer nào làm phình Image**: Developer thường chỉ thấy tổng dung lượng image (VD: 1.2 GB) mà không biết bước `RUN` hay `COPY` nào trong `Dockerfile` đang chiếm 800 MB.

---

## 2. Cơ chế SlimDock giải quyết từng vấn đề

### 2.1. Chống phình ổ cứng: Sparse VHD + 1-Click `fstrim`

- **Bật Sparse VHD mặc định**:
  - Khi khởi tạo `slimdock` Alpine Micro-VM, SlimDock chạy `wsl.exe --manage slimdock --set-sparse true` (và ghi `sparseVhd=true` vào `[experimental]` của `%USERPROFILE%\.wslconfig`).
  - Trong **Disk Optimizer**, bạn có thể kiểm tra thuộc tính NTFS `FILE_ATTRIBUTE_SPARSE_FILE` (`Sparse VHD: ON/OFF`) của bất kỳ distro WSL2 nào và bật/tắt chỉ với 1 click.
- **1-Click `fstrim -v /` & đo đạc VHDX Overhead**:
  - SlimDock đọc đường dẫn `ext4.vhdx` trực tiếp từ Windows Registry (`HKCU\Software\Microsoft\Windows\CurrentVersion\Lxss\<GUID>\BasePath`) và đối chiếu với `/system/df` của Docker để tính ra **VHDX Overhead** (`vhdx_size_bytes - docker_active_bytes`).
  - Khi bấm **Reclaim Disk Now** (trên Dashboard), **Run `fstrim` Only** / **Prune & Trim Now** (trong Disk Optimizer), hoặc **Reclaim Disk (`fstrim`)** (trên System Tray), SlimDock thực thi `fstrim -v /` bên trong WSL2 (cài sẵn gói `util-linux` trên `slimdock`), sau đó đo lại kích thước file `ext4.vhdx` trước và sau để báo chính xác số GB/MB vừa trả lại cho ổ NTFS.
  - *Lưu ý*: Khi bật **Enable Sparse (Re-mounts VM)** lần đầu cho một distro, WSL2 sẽ dừng tạm distro đó (`wsl --terminate`) để gắn thuộc tính Sparse, rồi tự đánh thức lại nếu đó là engine đang kích hoạt.
- **Định lượng chính xác phần rác có thể dọn (`docker_reclaimable_bytes`)**:
  - Không chỉ tính Build Cache, SlimDock tổng hợp cả **unused images** (`containers == 0`), **unreferenced volumes** (`ref_count == 0`), và **BuildKit cache** (`in_use != true`), đồng thời đo chênh lệch Build Cache trước/sau khi chạy `docker builder prune -af`.

---

### 2.2. Giảm RAM & CPU về 0%: Auto-Sleep & `.wslconfig` thông minh

- **Auto-Sleep (0% CPU) cho Micro-VM `slimdock`**:
  - Mặc định sau `10` phút rảnh (`auto_sleep_minutes: 10`, có thể tùy chỉnh hoặc đặt `0` để tắt), **Auto-Sleep Watchdog** (kiểm tra mỗi 30 giây) sẽ tự đưa Micro-VM vào trạng thái ngủ (`dockerd` + `containerd` dừng sạch, gọi `wsl --terminate slimdock`) khi thỏa mãn đồng thời **3 điều kiện an toàn**:
    1. Đang ở chế độ `ManagedAlpine` (`slimdock` Micro-VM).
    2. Thời gian rảnh `>= auto_sleep_minutes` và `active_connections == 0` (không có lệnh CLI nào đang chạy qua Named Pipe).
    3. **Có đúng `0` container đang chạy** (theo `docker.list_containers(None)`, tức không tính container đã dừng/Exited; Auto-Sleep **không bao giờ** tự tắt container đang chạy của bạn. Ngược lại, nếu bạn bấm tay nút **Sleep** / **Sleep Engine**, VM sẽ dừng ngay lập tức).
  - *Lưu ý tối ưu quan trọng*: Các truy vấn đọc dữ liệu định kỳ từ giao diện (như `list_containers`, `list_images`, `list_volumes`, `get_disk_overview`, xem logs/inspect) **không** reset đồng hồ idle; chỉ các thao tác chủ động (start/stop/exec/pull/prune/trim) hoặc kết nối CLI qua Named Pipe mới làm mới mốc thời gian hoạt động.
- **Tự giới hạn RAM & giải phóng bộ nhớ trong `.wslconfig`**:
  - Khi auto-setup trên máy mới, SlimDock đọc tổng RAM vật lý qua `GlobalMemoryStatusEx` và tự tính mức `memory` bằng **25% RAM host, kẹp trong khoảng `2GB` – `6GB`** (ví dụ: máy 8 GB → `2GB`, máy 16 GB → `4GB`, máy 32 GB → `6GB`), kèm `swap=1GB` và `autoMemoryReclaim=gradual` trong `[experimental]`.
  - Khi chạy `Ensure Optimal .wslconfig`, nếu bạn đã có `.wslconfig` tùy chỉnh `memory` hoặc `processors` từ trước, SlimDock **giữ nguyên** các giá trị đó và chỉ đảm bảo bật `sparseVhd=true` + `autoMemoryReclaim`.

---

### 2.3. Kiến trúc siêu nhẹ: Tauri 2 + Rust + Alpine Minirootfs

- **Thay Electron bằng Tauri 2 + WebView2**: Không nhúng Chromium/Node.js (~150–300 MB RAM riêng cho UI); dùng trực tiếp WebView2 sẵn có trên Windows 10/11 kết hợp backend Rust (`opt-level = "s"`, `lto = true`, `codegen-units = 1`, `strip = true`, `panic = "abort"` trong `[profile.release]`).
- **Alpine Linux Micro-VM thay LinuxKit cồng kềnh**: Tải `alpine-minirootfs` (~3.5 MB) trực tiếp từ mirror chính thức Alpine (`latest-stable`), chỉ cài đúng các gói tối thiểu (`docker`, `docker-cli-compose`, `docker-cli-buildx`, `util-linux`, `socat`, `ca-certificates`), tắt `systemd` trong `/etc/wsl.conf`.
- **Polling thích ứng theo trạng thái hiển thị**:
  - Frontend chỉ poll `5s` khi Engine đang `Running`, giãn ra `15s` khi `Sleeping`/`Stopped`, và **tự tạm dừng polling khi cửa sổ ẩn xuống System Tray** (`document.hidden === true`).
  - Không gọi `docker.version()` lặp lại mỗi 5s (đã cache trong `AppState.cached_docker_version`) và chỉ fetch `/system/df` khi người dùng mở Dashboard/Disk Optimizer hoặc bấm Refresh.

---

### 2.4. Anti-Bloat Engine Hygiene mặc định (`/etc/docker/daemon.json`)

Khi khởi tạo Micro-VM `slimdock`, SlimDock tự động ghi cấu hình `/etc/docker/daemon.json`:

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

Nhờ cấu hình này:
- Mỗi container chỉ giữ tối đa **30 MB logs** (`10m × 3` file xoay vòng).
- **BuildKit Garbage Collector** tự động giữ mức cache hợp lý (`2GB` mặc định) thay vì phình vô hạn.
- **Containerd Snapshotter** giúp lưu trữ & giải phóng layer hiệu quả hơn.

---

### 2.5. Phân tích tầng Image để cắt giảm kích thước (`Image Details → Layers`)

Trong tab **Images**, khi mở **Details → Layers**, SlimDock hiển thị lịch sử từng layer kèm:
- Dung lượng từng layer và thanh tỉ lệ so với layer lớn nhất.
- Cảnh báo màu cam với các layer nặng (`>= 50 MB`).
- Lệnh `Dockerfile` đã được làm sạch tiền tố `/bin/sh -c #(nop)` để bạn nhanh chóng phát hiện bước cài đặt thừa (VD: quên xóa `apt` cache hoặc copy cả `node_modules` vào image).

---

## 3. Checklist giữ hệ thống nhẹ lâu dài

1. Bật **Auto-Sleep** (mặc định `10` phút) và **Minimize to System Tray** để SlimDock chạy ẩn gần như không tốn tài nguyên.
2. Kiểm tra **Sparse VHD: ON** trong **Disk Optimizer** (nếu trước đây bạn tạo distro Ubuntu từ Windows cũ chưa bật sparse).
3. Sau khi dọn nhiều project hoặc pull/build image nặng, mở **Disk Optimizer** → chạy **Prune & Trim Now** để trả dung lượng về Windows NTFS.
4. Nếu vừa chỉnh sửa `RAM` / `CPU` trong **Engine & VM**, nhớ chạy `wsl --shutdown` một lần để `.wslconfig` có hiệu lực hoàn toàn.
