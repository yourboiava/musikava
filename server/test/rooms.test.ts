import assert from "node:assert/strict";
import { test } from "node:test";
import { roomsHub, type Peer } from "../src/rooms.js";
import type { Track } from "../src/types.js";

// Ids as YouTube has them: 11 characters.
const song = (name: string): Track => ({ id: name.padEnd(11, "_"), title: name, artist: "A", duration: 200, thumb: "", art: "", kind: "song" }) as Track;

type Msg = Record<string, unknown> & { type: string };

function peer(key: string, who: string, playing: Track | null = null) {
  const inbox: Msg[] = [];
  let track = playing;
  const p: Peer & { inbox: Msg[]; play(t: Track): void; last(type: string): Msg | undefined } = {
    key,
    who,
    inbox,
    send: (m) => inbox.push(m as Msg),
    track: () => ({ track, playing: !!track, index: 0 }),
    queue: () => (track ? { tracks: [track, song("next1")], offset: 0 } : null),
    play: (t) => {
      track = t;
    },
    last: (type) => [...inbox].reverse().find((m) => m.type === type),
  };
  return p;
}

const roomOf = (p: ReturnType<typeof peer>) => p.last("room")?.room as Record<string, unknown> | null;

function setup() {
  const hub = roomsHub();
  const host = peer("1:host", "ava", song("t1"));
  const g1 = peer("2:g1", "bea");
  const g2 = peer("3:g2", "cam");
  const g3 = peer("4:g3", "dan");
  for (const p of [host, g1, g2, g3]) hub.joined(p);
  hub.message(host, { type: "room.open", name: "Festa" });
  const id = (host.last("rooms")!.rooms as { id: string }[])[0].id;
  return { hub, host, g1, g2, g3, id };
}

function admit(s: ReturnType<typeof setup>, ...guests: ReturnType<typeof peer>[]) {
  for (const g of guests) {
    s.hub.message(g, { type: "room.join", room: s.id });
    const req = (roomOf(s.host)!.requests as { id: string; who: string }[]).find((r) => r.who === g.who)!;
    s.hub.message(s.host, { type: "room.answer", guest: req.id, accept: true });
  }
}

test("a room is listed to everyone, with its track", () => {
  const { g2, id } = setup();
  const rooms = g2.last("rooms")!.rooms as { id: string; name: string; who: string; track: Track }[];
  assert.equal(rooms.length, 1);
  assert.equal(rooms[0].id, id);
  assert.equal(rooms[0].name, "Festa");
  assert.equal(rooms[0].who, "ava");
  assert.equal(rooms[0].track.title, "t1");
});

test("a guest asks, the host accepts, the guest adds a track", () => {
  const s = setup();
  s.hub.message(s.g1, { type: "room.join", room: s.id });
  assert.equal(roomOf(s.g1)!.role, "asking");
  // Asking isn't enough to add.
  s.hub.message(s.g1, { type: "room.add", track: song("x") });
  assert.equal(s.host.last("room.add"), undefined);
  const req = (roomOf(s.host)!.requests as { id: string }[])[0];
  s.hub.message(s.host, { type: "room.answer", guest: req.id, accept: true });
  assert.equal(roomOf(s.g1)!.role, "guest");
  assert.deepEqual((roomOf(s.g1)!.upcoming as Track[]).map((t) => t.title), ["next1"]);
  s.hub.message(s.g1, { type: "room.add", track: song("x") });
  const add = s.host.last("room.add")!;
  assert.equal((add.track as Track).title, "x");
  assert.equal(add.who, "bea");
  assert.equal(add.guest, req.id);
});

test("a refused guest is told, and can't add", () => {
  const s = setup();
  s.hub.message(s.g1, { type: "room.join", room: s.id });
  const req = (roomOf(s.host)!.requests as { id: string }[])[0];
  s.hub.message(s.host, { type: "room.answer", guest: req.id, accept: false });
  assert.equal(roomOf(s.g1), null);
  assert.equal(s.g1.last("room")!.reason, "refused");
  s.hub.message(s.g1, { type: "room.add", track: song("x") });
  assert.equal(s.host.last("room.add"), undefined);
});

test("no more than 5 adds a minute per guest", () => {
  const s = setup();
  admit(s, s.g1);
  for (let i = 0; i < 7; i++) s.hub.message(s.g1, { type: "room.add", track: song(`x${i}`) });
  assert.equal(s.host.inbox.filter((m) => m.type === "room.add").length, 5);
  assert.ok(s.g1.last("room.slow"));
});

test("a bad track is dropped", () => {
  const s = setup();
  admit(s, s.g1);
  s.hub.message(s.g1, { type: "room.add", track: { id: "../../etc" } });
  assert.equal(s.host.last("room.add"), undefined);
});

test("more than half of the guests skip the track; votes start again on the next one", () => {
  const s = setup();
  admit(s, s.g1, s.g2, s.g3);
  s.hub.message(s.g1, { type: "room.vote" });
  assert.equal(s.host.last("room.skip"), undefined);
  assert.equal(roomOf(s.g2)!.votes, 1);
  assert.equal(roomOf(s.g2)!.needed, 2);
  s.hub.message(s.g2, { type: "room.vote" });
  assert.ok(s.host.last("room.skip"));
  s.host.play(song("t2"));
  s.hub.changed(s.host);
  assert.equal(roomOf(s.g1)!.votes, 0);
});

test("a vote counts once per guest, and a guest can take it back", () => {
  const s = setup();
  admit(s, s.g1, s.g2, s.g3);
  s.hub.message(s.g1, { type: "room.vote" });
  s.hub.message(s.g1, { type: "room.vote" });
  assert.equal(roomOf(s.g1)!.votes, 1);
  s.hub.message(s.g1, { type: "room.vote", on: false });
  assert.equal(roomOf(s.g1)!.votes, 0);
});

test("a guest gone offline no longer counts for the majority", () => {
  const s = setup();
  admit(s, s.g1, s.g2, s.g3);
  s.hub.message(s.g1, { type: "room.vote" });
  s.hub.left(s.g2);
  s.hub.left(s.g3);
  // One guest left online, who voted: skipped.
  assert.ok(s.host.last("room.skip"));
});

test("the host removes a guest; closing tells everyone", () => {
  const s = setup();
  admit(s, s.g1, s.g2);
  const g1 = (roomOf(s.host)!.guests as { id: string; who: string }[]).find((g) => g.who === "bea")!;
  s.hub.message(s.host, { type: "room.remove", guest: g1.id });
  assert.equal(s.g1.last("room")!.reason, "removed");
  s.hub.message(s.host, { type: "room.close" });
  assert.equal(s.g2.last("room")!.reason, "closed");
  assert.deepEqual(s.g3.last("rooms")!.rooms, []);
});

test("a host that reconnects gets its room back, with its guests", () => {
  const s = setup();
  admit(s, s.g1);
  s.hub.left(s.host);
  assert.deepEqual(s.g2.last("rooms")!.rooms, []);
  const again = peer("1:host", "ava", song("t1"));
  s.hub.joined(again);
  assert.equal(roomOf(again)!.role, "host");
  assert.equal((roomOf(again)!.guests as unknown[]).length, 1);
  s.hub.message(s.g1, { type: "room.add", track: song("y") });
  assert.equal((again.last("room.add")!.track as Track).title, "y");
  s.hub.close();
});

test("only the host answers, removes and closes", () => {
  const s = setup();
  s.hub.message(s.g1, { type: "room.join", room: s.id });
  const req = (roomOf(s.host)!.requests as { id: string }[])[0];
  s.hub.message(s.g2, { type: "room.answer", guest: req.id, accept: true });
  assert.equal(roomOf(s.g1)!.role, "asking");
  s.hub.message(s.g2, { type: "room.close" });
  assert.equal((s.g3.last("rooms")!.rooms as unknown[]).length, 1);
});

test("guests don't see the host's device id, nor each other's", () => {
  const s = setup();
  admit(s, s.g1, s.g2);
  const seen = JSON.stringify([...s.g1.inbox, ...s.g2.inbox]);
  assert.ok(!seen.includes("1:host") && !seen.includes("2:g1") && !seen.includes("3:g2"));
});

test("another device of the host's account is in the room as a host, without asking", () => {
  const s = setup();
  const phone = peer("1:phone", "ava");
  s.hub.joined(phone);
  assert.equal(roomOf(phone)!.role, "host");
  s.hub.message(phone, { type: "room.join", room: s.id });
  assert.equal(roomOf(phone)!.role, "host");
  assert.equal((roomOf(phone)!.requests as unknown[]).length, 0);
  // It answers requests; tracks still go to the device that plays.
  s.hub.message(s.g1, { type: "room.join", room: s.id });
  const req = (roomOf(phone)!.requests as { id: string }[])[0];
  s.hub.message(phone, { type: "room.answer", guest: req.id, accept: true });
  s.hub.message(s.g1, { type: "room.add", track: song("x") });
  assert.ok(s.host.last("room.add"));
  assert.equal(phone.last("room.add"), undefined);
  // Its leaving doesn't close the room; closing from it does, for every device.
  s.hub.left(phone);
  assert.equal((s.g2.last("rooms")!.rooms as unknown[]).length, 1);
  const back = peer("1:phone", "ava");
  s.hub.joined(back);
  s.hub.message(back, { type: "room.close" });
  assert.equal(s.host.last("room")!.reason, "closed");
  assert.equal(s.g1.last("room")!.reason, "closed");
});

test("guests' tracks go to the account's device that plays, even if another opened the room", () => {
  const hub = roomsHub();
  const pc = peer("1:pc", "ava");
  const phone = peer("1:phone", "ava", song("t1"));
  const g1 = peer("2:g1", "bea");
  for (const p of [pc, phone, g1]) hub.joined(p);
  hub.message(pc, { type: "room.open", name: "Festa" });
  const id = (g1.last("rooms")!.rooms as { id: string; track: Track }[])[0];
  assert.equal(id.track.title, "t1");
  hub.message(g1, { type: "room.join", room: id.id });
  const req = (roomOf(pc)!.requests as { id: string }[])[0];
  hub.message(pc, { type: "room.answer", guest: req.id, accept: true });
  hub.message(g1, { type: "room.add", track: song("x") });
  assert.equal((phone.last("room.add")!.track as Track).title, "x");
  assert.equal(pc.last("room.add"), undefined);
  assert.equal(g1.last("room.sent")!.title, "x");
  // The opener gone, the room stays while the phone is there.
  hub.left(pc);
  assert.equal((g1.last("rooms")!.rooms as unknown[]).length, 1);
  assert.equal(roomOf(g1)!.hostHere, true);
});

test("a track added with nobody of the host's account connected is refused, the guest told", () => {
  const s = setup();
  admit(s, s.g1);
  s.hub.left(s.host);
  s.hub.message(s.g1, { type: "room.add", track: song("x") });
  assert.ok(s.g1.last("room.nohost"));
  assert.equal(s.g1.last("room.sent"), undefined);
});

test("up next says which guest added a track", () => {
  const s = setup();
  admit(s, s.g1);
  s.hub.message(s.g1, { type: "room.add", track: song("next1") });
  s.hub.changed(s.host);
  const up = roomOf(s.g1)!.upcoming as (Track & { by?: string })[];
  assert.equal(up[0].by, "bea");
});
