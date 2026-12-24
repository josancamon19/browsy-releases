"""Regenerate the reviewed Finder layout. Not run during builds or signing.

In a disposable environment install ds-store==1.3.3 and mac-alias==2.2.3,
then run python3 scripts/installer-window.py from the project root.
"""
from pathlib import Path
from tempfile import TemporaryDirectory

from ds_store import DSStore


def build():
    # No background file, alias records, machine-specific paths or metadata
    # copied from a developer's Finder. Keep Finder's own light/dark colors.
    with TemporaryDirectory() as temp:
        layout = Path(temp) / ".DS_Store"
        with DSStore.open(str(layout), "w+") as store:
            window = store["."]
            window["vSrn"] = ("long", 1)
            window["icvl"] = ("type", b"icnv")
            window["bwsp"] = {
                "ShowSidebar": False, "ShowToolbar": False,
                "ShowStatusBar": False, "ShowPathbar": False,
                "ShowTabView": False, "ContainerShowSidebar": False,
                "WindowBounds": "{{180, 150}, {464, 224}}",
            }
            window["icvp"] = {
                "viewOptionsVersion": 1, "backgroundType": 0,
                "iconSize": 104.0, "textSize": 14.0, "labelOnBottom": True,
                "arrangeBy": "none", "gridSpacing": 110.0,
                "gridOffsetX": 0.0, "gridOffsetY": 0.0,
                "scrollPositionX": 0.0, "scrollPositionY": 0.0,
                "showIconPreview": True, "showItemInfo": False,
            }
            store["Browsy.app"]["Iloc"] = (118, 92)
            store["Applications"]["Iloc"] = (346, 92)
        with DSStore.open(str(layout), "r") as result:
            assert len(result) == 6
            assert result["Browsy.app"]["Iloc"] == (118, 92)
            assert result["Applications"]["Iloc"] == (346, 92)
            assert result["."]["icvp"]["arrangeBy"] == "none"
        return layout.read_bytes()


if __name__ == "__main__":
    data = build()
    assert data == build()
    Path("Resources/InstallerWindow.bin").write_bytes(data)
