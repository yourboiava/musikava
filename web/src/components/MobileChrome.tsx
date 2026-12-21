import { BooksIcon, BroadcastIcon, MicrophoneStageIcon, CloudArrowDownIcon, HouseIcon, MagnifyingGlassIcon, UserCircleIcon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { cn } from "../lib/format";
import { useT } from "../i18n";
import { pinRainbow } from "../lib/rainbow";
import { NOW_PLAYING_HASH, paths } from "../lib/routes";
import { useHasOffline } from "../stores/downloads";
import { selectShown, selectShownDuration, selectShownPosition, selectShownStatus, usePlayer, useStatusText, type PlayerState } from "../player/player";
import type { Track } from "../lib/types";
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

/** Sideways this far first makes it a swipe between tabs; up or down first, a scroll. */
const TAB_SWIPE_START = 14;
/** Let go past this share of the screen (or flicked) and the next tab comes. */
const TAB_SWIPE_COMMIT = 0.3;
/** A flick: this fast (px per ms) at the end, and at least this far. */
const TAB_SWIPE_FLICK = 0.45;
const TAB_SWIPE_FLICK_MIN = 50;
/** Starts this close to the screen's edges are Android's back gesture: left to it. */
const TAB_SWIPE_EDGE = 24;
const TAB_SLIDE_MS = 240;

/**
 * Whether a touch starts on something that takes sideways swipes itself: a row with actions, a shelf that scrolls, or
 * a page that wants none (`data-no-tab-swipe`: the Rewind's stories).
 */
function swipesItself(target: EventTarget | null, page: HTMLElement): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== page; el = el.parentElement) {
    if (el.matches("[data-row-swipe], [data-no-tab-swipe], input, textarea, [role=slider]")) return true;
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

/** At most this much more than the page area's width between two slots: a strip of background mid-swipe. */
const SLOT_SPARE = 12;

/**
 * How far apart the three slots of the page area are (App: the tab on the left, the page, the tab on the right): its
 * width, or the next whole number of points that is also a whole number of the screen's pixels (the browser scrolls
 * by whole points). Scrolled to any slot, what shows is then drawn on the same pixels: on a screen of 2.75 pixels to the
 * point, 393 points put the tab beside a fraction of a pixel off from the page, and everything moved a pixel as it
 * became the page.
 */
function slotOf(el: HTMLElement): number {
  const dpr = window.devicePixelRatio || 1;
  const width = Math.ceil(el.getBoundingClientRect().width);
  for (let s = width; s <= width + SLOT_SPARE; s++) if (Math.abs(s * dpr - Math.round(s * dpr)) < 0.01) return s;
  return width;
}

/** The page area scrolled sideways to the middle slot, the page (and the slots' spacing given to App's, as --slot). */
function centre(el: HTMLElement, track: HTMLElement | null) {
  const slot = slotOf(el);
  track?.style.setProperty("--slot", `${slot}px`);
  el.scrollLeft = slot;
}

/** A swipe over (turned or not): the tabs beside hidden again, the page's rainbow back on the fixed field. */
function stopSwiping(track: HTMLElement | null) {
  if (!track) return;
  track.style.removeProperty("--tab-side-top");
  delete track.dataset.swiping;
}

/** The tab whose address `path` is exactly (Home is "/"), or one it lies under ("/profile/stats": Profile). */
const tabAt = (path: string, exact: boolean) =>
  tabs.find((x) => path === x.to || (!exact && !x.end && path.startsWith(`${x.to}/`)))?.to;

/** Where each tab's own page was scrolled to, last time it was the page: a tab swiped or tapped to comes back there. */
const tabScroll = new Map<string, number>();
export const tabScrollOf = (tab: string): number => tabScroll.get(tab) ?? 0;

/** The tab each history entry belongs to, and the last one shown: a page opened from a tab stays that tab's. */
const tabOfEntry = new Map<string, string>();
let lastTab: string | undefined;

/**
 * The tab a page belongs to: a tab's own page is that tab; any other page (a Daily Mix, an album, a playlist) the tab it
 * was opened from, so the bar keeps it lit and swipes go on from it. Back and Forward find each entry's tab again.
 */
export function useActiveTab(): string {
  const { pathname, key } = useLocation();
  const tab = tabAt(pathname, true) ?? tabOfEntry.get(key) ?? lastTab ?? tabAt(pathname, false) ?? paths.home;
  tabOfEntry.set(key, tab);
  lastTab = tab;
  return tab;
}

/** The tabs before and after `tab` on the bar, round: Home's left is Profile. None when `tab` isn't on it. */
function besideOf(shown: readonly { to: string }[], tab: string): [string, string] | null {
  const at = shown.findIndex((x) => x.to === tab);
  if (at < 0 || shown.length < 3) return null;
  return [shown[(at + shown.length - 1) % shown.length].to, shown[(at + 1) % shown.length].to];
}

/**
 * Phones: the tabs on either side of the one shown, kept rendered beside the page (App draws them, `data-tab-side`) so a
 * swipe brings one in already loaded.
 */
export function useTabsBeside(on: boolean): [string, string] | null {
  const shown = useShownTabs();
  const active = useActiveTab();
  return on ? besideOf(shown, active) : null;
}

/**
 * Phones: a sideways swipe on a page goes to the tab beside its tab, as on the bar: to the right the tab on the left,
 * to the left the one on the right, round from one end to the other. One movement, like turning a page: the tabs
 * beside are already drawn next to the page (App, `useTabsBeside`), both follow the finger, and let go far enough (or
 * flicked) they slide the rest of the way; the tab beside then stays as it is, now the page (nothing loads again).
 * Swipes on rows and shelves stay theirs.
 */
export function useTabSwipe(page: RefObject<HTMLElement | null>, track: RefObject<HTMLElement | null>, on: boolean) {
  const shown = useShownTabs();
  const active = useActiveTab();
  const location = useLocation();
  const navigate = useNavigate();
  const here = useRef({ shown, active, navigate, pathname: location.pathname });
  here.current = { shown, active, navigate, pathname: location.pathname };
  // Each tab's place, while its own page is the page (not a page opened from it).
  useEffect(() => {
    const el = page.current;
    if (!on || !el) return;
    const scrolled = () => {
      const tab = tabAt(here.current.pathname, true);
      if (tab) tabScroll.set(tab, el.scrollTop);
    };
    el.addEventListener("scroll", scrolled, { passive: true });
    return () => el.removeEventListener("scroll", scrolled);
  }, [on, page]);
  // The page sits in the middle of three screens' widths (App: the tab on the left, the page, the tab on the right),
  // and the page area is scrolled sideways to it: on each new page (a tab swiped in is now the middle one), and when
  // the screen turns or resizes. Before it's drawn, so nothing shows of the move.
  useLayoutEffect(() => {
    const el = page.current;
    if (!on || !el) return;
    stopSwiping(track.current);
    centre(el, track.current);
  }, [location.pathname, on, page, track]);
  useEffect(() => {
    const el = page.current;
    if (!on || !el) return;
    const resized = new ResizeObserver(() => centre(el, track.current));
    resized.observe(el);
    return () => resized.disconnect();
  }, [on, page]);
  useEffect(() => {
    const el = page.current;
    if (!on || !el) return;
    /** The tab beside this page's, to the left (-1) or right (1). */
    const beside = (dir: -1 | 1) => {
      const { shown, active } = here.current;
      const both = besideOf(shown, active);
      return both ? both[dir < 0 ? 0 : 1] : undefined;
    };
    let g: { x: number; y: number; lastX: number; lastAt: number; speed: number; sideways: boolean | null } | null = null;
    let busy = false;
    let frame = 0;
    // Moved by scrolling the page area sideways, as it scrolls up and down: the browser moves what's already drawn,
    // and the rainbow's field (a fixed background) stays put, still while it scrolls. A `left` repainted the whole
    // page at each frame (jerky); a transform pins the field to the page, and its colours jumped.
    const place = (x: number) => {
      cancelAnimationFrame(frame);
      el.scrollLeft = slotOf(el) - x;
    };
    /** Slides the rest of the way to `x`, then `then`. */
    const slide = (x: number, then: () => void) => {
      cancelAnimationFrame(frame);
      const from = el.scrollLeft;
      const to = slotOf(el) - x;
      const start = performance.now();
      const step = (now: number) => {
        const k = Math.min(1, (now - start) / TAB_SLIDE_MS);
        el.scrollLeft = from + (to - from) * (1 - (1 - k) ** 3);
        if (k < 1) frame = requestAnimationFrame(step);
        else then();
      };
      frame = requestAnimationFrame(step);
    };
    const done = () => {
      cancelAnimationFrame(frame);
      el.scrollLeft = slotOf(el);
      stopSwiping(track.current);
      busy = false;
    };
    const down = (e: TouchEvent) => {
      const p = e.touches[0];
      g =
        !busy && e.touches.length === 1 && p.clientX > TAB_SWIPE_EDGE && p.clientX < window.innerWidth - TAB_SWIPE_EDGE && !swipesItself(e.target, el)
          ? { x: p.clientX, y: p.clientY, lastX: p.clientX, lastAt: e.timeStamp, speed: 0, sideways: null }
          : null;
    };
    const move = (e: TouchEvent) => {
      const p = e.touches[0];
      if (!g || !p) return;
      const dx = p.clientX - g.x;
      const dy = p.clientY - g.y;
      if (g.sideways === null) {
        if (Math.abs(dx) < TAB_SWIPE_START && Math.abs(dy) < TAB_SWIPE_START) return;
        g.sideways = Math.abs(dx) > Math.abs(dy) * 1.2;
        if (!g.sideways) return void (g = null);
        const t = track.current;
        if (t) {
          // The tabs beside line up with what shows of the page: their tops next to it, wherever it's scrolled to.
          t.style.setProperty("--tab-side-top", `${el.scrollTop}px`);
          // Each shows where it was left (scrolled inside its clip), as it will be once it's the page.
          for (const side of t.querySelectorAll<HTMLElement>(":scope > [data-tab-side]")) side.scrollTop = tabScrollOf(side.dataset.tabSide ?? "");
          t.dataset.swiping = "";
          pinRainbow(t, el.getBoundingClientRect().left);
        }
      }
      // Sideways: the page, not a scroll.
      if (e.cancelable) e.preventDefault();
      const dt = e.timeStamp - g.lastAt;
      if (dt > 0) g.speed = (p.clientX - g.lastX) / dt;
      g.lastX = p.clientX;
      g.lastAt = e.timeStamp;
      // No tab that way: it gives a little, as at the end of a list.
      place(beside(dx > 0 ? -1 : 1) ? dx : dx / 4);
    };
    const back = () => slide(0, done);
    const up = () => {
      const s = g;
      g = null;
      if (!s?.sideways) return;
      const dx = s.lastX - s.x;
      const width = slotOf(el);
      const flick = Math.abs(s.speed) > TAB_SWIPE_FLICK && Math.abs(dx) > TAB_SWIPE_FLICK_MIN && Math.sign(s.speed) === Math.sign(dx);
      const side: -1 | 1 = dx > 0 ? -1 : 1;
      const to = beside(side);
      if (!to || !(flick || Math.abs(dx) > width * TAB_SWIPE_COMMIT)) return back();
      busy = true;
      slide(-side * width, () => {
        // The tab beside is in view: it becomes the page, as it is, and the middle one (the layout effect above).
        busy = false;
        here.current.navigate(to, { state: { tabTurn: true } });
      });
    };
    const cancel = () => {
      if (g?.sideways) back();
      g = null;
    };
    el.addEventListener("touchstart", down, { passive: true });
    // Not passive: a sideways swipe stops the page scrolling up and down meanwhile.
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", up, { passive: true });
    el.addEventListener("touchcancel", cancel, { passive: true });
    return () => {
      el.removeEventListener("touchstart", down);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", up);
      el.removeEventListener("touchcancel", cancel);
      done();
    };
  }, [page, track, on]);
}

export function TabBar() {
  const t = useT();
  const shown = useShownTabs();
  const active = useActiveTab();
  return (
    <nav
      data-rb-bar
      aria-label={t.nav.main}
      className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t border-line bg-bg/85 backdrop-blur-xl"
    >
      {/* Music, podcasts and live streams side by side: as many columns as tabs, labels smaller past five. */}
      <ul className={cn("mx-auto grid h-16 max-w-xl", shown.length > 5 && "[&_a]:text-[10px]")} style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>
        {shown.map(({ to, key, Icon }) => {
          // Lit for its own page and for those opened from it (a Daily Mix from Home), not by the address alone.
          const isActive = to === active;
          return (
            <li key={to}>
              <Link
                to={to}
                // Another tab comes back where it was left (its own tab tapped again stays as it is).
                state={isActive ? undefined : { tabTurn: true }}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "relative flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors",
                  isActive ? "text-fg" : "text-fg-3",
                )}
              >
                <span
                  className={cn(
                    "absolute top-0 h-[3px] w-8 rounded-b-full bg-accent transition-transform duration-300 ease-out-expo",
                    isActive ? "scale-x-100" : "scale-x-0",
                  )}
                />
                <Icon size={24} weight={isActive ? "fill" : "regular"} />
                {t.nav[key]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Sideways this far first makes it a swipe on the mini player; up or down first, nothing (the page scrolls). */
const SWIPE_START = 12;
/** Let go past this share of the bar's width and the track changes. */
const SWIPE_COMMIT = 0.25;

/** How long the tracks take to turn the rest of the way once let go, and to slide in or back. */
const SWIPE_TURN_MS = 220;
/** A track asked of another device that doesn't come: the bar shows what it has after this long. */
const SWIPE_WAIT_MS = 4000;
const SLIDE = "transition-transform duration-[220ms] ease-[cubic-bezier(.2,.8,.2,1)]";

/** The track after (-1: swiped left) or before (1) the one shown, on this device or the one it controls. */
function trackBeside(s: PlayerState, side: -1 | 1): Track | null {
  const r = s.remote;
  const queue = r ? r.queue : s.queue;
  const index = r ? r.index : s.index;
  const repeat = r ? r.repeat : s.repeat;
  if (side < 0) return queue[index + 1] ?? (repeat === "all" ? queue[0] : null) ?? null;
  // The track before, always (not this one again a few seconds in, as the Previous button does): none on the first.
  return queue[index - 1] ?? null;
}

/** The swipe's Previous: the track before, wherever this one is (see trackBeside), on this device or the one it controls. */
function swipeBack() {
  const s = usePlayer.getState();
  const index = s.remote ? s.remote.index : s.index;
  if (index > 0) s.jumpTo(index - 1);
}

/**
 * The mini player's sideways swipe (touch only), a wheel: to the left the track goes out and the next one comes in from
 * the right; to the right the previous one comes in from the left. The tracks follow the finger; past a quarter of the
 * bar they turn the rest of the way and the track changes, before they go back. Taps still open Now Playing.
 *
 * Let go, the incoming track stays where the old one was until the bar's track really changes (another device answers
 * a moment later). One that wasn't known (nothing queued after it here) slides in from its side when it comes.
 */
function useTrackSwipe(onNext: () => void, onPrev: () => void, shownId: string | undefined) {
  const [dx, setDx] = useState(0);
  /** Let go: the tracks slide (to the end of the turn, or back) instead of following the finger. */
  const [settling, setSettling] = useState(false);
  /** A turn done, waiting for the track to change: the side it went to and the track shown coming in. */
  const [turn, setTurn] = useState<{ from: string | undefined; side: -1 | 1; coming: Track | null } | null>(null);
  const gesture = useRef<{ id: number; x: number; y: number; width: number; moving: boolean } | null>(null);
  const width = useRef(0);
  const ended = useRef(0);
  const waitTimer = useRef(0);
  const reset = () => {
    gesture.current = null;
    setSettling(true);
    setDx(0);
  };
  /** The new track in place: shown as the bar's own track, still; or slid in from its side when it wasn't known. */
  const arrive = (t: NonNullable<typeof turn>) => {
    window.clearTimeout(waitTimer.current);
    setTurn(null);
    setSettling(false);
    if (t.coming) return setDx(0);
    setDx(-t.side * width.current);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        setSettling(true);
        setDx(0);
      }),
    );
  };
  // Before the frame is drawn: the face that came in takes the bar's place where it is (see MiniPlayer).
  useLayoutEffect(() => {
    if (turn && shownId !== turn.from) arrive(turn);
  }, [shownId]);
  return {
    dx,
    settling,
    turn,
    handlers: {
      onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.pointerType !== "touch" || turn) return;
        setSettling(false);
        // The tracks turn by the width of the part they are in (the bar's first child), so the new one ends in place.
        width.current = (e.currentTarget.firstElementChild as HTMLElement | null)?.offsetWidth ?? e.currentTarget.offsetWidth;
        gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, width: width.current, moving: false };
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
          const side = mx < 0 ? -1 : 1;
          const coming = trackBeside(usePlayer.getState(), side);
          // Nothing before the first track: it goes back to its place.
          if (Math.abs(mx) >= g.width * SWIPE_COMMIT && (coming || side < 0)) {
            navigator.vibrate?.(8);
            gesture.current = null;
            const t = { from: shownId, side, coming } as const;
            setTurn(t);
            setSettling(true);
            setDx(side * g.width);
            window.setTimeout(() => {
              (side < 0 ? onNext : onPrev)();
              // The same track again (a queue of one on repeat): nothing will change, it is in place already.
              if (coming && coming.id === shownId) return arrive(t);
              waitTimer.current = window.setTimeout(() => arrive({ ...t, coming: null }), SWIPE_WAIT_MS);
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
  const swipe = useTrackSwipe(usePlayer((s) => s.next), swipeBack, track?.id);
  // The track coming in, beside the one shown: once let go, the one that was coming, kept until the track changes.
  const live = usePlayer((s) => (swipe.dx === 0 ? null : trackBeside(s, swipe.dx < 0 ? -1 : 1)));
  const coming = swipe.turn ? swipe.turn.coming : live;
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
            {/* Each face keyed by its track: the one coming in becomes the bar's own once the track changes, as it is, where
                it is (no new element, no picture loading again). */}
            {[
              { face: track, x: swipe.dx ? `translateX(${swipe.dx}px)` : undefined, key: track.id, own: true },
              ...(coming
                ? [{ face: coming, x: `translateX(calc(${swipe.dx}px ${swipe.dx < 0 ? "+" : "-"} 100%))`, key: coming.id === track.id ? "again" : coming.id, own: false }]
                : []),
            ].map(({ face, x, key, own }) => (
              <span
                key={key}
                aria-hidden={own ? undefined : "true"}
                className={cn("absolute inset-0 flex items-center gap-3", swipe.settling && SLIDE)}
                style={x ? { transform: x } : undefined}
              >
                <Artwork src={face.thumb} className="size-11 shrink-0 rounded-[10px]" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{face.title}</span>
                  <span className={cn("block truncate text-xs", own && status === "error" ? "text-danger" : "text-fg-2")}>
                    {(own && statusText) || face.artist}
                  </span>
                </span>
              </span>
            ))}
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
