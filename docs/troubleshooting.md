# Xử lý sự cố & FAQ

Tài liệu này tổng hợp các tình huống thường gặp khi cài đặt hoặc vận hành SlimDock trên Windows WSL2 và cách khắc phục nhanh.

---

## 1. Máy báo cần Reboot sau khi bấm Auto-Install WSL2 (`RebootRequired` / `0x80370102`)

**Nguyên nhân:**
- Khi mới bật tính năng `Microsoft-Windows-Subsystem-Linux` và `VirtualMachinePlatform` lần đầu, Windows bắt buộc khởi động lại để nạp hypervisor/kernel WSL2.
- Nếu đã reboot mà vẫn báo lỗi `0x80370102`, rất có thể tính năng ảo hóa phần cứng (**Intel VT-x** / **AMD-V / SVM**) đang bị tắt trong BIOS/UEFI.

**Cách xử lý:**
1. Khởi động lại Windows (nếu chưa reboot) rồi mở lại SlimDock — Setup Wizard sẽ tiếp tục cài Alpine Micro-VM & CLI.
2. Nếu đã reboot vẫn gặp `0x80370102`, vào BIOS/UEFI bật **Virtualization Technology (VT-x / SVM)**, sau đó mở lại SlimDock và bấm **Re-Check**.

---

## 2. Đã cài Docker CLI xong nhưng terminal báo `'docker' is not recognized`

**Nguyên nhân:**
- SlimDock đã thêm `%LOCALAPPDATA%\SlimDock\bin` vào `HKCU\Environment\Path` và phát tín hiệu `WM_SETTINGCHANGE`, nhưng các cửa sổ PowerShell / CMD / IDE **đã mở từ trước** vẫn giữ bản sao biến môi trường cũ.

**Cách xử lý:**
1. Đóng cửa sổ terminal/IDE cũ và mở một cửa sổ PowerShell hoặc CMD **mới**.
2. Kiểm tra lại bằng lệnh:
   ```powershell
   where.exe docker
   docker version
   ```
3. Nếu vẫn không thấy, vào **Engine & VM → Environment & Windows CLI Readiness** kiểm tra badge `docker.exe` và `User PATH`, sau đó bấm **Install / Update Docker CLI**.

---

## 3. Pipe `\\.\pipe\docker_engine` hiện `STANDBY`

**Nguyên nhân:**
- Một ứng dụng khác (thường là **Docker Desktop**) đang giữ quyền mở pipe mặc định `\\.\pipe\docker_engine`, hoặc tùy chọn **Bind default `\\.\pipe\docker_engine` Named Pipe** đang bị tắt trong **Engine & VM**.

**Cách xử lý:**
- **Nếu muốn dùng song song với Docker Desktop**: Đặt biến môi trường trong phiên terminal hiện tại để trỏ vào pipe chính của SlimDock:
  ```powershell
  # PowerShell
  $env:DOCKER_HOST="npipe:////./pipe/slimdock_engine"
  ```
  ```bat
  :: CMD
  set DOCKER_HOST=npipe:////./pipe/slimdock_engine
  ```
- **Nếu muốn SlimDock dùng làm pipe mặc định**: Thoát hoàn toàn Docker Desktop, vào **Engine & VM**, đảm bảo đã tích **Bind default `\\.\pipe\docker_engine` Named Pipe**, lưu cấu hình (nếu có thay đổi) và bấm **Retry `docker_engine` Pipe**.

---

## 4. Chạy `fstrim` xong nhưng dung lượng file `ext4.vhdx` không giảm

**Nguyên nhân:**
- Distro WSL2 đang ở chế độ **Non-Sparse** (`Sparse VHD: OFF`), nên NTFS chưa tự động trả các block đã trim thành vùng rỗng vật lý (thường gặp trên distro Ubuntu tạo từ bản WSL cũ).

**Cách xử lý:**
1. Mở tab **Disk Optimizer**.
2. Kiểm tra nhãn trạng thái ở góc trên bên phải thẻ **VHDX Footprint**: nếu đang là **Sparse VHD: OFF**, bấm **Enable Sparse (Re-mounts VM)** *(thao tác này tạm dừng distro một nhịp để bật Sparse, nên đóng trước các tiến trình quan trọng đang chạy trong distro đó)*.
3. Sau khi bật **Sparse VHD: ON**, bấm **Run `fstrim` Only** (hoặc **Prune & Trim Now**) để trả dung lượng thừa về Windows NTFS. *(Nếu dùng distro ngoài như Ubuntu và báo thiếu lệnh `fstrim`, hãy cài `sudo apt-get update && sudo apt-get install -y util-linux` bên trong distro đó.)*

---

## 5. Đã chỉnh Max RAM / CPU trong `.wslconfig` nhưng VM vẫn dùng mức cũ

**Nguyên nhân:**
- WSL2 chỉ đọc lại file `%USERPROFILE%\.wslconfig` khi toàn bộ máy ảo WSL2 tắt hẳn và khởi động lại.

**Cách xử lý:**
1. Dừng các container quan trọng nếu cần.
2. Mở PowerShell và chạy:
   ```powershell
   wsl --shutdown
   ```
3. Bấm **Start Engine** trên SlimDock để khởi động lại Micro-VM với giới hạn RAM/CPU mới.

---

## 6. Engine `slimdock` bị timeout khi khởi động

**Nguyên nhân:**
- `dockerd` hoặc `containerd` bên trong `slimdock` gặp lỗi khởi tạo (VD: cấu hình `daemon.json` không hợp lệ hoặc ổ đĩa đầy). SlimDock sẽ đính kèm 20 dòng cuối của `/var/log/dockerd.log` trong thông báo lỗi.

**Cách xử lý:**
1. Đọc log trực tiếp bằng PowerShell để xem chi tiết:
   ```powershell
   wsl -d slimdock -u root -- tail -n 50 /var/log/dockerd.log
   wsl -d slimdock -u root -- tail -n 50 /var/log/containerd.log
   ```
2. Nếu VM bị hỏng môi trường, vào **Engine & VM** → bấm **Reinstall VM** để cài mới lại `slimdock` Alpine Micro-VM (lưu ý thao tác Reinstall sẽ tạo mới lại distro `slimdock`).

---

## 7. Không xóa được Image (`conflict: unable to delete ... image is being used`)

**Nguyên nhân:**
- Image đó đang được một container (kể cả container đã dừng/Exited) tham chiếu tới.

**Cách xử lý:**
1. Bấm vào dòng image để mở **Image Details → Overview → Used by Containers** xem chính xác container nào đang giữ image.
2. Xóa container không còn dùng bên tab **Containers**, hoặc bấm nút **Force Remove** hiện trên thanh báo lỗi ở tab **Images** nếu muốn ép xóa tag/image.

---

## 8. Gỡ bỏ sạch SlimDock và thu hồi toàn bộ ổ đĩa

Nếu bạn không dùng SlimDock nữa và muốn dọn sạch mọi dữ liệu:

1. Thoát SlimDock (click phải biểu tượng tray → **Quit SlimDock**).
2. Vào **Engine & VM** tắt **Launch SlimDock minimized at Windows startup** (nếu đã bật) trước khi thoát, hoặc xóa giá trị `SlimDock` trong `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`.
3. Xóa Micro-VM `slimdock` (nếu có) để thu hồi ngay toàn bộ `ext4.vhdx`:
   ```powershell
   wsl --unregister slimdock
   ```
4. Xóa thư mục dữ liệu ứng dụng:
   ```powershell
   Remove-Item -Recurse -Force "$env:LOCALAPPDATA\SlimDock"
   ```
5. *(Tùy chọn)* Gỡ ứng dụng SlimDock khỏi Windows **Settings → Apps → Installed apps** (nếu cài bằng `.exe`/`.msi`), gỡ `%LOCALAPPDATA%\SlimDock\bin` khỏi User `PATH` trong **System Properties → Environment Variables**, xóa plugin trong `%USERPROFILE%\.docker\cli-plugins\` và chỉnh lại/xóa `%USERPROFILE%\.wslconfig` nếu muốn khôi phục mặc định WSL2.
