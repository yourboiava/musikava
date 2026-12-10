import type { AlbumCard, ArtistCard, PlaylistCard, Track } from "./types";

/**
 * Search's "Top result": which of the first songs, artists, albums and playlists the words typed most likely mean.
 * A name scores for how much of the query it covers and how much of it the query covers ("queen" is the artist,
 * "queen bohemian rhapsody" the song); playlists count a little less than the rest.
 */
export type TopResult =
  | { kind: "song"; item: Track }
  | { kind: "artist"; item: ArtistCard }
  | { kind: "album"; item: AlbumCard }
  | { kind: "playlist"; item: PlaylistCard };

const words = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** 0..1.1: `name` is what the result is called, `by` who made it (matched too, but not required to be typed). */
export function matchScore(query: string, name: string, by = ""): number {
  const q = words(query);
  const own = words(name);
  if (!q.length || !own.length) return 0;
  const all = new Set([...own, ...words(by)]);
  const asked = new Set(q);
  const covered = q.filter((w) => all.has(w)).length / q.length;
  const named = own.filter((w) => asked.has(w)).length / own.length;
  const exact = own.join(" ") === q.join(" ") ? 0.1 : 0;
  return covered * 0.6 + named * 0.4 + exact;
}

const WEIGHT = { artist: 1, song: 1, album: 0.97, playlist: 0.85 } as const;
/** Only the first few of each list are candidates; lower down, each place costs a little. */
const CANDIDATES = 3;
const PLACE_COST = 0.03;

export function pickTopResult(
  query: string,
  lists: { songs?: Track[]; artists?: ArtistCard[]; albums?: AlbumCard[]; playlists?: PlaylistCard[] },
): TopResult | null {
  const scored: { score: number; result: TopResult }[] = [];
  const add = <T,>(items: T[] | undefined, kind: TopResult["kind"], name: (i: T) => string, by: (i: T) => string) =>
    items?.slice(0, CANDIDATES).forEach((item, place) =>
      scored.push({
        score: matchScore(query, name(item), by(item)) * WEIGHT[kind] - place * PLACE_COST,
        result: { kind, item } as TopResult,
      }),
    );
  // Order matters on a tie: the first added wins.
  add(lists.artists, "artist", (a) => a.name, () => "");
  add(lists.songs, "song", (s) => s.title, (s) => s.artist);
  add(lists.albums, "album", (a) => a.title, (a) => a.artist);
  add(lists.playlists, "playlist", (p) => p.title, () => "");
  let best: (typeof scored)[number] | null = null;
  for (const s of scored) if (!best || s.score > best.score) best = s;
  return best && best.score > 0 ? best.result : null;
}
