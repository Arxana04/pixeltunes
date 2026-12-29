#!/bin/bash
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted ]] || exit 2
cd "$RUNNER_TEMP/sessions"
profile=$(mktemp -d)
check() {
  CHECK_SESSION="$1" ./PixelTunes.app/Contents/MacOS/PixelTunes --user-data-dir="$profile" --disable-gpu
}
for n in 1 2 3 4 5 6; do
  mv "v$n/PixelTunes.app" .
  codesign --verify --strict --deep PixelTunes.app
  codesign -dvvv PixelTunes.app 2>&1 | grep '^CDHash=' >> hosts
  codesign -dvvv PixelTunes.app/Contents/XPCServices/*.xpc 2>&1 | grep '^CDHash=' >> services
  echo "Host version 2.0.$n"
  if [[ $n == 1 ]]; then check connect; fi
  check "$((n-1))"
  if [[ $n != 6 ]]; then mv PixelTunes.app "v$n/"; fi
done
[[ $(sort -u hosts | wc -l) -eq 6 && $(sort -u services | wc -l) -eq 1 ]]
check 6
check logout
check deny1
check deny2
check legacy
check 1
check logout
