# Browsy

Browsy is an open source browser for Apple silicon Macs. It has a native left sidebar, Google search, Chrome extensions, tracker blocking and separate windows for debugging. There are no AI controls in the Browsy interface.

The Rust core owns launch configuration, saved pages, window state and bookmark imports. AppKit draws the sidebar. The verified arm64 Brave Browser Framework supplies Chromium, V8, Metal rendering, DevTools, extensions, passwords and site permissions. The engine is linked into Browsy.app. You do not need Brave installed.

**Upgrading from JBrowse?** Quit it with ⌘Q before opening Browsy for the first time. Browsy moves the closed profile into its new folder, keeping tabs, settings, site data, extensions and saved pages together. If you already have a Browsy profile, it stays separate. The Keychain prompt can still say **JBrowse Encryption**. See [profile and recovery](docs/build.md#profile-and-recovery).

## Download for Mac

[Download Browsy](https://browsy.web.app) for Apple silicon on macOS 15 or later. Check **Apple menu → About This Mac** for your chip and macOS version.

1. Open **Browsy-arm64.dmg** in Downloads.
2. Drag **Browsy** onto **Applications** in the window that opens. If you double-clicked the app and see **Install and Open**, that works too.
3. After copying finishes, eject the disk image and open **Browsy** from Applications.

**Mac can’t verify Browsy?** Check the signing status on the download page. macOS may block a locally signed test build. Review [Apple’s safety guidance](https://support.apple.com/en-us/102445). Only consider opening an unverified build if you trust the source. Stop if macOS reports damage or malware.

**Want links to open in Browsy?** Choose **Browsy → Make Browsy the Default Browser…** and confirm in macOS. You can also change this in **System Settings → Desktop & Dock → Default web browser**.

**Updates are manual.** Download the new disk image, quit Browsy with ⌘Q and replace your copy in the same Applications folder. If you used `make install`, your copy is in `~/Applications`. Eject the image, open the updated app and check **Browsy → About Browsy** for the version.

If pages pause after an update, look for a Keychain prompt. Check that Browsy is requesting its own **JBrowse Encryption** item. The original name keeps your encrypted data accessible across updates. [How Keychain access works](docs/build.md#signing-across-upgrades).

[Compare memory, CPU time and speed](https://browsy.web.app/performance.html) on the desktop and [explore the M1 Max results](docs/comparison-results.md) for five coding sites, an editor, mail, calendar and chat.

## Build on this Mac

Use an arm64 shell on macOS 15 or newer with Xcode command line tools, Rust and Cargo 1.86 or newer, Python 3 and Node 24. The tested setup is macOS 15.7.3, Xcode 26.3, Rust 1.86.0 and Node 24.4.1. No npm install is required.

```sh
git clone https://github.com/josancamon19/browsy-releases.git browsy
cd browsy
make install
open "$HOME/Applications/Browsy.app"
```

`make install` builds the app, runs the local tests and installs it in your Applications folder. Quit the installed app before updating it. The app runs independently of the checkout. The first build downloads Cargo dependencies and the engine specified by [engine.json](engine.json). Building Browsy from a clean checkout uses this precompiled engine. It does not compile Chromium itself.

If you already built and verified the update, quit Browsy with ⌘Q and double-click **Install Browsy.command** in the checkout’s `dist` folder. This installs the staged app without rebuilding it or opening a window in the browser. Keep the installer in that folder.

If a link reopens Browsy during the update, the installer may report that it kept the previous copy. Quit any running Browsy windows with ⌘Q. Open the updated copy in `~/Applications`. Once it works, you can remove the older copy at the hidden path printed by the installer.

Run `./browsy --status` to see the installed and staged versions, which copy the launcher uses and whether it’s running. Compare the ten-character build ID with **Browsy → About Browsy** to tell two builds apart even when the engine version is identical.

The launcher looks first in `~/Applications`, then in `/Applications` and finally in this checkout’s `dist` folder. If both installed copies exist, `--status` identifies both builds. It also warns if a system copy or an older copy kept during an update is still in use. The source installer only updates the copy in your home folder. To update a copy in `/Applications`, quit Browsy and replace it there. Checking status leaves the browser and its profile alone.

## Everyday use

- **Sidebar** — Gmail, Calendar, ChatGPT and Claude are pinned at the top. They stay visible alongside the window switcher as you scroll, space permitting. Code contains GitHub and two local development servers. Drag a page onto a folder to save it, or between rows to reorder it. Hold the drag near the top or bottom of the list to scroll. Right-click for rename, move, remove and subfolder actions.
- **Number keys** — ⌘1 through ⌘9 open or select pinned sites in sidebar order, even when the sidebar is collapsed. The defaults are ⌘1 Gmail, ⌘2 Calendar, ⌘3 ChatGPT and ⌘4 Claude. Drag the pins to change the order. Remaining numbers select other live tabs in this window, skipping tabs already assigned to pins. With fewer than nine pins, ⌘9 selects the last other tab. Private windows keep Chromium’s shortcuts.
- **Windows** — Click the window name to create, rename or switch windows. Windows share the saved tree and have separate live tabs. A closed saved page keeps its shortcut. Imported pages stay unloaded until opened.
- **Resizing** — Drag the sidebar’s right edge or double-click it to reset the width. Press ⇧⌘L to collapse or restore the sidebar. New profiles let you adjust one window without resizing the others. New and restored windows start at the most recently saved width. For an existing profile, go to `chrome://settings/appearance` and enable **Auto expand vertical tabs independently per window**.
- **Saved pages** — Click to open a page or return to its tab. After a restart, the GitHub and local server shortcuts can resume a single matching project in this window. If several projects match, the shortcut opens the home page separately. A project with its own saved link stays separate even when two tabs have that address. Command-click to open a background tab. Middle-click an unopened shortcut to load it in the background, or an open tab to close it.
- **Browsing** — Press ⌘L for the address bar, ⌘T for a tab, ⌘W to close it, ⇧⌘T to reopen it and ⌃⌘N for a folder. Click the sidebar button beside the Mac window controls to minimize or expand the panel. The native Chromium tab strip is used when collapsed, in private windows and when the custom sidebar cannot attach.
- **Extensions** — Use Web Store on the start page or the sidebar’s puzzle button to manage extensions. The Browsy extension provides the start page, local settings, imports and an extra tracker list. Keep it enabled. Third-party extensions can replace the start page or need Chrome-specific services.
- **Settings** — Press ⌘, to control the extra tracker list. Click the site controls to the left of an address to manage protection for one site. Google is the initial regular and private search provider.
- **Calls and screen sharing** — Open **Browsy → Camera, Mic & Screen Sharing…** to review Mac access. After you allow a camera or microphone, the panel shows how many inputs macOS detects. **Site Settings…** opens device selection and permissions for individual sites. Start sharing from the website. Choose a tab in Browsy or use the Mac picker for a window or screen. The permissions panel doesn’t ask for global screen recording access. [Check your setup](docs/testing.md#camera-microphone-and-screen-sharing).
- **Passkeys** — Open **Help → Passkeys…** to check this copy’s access to Apple Passwords. Local ad hoc builds can’t use Apple Passwords directly. If the site offers another device, turn on Bluetooth on your Mac and iPhone, then [scan the QR code with the iPhone that has your passkey](https://support.apple.com/guide/iphone/iphf538ea8d0/ios). [How Apple access works](docs/build.md#apple-passkeys)
- **Notifications** — Browsy blocks site notifications and requests to send them by default. Open **Settings → Site notifications** to let sites ask or to allow individual sites.

## Move from Arc or Chrome

On your first launch, Browsy looks for Arc’s current sidebar, dated backups and Chrome bookmark files on this Mac. If it finds either, you’ll see **Welcome to Browsy**.

1. Choose **Review…** next to Arc or Chrome. If you have several Chrome profiles, pick one first.
2. Check the destination, counts, titles and skipped links. Choose **Import** to save the reviewed pages. Your original files stay untouched.
3. Choose **Show in Sidebar** to find the new folder, or **Import More…** to add another profile. Pages load only when you open them.

[See the import screens and recover a dated backup](docs/migration.md). You can **Skip for Now**. To start again, press **⌃⌘I** or choose **Browsy → Import Browser Data…**. This also works after an upgrade or if you opened a link on first launch. The Arc and Chrome commands in **File** open the same review for just that browser.

**From Arc** keeps same-named spaces and sibling folders separate with numbered labels. **From Chrome** holds the default profile and Chrome HTML exports selected with **Choose File…**. Other profiles get their own folder, such as **From Chrome · Profile 2**. **Use HTML…** keeps that destination even if a local file fails to open or you cancel and retry the export picker. Repeating the same import skips links already in the same folder. Browsy leaves older, combined imports where they were, so you might see a second copy the first time you separate them.

| Data | Steps |
| --- | --- |
| Arc spaces, favorites, folders and tabs | Review the current sidebar. To leave out separate bookmark files from Arc profiles, turn off **Include bookmarks from all profiles**. |
| An earlier Arc sidebar | Open **Current sidebar** and choose a date. If only backups remain, the most recent appears first. Browsy checks the selected file again before previewing it. |
| Arc profile bookmarks | If any profile is encrypted or unavailable, Browsy offers the sidebar alone. To add a bookmarks HTML file separately, use **Choose File… → Arc sidebar, Markdown or HTML…**. The pages go in **From Arc › Bookmarks**. |
| An Arc export or a backup stored elsewhere | Use **Choose File… → Arc sidebar, Markdown or HTML…** and select a dated `StorableSidebar.*.json` from `~/Library/Application Support/Arc`, an Arc Markdown export or a bookmarks HTML file. Browsy reads only the selected file. |
| Chrome bookmarks | Profiles appear by folder name. To identify yours, look at the end of **Profile Path** in `chrome://version`. Browsy checks local and account bookmarks on this Mac. If bookmarks are encrypted or the preview fails, choose **Use HTML…** with [Chrome’s bookmarks export](https://support.google.com/chrome/answer/96816?hl=en). You can also use **Choose File…** if a browser is missing. |
| Open Chrome tabs | Before you review the profile, [press ⇧⌘D in each Chrome window](https://support.google.com/chrome/answer/157179?co=GENIE.Platform%3DDesktop&hl=en) to save its tabs in a bookmark folder. If the profile is missing, click the refresh arrow in Browsy to check again. |
| Chrome history | After importing bookmarks, choose **Browsing history → Choose…**. If your profile appears, select it and check only **Browsing history**. You can also open the history importer from the Chrome guide. |
| Passwords | Choose **Passwords & Cookies…** or **See How**. Use a previously saved Arc password CSV or export one from `chrome://password-manager/settings` or [Apple Passwords](https://support.apple.com/guide/passwords/mchl35b12625/mac). In Browsy choose **Open password manager → Import passwords → Select file**. Select a saved account on the matching sign-in page to fill the form. This is a one-time copy. There’s no built-in iCloud password sync. |
| Cookies | Choose your own JSON or Netscape cookies.txt file on the same import page. Filter by domain and select the sites to import. Matching cookies are replaced. Some sites require a fresh sign-in. |

**Didn’t export before Arc shut down?** Keep Arc’s local files on your Mac until you’ve checked the import. Browsy can read a local sidebar or dated backup without launching Arc. If you still have Arc, [its signed-out screen can export a list of links](https://resources.arc.net/hc/en-us/articles/44413577819159-Arc-Sunset-Frequently-Asked-Questions). Keep password and cookie exports private and delete them after verifying the transfer.

Browsy saves HTTP and HTTPS links, merges duplicates in the same folder and leaves out unsupported addresses, empty folders and archived items. Local bookmarks for History or New Tab become shortcuts to those controls. Only the separate history importer copies Chrome visits. The limits are 16 MiB for a sidebar or JSON backup, 16 MiB total for local bookmarks, 4 MiB for HTML or Markdown, and 8 MiB for cookies. Arc history, passkeys, verification codes, cards, live tab state and installed extensions don’t transfer.

## Development and agents

Open Developer Tools with ⌥⌘I or the console with ⌥⌘J. For a separate automated session run

```sh
./browsy debug http://localhost:3000
```

Agent sessions run in the background and leave your keyboard focus alone. The first line on stdout is JSON containing `cdpURL`, `webSocketDebuggerUrl` and `pid`. Use the URL with a Chrome DevTools Protocol client or Playwright. Press Ctrl-C to stop the session. To watch the agent in a temporary window, add `--show --devtools`. See [the agent guide](docs/agents.md) for automation and unpacked extensions.

**Use only test accounts in debug windows.** A debug session uses a temporary profile, a loopback listener and Chromium’s test key store. Other local software with the endpoint can control that browser. Normal launches have no Browsy debugging listener.

## Verify and update

| Command | What it does |
| --- | --- |
| `make build` | Assemble and locally sign the desktop app in `dist` and the non-activating agent helper in `.build`. |
| `make test` | Run Rust and JavaScript unit tests. |
| `make e2e` | Exercise the browser, agent CLI, native sidebar, imports, tracker blocking, extensions and restart in temporary profiles. |
| `make verify` | Run the unit, end-to-end, signature and installation tests sequentially. |
| `make verify-clean` | Rebuild committed source and run the local suite with empty Cargo and engine caches. |
| `make live` | Test signed-out sites, the Rust Playground editor, native shortcuts, a Google extension sample and Playwright. Human checks are skipped. |
| `make check-installed` | Open a local rendering check in the installed browser’s regular profile. |
| `make bench` | Measure startup, page paint, tab clicks, scrolling, memory, idle CPU and restore using at most three tabs. [M1 Max measurements](docs/performance.md). |
| `make compare` | Run the same four local sites in Browsy and Chrome, with optional ArcCore. [Method and options](docs/comparison.md). |
| `make compare-compile` | Compare throughput, CPU and memory during 180 TypeScript edits in a worker. |
| `make compare-engines` | Compare the Arc and Dia engines with Browsy and Chrome on the same TypeScript task. [Required versions and paths](docs/comparison.md#arc-and-dia-engines). |
| `make compare-speedometer` | Measure responsiveness, CPU and memory across the 20 default Speedometer 3.1 suites. |
| `make compare-sites` | Compare fresh signed-out loads from Rust, React, GitHub and MDN. |
| `make compare-project` | Keep those five sites open together, wait a minute and make 144 verified code edits. |
| `make check-update` | Check the engine pin against GitHub’s latest stable release. |
| `make update` | Download a newer engine when available, verify it, run the full suite and install the new build. |

**For source builds**, run `make check-update` regularly and `make update` when a newer engine is available. Use `git pull --ff-only` and `make install` for Browsy source changes. The default build is ad-hoc signed and has no Developer ID notarization.

See [the testing guide](docs/testing.md) for interactive import tests, live checks and coverage limits. See [the build guide](docs/build.md) for signing, packaging, storage and recovery.

## License

Browsy’s source code is available under the [MIT license](LICENSE). The browser engine, third-party libraries and site icons have their own licenses and terms. See [source and notices](NOTICE.md).
