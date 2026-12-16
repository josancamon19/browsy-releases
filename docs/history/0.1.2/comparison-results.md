# Coding and browsing on an M1 Max

Browsy used less memory than Chrome 159 on all five public coding pages. The difference ranged from 14% on React Learn to 19% on Rust Playground. **Speed depended on the task.** The median TypeScript time was 4.16 seconds in Browsy and 4.15 seconds in Chrome 159. Chrome 159 led Speedometer 3.1.

These measurements cover [Browsy 0.1.2](https://github.com/josancamon19/browsy-releases/tree/source-v0.1.2) on macOS 15.7.3 in December 2026. For comparisons of the desktop downloads with Safari and Chrome, see the [foreground measurements](../../comparison.md#four-tabs-in-the-desktop-apps).

## What the numbers include

- We ran one browser at a time on the same Mac with hardware acceleration, the same 1,195 × 859 offscreen work area and a separate, signed-out profile for each trial. All four browsers occupied each position once per task. Each table entry is the median of four trials. Percentages here compare those medians.
- We used Browsy’s framework 159.1.101.63, Chrome 159.0.8154.59, Chrome 144.0.7559.97 and ArcCore 159.0.8154.59. ArcCore is Arc’s signed rendering engine in a separate test host. Its numbers exclude Arc’s desktop controls, account and sync. We could not set up the full Arc and Dia Mac apps with the same [signed-out starting point](https://resources.arc.net/hc/en-us/articles/44413577819159-Arc-Sunset-Frequently-Asked-Questions).
- CPU time includes user and kernel work for the browser and its child processes. Memory is the process tree’s physical footprint. Other activity on the Mac, component updates, network conditions and tracing can affect the measurements. Small gaps can change with another run.

The [machine-readable results](comparison-trials.json) contain 160 trials, including every browser and round. See the [method and commands](../../comparison.md) for sampling, validation and the limits of each test.

## Working with reference tabs open

With all five reference sites open, Browsy used 4% less memory during the pause and 3% less while editing than Chrome 159. Browsy used 7% less CPU time across the full task and 2% more during the edits alone. ArcCore used the least memory during the pause and editing. It also used the least CPU time overall.

We opened the five coding pages in sequence, then a CodeMirror editor. A local controller tab stayed open. The test allowed 20 seconds to settle, paused for one minute and made 144 verified edits. Total CPU starts with navigation to the first site. It includes the pause and editing and excludes the initial browser launch.

| Measurement | Browsy 0.1.2 | Chrome 159 | ArcCore | Chrome 144 |
| --- | ---: | ---: | ---: | ---: |
| Page load CPU | 8.14 s | 8.20 s | 7.23 s | 8.70 s |
| Peak during loads | 792.3 MiB | 897.2 MiB | 814.6 MiB | 1032.1 MiB |
| Memory during the 60 s pause | 832.9 MiB | 866.2 MiB | 769.2 MiB | 981.5 MiB |
| Idle share of one core | 0.51% | 0.73% | 0.50% | 0.93% |
| Memory while editing | 924.9 MiB | 951.4 MiB | 850.8 MiB | 1034.4 MiB |
| CPU while editing | 1.71 s | 1.67 s | 1.58 s | 1.66 s |
| Total CPU after startup | 11.19 s | 12.07 s | 10.25 s | 13.07 s |

## Single coding pages

With just one public page loaded, Browsy’s median footprint was lower than Chrome 159’s and ArcCore’s for all five sites. Against Chrome 159, Browsy used less CPU on Rust Playground and MDN and more on the other three. Chrome 159 reached first contentful paint sooner on four of five. Each trial observed ten seconds after navigation and checked the requested document. The public pages can change between runs.

| Measurement | Browsy 0.1.2 | Chrome 159 | ArcCore | Chrome 144 |
| --- | ---: | ---: | ---: | ---: |
| Rust Vec · Memory | 299.4 MiB | 369.0 MiB | 327.2 MiB | 401.9 MiB |
| Rust Vec · CPU | 0.94 s | 0.88 s | 0.72 s | 0.75 s |
| Rust Vec · First contentful paint | 517 ms | 462 ms | 569 ms | 568 ms |
| React Learn · Memory | 434.3 MiB | 502.3 MiB | 481.0 MiB | 559.8 MiB |
| React Learn · CPU | 1.61 s | 1.60 s | 1.63 s | 1.73 s |
| React Learn · First contentful paint | 360 ms | 300 ms | 332 ms | 398 ms |
| GitHub source · Memory | 370.7 MiB | 433.0 MiB | 406.3 MiB | 475.0 MiB |
| GitHub source · CPU | 1.65 s | 1.63 s | 1.41 s | 1.68 s |
| GitHub source · First contentful paint | 689 ms | 652 ms | 753 ms | 687 ms |
| Rust Playground · Memory | 249.8 MiB | 309.4 MiB | 279.2 MiB | 354.1 MiB |
| Rust Playground · CPU | 0.84 s | 0.90 s | 0.59 s | 0.96 s |
| Rust Playground · First contentful paint | 429 ms | 432 ms | 413 ms | 420 ms |
| MDN Array.map · Memory | 303.9 MiB | 368.1 MiB | 343.5 MiB | 425.9 MiB |
| MDN Array.map · CPU | 1.14 s | 1.22 s | 1.16 s | 1.27 s |
| MDN Array.map · First contentful paint | 493 ms | 405 ms | 468 ms | 487 ms |

## Four local apps

Four tabs simulated filtering mail, navigating a calendar, streaming a Markdown conversation and editing code. The tests verified all four pages after the pause and made another 144 edits. The totals include setup. They are medians of per-trial totals, so adding the phase medians can give a different result.

With a new profile, Browsy used 14% less memory during the actions and 15% less CPU from launch through resumed editing than Chrome 159. During the first 312 actions alone, Browsy used 4% more CPU. It also used more idle CPU during the short pause.

### Four tabs · Fresh · 15s idle

| Measurement | Browsy 0.1.2 | Chrome 159 | ArcCore | Chrome 144 |
| --- | ---: | ---: | ---: | ---: |
| Launch and setup CPU | 2.59 s | 4.19 s | 1.96 s | 4.18 s |
| Active memory | 404.7 MiB | 468.3 MiB | 418.7 MiB | 495.3 MiB |
| Peak memory during work | 530.1 MiB | 548.4 MiB | 514.0 MiB | 581.9 MiB |
| Active CPU | 3.80 s | 3.66 s | 3.95 s | 3.89 s |
| Idle memory | 377.5 MiB | 451.5 MiB | 394.2 MiB | 456.2 MiB |
| Idle share of one core | 0.77% | 0.11% | 0.10% | 0.10% |
| CPU during resumed editing | 1.74 s | 1.88 s | 1.96 s | 1.94 s |
| CPU from launch through editing | 8.31 s | 9.73 s | 7.96 s | 9.97 s |

On a subsequent launch, Browsy used 9% less memory during the initial work than Chrome 159. Over two minutes of inactivity, the idle memory and CPU medians were close. ArcCore used the least memory and CPU during the pause.

### Four tabs · Restart · 120s idle

| Measurement | Browsy 0.1.2 | Chrome 159 | ArcCore | Chrome 144 |
| --- | ---: | ---: | ---: | ---: |
| Launch and setup CPU | 1.37 s | 1.57 s | 1.24 s | 1.53 s |
| Active memory | 405.3 MiB | 445.7 MiB | 411.9 MiB | 536.3 MiB |
| Peak memory during work | 530.0 MiB | 531.6 MiB | 486.6 MiB | 620.1 MiB |
| Active CPU | 4.39 s | 4.16 s | 4.00 s | 4.13 s |
| Idle memory | 342.5 MiB | 343.0 MiB | 287.9 MiB | 445.1 MiB |
| Idle share of one core | 0.65% | 0.65% | 0.38% | 0.47% |
| CPU during resumed editing | 1.69 s | 1.71 s | 1.73 s | 1.93 s |
| CPU from launch through editing | 8.18 s | 8.24 s | 7.74 s | 8.19 s |

![Physical footprint through the resumed browser’s four-tab workload and 120-second pause](comparison-memory.svg)

## Compiler work and responsiveness

Browsy and Chrome 159 took about the same time for the 180 TypeScript edits. Browsy used 14% less memory than Chrome 159 and 8% less than ArcCore. The test transpiles a file and emits its source map. It excludes project-wide type checking.

### TypeScript

| Measurement | Browsy 0.1.2 | Chrome 159 | ArcCore | Chrome 144 |
| --- | ---: | ---: | ---: | ---: |
| Elapsed | 4.16 s | 4.15 s | 4.16 s | 5.20 s |
| Memory | 388.5 MiB | 450.8 MiB | 421.0 MiB | 469.0 MiB |
| CPU | 6.74 s | 6.99 s | 6.88 s | 8.03 s |

Chrome 159 had the highest Speedometer score. Browsy had the largest memory footprint on this task. Each run completed the same 580 steps and ten iterations.

### Speedometer 3.1

| Measurement | Browsy 0.1.2 | Chrome 159 | ArcCore | Chrome 144 |
| --- | ---: | ---: | ---: | ---: |
| Score, higher is better | 39.95 | 43.89 | 42.15 | 38.59 |
| Memory | 888.5 MiB | 831.5 MiB | 820.5 MiB | 728.1 MiB |
| CPU | 23.02 s | 23.24 s | 20.60 s | 25.94 s |
