#!/bin/bash
set -euo pipefail
version=$3
contents="$1/Contents"
arch=${2/x64/x86_64}
mode=${WIDGET_MODE:-full}
sign=${APPLE_IDENTITY:--}
group=development
if [[ "$sign" != - ]]; then group="${APPLE_TEAM_ID:?}.io.github.mxhi04.pixeltunes.widgets"; fi
ext="$contents/PlugIns/PixelTunesWidgets.appex"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
project="$PWD/native/macos/PixelTunesNative.xcodeproj"
build_target() {
  local target=$1
  shift
  xcodebuild -project "$project" -target "$target" -configuration Release -sdk macosx \
    ARCHS="$arch" ONLY_ACTIVE_ARCH=NO CONFIGURATION_BUILD_DIR="$tmp/products" \
    OBJROOT="$tmp/obj" SYMROOT="$tmp/build" CODE_SIGNING_ALLOWED=NO \
    MARKETING_VERSION="$version" CURRENT_PROJECT_VERSION="$version" "$@" build
}
cp native/macos/WidgetInfo.plist "$tmp/Info.plist"
case "$mode" in
  minimal)
    [[ "$sign" == - ]] || { echo 'Minimal diagnostics require ad hoc signing'; exit 1; }
    exclude=Widget.swift ;;
  full)
    xcrun --find appintentsmetadataprocessor || { echo 'Select full Xcode on the runner'; exit 1; }
    plutil -insert WidgetGroup -string "$group" "$tmp/Info.plist"
    exclude=MinimalWidget.swift ;;
  *) echo "Unsupported widget mode $mode"; exit 1 ;;
esac
build_target PixelTunesWidgets EXCLUDED_SOURCE_FILE_NAMES="$exclude" INFOPLIST_FILE="$tmp/Info.plist"
mkdir -p "$contents/PlugIns"
ditto "$tmp/products/PixelTunesWidgets.appex" "$ext"
flags=(--force --sign "$sign")
if [[ "$sign" != "-" ]]; then
  : "${APPLE_TEAM_ID:?}" "${HOST_PROFILE:?}" "${WIDGET_PROFILE:?}"
  cp "$HOST_PROFILE" "$contents/embedded.provisionprofile"
  cp "$WIDGET_PROFILE" "$ext/Contents/embedded.provisionprofile"
  flags+=(--options runtime --timestamp)
fi
groups=''
entitlements() {
  echo "<plist version=\"1.0\"><dict>$groups$1</dict></plist>"
}
if [[ "$mode" == full ]]; then
  res="$ext/Contents/Resources"
  metadata="$res/Metadata.appintents"
  for intent in PlayPauseIntent PreviousTrackIntent NextTrackIntent ShuffleIntent RepeatIntent; do
    grep -aq "$intent" "$metadata/extract.actionsdata" ||
      { echo "Missing App Intent metadata for $intent"; exit 1; }
    echo "Verified $intent"
  done
  ls -l "$metadata"
  cp src/types/themes.json native/macos/PixelifySans* "$res/"
  cp public/icon-192.png "$res/icon.png"
  cp public/covers/00_saturn_galaxy.png "$res/cover.png"
  printf %s "$group" > "$contents/Resources/widget-group"
  if [[ $sign != - ]]; then
    groups="<key>com.apple.security.application-groups</key><array><string>$group</string></array>"
  fi
  entitlements '' > "$tmp/bridge.plist"
  headers="$(dirname "$(node -p 'process.execPath')")/../include/node"
  target="$arch-apple-macos14.0"
  xcrun clang -target "$target" -I"$headers" -c native/macos/Reload.c -o "$tmp/Reload.o"
  module="$contents/Frameworks/WidgetReload.node"
  xcrun swiftc -target "$target" -emit-library -Xlinker -undefined -Xlinker dynamic_lookup \
    native/macos/Reload.swift "$tmp/Reload.o" -o "$module"
  codesign "${flags[@]}" "$module"
  xcrun swiftc -target "$arch-apple-macos14.0" native/macos/Bridge.swift -o "$contents/MacOS/WidgetBridge"
  codesign "${flags[@]}" --entitlements "$tmp/bridge.plist" "$contents/MacOS/WidgetBridge"
else
  echo 'Minimal static widget. App Intent metadata is unnecessary.'
fi
if [[ "$sign" == - && "$mode" == full ]]; then bash native/macos/auth/build.sh "$contents" "$arch"; fi
scope=''
if [[ "$mode" == full && "$sign" == - ]]; then
  scope='<key>com.apple.security.temporary-exception.files.home-relative-path.read-write</key><array><string>/Library/Application Support/io.github.mxhi04.pixeltunes.widget-dev/</string></array>'
fi
entitlements "<key>com.apple.security.app-sandbox</key><true/>$scope" > "$tmp/widget.plist"
entitlements '<key>com.apple.security.cs.allow-jit</key><true/>' > "$tmp/host.plist"
codesign "${flags[@]}" --entitlements "$tmp/widget.plist" "$ext"
codesign "${flags[@]}" --entitlements "$tmp/host.plist" "$1"
codesign --verify --deep --strict "$1"

if [[ "$mode" == minimal && -n "${WIDGET_REPORT_DIR:-}" ]]; then
  build_target DiagnosticHost
  control="$tmp/products/DiagnosticHost.app"
  mkdir -p "$control/Contents/PlugIns"
  ditto "$ext" "$control/Contents/PlugIns/PixelTunesWidgets.appex"
  codesign --force --sign - "$control"
  diff -qr "$ext" "$control/Contents/PlugIns/PixelTunesWidgets.appex"
  bash native/macos/inspect.sh "$control" "$arch" > "$WIDGET_REPORT_DIR/control.txt" 2>&1
  ditto -c -k --keepParent "$control" "$WIDGET_REPORT_DIR/DiagnosticHost.zip"
fi

# Hosted packaging signs separately so build scripts never inherit the key.
if [[ "$sign" == - && ${GITHUB_ACTIONS:-} != true && "$mode" == full ]]; then
  bash native/macos/sign-host.sh "$1"
fi
