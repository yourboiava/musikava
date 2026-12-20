import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

// The server with accounts on, in a data folder of its own; config.ts reads the environment when first imported.
const dataDir = mkdtempSync(path.join(tmpdir(), "musikava-test-"));
process.env.MUSIKAVA_DATA_DIR = dataDir;
process.env.MUSIKAVA_CACHE_DIR = path.join(dataDir, "cache");
process.env.MUSIKAVA_AUTH = "on";
process.env.MUSIKAVA_BACKUPS = "0";
process.env.MUSIKAVA_UPDATE_REPO = "";
// An app update the server keeps (appUpdates.ts), as if fetched from the latest release.
mkdirSync(path.join(dataDir, "updates"));
writeFileSync(path.join(dataDir, "updates", "android-app.apk"), "APK");
writeFileSync(
  path.join(dataDir, "updates", "manifest.json"),
  JSON.stringify({ android: { name: "android-app.apk", size: 3, date: 0, tag: "t" }, windows: null, ios: null }),
);
const { startServer } = await import("../src/app.js");

let server: Awaited<ReturnType<typeof startServer>>;
let base = "";
let cookie = "";

before(async () => {
  server = await startServer({ port: 0, host: "127.0.0.1", portFallback: true });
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
    body: JSON.stringify({ backup: { format: "musikava-backup", version: 1, library: {} }, mode: "replace" }),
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

test("an app update opens with its signed link only, and only for that app", async () => {
  assert.equal((await fetch(`${base}/api/app/file/android`)).status, 401);
  const { path: link } = (await (
    await fetch(`${base}/api/app/updates/android/link`, { method: "POST", headers: { cookie } })
  ).json()) as { path: string };
  const res = await fetch(`${base}${link}`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "APK");
  assert.equal((await fetch(`${base}${link.replace("/android?", "/windows?")}`)).status, 401);
});

test("after a temporary password only the new one is asked, and it can't be the temporary one", async () => {
  const post = (url: string, body: unknown, from = cookie) =>
    fetch(`${base}${url}`, { method: "POST", headers: { "content-type": "application/json", cookie: from }, body: JSON.stringify(body) });
  const made = (await (await post("/api/users", { username: "newcomer", role: "user" })).json()) as { password: string };
  const login = await post("/api/auth/login", { username: "newcomer", password: made.password }, "");
  const theirs = (login.headers.get("set-cookie") ?? "").split(";")[0];
  assert.equal((await post("/api/auth/password", { password: made.password }, theirs)).status, 400);
  const changed = await post("/api/auth/password", { password: "my own long password" }, theirs);
  assert.equal(changed.status, 200);
  assert.equal(((await changed.json()) as { user: { mustChangePassword: boolean } }).user.mustChangePassword, false);
  // From now on the current password is asked again.
  assert.equal((await post("/api/auth/password", { password: "yet another password" }, theirs)).status, 400);
});

test("restarting the server: signed in only, and only in a container", async () => {
  assert.equal((await fetch(`${base}/api/system/restart`, { method: "POST" })).status, 401);
  const res = await fetch(`${base}/api/system/restart`, { method: "POST", headers: { cookie } });
  assert.equal(res.status, 404);
  assert.equal(((await (await fetch(`${base}/api/system`, { headers: { cookie } })).json()) as { restartable: boolean }).restartable, false);
});
