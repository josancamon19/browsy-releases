//! Adopt the pre-rename profile and apply versioned defaults on upgrade.
//! Never copy individual databases, inspect their contents or open Keychain.
use serde_json::value::RawValue;
use std::{
    collections::HashMap,
    ffi::{CString, c_char},
    fs, io,
    io::Write,
    os::unix::{
        ffi::OsStrExt,
        fs::{MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
};

const OLD_TOOLS: &str = "JBrowse Tools";

// Insert only a missing default, keeping every byte of existing preferences
// (including per-site exceptions, numbers and escapes) exactly as it was.
fn add_notification_default(source: &str) -> Option<String> {
    let mut current = source.trim_start();
    for (name, addition) in [
        (
            "profile",
            r#""profile":{"default_content_setting_values":{"notifications":2}}"#,
        ),
        (
            "default_content_setting_values",
            r#""default_content_setting_values":{"notifications":2}"#,
        ),
        ("notifications", r#""notifications":2"#),
    ] {
        let fields: HashMap<String, &RawValue> = serde_json::from_str(current).ok()?;
        if let Some(child) = fields.get(name) {
            current = child.get();
            continue;
        }
        // RawValue borrows its source slice. Insert just after its opening brace.
        let offset = (current.as_ptr() as usize).checked_sub(source.as_ptr() as usize)?;
        if source.as_bytes().get(offset) != Some(&b'{') {
            return None;
        }
        let (left, right) = source.split_at(offset + 1);
        let comma = if fields.is_empty() { "" } else { "," };
        return Some(format!("{left}{addition}{comma}{right}"));
    }
    None // Includes explicit Allow, Block and Ask entries.
}

/// The extension can be refreshed while a profile is locked, or rolled
/// back by launching an older app. Keep the one-time decision separately.
/// Neither marker contains preferences. Normal launches do one stat.
pub fn notification_default(tools: &Path) -> io::Result<()> {
    let Some(profile) = tools.parent() else {
        return Ok(());
    };
    let done = profile.join(".browsy-notifications-v1");
    if exists(&done)? {
        return Ok(());
    }
    let pending = profile.join(".browsy-notifications-v1.pending");
    let retry = exists(&pending)?;
    let manifest = tools.join("manifest.json");
    if exists(&manifest)? {
        let metadata = manifest.symlink_metadata()?;
        if metadata.is_file()
            && metadata.len() <= 1024 * 1024
            && eligible(&fs::read(manifest)?, retry)
            && matches!(apply_default(profile)?, Outcome::Retry)
        {
            return crate::launch::seed(&pending, true.into());
        }
    }
    // Also remember fresh profiles and existing explicit choices. Ask may
    // remove the key entirely, so the setting cannot be its own marker.
    crate::launch::seed(&done, true.into())?;
    if retry {
        let _ = fs::remove_file(pending);
    }
    Ok(())
}

fn eligible(manifest: &[u8], retry: bool) -> bool {
    let Ok(installed) = serde_json::from_slice::<serde_json::Value>(manifest) else {
        return false;
    };
    let current: serde_json::Value =
        serde_json::from_str(include_str!("../extension/manifest.json")).expect("bundled manifest");
    current["key"].is_string()
        && installed["key"] == current["key"]
        && (retry
            || matches!(
                installed["version"].as_str(),
                Some("0.1.0" | "0.1.1" | "0.1.2" | "0.1.3")
            ))
}

enum Outcome {
    Done,
    Retry,
}

fn notification_target(profile: &Path) -> io::Result<Option<PathBuf>> {
    let user = profile.join("Default");
    if !directory(profile)? || !directory(&user)? {
        return Ok(None);
    }
    let preferences = user.join("Preferences");
    if exists(&preferences)? {
        return Ok(Some(preferences));
    }
    // The old launcher may have provisioned its bundle before Chromium
    // finished first run. Only then will Chromium still consume this seed.
    let initial = profile.join(crate::launch::INITIAL);
    if !exists(&profile.join("First Run"))? && exists(&initial)? {
        return Ok(Some(initial));
    }
    Ok(None)
}

fn apply_default(profile: &Path) -> io::Result<Outcome> {
    let lock = profile.join("SingletonLock");
    if exists(&lock)? {
        return Ok(Outcome::Retry);
    }
    let Some(file) = notification_target(profile)? else {
        return Ok(Outcome::Done);
    };
    let metadata = file.symlink_metadata()?;
    if !metadata.is_file() || metadata.nlink() != 1 || metadata.len() > 32 * 1024 * 1024 {
        return Ok(Outcome::Done);
    }
    let original = fs::read(&file)?;
    let Some(updated) = std::str::from_utf8(&original)
        .ok()
        .and_then(add_notification_default)
    else {
        return Ok(Outcome::Done);
    };
    let tmp = file.with_file_name(format!(".browsy-notifications-{}", std::process::id()));
    let mut out = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&tmp)?;
    let result = (|| {
        out.write_all(updated.as_bytes())?;
        out.sync_all()?;
        if notification_target(profile)?.as_ref() != Some(&file)
            || file.symlink_metadata()?.ino() != metadata.ino()
            || fs::read(&file)? != original
            || exists(&lock)?
        {
            return Ok(Outcome::Retry);
        }
        fs::rename(&tmp, &file)?;
        Ok(Outcome::Done)
    })();
    let _ = fs::remove_file(tmp);
    result
}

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

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{PermissionsExt, symlink};

    #[test]
    fn insert_notification_default_preserves_unrelated_bytes() {
        for source in [
            "{}",
            " \n{  \"profile\" : {} }\n",
            r#"{"profile":{"default_content_setting_values":{}}}"#,
            r#"{"odd":"\u1234","large":900719925474099311123,"profile":{"default_content_setting_values":{"camera":3},"content_settings":{"exceptions":{"notifications":{"example":{"setting":1}}}}}}"#,
        ] {
            let changed = add_notification_default(source).unwrap();
            let parsed: serde_json::Value = serde_json::from_str(&changed).unwrap();
            assert_eq!(
                parsed["profile"]["default_content_setting_values"]["notifications"],
                2
            );
            assert!(add_notification_default(&changed).is_none());
            if source.contains("odd") {
                assert_eq!(changed.replace(r#""notifications":2,"#, ""), source);
            }
        }
        for setting in [1, 2, 3] {
            let source = serde_json::json!({"profile":{"default_content_setting_values":{"notifications":setting}}});
            assert!(add_notification_default(&source.to_string()).is_none());
        }
        for invalid in [
            "",
            "[",
            "null",
            r#"{"profile":false}"#,
            r#"{"profile":{"default_content_setting_values":null}}"#,
        ] {
            assert!(add_notification_default(invalid).is_none());
        }
    }

    #[test]
    fn notification_upgrade_only_edits_our_older_closed_profile() {
        let profile =
            std::env::temp_dir().join(format!("browsy-default-test.{}", std::process::id()));
        fs::create_dir(&profile).unwrap();
        let user = profile.join("Default");
        fs::create_dir(&user).unwrap();
        let file = user.join("Preferences");
        let target = user.join("unrelated");
        let current = include_bytes!("../extension/manifest.json");
        let mut old: serde_json::Value = serde_json::from_slice(current).unwrap();
        old["version"] = "0.1.3".into();
        let original = br#"{"profile":{}}"#;
        fs::write(&target, original).unwrap();
        assert!(eligible(old.to_string().as_bytes(), false));
        assert!(!eligible(current, false));
        assert!(eligible(current, true));
        for retry in [false, true] {
            assert!(!eligible(br#"{"key":"other","version":"0.1.3"}"#, retry));
        }
        let update = || apply_default(&profile).unwrap();
        symlink(&target, &file).unwrap();
        update();
        assert!(file.is_symlink());
        fs::remove_file(&file).unwrap();
        fs::hard_link(&target, &file).unwrap();
        update();
        assert_eq!(
            file.metadata().unwrap().ino(),
            target.metadata().unwrap().ino()
        );
        fs::remove_file(&file).unwrap();
        fs::write(&file, original).unwrap();
        let lock = profile.join("SingletonLock");
        symlink("test-1234", &lock).unwrap();
        assert!(matches!(update(), Outcome::Retry));
        fs::remove_file(&lock).unwrap();
        assert_eq!(fs::read(&file).unwrap(), original);
        update();
        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            add_notification_default(std::str::from_utf8(original).unwrap()).unwrap()
        );
        assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::read(&target).unwrap(), original);
        fs::remove_dir_all(profile).unwrap();
    }
}
