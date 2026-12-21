//! Rust bridge to native macOS `UNUserNotificationCenter` (`macos_notify.m`).
//! On non-macOS targets, or when running unpackaged without a `.app` bundle,
//! commands report `available = false` so the web UI falls back cleanly.

use serde_json::Value;
use tauri::AppHandle;

#[cfg(target_os = "macos")]
mod imp {
    use std::{
        ffi::{CStr, CString},
        os::raw::{c_char, c_int, c_void},
        sync::OnceLock,
    };
    use tauri::{AppHandle, Manager};
    use tokio::sync::oneshot;

    static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();

    extern "C" {
        fn yard_notify_available() -> c_int;
        fn yard_notify_init(cb: extern "C" fn(*const c_char));
        fn yard_notify_permission_status(ctx: *mut c_void, cb: extern "C" fn(*mut c_void, c_int));
        fn yard_notify_request_permission(ctx: *mut c_void, cb: extern "C" fn(*mut c_void, c_int));
        fn yard_notify_show(json_utf8: *const c_char);
        fn yard_notify_dismiss(json_utf8: *const c_char);
    }

    extern "C" fn on_action(json_utf8: *const c_char) {
        if json_utf8.is_null() {
            return;
        }
        let Ok(raw) = unsafe { CStr::from_ptr(json_utf8) }.to_str() else {
            return;
        };
        let Ok(val) = serde_json::from_str::<serde_json::Value>(raw) else {
            return;
        };
        let Some(app) = APP_HANDLE.get() else {
            return;
        };
        let is_open = val["action"].as_str() == Some("open");
        if let Some(window) = app.get_webview_window("main") {
            if is_open {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            let encoded = serde_json::to_string(&val).unwrap_or_else(|_| "{}".into());
            let script = format!(
                "window.dispatchEvent(new CustomEvent('switchyard:notify-action', {{ detail: {encoded} }}))"
            );
            if let Err(e) = window.eval(&script) {
                eprintln!("switchyard: could not dispatch notification action: {e}");
            }
        }
    }

    extern "C" fn on_perm(ctx: *mut c_void, status: c_int) {
        let tx = unsafe { Box::from_raw(ctx as *mut oneshot::Sender<c_int>) };
        let _ = tx.send(status);
    }

    fn code_to_str(code: c_int) -> &'static str {
        match code {
            3 => "granted",
            2 => "denied",
            1 => "prompt",
            _ => "unsupported",
        }
    }

    pub fn available() -> bool {
        unsafe { yard_notify_available() != 0 }
    }

    pub fn init(app: &AppHandle) {
        let _ = APP_HANDLE.set(app.clone());
        unsafe { yard_notify_init(on_action) };
    }

    pub async fn permission_status() -> &'static str {
        let (tx, rx) = oneshot::channel();
        let ctx = Box::into_raw(Box::new(tx)) as *mut c_void;
        unsafe { yard_notify_permission_status(ctx, on_perm) };
        code_to_str(rx.await.unwrap_or(0))
    }

    pub async fn request_permission() -> &'static str {
        let (tx, rx) = oneshot::channel();
        let ctx = Box::into_raw(Box::new(tx)) as *mut c_void;
        unsafe { yard_notify_request_permission(ctx, on_perm) };
        code_to_str(rx.await.unwrap_or(0))
    }

    pub fn show(payload: &serde_json::Value) {
        if let Ok(c) = CString::new(payload.to_string()) {
            unsafe { yard_notify_show(c.as_ptr()) };
        }
    }

    pub fn dismiss(ids: &[String]) {
        if ids.is_empty() {
            return;
        }
        if let Ok(s) = serde_json::to_string(ids) {
            if let Ok(c) = CString::new(s) {
                unsafe { yard_notify_dismiss(c.as_ptr()) };
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use tauri::AppHandle;
    pub fn available() -> bool { false }
    pub fn init(_app: &AppHandle) {}
    pub async fn permission_status() -> &'static str { "unsupported" }
    pub async fn request_permission() -> &'static str { "unsupported" }
    pub fn show(_payload: &serde_json::Value) {}
    pub fn dismiss(_ids: &[String]) {}
}

pub fn init(app: &AppHandle) {
    imp::init(app);
}

#[tauri::command]
pub fn notify_available() -> bool {
    imp::available()
}

#[tauri::command]
pub async fn notify_permission() -> String {
    imp::permission_status().await.to_string()
}

#[tauri::command]
pub async fn notify_request_permission() -> String {
    imp::request_permission().await.to_string()
}

#[tauri::command]
pub fn notify_show(payload: Value) {
    imp::show(&payload);
}

#[tauri::command]
pub fn notify_dismiss(ids: Vec<String>) {
    imp::dismiss(&ids);
}
