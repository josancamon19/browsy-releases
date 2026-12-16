#!/bin/bash
# No vendor code is checked in or installed. Build a temporary arm64 host only
# for the specific engine ABI tested here, using the unmodified signed framework.
set -euo pipefail
cd "$(dirname "$0")/../.."
app="$1"
src='/Applications/Arc.app/Contents/Frameworks/ArcCore.framework'
if [[ "$(plutil -extract CFBundleShortVersionString raw "$src/Resources/Info.plist")" != 159.0.8154.59 ]]; then
    echo "ArcCore changed. Validate the test host before comparing this version." >&2
    exit 1
fi
codesign --verify --strict --deep --architecture arm64 \
    -R='anchor apple generic and certificate leaf[subject.OU] = "S6N382Y83G" and identifier "company.thebrowser.browser.framework"' "$src"
mkdir "$app"
bundle="$app/Contents"
mkdir -p "$bundle/MacOS" "$bundle/Frameworks" "$bundle/Resources"
fm="$bundle/Frameworks/ArcCore.framework"
cp -cR "$src" "$fm"
plist="$bundle/Info.plist"
plutil -create xml1 "$plist"
plutil -replace LSBackgroundOnly -bool true "$plist"
plutil -replace CFBundleIdentifier -string com.browsy.compare.arckit "$plist"
plutil -replace CFBundleName -string 'Browsy Engine Comparison' "$plist"
plutil -replace CFBundlePackageType -string APPL "$plist"
plutil -replace CFBundleExecutable -string ArcKit "$plist"
plutil -replace CrProductDirName -string 'Browsy Nonpersistent Engine Comparison' "$plist"
plutil -replace CFBundleShortVersionString -string 159.0.8154.59 "$plist"
plutil -replace CFBundleVersion -string 1 "$plist"
xcrun clang -fobjc-arc -arch arm64 -O2 -Wall -Wextra -Wno-unused-parameter -Werror \
    tests/compare/ArcCore.m "$fm/Libraries/libaperitif.dylib" "$fm/ArcCore" \
    -framework Cocoa -o "$bundle/MacOS/ArcKit"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict --deep "$app"
