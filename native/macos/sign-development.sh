#!/bin/bash
# Publisher-side only. Work on a copy of a verified full development build.
set -euo pipefail
if [[ $# != 3 || ! $1 =~ ^[[:xdigit:]]{40}$ || $3 != /*.zip || -e $3 ]]; then
  echo 'Usage: sign-development.sh CERT_SHA1 /path/PixelTunes.app /absolute/new.zip' >&2
  exit 2
fi
identity=$1
bundle=io.github.mxhi04.pixeltunes
codesign --verify --deep --strict "$2"
info=$(codesign -dv "$2" 2>&1)
grep -Fxq "Identifier=$bundle" <<<"$info"
grep -Fxq 'Signature=adhoc' <<<"$info"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
app="$tmp/PixelTunes.app"
ditto "$2" "$app"
# Require both the publisher's exact certificate and the original identifier.
requirement="identifier \"$bundle\" and certificate leaf = H\"$identity\""
codesign --force --sign "$identity" --timestamp=none \
  --preserve-metadata=identifier,entitlements,flags \
  -r="designated => $requirement" "$app"
codesign --verify --deep --strict "$app"
codesign --verify -R="$requirement" "$app"
ditto -c -k --keepParent "$app" "$3"
