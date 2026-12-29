#!/bin/bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]] || exit 2
for version in 1 2 3; do
  app="$RUNNER_TEMP/$version/PixelTunes.app"
  mkdir -p "$(dirname "$app")"
  ditto node_modules/electron/dist/Electron.app "$app"
  plist="$app/Contents/Info.plist"
  plutil -replace CFBundleIdentifier -string io.github.mxhi04.pixeltunes "$plist"
  plutil -replace CFBundleName -string PixelTunes "$plist"
  plutil -replace CFBundleShortVersionString -string "1.0.$version" "$plist"
  src="$app/Contents/Resources/app"
  mkdir "$src"
  printf '{"name":"pixel-music-player","version":"1.0.%s","main":"main.cjs"}' "$version" > "$src/package.json"
  cat native/macos/session-probe.cjs > "$src/main.cjs"
  sed -n '/^const tokenEndpoint =/,/^function launchSpotifyInBackground/{ /^function launchSpotifyInBackground/!p; }' electron/main.cjs >> "$src/main.cjs"
  codesign --deep --force --sign - "$app"
done
