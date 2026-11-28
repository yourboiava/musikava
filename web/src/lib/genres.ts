import { useEffect, useState } from "react";
import { create } from "zustand";
import { getT } from "../i18n";
import { useRemote } from "../hooks/useRemote";
import { usePlayer } from "../player/player";
import { toast } from "../stores/ui";
import { api } from "./api";
import type { GenreTag, Track } from "./types";

// Genres from Last.fm, when the server has a key: in the statistics, the genre pages and the radio between genres.

/** Whether genres are on (the server has a Last.fm key). Asked once per session. */
export function useLastfm(): boolean {
  const r = useRemote("lastfm", () => api.lastfm());
  return r.status === "ok" && r.data.enabled;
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

/**
 * The genres of these artists, as they arrive: the server answers what it knows and looks up a few more each time
 * (Last.fm takes about 5 questions a second), so it's asked again while some are pending.
 */
export function useArtistGenres(names: string[], enabled: boolean) {
  const key = names.join("\n");
  const [state, setState] = useState<{ tags: Record<string, GenreTag[]>; pending: number; failed: boolean }>({ tags: {}, pending: names.length, failed: false });
  useEffect(() => {
    if (!enabled || !names.length) return;
    let stop = false;
    let tags: Record<string, GenreTag[]> = {};
    (async () => {
      let ask = names;
      for (let round = 0; round < 30 && ask.length && !stop; round++) {
        try {
          const r = await api.genresOfArtists(ask);
          tags = { ...tags, ...r.tags };
          if (stop) return;
          setState({ tags, pending: r.pending.length, failed: false });
          ask = r.pending;
        } catch {
          if (!stop) setState((s) => ({ ...s, failed: true }));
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

/** The dialog that asks where to go: from a genre, or from a track (its artist's main genre). */
export const useGenreRadioAsk = create<{ open: boolean; from: string | null; seed: Track | null }>(() => ({
  open: false,
  from: null,
  seed: null,
}));

export const askGenreRadio = (from: string | null, seed: Track | null = null) => useGenreRadioAsk.setState({ open: true, from, seed });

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
    toast(to ? t.radioStarted(genreLabel(from), genreLabel(to), r.tracks.length) : t.radioStartedOne(genreLabel(from), r.tracks.length));
    return true;
  } catch (e) {
    toast((e as Error).message, "error");
    return false;
  }
}
