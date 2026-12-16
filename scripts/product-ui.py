"""Install verified product artwork and the About page before signing."""
import gzip
from hashlib import sha256
from pathlib import Path
import plistlib
import re
import runpy
import struct
import sys


datapack = runpy.run_path(str(Path(__file__).with_name("branding.py")))
unpack, pack = datapack["unpack"], datapack["pack"]


def scaled(suffix):
    # These include the title art for light and dark backgrounds. ID 29273
    # aliases the small product icon at 356 in both original scale packs.
    small = "icon_16x16" + suffix
    return {
        356: small, 13294: small, 13304: "icon_32x32" + suffix,
        13309: "Browsy-light" + suffix, 13310: "Browsy-dark" + suffix,
        29271: "Browsy-large-light" + suffix, 29272: "Browsy-large-dark" + suffix,
        29273: small,
    }


# Verified against v1.101.63. Pin the selected IDs and their original bytes
# together. Leave service artwork, channel badges and Shields states alone.
PACKS = {
    "chrome_100_percent.pak": (scaled(".png"),
        "2fa1cecc89de0868f1ce3e4abc78196508d4b6c229513817b7e3d52e6faef0cc"),
    "chrome_200_percent.pak": (scaled("@2x.png"),
        "c49396d89771188d67e68d8ccf457223af67904837482a9b2f08cc3a8a02f17a"),
    "resources.pak": ({336: "icon_128x128.png", 13150: "icon_32x32@2x.png", 13151: "icon_256x256.png"},
        "6e97ea61f4f6f4c5f3a4a3dcaafe557f6e82d7be64f053427858cdfdaa34bdb6"),
}
ORIGINAL_PNG = "285a014d7b1289ff50e151da59b3fdac7f64bc71b49290cd828a9f186061de6f"
ORIGINAL_ICNS = "a2099b7d16f22c0ee261e4bf233f4ce88d83c3ba123bb0dfccb2a960f97033bf"
SETTINGS = "22a7193a5568217b0bc512a9db4b15c8c9b1d488fc0be4951545660ac50bf2b5"


def about_page(data, version):
    # The upstream page builds its version label in JavaScript and invokes
    # the vendor updater removed by build.sh. Keep Chromium's engine version,
    # attribution, OS support warnings and management links intact.
    if not re.fullmatch(r"\d+\.\d+\.\d+", version, re.ASCII):
        raise ValueError("Invalid Browsy version")
    if sha256(data).hexdigest() != SETTINGS:
        raise ValueError("Review the updated Settings resource before building")
    source = gzip.decompress(data).decode()
    edits = [
        # Leave one keyboard focus target for release notes. The original
        # wrapper and its first child were links with the same ID and URL.
        ('const wrapper=document.createElement("a");wrapper.setAttribute("id","release-notes");'
         'wrapper.setAttribute("target","_blank");wrapper.setAttribute("rel","noopener noreferrer");'
         'wrapper.setAttribute("href","https://brave.com/latest/");const parent=version.parentNode;',
         'const wrapper=document.createElement("div");const parent=version.parentNode;'),
        ('wrapper.setAttribute("href","https://brave.com/latest/")',
         'wrapper.setAttribute("href","https://getbrowsy.web.app/")'),
        ('wrapper.textContent=`Brave ${braveVersion} ${build}`', f'wrapper.textContent="Browsy {version}"'),
        ('v $i18n{braveProductVersion}</span>', f'v {version}</span>'),
        ('this.aboutBrowserProxy_.refreshUpdateStatus()', ''),
        ('this.aboutBrowserProxy_.openHelpPage()',
         'window.open("https://github.com/josancamon19/browsy-releases#everyday-use","_blank","noopener,noreferrer")'),
        # Make the upstream attribution distinct from the Browsy source link.
        ('<div class="secondary">$i18n{aboutProductTitle}</div>',
         '<a href="https://github.com/josancamon19/browsy-releases" target="_blank" '
         'rel="noopener noreferrer">Browsy source code</a></div>'
         '<details id="engineCredits"><summary>Engine credits and licenses</summary><div class="info-section">'),
        ('$i18nRaw{aboutProductLicense}</div>\n    </div>',
         '$i18nRaw{aboutProductLicense}</div>\n    </div></details>'),
    ]
    for original, replacement in edits:
        if source.count(original) != 1:
            raise ValueError("Unexpected About page content")
        source = source.replace(original, replacement)
    return gzip.compress(source.encode(), compresslevel=9, mtime=0)


def dimensions(data):
    if len(data) < 24 or not data.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"):
        raise ValueError("Expected a PNG image")
    return struct.unpack_from(">II", data, 16)


def replace_pack(data, targets, expected, artwork, about_version=None):
    records = unpack(data)
    digest = sha256()
    for key, name in sorted(targets.items()):
        original = records.get(key, b"")
        digest.update(struct.pack(">HI", key, len(original)) + original)
        if dimensions(original) != dimensions(artwork[name]):
            raise ValueError(f"Wrong dimensions for {name} at resource {key}")
        records[key] = artwork[name]
    if digest.hexdigest() != expected:
        raise ValueError("Product images changed. Review the pinned engine artwork.")
    if about_version is not None:
        records[17516] = about_page(records[17516], about_version)
    return pack(records)


def apply(bundle, iconset):
    bundle, iconset = bundle.resolve(strict=True), iconset.resolve(strict=True)
    stage = iconset.parent
    if (stage.parent.name != "dist" or not stage.name.startswith(".build.")
            or iconset.name != "Browsy.iconset" or bundle != stage / "Browsy.app/Contents"):
        raise ValueError("Expected a staged Browsy app and iconset")

    def read(path):
        if (path.is_symlink() or not path.resolve(strict=True).is_relative_to(stage)
                or not path.is_file() or path.stat().st_nlink != 1):
            raise ValueError(f"Unexpected resource link at {path.name}")
        return path.read_bytes()

    framework = bundle / "Frameworks/Brave Browser Framework.framework"
    resources = framework / "Resources"
    names = {name for targets, _ in PACKS.values() for name in targets.values()}
    artwork = {name: read((iconset if name.startswith("icon_") else stage) / name) for name in names}
    logo = resources / "product_logo_32.png"
    if sha256(read(logo)).hexdigest() != ORIGINAL_PNG:
        raise ValueError("Unexpected standalone product logo")
    changes = {logo: artwork["icon_32x32.png"]}
    version = plistlib.loads(read(bundle / "Info.plist"))["BrowsyReleaseVersion"]
    for filename, (targets, expected) in PACKS.items():
        path = resources / filename
        changes[path] = replace_pack(read(path), targets, expected, artwork,
                                     version if filename == "resources.pak" else None)

    icon = read(bundle / "Resources/Browsy.icns")
    if len(icon) <= 8 or icon[:8] != struct.pack(">4sI", b"icns", len(icon)):
        raise ValueError("Invalid Browsy.icns")
    # macOS prefers an asset catalog name over the helper's icon file.
    for name in ("Alerts", "Aperitif Alerts"):
        helper = framework / f"Helpers/Brave Browser Helper ({name}).app/Contents"
        path = helper / "Info.plist"
        data = read(path)
        info = plistlib.loads(data)
        if info.get("CFBundleIconFile") != "app.icns" or info.pop("CFBundleIconName", None) != "AppIcon":
            raise ValueError(f"Unexpected {name} helper icon configuration")
        fmt = plistlib.FMT_BINARY if data.startswith(b"bplist") else plistlib.FMT_XML
        changes[path] = plistlib.dumps(info, fmt=fmt, sort_keys=False)
        changes[helper / "Resources/app.icns"] = icon
    changes[bundle / "Resources/app.icns"] = icon

    # Validate the entire selection before changing any file.
    for path in changes:
        if path.name == "app.icns" and sha256(read(path)).hexdigest() != ORIGINAL_ICNS:
            raise ValueError("Unexpected app icon. Review the engine before building.")
    for path, data in changes.items():
        path.write_bytes(data)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: product-ui.py BUNDLE_CONTENTS ICONSET")
    apply(Path(sys.argv[1]), Path(sys.argv[2]))
