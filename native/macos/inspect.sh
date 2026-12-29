#!/bin/bash
set -euo pipefail
app=${1:-"$HOME/Applications/PixelTunes.app"}
arch=${2:-$(uname -m)}
arch=${arch/x64/x86_64}
ext="$app/Contents/PlugIns/PixelTunesWidgets.appex"
id=io.github.mxhi04.pixeltunes
status=0
problem() { echo "CHECK FAILED $*" >&2; status=1; }
for bundle in "$app" "$ext"; do
  echo "$bundle"
  plist="$bundle/Contents/Info.plist"
  test -f "$plist" || { echo "Missing $plist"; exit 1; }
  plutil -p "$plist"
  bin="$bundle/Contents/MacOS/$(plutil -extract CFBundleExecutable raw "$plist")"
  test -x "$bin" || problem "$bin permissions"
  file "$bin"
  lipo "$bin" -verify_arch "$arch" || problem "$arch"
  otool -arch "$arch" -L "$bin"
  codesign -dvv --entitlements :- "$bundle" || problem "signature $bundle"
  codesign --verify --deep --strict --verbose=4 "$bundle" || problem "$bundle"
done
[[ $(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist") == "$id" ]] || problem 'host ID'
[[ $(plutil -extract CFBundleIdentifier raw "$plist") == "$id.widgets" ]] || problem 'extension ID'
[[ $(plutil -extract CFBundlePackageType raw "$plist") == 'XPC!' ]] || problem 'extension type'
[[ $(plutil -extract NSExtension.NSExtensionPointIdentifier raw "$plist") == com.apple.widgetkit-extension ]] || problem 'extension point'
otool -arch "$arch" -L "$bin" | grep -E 'WidgetKit.framework' || problem 'WidgetKit'
otool -arch "$arch" -L "$bin" | grep -E 'SwiftUI.framework' || problem 'SwiftUI'
offset=$(otool -arch "$arch" -l "$bin" | awk '/entryoff/{print $2}')
echo "LC_MAIN entryoff $offset"
base=$(otool -arch "$arch" -l "$bin" | awk '/segname __TEXT$/{text=1} text && /vmaddr/ && !seen++{print $2}')
entry=$(printf '0x%016x' "$((base + offset))")
echo "Expected extension entry $entry"
otool -arch "$arch" -Iv "$bin" | awk -v addr="$entry" '
  /_NSExtensionMain$/ {print; if ($1 == addr) found=1}
  END {exit !found}
' || problem 'LC_MAIN does not point at the NSExtensionMain stub'
if [[ $# -ge 2 ]]; then
  find "$app" -print
else
  find "$ext" -print
  pluginkit -m -A -D -v -i "$id.widgets" || echo 'No PluginKit match'
  /usr/bin/log show --last 3m --info --style compact --predicate \
    'process == "PixelTunesWidgets" OR ((process == "chronod" OR process == "launchd" OR process == "amfid" OR process == "containermanagerd") AND eventMessage CONTAINS[c] "pixeltunes")' | tail -120
fi
exit "$status"
