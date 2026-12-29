#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SIGN_IDENTITY="${IOS_SIGN:-Apple Development: ly1308972436@icloud.com (NXFHHWSJ9X)}"
PROFILE_PATH="${IOS_PROFILE:-$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles/d8894a71-00cb-4c93-a793-730854c6fefd.mobileprovision}"
WIDGET_PROFILE_PATH="${IOS_WIDGET_PROFILE:-}"
DEVICE_ID="${IOS_DEVICE:-}"
BUILD_ONLY=0
AUTO_LAUNCH=1

for arg in "$@"; do
  case "$arg" in
    --build-only) BUILD_ONLY=1 ;;
    --no-launch) AUTO_LAUNCH=0 ;;
    -h|--help)
      cat <<'USAGE'
Usage: ./scripts/deploy-ios.sh [--build-only] [--no-launch]

Builds the iOS WidgetKit extension (DayfoldWidget.appex), packages Dayfold into a signed .ipa,
and installs it onto a connected physical iOS device.

Environment overrides:
  IOS_SIGN            Code signing identity
  IOS_PROFILE         Path to main app .mobileprovision profile
  IOS_WIDGET_PROFILE  Path to Widget extension .mobileprovision profile (auto-discovered by default)
  IOS_BUNDLE_ID       Main Bundle ID (auto-extracted from profile by default)
  IOS_DEVICE          Physical device UDID (auto-detected via devicectl by default)
USAGE
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

if [[ ! -f "$PROFILE_PATH" ]]; then
  echo "Error: provisioning profile not found: $PROFILE_PATH" >&2
  exit 1
fi

extract_bundle_id() {
  local p="$1"
  local app_id
  app_id="$(
    security cms -D -i "$p" 2>/dev/null \
      | plutil -extract Entitlements.application-identifier raw -o - - 2>/dev/null \
      || true
  )"
  if [[ -z "$app_id" ]]; then
    return 1
  fi
  echo "${app_id#*.}"
}

if [[ -n "${IOS_BUNDLE_ID:-}" ]]; then
  BUNDLE_ID="$IOS_BUNDLE_ID"
else
  BUNDLE_ID="$(extract_bundle_id "$PROFILE_PATH" || true)"
  if [[ -z "$BUNDLE_ID" ]]; then
    echo "Error: failed to read application-identifier from $PROFILE_PATH" >&2
    exit 1
  fi
  if [[ "$BUNDLE_ID" == "*" ]]; then
    BUNDLE_ID="com.liuyue.Dayfold"
  fi
fi

WIDGET_BUNDLE_ID="${BUNDLE_ID}.Widget"

# Auto-discover matching Widget extension provisioning profile in Xcode's profile directory.
if [[ -z "$WIDGET_PROFILE_PATH" ]]; then
  PROFILE_DIR="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
  if [[ -d "$PROFILE_DIR" ]]; then
    while IFS= read -r candidate; do
      cand_id="$(extract_bundle_id "$candidate" || true)"
      if [[ "$cand_id" == "$WIDGET_BUNDLE_ID" ]]; then
        WIDGET_PROFILE_PATH="$candidate"
        break
      fi
    done < <(ls -t "$PROFILE_DIR"/*.mobileprovision 2>/dev/null || true)
  fi
fi

if [[ -z "$WIDGET_PROFILE_PATH" || ! -f "$WIDGET_PROFILE_PATH" ]]; then
  cat >&2 <<EOF
Error: missing provisioning profile for iOS Widget extension ($WIDGET_BUNDLE_ID).

Apple requires each app extension (.appex) to have its own provisioning profile on physical iOS devices:
  1. In your temporary Xcode project (Bundle ID: $BUNDLE_ID), choose File -> New -> Target -> Widget Extension.
  2. Set its Product Name to "Widget" (Bundle ID becomes $WIDGET_BUNDLE_ID), select your Team, and let Xcode auto-sign once with your iPhone selected.
  3. Re-run ./scripts/deploy-ios.sh — this script will auto-discover the new profile automatically.
EOF
  exit 1
fi

echo "==> Building iOS WidgetKit extension ($WIDGET_BUNDLE_ID)"
IOS_WIDGET_BUNDLE_ID="$WIDGET_BUNDLE_ID" "$ROOT_DIR/scripts/build-ios-widget.sh"

echo "==> Packaging Dayfold + Widget for iOS"
echo "    Bundle ID      : $BUNDLE_ID"
echo "    Widget ID      : $WIDGET_BUNDLE_ID"
echo "    Identity       : $SIGN_IDENTITY"
echo "    App Profile    : $PROFILE_PATH"
echo "    Widget Profile : $WIDGET_PROFILE_PATH"

nsh package --target ios \
  --id "$BUNDLE_ID" \
  --sign "$SIGN_IDENTITY" \
  --profile "$PROFILE_PATH" \
  --profile "$WIDGET_PROFILE_PATH"

IPA_PATH="$(ls -t "$ROOT_DIR/.nsh/out/"*.ipa 2>/dev/null | head -n 1 || true)"
if [[ -z "$IPA_PATH" || ! -f "$IPA_PATH" ]]; then
  echo "Error: no .ipa artifact found under $ROOT_DIR/.nsh/out/" >&2
  exit 1
fi
echo "==> Packaged IPA: $IPA_PATH"

if [[ "$BUILD_ONLY" -eq 1 ]]; then
  exit 0
fi

# Auto-detect the connected physical iOS device if IOS_DEVICE wasn't specified.
if [[ -z "$DEVICE_ID" ]]; then
  DEVICE_ID="$(
    python3 - <<'PY'
import json, subprocess, sys, tempfile, os
with tempfile.NamedTemporaryFile(suffix=".json", delete=False) as tf:
    path = tf.name
try:
    subprocess.run(
        ["xcrun", "devicectl", "list", "devices", "--json-output", path],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    devices = data.get("result", {}).get("devices", [])
    for d in devices:
        hw = d.get("hardwareProperties", {})
        conn = d.get("connectionProperties", {})
        if hw.get("reality") == "physical" and conn.get("tunnelState") in ("connected", "available", "unavailable"):
            udid = hw.get("udid") or d.get("identifier")
            if udid:
                print(udid)
                sys.exit(0)
    for d in devices:
        hw = d.get("hardwareProperties", {})
        if hw.get("reality") == "physical":
            udid = hw.get("udid") or d.get("identifier")
            if udid:
                print(udid)
                sys.exit(0)
finally:
    if os.path.exists(path):
        os.unlink(path)
PY
  )"
fi

if [[ -z "$DEVICE_ID" ]]; then
  echo "Error: no connected physical iOS device found. Plug in your iPhone, unlock it, and re-run." >&2
  exit 1
fi

echo "==> Installing onto device: $DEVICE_ID"
xcrun devicectl device install app --device "$DEVICE_ID" "$IPA_PATH"

if [[ "$AUTO_LAUNCH" -eq 1 ]]; then
  echo "==> Launching $BUNDLE_ID on device: $DEVICE_ID"
  xcrun devicectl device process launch --device "$DEVICE_ID" "$BUNDLE_ID" || {
    echo "Note: app installed, but automatic launch failed (unlock iPhone or trust developer profile in Settings -> General -> VPN & Device Management)." >&2
  }
fi

echo "==> Done!"
