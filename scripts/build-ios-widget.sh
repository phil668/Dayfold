#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT_DIR/ios/DayfoldWidget/DayfoldWidget.swift"
PLIST_SRC="$ROOT_DIR/ios/DayfoldWidget/Info.plist"
WIDGET_BUNDLE_ID="${IOS_WIDGET_BUNDLE_ID:-com.liuyue.Dayfold.Widget}"

HOST_OS_BUILD="$(sw_vers -buildVersion)"
XCODE_VER_RAW="$(xcodebuild -version | awk '/^Xcode /{print $2}')"
XCODE_BUILD="$(xcodebuild -version | awk '/^Build version /{print $3}')"
# Format Xcode version like 27.3 -> 2730 (or 16.2 -> 1620)
XCODE_MAJOR="${XCODE_VER_RAW%%.*}"
XCODE_MINOR="${XCODE_VER_RAW#*.}"
XCODE_MINOR="${XCODE_MINOR%%.*}"
DT_XCODE="$(printf "%02d%d0" "$XCODE_MAJOR" "$XCODE_MINOR")"

build_slice() {
  local sdk="$1"
  local target="$2"
  local out_dir="$3"
  local supported_platform="$4"
  local sdk_path sdk_version sdk_build
  sdk_path="$(xcrun --sdk "$sdk" --show-sdk-path)"
  sdk_version="$(xcrun --sdk "$sdk" --show-sdk-version)"
  sdk_build="$(xcrun --sdk "$sdk" --show-sdk-build-version)"

  local appex="$out_dir/DayfoldWidget.appex"
  rm -rf "$appex"
  mkdir -p "$appex"

  echo "==> Compiling DayfoldWidget.appex ($sdk / $target)"
  xcrun --sdk "$sdk" swiftc \
    -O \
    -parse-as-library \
    -application-extension \
    -target "$target" \
    -sdk "$sdk_path" \
    -framework WidgetKit \
    -framework SwiftUI \
    -framework Foundation \
    -Xlinker -e -Xlinker _NSExtensionMain \
    -Xlinker -rpath -Xlinker @executable_path/Frameworks \
    -Xlinker -rpath -Xlinker @executable_path/../../Frameworks \
    "$SRC" \
    -o "$appex/DayfoldWidget"

  cp "$PLIST_SRC" "$appex/Info.plist"
  local plist="$appex/Info.plist"
  /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier $WIDGET_BUNDLE_ID" "$plist"
  /usr/libexec/PlistBuddy -c "Delete :CFBundleSupportedPlatforms" "$plist" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Add :CFBundleSupportedPlatforms array" "$plist"
  /usr/libexec/PlistBuddy -c "Add :CFBundleSupportedPlatforms:0 string $supported_platform" "$plist"
  /usr/libexec/PlistBuddy -c "Delete :UIDeviceFamily" "$plist" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Add :UIDeviceFamily array" "$plist"
  /usr/libexec/PlistBuddy -c "Add :UIDeviceFamily:0 integer 1" "$plist"
  /usr/libexec/PlistBuddy -c "Add :UIDeviceFamily:1 integer 2" "$plist"

  for kv in \
    "BuildMachineOSBuild:$HOST_OS_BUILD" \
    "DTCompiler:com.apple.compilers.llvm.clang.1_0" \
    "DTPlatformBuild:$sdk_build" \
    "DTPlatformName:$sdk" \
    "DTPlatformVersion:$sdk_version" \
    "DTSDKBuild:$sdk_build" \
    "DTSDKName:${sdk}${sdk_version}" \
    "DTXcode:$DT_XCODE" \
    "DTXcodeBuild:$XCODE_BUILD"
  do
    local k="${kv%%:*}"
    local v="${kv#*:}"
    /usr/libexec/PlistBuddy -c "Delete :$k" "$plist" 2>/dev/null || true
    /usr/libexec/PlistBuddy -c "Add :$k string $v" "$plist"
  done

  echo "    Built: $appex ($WIDGET_BUNDLE_ID, $supported_platform, ${sdk}${sdk_version})"
}

build_slice iphoneos "arm64-apple-ios17.0" "$ROOT_DIR/ios/build/iphoneos" "iPhoneOS"
build_slice iphonesimulator "arm64-apple-ios17.0-simulator" "$ROOT_DIR/ios/build/iphonesimulator" "iPhoneSimulator"
