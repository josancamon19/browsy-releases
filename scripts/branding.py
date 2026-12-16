"""Set the Mac permission text and stable storage service before signing."""
import mmap
import pathlib
import sys

# This is a literal in the engine, not an Info.plist setting. It must never
# fall back to a different product's storage service, even after an update.
framework = pathlib.Path(sys.argv[1]).resolve()
if framework.parent.name != "Frameworks" or framework.parents[2].name != "Browsy.app":
    raise SystemExit("Only a staged Browsy framework can be branded")
before = b"\0Brave Safe Storage\0"
# Existing profiles depend on this internal identifier. Renaming it with
# the app would give Chromium a different key for passwords and cookies.
after = b"\0JBrowse Encryption\0"
with (framework / "Brave Browser Framework").open("r+b") as binary:
    with mmap.mmap(binary.fileno(), 0) as data:
        at = data.find(before)
        if at < 0 or data.rfind(before) != at or len(before) != len(after):
            raise SystemExit("Unexpected engine storage label. Review this version before building.")
        data[at:at + len(before)] = after

# Localized macOS prompts should name the app requesting access. Preserve
# upstream attribution and copyright strings verbatim.
resources = framework.parents[1] / "Resources"


def brand(line):
    if line.startswith('CFBundleGetInfoString = '):
        return line.replace("Brave Browser", "Browsy", 1)
    if "UsageDescription = " in line or line.startswith('"Chromium Shortcut"'):
        return line.replace("Brave Browser", "Browsy").replace("Brave", "Browsy")
    return line


for strings in resources.glob("*.lproj/InfoPlist.strings"):
    lines = strings.read_text(encoding="utf-8").splitlines(keepends=True)
    strings.write_text("".join(map(brand, lines)), encoding="utf-8")
