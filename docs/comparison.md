# Comparing Browsy with Chrome, Safari and the Arc and Dia engines

[Compare desktop memory and CPU](https://browsy.web.app/performance.html) for the published download or [explore the Arc and Dia engine trials](https://browsy.web.app/trials/engines/). For setup and limitations, see [180 TypeScript edits](#foreground-comparison-with-safari), [four tabs on the desktop](#four-tabs-in-the-desktop-apps) and [a local code page](#first-content-on-a-local-code-page).

The [M1 Max results](comparison-results.md) cover 160 trials of Browsy 0.1.10, two Chrome builds and ArcCore. [Explore those charts](https://browsy.web.app/trials/) or [read the 0.1.2 measurements](history/0.1.2/comparison-results.md).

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

The browser waits on a local page for 20 seconds. The controller starts measuring CPU and memory just before it sends the destination URL to the page. It samples the process tree about every 250 ms for ten seconds. Paint timings start at navigation. All engines run startup tracing for this test. The runner verifies the exact address, HTTP 200 response, HTML size, first contentful paint (FCP) and a largest contentful paint candidate for that navigation. Rust Playground also requires two distinct application scripts to download successfully. For each site, a difference greater than 1% from the first document size in that series stops the comparison. This check does not compare HTML across separate series. The temporary trace is deleted with its profile. Only timings, counts and sizes appear in saved results.

With four browsers and four rounds, each browser runs in every position once per site. The first browser to visit each new site also rotates. For example, with Browsy, installed Chrome, a second Chrome and ArcCore, the first visitors to the five sites are Browsy, installed Chrome, the second Chrome, ArcCore and Browsy. With three browsers, use six rounds to include the reverse orders as well.

The [original 0.1.10 results](comparison-results.md) used the same order at the start of every site, so Browsy always made the first visit. A fresh profile does not isolate system or network caches. We kept all four readings per browser and site, including first visits. New runs record `siteOrder` as `rotating` in the configuration and exported site test. The report checks trial order against that setting. Older files omit it. See the [80 repeat visits](comparison-results.md#rotating-the-first-visit) for a comparison with the later Chrome build.

Network latency, changing subresources and tracing overhead affect this test. The page checks cannot establish that all subresources are identical. Compare each site separately. These are page loads, with no typing or signed-in interactions.

### Five reference pages and web apps in 0.1.13

[Explore the 112 trials](https://browsy.web.app/trials/coding/) or [inspect the measurements](comparison-coding.json). Three separate GitHub-hosted Apple silicon Macs ran the same [0.1.13 source](https://github.com/josancamon19/browsy-releases/tree/v0.1.13) with matching versions on macOS 15.8.3. The runners identified the chip as Apple M1 (Virtual).

We tested the Browsy background helper with its native sidebar, the signed Chrome 159.0.8154.108 download, the runner’s Chrome 158.0.8127.108 and the signed Chromium 159.0.8154.59 framework from Arc 1.177.0. ArcCore runs without Arc’s interface and account services. All four ran signed out, offscreen, one at a time. We used the stable download as the Chrome reference throughout and included both Chrome builds in the charts.

Each workload ran four times per configuration. Every configuration took each position once. The tables use the median of four readings. For percentages, we divided the difference between medians by the reference median. The desktop tests below calculate within-session differences instead.

#### Editing with the five sites open

The [project run](https://github.com/josancamon19/browsy-releases/actions/runs/49955961345) loaded all five reference pages, paused for a minute and completed 144 edits and scrolls in CodeMirror. A local controller tab stayed open. Total CPU time starts at the first navigation, after the initial startup wait. The raw results also separate load, settling, idle and editing costs.

| Configuration | Paused | Editing | Idle CPU, one core | Editing time | Total CPU time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Browsy 0.1.13 | 827.0 MiB | 893.5 MiB | 1.36% | 7.41 s | 18.76 s |
| Chrome 159 | 854.8 MiB | 923.2 MiB | 1.22% | 7.87 s | 20.68 s |
| Chrome 158 | 872.0 MiB | 979.0 MiB | 1.62% | 7.96 s | 17.73 s |
| Arc engine | 741.5 MiB | 821.9 MiB | 0.96% | 6.87 s | 17.48 s |

Against Chrome 159, Browsy used **3% less memory while editing and 9% less total CPU time**. Editing finished 6% sooner. Chrome 159 used less CPU during the pause. Chrome 158 used less CPU time overall than Browsy. The Arc engine used the least memory and CPU time and finished editing first.

#### Opening the five sites individually

The [page-load run](https://github.com/josancamon19/browsy-releases/actions/runs/49960952461) used a separate fresh profile for each visit. Each measurement covers ten seconds after starting navigation. We varied which browser made the first visit to each site. Network conditions and subresources can still change. The runner checks that the main document size stayed within 1% of the first visit for each site. In an earlier [incomplete run](https://github.com/josancamon19/browsy-releases/actions/runs/49952202503) GitHub stopped the job on the 80th visit. We discarded the session, extended the job limit and repeated the entire workload.

Each pair shows **Browsy / Chrome 159**. A negative percentage means Browsy used less memory, spent less CPU time or showed the first content sooner. CPU time covers the process tree during the observation window. First contentful paint (FCP) measures elapsed time from navigation. Percentages use the unrounded medians.

| Page | Memory (MiB) | CPU time (ms) | FCP (ms) |
| --- | ---: | ---: | ---: |
| [Rust Vec](https://browsy.web.app/trials/coding/#Rust%20Vec/medianMiB) | 286.4 / 356.3 (−20%) | 1907 / 1475 (+29%) | 861 / 693 (+24%) |
| [React Learn](https://browsy.web.app/trials/coding/#React%20Learn/medianMiB) | 418.1 / 483.3 (−13%) | 2322 / 2385 (−3%) | 481 / 396 (+21%) |
| [GitHub source](https://browsy.web.app/trials/coding/#GitHub%20source/medianMiB) | 359.5 / 429.2 (−16%) | 1635 / 1675 (−2%) | 494 / 370 (+34%) |
| [Rust Playground](https://browsy.web.app/trials/coding/#Rust%20Playground/medianMiB) | 247.8 / 308.9 (−20%) | 928 / 933 (−1%) | 495 / 416 (+19%) |
| [MDN Array.map](https://browsy.web.app/trials/coding/#MDN%20Array.map/medianMiB) | 298.3 / 364.9 (−18%) | 1633 / 1510 (+8%) | 494 / 430 (+15%) |

Browsy used **13% to 20% less memory** than Chrome 159 on each page. It used slightly less CPU time on React, GitHub and Rust Playground. It used 8% more CPU time on MDN and 29% more on Rust Vec. **Chrome 159 reached first contentful paint sooner on every page.** Browsy’s median time to first content was 15% to 34% longer. These results describe fresh visits under tracing. The experiment does not isolate network, rendering and browser overhead.

The medians hide substantial variation. Comparing the browsers at the same site in the same round, Browsy used less memory **20 times out of 20**, used less CPU time 6 times and painted first 9 times. On MDN, Browsy painted first in three of four rounds but had a slower median. In the first round Browsy took 1,534 ms and Chrome 159 took 332 ms. Each pair consists of separate visits, so conditions can change even within a round.

#### Web app responsiveness

In the [Speedometer 3.1 run](https://github.com/josancamon19/browsy-releases/actions/runs/49961319966), the median scores for Chrome 159 and Browsy were within 0.5% of each other. A higher score means faster responses. Browsy used **7% less CPU time and 6% more memory** than Chrome 159. Chrome 158 had the lowest median memory use. The Arc engine used the least CPU time and had the lowest score.

| Configuration | Score | Memory | Peak memory | CPU time |
| --- | ---: | ---: | ---: | ---: |
| Browsy 0.1.13 | 20.96 | 728.2 MiB | 779.0 MiB | 42.28 s |
| Chrome 159 | 21.06 | 685.2 MiB | 809.4 MiB | 45.57 s |
| Chrome 158 | 20.36 | 653.8 MiB | 725.7 MiB | 46.14 s |
| Arc engine | 19.93 | 689.1 MiB | 743.1 MiB | 40.95 s |

**Memory** is the median of each run’s median footprint. **Peak memory** is the median of the four highest readings, one per run. [See all 16 scores](https://browsy.web.app/trials/coding/#Speedometer%203.1/score) or [read the method](#application-responsiveness). Four trials per configuration are too few to establish a reliable difference between such close scores.

### Coding with reference tabs open

`make compare-project` opens the same five public pages in order, in separate foreground tabs ten seconds apart. The sixth working tab holds the local CodeMirror editor. A small loopback controller tab stays open throughout the trial. Allow about 2 minutes 40 seconds per browser per round.

All browsers use the same staging pages, dimensions and ten-second navigation intervals. The test builds let the controller open a tab without a click. ArcCore's host opens each tab on the same signal. Checks cover the HTTP response, scripts where applicable, paint and size of **each** document. The final sample has to contain the original renderer of every public page. This catches a terminated renderer but cannot guarantee a shared renderer kept every document unchanged. Process IDs and raw traces stay out of saved results.

- **Load CPU** and **Peak memory on load** cover opening the first site through the editor’s first paint and ready signal. The 80-second startup trace covers this phase.
- **Settling CPU** covers the next 20 seconds. Tracing finishes during this pause, and loaded pages can continue processing background work.
- **Idle memory and CPU** cover the following 60 seconds.
- **Edit CPU, memory and delay** cover 144 edits and scrolls in CodeMirror. The editor must still be visible at the same size and its output must match the reference digest.
- **CPU after startup** (`wholeCpuMs`) includes all four phases. It excludes initial browser startup and the first 20 seconds on the controller page.

The runner rejects sample gaps above two seconds and checks the elapsed time of fixed phases. The project test uses the same round ordering and process-tree accounting as the four-tab test.

## First content on a local code page

Browsy 0.1.13 and Chrome 159.0.8154.108 loaded the [same 1,100 lines of code](https://github.com/josancamon19/browsy-releases/blob/bc890a1a714bcc2fa92705cf7756e8757c41bc57/tests/compare/navigation-page.mjs) from a server on each Mac. We ran six pairs per setup, alternating which browser ran first. Each browser started with a fresh profile. After 20 seconds on a control page at `127.0.0.1`, it loaded the code page twice on `localhost` and once on `127.0.0.1`. All three used distinct URLs, identical 135,516-byte responses and `Cache-Control: no-store`. The test checked the rendered page’s row count, height and text digest after the first paint.

The tables show medians for each browser. CPU time and median memory cover one three-second window per visit, including work after the page loaded. Request start and first contentful paint are relative to navigation. A heading alone can trigger first contentful paint. The visits always ran in the same order, so the numbers cannot isolate the cost of switching origins.

### Matched page sizes on an M1 Max

We used the background helper and headless Chrome at 1,195 × 859 on macOS 15.7.3. We sampled memory every 250 ms. Other work continued on the Mac. We restarted the last pair after a load check stopped the run. All readings showed normal memory pressure, with no additional swap-outs.

| Visit | Browser | Memory (MiB) | CPU time (ms) | Request start (ms) | First content (ms) |
| --- | --- | ---: | ---: | ---: | ---: |
| First | Browsy | 214.1 | 231.5 | 12.2 | 60 |
| First | Chrome | 275.1 | 300.7 | 3.8 | 58 |
| Repeat | Browsy | 223.4 | 129.6 | 6.6 | 40 |
| Repeat | Chrome | 287.9 | 141.1 | 4.8 | 48 |
| Return | Browsy | 215.9 | 199.3 | 9.5 | 60 |
| Return | Chrome | 272.4 | 218.5 | 6.4 | 58 |

Browsy used less memory on all 18 paired visits and less CPU time on 14. Adding the three measured CPU intervals per session gave medians of 558 ms for Browsy and 662 ms for Chrome. Chrome reached first content sooner in four of six first visits. The medians were 2 ms apart on that visit.

### Released desktop apps on hosted Macs

The [desktop comparison](https://github.com/josancamon19/browsy-releases/actions/runs/49975074976) used the verified disk image on six fresh virtual M1 Macs with macOS 15.8.3. Each browser ran in the foreground at its default window size. Browsy had a smaller page area at 735 × 596 versus Chrome’s 980 × 550. The sampler read whole-app counters every 400 ms. One reading exceeded the 120 ms limit, so we repeated the full sixth pair on a fresh Mac.

| Visit | Browser | Memory (MiB) | CPU time (ms) | Request start (ms) | First content (ms) |
| --- | --- | ---: | ---: | ---: | ---: |
| First | Browsy | 227.1 | 832.1 | 62.1 | 532 |
| First | Chrome | 334.7 | 1145.3 | 20.7 | 690 |
| Repeat | Browsy | 235.8 | 216.3 | 7.8 | 102 |
| Repeat | Chrome | 343.8 | 468.8 | 9.4 | 188 |
| Return | Browsy | 227.1 | 345.3 | 11.8 | 138 |
| Return | Chrome | 282.8 | 502.3 | 9.5 | 150 |

Browsy used less memory on all 18 paired visits and less CPU time on 15. Its first request started later in all six pairs, with a median gap of 35 ms. The second browser tested displayed first content sooner in every first-visit pair. That order effect makes the first-paint difference inconclusive.

<details>
<summary>First visit in each pair</summary>

Each cell gives Browsy first and Chrome second. The first app column records launch order.

| Setup | Pair | First app | Memory (MiB) | CPU time (ms) | First content (ms) |
| --- | ---: | --- | ---: | ---: | ---: |
| M1 Max | 1 | Browsy | 216.1 / 270.9 | 232.3 / 241.2 | 60 / 224 |
| M1 Max | 2 | Chrome | 212.7 / 274.8 | 224.7 / 314.0 | 68 / 56 |
| M1 Max | 3 | Browsy | 213.7 / 275.8 | 237.4 / 287.8 | 76 / 60 |
| M1 Max | 4 | Chrome | 214.0 / 273.1 | 246.9 / 315.0 | 60 / 52 |
| M1 Max | 5 | Browsy | 223.6 / 276.6 | 188.7 / 313.6 | 56 / 60 |
| M1 Max | 6 | Chrome | 214.2 / 275.4 | 230.8 / 281.6 | 60 / 44 |
| Desktop | 1 | Browsy | 228.1 / 342.7 | 864.2 / 976.6 | 664 / 620 |
| Desktop | 2 | Chrome | 230.0 / 363.9 | 992.9 / 2681.1 | 632 / 1248 |
| Desktop | 3 | Browsy | 226.0 / 335.8 | 1465.4 / 1063.4 | 820 / 704 |
| Desktop | 4 | Chrome | 223.1 / 333.5 | 800.1 / 1227.2 | 432 / 836 |
| Desktop | 5 | Browsy | 227.8 / 332.1 | 317.9 / 867.4 | 164 / 128 |
| Desktop | 6 | Chrome | 226.4 / 332.7 | 669.0 / 1747.1 | 320 / 676 |

</details>

### Checking the sidebar and memory settings

In a [separate eight-pair experiment](https://github.com/josancamon19/browsy-releases/actions/runs/49976500898), temporary background builds measured sidebar refreshes with normal updates or paused them after setup. None of the recorded refreshes overlapped the wait for the first request. Normal updates occupied a median 2.6 ms before first paint on the first visit. Pausing them gave inconsistent results across launch orders. A [12-round comparison](https://github.com/josancamon19/browsy-releases/actions/runs/49970496665) restored the allocator cache and V8 memory reduction delay independently. Both changes increased the median time to first content on the first visit. Both experiments kept tracker blocking enabled.

### Repeating the local comparison

On an Apple silicon Mac with the [build tools](build.md), use a separate checkout of the [measurement code](https://github.com/josancamon19/browsy-releases/tree/ba13db58abb37a8e221f1c0137180fd513344a25). The test downloads and verifies Google’s signed stable build. Its version may have changed since the recordings. Both apps run in disposable background sessions.

```sh
git clone https://github.com/josancamon19/browsy-releases.git browsy-page-test
cd browsy-page-test
git switch --detach ba13db58abb37a8e221f1c0137180fd513344a25
make build
bash tests/compare/paint-local.sh
node tests/compare/check-paint.mjs .build/comparisons/page.*/navigation.json
```

If you run it more than once, use the exact path to `navigation.json` in the output directory printed at the start of that run.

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

[Explore the 32 engine trials](https://browsy.web.app/trials/engines/) or [download the measurements](comparison-engines.json). On December 17, 2026, we [ran eight rounds](https://github.com/josancamon19/browsy-releases/actions/runs/49952192519) on a GitHub-hosted virtual Apple M1 with macOS 15.8.3. We built Browsy from [the 0.1.13 source](https://github.com/josancamon19/browsy-releases/tree/v0.1.13). Each trial used a fresh profile, a 1,195 × 859 offscreen viewport and the same TypeScript 5.9.3 worker. Each browser ran twice in every position. The table shows medians of eight trials per browser.

| Test | Memory | CPU time | Elapsed |
| --- | ---: | ---: | ---: |
| Browsy 0.1.13 | 374.3 MiB | 7.57 s | 5.56 s |
| Chrome 159 | 432.2 MiB | 7.85 s | 5.36 s |
| Arc engine | 402.0 MiB | 7.88 s | 5.43 s |
| Dia engine | 403.7 MiB | 8.37 s | 5.75 s |

Browsy used the least memory in all eight rounds. Its median was 13% below Chrome’s, 7% below the Arc engine’s and 7% below the Dia engine’s. The Arc and Dia measurements exclude both desktop interfaces, accounts and sync.

Median CPU time was 4% lower than Chrome’s, 4% lower than the Arc engine’s and 10% lower than the Dia engine’s. Browsy used less CPU time in five, five and four rounds respectively. Elapsed time varied too. By median elapsed time, Chrome finished 203 ms sooner than Browsy and the Arc engine finished 128 ms sooner. Browsy finished 188 ms ahead of the Dia engine.

Chrome used version 159.0.8154.108. The signed frameworks from Arc 1.177.0 and Dia 1.62.0 both reported Chromium 159.0.8154.59. The [0.1.11](comparison-0111-engines.json) and [0.1.10](comparison-0110-engines.json) studies ran separately on an M1 Max. Hardware and software differ across studies, so compare the browsers within each study.

### Foreground comparison with Safari

We tested [the 0.1.13 disk image](https://github.com/josancamon19/browsy-releases/releases/tag/v0.1.13), Chrome 159.0.8154.108 and Safari 27.2 on December 17, 2026 (UTC). Each of six fresh Apple silicon sessions used macOS 15.8.3, three CPU cores and 7 GiB of memory. All three apps completed the same 180 TypeScript edits once per session. We ran one at a time, using every browser order once.

| App | Median memory | Median CPU time | Median elapsed time |
| --- | ---: | ---: | ---: |
| Browsy 0.1.13 | 408.1 MiB | 10.92 s | 7.19 s |
| Chrome 159 | 511.7 MiB | 10.49 s | 7.09 s |
| Safari 27.2 | 310.9 MiB | 11.66 s | 8.46 s |

Browsy used **20% less memory than Chrome** across the six pairs. Both median and peak memory were lower in every session. The difference was already visible at the first reading, before the timed edits. Median starting memory was 269.2 MiB for Browsy, 388.2 MiB for Chrome and 295.8 MiB for Safari. Default startup tabs count toward each app’s footprint.

Each browser used less CPU time in three of the six Browsy–Chrome pairs. The median paired difference was 0.3% more CPU time for Browsy. Each finished first in three pairs, with Browsy 1% slower by the median paired change. Times varied across runners. Browsy took between 5.74 and 9.01 seconds.

Safari used the least memory in every session. Browsy used 32% more memory than Safari, used 14% less CPU time and finished 20% sooner across the six pairs. Browsy used less CPU time and finished sooner in four sessions each.

[Review all 18 trials](comparison-release.json) and their 369 resource samples. The [benchmark run](https://github.com/josancamon19/browsy-releases/actions/runs/49954703425) used [this sampler and workload](https://github.com/josancamon19/browsy-releases/tree/7b97c0999fa2de2a725978ed06ce9d5348636fc4). In the [first attempt at order 5](https://github.com/josancamon19/browsy-releases/actions/runs/49954703425/job/153975074672), a reading reached the 120 ms limit while measuring Chrome. We discarded the entire incomplete session, reran that order on a fresh Mac and kept the first complete session for every order.

<details>
<summary>Earlier TypeScript results for Browsy 0.1.11</summary>

In December 2026 we measured the [published Browsy 0.1.11 app](https://github.com/josancamon19/browsy-releases/releases/tag/v0.1.11), Chrome 159.0.8154.108 and Safari 27.2 in six fresh macOS 15.8.3 sessions on Apple silicon. Each app completed the same 180 TypeScript edits. The table shows the median of six trials per app. [All 18 trials](comparison-0111.json) include the individual samples.

| App | Physical memory | CPU time | Elapsed |
| --- | ---: | ---: | ---: |
| Browsy 0.1.11 | 403.9 MiB | 10.15 s | 6.79 s |
| Chrome 159 | 519.6 MiB | 9.80 s | 6.60 s |
| Safari 27.2 | 304.5 MiB | 11.50 s | 8.46 s |

Browsy used **22% less memory than Chrome** across the six paired measurements. It used less in every session. The gap was already visible before the first timed edit. Median starting memory was 265.7 MiB for Browsy, 400.0 MiB for Chrome and 295.8 MiB for Safari. The measurement includes each app’s startup pages and helpers.

Chrome finished sooner in four sessions. Each browser used less CPU time in three. Across the six pairs, Browsy used 2% more CPU time and finished 8% later than Chrome. Browsy took between 5.44 and 8.84 seconds for the same edits on different runners.

Safari used the least memory in every session. Compared with Safari, Browsy used 31% more memory, used 9% less CPU time and finished 18% sooner. Browsy took less CPU time in five sessions and finished sooner in five.

The [desktop comparison](https://github.com/josancamon19/browsy-releases/actions/runs/49883949494) used the first complete session in each of the six browser orders. The [benchmark source](https://github.com/josancamon19/browsy-releases/tree/e66350c323f048e49354b811a743c15819fdfdd9) pins the published disk image by SHA-256. We discarded six incomplete sessions and repeated each affected order on a fresh Mac. In five sessions a resource reading took at least 120 ms. One session failed during the browser download.

<details>
<summary>Review the rejected sessions by browser order</summary>

| Order | Rejected attempts |
| ---: | --- |
| 3 | [1 · 120 ms limit](https://github.com/josancamon19/browsy-releases/actions/runs/49883949494/job/153726729927) |
| 4 | [1 · 120 ms limit](https://github.com/josancamon19/browsy-releases/actions/runs/49883949494/job/153726729409) |
| 6 | [1 · 120 ms limit](https://github.com/josancamon19/browsy-releases/actions/runs/49883949494/job/153726729832), [2 · 120 ms limit](https://github.com/josancamon19/browsy-releases/actions/runs/49883949494/job/153741074620), [3 · download failure](https://github.com/josancamon19/browsy-releases/actions/runs/49883949494/job/153747750662), [4 · 120 ms limit](https://github.com/josancamon19/browsy-releases/actions/runs/49883949494/job/153748984852) |

</details>

</details>

We calculated the percentage change relative to the other browser in the same session, then took the median of those six changes. The per-app medians in the table can come from different sessions. These results describe this workload and these builds. They do not measure battery life or general browsing speed.

For a released version, use the [public desktop benchmark](https://github.com/josancamon19/browsy-releases/actions/workflows/desktop-benchmark.yml). Select `typescript` and enable the preview to check one round. Clear the preview checkbox to produce a report with six fresh GitHub-hosted macOS sessions on Apple silicon.

Each session runs one of the six possible orders of Browsy, Google Chrome stable and Safari. No browser restores tabs from an earlier round. Pair results within a round when comparing apps. The sessions have the same processor count, memory size and system version. Host load and CPU speed can still differ.

The job verifies the Browsy disk image against a pinned SHA-256 digest and the Chrome app against Google's signing identity. It uses the installed Safari. Chrome skips its welcome screen and default browser check. Only one browser runs at a time. The app opens its normal window, waits three seconds and receives a loopback URL through Launch Services. No debugger connects. After 20 seconds and four warm-up edits the worker runs the same 180 measured edits and 30 progress updates as the local test. The visible progress box measures 128 × 32 CSS pixels. Each app keeps its own default window size and startup tabs, which can affect memory. The data records the page width, height and pixel ratio. The job rejects a hidden page, an interrupted or resized window or a browser change.

The [hosted sampler](../tests/compare/desktop-meter.c) counts processes that macOS groups with the app. This includes Safari’s WebKit services even when their parent is launchd, and Chrome’s updater when assigned to Chrome. The sampler itself runs outside the group. Each reading must account for every live process counted by the kernel, including the app, renderers and helpers. Unreadable members and elevated memory pressure invalidate the measurement.

- **CPU time** measures the change in the [application CPU counter](https://github.com/apple-oss-distributions/xnu/blob/xnu-11215.81.4/osfmk/kern/coalition.c#L730-L834), including work by helpers that exit during the test. The sampler converts [Mach ticks](https://github.com/apple-oss-distributions/xnu/blob/xnu-11215.81.4/osfmk/mach/coalition.h#L102-L106) to milliseconds. Several cores can work in parallel.
- **Memory** sums the physical footprint of all live members at the start, at the end and every 400 ms. Each trial reports the median and largest observed reading. Shorter spikes can fall between samples.
- **Elapsed time** comes from the visible page. The resource interval also covers the loopback messages that start and end the work. It must agree with the page clock within 180 ms.

Keep these results separate from the offscreen measurements. Both the timer and resource meter exclude startup and warm-up. The [0.1.10](comparison-0110.json), [0.1.9](comparison-019.json), [0.1.8](comparison-018.json), [0.1.7](comparison-017.json), [0.1.6](comparison-016.json), [0.1.5](comparison-015.json) and [0.1.4 results](comparison-014.json) use the same six-session design. The [earlier foreground test](comparison-desktop.json) measured elapsed time for Browsy 0.1.2 on a single hosted Mac.

The sampler rejects a reading that takes 120 ms or more. A rejected session contributes no results, including readings from browsers that completed their work earlier in that session. To retry, choose **Re-run failed jobs**. This repeats the complete three-browser order in a fresh session.

For new comparisons, the runner checks the app’s executable and bundle path through AppKit at launch and at the workload boundaries. A confirmed change in process identity or a different app in the same resource group stops the trial immediately.

Download the `desktop-report` artifact for all six rounds. To repeat verification, put the individual `round-N.json` files together and run `node scripts/desktop-report.mjs FOLDER`. The verifier rejects partial runs, a changed disk image, mixed browser or macOS versions, mismatched core counts or memory sizes and inconsistent counters. The report contains only timings, numeric snapshots, compiler digests and test settings.

### Four tabs in the desktop apps

All 18 trials in the [desktop comparison](https://github.com/josancamon19/browsy-releases/actions/runs/49954707788) kept the four pages open through a 30-second pause and completed all 456 actions. We used the [published 0.1.13 disk image](https://github.com/josancamon19/browsy-releases/releases/tag/v0.1.13), Chrome 159.0.8154.108 and Safari 27.2 in six fresh Apple silicon sessions on macOS 15.8.3. The table shows medians by app. Idle CPU is the share of one core. Total CPU time includes opening, the pause and 144 edits after the pause.

| App | Active memory | Idle memory | Idle CPU | Resumed memory | Total CPU time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Browsy 0.1.13 | 396.7 MiB | 354.8 MiB | 2.99% | 389.0 MiB | 9.31 s |
| Chrome 159 | 479.5 MiB | 508.4 MiB | 5.16% | 386.6 MiB | 10.93 s |
| Safari 27.2 | 293.5 MiB | 369.6 MiB | 0.71% | 392.7 MiB | 11.69 s |

We calculated the percentage differences against each other browser within each session, then took the median of the six paired percentages. Browsy used **11% less total CPU time than Chrome**, with lower totals in five of six sessions. During the first 312 actions Browsy used 17% less memory and 4% less CPU time, and finished 2% later. Median opening times were 15.49 seconds for Browsy, 15.19 for Chrome and 16.09 for Safari.

Browsy used **30% less memory than Chrome during the pause**. This measures the median of all readings in each pause. The gap closed by the last reading. At 30 seconds Browsy used less memory in three of six pairs, with a median paired difference under 1%. The final medians were 352.6 MiB for Browsy, 348.8 MiB for Chrome and 369.9 MiB for Safari. The four pages waited for a server response during the pause, which can affect background throttling.

Safari used the least CPU during every pause and the least memory during every opening. Compared with Safari, Browsy used 36% more memory during opening and 4% less during the pause. Total CPU time was 25% lower in Browsy, with lower totals in all six pairs.

The [raw results](comparison-tabs.json) include 2,378 resource samples from the [same sampler](https://github.com/josancamon19/browsy-releases/tree/7b97c0999fa2de2a725978ed06ce9d5348636fc4). We kept the first complete session for each of the six browser orders. The editor failed to load in Safari in [order 4](https://github.com/josancamon19/browsy-releases/actions/runs/49954707788/job/153974930995). A reading reached the 120 ms limit while measuring Browsy in [order 5](https://github.com/josancamon19/browsy-releases/actions/runs/49954707788/job/153974930971). We discarded those two incomplete sessions and reran all three browsers for each order.

<details>
<summary>Earlier four-tab results for Browsy 0.1.11</summary>

We repeated the [four-tab task](comparison-0111-tabs.json) with the published 0.1.11 download in six more Apple silicon sessions with macOS 15.8.3, Chrome 159.0.8154.108 and Safari 27.2. All 18 trials preserved the four pages through the 30-second pause and completed 144 more edits. The table shows per-browser medians. Idle CPU measures the share of one core during the pause. Total CPU includes the initial work, pause and resumed editing.

| App | Active memory | Idle memory | Idle CPU | Resumed memory | Total CPU time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Browsy 0.1.11 | 395.4 MiB | 349.2 MiB | 2.65% | 384.4 MiB | 10.58 s |
| Chrome 159 | 476.6 MiB | 507.9 MiB | 6.09% | 412.4 MiB | 12.09 s |
| Safari 27.2 | 298.2 MiB | 376.6 MiB | 0.62% | 380.4 MiB | 13.86 s |

In all six sessions, Browsy used less memory during opening and the pause and less total CPU time than Chrome. The median paired reductions were **17% less memory during opening, 31% less memory during the pause and 18% less CPU time across the task**. We calculated each difference relative to the other browser in that session, then took the median of the six percentages.

The opening phase started on the inbox. It included opening three more tabs and completing 312 actions. Browsy used 7% less CPU time than Chrome in this phase but took 3% longer. During the pause Browsy used 57% less CPU time than Chrome. When editing resumed it used 15% less.

The gap in memory narrowed as the pages settled. At 30 seconds, median memory was 347.6 MiB for Browsy, 374.0 MiB for Chrome and 362.8 MiB for Safari. This final reading showed an 8% paired reduction relative to Chrome. The 31% comparison uses the median of all readings during the pause.

Safari used the least CPU during the pause in all six sessions. Browsy used 30% more memory than Safari during opening and 7% less during the pause. Across the complete task it used 23% less CPU time than Safari, with lower totals in all six sessions.

The [desktop comparison](https://github.com/josancamon19/browsy-releases/actions/runs/49883957648) used the first complete session in each of the six browser orders. We ran the [same sampler](https://github.com/josancamon19/browsy-releases/tree/e66350c323f048e49354b811a743c15819fdfdd9) as in the TypeScript test. All six sessions passed on the first attempt.

</details>

The [0.1.10](comparison-0110-tabs.json), [0.1.9](comparison-019-tabs.json), [0.1.8](comparison-018-tabs.json), [0.1.7](comparison-017-tabs.json), [0.1.6](comparison-016-tabs.json) and [0.1.5](comparison-015-tabs.json) results use the same four-tab task.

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
