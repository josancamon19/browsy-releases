#!/bin/bash
# Run from the fresh v0.1.13 checkout. The host deletes this job's workspace.
set -euo pipefail
test "$GITHUB_ACTIONS" = true
test "$RUNNER_ENVIRONMENT" = github-hosted
test "$RUNNER_ARCH" = ARM64
test "$GITHUB_REPOSITORY" = josancamon19/browsy-releases
test "$GITHUB_REF" = refs/heads/verify/navigation-013
test "$(git rev-parse HEAD)" = 5502e04f53cd0a7152c7c2cc1f88fd161a780969
test "$(git rev-parse 'HEAD^{tree}')" = fe66ba1c7521e200bc1d3c53c691d758853cdb0d
test "$(sysctl -n kern.memorystatus_vm_pressure_level)" = 1
git diff --exit-code
git diff --cached --exit-code
for f in tests/compare/{page.js,process.mjs,meter.c,results.mjs} scripts/{agent,cdp}.mjs;do
    cmp "$f" "report-tools/$f"
done
work="$RUNNER_TEMP/navigation"
mkdir -m 700 "$work" "$work/mount"
curl -fsSL --proto '=https' --proto-redir '=https' --max-time 300 --retry 2 \
    https://dl.google.com/chrome/mac/universal/stable/GGRO/googlechrome.dmg -o "$work/chrome.dmg"
hdiutil attach -quiet -readonly -nobrowse -noautoopen -mountpoint "$work/mount" "$work/chrome.dmg"
trap 'hdiutil detach -quiet "$work/mount"' EXIT
ditto --norsrc --noextattr "$work/mount/Google Chrome.app" "$work/Google Chrome.app"
hdiutil detach -quiet "$work/mount"
trap - EXIT
codesign --verify --deep --architecture arm64 \
    -R='anchor apple generic and certificate leaf[subject.OU] = "EQHXZ8M8AV" and identifier "com.google.Chrome"' \
    "$work/Google Chrome.app"
test "$(plutil -extract CFBundleShortVersionString raw "$work/Google Chrome.app/Contents/Info.plist")" = 159.0.8154.108
xcrun clang -arch arm64 -O2 -Wall -Wextra -Werror tests/compare/meter.c -o "$work/meter"
cp -cR ".build/Browsy Agent.app" "$work/Browsy.app"
codesign --verify --strict --deep "$work/Browsy.app"

# Keep the control binary intact. Each alternative is an independent build
# of the exact release with one setting removed from launch.rs.
variant() {
    local target="$work/$1.app"
    local folder="$work/$1"
    mkdir "$folder"
    git archive HEAD | tar -xf - -C "$folder"
    cp -cR "$work/Browsy.app" "$target"
    (
        cd "$folder"
        python3 -IB - "$1" <<'PY'
from pathlib import Path
import sys
f=Path('src/launch.rs')
original=f.read_bytes()
line={
    'Default allocation cache': b'    "PartitionAllocAdjustSizeWhenInForeground,PartitionAllocLargeEmptySlotSpanRing,",\n',
    'Default V8 delay': b'            "--js-flags=--gc-memory-reducer-start-delay-ms=12000".into(),\n',
}[sys.argv[1]]
assert original.count(line)==1
f.write_bytes(original.replace(line,b''))
PY
        cargo build --locked --offline --release --target-dir target
        ./scripts/link.sh "$target" --background
    )
}
variant 'Default allocation cache'
variant 'Default V8 delay'
git diff --exit-code
git diff --cached --exit-code
