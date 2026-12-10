import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { SystemMedia } from "../lib/apiTypes";

/**
 * What Settings > Android Auto shows: whether the app may open itself from the car (background: "display over other
 * apps"; battery: no battery limits), the phone's maker where it has its own permissions, and the car's recent events.
 */
export interface CarInfo {
  background: boolean;
  battery: boolean;
  xiaomi: boolean;
  log: string[];
}

/**
 * Bridge to the app's Android side (MusikavaPlaybackPlugin.java): a foreground service with a media session,
 * so music keeps playing with the screen off and the notification, lock screen and headphone buttons work.
 */
interface PlaybackPlugin {
  update(options: {
    title?: string;
    artist?: string;
    album?: string;
    artwork?: string;
    playing?: boolean;
    position?: number;
    duration?: number;
    /** The car's buttons (native/car.ts): null, the track can't be a favorite (a file of your own). */
    favorite?: boolean | null;
    shuffle?: boolean;
    repeat?: "off" | "all" | "one";
    /** The synced lyrics in the car: on or off, and the line being sung. */
    lyrics?: boolean;
    line?: string;
  }): Promise<void>;
  /**
   * Buttons pressed outside the app; and from Android Auto, "playItem" (value: the item's id), "search", and its own
   * buttons: "favorite", "radio", "lyrics", "shuffle", "repeat".
   */
  addListener(event: "action", fn: (e: { action: string; position?: number; value?: string }) => void): Promise<PluginListenerHandle>;
  /** Android Auto asks what a folder holds (see native/car.ts); the answer goes back through browseResult. */
  addListener(event: "browse", fn: (e: { request: string; parent: string }) => void): Promise<PluginListenerHandle>;
  /** The car's own requests, kept until heard (the car may ask before the page starts): "open", "playItem", "search". */
  addListener(event: "car", fn: (e: { action: string; value?: string }) => void): Promise<PluginListenerHandle>;
  carInfo(): Promise<CarInfo>;
  /** Whether the phone shows the app in a car now (Android Auto); changes come as "carConnection" events. */
  carConnection(): Promise<{ connected: boolean }>;
  addListener(event: "carConnection", fn: (e: { connected: boolean }) => void): Promise<PluginListenerHandle>;
  /** A line in the car's log (Settings > Android Auto), from the page: what it did with the car's requests. */
  carLog(options: { line: string }): Promise<void>;
  /** The system page for one of the permissions in CarInfo: "background", "battery". */
  openCarSettings(options: { which: "background" | "battery" }): Promise<void>;
  /** A video playing in the page: leaving the app shows it in a small window (picture-in-picture). */
  setVideo(options: { on: boolean }): Promise<void>;
  /** Waits for another app's sound to end (see SystemMedia.watchOtherAudio); the answer is an "otherAudioEnded" action. */
  watchOtherAudio(options: { on: boolean }): Promise<void>;
  browseResult(options: {
    request: string;
    items: { id: string; title: string; subtitle?: string; browsable?: boolean }[];
  }): Promise<void>;
}

/** Android's own player (NativeAudio.java), driven like the iPhone's (lib/audio.ts). */
interface AudioPlugin {
  post(message: Record<string, unknown>): Promise<void>;
  addListener(event: "audio", fn: (e: { event: string; data?: Record<string, unknown> }) => void): Promise<PluginListenerHandle>;
}

const noop = async () => {};
export const Playback = registerPlugin<PlaybackPlugin>("MusikavaPlayback", {
  // In a desktop browser (development), there is nothing to drive.
  web: () => ({
    update: noop,
    addListener: async () => ({ remove: noop }),
    browseResult: noop,
    carInfo: async () => ({ background: false, battery: false, xiaomi: false, log: [] }),
    carConnection: async () => ({ connected: false }),
    carLog: noop,
    openCarSettings: noop,
    watchOtherAudio: noop,
    setVideo: noop,
  }),
});

/**
 * Bridge to the app's iOS side (ios/App/App/MusikavaPlayback.swift). iOS has no Capacitor plugin here: the web view's
 * own message handler carries the now-playing info, and the lock screen's buttons come back as
 * window.__musikavaMediaAction(), the same actions the Android plugin sends.
 */
interface MessageBridge {
  postMessage(message: unknown): void;
}

const iosBridge = (
  globalThis as { webkit?: { messageHandlers?: { musikavaMedia?: MessageBridge } } }
).webkit?.messageHandlers?.musikavaMedia;

// The system advances the position on its own while playing; only real changes need sending.
let last = { playing: false, position: 0, duration: 0, at: 0 };

/** Whether this state is news to the system: a real change (a new length too), not the clock moving. */
function worthSending(playing: boolean, position: number, duration: number): boolean {
  const now = Date.now();
  const expected = last.playing ? last.position + (now - last.at) / 1000 : last.position;
  const sameLength = Math.abs(duration - last.duration) < 1;
  if (playing === last.playing && sameLength && Math.abs(position - expected) < 2 && now - last.at < 15_000) return false;
  last = { playing, position, duration, at: now };
  return true;
}

let videoSent = false;

const lengthOf = (duration: number | undefined) => (duration && Number.isFinite(duration) && duration > 0 ? duration : 0);

const androidMedia: SystemMedia = {
  setTrack(track) {
    last = { playing: last.playing, position: 0, duration: lengthOf(track.duration), at: Date.now() };
    void Playback.update({ ...track, duration: lengthOf(track.duration) || undefined, position: 0 });
  },
  setState({ playing, position, duration }) {
    // The media element's length once it knows; until then the track's own, already sent with it.
    const length = lengthOf(duration) || last.duration;
    if (!worthSending(playing, position, length)) return;
    void Playback.update({ playing, position, duration: length });
  },
  onAction(handler) {
    void Playback.addListener("action", (e) => handler(e.action as Parameters<typeof handler>[0], e.position));
  },
  watchOtherAudio(on) {
    void Playback.watchOtherAudio({ on }).catch(() => {});
  },
  setVideo(on) {
    if (on === videoSent) return;
    videoSent = on;
    void Playback.setVideo({ on }).catch(() => {});
  },
  onCarConnection(fn) {
    void Playback.addListener("carConnection", (e) => fn(!!e.connected));
    void Playback.carConnection().then(
      (r) => fn(!!r.connected),
      () => {},
    );
  },
};

/** A line in the car's log from the page (Android; CarPlay keeps its own). */
export function carLog(line: string) {
  if (!iosBridge) void Playback.carLog({ line }).catch(() => {});
}

const iosMedia: SystemMedia = {
  setTrack(track) {
    last = { playing: last.playing, position: 0, duration: lengthOf(track.duration), at: Date.now() };
    iosBridge?.postMessage({ type: "track", ...track, position: 0 });
  },
  setState({ playing, position, duration }) {
    const length = lengthOf(duration) || last.duration;
    if (!worthSending(playing, position, length)) return;
    iosBridge?.postMessage({ type: "state", playing, position, duration: length });
  },
  onAction(handler) {
    (globalThis as { __musikavaMediaAction?: (action: string, position?: number) => void }).__musikavaMediaAction = (
      action,
      position,
    ) => handler(action as Parameters<typeof handler>[0], position);
  },
  onCarConnection(fn) {
    carConnectionFns.push(fn);
  },
};

export const media: SystemMedia = iosBridge ? iosMedia : androidMedia;

/** Settings > Playback can switch to Android's own player (the switch takes effect at the next start). */
const SYSTEM_PLAYER_KEY = "musikava:systemPlayer";

/**
 * Android's player for the music, or the page's: Settings > Playback (Android only). Off unless switched on: Android's
 * MediaPlayer waits for 5 seconds of music before it starts (15 after running out), so a new song through the server
 * started late and stuttered, where the page's player starts at once and plays smoothly.
 */
export const systemPlayer =
  Capacitor.getPlatform() === "android"
    ? {
        on: (() => {
          try {
            return localStorage.getItem(SYSTEM_PLAYER_KEY) === "on";
          } catch {
            return false;
          }
        })(),
        /** Saved, then the app starts again with it. */
        set(on: boolean) {
          try {
            localStorage.setItem(SYSTEM_PLAYER_KEY, on ? "on" : "off");
          } catch {
            /* nothing to keep it in */
          }
          location.reload();
        },
      }
    : null;

if (systemPlayer?.on) {
  const plugin = registerPlugin<AudioPlugin>("MusikavaAudio");
  const host = globalThis as {
    __musikavaAndroidAudio?: { postMessage(message: unknown): void };
    __musikavaAudioEvent?: (event: string, data: Record<string, unknown>) => void;
  };
  host.__musikavaAndroidAudio = {
    postMessage(message) {
      const m = message as Record<string, unknown>;
      // YouTube's stream is asked for as the page would (its User-Agent); the rest needs nothing.
      const out = m.cmd === "load" && m.url ? { ...m, headers: { "User-Agent": navigator.userAgent } } : m;
      void plugin.post(out).catch(() => {});
    },
  };
  void plugin.addListener("audio", (e) => host.__musikavaAudioEvent?.(e.event, e.data ?? {}));
}

// The car's screen: Android Auto (PlaybackService.java, through the MusikavaPlayback plugin) and CarPlay
// (ios/App/App/MusikavaCarPlay.swift, through the musikavaCar message handler). native/car.ts answers both the same way.

/** What the car lists: a folder (browsable) or a track (playable). */
export interface CarItem {
  id: string;
  title: string;
  subtitle?: string;
  browsable?: boolean;
}

/** The car's buttons (null favorite: the track can't be one, a file of your own) and the lyrics' line. */
export interface CarState {
  favorite?: boolean | null;
  shuffle?: boolean;
  repeat?: "off" | "all" | "one";
  lyrics?: boolean;
  line?: string;
}

export interface CarBridge {
  /** How the car's buttons look now, or the line being sung: only what changed. */
  update(state: CarState): void;
  /** The car asks what a folder holds; `answer` sends the items back. */
  onBrowse(fn: (parent: string, answer: (items: CarItem[]) => void) => void): void;
  /**
   * The car's requests: "open" (Musikava opened in the car), "playItem" (value: the item's id), "search" (value: what
   * was said), and its buttons: "favorite", "radio", "lyrics", "shuffle", "repeat".
   */
  onAction(fn: (action: string, value?: string) => void): void;
  /** Everything is listening: the requests made before (the car may start the app) can come. */
  ready(): void;
}

/** The car's actions among the plugin's "action" events (the others are the lock screen's buttons). */
const CAR_ACTIONS = new Set(["playItem", "search", "favorite", "radio", "lyrics", "shuffle", "repeat"]);

const androidCar: CarBridge = {
  update: (state) => void Playback.update(state).catch(() => {}),
  onBrowse(fn) {
    void Playback.addListener("browse", (e) =>
      fn(e.parent, (items) => void Playback.browseResult({ request: e.request, items }).catch(() => {})),
    );
  },
  onAction(fn) {
    void Playback.addListener("action", (e) => CAR_ACTIONS.has(e.action) && fn(e.action, e.value));
    // The car's own requests, kept by the plugin until heard (made before the page started).
    void Playback.addListener("car", (e) => fn(e.action, e.value));
  },
  ready() {},
};

type CarEvent =
  | { kind: "browse"; request: string; parent: string }
  | { kind: "action"; action: string; value?: string }
  | { kind: "info"; log: string[]; connected: boolean }
  | { kind: "connection"; connected: boolean };

const carHandler = (
  globalThis as { webkit?: { messageHandlers?: { musikavaCar?: MessageBridge } } }
).webkit?.messageHandlers?.musikavaCar;

let carBrowse: Parameters<CarBridge["onBrowse"]>[0] | null = null;
let carAction: Parameters<CarBridge["onAction"]>[0] | null = null;
const carInfoWaiting: ((e: { log: string[]; connected: boolean }) => void)[] = [];
/** The player's ear for CarPlay connecting and leaving (iosMedia.onCarConnection). */
const carConnectionFns: ((connected: boolean) => void)[] = [];

if (carHandler) {
  (globalThis as { __musikavaCar?: (e: CarEvent) => void }).__musikavaCar = (e) => {
    if (e.kind === "browse") {
      carBrowse?.(e.parent, (items) => carHandler.postMessage({ type: "items", request: e.request, items }));
    } else if (e.kind === "action") carAction?.(e.action, e.value);
    else if (e.kind === "info") carInfoWaiting.splice(0).forEach((fn) => fn(e));
    else if (e.kind === "connection") carConnectionFns.forEach((fn) => fn(e.connected));
  };
}

const iosCar: CarBridge | null = carHandler
  ? {
      update: (state) => carHandler.postMessage({ type: "update", ...state }),
      onBrowse(fn) {
        carBrowse = fn;
      },
      onAction(fn) {
        carAction = fn;
      },
      ready: () => carHandler.postMessage({ type: "ready" }),
    }
  : null;

/** The car this phone shows Musikava on: Android Auto on Android, CarPlay on an iPhone. */
export const carBridge: CarBridge | null = iosBridge ? iosCar : androidCar;

/** CarPlay's recent events (connected, what it asked, what went unanswered), for Settings. */
export function carPlayInfo(): Promise<{ log: string[]; connected: boolean }> {
  return new Promise((done) => {
    if (!carHandler) return done({ log: [], connected: false });
    const timer = setTimeout(() => done({ log: [], connected: false }), 2000);
    carInfoWaiting.push((e) => {
      clearTimeout(timer);
      done(e);
    });
    carHandler.postMessage({ type: "info" });
  });
}
