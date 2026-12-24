"""Offline locale checks. Never sign, launch, or write an engine bundle."""
from hashlib import sha256
import importlib.util
import json
import os
from pathlib import Path
import plistlib
import struct
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
# make update verifies a staged candidate before replacing engine.json.
PIN = Path(os.environ.get("BROWSY_CANDIDATE") or ROOT / "engine.json")
ENGINE = ROOT / ".build" / json.loads(PIN.read_bytes())["release"]
spec = importlib.util.spec_from_file_location("branding", ROOT / "scripts/branding.py")
branding = importlib.util.module_from_spec(spec)
spec.loader.exec_module(branding)
PINNED = (ENGINE / "Brave Browser.app/Contents/Frameworks" /
          "Brave Browser Framework.framework/Resources/en.lproj/locale.pak")


class BrandingTests(unittest.TestCase):
    # Independent wire fixture: resource 7 aliases entry 0 (ID 3).
    sample = (struct.pack("<IB3xHH", 5, 1, 2, 1) +
              struct.pack("<HIHIHIHH", 3, 34, 9, 44, 0, 47, 7, 0) + b"Open Brave\0\xffA")

    def test_split_alias_and_recompute_offsets(self):
        records = {3: b"Open Brave", 7: b"Open Brave", 9: b"\0\xffA"}
        self.assertEqual(branding.unpack(self.sample), records)
        self.assertEqual(branding.pack(records), self.sample)
        result = branding.localized(self.sample, {3})
        self.assertEqual(result, struct.pack("<IB3xHH", 5, 1, 3, 0) +
                         struct.pack("<HIHIHIHI", 3, 36, 7, 47, 9, 57, 0, 60) +
                         b"Open BrowsyOpen Brave\0\xffA")
        self.assertEqual(branding.localized(result, {3}), result)

    def test_invalid_data_is_rejected_before_repacking(self):
        for offset, value in [(0, 4), (4, 2), (12, 0), (14, 35), (18, 2), (20, 32),
                              (24, 1), (26, 46), (30, 3), (32, 2)]:
            with self.subTest(offset=offset):
                data = bytearray(self.sample)
                data[offset] = value
                with self.assertRaises(ValueError):
                    branding.unpack(bytes(data))
        for data in (b"", self.sample[:12], self.sample[:-1]):
            with self.assertRaises(ValueError):
                branding.unpack(data)

    def test_preserve_services_attribution_and_identifiers(self):
        fixed = [b"Brave", b"Set Brave as default", b"Change back to Brave?", b"Welcome to Brave Search",
                 b"About Brave Software Inc.", b"Open Brave Wallet", b"About Brave Sync",
                 b"Open Brave Rewards", b"Open Brave VPN", b"Open Brave News",
                 b"Open Brave Shields", b"Open Brave Browser (Copyright The Brave Authors)",
                 b"Brave is a registered trademark", b"Brave is open source",
                 b"Feedback will be sent to Brave", b"Brave is available under this license",
                 b"Brave is part of Brave Software", b"Brave unknown label",
                 b"Brave will be used as the search engine in the address bar.",
                 b"Set Brave as the default search engine?", b"Brave is your search engine",
                 b"Make Brave your search engine in Brave settings",
                 b"Brave uses $1 as a DEX aggregator.", b"Brave uses Brave servers.",
                 b"Let Brave browse for you", b"Brave reset your Brave account",
                 b"Help improve security by sharing data with Brave",
                 b'Go to <a href="$1">Brave help</a>', b"Brave Advanced Protection Program",
                 b"brave://settings/privacy", b"Open Brave\0raw", b"\x1f\x8bOpen Brave"]
        pack = branding.pack(dict(enumerate(fixed, 1)))
        self.assertEqual(branding.product_ids(pack), set())
        self.assertEqual(branding.localized(pack, set()), pack)
        self.assertFalse(branding.product_ids(branding.pack({8890: b"Change back to Brave?"})))

        technical = (b'<a href="brave://settings/Brave" id="Brave">Brave</a> '
                     b'https://example.test/Brave?app=Brave footerBraveLink Brave.app '
                     b'com.Brave.identifier --Brave-flag Brave Browser.app $i18n{Brave}')
        app = b"Open $1Brave Settings$2 " + technical
        data = branding.pack({1: app})
        output = branding.localized(data, branding.product_ids(data))
        self.assertEqual(branding.unpack(output)[1],
                         b"Open $1Browsy Settings$2 " + technical.replace(b">Brave<", b">Browsy<"))

    def test_browser_prompts_do_not_depend_on_resource_numbers(self):
        messages = [
            "Brave reset these settings",
            "These settings were changed from outside of Brave. To protect you, Brave reset them.",
            "Your search engine was changed from outside of Brave. "
            "To protect you, Brave reset it to its original default. $1",
            "$1 wants to restore your Brave settings. This resets your search engine.",
            "You can change your search engine anytime in Brave’s settings.",
            "This is a secondary installation of Brave, and cannot be made your default browser.",
            "To protect your data, let Brave remove permissions from sites you haven't visited recently.",
            "Brave regularly checks to make sure your browser has the safest settings.",
            "Please specify a different profile directory or use a newer version of Brave.",
            "Get easy access by setting Brave as your default browser.",
            "Brave restored your tabs from your last session.",
            "Brave thinks you don't want notifications from this site.",
            "An external app wants full control over this Brave session to debug it.",
            "Brave &Labs…",
        ]
        records = {k: text.encode() for k, text in enumerate(messages, 300)}
        pack = branding.pack(records)
        after = branding.unpack(branding.localized(pack, branding.product_ids(pack)))
        for key, original in records.items():
            self.assertEqual(after[key], original.replace(b"Brave", b"Browsy"))

    def test_english_context_controls_translations_and_empty_variants(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)

            def locale(lang, records):
                path = root / (lang + ".lproj") / "locale.pak"
                path.parent.mkdir()
                path.write_bytes(branding.pack({k: v.encode() for k, v in records.items()}))
                return path

            en = locale("en", {1: "About &Brave", 2: "Open Brave Search", 3: "Brave Settings",
                               4: "Relaunch Brave", 5: "Welcome to Brave Browser",
                               6: "Brave reset these settings"})
            other = locale("other", {1: "Brave", 2: "Brave", 3: "Brave-Einstellungen",
                                     4: "Braveを再起動", 5: "ברוכים הבאים ל-Brave",
                                     6: "Brave a réinitialisé ces paramètres"})
            empty = locale("en_NEUTER", {})
            top = root / "brave_resources.pak"
            top.write_bytes(self.sample)
            branding.brand_locales(root)
            self.assertEqual(branding.unpack(en.read_bytes())[5], b"Welcome to Browsy")
            self.assertEqual({k: v.decode() for k, v in branding.unpack(other.read_bytes()).items()},
                             {1: "Browsy", 2: "Brave", 3: "Browsy-Einstellungen",
                              4: "Browsyを再起動", 5: "ברוכים הבאים ל-Browsy",
                              6: "Browsy a réinitialisé ces paramètres"})
            self.assertEqual(empty.read_bytes(), branding.pack({}))
            self.assertEqual(top.read_bytes(), self.sample)

    def test_mac_attribution(self):
        notice = 'Copyright © 2026 The Brave Authors.'
        label = 'CFBundleGetInfoString = "Brave Browser 1.2.3, ' + notice + '";'
        self.assertEqual(branding.brand(label), label.replace("Brave Browser", "Browsy"))
        copyright_line = 'NSHumanReadableCopyright = "' + notice + '";'
        self.assertEqual(branding.brand(copyright_line), copyright_line)

    def test_mac_permission_prompts_have_base_and_english_strings_and_keep_translations(self):
        uses = {"NSCameraUsageDescription": "camera", "NSMicrophoneUsageDescription": "microphone",
                "NSAudioCaptureUsageDescription": "system audio",
                "NSWebBrowserPublicKeyCredentialUsageDescription": "passkey",
                "NSBluetoothAlwaysUsageDescription": "nearby"}
        with tempfile.TemporaryDirectory() as directory:
            contents = Path(directory)
            plist = contents / "Info.plist"
            original = {"CFBundleName": "Browsy", "NSBluetoothPeripheralUsageDescription": "Bluetooth"}
            plist.write_bytes(plistlib.dumps(dict(original, NSCameraUsageDescription="Old")))
            for lang in ("en", "en_GB", "es"):
                path = contents / "Resources" / (lang + ".lproj") / "InfoPlist.strings"
                path.parent.mkdir(parents=True)
                value = "Permitir a Brave" if lang == "es" else "Allow Brave"
                path.write_text("".join(f'{key} = "{value}";\n' for key in uses) +
                                'NSBluetoothPeripheralUsageDescription = "Bluetooth";\n')
            branding.brand_prompts(contents)
            info = plistlib.loads(plist.read_bytes())
            self.assertEqual(set(info), set(original) | set(uses))
            for key, value in original.items():
                self.assertEqual(info[key], value)
            for key, purpose in uses.items():
                self.assertIn("Browsy", info[key])
                self.assertIn(purpose, info[key])
            for path in (contents / "Resources").glob("*.lproj/InfoPlist.strings"):
                lines = path.read_text().splitlines()
                self.assertEqual(len(lines), len(uses) + 1)
                for key in uses:
                    expected = "Permitir a Browsy" if path.parent.name == "es.lproj" else info[key]
                    self.assertIn(f'{key} = "{expected}";', lines)
                self.assertIn('NSBluetoothPeripheralUsageDescription = "Bluetooth";', lines)

    def test_pinned_english(self):
        if not PINNED.is_file():
            self.skipTest("Run make engine to check the pinned English pack")
        data = PINNED.read_bytes()
        self.assertEqual(sha256(data).hexdigest(), branding.REVIEWED_ENGLISH,
                         "Review the English product and Shields aliases before updating the pack digest")
        before = branding.unpack(data)
        self.assertEqual(struct.unpack_from("<IB3xHH", data), (5, 1, 15943, 3079))
        self.assertEqual(branding.pack(before), data)
        updated = branding.localized(data, branding.product_ids(data))
        after = branding.unpack(updated)
        self.assertEqual(before.keys(), after.keys())
        self.assertEqual(after[57408], before[57409])
        self.assertEqual(after[57408], b"Shields")
        for key in (53453, 53455, 57410, 57435, 57483, 57493, 57494):
            self.assertEqual(after[key], before[key].replace(b"Brave Shields", b"Shields"))
        self.assertEqual(sum(value != after[key] for key, value in before.items()), 777)
        for key, text in {102: b"Browsy", 103: b"Browsy", 265: b"Customize and control Browsy",
                          302: b"About &Browsy", 801: b"About Browsy", 961: b"$1 - Browsy",
                          5633: b"Browsy reset these settings",
                          5634: (b"These settings were changed from outside of Browsy. "
                                 b"To protect you, Browsy reset them."),
                          8890: b"Change back to Browsy?",
                          54015: b"Browsy", 57559: b"Set Browsy as default"}.items():
            self.assertEqual(after[key], text)
        for key in (818, 843, 844, 865, 880, 881, 889, 997, 1061, 1130, 1131, 1733, 7837,
                    8370, 8526, 10734, 23402, 27968, 27971):
            self.assertIn(b"Browsy", after[key])
            self.assertEqual(after[key], before[key].replace(b"Brave", b"Browsy"))
        for key in (821, 823, 888, 958, 967, 968, 5126, 5143, 5512, 6767, 8893, 23399, 23410,
                    54039, 54116, 54699, 54824, 56520, 57318, 57319, 57745):
            self.assertEqual(after[key], before[key])


if __name__ == "__main__":
    unittest.main()
