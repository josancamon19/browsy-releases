"""Check the Mac browser capability with generated metadata and public certificates only."""
from datetime import datetime, timedelta, timezone
from hashlib import sha1
import importlib.util
import json
from pathlib import Path
import plistlib
import os
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("passkeys", "scripts/passkeys.py")
passkeys = importlib.util.module_from_spec(spec)
spec.loader.exec_module(passkeys)

CAPABILITY = "com.apple.developer.web-browser.public-key-credential"
TEAM = "TESTTEAM01"
PREFIX = "APPREFIX01"
IDENTITY = sha1(b"test certificate").hexdigest()
CLAIMS = {
    "com.apple.application-identifier": PREFIX + ".com.browsy.desktop",
    "com.apple.developer.team-identifier": TEAM,
    CAPABILITY: True,
}


class ProfileTests(unittest.TestCase):
    def setUp(self):
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        self.profile = {
            "Platform": ["OSX"], "ProvisionsAllDevices": True, "TeamIdentifier": [TEAM],
            "ApplicationIdentifierPrefix": [PREFIX], "CreationDate": now - timedelta(days=1),
            "ExpirationDate": now + timedelta(days=1), "DeveloperCertificates": [b"test certificate"],
            "Entitlements": {**CLAIMS, "keychain-access-groups": [PREFIX + ".*"]},
        }

    def test_claim_only_approved_app_fields_for_the_selected_signer(self):
        self.assertEqual(passkeys.claims(self.profile, IDENTITY.upper(), team=TEAM), CLAIMS)
        for invalid in [{"Platform": ["iOS"]}, {"ProvisionsAllDevices": False},
                        {"ProvisionedDevices": ["internal"]}, {"TeamIdentifier": ["OTHERORG12"]},
                        {"ApplicationIdentifierPrefix": ["OTHERORG12"]},
                        {"CreationDate": self.profile["ExpirationDate"]},
                        {"ExpirationDate": self.profile["CreationDate"]},
                        {"DeveloperCertificates": [b"another signer"]}]:
            with self.subTest(fields=invalid), self.assertRaises(SystemExit):
                passkeys.claims({**self.profile, **invalid}, IDENTITY)
        with self.assertRaises(SystemExit):
            passkeys.claims(self.profile, IDENTITY, team="OTHERORG12")

    def test_passkey_claim_is_mandatory_and_app_specific(self):
        for invalid in [{}, {**CLAIMS, CAPABILITY: False}, {**CLAIMS, CAPABILITY: 1},
                        {**CLAIMS, "com.apple.application-identifier": PREFIX + ".*"},
                        {**CLAIMS, "com.apple.application-identifier": PREFIX + ".com.browsy.desktop.agent"}]:
            with self.subTest(grants=invalid), self.assertRaises(SystemExit):
                passkeys.claims({**self.profile, "Entitlements": invalid}, IDENTITY)

    def test_local_development_requires_this_mac_and_never_ships(self):
        dev = {**self.profile, "ProvisionedDevices": ["sample-mac"]}
        del dev["ProvisionsAllDevices"]
        self.assertEqual(passkeys.claims(dev, IDENTITY, device="sample-mac"), CLAIMS)
        for args in [{}, {"device": "different-mac"}]:
            with self.assertRaises(SystemExit):
                passkeys.claims(dev, IDENTITY, **args)
        with self.assertRaises(SystemExit):
            passkeys.claims(self.profile, IDENTITY, device="sample-mac")

    def test_embed_only_after_validation_and_never_replace_an_existing_file(self):
        with tempfile.TemporaryDirectory() as root:
            app = Path(root) / "Browsy.app"
            (app / "Contents").mkdir(parents=True)
            target = app / "Contents/embedded.provisionprofile"
            source = Path(root) / "input.provisionprofile"
            source.write_bytes(b"generated profile")
            with patch.object(passkeys, "decode", return_value=self.profile):
                with self.assertRaises(SystemExit):
                    passkeys.embed(app, source, "0"*40)
                self.assertFalse(target.exists())
                self.assertEqual(passkeys.embed(app, source, IDENTITY), CLAIMS)
                self.assertEqual(target.read_bytes(), source.read_bytes())
                self.assertEqual(target.stat().st_mode & 0o777, 0o644)
                target.unlink()
                dev = {**self.profile, "ProvisionedDevices": ["sample-mac"]}
                del dev["ProvisionsAllDevices"]
                with patch.object(passkeys, "decode", return_value=dev):
                    passkeys.embed(app, source, IDENTITY, device="sample-mac")
                self.assertEqual(target.stat().st_mode & 0o777, 0o600)
                with self.assertRaises(FileExistsError):
                    passkeys.embed(app, source, IDENTITY)

    def test_development_profiles_never_fall_back_to_ad_hoc_or_follow_the_agent(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            (root / "scripts").mkdir()
            (root / "bin").mkdir()
            (root / "scripts/link.sh").write_bytes(Path("scripts/link.sh").read_bytes())
            (root / "scripts/passkeys.py").write_bytes(Path("scripts/passkeys.py").read_bytes())
            app = root / "Test.app"
            (app / "Contents").mkdir(parents=True)
            target = app / "Contents/embedded.provisionprofile"
            for name in ["xcrun", "plutil", "codesign"]:
                tool = root / "bin" / name
                tool.write_text("#!/bin/sh\nexit 0\n")
                tool.chmod(0o700)
            env = dict(HOME=work, PATH=str(root / "bin")+":"+os.environ["PATH"],
                       BROWSY_DEV_PASSKEY_PROFILE="unavailable", BROWSY_SIGN_IDENTITY="")
            command = ["/bin/bash", "scripts/link.sh", str(app)]
            r = subprocess.run(command, cwd=work, env=env, capture_output=True, text=True)
            self.assertNotEqual(r.returncode, 0, "Desktop silently dropped the requested profile")
            self.assertIn("signing identity", r.stderr)
            for flags in [["--background"], ["--preview"], ["-DBROWSY_TEST_BUILD=1"]]:
                target.write_bytes(b"desktop development profile")
                subprocess.run(command + flags, cwd=work, env=env, check=True)
                self.assertFalse(target.exists())

    def test_development_signature_claims_only_browser_and_media_permissions(self):
        with tempfile.TemporaryDirectory() as root:
            app = Path(root) / "Browsy.app"
            (app / "Contents").mkdir(parents=True)
            plist = app / "Contents/Info.plist"
            profile = Path(root) / "mac.provisionprofile"
            profile.write_bytes(b"test development profile")
            dev = {**self.profile, "ProvisionedDevices": ["sample-mac"]}
            del dev["ProvisionsAllDevices"]
            signed = {}

            def codesign(args, **kwargs):
                if "-d" in args:
                    return subprocess.CompletedProcess(args, 0, stdout=plistlib.dumps(signed),
                                                       stderr=b"TeamIdentifier=TESTTEAM01\n")
                self.assertEqual(args[args.index("--sign") + 1], IDENTITY)
                self.assertEqual(args[-1], app)
                signed.update(plistlib.loads(args[args.index("--entitlements") + 1].read_bytes()))
                self.assertEqual((app / "Contents/embedded.provisionprofile").read_bytes(), profile.read_bytes())

            with patch.object(passkeys, "device_id", return_value="sample-mac"), \
                    patch.object(passkeys, "certificate", return_value=IDENTITY), \
                    patch.object(passkeys, "decode", return_value=dev), \
                    patch.object(passkeys.subprocess, "run", codesign):
                plist.write_bytes(plistlib.dumps({"CFBundleIdentifier":"com.browsy.desktop.agent"}))
                with self.assertRaisesRegex(SystemExit, "desktop"):
                    passkeys.sign_development(app, IDENTITY, profile)
                plist.write_bytes(plistlib.dumps({"CFBundleIdentifier":"com.browsy.desktop"}))
                passkeys.sign_development(app, IDENTITY, profile)
                self.assertEqual(signed, {**CLAIMS, "com.apple.security.device.audio-input":True,
                                          "com.apple.security.device.camera":True})

    def test_development_build_checks_entitlement_and_profile_together(self):
        media = {"com.apple.security.device.audio-input": True, "com.apple.security.device.camera": True}
        with tempfile.TemporaryDirectory() as root:
            app = Path(root) / "Browsy.app"
            (app / "Contents").mkdir(parents=True)
            data = subprocess.CompletedProcess([], 0, stdout=plistlib.dumps(media),
                                               stderr=b"TeamIdentifier=TESTTEAM01\n")
            with patch.object(passkeys.subprocess, "run", return_value=data), \
                    patch.object(passkeys, "device_id", return_value="sample-mac"), \
                    patch.object(passkeys, "verify", return_value=CLAIMS):
                passkeys.check_build(app, "com.browsy.desktop")
                data.stdout = plistlib.dumps({**media, **CLAIMS})
                with self.assertRaises(SystemExit):
                    passkeys.check_build(app, "com.browsy.desktop")
                (app / "Contents/embedded.provisionprofile").touch()
                passkeys.check_build(app, "com.browsy.desktop")
                data.stdout = b""
                with self.assertRaises(SystemExit):
                    passkeys.check_build(app, "com.browsy.desktop.agent")
                data.stdout = plistlib.dumps(media)
                with self.assertRaises(SystemExit):
                    passkeys.check_build(app, "com.browsy.desktop")

    def test_verification_uses_the_actual_app_signer(self):
        with tempfile.TemporaryDirectory() as root:
            app = Path(root) / "Browsy.app"
            (app / "Contents").mkdir(parents=True)
            (app / "Contents/embedded.provisionprofile").write_bytes(b"signed profile")
            with patch.object(passkeys, "decode", return_value=self.profile), \
                    patch.object(passkeys, "certificate", return_value=IDENTITY):
                self.assertEqual(passkeys.verify(app, TEAM), CLAIMS)
                with self.assertRaises(SystemExit):
                    passkeys.verify(app, "WRONGTEAM1")
            with patch.object(passkeys, "decode", return_value=self.profile), \
                    patch.object(passkeys, "certificate", return_value="0"*40):
                with self.assertRaisesRegex(SystemExit, "certificate"):
                    passkeys.verify(app, TEAM)

    def test_verify_apple_signature_before_trusting_plist(self):
        self.assertRaises(SystemExit, passkeys.decode, plistlib.dumps(self.profile))
        release = json.loads(Path("engine.json").read_bytes())["release"]
        profile = Path(".build") / release / "Brave Browser.app/Contents/embedded.provisionprofile"
        if not profile.is_file():
            self.skipTest("Run make engine to check an unrelated Apple-signed profile")
        data = profile.read_bytes()
        original = passkeys.decode(data)
        self.assertIs(original["Entitlements"][CAPABILITY], True)
        identity = sha1(original["DeveloperCertificates"][0]).hexdigest()
        self.assertEqual(passkeys.certificate(profile.parents[1]), identity)
        with self.assertRaisesRegex(SystemExit, "com.browsy.desktop"):
            passkeys.claims(original, identity)
        with self.assertRaisesRegex(SystemExit, "extra"):
            passkeys.decode(data + b"accidental trailing data")
        changed = data.replace(b"com.brave.Browser", b"com.other.Browser")
        self.assertNotEqual(data, changed)
        with self.assertRaisesRegex(SystemExit, "signature"):
            passkeys.decode(changed)


if __name__ == "__main__":
    unittest.main()
