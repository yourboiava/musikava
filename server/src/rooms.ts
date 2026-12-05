import { sanitizePlayable } from "./library.js";
import type { Track } from "./types.js";

// Rooms (docs/rooms.md), through the server: a device opens its queue to everyone signed in to this server, any
// account. Others ask to join; once the host accepts, they add tracks to the host's queue and vote to skip. The
// music plays on the host's device only. Rooms live in memory, like the devices of sync.ts, and travel on the same
// WebSocket. Guests never learn the host's device id, nor the host theirs: each guest gets a random id per room.

/** A room closes when its host has been gone this long (a phone that dropped the connection gets it back). */
const HOST_GONE_MS = 60_000;
const MAX_ROOMS = 50;
const MAX_GUESTS = 30;
const MAX_REQUESTS = 20;
/** Adds per guest in ADD_WINDOW_MS: against floods (the host's app caps what each guest has queued). */
const MAX_ADDS = 5;
const ADD_WINDOW_MS = 60_000;
/** Up next as guests see it. */
const MAX_UPCOMING = 50;
/** Guests' tracks remembered per room, to show who added each one. */
const MAX_ADDED = 300;
const ROOM_ID = /^[A-Za-z0-9_-]{12}$/;
const GUEST_ID = /^[A-Za-z0-9_-]{12}$/;

/** A connected device, as rooms see it. `key`: account and device, stable across reconnections. */
export interface Peer {
  key: string;
  /** The account's name (or the device's, without accounts). */
  who: string;
  send(m: object): void;
  /** What the device plays and its queue (sync.ts keeps them). */
  track(): { track: Track | null; playing: boolean; index: number } | null;
  queue(): { tracks: Track[]; offset: number } | null;
}

export interface RoomInfo {
  id: string;
  name: string;
  who: string;
  track: Track | null;
  playing: boolean;
  guests: number;
}

interface Guest {
  id: string;
  key: string;
  who: string;
  peer: Peer | null;
  in: boolean;
  adds: number[];
}

interface Room {
  id: string;
  name: string;
  hostKey: string;
  who: string;
  host: Peer | null;
  guests: Map<string, Guest>;
  votes: Set<string>;
  trackId: string | null;
  /** Track id to the guest who added it, oldest first. */
  added: Map<string, string>;
  closing: ReturnType<typeof setTimeout> | null;
}

/** Why a device is no longer in a room. */
export type RoomEnd = "closed" | "refused" | "removed" | "full";

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
// Web Crypto, not node:crypto: the same code runs the Android app's rooms on the Wi-Fi (web/src/native/lanRooms.ts).
const newId = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(9))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
/** The account part of a peer's key ("<account>:<device>"). */
const accountOf = (key: string) => key.slice(0, key.indexOf(":"));

export function roomsHub() {
  const rooms = new Map<string, Room>();
  const peers = new Map<string, Peer>();

  const online = (r: Room) => [...r.guests.values()].filter((g) => g.in && g.peer);
  /** Votes needed to skip: more than half of the guests here now. */
  const needed = (r: Room) => Math.floor(online(r).length / 2) + 1;

  /**
   * The account's device that plays for the room: the one playing now, else the one that opened it, else any of them.
   * Guests' tracks and skips go there, and what it plays is what the room shows.
   */
  const player = (r: Room): Peer | null => {
    const mine = own(r);
    return mine.find((p) => p.track()?.playing) ?? r.host ?? mine[0] ?? null;
  };

  const info = (r: Room): RoomInfo => {
    const s = player(r)?.track();
    return { id: r.id, name: r.name, who: r.who, track: s?.track ?? null, playing: !!s?.playing, guests: online(r).length };
  };

  const list = () => [...rooms.values()].filter((r) => player(r)).map(info);
  const announce = () => {
    const m = { type: "rooms", rooms: list() };
    for (const p of peers.values()) p.send(m);
  };

  const upcoming = (r: Room): (Track & { by?: string })[] => {
    const p = player(r);
    const q = p?.queue();
    const s = p?.track();
    if (!q || !s) return [];
    return q.tracks
      .slice(Math.max(0, s.index - q.offset + 1))
      .slice(0, MAX_UPCOMING)
      .map((t) => (r.added.has(t.id) ? { ...t, by: r.added.get(t.id) } : t));
  };

  /** What the host and each guest (or would-be guest) of the room see. */
  const update = (r: Room) => {
    const base = { ...info(r), hostHere: !!player(r), upcoming: upcoming(r), votes: r.votes.size, needed: needed(r) };
    const guests = [...r.guests.values()].filter((g) => g.in).map((g) => ({ id: g.id, who: g.who, online: !!g.peer }));
    const requests = [...r.guests.values()].filter((g) => !g.in).map((g) => ({ id: g.id, who: g.who }));
    for (const p of own(r)) p.send({ type: "room", room: { ...base, role: "host", guests, requests } });
    for (const g of r.guests.values()) {
      g.peer?.send({ type: "room", room: { ...base, role: g.in ? "guest" : "asking", guests, voted: r.votes.has(g.id) } });
    }
  };

  const end = (peer: Peer | null, reason: RoomEnd) => peer?.send({ type: "room", room: null, reason });

  const close = (r: Room) => {
    if (r.closing) clearTimeout(r.closing);
    rooms.delete(r.id);
    for (const p of own(r)) end(p, "closed");
    for (const g of r.guests.values()) end(g.peer, "closed");
    announce();
  };

  /** The account's room, whichever of its devices opened it: every device of the account is its host. */
  const hostedBy = (key: string) => [...rooms.values()].find((r) => accountOf(r.hostKey) === accountOf(key));
  /** The account's devices connected now (the one playing among them). */
  const own = (r: Room) => [...peers.values()].filter((p) => accountOf(p.key) === accountOf(r.hostKey));
  const guestOf = (key: string) => {
    for (const r of rooms.values()) for (const g of r.guests.values()) if (g.key === key) return { r, g };
    return null;
  };

  const leave = (key: string) => {
    const at = guestOf(key);
    if (!at) return;
    at.r.guests.delete(at.g.id);
    at.r.votes.delete(at.g.id);
    update(at.r);
    announce();
  };

  /** The votes reached the bar: the host skips. */
  const checkVotes = (r: Room) => {
    if (r.votes.size && r.votes.size >= needed(r)) {
      r.votes.clear();
      player(r)?.send({ type: "room.skip" });
    }
  };

  return {
    /** A device connected (or connected again): it gets the rooms, and its own room back if it had one. */
    joined(peer: Peer) {
      peers.set(peer.key, peer);
      peer.send({ type: "rooms", rooms: list() });
      const mine = hostedBy(peer.key);
      if (mine) {
        // A device of the account is back: the room stays (the one that opened it takes its place again).
        if (mine.closing) clearTimeout(mine.closing);
        mine.closing = null;
        if (mine.hostKey === peer.key) mine.host = peer;
        announce();
        update(mine);
        return;
      }
      const at = guestOf(peer.key);
      if (at) {
        at.g.peer = peer;
        update(at.r);
      }
    },

    /** A device went away: a room whose account has no device left waits a minute for one; a guest stays in (one still asking is dropped). */
    left(peer: Peer) {
      if (peers.get(peer.key) !== peer) return;
      peers.delete(peer.key);
      const mine = hostedBy(peer.key);
      if (mine) {
        if (mine.host === peer) mine.host = null;
        // Closed only once none of the account's devices is left.
        if (!own(mine).length && !mine.closing) {
          mine.closing = setTimeout(() => (own(mine).length ? (mine.closing = null) : close(mine)), HOST_GONE_MS);
          (mine.closing as { unref?: () => void }).unref?.();
        }
        update(mine);
        announce();
        return;
      }
      const at = guestOf(peer.key);
      if (!at || at.g.peer !== peer) return;
      if (!at.g.in) at.r.guests.delete(at.g.id);
      else at.g.peer = null;
      at.r.votes.delete(at.g.id);
      update(at.r);
      checkVotes(at.r);
      announce();
    },

    /** The host's track or queue changed: votes start again on a new track. */
    changed(peer: Peer) {
      const r = hostedBy(peer.key);
      if (!r || player(r) !== peer) return;
      const id = peer.track()?.track?.id ?? null;
      const moved = id !== r.trackId;
      if (moved) {
        r.trackId = id;
        r.votes.clear();
      }
      update(r);
      if (moved) announce();
    },

    /** A room.* message from a device. True if it was one. */
    message(peer: Peer, m: Record<string, unknown>): boolean {
      switch (m.type) {
        case "room.open": {
          const name = text(m.name, 60) || `${peer.who}`;
          const mine = hostedBy(peer.key);
          if (mine) {
            mine.name = name;
            update(mine);
            announce();
            return true;
          }
          if (rooms.size >= MAX_ROOMS) {
            end(peer, "full");
            return true;
          }
          leave(peer.key);
          const r: Room = {
            id: newId(),
            name,
            hostKey: peer.key,
            who: peer.who,
            host: peer,
            guests: new Map(),
            votes: new Set(),
            trackId: peer.track()?.track?.id ?? null,
            added: new Map(),
            closing: null,
          };
          rooms.set(r.id, r);
          update(r);
          announce();
          return true;
        }
        case "room.close": {
          const r = hostedBy(peer.key);
          if (r) close(r);
          return true;
        }
        case "room.join": {
          const id = text(m.room, 12);
          const r = ROOM_ID.test(id) ? rooms.get(id) : undefined;
          if (!r || !player(r)) return true;
          // The account's own room: its devices are already in it, as hosts.
          if (accountOf(r.hostKey) === accountOf(peer.key)) {
            update(r);
            return true;
          }
          const at = guestOf(peer.key);
          if (at?.r === r) {
            update(r);
            return true;
          }
          if (r.guests.size >= MAX_GUESTS + MAX_REQUESTS || [...r.guests.values()].filter((g) => !g.in).length >= MAX_REQUESTS) {
            end(peer, "full");
            return true;
          }
          leave(peer.key);
          const g: Guest = { id: newId(), key: peer.key, who: peer.who, peer, in: false, adds: [] };
          r.guests.set(g.id, g);
          update(r);
          return true;
        }
        case "room.leave":
          leave(peer.key);
          return true;
        case "room.answer":
        case "room.remove": {
          const r = hostedBy(peer.key);
          const gid = text(m.guest, 12);
          const g = r && GUEST_ID.test(gid) ? r.guests.get(gid) : undefined;
          if (!r || !g) return true;
          if (m.type === "room.answer" && m.accept === true && !g.in) {
            if ([...r.guests.values()].filter((x) => x.in).length >= MAX_GUESTS) return true;
            g.in = true;
          } else {
            r.guests.delete(g.id);
            r.votes.delete(g.id);
            end(g.peer, m.type === "room.answer" ? "refused" : "removed");
            checkVotes(r);
          }
          update(r);
          announce();
          return true;
        }
        case "room.add": {
          const at = guestOf(peer.key);
          if (!at || !at.g.in) return true;
          const to = player(at.r);
          if (!to) {
            peer.send({ type: "room.nohost" });
            return true;
          }
          let track: Track;
          try {
            track = sanitizePlayable(m.track);
          } catch {
            return true;
          }
          const now = Date.now();
          at.g.adds = at.g.adds.filter((t) => now - t < ADD_WINDOW_MS);
          if (at.g.adds.length >= MAX_ADDS) {
            peer.send({ type: "room.slow" });
            return true;
          }
          at.g.adds.push(now);
          at.r.added.delete(track.id);
          at.r.added.set(track.id, at.g.who);
          if (at.r.added.size > MAX_ADDED) at.r.added.delete(at.r.added.keys().next().value!);
          to.send({ type: "room.add", track, guest: at.g.id, who: at.g.who });
          peer.send({ type: "room.sent", title: track.title });
          return true;
        }
        case "room.vote": {
          const at = guestOf(peer.key);
          if (!at || !at.g.in || !player(at.r)) return true;
          if (m.on === false) at.r.votes.delete(at.g.id);
          else at.r.votes.add(at.g.id);
          checkVotes(at.r);
          update(at.r);
          return true;
        }
        default:
          return false;
      }
    },

    close() {
      for (const r of rooms.values()) if (r.closing) clearTimeout(r.closing);
      rooms.clear();
      peers.clear();
    },
  };
}
