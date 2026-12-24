# Testing Browsy

Start in a clean checkout on an Apple silicon Mac with the [build tools](../README.md#build-on-this-mac). The local suite builds the Rust and AppKit code, verifies the pinned precompiled engine and launches actual browser processes. Run one target at a time. No Arc profile, password export, Google account or external debugging service is needed.

```sh
make verify
make live
make bench
```

`make verify` includes unit tests, `make e2e` and an installer test using a temporary Applications folder. Use `make e2e` alone to rerun the browser checks. The build fetches missing dependencies. The tests use local fixtures, though the engine can contact its own component services. Each session uses a temporary profile and test key store. The release app never uses that key store in ordinary browsing.

These targets run in the background. The [agent helper](build.md#local-build) and the native test apps have a macOS background-only activation policy and stop on an unexpected activation request. Chromium supplies offscreen windows for layout and rendering. The first-launch test restores normal first-run processing in its temporary home. The installer checks the desktop app itself without opening it. A small command-line program stands in for a running copy. Execution and write access block replacement while a read-only handle can stay open across an update. Another test opens the old executable just after the final idle check. In both a late launch and a failed process check, the installer must preserve the previous bundle. The tests check that `--status` and an installation retry still report the old copy until a check confirms it is idle.

For an independent rebuild, use `make verify-clean`. This extracts the current **Git commit** to a temporary directory. Commit any changes you want included first. It downloads dependencies and the pinned engine again, builds with an ad-hoc signature and runs `make verify`. Allow a few gigabytes of free space. The command reports SHA-256 hashes for both the desktop executable and background helper, then compares them with the local builds if present. It maps temporary Cargo source paths to the normal cache location for the comparison. The test directory is removed on exit. A different toolchain or signing identity can change the output.

[The disk image test](../tests/InstallImage.m) runs the app’s copy routine on a real signed bundle inside a temporary home. It checks missing download metadata on empty test files, existing destinations, directory links, signature mismatches, modified files and cleanup. The startup test simulates the default-browser response for both web schemes. It must stop on cancellation and stay disabled in agent sessions. Neither test changes the Mac’s default browser.

## What the tests exercise

| Area | Evidence |
| --- | --- |
| Passkeys | A loopback site registers a generated discoverable credential, rejects duplicate registration and signs a fresh challenge with both virtual platform and phone authenticators. Node verifies the signature, origin, site ID, challenge and user verification. The native test checks Help for each authorization state without asking macOS for access. |
| Chrome history | An isolated Mac home contains a generated Chrome profile with one loopback visit and one bookmark. Browsy opens Chromium’s importer from the Chrome guide. The test checks the randomly generated profile name before selecting just history, verifies the entry on the History page after restart and confirms the original page was never reloaded. |
| First launch and restore | A separate normal-mode build checks Google in regular and private settings, a fresh JavaScript response, Grid layout, a WebGL 2 pixel and a persistent HTTP-only cookie across launches. It also checks the content boundary after a collapsed restart and a restart with a 540-point sidebar and the absence of a debugging port. |
| Updates | The browser replaces stale copies of the bundled import page and script while keeping the open tabs, session draft, site storage, HTTP-only cookie and tracker setting. The test checks the served page, the files on disk and the absence of a cookie access grant. |
| Incoming links | The startup app receives a loopback URL as a launch argument. Both a new profile and a restored session must open it exactly once, preserve the query and fragment and leave any previous page available. The test does not set the default browser or send links to other apps. |
| Sidebar | Native AppKit tests check that a click and Chromium’s Select Next Tab command both update the active row. They exercise nested folders, Command-click and middle-click, tab order, favorites, a 1,200-link import, reopening a closed page and two restarts. The second restart checks both window names, independent active pages and tab counts, and the shared folder tree. The test app supplies the file choice, review responses and drag transport. Physical pointer movement is a separate check. |
| Number keys | The background test sends ⌘1 through ⌘9 to the real AppKit event monitor. It reorders pins and ordinary tabs, collapses the sidebar and tests the keypad. After returning to a saved page while collapsed, the test reopens the panel and reads that row from Rust using the visible sidebar’s revision. It also checks that closing a restored window before its first expansion releases the shortcut bindings. It restarts the browser with no URL and verifies all ten regular tabs across two windows, checks each shortcut against the restored tab IDs and confirms the private page stayed closed. |
| Appearance | The native sidebar is redrawn in light, dark and light modes at 1× and 2×. Both light captures must match at each scale. The two localhost shortcuts must render differently at minimum width. Chromium renders the start, settings and import pages in light and dark modes at 99, 150, 224, 288, 340 and 1,024 pixels. Tests check contrast, overflow, input hints and the protection switch. After resizing, they navigate to a typed local address and filter and page through a 110-site preview with the original selection intact. |
| Rendering and debugging | A loopback editor loads modules and WebAssembly, stops at a source breakpoint, resumes, and checks DOM, console, network, WebSocket and streamed responses. A restart with the server returning 503 checks the service worker and IndexedDB. The CLI test keeps an unsaved edit through two window reductions and a restore. After each resize, it checks for a new message in both the agent and the docked console. It also verifies the listener address and cleanup. |
| Google | Both the new tab and Chromium’s search API must issue an exact Google request with punctuation and Unicode intact. Local tests intercept it before sending the query. |
| Site notifications | A loopback page checks the permission on its first script, asks after a click and receives a denial. Through Settings, the test selects Ask, blocks one of two sites on the same host with different ports and restarts. Only that site must be blocked. Removing the exception must restore Ask. The test then switches back to Block and restarts again. The desktop installation check also samples the initial permission on every incoming link. Another fixture exits before Chromium starts and restores the 0.1.3 setup files. The first script on the incoming page must see notifications denied when setup resumes. |
| Camera and microphone | The native panel test simulates macOS access changes and device reconnections. It checks text contrast in light and dark mode. A [loopback test](../tests/e2e/media.mjs) reads Chromium’s synthetic camera and microphone, sends both through a WebRTC call within one page and checks the receiving video frames and audio samples. It tests Ask and Block across restarts, then blocks one site and restores Ask without affecting a second site. A [hosted desktop test](../tests/e2e/call.mjs) opens and dismisses the Mac access panel, then cancels real site prompts for camera, microphone and both together. For each tab, window and screen preference, it checks that Escape dismisses Chromium’s share dialog without granting access and that a fresh click opens it again. |
| Tab sharing | Locally, `make e2e` checks that `getDisplayMedia` is available. On a disposable GitHub-hosted Mac, a [separate test](../tests/e2e/share.mjs) selects a generated tab by title, verifies its identity and changing colors, then stops sharing. |
| Tracking | The browser attempts the bundled tracker requests alongside allowed controls, checks third-party cookie restrictions and verifies the switch across a restart. These checks cover the current rules and fixtures. |
| Chrome extensions | The manager loads this repository’s loopback fixture through Load unpacked with a fixed test folder chooser. On restart the background helper must restore it without an extension flag. A service worker, storage, messaging, content script and action badge prove it ran. |
| Import | The native test reviews, cancels and accepts generated Arc sidebar, Markdown, Chrome profile and HTML imports. The test previews the current Arc sidebar with and without separate bookmark files from two profiles. A dated JSON backup beside those profiles must import only the selected sidebar. Removing the backup before restart checks that the saved folders survive independently. For Chrome, only the selected profile is imported. Both trees persist with no pages loaded. Chrome and Apple Passwords CSVs are tested in separate profiles. After deleting each CSV and restarting, the password manager must match the original host only and wait for user selection. Cookie review and cancellation use the bundled page. Automated writes use the packaged UI and code with a loopback-only permission adapter. A server checks the selected, excluded, expired, path-restricted and HTTP-only cases. |
| Memory | An explicit discard exercises tab recovery without exhausting RAM. An inactive window can defer loading. The test reports when it needed an explicit reload. `make bench` measures start, navigation, switching, memory, CPU and restore. See [measurement details](build.md#reading-the-benchmarks). |
| Live background tabs | Three editors keep unsaved changes, selection and scroll position through 16 seconds of inactivity and 12 tab switches. No debugger is attached to the editors. Any reload fails the test. |

The native test shrinks a 1,440 × 900 virtual window to 640 × 460 and grows it to 920 × 680. It checks that the sidebar and web view meet at the same height and that the selected row remains fully visible and receives clicks. With a pin selected, the test scrolls halfway through 1,200 saved links and narrows the panel to 149 × 345. As the pins wrap into the scrolling list, page 600 must stay at the same offset. When the list starts at the top, the selected pin must remain visible even at 149 × 130. An AppKit hit test checks every point across the width of Chromium’s sidebar divider.

The test sends the divider a mouse press, drag and release in the background app. It moves the virtual window under the fixed headless pointer. At both limits the page must resize, and the favorites, window controls, folders and selected tab must stay reachable. A second window stays open throughout. Its page and sidebar must keep their positions. At the widest setting the test shrinks the outer width to 600 points, clicks **Collapse Sidebar** and verifies that the page grows from 103 to 559 pixels. It reopens the panel from the toolbar, double-clicks to reset it and checks both directions of ⇧⌘L after closing the second window.

At both sidebar widths the test presses a tab and releases on its close control, then tries the reverse. Both gestures must cancel. A close press or drop over the fixed header must leave the clipped row underneath untouched. The test also reorders favorites after they wrap during a drag and drops a second copy of a page into the last slot in a folder. A separate test navigates away from a shortcut before the first refresh and verifies that a middle-click leaves the unrelated page open.

The resize test changes two Chromium windows independently, including a burst of 21 changes per window. After each sequence, both editors must keep their drafts, report the correct viewport sizes and receive clicks at both edges and the center. The test also restores a virtual window after maximizing, full screen and minimizing while checking that the other editor stays usable.

With a 5,000-link folder open, the benchmark changes a background tab’s title and loading indicator 40 times each, then repeats the changes with the live rows scrolled out of view. It checks the full and abbreviated labels, tooltip, accessibility text, scroll position and active editor. `make verify` requires zero full sidebar layouts during these changes. Timing varies by machine and has no pass threshold.

Settings stays selected after restart. The inactive browser closes a test page from its sidebar. A background page updates its title and address without a reload. The test checks that the sidebar follows both changes, keeps the current tab selected and returns to the original background tab on click.

A local server supplies two tabs with the same saved project URL. Clicking its home shortcut must open the root separately. With the sidebar collapsed and that home pinned first, ⌘1 must do the same. The test checks both project tab IDs, their URLs and the saved link, along with the other window’s tab count.

The background build disables the About panel and native bookmark commands. The dedicated import test supplies its own profile paths and file selections, then operates the actual File menu and review buttons in an invisible window. A rejected duplicate folder and a canceled text prompt must leave the helper running without activating the app. The startup test compares the build ID used by About with the macOS signature after the first page loads.

On a disposable GitHub-hosted Mac, CI also runs the account chooser in a dedicated test app with a mock key store. It selects the generated suggestion using the app’s own AppKit event queue and checks that the loopback server accepts both fields. Each CSV format uses a separate profile. The app refuses to run on a developer’s Mac. Neither the production browser nor the background helper links this test code.

The test presses **Minimize Tabs** and **Expand Tabs** in the test window’s toolbar, measures the page boundary and verifies that the original selection and width return. Check the output for `SKIP` and any explicit fallback before treating a run as complete.

[Headless Chromium cancels native file dialogs](https://github.com/chromium/chromium/blob/main/components/headless/select_file_dialog/headless_select_file_dialog.cc). To exercise the native password and extension managers, the migration test launches its own background-only app with no startup window. A test extension with no website access provides an offscreen document. DevTools opens each manager in a hidden target and the test app supplies the generated file or folder. The harness checks for zero ordinary tabs before and after the selection, then restarts without the picker fixture to verify persistence.

### First launch and migration

`make verify` drives [the native welcome controls](../tests/Welcome.m) offscreen. Generated profiles cover Chrome profile selection, encrypted files, combined local and account bookmarks, Arc with and without separate bookmarks, cancellation and persistence after restart. A sidebar edit made during review must survive an attempted import. After saving, **Show in Sidebar** must reopen a collapsed strip, scroll past 48 other folders and show just the imported folder’s first level without changing tabs. The guide tests switch between browsers and simulate both clipboard success and denial.

On an isolated GitHub-hosted Apple silicon Mac, [the first-launch test](../scripts/welcome-test.sh) uses the regular desktop startup path with generated files under a temporary home. It checks Arc alone, a dated Arc backup without a current sidebar, Chrome alone, both browsers and neither. A profile with encrypted and readable bookmarks must offer only the sidebar. The backup preview must identify its date and exclude neighboring bookmarks. It exercises Skip, restart, reopening from the menu, both previews, encrypted profiles, browser-specific guide links and an incoming link. It replaces a bookmark file while the preview is open to check that Import saves only the reviewed pages. It captures only the panel’s own views.

In the [full first-run import](https://github.com/josancamon19/browsy-releases/actions/runs/49960377060), the test checks the control labels, clicks **Review…** for Arc, saves its sidebar and bookmarks, then uses **Import More…** to add Chrome Profile 2. It verifies both local and account bookmarks, opens the numbered folder with **Show in Sidebar** and checks the saved tree after restarting without either browser’s source files. The run uses AppKit button clicks. It does not drive VoiceOver.

The same run sends the [identified tab](../tests/e2e/share.mjs) between two WebRTC peers in one page. It checks that both the captured and decoded tracks show two distinct color patterns in sequence with advancing timestamps, then stops both tracks. The test routes the peers’ UDP host ports over loopback because the hosted Mac could not resolve its own masked host names. It uses no signaling service or relay. This checks local video transmission. Physical device access, a real display grant and a remote call still need an attended check.

## Release checks on disposable Macs

Manually running [CI](../.github/workflows/ci.yml) builds the source from a clean checkout on Apple silicon, runs the browser checks, packages an ad hoc disk image and stages its matching site. A second Mac retrieves the same artifact by ID, verifies the checksum and tests the installed copy. The test package expires in one day. This workflow never publishes a release or deploys the site.

Run [Check public Mac download](../.github/workflows/install.yml) with the release tag. For an example, see the [0.1.11 download test](https://github.com/josancamon19/browsy-releases/actions/runs/49883664404). The workflow pins the release asset’s digest, then downloads the public image and checksum without credentials. It checks both against that digest before launching the browser.

For the current release, select **Also follow the live download button**. After testing the installed app, this opens the Firebase site in a new disposable session of that same build. It checks the charts, runs the TypeScript test and clicks the public button. The downloaded image must match both the Firebase checksum and the original GitHub asset digest. Release CI does this after deployment. Leave it off when testing an older tag.

The [installer test](../tests/package-install.mjs) copies the actual app to a temporary Applications folder and ejects the disk image. The first check uses Launch Services without a debugger or special browser flags. It confirms that macOS offers this exact copy for HTTP, HTTPS and HTML files without changing any defaults. A local server checks which tab is visible and focused after opening web links, quitting, opening an HTML document with spaces and a Unicode character in its name, and restarting without a URL. It also checks that the browser returns a generated HTTP-only cookie set on the first visit. The fixture runs only on an isolated GitHub-hosted Mac.

A separate set of signed-out profiles runs the browser tests against the copied executable, including the extension, editor, tracking, notification, import and two-window checks. The desktop resize test uses each window’s initial native bounds to fit the display. The harness verifies the app signature again after the last test. Browsy uses a test key store in these debug profiles. These checks leave Finder quarantine and existing Keychain prompts for separate verification.

## Live checks

`make live` uses new signed-out profiles. It opens a source file on GitHub, edits and undoes a change on Rust Playground, reaches Gmail, Calendar and Claude sign-in controls, types and clears unsent text in ChatGPT and Google, and checks the Chrome Web Store install button. It exercises the native sidebar buttons and measures two open chat sites. No account credentials, messages, calendar changes or Web Store installations are involved.

Look for `SKIP` lines. Occupied development ports, human checks and public destinations that macOS maps to loopback or an unspecified address are left alone. A skipped destination remains unverified in that run. DNS errors and ordinary navigation failures still fail the test. These checks never change the Mac’s host mappings or browser network settings.

The same target downloads [Google’s Reading Time sample](https://github.com/GoogleChrome/chrome-extensions-samples/tree/66dd459c998dada5c1b58766825042bb72db5a98/functional-samples/tutorial.reading-time), verifies each file and checks that disabling and re-enabling the unpacked extension changes a live article. It also runs `make playwright`, which verifies a pinned Playwright client package and attaches it to `./browsy debug --devtools`. The agent edits a local page, opens a popup, sends a result back to the original page and checks that the editor kept its contents. The test removes the client, screenshot and trace after disconnecting. This does not install a second browser.

To send a real public Google search for “Rust programming language”, run `node tests/live.mjs --query` after building. If a human check appears, the results page remains unverified.

## Test an upgrade from a previous build

`make verify` creates stale files only inside a disposable profile. To also exercise a real version transition, build a trusted earlier checkout and pass its background helper to the current checkout's test.

```sh
node tests/e2e/upgrade.mjs "../previous/.build/Browsy Agent.app"
```

The earlier helper creates the temporary session. The current one restores it. Both builds load the same unpacked Manifest V3 extension. Its service worker must read the saved visit count and update the restored tab’s badge from one to two. Before and after the upgrade, the test checks that one window holds Settings first and the active project second. It checks the restored Settings page after closing the project so the background tab can load on demand. The test verifies that the previous bundle is signed as the Browsy background helper before starting it. Use only builds you trust, since a local ad-hoc signature does not establish the publisher's identity.

### Test two published downloads

Run [Check a published Mac upgrade](../.github/workflows/upgrade.yml) in GitHub Actions with the old tag and a newer target. See the [direct upgrade from 0.1.3](https://github.com/josancamon19/browsy-releases/actions/runs/49883669671) and the [upgrade from 0.1.10](https://github.com/josancamon19/browsy-releases/actions/runs/49883674711). Both tests installed the public 0.1.11 disk image. Use a target at least as new as `v0.1.4` to include the notification setting. The workflow compares the public disk images with their release digests, verifies both arm64 signatures and ejects each disk.

On a disposable Mac, the installer creates a copy of the earlier release in a temporary home. It must refuse a running copy, replace it after a clean exit, and skip an identical reinstall. The same path and profile must restore the tabs, draft, cookie and tracker choice. The upgrade uses debug mode with test keys. After that test, the runner’s ordinary Browsy support folder must still be untouched. The test launches the installed app through Launch Services with no URL or arguments, verifies a visible active window for three seconds, quits normally and checks for a new profile. For targets from 0.1.13 onward, it first creates a single generated, dated Arc backup on that empty Mac. It checks for one visible welcome panel on first launch and none on restart. Only window bounds and metadata for the installed process are inspected. The backup must stay unchanged and the sidebar must remain absent until the user confirms a review. An existing macOS Keychain prompt and personal accounts remain outside this check.

## Checks that require someone at the Mac

### Install from a download

Use a disposable Mac for the Finder and macOS confirmation checks. Start with a fresh download from a trusted release and keep its download metadata. Stop on a damage or malware alert.

1. Open the image. Look for Browsy on the left and the Applications shortcut on the right. Drag it over, eject the image and open the copy in Applications.
2. On another clean account or test machine with no installed copy, double-click Browsy directly on the mounted installer. When macOS runs it there, check **Show in Finder** and **Quit** leave the profile and both Applications folders alone. Then choose **Install and Open**. Verify the destination, eject the disk image and reopen the installed app. A standard account without write access to the shared folder should be offered its home folder.
3. With a copy already installed, check that the image offers to reveal it and never replaces it. If macOS relocates the app for launch, use the normal Finder drag instead.
4. On the test Mac, choose **Browsy → Make Browsy the Default Browser…**. Decline the first request and check there is no follow-up request. Repeat and confirm. Check HTTP and HTTPS links, leave file associations alone and restore the original default.

### Desktop commands

These commands open desktop windows and can take keyboard focus. They are separate from the unattended targets.

| Command | What to expect |
| --- | --- |
| `make check-installed` | Uses Launch Services and the **ordinary installed profile**. Opens a temporary loopback tab, tests rendering and asks the tab to close. This visit may appear in History. A timeout can mean macOS is waiting for access to [the browser’s existing Keychain item](build.md#signing-across-upgrades). |
| `make e2e-consent` | Uses a fresh test window. Review the browser permission requests for two synthetic cookie files and only the loopback host. The test expects both imports to be allowed and checks that the permissions are released. |
| `make e2e-autofill` | Imports one generated login in a disposable profile. Choose the saved **test-user** suggestion on the local form and click **Continue**. The server checks the generated value. Never type any personal information. |
| `make e2e-store` | Opens [uBlock Origin Lite](https://chromewebstore.google.com/detail/ublock-origin-lite/ddkjiahejlhfcafbddmgiahcphecmpfh) in an empty **Agent** profile. Review the publisher and permissions. If you approve, install it there within four minutes. The test checks the extension ID, version, enabled state and active filter lists before and after restart, then checks profile removal. |

The engine [waits for account selection](https://github.com/brave/brave-core/blob/master/patches/components-password_manager-core-browser-password_form_filling.cc.patch). Do not expect the password field to populate as soon as a page loads.

To check the installed binary against the development fixtures without touching its everyday profile, use the following commands after building the checkout. This explicit override opens visible test windows.

```sh
(
  export BROWSY_E2E_APP="$HOME/Applications/Browsy.app"
  for check in interface discard resume editor privacy cookies; do
    node "tests/e2e/$check.mjs" || exit 1
  done
)
```

For a final manual check, use the installed app on an unlocked desktop. Try ⌘L, ⌘T, ⌘W and ⇧⌘T, collapse and expand the sidebar, drag a tab into a folder, and quit and reopen. Sign in to your own sites directly in the ordinary app. Use personal exports only when you intend to migrate them. Keep them out of debug windows, logs and version control.

### Apple passkeys

The background `node tests/e2e/passkeys.mjs` check uses virtual authenticators. It cannot establish Apple Passwords access or test a physical phone. A site's general WebAuthn support or its nearby-device option alone also cannot establish Mac authorization.

1. On a test Mac, use an [approved desktop build](build.md#apple-passkeys) in a regular window with no debugger. Open **Help → Passkeys…**. An ad hoc build should explain that direct Apple Passwords access is unavailable.
2. Use a test account on a trusted HTTPS site that supports passkeys. Choose to create a new passkey and select Apple Passwords on the Mac. Confirm the site and account in the system prompt. If you previously denied access, check [System Settings → Privacy & Security → Passkeys Access for Web Browsers](https://support.apple.com/guide/mac-help/mchl211c911f/mac).
3. Sign out and quit. Reopen the same build, start signing in and cancel the prompt. Verify the site stays signed out. Then retry with the saved passkey and confirm the site recognizes the test account. Remove the test passkey from the site and Apple Passwords when finished.
4. Test the [nearby-device flow](https://support.apple.com/guide/iphone/iphf538ea8d0/ios) separately on a site that offers it. Use a phone with the test account’s passkey. Turn on Bluetooth on both devices and scan only the QR code from the sign-in you started. The site should finish signing in on the Mac.

### Camera, microphone and screen sharing

If a site lists no devices, first try the call in its own tab. Developers can [check which inputs the page allows](agents.md#when-a-site-cannot-see-an-input) without starting capture. The background suite checks each input independently on pages with the same origin and different policies.

These optional checks use real devices and the share picker. To test without joining a call, run `make call-check` and open the printed address in Browsy within two minutes. It works once. The server listens only on this Mac and shuts down when it serves the page. Nothing opens automatically.

Use a test page with some movement and no private content. Choose one source at a time.

- **Camera** and **Microphone** check the default input of each kind. If either is missing, check the selected device in Site Settings.
- **Share a tab** tests a second browser tab.
- **Share a window** tests one window. Close private tabs and hide notifications first. If the picker offers a full display, cancel or choose a single window. The check asks for video only and [prefers the requested source](https://developer.chrome.com/docs/web-platform/screen-sharing-controls). It stops a different source before reading any frames.

The page checks for two advancing frames or audio samples, closes the stream within five seconds of access and sends no results. Choose **Stop** to end a check early. If a prompt stays open, dismiss it. Close the page when done. Other sites still need their own permission.

The automated window check uses a generated canvas. Hosted tests stop at Chromium’s chooser for window and screen requests. Only the person at the Mac can confirm which windows appear in the system picker and what the other side sees.

To troubleshoot or test a site you use, follow these steps.

1. Open **Browsy → Camera, Mic & Screen Sharing…**. Use **Ask macOS…** for the camera or microphone, or **System Settings…** to review an earlier decision. For sharing, start from the site and choose just the tab, window or screen you intend to show. The panel doesn’t request global screen recording access. If you need to review an earlier screen recording decision, choose **System Settings…** beside **Screen sharing**.
2. The panel counts available inputs after you grant Mac access. If the count is zero, reconnect the device and select **Check Again**. The site still needs permission. Choose **Site Settings…** beside an allowed input, or open **Settings → Camera, mic & screen sharing** and choose **Camera settings** or **Microphone settings**. If a request never appears, make sure the default lets sites ask for that input. Clear any block for the site and reload it. Camera and microphone have separate defaults. Reopen Browsy if macOS asks. On a site with a preview, check the picture and microphone level, then turn both off.
3. Hide private windows and notifications before opening the share picker. Cancel once and check that sharing stays off. Try a test tab and a test window separately. Only try a whole screen if it contains no private information. Each time, verify that the preview shows just your selection, then stop sharing.
