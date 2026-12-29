#!/bin/bash
# Read-only. No credentials, titles, account names, artwork or command payloads.
set -eu
app=${1:-"$HOME/Applications/PixelTunes.app"}
res="$app/Contents/Resources"
ext="$app/Contents/PlugIns/PixelTunesWidgets.appex"
if ! test -f "$res/widget-group"; then
  echo 'This app has no native playback bridge. Check for the minimal diagnostic build.'
  exit 1
fi
group=$(cat "$res/widget-group")
if [[ "$group" == development ]]; then
  dir="$HOME/Library/Application Support/io.github.mxhi04.pixeltunes.widget-dev"
else
  dir="$HOME/Library/Group Containers/$group"
fi
pluginkit -m -A -D -v -i io.github.mxhi04.pixeltunes.widgets
for intent in PlayPauseIntent PreviousTrackIntent NextTrackIntent ShuffleIntent RepeatIntent; do
  if grep -aq "$intent" "$ext/Contents/Resources/Metadata.appintents/extract.actionsdata"; then
    echo "Metadata contains $intent"
  else
    echo "Missing $intent"
  fi
done
if [[ -f "$dir/state.json" ]]; then
  for key in schemaVersion source status themeId isPlaying shuffle repeatMode canToggle canPrevious canNext canRepeat canShuffle updatedAt; do
    echo "$key $(plutil -extract "$key" raw "$dir/state.json" 2>/dev/null || echo unknown)"
  done
  stat -f 'Heartbeat %Sm' "$dir/state.json"
  for ack in "$dir"/commands/*.ack; do
    [[ -f "$ack" ]] || continue
    echo "Receipt $(basename "$ack") $(plutil -extract result raw "$ack")"
  done
else
  echo 'No snapshot from the host yet'
fi
/usr/bin/log show --last 5m --info --style compact --predicate 'subsystem == "io.github.mxhi04.pixeltunes.widgets" AND category == "player"' | tail -60
