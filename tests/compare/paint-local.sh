#!/bin/bash
# Apple silicon, macOS 15+. Keep both copies in a private test directory.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
test "$(uname -m)" = arm64
test "$(sw_vers -productVersion | cut -d. -f1)" -ge 15
quietMac() {
    test "$(sysctl -n kern.memorystatus_vm_pressure_level)" = 1
    sysctl -n vm.loadavg | awk '{if($2>10){print "Defer while the Mac is busy",$2; exit 2}}'
    test "$(df -Pk . | tail -1 | awk '{print $4}')" -gt 5600000
}
quietMac
test "$(df -Pk . | tail -1 | awk '{print $4}')" -gt 7000000
test "$(plutil -extract LSBackgroundOnly raw '.build/Browsy Agent.app/Contents/Info.plist')" = true
work=$(mktemp -d "$PWD/.build/paint.XXXXXXXX")
mounted=0
cleanup() {
    if [[ $mounted == 1 ]]; then hdiutil detach -quiet "$work/mount" || return; fi
    rm -r "$work"
}
trap cleanup EXIT
image="$work/chrome.dmg"
nice -n 18 curl -fsSL --max-filesize 385000000 --limit-rate 9M --max-time 180 --retry 1 \
    --proto '=https' --proto-redir '=https' \
    https://dl.google.com/chrome/mac/universal/stable/GGRO/googlechrome.dmg -o "$image"
quietMac
mkdir "$work/mount"
hdiutil attach -quiet -readonly -nobrowse -noautoopen -mountpoint "$work/mount" "$image"
mounted=1
nice -n 18 ditto "$work/mount/Google Chrome.app" "$work/Google Chrome.app"
hdiutil detach -quiet "$work/mount"
mounted=0
nice -n 18 codesign --verify --deep --architecture arm64 \
    -R='anchor apple generic and certificate leaf[subject.OU] = "EQHXZ8M8AV" and identifier "com.google.Chrome"' \
    "$work/Google Chrome.app"
unlink "$image"
cp -cR '.build/Browsy Agent.app' "$work/Browsy.app"
test "$(plutil -extract LSBackgroundOnly raw "$work/Browsy.app/Contents/Info.plist")" = true
nice -n 18 codesign --verify --strict --deep -R='identifier "com.browsy.desktop.agent"' "$work/Browsy.app"
xcrun clang -arch arm64 -O2 -Wall -Wextra -Werror tests/compare/meter.c -o "$work/meter"
quietMac
nice -n 18 node tests/compare/paint-local.mjs "$work"
