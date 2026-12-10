/**
 * The tags inside an audio file: title, artist, album, year, number, and where its cover is. Read from the first bytes
 * of the file: ID3v2 (MP3), ID3v1 at the end of an MP3, FLAC and Ogg (Vorbis, Opus) comments, MP4/M4A atoms. Shared by
 * the server (its music folders, serverFiles.ts) and the apps (a device's own files, web/src/lib/tags.ts): no Node here.
 */

export interface FileTags {
  title?: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  year?: string;
  /** Its number on the album. */
  n?: number;
}

/** Where the picture inside a file is (its bytes from `at`, `len` long). */
export interface EmbeddedCover {
  at: number;
  len: number;
  mime: string;
}

/** What is read first: enough for the tags of nearly every file without a cover inside. */
export const HEAD = 128 * 1024;
/** A cover in the tags can be big; past this the tags are left alone. */
export const MAX = 4 * 1024 * 1024;

export type Parsed = (FileTags & { cover?: EmbeddedCover }) | { need: number } | null;

const latin1 = new TextDecoder("latin1");
const utf8 = new TextDecoder("utf-8");

const ascii = (b: Uint8Array, at: number, n: number) => latin1.decode(b.subarray(at, at + n));
const u32be = (b: Uint8Array, at: number) => b[at]! * 0x1000000 + ((b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!);
const u32le = (b: Uint8Array, at: number) => b[at + 3]! * 0x1000000 + ((b[at + 2]! << 16) | (b[at + 1]! << 8) | b[at]!);
const syncsafe = (b: Uint8Array, at: number) =>
  ((b[at]! & 0x7f) << 21) | ((b[at + 1]! & 0x7f) << 14) | ((b[at + 2]! & 0x7f) << 7) | (b[at + 3]! & 0x7f);

/** The first value wins (ID3 and Vorbis allow several). */
function put(out: FileTags, key: keyof FileTags, raw: string) {
  const v = raw.split("\u0000").map((s) => s.trim()).find(Boolean);
  if (!v || out[key] !== undefined) return;
  if (key === "n") {
    const n = parseInt(v, 10);
    if (n > 0 && n < 1000) out.n = n;
  } else if (key === "year") {
    const y = /\d{4}/.exec(v)?.[0];
    if (y) out.year = y;
  } else out[key] = v.slice(0, 200);
}

export const hasTags = (t: FileTags & { cover?: EmbeddedCover }) =>
  Object.entries(t).some(([k, v]) => k !== "cover" && v !== undefined && v !== "");

/** The image type its first bytes say, or the one the tags named. */
function imageMime(b: Uint8Array, at: number, named: string): string {
  if (b[at] === 0xff && b[at + 1] === 0xd8) return "image/jpeg";
  if (b[at] === 0x89 && b[at + 1] === 0x50) return "image/png";
  return /^image\/(jpeg|png|webp|gif)$/.test(named) ? named : named === "image/jpg" ? "image/jpeg" : "";
}

/** The end of a text ended by a zero (two zero bytes on an even step for UTF-16), from `at`. */
function textEnd(b: Uint8Array, at: number, end: number, wide: boolean): number {
  if (!wide) {
    while (at < end && b[at] !== 0) at++;
    return at + 1;
  }
  while (at + 1 < end && (b[at] !== 0 || b[at + 1] !== 0)) at += 2;
  return at + 2;
}

// ---- ID3v2 ---------------------------------------------------------------------------------------------------------

const ID3: Record<string, keyof FileTags> = {
  TIT2: "title", TT2: "title",
  TPE1: "artist", TP1: "artist",
  TALB: "album", TAL: "album",
  TPE2: "albumArtist", TP2: "albumArtist",
  TYER: "year", TYE: "year", TDRC: "year", TDOR: "year", TORY: "year",
  TRCK: "n", TRK: "n",
};

function id3Text(f: Uint8Array): string {
  const enc = f[0];
  const d = f.subarray(1);
  if (enc === 0) return latin1.decode(d);
  if (enc === 3) return utf8.decode(d);
  // 1: UTF-16 with its byte order mark (the decoder drops it); 2: UTF-16 big endian.
  const be = enc === 2 || (d[0] === 0xfe && d[1] === 0xff);
  return new TextDecoder(be ? "utf-16be" : "utf-16le").decode(d.subarray(0, d.length & ~1));
}

function id3v2(b: Uint8Array): Parsed {
  const v = b[3]!;
  const flags = b[5]!;
  const end = 10 + syncsafe(b, 6);
  if (end > b.length) return { need: end };
  // shortcut: a whole tag written unsynchronised (ID3v2.3 and older, rare) is skipped, not decoded.
  if (v < 4 && flags & 0x80) return {};
  let at = 10;
  if (flags & 0x40) at += v === 4 ? syncsafe(b, 10) : 4 + u32be(b, 10);
  const idLen = v === 2 ? 3 : 4;
  const head = v === 2 ? 6 : 10;
  const out: FileTags & { cover?: EmbeddedCover } = {};
  while (at + head <= end) {
    const id = ascii(b, at, idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break; // the padding
    const size = v === 2 ? (b[at + 3]! << 16) | (b[at + 4]! << 8) | b[at + 5]! : v === 4 ? syncsafe(b, at + 4) : u32be(b, at + 4);
    const body = at + head;
    if (body + size > end) break;
    const key = ID3[id];
    if (key && size > 1) put(out, key, id3Text(b.subarray(body, body + size)));
    else if ((id === "APIC" || id === "PIC") && !out.cover && size > 4) {
      const cover = id3Picture(b, body, body + size, id === "PIC");
      if (cover) out.cover = cover;
    }
    at = body + size;
  }
  return out;
}

/** APIC (PIC in ID3v2.2): encoding, image type (a name, or 3 letters), picture type, description, the image. */
function id3Picture(b: Uint8Array, at: number, end: number, v22: boolean): EmbeddedCover | undefined {
  const wide = b[at] === 1 || b[at] === 2;
  let p = at + 1;
  let named = "";
  if (v22) {
    named = `image/${ascii(b, p, 3).toLowerCase()}`;
    p += 3;
  } else {
    const e = textEnd(b, p, end, false);
    named = ascii(b, p, e - 1 - p).toLowerCase();
    p = e;
  }
  p = textEnd(b, p + 1, end, wide);
  const mime = p < end ? imageMime(b, p, named) : "";
  return mime ? { at: p, len: end - p, mime } : undefined;
}

/** ID3v1: the last 128 bytes of an older MP3, fixed fields. */
export function id3v1(b: Uint8Array): FileTags {
  if (b.length < 128 || ascii(b, 0, 3) !== "TAG") return {};
  const field = (at: number, n: number) => latin1.decode(b.subarray(at, at + n)).replace(/\u0000.*$/s, "");
  const out: FileTags = {};
  put(out, "title", field(3, 30));
  put(out, "artist", field(33, 30));
  put(out, "album", field(63, 30));
  put(out, "year", field(93, 4));
  if (b[125] === 0 && b[126]) out.n = b[126];
  return out;
}

// ---- Vorbis comments (FLAC, Ogg) -------------------------------------------------------------------------------------

const VORBIS: Record<string, keyof FileTags> = {
  TITLE: "title",
  ARTIST: "artist",
  ALBUM: "album",
  ALBUMARTIST: "albumArtist",
  "ALBUM ARTIST": "albumArtist",
  DATE: "year",
  YEAR: "year",
  TRACKNUMBER: "n",
};

function vorbis(b: Uint8Array, at: number, end: number): FileTags {
  const out: FileTags = {};
  if (at + 4 > end) return out;
  at += 4 + u32le(b, at);
  if (at + 4 > end) return out;
  let count = u32le(b, at);
  at += 4;
  while (count-- > 0 && at + 4 <= end) {
    const len = u32le(b, at);
    at += 4;
    if (at + len > end) break;
    const s = utf8.decode(b.subarray(at, at + len));
    at += len;
    const eq = s.indexOf("=");
    if (eq <= 0) break;
    const key = VORBIS[s.slice(0, eq).toUpperCase()];
    if (key) put(out, key, s.slice(eq + 1));
  }
  return out;
}

/** METADATA_BLOCK_PICTURE: picture type, image type, description, size and colours, the image. */
function flacPicture(b: Uint8Array, at: number, end: number): EmbeddedCover | undefined {
  if (at + 8 > end) return undefined;
  const mimeLen = u32be(b, at + 4);
  const named = ascii(b, at + 8, mimeLen).toLowerCase();
  let p = at + 8 + mimeLen;
  if (p + 4 > end) return undefined;
  p += 4 + u32be(b, p) + 16;
  if (p + 4 > end) return undefined;
  const len = u32be(b, p);
  p += 4;
  const mime = p + len <= end ? imageMime(b, p, named) : "";
  return mime ? { at: p, len, mime } : undefined;
}

function flac(b: Uint8Array, wantCover: boolean): Parsed {
  let at = 4;
  let out: Parsed & object = {};
  let cover: EmbeddedCover | undefined;
  for (;;) {
    if (at + 4 > b.length) return { need: at + 4 };
    const last = b[at]! & 0x80;
    const type = b[at]! & 0x7f;
    const len = (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!;
    const body = at + 4;
    if (type === 4 || (type === 6 && wantCover && !cover)) {
      if (body + len > b.length) return { need: body + len };
      if (type === 4) out = vorbis(b, body, body + len);
      else cover = flacPicture(b, body, body + len);
    }
    // The comments come before the picture in nearly every file; without a cover wanted, they're enough.
    if (last || (type === 4 && !wantCover)) return cover ? { ...out, cover } : out;
    at = body + len;
  }
}

function ogg(b: Uint8Array): Parsed {
  const text = latin1.decode(b);
  const opus = text.indexOf("OpusTags");
  const at = opus >= 0 ? opus + 8 : text.indexOf("\u0003vorbis") >= 0 ? text.indexOf("\u0003vorbis") + 7 : -1;
  // shortcut: the comments are read as if in one page; a packet longer than a page (a cover inside) can lose its last
  // fields. The text ones come first in practice.
  return at < 0 ? {} : vorbis(b, at, b.length);
}

// ---- MP4 / M4A ---------------------------------------------------------------------------------------------------------

const MP4: Record<string, keyof FileTags> = {
  "©nam": "title",
  "©ART": "artist",
  "©alb": "album",
  aART: "albumArtist",
  "©day": "year",
};

/** The box `type` between `from` and `to`: its contents, or how many bytes are needed to reach it. */
function box(b: Uint8Array, from: number, to: number, type: string): { at: number; end: number } | { need: number } | null {
  let at = from;
  while (at < to) {
    if (at + 8 > b.length) return { need: at + 16 };
    let size = u32be(b, at);
    let head = 8;
    if (size === 1) {
      if (at + 16 > b.length) return { need: at + 16 };
      size = u32be(b, at + 8) * 0x100000000 + u32be(b, at + 12);
      head = 16;
    } else if (size === 0) size = to - at;
    if (size < head) return null;
    if (ascii(b, at + 4, 4) === type) return at + size > b.length ? { need: at + size } : { at: at + head, end: at + size };
    at += size;
  }
  return null;
}

function mp4(b: Uint8Array, size: number): Parsed {
  // shortcut: a file with its index (moov) after the audio needs the end of the file, which isn't read: no tags.
  let r = box(b, 0, size || Infinity, "moov");
  for (const type of ["udta", "meta", "ilst"]) {
    if (!r || "need" in r) return r;
    let from = r.at;
    // meta is a "full box" (4 bytes of version and flags) in MP4, a plain one in QuickTime files.
    if (type === "ilst" && ascii(b, from + 4, 4) !== "hdlr") from += 4;
    r = box(b, from, r.end, type);
  }
  if (!r || "need" in r) return r;
  const out: FileTags & { cover?: EmbeddedCover } = {};
  let at = r.at;
  while (at + 8 <= r.end) {
    const size = u32be(b, at);
    if (size < 8 || at + size > r.end) break;
    const name = ascii(b, at + 4, 4);
    const data = box(b, at + 8, at + size, "data");
    if (data && "at" in data && data.end - data.at > 8) {
      const v = b.subarray(data.at + 8, data.end);
      if (name === "trkn") {
        if (v.length >= 4) put(out, "n", String((v[2]! << 8) | v[3]!));
      } else if (name === "covr" && !out.cover) {
        const mime = imageMime(b, data.at + 8, "");
        if (mime) out.cover = { at: data.at + 8, len: data.end - data.at - 8, mime };
      } else if (MP4[name]) put(out, MP4[name], utf8.decode(v));
    }
    at += size;
  }
  return out;
}

// ---- Reading -----------------------------------------------------------------------------------------------------------

/**
 * The tags in the first bytes of a file; `need`: read this many and ask again. null: not a format known here.
 * `wantCover`: also where its picture is (FLAC reads on past the comments for it; ID3 and MP4 find it anyway).
 */
export function parseTags(b: Uint8Array, size = 0, wantCover = false): Parsed {
  if (b.length < 12) return null;
  const magic = ascii(b, 0, 4);
  if (magic.startsWith("ID3")) return id3v2(b);
  if (magic === "fLaC") return flac(b, wantCover);
  if (magic === "OggS") return ogg(b);
  if (ascii(b, 4, 4) === "ftyp") return mp4(b, size);
  return null;
}
