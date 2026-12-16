#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d "$PWD/.build/ui.XXXXXXXX")
trap 'rm -r "$work"' EXIT
app="$work/Browsy UI Tests.app"
cp -cR dist/Browsy.app "$app"
plutil -replace CFBundleIdentifier -string com.browsy.desktop.test "$app/Contents/Info.plist"
if [[ ${1:-} == --bench ]]; then
    ./scripts/link.sh "$app" --background -DBROWSY_TEST_BUILD=1 -Imacos tests/SidebarBench.m tests/TabRefresh.m
    node tests/sidebar-bench.mjs "$app/Contents/MacOS/Browsy"
else
    ./scripts/link.sh "$app" --background -DBROWSY_TEST_BUILD=1 -DBROWSY_ARC_FIXTURE=1 \
        -DBROWSY_MEDIA_PANEL_TEST=1 -Imacos tests/AppKit.m tests/MediaPermissions.m
    node tests/native.mjs "$app/Contents/MacOS/Browsy"
fi
codesign --verify --strict --deep "$app"
