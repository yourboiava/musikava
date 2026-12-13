import { useEffect, useState } from "react";
import { create } from "zustand";
import { getT } from "../i18n";
import { selectShownIndex, selectShownQueue, usePlayer } from "../player/player";
import { useLibrary } from "../stores/library";
import { toast } from "../stores/ui";
import { api } from "./api";
import { ApiError } from "./apiTypes";
import { towards } from "./genreKey";
import type { GenreTag, RadioMode, Track } from "./types";

// Genres from Last.fm, when the server has a key: in the statistics, the genre pages and the radio between genres.

/** Bumped when the key changes in Settings, so everyone asks again. */
/**
 * Last.fm's state: on or off, and whether the key is the one set in Settings. "On" is kept for the session; "off" or
 * no answer (the server not reached yet, a phone starting up) is asked again, at most every half a minute, when
 * something that needs it shows: one bad moment doesn't hide the genres until the app restarts.
 */
const useLastfmState = create<{ enabled: boolean; own: boolean; lastfm: boolean; known: boolean; at: number; asking: boolean }>(() => ({
  enabled: false,
  own: false,
  lastfm: false,
  known: false,
  at: 0,
  asking: false,
}));
const ASK_AGAIN_MS = 30_000;

function askLastfm(force = false) {
  const s = useLastfmState.getState();
  if (s.asking || (!force && s.at && (s.enabled || Date.now() - s.at < ASK_AGAIN_MS))) return;
  useLastfmState.setState({ asking: true });
  api
    .lastfm()
    .then((r) => useLastfmState.setState({ enabled: r.enabled, own: !!r.own, lastfm: !!r.lastfm, known: true, at: Date.now(), asking: false }))
    .catch(() => useLastfmState.setState({ at: Date.now(), asking: false }));
}

/** The key changed in Settings: asked again at once. */
export const lastfmChanged = () => askLastfm(true);

export function useLastfmStatus() {
  useEffect(() => askLastfm(), []);
  return useLastfmState();
}

/** Whether genres are on (always with MusicBrainz and ListenBrainz; an older server only with a Last.fm key). */
export function useLastfm(): boolean {
  useEffect(() => askLastfm(), []);
  return useLastfmState((s) => s.enabled);
}

/** "progressive metal" -> "Progressive Metal". */
export const genreLabel = (key: string) => key.replace(/(^|\s)(\p{L})/gu, (_, s: string, c: string) => s + c.toUpperCase());

export interface GenreShare {
  name: string;
  /** Share of the plays whose artist has genres, 0-1. */
  share: number;
  plays: number;
  /** The artists that weigh most in it. */
  artists: string[];
}

/** How many of an artist's genres share its plays (by Last.fm's weight). */
const TAGS_PER_ARTIST = 3;

/** The plays of each artist, shared among their genres, added up. */
export function genreShares(artists: { name: string; count: number }[], tags: Record<string, GenreTag[]>): GenreShare[] {
  const by = new Map<string, { plays: number; artists: Map<string, number> }>();
  let total = 0;
  for (const a of artists) {
    const own = (tags[a.name] ?? []).slice(0, TAGS_PER_ARTIST);
    const sum = own.reduce((n, t) => n + t.weight, 0);
    if (!sum) continue;
    total += a.count;
    for (const t of own) {
      const part = (a.count * t.weight) / sum;
      const g = by.get(t.name) ?? { plays: 0, artists: new Map() };
      g.plays += part;
      g.artists.set(a.name, (g.artists.get(a.name) ?? 0) + part);
      by.set(t.name, g);
    }
  }
  return [...by.entries()]
    .map(([name, g]) => ({
      name,
      plays: g.plays,
      share: total ? g.plays / total : 0,
      artists: [...g.artists.entries()].sort((x, y) => y[1] - x[1]).map(([n]) => n),
    }))
    .sort((x, y) => y.plays - x.plays);
}

const GENRES_AGAIN_MS = 2000;

/**
 * The genres of these artists, as they arrive: the server answers what it knows at once and looks the others up in
 * the background, so it's asked again every 2 seconds while some are pending (a failed lookup stops being pending).
 */
export function useArtistGenres(names: string[], enabled: boolean) {
  const key = names.join("\n");
  // `why`: Last.fm's refusal, in words (since December 2026 it wants the key's account on Last.fm Pro).
  const [state, setState] = useState<{ tags: Record<string, GenreTag[]>; pending: number; failed: boolean; why?: string }>({
    tags: {},
    pending: names.length,
    failed: false,
  });
  useEffect(() => {
    if (!enabled || !names.length) return;
    let stop = false;
    let tags: Record<string, GenreTag[]> = {};
    (async () => {
      let ask = names;
      // At most about 10 minutes: 100 new artists from MusicBrainz take a few.
      for (let round = 0; round < 300 && ask.length && !stop; round++) {
        if (round) await new Promise((r) => setTimeout(r, GENRES_AGAIN_MS));
        if (stop) return;
        try {
          const r = await api.genresOfArtists(ask);
          tags = { ...tags, ...r.tags };
          if (stop) return;
          setState({ tags, pending: r.pending.length, failed: false });
          ask = r.pending;
        } catch (e) {
          const why = e instanceof ApiError && e.status === 402 ? e.message : undefined;
          if (!stop) setState((s) => ({ ...s, failed: true, why }));
          return;
        }
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return state;
}

// ---- Radio between genres ---------------------------------------------------------------------------------------

/**
 * The dialog that asks for a genre to go to. `play`: a new radio, from a genre or from a track (its artist's main
 * genre). `queue`: what's up next in the queue, steered. `playlist`: the radio playlist regenerated towards it.
 */
export type GenreAskPurpose = "play" | "queue" | "playlist";

export const useGenreRadioAsk = create<{
  open: boolean;
  from: string | null;
  seed: Track | null;
  purpose: GenreAskPurpose;
  playlistId: string | null;
}>(() => ({ open: false, from: null, seed: null, purpose: "play", playlistId: null }));

export const askGenreRadio = (from: string | null, seed: Track | null = null) =>
  useGenreRadioAsk.setState({ open: true, from, seed, purpose: "play", playlistId: null });

/** Steering the queue (this device's, or the one of the device it controls): from the genre of the track playing. */
export const askSteerQueue = () => {
  const p = usePlayer.getState();
  useGenreRadioAsk.setState({ open: true, from: null, seed: selectShownQueue(p)[selectShownIndex(p)] ?? null, purpose: "queue", playlistId: null });
};

/** Regenerating the radio playlist towards a genre: from the genre of the track it started from. */
export const askSteerPlaylist = (playlistId: string, seed: Track | null) =>
  useGenreRadioAsk.setState({ open: true, from: null, seed, purpose: "playlist", playlistId });

/** [a1, a2, a3], [b1] -> [a1, b1, a2, a3]. */
function alternate<T>(a: T[], b: T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i]!);
    if (i < b.length) out.push(b[i]!);
  }
  return out;
}

/**
 * What's up next in the queue, steered towards `to` (the track playing goes on). `fade`: replaced by songs moving
 * over from the genre playing now to `to`. `mix`: songs of `to` (by artists of both first) mixed in, one every other,
 * with what was there. Not while controlling another device.
 */
export async function steerQueue(from: string | null, to: string, mode: RadioMode): Promise<boolean> {
  const t = getT().genres;
  // This device's queue, or the one of the device it controls: the new up next goes there (setUpcoming).
  const shown = () => {
    const s = usePlayer.getState();
    return { queue: selectShownQueue(s), index: selectShownIndex(s), set: s.reorderUpcoming };
  };
  const current = shown().queue[shown().index];
  const start = from ?? (current ? await genreOfTrack(current).catch(() => null) : null);
  toast(mode === "fade" ? t.steeringFade(genreLabel(to)) : t.steeringMix(genreLabel(to)));
  try {
    const r = await api.genreRadio(...towards(start, to, mode));
    const st = shown();
    const played = new Set(st.queue.slice(0, st.index + 1).map((x) => x.id));
    const fresh = r.tracks.filter((x) => !played.has(x.id));
    if (!fresh.length) {
      toast(t.radioEmpty, "error");
      return false;
    }
    const ids = new Set(fresh.map((x) => x.id));
    const upcoming = st.queue.slice(st.index + 1).filter((x) => !ids.has(x.id));
    const next = mode === "fade" ? fresh : alternate(upcoming, fresh);
    st.set(next);
    // The queue is a radio now: its radio playlist holds it, from the track playing (see replacingRadio).
    const now = st.queue[st.index];
    const held = now ? [now, ...next.filter((x) => x.id !== now.id)] : next;
    void useLibrary.getState().makeRadioPlaylist(held[0]!, held, t.steerPlaylistName(held[0]!.title, genreLabel(to)));
    toast(mode === "fade" ? t.steeredFade(genreLabel(to), fresh.length) : t.steeredMix(genreLabel(to), fresh.length));
    return true;
  } catch (e) {
    toast((e as Error).message, "error");
    return false;
  }
}

/** The main genre of a track's artist, or null when Last.fm has none. */
export async function genreOfTrack(track: Track): Promise<string | null> {
  const artist = track.artist.split(/,| & /)[0]!.trim();
  const r = await api.genresOfArtists([artist]);
  return r.tags[artist]?.[0]?.name ?? null;
}

/** Plays a radio in `from`, or moving from `from` to `to`; a track to start from goes first. */
export async function startGenreRadio(from: string, to: string | null, seed: Track | null = null): Promise<boolean> {
  const t = getT().genres;
  toast(to ? t.radioMaking(genreLabel(from), genreLabel(to)) : t.radioMakingOne(genreLabel(from)));
  try {
    const r = await api.genreRadio(from, to);
    const tracks = seed ? [seed, ...r.tracks.filter((x) => x.id !== seed.id)] : r.tracks;
    if (!r.tracks.length) {
      toast(t.radioEmpty, "error");
      return false;
    }
    usePlayer.getState().playList(tracks, 0);
    // Its radio playlist, as any radio has (it replaces the one there was: see replacingRadio).
    void useLibrary.getState().makeRadioPlaylist(tracks[0]!, tracks, t.radioPlaylistName(genreLabel(from), to ? genreLabel(to) : null));
    toast(to ? t.radioStarted(genreLabel(from), genreLabel(to), r.tracks.length) : t.radioStartedOne(genreLabel(from), r.tracks.length));
    return true;
  } catch (e) {
    toast((e as Error).message, "error");
    return false;
  }
}
