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
const AGENT = "Musikava/1.0.0 ( https://github.com/yourboiava/musikava )";
const TIMEOUT_MS = 15_000;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** A time limit where the platform has one (not Safari before 16, an iPhone on iOS 15). */
const timeout = () => (typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(TIMEOUT_MS) : undefined);

/**
 * Requests started no closer than `gapMs`, in the order asked. `pause(ms)`: the next one (and those after it) not
 * before then, when the service says it's asked too much.
 */
function spaced(gapMs: number) {
  let next = 0;
  let queue: Promise<void> = Promise.resolve();
  const gate = <T>(fn: () => Promise<T>): Promise<T> => {
    const turn = queue.then(async () => {
      for (let wait = next - Date.now(); wait > 0; wait = next - Date.now()) await sleep(wait);
      next = Date.now() + gapMs;
    });
    queue = turn.catch(() => {});
    return turn.then(fn);
  };
  gate.pause = (ms: number) => {
    next = Math.max(next, Date.now() + ms);
  };
  return gate;
}

const musicbrainz = spaced(1100);
const listenbrainz = spaced(250);

/**
 * 503 (MusicBrainz) or 429: asked too much from this address, by Musikava or by others sharing it (a VPN's exit).
 * The whole queue waits (what the service says, or 2, 4, 8 seconds), then this request is asked again.
 */
const RETRIES = 3;
const busy = (status: number | undefined) => status === 503 || status === 429;
function waitAfter(res: Response, attempt: number): number {
  const said = Number(res.headers.get("retry-after"));
  return Number.isFinite(said) && said > 0 ? Math.min(said, 30) * 1000 : 2000 * 2 ** attempt;
}

async function getJson<T>(url: URL, gate: ReturnType<typeof spaced>, source: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await gate(() =>
      (config.fetch ?? fetch)(url, {
        headers: { "user-agent": AGENT, accept: "application/json" },
        signal: timeout(),
      }),
    ).catch(() => null);
    if (res && busy(res.status) && attempt < RETRIES) {
      const wait = waitAfter(res, attempt);
      gate.pause(wait);
      await sleep(wait);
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

function recordingOf(rec: MbRecording): BrainzRecording | null {
  const id = String(rec.id ?? "");
  const credit = rec["artist-credit"]?.[0];
  const artist = String(credit?.name ?? credit?.artist?.name ?? "");
  const title = String(rec.title ?? "");
  return id && title && artist ? { id, title, artist, album: albumOf(rec) } : null;
}

/** Answers missing some of what was asked (a search failed): to use, not to keep. */
export const incomplete = new WeakSet<object>();

/**
 * Titles and artists of recordings, by id: 40 to a search, in the order given. A search that fails leaves its 40
 * out, not the others (the answer is `incomplete`); all failing, the error is said.
 */
export async function recordingsById(ids: string[]): Promise<BrainzRecording[]> {
  const found = new Map<string, BrainzRecording>();
  let failed: unknown = null;
  for (let i = 0; i < ids.length; i += 40) {
    const chunk = ids.slice(i, i + 40);
    const url = new URL(`${MB}/recording`);
    url.searchParams.set("query", chunk.map((id) => `rid:${phrase(id)}`).join(" OR "));
    url.searchParams.set("limit", "100");
    url.searchParams.set("fmt", "json");
    try {
      const r = await getJson<{ recordings?: MbRecording[] }>(url, musicbrainz, "MusicBrainz");
      for (const rec of r.recordings ?? []) {
        const one = recordingOf(rec);
        if (one && !found.has(one.id)) found.set(one.id, one);
      }
    } catch (e) {
      failed = e;
    }
  }
  if (!found.size && failed) throw failed;
  const out = ids.flatMap((id) => (found.has(id) ? [found.get(id)!] : []));
  if (failed) incomplete.add(out);
  return out;
}

/** Recordings tagged with a genre on MusicBrainz itself (no popularity: how well the tag fits), with their titles. */
export async function recordingsTaggedOnMb(tag: string, limit = 100): Promise<BrainzRecording[]> {
  const url = new URL(`${MB}/recording`);
  url.searchParams.set("query", `tag:${phrase(tag)}`);
  url.searchParams.set("limit", String(Math.min(100, limit)));
  url.searchParams.set("fmt", "json");
  const r = await getJson<{ recordings?: MbRecording[] }>(url, musicbrainz, "MusicBrainz");
  return (r.recordings ?? []).map(recordingOf).filter((x): x is BrainzRecording => !!x);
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

/** A release (album, EP, single) as MusicBrainz knows it: its title and the year it first came out. */
export interface BrainzRelease {
  title: string;
  year: number;
}

/** Up to this many of an artist's releases (two pages of MusicBrainz's browse). */
const MAX_RELEASES = 200;

/** Every release group of an artist (MusicBrainz id), with the year of its first release. */
export async function releasesOf(artistId: string): Promise<BrainzRelease[]> {
  const out: BrainzRelease[] = [];
  for (let offset = 0; offset < MAX_RELEASES; offset += 100) {
    const url = new URL(`${MB}/release-group`);
    url.searchParams.set("artist", artistId);
    url.searchParams.set("limit", "100");
    url.searchParams.set("offset", String(offset));
    url.searchParams.set("fmt", "json");
    const r = await getJson<{ "release-group-count"?: number; "release-groups"?: { title?: string; "first-release-date"?: string }[] }>(
      url,
      musicbrainz,
      "MusicBrainz",
    );
    for (const g of r["release-groups"] ?? []) {
      const year = Number(/^\d{4}/.exec(g["first-release-date"] ?? "")?.[0]);
      if (g.title && year) out.push({ title: g.title, year });
    }
    if ((r["release-group-count"] ?? 0) <= offset + 100) break;
  }
  return out;
}
