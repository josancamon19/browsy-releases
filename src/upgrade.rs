//! Adopt the pre-rename browser profile on the first ordinary launch only.
//! Never copy individual databases, inspect their contents or open Keychain.
use std::{
    ffi::{CString, c_char},
    fs, io,
    os::unix::ffi::OsStrExt,
    path::{Path, PathBuf},
};

const OLD_TOOLS: &str = "JBrowse Tools";

// Include dangling symlinks, especially Chromium's hostname-PID lock.
fn exists(path: &Path) -> io::Result<bool> {
    match path.symlink_metadata() {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

fn directory(path: &Path) -> io::Result<bool> {
    if !exists(path)? {
        return Ok(false);
    }
    if !path.symlink_metadata()?.is_dir() {
        return Err(io::Error::other(
            "Expected a local browser profile directory",
        ));
    }
    Ok(true)
}

pub fn previous(profile: &Path) -> io::Result<Option<PathBuf>> {
    if directory(profile)? {
        return Ok(None);
    }
    let old = profile.with_file_name("JBrowse");
    let tools = old.join(OLD_TOOLS);
    if !directory(&old)? || !directory(&tools)? {
        return Ok(None);
    }

    // A similar folder name is not enough to identify our browser.
    let manifest = tools.join("manifest.json");
    let metadata = manifest.symlink_metadata()?;
    if !metadata.is_file() || metadata.len() > 1024 * 1024 {
        return Err(io::Error::other("Unexpected browser extension manifest"));
    }
    let installed: serde_json::Value = serde_json::from_slice(&fs::read(manifest)?)?;
    let bundled: serde_json::Value =
        serde_json::from_str(include_str!("../extension/manifest.json"))?;
    if !bundled["key"].is_string() || installed["key"] != bundled["key"] {
        return Ok(None);
    }
    if !directory(&old.join("Default"))?
        || !old.join("Local State").symlink_metadata()?.is_file()
        || !old
            .join("Default/Preferences")
            .symlink_metadata()?
            .is_file()
        || exists(&old.join(crate::launch::BUILTIN))?
    {
        return Err(io::Error::other(
            "Cannot safely move the previous browser profile",
        ));
    }
    Ok(Some(old))
}

fn move_exclusive(old: &Path, new: &Path) -> io::Result<()> {
    // An ordinary rename can silently replace an empty destination directory.
    // Darwin's exclusive rename also refuses cross-volume copies.
    const RENAME_EXCL: u32 = 0x00000004;
    unsafe extern "C" {
        fn renamex_np(old: *const c_char, new: *const c_char, flags: u32) -> i32;
    }
    let source = CString::new(old.as_os_str().as_bytes())?;
    let target = CString::new(new.as_os_str().as_bytes())?;
    // SAFETY: Both strings stay alive for this one call using native paths.
    if unsafe { renamex_np(source.as_ptr(), target.as_ptr(), RENAME_EXCL) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

pub fn adopt(old: &Path, profile: &Path) -> io::Result<()> {
    if previous(profile)?.as_deref() != Some(old) {
        return Err(io::Error::other(
            "The browser profile changed during launch",
        ));
    }
    if exists(&old.join("SingletonLock"))? {
        return Err(io::Error::new(
            io::ErrorKind::WouldBlock,
            "Quit JBrowse before opening Browsy for the first time.",
        ));
    }
    move_exclusive(old, profile)?;
    move_exclusive(
        &profile.join(OLD_TOOLS),
        &profile.join(crate::launch::BUILTIN),
    )
}
