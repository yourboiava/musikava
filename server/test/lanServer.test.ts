import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { WebSocket } from "ws";
import { selfSignedCert } from "../src/selfCert.js";

// The desktop app as a server for the home network: its window on http://127.0.0.1, phones on https:// (selfCert.ts).
const dataDir = mkdtempSync(path.join(tmpdir(), "musikava-lan-"));
process.env.MUSIKAVA_DATA_DIR = dataDir;
process.env.MUSIKAVA_CACHE_DIR = path.join(dataDir, "cache");
process.env.MUSIKAVA_AUTH = "on";
process.env.MUSIKAVA_BACKUPS = "0";
process.env.MUSIKAVA_UPDATE_REPO = "";
const { startServer } = await import("../src/app.js");

const tls = selfSignedCert(["localhost"], ["127.0.0.1"]);
let server: Awaited<ReturnType<typeof startServer>>;
let local = "";

before(async () => {
  server = await startServer({ port: 0, host: "127.0.0.1", portFallback: true, localSetup: true, lan: { port: 0, ...tls } });
  local = `http://127.0.0.1:${server.port}`;
});

after(async () => {
  await server.close();
  rmSync(dataDir, { recursive: true, force: true });
});

/** A request to the HTTPS side, trusting its certificate by fingerprint as the apps do. */
function lan(method: string, url: string, body?: unknown, cookie = ""): Promise<{ status: number; json: unknown; cookie: string }> {
  return new Promise((ok, fail) => {
    const req = request(
      { host: "127.0.0.1", port: server.lanPort!, path: url, method, rejectUnauthorized: false, headers: { "content-type": "application/json", cookie } },
      (res) => {
        assert.equal(res.socket && (res.socket as import("node:tls").TLSSocket).getPeerX509Certificate()?.fingerprint256, tls.fingerprint);
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => ok({ status: res.statusCode!, json: text ? JSON.parse(text) : null, cookie: String(res.headers["set-cookie"] ?? "").split(";")[0] }));
      },
    );
    req.on("error", fail);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

test("the owner is made from this computer without the setup code", async () => {
  assert.ok(server.lanPort);
  const status = (await (await fetch(`${local}/api/auth/status`)).json()) as { setup: boolean; codeless: boolean };
  assert.deepEqual([status.setup, status.codeless], [true, true]);
  const res = await fetch(`${local}/api/auth/setup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "ava", password: "a long password" }),
  });
  assert.equal(res.status, 200);
});

test("phones sign in over HTTPS and connect their devices there", async () => {
  assert.equal((await lan("GET", "/api/library")).status, 401);
  const signed = await lan("POST", "/api/auth/login", { username: "ava", password: "a long password" });
  assert.equal(signed.status, 200);
  assert.match(signed.cookie, /^musikava_session=/);
  const { json } = await lan("POST", "/api/sync/ticket", {}, signed.cookie);
  const ws = new WebSocket(`wss://127.0.0.1:${server.lanPort}/api/sync?ticket=${(json as { ticket: string }).ticket}`, { rejectUnauthorized: false });
  try {
    await new Promise((ok, fail) => ws.once("open", ok).once("error", fail));
    ws.send(JSON.stringify({ type: "hello", id: "phone-device-1", name: "Phone" }));
    const first = await new Promise<{ type: string }>((ok) => ws.once("message", (raw) => ok(JSON.parse(String(raw)))));
    assert.equal(first.type, "devices");
  } finally {
    ws.terminate();
  }
});
