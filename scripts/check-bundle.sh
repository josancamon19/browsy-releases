#!/bin/bash
# Inspect the staged release without opening either app or a browser profile.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(cargo metadata --format-version 1 --locked --offline --no-deps |
    python3 -I -c 'import json, sys; print(json.load(sys.stdin)["packages"][0]["version"])')

fail() { echo "$*" >&2; exit 1; }
check_value() {
    local actual
    actual=$(plutil -extract "$2" raw -expect "${4:-string}" "$1") || fail "Missing or invalid $2 in $1."
    [[ "$actual" == "$3" ]] || fail "$1 has $2 set to '$actual', expected '$3'."
}
check_bundle() {
    local bundle="$1/Contents" plist="$1/Contents/Info.plist"
    local tools="$bundle/Resources/Browsy"
    check_value "$plist" CFBundleIdentifier "$2"
    check_value "$plist" CFBundleName "$3"
    check_value "$plist" NSCameraUseContinuityCameraDeviceType true bool
    check_value "$plist" CFBundleDisplayName "$3"
    check_value "$plist" CFBundleExecutable Browsy
    check_value "$plist" CrProductDirName Browsy
    check_value "$plist" CFBundleIconFile Browsy.icns
    check_value "$plist" LSMinimumSystemVersion 15.0
    check_value "$plist" BrowsyReleaseVersion "$version"
    check_value "$tools/manifest.json" version "$version"
    local engine="$bundle/Frameworks/Brave Browser Framework.framework"
    [[ ! -e "$engine/Helpers/BraveUpdater.app" && ! -e "$engine/Frameworks/Sparkle.framework" ]] ||
        fail "Unexpected vendor updater in $1."
    [[ -x "$bundle/MacOS/Browsy" ]] || fail "Missing executable in $1."
    [[ -s "$bundle/Resources/Browsy.icns" ]] || fail "Missing app icon in $1."
    cmp "$bundle/Resources/Browsy.icns" "$bundle/Resources/app.icns"
    for helper in Alerts "Aperitif Alerts"; do
        cmp "$bundle/Resources/Browsy.icns" "$engine/Helpers/Brave Browser Helper ($helper).app/Contents/Resources/app.icns"
    done
    check_value "$tools/manifest.json" name Browsy
    local strings="$bundle/Resources/en.lproj/InfoPlist.strings" key message
    for key in NSCameraUsageDescription NSMicrophoneUsageDescription NSAudioCaptureUsageDescription; do
        message=$(plutil -extract "$key" raw -expect string "$plist")
        [[ "$message" == *Browsy* ]] || fail "Unexpected $key prompt in $1."
        check_value "$strings" "$key" "$message"
    done
    codesign -d --xml --entitlements - "$1" 2>/dev/null | python3 -I -c '
import plistlib, sys
data = sys.stdin.buffer.read()
expected = {"com.apple.security.device.camera": True, "com.apple.security.device.audio-input": True}
if (plistlib.loads(data) if data else {}) != (expected if sys.argv[1] == "com.browsy.desktop" else {}):
    sys.exit("Unexpected entitlements for " + sys.argv[1])
' "$2"
    # Check only our executable. Chromium itself implements these flags,
    # but neither the browser nor debugging helper should pass them.
    python3 -I -c '
from pathlib import Path
import sys
data = Path(sys.argv[1]).read_bytes()
if any(flag in data for flag in (b"--use-fake-device-for-media-stream", b"--use-fake-ui-for-media-stream",
                                 b"--auto-select-tab-capture-source-by-title", b"--auto-select-desktop-capture-source")):
    sys.exit("Found a media test override in " + sys.argv[1])
' "$bundle/MacOS/Browsy"
    # A misspelled or retired feature is silently ignored by Chromium.
    # Confirm the pinned Mac framework recognizes our two capture switches.
    if [[ "$2" == com.browsy.desktop ]]; then
        python3 -I - "$bundle/MacOS/Browsy" "$engine/Brave Browser Framework" <<'PYTHON'
from mmap import ACCESS_READ, mmap
from pathlib import Path
import sys
app = Path(sys.argv[1]).read_bytes()
for name in (b"CGPreflightScreenCaptureAccess", b"CGRequestScreenCaptureAccess"):
    if name in app:
        sys.exit("Unexpected global screen capture call in Browsy")
with open(sys.argv[2], "rb") as file, mmap(file.fileno(), 0, access=ACCESS_READ) as engine:
    for name in (b"UseSCContentSharingPicker", b"WarmScreenCaptureSequoia"):
        if name not in app or engine.find(name + b"\0") < 0:
            sys.exit(f"Check support for {name.decode()} in the pinned Mac engine")
PYTHON
    fi
    cmp extension/manifest.json "$tools/manifest.json"
    cmp extension/mark.svg "$tools/mark.svg"
    for size in 16 48 128; do
        [[ -s "$tools/icon$size.png" ]] || fail "Missing extension icon at size $size in $1."
    done
}

check_bundle dist/Browsy.app com.browsy.desktop Browsy
agent=".build/Browsy Agent.app"
check_bundle "$agent" com.browsy.desktop.agent "Browsy Agent"
check_value "$agent/Contents/Info.plist" LSBackgroundOnly true bool
for key in CFBundleDocumentTypes CFBundleURLTypes NSUserActivityTypes; do
    if plutil -type "$key" "$agent/Contents/Info.plist" >/dev/null 2>&1; then
        fail "The background helper must not register $key."
    fi
done
[[ -x ./browsy ]] || fail "Missing executable ./browsy launcher."
[[ -x "dist/Install Browsy.command" ]] || fail "Missing executable Browsy installer."
cmp scripts/install.sh "dist/Install Browsy.command"
echo '✓ Verified Browsy, its icons, extension, launcher, installer and background-only helper'
