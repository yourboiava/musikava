import { BooksIcon, BroadcastIcon, MicrophoneStageIcon, CloudArrowDownIcon, HouseIcon, MagnifyingGlassIcon, UserCircleIcon } from "@phosphor-icons/react";
import { useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { NavLink, useLocation, useNavigate } from "react-router";
import { cn } from "../lib/format";
import { useT } from "../i18n";
import { NOW_PLAYING_HASH, paths } from "../lib/routes";
import { useHasOffline } from "../stores/downloads";
import { selectShown, selectShownDuration, selectShownPosition, selectShownStatus, usePlayer, useStatusText } from "../player/player";
import { Artwork } from "./Artwork";
import { DevicesButton, ElsewhereNote } from "./Devices";
import { PlayPauseIcon } from "./Controls";

const tabs = [
  { to: paths.home, key: "home", Icon: HouseIcon, end: true },
  { to: paths.search, key: "search", Icon: MagnifyingGlassIcon, end: false },
  { to: paths.library, key: "library", Icon: BooksIcon, end: false },
  { to: paths.podcasts, key: "podcasts", Icon: MicrophoneStageIcon, end: false },
  { to: paths.live, key: "live", Icon: BroadcastIcon, end: false },
  { to: paths.offline, key: "offline", Icon: CloudArrowDownIcon, end: false },
  { to: paths.profile, key: "profile", Icon: UserCircleIcon, end: false },
] as const;

export function TabBar() {
  const t = useT();
  // Offline shows once something is downloaded on this device (or there are files of your own to play).
  const offline = useHasOffline();
  const shown = tabs.filter((x) => x.key !== "offline" || offline);
  return (
    <nav
      aria-label={t.nav.main}
      className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t border-line bg-bg/85 backdrop-blur-xl"
    >
      {/* Music, podcasts and live streams side by side: as many columns as tabs, labels smaller past five. */}
      <ul className={cn("mx-auto grid h-16 max-w-xl", shown.length > 5 && "[&_a]:text-[10px]")} style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>
        {shown.map(({ to, key, Icon, end }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  "relative flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors",
                  isActive ? "text-fg" : "text-fg-3",
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={cn(
                      "absolute top-0 h-[3px] w-8 rounded-b-full bg-accent transition-transform duration-300 ease-out-expo",
                      isActive ? "scale-x-100" : "scale-x-0",
                    )}
                  />
                  <Icon size={24} weight={isActive ? "fill" : "regular"} />
                  {t.nav[key]}
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Sideways this far first makes it a swipe on the mini player; up or down first, nothing (the page scrolls). */
const SWIPE_START = 12;
/** Let go past this share of the bar's width and the track changes. */
const SWIPE_COMMIT = 0.25;

/**
 * The mini player's sideways swipe (touch only): to the right, the next track; to the left, the previous one. The
 * title follows the finger; past a quarter of the bar it changes, before it goes back. Taps still open Now Playing.
 */
function useTrackSwipe(onNext: () => void, onPrev: () => void) {
  const [dx, setDx] = useState(0);
  const gesture = useRef<{ id: number; x: number; y: number; width: number; moving: boolean } | null>(null);
  const ended = useRef(0);
  const reset = () => {
    gesture.current = null;
    setDx(0);
  };
  return {
    dx,
    handlers: {
      onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.pointerType !== "touch") return;
        gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, width: e.currentTarget.offsetWidth, moving: false };
      },
      onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => {
        const g = gesture.current;
        if (!g || g.id !== e.pointerId) return;
        const mx = e.clientX - g.x;
        if (!g.moving) {
          if (Math.abs(e.clientY - g.y) > SWIPE_START && Math.abs(e.clientY - g.y) >= Math.abs(mx)) return reset();
          if (Math.abs(mx) < SWIPE_START) return;
          g.moving = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        setDx(mx);
      },
      onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => {
        const g = gesture.current;
        if (!g || g.id !== e.pointerId) return;
        const mx = e.clientX - g.x;
        if (g.moving) {
          ended.current = Date.now();
          if (Math.abs(mx) >= g.width * SWIPE_COMMIT) {
            navigator.vibrate?.(8);
            (mx > 0 ? onNext : onPrev)();
          }
        }
        reset();
      },
      onPointerCancel: reset,
      // The click that follows a swipe isn't a tap on the bar.
      onClickCapture: (e: ReactMouseEvent) => {
        if (Date.now() - ended.current < 400) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
    },
  };
}

export function MiniPlayer() {
  // This device's track, or the one playing on the device it controls.
  const track = usePlayer(selectShown);
  const position = usePlayer(selectShownPosition);
  const duration = usePlayer(selectShownDuration);
  const status = usePlayer(selectShownStatus);
  const statusText = useStatusText();
  const toggle = usePlayer((s) => s.toggle);
  const swipe = useTrackSwipe(usePlayer((s) => s.next), usePlayer((s) => s.prev));
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  if (!track) return null;
  const pct = duration > 0 ? Math.min(100, (position / duration) * 100) : 0;

  return (
    <div className="fixed inset-x-2 bottom-[calc(72px+env(safe-area-inset-bottom))] z-20">
      <div className="island p-1! shadow-[0_10px_30px_rgb(0_0_0/0.35)]">
        <div {...swipe.handlers} className="island-core relative flex h-14 touch-pan-y items-center gap-3 overflow-hidden pr-1 pl-1.5">
          <button
            type="button"
            // The page stays as it is behind the sheet: its address (a search's query) and what it was opened with (a
            // Discover shelf has its songs only there; without them it went back to Home, closing the sheet).
            onClick={() => navigate({ pathname: location.pathname, search: location.search, hash: NOW_PLAYING_HASH }, { state: location.state })}
            className={cn("flex min-w-0 flex-1 items-center gap-3 text-left", swipe.dx === 0 && "transition-transform duration-200")}
            style={swipe.dx ? { transform: `translateX(${swipe.dx}px)`, opacity: Math.max(0.3, 1 - Math.abs(swipe.dx) / 300) } : undefined}
            aria-label={t.player.openNowPlaying(track.title)}
          >
            <Artwork src={track.thumb} className="size-11 rounded-[10px]" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{track.title}</span>
              <span className={cn("block truncate text-xs", status === "error" ? "text-danger" : "text-fg-2")}>
                {statusText ?? track.artist}
              </span>
            </span>
          </button>
          <DevicesButton size="md" />
          <button
            type="button"
            onClick={toggle}
            aria-label={status === "loading" ? t.common.stopLoading : status === "playing" ? t.common.pause : t.common.play}
            className="group/play grid size-11 shrink-0 place-items-center rounded-full text-fg active:scale-90"
          >
            <PlayPauseIcon size={24} />
          </button>
          <span className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-surface-4">
            <span className="block h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
          </span>
        </div>
        <ElsewhereNote className="pt-1 pb-0.5" />
      </div>
    </div>
  );
}
