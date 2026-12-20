/**
 * The part of Electron's main-process API the desktop app uses (desktop/src), over the light app's Tauri shell
 * (desktop-lite/src-tauri). The Electron app's main process runs unchanged in a plain Node, bundled with "electron"
 * pointing here: windows, dialogs, the clipboard and opening links are asked of the shell; IPC from the page comes
 * back from it. The two talk in JSON lines: to the shell on stdout, each line marked (the server logs to stdout too),
 * from it on stdin.
 */

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";

type Msg = Record<string, unknown>;
type Listener = (...args: any[]) => unknown;

const MARK = "\u0001MK";
const toShell = (m: Msg) => process.stdout.write(`${MARK}${JSON.stringify(m)}\n`);

// Process-wide, before desktop/src/main.mts reads them.
(process as { resourcesPath?: string }).resourcesPath = process.env.MUSIKAVA_LITE_RESOURCES ?? path.dirname(process.execPath);
// Downloads play from a loopback address (protocol.handle below): the local server's pages may load from it.
process.env.MUSIKAVA_MEDIA_SRC = "loopback";

// ---- Bytes through JSON: Uint8Array <-> { __b64 } -------------------------------------------------------------------

function encode(v: unknown): unknown {
  if (v instanceof Uint8Array) return { __b64: Buffer.from(v).toString("base64") };
  if (Array.isArray(v)) return v.map(encode);
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)]));
  }
  return v;
}

export function decode(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decode);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.__b64 === "string" && Object.keys(o).length === 1) return new Uint8Array(Buffer.from(o.__b64, "base64"));
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, decode(x)]));
  }
  return v;
}

// ---- Asking the shell ------------------------------------------------------------------------------------------------

let nextReq = 1;
const waiting = new Map<number, (v: Msg) => void>();
function ask(m: Msg): Promise<Msg> {
  return new Promise((ok) => {
    const req = nextReq++;
    waiting.set(req, ok);
    toShell({ ...m, req });
  });
}

// ---- app -------------------------------------------------------------------------------------------------------------

const appEvents = new EventEmitter();
/** Where Electron keeps apps' data on this system: the light app shares the Electron app's folder. */
const appData =
  process.platform === "win32"
    ? (process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"))
    : process.platform === "darwin"
      ? path.join(os.homedir(), "Library", "Application Support")
      : (process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"));
const paths: Record<string, string> = {
  appData,
  home: os.homedir(),
  pictures: path.join(os.homedir(), "Pictures"),
  videos: path.join(os.homedir(), process.platform === "darwin" ? "Movies" : "Videos"),
  documents: path.join(os.homedir(), "Documents"),
};
let quitting = false;

export const app = {
  isPackaged: true,
  getPath: (name: string) => paths[name] ?? paths.home,
  setPath: (name: string, value: string) => void (paths[name] = value),
  getVersion: () => process.env.MUSIKAVA_LITE_VERSION ?? "0.0.0",
  // The shell keeps one instance (tauri-plugin-single-instance) and says when a second one starts.
  requestSingleInstanceLock: () => true,
  whenReady: () => Promise.resolve(),
  on: (event: string, fn: Listener) => void appEvents.on(event, fn),
  quit() {
    if (quitting) return;
    quitting = true;
    appEvents.emit("before-quit");
    toShell({ cmd: "app.quit" });
    // The shell ends this process too; this is in case it doesn't.
    setTimeout(() => process.exit(0), 3000).unref();
  },
};

// ---- Windows ---------------------------------------------------------------------------------------------------------

const windows = new Map<number, BrowserWindow>();
let nextWindow = 1;

/** Values the page reads synchronously (ipcRenderer.sendSync): worked out when its window opens. */
const SYNC_CHANNELS = ["musikava:server", "musikava:files-settings"];

/**
 * A page of the app's own (bundled in the shell, served as http://tauri.localhost by WebView2, tauri://localhost by
 * WebKit) is seen as Electron's file://.
 */
function asElectronUrl(url: string): string {
  const m = /^(?:https?:\/\/tauri\.localhost|tauri:\/\/localhost)\/(.*)$/.exec(url);
  return m ? `file:///${m[1]}` : url;
}

class WebContents extends EventEmitter {
  constructor(readonly win: BrowserWindow) {
    super();
  }
  get id() {
    return this.win.id;
  }
  isDestroyed = () => this.win.isDestroyed();
  send(channel: string, ...args: unknown[]) {
    if (!this.win.isDestroyed()) toShell({ cmd: "win.emit", win: this.win.id, channel, args: encode(args) });
  }
  executeJavaScript(js: string): Promise<unknown> {
    if (!this.win.isDestroyed()) toShell({ cmd: "win.eval", win: this.win.id, js });
    return Promise.resolve();
  }
  // Links and navigation are kept in the window by the shell itself: same origin stays, the rest opens outside.
  setWindowOpenHandler(_fn: unknown) {}
}

interface Bounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

export class BrowserWindow extends EventEmitter {
  static fromWebContents(wc: WebContents | null | undefined): BrowserWindow | null {
    return wc?.win ?? null;
  }

  readonly id = nextWindow++;
  readonly webContents = new WebContents(this);
  private destroyed = false;
  private maximized = false;
  private bounds: Bounds;

  constructor(private readonly opts: Record<string, unknown> = {}) {
    super();
    this.bounds = {
      x: typeof opts.x === "number" ? opts.x : undefined,
      y: typeof opts.y === "number" ? opts.y : undefined,
      width: typeof opts.width === "number" ? opts.width : 1280,
      height: typeof opts.height === "number" ? opts.height : 820,
    };
    windows.set(this.id, this);
  }

  private open(target: { url?: string; page?: string }, shown: string) {
    const sync: Record<string, unknown> = {};
    for (const channel of SYNC_CHANNELS) {
      const fn = ipc.on.get(channel);
      if (!fn) continue;
      const event = { sender: this.webContents, senderFrame: { url: shown }, returnValue: undefined as unknown };
      fn(event);
      sync[channel] = event.returnValue;
    }
    const o = this.opts;
    toShell({
      cmd: "win.create",
      win: this.id,
      ...target,
      sync: encode(sync),
      mediaBase,
      proxy,
      opts: {
        ...this.bounds,
        minWidth: o.minWidth,
        minHeight: o.minHeight,
        title: o.title ?? "Musikava",
        frame: o.frame !== false,
        resizable: o.resizable !== false,
        center: o.center === true || this.bounds.x === undefined,
        background: o.backgroundColor,
      },
    });
  }

  loadURL(url: string) {
    this.open({ url }, url);
    return Promise.resolve();
  }

  /** A page bundled with the shell (splash.html): by its name. */
  loadFile(file: string, o?: { query?: Record<string, string> }) {
    const page = `${path.basename(file)}${o?.query ? `?${new URLSearchParams(o.query)}` : ""}`;
    this.open({ page }, `file:///${page}`);
    return Promise.resolve();
  }

  show() {
    if (!this.destroyed) toShell({ cmd: "win.show", win: this.id });
  }
  focus() {
    if (!this.destroyed) toShell({ cmd: "win.focus", win: this.id });
  }
  restore() {
    this.focus();
  }
  isMinimized = () => false;
  maximize() {
    if (!this.destroyed) toShell({ cmd: "win.maximize", win: this.id });
  }
  isMaximized = () => this.maximized;
  getNormalBounds = (): Bounds => ({ ...this.bounds });
  isDestroyed = () => this.destroyed;

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    windows.delete(this.id);
    toShell({ cmd: "win.destroy", win: this.id });
    this.emit("closed");
    this.webContents.emit("destroyed");
    if (windows.size === 0) appEvents.emit("window-all-closed");
  }

  setIcon(image: NativeImage) {
    const png = image.toPNG();
    if (png.length) toShell({ cmd: "win.icon", win: this.id, png: png.toString("base64") });
  }
  setBackgroundColor(color: string) {
    if (!this.destroyed) toShell({ cmd: "win.theme", win: this.id, color });
  }
  setTitleBarOverlay(o: { color?: string }) {
    if (o.color) this.setBackgroundColor(o.color);
  }
  private thumbar: (() => void)[] = [];
  /** The taskbar thumbnail's buttons: the shell draws them, a click comes back as "thumbar" with the button's place. */
  setThumbarButtons(buttons: { icon: NativeImage; tooltip?: string; flags?: string[]; click: () => void }[]) {
    if (this.destroyed) return false;
    this.thumbar = buttons.map((b) => b.click);
    toShell({
      cmd: "win.thumbar",
      win: this.id,
      buttons: buttons.map((b) => ({
        png: b.icon.toPNG().toString("base64"),
        tooltip: b.tooltip ?? "",
        disabled: b.flags?.includes("disabled") === true,
      })),
    });
    return true;
  }
  setAppDetails(_o: unknown) {}

  /** From the shell: the window's place, its state, the person closing it. */
  shellEvent(m: Msg) {
    if (m.ev === "ready") this.emit("ready-to-show");
    else if (m.ev === "bounds") {
      this.maximized = m.maximized === true;
      if (!this.maximized && typeof m.width === "number" && typeof m.height === "number") {
        this.bounds = { x: Number(m.x), y: Number(m.y), width: m.width, height: m.height };
      }
    } else if (m.ev === "thumbar") {
      this.thumbar[Number(m.button)]?.();
    } else if (m.ev === "close") {
      this.emit("close", { preventDefault() {} });
      this.destroy();
    }
  }
}

// ---- IPC from the page -------------------------------------------------------------------------------------------------

const ipc = { on: new Map<string, Listener>(), handle: new Map<string, Listener>() };

export const ipcMain = {
  on: (channel: string, fn: Listener) => void ipc.on.set(channel, fn),
  handle: (channel: string, fn: Listener) => void ipc.handle.set(channel, fn),
};

async function fromPage(m: Msg) {
  const win = windows.get(Number(m.win));
  const channel = String(m.channel);
  const args = (decode(m.args) as unknown[]) ?? [];
  const event = { sender: win?.webContents ?? null, senderFrame: { url: asElectronUrl(String(m.url ?? "")) }, returnValue: undefined };
  if (m.req === undefined) {
    if (win) ipc.on.get(channel)?.(event, ...args);
    return;
  }
  const fn = ipc.handle.get(channel);
  try {
    if (!win || !fn) throw new Error(`No handler for ${channel}`);
    toShell({ cmd: "reply", req: m.req, value: encode(await fn(event, ...args)) });
  } catch (err) {
    toShell({ cmd: "reply", req: m.req, error: err instanceof Error ? err.message : String(err) });
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  let m: Msg;
  try {
    m = JSON.parse(line) as Msg;
  } catch {
    return;
  }
  if (m.ev === "ipc") void fromPage(m);
  else if (m.ev === "reply") {
    const ok = waiting.get(Number(m.req));
    waiting.delete(Number(m.req));
    ok?.(m);
  } else if (m.ev === "second-instance") appEvents.emit("second-instance");
  else if (typeof m.win === "number") windows.get(m.win)?.shellEvent(m);
});
// The shell gone: nothing left to show the app in.
process.stdin.on("end", () => app.quit());

// ---- Dialogs, the clipboard, links ---------------------------------------------------------------------------------------

const dialogOf = (a: unknown, b: unknown) => (b ?? a) as Record<string, unknown>;

export const dialog = {
  async showOpenDialog(a: unknown, b?: unknown) {
    const o = dialogOf(a, b);
    const r = await ask({ cmd: "dialog.open", folder: (o.properties as string[] | undefined)?.includes("openDirectory") ?? false });
    const picked = typeof r.path === "string" ? r.path : null;
    return { canceled: !picked, filePaths: picked ? [picked] : [] };
  },
  async showSaveDialog(a: unknown, b?: unknown) {
    const o = dialogOf(a, b);
    const r = await ask({ cmd: "dialog.save", defaultPath: o.defaultPath, filters: o.filters });
    const picked = typeof r.path === "string" ? r.path : null;
    return { canceled: !picked, filePath: picked ?? undefined };
  },
  async showMessageBox(a: unknown, b?: unknown) {
    const o = dialogOf(a, b);
    const buttons = (o.buttons as string[] | undefined) ?? ["OK", "Cancel"];
    const r = await ask({ cmd: "dialog.message", message: o.message, ok: buttons[0], cancel: buttons[1] ?? "Cancel" });
    return { response: r.ok === true ? 0 : 1 };
  },
};

export class ClipboardItem {
  constructor(readonly items: Record<string, Blob>) {}
}

export const clipboard = {
  async write(items: ClipboardItem[]) {
    const png = items[0]?.items["image/png"];
    if (!png) throw new Error("Nothing to copy.");
    const r = await ask({ cmd: "clipboard.image", png: Buffer.from(await png.arrayBuffer()).toString("base64") });
    if (r.ok !== true) throw new Error(String(r.error ?? "Copy failed."));
  },
};

export const shell = {
  openExternal: async (url: string) => void toShell({ cmd: "shell.open", url }),
  showItemInFolder: (file: string) => void toShell({ cmd: "shell.reveal", path: file }),
};

/** A picture as the app hands it on: its PNG bytes (the shell decodes and checks them). */
interface NativeImage {
  isEmpty(): boolean;
  toPNG(): Buffer;
  resize(o: unknown): NativeImage;
}
const imageOf = (png: Buffer): NativeImage => ({ isEmpty: () => png.length === 0, toPNG: () => png, resize: function () { return this; } });

export const nativeImage = {
  createFromBuffer: (b: Buffer) => imageOf(Buffer.from(b)),
  // Used for the taskbar thumbnail's buttons (copied next to main.mjs by scripts/bundle.mjs); missing reads as empty.
  createFromPath: (file: string) => {
    try {
      return imageOf(readFileSync(file));
    } catch {
      return imageOf(Buffer.alloc(0));
    }
  },
};

// ---- What has no use here ----------------------------------------------------------------------------------------------

// The Last.fm key is kept as is: DPAPI through Electron isn't here (a key sealed by the Electron app reads as none).
export const safeStorage = {
  isEncryptionAvailable: () => false,
  encryptString: (_s: string): Buffer => {
    throw new Error("unavailable");
  },
  decryptString: (_b: Buffer): string => {
    throw new Error("unavailable");
  },
};
export const screen = { getAllDisplays: () => [] as { workArea: { x: number; y: number; width: number; height: number } }[] };
/** The windows' proxy (desktop/src/main.mts), given to WebView2 with the first window: its arguments can't change after. */
let proxy: { proxyRules: string; proxyBypassRules?: string } | null = null;
export const session = {
  defaultSession: {
    setPermissionRequestHandler: (_fn: unknown) => {},
    setProxy: async (config: { proxyRules: string; proxyBypassRules?: string }) => {
      proxy = config;
    },
  },
};
export const Menu = { setApplicationMenu: (_m: unknown) => {}, buildFromTemplate: (_t: unknown) => null };
export const net = { fetch: (url: string, init?: RequestInit) => fetch(url, init) };

let awake = 0;
export const powerSaveBlocker = {
  start(_kind: string) {
    toShell({ cmd: "power.awake", on: true });
    return ++awake;
  },
  stop(_id: number) {
    toShell({ cmd: "power.awake", on: false });
  },
};

// ---- protocol.handle: musikava-media: served on a loopback port, behind a random path ----------------------------------

const MEDIA_TOKEN = randomBytes(18).toString("base64url");
let mediaBase = "";

export const protocol = {
  registerSchemesAsPrivileged: (_schemes: unknown) => {},
  handle(scheme: string, handler: (req: Request) => Promise<Response>) {
    const server = http.createServer((req, res) => {
      const prefix = `/${MEDIA_TOKEN}/`;
      if (!req.url?.startsWith(prefix)) {
        res.writeHead(404).end();
        return;
      }
      // As the page would have asked it from the scheme: musikava-media://file/<path>/<name>.
      const headers = new Headers();
      if (req.headers.range) headers.set("range", req.headers.range);
      void handler(new Request(`${scheme}://file/${req.url.slice(prefix.length)}`, { headers })).then(
        (r) => {
          res.writeHead(r.status, { ...Object.fromEntries(r.headers), "access-control-allow-origin": "*" });
          if (r.body) Readable.fromWeb(r.body as never).pipe(res);
          else res.end();
        },
        () => res.writeHead(500).end(),
      );
    });
    server.listen(0, "127.0.0.1", () => {
      const a = server.address();
      if (a && typeof a === "object") mediaBase = `http://127.0.0.1:${a.port}/${MEDIA_TOKEN}`;
    });
  },
};

export type WebContentsType = WebContents;
export default { app, BrowserWindow, ClipboardItem, clipboard, dialog, ipcMain, Menu, nativeImage, net, powerSaveBlocker, protocol, safeStorage, screen, session, shell };
