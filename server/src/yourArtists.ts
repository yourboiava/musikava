// Discover your artists: a mix of the day, songs of the artists one follows heard once at most (or never). Today's
// artists are drawn from all those followed (others tomorrow), each gives about as many songs as the others. Kept on a
// shelf as the Daily Mixes, so every device shows the same one all day. The phone on its own runs this same code
// (web/src/native/api.ts).

import { dayOf, sample, type DailyShelf } from "./dailymix.js";
import type { Track } from "./types.js";

const MIX_LENGTH = 60;
/** Artists in one day's mix: with MIX_LENGTH, two songs each when one follows this many or more. */
const ARTISTS_A_DAY = 30;
/** Plays above which a song is no discovery. */
const PLAYED_ONCE = 1;
const PAGES_AT_ONCE = 6;
/** Songs whose plays are read (most heard first): past these, every song was heard once at most. */
export const YOUR_ARTISTS_PLAYS = 500;
/** How the mix is made: one kept by an older way is made again. */
const SHELF_FORMAT = "artists1";

/** What the mix is made from: how often each song was heard (most first), the artists followed. */
export interface YourArtistsSource {
  plays: { track: Track; count: number }[];
  artists: { id: string }[];
}

/** The same song under another video (single, album, video): one title, without what's in brackets. */
const songKey = (t: Track) =>
  `${t.artist}|${t.title}`
    .toLowerCase()
    .replace(/\s*[([].*?[)\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** One song from each list in turn, each round in an order of its own (no artist always first). */
export function balanced<T>(lists: T[][], seed: string): T[] {
  const out: T[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) {
    const round = lists.filter((l) => i < l.length).map((l) => l[i]!);
    out.push(...sample(round, round.length, `${seed}|${i}`));
  }
  return out;
}

const made = new Map<string, Promise<Track[]>>();

/** Today's mix of one person (`who`): empty when they follow no one, or nothing new came. */
export async function yourArtistsMix(
  who: string,
  source: YourArtistsSource,
  artistOf: (id: string) => Promise<{ tracks: Track[] }>,
  shelf?: DailyShelf,
): Promise<Track[]> {
  const day = dayOf();
  const key = `${who}|${day}`;
  let mix = made.get(key);
  if (!mix) {
    mix = (async () => {
      const shelfWho = `artists-${who}`;
      const shelfDay = `${day}+${SHELF_FORMAT}`;
      const kept = await shelf?.get(shelfWho, shelfDay).catch(() => null);
      if (kept?.[0]?.items.length) return kept[0].items;
      const count = new Map(source.plays.map((p) => [p.track.id, p.count]));
      const heard = new Set(source.plays.filter((p) => p.count > PLAYED_ONCE).map((p) => songKey(p.track)));
      const fresh = (t: Track) => (count.get(t.id) ?? 0) <= PLAYED_ONCE && !heard.has(songKey(t));
      const artists = sample(source.artists, ARTISTS_A_DAY, `${key}|artists`);
      const lists: Track[][] = [];
      const seen = new Set<string>();
      for (let i = 0; i < artists.length; i += PAGES_AT_ONCE) {
        const got = await Promise.allSettled(artists.slice(i, i + PAGES_AT_ONCE).map((a) => artistOf(a.id)));
        got.forEach((r, j) => {
          if (r.status !== "fulfilled") return;
          // Each song once, under any of its videos; the artist's songs in today's order, not always their best known.
          const songs = r.value.tracks.filter((t) => fresh(t) && !seen.has(songKey(t)) && !!seen.add(songKey(t)));
          if (songs.length) lists.push(sample(songs, songs.length, `${key}|${artists[i + j]!.id}`));
        });
      }
      const items = balanced(lists, key).slice(0, MIX_LENGTH);
      if (items.length) await shelf?.set(shelfWho, shelfDay, [{ title: "", subtitle: "", kind: "tracks", items }]).catch(() => {});
      return items;
    })();
    const promise = mix;
    made.set(key, promise);
    // Kept in memory only while being made: the shelf holds it after.
    promise.finally(() => made.get(key) === promise && made.delete(key)).catch(() => {});
  }
  return mix;
}
