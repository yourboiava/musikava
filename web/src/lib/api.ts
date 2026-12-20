import { ApiError, type CarSettings, type Connection, type DownloadsBackend, type MusikavaApi, type ServerLink, type SystemMedia } from "./apiTypes";
import { desktop } from "./desktop";
import { desktopConnection } from "./desktopConnection";
import { desktopDownloads } from "./desktopDownloads";
import { httpBackend } from "./httpApi";

// The HTTP backend: the Musikava server this page came from (web app, desktop app). The Android build swaps this module
// for native/api.ts.
export * from "./apiTypes";

const http = httpBackend({ base: "", fetch: (input, init) => fetch(input, init) });

export const api: MusikavaApi = http.api;

// The desktop app with this computer's own library is its own server: the Last.fm key is set in its Settings.
const setKey = desktop && !desktop.server ? desktop.setLastfmKey : undefined;
if (setKey) {
  api.setLastfmKey = async (key) => {
    const r = await setKey(key);
    if (!r.ok) throw new ApiError(400, r.error);
    return { enabled: r.enabled };
  };
}

/** What a media element plays for a track: here, the server's stream proxy. The Android backend resolves it on the phone. */
export const streamSource = (id: string, kind: "audio" | "video", height: number): string | Promise<string> =>
  http.streamPath(id, kind, height);

/** A live stream's audio: the server's, one endless AAC stream through FFmpeg (server/src/liveStream.ts). */
export const liveSource = (id: string): string | Promise<string> => http.streamPath(id, "live", 0);

// Saving and sharing the way a browser (and the desktop app) does it: see webShare.ts.
export { copyLink, hasShareSheet, saveFile, shareFile, shareImage, shareLink, shareNeedsTap, type ShareResult } from "./webShare";

/**
 * Downloads for offline listening: in the desktop app, into folders the person picks, fetched from the server this page
 * came from (this computer's own, or a Musikava server's, with this page's sign-in). The browser streams only; the phone
 * apps have their own (native/api.ts).
 */
export const downloads: DownloadsBackend | null = desktop?.files
  ? desktopDownloads(desktop.files, async (id) => ({ url: http.streamPath(id, "audio", 0), headers: {} }))
  : null;

/** Only the Android app needs its own bridge to the system's media controls. */
export const systemMedia: SystemMedia | null = null;

/** What this build can do. The Android build has no video yet, no yt-dlp to manage, and retries expired streams. */
/** playLog: every play kept with its time (a server's database), so plays can be counted by period. */
export const capabilities = { video: true, engineSettings: true, retryOnError: false, playLog: true };

/** Media elements hide the HTTP error body; fetch it to show the real reason. */
export const explainStreamError = (url: string, _error?: MediaError | null) => http.explain(url);

/**
 * Where the library lives, for the apps: the Android app (native/api.ts) and the desktop app, which shows either
 * this computer's own library or a Musikava server's pages. In a browser: null.
 */
export const connection: Connection | null = desktop?.connect ? desktopConnection(desktop.connect, desktop.localLibrary, api) : null;

/** Whether the server answers: only the Android app connected to one (native/api.ts). */
export const link: ServerLink | null = null;

/** Android Auto: only the Android app (native/api.ts). */
export const startCar: (() => void) | null = null;

/** YouTube links opened with the app or shared to it: only the Android app (native/api.ts). */
export const openedLinks: ((open: (url: string) => void) => () => void) | null = null;

/** Settings > Android Auto: only the Android app (native/api.ts). */
export const car: CarSettings | null = null;

/**
 * The cinema view's full screen, done by the Android app itself (native/api.ts): its web view doesn't keep a page in
 * full screen. Elsewhere the browser's Fullscreen API does it.
 */
export const appFullscreen: ((on: boolean, landscape: boolean) => Promise<void>) | null = null;

/** The launcher icon in one of the ready-made colours (its id): only the Android and iPhone apps (native/api.ts). */
export const appIcon: ((id: string) => void) | null = null;

/**
 * Devices in step (see stores/devices.ts): the WebSocket address, with a fresh single-use ticket. Only over https:
 * on plain http the app works as it always did, on its own. The desktop app's window (http://127.0.0.1) too when the
 * computer serves the home network (desktop.hosting): it is one of the account's devices there.
 */
export const syncAddress: (() => Promise<string>) | null =
  location.protocol === "https:" || (!!desktop?.hosting?.on && location.hostname === "127.0.0.1")
    ? async () => {
        const { ticket } = await http.request<{ ticket: string }>("/api/sync/ticket", { method: "POST" });
        const scheme = location.protocol === "https:" ? "wss" : "ws";
        return `${scheme}://${location.host}/api/sync?ticket=${encodeURIComponent(ticket)}`;
      }
    : null;
