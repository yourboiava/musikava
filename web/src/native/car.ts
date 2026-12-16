import { getT } from "../i18n";
import { api } from "../lib/api";
import type { LyricLine } from "../lib/apiTypes";
import { useCarLyrics } from "../lib/carLyrics";
import type { Track } from "../lib/types";
import { locally, selectCurrent, usePlayer } from "../player/player";
import { isPersonal } from "../stores/downloads";
import { useLibrary } from "../stores/library";
import { useRecent } from "../stores/recent";
import { carBridge, carLog, type CarItem } from "./media";

// Android Auto (PlaybackService.java browses through here) and CarPlay (MusikavaCarPlay.swift): the car's screen lists
// what you played lately, your favorites, playlists and albums, and the queue, and plays what is picked; voice
// searches (Google Assistant, Siri) play the first results. Opening Musikava in the car resumes the last track. The car
// is this phone: what it starts plays here, even while the phone controls another device.

/** Tracks shown in the car, by list, to play the one picked (and the rest after it). */
const lists = new Map<string, Track[]>();
/** At most this many tracks per list in the car (Android Auto shows only so many anyway). */
const MAX = 200;

const tracksOf = (prefix: string, tracks: Track[]): CarItem[] => {
  lists.set(prefix, tracks.slice(0, MAX));
  return tracks.slice(0, MAX).map((t, i) => ({ id: `${prefix}:${i}`, title: t.title, subtitle: t.artist, art: t.thumb }));
};

/** The list behind a folder id (fetched for albums, playlists from YouTube and artists). */
async function tracksFor(folder: string): Promise<Track[] | null> {
  const [kind, id] = [folder.slice(0, folder.indexOf(":")), folder.slice(folder.indexOf(":") + 1)];
  switch (kind) {
    case "p":
      return useLibrary.getState().playlists.find((p) => p.id === id)?.tracks ?? [];
    case "a":
      return (await api.album(id)).tracks;
    case "y":
      return (await api.ytPlaylist(id)).tracks;
    case "ar":
      return (await api.artist(id)).tracks;
    default:
      return null;
  }
}

/** The library, once loaded (the app may just have been opened by the car): at most a few seconds' wait. */
async function libraryLoaded() {
  if (useLibrary.getState().status === "ready") return;
  await new Promise<void>((done) => {
    const timer = setTimeout(finish, 6000);
    const off = useLibrary.subscribe((s) => (s.status === "ready" || s.status === "error") && finish());
    function finish() {
      clearTimeout(timer);
      off();
      done();
    }
  });
}

async function browse(parent: string): Promise<CarItem[]> {
  const t = getT().car;
  if (parent === "root") {
    // Android Auto shows four of these, as tabs.
    return [
      { id: "history", title: t.recentlyPlayed, browsable: true },
      { id: "favorites", title: t.favorites, browsable: true },
      { id: "playlists", title: t.playlists, browsable: true },
      { id: "queue", title: t.queue, browsable: true },
    ];
  }
  if (parent !== "queue" && !parent.startsWith("search:")) await libraryLoaded();
  const lib = useLibrary.getState();
  if (parent === "history") return tracksOf("h", lib.history);
  if (parent === "queue") {
    const { queue, index } = usePlayer.getState();
    // From the current track on (the queue's start is history).
    const from = Math.max(0, index);
    lists.set("q", queue);
    return queue.slice(from, from + MAX).map((tr, i) => ({ id: `q:${from + i}`, title: tr.title, subtitle: tr.artist, art: tr.thumb }));
  }
  if (parent === "favorites") return tracksOf("f", lib.favorites);
  if (parent === "playlists") {
    return [
      // A playlist of yours: its first track's cover.
      ...lib.playlists.map((p) => ({ id: `p:${p.id}`, title: p.name, subtitle: t.songs(p.tracks.length), browsable: true, art: p.tracks[0]?.thumb })),
      ...lib.albums.map((a) => ({ id: `a:${a.id}`, title: a.title, subtitle: a.artist, browsable: true, art: a.thumb || a.art })),
      ...lib.ytPlaylists.map((p) => ({ id: `y:${p.id}`, title: p.title, subtitle: p.author, browsable: true, art: p.thumb || p.art })),
    ];
  }
  if (parent === "recent") {
    const items = useRecent.getState().items;
    const tracks = items.flatMap((r) => (r.kind === "track" ? [r.track] : []));
    lists.set("rt", tracks);
    let n = 0;
    return items.flatMap((r): CarItem[] => {
      switch (r.kind) {
        case "track":
          return [{ id: `rt:${n++}`, title: r.track.title, subtitle: r.track.artist, art: r.track.thumb }];
        case "album":
          return [{ id: `a:${r.id}`, title: r.title, subtitle: r.artist, browsable: true, art: r.thumb }];
        case "playlist":
          return [{ id: `y:${r.id}`, title: r.title, subtitle: r.author, browsable: true, art: r.thumb }];
        case "artist":
          return [{ id: `ar:${r.id}`, title: r.name, browsable: true, art: r.thumb }];
        default:
          return [];
      }
    });
  }
  if (parent.startsWith("search:")) {
    const results = await api.search(parent.slice("search:".length), "song");
    return tracksOf("s", results);
  }
  const tracks = await tracksFor(parent);
  return tracks ? tracksOf(parent, tracks) : [];
}

/** A track picked in the car: "<list>:<position>". */
async function play(id: string) {
  const at = id.lastIndexOf(":");
  const list = id.slice(0, at);
  const index = Number(id.slice(at + 1));
  if (!Number.isInteger(index)) return;
  if (list === "q") return locally(() => usePlayer.getState().jumpTo(index));
  const tracks = lists.get(list) ?? (await tracksFor(list));
  // A track of the list playing (the radio playlist, the album in the queue): from the queue, keeping the others.
  if (tracks?.length) locally(() => usePlayer.getState().playFrom(tracks, Math.min(index, tracks.length - 1)));
}

/** Musikava opened in the car: the last track goes on (or, with none, the last played), unless something plays. */
async function resume() {
  const p = usePlayer.getState();
  if (p.status === "playing" || p.status === "loading") return;
  if (selectCurrent(p)) return locally(() => usePlayer.getState().toggle());
  await libraryLoaded();
  const history = useLibrary.getState().history;
  if (history.length) locally(() => usePlayer.getState().playList(history.slice(0, MAX), 0));
}

/** "Hey Google, play ... on Musikava": the first results; nothing said, the music goes on. */
async function search(query: string) {
  const q = query.trim();
  if (!q) {
    return locally(() => usePlayer.getState().status !== "playing" && usePlayer.getState().toggle());
  }
  const results = await api.search(q, "song");
  if (results.length) locally(() => usePlayer.getState().playList(results.slice(0, MAX), 0));
}

// The car's own buttons, next to play, pause and skip (PlaybackService.playbackState, CarPlay's Now Playing):
// favorite, a radio from the track playing, the lyrics under the title, shuffle and repeat. What they show comes from here; pressing one
// comes back as an "action". Like everything the car does, they drive this phone's own player.

type Buttons = { favorite: boolean | null; shuffle: boolean; repeat: "off" | "all" | "one"; lyrics: boolean };
let shown: Buttons | null = null;

/** Tells the car how its buttons look now: only what changed since the last time. */
function syncButtons() {
  const p = usePlayer.getState();
  const track = selectCurrent(p);
  const now: Buttons = {
    // A file of your own isn't YouTube's: no heart for it.
    favorite: !track || isPersonal(track.id) ? null : useLibrary.getState().favorites.some((f) => f.id === track.id),
    shuffle: p.shuffle,
    repeat: p.repeat,
    lyrics: useCarLyrics.getState().on,
  };
  if (shown && shown.favorite === now.favorite && shown.shuffle === now.shuffle && shown.repeat === now.repeat && shown.lyrics === now.lyrics) {
    return;
  }
  shown = now;
  carBridge?.update(now);
}

/**
 * A radio from the track playing, from the car: nobody can answer a question on the phone while driving, so a
 * changed radio playlist isn't asked about. The tracks ticked in it are saved as a playlist first (the dialog's
 * "Save"), then the new radio takes its place.
 */
async function carRadio() {
  const track = selectCurrent(usePlayer.getState());
  if (!track || isPersonal(track.id)) return;
  const lib = useLibrary.getState();
  const radio = lib.playlists.find((x) => x.radio);
  if (radio?.radio?.edited && radio.tracks.some((x) => radio.radio?.kept.includes(x.id))) {
    await lib.saveRadioPlaylist(radio.id).catch(() => false);
  }
  locally(() => usePlayer.getState().startRadio(track));
}

function carFavorite() {
  const track = selectCurrent(usePlayer.getState());
  if (track && !isPersonal(track.id)) void useLibrary.getState().toggleFavorite(track);
}

// The synced lyrics in the car: the line being sung goes under the title (in place of the artist), from the same
// lyrics the app shows. Only while chosen, only synced lyrics; between lines and without any, the artist.

let lines: LyricLine[] = [];
let lyricsOf: string | null = null;
let lyricsWork: AbortController | null = null;
let sentLine = "";
let ticker: ReturnType<typeof setInterval> | undefined;

function sendLine(text: string) {
  if (text === sentLine) return;
  sentLine = text;
  carBridge?.update({ line: text });
}

/** The line at `position`: a moment early, as lyric files time the voice and not the beat (as in the app). */
function lineAt(position: number): string {
  const at = position + 0.2;
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid]!.time <= at) {
      found = mid;
      low = mid + 1;
    } else high = mid - 1;
  }
  return found >= 0 ? lines[found]!.text.trim() : "";
}

function tick() {
  if (!lines.length) return;
  sendLine(lineAt(usePlayer.getState().position));
}

/** The lyrics of the track playing, when they're to be shown in the car. */
function loadLyrics() {
  const track = selectCurrent(usePlayer.getState());
  const on = useCarLyrics.getState().on;
  const want = on && track && !isPersonal(track.id) ? track.id : null;
  if (want === lyricsOf) return;
  lyricsOf = want;
  lyricsWork?.abort();
  lines = [];
  sendLine("");
  clearInterval(ticker);
  ticker = undefined;
  if (!want || !track) return;
  const work = new AbortController();
  lyricsWork = work;
  api
    .lyrics(track, work.signal)
    .then((found) => {
      if (work.signal.aborted || !found?.synced || found.lines.length < 2) return;
      lines = found.lines;
      ticker = setInterval(tick, 400);
      tick();
    })
    .catch(() => {});
}

/**
 * What the page did with what the car asked, in the car's log (Settings > Android Auto > Send): the track starting
 * and how long it took, or why it didn't, and whether the app was on screen. What to look at when the car stays silent.
 */
function follow(what: string) {
  const at = Date.now();
  const seen = () => document.visibilityState;
  const title = () => selectCurrent(usePlayer.getState())?.title ?? "?";
  if (usePlayer.getState().status === "playing") return carLog(`${what}: "${title()}" already playing (${seen()})`);
  carLog(`${what} (${seen()})`);
  let done = false;
  let off = () => {};
  const finish = (line: string) => {
    if (done) return;
    done = true;
    off();
    clearTimeout(timer);
    carLog(line);
  };
  const timer = setTimeout(() => {
    const s = usePlayer.getState();
    const note = s.statusText && typeof s.statusText === "object" ? `, ${s.statusText.error}` : s.statusText ? `, ${s.statusText}` : "";
    finish(`not playing after 30 s: ${s.status}${note}, "${title()}" (${seen()})`);
  }, 30_000);
  off = usePlayer.subscribe((s) => {
    if (s.status === "playing") finish(`playing "${title()}" after ${((Date.now() - at) / 1000).toFixed(1)} s (${seen()})`);
    else if (s.status === "error")
      finish(`could not play "${title()}": ${s.statusText && typeof s.statusText === "object" ? s.statusText.error : "error"} (${seen()})`);
    else if (s.blocked) finish(`"${title()}" held back: the app wants a tap (${seen()})`);
  });
}

let started = false;

/** Answers the car (it asks only while connected: Android Auto, CarPlay). */
export function startCar() {
  const bridge = carBridge;
  if (started || !bridge) return;
  started = true;
  // The buttons and the lyrics follow the track, shuffle, repeat, your favorites and the lyrics' switch.
  syncButtons();
  loadLyrics();
  usePlayer.subscribe((s, prev) => {
    if (s.queue[s.index] !== prev.queue[prev.index] || s.shuffle !== prev.shuffle || s.repeat !== prev.repeat) {
      syncButtons();
      loadLyrics();
    }
  });
  useLibrary.subscribe((s, prev) => s.favorites !== prev.favorites && syncButtons());
  useCarLyrics.subscribe(() => {
    syncButtons();
    loadLyrics();
  });
  bridge.onBrowse((parent, answer) => {
    void browse(parent)
      .catch(() => [] as CarItem[])
      .then(answer);
  });
  // Also the requests made before the page started (the car opened the app).
  bridge.onAction((action, value) => {
    if (action === "open") {
      follow("car: open, the last track goes on");
      void resume().catch(() => {});
    } else if (action === "playItem" && value) {
      follow(`car: play ${value}`);
      void play(value).catch((e: unknown) => carLog(`car: play ${value} failed: ${String(e)}`));
    } else if (action === "search") {
      follow("car: voice search");
      void search(value ?? "").catch(() => {});
    }
    else if (action === "favorite") carFavorite();
    else if (action === "radio") void carRadio().catch(() => {});
    else if (action === "lyrics") useCarLyrics.getState().set(!useCarLyrics.getState().on);
    else if (action === "shuffle") locally(() => usePlayer.getState().toggleShuffle());
    else if (action === "repeat") locally(() => usePlayer.getState().cycleRepeat());
  });
  bridge.ready();
}
