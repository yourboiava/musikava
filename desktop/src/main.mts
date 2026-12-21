import { X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, net, safeStorage, screen, session, shell } from "electron";
import type { RunningServer } from "../../server/src/app.js";
import { useSystemProxy } from "../../server/src/netProxy.js";
import { backupLibraryOnUpdate } from "./backup.js";
import { clientDir, registerClientBridge, startClient, type Client } from "./client.js";
import { registerFiles, registerMediaScheme } from "./files.js";
import { registerLan } from "./lan.js";
import { certificateOf, fromElectron } from "./pins.js";

// No top-level await in this file: Electron only fires "ready" after the entry module finishes
// evaluating, so awaiting it at the top level would hang forever.

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = 4280; // fixed so the web origin (and its saved settings) stays the same between launches
/** This computer as a server for the home network: HTTPS on every address, on this port (Settings > Server). */
const HOSTING_PORT = 4443;
const isMac = process.platform === "darwin";

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// Downloads play from musikava-media: (files.ts); a scheme's privileges are set before the app is ready.
registerMediaScheme();

// Everything the user owns lives in their profile (%APPDATA%\Musikava), so updates and reinstalls keep it: library,
// settings, the downloads' list. Before 1.0 it was %APPDATA%\Musike: moved over the first time. Still in use (the old
// app open), it stays where it is and is used from there.
const userData = (() => {
  const appData = app.getPath("appData");
  const now = path.join(appData, "Musikava");
  const before = path.join(appData, "Musike");
  if (existsSync(now) || !existsSync(before)) return now;
  try {
    renameSync(before, now);
    return now;
  } catch {
    return before;
  }
})();
app.setPath("userData", userData);
process.env.MUSIKAVA_DATA_DIR = path.join(userData, "data");
process.env.MUSIKAVA_CACHE_DIR = path.join(userData, "cache");
process.env.MUSIKAVA_BIN_DIR = path.join(userData, "bin");
// The library in SQLite (data/musikava.db), as on a server: plays kept with their time for the statistics, nothing
// written again whole at each change. A library.json from an earlier version moves in by itself at the first start
// (kept as library.json.imported). Electron's Node has node:sqlite.
process.env.MUSIKAVA_LIBRARY = "sqlite";
process.env.MUSIKAVA_WEB_DIST = app.isPackaged ? path.join(process.resourcesPath, "web") : path.resolve(here, "..", "..", "web", "dist");

// A copy of the library from before each update, in userData/backups (the installer makes one too).
backupLibraryOnUpdate(userData, app.getVersion());

// The server reads its config when first imported, so load it only after the env above is set.
const loadServer = async () => ({
  ...(await import("../../server/src/app.js")),
  ...(await import("../../server/src/bootstrap.js")),
  ...(await import("../../server/src/tools.js")),
  ...(await import("../../server/src/i18n.js")),
  HttpError: (await import("../../server/src/types.js")).HttpError,
  lastfm: await import("../../server/src/lastfm.js"),
  openServerLibrary: (await import("../../server/src/storage.js")).openServerLibrary,
  config: (await import("../../server/src/config.js")).config,
  selfSignedCert: (await import("../../server/src/selfCert.js")).selfSignedCert,
  exportLibrary: (await import("../../server/src/library.js")).exportLibrary,
});

const THEME = {
  dark: { color: "#0B0C0F", symbolColor: "#ECEEF2" },
  light: { color: "#E9EBEF", symbolColor: "#12141A" },
};
const TITLEBAR_HEIGHT = 40;

interface WindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized?: boolean;
}

const stateFile = path.join(userData, "window.json");

// The language picked in the web app, kept here so the splash screen (shown before the web app loads) uses it too.
type Lang = "en" | "pt-BR" | "it" | "vi" | "de" | "fr" | "es";
const settingsFile = path.join(userData, "settings.json");
const isLang = (v: unknown): v is Lang => v === "en" || v === "pt-BR" || v === "it" || v === "vi" || v === "de" || v === "fr" || v === "es";

/**
 * `server`: the Musikava server the app shows, instead of this computer's own library (Settings > Server);
 * `lastServer`: kept when switching back, to reconnect easily;
 * `lastfmKey`: the Last.fm API key for genres on this computer (Settings > Genres), sealed (see `seal`).
 */
interface Settings {
  lang?: Lang;
  server?: string | null;
  lastServer?: string;
  lastfmKey?: string | null;
  /**
   * With a server, show the server's own page as before, instead of the app's own client (which keeps a copy of the
   * library for when the server is out of reach). Only by hand in settings.json: a way back should the client fail.
   */
  serverPage?: boolean;
  /**
   * This computer as a server for the home network: accounts on (the owner made at the next start), and the same
   * server over HTTPS on HOSTING_PORT, with a certificate of its own that Musikava's apps accept by its fingerprint.
   */
  hosting?: boolean;
  /** Certificates accepted by their SHA-256 fingerprint: Musikava computers serving their network (pins.ts). */
  pins?: string[];
}

function readSettings(): Settings {
  try {
    const s = JSON.parse(readFileSync(settingsFile, "utf8")) as Record<string, unknown>;
    return {
      lang: isLang(s.lang) ? s.lang : undefined,
      server: typeof s.server === "string" ? serverAddress(s.server) : null,
      lastServer: typeof s.lastServer === "string" ? (serverAddress(s.lastServer) ?? undefined) : undefined,
      lastfmKey: typeof s.lastfmKey === "string" ? s.lastfmKey : null,
      serverPage: s.serverPage === true,
      hosting: s.hosting === true,
      pins: Array.isArray(s.pins) ? s.pins.filter((p): p is string => typeof p === "string") : [],
    };
  } catch {
    return {}; // first launch
  }
}

function writeSettings(change: Settings) {
  try {
    writeFileSync(settingsFile, JSON.stringify({ ...readSettings(), ...change }));
  } catch {
    /* not critical */
  }
}

/**
 * A secret for settings.json: encrypted by the system (Windows: DPAPI, the user's own; macOS: the Keychain) where it
 * can, so the file alone doesn't give it away; as it is where the system can't (Linux without a keyring).
 */
function seal(secret: string): string {
  return safeStorage.isEncryptionAvailable() ? `enc:${safeStorage.encryptString(secret).toString("base64")}` : `raw:${secret}`;
}

function unseal(sealed: string | null | undefined): string | null {
  if (!sealed) return null;
  try {
    if (sealed.startsWith("enc:")) return safeStorage.decryptString(Buffer.from(sealed.slice(4), "base64"));
    return sealed.startsWith("raw:") ? sealed.slice(4) : null;
  } catch {
    return null; // sealed by another user or machine
  }
}

/** "musikava.home.arpa" or "http://192.168.1.10:4180/" → the origin (http(s) only), or null. */
function serverAddress(input: unknown): string | null {
  if (typeof input !== "string" || !input.trim()) return null;
  const raw = input.trim();
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`);
    return (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password ? u.origin : null;
  } catch {
    return null;
  }
}

/** Does a Musikava server answer there? Chromium's stack, like the app's: it trusts the certificate authorities installed
 * in the system (a server's own, see docker-compose.yml), Node's fetch only its own list. */
async function reachable(url: string): Promise<boolean> {
  try {
    const res = await net.fetch(`${url}/api/health`, { signal: AbortSignal.timeout(8000) });
    const body = res.ok ? ((await res.json()) as { ok?: unknown }) : null;
    return body?.ok === true;
  } catch {
    return false;
  }
}

let lang: Lang = readSettings().lang ?? "en";

const SERVER_DOWN: Record<Lang, (url: string) => string> = {
  en: (url) => `no Musikava server answers at ${url}.`,
  "pt-BR": (url) => `nenhum servidor Musikava responde em ${url}.`,
  it: (url) => `nessun server Musikava risponde a ${url}.`,
  vi: (url) => `không có máy chủ Musikava nào trả lời tại ${url}.`,
  de: (url) => `unter ${url} antwortet kein Musikava-Server.`,
  fr: (url) => `aucun serveur Musikava ne répond à ${url}.`,
  es: (url) => `ningún servidor de Musikava responde en ${url}.`,
};

// Asked before a server's own page connects the app to a server.
/** A certificate nobody vouches for: a Musikava computer serving its network has one of its own. */
const TRUST: Record<Lang, (fp: string) => string> = {
  en: (fp) => `This server's certificate isn't vouched for by anyone. A Musikava computer serving your network has one of its own: its fingerprint is in that computer's Settings > Server.\n\n${fp}\n\nConnect only if it is the same.`,
  "pt-BR": (fp) => `Ninguém garante o certificado deste servidor. Um computador Musikava que serve a sua rede tem um próprio: a impressão digital está em Configurações > Servidor nesse computador.\n\n${fp}\n\nConecte só se for a mesma.`,
  it: (fp) => `Il certificato di questo server non è garantito da nessuno. Un computer Musikava che fa da server in rete ne ha uno suo: l'impronta è nelle Impostazioni > Server di quel computer.\n\n${fp}\n\nCollegati solo se è la stessa.`,
  vi: (fp) => `Chứng chỉ của máy chủ này không được ai bảo đảm. Máy tính Musikava phục vụ mạng của bạn có chứng chỉ riêng: dấu vân tay nằm trong Cài đặt > Máy chủ của máy đó.\n\n${fp}\n\nChỉ kết nối nếu giống nhau.`,
  de: (fp) => `Für das Zertifikat dieses Servers bürgt niemand. Ein Musikava-Computer, der dein Netz bedient, hat ein eigenes: Der Fingerabdruck steht in Einstellungen > Server auf diesem Computer.\n\n${fp}\n\nNur verbinden, wenn er derselbe ist.`,
  fr: (fp) => `Personne ne garantit le certificat de ce serveur. Un ordinateur Musikava qui sert ton réseau a le sien : son empreinte est dans Réglages > Serveur sur cet ordinateur.\n\n${fp}\n\nConnecte-toi seulement si c'est la même.`,
  es: (fp) => `Nadie avala el certificado de este servidor. Un ordenador Musikava que sirve tu red tiene uno propio: su huella está en Ajustes > Servidor de ese ordenador.\n\n${fp}\n\nConéctate solo si es la misma.`,
};

const CONNECT: Record<Lang, { buttons: string[]; message: (url: string) => string }> = {
  en: { buttons: ["Connect", "Cancel"], message: (url) => `Connect Musikava to ${url}?` },
  "pt-BR": { buttons: ["Conectar", "Cancelar"], message: (url) => `Conectar o Musikava a ${url}?` },
  it: { buttons: ["Connetti", "Annulla"], message: (url) => `Connettere Musikava a ${url}?` },
  vi: { buttons: ["Kết nối", "Hủy"], message: (url) => `Kết nối Musikava với ${url}?` },
  de: { buttons: ["Verbinden", "Abbrechen"], message: (url) => `Musikava mit ${url} verbinden?` },
  fr: { buttons: ["Connecter", "Annuler"], message: (url) => `Connecter Musikava à ${url} ?` },
  es: { buttons: ["Conectar", "Cancelar"], message: (url) => `¿Conectar Musikava a ${url}?` },
};

function readWindowState(): WindowState {
  try {
    const s = JSON.parse(readFileSync(stateFile, "utf8")) as WindowState;
    // Ignore a position that is no longer on any screen (monitor unplugged).
    const onScreen = screen
      .getAllDisplays()
      .some(({ workArea: a }) => s.x !== undefined && s.y !== undefined && s.x >= a.x - 50 && s.y >= a.y - 50 && s.x < a.x + a.width && s.y < a.y + a.height);
    return onScreen ? s : { width: s.width, height: s.height, maximized: s.maximized };
  } catch {
    return { width: 1280, height: 820 };
  }
}

function saveWindowState(win: BrowserWindow) {
  try {
    writeFileSync(stateFile, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch {
    /* not critical */
  }
}

// ── Windows taskbar thumbnail preview controls ──────────────────────────

interface MediaState {
  hasTrack: boolean;
  playing: boolean;
  favorite: boolean;
  labels: { favorite: string; previous: string; play: string; next: string };
}

let currentMedia: MediaState | null = null;
let thumbarReady = false;

function setThumbarButtons(win: BrowserWindow, state: MediaState) {
  const icon = (name: string) => nativeImage.createFromPath(path.join(here, `thumbar-${name}.png`));
  const flags: Electron.ThumbarButton["flags"] = state.hasTrack ? [] : ["disabled"];
  const buttons: Electron.ThumbarButton[] = [
    {
      icon: icon(state.favorite ? "favorite" : "add"),
      tooltip: state.labels.favorite,
      flags,
      click: () => win.webContents.send("musikava:media-action", "favorite"),
    },
    {
      icon: icon("previous"),
      tooltip: state.labels.previous,
      flags,
      click: () => win.webContents.send("musikava:media-action", "previous"),
    },
    {
      icon: icon(state.playing ? "pause" : "play"),
      tooltip: state.labels.play,
      flags,
      click: () => win.webContents.send("musikava:media-action", "toggle"),
    },
    {
      icon: icon("next"),
      tooltip: state.labels.next,
      flags,
      click: () => win.webContents.send("musikava:media-action", "next"),
    },
  ];
  win.setThumbarButtons(buttons);
}

function createSplash(): BrowserWindow {
  const splash = new BrowserWindow({
    width: 420,
    height: 300,
    frame: false,
    resizable: false,
    center: true,
    show: false,
    icon: path.join(here, "icon.png"),
    backgroundColor: THEME.dark.color,
    webPreferences: { preload: path.join(here, "preload.cjs"), sandbox: true, contextIsolation: true },
  });
  void splash.loadFile(path.join(here, "splash.html"), { query: { lang } });
  splash.once("ready-to-show", () => splash.show());
  return splash;
}

function createMainWindow(url: string): BrowserWindow {
  thumbarReady = false;
  currentMedia = null;
  const state = readWindowState();
  const win = new BrowserWindow({
    ...state,
    minWidth: 380,
    minHeight: 560,
    show: false,
    title: "Musikava",
    // The accent's icon from last time (written by "musikava:icon"), so it doesn't start red.
    icon: existsSync(accentIcon()) ? accentIcon() : path.join(here, "icon.png"),
    backgroundColor: THEME.dark.color,
    // Our own title bar (drawn by the web app) with the native window buttons on top of it:
    // macOS traffic lights on the left, centred in the bar; Windows and Linux controls on the right.
    titleBarStyle: "hidden",
    ...(isMac
      ? { trafficLightPosition: { x: 14, y: (TITLEBAR_HEIGHT - 14) / 2 } }
      : { titleBarOverlay: { ...THEME.dark, height: TITLEBAR_HEIGHT } }),
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      autoplayPolicy: "no-user-gesture-required",
    },
  });

  win.once("ready-to-show", () => {
    // Always starts maximized; the saved size is what "Restore down" goes back to.
    win.maximize();
    win.show();
    // Windows needs time to create the taskbar button after the window is shown.
    // Registering the toolbar while the window is hidden can leave it invisible.
    if (process.platform === "win32") {
      setTimeout(() => {
        if (win.isDestroyed()) return;
        thumbarReady = true;
        if (currentMedia) setThumbarButtons(win, currentMedia);
      }, 500);
    }
  });
  win.on("close", () => saveWindowState(win));

  // Links to YouTube etc. open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//.test(target)) void shell.openExternal(target);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, target) => {
    if (originOf(target) !== originOf(url)) {
      event.preventDefault();
      if (/^https?:\/\//.test(target)) void shell.openExternal(target);
    }
  });

  void win.loadURL(url);
  return win;
}

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
};

let mainWindow: BrowserWindow | null = null;
let server: RunningServer | null = null;
let client: Client | null = null;

/**
 * The system's proxy, found once before the first window: Node's requests (the server, the downloads of yt-dlp and
 * Deno, yt-dlp itself) go through it, and the windows too when Chromium doesn't find it by itself (`netsh winhttp set
 * proxy`, HTTPS_PROXY on Windows). In the light app WebView2 takes it with the first window (host/electron.ts).
 */
let proxied: Promise<void> | null = null;
function useProxy(): Promise<void> {
  proxied ??= (async () => {
    const ses = session.defaultSession as Partial<Electron.Session>;
    const chromium = ses.resolveProxy ? (url: string) => ses.resolveProxy!(url) : undefined;
    const found = await useSystemProxy(chromium);
    const seen = chromium ? await chromium("https://www.youtube.com").catch(() => "DIRECT") : "DIRECT";
    if (found && /^\s*DIRECT/i.test(seen)) await ses.setProxy?.({ proxyRules: found.url, proxyBypassRules: found.bypass });
  })().catch((err) => console.warn("Proxy not set:", (err as Error).message));
  return proxied;
}

/** `opened`: called once the splash is up (relaunch closes the old window then, never leaving none). */
async function launch(opened?: () => void) {
  await useProxy();
  const splash = createSplash();
  opened?.();
  const remote = readSettings().server;
  if (remote) {
    // A Musikava server: its pages, its library and its music. Nothing to start here.
    if (server) {
      await server.close();
      server = null;
    }
    // The app's own client: it works with the server out of reach too (its copy of the library, music from YouTube),
    // so it opens either way. The server's own page only by hand (serverPage), or in a build without the client.
    const dir = clientDir(app.isPackaged, process.resourcesPath, here);
    if (dir && !readSettings().serverPage) {
      try {
        client ??= await startClient(dir);
        mainWindow = createMainWindow(`${client.url}/`);
        mainWindow.once("ready-to-show", () => splash.destroy());
        return;
      } catch (err) {
        await splash.webContents.executeJavaScript(`window.fail(${JSON.stringify((err as Error).message)}, true)`).catch(() => {});
        return;
      }
    }
    if (!(await reachable(remote))) {
      const message = JSON.stringify(SERVER_DOWN[lang](remote));
      await splash.webContents.executeJavaScript(`window.fail(${message}, true)`).catch(() => {});
      return;
    }
    mainWindow = createMainWindow(remote);
    mainWindow.once("ready-to-show", () => splash.destroy());
    return;
  }
  const s = await loadServer();
  // Genres: the key from Settings, or MUSIKAVA_LASTFM_KEY if there's one in the environment.
  s.lastfm.setLastfmKey(unseal(readSettings().lastfmKey));
  // Show progress while yt-dlp and Deno download on the first launch.
  const report = setInterval(() => {
    splash.webContents.executeJavaScript(`window.update(${JSON.stringify(s.downloads(lang))})`).catch(() => {});
  }, 250);

  try {
    await s.refreshTools();
    await s.ensureEssentials();
    const hosting = !!readSettings().hosting;
    s.config.auth = hosting;
    server ??= await s.startServer({
      port: PORT,
      host: "127.0.0.1",
      portFallback: true,
      ...(hosting ? { localSetup: true, lan: { port: HOSTING_PORT, ...hostingCert(s.selfSignedCert) } } : {}),
    });
    // FFmpeg is only needed for HD and some videos: fetch it in the background.
    s.ensureComponent("ffmpeg").catch(() => {});
  } catch (err) {
    clearInterval(report);
    const message = JSON.stringify(err instanceof s.HttpError ? s.tr(lang, err.text) : (err as Error).message);
    await splash.webContents.executeJavaScript(`window.fail(${message})`).catch(() => {});
    return;
  }

  clearInterval(report);
  mainWindow = createMainWindow(`http://127.0.0.1:${server.port}`);
  mainWindow.once("ready-to-show", () => splash.destroy());
}

ipcMain.on("musikava:theme", (event, theme: "dark" | "light") => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const colors = THEME[theme] ?? THEME.dark;
  if (!isMac) win?.setTitleBarOverlay({ ...colors, height: TITLEBAR_HEIGHT });
  win?.setBackgroundColor(colors.color);
});

/** The window's icon in the accent colour, kept for the next start. */
const accentIcon = () => path.join(app.getPath("userData"), "accent-icon.ico");

/** A PNG as a one-image .ico (Windows takes PNG inside an icon file). */
function icoOf(png: Buffer): Buffer {
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2); // an icon
  head.writeUInt16LE(1, 4); // one image
  // Width and height 0: 256 pixels.
  head.writeUInt16LE(1, 10); // planes
  head.writeUInt16LE(32, 12); // bits per pixel
  head.writeUInt32LE(png.length, 14);
  head.writeUInt32LE(22, 18);
  return Buffer.concat([head, png]);
}

/**
 * The taskbar's icon in the accent colour. On Windows the taskbar shows the icon of the shortcut the app was started
 * from, not the window's: the window gets an app id of its own, with this icon (pinned, it keeps it).
 */
ipcMain.on("musikava:icon", (event, png: unknown) => {
  if (!(png instanceof Uint8Array)) return;
  const icon = nativeImage.createFromBuffer(Buffer.from(png));
  const win = BrowserWindow.fromWebContents(event.sender);
  if (icon.isEmpty() || !win) return;
  win.setIcon(icon);
  if (process.platform !== "win32") return;
  try {
    const file = accentIcon();
    writeFileSync(file, icoOf(icon.resize({ width: 256, height: 256 }).toPNG()));
    win.setAppDetails({
      appId: "app.musikava.desktop.window",
      appIconPath: file,
      appIconIndex: 0,
      relaunchCommand: `"${process.execPath}"`,
      relaunchDisplayName: "Musikava",
    });
  } catch {
    /* the window keeps the installed icon */
  }
});

ipcMain.on("musikava:lang", (_event, next: unknown) => {
  if (!isLang(next) || next === lang) return;
  lang = next;
  writeSettings({ lang });
});

/** Starts over with what settings.json says (this computer, or a server), in place of the window that asked. */
function relaunch(from: BrowserWindow | null) {
  // The old window closes once the new splash is open (launch waits for the proxy first): with no window between
  // them, "window-all-closed" would quit the app.
  void launch(() => {
    from?.destroy();
    if (from === mainWindow) mainWindow = null;
  });
}

ipcMain.on("musikava:retry", (event) => relaunch(BrowserWindow.fromWebContents(event.sender)));

/** Pages of this app itself (the local server, the splash), as opposed to a Musikava server's. */
function fromThisApp(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? "";
  return url.startsWith("file://") || (!!server && originOf(url) === `http://127.0.0.1:${server.port}`) || fromClient(event);
}

/** The app's own client for a server (client.ts). */
function fromClient(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  return !!client && originOf(event.senderFrame?.url ?? "") === client.url;
}

/** This app's own pages, or the page of the Musikava server it is connected to (Settings > Server). */
function fromAppOrServer(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  const remote = readSettings().server;
  return fromThisApp(event) || (!!remote && originOf(event.senderFrame?.url ?? "") === remote);
}

/** For Settings > Server: where the app is now, the server it knew last, and whether it serves the home network. */
ipcMain.on("musikava:server", (event) => {
  const s = readSettings();
  event.returnValue = { server: s.server ?? null, last: s.lastServer ?? s.server ?? "", hosting: !!s.hosting && !s.server };
});

/** This computer's IPv4 addresses on its networks. */
const lanAddresses = () =>
  Object.values(networkInterfaces())
    .flat()
    .filter((i) => !!i && i.family === "IPv4" && !i.internal)
    .map((i) => i!.address);

/** Network cards of virtual machines (VMware, VirtualBox, Hyper-V), by the start of their MAC address. */
const VIRTUAL_MAC = /^(00:50:56|00:0c:29|00:05:69|08:00:27|0a:00:27|00:15:5d):/i;

/**
 * The addresses Settings tells phones to type: the home network's. Not VPN tunnels (no MAC address), virtual machines'
 * networks, or addresses with no network behind them (169.254); a 192.168 one, the usual home network, before the rest
 * (a work VPN's 10.x). The certificate still names them all (lanAddresses), so any of them works.
 */
function homeAddresses(): string[] {
  const real = Object.values(networkInterfaces())
    .flat()
    .filter((i) => !!i && i.family === "IPv4" && !i.internal && !i.address.startsWith("169.254.") && !/^(00:){5}00$/.test(i.mac) && !VIRTUAL_MAC.test(i.mac))
    .map((i) => i!.address);
  const home = real.filter((ip) => ip.startsWith("192.168."));
  return home.length ? home : real.length ? real : lanAddresses();
}

const tlsDir = () => path.join(userData, "tls");

/** The home network server's key and certificate (userData/tls), made the first time and kept: its fingerprint stays. */
function hostingCert(make: (names: string[], ips: string[]) => { key: string; cert: string }): { key: string; cert: string } {
  const keyFile = path.join(tlsDir(), "key.pem");
  const certFile = path.join(tlsDir(), "cert.pem");
  try {
    return { key: readFileSync(keyFile, "utf8"), cert: readFileSync(certFile, "utf8") };
  } catch {
    const host = hostname();
    const made = make(["localhost", ...(/^[A-Za-z0-9.-]+$/.test(host) ? [host] : [])], ["127.0.0.1", ...lanAddresses()]);
    mkdirSync(tlsDir(), { recursive: true });
    writeFileSync(keyFile, made.key, { mode: 0o600 });
    writeFileSync(certFile, made.cert);
    return made;
  }
}

/** Settings > Server, this computer as a server: on or off, where phones reach it, and its certificate's fingerprint. */
ipcMain.handle("musikava:hosting-info", (event) => {
  if (!fromThisApp(event)) return null;
  const on = !!readSettings().hosting && !!server?.lanPort;
  let fingerprint: string | null = null;
  try {
    fingerprint = new X509Certificate(readFileSync(path.join(tlsDir(), "cert.pem"))).fingerprint256;
  } catch {
    /* not made yet */
  }
  return { on, port: HOSTING_PORT, addresses: on ? homeAddresses().map((ip) => `https://${ip}:${HOSTING_PORT}`) : [], fingerprint };
});

/** Turns it on or off: the server starts again (with accounts on, the owner is made in the window). */
ipcMain.handle("musikava:hosting", async (event, on: unknown) => {
  if (!fromThisApp(event) || typeof on !== "boolean") return;
  writeSettings({ hosting: on });
  const running = server;
  server = null;
  await running?.close();
  relaunch(BrowserWindow.fromWebContents(event.sender));
});

type ConnectResult = { ok: true } | { error: "invalid" | "unreachable" | "cancelled" };

/** Settings > Server: a Musikava server's address, or null for this computer. The app starts over there. */
ipcMain.handle("musikava:connect", async (event, input: unknown): Promise<ConnectResult> => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (input === null) {
    writeSettings({ server: null });
    relaunch(win);
    return { ok: true };
  }
  const url = serverAddress(input);
  if (!url) return { error: "invalid" };
  // Asked by a server's page rather than this app's own: the person says yes first.
  if (!fromThisApp(event) && win) {
    const { response } = await dialog.showMessageBox(win, {
      type: "question",
      buttons: CONNECT[lang].buttons,
      defaultId: 1,
      cancelId: 1,
      message: CONNECT[lang].message(url),
    });
    if (response !== 0) return { error: "cancelled" };
  }
  // A certificate nobody vouches for (a Musikava computer serving its network): its fingerprint confirmed, then kept.
  // Only Electron checks pinned certificates (setCertificateVerifyProc); the light app's WebView2 can't yet.
  const pins = readSettings().pins ?? [];
  const seen = url.startsWith("https://") && (session.defaultSession as Partial<Electron.Session>).setCertificateVerifyProc ? await certificateOf(url) : null;
  if (seen && !seen.trusted && !pins.includes(seen.fingerprint)) {
    const box = { type: "warning" as const, buttons: CONNECT[lang].buttons, defaultId: 1, cancelId: 1, message: TRUST[lang](seen.fingerprint) };
    const { response } = await (win ? dialog.showMessageBox(win, box) : dialog.showMessageBox(box));
    if (response !== 0) return { error: "cancelled" };
    writeSettings({ pins: [...pins, seen.fingerprint] });
  }
  if (!(await reachable(url))) return { error: "unreachable" };
  writeSettings({ server: url, lastServer: url });
  relaunch(win);
  return { ok: true };
});

type LastfmKeyResult = { ok: true; enabled: boolean } | { ok: false; error: string };

/**
 * Settings > Genres: the Last.fm API key for this computer's own library (null removes it). Checked with Last.fm
 * first. Not for a Musikava server's pages: a server has its own (MUSIKAVA_LASTFM_KEY).
 */
ipcMain.handle("musikava:lastfm-key", async (event, input: unknown): Promise<LastfmKeyResult> => {
  if (!fromThisApp(event) || !server || readSettings().server) return { ok: false, error: "Not available here." };
  const s = await loadServer();
  const key = typeof input === "string" ? input.trim().slice(0, 100) : "";
  try {
    if (key) await s.lastfm.checkLastfmKey(key);
  } catch (err) {
    return { ok: false, error: err instanceof s.HttpError ? s.tr(lang, err.text) : (err as Error).message };
  }
  writeSettings({ lastfmKey: key ? seal(key) : null });
  s.lastfm.setLastfmKey(key || null);
  return { ok: true, enabled: s.lastfm.genresEnabled() };
});

/**
 * This computer's own library, to copy into an account on the server: read from musikava.db (opened just for this:
 * with a server, this computer's own doesn't run), with the plays' times.
 */
ipcMain.handle("musikava:local-library", async (event) => {
  if (!fromAppOrServer(event)) return null;
  try {
    const s = await loadServer();
    const store = await s.openServerLibrary(path.join(userData, "data"));
    try {
      return await s.exportLibrary(store.library);
    } finally {
      store.close();
    }
  } catch {
    return null;
  }
});

// ── Sharing: Replay's picture, Rewind's video ───────────────────────────

const SHARE_MAX_BYTES = 300 * 1024 * 1024;
const SHARE_KINDS: Record<string, { folder: "pictures" | "videos" | "documents"; label: string }> = {
  png: { folder: "pictures", label: "PNG" },
  mp4: { folder: "videos", label: "MP4" },
  webm: { folder: "videos", label: "WebM" },
  // Logs and backups (Settings): the light app has no "Save as" for a page's download.
  txt: { folder: "documents", label: "Text" },
  json: { folder: "documents", label: "JSON" },
};
const sharedBytes = (data: unknown) =>
  data instanceof Uint8Array && data.byteLength > 0 && data.byteLength <= SHARE_MAX_BYTES ? Buffer.from(data) : null;

/**
 * A picture onto the clipboard as Windows apps take one (Paint, Word, a chat's Ctrl+V), from the main process: the
 * page itself only downloaded it before, with nothing on the clipboard.
 */
ipcMain.handle("musikava:share-copy-image", async (event, data: unknown) => {
  if (!fromAppOrServer(event)) return false;
  const bytes = sharedBytes(data);
  if (!bytes) return false;
  // Decoded first: only a real picture goes on the clipboard, as a fresh PNG.
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) return false;
  try {
    await clipboard.write([new ClipboardItem({ "image/png": new Blob([new Uint8Array(image.toPNG())], { type: "image/png" }) })]);
    return true;
  } catch {
    return false;
  }
});

/** A picture or a video saved where the person says (Pictures or Videos to start with), then shown in its folder. */
ipcMain.handle("musikava:share-save", async (event, name: unknown, data: unknown) => {
  if (!fromAppOrServer(event)) return { error: "Not available here." };
  const bytes = sharedBytes(data);
  const file = typeof name === "string" ? path.basename(name).replace(/[^\w.\- ]/g, "_").slice(0, 120) : "";
  const ext = path.extname(file).slice(1).toLowerCase();
  const kind = SHARE_KINDS[ext];
  if (!bytes || !kind) return { error: "Not a file this app saves." };
  const win = BrowserWindow.fromWebContents(event.sender);
  const options: Electron.SaveDialogOptions = {
    defaultPath: path.join(app.getPath(kind.folder), file),
    filters: [{ name: kind.label, extensions: [ext] }],
  };
  const { canceled, filePath } = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  if (canceled || !filePath) return { cancelled: true };
  try {
    await writeFile(filePath, bytes);
  } catch (err) {
    return { error: (err as Error).message };
  }
  shell.showItemInFolder(filePath);
  return { path: filePath };
});

// ── Windows taskbar thumbnail preview controls ──────────────────────────

ipcMain.on("musikava:media", (event, media: MediaState) => {
  if (event.sender !== mainWindow?.webContents) return;
  currentMedia = media;
  if (mainWindow && process.platform === "win32" && thumbarReady) {
    setThumbarButtons(mainWindow, media);
  }
});

app.on("second-instance", () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => void server?.close());

void app.whenReady().then(() => {
  // Downloads for offline listening (Settings > Downloads): for this computer's page and the server's.
  registerFiles(userData, fromAppOrServer);
  // The client for a server: its HTTP and its files (client.ts).
  registerClientBridge(userData, fromClient);
  // Rooms on the local network (lan.ts): found and hosted here, for this computer's page and the server's.
  const lan = registerLan(fromAppOrServer);
  app.on("before-quit", () => lan.close());
  // A server's pages get no more than the app's own: full screen for videos, copying links. Nothing else.
  const allowed = new Set(["fullscreen", "clipboard-sanitized-write"]);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(allowed.has(permission)));
  // Certificates confirmed by their fingerprint (musikava:connect): accepted for the page, its streams and net.fetch.
  // -3: Chromium's own verdict for every other certificate.
  (session.defaultSession as Partial<Electron.Session>).setCertificateVerifyProc?.((req, done) => {
    if (req.errorCode === 0) return done(-3);
    done((readSettings().pins ?? []).includes(fromElectron(req.certificate.fingerprint)) ? 0 : -3);
  });
  // macOS needs an app menu: without the Edit menu, Cmd+C/V/A don't reach text fields, and Cmd+Q has no home.
  Menu.setApplicationMenu(
    isMac ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]) : null,
  );
  return launch();
});
