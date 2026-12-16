#!/bin/bash
# No vendor code is checked in or installed. Build a temporary arm64 host only
# for the specific engine ABI tested here, using the unmodified signed framework.
set -euo pipefail
cd "$(dirname "$0")/../.."
fail() { echo "$*" >&2; exit 1; }
[[ $# == 1 || $# == 2 ]] || fail 'Expected ArcKit.app and optionally DiaKit.app destinations.'
arc=/Applications/Arc.app
version=159.0.8154.59
verify_vendor() {
    local requirement='anchor apple generic and certificate leaf[subject.OU] = "S6N382Y83G"'
    codesign --verify --strict --deep --architecture arm64 -R="$requirement and identifier \"$2\"" "$1"
}
verify_app() {
    verify_vendor "$1" "$2"
    [[ "$(plutil -extract CFBundleShortVersionString raw "$1/Contents/Info.plist")" == "$3" ]] ||
        fail "Expected ${1##*/} version $3 for this comparison."
}
prepare_host() {
    local app="$1" src="$2/Contents/Frameworks/ArcCore.framework" expected="$3"
    local bundle="$app/Contents" fm="$app/Contents/Frameworks/ArcCore.framework" plist="$app/Contents/Info.plist"
    mkdir "$app"
    mkdir -p "$bundle/MacOS" "$bundle/Frameworks" "$bundle/Resources"
    if [[ "$2" == "$arc" ]]; then
        cp -cR "$src" "$fm"
    else
        # The caller may supply Dia on a read-only disk image on another volume.
        ditto "$src" "$fm"
    fi
    # Check the exact copy that will be linked and loaded. Both engines
    # report the same Chromium version but have different signed code.
    verify_vendor "$fm" company.thebrowser.browser.framework
    [[ "$(plutil -extract CFBundleShortVersionString raw "$fm/Resources/Info.plist")" == "$version" ]] ||
        fail 'ArcCore changed. Validate the test host before comparing this version.'
    if [[ -n "$expected" ]]; then
        local hash
        hash=$(codesign -d --arch arm64 -vvv "$fm" 2>&1 | sed -n 's/^CandidateCDHashFull sha256=//p')
        [[ "$hash" == "$expected" ]] || fail "Unexpected signed ArcCore build in ${2##*/}."
    fi
    plutil -create xml1 "$plist"
    plutil -replace LSBackgroundOnly -bool true "$plist"
    plutil -replace CFBundleIdentifier -string com.browsy.compare.arckit "$plist"
    plutil -replace CFBundleName -string 'Browsy Engine Comparison' "$plist"
    plutil -replace CFBundlePackageType -string APPL "$plist"
    plutil -replace CFBundleExecutable -string ArcKit "$plist"
    plutil -replace CrProductDirName -string 'Browsy Nonpersistent Engine Comparison' "$plist"
    plutil -replace CFBundleShortVersionString -string "$version" "$plist"
    plutil -replace CFBundleVersion -string 1 "$plist"
}

if [[ $# == 2 ]]; then
    dia=${BROWSY_COMPARE_DIA:-}
    dia=${dia%/}
    [[ "$dia" == /* && -d "$dia" ]] || fail 'Set BROWSY_COMPARE_DIA to the absolute path of Dia.app.'
    # A Finder custom icon adds metadata outside the signed Contents folder.
    # Check the original bundle, then strictly verify the exact Contents tree
    # in a fresh wrapper. Never modify the installed application.
    if [[ -f "$arc/"$'Icon\r' ]] && /usr/bin/xattr -p com.apple.FinderInfo "$arc" >/dev/null 2>&1; then
        codesign --verify --deep --architecture arm64 \
            -R='anchor apple generic and certificate leaf[subject.OU] = "S6N382Y83G" and identifier "company.thebrowser.Browser"' "$arc"
        check=$(mktemp -d "$(dirname "$1")/.signature.XXXXXXXX")
        trap 'rm -r -- "$check"' EXIT
        mkdir "$check/Arc.app"
        cp -cR "$arc/Contents" "$check/Arc.app/Contents"
        arc="$check/Arc.app"
    fi
    verify_app "$arc" company.thebrowser.Browser 1.177.0
    verify_app "$dia" company.thebrowser.dia 1.62.0
    prepare_host "$1" "$arc" b11ca9a7f98bdd808bda867d50eb6992543c94c317ae6bb4d583070f36d123f4
    prepare_host "$2" "$dia" 6ce64ac568fdb17af4c6dade5b3891a4058470732e8e8d341e746afa5fd4176c
else
    # Existing single-engine comparisons check the vendor and ABI only.
    prepare_host "$1" "$arc" ''
fi

fm="$1/Contents/Frameworks/ArcCore.framework"
binary="$1/Contents/MacOS/ArcKit"
xcrun clang -fobjc-arc -arch arm64 -O2 -Wall -Wextra -Wno-unused-parameter -Werror \
    tests/compare/ArcCore.m "$fm/Libraries/libaperitif.dylib" "$fm/ArcCore" \
    -framework Cocoa -o "$binary"
if [[ $# == 2 ]]; then cp "$binary" "$2/Contents/MacOS/ArcKit"; fi
for app in "$@"; do
    # Sign only our wrapper. Preserve the vendor's nested code signatures.
    codesign --force --sign - --timestamp=none "$app"
    codesign --verify --strict --deep "$app"
done
