import { ArrowRightIcon, CheckIcon, QueueIcon, SkipForwardIcon, UsersThreeIcon, XIcon } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useT } from "../i18n";
import { cn } from "../lib/format";
import { paths } from "../lib/routes";
import { usePlayer } from "../player/player";
import { useAuth } from "../stores/auth";
import { useDevices } from "../stores/devices";
import { useAllRooms, useRooms, useRoomView, type RoomSummary, type RoomView } from "../stores/rooms";
import { Artwork } from "./Artwork";
import { IconButton } from "./IconButton";
import { Modal } from "./Modal";

// Rooms (stores/rooms.ts): the button next to Devices, the dialog, a line on Home when rooms are open, the room's own
// page (views/Room.tsx: RoomScreen) and the question a guest's swipe asks (queue or room).

/** Rooms are there with the server's devices (https), or on the local network in the desktop and Android apps. */
function useRoomsAvailable() {
  const status = useDevices((s) => s.status);
  const lanOn = useRooms((s) => s.lanOn);
  return status !== "off" || lanOn;
}

const pill = "flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-medium transition-transform active:scale-[0.97]";
const primary = cn(pill, "bg-accent text-accent-ink");
const secondary = cn(pill, "bg-surface-3 text-fg ring-1 ring-line hover:bg-surface-1");

/** In a room (and in it already, not still asking): its page. Otherwise the dialog, to open or join one. */
function useShowRoom() {
  const room = useRoomView();
  const setOpen = useRooms((s) => s.setOpen);
  const navigate = useNavigate();
  return () => (room && room.role !== "asking" ? navigate(paths.room) : setOpen(true));
}

/** Opens the rooms. Accent while in a room; a dot while someone asks to join yours. */
export function RoomsButton({ size = "sm", className }: { size?: "sm" | "md"; className?: string }) {
  const available = useRoomsAvailable();
  const room = useRoomView();
  const show = useShowRoom();
  const t = useT();
  if (!available) return null;
  return (
    <IconButton label={t.rooms.title} size={size} active={!!room} onClick={show} className={cn("relative", className)}>
      <UsersThreeIcon size={size === "sm" ? 18 : 22} weight={room ? "fill" : "regular"} />
      {!!room?.requests?.length && <span className="absolute top-1 right-1 size-2 rounded-full bg-accent" />}
    </IconButton>
  );
}

/** On Home: the room this device is in, or the rooms open (or a way to open one), a tap from the dialog. */
export function RoomsBanner() {
  const rooms = useAllRooms();
  const room = useRoomView();
  const show = useShowRoom();
  const available = useRoomsAvailable();
  const t = useT();
  if (!available) return null;
  return (
    <div className="px-4 pb-6 md:px-6">
      <button
        type="button"
        onClick={show}
        className="flex w-full min-w-0 items-center gap-3 rounded-2xl bg-accent-soft p-3 text-left ring-1 ring-accent/40 transition-transform active:scale-[0.99]"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent text-accent-ink">
          <UsersThreeIcon size={20} weight="fill" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{room ? t.rooms.inRoom(room.name) : rooms.length ? t.rooms.banner(rooms.length) : t.rooms.title}</span>
          <span className="block truncate text-xs text-fg-2">
            {room
              ? room.track
                ? `${room.track.title} - ${room.track.artist}`
                : t.rooms.nothingPlaying
              : rooms.length
                ? rooms.map((r) => r.name).join(", ")
                : t.rooms.openTitle}
          </span>
        </span>
      </button>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-4 first:mt-0">
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-fg-3 uppercase">{title}</h3>
      {children}
    </section>
  );
}

function Playing({ room }: { room: RoomView | RoomSummary }) {
  const t = useT();
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-surface-1 p-2 ring-1 ring-line">
      {room.track ? (
        <>
          <Artwork src={room.track.thumb} className="size-12 rounded-[10px]" />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{room.track.title}</p>
            <p className="truncate text-xs text-fg-2">{room.track.artist}</p>
          </div>
        </>
      ) : (
        <p className="px-2 py-3 text-sm text-fg-2">{t.rooms.nothingPlaying}</p>
      )}
    </div>
  );
}

function Lobby() {
  const rooms = useAllRooms();
  const create = useRooms((s) => s.create);
  const join = useRooms((s) => s.join);
  const [name, setName] = useState("");
  const t = useT();
  // Unnamed: "<account>'s room" (on a device with no account, the server or the Wi-Fi names it after the device).
  const me = useAuth((s) => s.user?.username);
  const fallback = me ? t.rooms.defaultName(me) : "";
  return (
    <>
      <Section title={t.rooms.openTitle}>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            create(name.trim() || fallback);
          }}
        >
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            placeholder={fallback || t.rooms.namePlaceholder}
            aria-label={t.rooms.namePlaceholder}
            className="h-10 min-w-0 flex-1 rounded-full bg-bg px-4 text-[15px] ring-1 ring-line focus:ring-accent focus:outline-none"
          />
          <button type="submit" className={primary}>
            {t.rooms.open}
          </button>
        </form>
      </Section>
      <Section title={t.rooms.nearby}>
        {rooms.length ? (
          <ul className="flex flex-col gap-1">
            {rooms.map((r) => (
              <li key={r.id} className="flex items-center gap-3 rounded-xl px-2 py-2">
                <Artwork src={r.track?.thumb ?? ""} className="size-10 rounded-[8px]" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{r.name}</span>
                  <span className="block truncate text-xs text-fg-2">
                    {t.rooms.by(r.who)} · {r.lan ? t.rooms.nearbyLan : t.rooms.guests(r.guests)}
                    {r.track && ` · ${r.track.title}`}
                  </span>
                </span>
                <button type="button" onClick={() => join(r.id)} className={secondary}>
                  {t.rooms.ask}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-2">{t.rooms.none}</p>
        )}
      </Section>
    </>
  );
}

function Host({ room }: { room: RoomView }) {
  const { close, answer, remove } = useRooms.getState();
  const t = useT();
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs text-fg-3">{t.rooms.yours}</p>
          <p className="truncate text-lg font-semibold">{room.name}</p>
        </div>
        <button type="button" onClick={close} className={cn(secondary, "text-danger")}>
          {t.rooms.closeRoom}
        </button>
      </div>
      {!!room.requests?.length && (
        <Section title={t.rooms.requests}>
          <ul className="flex flex-col gap-1">
            {room.requests.map((r) => (
              <li key={r.id} className="flex items-center gap-2 rounded-xl bg-accent-soft px-3 py-2 ring-1 ring-accent/40">
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.who}</span>
                <button type="button" onClick={() => answer(r.id, false)} className={secondary}>
                  {t.rooms.refuse}
                </button>
                <button type="button" onClick={() => answer(r.id, true)} className={primary}>
                  <CheckIcon size={16} weight="bold" /> {t.rooms.accept}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title={t.rooms.guestList}>
        {room.guests.length ? (
          <ul className="flex flex-col gap-1">
            {room.guests.map((g) => (
              <li key={g.id} className="flex items-center gap-2 rounded-xl px-2 py-1.5">
                <span className={cn("size-2 shrink-0 rounded-full", g.online ? "bg-accent" : "bg-fg-3")} />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {g.who}
                  {!g.online && <span className="text-fg-3"> ({t.rooms.offline})</span>}
                </span>
                <IconButton label={t.rooms.removeGuest(g.who)} size="sm" onClick={() => remove(g.id)}>
                  <XIcon size={16} />
                </IconButton>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-2">{t.rooms.noGuests}</p>
        )}
        {room.votes > 0 && <p className="mt-2 text-xs text-fg-2">{t.rooms.votes(room.votes, room.needed)}</p>}
      </Section>
    </>
  );
}

function Guest({ room }: { room: RoomView }) {
  const { leave, vote } = useRooms.getState();
  const t = useT();
  if (room.role === "asking") {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-lg font-semibold">{room.name}</p>
        <p className="text-sm text-fg-2">{t.rooms.asking(room.who)}</p>
        <button type="button" onClick={leave} className={secondary}>
          {t.rooms.cancel}
        </button>
      </div>
    );
  }
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs text-fg-3">{t.rooms.by(room.who)}</p>
          <p className="truncate text-lg font-semibold">{room.name}</p>
        </div>
        <button type="button" onClick={leave} className={secondary}>
          {t.rooms.leave}
        </button>
      </div>
      {!room.hostHere && <p className="mb-3 text-sm text-fg-2">{t.rooms.hostAway}</p>}
      <Section title={t.rooms.nowPlaying}>
        <Playing room={room} />
        {room.track && (
          <div className="mt-2 flex items-center gap-3">
            <button type="button" onClick={() => vote(!room.voted)} className={room.voted ? primary : secondary}>
              <SkipForwardIcon size={16} weight="fill" /> {room.voted ? t.rooms.unvote : t.rooms.voteSkip}
            </button>
            <span className="text-xs text-fg-2">{t.rooms.votes(room.votes, room.needed)}</span>
          </div>
        )}
      </Section>
      {!!room.upcoming.length && (
        <Section title={t.rooms.upNext}>
          <ol className="flex flex-col gap-1">
            {room.upcoming.slice(0, 20).map((track, i) => (
              <li key={`${track.id}-${i}`} className="flex items-center gap-3 px-1 py-1">
                <Artwork src={track.thumb} className="size-9 rounded-[8px]" />
                <span className="min-w-0">
                  <span className="block truncate text-sm">{track.title}</span>
                  <span className="block truncate text-xs text-fg-2">{track.artist}</span>
                </span>
              </li>
            ))}
          </ol>
        </Section>
      )}
      <p className="mt-3 text-xs leading-relaxed text-fg-3">{t.rooms.addHint}</p>
    </>
  );
}

export function RoomsDialog() {
  const open = useRooms((s) => s.open);
  const setOpen = useRooms((s) => s.setOpen);
  const room = useRoomView();
  const status = useDevices((s) => s.status);
  const available = useRoomsAvailable();
  const navigate = useNavigate();
  const t = useT();
  return (
    <Modal open={open && available} onClose={() => setOpen(false)} title={t.rooms.title}>
      {status === "connecting" && <p className="mb-2 text-sm text-fg-2">{t.devices.connecting}</p>}
      {room && room.role !== "asking" && (
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            navigate(paths.room);
          }}
          className={cn(primary, "mb-4 w-full justify-center")}
        >
          {t.rooms.screen} <ArrowRightIcon size={16} weight="bold" />
        </button>
      )}
      {!room ? <Lobby /> : room.role === "host" ? <Host room={room} /> : <Guest room={room} />}
      {!room && <p className="mt-4 text-xs leading-relaxed text-fg-3">{t.rooms.note}</p>}
    </Modal>
  );
}

/** A guest's swipe to the queue: this device's queue, or the room's. */
export function RoomAddDialog() {
  const track = useRooms((s) => s.asking);
  const setAsking = useRooms((s) => s.setAsking);
  const t = useT();
  if (!track) return null;
  const close = () => setAsking(null);
  return (
    <Modal open onClose={close} title={t.rooms.addWhere(track.title)}>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => {
            close();
            useRooms.getState().add(track);
          }}
          className={cn(primary, "h-11 justify-center")}
        >
          <UsersThreeIcon size={18} weight="fill" /> {t.rooms.toRoom}
        </button>
        <button
          type="button"
          onClick={() => {
            close();
            usePlayer.getState().addToQueue(track);
          }}
          className={cn(secondary, "h-11 justify-center")}
        >
          <QueueIcon size={18} weight="bold" /> {t.rooms.toMyQueue}
        </button>
      </div>
    </Modal>
  );
}

/** The room's page: what plays (big), the vote, what's next and who added it; the host's guests and requests. */
export function RoomScreen({ room }: { room: RoomView }) {
  const { close, leave, vote, answer, remove } = useRooms.getState();
  const navigate = useNavigate();
  const t = useT();
  const host = room.role === "host";
  const art = room.track ? room.track.art || room.track.thumb : "";
  return (
    <div className="flex flex-col gap-8 px-4 pt-6 pb-10 md:px-6 md:pt-8">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-fg-3">{host ? t.rooms.yours : t.rooms.by(room.who)}</p>
          <h1 className="truncate text-3xl font-semibold tracking-tight">{room.name}</h1>
          <p className="text-sm text-fg-2">{t.rooms.guests(room.guests.filter((g) => g.online !== false).length)}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (host) close();
            else leave();
            navigate(paths.home);
          }}
          className={cn(secondary, host && "text-danger")}
        >
          {host ? t.rooms.closeRoom : t.rooms.leave}
        </button>
      </div>
      {!room.hostHere && <p className="text-sm text-fg-2">{t.rooms.hostAway}</p>}

      <section className="flex flex-col items-center gap-4 md:flex-row md:items-end">
        <Artwork src={art} className="aspect-square w-full max-w-72 rounded-[20px] shadow-2xl md:w-56" />
        <div className="flex w-full min-w-0 flex-col gap-3">
          <p className="text-xs font-semibold tracking-wide text-accent-text uppercase">{t.rooms.nowPlaying}</p>
          {room.track ? (
            <div className="min-w-0">
              <p className="truncate text-2xl font-semibold tracking-tight">{room.track.title}</p>
              <p className="truncate text-fg-2">{room.track.artist}</p>
            </div>
          ) : (
            <p className="text-fg-2">{t.rooms.nothingPlaying}</p>
          )}
          {room.track && (
            <div className="flex flex-wrap items-center gap-3">
              {!host && (
                <button type="button" onClick={() => vote(!room.voted)} className={room.voted ? primary : secondary}>
                  <SkipForwardIcon size={16} weight="fill" /> {room.voted ? t.rooms.unvote : t.rooms.voteSkip}
                </button>
              )}
              <span className="text-xs text-fg-2">{t.rooms.votes(room.votes, room.needed)}</span>
            </div>
          )}
        </div>
      </section>

      <Section title={t.rooms.upNext}>
        {room.upcoming.length ? (
          <ol className="flex flex-col gap-1">
            {room.upcoming.map((track, i) => (
              <li key={`${track.id}-${i}`} className="flex items-center gap-3 rounded-xl px-1 py-1.5">
                <span className="w-5 shrink-0 text-right text-xs text-fg-3 tabular-nums">{i + 1}</span>
                <Artwork src={track.thumb} className="size-11 rounded-[8px]" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{track.title}</span>
                  <span className="block truncate text-xs text-fg-2">
                    {track.artist}
                    {track.by && <span className="text-accent-text"> · {t.rooms.addedBy(track.by)}</span>}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-fg-2">{t.rooms.nothingPlaying}</p>
        )}
        {!host && <p className="mt-3 text-xs leading-relaxed text-fg-3">{t.rooms.addHint}</p>}
      </Section>

      {host && !!room.requests?.length && (
        <Section title={t.rooms.requests}>
          <ul className="flex flex-col gap-1">
            {room.requests.map((r) => (
              <li key={r.id} className="flex items-center gap-2 rounded-xl bg-accent-soft px-3 py-2 ring-1 ring-accent/40">
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.who}</span>
                <button type="button" onClick={() => answer(r.id, false)} className={secondary}>
                  {t.rooms.refuse}
                </button>
                <button type="button" onClick={() => answer(r.id, true)} className={primary}>
                  <CheckIcon size={16} weight="bold" /> {t.rooms.accept}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title={t.rooms.guestList}>
        {room.guests.length ? (
          <ul className="flex flex-col gap-1">
            {room.guests.map((g) => (
              <li key={g.id} className="flex items-center gap-2 rounded-xl px-2 py-1.5">
                <span className={cn("size-2 shrink-0 rounded-full", g.online ? "bg-accent" : "bg-fg-3")} />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {g.who}
                  {!g.online && <span className="text-fg-3"> ({t.rooms.offline})</span>}
                </span>
                {host && (
                  <IconButton label={t.rooms.removeGuest(g.who)} size="sm" onClick={() => remove(g.id)}>
                    <XIcon size={16} />
                  </IconButton>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-2">{t.rooms.noGuests}</p>
        )}
      </Section>
    </div>
  );
}
