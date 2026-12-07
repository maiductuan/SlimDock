#!/usr/bin/env bash
# SlimDock installer for macOS.
#
#   curl -fsSL https://raw.githubusercontent.com/maiductuan/SlimDock/main/install.sh | bash
#
# Downloads the SlimDock .dmg for this Mac's architecture from GitHub Releases
# and copies SlimDock.app into /Applications. Files downloaded with curl are not
# quarantined, so Gatekeeper does not block the first launch.
#
# Environment overrides:
#   SLIMDOCK_VERSION   Release tag to install (e.g. v0.4.1). Default: latest.
#   SLIMDOCK_NO_LAUNCH Set to 1 to skip launching SlimDock after install.

set -euo pipefail

REPO="maiductuan/SlimDock"
APP_NAME="SlimDock.app"
INSTALL_DIR="/Applications"

info() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mWarning:\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

main() {
  [ "$(uname -s)" = "Darwin" ] || die "This installer is for macOS only. See https://github.com/${REPO}#download--quick-setup"

  local arch
  case "$(uname -m)" in
    arm64)  arch="aarch64" ;;
    x86_64) arch="x64" ;;
    *) die "Unsupported architecture: $(uname -m)" ;;
  esac

  local tag="${SLIMDOCK_VERSION:-}"
  if [ -z "$tag" ]; then
    # Resolve the latest tag from the redirect (avoids GitHub API rate limits).
    tag="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest")"
    tag="${tag##*/}"
  fi
  case "$tag" in
    v[0-9]*) ;;
    *) die "Could not determine the latest SlimDock release (got '${tag}')." ;;
  esac
  local version="${tag#v}"

  local dmg="SlimDock_${version}_${arch}.dmg"
  local url="https://github.com/${REPO}/releases/download/${tag}/${dmg}"

  local tmp mnt
  tmp="$(mktemp -d -t slimdock-install)"
  mnt="${tmp}/mnt"
  mkdir -p "$mnt"
  # shellcheck disable=SC2064
  trap "hdiutil detach -quiet '$mnt' >/dev/null 2>&1 || true; rm -rf '$tmp'" EXIT

  info "Downloading SlimDock ${tag} (${arch})..."
  curl -fL --progress-bar -o "${tmp}/${dmg}" "$url" || die "Download failed: ${url}"

  info "Mounting disk image..."
  hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$mnt" "${tmp}/${dmg}" >/dev/null \
    || die "Failed to mount ${dmg}"
  [ -d "${mnt}/${APP_NAME}" ] || die "${APP_NAME} not found in ${dmg}"

  local sudo=""
  if [ ! -w "$INSTALL_DIR" ] || { [ -e "${INSTALL_DIR}/${APP_NAME}" ] && [ ! -w "${INSTALL_DIR}/${APP_NAME}" ]; }; then
    info "Administrator permission is required to write to ${INSTALL_DIR}."
    sudo="sudo"
  fi

  if pgrep -xq slimdock; then
    info "Quitting running SlimDock..."
    osascript -e 'tell application id "com.slimdock.desktop" to quit' >/dev/null 2>&1 || true
    sleep 2
    pkill -x slimdock >/dev/null 2>&1 || true
  fi

  info "Installing to ${INSTALL_DIR}/${APP_NAME}..."
  $sudo rm -rf "${INSTALL_DIR}/${APP_NAME}"
  $sudo ditto "${mnt}/${APP_NAME}" "${INSTALL_DIR}/${APP_NAME}"
  # Belt and braces: make sure no quarantine attribute is left on the bundle.
  $sudo xattr -dr com.apple.quarantine "${INSTALL_DIR}/${APP_NAME}" 2>/dev/null || true

  info "SlimDock ${tag} installed."

  if [ "${SLIMDOCK_NO_LAUNCH:-0}" != "1" ]; then
    info "Launching SlimDock..."
    open "${INSTALL_DIR}/${APP_NAME}" || warn "Could not launch SlimDock; open it from ${INSTALL_DIR}."
  fi
}

main "$@"
