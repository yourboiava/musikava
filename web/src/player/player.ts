import { create } from "zustand";
import { getT, useT } from "../i18n";
import { api, capabilities, explainStreamError, link, liveSource, streamSource, systemMedia, type ApiError, type ErrorCode } from "../lib/api";
import { createAudio } from "../lib/audio";
import { APP_NAME } from "../lib/brand";
import { desktop } from "../lib/desktop";
import { shuffled, varied } from "../lib/format";
import { findSame, sameSong } from "../../../server/src/sameSong";
import type { Track } from "../lib/types";
import { availableNow, isOnline, isPersonal, localSource, PERSONAL, personalTrack, useDownloads } from "../stores/downloads";
import { useFileMeta } from "../stores/fileMeta";
import { isServerFile, serverCopyOf, serverFileOf, serverTrack, useServerFiles } from "../stores/serverFiles";

/** A file, not a YouTube track: no video, no loudness or prefetch from YouTube (a file on the server is on its disk). */
const isFile = (id: string) => isPersonal(id) || isServerFile(id);
import { useLibrary } from "../stores/library";
import { openSettings } from "../stores/system";
import { toast } from "../stores/ui";

export type Repeat = "off" | "all" | "one";
/** A code translated where it is shown (so switching languages updates it), or a server error already in the right language. */
export type StatusNote = "findingClip" | "preparingHd" | "loadingVideo" | "fetchingRadio" | { error: string };
export type Status = "idle" | "loading" | "playing" | "paused" | "error";
type Kind = "audio" | "video";
/** The video quality: "auto", or a quality line YouTube offers (e.g. 720). */
export type Quality = "auto" | number;

/** A saved or received quality: the older "sd" is Auto, "hd" is 720. */
export function toQuality(v: unknown): Quality {
  if (v === "hd") return 720;
  if (typeof v === "number" && Number.isInteger(v) && v >= 144 && v <= 4320) return v;
  return "auto";
}

/** The ready-made SD stream's quality: what Auto starts with, because it plays at once. */
export const SD = 360;

/**
 * Another device of the account plays, and this one shows it and controls it, Spotify-style (stores/devices.ts
 * keeps it up to date). The player's buttons and "play" anywhere in the app go there instead.
 */
export interface RemoteView {
  device: string;
  name: string;
  track: Track | null;
  playing: boolean;
  /** Where the track is now (kept moving while it plays). */
  position: number;
  duration: number;
  shuffle: boolean;
  repeat: Repeat;
  volume: number;
  muted: boolean;
  /** It can play videos (the phone's own library can't). */
  video: boolean;
  preferVideo: boolean;
  quality: Quality;
  showingVideo: boolean;
  autoRadio: boolean;
  /** Its browser waits for a click on it before playing (after a reload). */
  blocked: boolean;
  /** Its queue (up to 500 tracks around the current one) and the current track in it. */
  queue: Track[];
  index: number;
}

/** What the controlling device sends (see stores/devices.ts). */
export interface RemoteControl {
  play(): void;
  pause(): void;
  next(): void;
  prev(): void;
  seek(seconds: number): void;
  toggleShuffle(): void;
  cycleRepeat(): void;
  playList(tracks: Track[], start: number): void;
  playTrack(track: Track): void;
  playNext(track: Track): void;
  addToQueue(track: Track): void;
  startRadio(track: Track): void;
  setVolume(volume: number): void;
  toggleMute(): void;
  setPreferVideo(on: boolean): void;
  setQuality(quality: Quality): void;
  /** Positions in RemoteView.queue. */
  jumpTo(index: number): void;
  removeAt(index: number): void;
  /** A track of up next to another place in it. */
  moveTo(from: number, to: number): void;
  clearUpcoming(): void;
  /** Up next replaced by these tracks (the queue steered towards a genre). */
  setUpcoming(tracks: Track[]): void;
  setAutoRadio(on: boolean): void;
}

let remoteControl: RemoteControl | null = null;
let localOnly = 0;

/** stores/devices.ts: where commands go while `remote` is set. */
export function setRemoteControl(control: RemoteControl | null) {
  remoteControl = control;
}

/** Runs `fn` on this device's own player, even while it controls another one: for commands from other devices. */
export function locally<T>(fn: () => T): T {
  localOnly++;
  try {
    return fn();
  } finally {
    localOnly--;
  }
}

export interface PlayerState {
  /** Set while this device controls another one (see RemoteView). */
  remote: RemoteView | null;
  queue: Track[];
  /** Queue order before shuffle was turned on, restored when it is turned off. */
  original: Track[] | null;
  index: number;
  status: Status;
  /** What playback is busy with (or why it failed), shown instead of the artist. See `useStatusText`. */
  statusText: StatusNote | null;
  /**
   * The browser refused to play: a page plays sound only after someone clicked on it, so after a reload a command from
   * another device can't start it. A click on the button that shows meanwhile plays (see AutoplayPrompt).
   */
  blocked: boolean;
  /** Plays what the browser refused, from a click (the click is what the browser waits for). */
  unblock: () => void;
  /** Which media element is driving playback right now. */
  mediaKind: Kind;
  /** Set when Video mode is on but the current song has no music video on YouTube. */
  videoNote: "noClip" | null;
  /** Intrinsic width/height of the current video, so vertical videos get a vertical stage. */
  videoAspect: number;
  position: number;
  duration: number;
  buffered: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: Repeat;
  preferVideo: boolean;
  quality: Quality;
  /** The quality line the video plays in now (Auto starts at 360 and rises when the video is shown big). */
  videoQuality: number;
  autoRadio: boolean;

  playList: (tracks: Track[], start?: number) => void;
  /**
   * A track picked in a list (an album's, a playlist's, the radio playlist's rows). When that list is the one in the
   * queue and the track is still to come, it plays from the queue (jumpTo): the tracks before it stay up next.
   */
  playFrom: (tracks: Track[], start: number) => void;
  playTrack: (track: Track) => void;
  /** One track, or several picked together (kept in their order, one message for all). */
  playNext: (track: Track | Track[]) => void;
  addToQueue: (track: Track | Track[]) => void;
  removeAt: (i: number) => void;
  jumpTo: (i: number) => void;
  clearUpcoming: () => void;
  /** The tracks after the current one, in a new order (dragged in the queue). This device only. */
  reorderUpcoming: (tracks: Track[]) => void;
  /**
   * One track of up next to another place in it (positions in the queue shown: this device's, or the one of the
   * device it controls, where the move is sent).
   */
  moveInQueue: (from: number, to: number) => void;
  startRadio: (track: Track) => Promise<void>;
  /**
   * A song tapped in the search results: it plays at once, and similar songs (its radio) come after it, without a
   * radio playlist (that's for Radio from a song) nor a note. Here or on the device this one controls.
   */
  playWithSimilar: (track: Track) => Promise<void>;
  toggle: () => void;
  /** Stops, without toggling: another device of the account took over. A track still loading won't start. */
  pause: () => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setPreferVideo: (on: boolean) => void;
  setQuality: (q: Quality) => void;
  setAutoRadio: (on: boolean) => void;
  /**
   * The sleep timer: when playback stops by itself (ms since epoch), "track" at the end of the track playing, or
   * null when it's off.
   */
  sleep: number | "track" | null;
  /** The same volume for every track: loud ones are turned down to YouTube's reference level. */
  evenVolume: boolean;
  setEvenVolume: (on: boolean) => void;
  /** Gapless: each track plays to its end and the next one, loaded meanwhile, starts at once (see prepareNext). On by default. */
  crossfade: boolean;
  setCrossfade: (on: boolean) => void;
  /** Stops playback in `minutes`, at the end of this track ("track"), or turns the timer off (null). */
  setSleep: (minutes: number | "track" | null) => void;
  /** Another device hands its playback over: its queue, from where it was, playing. */
  takeOver: (queue: Track[], index: number, position: number, shuffle: boolean, repeat: Repeat) => void;
  /** Another device's queue, track and place, here, paused (devices in step: what was heard last is here too). */
  adopt: (queue: Track[], index: number, position: number, shuffle: boolean, repeat: Repeat) => void;
}

// Media elements live outside React so playback survives any re-render or route change.
// On iOS this is the native player behind the same API (see lib/audio.ts).
const firstAudio = createAudio();
/**
 * With a real <audio> (not the native players of iPhone and Android, which play one stream at a time), two of them:
 * the one playing (`audio`), and one where the next track waits, paused at its start, to play the moment this one
 * ends (gapless, Settings > Playback). They trade places then, as the two <video>s do.
 */
const audios: readonly HTMLMediaElement[] =
  firstAudio instanceof HTMLMediaElement ? [firstAudio, Object.assign(new Audio(), { preload: "auto" })] : [firstAudio];
let audio: HTMLMediaElement = audios[0]!;
const standbyAudio = (): HTMLMediaElement | null => audios.find((a) => a !== audio) ?? null;
export const canCrossfade = audios.length > 1;
/** How long before a track ends the next one starts loading in the other <audio>, in seconds. */
const PREPARE_SECONDS = 10;
/**
 * The join: the next track starts this long before this one ends, and across it the two cross at equal power. It
 * covers what a second element takes to be heard (its sound opening, the silence an encoder leaves at the start of a
 * file), so the two play as one. Too short to hear as an overlap: this track still plays to its last moment.
 */
const JOIN_SECONDS = 0.2;
/** Where the next track starts in the join (of its volume), reaching full halfway: its first notes aren't lost. */
const JOIN_FLOOR = 0.35;

function makeVideo(): HTMLVideoElement {
  const v = document.createElement("video");
  v.playsInline = true;
  v.preload = "auto";
  v.setAttribute("playsinline", "");
  v.className = "absolute inset-0 block h-full w-full object-contain bg-black";
  return v;
}

/**
 * Two <video> elements, one over the other: the one playing (`videoEl`), and one where another quality of the same
 * video gets ready, hidden, to take over without a gap (see swapQuality).
 */
const videos = [makeVideo(), makeVideo()] as const;
export let videoEl: HTMLVideoElement = videos[0];
const standbyVideo = () => (videoEl === videos[0] ? videos[1] : videos[0]);
/** What the video slots show (components/Video.tsx moves it around the page): the two <video> elements. */
export const videoBox = document.createElement("div");
// Its own stacking context: the two <video>s' order stays inside, under whatever a slot puts over the video.
videoBox.className = "relative isolate h-full w-full bg-black";
videoBox.append(...videos);
/** The one playing in front; the other one invisible behind it (still decoding, so it's ready when it takes over). */
function showPlaying() {
  for (const v of videos) {
    v.style.opacity = v === videoEl ? "1" : "0";
    v.style.zIndex = v === videoEl ? "1" : "0";
  }
}
showPlaying();

const mediaFor = (k: Kind): HTMLMediaElement => (k === "video" ? videoEl : audio);

let loaded: { id: string; kind: Kind; height: number; media: string } | null = null;

/** The YouTube id of the video playing here (a song's music video in Video mode), or null. */
export const playingVideoId = (): string | null => (loaded?.kind === "video" ? loaded.media : null);
/**
 * Auto: a video starts in SD (it plays at once) and, shown bigger than SD looks good at (cinema view, full screen, a
 * wide window), the quality that fits is downloaded in the background and takes over from where SD was. The quality
 * fetched for each video, so it stays when the view gets small again.
 */
const fetchedFor = new Map<string, number>();
/** How tall the video shows on screen (CSS pixels), measured by the observer after the store. */
let shownHeight = 0;
let fetching: string | null = null;
/**
 * Whether each video has YouTube's ready-made SD stream, learnt when it's resolved ahead: without one, even SD is a
 * download (and nothing can play meanwhile).
 */
const sdFor = new Map<string, boolean>();
/** The playing track's own download of its quality, while it runs: the next track's waits for it to be done. */
let hdPending: Promise<unknown> | null = null;
/** How long a quality may take to be ready before SD plays meanwhile: a file already in the cache answers sooner. */
const HD_GRACE_MS = 1200;
/** Skips closer together than this, in Video mode, are a skipping-through: only where it stops is loaded. */
const SKIP_BURST_MS = 1200;
/** How long the skipping has to pause for the track it stopped on to load. */
const SKIP_SETTLE_MS = 450;
/** How far ahead of the picture the next quality gets ready, to take over when the picture gets there. */
const SWAP_LEAD_S = 1.5;
/** How many tracks of the queue are got ready ahead. */
const AHEAD = 2;
/** Told by the video's size on screen. */
let onShown: (height: number) => void = () => {};
let sleepTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * Each track's volume factor for the even volume: YouTube says how many dB louder than its reference a track is, and
 * a louder one is turned down by as much (a quieter one can't go above full volume). Known before the track starts
 * when it comes next in the queue.
 */
const gains = new Map<string, number>();
const gainFrom = (db: number | null) => (db && db > 0 ? Math.max(0.2, 10 ** (-db / 20)) : 1);
let pendingSeek = 0;
let token = 0;
/** YouTube's bot check (see botCheck): until when video waits, the retries left for audio and their timer. */
let videoBlockedUntil = 0;
let botRetries = 0;
let botTimer: ReturnType<typeof setTimeout> | undefined;
const BOT_RETRY_MINUTES = [1, 3];
/** The load that has started playing (warming the next track, and telling a pause mid-buffering from one at start). */
let recordedToken = -1;

/**
 * Android: when another app took the sound away while the music played (a video with sound on Instagram or
 * Facebook: the web view's player then stops for good), so it can go on once that app is quiet. 0: not waiting.
 * Whatever the person does meanwhile (play, pause, another track) is their choice, and the wait ends there.
 */
let interruptedAt = 0;
const INTERRUPTION_MAX_MS = 30 * 60_000;
/** Screen off, a track out of reach waits this long for the network or the server (see waitForNetwork). */
const NETWORK_WAIT_MS = 10 * 60_000;
const NETWORK_CHECK_MS = 5_000;
/** When the player itself last paused each element: a pause it didn't ask for came from outside. */
const pausedByUs = new WeakMap<object, number>();

function stopWaitingForOthers() {
  if (!interruptedAt) return;
  interruptedAt = 0;
  systemMedia?.watchOtherAudio?.(false);
}

/** A play counts (history, play log) once it has really played this long, or half a shorter track: like Spotify. */
const PLAY_COUNTS_AFTER = 30;
/** The track being listened to, and for how long it has actually played (seeks don't count). */
let listening = { key: "", seconds: 0, last: -1, counted: false };

const STORAGE_KEY = "musikava:player";

interface Saved {
  evenVolume: boolean;
  gapless?: boolean;
  queue: Track[];
  /** Where in `queue` the tracks you queued yourself are (see `byYou`). */
  byYou?: number[];
  original: Track[] | null;
  index: number;
  position: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: Repeat;
  preferVideo: boolean;
  quality: Quality;
  autoRadio: boolean;
}

function readSaved(): Partial<Saved> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<Saved>;
  } catch {
    return {};
  }
}

const saved = readSaved();

/**
 * The tracks you put in the queue yourself ("Add to queue", "Play next", a row swiped right), as opposed to the
 * rest of an album or playlist playing, or what a radio added. They come first: a track you queue goes after the
 * ones you queued before it, and before everything else still to come. Kept by the queue entry (a copy of the track
 * per entry), so the same song queued twice, or moved around, stays itself.
 */
const byYou = new WeakSet<Track>();
for (const i of Array.isArray(saved.byYou) ? saved.byYou : []) {
  const track = saved.queue?.[i];
  if (track) byYou.add(track);
}

/** Whether you queued this entry of the queue yourself (the queue panel marks it). */
export const queuedByYou = (track: Track) => byYou.has(track);

/** Where a track you queue goes: after the current one and the last one you (or a room's guest) queued, before the rest. */
function afterYours(queue: Track[], index: number): number {
  // Right after the last one queued by hand or by a room's guest, wherever it is: what came by itself waits.
  for (let at = queue.length - 1; at > index; at--) if (byYou.has(queue[at]!)) return at + 1;
  return index + 1;
}

/**
 * Songs from YouTube Music are "art tracks": audio with a still cover. In Video mode we play the
 * song's music video instead. Song id → video id, or null when YouTube has no clip for it.
 */
const clipFor = new Map<string, string | null>();
const clipLookups = new Map<string, Promise<string | null>>();

function lookupClip(track: Track): Promise<string | null> {
  if (track.kind === "video") return Promise.resolve(track.id);
  if (clipFor.has(track.id)) return Promise.resolve(clipFor.get(track.id)!);
  let lookup = clipLookups.get(track.id);
  if (!lookup) {
    lookup = api
      .videoFor(track)
      .then(
        (v) => {
          const id = v?.id ?? null;
          clipFor.set(track.id, id);
          return id;
        },
        () => null, // network hiccup: don't remember it, try again next time
      )
      .finally(() => clipLookups.delete(track.id));
    clipLookups.set(track.id, lookup);
  }
  return lookup;
}

// Video mode only counts where video can play (a phone whose server is out of reach plays audio).
/**
 * In the car (Android Auto, CarPlay): music only, Video mode or not. The car shows no video, and a phone that's locked
 * or in a pocket doesn't start one (Android holds a video back in a page that isn't on screen): its sound plays as
 * audio. Leaving the car, the next track is a video again.
 */
let inCar = false;
/** The track playing, played again as audio when the car connects (set by the player once it exists). */
let carChanged: () => void = () => {};
/**
 * Android app out of sight (the video window closed, Home without the window, the screen off): Android stops a video
 * in a page that isn't on screen, so the song goes on as audio from where it was; back on screen, as video again.
 */
let outOfSight = false;
/** When the video last stopped without the player asking (Android does it as the page hides, maybe just before). */
let videoStoppedAt = 0;
/** The track playing, played again as audio or video when the app goes out of sight or comes back. */
let sightChanged: () => void = () => {};
/** Video mode, and a device and moment where a video can play. */
const videoWanted = (preferVideo: boolean) => preferVideo && capabilities.video && !inCar && !outOfSight;

const needsClipLookup = (track: Track, preferVideo: boolean) =>
  videoWanted(preferVideo) && track.kind === "song" && !clipFor.has(track.id) && !isFile(track.id);

/** Music, as opposed to a podcast episode or a live stream: only music counts (stats, history) and goes on as a radio. */
export const isMusic = (track: Track | undefined): boolean => track?.kind === "song" || track?.kind === "video";

/** No progress for this long while it should play: treated like a stream error. */
const STALL_MS = 20_000;
/** Connected to a server, after this long the server is checked: gone, the stream comes from the phone at once. */
const STALL_CHECK_MS = 6000;

export const usePlayer = create<PlayerState>((set, get) => {
  /** Where an action goes instead of this device's player: the device being controlled, if any. */
  const elsewhere = () => (!localOnly && get().remote ? remoteControl : null);

  const kindFor = (track: Track): Kind =>
    !isFile(track.id) &&
    videoWanted(get().preferVideo) &&
    Date.now() > videoBlockedUntil &&
    (track.kind === "video" || !!clipFor.get(track.id))
      ? "video"
      : "audio";
  /** Plays on this device without a connection: downloaded here (its file still there), or a file of your own. */
  const playsOffline = (track: Track | undefined) => !!track && !!localSource(track.id);
  /** Plays here and now: on this device, or reachable (a server without internet still has its own files). */
  const playsNow = (track: Track | undefined) => playsOffline(track) || (!!track && availableNow(track.id) === "ok");
  /** The next track in the queue that plays without a connection (wrapping once), or null when none does. */
  const nextDownloaded = (from: number): number | null => {
    const queue = get().queue;
    for (let i = from + 1; i < queue.length; i += 1) if (playsNow(queue[i])) return i;
    for (let i = 0; i < from; i += 1) if (playsNow(queue[i])) return i;
    return null;
  };
  /**
   * A file that can't play here whatever the network: one of your own from another device (in a playlist), or one gone
   * from the server. Only when the lists are known (the device's folder read, the server's files listed).
   */
  const isGone = (track: Track | undefined): boolean => {
    if (!track) return false;
    const d = useDownloads.getState();
    if (isPersonal(track.id)) return d.listed && !d.personal.some((f) => PERSONAL + f.uri === track.id);
    const files = useServerFiles.getState().files;
    return isServerFile(track.id) && !!files && !files.some((f) => f.id === track.id) && !localSource(track.id);
  };
  /** The next track in the queue that isn't gone (wrapping once), or null when none is. */
  const nextNotGone = (from: number): number | null => {
    const queue = get().queue;
    for (let i = from + 1; i < queue.length; i += 1) if (!isGone(queue[i])) return i;
    for (let i = 0; i < from; i += 1) if (!isGone(queue[i])) return i;
    return null;
  };
  /** Skips made in a row because a track couldn't be reached offline; reset once something plays. */
  let offlineSkips = 0;
  /**
   * No connection and this track can't be had: the next downloaded one plays instead of the music stopping on an
   * error for every track (Ernani1234/musike#11). Bounded by the queue's length, so it never goes round forever.
   */
  const skipToDownloaded = (): boolean => {
    if (!useDownloads.getState().supported || isOnline() || offlineSkips >= get().queue.length) return false;
    const next = nextDownloaded(get().index);
    if (next === null) return false;
    offlineSkips += 1;
    load(next, { autoplay: true });
    return true;
  };

  /** The YouTube id to stream: the song itself, or its music video in Video mode. */
  const mediaIdFor = (track: Track, kind: Kind) =>
    kind === "video" && track.kind !== "video" ? clipFor.get(track.id)! : track.id;
  /** The quality line a video plays in: the chosen one, or with Auto SD (and what was fetched for the big screen). */
  const heightOf = (track: Track, kind: Kind): number => {
    const q = get().quality;
    if (q !== "auto") return q;
    return kind === "video" ? Math.max(SD, fetchedFor.get(mediaIdFor(track, kind)) ?? 0) : SD;
  };
  const noteFor = (track: Track) =>
    videoWanted(get().preferVideo) && track.kind === "song" && clipFor.get(track.id) === null
      ? ("noClip" as const)
      : null;
  const activeMedia = (): HTMLMediaElement | null => (loaded ? mediaFor(loaded.kind) : null);

  /** The volume chosen, times the playing track's factor when the volume is evened out. */
  const applyVolume = () => {
    const s = get();
    const gain = s.evenVolume && loaded ? (gains.get(loaded.media) ?? 1) : 1;
    audio.volume = videoEl.volume = s.volume * gain;
  };
  /** Asks for a track's loudness once, and evens the volume when it's the one playing. */
  const learnGain = (id: string) => {
    if (gains.has(id) || !get().evenVolume) return;
    gains.set(id, 1); // asked once
    api.loudness(id).then(
      (db) => {
        gains.set(id, gainFrom(db));
        if (loaded?.media === id) applyVolume();
      },
      () => gains.delete(id),
    );
  };

  function play(media: HTMLMediaElement) {
    media.play().catch((err: DOMException) => {
      if (err.name === "AbortError") return; // src changed mid-start
      if (err.name === "NotAllowedError") set({ status: "paused", blocked: true }); // autoplay blocked: needs a click here
    });
  }

  /** The next track, waiting in the other <audio> (gapless): which queue entry, its media id, whether it's a file here. */
  let ready: { index: number; id: string; media: string; fromFile: string | null } | null = null;
  /** The join (JOIN_SECONDS): its start, armed, and the cross while it runs. */
  let joinTimer: ReturnType<typeof setTimeout> | undefined;
  let joinRamp: ReturnType<typeof setInterval> | undefined;
  /** Steps the cross made: few of them means the screen was off and timers ran slow. */
  let joinSteps = 0;

  /** What the join does, in the log (Settings > Advanced): how it behaves with the screen off, where timers run late. */
  const joinLog = (what: string, extra = "") =>
    console.info(`[join] ${what} hidden=${document.hidden} at=${audio.currentTime.toFixed(2)}/${audio.duration.toFixed(2)} ${extra}`.trim());

  /** The join called off (a pause, a seek, another track): the next track back to its start, waiting. */
  function cancelJoin() {
    clearTimeout(joinTimer);
    joinTimer = undefined;
    if (joinRamp === undefined) return;
    joinLog("cancelled");
    clearInterval(joinRamp);
    joinRamp = undefined;
    const standby = standbyAudio();
    if (standby && !standby.paused) {
      standby.pause();
      standby.currentTime = 0;
    }
    applyVolume();
  }

  /** Empties the other <audio>: another track loads, the next one changed, gapless turned off. */
  function dropReady() {
    clearTimeout(joinTimer);
    joinTimer = undefined;
    clearInterval(joinRamp);
    joinRamp = undefined;
    ready = null;
    const standby = standbyAudio();
    if (standby?.getAttribute("src")) {
      standby.removeAttribute("src");
      standby.load();
    }
  }

  /**
   * Gapless, near the end of a track: the next one loads in the other <audio> and waits there, paused at its start.
   * In the last moment the two join (startJoin); the track that ends swaps with it (startReady).
   */
  function prepareNext(media: HTMLMediaElement) {
    const s = get();
    const standby = standbyAudio();
    if (!standby || !s.crossfade || media !== audio || loaded?.kind !== "audio" || s.status !== "playing") return;
    if (!hasLength(media)) return;
    const left = media.duration - media.currentTime;
    if (left > PREPARE_SECONDS) return;
    const index = s.index + 1;
    const next = s.queue[index];
    if (ready && ready.index === index && ready.id === next?.id) {
      buffer(standby, ready);
      return armJoin(media, standby, left);
    }
    dropReady();
    if (!next || s.repeat === "one" || s.sleep === "track" || next.kind === "live") return;
    if (kindFor(next) !== "audio" || needsClipLookup(next, s.preferVideo) || isGone(next) || !playsNow(next)) return;
    const file = unopened.has(next.id) ? null : localSource(next.id);
    const id = mediaIdFor(next, "audio");
    const mine = (ready = { index, id: next.id, media: id, fromFile: file ? next.id : null });
    const put = (src: string) => {
      if (ready !== mine) return;
      standby.muted = get().muted;
      standby.src = src;
    };
    const source = file || streamSource(id, "audio", heightOf(next, "audio"));
    if (typeof source === "string") put(source);
    else source.then(put, () => ready === mine && (ready = null));
  }

  /**
   * Android's web view doesn't fetch ahead for a paused <audio> (preload is only a hint): with nothing to play yet, the
   * next track is started for a moment at volume 0 and put back to its start, which makes it load.
   */
  const buffered = new WeakSet<object>();
  function buffer(standby: HTMLMediaElement, waiting: NonNullable<typeof ready>) {
    if (buffered.has(waiting) || standby.readyState >= 3 || !standby.getAttribute("src") || standby.error) return;
    buffered.add(waiting);
    standby.volume = 0;
    standby
      .play()
      .then(() => {
        if (ready !== waiting || standby === audio || joinRamp !== undefined) return;
        standby.pause();
        standby.currentTime = 0;
      })
      .catch(() => {});
  }

  /**
   * In the last second, with the next track ready to play: its start timed JOIN_SECONDS before this one ends. Also with
   * the page hidden (app in the background, screen locked): a timer late there finds this track ended, and "ended" has
   * already started the next one.
   */
  function armJoin(media: HTMLMediaElement, standby: HTMLMediaElement, left: number) {
    if (joinTimer !== undefined || joinRamp !== undefined || media.playbackRate !== 1) return;
    if (left > 1 || standby.readyState < 3 || standby.error) return;
    joinLog("armed", `left=${left.toFixed(2)} wait=${Math.max(0, left - JOIN_SECONDS).toFixed(2)}`);
    joinTimer = setTimeout(() => startJoin(media, standby), Math.max(0, (left - JOIN_SECONDS) * 1000));
  }

  /** The next track starts under the last moment of this one; the two cross by where this one is, to its end. */
  function startJoin(media: HTMLMediaElement, standby: HTMLMediaElement) {
    joinTimer = undefined;
    const s = get();
    const waiting = ready;
    if (!waiting || media !== audio || media.paused || s.status !== "playing" || standby.readyState < 3) return;
    // Sought back meanwhile: the next timeupdate arms it again.
    if (media.duration - media.currentTime > JOIN_SECONDS + 0.15) return;
    joinLog("start", `late=${(media.duration - media.currentTime - JOIN_SECONDS).toFixed(2)}`);
    const from = media.volume;
    const to = s.volume * (s.evenVolume ? (gains.get(waiting.media) ?? 1) : 1);
    // Heard from its first note, even where the ramp below runs late (hidden page).
    standby.volume = to * JOIN_FLOOR;
    play(standby);
    joinSteps = 0;
    joinRamp = setInterval(() => {
      joinSteps++;
      const x = Math.min(1, Math.max(0, 1 - (media.duration - media.currentTime) / JOIN_SECONDS));
      media.volume = from * Math.cos((x * Math.PI) / 2);
      standby.volume = to * (JOIN_FLOOR + (1 - JOIN_FLOOR) * Math.sin((Math.min(1, x * 2) * Math.PI) / 2));
    }, 10);
  }

  /** The track ended with the next one waiting (or already joined): the two <audio> trade places. False: load as usual. */
  function startReady(): boolean {
    const s = get();
    const standby = standbyAudio();
    const waiting = ready;
    const next = s.queue[s.index + 1];
    if (!waiting || !standby || !s.crossfade || waiting.index !== s.index + 1 || waiting.id !== next?.id) {
      joinLog("ended, next not ready", `gapless=${s.crossfade} waiting=${!!waiting}`);
      return false;
    }
    if (!standby.getAttribute("src") || standby.error) {
      joinLog("ended, next has no source or failed");
      return false;
    }
    joinLog("ended", `joined=${joinRamp !== undefined} steps=${joinSteps} next=${standby.currentTime.toFixed(2)} paused=${standby.paused}`);
    clearInterval(joinRamp);
    joinRamp = undefined;
    audio = standby;
    // load() empties the other <audio>, now the one that just ended.
    load(s.index + 1, { preloaded: waiting.fromFile });
    return true;
  }

  /** The server work for the track loading (its quality's download): given up when another track loads. */
  let loadWork = new AbortController();
  /** Skipping through in Video mode: the track it stopped on loads after this (see skipTo). */
  let settle: ReturnType<typeof setTimeout> | undefined;
  let lastSkip = 0;

  /**
   * Plays queue entry `i` now. One further down up next first moves right after the track playing: the tracks before
   * it stay in the queue, in their order, instead of ending up behind the playhead (out of up next, as if removed).
   */
  function playQueued(i: number) {
    const s = get();
    if (i > s.index + 1 && i < s.queue.length) {
      const queue = s.queue.slice();
      const [track] = queue.splice(i, 1);
      queue.splice(s.index + 1, 0, track!);
      set({ queue });
      return load(s.index + 1);
    }
    load(i);
  }

  /**
   * Screen off, the next track out of reach (the phone's network napping, the server or its link to YouTube gone for a
   * moment): it waits for them, shown on the lock screen and "loading", which keeps the app awake in the background.
   * Stopping there left the lock screen on the last track, and nothing played again until the app was opened.
   */
  function waitForNetwork(index: number, opts: Parameters<typeof load>[1]) {
    const track = get().queue[index]!;
    const mine = ++token;
    const until = Date.now() + NETWORK_WAIT_MS;
    set({ index, status: "loading", statusText: null, position: 0, duration: track.duration, buffered: 0 });
    setMetadata(track);
    syncPlaybackState();
    const check = () => {
      if (mine !== token || get().queue[index]?.id !== track.id) return;
      if (playsNow(track)) return load(index, opts);
      if (Date.now() < until) return void setTimeout(check, NETWORK_CHECK_MS);
      set({ status: "error", statusText: { error: getT().downloads.notDownloaded } });
      syncPlaybackState();
    };
    setTimeout(check, NETWORK_CHECK_MS);
  }

  /** `preloaded`: the track is already in `audio`, loaded by gapless (the value is fromFile for it). */
  function load(index: number, opts: { autoplay?: boolean; startAt?: number; preloaded?: string | null } = {}) {
    dropReady();
    clearTimeout(settle);
    stopWaitingForOthers();
    const s = get();
    const track = s.queue[index];
    if (!track) return;
    // A file that isn't here (a playlist from another device): on to the next one that is, without an error each.
    if (isGone(track)) {
      const next = nextNotGone(index);
      if (next === null) {
        activeMedia()?.pause();
        set({ index, status: "error", statusText: { error: getT().downloads.notDownloaded }, position: 0 });
      } else load(next, opts);
      return;
    }
    // No connection: only what's on this device can play. Straight to the next track that can, rather than an
    // error for each one in between.
    // As the greyed rows: no link to the server (or no network), or a server that can't reach YouTube.
    if (!playsNow(track)) {
      const next = nextDownloaded(index);
      if (next === null) {
        activeMedia()?.pause();
        if (document.hidden) return waitForNetwork(index, opts);
        set({ index, status: "error", statusText: { error: getT().downloads.notDownloaded }, position: 0 });
        return;
      }
      if (offlineSkips < s.queue.length) {
        offlineSkips += 1;
        return load(next, opts);
      }
    }
    loadWork.abort();
    loadWork = new AbortController();
    const signal = loadWork.signal;
    cancelSwap();

    // Video mode on a song: find its music video first, then load whichever fits.
    if (needsClipLookup(track, s.preferVideo)) {
      const mine = ++token;
      set({
        index,
        status: "loading",
        statusText: "findingClip",
        videoNote: null,
        position: opts.startAt ?? 0,
        duration: track.duration,
        buffered: 0,
      });
      activeMedia()?.pause();
      setMetadata(track);
      void lookupClip(track).then(() => mine === token && load(index, opts));
      return;
    }

    const kind = kindFor(track);
    const media = mediaFor(kind);
    const other = mediaFor(kind === "video" ? "audio" : "video");
    other.pause();
    if (other.getAttribute("src")) {
      other.removeAttribute("src");
      other.load();
    }

    token++;
    const height = heightOf(track, kind);
    const id = mediaIdFor(track, kind);
    const mine = (loaded = { id: track.id, kind, height, media: id });
    /** Still this load: not replaced by another, nor dropped by a pause before it started. */
    const live = () => loaded === mine;
    // The server downloads the quality first (and SD too, for a video without YouTube's ready-made SD stream).
    const download = kind === "video" && (height !== SD || sdFor.get(id) === false);
    // A live stream has no "where it was": it plays from now.
    pendingSeek = track.kind === "live" ? 0 : (opts.startAt ?? 0);
    // The same track again from where it was (a retry, Audio/Video switched): the same play. Anything else is a new one.
    const key = `${index}:${track.id}`;
    if (key !== listening.key || !(pendingSeek > 0)) listening = { key, seconds: 0, last: -1, counted: false };
    const autoplay = opts.autoplay !== false;
    set({
      index,
      mediaKind: kind,
      status: autoplay ? "loading" : "paused",
      // Video may need a server-side download first (HD, or videos without a combined SD stream).
      statusText: kind === "video" ? (download ? "preparingHd" : "loadingVideo") : null,
      videoQuality: height,
      videoNote: noteFor(track),
      position: pendingSeek,
      duration: track.duration,
      buffered: 0,
    });
    media.muted = s.muted;
    applyVolume();
    if (kind === "audio" && !isFile(track.id)) learnGain(loaded.media);
    const start = (src: string) => {
      media.src = src;
      lastProgress = Date.now();
      if (autoplay) play(media);
    };
    const begin = (h: number) => {
      if (opts.preloaded !== undefined) {
        fromFile = opts.preloaded;
        // Its length came while it waited, when nothing listened to it.
        if (hasLength(media)) set({ duration: media.duration });
        lastProgress = Date.now();
        // Joined: already playing, so no "playing" event comes to say so.
        if (!media.paused) {
          set({ status: "playing", statusText: null });
          onStarted();
          syncPlaybackState();
        } else if (autoplay) play(media);
        return;
      }
      // Downloaded on this device (or a file of your own): played from the file, no connection needed. Otherwise
      // the server's proxy URL is known right away; on Android the stream is first resolved on the phone.
      const file = kind === "audio" && !unopened.has(track.id) ? localSource(track.id) : null;
      fromFile = file ? track.id : null;
      const fromVideo = kind === "audio" && audioFromVideo === track.id;
      const source =
        file ||
        (track.kind === "live"
          ? liveSource(track.id)
          : fromVideo
            ? streamSource(clipFor.get(track.id) || track.id, "video", SD)
            : streamSource(mediaIdFor(track, kind), kind, h));
      if (typeof source === "string") start(source);
      else
        source.then(
          (src) => live() && start(src),
          (err: ApiError) => {
            if (!live()) return;
            // No connection and this track isn't downloaded: on to the next one that is.
            if (skipToDownloaded()) return;
            report(err.message, err.code);
          },
        );
    };
    const playsIn = (h: number) => {
      mine.height = h;
      set({ videoQuality: h });
    };
    if (download) {
      // Asked ahead rather than streamed, so the player doesn't sit on a request with no data and take it for a
      // stall. Already in the cache (fetched ahead while the last track played), the quality answers in a moment and
      // plays straight away; otherwise SD, which starts at once, plays meanwhile and the quality takes over without a
      // gap when it's there (swapQuality). If it can't be had, SD plays on instead of skipping the track.
      const sdMeanwhile = height !== SD && sdFor.get(id) !== false;
      let onSd = false;
      const toSd = () => {
        onSd = true;
        playsIn(SD);
        set({ statusText: "loadingVideo" });
        begin(SD);
      };
      const timer = sdMeanwhile ? setTimeout(() => live() && toSd(), HD_GRACE_MS) : undefined;
      const job = api.prepareVideo(id, height, signal);
      hdPending = job;
      job
        .then(
          (real) => {
            clearTimeout(timer);
            if (!live()) return;
            if (onSd) return swapQuality(real);
            playsIn(real);
            begin(real);
          },
          (err: ApiError) => {
            clearTimeout(timer);
            if (!live() || signal.aborted) return;
            if (!onSd && (err.code === "bot_check" || height === SD)) return report(err.message, err.code);
            toast(getT().player.qualityFailed);
            if (!onSd) toSd();
          },
        )
        .finally(() => {
          if (hdPending === job) hdPending = null;
        });
    } else begin(height);
    setMetadata(track);
    if (kind === "video") fitToScreen();
  }

  /** A quality getting ready in the hidden <video> (swapQuality). */
  let swap: { cancel: () => void } | null = null;
  function cancelSwap() {
    swap?.cancel();
    swap = null;
  }

  /**
   * Another quality of the video playing takes over without a gap: it loads in the hidden <video>, a little ahead of
   * where the picture is, and when the playing one gets there the two trade places, the sound along with them.
   * Paused, it takes over at once on the same frame. If it doesn't get ready, the current quality just plays on.
   */
  function swapQuality(height: number) {
    cancelSwap();
    const mine = loaded;
    if (!mine || mine.kind !== "video") return;
    if (mine.height === height && videoEl.getAttribute("src")) return;
    const from = videoEl;
    const to = standbyVideo();
    let finished = false;
    let tick: ReturnType<typeof setTimeout> | undefined;
    let target = 0;
    const finish = (took: boolean) => {
      if (finished) return;
      finished = true;
      clearTimeout(giveUp);
      clearTimeout(tick);
      to.removeEventListener("seeked", onSeeked);
      to.removeEventListener("canplay", onSeeked);
      to.removeEventListener("error", onError);
      if (!took) {
        to.pause();
        to.removeAttribute("src");
        to.load();
      }
      if (swap === handle) swap = null;
    };
    const handle = { cancel: () => finish(false) };
    swap = handle;
    const giveUp = setTimeout(() => finish(false), 30_000);
    const onError = () => finish(false);
    // With the page hidden (screen off, another tab) timers run once a second: a shorter lead, a wider window, and only
    // the sound to keep in step.
    const lead = () => (document.hidden ? 0.4 : SWAP_LEAD_S);
    /** Gets ready where the picture will be in a moment (where it is, paused). */
    const aim = () => {
      target = from.paused ? from.currentTime : from.currentTime + lead();
      to.currentTime = target;
    };
    const commit = () => {
      if (loaded !== mine) return finish(false);
      const playing = !from.paused;
      videoEl = to;
      // Out in its own window (Video.tsx): the window follows the picture to the new element.
      if (document.pictureInPictureElement === from) void to.requestPictureInPicture().catch(() => {});
      showPlaying();
      to.muted = get().muted;
      applyVolume();
      if (playing) play(to);
      from.pause();
      from.removeAttribute("src");
      from.load();
      mine.height = height;
      set({ videoQuality: height, ...(to.videoWidth && to.videoHeight ? { videoAspect: to.videoWidth / to.videoHeight } : {}) });
      finish(true);
    };
    /** Ready where it aimed: takes over when the picture reaches that point; aims again if the picture jumped. */
    const watch = () => {
      if (finished) return;
      if (loaded !== mine) return finish(false);
      if (to.seeking || to.readyState < 3) return; // on its way (seeked or canplay comes)
      const gap = target - from.currentTime;
      const late = document.hidden ? -1.2 : -0.25;
      if (from.paused) return Math.abs(gap) < 0.05 ? commit() : aim();
      if (gap <= 0.03 && gap > late) return commit();
      if (gap <= late || gap > lead() + 1) return aim(); // seeked meanwhile, or this one was too slow
      tick = setTimeout(watch, 15);
    };
    const onSeeked = () => watch();
    to.addEventListener("seeked", onSeeked);
    to.addEventListener("canplay", onSeeked);
    to.addEventListener("error", onError);
    to.addEventListener("loadedmetadata", () => !finished && aim(), { once: true });
    to.muted = true;
    const source = streamSource(mine.media, "video", height);
    if (typeof source === "string") to.src = source;
    else source.then((src) => !finished && (to.src = src), () => finish(false));
  }

  /**
   * Another quality chosen while the video plays: the picture goes on in the current one while the new one downloads,
   * then the new one takes over without a gap.
   */
  function changeQuality() {
    const mine = loaded;
    const q = get().quality;
    if (!mine || mine.kind !== "video") return;
    if (q === "auto") return fitToScreen();
    if (q === mine.height) return;
    const ready = q <= SD && sdFor.get(mine.media) !== false ? Promise.resolve(SD) : api.prepareVideo(mine.media, q, loadWork.signal);
    ready.then(
      (real) => loaded === mine && real !== mine.height && swapQuality(real),
      () => loaded === mine && !loadWork.signal.aborted && toast(getT().player.qualityFailed),
    );
  }

  /** Stops what's loading or playing here, without starting anything: skipping through, a track is only shown. */
  function stopLoading() {
    token++;
    loadWork.abort();
    cancelSwap();
    loaded = null;
    ready = null;
    for (const media of [...audios, ...videos]) {
      media.pause();
      if (media.getAttribute("src")) {
        media.removeAttribute("src");
        media.load();
      }
    }
  }

  /**
   * Next or previous. In Video mode every track loaded starts a clip lookup and a download on the server, so skips
   * close together are a skipping-through: each track shows at once, and only the one it stops on loads.
   */
  function skipTo(index: number) {
    const s = get();
    const track = s.queue[index];
    if (!track) return;
    const now = Date.now();
    const burst = now - lastSkip < SKIP_BURST_MS;
    lastSkip = now;
    if (!burst || !videoWanted(s.preferVideo)) return load(index);
    stopLoading();
    set({ index, status: "loading", statusText: null, videoNote: null, position: 0, duration: track.duration, buffered: 0 });
    setMetadata(track);
    clearTimeout(settle);
    settle = setTimeout(() => load(get().index), SKIP_SETTLE_MS);
  }

  /**
   * Auto, with the video shown bigger than it plays: the quality that fits (the lowest at least as tall as the video
   * shows, under the server's limit) downloads in the background, then plays from where the current one is.
   */
  function fitToScreen() {
    const s = get();
    const track = s.queue[s.index];
    if (s.quality !== "auto" || !track || elsewhere() || loaded?.id !== track.id || loaded.kind !== "video") return;
    if (shownHeight <= loaded.height * 1.15) return;
    const id = mediaIdFor(track, "video");
    if (fetching === id) return;
    fetching = id;
    const wanted = shownHeight;
    api
      .videoQualities(id)
      .then(async ({ qualities }) => {
        const fits = qualities.find((h) => h >= wanted) ?? qualities[qualities.length - 1];
        if (!fits || !loaded || fits <= loaded.height) return;
        const mine = loaded;
        const job = api.prepareVideo(id, fits, loadWork.signal);
        hdPending = job;
        const real = await job.finally(() => {
          if (hdPending === job) hdPending = null;
        });
        fetchedFor.set(id, real);
        if (get().quality !== "auto" || loaded !== mine || mine.height >= real) return;
        swapQuality(real);
      })
      .catch(() => {}) // the better quality didn't come: the current one goes on
      .finally(() => {
        if (fetching === id) fetching = null;
      });
  }
  onShown = (height) => {
    shownHeight = height;
    fitToScreen();
  };

  /** The sleep timer runs out: the music fades over a few seconds, then pauses, and the volume comes back. */
  function asleep() {
    clearTimeout(sleepTimer);
    set({ sleep: null });
    const media = activeMedia();
    if (elsewhere() || !media || media.paused) return get().pause();
    const from = media.volume;
    const steps = 16;
    let step = 0;
    const fade = setInterval(() => {
      step++;
      media.volume = from * (1 - step / steps);
      if (step < steps) return;
      clearInterval(fade);
      get().pause();
      applyVolume();
    }, 6000 / steps);
  }

  /**
   * The radio of one of the last few tracks, not always the last: the same chain of radios came back every time. A
   * file has no radio (YouTube doesn't know it): only YouTube tracks seed one. Null when none can.
   */
  function radioSeed(): Track | null {
    const s = get();
    const recent = s.queue.slice(Math.max(0, s.index - 4), s.index + 1).filter((t) => !isFile(t.id));
    return recent.length ? recent[Math.floor(Math.random() * recent.length)]! : null;
  }

  /**
   * Up to 25 tracks of the seed's radio not already in the queue, the ones heard lately spread out. Matched by song, not
   * by id: an album's radio brings back its own songs under another release's id (X&Y's "Fix You" twice).
   */
  async function radioAfter(seed: Track): Promise<Track[]> {
    const queue = get().queue;
    const heard = new Set(useLibrary.getState().history.map((t) => t.id));
    const fresh: Track[] = [];
    for (const t of await api.radio(seed.id)) if (!findSame(queue, t) && !findSame(fresh, t)) fresh.push(t);
    return varied(fresh, heard, 1).slice(0, 25);
  }

  const appendToQueue = (more: Track[]) =>
    set((st) => ({ queue: [...st.queue, ...more], original: st.original ? [...st.original, ...more] : null }));

  /** The queue entry whose radio was asked for ahead (see radioAhead): asked once. */
  let radioAheadFor: Track | null = null;

  /**
   * The last track of the queue has started, with the radio to follow: the radio is fetched and queued now, so the
   * next track is known (the song bar shows it coming) and starts at once at the end. Failing, continueWithRadio
   * tries again when the track ends.
   */
  function radioAhead() {
    const s = get();
    const last = s.queue[s.index];
    if (!last || s.index !== s.queue.length - 1 || !s.autoRadio || s.repeat === "all" || !isMusic(last)) return;
    if (radioAheadFor === last) return;
    radioAheadFor = last;
    const seed = radioSeed();
    if (!seed) return;
    void radioAfter(seed)
      .then((more) => {
        // Still the end of the queue (nothing queued or played meanwhile): the radio goes after it.
        const now = get().queue;
        if (!more.length || now[now.length - 1] !== last) return;
        appendToQueue(more);
        warmUpcoming();
      })
      .catch(() => {});
  }

  async function continueWithRadio() {
    const s = get();
    const last = s.queue[s.index];
    if (!last) return;
    const seed = radioSeed();
    if (!seed) return set({ status: "paused", statusText: null, position: 0 });
    set({ status: "loading", statusText: "fetchingRadio" });
    const mine = token;
    try {
      const more = await radioAfter(seed);
      if (mine !== token) return; // paused (or another track started) meanwhile
      if (!more.length) throw new Error("empty");
      appendToQueue(more);
      toast(getT().player.radioContinuing(seed.title));
      load(get().index + 1);
    } catch {
      if (mine !== token) return;
      set({ status: "paused", statusText: null, position: 0 });
    }
  }

  /**
   * Gets what comes next ready while this track plays, so it starts at once: the next tracks' audio fetched into the
   * server's cache; in Video mode their music videos looked up, and the very next one resolved (is it there, can it
   * play, has it a ready-made SD stream) and downloaded in the quality it will play in.
   */
  /** What's fetched ahead for the next tracks: given up when the queue moves on. */
  let warmWork = new AbortController();

  function warmUpcoming() {
    warmWork.abort();
    warmWork = new AbortController();
    const s = get();
    const next = s.queue.slice(s.index + 1, s.index + 1 + AHEAD);
    const video = videoWanted(s.preferVideo) && Date.now() > videoBlockedUntil;
    next.forEach((track, k) => {
      if (!video) return warmAudio(track);
      void lookupClip(track).then((clip) => {
        if (!clip) return warmAudio(track); // no music video: it will play as audio
        if (k === 0) warmVideo(track, clip);
      });
    });
  }

  function warmAudio(track: Track) {
    if (isFile(track.id) || track.kind === "live") return;
    // An older server without the cache: the stream at least resolved ahead. Downloaded: nothing to fetch.
    if (!localSource(track.id)) api.prefetchAudio(track.id).catch(() => api.prepare(track.id).catch(() => {}));
    learnGain(track.id);
  }

  function warmVideo(track: Track, clip: string) {
    const signal = warmWork.signal;
    api
      .prepare(clip)
      .then(
        async (p) => {
          sdFor.set(clip, p.hasSdVideo);
          const q = get().quality;
          // Auto plays the next video as big as this one got. SD needs nothing more, unless it's a download too.
          const want = q !== "auto" ? q : loaded?.kind === "video" ? Math.max(SD, loaded.height) : SD;
          const need = want !== SD ? want : p.hasSdVideo ? 0 : SD;
          if (!need) return;
          // After this track's own download: one at a time, each is done sooner.
          await hdPending?.catch(() => {});
          if (signal.aborted) return;
          const real = await api.prepareVideo(clip, need, signal);
          if (get().quality === "auto") fetchedFor.set(clip, real);
        },
        (err: ApiError) => {
          // A clip that can't play (removed, private, age-restricted): its song plays as audio, instead of failing on it.
          if (track.kind === "song" && (err.status === 403 || err.status === 404)) {
            clipFor.set(track.id, null);
            warmAudio(track);
          }
        },
      )
      .catch(() => {});
  }

  function onStarted() {
    offlineSkips = 0;
    const s = get();
    const track = s.queue[s.index];
    if (!track || recordedToken === token) return;
    recordedToken = token;
    radioAhead();
    warmUpcoming();
  }

  /** Playing on: the time it really played adds up, and past the threshold the play is recorded, once. */
  function listened(media: HTMLMediaElement) {
    const now = media.currentTime;
    const step = now - listening.last;
    listening.last = now;
    if (listening.counted || media.paused || !(step > 0 && step < 1.5)) return;
    listening.seconds += step;
    const s = get();
    const track = s.queue[s.index];
    if (!track || listening.key !== `${s.index}:${track.id}`) return;
    const length = Number.isFinite(media.duration) && media.duration > 0 ? media.duration : track.duration;
    if (listening.seconds < (length > 0 ? Math.min(PLAY_COUNTS_AFTER, length / 2) : PLAY_COUNTS_AFTER)) return;
    listening.counted = true;
    // Your own files aren't counted: they're not YouTube's, and they stay on this device. Nor are podcasts and live
    // streams: they're kept apart from the music (stats, history, Replay).
    if (!isPersonal(track.id) && isMusic(track)) useLibrary.getState().recordPlay(track);
  }

  function onEnded() {
    const s = get();
    if (s.sleep === "track") return asleep();
    // A live stream that stopped (the connection dropped, YouTube moved it on): tuned in again, like a radio.
    if (s.queue[s.index]?.kind === "live") return load(s.index, { autoplay: true });
    if (s.repeat === "one") {
      const media = activeMedia();
      if (media) {
        media.currentTime = 0;
        play(media);
      }
      return;
    }
    if (s.index < s.queue.length - 1) return void (startReady() || load(s.index + 1));
    if (s.repeat === "all" && s.queue.length) return load(0);
    // A radio follows music only: the end of an episode is the end.
    if (s.autoRadio && isMusic(s.queue[s.index])) return void continueWithRadio();
    set({ status: "paused", position: 0 });
  }

  /** Shows why a track can't play, then moves on (unless every track would fail the same way). */
  function report(message: string, code?: ErrorCode) {
    if (code === "bot_check") return botCheck(message);
    const mine = token;
    set({ status: "error", statusText: { error: message } });
    const track = get().queue[get().index];
    // Tool problems hit every track: offer the fix instead of skipping through the whole queue.
    const toolProblem = code === "tool_missing" || code === "maybe_outdated";
    const t = getT();
    toast(
      t.player.cantPlay(track?.title ?? t.player.aTrack, message),
      "error",
      toolProblem ? { label: code === "tool_missing" ? t.common.install : t.common.update, run: openSettings } : undefined,
    );
    if (code !== "tool_missing" && get().index < get().queue.length - 1) {
      setTimeout(() => mine === token && get().next(), 2500);
    }
  }

  /**
   * YouTube asking this connection to prove it's not a bot. Every track would hit it, and each new try makes it stick,
   * so never skip through the queue. Video (the server's yt-dlp) waits 10 minutes and the song plays as audio, which
   * comes another way and usually still works. Audio stops on this track and tries it again in 1, then 3 minutes.
   */
  function botCheck(message: string) {
    const t = getT();
    const s = get();
    if (s.mediaKind === "video") {
      videoBlockedUntil = Date.now() + 10 * 60_000;
      toast(t.player.videoBotCheck);
      return load(s.index, { startAt: s.position, autoplay: true });
    }
    const mine = token;
    const wait = BOT_RETRY_MINUTES[botRetries];
    set({ status: "error", statusText: { error: wait ? `${message} ${t.player.botRetry(wait)}` : message } });
    const track = s.queue[s.index];
    toast(t.player.cantPlay(track?.title ?? t.player.aTrack, message), "error", {
      label: t.common.retry,
      run: () => load(get().index, { autoplay: true }),
    });
    clearTimeout(botTimer);
    if (!wait) return;
    botRetries++;
    botTimer = setTimeout(() => mine === token && load(get().index, { autoplay: true }), wait * 60_000);
  }

  // A stream URL that expired mid-song gets one fresh try from the same spot before giving up.
  let retriedToken = -1;
  /** The last song whose audio failed here: played from a video stream instead (see onError). */
  let audioFromVideo: string | null = null;
  /** The track playing from its file on this device (a download, a file of your own), else null. */
  let fromFile: string | null = null;
  /** Downloads whose file wouldn't open here: streamed instead, until the app starts again. */
  const unopened = new Set<string>();
  /** When the playing stream last moved (see the stall check below). */
  let lastProgress = Date.now();

  function onError(media: HTMLMediaElement) {
    const mine = token;
    const url = media.currentSrc || media.src;
    // A download whose file won't open: streamed from the server instead (a file of your own has nowhere else).
    const id = fromFile;
    if (id && !isPersonal(id) && !unopened.has(id) && link?.online !== false && navigator.onLine) {
      unopened.add(id);
      load(get().index, { startAt: media.currentTime || get().position, autoplay: true });
      return;
    }
    // A song whose audio YouTube holds back (seen behind the VPN) often still comes as a video: once, its sound is
    // played from what Video mode would play, the music video or else the song's own SD video, from the same spot.
    const track = get().queue[get().index];
    if (loaded?.kind === "audio" && track?.kind === "song" && !isFile(track.id) && audioFromVideo !== track.id) {
      audioFromVideo = track.id;
      const at = media.currentTime || get().position;
      console.info(`[player] audio of ${track.id} failed, its video's sound instead`);
      set({ status: "loading" });
      void lookupClip(track).then(() => mine === token && load(get().index, { startAt: at, autoplay: true }));
      return;
    }
    if (capabilities.retryOnError && retriedToken !== mine) {
      const at = media.currentTime || get().position;
      load(get().index, { startAt: at, autoplay: true });
      retriedToken = token;
      return;
    }
    set({ status: "error" });
    explainStreamError(url, media.error).then(({ message, code }) => {
      if (mine === token) report(message, code);
    });
  }

  /** A live stream has no end: a length the element reports (a DVR window, a day) would end it, so it keeps none. */
  const hasLength = (media: HTMLMediaElement) => Number.isFinite(media.duration) && get().queue[get().index]?.kind !== "live";

  function wire(media: HTMLMediaElement) {
    const isActive = () => activeMedia() === media;
    const pause = media.pause.bind(media);
    media.pause = () => {
      pausedByUs.set(media, Date.now());
      pause();
    };
    media.addEventListener("loadedmetadata", () => {
      if (!isActive()) return;
      if (pendingSeek > 0) {
        media.currentTime = pendingSeek;
        pendingSeek = 0;
      }
      if (hasLength(media)) set({ duration: media.duration });
      if (media === videoEl && videoEl.videoWidth && videoEl.videoHeight) {
        set({ videoAspect: videoEl.videoWidth / videoEl.videoHeight });
      }
      syncPositionState();
    });
    media.addEventListener("durationchange", () => {
      if (isActive() && hasLength(media)) set({ duration: media.duration });
    });
    media.addEventListener("playing", () => {
      if (!isActive()) return;
      stopWaitingForOthers();
      botRetries = 0;
      set({ status: "playing", statusText: null, blocked: false });
      onStarted();
      syncPlaybackState();
    });
    media.addEventListener("pause", () => {
      if (!isActive() || media.ended) return;
      cancelJoin();
      if (get().status === "loading" || get().status === "error") return;
      const wasPlaying = get().status === "playing";
      set({ status: "paused" });
      syncPlaybackState();
      // Not asked for by the player: another app took the sound. Wait for it to finish (see interruptedAt).
      const ours = Date.now() - (pausedByUs.get(media) ?? 0) < 2000;
      if (!ours && wasPlaying && media === videoEl) videoStoppedAt = Date.now();
      if (!ours && wasPlaying && systemMedia?.watchOtherAudio) {
        interruptedAt = Date.now();
        systemMedia.watchOtherAudio(true);
      }
    });
    media.addEventListener("waiting", () => {
      if (isActive() && !media.paused) set({ status: "loading" });
    });
    media.addEventListener("timeupdate", () => {
      if (!isActive()) return;
      lastProgress = Date.now();
      if (pendingSeek > 0) return;
      listened(media);
      if (Math.abs(media.currentTime - get().position) >= 0.2) set({ position: media.currentTime });
      syncSystemMedia(); // throttled on the other side
      prepareNext(media);
    });
    media.addEventListener("progress", () => {
      if (!isActive() || !media.buffered.length) return;
      set({ buffered: media.buffered.end(media.buffered.length - 1) });
    });
    media.addEventListener("seeking", () => isActive() && cancelJoin());
    media.addEventListener("seeked", () => isActive() && syncPositionState());
    media.addEventListener("ended", () => isActive() && onEnded());
    media.addEventListener("error", () => isActive() && media.getAttribute("src") && onError(media));
  }
  for (const a of audios) wire(a);
  for (const v of videos) wire(v);

  // A stream that stops arriving (the network gone, a server that stopped answering) doesn't always end in an
  // error: the player would wait forever, looking alive. No progress for a while is treated as one, so it's tried
  // again (from the phone itself when the server is out of reach).
  let checkedStall = 0;
  setInterval(() => {
    const media = activeMedia();
    const s = get();
    if (!media || s.remote || s.status !== "loading" || media.paused || !media.src) return;
    const stuck = Date.now() - lastProgress;
    if (link?.online && stuck >= STALL_CHECK_MS && checkedStall !== lastProgress) {
      const at = (checkedStall = lastProgress);
      void link.check().then((ok) => {
        if (ok || lastProgress !== at || activeMedia() !== media || get().status !== "loading") return;
        lastProgress = Date.now();
        onError(media);
      });
    }
    if (stuck < STALL_MS) return;
    lastProgress = Date.now();
    onError(media);
  }, 2000);

  /** `resume`: it played a moment ago (stopped by Android, not by the person), so it plays on once reloaded. */
  const reloadIfKindChanged = (resume = false) => {
    const s = get();
    const track = s.queue[s.index];
    if (!track) return;
    set({ videoNote: noteFor(track) });
    if (!loaded || loaded.id !== track.id) return;
    const wasPlaying = resume || s.status === "playing" || s.status === "loading";
    if (needsClipLookup(track, s.preferVideo)) return load(s.index, { startAt: s.position, autoplay: wasPlaying });
    const kind = kindFor(track);
    if (loaded.kind === kind && kind === "audio") return;
    // Only the quality changed: the video plays on until the new one takes over (no going back to SD meanwhile).
    if (loaded.kind === kind && kind === "video" && videoEl.getAttribute("src")) return changeQuality();
    if (loaded.kind === "video" && kind === "audio" && swapToAudio(s.index)) return;
    load(s.index, { startAt: s.position, autoplay: wasPlaying });
  };

  /**
   * Video to Audio on the track playing: the video's sound goes on while the audio gets ready in the waiting <audio>,
   * a little ahead of where the video is; when the video gets there the audio takes over, without a gap (as a quality
   * change does). With one player only (the phones' native ones), or if the audio doesn't come: loaded as before.
   */
  function swapToAudio(index: number): boolean {
    const track = get().queue[index];
    const standby = standbyAudio();
    const from = videoEl;
    const mine = loaded;
    if (!track || !standby || !mine || track.kind === "live" || !from.getAttribute("src")) return false;
    dropReady();
    cancelSwap();
    const file = unopened.has(track.id) ? null : localSource(track.id);
    let done = false;
    let target = 0;
    let tick: ReturnType<typeof setTimeout> | undefined;
    const finish = (took: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(giveUp);
      clearTimeout(tick);
      standby.removeEventListener("loadedmetadata", aim);
      standby.removeEventListener("seeked", onSeeked);
      standby.removeEventListener("error", onError);
      if (took) return;
      standby.removeAttribute("src");
      standby.load();
      if (loaded === mine) load(index, { startAt: from.currentTime, autoplay: !from.paused });
    };
    const giveUp = setTimeout(() => finish(false), 15_000);
    const onError = () => finish(false);
    // Timers run once a second with the window hidden: a shorter lead there.
    const aim = () => {
      target = from.currentTime + (from.paused ? 0 : document.hidden ? 0.4 : SWAP_LEAD_S);
      standby.currentTime = target;
    };
    const commit = () => {
      if (loaded !== mine) return finish(false);
      finish(true);
      const playing = !from.paused;
      audio = standby;
      if (playing) play(standby);
      // The same play from here: load() takes the <audio> as it is (as a gapless join does) and empties the <video>.
      load(index, { startAt: standby.currentTime, autoplay: playing, preloaded: file ? track.id : null });
      pendingSeek = 0;
    };
    function onSeeked() {
      if (loaded !== mine) return finish(false);
      clearTimeout(tick);
      if (from.paused) return commit();
      const wait = target - from.currentTime;
      // The video got past it meanwhile (a slow seek): aimed again.
      if (wait < -0.25) return aim();
      tick = setTimeout(commit, Math.max(0, wait * 1000));
    }
    standby.addEventListener("loadedmetadata", aim);
    standby.addEventListener("seeked", onSeeked);
    standby.addEventListener("error", onError);
    standby.muted = true;
    const source = file || streamSource(mediaIdFor(track, "audio"), "audio", heightOf(track, "audio"));
    Promise.resolve(source).then(
      (src) => {
        if (done || loaded !== mine) return finish(false);
        standby.src = src;
        standby.load();
      },
      () => finish(false),
    );
    return true;
  }
  carChanged = () => reloadIfKindChanged();
  sightChanged = () => {
    const resume = loaded?.kind === "video" && get().status === "paused" && Date.now() - videoStoppedAt < 3000;
    if (resume) stopWaitingForOthers();
    reloadIfKindChanged(resume);
    console.info(`[sight] now ${outOfSight ? "out of sight" : "on screen"}: resume=${resume} kind=${loaded?.kind ?? "none"} status=${get().status}`);
  };

  return {
    queue: saved.queue ?? [],
    original: saved.original ?? null,
    index: saved.index ?? 0,
    status: saved.queue?.length ? "paused" : "idle",
    remote: null,
    statusText: null,
    blocked: false,
    mediaKind: "audio",
    videoNote: null,
    videoAspect: 16 / 9,
    position: saved.position ?? 0,
    duration: saved.queue?.[saved.index ?? 0]?.duration ?? 0,
    buffered: 0,
    volume: saved.volume ?? 0.9,
    muted: saved.muted ?? false,
    shuffle: saved.shuffle ?? false,
    repeat: saved.repeat ?? "off",
    // Builds without video (Android) always play audio, whatever a backup or an old session says.
    preferVideo: capabilities.video && (saved.preferVideo ?? false),
    quality: toQuality(saved.quality),
    sleep: null,
    evenVolume: saved.evenVolume ?? true,
    // Stored as "gapless": the old "crossfade" (off by default) left it off on devices never switched on.
    crossfade: saved.gapless ?? true,
    videoQuality: SD,
    autoRadio: saved.autoRadio ?? true,

    playList: (tracks, start = 0) => {
      if (!tracks.length) return;
      const r = elsewhere();
      if (r) return r.playList(tracks, start);
      // Greyed rows (a download deleted with no connection to stream it, a file not here) don't go in the queue: it
      // starts at the chosen track, or the next one that plays.
      const usable = tracks.filter((t) => availableNow(t.id) === "ok");
      if (!usable.length) return toast(getT().downloads.notDownloaded, "error");
      const after = tracks.slice(start).find((t) => usable.includes(t));
      start = after ? usable.indexOf(after) : 0;
      tracks = usable;
      const first = tracks[start] ?? tracks[0];
      if (get().shuffle) {
        const rest = tracks.filter((_, i) => i !== start);
        set({ queue: [first, ...shuffled(rest)], original: tracks.slice() });
        load(0);
      } else {
        set({ queue: tracks.slice(), original: null });
        load(start);
      }
    },

    playFrom: (tracks, start) => {
      const p = get();
      const chosen = tracks[start];
      const queue = selectShownQueue(p);
      const index = selectShownIndex(p);
      if (chosen && tracks.length > 1 && queue.length) {
        const queued = new Set(queue.map((t) => t.id));
        if (tracks.every((t) => queued.has(t.id))) {
          const ahead = queue.findIndex((t, k) => k > index && t.id === chosen.id);
          if (ahead > index) return get().jumpTo(ahead);
        }
      }
      get().playList(tracks, start);
    },

    playTrack: (track) => {
      const r = elsewhere();
      if (r) return r.playTrack(track);
      const s = get();
      // Already in the queue: still to come, it plays from there (the tracks before it stay up next); played already
      // (or playing), back to it.
      const ahead = s.queue.findIndex((t, k) => k > s.index && t.id === track.id);
      if (ahead >= 0) return playQueued(ahead);
      const at = s.queue.findIndex((t) => t.id === track.id);
      if (at >= 0) return load(at);
      if (!s.queue.length) return get().playList([track]);
      const insert = s.index + 1;
      set({
        queue: [...s.queue.slice(0, insert), track, ...s.queue.slice(insert)],
        original: s.original ? [...s.original, track] : null,
      });
      load(insert);
    },

    playNext: (track) => {
      const tracks = Array.isArray(track) ? track : [track];
      if (!tracks.length) return;
      const t = getT();
      const said = () => toast(tracks.length === 1 ? t.player.playsNext(tracks[0].title) : t.selection.playNextDone(tracks.length));
      const r = elsewhere();
      if (r) {
        // Each goes right after the current one: the last first keeps them in order.
        for (const x of [...tracks].reverse()) r.playNext(x);
        return said();
      }
      const s = get();
      if (!s.queue.length) return get().playList(tracks);
      const insert = s.index + 1;
      const entries = tracks.map((x) => ({ ...x }));
      for (const e of entries) byYou.add(e);
      set({
        queue: [...s.queue.slice(0, insert), ...entries, ...s.queue.slice(insert)],
        original: s.original ? [...s.original, ...entries] : null,
      });
      said();
    },

    addToQueue: (track) => {
      const tracks = Array.isArray(track) ? track : [track];
      if (!tracks.length) return;
      const t = getT();
      const said = () => toast(tracks.length === 1 ? t.player.addedToQueue(tracks[0].title) : t.selection.queuedDone(tracks.length));
      const r = elsewhere();
      if (r) {
        for (const x of tracks) r.addToQueue(x);
        return said();
      }
      const s = get();
      if (!s.queue.length) return get().playList(tracks);
      // After what you queued before, ahead of the rest of the album or playlist and of what a radio added.
      const insert = afterYours(s.queue, s.index);
      const entries = tracks.map((x) => ({ ...x }));
      for (const e of entries) byYou.add(e);
      set({
        queue: [...s.queue.slice(0, insert), ...entries, ...s.queue.slice(insert)],
        original: s.original ? [...s.original, ...entries] : null,
      });
      warmUpcoming();
      said();
    },

    reorderUpcoming: (tracks) => {
      const r = elsewhere();
      if (r) return r.setUpcoming(tracks);
      const s = get();
      const next = s.queue[s.index + 1];
      set({ queue: [...s.queue.slice(0, s.index + 1), ...tracks] });
      if (tracks[0] !== next) warmUpcoming();
    },

    moveInQueue: (from, to) => {
      const r = elsewhere();
      if (r) return r.moveTo(from, to);
      const s = get();
      if (from <= s.index || from >= s.queue.length) return;
      const at = Math.min(Math.max(to, s.index + 1), s.queue.length - 1);
      if (at === from) return;
      const upcoming = s.queue.slice(s.index + 1);
      const [track] = upcoming.splice(from - s.index - 1, 1);
      upcoming.splice(at - s.index - 1, 0, track!);
      get().reorderUpcoming(upcoming);
    },

    removeAt: (i) => {
      const r = elsewhere();
      if (r) return r.removeAt(i);
      const s = get();
      if (i < 0 || i >= s.queue.length) return;
      const removed = s.queue[i];
      const queue = s.queue.filter((_, j) => j !== i);
      const original = s.original?.filter((t) => t !== removed) ?? null;
      if (i < s.index) return set({ queue, original, index: s.index - 1 });
      if (i > s.index) return set({ queue, original });
      // Removing the current track: move on to whatever takes its place.
      set({ queue, original });
      if (queue[i]) load(i, { autoplay: s.status === "playing" });
      else {
        activeMedia()?.pause();
        loaded = null;
        set({ index: Math.max(0, queue.length - 1), status: queue.length ? "paused" : "idle", position: 0 });
      }
    },

    jumpTo: (i) => {
      const r = elsewhere();
      if (r) return r.jumpTo(i);
      playQueued(i);
    },

    clearUpcoming: () => {
      const r = elsewhere();
      if (r) return r.clearUpcoming();
      const s = get();
      const keep = s.queue.slice(0, s.index + 1);
      set({ queue: keep, original: s.original ? keep.slice() : null });
    },

    playWithSimilar: async (track) => {
      get().playList([track], 0);
      try {
        const heard = new Set(useLibrary.getState().history.map((t) => t.id));
        const related = varied((await api.radio(track.id)).filter((t) => !sameSong(t, track)), heard);
        const r = elsewhere();
        // The other device gets the song first, then this (one connection, in order).
        if (r) return r.setUpcoming(related);
        const s = get();
        const current = s.queue[s.index];
        // Another song started meanwhile: it keeps its own queue.
        if (current?.id !== track.id || s.queue.length > 1) return;
        set({ queue: [current, ...(s.shuffle ? shuffled(related) : related)], original: s.shuffle ? [current, ...related] : null });
        warmUpcoming();
      } catch {
        // No radio (offline, YouTube refusing): the song plays on its own, the auto radio follows it at its end.
      }
    },

    startRadio: async (track) => {
      toast(getT().player.startingRadio(track.title));
      const r = elsewhere();
      if (r) return r.startRadio(track);
      try {
        const heard = new Set(useLibrary.getState().history.map((t) => t.id));
        const related = varied((await api.radio(track.id)).filter((t) => !sameSong(t, track)), heard);
        const s = get();
        const current = s.queue[s.index];
        // The radio playlist: the tracks as queued, in the radio's order (made here, by the device that plays the
        // radio, so it holds just what this queue holds; the other devices get it with the library).
        const seed = current?.id === track.id ? current : track;
        void useLibrary.getState().makeRadioPlaylist(seed, [seed, ...related]);
        // Radio from the track that is on: it keeps going, uninterrupted, and the radio follows it.
        if (current?.id === track.id && s.status !== "idle" && s.status !== "error") {
          set({
            queue: [current, ...(s.shuffle ? shuffled(related) : related)],
            original: s.shuffle ? [current, ...related] : null,
            index: 0,
          });
          warmUpcoming();
          return;
        }
        get().playList([track, ...related], 0);
      } catch (e) {
        toast((e as Error).message, "error");
      }
    },

    toggle: () => {
      stopWaitingForOthers();
      const r = elsewhere();
      if (r) return get().remote!.playing ? r.pause() : r.play();
      const s = get();
      const track = s.queue[s.index];
      if (!track) return;
      // The spinner is a stop button: a track stuck loading (YouTube holding it back) can be let go.
      if (s.status === "loading") return get().pause();
      const kind = kindFor(track);
      // Not the quality: SD plays while the chosen one downloads, and a video may only go up to a lower one. A quality
      // change takes over by itself (changeQuality); Play and Pause just play and pause.
      const stale = !loaded || loaded.id !== track.id || loaded.kind !== kind || needsClipLookup(track, s.preferVideo);
      if (stale || s.status === "error") {
        console.info(`[player] play loads again at=${s.position.toFixed(1)} stale=${stale} status=${s.status} loaded=${loaded?.kind ?? "none"} kind=${kind}`);
        return load(s.index, { startAt: s.position });
      }
      const media = mediaFor(kind);
      console.info(`[player] ${media.paused ? "play" : "pause"} at=${s.position.toFixed(1)} element=${media.currentTime.toFixed(1)} src=${!!media.getAttribute("src")}`);
      if (media.paused) play(media);
      else media.pause();
    },

    unblock: () => {
      set({ blocked: false });
      const s = get();
      const media = loaded ? mediaFor(loaded.kind) : null;
      if (media?.getAttribute("src")) play(media);
      else load(s.index, { startAt: s.position });
    },

    pause: () => {
      stopWaitingForOthers();
      if (get().blocked) set({ blocked: false });
      const s = get();
      if (s.status !== "playing" && s.status !== "loading") return;
      console.info(`[player] pause status=${s.status} at=${s.position.toFixed(1)} element=${audio.currentTime.toFixed(1)} loaded=${loaded?.kind ?? "none"}`);
      if (s.status === "loading") {
        // Whatever is on its way (a stream, a music video lookup, more radio) must not start playing when it arrives.
        const started = recordedToken === token;
        token++;
        // Buffering mid-track: already counted as a play, resuming mustn't count it again. Still starting: the next
        // Play loads the track again, from here.
        if (started) recordedToken = token;
        else {
          loaded = null;
          // Drop the request too, so the server stops waiting on YouTube for it.
          cancelSwap();
          ready = null;
          for (const media of [...audios, ...videos]) {
            media.removeAttribute("src");
            media.load();
          }
        }
      }
      audio.pause();
      videoEl.pause();
      set({ status: "paused", statusText: null });
      syncPlaybackState();
    },

    next: () => {
      const r = elsewhere();
      if (r) return r.next();
      const s = get();
      if (s.index < s.queue.length - 1) return skipTo(s.index + 1);
      if (s.repeat === "all" && s.queue.length) return skipTo(0);
      if (s.autoRadio) void continueWithRadio();
    },

    prev: () => {
      const r = elsewhere();
      if (r) return r.prev();
      const s = get();
      if (s.position > 3 || s.index === 0) return get().seek(0);
      skipTo(s.index - 1);
    },

    seek: (seconds) => {
      const r = elsewhere();
      if (r) {
        const remote = get().remote!;
        const at = Math.max(0, Math.min(seconds, remote.duration || seconds));
        set({ remote: { ...remote, position: at } });
        return r.seek(at);
      }
      const t = Math.max(0, Math.min(seconds, get().duration || seconds));
      set({ position: t });
      const media = activeMedia();
      const track = get().queue[get().index];
      if (!media || !track || loaded?.id !== track.id || media.readyState === 0) {
        pendingSeek = t;
        return;
      }
      media.currentTime = t;
    },

    setVolume: (v) => {
      const r = elsewhere();
      if (r) return r.setVolume(Math.max(0, Math.min(1, v)));
      const volume = Math.max(0, Math.min(1, v));
      const muted = volume === 0 ? true : false;
      audio.muted = videoEl.muted = muted;
      set({ volume, muted });
      applyVolume();
    },

    toggleMute: () => {
      const r = elsewhere();
      if (r) return r.toggleMute();
      const muted = !get().muted;
      audio.muted = videoEl.muted = muted;
      if (!muted && get().volume === 0) get().setVolume(0.6);
      else set({ muted });
    },

    toggleShuffle: () => {
      const r = elsewhere();
      if (r) return r.toggleShuffle();
      const s = get();
      const current = s.queue[s.index];
      // What you queued yourself stays next, in its order, shuffled or not.
      const yours = s.queue.slice(s.index + 1).filter((t) => byYou.has(t));
      const mine = new Set(yours);
      if (!s.shuffle) {
        const rest = s.queue.filter((t, i) => i !== s.index && !mine.has(t));
        set({
          shuffle: true,
          original: s.queue,
          queue: current ? [current, ...yours, ...shuffled(rest)] : [...yours, ...shuffled(rest)],
          index: 0,
        });
        return;
      }
      const present = new Set(s.queue);
      const base = (s.original ?? s.queue).filter((t) => present.has(t) && !mine.has(t));
      const extra = s.queue.filter((t) => !base.includes(t) && !mine.has(t));
      const queue = [...base, ...extra];
      const at = current ? queue.indexOf(current) : -1;
      queue.splice(at + 1, 0, ...yours);
      set({ shuffle: false, original: null, queue, index: Math.max(0, at) });
    },

    cycleRepeat: () => {
      const r = elsewhere();
      if (r) return r.cycleRepeat();
      const order: Repeat[] = ["off", "all", "one"];
      set({ repeat: order[(order.indexOf(get().repeat) + 1) % order.length] });
    },

    setPreferVideo: (on) => {
      const r = elsewhere();
      if (r) return r.setPreferVideo(on);
      if (on && !capabilities.video) return;
      set({ preferVideo: on });
      reloadIfKindChanged();
    },

    setQuality: (quality) => {
      const r = elsewhere();
      if (r) return r.setQuality(quality);
      set({ quality });
      reloadIfKindChanged();
    },

    setAutoRadio: (autoRadio) => {
      const r = elsewhere();
      if (r) return r.setAutoRadio(autoRadio);
      set({ autoRadio });
    },

    setCrossfade: (crossfade) => {
      set({ crossfade });
      if (!crossfade) dropReady();
    },

    setEvenVolume: (evenVolume) => {
      set({ evenVolume });
      const id = loaded?.media;
      if (evenVolume && id && loaded?.kind === "audio") learnGain(id);
      applyVolume();
    },

    setSleep: (minutes) => {
      clearTimeout(sleepTimer);
      if (minutes === null) return set({ sleep: null });
      if (minutes === "track") {
        set({ sleep: "track" });
        // Another device playing: its track's end isn't heard here, so it's the time left in it.
        const r = get().remote;
        if (r) sleepTimer = setTimeout(asleep, Math.max(0, (r.duration - r.position) * 1000));
        return;
      }
      const at = Date.now() + minutes * 60_000;
      set({ sleep: at });
      sleepTimer = setTimeout(asleep, minutes * 60_000);
    },

    takeOver: (queue, index, position, shuffle, repeat) => {
      if (!queue.length) return;
      const at = Math.min(Math.max(index, 0), queue.length - 1);
      // The order comes as the other device had it (shuffled or not); turning shuffle off here keeps it.
      set({ queue: queue.slice(), original: null, shuffle, repeat });
      load(at, { startAt: position });
    },
    adopt: (queue, index, position, shuffle, repeat) => {
      const s = get();
      if (!queue.length || s.status === "playing" || s.status === "loading") return;
      const at = Math.min(Math.max(index, 0), queue.length - 1);
      // Nothing loaded: Play loads the track from this place (toggle), as after a restart.
      for (const m of [audio, videoEl]) if (!m.paused) m.pause();
      loaded = null;
      set({ queue: queue.slice(), original: null, index: at, position, duration: queue[at]!.duration ?? 0, shuffle, repeat, status: "paused", statusText: null });
      persist();
    },
  };
});

// How tall the video shows on screen (the picture inside the element, which keeps its proportions), once a resize has
// settled: an animation passing through a big size doesn't count. Auto picks the quality from it (see fetchedFor).
if (typeof ResizeObserver !== "undefined") {
  let settle: ReturnType<typeof setTimeout> | undefined;
  new ResizeObserver(() => {
    clearTimeout(settle);
    settle = setTimeout(() => {
      const w = videoBox.clientWidth;
      const h = videoBox.clientHeight;
      const ratio = videoEl.videoWidth && videoEl.videoHeight ? videoEl.videoWidth / videoEl.videoHeight : 16 / 9;
      // The picture's shorter side: what YouTube's quality lines measure (a vertical 1080p clip is 1080 wide).
      const picture = w / h > ratio ? [h * ratio, h] : [w, w / ratio];
      onShown(Math.round(Math.min(picture[0], picture[1])));
    }, 800);
  }).observe(videoBox);
}

audio.volume = videoEl.volume = usePlayer.getState().volume;
audio.muted = videoEl.muted = usePlayer.getState().muted;
standbyVideo().muted = true;

export const selectCurrent = (s: PlayerState): Track | null => s.queue[s.index] ?? null;

// What the player shows: this device's playback, or the one of the device it controls (`remote`).
export const selectShown = (s: PlayerState): Track | null => (s.remote ? s.remote.track : selectCurrent(s));
/** Whether a row's track is the one shown playing: another device plays a file of your own as its server copy. */
export const isShownTrack = (s: PlayerState, track: Track): boolean => {
  const shown = selectShown(s);
  if (!shown) return false;
  if (shown.id === track.id) return true;
  return !!s.remote && isPersonal(track.id) && isServerFile(shown.id) && serverCopyOf(track)?.id === shown.id;
};
export const selectShownStatus = (s: PlayerState): Status => (s.remote ? (s.remote.playing ? "playing" : "paused") : s.status);
export const selectShownPosition = (s: PlayerState) => (s.remote ? s.remote.position : s.position);
export const selectShownDuration = (s: PlayerState) => (s.remote ? s.remote.duration : s.duration);
export const selectHasShown = (s: PlayerState) => (s.remote ? !!s.remote.track : s.queue.length > 0);
export const selectShownQueue = (s: PlayerState) => (s.remote ? s.remote.queue : s.queue);
export const selectShownIndex = (s: PlayerState) => (s.remote ? s.remote.index : s.index);

/** Whether the track can be shown as video (art tracks are audio with a still image). */

// Persistence: resume the same queue and position after a reload.

function persist() {
  const s = usePlayer.getState();
  const queue = s.queue.slice(0, 500);
  const data: Saved = {
    queue,
    byYou: queue.flatMap((t, i) => (byYou.has(t) ? [i] : [])),
    original: s.original?.slice(0, 500) ?? null,
    index: s.index,
    position: s.position,
    volume: s.volume,
    muted: s.muted,
    shuffle: s.shuffle,
    repeat: s.repeat,
    preferVideo: s.preferVideo,
    quality: s.quality,
    autoRadio: s.autoRadio,
    evenVolume: s.evenVolume,
    gapless: s.crossfade,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    /* storage full or blocked */
  }
}
setInterval(persist, 4000);
addEventListener("pagehide", persist);
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && persist());

// Media Session: lock-screen, headset and notification controls.

/** The phone's notification and lock screen: the track shown (the other device's while this one controls it). */
function systemTrack(track: Track) {
  systemMedia?.setTrack({
    title: track.title,
    artist: track.artist,
    album: track.album ?? "",
    artwork: track.art || track.thumb,
    duration: track.duration || undefined,
  });
}

function setMetadata(track: Track) {
  if (!usePlayer.getState().remote) systemTrack(track);
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title,
    artist: track.artist,
    album: track.album ?? "",
    artwork:
      track.kind === "video"
        ? [
            { src: track.art, sizes: "1280x720", type: "image/jpeg" },
            { src: track.thumb, sizes: "320x180", type: "image/jpeg" },
          ]
        : [{ src: track.art, sizes: "544x544", type: "image/jpeg" }],
  });
}

/** The phone's notification and lock screen. A track that is loading is about to play, so it counts as playing:
 *  reporting a pause between tracks would let Android stop the app in the background. */
function syncSystemMedia() {
  if (!systemMedia) return;
  const s = usePlayer.getState();
  if (s.remote) return systemMedia.setState({ playing: s.remote.playing, position: s.remote.position, duration: s.remote.duration });
  const { status, position, duration } = s;
  systemMedia.setState({ playing: status === "playing" || status === "loading", position, duration });
}

function syncPlaybackState() {
  syncSystemMedia();
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.playbackState = usePlayer.getState().status === "playing" ? "playing" : "paused";
  syncPositionState();
}

function syncPositionState() {
  syncSystemMedia();
  const { duration, position } = usePlayer.getState();
  if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
  if (!Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({ duration, position: Math.min(position, duration), playbackRate: 1 });
  } catch {
    /* some browsers reject transient states */
  }
}

// The car connecting: the video playing goes on as audio, from where it was. Leaving it: no reload (the phone may be in
// a pocket), the next track is a video again.
systemMedia?.onCarConnection?.((on) => {
  if (on === inCar) return;
  inCar = on;
  if (on) carChanged();
});

// Android: out of sight is the app stopped (MainActivity says so) while not in the video window, where the video plays
// on. Decided at once: closing the window, the app stops while still in it, then leaves it.
if (systemMedia?.setVideo) {
  let inPip = false;
  let visible = true;
  const check = (why: string) => {
    const now = !visible && !inPip;
    console.info(`[sight] ${why} visible=${visible} pip=${inPip} outOfSight=${now} kind=${loaded?.kind ?? "none"} status=${usePlayer.getState().status}`);
    if (now === outOfSight) return;
    outOfSight = now;
    sightChanged();
  };
  window.addEventListener("musikavaSight", (e) => {
    visible = !!(e as Event & { visible?: boolean }).visible;
    check("sight");
  });
  window.addEventListener("musikavaPip", (e) => {
    inPip = !!(e as Event & { on?: boolean }).on;
    check("pip");
  });
}

if (systemMedia) {
  const p = () => usePlayer.getState();
  // The notification, the lock screen and headphone or car buttons show and drive the device that plays: this one,
  // or the one it controls (Spotify Connect's way). Without that, they showed this phone's stopped player, unusable.
  systemMedia.onAction((action, position) => {
    console.info(`[media] ${action} hidden=${document.hidden} remote=${!!p().remote} status=${p().status}`);
    if (action === "otherAudioEnded") {
      // The app that took the sound is quiet again: the music goes on, unless the person did something since.
      const at = interruptedAt;
      stopWaitingForOthers();
      if (at && Date.now() - at < INTERRUPTION_MAX_MS && p().status === "paused") locally(() => p().toggle());
      return;
    }
    // A button pressed (even Pause while already paused) is the person's choice: no going on by itself after.
    stopWaitingForOthers();
    const status = selectShownStatus(p());
    if (action === "play" && status !== "playing") p().toggle();
    else if (action === "pause" && status === "playing") p().toggle();
    else if (action === "next") p().next();
    else if (action === "previous") p().prev();
    else if (action === "seek" && position != null) p().seek(position);
  });
  // Controlling another device, or no longer: the lock screen follows its track, its play/pause and where it is.
  usePlayer.subscribe((s, prev) => {
    if (!s.remote && !prev.remote) return;
    const shown = selectShown(s);
    if (!!s.remote !== !!prev.remote || shown?.id !== selectShown(prev)?.id) {
      if (shown) systemTrack(shown);
    }
    syncSystemMedia();
  });
}

if ("mediaSession" in navigator) {
  const ms = navigator.mediaSession;
  const p = () => usePlayer.getState();
  const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
    ["play", () => p().status !== "playing" && p().toggle()],
    ["pause", () => p().status === "playing" && p().toggle()],
    ["previoustrack", () => p().prev()],
    ["nexttrack", () => p().next()],
    ["seekto", (d) => d.seekTime != null && p().seek(d.seekTime)],
    ["seekbackward", (d) => p().seek(p().position - (d.seekOffset ?? 10))],
    ["seekforward", (d) => p().seek(p().position + (d.seekOffset ?? 10))],
  ];
  for (const [action, handler] of handlers) {
    try {
      // Media keys and the browser's controls show this device's player: they drive it, not a device it controls.
      ms.setActionHandler(action, (d) => locally(() => handler(d)));
    } catch {
      /* action not supported */
    }
  }
  const restored = selectCurrent(usePlayer.getState());
  if (restored) setMetadata(restored);
}

// A file's info edited (Offline > Edit info) while it's in the queue: its rows, the player and the lock screen show
// the new title, artist, album and cover at once, not from the next track on.
{
  const SHOWN = ["title", "artist", "album", "thumb", "art"] as const;
  const fresh = (t: Track): Track => {
    let now: Track | null = null;
    if (isServerFile(t.id)) {
      const f = serverFileOf(t.id);
      now = f ? serverTrack(f) : null;
    } else if (isPersonal(t.id)) {
      const f = useDownloads.getState().personal.find((x) => PERSONAL + x.uri === t.id);
      now = f ? personalTrack(f) : null;
    }
    if (!now || SHOWN.every((k) => (now[k] ?? "") === (t[k] ?? ""))) return t;
    return { ...t, title: now.title, artist: now.artist, album: now.album, thumb: now.thumb, art: now.art };
  };
  const refresh = () => {
    const s = usePlayer.getState();
    if (!s.queue.some((t) => isFile(t.id))) return;
    let changed = false;
    const fix = (list: Track[]) =>
      list.map((t) => {
        const n = fresh(t);
        if (n !== t) changed = true;
        return n;
      });
    const queue = fix(s.queue);
    const original = s.original ? fix(s.original) : null;
    if (!changed) return;
    usePlayer.setState({ queue, original });
    const current = queue[s.index];
    if (current && current !== s.queue[s.index]) setMetadata(current);
  };
  useServerFiles.subscribe(refresh);
  useFileMeta.subscribe(refresh);
  useDownloads.subscribe((s, prev) => s.personal !== prev.personal && refresh());
}

// The window's title: the track playing or paused, "Title · Artist" (the taskbar's preview on Windows, the browser's tab,
// the installed app's window); "Musikava" with nothing to play. The track shown: this device's or the one it controls.
if (typeof document !== "undefined") {
  let lastTitle = "";
  const syncTitle = () => {
    const track = selectShown(usePlayer.getState());
    const title = track ? [track.title, track.artist].filter(Boolean).join(" · ") : APP_NAME;
    if (title === lastTitle) return;
    lastTitle = title;
    document.title = title;
  };
  usePlayer.subscribe(syncTitle);
  syncTitle();
}

if (desktop?.platform === "win32" && desktop.updateMediaControls) {
  let lastState = "";
  const syncThumbar = () => {
    const player = usePlayer.getState();
    // What plays: this computer's, or the device it controls (Devices).
    const track = selectShown(player);
    const status = selectShownStatus(player);
    const favorite = !!track && useLibrary.getState().isFavorite(track);
    const playing = status === "playing" || status === "loading";
    const t = getT();
    const state = {
      hasTrack: !!track,
      playing,
      favorite,
      labels: {
        favorite: favorite ? t.common.removeFromFavorites : t.common.addToFavorites,
        previous: t.player.previous,
        play: playing ? t.common.pause : t.common.play,
        next: t.player.next,
      },
    };
    const serialized = JSON.stringify(state);
    if (serialized !== lastState) {
      lastState = serialized;
      desktop?.updateMediaControls?.(state);
    }
  };
  usePlayer.subscribe(syncThumbar);
  useLibrary.subscribe(syncThumbar);
  desktop.onMediaAction?.((action) => {
    const player = usePlayer.getState();
    const track = selectShown(player);
    if (action === "favorite" && track) void useLibrary.getState().toggleFavorite(track);
    else if (action === "toggle") player.toggle();
    else if (action === "next") player.next();
    else if (action === "previous") player.prev();
  });
  syncThumbar();
}

/** The player's status line in the current language, or null when there is nothing to say. */
export function useStatusText(): string | null {
  // This device's loading notes and errors don't describe the device it controls.
  const note = usePlayer((s) => (s.remote ? null : s.statusText));
  const t = useT();
  if (note === null) return null;
  return typeof note === "string" ? t.player.status[note] : note.error;
}
