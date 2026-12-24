"""Validate Apple's managed browser capability before signing the desktop app."""
from datetime import datetime, timezone
from hashlib import sha1
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import tempfile
import sys

PROFILE = "Contents/embedded.provisionprofile"
PASSKEY = "com.apple.developer.web-browser.public-key-credential"
APP_ID = "com.browsy.desktop"


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def decode(data):
    # security cms -D alone can return a modified payload. Verify the CMS using
    # only Apple's system roots and require the Mac provisioning signer. Never
    # use an arbitrary embedded developer certificate as the trust anchor.
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        anchors, signer = root / "roots.pem", root / "signer.pem"
        anchors.write_bytes(subprocess.check_output([
            "/usr/bin/security", "find-certificate", "-a", "-c", "Apple Root CA", "-p",
            "/System/Library/Keychains/SystemRootCertificates.keychain"]))
        verified = subprocess.run([
            "/usr/bin/openssl", "cms", "-verify", "-inform", "DER", "-purpose", "any",
            "-CAfile", anchors, "-CApath", root, "-signer", signer],
            input=data, capture_output=True)
        require(verified.returncode == 0 and signer.is_file() and
                signer.read_bytes().count(b"BEGIN CERTIFICATE") == 1,
                "Could not verify the Apple provisioning profile signature.")
        # A CMS decoder can stop at the first signed object. Never ship
        # trailing data that was not part of that object.
        encoded = subprocess.check_output([
            "/usr/bin/openssl", "cms", "-cmsout", "-inform", "DER", "-outform", "DER"], input=data)
        require(encoded == data, "Noncanonical profile or extra bytes after the provisioning profile.")
        subject = subprocess.check_output([
            "/usr/bin/openssl", "x509", "-in", signer, "-noout", "-subject", "-nameopt", "RFC2253"],
            text=True)
        require(subject.partition("=")[2].strip() == "C=US,O=Apple Inc.,CN=Mac OS X Provisioning Profile Signing",
                "Unexpected Apple provisioning profile signer.")
        return plistlib.loads(verified.stdout)


def claims(profile, fingerprint, *, team=None, device=None):
    """Derive only the three app claims, never the full list allowed by Apple."""
    require(isinstance(profile, dict) and profile.get("Platform") == ["OSX"],
            "Expected a macOS provisioning profile.")
    if device is None:
        require(profile.get("ProvisionsAllDevices") is True and "ProvisionedDevices" not in profile,
                "Releases need a Developer ID profile without a device list.")
    else:
        devices = profile.get("ProvisionedDevices")
        require(isinstance(devices, list) and device and device in devices and
                not profile.get("ProvisionsAllDevices"), "Expected a development profile for this Mac.")
    start, end = profile.get("CreationDate"), profile.get("ExpirationDate")
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    require(isinstance(start, datetime) and isinstance(end, datetime) and start <= now < end,
            "The passkey profile is expired or not yet valid.")
    ids, prefixes = profile.get("TeamIdentifier"), profile.get("ApplicationIdentifierPrefix")
    for field in (ids, prefixes):
        require(isinstance(field, list) and len(field) == 1 and isinstance(field[0], str) and
                re.fullmatch(r"[A-Z0-9]{10}", field[0]), "Invalid profile team or application prefix.")
    require(team is None or ids[0] == team, "The passkey profile belongs to another signing team.")
    wanted = {"com.apple.application-identifier": prefixes[0] + "." + APP_ID,
              "com.apple.developer.team-identifier": ids[0], PASSKEY: True}
    allowed = profile.get("Entitlements")
    require(isinstance(allowed, dict) and allowed.get(PASSKEY) is True and
            all(allowed.get(k) == value for k, value in wanted.items()),
            f"Expected a profile explicitly granting browser passkeys to {APP_ID}.")
    # macOS codesign identifies the leaf certificate by its SHA-1 fingerprint.
    certificates = profile.get("DeveloperCertificates")
    require(isinstance(certificates, list) and any(
        isinstance(der, bytes) and sha1(der).hexdigest() == fingerprint.lower() for der in certificates
    ), "The passkey profile does not include this signing certificate.")
    return wanted


def embed(app, profile, fingerprint, *, device=None):
    source = Path(profile)
    require(source.is_file() and not source.is_symlink(), "Expected a regular passkey profile file.")
    data = source.read_bytes()
    grant = claims(decode(data), fingerprint, device=device)
    # Embed the exact bytes we validated, before the outer signature seals them.
    with (app / PROFILE).open("xb") as dest:
        # Development profiles include private device identifiers.
        os.fchmod(dest.fileno(), 0o600 if device is not None else 0o644)
        dest.write(data)
    return grant


def certificate(app):
    # This also works on an independent verification Mac without the private key.
    with tempfile.TemporaryDirectory() as root:
        prefix = str(Path(root) / "cert-")
        subprocess.run(["/usr/bin/codesign", "-d", "--extract-certificates=" + prefix, app],
                       capture_output=True, check=True)
        return sha1(Path(prefix + "0").read_bytes()).hexdigest()


def verify(app, team, *, device=None):
    profile = app / PROFILE
    require(profile.is_file() and not profile.is_symlink(), "Missing embedded passkey profile.")
    return claims(decode(profile.read_bytes()), certificate(app), team=team, device=device)


def device_id():
    # Only for an explicitly provisioned development build. Do not log hardware identifiers.
    data = subprocess.check_output(["/usr/sbin/system_profiler", "SPHardwareDataType", "-json"])
    value = json.loads(data)["SPHardwareDataType"][0].get("provisioning_UDID")
    require(isinstance(value, str) and value, "Could not check the test Mac's provisioning identifier.")
    return value


def check_build(app, bundle_id):
    desktop = bundle_id == APP_ID
    result = subprocess.run(["/usr/bin/codesign", "-d", "--verbose=3", "--xml", "--entitlements", "-", app],
                            check=True, capture_output=True)
    actual = plistlib.loads(result.stdout) if result.stdout else {}
    expected = {"com.apple.security.device.camera": True, "com.apple.security.device.audio-input": True} if desktop else {}
    profile = app / PROFILE
    if profile.exists() or profile.is_symlink():
        team = re.search(rb"^TeamIdentifier=([A-Z0-9]{10})$", result.stderr, re.M)
        require(desktop and team, "Only a signed desktop build can carry a passkey profile.")
        expected.update(verify(app, team[1].decode(), device=device_id()))
    require(actual == expected and all(actual[k] is True for k in expected if expected[k] is True),
            "Unexpected entitlements for " + bundle_id)


def sign_development(app, fingerprint, profile):
    require(re.fullmatch(r"[0-9a-fA-F]{40}", fingerprint),
            "Select a signing identity for the passkey development profile.")
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    require(info.get("CFBundleIdentifier") == APP_ID and not info.get("LSBackgroundOnly"),
            "Only sign the Browsy desktop app with the passkey profile.")
    entitlements = plistlib.loads(Path("macos/Media.entitlements").read_bytes())
    entitlements.update(embed(app, profile, fingerprint, device=device_id()))
    with tempfile.TemporaryDirectory() as root:
        path = Path(root) / "entitlements.plist"
        path.write_bytes(plistlib.dumps(entitlements))
        subprocess.run(["/usr/bin/codesign", "--force", "--sign", fingerprint, "--timestamp=none",
                        "--entitlements", path, app], check=True)
    check_build(app, APP_ID)


if __name__ == "__main__":
    try:
        if len(sys.argv) == 5 and sys.argv[1] == "sign-development":
            sign_development(Path(sys.argv[2]), sys.argv[3], sys.argv[4])
        elif len(sys.argv) == 4 and sys.argv[1] == "check-build":
            check_build(Path(sys.argv[2]), sys.argv[3])
        else:
            raise SystemExit("Expected a development signing or build verification command.")
    except (OSError, subprocess.CalledProcessError, plistlib.InvalidFileException) as error:
        raise SystemExit(f"Passkey profile check failed: {error}") from None
