# Coding and browsing on an M1 Max

On the five coding pages, Browsy used less memory than Chrome 159 in every round. The gap ranged from 13% to 22% with a single page open and narrowed to 5% while editing with all five open. Chrome 159 displayed content sooner on four of the pages and scored higher in Speedometer.

These results cover [Browsy 0.1.10](https://github.com/josancamon19/browsy-releases/tree/v0.1.10) running on macOS 15.7.3 in December 2026. See [Chrome and Safari on the desktop](comparison.md#four-tabs-in-the-desktop-apps) for separate measurements of the Mac download.

## What the numbers include

- We ran one browser at a time on the same Mac with hardware acceleration, the same 1,195 × 859 offscreen work area and a separate, signed-out profile for each trial. Each browser occupied each position once per task. Each table entry is the median of four trials. Percentages here compare those medians.
- We used Browsy’s framework 159.1.101.63, Chrome 159.0.8154.59, Chrome 144.0.7559.97 and ArcCore 159.0.8154.59. ArcCore is Arc’s signed rendering engine in a separate test host. Its numbers exclude Arc’s desktop interface, account and sync. The full Arc and Dia Mac apps use [accounts during setup](https://resources.arc.net/hc/en-us/articles/44413577819159-Arc-Sunset-Frequently-Asked-Questions). [Compare both signed engines](comparison.md#arc-and-dia-engines) in a separate set of 32 runs.
- CPU time includes user and kernel work for the browser and its child processes. Memory is the process tree’s physical footprint. Other activity on the Mac, component updates, network conditions and tracing can affect the measurements. Small gaps can change with another run.

[Explore the results by round](https://getbrowsy.web.app/trials/) or [download summaries of all 160 trials](comparison-trials.json). The verifier checked 19,743 samples. A separate calculation checked every published metric against the original readings. All recorded samples showed normal memory pressure. macOS reported no additional swap-outs. Other work continued on this Mac, including an app update during the Rust Playground series. We retained those trials. See the [method and commands](comparison.md) and the [earlier 0.1.2 results](history/0.1.2/comparison-results.md).

## Working with reference tabs open

Browsy used **5% less memory while editing** than Chrome 159 and **12% less CPU time for the full task**. Both measures were lower in each of the four rounds. Browsy used less CPU time while loading the pages and during the one-minute pause. During the 144 edits alone, it used 3% more CPU time than Chrome 159. The edits took about 5.75 seconds in both browsers. ArcCore used the least memory while editing and the least CPU time across the task.

We opened five coding pages in sequence, then a CodeMirror editor. A local controller tab stayed open. The test allowed 20 seconds to settle, paused for one minute and made 144 verified edits. Total CPU starts with navigation to the first site. It includes the pause and editing and excludes the initial browser launch.

| Measurement | Browsy 0.1.10 | Chrome 159 | ArcCore | Chrome 144 |
| --- | ---: | ---: | ---: | ---: |
| Page load CPU | 8.87 s | 9.26 s | 8.03 s | 9.90 s |
| Peak during loads | 798.3 MiB | 902.3 MiB | 823.5 MiB | 1048.3 MiB |
| Memory during the 60 s pause | 830.6 MiB | 872.4 MiB | 772.1 MiB | 979.0 MiB |
| Idle share of one core | 0.65% | 1.14% | 0.73% | 1.61% |
| Memory while editing | 911.3 MiB | 961.3 MiB | 856.3 MiB | 1038.4 MiB |
| CPU while editing | 1.94 s | 1.88 s | 1.91 s | 2.01 s |
| Total CPU after startup | 12.10 s | 13.77 s | 11.89 s | 15.00 s |

## Single coding pages

With one page open, Browsy used **13% to 22% less memory than Chrome 159** and 8% to 11% less than ArcCore, depending on the site. It used less memory than all three alternatives in every round on each page.

Browsy used less CPU time than Chrome 159 on React Learn, GitHub and Rust Playground. Chrome 159 used less on the Rust documentation and MDN. It reached first contentful paint sooner on four of the five pages. The [GitHub medians](https://getbrowsy.web.app/trials/#GitHub%20source/paintMs) were only 6 ms apart.

Each trial measured CPU and memory for ten seconds from the signal to navigate. First contentful paint measures time from the start of navigation. We checked the requested document. Each browser started one round per site. Browsy made the first visit to each site. Changes in site content, the network and caching may affect the timings.

| Measurement | Browsy 0.1.10 | Chrome 159 | ArcCore | Chrome 144 |
| --- | ---: | ---: | ---: | ---: |
| Rust Vec · Memory | 295.5 MiB | 377.0 MiB | 331.7 MiB | 402.7 MiB |
| Rust Vec · CPU | 1.02 s | 0.92 s | 0.80 s | 0.74 s |
| Rust Vec · First contentful paint | 468 ms | 499 ms | 428 ms | 535 ms |
| React Learn · Memory | 438.3 MiB | 506.2 MiB | 476.3 MiB | 560.1 MiB |
| React Learn · CPU | 1.67 s | 1.74 s | 1.71 s | 1.84 s |
| React Learn · First contentful paint | 324 ms | 286 ms | 381 ms | 416 ms |
| GitHub source · Memory | 367.4 MiB | 431.6 MiB | 397.3 MiB | 474.8 MiB |
| GitHub source · CPU | 1.69 s | 1.71 s | 1.48 s | 1.70 s |
| GitHub source · First contentful paint | 601 ms | 595 ms | 618 ms | 623 ms |
| Rust Playground · Memory | 251.8 MiB | 315.6 MiB | 278.3 MiB | 352.8 MiB |
| Rust Playground · CPU | 0.98 s | 1.09 s | 0.72 s | 1.21 s |
| Rust Playground · First contentful paint | 571 ms | 408 ms | 505 ms | 518 ms |
| MDN Array.map · Memory | 314.2 MiB | 371.4 MiB | 341.7 MiB | 422.9 MiB |
| MDN Array.map · CPU | 1.25 s | 1.22 s | 1.16 s | 1.25 s |
| MDN Array.map · First contentful paint | 385 ms | 292 ms | 467 ms | 405 ms |

### Rotating the first visit

We changed which browser went first on each site. Each browser still ran once in every position per site. We used the [same Browsy 0.1.10 code with the new test order](https://github.com/josancamon19/browsy-releases/tree/2b50d4cb0935ee95724dc818cfedc85b82b34ca6). The Chrome stable build changed from 159.0.8154.59 to 159.0.8154.108. Network conditions, page contents and system caches can also change. We report this series separately because it cannot isolate the effect of visit order.

An earlier attempt stopped when ArcCore timed out before the last round on MDN. We repeated all 80 visits and report the complete series below. The Mac remained in use during this run, including a separate installation of Browsy 0.1.11 during the Rust Vec rounds and development builds later. We kept all those readings.

Each pair shows **Browsy / Chrome 159**. The values are medians of four runs per browser. The first visitor column includes ArcCore, the rendering engine without Arc’s desktop interface.

| Site | First visitor | Memory (MiB) | CPU time (s) | First contentful paint (ms) |
| --- | --- | ---: | ---: | ---: |
| [Rust Vec](https://getbrowsy.web.app/trials/sites/#Rust%20Vec/medianMiB) | Browsy | 289.0 / 363.6 | 0.96 / 0.91 | 532 / 474 |
| [React Learn](https://getbrowsy.web.app/trials/sites/#React%20Learn/medianMiB) | Chrome 144 | 441.9 / 511.7 | 1.58 / 1.68 | 373 / 337 |
| [GitHub source](https://getbrowsy.web.app/trials/sites/#GitHub%20source/medianMiB) | Chrome 159 | 375.6 / 429.9 | 1.56 / 1.69 | 611 / 642 |
| [Rust Playground](https://getbrowsy.web.app/trials/sites/#Rust%20Playground/medianMiB) | ArcCore | 253.2 / 311.0 | 0.92 / 0.95 | 437 / 427 |
| [MDN Array.map](https://getbrowsy.web.app/trials/sites/#MDN%20Array.map/medianMiB) | Browsy | 310.9 / 375.0 | 1.19 / 1.24 | 337 / 383 |

Browsy used less memory than Chrome 159 in all 20 paired visits, used less CPU time in 13 and showed the first content sooner in 10. These counts compare individual rounds before rounding. The table shows per-site medians.

[Explore all four configurations](https://getbrowsy.web.app/trials/sites/) or [download the 80 trial summaries](comparison-repeat.json). The two verifiers checked 3,279 process samples and all 640 values in this export. All samples showed normal memory pressure.

## Four local apps

Four tabs simulated filtering mail, navigating a calendar, streaming a Markdown conversation and editing code. The tests verified all four pages after the pause and made another 144 edits. The CPU totals include setup. They are medians of per-trial totals, so adding the phase medians can give a different result.

With new profiles, Browsy used 14% less memory during the actions and 24% less during the 15-second pause than Chrome 159. It used 12% less CPU time from launch through the final edit. Most of that difference came from setup. Chrome 159 reached the first local page sooner (748 ms versus 999 ms). Browsy used 4% more CPU time for the opening actions and 167 ms of CPU time during the pause, compared with 27 ms for Chrome. Browsy used 9% less CPU time when editing resumed.

### Four tabs · Fresh · 15s idle

| Measurement | Browsy 0.1.10 | Chrome 159 | ArcCore | Chrome 144 |
| --- | ---: | ---: | ---: | ---: |
| Launch and setup CPU | 2.71 s | 4.26 s | 1.94 s | 4.18 s |
| Active memory | 398.1 MiB | 464.6 MiB | 417.4 MiB | 483.1 MiB |
| Peak memory during work | 524.3 MiB | 544.9 MiB | 507.6 MiB | 570.1 MiB |
| Active CPU | 4.94 s | 4.77 s | 4.63 s | 5.02 s |
| Idle memory | 344.4 MiB | 453.3 MiB | 395.5 MiB | 454.3 MiB |
| Idle share of one core | 1.11% | 0.18% | 0.18% | 0.19% |
| CPU during resumed editing | 2.07 s | 2.26 s | 2.05 s | 2.09 s |
| CPU from launch through editing | 10.07 s | 11.45 s | 8.80 s | 11.49 s |

For the restart test we prepared each new profile for 150 seconds, quit the browser and launched it again. Browsy used 11% less active memory than Chrome 159. During the two-minute pause, median memory was 341.9 MiB for Browsy and 345.2 MiB for Chrome. The final readings were 338.6 and 344.6 MiB respectively. ArcCore used the least memory during the pause.

Compared with Chrome 159, Browsy used 9% more CPU time during the opening actions and 4% more once editing resumed. It used 18% less during setup and 24% less during the pause. Their totals differed by less than 1%, with each ahead twice. All 128 initial page viewports across the new and restarted profiles matched the target.

### Four tabs · Restart · 120s idle

| Measurement | Browsy 0.1.10 | Chrome 159 | ArcCore | Chrome 144 |
| --- | ---: | ---: | ---: | ---: |
| Launch and setup CPU | 1.44 s | 1.76 s | 1.30 s | 1.57 s |
| Active memory | 400.3 MiB | 451.5 MiB | 408.0 MiB | 530.7 MiB |
| Peak memory during work | 526.3 MiB | 536.9 MiB | 485.3 MiB | 617.0 MiB |
| Active CPU | 4.96 s | 4.54 s | 4.62 s | 4.95 s |
| Idle memory | 341.9 MiB | 345.2 MiB | 291.6 MiB | 442.8 MiB |
| Idle share of one core | 0.45% | 0.59% | 0.43% | 0.68% |
| CPU during resumed editing | 2.01 s | 1.94 s | 1.99 s | 2.07 s |
| CPU from launch through editing | 9.08 s | 9.13 s | 8.57 s | 9.62 s |

![Median physical footprint across four runs after restart, from the first action through a two-minute pause](comparison-memory.svg)

## Compiler work and responsiveness

Browsy used less memory than Chrome 159 and ArcCore on all four passes of 180 TypeScript edits. Median memory was 13% lower than Chrome 159’s and 8% lower than ArcCore’s. Browsy took about 50 ms longer than Chrome 159 across the 180 edits and used 2% more CPU time. See the [separate eight-round comparison](https://getbrowsy.web.app/trials/engines/) for the Dia engine. The TypeScript worker transpiles one file and emits its source map. It excludes project-wide type checking.

### TypeScript

| Measurement | Browsy 0.1.10 | Chrome 159 | ArcCore | Chrome 144 |
| --- | ---: | ---: | ---: | ---: |
| Elapsed | 4.14 s | 4.09 s | 4.10 s | 5.00 s |
| Memory | 389.8 MiB | 450.5 MiB | 422.5 MiB | 472.2 MiB |
| CPU | 6.88 s | 6.75 s | 6.77 s | 7.68 s |

Chrome 159 had the highest Speedometer 3.1 score. Browsy scored 7% lower while using 11% less median memory and 6% less CPU time. Browsy’s median peak reached 1,120.3 MiB, 9% above Chrome 159’s 1,031.6 MiB. ArcCore used the least CPU time. Chrome 144 used the least memory and had the lowest score. Each run completed the same 580 steps across ten iterations.

### Speedometer 3.1

| Measurement | Browsy 0.1.10 | Chrome 159 | ArcCore | Chrome 144 |
| --- | ---: | ---: | ---: | ---: |
| Score, higher is better | 41.03 | 44.01 | 42.33 | 39.36 |
| Memory | 802.4 MiB | 902.5 MiB | 823.6 MiB | 748.0 MiB |
| CPU | 22.07 s | 23.37 s | 20.41 s | 25.32 s |
