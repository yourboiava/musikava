import { randomBytes } from "node:crypto";
import dgram from "node:dgram";
import http from "node:http";
import os from "node:os";
import { ipcMain, type WebContents } from "electron";
import { roomsHub, type Peer } from "../../server/src/rooms.js";
import type { Track } from "../../server/src/types.js";

// Rooms on the local network (docs/rooms.md, step 2): no server needed. The host runs the same rooms logic as the
// server (server/src/rooms.ts) here, in the main process, advertises it with mDNS (_musikava._tcp) and answers a small
// HTTP API on a random port. Guests on the Wi-Fi find it with mDNS and talk to it over that API; their messages are the
// ones the server's WebSocket carries, so the page handles both the same way.
//
// HTTP API (plain HTTP on the Wi-Fi: a token is random per guest, ends with the room, and only joins, leaves, adds and
// votes; nothing of the library or account is reachable):
//   GET  /room                              the room: id, name, who, track, playing, guests
//   POST /room/hello  { guest, name }       -> { token }
//   POST /room/send   Bearer, { type, ... } room.join | room.leave | room.add | room.vote
//   GET  /room/events Bearer                long poll (25 s): { messages: [...] }

const SERVICE = "_musikava._tcp.local";
const MDNS_ADDRESS = "224.0.0.251";
const MDNS_PORT = 5353;
const QUERY_MS = 15_000;
/** A room not heard of for this long is gone. */
const SEEN_MS = 45_000;
const POLL_MS = 25_000;
/** A guest that stopped polling for this long has left. */
const GUEST_GONE_MS = 60_000;
const MAX_GUESTS = 50;
const MAX_BODY = 64 * 1024;
const MAX_QUEUED = 200;
const GUEST_TYPES = new Set(["room.join", "room.leave", "room.add", "room.vote"]);
const TTL = 120;

// ---- DNS messages (only what mDNS service discovery needs) ------------------------------------------------------

const enum T {
  A = 1,
  PTR = 12,
  TXT = 16,
  SRV = 33,
  ANY = 255,
}

interface Rr {
  name: string;
  type: number;
  ttl: number;
  data: Buffer;
  /** Decoded: PTR target, SRV port and target, TXT pairs, A address. */
  target?: string;
  port?: number;
  txt?: Record<string, string>;
  address?: string;
}

const encodeName = (name: string) =>
  Buffer.concat([...name.split(".").filter(Boolean).map((l) => Buffer.concat([Buffer.from([Buffer.byteLength(l)]), Buffer.from(l)])), Buffer.from([0])]);

function readName(buf: Buffer, at: number): { name: string; next: number } {
  const labels: string[] = [];
  let next = -1;
  for (let hops = 0; hops < 64; hops++) {
    const len = buf[at];
    if (len === undefined) throw new Error("short");
    if ((len & 0xc0) === 0xc0) {
      if (next < 0) next = at + 2;
      at = ((len & 0x3f) << 8) | buf[at + 1]!;
      continue;
    }
    if (len === 0) return { name: labels.join("."), next: next < 0 ? at + 1 : next };
    labels.push(buf.toString("utf8", at + 1, at + 1 + len));
    at += 1 + len;
  }
  throw new Error("loop");
}

function record(name: string, type: number, data: Buffer, ttl = TTL, flush = true): Buffer {
  const head = Buffer.alloc(10);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(flush ? 0x8001 : 1, 2);
  head.writeUInt32BE(ttl, 4);
  head.writeUInt16BE(data.length, 8);
  return Buffer.concat([encodeName(name), head, data]);
}

function packet(questions: { name: string; type: number }[], answers: Buffer[], response: boolean): Buffer {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(response ? 0x8400 : 0, 2);
  head.writeUInt16BE(questions.length, 4);
  head.writeUInt16BE(answers.length, 6);
  const qs = questions.map((q) => Buffer.concat([encodeName(q.name), Buffer.from([0, q.type, 0, 1])]));
  return Buffer.concat([head, ...qs, ...answers]);
}

function parse(buf: Buffer): { response: boolean; questions: { name: string; type: number }[]; records: Rr[] } {
  const flags = buf.readUInt16BE(2);
  const counts = [4, 6, 8, 10].map((o) => buf.readUInt16BE(o));
  let at = 12;
  const questions: { name: string; type: number }[] = [];
  for (let i = 0; i < counts[0]!; i++) {
    const n = readName(buf, at);
    questions.push({ name: n.name.toLowerCase(), type: buf.readUInt16BE(n.next) });
    at = n.next + 4;
  }
  const records: Rr[] = [];
  const total = counts[1]! + counts[2]! + counts[3]!;
  for (let i = 0; i < total && at < buf.length; i++) {
    const n = readName(buf, at);
    const type = buf.readUInt16BE(n.next);
    const ttl = buf.readUInt32BE(n.next + 4);
    const len = buf.readUInt16BE(n.next + 8);
    const start = n.next + 10;
    const data = buf.subarray(start, start + len);
    const r: Rr = { name: n.name.toLowerCase(), type, ttl, data };
    if (type === T.PTR) r.target = readName(buf, start).name.toLowerCase();
    if (type === T.SRV) {
      r.port = buf.readUInt16BE(start + 4);
      r.target = readName(buf, start + 6).name.toLowerCase();
    }
    if (type === T.A && len === 4) r.address = [...data].join(".");
    if (type === T.TXT) {
      r.txt = {};
      for (let k = 0; k < data.length; k += 1 + data[k]!) {
        const s = data.toString("utf8", k + 1, k + 1 + data[k]!);
        const eq = s.indexOf("=");
        if (eq > 0) r.txt[s.slice(0, eq).toLowerCase()] = s.slice(eq + 1);
      }
    }
    records.push(r);
    at = start + len;
  }
  return { response: (flags & 0x8000) !== 0, questions, records };
}

const txt = (pairs: Record<string, string>) =>
  Buffer.concat(
    Object.entries(pairs).map(([k, v]) => {
      const s = Buffer.from(`${k}=${v}`).subarray(0, 255);
      return Buffer.concat([Buffer.from([s.length]), s]);
    }),
  );

function ipv4s(): string[] {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i): i is os.NetworkInterfaceInfo => !!i && i.family === "IPv4" && !i.internal)
    .map((i) => i.address);
}

// ---- What the page sees --------------------------------------------------------------------------------------------

export interface LanRoom {
  id: string;
  name: string;
  who: string;
  address: string;
  port: number;
}

interface HostState {
  track: Track | null;
  playing: boolean;
  index: number;
  queue: { tracks: Track[]; offset: number } | null;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Reads a JSON body of at most MAX_BODY bytes. */
function body(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((ok, fail) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        fail(new Error("too big"));
        req.destroy();
      } else parts.push(c);
    });
    req.on("end", () => {
      try {
        const v = JSON.parse(Buffer.concat(parts).toString() || "{}") as unknown;
        ok(v && typeof v === "object" ? (v as Record<string, unknown>) : {});
      } catch (e) {
        fail(e);
      }
    });
    req.on("error", fail);
  });
}

function call(room: LanRoom, path: string, method: "GET" | "POST", token: string | null, data?: unknown, timeoutMs = 8000) {
  return new Promise<Record<string, unknown>>((ok, fail) => {
    const payload = data === undefined ? undefined : JSON.stringify(data);
    const req = http.request(
      {
        host: room.address,
        port: room.port,
        path,
        method,
        timeout: timeoutMs,
        headers: { ...(payload ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      },
      (res) => {
        const parts: Buffer[] = [];
        res.on("data", (c: Buffer) => parts.push(c));
        res.on("end", () => {
          if ((res.statusCode ?? 500) >= 300) return fail(new Error(`HTTP ${res.statusCode}`));
          try {
            ok(JSON.parse(Buffer.concat(parts).toString() || "{}") as Record<string, unknown>);
          } catch (e) {
            fail(e);
          }
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", fail);
    req.end(payload);
  });
}

/** The local network rooms for the window: `trusted` says which pages may use them. */
export function registerLan(trusted: (event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => boolean) {
  let page: WebContents | null = null;
  const toPage = (channel: string, m: unknown) => {
    if (page && !page.isDestroyed()) page.send(channel, m);
  };

  // ---- Finding rooms ----
  const found = new Map<string, LanRoom & { seen: number }>();
  let ownId = "";
  let socket: dgram.Socket | null = null;
  let canAnswer = false;
  let queryTimer: ReturnType<typeof setInterval> | null = null;

  const announceFound = () => {
    const now = Date.now();
    for (const [id, r] of found) if (now - r.seen > SEEN_MS) found.delete(id);
    toPage("musikava:lan-rooms", [...found.values()].map(({ seen: _, ...r }) => r));
  };

  const query = () => socket?.send(packet([{ name: SERVICE, type: T.PTR }], [], false), MDNS_PORT, MDNS_ADDRESS);

  function heard(msg: Buffer, from: dgram.RemoteInfo) {
    let p: ReturnType<typeof parse>;
    try {
      p = parse(msg);
    } catch {
      return;
    }
    if (!p.response) {
      // Asked for the service (a search), or for this room's own records (Android resolves them one by one).
      const own = [`${ownId}.${SERVICE}`.toLowerCase(), `musikava-${ownId}.local`.toLowerCase()];
      if (canAnswer && hosting && p.questions.some((q) => (q.name === SERVICE.toLowerCase() && (q.type === T.PTR || q.type === T.ANY)) || own.includes(q.name))) advertise();
      return;
    }
    const byName = new Map<string, Rr[]>();
    for (const r of p.records) byName.set(r.name, [...(byName.get(r.name) ?? []), r]);
    for (const ptr of p.records.filter((r) => r.type === T.PTR && r.name === SERVICE.toLowerCase())) {
      const own = byName.get(ptr.target!) ?? [];
      const srv = own.find((r) => r.type === T.SRV);
      const info = own.find((r) => r.type === T.TXT)?.txt;
      const id = text(info?.id, 24);
      if (!srv || !info || !id || id === ownId) continue;
      if (ptr.ttl === 0) {
        found.delete(id);
        continue;
      }
      const a = (byName.get(srv.target!) ?? []).find((r) => r.type === T.A)?.address;
      found.set(id, { id, name: text(info.name, 60), who: text(info.who, 60), address: a ?? from.address, port: srv.port!, seen: Date.now() });
    }
    announceFound();
  }

  function listen() {
    if (socket) return;
    const s = dgram.createSocket({ type: "udp4", reuseAddr: true });
    socket = s;
    s.on("message", heard);
    s.on("error", () => {
      s.close();
      if (socket === s) socket = null;
    });
    const joined = () => {
      for (const ip of ipv4s()) {
        try {
          s.addMembership(MDNS_ADDRESS, ip);
        } catch {
          // An interface that can't join: the others still work.
        }
      }
      s.setMulticastTTL(255);
      query();
    };
    // Port 5353 may be held by the system's own responder: then only asking works (answers come back here).
    s.once("listening", joined);
    s.bind(MDNS_PORT, () => {
      canAnswer = true;
    });
    s.once("error", () => {
      const again = dgram.createSocket({ type: "udp4", reuseAddr: true });
      socket = again;
      again.on("message", heard);
      again.bind(0, () => {
        canAnswer = false;
        query();
      });
    });
    queryTimer = setInterval(() => {
      query();
      announceFound();
    }, QUERY_MS);
  }

  // ---- Hosting ----
  const hub = roomsHub();
  let hosting: { name: string; who: string; port: number } | null = null;
  let server: http.Server | null = null;
  let state: HostState = { track: null, playing: false, index: 0, queue: null };
  /** The room's id in the hub (guests know the room by this computer's id, from mDNS). */
  let roomId = "";
  const host: Peer = {
    key: "host:this",
    who: "",
    send: (m) => {
      const msg = m as { type?: string; rooms?: { id: string }[] };
      if (msg.type === "rooms") roomId = msg.rooms?.[0]?.id ?? "";
      toPage("musikava:lan-host", m);
    },
    track: () => state,
    queue: () => state.queue,
  };

  interface Guest {
    peer: Peer;
    queue: object[];
    waiting: ((m: object[]) => void) | null;
    lastPoll: number;
  }
  const guests = new Map<string, Guest>();
  let nextGuest = 0;

  const records = (ttl = TTL) => {
    if (!hosting) return [];
    const instance = `${ownId}.${SERVICE}`;
    const target = `musikava-${ownId}.local`;
    const srv = Buffer.alloc(6);
    srv.writeUInt16BE(hosting.port, 4);
    return [
      record(SERVICE, T.PTR, encodeName(instance), ttl, false),
      record(instance, T.SRV, Buffer.concat([srv, encodeName(target)]), ttl),
      record(instance, T.TXT, txt({ id: ownId, name: hosting.name, who: hosting.who, v: "1" }), ttl),
      ...ipv4s().map((ip) => record(target, T.A, Buffer.from(ip.split(".").map(Number)), ttl)),
    ];
  };
  const advertise = (ttl = TTL) => socket?.send(packet([], records(ttl), true), MDNS_PORT, MDNS_ADDRESS);

  const deliver = (g: Guest) => {
    if (!g.waiting || !g.queue.length) return;
    const w = g.waiting;
    g.waiting = null;
    w(g.queue.splice(0));
  };

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [token, g] of guests) {
      if (!g.waiting && now - g.lastPoll > GUEST_GONE_MS) {
        hub.left(g.peer);
        guests.delete(token);
      }
    }
  }, 15_000);
  sweep.unref();

  function guestOf(req: http.IncomingMessage) {
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
    return guests.get(token) ?? null;
  }

  async function answer(req: http.IncomingMessage, res: http.ServerResponse) {
    const send = (status: number, data?: unknown) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(data === undefined ? "" : JSON.stringify(data));
    };
    const url = new URL(req.url ?? "/", "http://room");
    if (!hosting) return send(404);
    if (req.method === "GET" && url.pathname === "/room") {
      return send(200, { id: ownId, name: hosting.name, who: hosting.who, track: state.track, playing: state.playing });
    }
    if (req.method === "POST" && url.pathname === "/room/hello") {
      if (guests.size >= MAX_GUESTS) return send(503);
      const b = await body(req);
      const token = randomBytes(24).toString("base64url");
      const g: Guest = { queue: [], waiting: null, lastPoll: Date.now(), peer: null as unknown as Peer };
      g.peer = {
        key: `lan${nextGuest++}:${text(b.guest, 64) || "guest"}`,
        who: text(b.name, 40) || "?",
        send: (m) => {
          if (g.queue.length < MAX_QUEUED) g.queue.push(m);
          deliver(g);
        },
        track: () => null,
        queue: () => null,
      };
      guests.set(token, g);
      hub.joined(g.peer);
      return send(200, { token });
    }
    const g = guestOf(req);
    if (!g) return send(401);
    if (req.method === "POST" && url.pathname === "/room/send") {
      const m = await body(req);
      if (!GUEST_TYPES.has(String(m.type))) return send(400);
      hub.message(g.peer, m.type === "room.join" ? { ...m, room: roomId } : m);
      return send(200, {});
    }
    if (req.method === "GET" && url.pathname === "/room/events") {
      g.lastPoll = Date.now();
      if (g.queue.length) return send(200, { messages: g.queue.splice(0) });
      const timer = setTimeout(() => {
        g.waiting = null;
        g.lastPoll = Date.now();
        send(200, { messages: [] });
      }, POLL_MS);
      g.waiting = (messages) => {
        clearTimeout(timer);
        g.lastPoll = Date.now();
        send(200, { messages });
      };
      req.on("close", () => {
        if (!res.writableEnded) {
          clearTimeout(timer);
          g.waiting = null;
        }
      });
      return;
    }
    send(404);
  }

  async function startHosting(name: string, who: string) {
    if (!server) {
      server = http.createServer((req, res) => {
        answer(req, res).catch(() => {
          if (!res.headersSent) res.writeHead(400).end();
        });
      });
      await new Promise<void>((ok) => server!.listen(0, "0.0.0.0", ok));
    }
    const port = (server.address() as { port: number }).port;
    host.who = who;
    hosting = { name, who, port };
    hub.joined(host);
    hub.message(host, { type: "room.open", name });
    advertise();
    setTimeout(() => advertise(), 1000);
  }

  function stopHosting() {
    if (!hosting) return;
    hub.message(host, { type: "room.close" });
    advertise(0);
    hosting = null;
    for (const [token, g] of guests) {
      deliver(g);
      hub.left(g.peer);
      guests.delete(token);
    }
    hub.left(host);
    server?.close();
    server = null;
  }

  // ---- Being a guest in someone's room ----
  let visit: { room: LanRoom; token: string; stop: boolean } | null = null;

  async function poll(v: NonNullable<typeof visit>) {
    let failures = 0;
    while (!v.stop) {
      try {
        const r = await call(v.room, "/room/events", "GET", v.token, undefined, POLL_MS + 10_000);
        failures = 0;
        for (const m of (r.messages as object[] | undefined) ?? []) if (!v.stop) toPage("musikava:lan-guest", m);
      } catch {
        // The host gone (closed the app, left the Wi-Fi): after a few tries, out of the room.
        if (++failures >= 4) {
          if (!v.stop) toPage("musikava:lan-guest", { type: "room", room: null, reason: "closed" });
          break;
        }
        await new Promise((ok) => setTimeout(ok, 2000));
      }
    }
  }

  // ---- The page's side ----
  ipcMain.on("musikava:lan-start", (event, id: unknown) => {
    if (!trusted(event) || typeof id !== "string" || !/^[\w-]{8,64}$/.test(id)) return;
    page = event.sender;
    ownId = id.slice(0, 24);
    listen();
    announceFound();
  });
  ipcMain.handle("musikava:lan-host", async (event, m: unknown) => {
    if (!trusted(event) || !m || typeof m !== "object") return;
    const msg = m as Record<string, unknown>;
    if (msg.type === "room.open") {
      await startHosting(text(msg.name, 60) || text(msg.who, 60), text(msg.who, 60) || "Musikava");
    } else if (msg.type === "room.close") {
      stopHosting();
    } else if (msg.type === "state") {
      const s = msg.state as HostState | undefined;
      if (!s || !hosting) return;
      state = { track: s.track ?? null, playing: !!s.playing, index: Number(s.index) || 0, queue: s.queue ?? null };
      hub.changed(host);
    } else if (hosting && (msg.type === "room.answer" || msg.type === "room.remove")) {
      hub.message(host, msg);
    }
  });
  ipcMain.handle("musikava:lan-guest", async (event, m: unknown) => {
    if (!trusted(event) || !m || typeof m !== "object") return { ok: false };
    const msg = m as Record<string, unknown>;
    if (msg.type === "room.join") {
      const room = found.get(text(msg.room, 24));
      if (!room) return { ok: false };
      if (visit) visit.stop = true;
      try {
        const hello = await call(room, "/room/hello", "POST", null, { guest: text(msg.guest, 64), name: text(msg.who, 40) });
        const v = { room, token: String(hello.token), stop: false };
        visit = v;
        await call(room, "/room/send", "POST", v.token, { type: "room.join", room: room.id });
        void poll(v);
        return { ok: true };
      } catch {
        return { ok: false };
      }
    }
    if (!visit || !GUEST_TYPES.has(String(msg.type))) return { ok: false };
    const v = visit;
    if (msg.type === "room.leave") {
      v.stop = true;
      visit = null;
    }
    try {
      await call(v.room, "/room/send", "POST", v.token, msg);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  return {
    close() {
      stopHosting();
      if (visit) visit.stop = true;
      if (queryTimer) clearInterval(queryTimer);
      clearInterval(sweep);
      socket?.close();
      hub.close();
    },
  };
}
