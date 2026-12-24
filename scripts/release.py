"""Signing and bundle checks shared by the macOS release scripts."""
import importlib.util
import os
import plistlib
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

spec = importlib.util.spec_from_file_location("passkeys", Path(__file__).with_name("passkeys.py"))
passkeys = importlib.util.module_from_spec(spec)
spec.loader.exec_module(passkeys)

APP_ID = "com.browsy.desktop"
INSTALLER_WINDOW = Path(__file__).resolve().parents[1] / "Resources" / "InstallerWindow.bin"
VOLUME_NAME = "Drag Browsy to Applications"
MEDIA_ENTITLEMENTS = {
    "com.apple.security.device.camera": True,
    "com.apple.security.device.audio-input": True,
}
DEVELOPER_ID = (
    "anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists"
    " and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"
)
# Retain Chromium's device capabilities under Hardened Runtime. Never copy the
# vendor's team-bound VPN, application identifier or Keychain groups.
APP_ENTITLEMENTS = {
    "com.apple.security." + name: True for name in (
        "device.bluetooth", "device.print",
        "device.usb", "personal-information.location", "personal-information.photos-library",
    )
}
APP_ENTITLEMENTS.update(MEDIA_ENTITLEMENTS)
HELPERS = {
    "Brave Browser Helper" + suffix + ".app": capability
    for suffix, capability in (
        ("", "disable-library-validation"), (" (Aperitif)", "disable-library-validation"),
        (" (Alerts)", None), (" (Aperitif Alerts)", None),
        (" (GPU)", "allow-jit"), (" (Aperitif GPU)", "allow-jit"),
        (" (Renderer)", "allow-jit"), (" (Aperitif Renderer)", "allow-jit"),
    )
}
EXTENSION_FILES = {
    "address.js", "base.css", "cookies.js", "icon16.png", "icon48.png", "icon128.png",
    "import.css", "import.html", "import.js", "manifest.json", "mark.svg",
    "newtab.css", "newtab.html", "newtab.js", "settings.css", "settings.html",
    "settings.js", "trackers.json",
}


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def release_version(value):
    require(isinstance(value, str) and re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", value),
            "Expected a numeric Browsy release version such as 1.0.0.")
    return value


def signing_order(app):
    """Inside out, including the standalone executables sealed as resources."""
    framework = app / "Contents/Frameworks/Brave Browser Framework.framework"
    helpers = framework / "Helpers"
    return [
        *(framework / "Libraries" / name for name in (
            "libaperitif.dylib", "libvk_swiftshader.dylib", "libvulkan.dylib")),
        helpers / "app_mode_loader", helpers / "chrome_crashpad_handler",
        helpers / "web_app_shortcut_copier", *(helpers / name for name in HELPERS),
        framework, app,
    ]


def binary(item):
    if item.suffix == ".framework":
        return item / item.stem
    if item.suffix in (".app", ".bundle"):
        return item / "Contents/MacOS" / item.stem
    return item


def check_layout(app, *, provisioned=False):
    require(app.is_dir() and not app.is_symlink(), "Expected a real Browsy.app directory.")
    contents = app / "Contents"
    # Fail closed when the pinned engine gains new code. Never sign an
    # unexpected binary, an external link or credentials swept into a bundle.
    base = app.resolve()
    actual = set()
    magic = {bytes.fromhex(m) for m in ("cffaedfe", "cefaedfe", "cafebabe", "cafebabf")}
    files = {"Info.plist", "Frameworks", "MacOS", "Resources", "_CodeSignature"}
    if provisioned:
        files.add("embedded.provisionprofile")
    for path in app.rglob("*"):
        if path.suffix.lower() in (".provisionprofile", ".mobileprovision"):
            require(provisioned and path == app / passkeys.PROFILE and path.is_file() and
                    not path.is_symlink(), "Unexpected provisioning profile in app.")
            continue
        if path.is_symlink():
            require(not os.path.isabs(os.readlink(path)) and
                    path.resolve(strict=True).is_relative_to(base), "Unexpected app link.")
            continue
        if path.is_dir():
            continue
        require(path.is_file() and not path.name.startswith(".") and
                path.suffix.lower() not in (".p8", ".pem", ".p12", ".pfx", ".key", ".keychain",
                                            ".keychain-db", ".sqlite", ".log"),
                "Unexpected private file in app.")
        with path.open("rb") as source:
            if source.read(4) in magic:
                actual.add(path.resolve())
    for directory, names in (
        (app, {"Contents"}),
        (contents, files),
        (contents / "MacOS", {"Browsy"}),
        (contents / "Frameworks", {"Brave Browser Framework.framework"}),
        (contents / "Resources/Browsy", EXTENSION_FILES),
        (contents / "Resources/sites", {"chatgpt.svg", "claude.ico", "github.svg"}),
    ):
        require({entry.name for entry in directory.iterdir()} == names,
                f"Unexpected contents in {directory.name}.")
    expected = {binary(item).resolve(strict=True) for item in signing_order(app)}
    require(actual == expected, "Unexpected executable layout. Review the pinned engine before signing.")
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    require(info.get("CFBundleIdentifier") == APP_ID and info.get("CFBundleExecutable") == "Browsy"
            and info.get("CFBundleDisplayName") == "Browsy" and not info.get("LSBackgroundOnly"),
            "Expected the Browsy desktop bundle.")
    require(info.get("LSMinimumSystemVersion") == "15.0", "Expected a macOS 15 deployment target.")
    for path in expected:
        require(os.access(path, os.X_OK)
                and subprocess.check_output(["lipo", "-archs", path]).strip() == b"arm64",
                f"Expected an executable arm64 binary at {path.name}.")
    return info


def create_image(image):
    # A hosted Mac can temporarily keep hdiutil's source volume busy. Never
    # publish a partial file or change indexing settings on the host Mac.
    content = image.parent / "content"
    # Package a known, path-free Finder layout, never the build Mac's own
    # .DS_Store. Use exclusive creation even inside the private staging area.
    with (content / ".DS_Store").open("xb") as window:
        window.write(INSTALLER_WINDOW.read_bytes())
    for attempt in range(3):
        with tempfile.TemporaryDirectory(dir=image.parent) as scratch:
            output = Path(scratch) / image.name
            command = ["hdiutil", "create", "-nospotlight", "-fs", "HFS+", "-volname", VOLUME_NAME,
                       "-format", "UDZO", "-imagekey", "zlib-level=9", "-srcfolder", content, output]
            result = subprocess.run(command, text=True, capture_output=True, env={**os.environ, "LC_ALL": "C"})
            if result.returncode == 0:
                os.link(output, image)
                return
            message = result.stderr.strip() or result.stdout.strip()
            if attempt == 2 or message != "hdiutil: create failed - Resource busy":
                raise SystemExit(message or f"hdiutil create failed with status {result.returncode}")
        print(f"{message}. Retrying in a fresh folder.", file=sys.stderr)
        time.sleep(3 * (attempt + 1))


def check_volume(root, *, require_layout=False):
    # hdiutil may create filesystem bookkeeping directories.
    entries = {p.name for p in root.iterdir() if not (
        p.name in (".fseventsd", ".Trashes", ".Spotlight-V100", ".TemporaryItems")
        and p.is_dir() and not p.is_symlink())}
    # Previous public images shipped without a layout. Never accept arbitrary
    # Finder records or follow a link in their place.
    if require_layout or ".DS_Store" in entries:
        layout = root / ".DS_Store"
        expected = INSTALLER_WINDOW.read_bytes()
        require(not layout.is_symlink() and layout.is_file() and
                layout.stat().st_size == len(expected) and layout.read_bytes() == expected,
                "Missing or unexpected Finder layout on the disk image.")
        entries.remove(".DS_Store")
    require(entries == {"Browsy.app", "Applications"} and
            (root / "Applications").is_symlink() and os.readlink(root / "Applications") == "/Applications",
            "Expected only Browsy.app and the Applications shortcut on the disk image.")


def signing_command():
    identity = os.getenv("BROWSY_SIGN_IDENTITY", "")
    require(re.fullmatch(r"[0-9a-fA-F]{40}", identity), "Invalid signing fingerprint.")
    args = ["codesign", "--force", "--sign", identity, "--timestamp"]
    if os.getenv("BROWSY_SIGN_KEYCHAIN"):
        args.extend(["--keychain", os.environ["BROWSY_SIGN_KEYCHAIN"]])
    return args


def sign_app(app):
    entitlements = APP_ENTITLEMENTS.copy()
    profile = os.getenv("BROWSY_PASSKEY_PROFILE")
    if profile:
        entitlements.update(passkeys.embed(app, profile, os.getenv("BROWSY_SIGN_IDENTITY", "")))
    with tempfile.TemporaryDirectory() as scratch:
        plist = Path(scratch) / "entitlements.plist"
        plist.write_bytes(plistlib.dumps(entitlements))
        for item in signing_order(app):
            args = signing_command()
            # Chromium's CS_RUNTIME, CS_KILL, CS_RESTRICT and CS_REQUIRE_LV.
            # The GPU, JIT and utility helpers retain their exact original
            # entitlements and the exception to explicit library validation.
            flags = 0x12A00
            if HELPERS.get(item.name):
                flags = 0x10200 if item.name == "Brave Browser Helper (Aperitif).app" else 0x10A00
            args.extend(["--options", hex(flags)])
            if item == app:
                args.extend(["--entitlements", plist])
            else:
                args.append("--preserve-metadata=identifier,entitlements")
            subprocess.run([*args, item], check=True)


def verify_code(item, details, identifier=None, team=None, image=False):
    requirement = DEVELOPER_ID
    if identifier:
        requirement += f' and identifier "{identifier}"'
    if os.getenv("BROWSY_SIGN_IDENTITY"):
        fingerprint = os.environ["BROWSY_SIGN_IDENTITY"]
        require(re.fullmatch(r"[0-9a-fA-F]{40}", fingerprint), "Invalid signing fingerprint.")
        requirement += f' and certificate leaf = H"{fingerprint}"'
    subprocess.run(["codesign", "--verify", "--strict", "--all-architectures",
                    "-R=" + requirement, item], check=True)
    match = re.search(r"^TeamIdentifier=([A-Z0-9]{10})$", details, re.M)
    require(match and (team is None or team == match[1]), f"Wrong signing team on {item.name}.")
    require(re.search(r"^Timestamp=.+$", details, re.M), f"No secure timestamp on {item.name}.")
    if not image:
        require(re.search(r"^CodeDirectory .*flags=.*\bruntime\b", details, re.M),
                f"No Hardened Runtime on {item.name}.")
    return match[1]


def signature(item):
    result = subprocess.run(["codesign", "-d", "--verbose=3", "--xml", "--entitlements", "-", item],
                            check=True, capture_output=True)
    return result.stderr.decode(), plistlib.loads(result.stdout) if result.stdout else {}


def check_app(app, signed, team=None, *, published=False):
    provisioned = signed and (app / passkeys.PROFILE).is_file()
    if signed and os.getenv("BROWSY_PASSKEY_PROFILE"):
        require(provisioned, "Requested browser passkey profile is absent from the signed app.")
    info = check_layout(app, provisioned=provisioned)
    if provisioned:
        for key in ("NSBluetoothAlwaysUsageDescription", "NSWebBrowserPublicKeyCredentialUsageDescription"):
            require(isinstance(info.get(key), str) and "Browsy" in info[key], f"Missing or invalid {key}.")
    # The upgrade verifier checks the original public disk as well. Only
    # older ad hoc downloads can have an empty desktop entitlement set.
    legacy = published and re.fullmatch(
        r"0\.1\.(?:[0-9]|10)", release_version(info.get("BrowsyReleaseVersion")))
    if not legacy:
        for key in ("NSCameraUsageDescription", "NSMicrophoneUsageDescription", "NSAudioCaptureUsageDescription"):
            value = info.get(key)
            require(isinstance(value, str) and "Browsy" in value, f"Missing or invalid {key}.")
        require(info.get("NSCameraUseContinuityCameraDeviceType") is True, "Missing Continuity Camera support.")
    subprocess.run(["codesign", "--verify", "--strict", "--deep", f'-R=identifier "{APP_ID}"', app],
                   check=True)
    for item in reversed(signing_order(app)):
        details, entitlements = signature(item)
        if signed:
            team = verify_code(item, details, team=team)
        capability = HELPERS.get(item.name)
        expected = {"com.apple.security.cs." + capability: True} if capability else {}
        if item == app:
            if legacy and not signed and entitlements == {}:
                continue
            expected = APP_ENTITLEMENTS if signed else MEDIA_ENTITLEMENTS
            if provisioned:
                expected = {**expected, **passkeys.verify(app, team)}
        require(entitlements == expected and all(entitlements[k] is True for k in expected if expected[k] is True),
                f"Unexpected entitlements on {item.name}.")
    return info


def main(action, mode, path, team=None):
    require(mode in ("--local", "--signed", "--notarized"), "Invalid release mode.")
    signed = mode != "--local"
    item = Path(path)
    if action == "prepare":
        require(signed or not os.getenv("BROWSY_PASSKEY_PROFILE"),
                "Browser passkey profiles require a Developer ID release.")
        version = release_version(os.getenv("BROWSY_VERSION"))
        info = check_app(item, False)
        if not signed:
            require("Signature=adhoc" in signature(item)[0],
                    "Use --signed or --notarized to package a certificate-signed app.")
        # Only modify the verified staging copy. Chromium needs its own version
        # fields unchanged. A change to Info.plist requires a new outer seal.
        info["BrowsyReleaseVersion"] = version
        (item / "Contents/Info.plist").write_bytes(plistlib.dumps(info))
        if signed:
            sign_app(item)
        else:
            subprocess.run(["codesign", "--force", "--sign", "-", "--timestamp=none",
                            "--preserve-metadata=entitlements", item], check=True)
        check_app(item, signed)
    elif action == "create-image":
        create_image(item)
    elif action in ("sign-image", "verify-image") and signed:
        if action == "sign-image":
            subprocess.run([*signing_command(), "--identifier", APP_ID + ".dmg", item], check=True)
        details, _ = signature(item)
        print(verify_code(item, details, APP_ID + ".dmg", image=True))
    elif action == "verify-content":
        check_volume(item, require_layout=os.getenv("BROWSY_VERIFY_INSTALLER_LAYOUT") == "1")
        info = check_app(item / "Browsy.app", signed, team, published=True)
        version = release_version(info.get("BrowsyReleaseVersion"))
        require(version == os.getenv("BROWSY_VERSION", version),
                "The packaged Browsy version does not match BROWSY_VERSION.")
        print(f"Verified Browsy {version}.")
    else:
        raise SystemExit("Invalid release action.")


if __name__ == "__main__":
    try:
        main(*sys.argv[1:])
    except (OSError, subprocess.CalledProcessError, plistlib.InvalidFileException) as error:
        raise SystemExit(f"Release check failed: {error}") from None
