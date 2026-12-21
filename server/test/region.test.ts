import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

// A server with accounts on, in a data folder of its own; config.ts reads the environment when first imported.
const dataDir = mkdtempSync(path.join(tmpdir(), "musikava-region-"));
process.env.MUSIKAVA_DATA_DIR = dataDir;
process.env.MUSIKAVA_CACHE_DIR = path.join(dataDir, "cache");
process.env.MUSIKAVA_AUTH = "on";
process.env.MUSIKAVA_BACKUPS = "0";
process.env.MUSIKAVA_UPDATE_REPO = "";
process.env.MUSIKAVA_LOCATION = "US";
const { startServer } = await import("../src/app.js");

let server: Awaited<ReturnType<typeof startServer>>;
let base = "";
let owner = "";
let guest = "";

const json = (body: unknown) => ({ "content-type": "application/json", body: JSON.stringify(body) });
async function call(cookie: string, method: string, url: string, body?: unknown) {
  const { body: b, ...type } = body === undefined ? { body: undefined } : json(body);
  return fetch(`${base}${url}`, { method, headers: { cookie, ...type }, body: b });
}
const cookieOf = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0];

before(async () => {
  server = await startServer({ port: 0, host: "127.0.0.1", portFallback: true });
  base = `http://127.0.0.1:${server.port}`;
  owner = cookieOf(await call("", "POST", "/api/auth/setup", { code: server.setupCode, username: "owner", password: "a long password" }));
  const made = (await (await call(owner, "POST", "/api/users", { username: "guest", role: "user" })).json()) as { password: string };
  guest = cookieOf(await call("", "POST", "/api/auth/login", { username: "guest", password: made.password }));
  const changed = await call(guest, "POST", "/api/auth/password", { current: made.password, password: "another long password" });
  assert.equal(changed.status, 200);
  guest = cookieOf(changed) || guest;
});

after(async () => {
  await server.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const regionOf = async (cookie: string) => (await call(cookie, "GET", "/api/region")).json();

test("each account picks its own country, the server's until then", async () => {
  assert.deepEqual(await regionOf(owner), { region: "US", chosen: false });
  assert.deepEqual(await (await call(owner, "PUT", "/api/region", { region: "FR" })).json(), { region: "FR", chosen: true });
  assert.deepEqual(await regionOf(guest), { region: "US", chosen: false });
  assert.deepEqual(await (await call(guest, "PUT", "/api/region", { region: "DE" })).json(), { region: "DE", chosen: true });
  assert.deepEqual(await regionOf(owner), { region: "FR", chosen: true });
  const saved = JSON.parse(readFileSync(path.join(dataDir, "region.json"), "utf8")) as { accounts: Record<string, string> };
  assert.deepEqual(Object.values(saved.accounts).sort(), ["DE", "FR"]);
});

test("back to the server's, and only two letters taken", async () => {
  assert.deepEqual(await (await call(guest, "PUT", "/api/region", { region: null })).json(), { region: "US", chosen: false });
  assert.equal((await call(guest, "PUT", "/api/region", { region: "fr" })).status, 400);
  assert.deepEqual(await regionOf(owner), { region: "FR", chosen: true });
});
