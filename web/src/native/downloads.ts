import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { DeviceFile, DownloadsBackend, SavedFile } from "../lib/apiTypes";

/**
 * The Android side of the downloads (mobile/android/.../MusikavaStoragePlugin.java): a folder picked with Android's
 * own picker (on the phone or on the SD card), written through the Storage Access Framework, so it needs no storage
 * permission and the files stay where the person can see them, after an uninstall too.
 *
 * Built on the work in Ernani1234/musike#11 by fvaha (the queue, the progress, the mark on saved rows), moved from the
 * app's private storage to a folder of the person's choosing.
 */

interface StoragePlugin {
  pickFolder(): Promise<{ tree?: string; name?: string }>;
  canWrite(o: { tree: string }): Promise<{ ok: boolean }>;
  freeBytes(o: { tree: string; probe: string }): Promise<{ bytes: number | null }>;
  download(o: { id: string; tree: string; dir: string; name: string; url: string; headers: Record<string, string>; patient?: boolean }): Promise<SavedFile>;
  cancel(o: { id: string }): Promise<void>;
  remove(o: { tree: string; uri: string; path: string; dir: string; keep: string }): Promise<void>;
  writeText(o: { tree: string; path: string; text: string }): Promise<void>;
  readText(o: { tree: string; path: string }): Promise<{ text: string | null }>;
  list(o: { tree: string }): Promise<{ files: DeviceFile[] }>;
  keepAwake(o: { on: boolean; text: string }): Promise<void>;
  addListener(event: "progress", fn: (p: { id: string; bytes: number; total: number }) => void): Promise<PluginListenerHandle>;
}

const Storage = registerPlugin<StoragePlugin>("MusikavaStorage");

/** The page plays a file through MediaWebViewClient: its uri in base64url, then its name (for the type). */
function playUrl(uri: string, name: string): string {
  const bytes = new TextEncoder().encode(uri);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const encoded = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `/_musikava_media/${encoded}/${encodeURIComponent(name)}`;
}

const watchers = new Map<string, (bytes: number, total: number) => void>();
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  void Storage.addListener("progress", ({ id, bytes, total }) => watchers.get(id)?.(bytes, total));
}

/** `source`: where a track's audio comes from (native/api.ts: the server's stream, or YouTube's). */
export function androidDownloads(source: DownloadsBackend["source"]): DownloadsBackend {
  return {
    folderPicker: true,
    async pickFolder() {
      const r = await Storage.pickFolder();
      return r.tree ? { tree: r.tree, name: r.name ?? "" } : null;
    },
    canWrite: (tree) => Storage.canWrite({ tree }).then((r) => r.ok, () => false),
    freeBytes: (tree, probe) => Storage.freeBytes({ tree, probe }).then((r) => r.bytes ?? null, () => null),
    source,
    async download(job, onProgress) {
      listen();
      watchers.set(job.id, onProgress);
      try {
        return await Storage.download(job);
      } finally {
        watchers.delete(job.id);
      }
    },
    cancel: (id) => Storage.cancel({ id }),
    remove: (job) => Storage.remove(job),
    writeText: (tree, path, text) => Storage.writeText({ tree, path, text }),
    readText: (tree, path) => Storage.readText({ tree, path }).then((r) => r.text),
    list: (tree) => Storage.list({ tree }).then((r) => r.files),
    keepAwake: (on, text) => Storage.keepAwake({ on, text }).catch(() => {}),
    playUrl,
  };
}
