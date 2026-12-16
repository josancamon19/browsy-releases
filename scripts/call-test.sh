#!/bin/bash
# This check requires its own Mac desktop, never the local user session.
set -euo pipefail
[[ $# == 0 && ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   ${RUNNER_OS:-} == macOS && ${RUNNER_ARCH:-} == ARM64 && ${RUNNER_TEMP:-} == /* ]] || {
    echo 'Media prompts require a disposable hosted Apple silicon runner.' >&2
    exit 2
}
cd "$(dirname "$0")/.."
work=$(mktemp -d "$PWD/.build/call.XXXXXXXX")
trap 'rm -r "$work"' EXIT
app="$work/Browsy Call Tests.app"
cp -cR dist/Browsy.app "$app"
plutil -replace CFBundleIdentifier -string com.browsy.desktop.test.call "$app/Contents/Info.plist"
./scripts/link.sh "$app" -DBROWSY_TEST_BUILD=1 -DBROWSY_CALL_TEST=1 -Imacos tests/Call.m
codesign --force --sign - --entitlements macos/Media.entitlements --timestamp=none "$app"
codesign --verify --strict --deep "$app"
BROWSY_E2E_APP="$app" node tests/e2e/call.mjs
