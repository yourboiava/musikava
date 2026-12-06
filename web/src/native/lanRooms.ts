import { CapacitorHttp, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { roomsHub, type Peer } from "../../../server/src/rooms";
import type { LanBridge } from "../lib/desktop";
import type { Track } from "../lib/types";

// Rooms on the Wi-Fi in the Android app (docs/rooms.md, step 3): what desktop/src/lan.ts does on a computer, with the
// same mDNS service and HTTP API, so phones and computers find and join each other's rooms. Android's side
// (MusikavaLanPlugin.java) only finds rooms, advertises this one and carries HTTP; the room itself runs here, with the
// server's own rooms code, and guests reach other rooms through Capacitor's HTTP (plain http on the Wi-Fi).

interface LanRoom {
  id: string;
  name: string;
  who: string;
  address: string;
  port: number;
}

interface LanRequest {
  rid: number;
  method: string;
  path: string;
  auth: string;
  body: string;
}

interface LanPlugin {
  start(o: { id: string }): Promise<void>;
  host(o: { name: string; who: string }): Promise<{ port: number }>;
  unhost(): Promise<void>;
  respond(o: { rid: number; status: number; body: string }): Promise<void>;
  addListener(event: "rooms", fn: (d: { rooms: LanRoom[] }) => void): Promise<PluginListenerHandle>;
  addListener(event: "request", fn: (r: LanRequest) => void): Promise<PluginListenerHandle>;
}

const Lan = registerPlugin<LanPlugin>("MusikavaLan");

const POLL_MS = 25_000;
/** A guest that stopped polling for this long has left. */
const GUEST_GONE_MS = 60_000;
const MAX_GUESTS = 50;
const MAX_QUEUED = 200;
const GUEST_TYPES = new Set(["room.join", "room.leave", "room.add", "room.vote"]);

interface HostState {
  track: Track | null;
  playing: boolean;
  index: number;
  queue: { tracks: Track[]; offset: number } | null;
}

interface Guest {
  peer: Peer;
  queue: object[];
  /** The long poll waiting for messages: its request id and timer. */
  waiting: { rid: number; timer: ReturnType<typeof setTimeout> } | null;
  lastPoll: number;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const token = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const listeners = { rooms: new Set<(m: unknown) => void>(), host: new Set<(m: unknown) => void>(), guest: new Set<(m: unknown) => void>() };
const emit = (channel: keyof typeof listeners, m: unknown) => listeners[channel].forEach((fn) => fn(m));

// ---- Finding rooms ----
const found = new Map<string, LanRoom>();

// ---- Hosting ----
const hub = roomsHub();
let hosting: { name: string; who: string } | null = null;
let state: HostState = { track: null, playing: false, index: 0, queue: null };
let ownId = "";
/** The room's id in the hub (guests know the room by this phone's id, from mDNS). */
let roomId = "";
const host: Peer = {
  key: "host:this",
  who: "",
  send: (m) => {
    const msg = m as { type?: string; rooms?: { id: string }[] };
    if (msg.type === "rooms") roomId = msg.rooms?.[0]?.id ?? "";
    emit("host", m);
  },
  track: () => state,
  queue: () => state.queue,
};
const guests = new Map<string, Guest>();
let nextGuest = 0;

const reply = (rid: number, status: number, data?: unknown) =>
  void Lan.respond({ rid, status, body: data === undefined ? "" : JSON.stringify(data) }).catch(() => {});

function deliver(g: Guest) {
  if (!g.waiting || !g.queue.length) return;
  const { rid, timer } = g.waiting;
  clearTimeout(timer);
  g.waiting = null;
  g.lastPoll = Date.now();
  reply(rid, 200, { messages: g.queue.splice(0) });
}

setInterval(() => {
  const now = Date.now();
  for (const [t, g] of guests) {
    if (!g.waiting && now - g.lastPoll > GUEST_GONE_MS) {
      hub.left(g.peer);
      guests.delete(t);
    }
  }
}, 15_000);

function parse(body: string): Record<string, unknown> {
  try {
    const v = JSON.parse(body || "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** A request to this phone's room (the same API as desktop/src/lan.ts). */
function answer(req: LanRequest) {
  const path = req.path.split("?")[0];
  if (!hosting) return reply(req.rid, 404);
  if (req.method === "GET" && path === "/room") {
    return reply(req.rid, 200, { id: ownId, name: hosting.name, who: hosting.who, track: state.track, playing: state.playing });
  }
  if (req.method === "POST" && path === "/room/hello") {
    if (guests.size >= MAX_GUESTS) return reply(req.rid, 503);
    const b = parse(req.body);
    const t = token();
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
    guests.set(t, g);
    hub.joined(g.peer);
    return reply(req.rid, 200, { token: t });
  }
  const g = guests.get(/^Bearer (\S+)$/.exec(req.auth)?.[1] ?? "");
  if (!g) return reply(req.rid, 401);
  if (req.method === "POST" && path === "/room/send") {
    const m = parse(req.body);
    if (!GUEST_TYPES.has(String(m.type))) return reply(req.rid, 400);
    hub.message(g.peer, m.type === "room.join" ? { ...m, room: roomId } : m);
    return reply(req.rid, 200, {});
  }
  if (req.method === "GET" && path === "/room/events") {
    g.lastPoll = Date.now();
    // A poll that replaces one still waiting (its connection dropped): that one ends empty.
    if (g.waiting) {
      clearTimeout(g.waiting.timer);
      reply(g.waiting.rid, 200, { messages: [] });
      g.waiting = null;
    }
    if (g.queue.length) return reply(req.rid, 200, { messages: g.queue.splice(0) });
    const timer = setTimeout(() => {
      g.waiting = null;
      g.lastPoll = Date.now();
      reply(req.rid, 200, { messages: [] });
    }, POLL_MS);
    g.waiting = { rid: req.rid, timer };
    return;
  }
  reply(req.rid, 404);
}

async function startHosting(name: string, who: string) {
  await Lan.host({ name, who });
  host.who = who;
  hosting = { name, who };
  hub.joined(host);
  hub.message(host, { type: "room.open", name });
}

function stopHosting() {
  if (!hosting) return;
  hub.message(host, { type: "room.close" });
  hosting = null;
  for (const [t, g] of guests) {
    deliver(g);
    hub.left(g.peer);
    guests.delete(t);
  }
  hub.left(host);
  void Lan.unhost().catch(() => {});
}

// ---- Being a guest in someone's room ----
let visit: { room: LanRoom; token: string; stop: boolean } | null = null;

async function call(room: LanRoom, path: string, method: "GET" | "POST", auth: string | null, data?: unknown, timeoutMs = 8000) {
  const address = room.address.includes(":") ? `[${room.address}]` : room.address;
  const res = await CapacitorHttp.request({
    url: `http://${address}:${room.port}${path}`,
    method,
    headers: { ...(data !== undefined ? { "content-type": "application/json" } : {}), ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
    data,
    connectTimeout: 5000,
    readTimeout: timeoutMs,
    responseType: "json",
  });
  if (res.status >= 300) throw new Error(`HTTP ${res.status}`);
  const body = typeof res.data === "string" ? parse(res.data) : res.data;
  return (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
}

async function poll(v: NonNullable<typeof visit>) {
  let failures = 0;
  while (!v.stop) {
    try {
      const r = await call(v.room, "/room/events", "GET", v.token, undefined, POLL_MS + 10_000);
      failures = 0;
      for (const m of (r.messages as object[] | undefined) ?? []) if (!v.stop) emit("guest", m);
    } catch {
      // The host gone (closed the app, left the Wi-Fi): after a few tries, out of the room.
      if (++failures >= 4) {
        if (!v.stop) emit("guest", { type: "room", room: null, reason: "closed" });
        break;
      }
      await new Promise((ok) => setTimeout(ok, 2000));
    }
  }
}

let started = false;

/** The Android app's rooms on the Wi-Fi, the way stores/rooms.ts uses the desktop app's. */
export const androidLan: LanBridge = {
  start(id) {
    ownId = id.slice(0, 24);
    if (!started) {
      started = true;
      void Lan.addListener("rooms", (d) => {
        found.clear();
        for (const r of d.rooms ?? []) if (r?.id) found.set(r.id, r);
        emit("rooms", [...found.values()]);
      });
      void Lan.addListener("request", answer);
    }
    void Lan.start({ id }).catch(() => {});
  },
  async host(m) {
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
  },
  async guest(m) {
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
  },
  on(channel, fn) {
    listeners[channel].add(fn);
    return () => listeners[channel].delete(fn);
  },
};
