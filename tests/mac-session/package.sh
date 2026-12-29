#!/bin/bash
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted ]] || exit 2
arch=$(node -p process.arch)
out="$RUNNER_TEMP/sessions"
mkdir -p "$out"
# Compile the shipping helper separately for a signature stability check.
mkdir -p "$out/production/Frameworks"
bash native/macos/auth/build.sh "$out/production" "$(uname -m)"
python3 - <<'PY'
from pathlib import Path
p=Path('native/macos/auth/Spotify.m')
s=p.read_text().replace('@interface NoRedirect', Path('tests/mac-session/transport.m').read_text()+'\n@interface NoRedirect')
p.write_text(s.replace('config.URLCache = nil;', 'config.URLCache = nil; config.protocolClasses = @[Fixture.class];'))
p=Path('electron/main.cjs')
p.write_text(p.read_text().split('if (!app.requestSingleInstanceLock())')[0]+Path('tests/mac-session/packaged.cjs').read_text())
PY
node scripts/package-desktop.mjs darwin "$arch"
app="release/PixelTunes-darwin-$arch/PixelTunes.app"
for n in 1 2 3 4 5 6; do
  target="$out/v$n/PixelTunes.app"
  mkdir -p "$out/v$n"
  cp -cR "$app" "$target"
  plutil -replace CFBundleVersion -string "2.0.$n" "$target/Contents/Info.plist"
  plutil -replace CFBundleShortVersionString -string "2.0.$n" "$target/Contents/Info.plist"
  codesign --force --sign - --preserve-metadata=identifier,entitlements,flags "$target"
done
