#!/bin/bash
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted ]] || exit 2
cd tests/mac-session
pin=$(cat ../../native/macos/private-signing.sha1)
host=io.github.mxhi04.pixeltunes.probe
service=$host.auth
compile() {
  local dir=$1 id=$2 type=$3 version=$4
  mkdir -p "$dir/Contents/MacOS"
  local plist="$dir/Contents/Info.plist"
  plutil -create xml1 "$plist"
  plutil -insert CFBundleIdentifier -string "$id" "$plist"
  plutil -insert CFBundlePackageType -string "$type" "$plist"
  plutil -insert CFBundleVersion -string "$version" "$plist"
  plutil -insert CFBundleExecutable -string Probe "$plist"
  if [[ $type == 'XPC!' ]]; then
    plutil -insert XPCService -json '{"ServiceType":"Application","JoinExistingSession":true}' "$plist"
  fi
  clang -fobjc-arc -mmacosx-version-min=14.0 -framework Security -framework Foundation \
    -Wno-deprecated-declarations -DPIN="\"$pin\"" -DBUILD="\"$version\"" "${@:5}" probe.m -o "$dir/Contents/MacOS/Probe"
}
compile "$RUNNER_TEMP/$service.xpc" "$service" 'XPC!' 1 -DHELPER
for version in 1 2 3 4 5 6 7; do
  compile "$RUNNER_TEMP/$version/Probe.app" "$host" APPL "$version"
done
