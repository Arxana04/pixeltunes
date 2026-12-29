#!/bin/bash
# Self-signed Keychain partitions depend on the helper's CodeDirectory hash.
# Changing these pins requires a tested credential migration.
set -euo pipefail
service=$1
codesign --verify --strict "$service"
arch=$(lipo -archs "$service/Contents/MacOS/PixelTunesAuth")
case "$arch" in
  arm64) expected=ca243d533b6baec174e56b85b38a9e02783c68c2 ;;
  x86_64) expected=fe5f1a5016db16a0fecc48e520b1b6a8417232a2 ;;
  *) echo "Unexpected helper architecture $arch" >&2; exit 1 ;;
esac
actual=$(codesign -dvvv "$service" 2>&1 | sed -n 's/^CDHash=//p')
echo "Production $arch CDHash=$actual"
if [[ "$actual" != "$expected" ]]; then
  echo "PixelTunesAuth identity changed. Stop packaging and check the Xcode 16.4 build before shipping." >&2
  exit 1
fi
