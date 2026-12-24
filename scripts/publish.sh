#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
staged="$1"
destination="$2"
identifier=com.browsy.desktop
if [[ "$destination" == "$PWD/.build/Browsy Agent.app" ]]; then
    identifier=com.browsy.desktop.agent
    [[ "$(plutil -extract LSBackgroundOnly raw -expect bool "$staged/Contents/Info.plist")" == true ]] ||
        { echo 'Expected a background-only helper.' >&2; exit 1; }
elif [[ "$destination" == "$PWD/.build/Browsy Preview.app" ]]; then
    identifier=com.browsy.desktop.preview
    [[ ! -e "$staged/Contents/embedded.provisionprofile" ]] ||
        { echo 'Unexpected profile on visible agent.' >&2; exit 1; }
else
    [[ "$destination" == "$PWD/dist/Browsy.app" || "$destination" == "$HOME/Applications/Browsy.app" ]] ||
        { echo 'Unexpected application destination.' >&2; exit 1; }
fi
[[ ! -L "$destination" && "$staged" != "$destination" ]] || { echo 'Refusing a link or in-place update.' >&2; exit 1; }
codesign --verify --strict --deep -R="identifier \"$identifier\"" "$staged"
[[ "$(lipo -archs "$staged/Contents/MacOS/Browsy")" == arm64 ]] ||
    { echo 'Expected the arm64 application.' >&2; exit 1; }
mode=create
if [[ -e "$destination" ]]; then
    # Keep the original directory open through validation and compilation.
    # The swap tool checks it again in case another installer won the race.
    [[ -d "$destination" ]] || { echo "Refusing to overwrite $destination." >&2; exit 1; }
    exec 9<"$destination"
    if [[ "$(plutil -extract CFBundleIdentifier raw "$destination/Contents/Info.plist" 2>/dev/null || true)" != "$identifier" ||
          ! -x "$destination/Contents/MacOS/Browsy" ]]; then
        echo "Refusing to overwrite a different application at $destination." >&2
        exit 1
    fi
    if cmp -s "$staged/Contents/MacOS/Browsy" "$destination/Contents/MacOS/Browsy" &&
       codesign --verify --strict --deep "$destination" 2>/dev/null; then
        echo "$destination is already up to date."
        exit 0
    fi
    # Preserve a developer's stable signing identity at installation. The
    # build directory itself can alternate between ad-hoc and signed builds.
    if [[ "$destination" == "$HOME/Applications/Browsy.app" ]]; then
        signature=$(codesign -dv --verbose=3 "$destination" 2>&1 || true)
        if [[ "$signature" == *"Authority="* ]]; then
            requirement=$(codesign -d -r- "$destination" 2>&1 | sed -n 's/^designated => //p')
            if [[ -z "$requirement" ]] || ! codesign --verify --strict -R="$requirement" "$staged" 2>/dev/null; then
                echo 'The signing identity changed. Rebuild with the original BROWSY_SIGN_IDENTITY before installing.' >&2
                exit 1
            fi
        fi
    fi
    mode=replace
fi
# Both staging directories are private and on the destination volume. On a
# successful swap, the caller's staging cleanup also removes the old bundle.
tool="$(dirname "$staged")/replace"
xcrun clang -arch arm64 -O2 -Wall -Wextra scripts/replace.c -o "$tool"
if [[ "$mode" == replace ]]; then
    # Launch Services can reopen the browser while clang is running.
    source scripts/app-status.sh
    state=$(browsy_executable_status "$destination/Contents/MacOS/Browsy")
    if [[ "$state" != idle ]]; then
        echo "Quit $destination before replacing it." >&2
        exit 1
    fi
    "$tool" replace "$staged" "$destination" <&9
else
    "$tool" create "$staged" "$destination"
fi
echo "$destination"
