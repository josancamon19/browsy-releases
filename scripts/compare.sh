#!/bin/bash
# Build isolated test executables, then run only one browser tree at a time.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-tabs}" in
    tabs) flags=(-DBROWSY_COMPARE_TABS=1 -Imacos tests/compare/Rail.m) ;;
    sites) flags=(-DBROWSY_COMPARE_SITES=1) ;;
    project) flags=(-DBROWSY_COMPARE_SITES=1 -DBROWSY_COMPARE_PROJECT=1) ;;
    compiler|speedometer) ;;
    *) echo "Unknown comparison" >&2; exit 1 ;;
esac
work=$(mktemp -d "$PWD/.build/compare.XXXXXXXX")
mounted=0
cleanup() {
    if [[ $mounted == 1 ]]; then hdiutil detach -quiet "$work/mount" || return; fi
    rm -r "$work"
}
trap cleanup EXIT
test "$(sysctl -n kern.memorystatus_vm_pressure_level)" = 1 || {
    echo "Comparison paused because the Mac is under memory pressure." >&2
    exit 1
}
# Check the Google signature and identifier before passing headless flags.
check_chrome() {
    codesign --verify --deep --architecture arm64 \
        -R='anchor apple generic and certificate leaf[subject.OU] = "EQHXZ8M8AV" and identifier "com.google.Chrome"' "$1"
    [[ -x "$1/Contents/MacOS/Google Chrome" ]] || { echo 'Missing Chrome executable.' >&2; exit 1; }
}
check_chrome '/Applications/Google Chrome.app'
if [[ "${BROWSY_COMPARE_CHROME:-}" == stable ]]; then
    # Test the current release alongside an older installed Chrome. Do not
    # install it, change the system browser, or write to /Applications.
    curl -fsS --proto '=https' --proto-redir '=https' -L --retry 2 --max-time 300 \
        https://dl.google.com/chrome/mac/universal/stable/GGRO/googlechrome.dmg -o "$work/stable.dmg"
    mkdir "$work/mount"
    hdiutil attach -quiet -readonly -nobrowse -noautoopen -mountpoint "$work/mount" "$work/stable.dmg"
    mounted=1
    export BROWSY_COMPARE_CHROME="$work/Google Chrome.app"
    ditto --norsrc --noextattr "$work/mount/Google Chrome.app" "$BROWSY_COMPARE_CHROME"
    hdiutil detach -quiet "$work/mount"
    mounted=0
fi
if [[ -n "${BROWSY_COMPARE_CHROME:-}" ]]; then check_chrome "$BROWSY_COMPARE_CHROME"; fi
if [[ "${BROWSY_COMPARE_ARC:-0}" == 1 ]]; then
    tests/compare/arc-core.sh "$work/ArcKit.app"
fi
app="$work/Browsy Comparison.app"
cp -cR ".build/Browsy Agent.app" "$app"
if [[ "${1:-tabs}" != compiler && "${1:-tabs}" != speedometer ]]; then
    plutil -replace CFBundleIdentifier -string com.browsy.desktop.test.compare "$app/Contents/Info.plist"
    ./scripts/link.sh "$app" --background "${flags[@]}"
fi
xcrun clang -arch arm64 -O2 -Wall -Wextra -Werror tests/compare/meter.c -o "$work/meter"
nice -n 14 node tests/compare/run.mjs "$work" "${1:-tabs}"
