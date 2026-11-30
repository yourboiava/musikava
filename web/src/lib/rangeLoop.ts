/**
 * Downloading a track in pieces (HTTP Range requests), the way the Android app does it in Java (RangeDownload.java):
 * YouTube serves a long request slower and slower, a piece at a time comes at full speed. Used by the iPhone app and
 * the desktop app, each with its own way of fetching a piece and writing it (see iosDownloads.ts, desktopDownloads.ts).
 */

export interface Piece {
  status: number;
  /** The Content-Type and Content-Range headers (null when absent). */
  type: string;
  range: string | null;
  /** Bytes received, already written. */
  bytes: number;
  /** The first bytes of the piece (at least 12 when there are), to tell the file's type. */
  head: Uint8Array;
}

export interface LoopOptions {
  /** Bytes per piece. */
  chunk: number;
  /**
   * Fetches bytes start..end (inclusive) and writes them after what came before: only a 206, or a 200 to a request
   * from 0 (a server that ignores Range sends the whole file), and never an error page.
   */
  piece(start: number, end: number): Promise<Piece>;
  /** Set when the download was cancelled: stops before the next piece. */
  stopped(): boolean;
  /** Goes on at any speed (the other source was tried already); otherwise a source this slow fails with "slow". */
  patient?: boolean;
  onProgress(bytes: number, total: number): void;
  /** A piece slower than this (bytes per second) counts against the source; this many of them and it's "slow". */
  slowBytesPerSecond?: number;
  maxSlow?: number;
  /** Failed requests in a row (a network error, a 5xx) tried again before giving up. */
  maxRetries?: number;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

export interface LoopResult {
  bytes: number;
  type: string;
  head: Uint8Array;
}

/** An error with a code the downloads store reads: "slow", "cancelled", "not_audio", "http", "no_space". */
export function coded(code: string, message = code): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

/** The file's whole length, from "bytes 0-1023/4567" (null: unknown). */
export function totalOf(range: string | null): number | null {
  const m = range?.match(/\/(\d+)\s*$/);
  return m ? Number(m[1]) : null;
}

export async function rangeLoop(o: LoopOptions): Promise<LoopResult> {
  const now = o.now ?? Date.now;
  const wait = o.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const slowBps = o.slowBytesPerSecond ?? 48 * 1024;
  const maxSlow = o.maxSlow ?? 3;
  const maxRetries = o.maxRetries ?? 6;
  let bytes = 0;
  let total: number | null = null;
  let type = "";
  let head: Uint8Array = new Uint8Array(0);
  let slow = 0;
  let retries = 0;
  for (;;) {
    if (o.stopped()) throw coded("cancelled");
    if (total !== null && bytes >= total) break;
    const end = total === null ? bytes + o.chunk - 1 : Math.min(total - 1, bytes + o.chunk - 1);
    const started = now();
    let p: Piece;
    try {
      p = await o.piece(bytes, end);
    } catch (e) {
      // Cancelled while a piece was on its way (its request aborted): a cancel, not a failure.
      if (o.stopped()) throw coded("cancelled");
      if ((e as { code?: string }).code === "no_space") throw e;
      if (++retries > maxRetries) throw e;
      await wait(Math.min(8000, 500 * 2 ** (retries - 1)));
      continue;
    }
    if (o.stopped()) throw coded("cancelled");
    // Past the end (the length was a guess, or the last piece ended right at it): done.
    if (p.status === 416 && bytes > 0) break;
    if (p.status >= 500 || p.status === 429) {
      if (++retries > maxRetries) throw coded("http", `HTTP ${p.status}`);
      await wait(Math.min(8000, 500 * 2 ** (retries - 1)));
      continue;
    }
    if (p.status !== 200 && p.status !== 206) throw coded("http", `HTTP ${p.status}`);
    // The whole file again, after pieces of it: the server stopped honouring Range. Not appended, so not usable.
    if (p.status === 200 && bytes > 0) throw coded("http", "Range not supported");
    // An error page, a sign-in page: not the music.
    if (/^(text\/|application\/json)/i.test(p.type)) throw coded("not_audio");
    retries = 0;
    if (!type) type = p.type;
    if (bytes === 0) head = p.head;
    bytes += p.bytes;
    // A server that ignores Range sends the whole file at once.
    if (p.status === 200) {
      total = bytes;
    } else {
      total = totalOf(p.range) ?? total;
      // No length told and a short piece: that was the end.
      if (total === null && p.bytes < end - (bytes - p.bytes) + 1) total = bytes;
    }
    o.onProgress(bytes, total ?? 0);
    if (p.bytes === 0) break;
    const seconds = Math.max(0.001, (now() - started) / 1000);
    if (p.bytes >= 128 * 1024 && p.bytes / seconds < slowBps) {
      slow += 1;
      if (!o.patient && slow >= maxSlow) throw coded("slow");
    }
  }
  if (bytes === 0) throw coded("not_audio", "Empty");
  return { bytes, type, head };
}

/** The file's extension, from its first bytes; the type it was served with otherwise. */
export function extensionOf(head: Uint8Array, type: string): string {
  const b = head;
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "webm";
  if (b.length >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return "m4a";
  if (b.length >= 4 && b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return "ogg";
  if (b.length >= 4 && b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43) return "flac";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x41) return "wav";
  if (b.length >= 3 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return "mp3";
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return "mp3";
  const t = type.toLowerCase();
  if (t.includes("webm")) return "webm";
  if (t.includes("ogg") || t.includes("opus")) return "ogg";
  if (t.includes("flac")) return "flac";
  if (t.includes("mpeg") || t.includes("mp3")) return "mp3";
  if (t.includes("wav")) return "wav";
  return "m4a";
}

export const MIME: Record<string, string> = {
  m4a: "audio/mp4",
  mp4: "audio/mp4",
  aac: "audio/aac",
  webm: "audio/webm",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  flac: "audio/flac",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  aiff: "audio/aiff",
  aif: "audio/aiff",
  alac: "audio/mp4",
};

/** Audio files, by their extension: what the folder's listing shows. */
export const isAudioName = (name: string) => {
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  return name.includes(".") && ext in MIME && !name.startsWith(".");
};

/** A file or folder name that works everywhere (FAT on SD cards and USB sticks, Windows, the Files app). */
export function safeName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 120);
  return cleaned || "_";
}

/** The bytes a base64 string stands for, without decoding it. */
export function base64Length(b64: string): number {
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

/** The first bytes of a base64 string. */
export function base64Head(b64: string, n = 12): Uint8Array {
  const part = b64.slice(0, Math.ceil(n / 3) * 4);
  try {
    const bin = atob(part);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return new Uint8Array(0);
  }
}
