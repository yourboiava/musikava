import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

// The server with accounts on, in a data folder of its own; config.ts reads the environment when first imported.
const dataDir = mkdtempSync(path.join(tmpdir(), "musike-test-"));
process.env.MUSIKE_DATA_DIR = dataDir;
process.env.MUSIKE_CACHE_DIR = path.join(dataDir, "cache");
process.env.MUSIKE_AUTH = "on";
process.env.MUSIKE_BACKUPS = "0";
const { startServer } = await import("../src/app.js");

let server: Awaited<ReturnType<typeof startServer>>;
let base = "";
let cookie = "";

before(async () => {
  server = await startServer({ port: 41870, host: "127.0.0.1", portFallback: true });
  base = `http://127.0.0.1:${server.port}`;
  const res = await fetch(`${base}/api/auth/setup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: server.setupCode, username: "owner", password: "a long password" }),
  });
  assert.equal(res.status, 200);
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
});

after(async () => {
  await server.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test("the API needs a session", async () => {
  assert.equal((await fetch(`${base}/api/library`)).status, 401);
  assert.equal((await fetch(`${base}/api/library`, { headers: { cookie } })).status, 200);
});

test("a percent-encoded /api/ needs a session too", async () => {
  for (const p of ["/%61pi/library", "/ap%69/library", "/%61pi/sync/ticket"]) {
    const res = await fetch(`${base}${p}`, { method: p.includes("ticket") ? "POST" : "GET" });
    assert.equal(res.status, 401, p);
  }
  const wipe = await fetch(`${base}/%61pi/library/import`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ backup: { format: "musike-backup", version: 1, library: {} }, mode: "replace" }),
  });
  assert.equal(wipe.status, 401);
});

test("a write from another site is refused, however the path is spelled", async () => {
  const res = await fetch(`${base}/%61pi/recent`, {
    method: "DELETE",
    headers: { cookie, origin: "http://evil.example" },
  });
  assert.equal(res.status, 403);
});

test("a stream link signed for one track doesn't open another", async () => {
  const link = (await (await fetch(`${base}/api/auth/stream-link`, { method: "POST", headers: { cookie } })).json()) as {
    session: string;
    expiresAt: number;
    key: string;
  };
  const sig = createHmac("sha256", link.key).update("AAAAAAAAAAA/audio").digest("base64url");
  const st = `${link.session}.${link.expiresAt}.${sig}`;
  assert.equal((await fetch(`${base}/api/stream/BBBBBBBBBBB/audio?st=${st}`)).status, 401);
  assert.equal((await fetch(`${base}/%61pi/stream/BBBBBBBBBBB/audio?st=${st}`)).status, 401);
});
