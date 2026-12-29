#!/bin/bash
# Sign the nested Keychain service before sealing its host.
set -euo pipefail
app=${1:?Expected a staged Mac app}
identity=$(cat "$(dirname "$0")/private-signing.sha1")
[[ "$identity" =~ ^[[:xdigit:]]{40}$ ]] || exit 2
bundle=io.github.mxhi04.pixeltunes
codesign --verify --deep --strict "$app"
info=$(codesign -dv "$app" 2>&1)
grep -Fxq "Identifier=$bundle" <<<"$info"
grep -Fxq 'Signature=adhoc' <<<"$info"
service="$app/Contents/XPCServices/$bundle.auth.xpc"
if [[ -d "$service" ]]; then
  codesign --force --options runtime --timestamp=none --sign "$identity" "$service"
  codesign -dvvv "$service" 2>&1 | grep '^CDHash='
fi
requirement="identifier \"$bundle\" and certificate leaf = H\"$identity\""
codesign --force --sign "$identity" --timestamp=none \
  --preserve-metadata=identifier,entitlements,flags \
  -r="designated => $requirement" "$app"
codesign --verify --deep --strict "$app"
codesign --verify -R="$requirement" "$app"
