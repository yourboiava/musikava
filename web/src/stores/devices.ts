import { Capacitor } from "@capacitor/core";
import { create } from "zustand";
import { APP_NAME } from "../lib/brand";
import { capabilities, syncAddress } from "../lib/api";
import { deviceId } from "../lib/device";
import type { Track } from "../lib/types";
import { locally, selectCurrent, setRemoteControl, usePlayer, type Quality, type RemoteControl, type Repeat } from "../player/player";
import { followNatively, stayInStep } from "../native/media";
import { useAuth } from "./auth";
import { useLibrary } from "./library";
import { useRecent } from "./recent";
import { portable, portableList } from "./serverFiles";

// What another device of the account changed in the library: fetched again, at once if this one is in view,
// otherwise when it comes back (a phone in a pocket doesn't fetch the library at every change on the computer).
const stale = new Set<"library" | "recent">();
function refreshStale() {
  if (document.visibilityState !== "visible") return;
  if (stale.has("library")) void useLibrary.getState().refresh();
  if (stale.has("recent")) void useRecent.getState().load();
  stale.clear();
}
document.addEventListener("visibilitychange", refreshStale);

// Replay, the profile and Rewind count the plays again when the app comes back after a while: what the other devices
// played meanwhile may not have come through (the phone asleep, the connection gone).
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 30_000) useLibrary.setState((s) => ({ playsVersion: s.playsVersion + 1 }));
});

function libraryChanged(parts: unknown, history: unknown) {
  if (!Array.isArray(parts)) return;
  // Another device played something: its play counts here too, not only in its list.
  if (parts.includes("history")) {
    useLibrary.setState((s) => ({ ...(Array.isArray(history) ? { history: history as Track[] } : {}), playsVersion: s.playsVersion + 1 }));
  }
  if (parts.includes("library")) stale.add("library");
  if (parts.includes("recent")) stale.add("recent");
  // Small: fetched at once, so the colour changes on every open device.
  if (parts.includes("settings")) void import("../lib/accountSettings").then((m) => m.loadAccountSettings());
  // The server's files, the same for every account: someone uploaded, renamed or deleted one.
  if (parts.includes("files")) void import("./serverFiles").then((m) => m.useServerFiles.getState().refresh());
  refreshStale();
}

// Devices of one account, Spotify-style (server/src/sync.ts). Every open Musikava (browser tab, phone) tells the
// server what it plays and sees what the others play. One device plays at a time: the active one. Any other
// device shows it in its player and controls it: its buttons, and "play" anywhere in the app, go there. The
// devices list moves playback (queue and position) to another device. Over https only (syncAddress).

export type DeviceForm = "computer" | "phone";

/** Rooms (stores/rooms.ts) travel on this connection: their messages go there, and theirs come through here. */
type RoomMessage = Record<string, unknown> & { type: string };
let roomHandler: ((m: RoomMessage) => void) | null = null;
export const onRoomMessage = (fn: (m: RoomMessage) => void) => {
  roomHandler = fn;
};
let postSync: (m: object) => void = () => {};
export const sendSync = (m: object) => postSync(m);

export interface PlayState {
  track: Track | null;
  playing: boolean;
  position: number;
  duration: number;
  shuffle: boolean;
  repeat: Repeat;
  volume: number;
  muted: boolean;
  video: boolean;
  preferVideo: boolean;
  quality: Quality;
  showingVideo: boolean;
  autoRadio: boolean;
  /** Of the current track, in the whole queue. */
  index: number;
  /** Its browser waits for a click before it plays (see the player's blocked). */
  blocked?: boolean;
}

export interface Device {
  id: string;
  name: string;
  kind: "web" | "app";
  form: DeviceForm;
  /**
   * With `at`: the local time it arrived, to tell where a playing track is now. `playedAt`: when the device last played
   * or changed track (local time); connecting again with an old paused state doesn't change it.
   */
  state: (PlayState & { at: number; playedAt: number }) | null;
}

/** What one device asks another to do (the server checks the same list). */
export type Command =
  | { action: "play" | "pause" | "next" | "prev" | "shuffle" | "repeat" }
  | { action: "seek"; position: number }
  | { action: "playList"; tracks: Track[]; start: number }
  | { action: "playTrack" | "playNext" | "addToQueue" | "startRadio"; track: Track }
  | { action: "takeOver"; queue: Track[]; index: number; position: number; shuffle: boolean; repeat: Repeat }
  | { action: "handOver"; to: string }
  | { action: "volume"; volume: number }
  | { action: "mute"; muted: boolean }
  | { action: "preferVideo" | "autoRadio"; on: boolean }
  | { action: "quality"; quality: Quality }
  | { action: "jumpTo" | "removeAt"; index: number; id: string }
  | { action: "moveTo"; from: number; to: number; id: string }
  | { action: "clearUpcoming" }
  | { action: "setUpcoming"; tracks: Track[] };

/** Closing codes from the server (sync.ts CLOSE). */
const REPLACED = 4001;
const FULL = 4002;
const PROTOCOL = 4003;
const SIGNED_OUT = 4401;

/** Waits before reconnecting, growing with each failure. */
const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000];

/**
 * A device paused longer than this is no longer shown and controlled from the others: playing on one of them
 * plays there (a computer left paused at home shouldn't take over the phone's player at the gym).
 */
const STALE_MS = 10 * 60_000;
/**
 * What the other devices say is applied at most this often, the last of it: a phone woken after a while (or a computer
 * after sleep) gets at once every message held meanwhile, and showing each would run through every track played since.
 */
const SETTLE_MS = 150;
/** Back in view after this long out of it: connected again, should the connection have died unnoticed meanwhile. */
const RECHECK_HIDDEN_MS = 60_000;
/**
 * The connection checked this often, and given up with no answer for this long: a locked phone's can die unnoticed (its
 * network asleep, the server letting go), and nothing came any more, the lock screen stuck on an old track. Wide enough
 * for a page hidden for long, whose timers run once a minute.
 */
const PING_MS = 25_000;
const DEAD_MS = 150_000;
/** The server answers pings (1.1.3 and later): only then is silence a dead connection. */
let serverPongs = false;

/** At most this many tracks of a queue travel to another device (around the current one). */
const MAX_QUEUE = 500;

function windowed(queue: Track[], index: number): { queue: Track[]; index: number; start: number } {
  if (queue.length <= MAX_QUEUE) return { queue, index, start: 0 };
  const start = Math.max(0, Math.min(index - 50, queue.length - MAX_QUEUE));
  return { queue: queue.slice(start, start + MAX_QUEUE), index: index - start, start };
}


/**
 * The phone apps (Capacitor), rather than a browser: "android" or "ios". Not `"Capacitor" in window`: the library puts
 * that there in a browser too, and every browser was named "Android". Nor anything but "web": the Windows app's client
 * has a Capacitor of its own that says "electron".
 */
const appPlatform = (): string | null => {
  const p = Capacitor.getPlatform();
  return p === "android" || p === "ios" ? p : null;
};

/** A name people recognize: "Chrome (Windows)", or the phone's model in the app. */
export function deviceName(ua = navigator.userAgent, app = appPlatform()): { name: string; form: DeviceForm } {
  const phone = /Android|iPhone|iPad|Mobile/i.test(ua);
  const form: DeviceForm = phone ? "phone" : "computer";
  if (app === "ios") return { name: /iPad/.test(ua) ? "iPad" : "iPhone", form };
  if (app) {
    const model = /Android [\d.]+; ([^;)]+?)(?: Build\/|\))/.exec(ua)?.[1]?.trim();
    return { name: model && model !== "K" ? model : "Android", form };
  }
  // The desktop app (Electron, showing a Musikava server's pages): "Musikava (Windows)".
  const browser =
    "musikavaDesktop" in window
      ? APP_NAME
      : /Edg\//.test(ua)
        ? "Edge"
        : /OPR\//.test(ua)
          ? "Opera"
          : /Firefox\//.test(ua)
            ? "Firefox"
            : /Chrome\//.test(ua)
              ? "Chrome"
              : /Safari\//.test(ua)
                ? "Safari"
                : "Browser";
  const os = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
      ? "iOS"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac OS X/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return { name: os ? `${browser} (${os})` : browser, form };
}

/** What this device plays right now. A track that is loading is about to play: it counts as playing. */
function current(): PlayState {
  const s = usePlayer.getState();
  const track = selectCurrent(s);
  return {
    track,
    playing: !!track && (s.status === "playing" || s.status === "loading"),
    position: s.position,
    duration: s.duration || track?.duration || 0,
    shuffle: s.shuffle,
    repeat: s.repeat,
    volume: s.volume,
    muted: s.muted,
    video: capabilities.video,
    preferVideo: s.preferVideo,
    quality: s.quality,
    showingVideo: s.mediaKind === "video",
    autoRadio: s.autoRadio,
    index: s.index,
    blocked: s.blocked,
  };
}

/** Where a device's track is now: the reported position, plus the time since if it plays. */
export function positionOf(state: Device["state"], now = Date.now()): number {
  if (!state) return 0;
  const at = state.playing ? state.position + (now - state.at) / 1000 : state.position;
  return state.duration > 0 ? Math.min(at, state.duration) : at;
}

interface DevicesState {
  /** off: no sync here (plain http, the phone's own library); connecting; on. */
  status: "off" | "connecting" | "on";
  me: string;
  /** The device playing, or the last one that played. */
  active: string | null;
  devices: Device[];
  /** The devices list (a dialog). */
  open: boolean;
  setOpen: (open: boolean) => void;
  start: () => void;
  stop: () => void;
  /** Plays on this device (this one, or another): the playing device hands its queue over, from where it is. */
  transfer: (to: string) => void;
}

export const useDevices = create<DevicesState>((set, get) => {
  const me = deviceId();
  const { name, form } = deviceName();
  let socket: WebSocket | null = null;
  let wanted = false;
  let failures = 0;
  let retry = 0;
  let unsubscribe: (() => void) | null = null;
  /** The last state sent, to send only what changed (and a seek): everything but the position, and where that was. */
  let sent: { key: string; playing: boolean; position: number; at: number } | null = null;
  /** The last queue sent (it travels on its own, only when it changes). */
  let sentQueue: { queue: Track[]; start: number } | null = null;
  /** Other devices' queues. */
  const queues = new Map<string, { tracks: Track[]; offset: number }>();
  /** A volume being dragged here: the device's reports, a moment behind, mustn't pull the slider back. */
  let volumeHeld: { volume: number; until: number } | null = null;
  /** The device this one controls, and what it last said. */
  let target: Device | null = null;

  /**
   * Devices in step: when this one isn't playing, it takes what another of the account's devices played after it (its
   * queue, track and place, paused), so opening or connecting it finds what was heard last, not its own old track.
   * `mineAt`: when this device last played or changed track, or took another's (kept across starts).
   */
  const MINE_KEY = "musikava:playedAt";
  let mineAt = Number(localStorage.getItem(MINE_KEY)) || 0;
  const markMine = (at: number) => {
    mineAt = at;
    try {
      localStorage.setItem(MINE_KEY, String(at));
    } catch {
      /* this session only */
    }
  };
  /**
   * A device that took this one's track says it played when this one did: the two times, each passed on through the
   * server, come out a few milliseconds apart. Played after this one means after by more than this, or a device paused
   * here took back its own track from one that took it, at the older place it was taken at (the song went back).
   */
  const SAME_PLAY_MS = 2000;
  /** The device this one last took its track from (its queue, coming after, is taken again with the track). */
  let takenFrom: string | null = null;
  const catchUp = (devices: Device[]) => {
    const p = usePlayer.getState();
    if (p.status === "playing" || p.status === "loading") return;
    const latest = devices
      .filter((d) => d.id !== me && d.state?.track && d.state.playedAt > mineAt + SAME_PLAY_MS)
      .sort((a, b) => b.state!.playedAt - a.state!.playedAt)[0];
    const s = latest?.state;
    if (!latest || !s?.track) return;
    const known = queues.get(latest.id);
    const queue = known?.tracks.length ? known.tracks : [s.track];
    let index = known ? s.index - known.offset : 0;
    if (queue[index]?.id !== s.track.id) index = Math.max(0, queue.findIndex((t) => t.id === s.track!.id));
    markMine(s.playedAt);
    takenFrom = latest.id;
    // Already the same here (taken from it, or it from here): nothing to do, nor to report back (no ping-pong).
    const position = positionOf(s);
    if (p.queue[p.index]?.id === s.track.id && Math.abs(p.position - position) < 3) return;
    usePlayer.getState().adopt(queue, index, position, s.shuffle, s.repeat);
  };
  let lastDevices: Device[] = [];
  /** What the log last said this device follows (only changes go in it). */
  let lastSeen = "";
  /** Library messages held for `settle`: the parts changed, and the newest plays. */
  const heldParts = new Set<string>();
  let heldHistory: unknown = undefined;
  let settleTimer = 0;
  /** The last of what came in, applied once (see SETTLE_MS). */
  const settle = () => {
    if (!settleTimer) settleTimer = window.setTimeout(applySettled, SETTLE_MS);
  };
  function applySettled() {
    settleTimer = 0;
    const devices = lastDevices;
    const active = get().active;
    // Another device is the active one: this one shows it and controls it.
    target = (active !== me && devices.find((d) => d.id === active)) || null;
    const seen = target ? `${target.name}: ${target.state?.track?.title ?? "-"} playing=${!!target.state?.playing}` : "none";
    if (seen !== lastSeen) console.info(`[sync] following ${seen} hidden=${document.hidden}`);
    lastSeen = seen;
    stayInStep(devices.some((d) => d.id !== me));
    followNatively(document.hidden && devices.some((d) => d.id !== me), me);
    stillFresh();
    catchUp(devices);
    if (heldParts.size) {
      const parts = [...heldParts];
      heldParts.clear();
      const history = heldHistory;
      heldHistory = undefined;
      libraryChanged(parts, history);
    }
  }
  let ticker = 0;
  let staleTimer = 0;

  const post = (m: object) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(m));
  };
  postSync = post;
  const send = (to: string, command: Command) => post({ type: "command", to, command });

  const keyOf = (state: PlayState) => JSON.stringify({ ...state, track: state.track?.id ?? null, position: 0 });

  const report = (force = false) => {
    const state = current();
    const now = Date.now();
    const key = keyOf(state);
    if (!force && sent) {
      const expected = sent.playing ? sent.position + (now - sent.at) / 1000 : sent.position;
      if (sent.key === key && Math.abs(state.position - expected) < 2) return;
    }
    sent = { key, playing: state.playing, position: state.position, at: now };
    post({ type: "state", state, playedAgo: now - mineAt });
  };

  const reportQueue = (force = false) => {
    const s = usePlayer.getState();
    const w = windowed(s.queue, s.index);
    if (!force && sentQueue && sentQueue.queue === s.queue && sentQueue.start === w.start) return;
    sentQueue = { queue: s.queue, start: w.start };
    post({ type: "queue", queue: w.queue, offset: w.start });
  };

  // ---- Controlling another device -------------------------------------------------------------------------------

  /** Puts the controlled device into the player (or takes it out), and keeps its time moving. */
  const show = () => {
    window.clearInterval(ticker);
    const s = target?.state;
    if (!target || !s?.track) {
      if (usePlayer.getState().remote) usePlayer.setState({ remote: null });
      setRemoteControl(null);
      return;
    }
    const known = queues.get(target.id);
    const queue = known?.tracks.length ? known.tracks : [s.track];
    // Where its track is in what travelled (by id, should the queue be a moment behind).
    let index = known ? s.index - known.offset : 0;
    if (queue[index]?.id !== s.track.id) index = Math.max(0, queue.findIndex((t) => t.id === s.track!.id));
    const held = volumeHeld && volumeHeld.until > Date.now() ? volumeHeld.volume : null;
    const view = () => ({
      device: target!.id,
      name: target!.name,
      track: s.track,
      playing: s.playing,
      position: positionOf(s),
      duration: s.duration,
      shuffle: s.shuffle,
      repeat: s.repeat,
      volume: held ?? s.volume,
      muted: held === null ? s.muted : held === 0,
      video: s.video,
      preferVideo: s.preferVideo,
      quality: s.quality,
      showingVideo: s.showingVideo,
      autoRadio: s.autoRadio,
      blocked: s.blocked === true,
      queue,
      index,
    });
    usePlayer.setState({ remote: view() });
    setRemoteControl(control);
    if (s.playing) ticker = window.setInterval(() => usePlayer.setState({ remote: view() }), 500);
  };

  /** Shown at once, before the device confirms (its next report puts things right). */
  const assume = (change: Partial<PlayState>) => {
    const s = target?.state;
    if (!target || !s) return;
    target = { ...target, state: { ...s, position: positionOf(s), at: Date.now(), ...change } };
    show();
  };

  const toTarget = (command: Command) => {
    if (target) send(target.id, command);
  };

  const control: RemoteControl = {
    play: () => {
      assume({ playing: true });
      toTarget({ action: "play" });
    },
    pause: () => {
      assume({ playing: false });
      toTarget({ action: "pause" });
    },
    next: () => toTarget({ action: "next" }),
    prev: () => toTarget({ action: "prev" }),
    seek: (position) => {
      assume({ position });
      toTarget({ action: "seek", position });
    },
    toggleShuffle: () => {
      assume({ shuffle: !target?.state?.shuffle });
      toTarget({ action: "shuffle" });
    },
    cycleRepeat: () => {
      const order: Repeat[] = ["off", "all", "one"];
      const now = target?.state?.repeat ?? "off";
      assume({ repeat: order[(order.indexOf(now) + 1) % order.length] });
      toTarget({ action: "repeat" });
    },
    // Files of your own go to the other device only as their copy on the server (serverFiles.ts portable).
    playList: (list, start) => {
      const p = portableList(list, start);
      if (!p.tracks.length) return;
      const w = windowed(p.tracks, p.start);
      toTarget({ action: "playList", tracks: w.queue, start: w.index });
    },
    playTrack: (track) => sendTrack("playTrack", track),
    playNext: (track) => sendTrack("playNext", track),
    addToQueue: (track) => sendTrack("addToQueue", track),
    startRadio: (track) => toTarget({ action: "startRadio", track }),
    setVolume: (volume) => {
      volumeHeld = { volume, until: Date.now() + 1500 };
      assume({ volume, muted: volume === 0 });
      toTarget({ action: "volume", volume });
    },
    toggleMute: () => {
      const muted = !target?.state?.muted;
      volumeHeld = null;
      assume({ muted });
      toTarget({ action: "mute", muted });
    },
    setPreferVideo: (on) => {
      assume({ preferVideo: on });
      toTarget({ action: "preferVideo", on });
    },
    setQuality: (quality) => {
      assume({ quality });
      toTarget({ action: "quality", quality });
    },
    jumpTo: (i) => {
      // Further down up next: first moved right after the track playing there, then played. The tracks before it
      // stay up next, also on a device not updated yet (it knows both commands).
      const known = target && queues.get(target.id);
      const at = target?.state?.index;
      if (known && at !== undefined) {
        const current = at - known.offset;
        if (i > current + 1 && i < known.tracks.length) {
          moveQueued(i, current + 1);
          return queueAction("jumpTo", current + 1);
        }
      }
      queueAction("jumpTo", i);
    },
    removeAt: (i) => {
      queueAction("removeAt", i);
      // Gone at once here; the device's new queue follows.
      const known = target && queues.get(target.id);
      if (known && target) {
        queues.set(target.id, { ...known, tracks: known.tracks.filter((_, k) => k !== i) });
        show();
      }
    },
    moveTo: (from, to) => moveQueued(from, to),
    clearUpcoming: () => toTarget({ action: "clearUpcoming" }),
    setUpcoming: (list) => {
      const tracks = list.map(portable).filter((x): x is Track => !!x);
      if (!tracks.length) return;
      toTarget({ action: "setUpcoming", tracks });
      // Here at once; the device's new queue follows.
      const known = target && queues.get(target.id);
      const at = target?.state?.index;
      if (known && target && at !== undefined) {
        queues.set(target.id, { ...known, tracks: [...known.tracks.slice(0, at - known.offset + 1), ...tracks] });
        show();
      }
    },
    setAutoRadio: (on) => {
      assume({ autoRadio: on });
      toTarget({ action: "autoRadio", on });
    },
  };

  function sendTrack(action: "playTrack" | "playNext" | "addToQueue", track: Track) {
    const p = portable(track);
    if (p) toTarget({ action, track: p });
  }

  /** A track of the controlled device's queue moved, by position there (and id should it have moved). */
  function moveQueued(from: number, to: number) {
    const known = target && queues.get(target.id);
    const track = known?.tracks[from];
    if (!known || !track || !target || from === to) return;
    toTarget({ action: "moveTo", from: known.offset + from, to: known.offset + to, id: track.id });
    // Moved at once here; the device's new queue follows.
    const tracks = known.tracks.slice();
    tracks.splice(from, 1);
    tracks.splice(to, 0, track);
    queues.set(target.id, { ...known, tracks });
    show();
  }

  /** A track of the controlled device's queue, as shown here (by position there, and id should it have moved). */
  function queueAction(action: "jumpTo" | "removeAt", i: number) {
    const known = target && queues.get(target.id);
    const track = known?.tracks[i];
    if (known && track) toTarget({ action, index: known.offset + i, id: track.id });
  }

  // ---- Being controlled ----------------------------------------------------------------------------------------

  /** This device's queue goes to `to`, from where it is, and this one stops. */
  const handOver = (to: string) => {
    const s = usePlayer.getState();
    if (!s.queue.length || to === me) return;
    // Files of your own only as their copy on the server; the one playing, if it has none, gives way to the next.
    const p = portableList(s.queue, s.index);
    if (!p.tracks.length) return;
    const same = !!s.queue[s.index] && portable(s.queue[s.index]!) !== null;
    const w = windowed(p.tracks, p.start);
    send(to, { action: "takeOver", queue: w.queue, index: w.index, position: same ? s.position : 0, shuffle: s.shuffle, repeat: s.repeat });
    s.pause();
  };

  /** A command from another device, on this device's own player. */
  const run = (c: Command) =>
    locally(() => {
      const p = usePlayer.getState();
      console.info(`[sync] command ${c.action} hidden=${document.hidden} status=${p.status} at=${p.position.toFixed(1)}`);
      switch (c.action) {
        case "play":
          if (p.status !== "playing" && p.status !== "loading") p.toggle();
          break;
        case "pause":
          p.pause();
          break;
        case "next":
          p.next();
          break;
        case "prev":
          p.prev();
          break;
        case "seek":
          p.seek(c.position);
          break;
        case "shuffle":
          p.toggleShuffle();
          break;
        case "repeat":
          p.cycleRepeat();
          break;
        case "playList":
          p.playList(c.tracks, c.start);
          break;
        case "playTrack":
          p.playTrack(c.track);
          break;
        case "playNext":
          p.playNext(c.track);
          break;
        case "addToQueue":
          p.addToQueue(c.track);
          break;
        case "startRadio":
          void p.startRadio(c.track);
          break;
        case "takeOver":
          p.takeOver(c.queue, c.index, c.position, c.shuffle, c.repeat);
          break;
        case "handOver":
          handOver(c.to);
          break;
        case "volume":
          p.setVolume(c.volume);
          break;
        case "mute":
          if (p.muted !== c.muted) p.toggleMute();
          break;
        case "preferVideo":
          p.setPreferVideo(c.on);
          break;
        case "quality":
          p.setQuality(c.quality);
          break;
        case "autoRadio":
          p.setAutoRadio(c.on);
          break;
        case "jumpTo":
        case "removeAt": {
          // By position, unless the queue changed meanwhile: then by id.
          const i = p.queue[c.index]?.id === c.id ? c.index : p.queue.findIndex((t) => t.id === c.id);
          if (i >= 0) (c.action === "jumpTo" ? p.jumpTo : p.removeAt)(i);
          break;
        }
        case "moveTo": {
          // By position, unless the queue changed meanwhile: then by id, with the target shifted as much.
          const i = p.queue[c.from]?.id === c.id ? c.from : p.queue.findIndex((t) => t.id === c.id);
          if (i >= 0) p.moveInQueue(i, c.to + (i - c.from));
          break;
        }
        case "clearUpcoming":
          p.clearUpcoming();
          break;
        case "setUpcoming":
          p.reorderUpcoming(c.tracks);
          break;
      }
    });

  // ---- Connection ----------------------------------------------------------------------------------------------

  const later = () => {
    window.clearTimeout(retry);
    if (!wanted) return;
    const wait = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)];
    failures++;
    retry = window.setTimeout(connect, wait);
  };

  const forget = () => {
    window.clearTimeout(settleTimer);
    settleTimer = 0;
    target = null;
    queues.clear();
    sentQueue = null;
    show();
  };

  /** Lets go of a device paused for too long (now, or when it gets there). */
  const stillFresh = () => {
    window.clearTimeout(staleTimer);
    const s = target?.state;
    if (s && !s.playing) {
      const left = STALE_MS - (Date.now() - s.at);
      if (left <= 0) target = null;
      else staleTimer = window.setTimeout(() => stillFresh(), left + 100);
    }
    show();
  };

  /** Connected before: connecting again, the library is fetched again (what changed meanwhile wasn't heard). */
  let wasOn = false;

  async function connect() {
    window.clearTimeout(retry);
    if (!wanted || !syncAddress || socket) return;
    set({ status: "connecting" });
    let address: string;
    try {
      address = await syncAddress();
    } catch (e) {
      // Signed out meanwhile: the app shows the sign-in screen (the request said so); anything else, try again.
      if ((e as { status?: number }).status === 401) return stop();
      return later();
    }
    if (!wanted || socket) return;
    const ws = new WebSocket(address);
    socket = ws;
    let heard = Date.now();
    let loggedAt = Date.now();
    const pinger = window.setInterval(() => {
      if (socket !== ws) return window.clearInterval(pinger);
      if (ws.readyState !== WebSocket.OPEN) return;
      const silent = Date.now() - heard;
      if (serverPongs && silent > DEAD_MS) {
        console.info(`[sync] nothing from the server for ${Math.round(silent / 1000)} s: connecting again`);
        window.clearInterval(pinger);
        socket = null;
        ws.close(1000);
        failures = 0;
        void connect();
        return;
      }
      // Proof of life out of view: a gap in these means Android froze the app.
      if (document.hidden && Date.now() - loggedAt > 120_000) {
        loggedAt = Date.now();
        console.info(`[sync] alive hidden, last from the server ${Math.round(silent / 1000)} s ago`);
      }
      ws.send(JSON.stringify({ type: "ping" }));
    }, PING_MS);
    ws.addEventListener("close", () => window.clearInterval(pinger));
    ws.addEventListener("message", () => (heard = Date.now()));
    ws.onopen = () => {
      console.info(`[sync] connected hidden=${document.hidden}`);
      failures = 0;
      // Connected again: changes made meanwhile on other devices weren't heard.
      if (wasOn) {
        stale.add("library");
        stale.add("recent");
        refreshStale();
      }
      wasOn = true;
      const state = current();
      sent = { key: keyOf(state), playing: state.playing, position: state.position, at: Date.now() };
      ws.send(JSON.stringify({ type: "hello", id: me, name, kind: appPlatform() ? "app" : "web", form, state, playedAgo: Date.now() - mineAt }));
      reportQueue(true);
    };
    ws.onmessage = (e) => {
      let m: {
        type?: string;
        active?: string | null;
        devices?: (Omit<Device, "state"> & { state: (PlayState & { age: number; playedAge?: number }) | null })[];
        command?: Command;
        device?: string;
        queue?: Track[];
        offset?: number;
        parts?: unknown;
        history?: unknown;
      };
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (m.type === "devices" && Array.isArray(m.devices)) {
        const now = Date.now();
        const devices: Device[] = m.devices.map((d) => ({
          id: d.id,
          name: d.name,
          kind: d.kind,
          form: d.form,
          state: d.state && (({ age, playedAge, ...rest }) => ({ ...rest, at: now - age, playedAt: now - (playedAge ?? age) }))(d.state),
        }));
        set({ status: "on", active: m.active ?? null, devices });
        lastDevices = devices;
        for (const id of queues.keys()) if (!devices.some((d) => d.id === id)) queues.delete(id);
        settle();
      } else if (m.type === "queue" && m.device && Array.isArray(m.queue)) {
        queues.set(m.device, { tracks: m.queue, offset: m.offset ?? 0 });
        // Its queue came after its state: taken again with the whole queue, not just the track.
        const d = lastDevices.find((x) => x.id === m.device);
        if (d?.state && d.id === takenFrom && Math.abs(d.state.playedAt - mineAt) <= SAME_PLAY_MS) markMine(d.state.playedAt - SAME_PLAY_MS - 1);
        settle();
      } else if (m.type === "pong") {
        serverPongs = true;
      } else if (m.type === "library") {
        if (Array.isArray(m.parts)) for (const part of m.parts) heldParts.add(String(part));
        if (Array.isArray(m.history)) heldHistory = m.history;
        settle();
      } else if (m.type === "pause") {
        usePlayer.getState().pause();
      } else if (m.type === "command" && m.command) {
        run(m.command);
      } else if (m.type?.startsWith("room")) {
        roomHandler?.(m as RoomMessage);
      }
    };
    ws.onclose = (e) => {
      if (socket !== ws) return;
      console.info(`[sync] closed code=${e.code} hidden=${document.hidden}`);
      socket = null;
      set({ status: wanted ? "connecting" : "off", devices: [], active: null });
      forget();
      roomHandler?.({ type: "rooms.off" });
      if (e.code === REPLACED || e.code === FULL || e.code === PROTOCOL) return stop();
      if (e.code === SIGNED_OUT) {
        stop();
        void useAuth.getState().load();
        return;
      }
      later();
    };
  }

  function stop() {
    wanted = false;
    window.clearTimeout(retry);
    unsubscribe?.();
    unsubscribe = null;
    const ws = socket;
    socket = null;
    ws?.close(1000);
    set({ status: "off", devices: [], active: null });
    stayInStep(false);
    followNatively(false, me);
    forget();
    roomHandler?.({ type: "rooms.off" });
  }

  // Back online, or back to the app (a phone may have dropped the connection while asleep): reconnect now, in view or
  // not. Back in view after a while with the connection seemingly open: Android or iOS may have frozen the app, and the
  // server let go of it meanwhile without this end knowing; connected again, to hear the others as they are now.
  // `sight`: in view (true) or not (false), or null for "online". The Android app says so itself too (MainActivity).
  let hiddenSince = 0;
  const wake = (sight: boolean | null) => {
    if (sight === false) {
      hiddenSince ||= Date.now();
      return;
    }
    const away = sight && hiddenSince ? Date.now() - hiddenSince : 0;
    if (sight) hiddenSince = 0;
    if (!wanted) return;
    if (socket && away > RECHECK_HIDDEN_MS && usePlayer.getState().status !== "playing") {
      const old = socket;
      socket = null;
      old.close(1000);
    }
    if (!socket) {
      failures = 0;
      void connect();
    }
  };
  addEventListener("online", () => wake(null));
  document.addEventListener("visibilitychange", () => wake(document.visibilityState === "visible"));
  document.addEventListener("visibilitychange", () => followNatively(document.hidden && lastDevices.some((d) => d.id !== me), me));
  addEventListener("musikavaSight", (e) => wake(!!(e as Event & { visible?: boolean }).visible));

  return {
    status: "off",
    me,
    active: null,
    devices: [],
    open: false,
    setOpen: (open) => set({ open }),

    start() {
      if (!syncAddress || wanted) return;
      wanted = true;
      failures = 0;
      unsubscribe = usePlayer.subscribe((s, prev) => {
        if (s.queue !== prev.queue || s.index !== prev.index) reportQueue();
        // Played here (or another track here): this device is the latest, until another plays after it.
        if ((s.status === "playing" && prev.status !== "playing") || (s.status === "playing" && s.index !== prev.index)) {
          markMine(Date.now());
          takenFrom = null;
        }
        if (
          s.index !== prev.index ||
          s.queue !== prev.queue ||
          s.status !== prev.status ||
          s.position !== prev.position ||
          s.shuffle !== prev.shuffle ||
          s.repeat !== prev.repeat ||
          s.volume !== prev.volume ||
          s.muted !== prev.muted ||
          s.preferVideo !== prev.preferVideo ||
          s.quality !== prev.quality ||
          s.mediaKind !== prev.mediaKind ||
          s.autoRadio !== prev.autoRadio ||
          s.blocked !== prev.blocked
        ) {
          report();
        }
      });
      void connect();
    },

    stop,

    transfer(to) {
      const { active } = get();
      const source = active ?? me;
      if (source === to) {
        // Already the device that plays (or played last): play there.
        if (to === me) locally(() => usePlayer.getState().status !== "playing" && usePlayer.getState().toggle());
        else send(to, { action: "play" });
        return;
      }
      // This device plays (or nothing does): its queue goes there. Otherwise the playing device hands it over.
      if (source === me) handOver(to);
      else send(source, { action: "handOver", to });
    },
  };
});

/** The device this one controls (the player shows it), if any. */
export function useControlled(): { id: string; name: string; playing: boolean; blocked: boolean } | null {
  const id = usePlayer((s) => s.remote?.device ?? null);
  const name = usePlayer((s) => s.remote?.name ?? "");
  const playing = usePlayer((s) => !!s.remote?.playing);
  const blocked = usePlayer((s) => !!s.remote?.blocked);
  return id ? { id, name, playing, blocked } : null;
}
