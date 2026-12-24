#!/bin/bash
# Exercise the real installer without touching the user's Applications folder.
set -euo pipefail
cd "$(dirname "$0")/.."
scratch=$(mktemp -d "$PWD/.build/install-test.XXXXXXXX")
holder=
# macOS Bash can continue after a standalone [[ ... ]] even with -e.
mismatch() { echo "Install assertion failed at line $1." >&2; exit 1; }
stop_holder() {
    if [[ -n "$holder" ]]; then
        kill "$holder" 2>/dev/null || true
        wait "$holder" 2>/dev/null || true
        holder=
    fi
}
trap 'stop_holder; rm -r "$scratch"' EXIT
export HOME="$scratch"
dest="$HOME/Applications/Browsy.app"
installer="$PWD/dist/Install Browsy.command"
# Exercise the same disk image copy routine as a Finder double-click, but
# with only temporary paths, no user interface and no application launch.
mkdir "$scratch/Installer"
ln -s /Applications "$scratch/Installer/Applications"
cp -cR dist/Browsy.app "$scratch/Installer/Browsy.app"
xcrun clang -arch arm64 -O2 -fobjc-arc -Wall -Wextra -framework Cocoa -framework Security \
    tests/InstallImage.m -o "$scratch/image-check"
CFFIXED_USER_HOME="$scratch" "$scratch/image-check" "$scratch/Installer/Browsy.app" "$scratch"
# Capture desktop requests without handing any of them to Launch Services.
mkdir "$scratch/shims"
cat > "$scratch/shims/open" <<'EOF'
#!/bin/sh
printf '%s\n' "$@" > "$HOME/open-arguments"
exit 91
EOF
# Exclude a developer's existing system-wide copy from this fake home.
cat > "$scratch/shims/plutil" <<'EOF'
#!/bin/sh
for arg in "$@"; do
    [ "$arg" != /Applications/Browsy.app/Contents/Info.plist ] || exit 1
done
exec /usr/bin/plutil "$@"
EOF
chmod 700 "$scratch/shims/open" "$scratch/shims/plutil"
export PATH="$scratch/shims:$PATH"
launcher_status() { ./browsy --status; }
build_id() {
    local hash
    hash=$(codesign --display --verbose=4 --architecture arm64 "$1" 2>&1 | sed -n 's/^CDHash=//p')
    [[ "$hash" =~ ^[0-9a-f]{10,}$ ]] || return 1
    echo "${hash:0:10}"
}
release=$(plutil -extract release raw "${BROWSY_CANDIDATE:-engine.json}")
printf '{"release":"%s","sha256":"bad"}\n' "$release" >"$scratch/invalid.json"
if BROWSY_CANDIDATE="$scratch/invalid.json" ./scripts/engine.sh >"$scratch/engine" 2>&1; then
    echo "Accepted a malformed engine pin" >&2
    exit 1
fi
grep -q 'Invalid engine release or SHA-256' "$scratch/engine"
if ./scripts/publish.sh "$scratch/unbuilt.app" "$scratch/unexpected.app" >"$scratch/path" 2>&1;then
    echo 'Unexpected publish destination accepted' >&2
    exit 1
fi
grep -q 'Unexpected application destination' "$scratch/path"
echo '✓ Rejected an invalid engine pin and an unexpected install path before publishing'
staged=$(build_id dist/Browsy.app)
report=$(launcher_status)
[[ "$report" == "No installed copy."* && "$report" == *"Staged build $staged"* ]] || mismatch "$LINENO"
[[ -x "$installer" ]] || { echo 'Missing the Finder installer for the staged build' >&2; exit 1; }
cmp scripts/install.sh "$installer"
(cd "$HOME" && "$installer" >/dev/null)
codesign --verify --strict --deep "$dest"
report=$(launcher_status)
[[ "$report" == *"executables match."* && "$report" == *"Installed build $staged"* && "$report" == *"Staged build $staged"* ]] || mismatch "$LINENO"
echo '✓ Installed the staged build from a different working directory without launching the app'
reject_option() {
    local status=0
    ./browsy "$@" >"$scratch/flags.log" 2>&1 || status=$?
    [[ "$status" == 2 && ! -e "$scratch/open-arguments" ]] || mismatch "$LINENO"
    grep -Fq './browsy debug' "$scratch/flags.log" || mismatch "$LINENO"
}
url='http://localhost:3000/?q=--devtools'
file='./a local page.html'
reject_option --devtools
reject_option --extension "$scratch"
reject_option "$url" --show
reject_option "$url" --args --agent
reject_option "$file" -g "$url"
status=0
./browsy "$url" "$file" || status=$?
[[ "$status" == 91 ]] || mismatch "$LINENO"
printf '%s\n' -a "$dest" "$url" "$file" | cmp - "$scratch/open-arguments" || mismatch "$LINENO"
rm "$scratch/open-arguments"
echo '✓ Rejected flags before a desktop launch and preserved ordinary URLs and file paths'
first=$(stat -f %i "$dest")
./scripts/install.sh >/dev/null
[[ "$(stat -f %i "$dest")" == "$first" ]] || mismatch "$LINENO"
echo "✓ Installed and skipped an identical build"
if BROWSY_SIGN_IDENTITY=invalid ./scripts/link.sh "$scratch/not-an-app" >"$scratch/signer.log" 2>&1; then
    echo 'Accepted a malformed signing fingerprint' >&2
    exit 1
fi
grep -q '40-character' "$scratch/signer.log"
echo '✓ Refused a malformed signer before touching the bundle'
if codesign -dv --verbose=3 "$dest" 2>&1 | grep -q '^Authority='; then
    mkdir "$scratch/other"
    candidate="$scratch/other/Browsy.app"
    cp -cR "$dest" "$candidate"
    codesign --force --sign - "$candidate" 2>"$scratch/other-sign.log"
    if ./scripts/publish.sh "$candidate" "$dest" >"$scratch/identity.log" 2>&1; then
        echo 'Lost the original signing identity' >&2
        exit 1
    fi
    grep -q 'signing identity changed' "$scratch/identity.log"
    echo '✓ Refused to replace a certificate-signed browser with an ad-hoc build'
fi
# Exercise a real executable mapping without starting a desktop browser.
# Keep the engine version unchanged so only the build IDs distinguish them.
program="$dest/Contents/MacOS/Browsy"
xcrun clang -arch arm64 -x c -o "$scratch/standin" - <<'EOF'
#include <unistd.h>
int main(void) {
    if (write(1, "ready\n", 6) != 6) return 1;
    return sleep(60);
}
EOF
mv "$scratch/standin" "$program"
codesign --force --sign - "$dest" 2>"$scratch/sign.log"
mkfifo "$scratch/ready"
"$program" >"$scratch/ready" &
holder=$!
read -r ready <"$scratch/ready"
[[ "$ready" == ready ]] || mismatch "$LINENO"
[[ "$(launcher_status)" == *"installed app is in use."* ]] || mismatch "$LINENO"
# Treat our running stand-in as the system copy. A helper, an unrelated
# folder or a symlink into that copy must not produce another warning.
report=$(
    source scripts/app-status.sh
    browsy_system_app="$dest"
    HOME="$scratch/other home"
    helper="$HOME/Applications/.browsy.ABC12345/Browsy.app/Contents"
    mkdir -p "$helper/MacOS" "$HOME/Applications/.browsy.Linked01"
    cp "$dest/Contents/Info.plist" "$helper/Info.plist"
    plutil -replace CFBundleIdentifier -string com.browsy.desktop.agent "$helper/Info.plist"
    ln "$program" "$helper/MacOS/Browsy"
    ln -s "$dest" "$HOME/Applications/.browsy.Linked01/Browsy.app"
    ln -s "$dest/.." "$HOME/Applications/.browsy.Linked02"
    browsy_warn_other_copies "$PWD/dist/Browsy.app"
)
[[ "$report" == *"Another copy of Browsy is in use at $dest."* && "$report" != *".browsy."* ]] || mismatch "$LINENO"
echo '✓ Reported a separate running system copy and skipped helper and symlink lookalikes'
# Simulate the previous release still running without starting a browser.
old="$scratch/Applications/JBrowse.app/Contents"
mkdir -p "$old/MacOS"
cp "$dest/Contents/Info.plist" "$old/Info.plist"
plutil -replace CFBundleIdentifier -string com.jbrowse.desktop "$old/Info.plist"
ln "$program" "$old/MacOS/JBrowse"
[[ "$(launcher_status)" == *"Quit JBrowse before opening Browsy"* ]] || mismatch "$LINENO"
echo '✓ Reported the previous release still running without touching its profile'
# AppKit can also keep a read-only file descriptor for the same executable.
exec 3<"$program"
report=$(launcher_status)
[[ "$report" == *"installed app is in use."* && "$report" == *"staged build differs."* ]] || mismatch "$LINENO"
installed=$(build_id "$dest")
[[ "$installed" != "$staged" && "$report" == *"Installed build $installed"* && "$report" == *"Staged build $staged"* ]] || mismatch "$LINENO"
echo "✓ Distinguished two builds with the same engine version"
printf '#!/bin/sh\nexit 2\n' > "$scratch/shims/codesign"
chmod 700 "$scratch/shims/codesign"
report=$(launcher_status)
rm "$scratch/shims/codesign"
[[ "$report" == *"Installed build unavailable"* && "$report" == *"staged build differs."* ]] || mismatch "$LINENO"
echo "✓ Reported missing, matching and in-use outdated installs without opening the browser"
if "$installer" >"$scratch/running.log" 2>&1; then echo "Updated an app in use" >&2; exit 1; fi
grep -q 'Quit .* before replacing it' "$scratch/running.log"
[[ "$(stat -f %i "$dest")" == "$first" ]] || mismatch "$LINENO"
stop_holder
[[ "$(launcher_status)" != *"Quit JBrowse before opening Browsy"* ]] || mismatch "$LINENO"
# Reopen the stand-in only after the real compiler finishes. The FIFO
# handshake makes this deterministic without timing a launch against clang.
ln "$program" "$scratch/standin"
mkfifo "$scratch/launch"
cat > "$scratch/shims/xcrun" <<'EOF'
#!/bin/bash
set -eu
/usr/bin/xcrun "$@"
echo start >"$HOME/launch"
read -r ready <"$HOME/ready"
[[ "$ready" == ready ]] || exit 2
EOF
chmod 700 "$scratch/shims/xcrun"
(read -r start <"$scratch/launch" && exec "$scratch/standin" >"$scratch/ready") &
holder=$!
status=0
"$installer" >"$scratch/reopened.log" 2>&1 || status=$?
stop_holder
rm "$scratch/shims/xcrun"
[[ "$status" == 1 && "$(stat -f %i "$dest")" == "$first" ]] || mismatch "$LINENO"
grep -Fxq "Quit $dest before replacing it." "$scratch/reopened.log" || mismatch "$LINENO"
echo '✓ Refused an executable reopened during installer compilation'
# Capture an idle lsof result, then reopen the old executable before the
# installer receives that result. The swap can succeed, but cleanup must
# leave the mapped bundle intact and explicitly report the late launch.
for outcome in running unknown; do
    cat > "$scratch/shims/lsof" <<'EOF'
#!/bin/bash
set -eu
if [[ "${!#}" == "$HOME/Applications/Browsy.app/Contents/MacOS/Browsy" ]]; then
    status=0
    /usr/sbin/lsof "$@" || status=$?
    if [[ "$CHECK_AFTER_SWAP" == running ]]; then
        echo start >"$HOME/launch"
        read -r ready <"$HOME/ready"
        [[ "$ready" == ready ]] || exit 2
    fi
    exit "$status"
fi
[[ "$CHECK_AFTER_SWAP" != unknown ]] || exit 2
exec /usr/sbin/lsof "$@"
EOF
    chmod 700 "$scratch/shims/lsof"
    if [[ "$outcome" == running ]]; then
        (read -r start <"$scratch/launch" && exec "$program" >"$scratch/ready") &
        holder=$!
    fi
    status=0
    CHECK_AFTER_SWAP="$outcome" "$installer" >"$scratch/late.log" 2>&1 || status=$?
    rm "$scratch/shims/lsof"
    [[ "$status" == 1 && "$(build_id "$dest")" == "$staged" ]] || mismatch "$LINENO"
    retained=("$HOME/Applications"/.browsy.*/Browsy.app)
    [[ ${#retained[@]} == 1 && "${retained[0]}/Contents/MacOS/Browsy" -ef "$scratch/standin" ]] || mismatch "$LINENO"
    grep -Fq "Kept the previous copy at ${retained[0]}" "$scratch/late.log" || mismatch "$LINENO"
    if [[ "$outcome" == running ]]; then
        warning="Another copy of Browsy is in use at ${retained[0]}."
    else
        warning="Could not check whether another copy of Browsy is in use at ${retained[0]}."
        cat > "$scratch/shims/lsof" <<'EOF'
#!/bin/bash
[[ "${!#}" != "$HOME/Applications"/.browsy.*/Browsy.app/Contents/MacOS/Browsy ]] || exit 2
exec /usr/sbin/lsof "$@"
EOF
        chmod 700 "$scratch/shims/lsof"
    fi
    report=$(launcher_status)
    [[ "$report" == *"executables match."* && "$report" == *"$warning"* ]] || mismatch "$LINENO"
    # An identical retry should still succeed and preserve both copies.
    current=$(stat -f %i "$dest")
    "$installer" >"$scratch/retry.log" 2>"$scratch/retry.err"
    grep -Fq "$warning" "$scratch/retry.err"
    grep -Fq "$dest is already up to date." "$scratch/retry.log"
    [[ "$(stat -f %i "$dest")" == "$current" && "${retained[0]}/Contents/MacOS/Browsy" -ef "$scratch/standin" ]] ||
        mismatch "$LINENO"
    if [[ "$outcome" == running ]]; then
        kill -0 "$holder" || mismatch "$LINENO"
        stop_holder
    else
        rm "$scratch/shims/lsof"
    fi
    report=$(launcher_status)
    [[ "$report" != *"${retained[0]}"* ]] || mismatch "$LINENO"
    # Restore the stand-in for the next case, after the late process exits.
    mv "$dest" "$scratch/after-$outcome.app"
    mv "${retained[0]}" "$dest"
done
echo '✓ Preserved the previous bundle on a late launch or uncertain process check after the swap'
echo '✓ Status and installer retries warned about retained copies until idle'
# An open writer must still block an update, even alongside a reader.
exec 4<>"$program"
[[ "$(launcher_status)" == *"installed app is in use."* ]] || mismatch "$LINENO"
exec 4>&-
echo "✓ Recognized an executing app and a file open for writing"
printf '#!/bin/sh\nexit 2\n' > "$scratch/shims/lsof"
chmod 700 "$scratch/shims/lsof"
if launcher_status >"$scratch/unavailable.log" 2>&1; then
    echo "Reported app status without a working process check" >&2
    exit 1
fi
grep -q 'Could not check' "$scratch/unavailable.log"
rm "$scratch/shims/lsof"
report=$(launcher_status)
if [[ "$report" == *"installed app is in use."* || "$report" == *"quit Browsy"* ]]; then
    echo "A read-only file handle was mistaken for a running browser" >&2
    exit 1
fi
# A concurrent install could replace the checked directory even during lsof.
cat > "$scratch/shims/lsof" <<'EOF'
#!/bin/bash
set -eu
dest="$HOME/Applications/Browsy.app"
mv "$dest" "$HOME/original.app"
mkdir "$dest"
touch "$dest/Keep"
exit 1
EOF
chmod 700 "$scratch/shims/lsof"
status=0
"$installer" >"$scratch/changed.log" 2>&1 || status=$?
rm "$scratch/shims/lsof"
[[ "$status" == 1 && -f "$dest/Keep" && "$(stat -f %i "$scratch/original.app")" == "$first" ]] || mismatch "$LINENO"
grep -Fq 'destination changed during installation' "$scratch/changed.log" || mismatch "$LINENO"
mv "$dest" "$scratch/other-install.app"
mv "$scratch/original.app" "$dest"
echo '✓ Preserved a different destination that appeared during the final process check'
"$installer" >/dev/null
exec 3<&-
[[ "$(stat -f %i "$dest")" != "$first" ]] || mismatch "$LINENO"
codesign --verify --strict --deep "$dest"
for bundled in "$HOME/Applications"/.browsy.*/Browsy.app; do
    [[ ! -e "$bundled" ]] || mismatch "$LINENO"
done
echo "✓ Refused a running executable and updated the closed bundle with a read-only handle still open"
mv "$dest" "$scratch/test.app"
mkdir "$dest"
touch "$dest/Keep"
if ./scripts/install.sh >"$scratch/conflict.log" 2>&1; then echo "Replaced a different app" >&2; exit 1; fi
grep -q 'Refusing to overwrite' "$scratch/conflict.log"
[[ -f "$dest/Keep" ]] || mismatch "$LINENO"
echo "✓ Preserved a different app at the same path"
