#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d "$PWD/.build/number-keys.XXXXXXXX")
trap 'rm -r "$work"' EXIT
app="$work/Browsy Number Keys.app"
cp -cR dist/Browsy.app "$app"
plutil -replace CFBundleIdentifier -string com.browsy.desktop.test.numbers "$app/Contents/Info.plist"
./scripts/link.sh "$app" --background -DBROWSY_TEST_BUILD=1 -Imacos tests/NumberKeys.m
node tests/number-keys.mjs "$app"
codesign --verify --strict --deep "$app"
