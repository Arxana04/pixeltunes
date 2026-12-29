#!/bin/bash
set -euo pipefail
if [[ ${GITHUB_ACTIONS:-} == true || -d /Applications/Xcode_16.4.app ]]; then export DEVELOPER_DIR=/Applications/Xcode_16.4.app/Contents/Developer; fi
contents=$1
arch=$2
pin=$(cat native/macos/private-signing.sha1)
headers="$(dirname "$(node -p 'process.execPath')")/../include/node"
service=io.github.mxhi04.pixeltunes.auth
dir="$contents/XPCServices/$service.xpc/Contents"
mkdir -p "$dir/MacOS"
cd native/macos/auth
plist="$dir/Info.plist"
plutil -create xml1 "$plist"
plutil -insert CFBundleIdentifier -string "$service" "$plist"
plutil -insert CFBundlePackageType -string 'XPC!' "$plist"
plutil -insert CFBundleVersion -string 1 "$plist"
plutil -insert CFBundleExecutable -string PixelTunesAuth "$plist"
plutil -insert XPCService -json '{"ServiceType":"Application","JoinExistingSession":true}' "$plist"
flags=(-target "$arch-apple-macos14.0" -fobjc-arc -O2 -framework Foundation -DPIN="\"$pin\"")
xcrun clang "${flags[@]}" -Wno-deprecated-declarations -framework Security Service.m Spotify.m -o "$dir/MacOS/PixelTunesAuth"
xcrun clang "${flags[@]}" -I"$headers" -bundle -undefined dynamic_lookup Bridge.m -o "$contents/Frameworks/Session.node"
codesign --force --sign - "$contents/Frameworks/Session.node"
codesign --force --sign - "${dir%/Contents}"
