// The web app's tag reader (web/src/lib/tags.ts), on files built here byte by byte.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { id3v1, parseTags, readTags } from "../../web/src/lib/tags.ts";

const enc = new TextEncoder();
const cat = (...parts: (Uint8Array | number[] | string)[]) =>
  Uint8Array.from(parts.flatMap((p) => [...(typeof p === "string" ? enc.encode(p) : p)]));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le32 = (n: number) => be32(n).reverse();
const safe = (n: number) => [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127];

function id3(version: 3 | 4, frames: [string, Uint8Array][]) {
  const body = cat(...frames.map(([id, data]) => cat(id, version === 4 ? safe(data.length) : be32(data.length), [0, 0], data)), new Array(20).fill(0));
  return cat("ID3", [version, 0, 0], safe(body.length), body, new Array(64).fill(0xff));
}

test("ID3v2.3 and 2.4 text frames, in every encoding", () => {
  const utf16 = cat([1, 0xff, 0xfe], [...new Uint8Array(new Uint16Array([...("Città")].map((c) => c.charCodeAt(0))).buffer)]);
  const tags = parseTags(
    id3(3, [
      ["TIT2", cat([0], "Song")],
      ["TPE1", utf16],
      ["TALB", cat([3], "Àlbum\u0000second")],
      ["TYER", cat([0], "1999")],
      ["TRCK", cat([0], "3/12")],
      ["APIC", cat([0], new Array(50).fill(7))],
    ]),
  );
  assert.deepEqual(tags, { title: "Song", artist: "Città", album: "Àlbum", year: "1999", n: 3 });
  assert.deepEqual(parseTags(id3(4, [["TDRC", cat([3], "2021-05-01")], ["TPE2", cat([2, 0, 0x56, 0, 0x41])]])), { year: "2021", albumArtist: "VA" });
});

test("ID3v2 bigger than what was read asks for more", () => {
  const whole = id3(3, [["TIT2", cat([0], "x".repeat(500))]]);
  const r = parseTags(whole.subarray(0, 100));
  assert.ok(r && "need" in r && r.need > 100 && r.need <= whole.length);
});

test("ID3v1 at the end of an MP3", () => {
  const field = (s: string, n: number) => cat(s, new Array(n - s.length).fill(0));
  const tail = cat("TAG", field("Title", 30), field("Artist", 30), field("Album", 30), "1987", field("", 28), [0, 5, 0]);
  assert.deepEqual(id3v1(tail), { title: "Title", artist: "Artist", album: "Album", year: "1987", n: 5 });
});

const comments = (list: string[]) => cat(le32(3), "abc", le32(list.length), ...list.map((s) => cat(le32(enc.encode(s).length), s)));

test("FLAC comments after a picture block", () => {
  const pic = new Array(40).fill(1);
  const vc = comments(["TITLE=Brano", "ARTIST=Lei", "ALBUM=Disco", "DATE=2005", "TRACKNUMBER=07"]);
  const file = cat("fLaC", [0, 0, 0, 34], new Array(34).fill(0), [6, 0, 0, pic.length], pic, [0x84, 0, 0, vc.length], vc);
  assert.deepEqual(parseTags(file), { title: "Brano", artist: "Lei", album: "Disco", year: "2005", n: 7 });
});

test("Opus comments", () => {
  const file = cat("OggS", new Array(40).fill(0), "OpusHead", new Array(30).fill(0), "OpusTags", comments(["artist=Band", "title=One"]));
  assert.deepEqual(parseTags(file), { artist: "Band", title: "One" });
});

function atom(type: string, ...body: Uint8Array[]) {
  const b = cat(...body);
  return cat(be32(b.length + 8), enc.encode(type).length === 4 ? type : cat([0xa9], type.slice(1)), b);
}
const item = (type: string, value: Uint8Array) => atom(type, atom("data", cat(be32(1), be32(0), value)));

test("M4A atoms, moov before the audio", () => {
  const ilst = atom("ilst", item("©nam", enc.encode("Pezzo")), item("©ART", enc.encode("Lui")), item("aART", enc.encode("Vari")), item("trkn", Uint8Array.from([0, 0, 0, 4, 0, 10, 0, 0])));
  const meta = atom("meta", Uint8Array.from([0, 0, 0, 0]), atom("hdlr", new Uint8Array(25)), ilst);
  const file = cat(atom("ftyp", enc.encode("M4A isom")), atom("moov", atom("mvhd", new Uint8Array(20)), atom("udta", meta)), atom("mdat", new Uint8Array(100)));
  assert.deepEqual(parseTags(file, file.length), { title: "Pezzo", artist: "Lui", albumArtist: "Vari", n: 4 });
});

test("M4A with its index after the audio wants bytes it can't have", () => {
  const file = cat(atom("ftyp", enc.encode("M4A isom")), be32(10_000_000), "mdat", new Uint8Array(200));
  const r = parseTags(file, 10_100_000);
  assert.ok(r && "need" in r && r.need > 10_000_000);
});

test("Not a known format", () => {
  assert.equal(parseTags(cat([0xff, 0xfb], new Array(100).fill(0))), null);
});

test("readTags fetches with Range: a tag bigger than the first read, and ID3v1 from the end", async () => {
  const big = id3(3, [["APIC", new Uint8Array(300_000)], ["TIT2", cat([0], "Late")]]);
  const field = (v: string, n: number) => cat(v, new Array(n - v.length).fill(0));
  const old = cat([0xff, 0xfb], new Uint8Array(5000), "TAG", field("Old", 30), field("Timer", 30), field("", 30), "1970", field("", 30), [0]);
  const files: Record<string, Uint8Array> = { "/big.mp3": big, "/old.mp3": old };
  const server = createServer((req, res) => {
    const f = files[req.url ?? ""]!;
    const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? "")!;
    const start = Number(m[1]);
    const end = Math.min(f.length - 1, Number(m[2]));
    res.writeHead(206, { "content-range": `bytes ${start}-${end}/${f.length}` });
    res.end(f.subarray(start, end + 1));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.deepEqual(await readTags(`${base}/big.mp3`, big.length), { title: "Late" });
    assert.deepEqual(await readTags(`${base}/old.mp3`, old.length), { title: "Old", artist: "Timer", year: "1970" });
    assert.equal(await readTags("http://127.0.0.1:1/none.mp3", 1000), null);
  } finally {
    server.close();
  }
});
