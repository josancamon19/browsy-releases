#!/bin/bash
# The media tests cannot run in the ordinary browser or the debugging agent.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d "$PWD/.build/media.XXXXXXXX")
trap 'rm -r "$work"' EXIT
app="$work/Browsy Media Tests.app"
cp -cR dist/Browsy.app "$app"
plutil -replace CFBundleIdentifier -string com.browsy.desktop.test.media "$app/Contents/Info.plist"
./scripts/link.sh "$app" --background -DBROWSY_MEDIA_TEST=1
BROWSY_E2E_APP="$app" node tests/e2e/media.mjs
codesign --verify --strict --deep "$app"
