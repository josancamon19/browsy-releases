"""Exercise release decisions with synthetic inputs and no signing credentials."""
import importlib.util
import os
import plistlib
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("browsy_release", "scripts/release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)

    def test_package_keeps_the_chromium_version_and_verifies_the_release_tag(self):
        app = self.root / "Browsy.app"
        plist = app / "Contents/Info.plist"
        plist.parent.mkdir(parents=True)
        (self.root / "Applications").symlink_to("/Applications")
        chromium = {"CFBundleShortVersionString": "159.1.101.63", "CFBundleVersion": "201.63"}
        plist.write_bytes(plistlib.dumps(chromium))
        def info(*_, **kwargs):
            return plistlib.loads(plist.read_bytes())
        with patch.object(release, "check_app", side_effect=info), \
                patch.object(release, "signature", return_value=("Signature=adhoc", {})), \
                patch.object(release.subprocess, "run") as codesign, \
                patch.dict(os.environ, BROWSY_VERSION="1.2.3"):
            with self.assertRaises(SystemExit):
                release.main("verify-content", "--local", self.root)
            release.main("prepare", "--local", app)
            self.assertEqual(info(), {**chromium, "BrowsyReleaseVersion": "1.2.3"})
            self.assertEqual(codesign.call_count, 1)
            self.assertEqual(codesign.call_args[0][0][-1], app)
            self.assertIn("--preserve-metadata=entitlements", codesign.call_args[0][0])
            release.main("verify-content", "--local", self.root)
            for version in ["1.2.4", "v1.2.3", "1.02.3", "", "1.2.3\n"]:
                os.environ["BROWSY_VERSION"] = version
                with self.assertRaises(SystemExit):
                    release.main("verify-content", "--local", self.root)
            with self.assertRaises(SystemExit):
                release.main("prepare", "--local", app)
            os.environ["BROWSY_VERSION"] = "1.2.3"
            with patch.object(release, "signature", return_value=("Authority=Developer ID", {})):
                with self.assertRaises(SystemExit):
                    release.main("prepare", "--local", app)

    def test_retry_only_busy_disk_image_creation_with_a_clean_destination(self):
        image = self.root / "Browsy-arm64.dmg"
        (self.root / "content").mkdir()
        failure = "hdiutil: create failed - Resource busy"
        for errors, expected in [([failure, None], 2), ([failure] * 3, 3), (["No space left on device"], 1)]:
            paths = []
            def create(command, **kwargs):
                self.assertEqual(command[:2], ["hdiutil", "create"])
                self.assertIn("-nospotlight", command)
                self.assertEqual(command[command.index("-volname") + 1], "Drag Browsy to Applications")
                self.assertEqual((self.root / "content/.DS_Store").read_bytes(), release.INSTALLER_WINDOW.read_bytes())
                output = Path(command[-1])
                self.assertNotIn(output, paths)
                self.assertFalse(output.exists())
                error = errors[len(paths)]
                paths.append(output)
                output.write_bytes(b"partial" if error else b"complete")
                return subprocess.CompletedProcess(command, int(bool(error)), "", error or "")
            with patch.object(release.subprocess, "run", side_effect=create), patch("time.sleep") as delay:
                if errors[-1]:
                    with self.assertRaisesRegex(SystemExit, errors[-1]):
                        release.create_image(image)
                    self.assertFalse(image.exists())
                else:
                    release.create_image(image)
                    self.assertEqual(image.read_bytes(), b"complete")
                    image.unlink()
                self.assertEqual(len(paths), expected)
                self.assertEqual(delay.call_count, expected - 1)
                self.assertFalse(any(output.exists() for output in paths))
            (self.root / "content/.DS_Store").unlink()

    def test_dmg_layout_is_exact_and_cannot_be_redirected(self):
        (self.root / "Browsy.app").mkdir()
        (self.root / "Applications").symlink_to("/Applications")
        release.check_volume(self.root)  # Older public downloads have no layout.
        layout = self.root / ".DS_Store"
        with self.assertRaisesRegex(SystemExit, "Finder layout"):
            release.check_volume(self.root, require_layout=True)
        template = release.INSTALLER_WINDOW.read_bytes()
        self.assertEqual(template[4:8], b"Bud1")
        for name in ["Browsy.app", "Applications"]:
            self.assertIn(name.encode("utf-16be") + b"Iloc", template)
        layout.write_bytes(template)
        release.check_volume(self.root, require_layout=True)
        layout.write_bytes(template[:-1] + bytes([template[-1] ^ 1]))
        with self.assertRaisesRegex(SystemExit, "Finder layout"):
            release.check_volume(self.root)
        layout.unlink()
        layout.symlink_to(release.INSTALLER_WINDOW)
        with self.assertRaisesRegex(SystemExit, "Finder layout"):
            release.check_volume(self.root)

    def test_missing_or_partial_credentials_fail_before_packaging(self):
        for flags, values, error in [
            (["--signed"], {}, "BROWSY_SIGN_IDENTITY"),
            ([], {"BROWSY_NOTARY_PROFILE": "unused"}, "BROWSY_SIGN_IDENTITY"),
            (["--notarized"], {"BROWSY_SIGN_IDENTITY": "a" * 40}, "BROWSY_NOTARY_PROFILE"),
            (["--notarized"], {"BROWSY_SIGN_IDENTITY": "a" * 40, "BROWSY_NOTARY_PROFILE": "unused",
                               "BROWSY_NOTARY_KEY_ID": "unused"}, "one notary credential source"),
            (["--unknown"], {}, "Usage"),
        ]:
            with self.subTest(flags=flags, error=error):
                result = subprocess.run(["scripts/package-release.sh", *flags], capture_output=True,
                                        text=True, env={"PATH": os.environ["PATH"], **values})
                self.assertNotEqual(0, result.returncode)
                self.assertIn(error, result.stderr)
                self.assertNotIn("unused", result.stderr)

    def test_image_contains_only_app_and_applications_link(self):
        (self.root / "Browsy.app").mkdir()
        link = self.root / "Applications"
        link.symlink_to("/Applications")
        release.check_volume(self.root)
        link.unlink()
        link.symlink_to("/tmp")
        with self.assertRaises(SystemExit):
            release.check_volume(self.root)
        link.unlink()
        link.symlink_to("/Applications")
        (self.root / "secret.p8").touch()
        with self.assertRaises(SystemExit):
            release.check_volume(self.root)

    def test_bad_checksum_rejected_before_mount(self):
        image = self.root / "Browsy-arm64.dmg"
        image.write_bytes(b"changed")
        Path(str(image) + ".sha256").write_text("0" * 64 + "  Browsy-arm64.dmg\n")
        result = subprocess.run(["scripts/verify-release.sh", "--local", image],
                                capture_output=True, text=True)
        self.assertNotEqual(0, result.returncode)
        self.assertIn("checksum mismatch", result.stderr)

    @patch.object(release.subprocess, "check_output", return_value=b"arm64")
    def test_bundle_rejects_unexpected_code_credentials_and_links(self, _lipo):
        app = self.root / "Browsy.app"
        contents = app / "Contents"
        resources = contents / "Resources"
        magic = bytes.fromhex("cffaedfe")
        for item in release.signing_order(app):
            path = release.binary(item)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(magic)
            path.chmod(0o755)
        (contents / "_CodeSignature").mkdir()
        (contents / "Info.plist").write_bytes(plistlib.dumps({
            "CFBundleIdentifier": release.APP_ID, "CFBundleExecutable": "Browsy",
            "CFBundleDisplayName": "Browsy", "LSMinimumSystemVersion": "15.0",
        }))
        for directory, names in (("Browsy", release.EXTENSION_FILES),
                                 ("sites", {"chatgpt.svg", "claude.ico", "github.svg"})):
            (resources / directory).mkdir(parents=True)
            for name in names:
                (resources / directory / name).touch()
        release.check_layout(app)
        profile = contents / "embedded.provisionprofile"
        profile.write_bytes(b"temporary")
        with self.assertRaises(SystemExit):
            release.check_layout(app)
        release.check_layout(app, provisioned=True)
        profile.unlink()
        profile.symlink_to("Info.plist")
        with self.assertRaises(SystemExit):
            release.check_layout(app, provisioned=True)
        profile.unlink()
        exe = release.binary(app)
        exe.chmod(0o644)
        with self.assertRaises(SystemExit):
            release.check_layout(app)
        exe.chmod(0o755)
        _lipo.return_value = b"x86_64 arm64"
        with self.assertRaises(SystemExit):
            release.check_layout(app)
        _lipo.return_value = b"arm64"
        for name, data in (("extra", magic), ("signing.p12", b""), (".env", b""),
                           ("another.provisionprofile", b""), ("phone.mobileprovision", b""),
                           ("Browsy/token.json", b"")):
            with self.subTest(name=name):
                path = resources / name
                path.write_bytes(data)
                with self.assertRaises(SystemExit):
                    release.check_layout(app)
                path.unlink()
        (resources / "link").symlink_to("../../..")
        with self.assertRaises(SystemExit):
            release.check_layout(app)

    def test_local_desktop_signing_only_requests_camera_and_audio_input(self):
        plist = Path("macos/Media.entitlements").read_bytes()
        media = {"com.apple.security.device.camera": True, "com.apple.security.device.audio-input": True}
        self.assertEqual(plistlib.loads(plist), media)
        self.assertEqual(media, release.MEDIA_ENTITLEMENTS)
        self.assertLessEqual(media.items(), release.APP_ENTITLEMENTS.items())

    def test_media_entitlements_on_current_and_historical_packages(self):
        app = self.root / "Browsy.app"
        info = {"BrowsyReleaseVersion": "0.1.11",
                "NSCameraUsageDescription": "Browsy video",
                "NSMicrophoneUsageDescription": "Browsy calls",
                "NSAudioCaptureUsageDescription": "Browsy sharing",
                "NSCameraUseContinuityCameraDeviceType": True}
        media = release.MEDIA_ENTITLEMENTS
        grants = {app: media}
        helper = self.root / "Brave Browser Helper (Alerts).app"
        with patch.object(release, "check_layout", return_value=info), \
                patch.object(release, "check_volume"), patch.object(release, "verify_code"), \
                patch.object(release, "signing_order", return_value=[helper, app]), \
                patch.object(release, "signature", side_effect=lambda item: ("", grants.get(item, {}))), \
                patch.object(release.subprocess, "run"):
            release.check_app(app, False)
            release.check_app(app, False, published=True)
            for key in list(info):
                if key.startswith("NS"):
                    old = info.pop(key)
                    with self.assertRaisesRegex(SystemExit, key if key.endswith("Description") else "Continuity Camera"):
                        release.check_app(app, False, published=True)
                    info[key] = old
            grants[helper] = media
            with self.assertRaisesRegex(SystemExit, "Unexpected entitlements"):
                release.check_app(app, False)
            del grants[helper]
            for version in ["0.1.3", "0.1.10", "0.1.11", "0.1.100", "0.0.0"]:
                info["BrowsyReleaseVersion"] = version
                grants[app] = release.APP_ENTITLEMENTS
                release.check_app(app, True, published=True)
                for invalid in [{}, {"com.apple.security.device.camera": True}, release.APP_ENTITLEMENTS]:
                    with self.subTest(version=version, invalid=invalid):
                        grants[app] = invalid
                        with self.assertRaisesRegex(SystemExit, "Unexpected entitlements"):
                            release.check_app(app, False)
                        if not invalid and version in ("0.1.3", "0.1.10"):
                            with patch.dict(os.environ, BROWSY_VERSION=version), \
                                    patch.dict(info, {"BrowsyReleaseVersion": version}, clear=True):
                                release.main("verify-content", "--local", self.root)
                            with self.assertRaisesRegex(SystemExit, "Unexpected entitlements"):
                                release.check_app(app, True, published=True)
                        else:
                            with self.assertRaisesRegex(SystemExit, "Unexpected entitlements"):
                                release.check_app(app, False, published=True)

    def test_signing_seals_children_before_parents_and_keeps_entitlements_separate(self):
        app = self.root / "Browsy.app"
        commands = []

        def record(args, check):
            self.assertTrue(check)
            commands.append(args)
            if args[-1] == app:
                plist = plistlib.loads(args[args.index("--entitlements") + 1].read_bytes())
                self.assertEqual(release.APP_ENTITLEMENTS, plist)
                self.assertFalse(any("keychain" in key or "cs." in key for key in plist))
            else:
                self.assertIn("--preserve-metadata=identifier,entitlements", args)

        with patch.dict(os.environ, {"BROWSY_SIGN_IDENTITY": "a" * 40,
                                     "BROWSY_SIGN_KEYCHAIN": "isolated.keychain-db"}), \
                patch.object(release.subprocess, "run", record):
            release.sign_app(app)
        order = [args[-1] for args in commands]
        self.assertEqual(app, order[-1])
        self.assertEqual(len(order), len(set(order)))
        self.assertTrue({"Brave Browser Helper (GPU).app", "Brave Browser Helper (Renderer).app",
                         "chrome_crashpad_handler", "libaperitif.dylib"} <= {p.name for p in order})
        self.assertTrue({"Sparkle.framework", "BraveSoftwareUpdate.bundle", "BraveUpdater.app"}
                        .isdisjoint(p.name for p in order))
        for i, args in enumerate(commands):
            self.assertNotIn("--deep", args)
            self.assertIn("--timestamp", args)
            self.assertIn("isolated.keychain-db", args)
            self.assertTrue(int(args[args.index("--options") + 1], 0) & 0x10000)
            self.assertFalse(any(parent in order[:i] for parent in args[-1].parents))

    def test_local_images_refuse_a_requested_apple_capability(self):
        with patch.dict(os.environ, BROWSY_VERSION="1.2.3", BROWSY_PASSKEY_PROFILE="restricted.provisionprofile"), \
                self.assertRaisesRegex(SystemExit, "Developer ID"):
            release.main("prepare", "--local", self.root / "Browsy.app")

    def test_packaging_binds_the_browser_grant_to_its_embedded_profile(self):
        app = self.root / "Browsy.app"
        (app / "Contents").mkdir(parents=True)
        identity = "1" * 40
        capability = "com.apple.developer.web-browser.public-key-credential"
        grant = {capability: True, "com.apple.application-identifier": "TESTTEAM01.com.browsy.desktop",
                 "com.apple.developer.team-identifier": "TESTTEAM01"}
        info = {key: "Browsy purpose" for key in ("NSCameraUsageDescription", "NSMicrophoneUsageDescription",
                "NSAudioCaptureUsageDescription", "NSBluetoothAlwaysUsageDescription",
                "NSWebBrowserPublicKeyCredentialUsageDescription")}
        info["NSCameraUseContinuityCameraDeviceType"] = True
        source = self.root / "browser.provisionprofile"
        source.write_bytes(b"profile")
        profile = app / "Contents/embedded.provisionprofile"
        helper = release.signing_order(app)[0]
        signed = {}

        def simulate_codesign(command, check):
            if "--sign" not in command:
                return
            if command[-1] == app:
                self.assertEqual(profile.read_bytes(), source.read_bytes())
                signed[app] = plistlib.loads(command[command.index("--entitlements") + 1].read_bytes())
            else:
                self.assertNotIn("--entitlements", command)
                signed[helper] = {}

        with patch.dict(os.environ, BROWSY_SIGN_IDENTITY=identity, BROWSY_PASSKEY_PROFILE=str(source)), \
                patch.object(release, "signing_order", return_value=[helper, app]), \
                patch.object(release, "check_layout", return_value=info), \
                patch.object(release, "verify_code", return_value="TESTTEAM01"), \
                patch.object(release, "signature", side_effect=lambda item: ("", signed[item])), \
                patch.object(release.subprocess, "run", simulate_codesign), \
                patch.object(release.passkeys, "decode", return_value={}), \
                patch.object(release.passkeys, "claims", return_value=grant), \
                patch.object(release.passkeys, "certificate", return_value=identity):
            release.sign_app(app)
            self.assertEqual(signed[app], {**release.APP_ENTITLEMENTS, **grant})
            self.assertNotIn(capability, release.APP_ENTITLEMENTS)
            release.check_app(app, True)
            signed[helper] = grant
            with self.assertRaisesRegex(SystemExit, "Unexpected entitlements"):
                release.check_app(app, True)
            signed[helper] = {}
            del signed[app][capability]
            with self.assertRaisesRegex(SystemExit, "Unexpected entitlements"):
                release.check_app(app, True)
            signed[app] = release.APP_ENTITLEMENTS
            profile.unlink()
            with self.assertRaisesRegex(SystemExit, "profile"):
                release.check_app(app, True)

    def test_signed_mode_verifies_team_timestamp_and_hardened_runtime(self):
        sample = "CodeDirectory v=20500 flags=0x10000(runtime)\nTeamIdentifier=A123456789\nTimestamp=now"
        with patch.object(release.subprocess, "run") as verify:
            self.assertEqual(release.verify_code(self.root, sample), "A123456789")
            self.assertIn(release.DEVELOPER_ID, " ".join(map(str, verify.call_args[0][0])))
            for invalid in ("Timestamp", "TeamIdentifier", "runtime"):
                with self.assertRaises(SystemExit):
                    release.verify_code(self.root, sample.replace(invalid, "missing"))
            with self.assertRaises(SystemExit):
                release.verify_code(self.root, sample.replace("Timestamp", "NoTimestamp"))
            with self.assertRaises(SystemExit):
                release.verify_code(self.root, sample, team="B123456789")

    def test_allowlist_matches_the_packaged_extension(self):
        names = {p.name for p in Path("extension").iterdir() if not p.name.startswith(".")}
        names.update(f"icon{size}.png" for size in [16, 48, 128])
        self.assertEqual(names, release.EXTENSION_FILES)


if __name__ == "__main__":
    unittest.main()
