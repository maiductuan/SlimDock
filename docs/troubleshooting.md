# Troubleshooting & FAQ

Common issues and quick fixes when setting up or running SlimDock on Windows WSL2.

---

## 1. Windows Requires a Reboot After Auto-Installing WSL2 (`RebootRequired` / `0x80370102`)

**Cause:**
- Enabling `Microsoft-Windows-Subsystem-Linux` and `VirtualMachinePlatform` for the first time requires a Windows restart before the WSL2 hypervisor can boot.
- If `0x80370102` persists after rebooting, hardware virtualization (**Intel VT-x** or **AMD-V / SVM**) is likely disabled in BIOS/UEFI.

**Fix:**
1. Restart Windows and reopen SlimDock — the Setup Wizard automatically resumes from where it left off.
2. If `0x80370102` still appears after rebooting, enable **Virtualization Technology (VT-x / SVM)** in BIOS/UEFI, reopen SlimDock, and click **Re-Check**.

---

## 2. `'docker' is not recognized` After Installing Docker CLI

**Cause:**
- SlimDock added `%LOCALAPPDATA%\SlimDock\bin` to `HKCU\Environment\Path` and broadcast `WM_SETTINGCHANGE`, but previously opened PowerShell/CMD/IDE terminals still hold a stale copy of `PATH`.

**Fix:**
1. Close the old terminal/IDE window and open a **new** PowerShell or CMD session.
2. Verify:
   ```powershell
   where.exe docker
   docker version
   ```
3. If still missing, open **Engine & VM → Environment & Windows CLI Readiness**, check the `docker.exe` and `User PATH` badges, and click **Install / Update Docker CLI**.

---

## 3. `\\.\pipe\docker_engine` Shows `STANDBY`

**Cause:**
- Another runtime (typically **Docker Desktop**) currently owns `\\.\pipe\docker_engine`, or **Bind default `\\.\pipe\docker_engine` Named Pipe** is disabled in **Engine & VM**.

**Fix:**
- **To run alongside Docker Desktop**: Target SlimDock's primary pipe in the current terminal session:
  ```powershell
  # PowerShell
  $env:DOCKER_HOST="npipe:////./pipe/slimdock_engine"
  ```
  ```bat
  :: CMD
  set DOCKER_HOST=npipe:////./pipe/slimdock_engine
  ```
- **To let SlimDock own the default pipe**: Quit Docker Desktop completely, ensure **Bind default `\\.\pipe\docker_engine` Named Pipe** is checked in **Engine & VM** (save if changed), and click **Retry `docker_engine` Pipe**.

---

## 4. `fstrim` Ran Successfully, But `ext4.vhdx` Size Did Not Shrink

**Cause:**
- The WSL2 distro's VHDX is still in **Non-Sparse** mode (`Sparse VHD: OFF`), which prevents NTFS from deallocating trimmed blocks (common on older Ubuntu WSL2 installations).

**Fix:**
1. Open the **Disk Optimizer** tab.
2. Check the **Sparse VHD** badge: if it says **Sparse VHD: OFF**, click **Enable Sparse (Re-mounts VM)** *(note: this briefly terminates the target distro to flip the sparse flag, so close active sessions in that distro first)*.
3. Once **Sparse VHD: ON** is shown, click **Run `fstrim` Only** or **Prune & Trim Now**. *(If attaching an external distro like Ubuntu and `fstrim` is missing, install `sudo apt-get update && sudo apt-get install -y util-linux` inside that distro.)*

---

## 5. `.wslconfig` RAM / CPU Changes Did Not Take Effect

**Cause:**
- WSL2 only reloads `%USERPROFILE%\.wslconfig` after all WSL2 VMs shut down completely.

**Fix:**
1. Stop any active containers if needed.
2. Run in PowerShell:
   ```powershell
   wsl --shutdown
   ```
3. Click **Start Engine** in SlimDock to boot with the new resource limits.

---

## 6. `slimdock` Micro-VM Timed Out During Startup

**Cause:**
- `dockerd` or `containerd` inside `slimdock` failed to initialize (e.g., invalid custom `daemon.json` or full disk). SlimDock includes the last 20 lines of `/var/log/dockerd.log` in the error banner.

**Fix:**
1. Inspect full daemon logs via PowerShell:
   ```powershell
   wsl -d slimdock -u root -- tail -n 50 /var/log/dockerd.log
   wsl -d slimdock -u root -- tail -n 50 /var/log/containerd.log
   ```
2. To reset a broken Micro-VM environment cleanly, go to **Engine & VM** and click **Reinstall VM**.

---

## 7. Cannot Remove an Image (`image is being used`)

**Cause:**
- A container (including stopped/Exited containers) still references the image.

**Fix:**
1. Click the image row to open **Image Details → Overview → Used by Containers** to see which container holds it.
2. Remove the unused container under **Containers**, or click **Force Remove** on the error banner in **Images**.

---

## 8. Clean Uninstall & Full Disk Recovery

To completely remove SlimDock and reclaim all disk space:

1. Uncheck **Launch SlimDock minimized at Windows startup** in **Engine & VM** (or delete `SlimDock` from `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`), then right-click the tray icon → **Quit SlimDock**.
2. Unregister the `slimdock` Micro-VM to immediately delete its `ext4.vhdx`:
   ```powershell
   wsl --unregister slimdock
   ```
3. Delete SlimDock's local app data:
   ```powershell
   Remove-Item -Recurse -Force "$env:LOCALAPPDATA\SlimDock"
   ```
4. *(Optional)* Uninstall SlimDock from **Windows Settings → Apps → Installed apps** (if installed via `.exe`/`.msi`), remove `%LOCALAPPDATA%\SlimDock\bin` from your User `PATH`, delete `%USERPROFILE%\.docker\cli-plugins\`, and reset `%USERPROFILE%\.wslconfig` if desired.
