#!/bin/bash
# A pinned DevTools client only. Browsy supplies the browser.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d "$PWD/.build/playwright.XXXXXXXX")
trap 'rm -r "$work"' EXIT
url='https://registry.npmjs.org/playwright-core/-/playwright-core-1.66.0.tgz'
digest='VjAtmvoI0E5oNYeas7l4sVNybr2Q0fW67YLQGdXQgYvG4YV2DivtSDRaKnVuJuRYhqE6lBs/Mbq7B0FELupSjA=='
curl --silent --show-error --proto '=https' --fail --retry 2 --max-time 90 --output "$work/client.tgz" "$url"
if [[ "$(openssl dgst -sha512 -binary "$work/client.tgz" | openssl base64 -A)" != "$digest" ]]; then
    echo 'Unexpected Playwright package digest' >&2
    exit 1
fi
tar -xzf "$work/client.tgz" -C "$work"
node tests/e2e/playwright.mjs "$work"
