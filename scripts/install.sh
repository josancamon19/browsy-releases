#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
destination="$HOME/Applications"
mkdir -p "$destination"
stage=$(mktemp -d "$destination/.browsy.XXXXXXXX")
trap 'rm -r "$stage"' EXIT
cp -cR "$PWD/dist/Browsy.app" "$stage/Browsy.app"
./scripts/publish.sh "$stage/Browsy.app" "$destination/Browsy.app"
