The expanded sidebar uses the icons Chromium has already saved for the visible pages. It reads the current session’s `Default/Favicons` cache in the background, without opening bookmarks or making network requests. If the cache is missing or there are multiple Chromium profiles, Browsy uses local artwork and colored initials. The condensed sidebar stays under Chromium’s control.

The bundled GitHub and ChatGPT marks and transparent single-color icons get contrasting tints for light and dark mode. Full-color site icons keep their original colors.

- [GitHub](https://github.githubassets.com/favicons/favicon.svg)
- [ChatGPT](https://chatgpt.com/cdn/assets/startup-v2/optimized/assets/favicon.6a33781f61.svg)
- [Claude](https://claude.ai/favicon.ico)

## Disk image window

`InstallerWindow.bin` is the Finder layout for the root of the Mac disk image. It puts Browsy on the left and the Applications shortcut on the right. Finder supplies its own light or dark background. The release script checks the exact bytes before accepting a new image. Never copy a Finder database from your Mac into the project.

To change the layout, use a temporary virtual environment with `ds-store==1.3.3` and `mac-alias==2.2.3`. Edit [the generator](../scripts/installer-window.py), then run `python3 scripts/installer-window.py` from the project root. Building and packaging Browsy use the checked-in file and need neither package.
