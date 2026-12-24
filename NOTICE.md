# Browsy source and notices

Browsy’s Rust core, native Mac interface, bundled browser extension, build scripts, tests, documentation and website are available under the [MIT license](LICENSE). This notice applies to the original Browsy work in this directory and its subdirectories.

## Browser engine

The Brave Browser Framework and changes to files covered by the Mozilla Public License remain under MPL 2.0.

> This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

The build downloads the Apple silicon release pinned in [engine.json](engine.json). The [Brave Browser Framework](https://github.com/brave/brave-core) supplies Chromium, V8, WebGL, DevTools and extension support. The current pin is [Brave v1.101.66](https://github.com/brave/brave-browser/releases/tag/v1.101.66). Its [corresponding Brave source](https://github.com/brave/brave-core/tree/v1.101.66) is available under MPL 2.0. Open `chrome://credits` in Browsy for the licenses and attribution for Chromium components.

[The build script](scripts/build.sh) stages the framework, resources and bundle metadata, changes the app identity, removes the vendor updaters and signs the resulting bundle. [The branding script](scripts/branding.py) applies product labels, macOS prompts and the local storage label. [The icon renderer](scripts/icon.m) and [resource script](scripts/product-ui.py) install the Browsy artwork in the app and its notification helpers. The resource script also points the About page at the Browsy release and help links. The build downloads the prebuilt framework separately.

## Other materials

Rust dependencies keep their original licenses. See [Cargo.lock](Cargo.lock) for the pinned versions and [the published notices](https://browsy.web.app/licenses.txt) for license texts and attribution. Benchmark packages are fetched separately and keep their respective licenses.

[The site icons](Resources/README.md) identify the corresponding websites and belong to their owners. This project does not grant rights to those brands or to third-party trademarks. Browsy is independent of Brave, Google, Apple, The Browser Company and the services linked in the sidebar.
