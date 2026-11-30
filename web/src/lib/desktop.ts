/** Bridge exposed by the Electron preload script when Musike runs as the desktop app. */
type MediaAction = "toggle" | "next" | "previous" | "favorite";

type Failed = { error: string };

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
}

interface DesktopBridge {
  platform: string;
  setTheme: (theme: "dark" | "light") => void;
  /** Missing in desktop builds older than 1.2. */
  setLanguage?: (lang: string) => void;
  /** Settings > Server (missing in builds that only have this computer's library): the server shown, or null. */
  server?: string | null;
  lastServer?: string;
  /** Switches to a Musike server, or back to this computer with null: the app starts over there. */
  connect?: (url: string | null) => Promise<{ ok: true } | { error: "invalid" | "unreachable" | "cancelled" }>;
  /** This computer's own library (null when there is none). */
  localLibrary?: () => Promise<unknown>;
  /** Settings > Genres (this computer's own library): the Last.fm API key, checked first; null removes it. */
  setLastfmKey?: (key: string | null) => Promise<{ ok: true; enabled: boolean } | { ok: false; error: string }>;
  files?: DesktopFiles;
  updateMediaControls?: (state: { hasTrack: boolean; playing: boolean; favorite: boolean; labels: { favorite: string; previous: string; play: string; next: string } }) => void;
  onMediaAction?: (fn: (action: MediaAction) => void) => () => void;
}

export const desktop = (window as Window & { musikeDesktop?: DesktopBridge }).musikeDesktop;

if (desktop) {
  document.documentElement.dataset.desktop = "true";
  // Match the native window buttons to the theme picked before this script ran.
  desktop.setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
}
