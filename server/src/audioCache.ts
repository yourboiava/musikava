import { existsSync } from "node:fs";
import { mkdir, open, rename, rm, utimes } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { config } from "./config.js";
import { invalidate, pruneCache, resolveAudio, type StreamFormat } from "./ytdlp.js";

/**
 * The audio of the tracks coming next in a queue, fetched ahead into the cache: the player asks for it as a track
 * starts (POST /api/prefetch/:id/audio), and the stream route then serves the file from disk. The next track starts
 * at once, seeks without asking YouTube, and doesn't depend on a URL that expires or is held back.
 */

/** A long mix isn't kept: the cache is for songs (a 5-minute track is about 5 MB). */
const MAX_BYTES = 60 * 1024 * 1024;
/** Asked in pieces, like a player does: some YouTube clients cut off a single request for a whole file. */
const PIECE = 4 * 1024 * 1024;
/** A held-back URL answers 403 at first (see stream.ts): retried this long. */
const HOLD_MS = 30_000;
/** Downloads at once: a few tracks ahead is all a queue needs, and the playing track's stream comes first. */
const AT_ONCE = 2;
/** Downloads waiting their turn: a queue needs a few; more are refused rather than piling up. */
const MAX_WAITING = 20;

const fileOf = (id: string, ext: string) => path.join(config.cacheDir, `${id}.audio.${ext}`);
const extFor = (mime: string) => (mime.includes("webm") ? "webm" : "m4a");

/** The track's audio in the cache, marked as just used; or null. */
export function cachedAudio(id: string): { file: string; mime: string } | null {
  for (const ext of ["m4a", "webm"]) {
    const file = fileOf(id, ext);
    if (!existsSync(file)) continue;
    const now = new Date();
    utimes(file, now, now).catch(() => {});
    return { file, mime: ext === "webm" ? "audio/webm" : "audio/mp4" };
  }
  return null;
}

const jobs = new Map<string, Promise<void>>();
let running = 0;
const waiting: (() => void)[] = [];

async function turn(): Promise<() => void> {
  if (running < AT_ONCE) running++;
  else await new Promise<void>((go) => waiting.push(go));
  return () => {
    const next = waiting.shift();
    if (next) next();
    else running--;
  };
}

/** Fetches the track's audio into the cache, once (asked again meanwhile, the same download). */
export function cacheAudio(id: string): Promise<void> {
  if (cachedAudio(id)) return Promise.resolve();
  const inflight = jobs.get(id);
  if (inflight) return inflight;
  if (waiting.length >= MAX_WAITING) return Promise.reject(new Error("too many tracks waiting to be fetched ahead"));
  const job = (async () => {
    const done = await turn();
    try {
      if (cachedAudio(id)) return;
      await mkdir(config.cacheDir, { recursive: true });
      try {
        await fetchInto(id, await resolveAudio(id));
      } catch (err) {
        if (!(err instanceof Refused)) throw err;
        // The URL stopped working (expired, or refused on this connection): a fresh one, once.
        invalidate(id);
        await fetchInto(id, await resolveAudio(id));
      }
      pruneCache().catch(() => {});
    } finally {
      done();
    }
  })().finally(() => jobs.delete(id));
  jobs.set(id, job);
  return job;
}

class Refused extends Error {}

async function fetchInto(id: string, fmt: StreamFormat): Promise<void> {
  const ext = extFor(fmt.mime);
  const tmp = path.join(config.cacheDir, `${id}.audio.part`);
  const out = await open(tmp, "w");
  try {
    const deadline = Date.now() + HOLD_MS;
    let at = 0;
    let total = Infinity;
    while (at < total) {
      const res = await fetch(fmt.url, {
        headers: { ...fmt.headers, Range: `bytes=${at}-${at + PIECE - 1}` },
        signal: AbortSignal.timeout(60_000),
      });
      if ((res.status === 403 || res.status === 410) && at === 0 && Date.now() < deadline) {
        await res.body?.cancel();
        await sleep(500);
        continue;
      }
      if (res.status === 403 || res.status === 410) {
        await res.body?.cancel();
        throw new Refused(`HTTP ${res.status}`);
      }
      if (res.status !== 200 && res.status !== 206) {
        await res.body?.cancel();
        throw new Error(`HTTP ${res.status}`);
      }
      const whole = /\/(\d+)\s*$/.exec(res.headers.get("content-range") ?? "")?.[1];
      total = Number(whole ?? res.headers.get("content-length") ?? NaN);
      if (!(total > 0)) total = Infinity;
      if (total > MAX_BYTES) {
        await res.body?.cancel();
        throw new Error("too long to keep");
      }
      const piece = Buffer.from(await res.arrayBuffer());
      if (!piece.length) throw new Error("empty answer");
      await out.write(piece);
      at += piece.length;
      // The whole file in one answer (no ranges), or its length unknown: that's all there is.
      if (res.status === 200 || total === Infinity) break;
    }
    await out.close();
    await rename(tmp, fileOf(id, ext));
  } catch (err) {
    await out.close().catch(() => {});
    await rm(tmp, { force: true });
    throw err;
  }
}

/**
 * The first bytes of a track someone is about to play (a finger on its row, the mouse resting on it): resolved and
 * asked from YouTube right then, so the tap's stream starts from what has already come (YouTube's first answer takes
 * 0.2 to 1.5 s, more when it holds the stream back). Kept a minute, the latest few.
 */
const HEAD_BYTES = 512 * 1024;
const HEAD_MS = 60_000;
const HEADS_MAX = 8;

export interface Head {
  fmt: StreamFormat;
  /** The whole file's length. */
  total: number;
  /** How many bytes the head holds once complete. */
  size: number;
  /** What has come so far, in order. */
  chunks: Buffer[];
  received: number;
  /** Set when the head is complete, or failed. */
  end: { error?: Error } | null;
  /** Called when more has come (or the end). */
  waiting: Set<() => void>;
}

const heads = new Map<string, Promise<Head | null>>();

export function warmAudio(id: string): void {
  if (heads.has(id) || cachedAudio(id)) return;
  const job = fetchHead(id).catch(() => null);
  heads.set(id, job);
  setTimeout(() => heads.get(id) === job && heads.delete(id), HEAD_MS).unref();
  // The oldest go first (a Map keeps the order they came in).
  for (const old of heads.keys()) {
    if (heads.size <= HEADS_MAX) break;
    heads.delete(old);
  }
}

/** The track's head when it was warmed (waits for YouTube's answer while it's on the way), or null. */
export async function headOf(id: string): Promise<Head | null> {
  const head = await heads.get(id);
  return head && !head.end?.error ? head : null;
}

/** Resolves with the head as soon as YouTube answers; its bytes keep coming in after. */
async function fetchHead(id: string): Promise<Head | null> {
  const fmt = await resolveAudio(id);
  const deadline = Date.now() + HOLD_MS;
  for (;;) {
    const res = await fetch(fmt.url, { headers: { ...fmt.headers, Range: `bytes=0-${HEAD_BYTES - 1}` }, signal: AbortSignal.timeout(30_000) });
    if (res.status === 403 && Date.now() < deadline) {
      await res.body?.cancel();
      await sleep(500);
      continue;
    }
    const total = Number(/\/(\d+)\s*$/.exec(res.headers.get("content-range") ?? "")?.[1]);
    if (res.status !== 206 || !(total > 0) || !res.body) {
      await res.body?.cancel();
      return null;
    }
    const head: Head = { fmt, total, size: Math.min(HEAD_BYTES, total), chunks: [], received: 0, end: null, waiting: new Set() };
    const tell = () => {
      for (const go of head.waiting) go();
      head.waiting.clear();
    };
    void (async () => {
      try {
        for await (const chunk of res.body!) {
          head.chunks.push(Buffer.from(chunk));
          head.received += chunk.length;
          tell();
        }
        head.end = head.received >= head.size ? {} : { error: new Error("cut short") };
      } catch (e) {
        head.end = { error: e as Error };
      }
      tell();
    })();
    return head;
  }
}
