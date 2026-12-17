#!/bin/bash
# Run from the fresh v0.1.13 checkout. The host deletes this job's workspace.
set -euo pipefail
test "$GITHUB_ACTIONS" = true
test "$RUNNER_ENVIRONMENT" = github-hosted
test "$RUNNER_ARCH" = ARM64
test "$GITHUB_REPOSITORY" = josancamon19/browsy-releases
test "$GITHUB_REF" = refs/heads/verify/refresh-013
test "$(git rev-parse HEAD)" = 5502e04f53cd0a7152c7c2cc1f88fd161a780969
test "$(git rev-parse 'HEAD^{tree}')" = fe66ba1c7521e200bc1d3c53c691d758853cdb0d
test "$(sysctl -n kern.memorystatus_vm_pressure_level)" = 1
git diff --exit-code
git diff --cached --exit-code
for f in tests/compare/{page.js,meter.c,results.mjs} scripts/{agent,cdp}.mjs;do
    cmp "$f" "report-tools/$f"
done
work="$RUNNER_TEMP/navigation"
mkdir -m 700 "$work"
xcrun clang -arch arm64 -O2 -Wall -Wextra -Werror tests/compare/meter.c -o "$work/meter"
mkdir -m 700 "$work/src"
git archive HEAD | tar -xf - -C "$work/src"
mkdir -p "$work/src/target/release"
cp -c target/release/libbrowsy.a "$work/src/target/release/"
# Confirm the sampler is otherwise identical and uses the same process tree,
# home, command line and engine settings in both trials.
python3 -IB - "$work/src" <<'PY'
from pathlib import Path
import sys
file=Path('tests/compare/process.mjs')
line='    observe:handler=>child.stderr.on(\'data\',handler),\n'
instrumented=(Path('report-tools')/file).read_text()
assert instrumented.count(line)==1
assert instrumented.replace(line,'')==file.read_text()
f=Path(sys.argv[1])/'macos/Browser.m'
source=f.read_text()
target='static void refreshNow(void) {'
assert source.count(target)==1
f.write_text(source.replace(target,'''#if !defined(BROWSY_BACKGROUND) || !defined(BROWSY_PAUSE_REFRESH)
#error Polling comparison requires the temporary background test bundle
#endif
#include <time.h>
#include <inttypes.h>
static void refreshBody(void);
static void refreshNow(void) {
    static uint64_t first, sequence;
    uint64_t start=clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW);
    if (!first) first=start;
    // Both cases build and attach the complete sidebar during warmup.
    // The only intervention skips later automatic updates for 3 visits.
    BOOL paused=BROWSY_PAUSE_REFRESH && start-first>15*NSEC_PER_SEC && hasVisibleRail;
    uint64_t stamp=clock_gettime_nsec_np(CLOCK_REALTIME)/1000;
    if (!paused) refreshBody();
    uint64_t elapsed=clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)-start;
    fprintf(stderr,"RAIL_SAMPLE %" PRIu64 " %" PRIu64 " %" PRIu64 " %d %d.\\n",
            ++sequence,stamp,elapsed,(int)paused,(int)hasVisibleRail);
}
static void refreshBody(void) {'''))
PY
variant() {
    local target="$work/$1.app"
    cp -cR ".build/Browsy Agent.app" "$target"
    (cd "$work/src"; ./scripts/link.sh "$target" --background "-DBROWSY_PAUSE_REFRESH=$2")
    codesign --verify --strict --deep "$target"
}
variant 'Measured' 0
variant 'Paused' 1
git diff --exit-code
git diff --cached --exit-code
