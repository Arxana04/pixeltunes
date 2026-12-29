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
p.write_text(s.split('    NSURLSessionConfiguration *config')[0]+'    return fixture(request);\n}\n')
p=Path('electron/main.cjs')
p.write_text(p.read_text().split('if (!app.requestSingleInstanceLock())')[0]+Path('tests/mac-session/packaged.cjs').read_text())
PY
# Retry only a transient Electron download failure.
for attempt in 1 2 3; do
  if node scripts/package-desktop.mjs darwin "$arch" 2>&1 | tee "$out/build.log"; then break; fi
  [[ $attempt -lt 3 ]] && grep -q 'FetchDownloader.download' "$out/build.log" || exit 1
  sleep 5
done
app="release/PixelTunes-darwin-$arch/PixelTunes.app"
for n in 1 2 3 4 5 6; do
  target="$out/v$n/PixelTunes.app"
  mkdir -p "$out/v$n"
  cp -cR "$app" "$target"
  plutil -replace CFBundleVersion -string "2.0.$n" "$target/Contents/Info.plist"
  plutil -replace CFBundleShortVersionString -string "2.0.$n" "$target/Contents/Info.plist"
  codesign --force --sign - --preserve-metadata=identifier,entitlements,flags "$target"
done
