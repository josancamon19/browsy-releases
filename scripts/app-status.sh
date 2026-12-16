# The disk image points at the system Applications folder. The source
# installer always writes to the current user's Applications folder.
browsy_system_app=/Applications/Browsy.app
browsy_is_desktop_app() {
    local contents="$1/Contents" identifier executable
    [[ -f "$contents/MacOS/Browsy" && -x "$contents/MacOS/Browsy" && -f "$contents/Info.plist" ]] || return 1
    identifier=$(plutil -extract CFBundleIdentifier raw -expect string "$contents/Info.plist" 2>/dev/null) || return 1
    [[ "$identifier" == com.browsy.desktop ]] || return 1
    executable=$(plutil -extract CFBundleExecutable raw -expect string "$contents/Info.plist" 2>/dev/null) || return 1
    [[ "$executable" == Browsy ]]
}

# Shared by the launcher and the installer. AppKit services can hold
# a read-only descriptor for the same file that the browser executes.
# Only ignore plain read handles. Executable mappings (ftxt), writes and
# unrecognized records must still prevent replacement.
browsy_executable_status() {
    local files code=0
    files=$(lsof -nP -Ffa -- "$1" 2>&1) || code=$?
    if [[ $code == 1 && -z "$files" ]]; then
        echo idle
        return
    fi
    if [[ $code != 0 ]]; then
        echo "Could not check whether $1 is running." >&2
        return 1
    fi
    awk '
        /^p[0-9]+$/ { next }
        /^f[0-9]+$/ { descriptors++; next }
        /^ar$/      { readers++; next }
                      { other=1 }
        END { print (other || !descriptors || descriptors!=readers) ? "busy" : "idle" }
    ' <<<"$files"
}

# A successful swap can leave an older process in a retained bundle. Checking
# just the new executable misses it, even on a retry that needs no replacement.
# An alternate copy is advisory only. The publisher guards its own destination.
browsy_warn_other_copies() {
    local primary="$1" directory app state binary=Contents/MacOS/Browsy
    local copies=("$browsy_system_app")
    if [[ ! -L "$HOME/Applications" ]]; then
        for directory in "$HOME/Applications"/.browsy.????????; do
            [[ ! -L "$directory" && -d "$directory" && "${directory##*/}" =~ ^\.browsy\.[A-Za-z0-9]{8}$ ]] || continue
            copies+=("$directory/Browsy.app")
        done
    fi
    for app in "${copies[@]}"; do
        [[ "$app" != "$primary" && ! -L "$app" && ! -L "$app/Contents" &&
           ! -L "$app/Contents/Info.plist" && ! -L "$app/Contents/MacOS" && ! -L "$app/$binary" ]] || continue
        browsy_is_desktop_app "$app" || continue
        if [[ -n "$primary" && "$app/$binary" -ef "$primary/$binary" ]]; then continue; fi
        state=$(browsy_executable_status "$app/$binary" 2>/dev/null) || state=unknown
        case "$state" in
            idle) continue ;;
            busy) echo "Another copy of Browsy is in use at $app." ;;
            *) echo "Could not check whether another copy of Browsy is in use at $app." ;;
        esac
        echo 'Quit Browsy before opening a different copy.'
    done
}
