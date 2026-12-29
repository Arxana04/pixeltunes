#!/bin/bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]] || exit 2
: "${PT_PRIVATE_P12:?Missing publisher certificate}" "${PT_PRIVATE_PASSWORD:?Missing certificate password}"
tmp=$(mktemp -d)
key="$tmp/publisher.keychain-db"
cleanup() {
  security delete-keychain "$key" || true
  rm -rf "$tmp"
}
trap cleanup EXIT
password=$(openssl rand -hex 32)
security create-keychain -p "$password" "$key"
security unlock-keychain -p "$password" "$key"
security list-keychains -d user -s "$key" "$HOME/Library/Keychains/login.keychain-db"
printf '%s' "$PT_PRIVATE_P12" | base64 -D > "$tmp/key.p12"
security import "$tmp/key.p12" -k "$key" -P "$PT_PRIVATE_PASSWORD" -T /usr/bin/codesign -x
unset PT_PRIVATE_P12 PT_PRIVATE_PASSWORD
rm "$tmp/key.p12"
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$key" >/dev/null
if [[ ${1:-} == --session-prototype ]]; then
  bash tests/mac-session/sign.sh
  exit
fi
if [[ ${1:-} == --check-helpers ]]; then
  for arch in x86_64 arm64; do
    service="$RUNNER_TEMP/$arch/XPCServices/io.github.mxhi04.pixeltunes.auth.xpc"
    codesign --force --options runtime --timestamp=none --sign "$(cat native/macos/private-signing.sha1)" "$service"
    codesign --verify --strict "$service"
    codesign -dvvv "$service" 2> "$tmp/info"
    echo "Production $arch $(grep '^CDHash=' "$tmp/info")"
  done
  exit
fi
if [[ ${1:-} == --packaged-session ]]; then
  shift
  export PT_TEST_CLONES=1
  service="$RUNNER_TEMP"/sessions/production/XPCServices/io.github.mxhi04.pixeltunes.auth.xpc
  codesign --force --options runtime --timestamp=none --sign "$(cat native/macos/private-signing.sha1)" "$service"
  codesign -dvvv "$service" 2> "$tmp/info"
  echo "Production $(grep "^CDHash=" "$tmp/info")"
fi
for app in "$@"; do
  bash native/macos/sign-host.sh "$app"
done
