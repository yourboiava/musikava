import { BooksIcon, BroadcastIcon, MicrophoneStageIcon, CloudArrowDownIcon, HouseIcon, MagnifyingGlassIcon, UserCircleIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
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

/** The tabs on the bar: Offline once something is downloaded on this device (or there are files of your own to play). */
function useShownTabs() {
  const offline = useHasOffline();
  return tabs.filter((x) => x.key !== "offline" || offline);
}

/** A sideways swipe this long (and mostly sideways, and quick) on a page goes to the next tab. */
const TAB_SWIPE_MIN = 70;
const TAB_SWIPE_MS = 600;
/** Starts this close to the screen's edges are Android's back gesture: left to it. */
const TAB_SWIPE_EDGE = 24;

/** Whether a touch starts on something that takes sideways swipes itself: a row with actions, a shelf that scrolls. */
function swipesItself(target: EventTarget | null, page: HTMLElement): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== page; el = el.parentElement) {
    if (el.matches("[data-row-swipe], input, textarea, [role=slider]")) return true;
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

/**
 * Phones: a sideways swipe on a tab's page goes to the tab beside it, as on the bar: to the right the tab on the left,
 * to the left the one on the right. Pages that aren't a tab (an album, an artist) and swipes on rows and shelves stay as
 * they are.
 */
export function useTabSwipe(page: RefObject<HTMLElement | null>, on: boolean) {
  const shown = useShownTabs();
  const location = useLocation();
  const navigate = useNavigate();
  const here = useRef({ shown, path: location.pathname, navigate });
  here.current = { shown, path: location.pathname, navigate };
  useEffect(() => {
    const el = page.current;
    if (!on || !el) return;
    let start: { x: number; y: number; at: number } | null = null;
    const down = (e: TouchEvent) => {
      const p = e.touches[0];
      start =
        e.touches.length === 1 && p.clientX > TAB_SWIPE_EDGE && p.clientX < window.innerWidth - TAB_SWIPE_EDGE && !swipesItself(e.target, el)
          ? { x: p.clientX, y: p.clientY, at: Date.now() }
          : null;
    };
    const up = (e: TouchEvent) => {
      const s = start;
      start = null;
      const p = e.changedTouches[0];
      if (!s || !p || Date.now() - s.at > TAB_SWIPE_MS) return;
      const dx = p.clientX - s.x;
      if (Math.abs(dx) < TAB_SWIPE_MIN || Math.abs(dx) < 2 * Math.abs(p.clientY - s.y)) return;
      const { shown, path, navigate } = here.current;
      const at = shown.findIndex((x) => (x.end ? path === x.to : path === x.to || path.startsWith(`${x.to}/`)));
      const to = at < 0 ? undefined : shown[dx > 0 ? at - 1 : at + 1];
      if (to) navigate(to.to);
    };
    el.addEventListener("touchstart", down, { passive: true });
    el.addEventListener("touchend", up, { passive: true });
    return () => {
      el.removeEventListener("touchstart", down);
      el.removeEventListener("touchend", up);
    };
  }, [page, on]);
}

export function TabBar() {
  const t = useT();
  const shown = useShownTabs();
  return (
    <nav
      data-rb-bar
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

/** How long the track takes to turn the rest of the way once let go. */
const SWIPE_TURN_MS = 200;

/**
 * The mini player's sideways swipe (touch only), a wheel: to the left the track goes out and the next one comes in from
 * the right; to the right the previous one comes in from the left. The tracks follow the finger; past a quarter of the
 * bar they turn the rest of the way and the track changes, before they go back. Taps still open Now Playing.
 */
function useTrackSwipe(onNext: () => void, onPrev: () => void) {
  const [dx, setDx] = useState(0);
  /** Let go: the tracks slide (to the end of the turn, or back) instead of following the finger. */
  const [settling, setSettling] = useState(false);
  const gesture = useRef<{ id: number; x: number; y: number; width: number; moving: boolean } | null>(null);
  const ended = useRef(0);
  const reset = () => {
    gesture.current = null;
    setSettling(true);
    setDx(0);
  };
  return {
    dx,
    settling,
    handlers: {
      onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.pointerType !== "touch") return;
        setSettling(false);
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
            // The turn ends with the new track where the old one was; then the bar shows it, without moving.
            gesture.current = null;
            setSettling(true);
            setDx(mx < 0 ? -g.width : g.width);
            window.setTimeout(() => {
              (mx < 0 ? onNext : onPrev)();
              setSettling(false);
              setDx(0);
            }, SWIPE_TURN_MS);
            return;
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
  // The track coming in: the next one from the right, the previous one from the left (Previous a few seconds in
  // starts this one again, so this one). Another device's queue isn't known here: nothing comes in then.
  const coming = usePlayer((s) => {
    if (s.remote || swipe.dx === 0) return null;
    if (swipe.dx < 0) return s.queue[s.index + 1] ?? (s.repeat === "all" ? s.queue[0] : null) ?? null;
    return s.position > 3 || s.index === 0 ? (s.queue[s.index] ?? null) : (s.queue[s.index - 1] ?? null);
  });
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  if (!track) return null;
  const pct = duration > 0 ? Math.min(100, (position / duration) * 100) : 0;

  return (
    <div data-rb-bar className="fixed inset-x-2 bottom-[calc(72px+env(safe-area-inset-bottom))] z-20">
      <div className="island p-1! shadow-[0_10px_30px_rgb(0_0_0/0.35)]">
        <div {...swipe.handlers} className="island-core relative flex h-14 touch-pan-y items-center gap-3 overflow-hidden pr-1 pl-1.5">
          <button
            type="button"
            // The page stays as it is behind the sheet: its address (a search's query) and what it was opened with (a
            // Discover shelf has its songs only there; without them it went back to Home, closing the sheet).
            onClick={() => navigate({ pathname: location.pathname, search: location.search, hash: NOW_PLAYING_HASH }, { state: location.state })}
            className="relative min-w-0 flex-1 self-stretch overflow-hidden text-left"
            aria-label={t.player.openNowPlaying(track.title)}
          >
            <span
              className={cn("absolute inset-0 flex items-center gap-3", swipe.settling && "transition-transform duration-200 ease-out")}
              style={swipe.dx ? { transform: `translateX(${swipe.dx}px)` } : undefined}
            >
              <Artwork src={track.thumb} className="size-11 shrink-0 rounded-[10px]" />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{track.title}</span>
                <span className={cn("block truncate text-xs", status === "error" ? "text-danger" : "text-fg-2")}>
                  {statusText ?? track.artist}
                </span>
              </span>
            </span>
            {coming && (
              <span
                aria-hidden="true"
                className={cn("absolute inset-0 flex items-center gap-3", swipe.settling && "transition-transform duration-200 ease-out")}
                style={{ transform: `translateX(calc(${swipe.dx}px ${swipe.dx < 0 ? "+" : "-"} 100%))` }}
              >
                <Artwork src={coming.thumb} className="size-11 shrink-0 rounded-[10px]" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{coming.title}</span>
                  <span className="block truncate text-xs text-fg-2">{coming.artist}</span>
                </span>
              </span>
            )}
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
