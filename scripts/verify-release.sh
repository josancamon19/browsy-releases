#!/bin/bash
# Verify exactly the bytes that will be served. Never open the browser.
set -euo pipefail
fail() { echo "$*" >&2; exit 1; }
root=$(cd "$(dirname "$0")/.." && pwd)
mode=--notarized
case "${1:-}" in
    --local|--signed|--notarized) mode=$1; shift ;;
    -*) fail 'Usage: scripts/verify-release.sh [--local|--signed|--notarized] [path.dmg]' ;;
esac
[[ $# -le 1 ]] || fail 'Expected one disk image.'
image=${1:-"$root/dist/Browsy-arm64.dmg"}
[[ "$image" == /* ]] || image="$PWD/$image"
[[ -f "$image" && ! -L "$image" && -f "$image.sha256" && ! -L "$image.sha256" ]] ||
    fail 'Expected a disk image and its .sha256 file.'
[[ $(stat -f %z "$image") -lt 2000000000 ]] || fail 'The download must be below 2 GB.'
(cd "$(dirname "$image")" && shasum -a 256 -- "$(basename "$image")") |
    cmp -s - "$image.sha256" || fail 'Disk image checksum mismatch.'
hdiutil verify "$image" >/dev/null
team=
if [[ "$mode" != --local ]]; then
    team=$(python3 -I "$root/scripts/release.py" verify-image "$mode" "$image")
fi
if [[ "$mode" == --notarized ]]; then
    xcrun stapler validate "$image"
    spctl --assess --type open --context context:primary-signature --verbose=2 "$image"
fi

mount=$(mktemp -d "${TMPDIR:-/tmp}/browsy-verify.XXXXXXXX")
attached=0
cleanup() {
    if [[ $attached == 1 ]]; then hdiutil detach "$mount" >/dev/null; fi
    rmdir "$mount"
}
trap cleanup EXIT
hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$mount" "$image" >/dev/null
attached=1
python3 -I "$root/scripts/release.py" verify-content "$mode" "$mount" "$team"
if [[ "$mode" == --notarized ]]; then
    spctl --assess --type execute --verbose=2 "$mount/Browsy.app"
fi
echo "Verified $mode disk image, SHA-256, Apple silicon app and Applications shortcut."
