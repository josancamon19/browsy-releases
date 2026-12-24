"""Generate only the explicitly public files for one verified release."""
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys


def check(condition, message):
    if not condition:
        raise SystemExit(message)


def notices(engine):
    # Include the framework customization sources alongside the upstream URLs
    # so the changes remain available with every set of notices.
    parts = [
        "Browsy for Mac — third-party notices",
        "Brave Browser Framework " + engine + "\nMozilla Public License 2.0\n"
        "https://www.mozilla.org/MPL/2.0/\n"
        "https://github.com/brave/brave-core/tree/" + engine + "\n"
        "See chrome://credits in Browsy for Chromium license information.",
        "Source of modifications to the above framework (MPL 2.0)\n\n"
        + "\n\n".join(name + "\n\n" + Path(name).read_text(encoding="utf-8") for name in (
            "scripts/branding.py", "scripts/product-ui.py", "scripts/icon.m",
            "extension/mark.svg", "Resources/mark16.svg", "scripts/build.sh")),
        "Rust dependencies",
    ]
    data = subprocess.check_output(["cargo", "metadata", "--locked", "--offline", "--format-version", "1"])
    for package in json.loads(data)["packages"]:
        if not package["source"]:
            continue
        path = Path(package["manifest_path"]).parent
        files = sorted(p for p in path.iterdir() if p.name.upper().startswith(("LICENSE", "NOTICE", "COPYING"))
                       and p.is_file() and not p.is_symlink())
        check(files, "Missing dependency license for " + package["name"])
        parts.append(f"{package['name']} {package['version']}  ({package['license']})")
        for file in files:
            parts.append(file.read_text(encoding="utf-8"))
    return "\n\n".join(parts) + "\n"


def stage(out, image, version, mode):
    check(re.fullmatch(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)", version),
          "Expected a numeric release version such as 1.0.0")
    check(mode in {"local", "notarized"}, "Unknown release channel")
    check(out.is_dir() and not out.is_symlink() and not any(out.iterdir()), "Expected empty staging directory")
    check(image.name == "Browsy-arm64.dmg" and image.is_file() and not image.is_symlink(), "Invalid image path")
    length = image.stat().st_size
    check(0 < length < 2_000_000_000, "Unexpected disk image size")
    checksum = image.with_suffix(".dmg.sha256")
    digest = hashlib.sha256()
    with image.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    check(not checksum.is_symlink() and checksum.read_bytes() == f"{digest.hexdigest()}  {image.name}\n".encode(),
          "Invalid disk image checksum")
    engine = json.loads(Path("engine.json").read_bytes())["release"]
    check(re.fullmatch(r"v[0-9]+(?:\.[0-9]+){2,3}", engine), "Unexpected engine version")
    local = mode == "local"
    guidance = """<details id="opening">
      <summary>Mac can’t verify Browsy?</summary>
      <div class="help" id="first-open">
        <p>This test build hasn’t been notarized by Apple. <strong>Stop if macOS reports damage or malware.</strong> If you’re unsure where the file came from or whether it was changed, don’t open it.</p>
        <p>For an unverified developer warning, read <a href="https://support.apple.com/en-us/102445">Apple’s safety guidance</a>. Only continue if you trust this download.</p>
        <ol>
          <li>Try opening <strong>Browsy</strong> from Applications once, then dismiss the warning.</li>
          <li>Open <strong>System Settings → Privacy &amp; Security</strong>. Scroll down to Security.</li>
          <li>Look for <strong>Browsy</strong>. If macOS offers <strong>Open Anyway</strong> for that app, select it and confirm the prompt.</li>
        </ol>
        <p>On a managed Mac, ask your administrator if this option is unavailable.</p>
      </div>
    </details>""" if local else ""
    values = {
        "SIZE": f"{length / 1_000_000:.1f} MB", "VERSION": version, "ENGINE": engine,
        "STATUS": "Test build, not notarized by Apple." if local else "Notarized by Apple.",
        "GUIDANCE": guidance,
    }
    values.update(json.loads(subprocess.check_output(["node", "scripts/performance-site.mjs"])))
    (out / "licenses.txt").write_text(notices(engine), encoding="utf-8")
    guide = out / "migrate"
    guide.mkdir()
    for filename in ("welcome.png", "backup-review.png", "success.png", "protected-arc.png"):
        source = Path("docs/migration") / filename
        check(source.is_file() and not source.is_symlink(), "Missing setup screenshot " + filename)
        shutil.copyfile(source, guide / filename)
    shutil.copyfile("web/migrate/guide.css", guide / "guide.css")
    for filename in ("index.html", "credits.html", "performance.html", "migrate/index.html"):
        body = (Path("web") / filename).read_text(encoding="utf-8")
        for name, value in values.items():
            body = body.replace(f"@@{name}@@", str(value))
        check("@@" not in body, "Unknown template field")
        (out / filename).write_text(body, encoding="utf-8")
    for file in (image, checksum, Path("web/style.css"), Path("web/performance.css")):
        shutil.copyfile(file, out / file.name)


if __name__ == "__main__":
    stage(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], sys.argv[4])
