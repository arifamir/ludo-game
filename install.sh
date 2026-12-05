#!/usr/bin/env bash
# Ludo installer for macOS and Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/arifamir/ludo-game/main/install.sh | bash
#
# Options (environment variables):
#   LUDO_VERSION=1.0.0     install a specific release instead of the latest
#   LUDO_FORMAT=appimage   Linux: use the AppImage even when apt is available
#   LUDO_UNINSTALL=1       remove Ludo instead of installing it
#
# Windows: use install.ps1 (see the README).

# Keep this file pure ASCII: in non-UTF-8 locales bash can read a multi-byte
# character right after $NAME as part of the variable name.
set -euo pipefail

REPO="arifamir/ludo-game"
APP_NAME="Ludo"

say() { printf '\033[1;33m==>\033[0m %s\n' "$*"; }
ok() { printf '\033[1;32m OK\033[0m %s\n' "$*"; }
die() {
  printf '\033[1;31mERR\033[0m %s\n' "$*" >&2
  exit 1
}
need() { command -v "$1" >/dev/null 2>&1 || die "This installer needs '$1'. Please install it and try again."; }

need curl
need uname

OS="$(uname -s)"
case "$(uname -m)" in
  x86_64 | amd64) ARCH="x64" ;;
  arm64 | aarch64) ARCH="arm64" ;;
  *) die "Unsupported CPU architecture: $(uname -m)" ;;
esac

# ---------- Uninstall ----------
if [ "${LUDO_UNINSTALL:-}" = "1" ]; then
  case "${OS}" in
    Darwin)
      for dir in /Applications "${HOME}/Applications"; do
        if [ -d "${dir}/${APP_NAME}.app" ]; then
          rm -rf "${dir}/${APP_NAME}.app" && ok "Removed ${dir}/${APP_NAME}.app"
        fi
      done
      ;;
    Linux)
      if command -v dpkg >/dev/null 2>&1 && dpkg -s ludo-game >/dev/null 2>&1; then
        sudo apt-get remove -y ludo-game && ok "Removed the ludo-game package"
      fi
      rm -f "${HOME}/.local/bin/ludo" "${HOME}/.local/share/applications/ludo.desktop"
      rm -rf "${HOME}/.local/share/ludo"
      ok "Removed the AppImage install (if there was one)"
      ;;
    *) die "Unsupported OS: ${OS}" ;;
  esac
  exit 0
fi

# ---------- Find the release ----------
if [ -n "${LUDO_VERSION:-}" ]; then
  API="https://api.github.com/repos/${REPO}/releases/tags/v${LUDO_VERSION#v}"
else
  API="https://api.github.com/repos/${REPO}/releases/latest"
fi
say "Looking up the ${LUDO_VERSION:-latest} release of ${APP_NAME}..."
RELEASE_JSON="$(curl -fsSL -H 'Accept: application/vnd.github+json' "${API}")" ||
  die "Couldn't reach GitHub (${API})."
TAG="$(printf '%s' "${RELEASE_JSON}" | grep -m1 '"tag_name"' | cut -d'"' -f4)"
URLS="$(printf '%s' "${RELEASE_JSON}" | grep -o '"browser_download_url": *"[^"]*"' | cut -d'"' -f4)"
[ -n "${URLS}" ] || die "Release ${TAG} has no downloadable files yet. Try again in a few minutes."

pick() { printf '%s\n' "${URLS}" | { grep -E -e "$1" || true; } | head -n1; }

TMP="$(mktemp -d)"
trap 'rm -rf "${TMP}"' EXIT

download() {
  local url="$1" out="${TMP}/$(basename "$1")"
  say "Downloading $(basename "${url}")..." >&2
  curl -fL --progress-bar -o "${out}" "${url}" || die "Download failed: ${url}"
  # Verify against SHA256SUMS.txt when the release has one.
  local sums
  sums="$(pick 'SHA256SUMS\.txt$' || true)"
  if [ -n "${sums}" ]; then
    curl -fsSL -o "${TMP}/SHA256SUMS.txt" "${sums}"
    local expected actual
    expected="$(grep " $(basename "${url}")\$" "${TMP}/SHA256SUMS.txt" | cut -d' ' -f1 || true)"
    if command -v sha256sum >/dev/null 2>&1; then
      actual="$(sha256sum "${out}" | cut -d' ' -f1)"
    else
      actual="$(shasum -a 256 "${out}" | cut -d' ' -f1)"
    fi
    if [ -n "${expected}" ] && [ "${expected}" != "${actual}" ]; then
      die "Checksum mismatch for $(basename "${url}"). Aborting."
    fi
    [ -n "${expected}" ] && ok "Checksum verified" >&2
  fi
  printf '%s' "${out}"
}

# ---------- macOS ----------
install_macos() {
  local url file dest
  url="$(pick "-${ARCH}-mac\.zip$")"
  [ -n "${url}" ] || die "No macOS (${ARCH}) build in release ${TAG}."
  file="$(download "${url}")"
  need ditto
  ditto -x -k "${file}" "${TMP}/app"
  [ -d "${TMP}/app/${APP_NAME}.app" ] || die "The download didn't contain ${APP_NAME}.app."

  if [ -w /Applications ]; then dest="/Applications"; else dest="${HOME}/Applications" && mkdir -p "${dest}"; fi
  rm -rf "${dest:?}/${APP_NAME}.app"
  mv "${TMP}/app/${APP_NAME}.app" "${dest}/"

  # Releases are signed with a Developer ID and notarized by Apple. Only an
  # unsigned build (e.g. a fork's) gets its quarantine cleared and an ad-hoc
  # local signature, so a real signature is never overwritten.
  if codesign -dv "${dest}/${APP_NAME}.app" 2>&1 | grep -q 'Authority=Developer ID Application'; then
    ok "Signature verified (Developer ID, notarized by Apple)"
  else
    xattr -dr com.apple.quarantine "${dest}/${APP_NAME}.app" 2>/dev/null || true
    if command -v codesign >/dev/null 2>&1; then
      codesign --force --deep --sign - "${dest}/${APP_NAME}.app" >/dev/null 2>&1 || true
    fi
  fi
  ok "${APP_NAME} ${TAG} installed to ${dest}/${APP_NAME}.app"
  say "Open it from Launchpad, or run: open \"${dest}/${APP_NAME}.app\""
}

# ---------- Linux ----------
install_linux() {
  local arch_re url file
  # electron-builder names Linux files x86_64/amd64 or arm64/aarch64 by format.
  if [ "${ARCH}" = "x64" ]; then arch_re="(x64|x86_64|amd64)"; else arch_re="(arm64|aarch64)"; fi

  if [ "${LUDO_FORMAT:-}" != "appimage" ] && command -v apt-get >/dev/null 2>&1; then
    url="$(pick "-${arch_re}-linux\.deb$")"
    if [ -n "${url}" ]; then
      file="$(download "${url}")"
      say "Installing the .deb package (asks for your password)..."
      sudo apt-get install -y "${file}"
      ok "${APP_NAME} ${TAG} installed. Find it in your app menu, or run: ludo-game"
      return
    fi
  fi

  url="$(pick "-${arch_re}-linux\.AppImage$")"
  [ -n "${url}" ] || die "No Linux (${ARCH}) build in release ${TAG}."
  file="$(download "${url}")"
  local dir="${HOME}/.local/share/ludo"
  mkdir -p "${dir}" "${HOME}/.local/bin" "${HOME}/.local/share/applications"
  mv "${file}" "${dir}/${APP_NAME}.AppImage"
  chmod +x "${dir}/${APP_NAME}.AppImage"
  ln -sf "${dir}/${APP_NAME}.AppImage" "${HOME}/.local/bin/ludo"
  cat >"${HOME}/.local/share/applications/ludo.desktop" <<EOF
[Desktop Entry]
Name=${APP_NAME}
Comment=Classic Ludo board game for 2-4 players
Exec=${dir}/${APP_NAME}.AppImage %U
Terminal=false
Type=Application
Categories=Game;BoardGame;
EOF
  ok "${APP_NAME} ${TAG} installed. Find it in your app menu, or run: ludo"
  if ! (ldconfig -p 2>/dev/null | grep -q 'libfuse.so.2'); then
    say "AppImages need FUSE 2. If it won't start, install it (Ubuntu/Debian: sudo apt install libfuse2)."
  fi
  case ":${PATH}:" in
    *":${HOME}/.local/bin:"*) ;;
    *) say "Add ~/.local/bin to your PATH to use the 'ludo' command." ;;
  esac
}

case "${OS}" in
  Darwin) install_macos ;;
  Linux) install_linux ;;
  MINGW* | MSYS* | CYGWIN*)
    die "On Windows, run this in PowerShell instead:  irm https://raw.githubusercontent.com/${REPO}/main/install.ps1 | iex"
    ;;
  *) die "Unsupported OS: ${OS}" ;;
esac
