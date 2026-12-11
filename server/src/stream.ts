import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import type { FastifyReply, FastifyRequest } from "fastify";
import { msg } from "./i18n.js";
import type { Head } from "./audioCache.js";
import { HttpError } from "./types.js";
import { directAudioStream, invalidate, resolveAudio, resolveStreams, type StreamFormat } from "./ytdlp.js";

const PASS_HEADERS = ["content-length", "content-range", "accept-ranges", "last-modified"];

/**
 * A held-back URL answers 403 and then starts working, so a 403 is retried every half second: the track starts
 * as soon as YouTube serves it. Resolving again sooner would only return a new URL that is held back just the same.
 * A 403 is a tiny response on a kept-alive connection.
 *
 * yt-dlp's `available_at` isn't waited for as such: measured on a home connection, YouTube served the URL about
 * 2 s before the time it gave, and it also holds back URLs it gives no time for. It only stretches how long the
 * retries go on (past the usual 15 s, up to 60 s).
 */
const HOLD_POLL_MS = 500;
const HOLD_MIN_MS = 15_000;
const HOLD_MAX_MS = 60_000;

/**
 * A track that takes longer than this to start is logged as a warning (seen with the default LOG_LEVEL), with where
 * the time went: resolving it (yt-dlp, or the direct audio) or YouTube's answer, held back included. Behind a VPN
 * YouTube holds streams back far more often than on a home connection.
 */
const SLOW_START_MS = 3000;
/**
 * YouTube serves one big range at about twice real time (an hour-long podcast kept buffering), and a 10 MB range at
 * full speed: the bytes are asked for in pieces of this size, as yt-dlp does, and sent on as one response.
 */
export const PIECE_BYTES = 10 * 1024 * 1024;

/** The range asked of YouTube for a client's Range header (none: from the start); null when it can't be split. */
export function firstPiece(range: string | undefined, piece = PIECE_BYTES): { start: number; end?: number; header: string } | null {
  if (range === undefined) return { start: 0, header: `bytes=0-${piece - 1}` };
  const m = /^bytes=(\d+)-(\d*)$/.exec(range.trim());
  if (!m) return null; // a suffix ("bytes=-500") or several ranges: passed on as they are
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : undefined;
  return { start, end, header: `bytes=${start}-${Math.min(end ?? Infinity, start + piece - 1)}` };
}

/** "bytes 0-10485759/65000000" as numbers; null for anything else. */
export function contentRange(value: string | null): { from: number; to: number; total: number } | null {
  const m = value ? /^bytes (\d+)-(\d+)\/(\d+)$/.exec(value.trim()) : null;
  return m ? { from: Number(m[1]), to: Number(m[2]), total: Number(m[3]) } : null;
}

/** Until when a 403 is retried on this URL. */
function holdDeadline(fmt: StreamFormat): number {
  const now = Date.now();
  const announced = (fmt.availableAt ?? 0) + 5_000;
  return Math.min(Math.max(now + HOLD_MIN_MS, announced), now + HOLD_MAX_MS);
}

/**
 * Proxies a googlevideo stream, forwarding Range so the browser can seek natively.
 * googlevideo URLs are bound to the IP that resolved them, so the bytes must flow through this server.
 */
export async function proxyStream(req: FastifyRequest, reply: FastifyReply, id: string, kind: "audio" | "video") {
  const started = Date.now();
  const spent = { resolveMs: 0, youtubeMs: 0, heldMs: 0 };
  const steps: string[] = [];
  const pick = async (fresh: boolean): Promise<StreamFormat> => {
    const t = Date.now();
    try {
      // First try: the quickest audio source configured. After a refusal: a fresh yt-dlp resolution.
      if (kind === "audio" && !fresh) return await resolveAudio(id);
      if (fresh) invalidate(id);
      const resolved = await resolveStreams(id);
      const fmt = kind === "audio" ? resolved.audio : resolved.video;
      if (!fmt) throw new HttpError(404, msg("noSdVideo"));
      return fmt;
    } finally {
      spent.resolveMs += Date.now() - t;
      steps.push(fresh ? "resolved again" : "resolved");
    }
  };

  const controller = new AbortController();
  reply.raw.on("close", () => {
    if (!reply.raw.writableFinished) controller.abort();
  });

  const asked = typeof req.headers.range === "string" ? req.headers.range : undefined;
  const piece = firstPiece(asked);
  const request = async (fmt: StreamFormat) => {
    const headers: Record<string, string> = { ...fmt.headers };
    const range = piece?.header ?? asked;
    if (range) headers.Range = range;
    return fetch(fmt.url, { headers, signal: controller.signal });
  };

  /** Requests the URL, retrying while YouTube answers 403 (held back). */
  const fetchServed = async (fmt: StreamFormat) => {
    const asked = Date.now();
    const deadline = holdDeadline(fmt);
    let res = await request(fmt);
    let heldSince = 0;
    while (res.status === 403 && Date.now() < deadline) {
      heldSince ||= Date.now();
      await res.body?.cancel();
      await sleep(HOLD_POLL_MS, undefined, { signal: controller.signal });
      res = await request(fmt);
    }
    if (heldSince) spent.heldMs += Date.now() - heldSince;
    spent.youtubeMs += Date.now() - asked;
    steps.push(`${fmt.formatId === "direct" ? "direct" : "yt-dlp"} ${res.status}`);
    if (res.ok && Date.now() - asked > 1_000) {
      req.log.info({ videoId: id, heldMs: Date.now() - asked }, "YouTube held the stream back");
    }
    return res;
  };

  let fmt = await pick(false);
  let upstream = await fetchServed(fmt);
  const refused = () => upstream.status === 403 || upstream.status === 410;
  // Audio from yt-dlp still refused: on some connections (bot check, VPN) YouTube accepts the resolution and not
  // the bytes. Asking it for the audio directly takes about half a second and isn't held back, so it goes first.
  if (kind === "audio" && fmt.formatId !== "direct" && refused()) {
    const t = Date.now();
    const direct = await directAudioStream(id);
    spent.resolveMs += Date.now() - t;
    steps.push("direct audio asked");
    if (direct) {
      await upstream.body?.cancel();
      fmt = direct;
      upstream = await fetchServed(fmt);
    }
  }
  // Expired or rejected URL: resolve again once.
  if (refused()) {
    await upstream.body?.cancel();
    fmt = await pick(true);
    upstream = await fetchServed(fmt);
  }
  if (!upstream.ok || !upstream.body) {
    req.log.warn(
      { videoId: id, kind, status: upstream.status, format: fmt.formatId, totalMs: Date.now() - started, ...spent, steps: steps.join(", ") },
      "YouTube refused the stream",
    );
    throw new HttpError(502, msg("streamRefused", { status: upstream.status }), "maybe_outdated");
  }

  const totalMs = Date.now() - started;
  if (totalMs > SLOW_START_MS) {
    req.log.warn({ videoId: id, kind, totalMs, ...spent, steps: steps.join(", "), range: req.headers.range ?? "" }, "slow stream start");
  }

  reply.header("content-type", fmt.mime);
  reply.header("cache-control", "no-store");
  reply.header("accept-ranges", "bytes");
  const got = upstream.status === 206 ? contentRange(upstream.headers.get("content-range")) : null;
  if (piece && got) {
    // Asked in pieces: the client gets the whole range it asked for (or the whole file) as one response.
    const last = Math.min(piece.end ?? got.total - 1, got.total - 1);
    reply.code(asked ? 206 : 200);
    if (asked) reply.header("content-range", `bytes ${piece.start}-${last}/${got.total}`);
    reply.header("content-length", String(last - piece.start + 1));
    const lm = upstream.headers.get("last-modified");
    if (lm) reply.header("last-modified", lm);
    const body = Readable.from(pieces(upstream.body, fmt, got.to + 1, last, controller.signal));
    body.on("error", () => body.destroy());
    return reply.send(body);
  }
  reply.code(upstream.status);
  for (const h of PASS_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) reply.header(h, v);
  }

  const body = Readable.fromWeb(upstream.body as any);
  body.on("error", () => body.destroy());
  return reply.send(body);
}

/** The first piece's bytes, then the next pieces up to `last`, each asked of YouTube when the one before ends. */
async function* pieces(first: ReadableStream<Uint8Array>, fmt: StreamFormat, from: number, last: number, signal: AbortSignal) {
  for await (const chunk of Readable.fromWeb(first as any)) yield chunk as Buffer;
  for (let at = from; at <= last; at += PIECE_BYTES) {
    const to = Math.min(at + PIECE_BYTES - 1, last);
    const res = await fetch(fmt.url, { headers: { ...fmt.headers, Range: `bytes=${at}-${to}` }, signal });
    // Cut short, the client asks again from where it stopped, as it would after any dropped connection.
    if (res.status !== 206 || !res.body) throw new Error(`YouTube answered ${res.status} for bytes ${at}-${to}`);
    for await (const chunk of Readable.fromWeb(res.body as any)) yield chunk as Buffer;
  }
}

/**
 * A track whose first bytes were asked for ahead (audioCache.ts): those go out as they come, the rest follows from
 * YouTube, asked for at the same moment. A range that ends inside them never reaches YouTube (Safari asks bytes=0-1
 * first).
 */
export async function serveHead(req: FastifyRequest, reply: FastifyReply, id: string, head: Head) {
  const { total, size } = head;
  const asked = typeof req.headers.range === "string" ? /bytes=(\d*)-(\d*)/.exec(req.headers.range) : null;
  let start = asked?.[1] ? Number(asked[1]) : 0;
  let end = asked?.[2] ? Number(asked[2]) : total - 1;
  if (asked && !asked[1] && asked[2]) {
    start = Math.max(0, total - Number(asked[2]));
    end = total - 1;
  }
  end = Math.min(end, total - 1);
  // Past the head, or nonsense: the usual way.
  if (start >= size || start > end) return proxyStream(req, reply, id, "audio");

  const controller = new AbortController();
  reply.raw.on("close", () => {
    if (!reply.raw.writableFinished) controller.abort();
  });
  const rest = end >= size ? restOf(id, head, end, controller.signal) : null;
  rest?.catch(() => {});
  async function* body() {
    yield* headBytes(head, start, Math.min(end, size - 1));
    if (!rest) return;
    const { res, fmt, to } = await rest;
    yield* pieces(res.body!, fmt, to + 1, end, controller.signal);
  }

  reply.code(asked ? 206 : 200);
  reply.header("content-type", head.fmt.mime);
  reply.header("cache-control", "no-store");
  reply.header("accept-ranges", "bytes");
  reply.header("content-length", end - start + 1);
  if (asked) reply.header("content-range", `bytes ${start}-${end}/${total}`);
  const stream = Readable.from(body());
  stream.on("error", () => stream.destroy());
  return reply.send(stream);
}

/** The head's bytes from `from` to `to` (inclusive), as they come in. */
async function* headBytes(head: Head, from: number, to: number) {
  let chunk = 0;
  let at = 0; // where head.chunks[chunk] starts
  while (at <= to) {
    if (chunk >= head.chunks.length) {
      if (head.end) {
        if (head.end.error) throw head.end.error;
        return;
      }
      await new Promise<void>((go) => head.waiting.add(go));
      continue;
    }
    const piece = head.chunks[chunk];
    const lo = Math.max(from - at, 0);
    const hi = Math.min(to - at + 1, piece.length);
    if (lo < hi) yield piece.subarray(lo, hi);
    at += piece.length;
    chunk++;
  }
}

/** The bytes after the head, up to `end`: once more with a fresh URL when YouTube refuses the first. */
async function restOf(id: string, head: Head, end: number, signal: AbortSignal): Promise<{ res: Response; fmt: StreamFormat; to: number }> {
  // Its first piece only (see PIECE_BYTES); pieces() asks for the others.
  const to = Math.min(end, head.size + PIECE_BYTES - 1);
  const ask = (fmt: StreamFormat) => fetch(fmt.url, { headers: { ...fmt.headers, Range: `bytes=${head.size}-${to}` }, signal });
  let fmt = head.fmt;
  let res = await ask(fmt);
  if (res.status === 403 || res.status === 410) {
    await res.body?.cancel();
    invalidate(id);
    fmt = await resolveAudio(id);
    res = await ask(fmt);
  }
  if (res.status !== 206 || !res.body) {
    await res.body?.cancel();
    throw new Error(`HTTP ${res.status}`);
  }
  return { res, fmt, to };
}

/** Serves a local file with byte-range support (used for cached HD video). */
export async function serveFile(req: FastifyRequest, reply: FastifyReply, file: string, mime: string) {
  const { size } = await stat(file);
  const range = typeof req.headers.range === "string" ? /bytes=(\d*)-(\d*)/.exec(req.headers.range) : null;

  reply.header("content-type", mime);
  reply.header("accept-ranges", "bytes");
  reply.header("cache-control", "no-store");

  if (!range) {
    reply.header("content-length", size);
    return reply.send(createReadStream(file));
  }

  let start = range[1] ? Number(range[1]) : NaN;
  let end = range[2] ? Number(range[2]) : size - 1;
  if (Number.isNaN(start)) {
    // suffix range: bytes=-N
    start = Math.max(0, size - end);
    end = size - 1;
  }
  end = Math.min(end, size - 1);
  if (start > end || start >= size) {
    reply.code(416).header("content-range", `bytes */${size}`);
    return reply.send();
  }

  reply.code(206);
  reply.header("content-range", `bytes ${start}-${end}/${size}`);
  reply.header("content-length", end - start + 1);
  return reply.send(createReadStream(file, { start, end }));
}
