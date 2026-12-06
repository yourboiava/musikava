# Rooms (step 1 built: rooms through the server)

A **room** is a device's queue opened to other people: the host creates it, others find it, ask to join, and once the
host accepts they add songs to the host's queue. The music plays on the host's device only (a party, a car, a
speaker); guests are remotes that can only add.

## Who sees a room

| Host | Seen by |
|---|---|
| Connected to a server | Every device signed in to that server (any account), and every app on the same Wi-Fi |
| On its own (standalone) | Every app on the same Wi-Fi, standalone or connected to a server |

A browser tab can't look at the local network: it sees only the rooms its server relays. The apps (Android, iPhone,
Windows, Linux) see both, merged, each room once (by its id).

## Two ways to reach a room

**Through the server** (`server/src/rooms.ts`, over the existing `/api/sync` WebSocket):
- unlike Devices, rooms are server-wide, not per account: the server keeps a list of open rooms (host's connection,
  room id, name, host's display name, track playing) and sends it to every connected device;
- `room.join` from a guest goes to the host's connection; the host's answer goes back to the guest;
- `room.add` from an accepted guest is checked (sanitizeTrack, at most 5 adds a minute per guest, 50 queued at once)
  and passed to the host. The host's app puts it in its queue as "added by <name>".
- The room closes when the host closes it or disconnects for more than a minute.

**On the local network** (no server needed):
- the host advertises `_musikava._tcp` with mDNS/DNS-SD, TXT record `id`, `name`, `v=1`;
- it answers a small HTTP API on a random port:
  - `GET /room`: name, host, track playing, guests' count;
  - `POST /room/join` `{ guestId, name }` returns `{ request }`; `GET /room/join/<request>` waits (long poll, 25 s)
    for the host's answer, then returns `{ accepted, token }`;
  - `POST /room/queue` with `Authorization: Bearer <token>` and `{ track }`;
  - `GET /room/events?since=` (long poll): queue and track changes, the room closing.
- Plain HTTP on the Wi-Fi: the token is random per guest and per room, ends with the room, and only allows adding
  tracks. No library, no account, nothing else is exposed.

A host connected to a server does both: the server relays it to the server's devices, mDNS to the Wi-Fi. A guest that
sees the same room both ways uses the local network (faster, works if the server goes away).

## Per platform

| Platform | Advertise and browse | Local HTTP server |
|---|---|---|
| Android | `NsdManager` (native plugin) | small Java server on a `ServerSocket` in `PlaybackService`'s process |
| iPhone | `NWListener` / `NWBrowser` (Bonjour); Info.plist needs `NSLocalNetworkUsageDescription` and `NSBonjourServices` | `NWListener` |
| Windows, Linux | Electron main process: multicast DNS with `node:dgram` (no new dependency) | `node:http` in the main process |
| Browser | none | none: server rooms only |

## The host's side

- **Create a room**: name (default: "<your name>'s room"), switch on; a banner says it's open and how many are in.
- **Requests** show as a notice with Accept / Refuse; accepted guests are listed, each removable.
- Added tracks go into the queue like tracks the host queued (they come before the album or radio), marked with the
  guest's name; the host can remove or move them as usual.
- Closing the room (or the app) ends every guest's token.

## The guest's side

- **Rooms** (a button next to Devices) lists the rooms nearby and on the server.
- **Ask to join** waits for the host; accepted, the room shows the track playing and the queue, and every track's menu
  and swipe gain **Add to the room**.
- A guest standalone searches YouTube itself and sends the track; the host plays it with its own source.

## Order of work

1. Server rooms: `rooms.ts`, messages on `/api/sync`, the UI (create, list, ask, accept, add). **Done** (December 2026):
   `server/src/rooms.ts`, `web/src/stores/rooms.ts`, `web/src/components/Rooms.tsx`; tried with two browsers.
2. Local network on Windows and Linux (Electron): mDNS and the HTTP API, shared message handling with step 1. **Written**
   (`desktop/src/lan.ts`, December 2026), not tried on a real network yet. The HTTP API carries the same messages as
   the server: `POST /room/hello` `{ guest, name }` gives a token; `POST /room/send` (room.join, room.leave, room.add,
   room.vote); `GET /room/events` long poll; `GET /room`.
3. Android: NSD and the HTTP server, native plugin (`MusikavaLanPlugin.java`); the room itself runs in the page (`web/src/native/lanRooms.ts`, the server's `rooms.ts`), same API as the desktop. On in the app on its own and connected to a server, so both see each other's rooms on the same Wi-Fi (a browser can't: no mDNS there). Written, not yet tried on phones.
4. iPhone: Bonjour, only checked by CI (no device to try it on).

## Decided (5 December 2026)

- **Only the host plays.** Guests don't hear the music on their own device.
- **Guests add freely:** no approval per track once they're in (only a cap against floods, e.g. 50 queued per guest).
- **Guests vote to skip:** the track playing is skipped when more than half of the guests in the room vote for it
  (the host's skip always works). Votes reset on every track. New messages: `room.vote` (guest) and the vote count in
  the room's state (server relay and `GET /room/events`); on the local network `POST /room/vote`.
