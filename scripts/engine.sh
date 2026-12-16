#!/bin/bash
# Prepare a verified Apple silicon engine from a stable release.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $(uname -s) != Darwin || $(uname -m) != arm64 ]]; then
    echo 'Browsy builds natively on Apple silicon.' >&2
    exit 1
fi
pin="${BROWSY_CANDIDATE:-engine.json}"
release=$(plutil -extract release raw "$pin")
sha=$(plutil -extract sha256 raw "$pin")
[[ "$release" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && "$sha" =~ ^[0-9a-f]{64}$ ]] ||
    { echo 'Invalid engine release or SHA-256.' >&2; exit 1; }
cache="$PWD/.build/$release"
app="$cache/Brave Browser.app"
disk="$cache/Brave-Browser-arm64.dmg"
url="https://github.com/brave/brave-browser/releases/download/$release/Brave-Browser-arm64.dmg"
requirement='anchor apple generic and certificate leaf[subject.OU] = "KL8N8XSYF4" and identifier "com.brave.Browser"'

verify() {
    codesign --verify --strict --deep -R="$requirement" "$1"
    [[ $(lipo -archs "$1/Contents/MacOS/Brave Browser") == arm64 ]] ||
        { echo 'Expected the arm64 engine.' >&2; exit 1; }
    [[ $(plutil -extract CFBundleShortVersionString raw "$1/Contents/Info.plist") == *."${release#v}" ]] ||
        { echo 'Engine version differs from the pin.' >&2; exit 1; }
}

mkdir -p "$cache"
if [[ ! -d "$app" ]]; then
    work=$(mktemp -d "$cache/fetch.XXXXXXXX")
    mounted=0
    cleanup() {
        if [[ $mounted == 1 ]]; then hdiutil detach -quiet "$work/mount" || return; fi
        rm -r "$work"
    }
    trap cleanup EXIT
    if [[ ! -f "$disk" ]]; then
        curl --silent --show-error --proto '=https' --proto-redir '=https' --fail --location --retry 3 \
            --output "$work/browser.dmg" "$url"
        mv "$work/browser.dmg" "$disk"
    fi
    if ! echo "$sha  $disk" | shasum -a 256 -c -; then
        echo "Bad download. Check engine.json and remove $disk before retrying." >&2
        exit 1
    fi
    mkdir "$work/mount"
    hdiutil attach -quiet -readonly -nobrowse -mountpoint "$work/mount" "$disk"
    mounted=1
    ditto --norsrc "$work/mount/Brave Browser.app" "$work/Brave Browser.app"
    verify "$work/Brave Browser.app"
    mv "$work/Brave Browser.app" "$app"
fi
verify "$app"
echo "Verified Brave $release for Apple silicon."
