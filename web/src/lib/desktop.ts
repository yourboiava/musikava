/** Bridge exposed by the Electron preload script when Musikava runs as the desktop app. */
type MediaAction = "toggle" | "next" | "previous" | "favorite";

type Failed = { error: string };

export interface DesktopClient {
  http(req: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  }): Promise<{ status: number; headers: Record<string, string>; body: string } | Failed>;
  fs(op: string, args: Record<string, unknown>): Promise<unknown>;
}

/** Downloads (desktop/src/files.ts): only the folders picked in the system's dialog. Missing in builds before it. */
export interface DesktopFiles {
  readSettings(): string | null;
  writeSettings(json: string): void;
  pick(): Promise<{ tree: string; name: string } | null>;
  canWrite(tree: string): Promise<boolean | Failed>;
  freeBytes(tree: string): Promise<number | Failed>;
  open(job: { id: string; tree: string; dir: string; name: string }): Promise<{ ok: true } | Failed>;
  append(id: string, data: Uint8Array): Promise<{ ok: true } | Failed>;
  finish(id: string, ext: string): Promise<{ uri: string; path: string; bytes: number; mime: string } | Failed>;
  discard(id: string): Promise<{ ok: true } | Failed>;
  remove(job: { tree: string; uri: string; path: string; dir: string; keep: string }): Promise<{ ok: true } | Failed>;
  writeText(tree: string, path: string, text: string): Promise<{ ok: true } | Failed>;
  readText(tree: string, path: string): Promise<{ text: string | null } | Failed>;
  list(tree: string): Promise<
    { files: { uri: string; path: string; name: string; size: number; mime: string; modified: number }[] } | Failed
  >;
  keepAwake(on: boolean): void;
  /**
   * A piece of a track fetched by the app itself and appended to the open download (the client: its page can't fetch
   * across origins). Missing in builds before it.
   */
  fetchPiece?(
    id: string,
    req: { url: string; headers: Record<string, string>; start: number; end: number },
  ): Promise<{ status: number; type: string; range: string | null; bytes: number; head: number[] } | Failed>;
}

interface DesktopBridge {
  platform: string;
  /** The processor (process.arch): which macOS build is this one's. Missing before 1.1. */
  arch?: string;
  /** The light Windows app (desktop-lite, Tauri), not the Electron one. */
  lite?: boolean;
  /** The light app: where its downloads play from (a loopback address), in place of the musikava-media: scheme. */
  mediaBase?: string;
  setTheme: (theme: "dark" | "light") => void;
  /** Missing in desktop builds older than 1.2. */
  setLanguage?: (lang: string) => void;
  /** Settings > Server (missing in builds that only have this computer's library): the server shown, or null. */
  server?: string | null;
  lastServer?: string;
  /** Switches to a Musikava server, or back to this computer with null: the app starts over there. */
  connect?: (url: string | null) => Promise<{ ok: true } | { error: "invalid" | "unreachable" | "cancelled" }>;
  /** This computer as a server for the home network (missing in builds before it). */
  hosting?: {
    /** On when the window opened. */
    on: boolean;
    info(): Promise<{ on: boolean; port: number; addresses: string[]; fingerprint: string | null } | null>;
    /** The app starts over with it on or off. */
    set(on: boolean): Promise<void>;
  };
  /** This computer's own library (null when there is none). */
  localLibrary?: () => Promise<unknown>;
  /** Settings > Genres (this computer's own library): the Last.fm API key, checked first; null removes it. */
  setLastfmKey?: (key: string | null) => Promise<{ ok: true; enabled: boolean } | { ok: false; error: string }>;
  files?: DesktopFiles;
  /** Sharing (missing in builds before it): a picture onto the clipboard, a file saved where the person says. */
  share?: {
    copyImage(png: Uint8Array): Promise<boolean>;
    save(name: string, data: Uint8Array): Promise<{ path: string } | { cancelled: true } | Failed>;
  };
  /**
   * The app's own client for a Musikava server (web/src/desktop-client): HTTP without cross-origin limits and files in
   * the app's folder, through the main process (desktop/src/client.ts). Missing in builds before it.
   */
  client?: DesktopClient;
  /** Rooms on the local network (desktop/src/lan.ts). Missing in builds before it. */
  lan?: LanBridge;
  /** The window's icon (the taskbar's), as a PNG: the logo in the accent colour. Missing in builds before it. */
  setIcon?: (png: Uint8Array) => void;
  updateMediaControls?: (state: { hasTrack: boolean; playing: boolean; favorite: boolean; labels: { favorite: string; previous: string; play: string; next: string } }) => void;
  onMediaAction?: (fn: (action: MediaAction) => void) => () => void;
}

/** Rooms on the local network: the desktop app's (desktop/src/lan.ts) or the Android app's (native/lanRooms.ts). */
export interface LanBridge {
  start(id: string): void;
  host(m: object): Promise<unknown>;
  guest(m: object): Promise<{ ok: boolean }>;
  on(channel: "rooms" | "host" | "guest", fn: (m: unknown) => void): () => void;
}

export const desktop = (window as Window & { musikavaDesktop?: DesktopBridge }).musikavaDesktop;

if (desktop) {
  document.documentElement.dataset.desktop = "true";
  // Match the native window buttons to the theme picked before this script ran.
  desktop.setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
}
