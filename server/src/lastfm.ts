// Genres: Last.fm while its key works, MusicBrainz and ListenBrainz otherwise (brainz.ts). The file keeps its old name.
import * as brainz from "./brainz.js";
import { byPlays, genres as ytGenres, parseCount, searchAlbums, searchArtists, type AlbumCard, type ArtistCard } from "./browse.js";
import { config } from "./config.js";
import type { Db } from "./db.js";
import { type Lang, msg } from "./i18n.js";
import { search } from "./search.js";
import type { Track } from "./types.js";
import { HttpError } from "./types.js";

// Genres from Last.fm (MUSIKAVA_LASTFM_KEY): YouTube Music says nothing of a song's or an artist's genre, Last.fm's
// listeners tag them. Used for the genres in the statistics, the genre pages (artists, albums and songs of a genre)
// and the radio from one genre to another. Without a key none of it shows.

// MUSIKAVA_LASTFM_URL: for tests (a stand-in for Last.fm). Read through config: the phone has no process.env.
const BASE = (config as { lastfmUrl?: string }).lastfmUrl || "https://ws.audioscrobbler.com/2.0/";
const DAY = 24 * 3600_000;

// MUSIKAVA_LASTFM_KEY, or the key set in the app's own settings where the app is its own server (the desktop app on
// this computer, the phone on its own): see setLastfmKey.
const envKey = ((config as { lastfmKey?: string }).lastfmKey ?? "").trim();
let key = envKey;
let keyFromSettings = false;

/**
 * Genres are always there: MusicBrainz and ListenBrainz need no key (brainz.ts). Last.fm answers instead while a key
 * of its works (since December 2026, a key of a Last.fm Pro account).
 */
export const genresEnabled = () => true;
/** Whether the key in use was set in the app's settings (it can be removed there), not MUSIKAVA_LASTFM_KEY. */
export const lastfmKeyFromSettings = () => keyFromSettings;

/**
 * Since 1 December 2026 Last.fm answers a key only if the account that made it has Last.fm Pro (except for
 * scrobbling, which Musikava doesn't do). Its answer says so in words, with no code of its own: read from the message.
 */
const wantsPro = (body: { message?: string } | null) => /\bpro\b|subscri/i.test(body?.message ?? "");
/**
 * After Last.fm refused the key for Pro, it isn't asked again for a while: MusicBrainz and ListenBrainz answer
 * meanwhile (a key gets Pro rarely; changing it in Settings asks again at once).
 */
const REFUSED_FOR_MS = 6 * 3600_000;
let refusedAt = 0;

/** Whether Last.fm answers the genres now: its key set, and not refused lately. */
export const lastfmInUse = () => !!key && Date.now() - refusedAt >= REFUSED_FOR_MS;

/** Asked to Last.fm while its key works; refused for Pro meanwhile (402), to MusicBrainz and ListenBrainz instead. */
async function bySource<T>(viaLastfm: () => Promise<T>, viaBrainz: () => Promise<T>): Promise<T> {
  if (lastfmInUse()) {
    try {
      return await viaLastfm();
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 402)) throw e;
    }
  }
  return viaBrainz();
}

/** The key from the app's settings (checked first with checkLastfmKey); null goes back to MUSIKAVA_LASTFM_KEY, if any. */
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
  const res = await (config.fetch ?? fetch)(url, { headers: { "user-agent": "Musikava (self-hosted music player)" } }).catch(() => null);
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
/** Answers put together while a source failed: used, not kept (the next question asks again). */
const partial = new WeakSet<object>();

async function remembered<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = cacheGet<T>(key, ttl);
  if (hit !== undefined) return hit;
  const going = flying.get(key) as Promise<T> | undefined;
  if (going) return going;
  const p = load().then((v) => {
    if (!(typeof v === "object" && v !== null && partial.has(v))) cacheSet(key, v);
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
    const res = await (config.fetch ?? fetch)(url, { headers: { "user-agent": "Musikava (self-hosted music player)" } }).catch(() => null);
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
  // Places, not genres ("Australia" for King Gizzard): countries, the adjectives the lists above missed, big cities.
  "australia", "america", "united states", "united kingdom", "england", "britain", "great britain", "germany",
  "deutschland", "france", "sweden", "canada", "japan", "korea", "south korea", "brazil", "brasil", "spain", "norway",
  "finland", "netherlands", "holland", "ireland", "scotland", "wales", "welsh", "poland", "russia", "belgium",
  "denmark", "iceland", "mexico", "argentinian", "argentine", "new zealand", "kiwi", "austria", "austrian",
  "switzerland", "swiss", "portugal", "portuguese", "greece", "greek", "turkey", "turkish", "china", "chinese",
  "india", "indian", "israel", "israeli", "ukraine", "ukrainian", "czech", "hungarian", "romanian", "chile",
  "chilean", "colombia", "colombian", "cuba", "cuban", "south africa", "south african", "nigeria", "nigerian",
  "melbourne", "sydney", "los angeles", "california", "chicago", "seattle", "detroit", "berlin", "paris", "tokyo",
  "manchester", "glasgow", "montreal", "toronto", "nyc", "la",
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

/** An artist's genres (most fitting first), kept 30 days: Last.fm's listeners' tags, or MusicBrainz's votes. */
export function artistTags(artist: string): Promise<Tag[]> {
  const name = artist.split(/,| & | feat\.? | ft\. /i)[0]!.trim();
  return remembered(`artist-tags:${artistKey(name)}`, 30 * DAY, () =>
    bySource(
      async () => {
        const r = await call<{ toptags?: { tag?: { name?: string; count?: number }[] } }>("artist.gettoptags", { artist: name, autocorrect: 1 });
        return genreTags(r.toptags?.tag ?? [], name);
      },
      () => brainzArtistTags(name),
    ),
  ).then((tags) => tags.filter(isGenre));
}

// ---- MusicBrainz and ListenBrainz -------------------------------------------------------------------------------

/** MusicBrainz's genres by key ("post punk" -> "post-punk"), kept 30 days; asked again in 10 minutes if it failed. */
let mbGenreMap: { at: number; map: Map<string, string> } | null = null;
async function mbGenres(): Promise<Map<string, string>> {
  if (mbGenreMap && Date.now() - mbGenreMap.at < (mbGenreMap.map.size ? 30 * DAY : 10 * 60_000)) return mbGenreMap.map;
  const names = await remembered("mb-genres", 30 * DAY, () => brainz.genreNames()).catch(() => [] as string[]);
  mbGenreMap = { at: Date.now(), map: new Map(names.map((n) => [tagKey(n), n])) };
  return mbGenreMap.map;
}

/** Last.fm's names for a few genres, as MusicBrainz names them. */
const BRAINZ_NAME: Record<string, string> = { rnb: "r&b", christmas: "christmas music", "hip hop": "hip hop" };

/** A genre as MusicBrainz and ListenBrainz spell it ("post punk" -> "post-punk"). */
async function brainzName(tag: string): Promise<string> {
  const key = tagKey(tag);
  return BRAINZ_NAME[key] ?? (await mbGenres()).get(key) ?? key;
}

/** All the votes an artist's tags got: the better known of two artists with one name. */
const votes = (a: brainz.BrainzArtist) => a.tags.reduce((n, t) => n + t.count, 0);

/**
 * An artist's genres on MusicBrainz: the artist with this name (the better known one when several share it), its
 * tags that MusicBrainz counts as genres, weighted by their votes (the most voted 100).
 */
async function brainzArtistTags(name: string): Promise<Tag[]> {
  const found = (await brainz.artistsNamed(name)).filter((a) => sameName(a.name, name) || a.score >= 95);
  const best = found.sort((x, y) => Number(sameName(y.name, name)) - Number(sameName(x.name, name)) || votes(y) - votes(x) || y.score - x.score)[0];
  if (!best) return [];
  const genres = await mbGenres();
  const tags = best.tags.filter((t) => !genres.size || genres.has(tagKey(t.name)));
  const most = Math.max(1, ...tags.map((t) => t.count));
  return genreTags(
    tags.sort((x, y) => y.count - x.count).map((t) => ({ name: t.name, count: Math.round((100 * t.count) / most) })),
    name,
  );
}

/**
 * A genre's songs: its most listened recordings on ListenBrainz (MusicBrainz's tags), most listened first, with their
 * titles from MusicBrainz; with too few (ListenBrainz not answering, MusicBrainz busy), those MusicBrainz itself has
 * tagged with it. Each song once.
 */
async function brainzTagTracks(tag: string): Promise<TagTrack[]> {
  const name = await brainzName(tag);
  let songs: brainz.BrainzRecording[] = [];
  let error: unknown = null;
  let missing = false;
  try {
    const rows = await brainz.recordingsTagged([name], "OR", 200);
    rows.sort((x, y) => y.percent - x.percent);
    // The 120 most listened: enough for the pages and a radio's pick, 3 searches on MusicBrainz.
    songs = await brainz.recordingsById(rows.slice(0, 120).map((r) => r.id));
    missing = brainz.incomplete.has(songs);
  } catch (e) {
    error = e;
  }
  if (songs.length < 10) {
    try {
      songs = [...songs, ...(await brainz.recordingsTaggedOnMb(name, 100))];
    } catch (e) {
      error ??= e;
    }
  }
  if (!songs.length && error) throw error;
  const seen = new Set<string>();
  const out: TagTrack[] = songs
    .filter((r) => {
      const k = `${plain(r.artist)}|${plain(r.title)}`;
      return !seen.has(k) && !!seen.add(k);
    })
    .map((r) => ({ title: r.title, artist: r.artist, ...(r.album ? { album: r.album } : {}) }));
  if (error || missing) partial.add(out);
  return out;
}

/** Songs tagged with both genres: the middle of a radio from one to the other. */
async function brainzBothTracks(a: string, b: string): Promise<TagTrack[]> {
  const rows = await brainz.recordingsTagged([await brainzName(a), await brainzName(b)], "AND", 100);
  rows.sort((x, y) => y.percent - x.percent);
  return (await brainz.recordingsById(rows.map((r) => r.id))).map((r) => ({ title: r.title, artist: r.artist }));
}

/** A genre's artists: those of its most listened songs (the most songs first), then MusicBrainz's tagged artists. */
async function brainzTagArtists(tag: string, limit: number): Promise<string[]> {
  const [songs, tagged] = await Promise.all([
    tagTracks(tag, 200).catch(() => [] as TagTrack[]),
    brainzName(tag).then((n) => brainz.artistsTagged(n, 100)).catch(() => [] as brainz.BrainzArtist[]),
  ]);
  const count = new Map<string, { name: string; n: number }>();
  for (const s of songs) {
    const k = plain(s.artist);
    count.set(k, { name: count.get(k)?.name ?? s.artist, n: (count.get(k)?.n ?? 0) + 1 });
  }
  const names = [...[...count.values()].sort((x, y) => y.n - x.n).map((x) => x.name), ...tagged.map((a) => a.name)];
  const seen = new Set<string>();
  return names.filter((n) => !seen.has(plain(n)) && !!seen.add(plain(n))).slice(0, limit);
}

/** A genre's albums: the albums its most listened songs come from, the most songs first. */
async function brainzTagAlbums(tag: string, limit: number): Promise<TagTrack[]> {
  const count = new Map<string, { title: string; artist: string; n: number }>();
  for (const s of await tagTracks(tag, 200)) {
    if (!s.album) continue;
    const k = `${plain(s.artist)}|${plain(s.album)}`;
    count.set(k, { title: s.album, artist: s.artist, n: (count.get(k)?.n ?? 0) + 1 });
  }
  return [...count.values()]
    .sort((x, y) => y.n - x.n)
    .slice(0, limit)
    .map(({ title, artist }) => ({ title, artist }));
}

/**
 * Genres to pick from without Last.fm's chart: common ones, as MusicBrainz names them (those it doesn't know are
 * left out once its list is in).
 */
const COMMON_GENRES = [
  "rock", "pop", "electronic", "hip hop", "jazz", "metal", "indie rock", "alternative rock", "punk", "folk", "soul",
  "blues", "classical", "ambient", "house", "techno", "r&b", "reggae", "country", "funk", "disco", "dance-pop",
  "progressive rock", "hard rock", "heavy metal", "death metal", "black metal", "thrash metal", "doom metal",
  "progressive metal", "post-rock", "shoegaze", "dream pop", "synth-pop", "new wave", "post-punk", "grunge", "emo",
  "hardcore punk", "trip hop", "downtempo", "drum and bass", "dubstep", "trance", "idm", "lo-fi", "singer-songwriter",
  "indie pop", "psychedelic rock", "art rock", "garage rock", "k-pop", "j-pop", "latin", "reggaeton", "bossa nova",
  "afrobeat", "gospel", "soundtrack", "canzone d'autore", "italo disco", "chillout",
];

/** The tags of what's known already, without asking Last.fm: for answering at once and asking for the rest after. */
export function knownArtistTags(artist: string): Tag[] | undefined {
  return cacheGet<Tag[]>(`artist-tags:${artistKey(artist)}`, 30 * DAY)?.filter(isGenre);
}

/** Kept tags are checked again when read: a tag added to NOT_GENRES later goes at once, not after 30 days. */
const isGenre = (t: Tag) => !NOT_GENRES.has(t.name);

/** The most used genres, for picking one: Last.fm's "top tags" chart, or common ones MusicBrainz knows. */
export function popularTags(): Promise<string[]> {
  return bySource(
    () =>
      remembered("top-tags", DAY, async () => {
        const r = await call<{ tags?: { tag?: { name?: string }[] } }>("chart.gettoptags", { limit: 100 });
        const keys = (r.tags?.tag ?? []).map((t) => tagKey(String(t.name ?? ""))).filter((k) => k && !NOT_GENRES.has(k) && !/^\d0s$|^\d{4}s?$/.test(k));
        return [...new Set(keys)].slice(0, 60);
      }),
    async () => {
      const genres = await mbGenres();
      return COMMON_GENRES.map(tagKey).filter((k) => !genres.size || genres.has(k));
    },
  );
}

interface Named {
  name?: string;
  artist?: { name?: string } | string;
}
const artistOf = (x: Named) => (typeof x.artist === "string" ? x.artist : (x.artist?.name ?? ""));

/** A genre's most listened artists (names), kept a day. */
export function tagArtists(tag: string, limit = 100): Promise<string[]> {
  return bySource(
    () =>
      remembered(`tag-artists:${tagKey(tag)}:${limit}`, DAY, async () => {
        const r = await call<{ topartists?: { artist?: Named[] } }>("tag.gettopartists", { tag: tagKey(tag), limit });
        return (r.topartists?.artist ?? []).map((a) => String(a.name ?? "")).filter(Boolean);
      }),
    () => remembered(`bz-tag-artists:${tagKey(tag)}:${limit}`, DAY, () => brainzTagArtists(tag, limit)),
  );
}

export interface TagTrack {
  title: string;
  artist: string;
  /** The album it's on (MusicBrainz), for a genre's albums. */
  album?: string;
}

/** A genre's most listened songs, kept a day. */
export function tagTracks(tag: string, limit = 100): Promise<TagTrack[]> {
  return bySource(
    () =>
      remembered(`tag-tracks:${tagKey(tag)}:${limit}`, DAY, async () => {
        const r = await call<{ tracks?: { track?: Named[] } }>("tag.gettoptracks", { tag: tagKey(tag), limit });
        return (r.tracks?.track ?? []).map((t) => ({ title: String(t.name ?? ""), artist: artistOf(t) })).filter((t) => t.title && t.artist);
      }),
    // ListenBrainz's are asked once per genre, as many as it gives: the pages and the radio take what they need.
    () => remembered(`bz-tag-tracks:${tagKey(tag)}`, DAY, () => brainzTagTracks(tag)).then((t) => t.slice(0, limit)),
  );
}

/** Songs of both genres (MusicBrainz and ListenBrainz; with Last.fm the radio finds them through their artists). */
function bothTracks(a: string, b: string): Promise<TagTrack[]> {
  return bySource(
    async () => [],
    () => remembered(`bz-both-tracks:${tagKey(a)}|${tagKey(b)}`, DAY, () => brainzBothTracks(a, b)),
  );
}

/** A genre's most listened albums, kept a day. */
export function tagAlbums(tag: string, limit = 40): Promise<TagTrack[]> {
  return bySource(
    () =>
      remembered(`tag-albums:${tagKey(tag)}:${limit}`, DAY, async () => {
        const r = await call<{ albums?: { album?: Named[] } }>("tag.gettopalbums", { tag: tagKey(tag), limit });
        return (r.albums?.album ?? []).map((a) => ({ title: String(a.name ?? ""), artist: artistOf(a) })).filter((a) => a.title && a.artist);
      }),
    () => brainzTagAlbums(tag, limit),
  );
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

/** YouTube Music searches at once for a genre's songs (each is cached once found). */
const SEARCHES_AT_ONCE = 8;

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

/** Most subscribers on YouTube Music first ("1.2M subscribers" in its own line); those without a count keep their place after. */
function bySubscribers(cards: ArtistCard[]): ArtistCard[] {
  return cards
    .map((c, i) => ({ c, i, n: parseCount(c.info.split("•").slice(1).join(" ")) ?? -1 }))
    .sort((x, y) => y.n - x.n || x.i - y.i)
    .map((x) => x.c);
}

/**
 * The most played songs of these artists on YouTube Music, a few each: a genre's songs when its own list can't be had
 * (MusicBrainz or ListenBrainz failing). What's found is kept as each song's match, so it isn't searched again.
 */
async function songsOfArtists(names: string[], find: Finder, each = 4): Promise<TagTrack[]> {
  const lists = await mapFew(names.slice(0, 15), async (name) => {
    const hits = byPlays((await find.song(name)).filter((h) => h.artist.split(/,|&/).some((a) => sameName(a, name))));
    return hits.slice(0, each).map((h) => {
      cacheSet(`yt-song:${plain(name)}|${plain(h.title)}`, h);
      return { title: h.title, artist: name };
    });
  });
  return lists.flat();
}

/**
 * A genre's songs and artists. Its songs failing or too few, its artists' most played songs take their place; with
 * neither, the songs' error is said (not "unknown genre").
 */
async function songsAndArtists(tag: string, find: Finder, limit: number): Promise<{ tracks: TagTrack[]; artists: string[]; error: unknown }> {
  const [songs, artists] = await Promise.all([
    tagTracks(tag, limit).then(
      (t) => ({ t, e: null as unknown }),
      (e: unknown) => ({ t: [] as TagTrack[], e }),
    ),
    tagArtists(tag, 200).catch(() => [] as string[]),
  ]);
  let tracks = songs.t;
  if (tracks.length < FEWEST_TAGGED && artists.length) tracks = [...tracks, ...(await songsOfArtists(artists, find).catch(() => []))];
  if (!tracks.length && !artists.length && songs.e) throw songs.e;
  return { tracks, artists, error: songs.e };
}

// The genre's artists and songs, found on YouTube Music and ordered by what it counts: subscribers, plays.
export const genreArtistsOf = (tag: string, find: Finder, n = 36) =>
  tagArtists(tag, 60).then((names) => mapFew(names.slice(0, n + 8), (name) => findArtist(name, find)).then((a) => bySubscribers(a).slice(0, n)));

export async function genreSongsOf(tag: string, find: Finder, n = 30): Promise<Track[]> {
  const { tracks } = await songsAndArtists(tag, find, 60);
  return byPlays(await mapFew(tracks.slice(0, n + 10), (t) => findSong(t, find), SEARCHES_AT_ONCE)).slice(0, n);
}

/** The genre's albums; their list failing or empty, the albums of its first artists on YouTube Music. */
export async function genreAlbumsOf(tag: string, find: Finder, n = 18): Promise<AlbumCard[]> {
  let failed: unknown = null;
  const list = await tagAlbums(tag, 40).catch((e: unknown) => {
    failed = e;
    return [] as TagTrack[];
  });
  const found = await mapFew(list.slice(0, n + 6), (a) => findAlbum(a, find));
  if (found.length >= Math.min(6, n)) return found.slice(0, n);
  const artists = await tagArtists(tag, 60).catch(() => [] as string[]);
  const seen = new Set(found.map((a) => a.id));
  const more = await mapFew(artists.slice(0, 10), async (name) =>
    (await find.albums(name)).filter((a) => !!a.artist && sameName(a.artist, name) && !seen.has(a.id)).slice(0, 2),
  );
  const all = [...found, ...more.flat().filter((a) => !seen.has(a.id) && !!seen.add(a.id))];
  if (!all.length && failed) throw failed;
  return all.slice(0, n);
}

// ---- Genres of a list of artists (the statistics) ---------------------------------------------------------------

/** Lookups going at once: Last.fm takes about 5 questions a second, MusicBrainz 1. */
const lookupsAtOnce = () => (lastfmInUse() ? 20 : 6);
/** Artists being looked up now, and those whose lookup failed lately (no genres shown, not asked again for a while). */
const looking = new Set<string>();
const failedAt = new Map<string, number>();
const RETRY_FAILED_MS = 10 * 60_000;

/**
 * The genres of these artists: what's known, at once, and the names still to look up (`pending`). The lookups go on
 * in the background, a few at a time (lookupsAtOnce): the app asks again while some are pending. One that fails
 * (MusicBrainz busy, an unknown name) counts as an artist without genres for 10 minutes, so it isn't pending forever.
 */
export async function tagsOfArtists(names: string[]): Promise<{ tags: Record<string, Tag[]>; pending: string[] }> {
  const tags: Record<string, Tag[]> = {};
  const missing: string[] = [];
  for (const name of [...new Set(names)].slice(0, 200)) {
    const known = knownArtistTags(name);
    if (known) tags[name] = known;
    else if (Date.now() - (failedAt.get(artistKey(name)) ?? 0) < RETRY_FAILED_MS) tags[name] = [];
    else missing.push(name);
  }
  for (const name of missing) {
    if (looking.size >= lookupsAtOnce()) break;
    const k = artistKey(name);
    if (looking.has(k)) continue;
    looking.add(k);
    // Not kept (an error, or MusicBrainz answered only in part): a failure.
    void artistTags(name)
      .then(
        () => !knownArtistTags(name) && failedAt.set(k, Date.now()),
        () => failedAt.set(k, Date.now()),
      )
      .finally(() => looking.delete(k));
  }
  return { tags, pending: missing };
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
 * A genre is anything listeners tag with: a word with no songs tagged ("akijaohgoadsg", a typo) is no genre to go to.
 * Refused, rather than a radio that quietly ignores it. Few found because a source failed isn't that: what was found
 * plays; nothing found, the source's error is said.
 */
const FEWEST_TAGGED = 5;
function known(name: string, got: { tracks: unknown[]; artists: unknown[]; error: unknown }) {
  if (got.tracks.length >= FEWEST_TAGGED || got.artists.length >= FEWEST_TAGGED) return;
  if (got.error && got.tracks.length) return;
  throw got.error ?? new HttpError(404, msg("unknownGenre", { genre: name.trim() }));
}

export async function genreRadio(from: string, to: string | null, find: Finder, n = 30, mode: RadioMode = "fade"): Promise<GenreRadio> {
  const a = tagKey(from);
  const b = to ? tagKey(to) : null;
  const used = new Map<string, number>();
  const lastArtist = { v: "" };
  // Some songs aren't on YouTube Music: a few more are asked for than kept.
  const extra = (k: number) => Math.ceil(k * 1.4);
  // Both genres asked at once: each waits on MusicBrainz's queue (one a second).
  const [gotA, gotB] = await Promise.all([songsAndArtists(a, find, 150), b && b !== a ? songsAndArtists(b, find, 150) : null]);
  known(from, gotA);
  const { tracks: tracksA, artists: artistsA } = gotA;
  if (!b || b === a) {
    const found = await mapFew(spread(shuffle(tracksA), extra(n), used, lastArtist), (t) => findSong(t, find), SEARCHES_AT_ONCE);
    return { from: a, to: null, tracks: found.slice(0, n) };
  }
  if (!gotB) throw new HttpError(404, msg("unknownGenre", { genre: to!.trim() }));
  known(to!, gotB);
  const { tracks: tracksB, artists: artistsB } = gotB;
  const inA = new Set([...artistsA, ...tracksA.map((t) => t.artist)].map(plain));
  const inB = new Set([...artistsB, ...tracksB.map((t) => t.artist)].map(plain));
  // Songs by artists of both, and songs tagged with both (MusicBrainz and ListenBrainz).
  const tagged = await bothTracks(a, b).catch(() => [] as TagTrack[]);
  const sameSong = new Set<string>();
  const both = [...tagged, ...[...tracksA, ...tracksB].filter((t) => inA.has(plain(t.artist)) && inB.has(plain(t.artist)))].filter((t) => {
    const k = `${plain(t.artist)}|${plain(t.title)}`;
    return !sameSong.has(k) && !!sameSong.add(k);
  });
  const onlyA = tracksA.filter((t) => !inB.has(plain(t.artist)));
  const onlyB = tracksB.filter((t) => !inA.has(plain(t.artist)));
  if (mode === "mix") {
    // Songs that lean towards `to` while still near `from`: the artists of both first, the rest of `to` after.
    const near = spread(shuffle(both), extra(Math.round(n / 2)), used, lastArtist);
    const far = spread(shuffle(onlyB), extra(n), used, lastArtist);
    const found = await mapFew([...near, ...far], (t) => findSong(t, find), SEARCHES_AT_ONCE);
    return { from: a, to: b, tracks: found.slice(0, n) };
  }
  // A third each: `from` only, artists of both, `to` only. With few artists in both, the two ends take their place.
  const want = { first: Math.round(n * 0.35), middle: Math.round(n * 0.3) };
  // The three parts picked first, then searched on YouTube Music together (one after the other took long).
  const pickFirst = spread(shuffle(onlyA), extra(want.first), used, lastArtist);
  const pickMiddle = spread(shuffle(both), extra(want.middle), used, lastArtist);
  const pickLast = spread(shuffle(onlyB), extra(n - want.first - want.middle) + 4, used, lastArtist);
  const [first, middle, last] = await Promise.all(
    [pickFirst, pickMiddle, pickLast].map((list) => mapFew(list, (t) => findSong(t, find), SEARCHES_AT_ONCE)),
  );
  const head = first.slice(0, want.first);
  const mid = middle.slice(0, want.middle);
  const rest = n - head.length - mid.length;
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
  const out: AnyGenre[] = yt.map((g) => ({ name: g.name, id: g.id, tag: genresEnabled() ? tagOfYtName(g.english) : null }));
  if (!genresEnabled()) return out;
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
    return { name: g?.name ?? "", id: given.id, tag: genresEnabled() && g ? tagOfYtName(g.english) : null };
  }
  const tag = tagKey(given.tag ?? "");
  const g = yt.find((x) => tagOfYtName(x.english) === tag || tagKey(x.english) === tag || tagKey(x.name) === tag);
  return { name: g?.name ?? tagName(tag), id: g?.id ?? null, tag: tag || null };
}
