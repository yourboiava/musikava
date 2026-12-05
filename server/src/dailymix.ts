// Daily Mixes: up to five mixes built from what one person plays, one for each of the five kinds of music they listen
// to most (the genres of their artists, from MusicBrainz or Last.fm), each half songs they know and half new ones from
// the radio of a few of them. Part of each mix changes every day; the whole set is the same all day on every device (kept on a shelf, as
// the Weekly Mix). The phone on its own runs this same code (web/src/native/api.ts).

import { msg, tr, type Lang } from "./i18n.js";
import type { Tag } from "./lastfm.js";
import { radio } from "./search.js";
import type { Track } from "./types.js";

/** What the mixes are made from: plays of the last months (most played first), favorites, history. */
export interface DailySource {
  top: { track: Track; count: number }[];
  favorites: Track[];
  history: Track[];
}

/** One Daily Mix: its number's title, what it is (a genre and three of its artists), its songs. */
export interface DailyMix {
  title: string;
  subtitle: string;
  kind: "tracks";
  items: Track[];
}

/** Where a person's mixes of the day are kept: a file on the server, the app's storage on the phone. */
export interface DailyShelf {
  get(who: string, day: string): Promise<DailyMix[] | null>;
  set(who: string, day: string, mixes: DailyMix[]): Promise<void>;
}

/** The genres of these artists, as far as known now; `pending`: those still to be looked up (asked again later). */
export type GenresOf = (artists: string[]) => Promise<{ tags: Record<string, Tag[]>; pending: string[] }>;

const MAX_MIXES = 5;
/** Changes when the mixes are made differently (2: the five genres listened to most). */
const SHELF_FORMAT = 2;
const MIX_LENGTH = 30;
/** Songs of theirs in a mix (the rest are new). */
const FAMILIAR = 15;
const SEEDS = 3;
/** At most this many songs of one artist in a mix, theirs and new together. */
const PER_ARTIST = 4;
/** Fewer songs of theirs than this in a kind of music: not a mix of its own. */
const FEWEST = 4;

/** Today (UTC), as a key: the mixes change at midnight UTC. */
export function dayOf(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** A shuffle that comes out the same for the same seed (the same mixes on every device all day). */
export function sample<T>(arr: T[], n: number, seed: string): T[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const random = () => {
    h = (h + 0x6d2b79f5) | 0;
    let x = Math.imul(h ^ (h >>> 15), 1 | h);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy.slice(0, n);
}

const keyOf = (artist: string) => artist.trim().toLowerCase();
/** "post-punk" → "Post-Punk", "r&b" → "R&B". */
const label = (genre: string) => genre.replace(/(^|[\s/&-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());

interface Group {
  genre: string | null;
  artists: string[];
  weight: number;
  tracks: Track[];
}

/**
 * The kinds of music they listen to most, heaviest first, up to MAX_MIXES: each genre weighs what its artists are
 * played, shared among each artist's genres. Every artist goes to one of them only (its strongest among those), so no
 * song is in two mixes; a genre left with too few songs gives its place to the next one. Artists without a known
 * genre make groups of their own, three at a time, after the others.
 */
function groupsOf(source: DailySource, genres: Record<string, Tag[]>): Group[] {
  const weight = new Map<string, number>();
  const names = new Map<string, string>();
  const tracks = new Map<string, Track[]>();
  const seen = new Set<string>();
  const add = (t: Track, w: number) => {
    const k = keyOf(t.artist);
    if (!k) return;
    names.set(k, names.get(k) ?? t.artist);
    weight.set(k, (weight.get(k) ?? 0) + w);
    if (seen.has(t.id)) return;
    seen.add(t.id);
    tracks.set(k, [...(tracks.get(k) ?? []), t]);
  };
  for (const p of source.top) add(p.track, p.count);
  for (const t of source.favorites) add(t, 2);
  for (const t of source.history.slice(0, 150)) add(t, 0.5);

  const artists = [...weight.keys()].sort((a, b) => weight.get(b)! - weight.get(a)!);
  const tagsOf = (k: string) => (genres[names.get(k)!] ?? []).filter((t) => t.weight > 0);
  const listened = new Map<string, number>();
  for (const k of artists) {
    const tags = tagsOf(k);
    const sum = tags.reduce((a, t) => a + t.weight, 0);
    for (const t of tags) listened.set(t.name, (listened.get(t.name) ?? 0) + (weight.get(k)! * t.weight) / sum);
  }
  const ranked = [...listened.keys()].sort((a, b) => listened.get(b)! - listened.get(a)!);

  // The heaviest genres; each artist to its strongest of them. A genre with too few songs makes room for the next.
  let chosen = ranked.slice(0, MAX_MIXES);
  let next = chosen.length;
  let groups: Group[] = [];
  for (;;) {
    const byGenre = new Map<string, Group>(chosen.map((g) => [g, { genre: g, artists: [], weight: 0, tracks: [] }]));
    for (const k of artists) {
      const best = tagsOf(k)
        .filter((t) => byGenre.has(t.name))
        .sort((a, b) => b.weight - a.weight || chosen.indexOf(a.name) - chosen.indexOf(b.name))[0];
      if (!best) continue;
      const g = byGenre.get(best.name)!;
      g.artists.push(names.get(k)!);
      g.weight += weight.get(k)!;
      g.tracks.push(...tracks.get(k)!);
    }
    const thin = chosen.filter((g) => byGenre.get(g)!.tracks.length < FEWEST);
    groups = chosen.filter((g) => !thin.includes(g)).map((g) => byGenre.get(g)!);
    if (!thin.length || next >= ranked.length) break;
    chosen = chosen.filter((g) => !thin.includes(g));
    while (chosen.length < MAX_MIXES && next < ranked.length) chosen.push(ranked[next++]!);
  }

  const loose = artists.filter((k) => !tagsOf(k).length);
  for (let i = 0; i < loose.length && groups.length < MAX_MIXES; i += 3) {
    const ks = loose.slice(i, i + 3);
    const g: Group = { genre: null, artists: ks.map((k) => names.get(k)!), weight: 0, tracks: ks.flatMap((k) => tracks.get(k) ?? []) };
    if (g.tracks.length >= FEWEST) groups.push(g);
  }
  return groups.slice(0, MAX_MIXES);
}

/** Theirs and new, one after the other, at most PER_ARTIST songs of one artist. */
function interleave(familiar: Track[], fresh: Track[]): Track[] {
  const out: Track[] = [];
  const per = new Map<string, number>();
  const ids = new Set<string>();
  const take = (t: Track | undefined) => {
    if (!t || ids.has(t.id)) return;
    const k = keyOf(t.artist);
    if ((per.get(k) ?? 0) >= PER_ARTIST) return;
    per.set(k, (per.get(k) ?? 0) + 1);
    ids.add(t.id);
    out.push(t);
  };
  for (let i = 0; out.length < MIX_LENGTH && (i < familiar.length || i < fresh.length); i++) {
    take(familiar[i]);
    take(fresh[i]);
  }
  return out;
}

/**
 * The radio asked a few at a time: a whole set of mixes asks it 15 times, and all at once that burst slowed the songs
 * picked meanwhile (their streams go through the same connection to YouTube).
 */
const RADIO_AT_ONCE = 2;
function oneAtATime<T>(most: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (job: () => Promise<T>): Promise<T> => {
    if (running >= most) await new Promise<void>((go) => waiting.push(go));
    running++;
    try {
      return await job();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
}

const made = new Map<string, Promise<DailyMix[]>>();
/** Mixes made without being kept: made again at the next ask. */
const unkept = new Set<string>();

/**
 * The Daily Mixes of one person (`who`) for today: up to five, empty with nothing played yet. Kept on `shelf`, so
 * every device shows the same ones all day; new ones tomorrow, partly the same songs (the radio and the songs of
 * theirs are drawn again).
 */
export async function dailyMixes(
  who: string,
  source: DailySource,
  lang: Lang,
  genresOf: GenresOf,
  shelf?: DailyShelf,
  radioOf: (id: string) => Promise<Track[]> = radio,
): Promise<DailyMix[]> {
  const day = dayOf();
  const key = `${who}|${day}`;
  // The day on the shelf, with how the mixes are made: mixes kept by an older way are made again.
  const shelfDay = `${day}+${SHELF_FORMAT}`;
  let mixes = made.get(key);
  if (!mixes) {
    mixes = (async () => {
      const kept = await shelf?.get(who, shelfDay).catch(() => null);
      if (kept?.length) return kept;
      const artists = [...new Set([...source.top.map((p) => p.track.artist), ...source.favorites.map((t) => t.artist)])].slice(0, 60);
      const asked = artists.length ? await genresOf(artists).catch(() => null) : { tags: {}, pending: [] };
      const genres = asked?.tags ?? {};
      // Genres still being looked up (MusicBrainz takes one a second): these mixes are shown, not kept; the next ask
      // makes them again with more of them known.
      const complete = !!asked && !asked.pending.length;
      const groups = groupsOf(source, genres);
      const turn = oneAtATime<Track[]>(RADIO_AT_ONCE);
      const known = new Set([...source.top.map((p) => p.track.id), ...source.favorites.map((t) => t.id), ...source.history.map((t) => t.id)]);
      const out = await Promise.all(
        groups.map(async (g, i): Promise<DailyMix | null> => {
          const seed = `${key}|${i}`;
          const familiar = sample(g.tracks, FAMILIAR, `${seed}|theirs`);
          const radios = await Promise.all(sample(g.tracks, SEEDS, `${seed}|seeds`).map((t) => turn(() => radioOf(t.id).catch(() => [] as Track[]))));
          // A seed's radio is the same list every day: drawn in today's order, not always its first songs.
          const lists = radios.map((l, j) => sample(l, l.length, `${seed}|radio${j}`));
          const fresh: Track[] = [];
          for (let r = 0; lists.some((l) => r < l.length); r++) {
            for (const l of lists) {
              const t = l[r];
              if (t && !known.has(t.id)) fresh.push(t);
            }
          }
          const items = interleave(familiar, fresh);
          if (items.length < FEWEST) return null;
          const who3 = g.artists.slice(0, 3).join(", ");
          return {
            title: tr(lang, msg("dailyMixTitle", { n: String(i + 1) })),
            subtitle: g.genre ? `${label(g.genre)} · ${who3}` : who3,
            kind: "tracks",
            items,
          };
        }),
      );
      const mixes = out.filter((m): m is DailyMix => !!m).map((m, i) => ({ ...m, title: tr(lang, msg("dailyMixTitle", { n: String(i + 1) })) }));
      // Not kept when nothing came (the radio failing) or genres are missing: made again next time.
      if (mixes.length && complete) await shelf?.set(who, shelfDay, mixes).catch(() => {});
      else unkept.add(key);
      return mixes;
    })();
    const promise = mixes;
    made.set(key, promise);
    const drop = () => made.get(key) === promise && made.delete(key);
    promise.then(() => unkept.delete(key) && drop(), drop);
    for (const k of made.keys()) if (!k.endsWith(`|${day}`)) made.delete(k);
  }
  // The title in the language asked (kept mixes may have been made in another).
  return (await mixes).map((m, i) => ({ ...m, title: tr(lang, msg("dailyMixTitle", { n: String(i + 1) })) }));
}
