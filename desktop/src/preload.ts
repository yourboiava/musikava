import { contextBridge, ipcRenderer } from "electron";

// Where the app is (this computer, or a Musike server), asked once as the page starts.
const place = ipcRenderer.sendSync("musike:server") as { server: string | null; last: string };

// The only bridge between the web app and the desktop shell.
contextBridge.exposeInMainWorld("musikeDesktop", {
  platform: process.platform,
  setTheme: (theme: "dark" | "light") => ipcRenderer.send("musike:theme", theme),
  setLanguage: (lang: string) => ipcRenderer.send("musike:lang", lang),
  retry: () => ipcRenderer.send("musike:retry"),
  /** The Musike server the app shows, or null for this computer's own library; and the last server used. */
  server: place.server,
  lastServer: place.last,
  /** Switches to a Musike server (or back to this computer with null): the app starts over there. */
  connect: (url: string | null) => ipcRenderer.invoke("musike:connect", url),
  /** This computer's own library, to copy into an account on the server. */
  localLibrary: () => ipcRenderer.invoke("musike:local-library"),
  /** Settings > Genres, with this computer's own library: the Last.fm API key (null removes it). */
  setLastfmKey: (key: string | null) => ipcRenderer.invoke("musike:lastfm-key", key),
  /** Downloads for offline listening: the folders picked, the files in them (main process: files.ts). */
  files: {
    readSettings: () => ipcRenderer.sendSync("musike:files-settings") as string | null,
    writeSettings: (json: string) => ipcRenderer.send("musike:files-settings", json),
    pick: () => ipcRenderer.invoke("musike:files-pick"),
    canWrite: (tree: string) => ipcRenderer.invoke("musike:files-can-write", tree),
    freeBytes: (tree: string) => ipcRenderer.invoke("musike:files-free", tree),
    open: (job: { id: string; tree: string; dir: string; name: string }) => ipcRenderer.invoke("musike:files-open", job),
    append: (id: string, data: Uint8Array) => ipcRenderer.invoke("musike:files-append", id, data),
    finish: (id: string, ext: string) => ipcRenderer.invoke("musike:files-finish", id, ext),
    discard: (id: string) => ipcRenderer.invoke("musike:files-discard", id),
    remove: (job: { tree: string; uri: string; path: string; dir: string; keep: string }) => ipcRenderer.invoke("musike:files-remove", job),
    writeText: (tree: string, path: string, text: string) => ipcRenderer.invoke("musike:files-write-text", tree, path, text),
    readText: (tree: string, path: string) => ipcRenderer.invoke("musike:files-read-text", tree, path),
    list: (tree: string) => ipcRenderer.invoke("musike:files-list", tree),
    keepAwake: (on: boolean) => ipcRenderer.send("musike:files-keep-awake", on),
    fetchPiece: (id: string, req: { url: string; headers: Record<string, string>; start: number; end: number }) =>
      ipcRenderer.invoke("musike:files-fetch-piece", id, req),
  },
  /** Sharing: a picture onto the clipboard as a picture (Paint, chats), a file saved where the person says. */
  share: {
    copyImage: (png: Uint8Array) => ipcRenderer.invoke("musike:share-copy-image", png),
    save: (name: string, data: Uint8Array) => ipcRenderer.invoke("musike:share-save", name, data),
  },
  /** The app's own client for a server (main process: client.ts): HTTP without cross-origin limits, its files. */
  client: {
    http: (req: { url: string; method: string; headers: Record<string, string>; body?: string; timeoutMs?: number }) =>
      ipcRenderer.invoke("musike:client-http", req),
    fs: (op: string, args: Record<string, unknown>) => ipcRenderer.invoke("musike:client-fs", op, args),
  },
  /** Rooms on the local network (main process: lan.ts): found with mDNS, hosted on this computer, visited. */
  lan: {
    start: (id: string) => ipcRenderer.send("musike:lan-start", id),
    host: (m: object) => ipcRenderer.invoke("musike:lan-host", m),
    guest: (m: object) => ipcRenderer.invoke("musike:lan-guest", m) as Promise<{ ok: boolean }>,
    on: (channel: "rooms" | "host" | "guest", fn: (m: unknown) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, m: unknown) => fn(m);
      ipcRenderer.on(`musike:lan-${channel}`, handler);
      return () => ipcRenderer.removeListener(`musike:lan-${channel}`, handler);
    },
  },
  /** The window's icon in the accent colour (a PNG drawn by the page). */
  setIcon: (png: Uint8Array) => ipcRenderer.send("musike:icon", png),
  // Windows taskbar thumbnail controls
  updateMediaControls: (state: { hasTrack: boolean; playing: boolean; favorite: boolean; labels: { favorite: string; previous: string; play: string; next: string } }) =>
    ipcRenderer.send("musike:media", state),
  onMediaAction: (fn: (action: "toggle" | "next" | "previous" | "favorite") => void) => {
    const handler = (_event: Electron.IpcRendererEvent, action: "toggle" | "next" | "previous" | "favorite") => fn(action);
    ipcRenderer.on("musike:media-action", handler);
    return () => ipcRenderer.removeListener("musike:media-action", handler);
  },
});
