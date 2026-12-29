#!/bin/bash
# Publisher-side only. Work on a copy of a verified full development build.
set -euo pipefail
if [[ $# != 2 || $2 != /*.zip || -e $2 ]]; then
  echo 'Usage: sign-development.sh /path/PixelTunes.app /absolute/new.zip' >&2
  exit 2
fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
app="$tmp/PixelTunes.app"
ditto "$1" "$app"
bash "$(dirname "$0")/sign-host.sh" "$app"
ditto -c -k --keepParent "$app" "$2"
