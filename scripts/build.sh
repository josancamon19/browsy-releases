#!/bin/bash
# Assemble a native .app from our Rust library, AppKit front end and verified engine.
set -euo pipefail
cd "$(dirname "$0")/.."
pin="${BROWSY_CANDIDATE:-engine.json}"
release=$(plutil -extract release raw "$pin")
engine="$PWD/.build/$release/Brave Browser.app/Contents"
out="$PWD/dist/Browsy.app"
mkdir -p dist
stage=$(mktemp -d "$PWD/dist/.build.XXXXXXXX")
trap 'rm -r "$stage"' EXIT
app="$stage/Browsy.app"
bundle="$app/Contents"
mkdir -p "$bundle/MacOS"
export MACOSX_DEPLOYMENT_TARGET=15.0
cargo build --locked --release --target-dir target
cp -cR "$engine/Frameworks" "$bundle/Frameworks"
cp -cR "$engine/Resources" "$bundle/Resources"
ditto --norsrc Resources/sites "$bundle/Resources/sites"
cp "$engine/Info.plist" "$bundle/Info.plist"
plist="$bundle/Info.plist"
for key in KSProductID KSUpdateURL KSVersion SUEnableSystemProfiling SUPublicEDKey \
            SMPrivilegedExecutables CFBundleIconName NSAppleScriptEnabled OSAScriptingDefinition; do
    plutil -remove "$key" "$plist" >/dev/null 2>&1 || true
done
for key in CFBundleDisplayName CFBundleName CFBundleExecutable; do
    plutil -replace "$key" -string Browsy "$plist"
done
plutil -replace CFBundleIdentifier -string com.browsy.desktop "$plist"
# Match the Chromium capture helpers when the Mac offers an iPhone as a camera.
plutil -replace NSCameraUseContinuityCameraDeviceType -bool true "$plist"
plutil -replace CrProductDirName -string Browsy "$plist"
plutil -replace BrowsyReleaseVersion -string "$(plutil -extract version raw extension/manifest.json)" "$plist"
plutil -replace LSMinimumSystemVersion -string "$MACOSX_DEPLOYMENT_TARGET" "$plist"
ditto --norsrc extension "$bundle/Resources/Browsy"
mkdir "$stage/Browsy.iconset"
xcrun clang -fobjc-arc -arch arm64 -framework Cocoa scripts/icon.m -o "$stage/icon"
"$stage/icon" "$stage/Browsy.iconset" "$bundle/Resources/Browsy"
iconutil --convert icns --output "$bundle/Resources/Browsy.icns" "$stage/Browsy.iconset"
plutil -replace CFBundleIconFile -string Browsy.icns "$plist"
fm="$bundle/Frameworks/Brave Browser Framework.framework"
# Only the staged copy changes. Sign nested code before the outer bundle.
python3 -I -B scripts/branding.py "$fm"
plutil -lint "$plist"
python3 -I -B scripts/product-ui.py "$bundle" "$stage/Browsy.iconset"
# Browsy releases have their own distribution channel. The vendor updaters
# are unused, contain the only Intel slices, and must not ship in Browsy.
for updater in Helpers/BraveUpdater.app Frameworks/Sparkle.framework; do
    path="$fm/Versions/Current/$updater"
    [[ -d "$path" && ! -L "$path" ]] || { echo "Review changed engine layout: $updater" >&2; exit 1; }
    rm -r "$path"
done
for helper in "$fm"/Versions/Current/Helpers/"Brave Browser Helper"*.app; do
    codesign --force --sign - --preserve-metadata=identifier,entitlements "$helper" 2>"$stage/sign.log" || { cat "$stage/sign.log"; exit 1; }
done
codesign --force --sign - "$fm"
./scripts/link.sh "$app"
./scripts/publish.sh "$app" "$out"

# Keep the helper out of Applications. APFS shares the engine and resources
# with the desktop build. Only the entry point and bundle metadata differ.
build_agent() {
    local helper="$stage/$1.app"
    cp -cR "$out" "$helper"
    plutil -replace CFBundleIdentifier -string "$2" "$helper/Contents/Info.plist"
    for key in CFBundleDisplayName CFBundleName; do
        plutil -replace "$key" -string "$1" "$helper/Contents/Info.plist"
    done
    ./scripts/link.sh "$helper" "$3"
    ./scripts/publish.sh "$helper" "$PWD/.build/$1.app"
}
build_agent 'Browsy Agent' com.browsy.desktop.agent --background
if [[ -f "$out/Contents/embedded.provisionprofile" ]]; then
    build_agent 'Browsy Preview' com.browsy.desktop.preview --preview
fi

# Both scripts/ and dist/ are directly below the checkout. The same guarded
# installer can therefore be opened in Finder after quitting the old build.
install -m 755 scripts/install.sh "$stage/Install Browsy.command"
mv -f "$stage/Install Browsy.command" "$PWD/dist/Install Browsy.command"
