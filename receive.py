"""Receive a single expiring GitHub release asset. No access to the source repository."""
import base64
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import urlsplit


def require(value, why):
    if not value:
        raise SystemExit(why)


def receive():
    path = Path("delivery.json")
    require(path.is_file() and not path.is_symlink() and path.stat().st_size < 16384, "Invalid transfer")
    message = json.loads(path.read_bytes())
    require(message.get("tag") == os.environ["TAG"], "Wrong version")
    require(message.get("channel") in ("local", "notarized"), "Wrong release channel")
    digest, size = message["digest"], message["size"]
    require(re.fullmatch(r"[0-9a-f]{64}", digest), "Invalid digest")
    require(isinstance(size, int) and 1_000_000 < size < 2_000_000_000, "Invalid size")
    with tempfile.TemporaryDirectory() as work:
        key = Path(work) / "receiver.pem"
        key.write_text(os.environ.pop("BROWSY_RECEIVER_KEY") + "\n")
        cmd = ["openssl", "cms", "-decrypt", "-binary", "-inform", "DER", "-inkey", str(key)]
        encrypted = base64.b64decode(message.pop("ticket"), validate=True)
        payload = json.loads(subprocess.run(cmd, check=True, input=encrypted, capture_output=True).stdout)
    # Only use the link if every public release field matches the encrypted copy.
    require(payload.get("release") == message, "Release metadata does not match the ticket")
    obj = urlsplit(payload["url"])
    require(obj.scheme == "https" and obj.netloc == "release-assets.githubusercontent.com" and
            re.fullmatch(r"/github-production-release-asset/1497462109/[a-zA-Z0-9-]+", obj.path) and
            obj.query and not obj.fragment, "Expected a release from the source repository")
    connection = http.client.HTTPSConnection(obj.netloc, timeout=90)
    try:
        connection.request("GET", obj.path + "?" + obj.query, headers={"User-Agent": "Browsy publisher"})
        response = connection.getresponse()
        require(response.status == 200, "Download unavailable or expired")
        target = Path("Browsy-arm64.dmg")
        result = hashlib.sha256()
        with target.open("xb") as out:
            while chunk := response.read(1024 * 1024):
                require(out.tell() + len(chunk) <= size, "Excess data")
                result.update(chunk)
                out.write(chunk)
        require(target.stat().st_size == size and result.hexdigest() == digest, "Disk image mismatch")
        with target.open("rb") as data:
            data.seek(-512, os.SEEK_END)
            require(data.read(4) == b"koly", "Missing Apple disk image trailer")
        Path("Browsy-arm64.dmg.sha256").write_text(f"{digest}  {target.name}\n")
    finally:
        connection.close()


if __name__ == "__main__":
    try:
        receive()
    except Exception:
        # Network and parsing exceptions may contain short-lived download URLs.
        raise SystemExit("Transfer failed. Request a fresh, matching release artifact.") from None
