//! Seed missing files and apply versioned upgrades before the engine starts.
use serde_json::json;
use std::{
    ffi::OsString,
    fs::{self, DirBuilder, OpenOptions},
    io::{self, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
};

pub const EXTENSION_ID: &str = "jnhchmlbkdhkogiogllhdbfhndmpjked";

const DISABLED: &str = concat!(
    "AIChat,BraveVPN,BraveRewards,BraveWallet,BraveNews,BraveAds,",
    "BraveSearchBackupResults,BraveSearchNTP,BraveSearchOmniboxBanner,",
    // No one-time feature tip over the address bar.
    "IPH_BraveShieldsInPageInfo,",
    // A field trial can launch a hidden renderer to measure fingerprints
    // even when usage reporting is off. Skip the metrics helpers themselves.
    "FingerprintInputMetrics,CaptchaMetricsCollection,SerpMetricsFeature,",
    // Turning off search suggestions alone still installs the prediction
    // model. History, bookmark completion and security updates are separate.
    "OmniboxOnDeviceHeadProviderIncognito,OmniboxOnDeviceHeadProviderNonIncognito,",
    // Keep the smaller cache of empty allocation spans, including in the
    // active renderer. Retain PartitionAlloc's normal checks and reclaimer.
    "PartitionAllocAdjustSizeWhenInForeground,PartitionAllocLargeEmptySlotSpanRing,",
    // Wait for the user to share before initializing screen capture.
    "WarmScreenCaptureSequoia,",
    // Engine experiments can add a five-point margin on the next launch.
    // Pin the default without overwriting a user's saved appearance choice.
    "brave-web-view-rounded-corners,",
    "NewTabFooter,NtpFooter,NTPFooterExtensionAttributionEnabled"
);

pub fn directory(path: &Path) -> io::Result<()> {
    DirBuilder::new().recursive(true).mode(0o700).create(path)
}

pub(crate) fn seed(path: &Path, contents: serde_json::Value) -> io::Result<()> {
    if path.try_exists()? {
        return Ok(());
    }
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    let mut f = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(&tmp)?;
    let result = (|| {
        f.write_all(&serde_json::to_vec(&contents)?)?;
        f.sync_all()?;
        // Two simultaneous launches must never truncate each other's preferences.
        match fs::hard_link(&tmp, path) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Ok(()),
            other => other,
        }
    })();
    let _ = fs::remove_file(tmp);
    result
}

pub(crate) const INITIAL: &str = "Chromium Initial Preferences";
// Chromium derives a stable search engine GUID from Google's prepopulate ID 1.
const GOOGLE_GUID: &str = "485bf7d3-0215-45af-87dc-538868000001";

fn prepare(profile: &Path, first_run: bool, agent: bool) -> io::Result<()> {
    let user = profile.join("Default");
    directory(&user)?;
    seed(
        &profile.join("Local State"),
        json!({
            "brave": {
                "stats": {"reporting_enabled":false},
                "p3a": {"enabled":false},
                "brave_vpn": {"show_button":false}
            },
            "performance_tuning": {
                "high_efficiency_mode": {"state":2, "aggressiveness":1}
            },
            "background_mode": {"enabled":false}
        }),
    )?;
    if !agent && !first_run {
        return Ok(());
    }
    let mut defaults = json!({
        "import_autofill_form_data":false, "import_bookmarks":false,
        "import_history":false, "import_home_page":false,
        "import_saved_passwords":false, "import_search_engine":false,
        "session": {"restore_on_startup":1},
        "browser": {"check_default_browser":false},
        // CONTENT_SETTING_BLOCK suppresses both site requests and
        // notifications. Chromium still owns the per-origin exceptions.
        "profile": {"cookie_controls_mode":1,
            "default_content_setting_values":{"notifications":2}},
        "search": {"suggest_enabled":false},
        "translate":{"enabled":false},
        "brave":{
            "default_private_search_provider_guid":GOOGLE_GUID,
            "tabs":{
                "vertical_tabs_enabled":true, "vertical_tabs_expanded_width":244,
                "vertical_tabs_expanded_state_per_window":true,
                "vertical_tabs_on_right":false, "vertical_tabs_collapsed":false,
                "vertical_tabs_floating_enabled":false, "hover_mode":0
            },
            "ai_chat":{"autocomplete_provider_enabled":false,"show_toolbar_button":false},
            "show_side_panel_button":false, "location_bar_is_wide":true,
            "tabs_search_show":false,"show_bookmarks_button":false,
            "shields":{"stats_badge_visible":false},
            "brave_vpn":{"show_button":false},
            "rewards":{"show_brave_rewards_button_in_location_bar":false},
            "wallet":{"show_wallet_icon_on_toolbar":false},
            "today":{"should_show_toolbar_button":false},
            "new_tab_page":{
                "show_background_image":false, "show_branded_background_image":false,
                "hide_all_widgets":true,"show_sponsored_sites":false
            }
        }
    });
    if first_run {
        // Only Chromium's normal first run can initialize the protected
        // search engine entry. A direct write to an agent's Preferences
        // triggers a reset warning that blocks the Settings controls.
        defaults["default_search_provider_data"] = json!({
            "template_url_data":{
                "short_name":"Google",
                "keyword":"google.com",
                "url":"https://www.google.com/search?q={searchTerms}",
                "prepopulate_id":1,
                "synced_guid":GOOGLE_GUID,
                "safe_for_autoreplace":true
            }
        });
        seed(&profile.join(INITIAL), defaults)
    } else {
        seed(&user.join("Preferences"), defaults)
    }
}

// Loading an unpacked declarativeNetRequest extension makes Chromium write
// _metadata/generated_indexed_rulesets beside its manifest. Keep that directory
// in the private profile. Only signed source files can refresh our local copy.
pub(crate) const BUILTIN: &str = "Browsy Tools";

fn provision_component(source: &Path, root: &Path) -> io::Result<()> {
    if !source.join("manifest.json").is_file() || !source.join("trackers.json").is_file() {
        return Err(io::Error::other("Incomplete Browsy bundle"));
    }
    directory(root)?;
    if !root.symlink_metadata()?.is_dir() {
        return Err(io::Error::other("Expected a local Browsy Tools directory"));
    }
    crate::upgrade::notification_default(root)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() || entry.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        let file = root.join(entry.file_name());
        let data = fs::read(entry.path())?;
        if let Ok(metadata) = file.symlink_metadata() {
            if !metadata.is_file() {
                return Err(io::Error::other("Unexpected component link"));
            }
            if metadata.len() == data.len() as u64 && fs::read(&file)? == data {
                continue;
            }
        }
        let temp = root.join(format!(
            ".new-{}-{}",
            std::process::id(),
            entry.file_name().to_string_lossy()
        ));
        let mut output = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&temp)?;
        if let Err(err) = output
            .write_all(&data)
            .and_then(|_| fs::rename(&temp, &file))
        {
            let _ = fs::remove_file(temp);
            return Err(err);
        }
    }
    Ok(())
}

#[derive(Debug)]
pub struct Launch {
    pub profile: PathBuf,
    pub args: Vec<OsString>,
    pub agent: bool,
    first_run: bool,
    previous: Option<PathBuf>,
    component: PathBuf,
}

impl Launch {
    pub fn prepare(&self) -> io::Result<()> {
        if let Some(previous) = &self.previous {
            crate::upgrade::adopt(previous, &self.profile)?;
        }
        prepare(&self.profile, self.first_run, self.agent)?;
        provision_component(&self.component, &self.profile.join(BUILTIN))
    }

    pub fn new(exe: &Path, home: &Path, temp: &Path, args: &[String]) -> io::Result<Self> {
        let resources = exe
            .parent()
            .and_then(Path::parent)
            .ok_or_else(|| io::Error::other("Invalid application bundle"))?
            .join("Resources");
        let agent = args.first().is_some_and(|arg| arg == "--agent");
        let profile = if agent {
            // Deliberately refuse the daily profile and arbitrary Chromium flags.
            let path = args
                .get(1)
                .map(PathBuf::from)
                .ok_or_else(|| io::Error::other("Use scripts/agent to start a debug window"))?;
            let parent = path
                .parent()
                .ok_or_else(|| io::Error::other("Missing parent folder"))?;
            let meta = path.symlink_metadata()?;
            if parent.canonicalize()? != temp.canonicalize()?
                || !path
                    .file_name()
                    .is_some_and(|f| f.to_string_lossy().starts_with("browsy-agent."))
                || !meta.is_dir()
                || meta.permissions().mode() & 0o077 != 0
                || [
                    "Default",
                    "Local State",
                    "Default/Preferences",
                    "Sidebar.json",
                ]
                .iter()
                .any(|name| {
                    path.join(name)
                        .symlink_metadata()
                        .is_ok_and(|m| m.is_symlink())
                })
            {
                return Err(io::Error::other(
                    "Expected an isolated temporary agent directory",
                ));
            }
            path
        } else {
            home.join("Library/Application Support/Browsy")
        };
        let previous = if agent {
            None
        } else {
            crate::upgrade::previous(&profile)?
        };
        let first_run = !agent
            && previous.is_none()
            && !profile.join("First Run").try_exists()?
            && !profile.join("Default/Preferences").try_exists()?;
        let mut argv = vec![
            exe.as_os_str().to_owned(),
            format!("--user-data-dir={}", profile.display()).into(),
            if first_run {
                "--no-startup-window"
            } else {
                "--no-first-run"
            }
            .into(),
            "--no-default-browser-check".into(),
            format!("--disable-features={DISABLED}").into(),
            // Keep site protection and its controls in Page Info instead
            // of placing a second, branded button beside the address.
            // Let macOS grant access to the chosen window or screen per share.
            "--enable-features=ShowBraveShieldsInPageInfo,UseSCContentSharingPicker".into(),
            // Let V8 consider reclaiming memory earlier after a burst. Leave
            // heap limits, the idle checks and the number of GC passes alone.
            "--js-flags=--gc-memory-reducer-start-delay-ms=12000".into(),
        ];
        let extension = profile.join(BUILTIN);
        if extension.as_os_str().as_encoded_bytes().contains(&b',') {
            return Err(io::Error::other("Profile paths cannot contain commas"));
        }
        let mut extensions = vec![extension.display().to_string()];
        if agent {
            if let Some(folder) = args
                .get(2)
                .and_then(|s| s.strip_prefix("--with-extension="))
            {
                let manifest = Path::new(folder).join("manifest.json");
                if folder.contains(',') || !manifest.is_absolute() || !manifest.is_file() {
                    return Err(io::Error::other("Invalid unpacked extension path"));
                }
                extensions.push(folder.to_owned());
            }
        }
        argv.push(format!("--load-extension={}", extensions.join(",")).into());
        if agent {
            argv.extend(
                [
                    "--remote-debugging-address=127.0.0.1",
                    "--remote-debugging-port=0",
                    "--use-mock-keychain",
                ]
                .map(OsString::from),
            );
        }
        for arg in args.iter().skip(if agent { 2 } else { 0 }) {
            // URLs passed by Launch Services are also handled by Chromium's Mac delegate.
            if url::Url::parse(arg).is_ok_and(|u| matches!(u.scheme(), "http" | "https" | "file")) {
                argv.push(arg.into());
            }
        }
        Ok(Self {
            profile,
            args: argv,
            agent,
            first_run,
            previous,
            component: resources.join("Browsy"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch() -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "browsy-agent.{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        directory(&path).unwrap();
        path
    }

    fn previous_install(home: &Path) -> (PathBuf, PathBuf, PathBuf) {
        let exe = home.join("Test.app/Contents/MacOS/Browsy");
        let app = home.join("Test.app/Contents/Resources/Browsy");
        let support = home.join("Library/Application Support");
        let old = support.join("JBrowse");
        let tools = old.join("JBrowse Tools");
        for dir in [&app, &tools] {
            directory(dir).unwrap();
            fs::write(
                dir.join("manifest.json"),
                include_bytes!("../extension/manifest.json"),
            )
            .unwrap();
            fs::write(dir.join("trackers.json"), "[]").unwrap();
        }
        directory(&old.join("Default")).unwrap();
        fs::write(old.join("Default/Preferences"), "settings").unwrap();
        fs::write(old.join("Sidebar.json"), "folders").unwrap();
        fs::write(old.join("Local State"), "browser").unwrap();
        (exe, old, support.join("Browsy"))
    }

    fn pending_first_run(home: &Path) -> (PathBuf, PathBuf, PathBuf) {
        let (exe, _, profile) = previous_install(home);
        prepare(&profile, true, false).unwrap();
        let initial = profile.join(INITIAL);
        let mut seed: serde_json::Value =
            serde_json::from_slice(&fs::read(&initial).unwrap()).unwrap();
        seed["profile"] = json!({"cookie_controls_mode": 1});
        seed["other"] = json!({"preserve": true});
        fs::write(&initial, seed.to_string()).unwrap();
        let tools = profile.join(BUILTIN);
        directory(&tools).unwrap();
        let manifest = tools.join("manifest.json");
        let mut old: serde_json::Value =
            serde_json::from_str(include_str!("../extension/manifest.json")).unwrap();
        old["version"] = "0.1.3".into();
        fs::write(&manifest, old.to_string()).unwrap();
        (exe, initial, manifest)
    }

    #[test]
    fn notification_upgrade_repairs_an_interrupted_desktop_first_run() {
        let home = scratch();
        let (exe, initial, _) = pending_first_run(&home);
        let mut expected: serde_json::Value =
            serde_json::from_slice(&fs::read(&initial).unwrap()).unwrap();
        expected["profile"]["default_content_setting_values"] = json!({"notifications": 2});
        let launch = Launch::new(&exe, &home, &home, &[]).unwrap();
        assert!(launch.first_run && !launch.agent);
        launch.prepare().unwrap();
        let actual: serde_json::Value =
            serde_json::from_slice(&fs::read(&initial).unwrap()).unwrap();
        assert_eq!(actual, expected);
        assert!(!launch.profile.join("Default/Preferences").exists());
        assert!(!launch.profile.join("First Run").exists());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn notification_upgrade_only_repairs_our_pending_unlinked_seed() {
        use std::os::unix::fs::{MetadataExt, symlink};
        for case in [
            "no manifest",
            "other key",
            "completed",
            "preferences",
            "locked",
            "ask",
            "symlink",
            "hardlink",
        ] {
            let home = scratch();
            let (exe, initial, manifest) = pending_first_run(&home);
            let profile = initial.parent().unwrap();
            let target = home.join("other");
            match case {
                "no manifest" => fs::remove_file(manifest).unwrap(),
                "other key" => fs::write(manifest, r#"{"version":"0.1.3","key":"other"}"#).unwrap(),
                "completed" => fs::write(profile.join("First Run"), "").unwrap(),
                "preferences" => fs::write(profile.join("Default/Preferences"), "{}").unwrap(),
                "locked" => symlink("test-1234", profile.join("SingletonLock")).unwrap(),
                "ask" => fs::write(
                    &initial,
                    r#"{"profile":{"default_content_setting_values":{"notifications":3}}}"#,
                )
                .unwrap(),
                "symlink" => {
                    fs::rename(&initial, &target).unwrap();
                    symlink(&target, &initial).unwrap();
                }
                "hardlink" => fs::hard_link(&initial, target).unwrap(),
                _ => unreachable!(),
            }
            let original = fs::read(&initial).unwrap();
            let inode = initial.symlink_metadata().unwrap().ino();
            let launch = Launch::new(&exe, &home, &home, &[]).unwrap();
            launch.prepare().unwrap();
            assert_eq!(initial.symlink_metadata().unwrap().ino(), inode, "{case}");
            assert_eq!(fs::read(initial).unwrap(), original, "{case}");
            fs::remove_dir_all(home).unwrap();
        }
    }

    #[test]
    fn notification_upgrade_retries_after_unlock_and_survives_a_downgrade() {
        use std::os::unix::fs::symlink;
        let home = scratch();
        let (_, profile, _) = previous_install(&home);
        let source = home.join("Test.app/Contents/Resources/Browsy");
        let tools = profile.join(BUILTIN);
        fs::rename(profile.join("JBrowse Tools"), &tools).unwrap();
        let current = fs::read(source.join("manifest.json")).unwrap();
        let installed = tools.join("manifest.json");
        let mut old: serde_json::Value = serde_json::from_slice(&current).unwrap();
        old["version"] = "0.1.3".into();
        let file = profile.join("Default/Preferences");
        let lock = profile.join("SingletonLock");
        let run = || provision_component(&source, &tools).unwrap();
        fs::write(&installed, old.to_string()).unwrap();
        fs::write(&file, "{}").unwrap();
        symlink("localhost-1234", &lock).unwrap();
        run();
        run();
        assert_eq!(fs::read(&installed).unwrap(), current);
        assert_eq!(fs::read(&file).unwrap(), b"{}");
        fs::remove_file(lock).unwrap();
        run();
        let prefs: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        assert_eq!(
            prefs["profile"]["default_content_setting_values"]["notifications"],
            2
        );

        // Ask clears the default. A previous app copy can overwrite the
        // manifest but must never make us reapply the default to this profile.
        fs::write(&file, "{}").unwrap();
        fs::write(installed, old.to_string()).unwrap();
        run();
        assert_eq!(fs::read(file).unwrap(), b"{}");
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn upgrade_only_moves_a_closed_profile_and_preserves_the_data() {
        use std::os::unix::fs::{MetadataExt, symlink};
        let home = scratch();
        let (exe, old, current) = previous_install(&home);
        let build = || Launch::new(&exe, &home, &home, &[]);
        let inode = old.metadata().unwrap().ino();
        let launch = build().unwrap();
        assert!(!launch.first_run);
        assert!(!current.exists());
        // Chromium uses a dangling symlink as its lock. Recheck at the
        // point of the move in case the previous app has just opened.
        symlink("localhost-1234", old.join("SingletonLock")).unwrap();
        assert!(launch.prepare().is_err());
        assert!(!current.exists());
        assert_eq!(old.metadata().unwrap().ino(), inode);
        fs::remove_file(old.join("SingletonLock")).unwrap();
        let launch = build().unwrap();
        launch.prepare().unwrap();
        assert_eq!(current.metadata().unwrap().ino(), inode);
        assert!(!old.exists() && !current.join("JBrowse Tools").exists());
        assert!(current.join(BUILTIN).join("manifest.json").is_file());
        assert_eq!(
            fs::read_to_string(current.join("Sidebar.json")).unwrap(),
            "folders"
        );
        assert_eq!(
            fs::read_to_string(current.join("Default/Preferences")).unwrap(),
            "settings"
        );
        assert_eq!(
            fs::read_to_string(current.join("Local State")).unwrap(),
            "browser"
        );
        assert!(!current.join(INITIAL).exists());
        build().unwrap().prepare().unwrap();
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn upgrade_never_merges_profiles_or_replaces_a_concurrent_destination() {
        let home = scratch();
        let (exe, old, current) = previous_install(&home);
        let build = || Launch::new(&exe, &home, &home, &[]);
        let launch = build().unwrap();
        directory(&current).unwrap();
        assert!(launch.prepare().is_err());
        assert_eq!(fs::read_dir(&current).unwrap().count(), 0);
        fs::write(current.join("Sidebar.json"), "new").unwrap();
        build().unwrap().prepare().unwrap();
        assert_eq!(
            fs::read_to_string(current.join("Sidebar.json")).unwrap(),
            "new"
        );
        assert_eq!(
            fs::read_to_string(old.join("Sidebar.json")).unwrap(),
            "folders"
        );
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn upgrade_ignores_other_applications_and_rejects_links() {
        let home = scratch();
        let (exe, old, current) = previous_install(&home);
        let build = || Launch::new(&exe, &home, &home, &[]);
        fs::write(
            old.join("JBrowse Tools/manifest.json"),
            r#"{"key":"other"}"#,
        )
        .unwrap();
        let launch = build().unwrap();
        assert!(launch.first_run && !current.exists());
        let other = home.join("other");
        fs::rename(&old, &other).unwrap();
        std::os::unix::fs::symlink(&other, &old).unwrap();
        assert!(build().is_err());
        assert!(!current.exists() && other.join("Local State").exists());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn engine_can_only_write_extension_metadata_outside_the_app() {
        use std::os::unix::fs::MetadataExt;
        let temp = scratch();
        let exe = temp.join("Demo.app/Contents/MacOS/Browsy");
        let bundle = temp.join("Demo.app/Contents/Resources/Browsy");
        directory(&bundle).unwrap();
        fs::write(bundle.join("manifest.json"), "{}").unwrap();
        fs::write(bundle.join("trackers.json"), "[]").unwrap();
        let launch = Launch::new(&exe, &temp, &temp, &[]).unwrap();
        launch.prepare().unwrap();
        let dest = launch.profile.join(BUILTIN);
        let manifest = dest.join("manifest.json");
        assert!(
            launch
                .args
                .contains(&format!("--load-extension={}", dest.display()).into())
        );
        assert_eq!(fs::read_to_string(&manifest).unwrap(), "{}");
        let inode = manifest.metadata().unwrap().ino();
        directory(&dest.join("_metadata")).unwrap();
        launch.prepare().unwrap();
        assert_eq!(manifest.metadata().unwrap().ino(), inode);
        assert!(!bundle.join("_metadata").exists());
        fs::write(&manifest, "modified").unwrap();
        launch.prepare().unwrap();
        assert_eq!(fs::read_to_string(&manifest).unwrap(), "{}");
        fs::remove_file(&manifest).unwrap();
        std::os::unix::fs::symlink(bundle.join("manifest.json"), &manifest).unwrap();
        assert!(launch.prepare().is_err());
        fs::remove_dir_all(temp).unwrap();
    }

    #[test]
    fn real_first_run_provisions_initial_preferences_only_once() {
        let home = scratch();
        let build =
            || Launch::new(Path::new("/App/Contents/MacOS/Browsy"), &home, &home, &[]).unwrap();
        let daily = build();
        assert!(daily.first_run && !daily.agent);
        assert!(daily.args.contains(&"--no-startup-window".into()));
        prepare(&daily.profile, true, false).unwrap();
        let prefs: serde_json::Value =
            serde_json::from_slice(&fs::read(daily.profile.join(INITIAL)).unwrap()).unwrap();
        assert_eq!(
            prefs["brave"]["default_private_search_provider_guid"],
            GOOGLE_GUID
        );
        assert_eq!(
            prefs["default_search_provider_data"]["template_url_data"]["synced_guid"],
            GOOGLE_GUID
        );
        assert_eq!(prefs["session"]["restore_on_startup"], 1);
        assert_eq!(
            prefs["profile"]["default_content_setting_values"]["notifications"],
            2
        );
        assert_eq!(prefs["import_saved_passwords"], false);
        let file = daily.profile.join("Default/Preferences");
        assert!(!file.exists());
        fs::write(&file, "custom settings").unwrap();
        assert!(!build().first_run);
        prepare(&daily.profile, false, false).unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"custom settings");
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn first_run_and_repeat_launch() {
        let p = scratch();
        prepare(&p, false, true).unwrap();
        let file = p.join("Default/Preferences");
        let prefs: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        assert_eq!(
            prefs["profile"]["default_content_setting_values"]["notifications"],
            2
        );
        assert_eq!(prefs["brave"]["tabs"]["vertical_tabs_enabled"], true);
        assert!(prefs.get("default_search_provider_data").is_none());
        assert_eq!(
            prefs["brave"]["default_private_search_provider_guid"],
            GOOGLE_GUID
        );
        assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o600);
        fs::write(&file, b"already configured").unwrap();
        prepare(&p, false, true).unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"already configured");
        fs::remove_dir_all(p).unwrap();
    }

    #[test]
    fn refuses_shared_and_linked_debug_profiles() {
        let p = scratch();
        let launch = || {
            Launch::new(
                Path::new("/App/Contents/MacOS/Browsy"),
                &p,
                &std::env::temp_dir(),
                &["--agent".into(), p.display().to_string()],
            )
        };
        fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(launch().is_err());
        fs::set_permissions(&p, fs::Permissions::from_mode(0o700)).unwrap();
        std::os::unix::fs::symlink(&p, p.join("Default")).unwrap();
        assert!(launch().is_err());
        fs::remove_dir_all(p).unwrap();
    }

    #[test]
    fn launch_defaults_apply_on_first_run_restore_and_agent() {
        let home = scratch();
        let build = |args: &[String]| {
            Launch::new(
                Path::new("/App/Contents/MacOS/Browsy"),
                &home,
                &std::env::temp_dir(),
                args,
            )
            .unwrap()
        };
        let first = build(&[]);
        directory(&first.profile).unwrap();
        fs::write(first.profile.join("First Run"), "").unwrap();
        let restored = build(&[
            "--js-flags=--gc-memory-reducer-start-delay-ms=50000".into(),
            "--disable-features=UseSCContentSharingPicker".into(),
            "--enable-features=WarmScreenCaptureSequoia".into(),
            "--auto-select-desktop-capture-source=Screen".into(),
            "--use-fake-ui-for-media-stream".into(),
        ]);
        let agent = build(&["--agent".into(), home.display().to_string()]);
        assert!(first.first_run && !restored.first_run && agent.agent);
        for launch in [first, restored, agent] {
            let disabled = launch
                .args
                .iter()
                .filter_map(|arg| arg.to_str()?.strip_prefix("--disable-features="))
                .collect::<Vec<_>>();
            assert_eq!(disabled.len(), 1);
            let features: Vec<_> = disabled[0].split(',').collect();
            for name in [
                "brave-web-view-rounded-corners",
                "IPH_BraveShieldsInPageInfo",
                "AIChat",
                "FingerprintInputMetrics",
                "CaptchaMetricsCollection",
                "SerpMetricsFeature",
                "OmniboxOnDeviceHeadProviderIncognito",
                "OmniboxOnDeviceHeadProviderNonIncognito",
                "PartitionAllocAdjustSizeWhenInForeground",
                "PartitionAllocLargeEmptySlotSpanRing",
                "WarmScreenCaptureSequoia",
            ] {
                assert!(features.contains(&name), "Missing opt-out for {name}");
            }
            assert!(!features.contains(&"UseSCContentSharingPicker"));
            let enabled: Vec<_> = launch
                .args
                .iter()
                .filter_map(|arg| arg.to_str()?.strip_prefix("--enable-features="))
                .collect();
            assert_eq!(
                enabled,
                ["ShowBraveShieldsInPageInfo,UseSCContentSharingPicker"]
            );
            let v8: Vec<_> = launch
                .args
                .iter()
                .filter_map(|arg| arg.to_str()?.strip_prefix("--js-flags="))
                .collect();
            assert_eq!(v8, ["--gc-memory-reducer-start-delay-ms=12000"]);
            for prefix in [
                "--disable-component-update",
                "--disable-background-networking",
                "--auto-select-",
                "--auto-accept-",
                "--use-fake-",
                "--use-file-for-fake-",
            ] {
                assert!(
                    !launch
                        .args
                        .iter()
                        .any(|arg| arg.to_string_lossy().starts_with(prefix)),
                    "Unexpected launch override {prefix}"
                );
            }
        }
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn debug_is_explicit_and_separate() {
        let p = scratch();
        let build = |args: &[String]| {
            Launch::new(
                Path::new("/App/Contents/MacOS/Browsy"),
                &p,
                &std::env::temp_dir(),
                args,
            )
        };
        let daily = build(&[
            "--remote-debugging-port=9222".into(),
            "--no-sandbox".into(),
            "https://example.test".into(),
        ])
        .unwrap();
        assert!(
            daily
                .args
                .iter()
                .all(|a| !a.to_string_lossy().contains("debugging") && a != "--no-sandbox")
        );
        assert_eq!(daily.args.last().unwrap(), "https://example.test");
        assert!(build(&["--agent".into(), daily.profile.display().to_string()]).is_err());
        let agent = build(&["--agent".into(), p.display().to_string()]).unwrap();
        assert_ne!(daily.profile, agent.profile);
        assert!(agent.args.contains(&"--remote-debugging-port=0".into()));
        fs::remove_dir_all(p).unwrap();
    }
}
