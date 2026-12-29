#!/bin/bash
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted ]] || exit 2
pin=$(cat native/macos/private-signing.sha1)
service=io.github.mxhi04.pixeltunes.probe.auth.xpc
cd "$RUNNER_TEMP"
codesign --force --options runtime --timestamp=none --sign "$pin" "$service"
for version in 1 2 3 4 5 6 7; do
  app="$RUNNER_TEMP/$version/Probe.app"
  mkdir -p "$app/Contents/XPCServices"
  ditto "$service" "$app/Contents/XPCServices/$service"
  signer=$pin
  if [[ $version == 7 ]]; then signer=-; fi
  codesign --force --options runtime --timestamp=none --sign "$signer" "$app"
  codesign --verify --deep --strict "$app"
  diff -qr "$service" "$app/Contents/XPCServices/$service"
  codesign -dvvv "$app" 2>&1 | grep '^CDHash='
done
