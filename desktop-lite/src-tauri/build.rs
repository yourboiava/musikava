fn main() {
    // The page's two commands, allowed for the app's own loopback pages too (capabilities/default.json).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["ipc_invoke", "ipc_send", "boot_retry"]),
    ))
    .expect("failed to run tauri-build");
}
