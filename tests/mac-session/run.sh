#!/bin/bash
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted ]] || exit 2
cd "$RUNNER_TEMP"
# Use the runner's normal login Keychain without unlocking it or changing ACLs.
security default-keychain -d user
switch_app() {
  if [[ -n ${current:-} ]]; then mv Probe.app "$current/"; fi
  current=$1
  mv "$current/Probe.app" .
}
check() {
  if ! Probe.app/Contents/MacOS/Probe "$1" "$2" | tee -a probe-results; then
    /usr/bin/log show --last 10s --predicate 'process == "securityd"' --style compact | tail -25
    exit 1
  fi
  sleep 1
}
switch_app 1
check connect ok
check restore/0 connected
for version in 2 3 4 5 6; do
  switch_app "$version"
  check "refresh/$((version-2))" ok
  check "restore/$((version-1))" connected
done
switch_app 7
rc=0
Probe.app/Contents/MacOS/Probe restore/5 connected || rc=$?
[[ $rc == 42 ]] || { echo "Unexpected impostor result $rc"; exit 1; }
echo "Lookalike rejected"
switch_app 6
check restore/5 connected
check logout ok
check restore/5 signed-out
check connect ok
check restore/0 connected
check logout ok
[[ $(awk -F'helper=' '{print $2}' probe-results | sort -u | wc -l) -eq 18 ]]
echo "All 18 calls used separate helper processes"
