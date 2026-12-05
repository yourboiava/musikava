import { create } from "zustand";
import { getT } from "../i18n";
import type { Track } from "../lib/types";
import { locally, usePlayer } from "../player/player";
import { onRoomMessage, sendSync } from "./devices";
import { toast } from "./ui";

// Rooms through the server (server/src/rooms.ts, docs/rooms.md): this device's queue opened to everyone signed in to
// the server, or this device a guest in someone else's room. The music plays on the host only; guests add tracks and
// vote to skip. Messages travel on the devices' connection (stores/devices.ts), so rooms exist where devices do
// (https).

export interface RoomSummary {
  id: string;
  name: string;
  /** The host's account name. */
  who: string;
  track: Track | null;
  playing: boolean;
  guests: number;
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
  upcoming: Track[];
  votes: number;
  needed: number;
  guests: RoomPerson[];
  /** The host's only. */
  requests?: RoomPerson[];
  /** A guest's only: voted to skip this track. */
  voted?: boolean;
}

type RoomEnd = "closed" | "refused" | "removed" | "full";

/** At most this many tracks of one guest wait in the host's queue. */
const MAX_PER_GUEST = 50;

/** The guest who added a queued track, for the queue to show (by track object, like player.ts's byYou). */
const addedBy = new WeakMap<Track, { guest: string; who: string }>();
export const roomAdder = (track: Track) => addedBy.get(track)?.who ?? null;

interface RoomsState {
  rooms: RoomSummary[];
  room: RoomView | null;
  open: boolean;
  setOpen: (open: boolean) => void;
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

export const useRooms = create<RoomsState>((set, get) => ({
  rooms: [],
  room: null,
  open: false,
  setOpen: (open) => set({ open }),
  create: (name) => sendSync({ type: "room.open", name }),
  close: () => sendSync({ type: "room.close" }),
  join: (id) => sendSync({ type: "room.join", room: id }),
  leave: () => {
    sendSync({ type: "room.leave" });
    set({ room: null });
  },
  answer: (guest, accept) => sendSync({ type: "room.answer", guest, accept }),
  remove: (guest) => sendSync({ type: "room.remove", guest }),
  add: (track) => {
    if (get().room?.role !== "guest") return;
    sendSync({ type: "room.add", track });
    toast(getT().rooms.sent(track.title));
  },
  vote: (on) => sendSync({ type: "room.vote", on }),
}));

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

onRoomMessage((m) => {
  const s = useRooms.getState();
  switch (m.type) {
    case "rooms":
      if (Array.isArray(m.rooms)) useRooms.setState({ rooms: m.rooms as RoomSummary[] });
      break;
    case "room": {
      const room = (m.room as RoomView | null) ?? null;
      const before = s.room;
      // Someone new asks to join: the host hears it wherever it is in the app.
      if (room?.role === "host") {
        const known = new Set((before?.requests ?? []).map((r) => r.id));
        for (const r of room.requests ?? []) {
          if (known.has(r.id)) continue;
          toast(getT().rooms.asks(r.who), "info", { label: getT().rooms.accept, run: () => useRooms.getState().answer(r.id, true) });
        }
      }
      if (before?.role === "asking" && room?.role === "guest") toast(getT().rooms.accepted(room.name));
      if (!room && before) {
        const reason = m.reason as RoomEnd | undefined;
        if (reason && reason in ENDED) toast(ENDED[reason]());
      } else if (!room && m.reason === "full") {
        toast(ENDED.full());
      }
      useRooms.setState({ room });
      break;
    }
    case "room.add":
      if (s.room?.role === "host" && m.track && typeof m.guest === "string") hostAdd(m.track as Track, m.guest, String(m.who ?? ""));
      break;
    case "room.skip":
      if (s.room?.role === "host") {
        locally(() => usePlayer.getState().next());
        toast(getT().rooms.skipped);
      }
      break;
    case "room.slow":
      toast(getT().rooms.slow);
      break;
    case "rooms.off":
      // Connected again, the server sends the room back.
      useRooms.setState({ rooms: [], room: null });
      break;
  }
});
