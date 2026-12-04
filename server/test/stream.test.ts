import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import Fastify from "fastify";
import type { Head } from "../src/audioCache.js";
import { serveHead } from "../src/stream.js";

// A track of 5000 bytes: the first 1000 are the head, still coming in when the stream is asked for; the rest comes
// from a stand-in for YouTube that honours Range.
const data = randomBytes(5000);
let youtube: Server;
let app: ReturnType<typeof Fastify>;
let asked: string[] = [];
let url = "";

/** A head whose bytes arrive in pieces after the stream has started. */
function arriving(): Head {
  const head: Head = { fmt: { formatId: "direct", url, headers: {}, mime: "audio/mp4" }, total: data.length, size: 1000, chunks: [], received: 0, end: null, waiting: new Set() };
  const tell = () => {
    for (const go of head.waiting) go();
    head.waiting.clear();
  };
  let at = 0;
  const timer = setInterval(() => {
    const piece = data.subarray(at, Math.min(at + 300, 1000));
    head.chunks.push(piece);
    head.received += piece.length;
    at += piece.length;
    if (at >= 1000) {
      head.end = {};
      clearInterval(timer);
    }
    tell();
  }, 5);
  return head;
}

before(async () => {
  youtube = createServer((req, res) => {
    asked.push(String(req.headers.range));
    const [, a, b] = /bytes=(\d+)-(\d*)/.exec(String(req.headers.range)) ?? [];
    const start = Number(a);
    const end = b ? Number(b) : data.length - 1;
    res.writeHead(206, { "content-range": `bytes ${start}-${end}/${data.length}`, "content-length": end - start + 1 });
    res.end(data.subarray(start, end + 1));
  });
  await new Promise<void>((go) => youtube.listen(0, "127.0.0.1", go));
  url = `http://127.0.0.1:${(youtube.address() as AddressInfo).port}/audio`;
  app = Fastify();
  app.get("/s", (req, reply) => serveHead(req, reply, "AAAAAAAAAAA", arriving()));
  await app.ready();
});

after(async () => {
  await app.close();
  youtube.close();
});

const get = async (range?: string) => {
  asked = [];
  const res = await app.inject({ url: "/s", headers: range ? { range } : {} });
  return { res, body: res.rawPayload };
};

test("no range: the whole track, the head then YouTube's rest", async () => {
  const { res, body } = await get();
  assert.equal(res.statusCode, 200);
  assert.equal(Number(res.headers["content-length"]), data.length);
  assert.deepEqual(body, data);
  assert.deepEqual(asked, ["bytes=1000-4999"]);
});

test("bytes=0-: 206 with the whole track", async () => {
  const { res, body } = await get("bytes=0-");
  assert.equal(res.statusCode, 206);
  assert.equal(res.headers["content-range"], "bytes 0-4999/5000");
  assert.deepEqual(body, data);
});

test("a range inside the head never asks YouTube", async () => {
  const { res, body } = await get("bytes=0-1");
  assert.equal(res.headers["content-range"], "bytes 0-1/5000");
  assert.deepEqual(body, data.subarray(0, 2));
  assert.deepEqual(asked, []);
});

test("a range across pieces and the head's end", async () => {
  const { res, body } = await get("bytes=290-2000");
  assert.equal(res.headers["content-range"], "bytes 290-2000/5000");
  assert.deepEqual(body, data.subarray(290, 2001));
  assert.deepEqual(asked, ["bytes=1000-2000"]);
});
