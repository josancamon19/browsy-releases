#!/bin/bash
# Exercise desktop discovery and the installer with two temporary Applications
# directories. Never launch an app, use an actual signature or build the browser.
set -euo pipefail
cd "$(dirname "$0")/.."
scratch=$(mktemp -d "${TMPDIR:-/tmp}/browsy-launcher.XXXXXXXX")
trap 'rm -r "$scratch"' EXIT
scratch=$(realpath "$scratch")
export HOME="$scratch/A home"
project="$scratch/Browser source"
system="$HOME/Shared Applications/Browsy.app"
home="$HOME/Applications/Browsy.app"
stage="$project/dist/Browsy.app"
binary=Contents/MacOS/Browsy
mkdir -p "$HOME" "$project/scripts" "$project/dist" "$scratch/shims"
cp browsy "$project/browsy"
cp scripts/install.sh "$project/dist/Install Browsy.command"
# Replace only the copied launcher's fixed path. No production environment
# variable or command line switch can redirect a desktop launch.
sed 's|^browsy_system_app=/Applications/Browsy.app$|browsy_system_app="$HOME/Shared Applications/Browsy.app"|' \
    scripts/app-status.sh > "$project/scripts/app-status.sh"

cat > "$scratch/shims/open" <<'EOF'
#!/bin/bash
printf '%s\n' "$@" > "$HOME/opened"
EOF
cat > "$scratch/shims/make" <<'EOF'
#!/bin/bash
echo 'Unexpected build' >&2
exit 92
EOF
cat > "$scratch/shims/node" <<'EOF'
#!/bin/bash
printf '%s\n' "$@" > "$HOME/debugged"
EOF
cat > "$scratch/shims/plutil" <<'EOF'
#!/bin/bash
for arg in "$@"; do
    case "$arg" in /Applications/*) exit 93;; esac
done
touch "$HOME/read-plist"
exec /usr/bin/plutil "$@"
EOF
cat > "$scratch/shims/lsof" <<'EOF'
#!/bin/bash
[[ -e "${!#}.busy" ]] || exit 1
printf 'p123\nftxt\nar\n'
EOF
cat > "$scratch/shims/codesign" <<'EOF'
#!/bin/bash
printf 'CDHash=%s\n' "$(cat "${!#}/Contents/MacOS/Browsy")"
EOF
cat > "$project/scripts/publish.sh" <<'EOF'
#!/bin/bash
set -eu
[[ "$2" == "$HOME/Applications/Browsy.app" && ! -e "$2" ]] || exit 94
cp -R "$1" "$2"
printf '%s\n' "$2" > "$HOME/published"
EOF
chmod 700 "$scratch/shims/"* "$project/scripts/publish.sh"
export PATH="$scratch/shims:/usr/bin:/bin"

create_test_bundle() {
    mkdir -p "$1/Contents/MacOS"
    printf '{"CFBundleIdentifier":"%s","CFBundleExecutable":"%s"}\n' \
        "${3:-com.browsy.desktop}" "${4:-Browsy}" > "$1/Contents/Info.plist"
    printf '%s\n' "$2" > "$1/$binary"
    chmod 700 "$1/$binary"
}
capture_launcher_status() {
    rm -f "$HOME/opened" "$HOME/debugged"
    report=$("$project/browsy" --status)
    [[ ! -e "$HOME/opened" && ! -e "$HOME/debugged" ]] || fail_launcher_check "$LINENO"
}
fail_launcher_check() {
    echo "Launcher check failed on line $1." >&2
    echo "${report:-}" >&2
    exit 1
}
check_launch_args() {
    "$project/browsy"
    printf '%s\n' "$1" | cmp - "$HOME/opened" || fail_launcher_check "$LINENO"
    "$project/browsy" 'https://example.invalid/?id=test' './a local page.html'
    printf '%s\n' -a "$1" 'https://example.invalid/?id=test' './a local page.html' |
        cmp - "$HOME/opened" || fail_launcher_check "$LINENO"
    rm "$HOME/opened"
}
cd "$scratch"
capture_launcher_status
[[ "$report" == *'has not been built or installed'* ]] || fail_launcher_check "$LINENO"
create_test_bundle "$stage" a000000001
check_launch_args "$stage"
create_test_bundle "$system" b000000002 com.browsy.desktop.agent
check_launch_args "$stage"
create_test_bundle "$system" b000000002 com.browsy.desktop Other
check_launch_args "$stage"
create_test_bundle "$system" b000000002
chmod 600 "$system/$binary"
check_launch_args "$stage"
chmod 700 "$system/$binary"
plutil -insert BrowsyReleaseVersion -string 0.1.3 "$system/Contents/Info.plist"
plutil -insert BrowsyReleaseVersion -string 0.1.5 "$stage/Contents/Info.plist"
check_launch_args "$system"
capture_launcher_status
[[ "$report" == *"Desktop launches use $system"* && "$report" == *'Installed build b000000002 · Browsy 0.1.3'* &&
   "$report" == *'Staged build a000000001 · Browsy 0.1.5'* && "$report" == *'separate copy'* && "$report" == *"$home"* ]] || fail_launcher_check "$LINENO"
plutil -replace BrowsyReleaseVersion -string 'unexpected version' "$system/Contents/Info.plist"
capture_launcher_status
[[ "$report" == *'Installed build b000000002'* && "$report" != *'unexpected version'* ]] || fail_launcher_check "$LINENO"
plutil -replace BrowsyReleaseVersion -string 0.1.3 "$system/Contents/Info.plist"
touch "$system/$binary.busy"
capture_launcher_status
[[ "$report" == *'installed app is in use.'* ]] || fail_launcher_check "$LINENO"
rm "$system/$binary.busy"
mv "$stage" "$scratch/staged"
check_launch_args "$system"
capture_launcher_status
[[ "$report" == *'No staged build'* ]] || fail_launcher_check "$LINENO"
mv "$scratch/staged" "$stage"
echo '✓ Desktop launches and status recognize a valid system install even without a staged build'

create_test_bundle "$home" c000000003 com.example.other
check_launch_args "$system"
mv "$home" "$scratch/unrelated.app"
"$project/dist/Install Browsy.command" 2>"$HOME/warning"
grep -Fq "$home" "$HOME/warning"
grep -Fq "$system" "$HOME/warning"
printf '%s\n' "$home" | cmp - "$HOME/published"
printf '%s\n' b000000002 | cmp - "$system/$binary"
check_launch_args "$home"
capture_launcher_status
[[ "$report" == *"Desktop launches use $home"* && "$report" == *"$system"* &&
   "$report" == *'Installed build a000000001 · Browsy 0.1.5'* && "$report" == *'executables match.'* ]] || fail_launcher_check "$LINENO"
echo '✓ The source installer targets only the home folder and the launcher identifies duplicate installs'

create_test_bundle "$project/.build/Browsy Agent.app" d000000004 com.browsy.desktop.agent
rm -f "$HOME/read-plist"
"$project/browsy" debug http://localhost:3000 --devtools
printf '%s\n' "$project/scripts/agent.mjs" http://localhost:3000 --devtools | cmp - "$HOME/debugged"
[[ ! -e "$HOME/read-plist" && ! -e "$HOME/opened" ]] || fail_launcher_check "$LINENO"
echo '✓ Debug requests stay independent of installed desktop apps'

mv "$HOME/Applications" "$scratch/home-apps"
ln -s "$HOME/Shared Applications" "$HOME/Applications"
rm "$HOME/published"
if "$project/dist/Install Browsy.command" >"$HOME/conflict" 2>&1; then fail_launcher_check "$LINENO"; fi
grep -Fq "$system" "$HOME/conflict"
[[ ! -e "$HOME/published" ]] || fail_launcher_check "$LINENO"
printf '%s\n' b000000002 | cmp - "$system/$binary"
echo '✓ Refused a home Applications folder that points at the system folder'
