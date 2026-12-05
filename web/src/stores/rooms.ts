import { create } from "zustand";
import { getT } from "../i18n";
import { Capacitor } from "@capacitor/core";
import { desktop, type LanBridge } from "../lib/desktop";
import { deviceId } from "../lib/device";
import type { Track } from "../lib/types";
import { locally, usePlayer } from "../player/player";
import { useAuth } from "./auth";
import { deviceName, onRoomMessage, sendSync, useDevices } from "./devices";
import { toast } from "./ui";

// Rooms (docs/rooms.md): this device's queue opened to others, or this device a guest in someone else's room. The
// music plays on the host only; guests add tracks and vote to skip. Two ways to reach a room, with the same messages:
// - through the server (server/src/rooms.ts), on the devices' connection (stores/devices.ts), where devices are (https);
// - on the local network, in the desktop app (desktop/src/lan.ts) and the Android app (native/lanRooms.ts): rooms
//   found with mDNS, hosted on this device. With or without a server: the app on its own and the app connected to a
//   server see each other's rooms on the same Wi-Fi.
// A room opened in an app connected to a server is opened both ways; its host sees the guests of both.

export interface RoomSummary {
  id: string;
  name: string;
  /** The host's account name. */
  who: string;
  track: Track | null;
  playing: boolean;
  guests: number;
  /** Found on the local network (no track or guests known until joined). */
  lan?: boolean;
}

export interface RoomPerson {
  id: string;
  who: string;
  online?: boolean;
}

export interface RoomView extends Omit<RoomSummary, "guests"> {
  role: "host" | "guest" | "asking";
  /** The host is connected (a room waits a minute for a host that dropped). */
  hostHere: boolean;
  /** `by`: the guest who added it, when one did. */
  upcoming: (Track & { by?: string })[];
  votes: number;
  needed: number;
  guests: RoomPerson[];
  /** The host's only. */
  requests?: RoomPerson[];
  /** A guest's only: voted to skip this track. */
  voted?: boolean;
}

type RoomEnd = "closed" | "refused" | "removed" | "full";
type Via = "server" | "lan";

/** At most this many tracks of one guest wait in the host's queue. */
const MAX_PER_GUEST = 50;

/** The guest who added a queued track, for the queue to show (by track object, like player.ts's byYou). */
const addedBy = new WeakMap<Track, { guest: string; who: string }>();
export const roomAdder = (track: Track) => addedBy.get(track)?.who ?? null;

let lan: LanBridge | undefined;

interface RoomsState {
  /** Rooms through the server, and found on the local network. */
  rooms: RoomSummary[];
  lanRooms: RoomSummary[];
  /** This device's room as the server sees it, or the room it's a guest in (either way). */
  room: RoomView | null;
  /** Hosting: the same room on the local network (its guests and requests). */
  lanRoom: RoomView | null;
  /** How the guest's room is reached. */
  via: Via | null;
  /** Rooms on the local network work here (the desktop or Android app). */
  lanOn: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** A guest's track swiped to the queue: asked whether it goes to this device's queue or to the room. */
  asking: Track | null;
  setAsking: (track: Track | null) => void;
  create: (name: string) => void;
  close: () => void;
  join: (id: string) => void;
  leave: () => void;
  answer: (guest: string, accept: boolean) => void;
  remove: (guest: string) => void;
  /** A guest's: the track goes to the host's queue. */
  add: (track: Track) => void;
  vote: (on: boolean) => void;
}

/** The name guests see. */
const myName = () => useAuth.getState().user?.username || deviceName().name;

const serverOn = () => useDevices.getState().status === "on";

export const useRooms = create<RoomsState>((set, get) => {
  /** A guest's message, the way its room is reached. */
  const toHost = (m: object) => {
    if (get().via === "lan") void lan?.guest(m);
    else sendSync(m);
  };
  /** A host's message about a guest, to where that guest is. */
  const aboutGuest = (guest: string, m: object) => {
    const inLan = [...(get().lanRoom?.requests ?? []), ...(get().lanRoom?.guests ?? [])].some((g) => g.id === guest);
    if (inLan) void lan?.host(m);
    else sendSync(m);
  };
  return {
    rooms: [],
    lanRooms: [],
    room: null,
    lanRoom: null,
    via: null,
    lanOn: false,
    open: false,
    setOpen: (open) => set({ open }),
    asking: null,
    setAsking: (asking) => set({ asking }),
    create: (name) => {
      if (serverOn()) sendSync({ type: "room.open", name });
      if (lan) {
        lan.host({ type: "room.open", name, who: myName() }).then(hostStateOn, () => toast(getT().rooms.lanFailed, "error"));
      }
    },
    close: () => {
      sendSync({ type: "room.close" });
      if (lan && get().lanRoom) void lan.host({ type: "room.close" });
      set({ lanRoom: null });
    },
    join: (id) => {
      if (get().lanRooms.some((r) => r.id === id) && lan) {
        set({ via: "lan" });
        void lan.guest({ type: "room.join", room: id, guest: deviceId(), who: myName() }).then((r) => {
          if (!r.ok) {
            set({ via: null });
            toast(getT().rooms.ended.closed);
          }
        });
        return;
      }
      set({ via: "server" });
      sendSync({ type: "room.join", room: id });
    },
    leave: () => {
      toHost({ type: "room.leave" });
      set({ room: null, via: null });
    },
    answer: (guest, accept) => aboutGuest(guest, { type: "room.answer", guest, accept }),
    remove: (guest) => aboutGuest(guest, { type: "room.remove", guest }),
    add: (track) => {
      if (get().room?.role !== "guest") return;
      toHost({ type: "room.add", track });
      // Through the server, the server says whether it got there (room.sent, room.nohost).
      if (get().via === "lan") toast(getT().rooms.sent(track.title));
    },
    vote: (on) => toHost({ type: "room.vote", on }),
  };
});

/** The room as this device's dialog shows it: hosting both ways, the guests and requests of both together. */
export function useRoomView(): RoomView | null {
  const room = useRooms((s) => s.room);
  const lanRoom = useRooms((s) => s.lanRoom);
  if (!lanRoom) return room;
  if (!room || room.role !== "host") return room ?? lanRoom;
  return {
    ...room,
    guests: [...room.guests, ...lanRoom.guests],
    requests: [...(room.requests ?? []), ...(lanRoom.requests ?? [])],
    votes: Math.max(room.votes, lanRoom.votes),
  };
}

/** Every room to show: the local network's first; one also seen through the server shows once. */
export function useAllRooms(): RoomSummary[] {
  const rooms = useRooms((s) => s.rooms);
  const lanRooms = useRooms((s) => s.lanRooms);
  const same = (a: RoomSummary, b: RoomSummary) => a.who === b.who && a.name === b.name;
  return [...lanRooms, ...rooms.filter((r) => !lanRooms.some((l) => same(l, r)))];
}

/** A guest's track, into this host's queue: after what was queued by hand, marked with the guest's name. */
function hostAdd(track: Track, guest: string, who: string) {
  const p = usePlayer.getState();
  const waiting = p.queue.slice(p.index + 1).filter((t) => addedBy.get(t)?.guest === guest).length;
  if (waiting >= MAX_PER_GUEST) return;
  const before = new Set(p.queue);
  locally(() => usePlayer.getState().addToQueue(track));
  const entry = usePlayer.getState().queue.find((t) => !before.has(t) && t.id === track.id);
  if (entry) addedBy.set(entry, { guest, who });
  toast(getT().rooms.added(who, track.title));
}

const ENDED: Record<RoomEnd, () => string> = {
  closed: () => getT().rooms.ended.closed,
  refused: () => getT().rooms.ended.refused,
  removed: () => getT().rooms.ended.removed,
  full: () => getT().rooms.ended.full,
};

/** Someone new asks to join: the host hears it wherever it is in the app. */
function newRequests(before: RoomView | null, room: RoomView | null) {
  if (room?.role !== "host") return;
  const known = new Set((before?.requests ?? []).map((r) => r.id));
  for (const r of room.requests ?? []) {
    if (known.has(r.id)) continue;
    toast(getT().rooms.asks(r.who), "info", { label: getT().rooms.accept, run: () => useRooms.getState().answer(r.id, true) });
  }
}

type Message = Record<string, unknown> & { type: string };

/** A message about rooms: from the server, from this computer's own room on the local network, or from a room visited. */
function handle(m: Message, from: "server" | "lanHost" | "lanGuest") {
  const s = useRooms.getState();
  switch (m.type) {
    case "rooms":
      if (from === "server" && Array.isArray(m.rooms)) useRooms.setState({ rooms: m.rooms as RoomSummary[] });
      break;
    case "room": {
      const room = (m.room as RoomView | null) ?? null;
      if (from === "lanHost") {
        newRequests(s.lanRoom, room);
        useRooms.setState({ lanRoom: room?.role === "host" ? room : null });
        break;
      }
      // A guest's room comes only the way it was joined.
      if (from === "lanGuest" && s.via !== "lan") break;
      if (from === "server" && s.via === "lan") break;
      const before = s.room;
      newRequests(before, room);
      if (before?.role === "asking" && room?.role === "guest") toast(getT().rooms.accepted(room.name));
      const reason = m.reason as RoomEnd | undefined;
      if (!room && reason && reason in ENDED && (before || reason === "full")) toast(ENDED[reason]());
      useRooms.setState({ room, via: room ? (room.role === "host" ? null : (s.via ?? "server")) : null });
      break;
    }
    case "room.add":
      if (m.track && typeof m.guest === "string") hostAdd(m.track as Track, m.guest, String(m.who ?? ""));
      break;
    case "room.skip":
      locally(() => usePlayer.getState().next());
      toast(getT().rooms.skipped);
      break;
    case "room.sent":
      toast(getT().rooms.sent(String(m.title ?? "")));
      break;
    case "room.nohost":
      toast(getT().rooms.noHost, "error");
      break;
    case "room.slow":
      toast(getT().rooms.slow);
      break;
    case "rooms.off":
      // Connected again, the server sends the room back.
      useRooms.setState({ rooms: [], ...(s.via !== "lan" ? { room: null } : {}) });
      break;
  }
}

onRoomMessage((m) => handle(m, "server"));

// ---- The local network (desktop app) ----

let stateOff: (() => void) | null = null;

/** Hosting on the local network: what plays here goes to the room (lan.ts keeps it for the guests). */
function hostStateOn() {
  const bridge = lan;
  if (!bridge || stateOff) return;
  const push = () => {
    const p = usePlayer.getState();
    const track = p.queue[p.index] ?? null;
    void bridge.host({
      type: "state",
      state: {
        track,
        playing: !!track && (p.status === "playing" || p.status === "loading"),
        index: p.index,
        queue: { tracks: p.queue.slice(p.index, p.index + 51), offset: p.index },
      },
    });
  };
  push();
  stateOff = usePlayer.subscribe((s, prev) => {
    if (s.queue !== prev.queue || s.index !== prev.index || s.status !== prev.status) push();
  });
}

function startLan(bridge: LanBridge) {
  lan = bridge;
  useRooms.setState({ lanOn: true });
  lan.start(deviceId());
  lan.on("rooms", (list) => {
    if (!Array.isArray(list)) return;
    const lanRooms = (list as { id: string; name: string; who: string }[]).map((r) => ({
      id: r.id,
      name: r.name,
      who: r.who,
      track: null,
      playing: false,
      guests: 0,
      lan: true,
    }));
    useRooms.setState({ lanRooms });
  });
  lan.on("host", (m) => {
    if (!m || typeof m !== "object") return;
    handle(m as Message, "lanHost");
    // The room closed: what plays here no longer goes there.
    if ((m as Message).type === "room" && !(m as Message).room) {
      stateOff?.();
      stateOff = null;
    }
  });
  lan.on("guest", (m) => {
    if (m && typeof m === "object") handle(m as Message, "lanGuest");
  });
}

if (desktop?.lan) startLan(desktop.lan);
else if (import.meta.env.MODE === "native" && Capacitor.getPlatform() === "android") {
  void import("../native/lanRooms").then((m) => startLan(m.androidLan));
}
