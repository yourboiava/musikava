import type { TileSection } from "../components/DiscoverTiles";
import { getT } from "../i18n";
import { useLibrary } from "../stores/library";
import { api } from "./api";
import { shuffled } from "./format";
import type { Track } from "./types";

/**
 * Discover your artists: songs of the artists one follows, played once at most (or never), from as many of them as it
 * takes to reach MIX_LENGTH songs, every artist's in turn.
 */

const MIX_LENGTH = 60;
/** Enough for MIX_LENGTH: pages are read until this many songs are found (or the artists run out). */
const ENOUGH = 70;
const MOST_ARTISTS = 40;
/** Plays above which a song is no discovery. */
const PLAYED_ONCE = 1;
const PAGES_AT_ONCE = 4;

function roundRobin<T>(lists: T[][]): T[] {
  const out: T[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]!);
  return out;
}

export async function yourArtists(signal: AbortSignal): Promise<TileSection[]> {
  const { artists: followed } = useLibrary.getState();
  if (!followed.length) return [];
  const { plays } = await api.topPlays("all", 100, signal);
  const count = new Map(plays.map((p) => [p.track.id, p.count]));
  const fresh = (t: Track) => (count.get(t.id) ?? 0) <= PLAYED_ONCE;
  const artists = shuffled(followed).slice(0, MOST_ARTISTS);
  const lists: Track[][] = [];
  let found = 0;
  for (let i = 0; i < artists.length && found < ENOUGH; i += PAGES_AT_ONCE) {
    const got = await Promise.allSettled(artists.slice(i, i + PAGES_AT_ONCE).map((a) => api.artist(a.id, signal)));
    for (const r of got) {
      const songs = r.status === "fulfilled" ? r.value.tracks.filter(fresh) : [];
      lists.push(songs);
      found += songs.length;
    }
  }
  const seen = new Set<string>();
  const mix = roundRobin(lists).filter((t) => !seen.has(t.id) && !!seen.add(t.id)).slice(0, MIX_LENGTH);
  return mix.length ? [{ title: getT().home.yourArtistsMix, kind: "tracks", items: mix }] : [];
}
