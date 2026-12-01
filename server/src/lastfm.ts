import { genres as ytGenres, searchAlbums, searchArtists, type AlbumCard, type ArtistCard } from "./browse.js";
import { config } from "./config.js";
import type { Db } from "./db.js";
import { type Lang, msg } from "./i18n.js";
import { search } from "./search.js";
import type { Track } from "./types.js";
import { HttpError } from "./types.js";

// Genres from Last.fm (MUSIKE_LASTFM_KEY): YouTube Music says nothing of a song's or an artist's genre, Last.fm's
// listeners tag them. Used for the genres in the statistics, the genre pages (artists, albums and songs of a genre)
// and the radio from one genre to another. Without a key none of it shows.

// MUSIKE_LASTFM_URL: for tests (a stand-in for Last.fm). Read through config: the phone has no process.env.
const BASE = (config as { lastfmUrl?: string }).lastfmUrl || "https://ws.audioscrobbler.com/2.0/";
const DAY = 24 * 3600_000;

// MUSIKE_LASTFM_KEY, or the key set in the app's own settings where the app is its own server (the desktop app on
// this computer, the phone on its own): see setLastfmKey.
const envKey = ((config as { lastfmKey?: string }).lastfmKey ?? "").trim();
let key = envKey;
let keyFromSettings = false;

export const lastfmEnabled = () => !!key;
/** Whether the key in use was set in the app's settings (it can be removed there), not MUSIKE_LASTFM_KEY. */
export const lastfmKeyFromSettings = () => keyFromSettings;

/**
 * Since 1 December 2026 Last.fm answers a key only if the account that made it has Last.fm Pro (except for
 * scrobbling, which Musike doesn't do). Its answer says so in words, with no code of its own: read from the message.
 */
const wantsPro = (body: { message?: string } | null) => /\bpro\b|subscri/i.test(body?.message ?? "");
/** After Last.fm refused the key for Pro, it isn't asked again for a while (statistics ask about many artists). */
const REFUSED_FOR_MS = 10 * 60_000;
let refusedAt = 0;

/** The key from the app's settings (checked first with checkLastfmKey); null goes back to MUSIKE_LASTFM_KEY, if any. */
export function setLastfmKey(k: string | null) {
  const given = (k ?? "").trim();
  key = given || envKey;
  keyFromSettings = !!given;
  refusedAt = 0;
}

/** Throws unless Last.fm takes `k`: one small request with it. */
export async function checkLastfmKey(k: string): Promise<void> {
  const given = k.trim();
  if (!/^[0-9a-z]{16,64}$/i.test(given)) throw new HttpError(400, msg("lastfmBadKey"));
  const url = new URL(BASE);
  for (const [n, v] of Object.entries({ method: "chart.gettoptags", limit: 1, api_key: given, format: "json" })) url.searchParams.set(n, String(v));
  const res = await (config.fetch ?? fetch)(url, { headers: { "user-agent": "Musike (self-hosted music player)" } }).catch(() => null);
  const body = (await res?.json().catch(() => null)) as { error?: number; message?: string } | null;
  if (wantsPro(body)) throw new HttpError(402, msg("lastfmPro"));
  // 10: not a key; 26: suspended.
  if (body?.error === 10 || body?.error === 26) throw new HttpError(400, msg("lastfmBadKey"));
  if (!res?.ok || !body || body.error) throw new HttpError(502, msg("lastfmFailed", { detail: body?.message ?? String(res?.status ?? "no answer") }));
}

// ---- Cache ------------------------------------------------------------------------------------------------------
// In SQLite with a server library there (kept across restarts: an artist's tags change slowly), else in memory.

let db: Db | null = null;
const memory = new Map<string, { at: number; value: string }>();

export function useLastfmCache(database: Db | null) {
  db = database;
}

/**
 * Without a database (the phone): somewhere to keep the artists' tags between launches, the slow part to find again
 * (one request each). The rest is quick to ask again.
 */
export interface CacheShelf {
  load(): [string, { at: number; value: string }][];
  save(entries: [string, { at: number; value: string }][]): void;
}

const SHELVED = "artist-tags:";
const SHELF_MAX = 1500;
let shelf: CacheShelf | null = null;
let shelfTimer: ReturnType<typeof setTimeout> | null = null;

export function useLastfmShelf(s: CacheShelf) {
  shelf = s;
  try {
    for (const [k, v] of s.load()) if (k.startsWith(SHELVED) && typeof v?.value === "string") memory.set(k, v);
  } catch {
    /* nothing kept, or unreadable: start empty */
  }
}

function shelve() {
  if (!shelf || shelfTimer) return;
  shelfTimer = setTimeout(() => {
    shelfTimer = null;
    const kept = [...memory].filter(([k]) => k.startsWith(SHELVED)).slice(-SHELF_MAX);
    try {
      shelf?.save(kept);
    } catch {
      /* full: kept in memory anyway */
    }
  }, 2000);
}

function cacheGet<T>(key: string, ttl: number): T | undefined {
  const row = db
    ? (db.prepare("SELECT value, at FROM lastfm_cache WHERE key = ?").get(key) as { value: string; at: number } | undefined)
    : memory.get(key);
  if (!row || Date.now() - Number(row.at) > ttl) return undefined;
  try {
    return JSON.parse(String(row.value)) as T;
  } catch {
    return undefined;
  }
}

function cacheSet(key: string, value: unknown) {
  const json = JSON.stringify(value);
  if (db) db.prepare("INSERT OR REPLACE INTO lastfm_cache (key, value, at) VALUES (?, ?, ?)").run(key, json, Date.now());
  else {
    if (memory.size > 5000) memory.delete(memory.keys().next().value!);
    memory.delete(key);
    memory.set(key, { at: Date.now(), value: json });
    if (key.startsWith(SHELVED)) shelve();
  }
}

/** Remembered for `ttl`; the same question asked meanwhile waits for the same answer. */
const flying = new Map<string, Promise<unknown>>();
async function remembered<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = cacheGet<T>(key, ttl);
  if (hit !== undefined) return hit;
  const going = flying.get(key) as Promise<T> | undefined;
  if (going) return going;
  const p = load().then((v) => {
    cacheSet(key, v);
    return v;
  });
  flying.set(key, p);
  return p.finally(() => flying.delete(key));
}

// ---- Calls ------------------------------------------------------------------------------------------------------

/** Last.fm asks for no more than about 5 requests a second: 4 at a time, spaced. */
const AT_ONCE = 4;
const SPACING_MS = 220;
let running = 0;
let last = 0;
const waiting: (() => void)[] = [];

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((r) => waiting.push(r));
  running++;
  const wait = last + SPACING_MS - Date.now();
  last = Math.max(Date.now(), last + SPACING_MS);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

async function call<T>(method: string, params: Record<string, string | number>): Promise<T> {
  if (!key) throw new HttpError(404, msg("lastfmOff"));
  if (Date.now() - refusedAt < REFUSED_FOR_MS) throw new HttpError(402, msg("lastfmPro"));
  const url = new URL(BASE);
  for (const [k, v] of Object.entries({ method, ...params, api_key: key, format: "json" })) url.searchParams.set(k, String(v));
  return slot(async () => {
    const res = await (config.fetch ?? fetch)(url, { headers: { "user-agent": "Musike (self-hosted music player)" } }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { error?: number; message?: string } | null;
    // 6: no such artist or tag. Anything else (a wrong key, 29 too many requests) is Last.fm's trouble.
    if (body?.error === 6) return {} as T;
    if (wantsPro(body)) {
      refusedAt = Date.now();
      throw new HttpError(402, msg("lastfmPro"));
    }
    if (!res?.ok || !body || body.error) throw new HttpError(502, msg("lastfmFailed", { detail: body?.message ?? String(res?.status ?? "no answer") }));
    return body as T;
  });
}

// ---- Tags -------------------------------------------------------------------------------------------------------

export interface Tag {
  name: string;
  /** Last.fm's weight for it, 0-100. */
  weight: number;
}

/**
 * Tags that say nothing of the music: listeners' own lists, places, decades, voices. What's left reads as genres
 * ("progressive metal", "trip-hop", "cantautori").
 */
const NOT_GENRES = new Set([
  "seen live", "favorites", "favourites", "favorite", "favourite", "my favorites", "favorite songs", "favourite songs",
  "love", "loved", "awesome", "amazing", "beautiful", "best", "cool", "good", "great", "epic", "albums i own",
  "check out", "spotify", "youtube", "vinyl", "all", "music", "other", "misc", "unknown", "under 2000 listeners",
  "female vocalists", "male vocalists", "female vocalist", "male vocalist", "female vocals", "male vocals",
  "american", "british", "english", "uk", "usa", "italian", "italia", "italy", "german", "french", "swedish",
  "canadian", "australian", "japanese", "korean", "brazilian", "spanish", "norwegian", "finnish", "dutch", "irish",
  "scottish", "polish", "russian", "belgian", "danish", "icelandic", "mexican", "argentina", "new york", "london",
  "guitar", "guitarist", "guitar virtuoso", "piano", "pianist", "trumpet", "saxophone", "drums", "drummer", "bass",
  "singer", "singers", "vocalist", "vocalists", "composer", "composers", "producer", "dj",
]);

/** "Hip-Hop", "hip hop", "hiphop"... one key. */
export const tagKey = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[-_/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^hiphop$/, "hip hop");

/** "progressive metal" -> "Progressive Metal". */
export const tagName = (key: string) => key.replace(/(^|\s)(\p{L})/gu, (_, s: string, c: string) => s + c.toUpperCase());

function genreTags(raw: { name?: unknown; count?: unknown }[], artist = ""): Tag[] {
  const own = tagKey(artist);
  const seen = new Set<string>();
  const out: Tag[] = [];
  for (const t of raw) {
    const key = tagKey(String(t.name ?? ""));
    const weight = Number(t.count) || 0;
    if (!key || key.length > 40 || weight < 10 || seen.has(key) || key === own) continue;
    if (NOT_GENRES.has(key) || /^\d0s$|^\d{4}s?$/.test(key)) continue;
    seen.add(key);
    out.push({ name: key, weight });
  }
  return out.slice(0, 6);
}

const artistKey = (name: string) => tagKey(name.split(/,| & | feat\.? | ft\. /i)[0] ?? name);

/** An artist's genres (most fitting first), kept 30 days. */
export function artistTags(artist: string): Promise<Tag[]> {
  const name = artist.split(/,| & | feat\.? | ft\. /i)[0]!.trim();
  return remembered(`artist-tags:${artistKey(name)}`, 30 * DAY, async () => {
    const r = await call<{ toptags?: { tag?: { name?: string; count?: number }[] } }>("artist.gettoptags", { artist: name, autocorrect: 1 });
    return genreTags(r.toptags?.tag ?? [], name);
  }).then((tags) => tags.filter(isGenre));
}

/** The tags of what's known already, without asking Last.fm: for answering at once and asking for the rest after. */
export function knownArtistTags(artist: string): Tag[] | undefined {
  return cacheGet<Tag[]>(`artist-tags:${artistKey(artist)}`, 30 * DAY)?.filter(isGenre);
}

/** Kept tags are checked again when read: a tag added to NOT_GENRES later goes at once, not after 30 days. */
const isGenre = (t: Tag) => !NOT_GENRES.has(t.name);

/** Last.fm's most used tags (its "top tags" chart), as genres: for picking one. */
export function popularTags(): Promise<string[]> {
  return remembered("top-tags", DAY, async () => {
    const r = await call<{ tags?: { tag?: { name?: string }[] } }>("chart.gettoptags", { limit: 100 });
    const keys = (r.tags?.tag ?? []).map((t) => tagKey(String(t.name ?? ""))).filter((k) => k && !NOT_GENRES.has(k) && !/^\d0s$|^\d{4}s?$/.test(k));
    return [...new Set(keys)].slice(0, 60);
  });
}

interface Named {
  name?: string;
  artist?: { name?: string } | string;
}
const artistOf = (x: Named) => (typeof x.artist === "string" ? x.artist : (x.artist?.name ?? ""));

/** A genre's most listened artists (names), kept a day. */
export function tagArtists(tag: string, limit = 100): Promise<string[]> {
  return remembered(`tag-artists:${tagKey(tag)}:${limit}`, DAY, async () => {
    const r = await call<{ topartists?: { artist?: Named[] } }>("tag.gettopartists", { tag: tagKey(tag), limit });
    return (r.topartists?.artist ?? []).map((a) => String(a.name ?? "")).filter(Boolean);
  });
}

export interface TagTrack {
  title: string;
  artist: string;
}

/** A genre's most listened songs, kept a day. */
export function tagTracks(tag: string, limit = 100): Promise<TagTrack[]> {
  return remembered(`tag-tracks:${tagKey(tag)}:${limit}`, DAY, async () => {
    const r = await call<{ tracks?: { track?: Named[] } }>("tag.gettoptracks", { tag: tagKey(tag), limit });
    return (r.tracks?.track ?? []).map((t) => ({ title: String(t.name ?? ""), artist: artistOf(t) })).filter((t) => t.title && t.artist);
  });
}

/** A genre's most listened albums, kept a day. */
export function tagAlbums(tag: string, limit = 40): Promise<TagTrack[]> {
  return remembered(`tag-albums:${tagKey(tag)}:${limit}`, DAY, async () => {
    const r = await call<{ albums?: { album?: Named[] } }>("tag.gettopalbums", { tag: tagKey(tag), limit });
    return (r.albums?.album ?? []).map((a) => ({ title: String(a.name ?? ""), artist: artistOf(a) })).filter((a) => a.title && a.artist);
  });
}

// ---- On YouTube Music -------------------------------------------------------------------------------------------
// Last.fm names things; YouTube Music plays them. Each name is looked up once (kept 30 days).

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/\s*[([].*?[)\]]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const sameName = (a: string, b: string) => {
  const x = plain(a);
  const y = plain(b);
  return !!x && !!y && (x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `));
};

/** What finds things on YouTube Music: the server's search, or a stand-in in the tests. */
export interface Finder {
  song: (query: string) => Promise<Track[]>;
  artists: (query: string) => Promise<ArtistCard[]>;
  albums: (query: string) => Promise<AlbumCard[]>;
}

export const youtubeFinder = (lang: Lang): Finder => ({
  song: (q) => search(q, "song", lang),
  artists: (q) => searchArtists(q, lang),
  albums: (q) => searchAlbums(q, lang),
});

const NONE = { none: true } as const;

export async function findSong(t: TagTrack, find: Finder): Promise<Track | null> {
  const found = await remembered<Track | typeof NONE>(`yt-song:${plain(t.artist)}|${plain(t.title)}`, 30 * DAY, async () => {
    const hits = await find.song(`${t.title} ${t.artist}`);
    return hits.find((h) => sameName(h.title, t.title) && h.artist.split(/,|&/).some((a) => sameName(a, t.artist))) ?? NONE;
  });
  return "none" in found ? null : found;
}

export async function findArtist(name: string, find: Finder): Promise<ArtistCard | null> {
  const found = await remembered<ArtistCard | typeof NONE>(`yt-artist:${plain(name)}`, 30 * DAY, async () => {
    const hits = await find.artists(name);
    return hits.find((h) => sameName(h.name, name)) ?? NONE;
  });
  return "none" in found ? null : found;
}

export async function findAlbum(a: TagTrack, find: Finder): Promise<AlbumCard | null> {
  const found = await remembered<AlbumCard | typeof NONE>(`yt-album:${plain(a.artist)}|${plain(a.title)}`, 30 * DAY, async () => {
    const hits = await find.albums(`${a.title} ${a.artist}`);
    return hits.find((h) => sameName(h.title, a.title) && (!h.artist || sameName(h.artist, a.artist))) ?? NONE;
  });
  return "none" in found ? null : found;
}

/** Each of `items` through `fn`, a few at a time, in order, without the misses. */
async function mapFew<A, B>(items: A[], fn: (a: A) => Promise<B | null>, atOnce = 4): Promise<B[]> {
  const out: (B | null)[] = new Array(items.length).fill(null);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(atOnce, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!).catch(() => null);
      }
    }),
  );
  return out.filter((x): x is B => x !== null);
}

// ---- Genre pages ------------------------------------------------------------------------------------------------

export const genreArtistsOf = (tag: string, find: Finder, n = 24) =>
  tagArtists(tag, 60).then((names) => mapFew(names.slice(0, n + 8), (name) => findArtist(name, find)).then((a) => a.slice(0, n)));

export const genreSongsOf = (tag: string, find: Finder, n = 30) =>
  tagTracks(tag, 60).then((list) => mapFew(list.slice(0, n + 10), (t) => findSong(t, find)).then((s) => s.slice(0, n)));

export const genreAlbumsOf = (tag: string, find: Finder, n = 18) =>
  tagAlbums(tag, 40).then((list) => mapFew(list.slice(0, n + 6), (a) => findAlbum(a, find)).then((a) => a.slice(0, n)));

// ---- Genres of a list of artists (the statistics) ---------------------------------------------------------------

/** New lookups per question: the rest are answered on the next one (the app asks again while some are missing). */
const LOOKUPS_PER_ASK = 20;

/**
 * The genres of these artists: what's known at once, up to LOOKUPS_PER_ASK more from Last.fm, and the names
 * still to look up (`pending`).
 */
export async function tagsOfArtists(names: string[]): Promise<{ tags: Record<string, Tag[]>; pending: string[] }> {
  const tags: Record<string, Tag[]> = {};
  const missing: string[] = [];
  for (const name of [...new Set(names)].slice(0, 200)) {
    const known = knownArtistTags(name);
    if (known) tags[name] = known;
    else missing.push(name);
  }
  const now = missing.slice(0, LOOKUPS_PER_ASK);
  let refused: unknown = null;
  await Promise.all(
    now.map(async (name) => {
      tags[name] = await artistTags(name).catch((e) => {
        if (e instanceof HttpError && e.status === 402) refused = e;
        return [];
      });
    }),
  );
  // The key refused (Last.fm Pro): said, not shown as artists without genres.
  if (refused && !Object.values(tags).some((t) => t.length)) throw refused;
  return { tags, pending: missing.slice(LOOKUPS_PER_ASK) };
}

// ---- Radio from one genre to another ----------------------------------------------------------------------------

const shuffle = <T>(a: T[]) => {
  const c = [...a];
  for (let i = c.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [c[i], c[j]] = [c[j]!, c[i]!];
  }
  return c;
};

/** Picks `n` songs, at most two per artist and never the same artist twice in a row. */
function spread(list: TagTrack[], n: number, used: Map<string, number>, lastArtist: { v: string }): TagTrack[] {
  const out: TagTrack[] = [];
  for (const t of list) {
    if (out.length >= n) break;
    const a = plain(t.artist);
    if ((used.get(a) ?? 0) >= 2 || a === lastArtist.v) continue;
    used.set(a, (used.get(a) ?? 0) + 1);
    lastArtist.v = a;
    out.push(t);
  }
  return out;
}

export interface GenreRadio {
  from: string;
  to: string | null;
  tracks: Track[];
}

/**
 * A queue in a genre, or from one genre to another: first songs of `from` only, then songs by artists Last.fm puts
 * in both, then songs of `to` only, so it moves over gradually. Songs come from the genres' most listened, picked at
 * random (a different radio each time), and are found on YouTube Music.
 */
/**
 * `fade`: from `from` over to `to` (a third each: `from` only, artists of both, `to` only). `mix`: songs to mix into
 * a queue in `from` to give it more of `to`: artists of both first, then `to` only, in random order.
 */
export type RadioMode = "fade" | "mix";

/**
 * A genre is anything Last.fm's listeners tag with: a word with no songs tagged ("akijaohgoadsg", a typo) is no genre
 * to go to. Refused, rather than a radio that quietly ignores it.
 */
const FEWEST_TAGGED = 5;
function known(name: string, tracks: unknown[], artists: unknown[]) {
  if (tracks.length < FEWEST_TAGGED && artists.length < FEWEST_TAGGED) throw new HttpError(404, msg("unknownGenre", { genre: name.trim() }));
}

export async function genreRadio(from: string, to: string | null, find: Finder, n = 30, mode: RadioMode = "fade"): Promise<GenreRadio> {
  const a = tagKey(from);
  const b = to ? tagKey(to) : null;
  const used = new Map<string, number>();
  const lastArtist = { v: "" };
  // Some songs aren't on YouTube Music: a few more are asked for than kept.
  const extra = (k: number) => Math.ceil(k * 1.4);
  const [tracksA, artistsA] = await Promise.all([tagTracks(a, 150), tagArtists(a, 200)]);
  known(from, tracksA, artistsA);
  if (!b || b === a) {
    const found = await mapFew(spread(shuffle(tracksA), extra(n), used, lastArtist), (t) => findSong(t, find));
    return { from: a, to: null, tracks: found.slice(0, n) };
  }
  const [tracksB, artistsB] = await Promise.all([tagTracks(b, 150), tagArtists(b, 200)]);
  known(to!, tracksB, artistsB);
  const inA = new Set([...artistsA, ...tracksA.map((t) => t.artist)].map(plain));
  const inB = new Set([...artistsB, ...tracksB.map((t) => t.artist)].map(plain));
  const both = [...tracksA, ...tracksB].filter((t) => inA.has(plain(t.artist)) && inB.has(plain(t.artist)));
  const onlyA = tracksA.filter((t) => !inB.has(plain(t.artist)));
  const onlyB = tracksB.filter((t) => !inA.has(plain(t.artist)));
  if (mode === "mix") {
    // Songs that lean towards `to` while still near `from`: the artists of both first, the rest of `to` after.
    const near = spread(shuffle(both), extra(Math.round(n / 2)), used, lastArtist);
    const far = spread(shuffle(onlyB), extra(n), used, lastArtist);
    const found = await mapFew([...near, ...far], (t) => findSong(t, find));
    return { from: a, to: b, tracks: found.slice(0, n) };
  }
  // A third each: `from` only, artists of both, `to` only. With few artists in both, the two ends take their place.
  const want = { first: Math.round(n * 0.35), middle: Math.round(n * 0.3) };
  const first = await mapFew(spread(shuffle(onlyA), extra(want.first), used, lastArtist), (t) => findSong(t, find));
  const middle = await mapFew(spread(shuffle(both), extra(want.middle), used, lastArtist), (t) => findSong(t, find));
  const head = first.slice(0, want.first);
  const mid = middle.slice(0, want.middle);
  const rest = n - head.length - mid.length;
  const last = await mapFew(spread(shuffle(onlyB), extra(rest), used, lastArtist), (t) => findSong(t, find));
  return { from: a, to: b, tracks: [...head, ...mid, ...last.slice(0, rest)] };
}

// ---- YouTube Music's genres and Last.fm's, as one ---------------------------------------------------------------

/**
 * YouTube Music's genre names (in English) as Last.fm tags: most are the same word, a few are two genres in one
 * ("Dance & Electronic") or worded otherwise.
 */
const YT_TO_TAG: Record<string, string | null> = {
  "dance electronic": "electronic",
  "dance & electronic": "electronic",
  "folk & acoustic": "folk",
  "country & americana": "country",
  "r&b & soul": "soul",
  "r&b": "rnb",
  "hip hop": "hip hop",
  "indie & alternative": "indie",
  "soundtracks & musicals": "soundtrack",
  "reggae & caribbean": "reggae",
  "bollywood & indian": "bollywood",
  "mandopop & cantopop": "mandopop",
  holiday: "christmas",
  family: null,
  "feel good": null,
};

/** The Last.fm tag for a YouTube Music genre named so in English, or null. */
export function tagOfYtName(english: string): string | null {
  const raw = english.toLowerCase().replace(/-/g, " ").replace(/\s+/g, " ").trim();
  if (raw in YT_TO_TAG) return YT_TO_TAG[raw]!;
  const key = tagKey(english);
  if (key in YT_TO_TAG) return YT_TO_TAG[key]!;
  // "A & B" not listed: the first.
  return tagKey(english.split(/\s*(?:&|\band\b|,)\s*/i)[0] ?? english) || null;
}

/** YouTube Music's genres in this language, each with its English name (the ids are the same in every language). */
async function ytWithEnglish(lang: Lang): Promise<{ id: string; name: string; english: string }[]> {
  const [here, en] = await Promise.all([ytGenres(lang), lang === "en" ? Promise.resolve(null) : ytGenres("en").catch(() => null)]);
  return here.map((g, i) => {
    const same = en?.find((e) => e.id === g.id) ?? en?.[i];
    return { id: g.id, name: g.name, english: same?.name ?? g.name };
  });
}

export interface AnyGenre {
  /** Shown in the app's language (YouTube Music's name), or the tag's. */
  name: string;
  /** YouTube Music's genre page. */
  id: string | null;
  /** Last.fm's tag (with a key). */
  tag: string | null;
}

/**
 * Every genre to pick from, once: YouTube Music's (with their Last.fm tag when there's a key), then Last.fm's most
 * used that YouTube Music doesn't have.
 */
export async function allGenres(lang: Lang): Promise<AnyGenre[]> {
  const yt = await ytWithEnglish(lang).catch(() => []);
  const out: AnyGenre[] = yt.map((g) => ({ name: g.name, id: g.id, tag: lastfmEnabled() ? tagOfYtName(g.english) : null }));
  if (!lastfmEnabled()) return out;
  const taken = new Set(out.map((g) => g.tag).filter(Boolean));
  for (const tag of await popularTags().catch(() => [])) {
    if (!taken.has(tag)) out.push({ name: tagName(tag), id: null, tag });
  }
  return out;
}

/** The other half of a genre: a YouTube Music genre's tag, or a tag's YouTube Music genre. */
export async function matchGenre(lang: Lang, given: { id?: string; tag?: string }): Promise<AnyGenre> {
  const yt = await ytWithEnglish(lang).catch(() => []);
  if (given.id) {
    const g = yt.find((x) => x.id === given.id);
    return { name: g?.name ?? "", id: given.id, tag: lastfmEnabled() && g ? tagOfYtName(g.english) : null };
  }
  const tag = tagKey(given.tag ?? "");
  const g = yt.find((x) => tagOfYtName(x.english) === tag || tagKey(x.english) === tag || tagKey(x.name) === tag);
  return { name: g?.name ?? tagName(tag), id: g?.id ?? null, tag: tag || null };
}
