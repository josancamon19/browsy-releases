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
mkdir -p "$destination"
stage=$(mktemp -d "$destination/.browsy.XXXXXXXX")
trap 'rm -r "$stage"' EXIT
cp -cR "$PWD/dist/Browsy.app" "$stage/Browsy.app"
./scripts/publish.sh "$stage/Browsy.app" "$destination/Browsy.app"
