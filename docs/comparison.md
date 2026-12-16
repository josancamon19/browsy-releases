# Comparing Browsy with Chrome and ArcCore

[Review the M1 Max results](comparison-results.md) for all 160 trials with two versions of Chrome and ArcCore. See the [desktop results](#foreground-comparison-with-safari) for the Mac download, Chrome and Safari.

## Run on an Apple silicon Mac

Close heavy applications if convenient. The test only starts one browser at a time, uses a fresh temporary home and profile for each trial, and leaves everyday windows alone. Allow about a minute per browser per round for the default run and about 5 minutes 20 seconds for the restart example below. All configurations use offscreen windows, an ephemeral loopback debugging port with no client attached, and GPU rendering. The harness checks the Google app signature and stops on elevated memory pressure.

```sh
make compare
BROWSY_COMPARE_ARC=1 BROWSY_COMPARE_CHROME=stable BROWSY_COMPARE_WARM=1 BROWSY_COMPARE_IDLE_SECONDS=120 make compare
```

- The default pair uses the current Browsy source and `/Applications/Google Chrome.app`.
- `BROWSY_COMPARE_CHROME=stable` adds the latest signed Google Chrome stable download in a temporary directory. It does not install an update. Pass a path to a signed Chrome app instead to repeat tests on a specific version.
- `BROWSY_COMPARE_ARC=1` adds the installed Arc app’s signed **ArcCore engine** in a separate, background-only test host. The host loads the same pages into native web views and changes which view is visible. It has no Arc account, sidebar, sync or Swift desktop interface. This measures the engine only. It cannot establish resource use for the full Arc application.
- `BROWSY_COMPARE_WARM=1` waits 150 seconds after serving one setup page on a new profile, exits, and measures the next launch of the same profile. The wait gives first-run component updates time to finish. Updates can still run later. The harness monitors memory pressure during preparation and excludes that launch from the CPU and memory results. Browsy restores the previous tab. All browsers take the same redirect on the second launch. Both fresh and restarted trials allow 20 seconds after the first measured page is ready before starting work. Neither mode clears the operating system’s file cache.
- `BROWSY_COMPARE_IDLE_SECONDS=120` keeps all four tabs open for two minutes after the actions, so late memory reclamation and background CPU appear in the samples. The default is 15 seconds.
- `BROWSY_COMPARE_ROUNDS` controls the number of rounds. Four is the default with two or four browsers, six with three. Use full multiples for balanced ordering. A single round is useful for checking the setup.

Results go in `.build/comparisons/run.*`. Each folder includes the revision, machine and browser versions, per-trial measurements and medians. Do not mix fresh and restarted profiles in one median.

For the four-tab test, open `memory.svg` in the results folder. The chart starts at the first action in each trial and ends at the shortest shared duration. Every half second it takes the closest footprint sample from each run and plots the median for that browser. Longer tests use wider intervals to keep the chart readable. Shading begins when every run has reached the idle interval.

## What runs

Four local sites serve the same JavaScript, styles, fonts and generated data. The first run fetches pinned npm archives, checks their SHA-512 hashes and extracts the specific assets. The test never opens an inbox or submits a login. The engines can still use the network for their own initialization.

| Page | Operation |
| --- | --- |
| Inbox | Filter 480 messages and select 48 results |
| FullCalendar | Navigate and switch views 24 times across 365 events |
| Chat | Render 96 Markdown updates after 80 existing messages |
| CodeMirror | Edit and scroll 144 times in 1,600 lines of JavaScript |

The pages validate the output of every action. A trial rejects wrong hashes, a missing first contentful paint, a viewport other than 1,195 × 859 CSS pixels at 1×, an unsuccessful WebGL 2 hardware check or incorrect tab visibility. The first three tabs remain open in the background when the last tab is active. The local test builds allow the fixture to open its next tab without a click. The ordinary Browsy app and agent keep their popup policy.

A restored window may still be resizing at first paint. The runner records that paint and the initial size (`firstViewport`), then allows up to a second for the page to hold the required dimensions for two animation frames. It saves the settled size (`viewport`) before work begins. Each page checks its size before and during work and again after idle.

After the idle measurement, all four original documents have to respond. One timer per tab runs this check without polling during idle. The three hidden pages verify their full text, including a separate check for the inbox search and selected row. The editor checks all 144 unsaved edits, makes 144 more edits on different lines, then verifies all 288. A missing or discarded page, an unexpected change in visibility, or a check that starts during the idle measurement invalidates the run.

After the last sample, Browsy checks that its native sidebar is attached and showing four live rows in the expected order. The tab IDs, URLs, titles and current editor selection must match the browser. No refresh is requested for this check.

## How to read the numbers

- **Setup CPU** includes launch, the first page and 20 seconds for background initialization. **Work CPU** counts user and kernel CPU seconds from the first action through completion of all four tasks. Work includes opening three new tabs. Less CPU time for equivalent output and comparable elapsed time means less processor work.
- **Work memory** is the median of samples collected during the actions. **Peak** is the largest observed value. **Idle memory** is the median over the requested interval (15 seconds by default) starting 1.5 seconds after the last action. **Idle CPU** is the percentage of one logical core over that interval. The summary takes the median of the individual trial values for each browser.
- **Resumed CPU** covers just the second pass in the same editor with all four tabs loaded. **CPU through resumed edits** (`finishedCpuMs`) runs from launch through the last edit, including the pause and retention checks. The memory chart and the local `totalCpuMs` measurement both end before those checks.
- **p95 delay** measures from a scheduled action to completion of its synchronous page update. It includes waiting for the next animation frame. It cannot measure physical display latency.
- The sampler reads macOS physical footprint for the launched process and its live descendants about every 400 ms and at phase changes. It adds cumulative CPU for exited children reaped by a parent. It excludes the test server, sampler, unrelated browser sessions, independent system services and processes that detach from the tree. Short peaks between samples can be missed.
- Setup checks memory pressure once a second until the workload sampler takes over. The process breakdown groups GPU and utility processes together because they can share an executable. Exited children contribute only to the whole-tree CPU total.

Expect variation from other work, component updates, thermal state and the page mix. A tied or mixed result on these tasks is insufficient evidence for a general performance advantage. For tab selection, folder scrolling and resize timings, see [Browsy’s native measurements](performance.md).

## Public websites

`make compare-sites` opens public coding pages, one at a time. It uses a fresh signed-out profile and the same browser selection and round options. It does not submit forms, use existing cookies or visit anyone’s account. The sites are [Rust’s Vec documentation](https://doc.rust-lang.org/1.86.0/std/vec/struct.Vec.html), [React Learn](https://react.dev/learn), [a pinned Rust source file on GitHub](https://github.com/rust-lang/rust/blob/1.86.0/library/std/src/lib.rs), [Rust Playground](https://play.rust-lang.org/) and [MDN’s Array.map reference](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map).

The browser waits on a local page for 20 seconds, navigates to the public URL and records the next ten seconds of CPU and memory. All engines run startup tracing for this test. The runner verifies the exact address, HTTP 200 response, HTML size, first contentful paint (FCP) and a largest contentful paint candidate for that navigation. Rust Playground also requires two distinct application scripts to download successfully. A document size change above 1% between trials stops the comparison. The temporary trace is deleted with its profile. Only timings, counts and sizes appear in saved results.

Network latency, changing subresources and tracing overhead affect this test. The page checks cannot establish that all subresources are identical. Compare each site separately. These are page loads, with no typing or signed-in interactions.

### Coding with reference tabs open

`make compare-project` opens the same five public pages in order, in separate foreground tabs ten seconds apart. The sixth working tab holds the local CodeMirror editor. A small loopback controller tab stays open throughout the trial. Allow about 2 minutes 40 seconds per browser per round.

All browsers use the same staging pages, dimensions and ten-second navigation intervals. The test builds let the controller open a tab without a click. ArcCore's host opens each tab on the same signal. Checks cover the HTTP response, scripts where applicable, paint and size of **each** document. The final sample has to contain the original renderer of every public page. This catches a terminated renderer but cannot guarantee a shared renderer kept every document unchanged. Process IDs and raw traces stay out of saved results.

- **Load CPU** and **Peak memory on load** cover opening the first site through the editor’s first paint and ready signal. The 80-second startup trace covers this phase.
- **Settling CPU** covers the next 20 seconds. Tracing finishes during this pause, and loaded pages can continue processing background work.
- **Idle memory and CPU** cover the following 60 seconds.
- **Edit CPU, memory and delay** cover 144 edits and scrolls in CodeMirror. The editor must still be visible at the same size and its output must match the reference digest.
- **CPU after startup** (`wholeCpuMs`) includes all four phases. It excludes initial browser startup and the first 20 seconds on the controller page.

The runner rejects sample gaps above two seconds and checks the elapsed time of fixed phases. All results use the same round ordering and process-tree accounting as the four-tab test.

## Sustained TypeScript work

`make compare-compile` loads TypeScript 5.9.3 in one web worker. The first four calls warm the compiler. Each of the next 180 calls transpiles a generated module with 260 generic functions, emits JavaScript and creates a source map. Every group of 36 edits must match the reference SHA-256 digest. The page updates its counter every six edits, for exactly 30 updates at every refresh rate. A separate animation callback records frame intervals without changing the page. This measures transpilation and emission with `transpileModule`. It excludes project-wide type checking.

Compare elapsed time and CPU together. A configuration that uses fewer CPU seconds while taking much longer to finish can still make an editor feel slower. The test also records whole-tree footprint every 250 ms, median time per transpilation and the 95th percentile interval between animation frames in the page. Each trial starts fresh, uses the same 20-second settling period and runs without startup tracing.

### Arc and Dia engines

`make compare-engines` uses the same 180 TypeScript edits in four separate background sessions per round. It compares Browsy and one Chrome build with the rendering frameworks from Arc and Dia. [Both apps use accounts during setup](https://resources.arc.net/hc/en-us/articles/44413577819159-Arc-Sunset-Frequently-Asked-Questions). This test never opens their desktop apps. It excludes their account services, sidebars, extensions and other interface costs. The results cannot tell you the memory or speed of either full browser.

The test requires Arc 1.177.0 in `/Applications` and a path to Dia 1.62.0. You can use the copy on its mounted Mac disk image. Both contain a signed ArcCore 159.0.8154.59 framework. The signatures differ. The test checks the developer, app and framework identities, including the complete arm64 CodeDirectory hash. It stops if a build changes. If Arc has a custom Finder icon, the test checks the installed app’s signature and strictly verifies a copy of its complete `Contents` folder in an empty wrapper. The test leaves the installed icon and app untouched. [The two code hashes](../tests/compare/browsers.mjs) identify the builds needed to reproduce this test.

```sh
BROWSY_COMPARE_DIA="/Applications/Dia.app" \
BROWSY_COMPARE_CHROME=stable make compare-engines
```

Omit `BROWSY_COMPARE_CHROME` to use installed Chrome, or pass an absolute path to a signed copy. The command runs eight rounds by default. Each configuration occupies each starting position twice. Both frameworks run in copies of the same background test host, which checks the loaded engine’s path before starting. Each trial has a temporary home and an empty profile. The only workload page is on the local machine.

Use the path printed after `Output in` with the [offline report tools](#recheck-the-results-offline) and `--subset`. Keep these 32 trials separate from the 160-trial report, which includes two Chrome builds.

### Foreground comparison with Safari

In December 2026 we measured the [published Browsy 0.1.9 app](https://github.com/josancamon19/browsy-releases/releases/tag/v0.1.9), Chrome 159.0.8154.108 and Safari 27.2 in six fresh macOS 15.8.3 sessions on Apple silicon. Each app completed the same 180 TypeScript edits. The table shows the median of six trials per app. [All 18 trials](comparison-release.json) include the individual samples.

| App | Physical memory | CPU time | Elapsed |
| --- | ---: | ---: | ---: |
| Browsy 0.1.9 | 398.9 MiB | 9.44 s | 6.23 s |
| Chrome 159 | 507.4 MiB | 10.61 s | 7.01 s |
| Safari 27.2 | 315.7 MiB | 11.43 s | 7.98 s |

Browsy used less memory than Chrome in all six matched sessions. The median difference was 19%. The gap existed before the timed edits. Median memory at the first reading was 262.8 MiB for Browsy, 392.0 MiB for Chrome and 293.3 MiB for Safari. The whole app counts, including its normal startup pages and helpers.

Browsy finished sooner than Chrome in four of six sessions and used less CPU time in four. The median paired differences were 4% less elapsed time and 9% less CPU time. Timing varied considerably. For example, Browsy took 5.00 to 10.03 seconds across the six sessions.

Safari had the smallest memory footprint in every session. Relative to Safari, Browsy used 29% more memory, took 9% less CPU time and finished 18% sooner. The CPU and elapsed times were lower for Browsy in all six sessions.

The [desktop comparison](https://github.com/josancamon19/browsy-releases/actions/runs/49793514865) used the first complete session in each of the six browser orders. The [benchmark source](https://github.com/josancamon19/browsy-releases/tree/9f82d0655905805af6305824cd78039fdcd178b5) pins the published disk image by SHA-256. We discarded two incomplete sessions and repeated each affected order on a fresh Mac. In one session a resource reading took at least 120 ms. The sampler could not confirm the executable path in another session.

<details>
<summary>Review the rejected sessions by browser order</summary>

| Order | Rejected attempts |
| ---: | --- |
| 3 | [1 · Browsy identity, reading 3](https://github.com/josancamon19/browsy-releases/actions/runs/49793514865/job/153406908489) |
| 5 | [1 · 120 ms limit](https://github.com/josancamon19/browsy-releases/actions/runs/49793514865/job/153406908291) |

</details>

We calculated the percentage change relative to the other browser in the same session, then took the median of those six changes. The per-app medians in the table can come from different sessions. These results describe this workload and these builds. They do not measure battery life or general browsing speed.

Run [Desktop browser comparison](../.github/workflows/desktop-benchmark.yml) manually with the `typescript` option to test the released app in six fresh GitHub-hosted macOS sessions on Apple silicon. Each session runs one of the six possible orders of Browsy, Google Chrome stable and Safari. No browser restores tabs from an earlier round. Pair results within a round when comparing apps. The sessions have the same processor count, memory size and system version. Host load and CPU speed can still differ.

The job verifies the Browsy disk image against a pinned SHA-256 digest and the Chrome app against Google's signing identity. It uses the installed Safari. Chrome skips its welcome screen and default browser check. Only one browser runs at a time. The app opens its normal window, waits three seconds and receives a loopback URL through Launch Services. No debugger connects. After 20 seconds and four warm-up edits the worker runs the same 180 measured edits and 30 progress updates as the local test. The visible progress box measures 128 × 32 CSS pixels. Each app keeps its own default window size and startup tabs, which can affect memory. The data records the page width, height and pixel ratio. The job rejects a hidden page, an interrupted or resized window or a browser change.

The [hosted sampler](../tests/compare/desktop-meter.c) counts processes that macOS groups with the app. This includes Safari’s WebKit services even when their parent is launchd, and Chrome’s updater when assigned to Chrome. The sampler itself runs outside the group. Each reading must account for every live process counted by the kernel, including the app, renderers and helpers. Unreadable members and elevated memory pressure invalidate the measurement.

- **CPU time** measures the change in the [application CPU counter](https://github.com/apple-oss-distributions/xnu/blob/xnu-11215.81.4/osfmk/kern/coalition.c#L730-L834), including work by helpers that exit during the test. The sampler converts [Mach ticks](https://github.com/apple-oss-distributions/xnu/blob/xnu-11215.81.4/osfmk/mach/coalition.h#L102-L106) to milliseconds. Several cores can work in parallel.
- **Memory** sums the physical footprint of all live members at the start, at the end and every 400 ms. Each trial reports the median and largest observed reading. Shorter spikes can fall between samples.
- **Elapsed time** comes from the visible page. The resource interval also covers the loopback messages that start and end the work. It must agree with the page clock within 180 ms.

Keep these results separate from the offscreen measurements. Both the timer and resource meter exclude startup and warm-up. The [0.1.8](comparison-018.json), [0.1.7](comparison-017.json), [0.1.6](comparison-016.json), [0.1.5](comparison-015.json) and [0.1.4 results](comparison-014.json) use the same six-session design. The [earlier foreground test](comparison-desktop.json) measured elapsed time for Browsy 0.1.2 on a single hosted Mac.

The sampler rejects a reading that takes 120 ms or more. A rejected session contributes no results, including readings from browsers that completed their work earlier in that session. To retry, choose **Re-run failed jobs**. This repeats the complete three-browser order in a fresh session.

For new comparisons, the runner checks the app’s executable and bundle path through AppKit at launch and at the workload boundaries. A confirmed change in process identity or a different app in the same resource group stops the trial immediately.

Download the `desktop-report` artifact for all six rounds. To repeat verification, put the individual `round-N.json` files together and run `node scripts/desktop-report.mjs FOLDER`. The verifier rejects partial runs, a changed disk image, mixed browser or macOS versions, mismatched core counts or memory sizes and inconsistent counters. The report contains only timings, numeric snapshots, compiler digests and test settings.

### Four tabs in the desktop apps

We repeated the [four-tab task](comparison-tabs.json) with the published 0.1.9 download in six more Apple silicon sessions with macOS 15.8.3, Chrome 159.0.8154.108 and Safari 27.2. All 18 trials preserved the four pages through the 30-second pause and completed 144 more edits. The table shows per-browser medians. Idle CPU measures the share of one core during the pause. Total CPU includes the initial work, pause and resumed editing.

| App | Active memory | Idle memory | Idle CPU | Resumed memory | Total CPU time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Browsy 0.1.9 | 392.8 MiB | 347.3 MiB | 2.95% | 384.2 MiB | 10.16 s |
| Chrome 159 | 480.7 MiB | 510.2 MiB | 6.33% | 414.1 MiB | 12.12 s |
| Safari 27.2 | 296.1 MiB | 368.8 MiB | 0.67% | 389.8 MiB | 14.88 s |

Browsy used less memory than Chrome during the pause in all six sessions and less CPU time for the full task in five. The median paired differences were **32% less memory during the pause and 16% less total CPU time**. We compared the apps within each session, then took the median of the six percentage changes.

During the first 312 actions, Browsy used 18% less memory and 4% more CPU time than Chrome. These actions took 3% longer. Browsy used less CPU time in only two of those six active phases. It used 56% less CPU time during the pause and 32% less when editing resumed.

At 30 seconds, median memory was 346.7 MiB for Browsy, 367.2 MiB for Chrome and 363.9 MiB for Safari. The paired gap with Chrome narrowed to 5%. This last reading captures one moment in each session. The 32% result uses the median of all readings during the pause.

Compared with Safari, Browsy used 5% less memory during the pause and 33% less total CPU time. Safari used the least CPU during the pause in every round. During the initial actions Browsy used 33% more memory than Safari.

The [desktop comparison](https://github.com/josancamon19/browsy-releases/actions/runs/49793538422) used the first complete session in each of the six browser orders. We ran the [same sampler](https://github.com/josancamon19/browsy-releases/tree/9f82d0655905805af6305824cd78039fdcd178b5) as in the TypeScript test. We discarded six incomplete sessions and repeated each affected order on a fresh Mac. At least one reading took 120 ms or more in each rejected session.

<details>
<summary>Review the rejected sessions by browser order</summary>

| Order | Rejected attempts |
| ---: | --- |
| 1 | [1 · 120 ms limit](https://github.com/josancamon19/browsy-releases/actions/runs/49793538422/job/153406991742) |
| 2 | [1 · 120 ms limit](https://github.com/josancamon19/browsy-releases/actions/runs/49793538422/job/153406991148) |
| 5 | [1 · 120 ms limit](https://github.com/josancamon19/browsy-releases/actions/runs/49793538422/job/153406991728) |
| 6 | [1 · 120 ms limit](https://github.com/josancamon19/browsy-releases/actions/runs/49793538422/job/153406991738), [2 · 120 ms limit](https://github.com/josancamon19/browsy-releases/actions/runs/49793538422/job/153423623099), [3 · 120 ms limit](https://github.com/josancamon19/browsy-releases/actions/runs/49793538422/job/153435386453) |

</details>

The [0.1.8](comparison-018-tabs.json), [0.1.7](comparison-017-tabs.json), [0.1.6](comparison-016-tabs.json) and [0.1.5](comparison-015-tabs.json) results use the same four-tab task.

Select `tabs` in the same workflow. It tests the installed Browsy release, Chrome and Safari on separate fresh sessions from the TypeScript comparison. Leave **Check one round** off for results. Enabling that option runs the first order for diagnostics only, without producing a report.

The four pages use the same deterministic mail, FullCalendar, Markdown and CodeMirror actions as the local benchmark. They run on four loopback ports with a separate origin per tab. These are generated examples, without personal accounts or live Gmail, Calendar or chat traffic. Each browser keeps its default window size, preferences and any startup tabs. Each task runs in a 680 × 500 CSS pixel frame at 1× scale. The test verifies that the entire frame fits and records the surrounding window’s viewport separately. Launch Services opens one URL at a time. The harness checks that the next page rendered, that the previous one became hidden and that the editor kept its dimensions through the pause.

The meter starts after the inbox has loaded and settled for 20 seconds. It takes a reading every 400 ms. Adjacent phases share a boundary reading, so closing a phase cannot omit or double-count CPU time.

| Phase | What the clock includes |
| --- | --- |
| Active | 312 actions across the inbox, calendar, conversation and code editor, including opening the next three tabs |
| Idle | 30 seconds with the editor visible, all four tabs loaded and no scripted interactions |
| Resumed | Checking that the four documents kept their state, then performing another 144 edits in the original editor |

The local server holds one completed-task response per page until the pause ends. This lets the pages wait without polling and can affect the browser’s background tab policy. The editor must see all its previous unsaved edits before it continues. A repeated document request, changed visibility, missing page or wrong output invalidates the trial. The runner checks each action sequence against the same reference hashes as the offscreen test.

For each browser, total CPU time is the sum of the three phases within a trial. The idle CPU share divides the change in the CPU counter by the time between the first and last pause readings. The memory figure uses the median of the pause readings. We report the median of each quantity over all six trials and the median percentage change within sessions.

To verify the recorded evidence, put the six `round-N.json` files in one directory and run `node scripts/desktop-tabs-report.mjs FOLDER`. The complete artifact is `comparison-tabs.json`. Each round records the elapsed time, total CPU time, memory samples and page dimensions. No browser profiles, account data or raw URLs are included.

## Application responsiveness

`make compare-speedometer` runs the [Speedometer 3.1 release](https://github.com/WebKit/Speedometer/tree/1386415be8fef2f6b6bbdbe1828872471c5d802a) on a local server. The first run downloads a 12 MiB archive and verifies its SHA-256 checksum. A small script on the entry page clicks Start after the same 20-second settling period and reads the summary when the run finishes. The work on the page uses Speedometer’s original app code, tests and timing functions.

Each trial uses a new profile, the default 20 suites and ten iterations. The harness checks all 580 steps and recalculates each iteration’s score from the suite timings. It samples process-tree memory and CPU from Start to the summary, including test setup between iterations. The reported CodeMirror time is the median for Speedometer’s editor suite, separate from the four-tab test.

Higher scores mean better responsiveness. Lower CPU seconds and MiB mean less resource use. Compare scores within this setup. Offscreen rendering, a low process priority and the sampler can affect the result compared with an interactive [BrowserBench run](https://browserbench.org/Speedometer3.1/).

## Recheck the results offline

Use the run directory printed by `make compare`. This example works with just the installed Chrome.

```sh
node scripts/comparison-report.mjs --subset --output .build/report .build/comparisons/run.EXAMPLE
node scripts/comparison-view.mjs .build/report/comparison-trials.json .build/report/comparison.html
```

Open `comparison.html` locally to compare memory, CPU, timing and scores. Change the workload and metric or choose **Show rounds** to see the individual values. The viewer embeds the results in one offline file. It selects the newer Chrome version for the initial comparison. The Browsy version next to the graph is its Chromium framework version.

For the full comparison, omit `--subset` and pass the six run directories in a single command. Use one checkout, the same four browser versions and four rounds for every test. Run fresh tabs with a 15-second idle, restarted tabs with 120 seconds, public sites, the open project, TypeScript and Speedometer. Use a new output folder.

The script checks the browser order, workloads, phase boundaries and resource counters, recomputes the medians, and compares each four-tab chart with the original samples. It writes a compact `comparison-trials.json` with one row per trial and a `comparison-memory.svg` for the long restart test. Local file paths and raw samples stay in the run directories. Evidence checked only during the live test, such as renderers staying open and individual Speedometer iterations, cannot be reconstructed from the summary.

Four-tab configurations and trials save the requested durations in milliseconds as `preparationMs` and `settle`. Restart trials also record the actual wait after serving the setup page in `preparation.elapsedMs` and the total time since that launch in `preparation.ms`. The report gives the requested durations as `preparationSeconds` and `settleSeconds`. It prints and saves `initialViewportMismatches`, the number of pages across all browsers and rounds that initially differed from the target size. A mismatched or missing settled size fails verification.

Older runs without a recorded settled size require an exact match at the initial check. Use `--subset` to recheck an older restart run with the original 20-second preparation. The report labels that duration separately.
