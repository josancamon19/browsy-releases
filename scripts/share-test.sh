#!/bin/bash
# Never launch the capture fixture on a development Mac or self-hosted runner.
set -euo pipefail
[[ $# == 0 && ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   ${RUNNER_OS:-} == macOS && ${RUNNER_ARCH:-} == ARM64 && ${RUNNER_TEMP:-} == /* ]] || {
    echo 'Tab sharing requires a disposable GitHub-hosted Apple silicon runner.' >&2
    exit 2
}
cd "$(dirname "$0")/.."
work=$(mktemp -d "$PWD/.build/share.XXXXXXXX")
trap 'rm -r "$work"' EXIT
app="$work/Browsy Share Tests.app"
cp -cR ".build/Browsy Agent.app" "$app"
plutil -replace CFBundleIdentifier -string com.browsy.desktop.test.share "$app/Contents/Info.plist"
./scripts/link.sh "$app" --background -DBROWSY_TAB_SHARE_TEST=1
BROWSY_E2E_APP="$app" node tests/e2e/share.mjs
codesign --verify --strict --deep "$app"
