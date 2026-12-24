#!/bin/bash
# Link the same AppKit implementation for the app and its in-process UI checks.
set -euo pipefail
cd "$(dirname "$0")/.."
app="$1"
shift
# A local developer may already have an identity in Keychain. Never select
# one automatically or ask it to sign a disposable test harness.
signer=-
if [[ $# == 0 && -n "${BROWSY_SIGN_IDENTITY:-}" ]]; then
    if [[ ! "$BROWSY_SIGN_IDENTITY" =~ ^[0-9a-fA-F]{40}$ ]]; then
        echo 'Use the 40-character SHA-1 fingerprint of your code-signing identity.' >&2
        exit 1
    fi
    signer="$BROWSY_SIGN_IDENTITY"
fi
bundle="$app/Contents"
if [[ ${1:-} == --background || ${1:-} == --preview ]]; then
    plist="$bundle/Info.plist"
    mode=$1
    shift
    if [[ "$mode" == --background ]]; then
        set -- -DBROWSY_BACKGROUND=1 "$@"
        plutil -replace LSBackgroundOnly -bool true "$plist"
    else
        set -- -DBROWSY_VISIBLE_AGENT=1 "$@"
    fi
    # A local test bundle should never offer to open a user's links or files.
    for key in CFBundleDocumentTypes CFBundleURLTypes NSUserActivityTypes; do
        plutil -remove "$key" "$plist" >/dev/null 2>&1 || true
    done
fi
fm="$bundle/Frameworks/Brave Browser Framework.framework"
export MACOSX_DEPLOYMENT_TARGET=15.0
xcrun clang -std=gnu17 -arch arm64 -fobjc-arc -O2 -Wall -Wextra -Wno-unused-parameter \
    macos/*.m "$@" target/release/libbrowsy.a "$fm/Libraries/libaperitif.dylib" \
    "$fm/Brave Browser Framework" -framework Cocoa -framework Security -framework ImageIO -lsqlite3 \
    -framework CoreFoundation -framework UniformTypeIdentifiers -framework AVFoundation -framework CoreGraphics -framework AuthenticationServices \
    -Wl,-dead_strip -o "$bundle/MacOS/Browsy"
# Only the desktop target is linked without extra flags. Leave the
# background agent and test executables without device entitlements.
if [[ $# == 0 && -n "${BROWSY_DEV_PASSKEY_PROFILE:-}" ]]; then
    python3 -IB scripts/passkeys.py sign-development "$app" "$signer" "$BROWSY_DEV_PASSKEY_PROFILE"
elif [[ $# == 0 ]]; then
    codesign --force --sign "$signer" --timestamp=none --entitlements macos/Media.entitlements "$app"
else
    # Agent and test bundles are cloned from the desktop before relinking.
    rm -f "$bundle/embedded.provisionprofile"
    codesign --force --sign "$signer" --timestamp=none "$app"
fi
codesign --verify --strict --deep "$app"
