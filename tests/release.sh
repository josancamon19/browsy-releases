#!/bin/bash
# No identity, keychain, Apple service, app launch or mounted image required.
set -euo pipefail
cd "$(dirname "$0")/.."
bash -n scripts/package-release.sh
bash -n scripts/verify-release.sh
# The publishing checkout includes the private release handoff. Source
# checkouts only need the local packaging, signing and verification tests.
if [[ -e scripts/publish-download.sh || -e scripts/transfer.py || -e tests/transfer.test.py ]]; then
    bash -n scripts/publish-download.sh
    env -i PATH="$PATH" python3 -I -B tests/public-source.test.py
    env -i PATH="$PATH" python3 -I -B scripts/public-source.py
    env -i PATH="$PATH" python3 -I -B tests/transfer.test.py
fi
env -i PATH="$PATH" python3 -I -B tests/passkeys.test.py
exec env -i PATH="$PATH" python3 -I -B tests/release.py
