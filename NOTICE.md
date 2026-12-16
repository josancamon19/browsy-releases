# Browsy source and notices

Browsy’s Rust core, native Mac interface, bundled browser extension, build scripts, tests, documentation and website are available under the [Mozilla Public License, version 2.0](LICENSE). This notice applies to the original Browsy work in this directory and its subdirectories.

> This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

## Browser engine

The build downloads the Apple silicon release pinned in [engine.json](engine.json). The [Brave Browser Framework](https://github.com/brave/brave-core) supplies Chromium, V8, WebGL, DevTools and extension support. Browsy 0.1.2 uses [Brave v1.101.63](https://github.com/brave/brave-browser/releases/tag/v1.101.63). Its [corresponding Brave source](https://github.com/brave/brave-core/tree/v1.101.63) is available under MPL 2.0. Open `chrome://credits` in Browsy for the licenses and attribution for Chromium components.

[The build script](scripts/build.sh) stages the framework, resources and bundle metadata, changes the app identity and icon, removes the vendor updaters and signs the resulting bundle. [The branding script](scripts/branding.py) contains the changes to the prompts and local storage label. These scripts are included so you can reproduce the modifications. The prebuilt framework itself is downloaded during the build.

## Other materials

Rust dependencies keep their original licenses. See [Cargo.lock](Cargo.lock) for the pinned versions and [the published notices](https://getbrowsy.web.app/licenses.txt) for license texts and attribution. Benchmark packages are fetched separately and keep their respective licenses.

[The site icons](Resources/README.md) identify the corresponding websites and belong to their owners. This project does not grant rights to those brands or to third-party trademarks. Browsy is independent of Brave, Google, Apple, The Browser Company and the services linked in the sidebar.
