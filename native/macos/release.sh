#!/bin/bash
# CI only. Use an ephemeral runner with a temporary signing keychain.
set -euo pipefail
: "${APPLE_TEAM_ID:?}" "${APPLE_IDENTITY:?}" "${APPLE_P12:?}" "${APPLE_PASSWORD:?}"
tmp=$(mktemp -d)
key="$tmp/build.keychain-db"
cleanup() {
  security delete-keychain "$key" || true
  rm -rf "$tmp"
}
trap cleanup EXIT
password=$(openssl rand -hex 24)
security create-keychain -p "$password" "$key"
security unlock-keychain -p "$password" "$key"
security list-keychains -d user -s "$key" "$HOME/Library/Keychains/login.keychain-db"
echo "$APPLE_P12" | base64 -D > "$tmp/sign.p12"
security import "$tmp/sign.p12" -k "$key" -P "$APPLE_PASSWORD" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$key"
export HOST_PROFILE="$tmp/host.provisionprofile" WIDGET_PROFILE="$tmp/widget.provisionprofile"
echo "${HOST_PROFILE_BASE64:?}" | base64 -D > "$HOST_PROFILE"
echo "${WIDGET_PROFILE_BASE64:?}" | base64 -D > "$WIDGET_PROFILE"
echo "${NOTARY_KEY_BASE64:?}" | base64 -D > "$tmp/key.p8"
unset APPLE_PASSWORD APPLE_P12 NOTARY_KEY_BASE64 HOST_PROFILE_BASE64 WIDGET_PROFILE_BASE64
npm run package:mac -- "$ARCH"
bundle="release/PixelTunes-darwin-$ARCH/PixelTunes.app"
ditto -c -k --keepParent "$bundle" "$tmp/check.zip"
xcrun notarytool submit "$tmp/check.zip" --key "$tmp/key.p8" --key-id "${NOTARY_KEY_ID:?}" --issuer "${NOTARY_ISSUER:?}" --wait
xcrun stapler staple "$bundle"
spctl --assess --type execute "$bundle"
