#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ${1:-} == --check-selection ]]; then
    [[ $# == 1 && ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
       ${RUNNER_OS:-} == macOS && ${RUNNER_ARCH:-} == ARM64 ]] || {
        echo 'Account selection is limited to a disposable GitHub-hosted Apple silicon runner.' >&2
        exit 2
    }
fi
work=$(mktemp -d "$PWD/.build/migration.XXXXXXXX")
trap 'rm -r "$work"' EXIT
app="$work/Browsy Migration Tests.app"
cp -cR dist/Browsy.app "$app"
plutil -replace CFBundleIdentifier -string com.browsy.desktop.migration-test "$app/Contents/Info.plist"
./scripts/link.sh "$app" --background -DBROWSY_TEST_BUILD=1 -DBROWSY_PICKER_TEST=1 -Imacos tests/Migration.m
if [[ ${1:-} == --check-selection ]]; then
    ./scripts/welcome-test.sh
    keyboard="$work/Browsy Account Test.app"
    cp -cR dist/Browsy.app "$keyboard"
    plutil -replace CFBundleIdentifier -string com.browsy.desktop.chooser-test "$keyboard/Contents/Info.plist"
    ./scripts/link.sh "$keyboard" -DBROWSY_TEST_BUILD=1 -DBROWSY_CHOOSER_TEST=1 -Imacos tests/AccountSelection.m
    export BROWSY_CHOOSER_BINARY="$keyboard/Contents/MacOS/Browsy"
fi
BROWSY_E2E_APP="$app" node tests/e2e/passwords.mjs "$@"
if [[ $# == 0 ]]; then
    BROWSY_E2E_APP="$app" node tests/e2e/extension-install.mjs
fi
codesign --verify --strict --deep "$app"
