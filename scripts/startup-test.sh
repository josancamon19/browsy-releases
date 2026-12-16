#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d "$PWD/.build/startup.XXXXXXXX")
temporary=$(mktemp -d "$HOME/Library/Application Support/.browsy-initial.XXXXXXXX")
trap 'rm -r "$work" "$temporary"' EXIT
# Chromium looks up the initial preferences file in the bundle's default
# profile path. Give this test its own default as well as its own user data.
app="$work/Browsy Startup.app"
cp -cR dist/Browsy.app "$app"
plutil -replace CFBundleIdentifier -string com.browsy.desktop.startup-test "$app/Contents/Info.plist"
plutil -replace CrProductDirName -string "${temporary##*/}/Library/Application Support/Browsy" "$app/Contents/Info.plist"
./scripts/link.sh "$app" --background -DBROWSY_VERIFY_STARTUP=1 -Imacos tests/Startup.m
BROWSY_TEST_BUILD_ID=$(codesign --display --verbose=4 --architecture arm64 "$app" 2>&1 |
    awk -F= '/^CDHash=/ {print substr($2,1,10)}')
export BROWSY_TEST_BUILD_ID
BROWSY_TEST_HOME="$temporary" node tests/startup.mjs "$app/Contents/MacOS/Browsy"
# Run the same bundle with a fresh test profile and a link on its first launch.
mv "$temporary/Library/Application Support/Browsy" "$temporary/previous-fixture"
BROWSY_TEST_HOME="$temporary" node tests/startup.mjs "$app/Contents/MacOS/Browsy" --initial-link
# A third home covers a first launch interrupted before Chromium starts.
mv "$temporary/Library/Application Support/Browsy" "$temporary/link-fixture"
BROWSY_TEST_HOME="$temporary" node tests/startup.mjs "$app/Contents/MacOS/Browsy" --interrupted-link
codesign --verify --strict --deep "$app"
