//! Keep pointers at the Mac boundary. All arguments live until ChromeMain returns.
use crate::{launch::Launch, sidebar::Sidebar};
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
    let value = serde_json::from_slice(input)
        .map_err(|_| "Invalid sidebar request".into())
        .and_then(|cmd| model.run(cmd))
        .unwrap_or_else(|message| serde_json::json!({"error":message}));
    CString::new(value.to_string())
        .expect("JSON escapes NUL")
        .into_raw()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn browsy_release(ptr: *mut c_char) {
    if !ptr.is_null() {
        drop(unsafe { CString::from_raw(ptr) });
    }
}
