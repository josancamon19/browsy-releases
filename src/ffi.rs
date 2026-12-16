//! Keep pointers at the Mac boundary. All arguments live until ChromeMain returns.
use crate::{
    launch::Launch,
    sidebar::{Command, ImportDraft, Sidebar},
};
use std::{
    env,
    ffi::{CString, c_char, c_int},
    io,
    os::unix::ffi::OsStrExt,
    path::PathBuf,
    ptr,
};

type EnterBrowser = extern "C" fn(c_int, *const *const c_char, *mut Sidebar, bool) -> c_int;

fn start(enter: EnterBrowser) -> io::Result<c_int> {
    let home =
        PathBuf::from(env::var_os("HOME").ok_or_else(|| io::Error::other("No home directory"))?);
    let args: Vec<String> = env::args_os()
        .skip(1)
        .filter_map(|s| s.into_string().ok())
        .collect();
    let config = Launch::new(&env::current_exe()?, &home, &env::temp_dir(), &args)?;
    config.prepare()?;
    let mut sidebar = Sidebar::open(config.profile.join("Sidebar.json"))
        .map_err(|message| {
            eprintln!("Browsy sidebar disabled: {message}");
        })
        .ok();
    let strings: Vec<CString> = config
        .args
        .iter()
        .map(|s| CString::new(s.as_bytes()))
        .collect::<Result<_, _>>()?;
    let mut args: Vec<_> = strings.iter().map(|s| s.as_ptr()).collect();
    args.push(ptr::null());
    Ok(enter(
        strings.len() as c_int,
        args.as_ptr(),
        sidebar.as_mut().map_or(ptr::null_mut(), ptr::from_mut),
        config.agent,
    ))
}

#[unsafe(no_mangle)]
pub extern "C" fn browsy_start(enter: EnterBrowser, report: extern "C" fn(*const c_char)) -> c_int {
    start(enter).unwrap_or_else(|err| {
        let message = format!("Could not start Browsy. {err}");
        if env::args_os().nth(1).is_some_and(|arg| arg == "--agent") {
            eprintln!("{message}");
        } else if let Ok(text) = CString::new(message.as_str()) {
            report(text.as_ptr());
        } else {
            eprintln!("{message}");
        }
        1
    })
}

fn reply(value: Result<serde_json::Value, String>) -> *mut c_char {
    let value = value.unwrap_or_else(|message| serde_json::json!({"error":message}));
    CString::new(value.to_string())
        .expect("JSON escapes NUL")
        .into_raw()
}

fn command(input: &[u8]) -> Result<Command, String> {
    serde_json::from_slice(input).map_err(|_| "Invalid sidebar request".into())
}

/// The browser guarantees main-thread calls with a valid model and one complete
/// UTF-8 JSON buffer. The result belongs to Rust until browsy_release is called.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn browsy_request(
    sidebar: *mut Sidebar,
    bytes: *const u8,
    count: usize,
) -> *mut c_char {
    if sidebar.is_null() || bytes.is_null() {
        return ptr::null_mut();
    }
    let input = unsafe { std::slice::from_raw_parts(bytes, count) };
    let model = unsafe { &mut *sidebar };
    reply(command(input).and_then(|cmd| model.run(cmd)))
}

/// Main thread only. The new draft owns its data independently of the model.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn browsy_import_begin(sidebar: *const Sidebar) -> *mut ImportDraft {
    let Some(model) = (unsafe { sidebar.as_ref() }) else {
        return ptr::null_mut();
    };
    Box::into_raw(Box::new(model.import_draft()))
}

/// The background task owns the draft exclusively until handing it back to AppKit.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn browsy_import_review(
    draft: *mut ImportDraft,
    bytes: *const u8,
    count: usize,
) -> *mut c_char {
    if draft.is_null() || bytes.is_null() {
        return ptr::null_mut();
    }
    let input = unsafe { std::slice::from_raw_parts(bytes, count) };
    let draft = unsafe { &mut *draft };
    reply(command(input).and_then(|cmd| draft.review(cmd)))
}

/// Main thread after review. The caller still owns the now empty draft.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn browsy_import_accept(
    sidebar: *mut Sidebar,
    draft: *mut ImportDraft,
) -> *mut c_char {
    if sidebar.is_null() || draft.is_null() {
        return ptr::null_mut();
    }
    let model = unsafe { &mut *sidebar };
    reply(model.accept_import(unsafe { &mut *draft }))
}

/// Release exactly once, including if review was cancelled or failed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn browsy_import_drop(draft: *mut ImportDraft) {
    if !draft.is_null() {
        drop(unsafe { Box::from_raw(draft) });
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn browsy_release(ptr: *mut c_char) {
    if !ptr.is_null() {
        drop(unsafe { CString::from_raw(ptr) });
    }
}
