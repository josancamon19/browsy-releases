#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d "$PWD/.build/buttons.XXXXXXXX")
trap 'rm -r "$work"' EXIT
app="$work/Browsy Site Tests.app"
cp -cR dist/Browsy.app "$app"
plutil -replace CFBundleIdentifier -string com.browsy.desktop.buttons-test "$app/Contents/Info.plist"
./scripts/link.sh "$app" --background -DBROWSY_TEST_BUILD=1 -Imacos tests/SiteButtons.m
xcrun clang -arch arm64 -O2 -Wall -Wextra tests/footprint.c -o .build/footprint
BROWSY_E2E_APP="$app" node tests/e2e/site-buttons.mjs "$@"
codesign --verify --strict --deep "$app"
