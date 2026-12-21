// Musikava Lite: a Tauri shell for the desktop app (the Windows app, the light one on Linux and macOS). The app itself (desktop/src: its server, its client for a server,
// downloads, rooms) runs as before in Node, with Electron's API answered by desktop-lite/host/electron.ts; this shell
// gives it windows, dialogs, the clipboard and links, and fetches the Node runtime the first time.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod boot;
#[cfg(windows)]
mod thumbar;

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use base64::Engine;
use serde_json::{json, Value};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_opener::OpenerExt;

/// The page's start-up script: desktop/src/preload.ts over host/renderer.ts (scripts/bundle.mjs).
const PRELOAD: &str = include_str!("../../dist/preload.js");
/// The marker on the host's lines meant for the shell (its other output is the server's log).
const MARK: &str = "\u{1}MK";
/// Where the shell's own pages (splash, first start) are served: Tauri's custom protocol, which WebView2 reaches as
/// http://tauri.localhost and WebKit (Linux, macOS) as tauri://localhost.
#[cfg(windows)]
const SHELL_ORIGIN: &str = "http://tauri.localhost";
#[cfg(not(windows))]
const SHELL_ORIGIN: &str = "tauri://localhost";

/// The same for every window: WebView2 shares one browser process per set of arguments (WebKit ignores them).
const BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";

/// BROWSER_ARGS, plus Chromium's remote debugging (DevTools, on 127.0.0.1 only) when MUSIKAVA_DEBUG_PORT names a port:
/// for measuring the page in the light app itself. Plus the proxy the host found for the windows (session.setProxy in
/// host/electron.ts: WinHTTP's, or HTTPS_PROXY, which WebView2 doesn't read by itself), from the first window's message.
/// Read once, so every window keeps the same arguments.
pub(crate) fn browser_args(proxy: Option<&Value>) -> &'static str {
    static ARGS: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    ARGS.get_or_init(|| {
        let mut args = BROWSER_ARGS.to_string();
        if let Some(port) = std::env::var("MUSIKAVA_DEBUG_PORT").ok().and_then(|p| p.trim().parse::<u16>().ok()) {
            if port >= 1024 {
                args.push_str(&format!(" --remote-debugging-port={port}"));
            }
        }
        // One argument each: no spaces or quotes that would start another.
        let clean = |v: &str| v.chars().filter(|c| !c.is_whitespace() && *c != '"').collect::<String>();
        if let Some(p) = proxy {
            if let Some(rules) = p.get("proxyRules").and_then(Value::as_str).map(clean).filter(|r| !r.is_empty()) {
                args.push_str(&format!(" --proxy-server={rules}"));
                if let Some(bypass) = p.get("proxyBypassRules").and_then(Value::as_str).map(clean).filter(|b| !b.is_empty()) {
                    args.push_str(&format!(" --proxy-bypass-list={}", bypass.replace(',', ";")));
                }
            }
        }
        args
    })
}

#[derive(Default)]
struct Host {
    stdin: Mutex<Option<ChildStdin>>,
    child: Mutex<Option<Child>>,
    pending: Mutex<HashMap<u64, tokio::sync::oneshot::Sender<Value>>>,
    next: AtomicU64,
}

impl Host {
    pub(crate) fn send(&self, m: Value) {
        if let Some(stdin) = self.stdin.lock().unwrap().as_mut() {
            let _ = writeln!(stdin, "{m}");
            let _ = stdin.flush();
        }
    }
}

pub(crate) fn host(app: &AppHandle) -> tauri::State<'_, Host> {
    app.state::<Host>()
}

/// "w12" -> 12: the host's number for a window.
fn window_id(w: &WebviewWindow) -> Option<u64> {
    w.label().strip_prefix('w')?.parse().ok()
}

// ---- The page's commands -------------------------------------------------------------------------------------------

/// ipcRenderer.invoke: asked of the host, answered when it replies.
#[tauri::command]
async fn ipc_invoke(
    app: AppHandle,
    window: WebviewWindow,
    channel: String,
    args: Value,
) -> Result<Value, String> {
    let win = window_id(&window).ok_or("not a window of the app")?;
    let url = window.url().map(|u| u.to_string()).unwrap_or_default();
    let h = host(&app);
    let req = h.next.fetch_add(1, Ordering::Relaxed) + 1;
    let (tx, rx) = tokio::sync::oneshot::channel();
    h.pending.lock().unwrap().insert(req, tx);
    h.send(json!({ "ev": "ipc", "win": win, "url": url, "channel": channel, "args": args, "req": req }));
    let reply = rx.await.map_err(|_| "the app stopped".to_string())?;
    match reply.get("error").and_then(Value::as_str) {
        Some(e) => Err(e.to_string()),
        None => Ok(reply.get("value").cloned().unwrap_or(Value::Null)),
    }
}

/// ipcRenderer.send: no answer.
#[tauri::command]
fn ipc_send(app: AppHandle, window: WebviewWindow, channel: String, args: Value) {
    if let Some(win) = window_id(&window) {
        let url = window.url().map(|u| u.to_string()).unwrap_or_default();
        host(&app)
            .send(json!({ "ev": "ipc", "win": win, "url": url, "channel": channel, "args": args }));
    }
}

/// The first-start page's "Try again".
#[tauri::command]
fn boot_retry(app: AppHandle) {
    tauri::async_runtime::spawn(boot::start(app));
}

// ---- The host ------------------------------------------------------------------------------------------------------

/// Where the app keeps what it fetched and its log: %LOCALAPPDATA%\Musikava.
pub fn local_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .local_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("Musikava")
}

/// Paths without the \\?\ prefix: Node's module loader doesn't take them.
fn plain(p: PathBuf) -> PathBuf {
    let s = p.to_string_lossy();
    s.strip_prefix(r"\\?\").map(PathBuf::from).unwrap_or(p)
}

pub fn spawn_host(app: &AppHandle, node: PathBuf) -> Result<(), String> {
    let resources = plain(app.path().resource_dir().map_err(|e| e.to_string())?);
    let dir = local_dir(app);
    let _ = std::fs::create_dir_all(&dir);
    let log = std::fs::File::create(dir.join("lite.log")).map_err(|e| e.to_string())?;
    let mut cmd = Command::new(node);
    cmd.args(["--use-system-ca", "--disable-warning=ExperimentalWarning"])
        .arg(resources.join("host").join("main.mjs"))
        .env("MUSIKAVA_LITE_RESOURCES", &resources)
        .env(
            "MUSIKAVA_LITE_VERSION",
            app.package_info().version.to_string(),
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::from(log.try_clone().map_err(|e| e.to_string())?));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let stdout = child.stdout.take().ok_or("no output")?;
    let h = host(app);
    *h.stdin.lock().unwrap() = child.stdin.take();
    *h.child.lock().unwrap() = Some(child);

    let app = app.clone();
    std::thread::spawn(move || {
        let mut log = log;
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            match line
                .strip_prefix(MARK)
                .and_then(|l| serde_json::from_str::<Value>(l).ok())
            {
                Some(m) => from_host(&app, m),
                None => {
                    let _ = writeln!(log, "{line}");
                }
            }
        }
        // The host is gone: the app with it.
        app.exit(0);
    });
    Ok(())
}

fn reply(app: &AppHandle, req: &Value, extra: Value) {
    let mut m = json!({ "ev": "reply", "req": req });
    if let (Some(o), Some(e)) = (m.as_object_mut(), extra.as_object()) {
        o.extend(e.clone());
    }
    host(app).send(m);
}

fn window_of(app: &AppHandle, m: &Value) -> Option<WebviewWindow> {
    app.get_webview_window(&format!("w{}", m.get("win")?.as_u64()?))
}

fn str_of<'a>(m: &'a Value, key: &str) -> &'a str {
    m.get(key).and_then(Value::as_str).unwrap_or("")
}

/// What the host asks of the shell.
fn from_host(app: &AppHandle, m: Value) {
    let req = m.get("req").cloned().unwrap_or(Value::Null);
    match str_of(&m, "cmd") {
        "win.create" => {
            if let Err(e) = create_window(app, &m) {
                eprintln!("window: {e}");
            }
        }
        "win.show" => {
            if let Some(w) = window_of(app, &m) {
                let _ = w.show();
                // The first-start page, if still there, goes once the app shows.
                if let Some(b) = app.get_webview_window("boot") {
                    let _ = b.destroy();
                }
            }
        }
        "win.focus" => {
            if let Some(w) = window_of(app, &m) {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }
        "win.maximize" => {
            if let Some(w) = window_of(app, &m) {
                let _ = w.maximize();
            }
        }
        "win.destroy" => {
            if let Some(w) = window_of(app, &m) {
                #[cfg(windows)]
                thumbar::forget(&w);
                let _ = w.destroy();
            }
        }
        "win.eval" => {
            if let Some(w) = window_of(app, &m) {
                let _ = w.eval(str_of(&m, "js"));
            }
        }
        "win.emit" => {
            if let Some(w) = window_of(app, &m) {
                let channel = m.get("channel").cloned().unwrap_or(Value::Null);
                let args = m.get("args").cloned().unwrap_or(Value::Null);
                let _ = w.eval(format!(
                    "window.__musikavaEmit&&window.__musikavaEmit({channel},{args})"
                ));
            }
        }
        "win.icon" => {
            let png = base64::engine::general_purpose::STANDARD
                .decode(str_of(&m, "png"))
                .unwrap_or_default();
            if let (Some(w), Ok(img)) = (window_of(app, &m), tauri::image::Image::from_bytes(&png))
            {
                let _ = w.set_icon(img);
            }
        }
        #[cfg(windows)]
        "win.thumbar" => {
            if let (Some(w), Some(win)) = (window_of(app, &m), m.get("win").and_then(Value::as_u64))
            {
                let buttons = m
                    .get("buttons")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let a = app.clone();
                let _ = app.run_on_main_thread(move || thumbar::set(&a, &w, win, &buttons));
            }
        }
        "win.theme" => {
            if let (Some(w), Some((r, g, b))) = (window_of(app, &m), hex(str_of(&m, "color"))) {
                let dark = (r as u32 * 299 + g as u32 * 587 + b as u32 * 114) / 1000 < 128;
                let _ = w.set_theme(Some(if dark {
                    tauri::Theme::Dark
                } else {
                    tauri::Theme::Light
                }));
                let _ = w.set_background_color(Some(tauri::window::Color(r, g, b, 255)));
            }
        }
        "dialog.open" => {
            let a = app.clone();
            app.dialog()
                .file()
                .pick_folder(move |p| reply(&a, &req, json!({ "path": p.map(|f| f.to_string()) })));
        }
        "dialog.save" => {
            let a = app.clone();
            let mut d = app.dialog().file();
            let default = PathBuf::from(str_of(&m, "defaultPath"));
            if let Some(dir) = default.parent() {
                d = d.set_directory(dir);
            }
            if let Some(name) = default.file_name() {
                d = d.set_file_name(name.to_string_lossy());
            }
            for f in m
                .get("filters")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                let exts: Vec<&str> = f
                    .get("extensions")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .collect();
                d = d.add_filter(str_of(f, "name"), &exts);
            }
            d.save_file(move |p| reply(&a, &req, json!({ "path": p.map(|f| f.to_string()) })));
        }
        "dialog.message" => {
            let a = app.clone();
            app.dialog()
                .message(str_of(&m, "message"))
                .title("Musikava")
                .buttons(MessageDialogButtons::OkCancelCustom(
                    str_of(&m, "ok").into(),
                    str_of(&m, "cancel").into(),
                ))
                .show(move |ok| reply(&a, &req, json!({ "ok": ok })));
        }
        "clipboard.image" => {
            let png = base64::engine::general_purpose::STANDARD
                .decode(str_of(&m, "png"))
                .unwrap_or_default();
            let result = tauri::image::Image::from_bytes(&png)
                .map_err(|e| e.to_string())
                .and_then(|img| app.clipboard().write_image(&img).map_err(|e| e.to_string()));
            reply(
                app,
                &req,
                match result {
                    Ok(()) => json!({ "ok": true }),
                    Err(e) => json!({ "ok": false, "error": e }),
                },
            );
        }
        "shell.open" => {
            let url = str_of(&m, "url");
            if url.starts_with("https://") || url.starts_with("http://") {
                let _ = app.opener().open_url(url, None::<&str>);
            }
        }
        "shell.reveal" => {
            let _ = app.opener().reveal_item_in_dir(str_of(&m, "path"));
        }
        "power.awake" => {
            let on = m.get("on").and_then(Value::as_bool).unwrap_or(false);
            // Kept by the thread that set it: the main one, there for the app's whole life.
            let _ = app.run_on_main_thread(move || keep_awake(on));
        }
        "reply" => {
            if let Some(tx) = m
                .get("req")
                .and_then(Value::as_u64)
                .and_then(|r| host(app).pending.lock().unwrap().remove(&r))
            {
                let _ = tx.send(m);
            }
        }
        "app.quit" => app.exit(0),
        _ => {}
    }
}

#[cfg(windows)]
fn keep_awake(on: bool) {
    use windows_sys::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED,
    };
    unsafe {
        SetThreadExecutionState(if on {
            ES_CONTINUOUS | ES_SYSTEM_REQUIRED
        } else {
            ES_CONTINUOUS
        });
    }
}

/// macOS and Linux: a system tool holds the computer awake while it runs. Its input is a pipe from this app, so it
/// ends with the app even after a crash (caffeinate also watches this process).
#[cfg(not(windows))]
fn keep_awake(on: bool) {
    static HOLD: Mutex<Option<Child>> = Mutex::new(None);
    let mut hold = HOLD.lock().unwrap_or_else(|e| e.into_inner());
    if !on {
        if let Some(mut c) = hold.take() {
            // Its input closed first: cat (Linux) ends by itself, and with it the lock.
            drop(c.stdin.take());
            let _ = c.kill();
            let _ = c.wait();
        }
        return;
    }
    if hold.is_some() {
        return;
    }
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = Command::new("caffeinate");
        c.args(["-i", "-w", std::process::id().to_string().as_str()]);
        c
    };
    #[cfg(not(target_os = "macos"))]
    let mut cmd = {
        let mut c = Command::new("systemd-inhibit");
        c.args(["--what=sleep:idle", "--who=Musikava", "--why=Downloading", "--mode=block", "cat"]);
        c
    };
    // No such tool (a Linux without systemd): the computer may sleep as before.
    *hold = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok();
}

fn hex(s: &str) -> Option<(u8, u8, u8)> {
    let s = s.strip_prefix('#')?;
    if s.len() != 6 {
        return None;
    }
    let n = u32::from_str_radix(s, 16).ok()?;
    Some(((n >> 16) as u8, (n >> 8) as u8, n as u8))
}

/// Pages that stay in the app's window: its own (the shell's, the local server's or client's) and the page it opened.
fn stays(url: &url::Url, home: &Option<url::Url>) -> bool {
    let host = url.host_str().unwrap_or("");
    host == "127.0.0.1"
        || url.as_str().starts_with(SHELL_ORIGIN)
        || home.as_ref().is_some_and(|h| h.origin() == url.origin())
}

fn create_window(app: &AppHandle, m: &Value) -> Result<(), String> {
    let id = m.get("win").and_then(Value::as_u64).ok_or("no window id")?;
    let o = m.get("opts").cloned().unwrap_or(Value::Null);
    let num = |k: &str| o.get(k).and_then(Value::as_f64);
    let (target, home) = match m.get("url").and_then(Value::as_str) {
        Some(u) => {
            let parsed = url::Url::parse(u).map_err(|e| e.to_string())?;
            (WebviewUrl::External(parsed.clone()), Some(parsed))
        }
        // A page of the shell's own (splash.html?lang=it), with its query.
        None => (
            WebviewUrl::External(
                format!("{SHELL_ORIGIN}/{}", str_of(m, "page"))
                    .parse()
                    .map_err(|e: url::ParseError| e.to_string())?,
            ),
            None,
        ),
    };
    let script = format!(
        "window.__MUSIKAVA_SYNC__={};window.__MUSIKAVA_MEDIA__={};\n{PRELOAD}",
        m.get("sync").cloned().unwrap_or(json!({})),
        m.get("mediaBase").cloned().unwrap_or(json!(""))
    );
    let a = app.clone();
    let b = app.clone();
    let c = app.clone();
    let nav_home = home.clone();
    let mut builder = WebviewWindowBuilder::new(app, format!("w{id}"), target)
        .title(o.get("title").and_then(Value::as_str).unwrap_or("Musikava"))
        .inner_size(
            num("width").unwrap_or(1280.0),
            num("height").unwrap_or(820.0),
        )
        .decorations(o.get("frame").and_then(Value::as_bool).unwrap_or(true))
        .resizable(o.get("resizable").and_then(Value::as_bool).unwrap_or(true))
        .visible(false)
        // The page's title ("Title · Artist" while playing) is the window's: the taskbar and its preview show it.
        .on_document_title_changed(|w, title| {
            let _ = w.set_title(&title);
        })
        .initialization_script(&script)
        .additional_browser_args(browser_args(m.get("proxy")))
        .on_navigation(move |url| {
            let ok = stays(url, &nav_home);
            if !ok && (url.scheme() == "https" || url.scheme() == "http") {
                let _ = a.opener().open_url(url.as_str(), None::<&str>);
            }
            ok
        })
        .on_new_window(move |url, _features| {
            if url.scheme() == "https" || url.scheme() == "http" {
                let _ = b.opener().open_url(url.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        })
        .on_page_load(move |w, payload| {
            if payload.event() == PageLoadEvent::Finished {
                if let Some(win) = window_id(&w) {
                    host(&c).send(json!({ "ev": "ready", "win": win }));
                }
            }
        });
    if let (Some(w), Some(h)) = (num("minWidth"), num("minHeight")) {
        builder = builder.min_inner_size(w, h);
    }
    match (num("x"), num("y")) {
        (Some(x), Some(y)) if o.get("center").and_then(Value::as_bool) != Some(true) => {
            builder = builder.position(x, y)
        }
        _ => builder = builder.center(),
    }
    let window = builder.build().map_err(|e| e.to_string())?;

    let app = app.clone();
    let w = window.clone();
    window.on_window_event(move |e| match e {
        WindowEvent::CloseRequested { api, .. } => {
            // The host closes it (after keeping its place), as Electron's "close".
            api.prevent_close();
            bounds(&app, &w);
            host(&app).send(json!({ "ev": "close", "win": id }));
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => bounds(&app, &w),
        _ => {}
    });
    Ok(())
}

/// The window's place for next time (Electron's getNormalBounds), in logical pixels.
fn bounds(app: &AppHandle, w: &WebviewWindow) {
    let (Some(id), Ok(scale)) = (window_id(w), w.scale_factor()) else {
        return;
    };
    let (Ok(pos), Ok(size)) = (w.outer_position(), w.inner_size()) else {
        return;
    };
    let pos = pos.to_logical::<f64>(scale);
    let size = size.to_logical::<f64>(scale);
    let maximized = w.is_maximized().unwrap_or(false);
    host(app).send(json!({ "ev": "bounds", "win": id, "x": pos.x, "y": pos.y, "width": size.width, "height": size.height, "maximized": maximized }));
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            host(app).send(json!({ "ev": "second-instance" }));
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(Host::default())
        .invoke_handler(tauri::generate_handler![ipc_invoke, ipc_send, boot_retry])
        .setup(|app| {
            tauri::async_runtime::spawn(boot::start(app.handle().clone()));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to start Musikava");

    app.run(|app, event| match event {
        // No window for a moment (the first-start page gone, the app's not open yet): the host decides when to quit.
        RunEvent::ExitRequested {
            api, code: None, ..
        } if host(app).child.lock().unwrap().is_some() => api.prevent_exit(),
        RunEvent::Exit => {
            if let Some(mut child) = host(app).child.lock().unwrap().take() {
                let _ = child.kill();
            }
        }
        _ => {}
    });
}
