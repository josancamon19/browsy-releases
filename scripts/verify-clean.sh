#!/bin/bash
# Rebuild the committed source without reusing a Cargo, target or engine cache.
# Keep the user's checkout, installed bundle and everyday profile untouched.
set -euo pipefail
cd "$(dirname "$0")/.."
revision=$(git rev-parse --verify 'HEAD^{commit}')
mkdir -p .build
scratch=$(mktemp -d "$PWD/.build/clean.XXXXXXXX")
trap 'rm -r "$scratch"' EXIT
mkdir "$scratch/source"
git archive "$revision" | tar -xf - -C "$scratch/source"
echo "Verifying commit $revision with empty caches"
# Rust panic locations include dependency paths. Normalize the temporary
# location to the one a normal build on this Mac would have used.
export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$scratch/cargo=${CARGO_HOME:-$HOME/.cargo}"
export CARGO_HOME="$scratch/cargo"
unset CARGO_TARGET_DIR BROWSY_SIGN_IDENTITY BROWSY_DEV_PASSKEY_PROFILE BROWSY_CANDIDATE BROWSY_E2E_APP
make -C "$scratch/source" verify
binary=Browsy.app/Contents/MacOS/Browsy
fresh="$scratch/source/dist/$binary"
echo "Verified executable SHA-256 $(shasum -a 256 "$fresh" | cut -d' ' -f1)"
if [[ -f "dist/$binary" ]]; then
    if cmp -s "$fresh" "dist/$binary"; then
        echo 'The clean rebuild matches dist/Browsy.app byte for byte at the executable level.'
    else
        echo 'The executable differs from dist/Browsy.app. Check the source revision, toolchain and signing identity.'
    fi
fi
agent=".build/Browsy Agent.app/Contents/MacOS/Browsy"
echo "Verified background helper SHA-256 $(shasum -a 256 "$scratch/source/$agent" | cut -d' ' -f1)"
if [[ -f "$agent" ]]; then
    if cmp -s "$scratch/source/$agent" "$agent"; then
        echo 'The clean background helper matches the local executable byte for byte.'
    else
        echo 'The background helper differs from this checkout. Check the source revision and toolchain.'
    fi
fi
