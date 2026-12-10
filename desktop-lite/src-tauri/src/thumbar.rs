// The taskbar thumbnail's buttons (Electron's setThumbarButtons): ITaskbarList3 on the window, clicks back to the host.
// Called on the main thread only: the taskbar object and the icons live there.

use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::OnceLock;

use base64::Engine;
use serde_json::{json, Value};
use tauri::{AppHandle, WebviewWindow};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
};
use windows::Win32::UI::Shell::{
    DefSubclassProc, ITaskbarList3, SetWindowSubclass, TaskbarList, THBF_DISABLED, THBF_ENABLED,
    THB_FLAGS, THB_ICON, THB_TOOLTIP, THUMBBUTTON,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateIconFromResourceEx, DestroyIcon, GetSystemMetrics, HICON, LR_DEFAULTCOLOR, SM_CXSMICON,
    WM_COMMAND,
};

const THBN_CLICKED: usize = 0x1800;

static APP: OnceLock<AppHandle> = OnceLock::new();

thread_local! {
    static TASKBAR: RefCell<Option<ITaskbarList3>> = const { RefCell::new(None) };
    /// The icons each window's buttons show now, freed when they're replaced.
    static ICONS: RefCell<HashMap<isize, Vec<HICON>>> = RefCell::new(HashMap::new());
}

fn taskbar() -> Option<ITaskbarList3> {
    TASKBAR.with(|t| {
        let mut t = t.borrow_mut();
        if t.is_none() {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
                let list: ITaskbarList3 =
                    CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER).ok()?;
                list.HrInit().ok()?;
                *t = Some(list);
            }
        }
        t.clone()
    })
}

unsafe extern "system" fn on_message(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
    _id: usize,
    win: usize,
) -> LRESULT {
    if msg == WM_COMMAND && (wp.0 >> 16) & 0xffff == THBN_CLICKED {
        if let Some(app) = APP.get() {
            crate::host(app).send(json!({ "ev": "thumbar", "win": win, "button": wp.0 & 0xffff }));
        }
        return LRESULT(0);
    }
    DefSubclassProc(hwnd, msg, wp, lp)
}

/// Sets the window's buttons: added the first time (the taskbar takes them once), updated after.
pub fn set(app: &AppHandle, window: &WebviewWindow, win: u64, buttons: &[Value]) {
    let _ = APP.set(app.clone());
    let (Ok(hwnd), Some(list)) = (window.hwnd(), taskbar()) else {
        return;
    };
    let size = unsafe { GetSystemMetrics(SM_CXSMICON) };
    let mut icons = Vec::new();
    let thumbs: Vec<THUMBBUTTON> = buttons
        .iter()
        .take(7) // the taskbar's limit
        .enumerate()
        .map(|(i, b)| {
            let png = base64::engine::general_purpose::STANDARD
                .decode(b.get("png").and_then(Value::as_str).unwrap_or(""))
                .unwrap_or_default();
            // PNG data is a valid icon resource since Vista: no decoding of our own.
            let icon = unsafe {
                CreateIconFromResourceEx(&png, true, 0x0003_0000, size, size, LR_DEFAULTCOLOR)
            }
            .unwrap_or_default();
            icons.push(icon);
            let mut tip = [0u16; 260];
            let text: Vec<u16> = b
                .get("tooltip")
                .and_then(Value::as_str)
                .unwrap_or("")
                .encode_utf16()
                .take(259)
                .collect();
            tip[..text.len()].copy_from_slice(&text);
            let disabled = b.get("disabled").and_then(Value::as_bool).unwrap_or(false);
            THUMBBUTTON {
                dwMask: THB_ICON | THB_TOOLTIP | THB_FLAGS,
                iId: i as u32,
                hIcon: icon,
                szTip: tip,
                dwFlags: if disabled {
                    THBF_DISABLED
                } else {
                    THBF_ENABLED
                },
                ..Default::default()
            }
        })
        .collect();
    let key = hwnd.0 as isize;
    let added = ICONS.with(|m| m.borrow().contains_key(&key));
    let ok = unsafe {
        if added {
            list.ThumbBarUpdateButtons(hwnd, &thumbs).is_ok()
        } else {
            let _ = SetWindowSubclass(hwnd, Some(on_message), 1, win as usize);
            list.ThumbBarAddButtons(hwnd, &thumbs).is_ok()
        }
    };
    // Not added (taskbar button not there yet): tried again with the next state.
    let stale = if ok {
        ICONS.with(|m| m.borrow_mut().insert(key, icons))
    } else {
        Some(icons)
    };
    for icon in stale.into_iter().flatten() {
        unsafe {
            let _ = DestroyIcon(icon);
        }
    }
}

/// The window is going: its icons with it.
pub fn forget(window: &WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    for icon in ICONS
        .with(|m| m.borrow_mut().remove(&(hwnd.0 as isize)))
        .into_iter()
        .flatten()
    {
        unsafe {
            let _ = DestroyIcon(icon);
        }
    }
}
