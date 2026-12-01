/**
 * Genres without a key: MusicBrainz (what artists and recordings are tagged with, voted by its editors) and
 * ListenBrainz (how much each recording is listened to). Free and open, for non-commercial use: MusicBrainz's tags
 * and genres are CC BY-NC-SA. Last.fm, since December 2026, takes only keys of Last.fm Pro accounts.
 *
 * MusicBrainz takes about one request a second from an address, and wants to know which app asks (User-Agent):
 * requests are spaced, one at a time. ListenBrainz answers recordings by tag with no token, as MusicBrainz ids only;
 * their titles and artists are asked to MusicBrainz, many in one search.
 *
 * Plain fetch (config.fetch where the app has one: the phone's HTTP stack, the Windows client's main process), so
 * the phone and the desktop app run it too.
 */

import { config } from "./config.js";
import { msg } from "./i18n.js";
import { HttpError } from "./types.js";

const MB = "https://musicbrainz.org/ws/2";
const LB = "https://api.listenbrainz.org/1";
/** Who asks, as MusicBrainz wants: the app, its version, where to find it. */
const AGENT = "Musike/1.5 ( https://github.com/yourboiava/musike )";
const TIMEOUT_MS = 15_000;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** A time limit where the platform has one (not Safari before 16, an iPhone on iOS 15). */
const timeout = () => (typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(TIMEOUT_MS) : undefined);

/** Requests started no closer than `gapMs`, in the order asked. */
function spaced(gapMs: number) {
  let next = 0;
  let queue: Promise<void> = Promise.resolve();
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const turn = queue.then(async () => {
      const wait = next - Date.now();
      if (wait > 0) await sleep(wait);
      next = Date.now() + gapMs;
    });
    queue = turn.catch(() => {});
    return turn.then(fn);
  };
}

const musicbrainz = spaced(1100);
const listenbrainz = spaced(250);

async function getJson<T>(url: URL, gate: ReturnType<typeof spaced>, source: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await gate(() =>
      (config.fetch ?? fetch)(url, {
        headers: { "user-agent": AGENT, accept: "application/json" },
        signal: timeout(),
      }),
    ).catch(() => null);
    // 503: MusicBrainz's "too fast" (shared address, another app): once more, a little later.
    if ((res?.status === 503 || res?.status === 429) && attempt < 2) {
      await sleep(2000 * (attempt + 1));
      continue;
    }
    if (!res?.ok) throw new HttpError(502, msg("brainzFailed", { source, detail: String(res?.status ?? "no answer") }));
    return (await res.json()) as T;
  }
}

/** A phrase for MusicBrainz's search (Lucene): in quotes, with its own quotes and backslashes escaped. */
const phrase = (s: string) => `"${s.replace(/[\\"]/g, "\\$&")}"`;

export interface BrainzTag {
  name: string;
  count: number;
}

export interface BrainzArtist {
  id: string;
  name: string;
  score: number;
  tags: BrainzTag[];
}

interface MbArtist {
  id?: string;
  name?: string;
  score?: number | string;
  tags?: { name?: string; count?: number }[];
  aliases?: { name?: string }[];
}

const artistOf = (a: MbArtist): BrainzArtist => ({
  id: String(a.id ?? ""),
  name: String(a.name ?? ""),
  score: Number(a.score) || 0,
  tags: (a.tags ?? []).map((t) => ({ name: String(t.name ?? ""), count: Number(t.count) || 0 })).filter((t) => t.name && t.count > 0),
});

/** Artists named so (or with that alias), best match first, each with its tags and their votes. */
export async function artistsNamed(name: string, limit = 5): Promise<BrainzArtist[]> {
  const url = new URL(`${MB}/artist`);
  url.searchParams.set("query", `artist:${phrase(name)} OR alias:${phrase(name)}`);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("fmt", "json");
  const r = await getJson<{ artists?: MbArtist[] }>(url, musicbrainz, "MusicBrainz");
  return (r.artists ?? []).map(artistOf).filter((a) => a.name);
}

/** Artists tagged with a genre, the most voted first (MusicBrainz's search scores how well the tag fits). */
export async function artistsTagged(tag: string, limit = 100): Promise<BrainzArtist[]> {
  const url = new URL(`${MB}/artist`);
  url.searchParams.set("query", `tag:${phrase(tag)}`);
  url.searchParams.set("limit", String(Math.min(100, limit)));
  url.searchParams.set("fmt", "json");
  const r = await getJson<{ artists?: MbArtist[] }>(url, musicbrainz, "MusicBrainz");
  return (r.artists ?? []).map(artistOf).filter((a) => a.name);
}

export interface TaggedRecording {
  id: string;
  /** ListenBrainz's popularity, as a percentile (100: the most listened). */
  percent: number;
}

/**
 * Recordings tagged with these genres (all of them with "AND", any with "OR"), from ListenBrainz, in a popularity
 * window (percentiles). Ids only.
 */
export async function recordingsTagged(tags: string[], operator: "AND" | "OR", count: number, popBegin = 0, popEnd = 100): Promise<TaggedRecording[]> {
  const url = new URL(`${LB}/lb-radio/tags`);
  for (const t of tags) url.searchParams.append("tag", t);
  url.searchParams.set("operator", operator);
  url.searchParams.set("pop_begin", String(popBegin));
  url.searchParams.set("pop_end", String(popEnd));
  url.searchParams.set("count", String(count));
  const r = await getJson<unknown>(url, listenbrainz, "ListenBrainz");
  // A list of {percent, recording_mbid, source, tag_count}; wrapped, in case it ever is.
  const rows = (Array.isArray(r) ? r : ((r as { payload?: unknown; recordings?: unknown })?.payload ?? (r as { recordings?: unknown })?.recordings ?? [])) as {
    recording_mbid?: string;
    percent?: number;
  }[];
  const seen = new Set<string>();
  const out: TaggedRecording[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = String(row?.recording_mbid ?? "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, percent: Number(row.percent) || 0 });
  }
  return out;
}

export interface BrainzRecording {
  id: string;
  title: string;
  /** The first credited artist: the name YouTube Music lists it under. */
  artist: string;
  /** The album it came out on, when there is one (an official album first). */
  album: string | null;
}

interface MbRecording {
  id?: string;
  title?: string;
  "artist-credit"?: { name?: string; artist?: { name?: string } }[];
  releases?: { title?: string; status?: string; "release-group"?: { title?: string; "primary-type"?: string; "secondary-types"?: string[] } }[];
}

function albumOf(r: MbRecording): string | null {
  const releases = r.releases ?? [];
  const album = (x: (typeof releases)[number]) => x["release-group"]?.["primary-type"] === "Album" && !(x["release-group"]?.["secondary-types"] ?? []).length;
  const best = releases.find((x) => album(x) && x.status === "Official") ?? releases.find(album);
  return best ? String(best["release-group"]?.title ?? best.title ?? "") || null : null;
}

/** Titles and artists of recordings, by id: 40 to a search, in the order given. */
export async function recordingsById(ids: string[]): Promise<BrainzRecording[]> {
  const found = new Map<string, BrainzRecording>();
  for (let i = 0; i < ids.length; i += 40) {
    const chunk = ids.slice(i, i + 40);
    const url = new URL(`${MB}/recording`);
    url.searchParams.set("query", chunk.map((id) => `rid:${phrase(id)}`).join(" OR "));
    url.searchParams.set("limit", "100");
    url.searchParams.set("fmt", "json");
    const r = await getJson<{ recordings?: MbRecording[] }>(url, musicbrainz, "MusicBrainz");
    for (const rec of r.recordings ?? []) {
      const id = String(rec.id ?? "");
      const credit = rec["artist-credit"]?.[0];
      const artist = String(credit?.name ?? credit?.artist?.name ?? "");
      const title = String(rec.title ?? "");
      if (id && title && artist && !found.has(id)) found.set(id, { id, title, artist, album: albumOf(rec) });
    }
  }
  return ids.flatMap((id) => (found.has(id) ? [found.get(id)!] : []));
}

/** MusicBrainz's list of genres (a couple of thousand names, "post-punk", "trip hop", "canzone d'autore"...). */
export async function genreNames(): Promise<string[]> {
  const url = new URL(`${MB}/genre/all`);
  url.searchParams.set("fmt", "txt");
  const res = await musicbrainz(() =>
    (config.fetch ?? fetch)(url, { headers: { "user-agent": AGENT }, signal: timeout() }),
  ).catch(() => null);
  if (!res?.ok) throw new HttpError(502, msg("brainzFailed", { source: "MusicBrainz", detail: String(res?.status ?? "no answer") }));
  const text = await res.text();
  // Plain text, a name a line; JSON if it ever answers so.
  if (text.trimStart().startsWith("{")) {
    const j = JSON.parse(text) as { genres?: { name?: string }[] };
    return (j.genres ?? []).map((g) => String(g.name ?? "")).filter(Boolean);
  }
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}
