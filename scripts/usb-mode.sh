#!/usr/bin/env bash
# usb-mode.sh — Raspberry Pi USB-C Device / Host mode switcher for MPC_DIY.
#
# Usage: usb-mode.sh <device|host|status>
#
#   device  Create a configfs (libcomposite) USB gadget combining f_uac2
#           (26-channel UAC2 audio) + f_midi and bind it to /sys/class/udc,
#           so the Pi shows up as an audio + MIDI interface to a computer/iPad.
#   host    Unbind + tear down the gadget and switch the USB role (usb_role
#           class or dwc2 debugfs) to `host` for keyboards, drives and audio
#           interfaces.
#   status  Print a single-line JSON status document on stdout:
#           {"mode":"device|host|unknown","gadgetBound":bool,"udc":"...","role":"...","platform":"linux"}
#
# Requires Linux, root, and (for device mode) the dwc2 / libcomposite kernel
# modules (add `dtoverlay=dwc2` to /boot/firmware/config.txt).
#
# Environment overrides (mainly for testing):
#   USB_GADGET_NAME   gadget directory name        (default: mpckey)
#   USB_GADGET_ROOT   configfs gadget root         (default: /sys/kernel/config/usb_gadget)
#   USB_UAC2_CHANNELS capture/playback channels    (default: 26)
#   USB_UAC2_RATE     sample rate                  (default: 48000)

set -euo pipefail

GADGET_NAME="${USB_GADGET_NAME:-mpckey}"
CONFIGFS_ROOT="${USB_GADGET_ROOT:-/sys/kernel/config/usb_gadget}"
GADGET_DIR="${CONFIGFS_ROOT}/${GADGET_NAME}"
UAC2_CHANNELS="${USB_UAC2_CHANNELS:-26}"
UAC2_RATE="${USB_UAC2_RATE:-48000}"
UDC_CLASS="/sys/class/udc"
ROLE_CLASS="/sys/class/usb_role"

log() { printf '%s\n' "$*" >&2; }
die() { log "usb-mode: error: $*"; exit 1; }

usage() {
  log "Usage: $(basename "$0") <device|host|status>"
  exit 2
}

# Build a bitmask value for c_chmask / p_chmask (e.g. 26 -> 0x3ffffff).
channel_mask() {
  local n="$1"
  echo $(( (1 << n) - 1 ))
}

json_escape() {
  local s="${1:-}"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  printf '%s' "$s"
}

first_udc() {
  local d
  [ -d "$UDC_CLASS" ] || return 0
  for d in "$UDC_CLASS"/*; do
    [ -e "$d" ] || continue
    basename "$d"
    return 0
  done
}

bound_udc() {
  if [ -f "${GADGET_DIR}/UDC" ]; then
    tr -d '[:space:]' < "${GADGET_DIR}/UDC" 2>/dev/null || true
  fi
}

current_role() {
  local f
  if [ -d "$ROLE_CLASS" ]; then
    for f in "$ROLE_CLASS"/*/role; do
      [ -r "$f" ] || continue
      tr -d '[:space:]' < "$f" 2>/dev/null || true
      return 0
    done
  fi
  local dbg
  for dbg in /sys/kernel/debug/usb/*.usb/state; do
    [ -r "$dbg" ] || continue
    echo "dwc2"
    return 0
  done
}

teardown_gadget() {
  [ -d "$GADGET_DIR" ] || return 0
  log "usb-mode: tearing down gadget ${GADGET_NAME}"

  # Unbind from the UDC first so the host sees a disconnect.
  if [ -f "${GADGET_DIR}/UDC" ]; then
    echo "" > "${GADGET_DIR}/UDC" 2>/dev/null || true
  fi

  local c f
  for c in "${GADGET_DIR}"/configs/*; do
    [ -d "$c" ] || continue
    for f in "$c"/*; do
      [ -L "$f" ] && rm -f "$f"
    done
    rmdir "$c"/strings/* 2>/dev/null || true
    rmdir "$c" 2>/dev/null || true
  done
  for f in "${GADGET_DIR}"/functions/*; do
    [ -d "$f" ] && rmdir "$f" 2>/dev/null || true
  done
  rmdir "${GADGET_DIR}"/strings/* 2>/dev/null || true
  rmdir "$GADGET_DIR" 2>/dev/null || true
}

# Safe cleanup if device-mode setup fails halfway.
device_failed=0
cleanup_on_error() {
  if [ "$device_failed" = "1" ]; then
    log "usb-mode: device setup failed — cleaning up partial gadget"
    teardown_gadget || true
  fi
}

set_role() {
  local want="$1" f ok=1
  if [ -d "$ROLE_CLASS" ]; then
    for f in "$ROLE_CLASS"/*/role; do
      [ -w "$f" ] || continue
      if echo "$want" > "$f" 2>/dev/null; then
        ok=0
        log "usb-mode: ${f} -> ${want}"
      fi
    done
  fi
  # dwc2 / OTG fallback via debugfs (older kernels).
  if [ "$ok" -ne 0 ]; then
    for f in /sys/kernel/debug/usb/*.usb/mode; do
      [ -w "$f" ] || continue
      if echo "$want" > "$f" 2>/dev/null; then
        ok=0
        log "usb-mode: ${f} -> ${want}"
      fi
    done
  fi
  return "$ok"
}

do_device() {
  modprobe libcomposite 2>/dev/null || true
  modprobe dwc2 2>/dev/null || true
  mountpoint -q /sys/kernel/config 2>/dev/null || mount -t configfs none /sys/kernel/config 2>/dev/null || true
  [ -d "$CONFIGFS_ROOT" ] || die "configfs USB gadget root not found (${CONFIGFS_ROOT}); enable dwc2 + libcomposite"

  local udc
  udc="$(first_udc)"
  [ -n "$udc" ] || die "no UDC found in ${UDC_CLASS}; is dtoverlay=dwc2 enabled and the cable in the OTG port?"

  # Switch role to device first (best-effort; many boards are device-by-default).
  set_role device || log "usb-mode: warning: could not set role=device (continuing)"

  teardown_gadget
  device_failed=1
  trap cleanup_on_error EXIT

  local mask
  mask="$(channel_mask "$UAC2_CHANNELS")"

  mkdir -p "$GADGET_DIR"
  echo 0x1d6b > "${GADGET_DIR}/idVendor"    # Linux Foundation
  echo 0x0104 > "${GADGET_DIR}/idProduct"   # Multifunction Composite Gadget
  echo 0x0100 > "${GADGET_DIR}/bcdDevice"
  echo 0x0200 > "${GADGET_DIR}/bcdUSB"
  echo 0xEF   > "${GADGET_DIR}/bDeviceClass"
  echo 0x02   > "${GADGET_DIR}/bDeviceSubClass"
  echo 0x01   > "${GADGET_DIR}/bDeviceProtocol"

  mkdir -p "${GADGET_DIR}/strings/0x409"
  echo "MPCKEY0001"          > "${GADGET_DIR}/strings/0x409/serialnumber"
  echo "MPC Key Studio"      > "${GADGET_DIR}/strings/0x409/manufacturer"
  echo "MPC Key Studio Pi"   > "${GADGET_DIR}/strings/0x409/product"

  mkdir -p "${GADGET_DIR}/configs/c.1/strings/0x409"
  echo "UAC2 ${UAC2_CHANNELS}ch + MIDI" > "${GADGET_DIR}/configs/c.1/strings/0x409/configuration"
  echo 250 > "${GADGET_DIR}/configs/c.1/MaxPower"

  # UAC2: 26-channel audio in both directions.
  mkdir -p "${GADGET_DIR}/functions/uac2.usb0"
  echo "$mask"        > "${GADGET_DIR}/functions/uac2.usb0/c_chmask"
  echo "$mask"        > "${GADGET_DIR}/functions/uac2.usb0/p_chmask"
  echo "$UAC2_RATE"   > "${GADGET_DIR}/functions/uac2.usb0/c_srate"
  echo "$UAC2_RATE"   > "${GADGET_DIR}/functions/uac2.usb0/p_srate"
  echo 4              > "${GADGET_DIR}/functions/uac2.usb0/c_ssize"
  echo 4              > "${GADGET_DIR}/functions/uac2.usb0/p_ssize"

  # MIDI: one in / one out port.
  mkdir -p "${GADGET_DIR}/functions/midi.usb0"
  echo 1 > "${GADGET_DIR}/functions/midi.usb0/in_ports"
  echo 1 > "${GADGET_DIR}/functions/midi.usb0/out_ports"

  ln -s "${GADGET_DIR}/functions/uac2.usb0" "${GADGET_DIR}/configs/c.1/"
  ln -s "${GADGET_DIR}/functions/midi.usb0" "${GADGET_DIR}/configs/c.1/"

  echo "$udc" > "${GADGET_DIR}/UDC"
  device_failed=0
  trap - EXIT
  log "usb-mode: device mode active (UDC ${udc}, ${UAC2_CHANNELS}ch UAC2 + MIDI)"
  do_status
}

do_host() {
  teardown_gadget
  if ! set_role host; then
    log "usb-mode: warning: no writable usb_role/dwc2 role control found; gadget unbound only"
  fi
  log "usb-mode: host mode active"
  do_status
}

do_status() {
  local udc role mode bound="false"
  udc="$(bound_udc)"
  role="$(current_role || true)"
  if [ -n "$udc" ]; then
    mode="device"
    bound="true"
  elif [ "$role" = "host" ]; then
    mode="host"
  elif [ -z "$role" ] && [ ! -d "$GADGET_DIR" ]; then
    mode="host"
  else
    mode="unknown"
  fi
  printf '{"mode":"%s","gadgetBound":%s,"udc":"%s","role":"%s","platform":"linux"}\n' \
    "$mode" "$bound" "$(json_escape "$udc")" "$(json_escape "$role")"
}

main() {
  [ "$#" -eq 1 ] || usage
  local cmd="$1"
  case "$cmd" in
    device|host|status) ;;
    *) usage ;;
  esac

  if [ "$(uname -s)" != "Linux" ]; then
    die "unsupported platform: $(uname -s) (Linux/Raspberry Pi only)"
  fi

  # Status is read-only and safe for non-root callers.
  if [ "$cmd" = "status" ]; then
    do_status
    return 0
  fi

  if [ "$(id -u)" -ne 0 ]; then
    die "must be run as root (try: sudo $(basename "$0") ${cmd})"
  fi

  case "$cmd" in
    device) do_device ;;
    host)   do_host ;;
  esac
}

main "$@"
