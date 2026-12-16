#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/app-status.sh
destination="$HOME/Applications"
if [[ "$destination" -ef "${browsy_system_app%/*}" || "$destination/Browsy.app" -ef "$browsy_system_app" ]]; then
    echo "Refusing to install through a home path that points at $browsy_system_app." >&2
    exit 1
fi
if browsy_is_desktop_app "$browsy_system_app"; then
    echo "Browsy is installed at $browsy_system_app. This installer writes only to $destination/Browsy.app." >&2
    echo 'The ./browsy launcher will prefer the home copy.' >&2
fi
browsy_warn_other_copies "$destination/Browsy.app" >&2
mkdir -p "$destination"
stage=$(mktemp -d "$destination/.browsy.XXXXXXXX")
bundle="$stage/Browsy.app"
candidate=
cleanup_install() {
    local state
    # RENAME_SWAP leaves the previous bundle here. A launch can slip between
    # the last idle snapshot and the swap. Check the displaced executable by
    # its new path, including on an interrupted return from publish.sh.
    if [[ -n "$candidate" && -d "$bundle" && "$(stat -f '%d:%i' "$bundle")" != "$candidate" ]]; then
        state=$(browsy_executable_status "$bundle/Contents/MacOS/Browsy") || state=unknown
        if [[ "$state" != idle ]]; then
            echo 'The update is in place, but the previous copy may still be running.' >&2
            echo "Kept the previous copy at $bundle" >&2
            echo 'Quit Browsy before opening the updated app.' >&2
            exit 1
        fi
    fi
    rm -r "$stage"
}
trap cleanup_install EXIT
cp -cR "$PWD/dist/Browsy.app" "$bundle"
candidate=$(stat -f '%d:%i' "$bundle")
./scripts/publish.sh "$bundle" "$destination/Browsy.app"
