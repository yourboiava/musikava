import type { TileSection } from "../components/DiscoverTiles";
import { getT } from "../i18n";
import { useLibrary } from "../stores/library";
import { api } from "./api";
import { shuffled } from "./format";
import type { ArtistPage, Track } from "./types";

/**
 * Discover your artists: songs of one's most played artists (mostly not heard yet), with the famous songs never
 * heard of artists followed but little played.
 */

/** Artists whose pages the mix reads: the most played, then followed ones played little. */
const MIX_TOP = 5;
const MIX_FOLLOWED = 5;
/** Plays below which a followed artist counts as little played. */
const LITTLE = 5;
const MIX_LENGTH = 40;
const PAGES_AT_ONCE = 3;

interface Played {
  id: string;
  plays: number;
}

async function pagesOf(ids: string[], signal: AbortSignal): Promise<Map<string, ArtistPage>> {
  const pages = new Map<string, ArtistPage>();
  for (let i = 0; i < ids.length; i += PAGES_AT_ONCE) {
    const got = await Promise.allSettled(ids.slice(i, i + PAGES_AT_ONCE).map((id) => api.artist(id, signal)));
    got.forEach((r, k) => r.status === "fulfilled" && pages.set(ids[i + k]!, r.value));
  }
  return pages;
}

/** Never heard first (in the page's order: the famous ones), then a few heard ones. */
function pick(tracks: Track[], heard: Set<string>, fresh: number, known: number): Track[] {
  return [...tracks.filter((t) => !heard.has(t.id)).slice(0, fresh), ...tracks.filter((t) => heard.has(t.id)).slice(0, known)];
}

function roundRobin<T>(lists: T[][]): T[] {
  const out: T[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]!);
  return out;
}

export async function yourArtists(signal: AbortSignal): Promise<TileSection[]> {
  const t = getT().home;
  const { artists: followed, history } = useLibrary.getState();
  const { plays } = await api.topPlays("all", 100, signal);
  const byArtist = new Map<string, Played>();
  for (const p of plays) {
    const id = p.track.artistId;
    if (!id) continue;
    const a = byArtist.get(id) ?? { id, plays: 0 };
    a.plays += p.count;
    byArtist.set(id, a);
  }
  const top = [...byArtist.values()].sort((a, b) => b.plays - a.plays);
  const little = shuffled(followed.filter((a) => (byArtist.get(a.id)?.plays ?? 0) < LITTLE)).slice(0, MIX_FOLLOWED);
  const mixTop = top.slice(0, MIX_TOP);
  const pages = await pagesOf([...new Set([...mixTop, ...little].map((a) => a.id))], signal);

  const sections: TileSection[] = [];
  const heard = new Set([...plays.map((p) => p.track.id), ...history.map((h) => h.id)]);
  const lists = [
    ...mixTop.map((a) => pick(pages.get(a.id)?.tracks ?? [], heard, 2, 1)),
    ...little.map((a) => pick(pages.get(a.id)?.tracks ?? [], heard, 3, 0)),
  ];
  const seen = new Set<string>();
  const mix = roundRobin(shuffled(lists)).filter((tr) => !seen.has(tr.id) && !!seen.add(tr.id)).slice(0, MIX_LENGTH);
  if (mix.length) sections.push({ title: t.yourArtistsMix, kind: "tracks", items: mix });
  return sections;
}
