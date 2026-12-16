#!/bin/bash
# Assemble a static, tracker-free Hosting root only after verifying the image.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $# == 1 ]] || { echo "Expected a path to Browsy-arm64.dmg" >&2; exit 1; }
case "${BROWSY_RELEASE_CHANNEL:-}" in
    notarized|local) ;;
    *) echo 'Specify BROWSY_RELEASE_CHANNEL as local or notarized.' >&2; exit 1 ;;
esac
: "${BROWSY_VERSION:?Set BROWSY_VERSION to the release version}"
./scripts/verify-release.sh "--$BROWSY_RELEASE_CHANNEL" "$1"
mkdir -p .build
[[ ! -L .build && ! -L .build/hosting ]] || exit 1
temp=$(mktemp -d "$PWD/.build/site.XXXXXXXX")
trap 'rm -r "$temp"' EXIT
mkdir "$temp/hosting"
python3 -I scripts/render-site.py "$temp/hosting" "$1" "$BROWSY_VERSION" "$BROWSY_RELEASE_CHANNEL"
node scripts/prepare-benchmark.mjs "$temp/hosting"
iconutil -c iconset -o "$temp/Browsy.iconset" dist/Browsy.app/Contents/Resources/Browsy.icns
cp "$temp/Browsy.iconset/icon_256x256.png" "$temp/hosting/browsy.png"
(cd "$temp/hosting" && shasum -a 256 -c Browsy-arm64.dmg.sha256)
if [[ -d .build/hosting ]]; then mv .build/hosting "$temp/previous"; fi
mv "$temp/hosting" .build/hosting
echo "Staged Browsy $BROWSY_VERSION for Firebase Hosting."
