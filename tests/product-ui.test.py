"""Offline artwork checks. The engine cache, when available, is read-only."""
import gzip
from hashlib import sha256
import importlib.util
import json
import os
from pathlib import Path
import plistlib
import struct
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
# make update verifies a staged candidate before replacing engine.json.
PIN = Path(os.environ.get("BROWSY_CANDIDATE") or ROOT / "engine.json")
ENGINE = ROOT / ".build" / json.loads(PIN.read_bytes())["release"]
spec = importlib.util.spec_from_file_location("icons", ROOT / "scripts/product-ui.py")
icons = importlib.util.module_from_spec(spec)
spec.loader.exec_module(icons)
FRAMEWORK = Path("Frameworks/Brave Browser Framework.framework")
PINNED = ENGINE / "Brave Browser.app/Contents" / FRAMEWORK / "Resources"

# The two 2x backgrounds have different canvas sizes in the original artwork.
SIZES = {
    "Browsy-light.png": (70, 22), "Browsy-dark.png": (70, 22),
    "Browsy-light@2x.png": (142, 44), "Browsy-dark@2x.png": (126, 39),
    "Browsy-large-light.png": (154, 48), "Browsy-large-dark.png": (184, 58),
    "Browsy-large-light@2x.png": (309, 96), "Browsy-large-dark@2x.png": (368, 114),
    "icon_16x16.png": (16, 16), "icon_16x16@2x.png": (32, 32),
    "icon_32x32.png": (32, 32), "icon_32x32@2x.png": (64, 64),
    "icon_128x128.png": (128, 128), "icon_256x256.png": (256, 256),
}


def header(name):
    # Only the PNG header and distinct payloads are needed for these fixtures.
    return b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" + struct.pack(">II", *SIZES[name])


ART = {name: header(name) + name.encode() for name in SIZES}


class ProductIcons(unittest.TestCase):
    def test_staged_bundle(self):
        with tempfile.TemporaryDirectory() as temp:
            stage = Path(temp) / "dist/.build.test"
            bundle = stage / "Browsy.app/Contents"
            iconset = stage / "Browsy.iconset"
            framework = bundle / FRAMEWORK
            resources = framework / "Resources"
            resources.mkdir(parents=True)
            iconset.mkdir()
            (bundle / "Resources").mkdir()
            (bundle / "Info.plist").write_bytes(plistlib.dumps({"BrowsyReleaseVersion": "1.2.3"}))
            for name, data in ART.items():
                ((iconset if name.startswith("icon_") else stage) / name).write_bytes(data)
            icns = b"icns\0\0\0\x0bnew"
            old = b"icns\0\0\0\x0bold"
            (bundle / "Resources/Browsy.icns").write_bytes(icns)
            (bundle / "Resources/app.icns").write_bytes(old)
            logo = resources / "product_logo_32.png"
            logo.write_bytes(header("icon_32x32.png") + b"old")
            info = {"CFBundleIconFile": "app.icns", "CFBundleIdentifier": "com.example.helper"}
            helpers = []
            for label in ("Alerts", "Aperitif Alerts"):
                helper = framework / f"Helpers/Brave Browser Helper ({label}).app/Contents"
                (helper / "Resources").mkdir(parents=True)
                (helper / "Resources/app.icns").write_bytes(old)
                (helper / "Info.plist").write_bytes(plistlib.dumps(dict(info, CFBundleIconName="AppIcon")))
                helpers.append(helper)

            fixtures = {}
            for filename, (targets, _) in icons.PACKS.items():
                records = {key: header(name) + b"old" for key, name in targets.items()}
                selection = b"".join(struct.pack(">HI", key, len(data)) + data
                                     for key, data in sorted(records.items()))
                fixtures[filename] = (targets, sha256(selection).hexdigest())
                # One unrelated alias and one opaque payload must survive.
                records[31000] = records[min(records)]
                records[31001] = b"\0\xff"
                if filename == "resources.pak":
                    records[17516] = b"old settings"
                (resources / filename).write_bytes(icons.pack(records))
            with patch.dict(icons.PACKS, fixtures), \
                    patch.object(icons, "ORIGINAL_PNG", sha256(logo.read_bytes()).hexdigest()), \
                    patch.object(icons, "ORIGINAL_ICNS", sha256(old).hexdigest()), \
                    patch.object(icons, "about_page", return_value=b"new settings") as about:
                with self.assertRaisesRegex(ValueError, "staged"):
                    icons.apply(bundle.parent, iconset)
                # A late failure must leave even the earliest targets intact.
                app = bundle / "Resources/app.icns"
                app.write_bytes(b"changed")
                with self.assertRaisesRegex(ValueError, "app icon"):
                    icons.apply(bundle, iconset)
                self.assertEqual(logo.read_bytes(), header("icon_32x32.png") + b"old")
                app.write_bytes(old)
                icons.apply(bundle, iconset)
                about.assert_called_with(b"old settings", "1.2.3")
            self.assertEqual(logo.read_bytes(), ART["icon_32x32.png"])
            self.assertEqual(app.read_bytes(), icns)
            for helper in helpers:
                self.assertEqual((helper / "Resources/app.icns").read_bytes(), icns)
                self.assertEqual(plistlib.loads((helper / "Info.plist").read_bytes()), info)
            records = icons.unpack((resources / "resources.pak").read_bytes())
            self.assertEqual(records[336], ART["icon_128x128.png"])
            self.assertEqual(records[13150], ART["icon_32x32@2x.png"])
            self.assertEqual(records[13151], ART["icon_256x256.png"])
            self.assertEqual(records[17516], b"new settings")
            for scale, suffix in ((100, ".png"), (200, "@2x.png")):
                records = icons.unpack((resources / f"chrome_{scale}_percent.pak").read_bytes())
                for key, name in ((13309, "Browsy-light"), (13310, "Browsy-dark"),
                                  (29271, "Browsy-large-light"), (29272, "Browsy-large-dark"),
                                  (356, "icon_16x16"), (29273, "icon_16x16"),
                                  (13294, "icon_16x16"), (13304, "icon_32x32")):
                    self.assertEqual(records[key], ART[name + suffix])
                self.assertEqual(records[31000], header("icon_16x16" + suffix) + b"old")
                self.assertEqual(records[31001], b"\0\xff")

    def test_rejects_wrong_size_or_new_artwork_at_the_same_id(self):
        original = icons.pack({1: ART["Browsy-light.png"]})
        with self.assertRaisesRegex(ValueError, "dimensions"):
            icons.replace_pack(original, {1: "Browsy-light@2x.png"}, "", ART)
        with self.assertRaisesRegex(ValueError, "changed"):
            icons.replace_pack(original, {1: "Browsy-dark.png"}, "0" * 64, ART)

    def test_unknown_settings_and_invalid_versions_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "version"):
            icons.about_page(b"", '1.0.0"')
        with self.assertRaisesRegex(ValueError, "Settings"):
            icons.about_page(b"unexpected settings", "1.2.3")

    @unittest.skipUnless(PINNED.is_dir(), "Run make engine to check the Settings resource")
    def test_about_page(self):
        original = icons.unpack((PINNED / "resources.pak").read_bytes())[17516]
        updated = icons.about_page(original, "1.2.3")
        self.assertEqual(icons.about_page(original, "1.2.3"), updated)
        source = gzip.decompress(updated).decode()
        self.assertIn('wrapper.textContent="Browsy 1.2.3"', source)
        self.assertIn("v 1.2.3</span>", source)
        self.assertEqual(source.count('wrapper.setAttribute("href","https://getbrowsy.web.app/")'), 1)
        self.assertIn('<details id="engineCredits">', source)
        self.assertIn('>Browsy source code</a>', source)
        credits = source.split('<details id="engineCredits">', 1)[1].split('</details>', 1)[0]
        self.assertIn('$i18n{aboutProductCopyright}', credits)
        self.assertIn('$i18nRaw{aboutProductLicense}', credits)
        self.assertNotIn('this.aboutBrowserProxy_.refreshUpdateStatus()', source)
        for label in ("aboutProductCopyright", "aboutObsoleteSystem", "aboutProductLicense"):
            self.assertEqual(source.count(label), gzip.decompress(original).decode().count(label))

    @unittest.skipUnless(PINNED.is_dir(), "Run make engine to check the pinned images")
    def test_pinned_artwork(self):
        self.assertEqual(sha256((PINNED / "product_logo_32.png").read_bytes()).hexdigest(), icons.ORIGINAL_PNG)
        for filename, (targets, digest) in icons.PACKS.items():
            data = (PINNED / filename).read_bytes()
            expected = icons.unpack(data)
            expected.update({key: ART[name] for key, name in targets.items()})
            actual = icons.unpack(icons.replace_pack(data, targets, digest, ART))
            self.assertTrue(actual == expected, filename)


if __name__ == "__main__":
    unittest.main()
