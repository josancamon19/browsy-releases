# Browsy for Mac

[Download Browsy](https://getbrowsy.web.app) for Apple silicon Macs running macOS 15 or later.

Open the disk image and drag Browsy to Applications. The [installation guide](https://getbrowsy.web.app) includes the signing status of the current build. Only open an application you trust.

Each [release](https://github.com/josancamon19/browsy-releases/releases) includes the disk image and its SHA-256 checksum. To verify a download, save both files in the same folder and run this command there.

```sh
shasum -a 256 -c Browsy-arm64.dmg.sha256
```

This repository publishes downloads. GitHub’s automatically generated source archives contain the distribution workflow. See the [third-party licenses and engine source](https://getbrowsy.web.app/credits.html).
