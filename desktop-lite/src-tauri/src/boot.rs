// The first start: the Node runtime the app runs on, fetched once from nodejs.org into %LOCALAPPDATA%\Musikava\runtime,
// checked against the SHA-256 written here before anything of it runs.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const NODE_VERSION: &str = "26.15.0";
/// node-v26.15.0-win-x64.zip, from https://nodejs.org/dist/v26.15.0/SHASUMS256.txt.
const NODE_SHA256: &str = "879421a4c4fc4c77a55c8e12ac1e1dadb3c4d4a52292d89d86a853468ba97f53";
const NODE_ZIP_SIZE: u64 = 41_178_511;

fn node_dir(app: &AppHandle) -> PathBuf {
    crate::local_dir(app)
        .join("runtime")
        .join(format!("node-v{NODE_VERSION}"))
}

/// Starts the app: Node first if it isn't here yet (with a page that shows how far along it is).
pub async fn start(app: AppHandle) {
    let node = node_dir(&app).join("node.exe");
    if !node.exists() {
        let page = boot_window(&app);
        if let Err(e) = fetch_node(&app, &node).await {
            if let Some(w) = page {
                let _ = w.eval(format!("window.fail({})", serde_json::json!(e)));
            }
            return;
        }
    }
    if let Err(e) = crate::spawn_host(&app, node) {
        if let Some(w) = boot_window(&app) {
            let _ = w.eval(format!("window.fail({})", serde_json::json!(e)));
        }
    }
}

fn boot_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    if let Some(w) = app.get_webview_window("boot") {
        return Some(w);
    }
    let w = WebviewWindowBuilder::new(app, "boot", WebviewUrl::App("bootstrap.html".into()))
        .title("Musikava")
        .inner_size(460.0, 260.0)
        .resizable(false)
        .center()
        .additional_browser_args(crate::browser_args(None))
        .build()
        .ok()?;
    // Closed by the person before the app is there: nothing else to show, so the app ends.
    let a = app.clone();
    w.on_window_event(move |e| {
        if let WindowEvent::CloseRequested { .. } = e {
            if a.get_webview_window("w1").is_none() {
                a.exit(0);
            }
        }
    });
    Some(w)
}

async fn fetch_node(app: &AppHandle, node: &Path) -> Result<(), String> {
    let dir = node.parent().ok_or("no folder")?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let zip_path = dir.join("node.zip.part");
    let url = format!("https://nodejs.org/dist/v{NODE_VERSION}/node-v{NODE_VERSION}-win-x64.zip");
    let res = reqwest::get(&url).await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("nodejs.org: HTTP {}", res.status()));
    }
    let mut file = std::fs::File::create(&zip_path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut done: u64 = 0;
    let mut shown: u64 = 0;
    let mut body = res.bytes_stream();
    while let Some(chunk) = body.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        hash.update(&chunk);
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        done += chunk.len() as u64;
        if done - shown > 512 * 1024 {
            shown = done;
            if let Some(w) = app.get_webview_window("boot") {
                let _ = w.eval(format!("window.progress({done},{NODE_ZIP_SIZE})"));
            }
        }
    }
    drop(file);
    let digest: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if done != NODE_ZIP_SIZE || digest != NODE_SHA256 {
        let _ = std::fs::remove_file(&zip_path);
        return Err("The download doesn't match the expected file (checksum).".into());
    }
    extract_node(&zip_path, node)?;
    let _ = std::fs::remove_file(&zip_path);
    Ok(())
}

/// Only node.exe is needed from the archive: written beside, renamed when whole.
fn extract_node(zip_path: &Path, node: &Path) -> Result<(), String> {
    let mut archive =
        zip::ZipArchive::new(std::fs::File::open(zip_path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    let name = format!("node-v{NODE_VERSION}-win-x64/node.exe");
    let mut entry = archive.by_name(&name).map_err(|e| e.to_string())?;
    let part = node.with_extension("exe.part");
    let mut out = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = entry.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
    }
    drop(out);
    std::fs::rename(&part, node).map_err(|e| e.to_string())
}
