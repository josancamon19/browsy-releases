# Build and storage notes

## Components

- `src/launch.rs` prepares the normal or temporary profile before calling the engine. The first normal launch supplies a [Chromium initial preferences file](https://www.chromium.org/administrators/configuring-other-preferences/), opts out of automatic imports, and lets the engine write its protected settings. It opens a regular window once the application is ready.
- `src/library.rs`, `src/sidebar.rs`, `src/arc.rs`, `src/arc_sidebar.rs` and `src/chrome.rs` manage the saved tree, per-window tab bindings and imports. A closed shortcut costs no renderer. Windows share an index of saved links. AppKit requests the rows around the viewport and reuses their buttons as the list scrolls. Each window tracks which links are open and rejects stale row requests after edits.
- `macos/` contains the AppKit entry point, window observation, drag destinations and menus. The sidebar uses the engine’s in-process Mac tab objects and the space reserved for vertical tabs. It does not send Apple events to another browser. This integration relies on internal interfaces. Run all the native tests on each engine update.
- `extension/` contains the local Manifest V3 start page, settings, import tools and third-party network rules. There is no background page or worker for the bundled tools. Chromium writes compiled rule data alongside unpacked extensions, so the Rust bootstrap provisions a private copy outside the signed application. The extra protection switch uses [dynamic rules](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) scoped to this extension’s own tracker list.
- `scripts/agent.mjs` launches a fresh browser for each debug command. It discovers the loopback CDP endpoint and supervises only its own child. The scripts in `tests/` use generated loopback fixtures and test profiles. The engine may still perform its normal component downloads.

## Local build

`scripts/engine.sh` downloads the arm64 disk image from the [Brave release repository](https://github.com/brave/brave-browser/releases). It checks the SHA-256, Apple signature, vendor team, bundle ID, CPU architecture and version before using the cached app. A cache is kept under `.build/`. The Rust dependencies are pinned by Cargo.lock and local compilation is limited to two jobs.

`scripts/build.sh` assembles a fresh bundle in a staging directory, renders the icon and links the Rust library and AppKit shell to the engine. It removes the vendor updater configuration and both unused updater bundles from the staging copy. Release checks require every executable and library to be arm64. The framework has a hard-coded Keychain service label. `scripts/branding.py` changes that single literal to **JBrowse Encryption** in the staged copy and fails on a mismatch. Keep this name stable across upgrades.

The script also uses English resource IDs to label the application in localized prompts and controls. `scripts/product-ui.py` checks the original PNGs and their dimensions before installing Browsy artwork. It verifies the hash of the internal Settings resource, gives About the actual app version and links to the Browsy download instead of asking the removed vendor updater to check for updates. Upstream service names, technical identifiers, internal URLs and attribution remain available. The vendor cache stays unchanged. The build signs modified code and the outer app locally.

`scripts/publish.sh` verifies the staged app before swapping it into place on the same volume. It refuses to overwrite unrelated applications or a different running binary. The clone and staging scripts assume APFS. A few gigabytes of free disk space are useful for a clean checkout, downloads, dependencies and signing. Browser binaries and profiles stay out of Git. This is a personal development build. The upstream engine, credits at `chrome://credits` and [site marks](../Resources/README.md) retain their respective licenses.

The build also creates `.build/Browsy Agent.app` as an APFS clone with a separate identifier, a background-only entry point and no file or URL associations. It stays in the checkout. This helper runs [Chromium headless](https://developer.chrome.com/docs/automation-and-testing/headless) with GPU support. Its [macOS activation policy](https://developer.apple.com/documentation/appkit/nsapplication/activationpolicy-swift.enum/prohibited) prevents it from taking focus. It exits if launched without agent arguments or if the activation policy is missing. The desktop binary keeps its normal window behavior.

### Signing across upgrades

The default ad-hoc signature changes when the app changes. macOS may ask for approval to use **JBrowse Encryption** after an update. Until you respond on the Mac, pages may wait for the encrypted storage service. Check the application and item named in the prompt. Never send anyone your login password or delete the Keychain item to resolve an update.

If you already have a code-signing identity, you can use it for the release app. Run `security find-identity -v -p codesigning` and set `BROWSY_SIGN_IDENTITY` to its 40-character fingerprint for every `make install` or `make update`. The build does not pick an identity for you. The temporary test apps remain ad-hoc signed. Changing from an ad-hoc signature can still need one approval. The installer checks the existing certificate-signed app’s [designated requirement](https://developer.apple.com/library/archive/technotes/tn2206/_index.html) before replacing it. If a build drops that identity, the existing app stays installed.

### Apple passkeys

The password CSV importer and **JBrowse Encryption** Keychain item do not give Browsy access to Apple passkeys. [Chromium checks the running browser’s entitlement](https://github.com/chromium/chromium/blob/159.0.8154.59/device/fido/mac/icloud_keychain_sys.mm#L206-L218) before it offers Apple Passwords. Changing the default browser or installing a certificate alone cannot enable this.

The Account Holder of an Apple Developer organization needs to [request the macOS browser passkey capability](https://developer.apple.com/contact/request/macos-browsers-passkeys/) for `com.browsy.desktop`. [Apple’s criteria](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.web-browser.public-key-credential) include support for HTTP and HTTPS and a way to enter web addresses. Browsy registers both schemes and opens web links in regular Chromium windows with an address bar.

Once approved, create a **Mac App Development** profile for this App ID, this Mac and your Apple Development certificate. Keep the profile outside the checkout. Choose your certificate’s fingerprint with `security find-identity -v -p codesigning`. Supply the two values just for this build.

```sh
BROWSY_SIGN_IDENTITY="YOUR_40_CHARACTER_FINGERPRINT" \
BROWSY_DEV_PASSKEY_PROFILE="/absolute/path/Browsy.provisionprofile" make verify
```

Only the desktop app gets the profile. The background agent and test executables remain ad hoc. An invalid profile stops the build. Open **Help → Passkeys…** in a regular desktop window to check the [macOS authorization state](https://developer.apple.com/documentation/authenticationservices/authenticating-people-by-using-passkeys-in-browser-apps). Then [test a sign-in](testing.md#apple-passkeys). The help command never requests permission or lists credentials.

For distribution, start with a fresh ordinary `make verify` without a development profile. Supply a separate **Developer ID** profile with `BROWSY_PASSKEY_PROFILE` and the corresponding `BROWSY_SIGN_IDENTITY` to `./scripts/package-release.sh --signed` or `--notarized`. The release checks reject development profiles, another app’s approval and unexpected privileges. Apple’s [provisioning guide](https://developer.apple.com/documentation/technotes/tn3125-inside-code-signing-provisioning-profiles) explains how a profile authorizes the signed app.

### Make a local disk image

After `make verify` succeeds, run the packaging and verification scripts from the repository root.

```sh
./scripts/package-release.sh --local
./scripts/verify-release.sh --local dist/Browsy-arm64.dmg
(cd dist && shasum -a 256 -c Browsy-arm64.dmg.sha256)
```

This creates a locally signed build and a checksum. Developer ID signing and notarization require separate Apple credentials. The public download page states the signing status of the published build.

The image contains Browsy, an Applications shortcut and a [fixed Finder layout](../Resources/README.md#disk-image-window). You can drag the app into Applications. Double-clicking the app directly on the mounted, read-only installer can also offer **Install and Open** before the browser starts. If the shared Applications folder isn’t writable, the offer names your own Applications folder.

With your approval, [the installer](../macos/Install.m) copies the app into a private staging directory, validates the signed bundle against the running app and checks that download metadata is present when required. It uses an exclusive rename to avoid replacing anything. Launch Services opens the installed copy through the usual macOS checks. If a copy already exists, you can reveal it in Finder and decide whether to update it. A build signature alone doesn’t establish who published an app.

## First launch and import

On a fresh desktop profile, [the launcher](../macos/main.m) can offer setup when it creates a single blank window. Incoming links, restored sessions and agents skip the offer. [The welcome panel](../macos/Welcome.m) checks file metadata on a serial background queue and stops waiting if the user starts interacting. Later launches do no automatic source discovery. The app menu and sidebar can reopen setup.

**Review…** makes an isolated draft of the sidebar. The worker reads the selected files once, combines local and account bookmarks and produces the counts and sample titles. **Import** applies that same draft on the main thread only if the sidebar is still current. Back, Cancel and closing the panel discard it. The original files stay in place. The optional password and cookie guide uses the browser name in a URL fragment and receives no profile data.

## Profile and recovery

On first desktop launch Browsy looks for a closed `~/Library/Application Support/JBrowse` profile only if the Browsy folder is absent. It checks the bundled extension’s public key and moves the profile and tools in place. It refuses a profile lock, directory links or a destination that appeared during startup. A debug session skips this migration. If both folders exist Browsy uses its own and leaves the other one alone.

Earlier debug launchers could create a Browsy folder containing only `Crashpad` even before the first desktop launch. If you still have the JBrowse profile, first quit both browsers and all debug sessions. Back up both folders. Only if the Browsy folder contains nothing except `Crashpad`, move the Browsy folder aside under a different name before starting Browsy. Leave any existing browser profile intact.

Quit JBrowse before starting Browsy and use Browsy from then on. Relaunching the old app after migration can create a separate empty profile. Replace any old JBrowse Dock shortcut with Browsy. If JBrowse was your default browser, choose **Browsy → Make Browsy the Default Browser…** or select Browsy in **System Settings → Desktop & Dock → Default web browser**. The installer leaves both preferences alone.

The extension ID and Keychain service remain the same so an upgrade can reuse existing settings and encrypted data. There is no password export or Keychain copy during an upgrade.

Starting with 0.1.4, site notifications are blocked by default. On the first closed-profile upgrade from Browsy 0.1.0 through 0.1.3, the app adds a missing notification default to the Default profile. Stored site exceptions and explicit defaults stay intact. Earlier versions can represent Ask with a missing key. To restore that choice, open **Settings → Site notifications** and let sites ask. Browsy retries on the next clean launch if another process holds the profile lock or changes the file during this update. A one-time marker keeps a later choice of Ask intact even if you reopen an older copy of the app. Linked and malformed preference files are left alone.

If an older setup stopped before Chromium created its profile, 0.1.9 also checks the pending initial preferences. It adds the missing notification block only when the old Browsy extension identifies the profile and neither `First Run` nor `Default/Preferences` exists. The same checks for locks, explicit choices and linked files apply.

If Browsy asks you to quit the old app after a crash and the move has not happened yet, open the old app once and quit it cleanly with ⌘Q. Then start Browsy. Leave the lock files alone and let Browsy create its own folder.

The regular profile is in `~/Library/Application Support/Browsy`. It contains Chromium’s user data and three Browsy-specific pieces.

| Path | Purpose |
| --- | --- |
| `Sidebar.json` | Saved web links, favorites, names and folder structure. Written on the first edit with owner-only permissions and atomic replacement. |
| `Browsy Tools/` | Runtime copy of the bundled extension and its generated rules cache. Source files are checked against the application resources when opening the browser. |
| `Chromium Initial Preferences` | First-launch defaults. Later choices belong to Chromium. |

Quit the browser before backing up or restoring data. Keep backups private. URLs and titles may contain sensitive information. The profile by itself may not restore Keychain-protected material on another Mac. If the sidebar file is unreadable, Browsy leaves it alone and falls back to the engine tab strip. Preserve the damaged file and restore a known-good copy of `Sidebar.json` while the app is closed.

A regular build does not start a CDP server. Agent sessions use a private directory under the Mac temporary folder with the prefix `browsy-agent.` and Chromium’s mock key store. The CLI removes its temporary directory on normal exit. A hard interruption can leave temporary data behind. Do not use personal data in a test session.

## Reading the benchmarks

Use [`make compare`](comparison.md) to measure Browsy, Chrome and optionally ArcCore under the same generated workload. It samples the entire child process tree. The Browsy-only benchmark below uses a separate measurement method and covers native interactions.

Run `make bench` on the Mac being evaluated. The test launches one browser at a time and uses a fresh temporary profile. It measures a complete local start page including debugger startup, first-run CPU, seven local navigation timings, sixteen tab activations, idle CPU and a restored active page. A launch immediately after a new signature can take longer than a repeat launch.

Each navigation loads 1,000 lines of code from a loopback server. The benchmark records both the load event and Chromium’s first contentful paint in its offscreen viewport. The output identifies any loads where the page was hidden and had no paint timestamp.

Tab activation measures the Chrome API acknowledgement including the CDP round trip. It does not measure the physical display. Memory is the sum of macOS physical footprint counters for Chromium-reported processes. The test reports CPU as a fraction of a single core for surviving processes. Actual resource use will vary with site content, background work, device state and installed extensions.

The second part of `make bench` runs a separate background AppKit build. It switches between two local pages in alternating directions and checks Chromium's selection and the active sidebar row after each click. Half the samples put a window update immediately before the click. The clock stops when the button action returns. A separate measurement redraws the sidebar into a bitmap.

The same test imports 5,000 generated links into a temporary library. Expanding and collapsing the folder includes the atomic save and native layout. Scrolling measures layout alone, in steps of 4 and 30 rows. With that folder still open, the test measures 60 sidebar height changes and 60 width changes. Each step checks that the same links stay in view. These timings exclude page rendering and display refresh. Run `./scripts/ui-test.sh --bench` after `make build` for just these native measurements. Compare medians and p95 on the same machine with a similar background load.
