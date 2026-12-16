#!/bin/bash
# Package an existing build. Sign a private copy so development builds and
# the installed browser stay independent of the release signing identity.
set -euo pipefail
cd "$(dirname "$0")/.."
fail() { echo "$*" >&2; exit 1; }
[[ $# -le 1 ]] || fail 'Usage: scripts/package-release.sh [--local|--signed|--notarized]'
mode=${1:-}
identity=${BROWSY_SIGN_IDENTITY:-}
key=${BROWSY_NOTARY_KEY_PATH:-}
key_id=${BROWSY_NOTARY_KEY_ID:-}
issuer=${BROWSY_NOTARY_ISSUER:-}
profile=${BROWSY_NOTARY_PROFILE:-}
if [[ -z "$mode" ]]; then
    mode=--local
    if [[ -n "$identity${BROWSY_SIGN_KEYCHAIN:-}" ]]; then mode=--signed; fi
    if [[ -n "$key$key_id$issuer$profile" ]]; then mode=--notarized; fi
fi
case "$mode" in
    --local) echo 'Building a local test image. It is not a notarized download.' ;;
    --signed|--notarized)
        [[ "$identity" =~ ^[0-9a-fA-F]{40}$ ]] ||
            fail 'Set BROWSY_SIGN_IDENTITY to the SHA-1 fingerprint of a Developer ID Application identity.'
        ;;
    *) fail 'Usage: scripts/package-release.sh [--local|--signed|--notarized]' ;;
esac
if [[ "$mode" == --notarized ]]; then
    if [[ -n "$profile" ]]; then
        [[ -z "$key$key_id$issuer" ]] || fail 'Choose one notary credential source.'
        auth=(--keychain-profile "$profile")
    else
        [[ -f "$key" && -r "$key" && -n "$key_id" && -n "$issuer" ]] ||
            fail 'Set BROWSY_NOTARY_PROFILE or BROWSY_NOTARY_KEY_PATH, BROWSY_NOTARY_KEY_ID and BROWSY_NOTARY_ISSUER.'
        auth=(--key "$key" --key-id "$key_id" --issuer "$issuer")
    fi
fi

[[ -d dist && ! -L dist && -d dist/Browsy.app && ! -L dist/Browsy.app ]] ||
    fail 'Build dist/Browsy.app first with make verify.'
# Tagged releases and the manual CI test supply their own version. Local
# builds use the package version without fetching dependencies.
if [[ -z ${BROWSY_VERSION+x} ]]; then
    BROWSY_VERSION=$(cargo metadata --format-version 1 --locked --offline --no-deps |
        python3 -I -c 'import json, sys; print(json.load(sys.stdin)["packages"][0]["version"])')
fi
export BROWSY_VERSION
work=$(mktemp -d "$PWD/dist/.release.XXXXXXXX")
trap 'rm -r "$work"' EXIT
app="$work/content/Browsy.app"
name=Browsy-arm64.dmg
image="$work/$name"
mkdir "$work/content"
ditto --norsrc --noextattr --noacl dist/Browsy.app "$app"
ln -s /Applications "$work/content/Applications"
python3 -I scripts/release.py prepare "$mode" "$app"
hdiutil create -quiet -fs HFS+ -volname Browsy -format UDZO -imagekey zlib-level=9 \
    -srcfolder "$work/content" "$image"
if [[ "$mode" != --local ]]; then
    python3 -I scripts/release.py sign-image "$mode" "$image"
fi
if [[ "$mode" == --notarized ]]; then
    # Apple creates tickets for the nested code when processing the outer DMG.
    # An upload can finish successfully with a rejected submission.
    [[ $(stat -f %z "$image") -lt 2000000000 ]] || fail 'The download must be below 2 GB.'
    result=0
    xcrun notarytool submit "$image" "${auth[@]}" --wait --output-format json >"$work/result.json" || result=$?
    submission=$(plutil -extract id raw -expect string "$work/result.json") ||
        fail 'Apple returned no notary submission ID.'
    status=$(plutil -extract status raw -expect string "$work/result.json") ||
        fail "Check notary submission $submission with notarytool info."
    echo "Apple notary submission $submission returned $status."
    [[ "$result" == 0 && "$status" == Accepted ]] ||
        fail 'Notarization failed. Inspect the submission with notarytool log.'
    xcrun stapler staple "$image"
fi
(cd "$work" && shasum -a 256 "$name" > "$name.sha256")
./scripts/verify-release.sh "$mode" "$image"
for file in "$name" "$name.sha256"; do
    [[ ! -L "dist/$file" && ! -d "dist/$file" ]] || fail "Unexpected destination dist/$file"
done
mv -f "$image" "dist/$name"
mv -f "$image.sha256" "dist/$name.sha256"
echo "Created dist/$name and dist/$name.sha256"
