import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { WebSocket } from "ws";

// A follower without a page (the Android lock screen, its page frozen): GET /api/sync/watch and POST /api/sync/command.
const dataDir = mkdtempSync(path.join(tmpdir(), "musikava-watch-"));
process.env.MUSIKAVA_DATA_DIR = dataDir;
process.env.MUSIKAVA_CACHE_DIR = path.join(dataDir, "cache");
process.env.MUSIKAVA_AUTH = "on";
process.env.MUSIKAVA_BACKUPS = "0";
process.env.MUSIKAVA_UPDATE_REPO = "";
const { startServer } = await import("../src/app.js");

let server: Awaited<ReturnType<typeof startServer>>;
let base = "";
let cookie = "";
const sockets: WebSocket[] = [];

before(async () => {
  server = await startServer({ port: 0, host: "127.0.0.1", portFallback: true });
  base = `http://127.0.0.1:${server.port}`;
  const res = await fetch(`${base}/api/auth/setup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: server.setupCode, username: "ava", password: "a long password" }),
  });
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
});

after(async () => {
  for (const s of sockets) s.terminate();
  await server.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const track = { id: "dQw4w9WgXcQ", title: "Song", artist: "Someone", duration: 212, thumb: "", art: "", kind: "song" };

/** Server-sent events as they come, one parsed "data:" line each. */
async function* events(res: Response) {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    text += decoder.decode(chunk, { stream: true });
    let end;
    while ((end = text.indexOf("\n\n")) >= 0) {
      const block = text.slice(0, end);
      text = text.slice(end + 2);
      if (block.startsWith("data: ")) yield JSON.parse(block.slice(6)) as { device: string | null; name: string; state: { track: { title: string }; playing: boolean } | null };
    }
  }
}

test("the lock screen follows the playing device and its buttons reach it", async () => {
  const controller = new AbortController();
  const res = await fetch(`${base}/api/sync/watch`, { headers: { cookie }, signal: controller.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
  const seen = events(res);
  assert.equal((await seen.next()).value?.device, null);

  const { ticket } = (await (await fetch(`${base}/api/sync/ticket`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: "{}" })).json()) as { ticket: string };
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/api/sync?ticket=${ticket}`);
  sockets.push(ws);
  await new Promise((ok) => ws.once("open", ok));
  const commands: unknown[] = [];
  ws.on("message", (raw) => {
    const m = JSON.parse(String(raw)) as { type: string; from?: string; command?: unknown };
    if (m.type === "command") commands.push(m);
  });
  ws.send(JSON.stringify({ type: "hello", id: "windows-device-1", name: "Windows", state: { track, playing: true, position: 3, duration: 212 } }));

  const playing = (await seen.next()).value!;
  assert.equal(playing.device, "windows-device-1");
  assert.equal(playing.name, "Windows");
  assert.equal(playing.state?.track.title, "Song");
  assert.equal(playing.state?.playing, true);

  const post = (command: unknown) =>
    fetch(`${base}/api/sync/command`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ command }) }).then(
      (r) => r.json() as Promise<{ sent: boolean }>,
    );
  assert.deepEqual(await post({ action: "next" }), { sent: true });
  assert.deepEqual(await post({ action: "nonsense" }), { sent: false });
  await new Promise((ok) => setTimeout(ok, 100));
  assert.deepEqual(commands, [{ type: "command", from: "lockscreen", command: { action: "next" } }]);

  ws.close();
  assert.equal((await seen.next()).value?.device, null);
  controller.abort();
});

test("without a session there is nothing to follow", async () => {
  assert.equal((await fetch(`${base}/api/sync/watch`)).status, 401);
  assert.equal((await fetch(`${base}/api/sync/command`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 401);
});
