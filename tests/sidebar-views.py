"""Measure two sidebar views with four generated tabs each, without launching a browser."""
import argparse
import json
from pathlib import Path
import shutil
from statistics import median
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]
CURRENT = ROOT / "target/release/libbrowsy.a"
TOOLS = ROOT / "dist/Browsy.app/Contents/Resources/Browsy"


def library(projects):
    entries = [dict(id=2, parent=0, name="From Arc", url=None, collapsed=True),
               dict(id=3, parent=2, name="Work", url=None)]
    for i in range(projects):
        folder = 4 + 2 * i
        entries.append(dict(id=folder, parent=3, name=f"Project {i}", url=None))
        entries.append(dict(id=folder + 1, parent=folder, name="Saved", url=f"https://test.invalid/{i}"))
    return json.dumps(dict(next=len(entries) + 2, entries=entries))


def environment(work, home):
    return dict(PATH="/usr/bin:/bin", HOME=str(home), CFFIXED_USER_HOME=str(home), TMPDIR=str(work))


def measure(work, name, fixture, projects):
    with tempfile.TemporaryDirectory(prefix="browsy-agent.", dir=work) as profile:
        (Path(profile) / "Sidebar.json").write_text(fixture, encoding="utf-8")
        env = environment(work, profile)
        env["BROWSY_FOLDERS"] = str(projects + 2)  # From Arc and Work
        if name == "before":
            env["BROWSY_BASELINE"] = "1"
        result = subprocess.run([work / "MacOS" / name, "--agent", profile], env=env, cwd=work,
                                check=True, text=True, stdout=subprocess.PIPE, timeout=45)
    rows = [tuple(map(int, line.split())) for line in result.stdout.splitlines()]
    if ([index for index, _, _ in rows] != list(range(33)) or
            any(size <= 0 or ns <= 0 for _, size, ns in rows)):
        raise SystemExit(f"Invalid {name} samples")
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", nargs="?", type=Path, help="Earlier local release libbrowsy.a")
    args = parser.parse_args()
    archives = {}
    if args.before:
        if args.before.suffix != ".a" or not args.before.is_file():
            parser.error("Supply a local static archive for the earlier build")
        archives["before"] = args.before.resolve()
    if not CURRENT.is_file() or not all((TOOLS / f).is_file() for f in ("manifest.json", "trackers.json")):
        parser.error("Run make build first")
    archives["current"] = CURRENT
    with tempfile.TemporaryDirectory(prefix="browsy-views.", dir="/tmp") as directory:
        work = Path(directory).resolve()
        (work / "MacOS").mkdir()
        shutil.copytree(TOOLS, work / "Resources/Browsy", symlinks=True)
        for name, archive in archives.items():
            subprocess.run(["xcrun", "--no-cache", "clang", "-std=gnu17", "-arch", "arm64",
                            "-mmacosx-version-min=15.0", "-fobjc-arc", "-O2", "-Wall", "-Wextra",
                            "-Wno-unused-parameter", ROOT / "tests/SidebarViews.m", archive,
                            "-framework", "Foundation", "-o", work / "MacOS" / name],
                           cwd=work, env=environment(work, work), check=True, timeout=90)
        print("Two views with four tabs each. Median times in ms.")
        print("Build      Project folders   First bytes   First (4)   Warm (128)")
        for projects in (6, 250, 4000):
            fixture = library(projects)
            samples = {name: [] for name in archives}
            for trial in range(4):
                for name in (archives if trial % 2 == 0 else reversed(archives)):
                    samples[name].extend(measure(work, name, fixture, projects))
            for name, rows in samples.items():
                sizes = {size for index, size, _ in rows if index == 0}
                if len(sizes) != 1:
                    raise SystemExit(f"Inconsistent first reply sizes for {name}")
                first = median(ns for index, _, ns in rows if index == 0) / 1e6
                warm = median(ns for index, _, ns in rows if index > 0) / 1e6
                print(f"{name:<10} {projects:15} {sizes.pop():13} {first:11.4f} {warm:12.4f}")


if __name__ == "__main__":
    main()
