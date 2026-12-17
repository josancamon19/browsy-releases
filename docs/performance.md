# Sidebar performance on Apple silicon

## Resizing and imported folders in Browsy 0.1.13

On an M1 Max running macOS 15.7.3, laying out the sidebar with 5,000 saved links took a median **0.16 ms during a divider drag**. These are the native sidebar timings from one `make verify-clean` run of [0.1.13](https://github.com/josancamon19/browsy-releases/tree/v0.1.13).

| Operation | Samples | Median | 95th percentile |
| --- | ---: | ---: | ---: |
| Change the divider width | 60 | 0.16 ms | 0.18 ms |
| Change the window height | 60 | 0.11 ms | 0.47 ms |
| Click a tab and confirm selection | 20 | 4.25 ms | 9.87 ms |
| Draw the sidebar into an AppKit bitmap | 20 | 0.83 ms | 1.24 ms |
| Expand a 5,000-link folder, save and lay it out | 10 | 11.55 ms | 12.72 ms |
| Collapse the folder, save and lay it out | 10 | 7.26 ms | 8.60 ms |

The resize measurements exclude drawing, website rendering and display latency. The [two-window check](../tests/e2e/resize.mjs) also resized the windows independently and in bursts, verified both unsent drafts and clicked the left edge, middle and right edge of each page.

### Local pages and startup

The separate [background helper benchmark](../tests/performance.mjs) used 0.1.13 on the same Mac with a fresh disposable profile for each run. It ran at low priority. Launch and restore include connecting over the Chrome DevTools Protocol. The code page contains 1,000 lines served from this Mac. These helper timings exclude the desktop window and any external network latency.

| Measurement | Run 1 | Run 2 | Run 3 |
| --- | ---: | ---: | ---: |
| First launch to the local new tab | 1,281 ms | 537 ms | 626 ms |
| New tab after 15 seconds | 182 MiB | 181 MiB | 179 MiB |
| Median first contentful paint over seven navigations | 36 ms | 24 ms | 32 ms |
| Median of 16 tab switches through the Chrome API | 6.9 ms | 14.2 ms | 13.9 ms |
| Three tabs after eight idle seconds | 306 MiB | 255 MiB | 263 MiB |
| Three tabs, idle CPU as a share of one core | 0.85% | 0.77% | 1.20% |
| Relaunch to the restored active code page | 661 ms | 759 ms | 681 ms |

The memory readings sum the macOS physical footprints of processes reported by the helper. The idle CPU estimate counts only processes present at the end of the interval. Short-lived processes can be missed. The [desktop comparison](comparison.md#foreground-comparison-with-safari) uses a different sampler for the installed apps.

### What happens after a large import

In 0.1.12 the native sidebar received every possible folder destination each time it requested a view. In 0.1.13 it requests those destinations when needed for a menu or drag. With 4,000 project folders under a collapsed import, the two replies together fell from **1,078,648 bytes to 1,440 bytes**.

| Project folders | Build | First reply pair in bytes | First pair | Subsequent pairs |
| ---: | --- | ---: | ---: | ---: |
| 6 | 0.1.12 | 3,520 | 0.2364 ms | 0.1048 ms |
| 6 | 0.1.13 | 1,440 | 0.1937 ms | 0.0652 ms |
| 250 | 0.1.12 | 68,144 | 1.3185 ms | 0.9123 ms |
| 250 | 0.1.13 | 1,440 | 0.1734 ms | 0.0323 ms |
| 4,000 | 0.1.12 | 1,078,648 | 16.8859 ms | 15.0935 ms |
| 4,000 | 0.1.13 | 1,440 | 1.3238 ms | 0.0326 ms |

The [test](../tests/sidebar-views.py) links each release’s Rust library to a [Foundation client](../tests/SidebarViews.m) on the same Mac. It generates one link per project folder, nested under Work and From Arc. Each sample requests views for two windows with four tabs each. The timer includes encoding requests, computing the two views and parsing the replies. It excludes profile loading, retrieving folder destinations, drawing the sidebar and running Chromium. The byte counts measure the serialized JSON size.

Each build ran in four fresh processes per folder count, alternating which build went first. The columns give the median of four first pairs and 128 later pairs. Between samples the test drops both window records but keeps the shared folder index. At the end it verifies that all destinations remain available. A second paired run returned the same byte counts. With 4,000 projects, the median first pair took 17.9543 ms in 0.1.12 and 1.3724 ms in 0.1.13.

Run `make bench` on the current tree, or run `make build` followed by `python3 -IB tests/sidebar-views.py` for just this measurement. To compare releases, build the earlier tag in a separate checkout with `cargo build --locked --release --lib` and pass its `target/release/libbrowsy.a` as the only argument to the Python script.

## Resizing and switching in Browsy 0.1.11

The sidebar took a median **0.16 ms to lay out during a divider drag** in each of three runs on an M1 Max with macOS 15.7.3. Median time from clicking a tab to confirmed selection ranged from 3.87 to 4.48 ms.

Each cell shows the median and 95th percentile in milliseconds. The three columns follow the order of the runs. Use the [0.1.11 source](https://github.com/josancamon19/browsy-releases/tree/v0.1.11) and run the commands separately on Apple silicon.

| Operation and sample count per run | `make verify` | `make verify-clean` | `make bench` |
| --- | ---: | ---: | ---: |
| Change the divider width, 60 steps | 0.16 / 0.19 | 0.16 / 0.25 | 0.16 / 0.18 |
| Change the window height, 60 steps | 0.11 / 0.37 | 0.11 / 0.39 | 0.11 / 0.42 |
| Click a tab and confirm selection, 20 clicks | 4.39 / 10.32 | 4.48 / 9.59 | 3.87 / 6.96 |
| Expand a 5,000-link folder and save its state, 10 opens | 11.12 / 12.14 | 9.67 / 10.41 | 10.71 / 13.88 |

The resize timings cover the native sidebar layout with 5,000 saved links. They exclude drawing, display latency and website rendering. The [two-window check](../tests/e2e/resize.mjs) verified that both pages kept their drafts and received clicks at the left edge, center and right edge. Each verification run also delivered 120 resize steps across two windows. Those produced 120 frame checks and zero reads of the open tabs.

## Resizing in Browsy 0.1.10

When a narrow window forces pinned sites into the scrolling list, Browsy keeps the same saved page in view. The [native test](../tests/AppKit.m) selects a pin, scrolls to page 600 of a 1,200-link list and shrinks the sidebar from 217 × 600 to 149 × 345 points. It checks the page’s exact position, then restores the original size and checks the scroll offset. A separate check starts at the top and makes sure the selected pin stays visible at 149 × 130 points.

We timed [sidebar layout](../tests/SidebarBench.m) with a 5,000-link folder open on an M1 Max running macOS 15.7.3. Each test shrank the sidebar in 30 steps and expanded it in 30 more. The scroll offset stayed fixed throughout.

| Change in sidebar size | Steps | Median | 95th percentile |
| --- | ---: | ---: | ---: |
| Width from 241 to 121 points and back | 60 | 0.16 ms | 0.17 ms |
| Height from 810 to 390 points and back | 60 | 0.11 ms | 0.36 ms |

These timings cover setting the AppKit frame and laying out its controls. They exclude page reflow, drawing and display latency. In a separate two-window test, 60 pairs of window and page resize notifications triggered 60 frame checks and zero reads of the open tabs.

To repeat the checks, use the [0.1.10 source](https://github.com/josancamon19/browsy-releases/tree/v0.1.10) on Apple silicon. Run `make verify` for the position and notification checks, then `make bench` for the timings. Both use disposable profiles.

## Switching tabs in Browsy 0.1.9

When it builds the sidebar, Rust checks whether changing the selection could reassign any pinned site. If the assignments are stable, AppKit moves the highlight between pins and ordinary tabs without sending unchanged URLs and titles back to Rust. Loading indicators on ordinary tabs can also update directly. Navigation, saved rows, uncertain matches, and simultaneous changes still go through the full model.

On December 16, 2026, we compared this change with 0.1.8 in two separate GitHub Actions jobs on Apple silicon. Each job used the same Mac for its four tests, in the order before, after, after, before. Each cell shows two medians in **milliseconds**. Each median covers 40 updates after one warm-up.

| Sidebar operation | Job 1 before | Job 1 after | Job 2 before | Job 2 after |
| --- | ---: | ---: | ---: | ---: |
| Two ordinary tabs | 0.5505, 0.6815 | 0.1555, 0.1478 | 0.6554, 0.7200 | 0.1529, 0.1526 |
| Gmail and Calendar pins | 0.5641, 0.6767 | 0.1245, 0.1207 | 0.6351, 0.6704 | 0.1250, 0.1247 |
| Gmail pin and an ordinary tab | 0.5520, 0.7360 | 0.1510, 0.1474 | 0.6305, 0.5829 | 0.1559, 0.1482 |
| Loading indicator on an ordinary tab | 0.5402, 0.6647 | 0.0979, 0.0969 | 0.6250, 0.6348 | 0.0983, 0.1020 |
| Read the same 100 records | 0.0405, 0.0470 | 0.0401, 0.0402 | 0.0428, 0.0410 | 0.0411, 0.0423 |

The first four cases made 640 full requests before the change and zero afterward. The fixture used 100 generated tab records alongside two actual browser tabs and 5,000 saved links. Timings start with reading the records and end after updating the AppKit sidebar. They exclude the browser’s work to activate a real tab, page rendering and display latency. The separate click measurement in `make bench` includes Chromium selection.

To repeat this comparison, use two disposable checkouts of 0.1.9. In the baseline checkout, replace only `src/sidebar.rs` and `macos/Browser.m` with their 0.1.8 versions. In each checkout run `make build` and then `./scripts/ui-test.sh --bench`. Enable `BROWSY_CHECK_SWITCHES=1` only in the updated checkout to check that the first four cases make zero full requests.

## Updating busy tabs in Browsy 0.1.8

A new mail count can change a page title without changing what the sidebar should show. Browsy keeps the saved label on a pinned page. For an ordinary web page it can update the title by tab ID. Both paths avoid serializing the other tabs when only titles changed. The browser still asks the Rust model to resolve changes in address, loading state, order, selection and saved pages.

We ran the previous and new paths on one GitHub-hosted Apple silicon Mac in the order before, after, after, before. The table shows both run medians in milliseconds. Each run recorded 40 changes per case after one warm-up. It used 5,000 saved links, two local browser tabs and 100 generated tab records. The generated records did not open web pages.

| Native operation | Before, ms | After, ms |
| --- | ---: | ---: |
| Read 100 unchanged records | 0.0423, 0.0385 | 0.0388, 0.0383 |
| Refresh a pinned inbox title | 0.5226, 0.4726 | 0.0625, 0.0581 |
| Refresh an ordinary web title | 0.6309, 0.5451 | 0.0936, 0.0869 |
| Update a visible row’s address | 0.0775, 0.0744 | 0.0148, 0.0146 |
| Update an offscreen row’s address | 0.0830, 0.0779 | 0.0109, 0.0098 |

The first three rows time the full native refresh from reading the generated records through updating AppKit. The two title cases made 160 requests for the entire model view before the change and zero afterward. The last two rows use two live records and time AppKit **after** the Rust reply. Keeping the same title and changing only the address used to rebuild the sidebar on every update. All 160 of those updates now preserve the layout. Navigation into or away from a saved page still moves the row.

To repeat the comparison, run `make bench` in a clean checkout of 0.1.8. For the baseline use the same harness and replace the `titlesOnly ? retitle(rail,previous,edits) : nil` expression in `macos/Browser.m` with `nil`. Leave the test counters in place. Use the 0.1.7 version of `macos/Rail.m`. The tests also check duplicate addresses, blank and internal titles, button destinations and restored scroll positions. The times exclude page loading and display refresh.

## Browsy 0.1.7

On December 16, 2026, we ran the [released source](https://github.com/josancamon19/browsy-releases/tree/v0.1.7) on an M1 Max with macOS 15.7.3. The table shows the range of results across three runs of the same native sidebar test, one each during `make verify`, `make verify-clean` and `make bench`. Each run used a disposable profile with 5,000 saved links.

| Action | Samples per run | Median | 95th percentile |
| --- | ---: | ---: | ---: |
| Click to confirmed tab selection | 20 | 4.22–5.39 ms | 8.62–12.61 ms |
| Click with a pending window update | 20 | 4.55–4.97 ms | 9.43–11.40 ms |
| Expand the 5,000-link folder, including save | 10 | 10.09–10.25 ms | 10.65–11.39 ms |
| Redraw the sidebar into a bitmap | 20 | 0.77–0.84 ms | 0.83–0.96 ms |
| Lay out the sidebar during a height change | 60 | 0.11 ms | 0.35 ms |
| Lay out the sidebar during a divider drag | 60 | 0.16 ms | 0.17–0.18 ms |

The selection test checks both the browser’s active tab and the sidebar highlight. The layout timings cover the native controls. Web page rendering and display refresh happen separately. In seven navigations to a local page with 1,000 lines of code, the median time to first contentful paint was 32 ms.

Both verification runs also checked two windows with the sidebar expanded and after a collapsed restart. Each run recorded 120 geometry checks and zero tab reads over 120 resize steps. A separate [browser test](../tests/e2e/resize.mjs) kept drafts in both windows, clicked the edges and center of each page and restored the viewport after full screen and minimization.

See the [browser comparisons](comparison.md) for whole-app memory and CPU measurements.

## Earlier sidebar changes

The December 15, 2026 run compared two builds before and after the sidebar changes on an M1 Max running macOS 15.7.3. Both builds used the same arm64 engine, local pages, and signed-out background windows. Tests ran one browser at a time. These figures depend on other activity on the Mac and cover the sidebar only.

| Median elapsed time | Before | After |
| --- | ---: | ---: |
| Click to selection highlight with a pending window update | 40.94 ms | 3.78 ms |
| Click to selection highlight between updates | 9.10 ms | 3.82 ms |
| Expand a folder containing 5,000 links | 29.97 ms | 9.78 ms |
| Collapse the same folder | 15.35 ms | 7.69 ms |
| Scroll by four rows and lay out controls | 1.04 ms | 0.15 ms |
| Scroll by 30 rows and lay out controls | 5.78 ms | 0.52 ms |
| Redraw the full sidebar in light mode | 7.34 ms | 4.64 ms |
| Redraw the full sidebar in dark mode | 7.58 ms | 4.61 ms |

## What changed

A pending window notification used to hold up the highlight even after Chromium had changed tabs. A click now reads back Chromium’s selection before returning. Switching through the browser’s own controls also refreshes the sidebar when the engine attaches the new page.

Rust now indexes the saved tree once per edit. AppKit asks for the visible links and a small margin on either side. It reuses controls that have just scrolled away, keeping a mouse press or drag attached to its original item. Moving or folding a saved item keeps the atomic save and rolls back the change if the write fails.

## How to read the timings

- For both builds, the timer started at the native button action and stopped when AppKit marked the selected row active. Each group included 20 switches between the local Start Page and Settings, split evenly by direction. One group posted a window update just before each click. Physical display latency is outside the measurement.
- The folder timings include saving, reading the updated model and laying out AppKit controls. The comparison used five opens and five closes in a generated library. The scroll tests used 35 steps in each group. No websites opened for the saved links.
- The redraw test captured the complete sidebar into an AppKit bitmap 31 times in each appearance. Both the light and dark PNGs matched the previous build byte for byte.

## Resizing

The same Mac ran the sidebar benchmark before and after the icon rendering change. AppKit can now reuse a system icon drawing at each display scale as the divider moves.

| Full sidebar redraw, 20 samples per build | Median | 95th percentile |
| --- | ---: | ---: |
| Before | 4.95 ms | 5.36 ms |
| After | 0.87 ms | 1.16 ms |

The timer covers drawing into an AppKit bitmap. All 12 PNG comparisons matched across three sidebar widths, light and dark appearances, and 1× and 2× scales. In a separate layout run with 5,000 saved links, changing the height took a median 0.11 ms and moving the divider took 0.16 ms per step. These measurements exclude web page rendering and display refresh.

Resize events also used to read every live tab in every visible window. On the same Mac, the native test issued 60 pairs of window and web view notifications in a two-window session with four tabs. The page remained still to isolate the notification cost. Before the change, that produced 120 checks of sidebar geometry and 240 tab reads. The new path checked the affected window 60 times and read zero tabs. A new window, attachment change or sidebar collapse still triggers a full update. Run `make ui-test` to repeat this check and the separate virtual window and divider tests.

Run `make bench` to [measure the current build](build.md#reading-the-benchmarks). The built-in test checks both Chromium and the selected row at the end of each click. It reports native actions, rendering of a local code sample, startup, session restore, CPU, and memory separately.

A window restored with its sidebar collapsed has no sidebar view yet. Resizing that window could still trigger full scans. The same 60-step test with a collapsed window and a second, expanded window recorded 182 geometry checks and 427 tab reads before the fix. After the fix it recorded 60 checks and no tab reads. The test then expands the first sidebar and checks its saved pages and selected tab. Counts can vary with independent window events.

## Tab title and loading changes

A background build log or a mail counter can change a tab title without moving any tabs. Browsy now updates those labels and loading indicators in place when the saved rows, pins, selection, order and addresses stay the same. A change to a row outside the current viewport updates the model. The new label appears when it scrolls into view.

On December 16, 2026, one GitHub-hosted Apple silicon Mac ran the two versions in the order before, after, after, before. Each cell gives the median milliseconds from each run, with 40 changes per run and one warm-up. All four groups used the same 5,000 saved links and the same two live tab IDs. The editor stayed selected. The number of full sidebar layouts across the 320 measured changes per version fell from 320 to zero.

| AppKit update | Before, ms | After, ms |
| --- | ---: | ---: |
| Visible tab title | 0.0788, 0.0770 | 0.0174, 0.0169 |
| Visible loading indicator | 0.0777, 0.0747 | 0.0157, 0.0154 |
| Offscreen tab title | 0.0792, 0.0786 | 0.0110, 0.0108 |
| Offscreen loading indicator | 0.0782, 0.0787 | 0.0107, 0.0106 |

The timer covers the AppKit update after Rust has produced a tab snapshot. Browser navigation, snapshot generation and painting to the display are outside this measurement. To compare locally, run `make bench` in a disposable checkout of 0.1.6 with its own `macos/Rail.m` and with that file from 0.1.5. The rest of the harness should stay the same.

## Reclaiming memory after activity

Two changes target rapid bursts of work in several tabs. Browsy keeps Chromium’s smaller cache of empty allocation spans by disabling `PartitionAllocAdjustSizeWhenInForeground` and `PartitionAllocLargeEmptySlotSpanRing` on macOS. It also sets V8’s `--gc-memory-reducer-start-delay-ms=12000`. This lets V8 consider reclaiming memory earlier. V8 still checks whether the page is busy and can make its usual second pass.

These pilot results compare the same release candidate with and without both changes on the same M1 Max. Each column is the median of two runs, with the browser configurations tested in reverse order on the second pass. The [comparison workloads](comparison.md) check the rendered output and count the browser and its helpers. A 150-second setup preceded the restarted sessions.

| Workload | Before | After |
| --- | ---: | ---: |
| Four tabs on restart, active | 424.0 MiB | 403.2 MiB |
| Same tabs, first 15 seconds of idle | 470.5 MiB | 345.0 MiB |
| Same tabs, last 45 seconds of a 90-second pause | 335.9 MiB | 341.3 MiB |
| Same tabs, CPU from launch through resumed editing | 8.76 s | 8.44 s |
| Five public coding sites, peak during page loads | 878.8 MiB | 790.3 MiB |
| Same sites, CPU during page loads | 8.34 s | 8.81 s |
| Same sites, CPU through the end of editing | 12.18 s | 11.96 s |
| 180 TypeScript edits, elapsed | 4.07 s | 4.03 s |
| Speedometer 3.1 score | 41.45 | 41.24 |

The largest difference came just after activity stopped. By the end of the pause the memory readings were close. CPU increased during the public page loads and fell slightly across the whole task. Two runs are too few to draw conclusions about small differences. Background downloads, Safe Browsing updates, and other work on the Mac can affect the timings. Browser component updates remain enabled.
