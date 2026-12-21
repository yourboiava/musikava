/*
 * The rainbow accent: one field of colour under the whole app, the same for every element. It is a single SVG image
 * (made here once per start, at random), drawn as each accent element's background fixed to the window
 * (styles.css), so an accent text, fill or icon is a window onto the part of the field behind it: the colours inside
 * it are the ones under it at that moment, and all of them move together. The SVG animates itself (SMIL): no script
 * runs per frame and nothing restyles the page.
 *
 * Accent icons can't take a background through their shape in CSS, so each one is turned into a hole: the icon,
 * drawn black, becomes the mask of its own box, and the box takes the field (svg[data-rb] in styles.css).
 */
import { RAINBOW } from "./accent";

const NS = "http://www.w3.org/2000/svg";
/** The light theme's colours, darker to read on white (styles.css has the same). */
const RAINBOW_LIGHT = ["#e00000", "#e86f00", "#c9a300", "#0a9e35", "#0057e6", "#3f1fd6", "#9b10e0"] as const;

/** Blobs of colour: each of the seven once, and some again, so mixes keep forming and breaking. */
const BLOBS = 11;
/** Points of each blob's wander; more points, fewer shapes the eye could learn. */
const PATH_POINTS = 9;

type Point = readonly [number, number];
const rnd = (min: number, max: number) => min + Math.random() * (max - min);
const n1 = (v: number) => Math.round(v * 10) / 10;

/** A closed smooth curve through random points (Catmull-Rom drawn as cubic Béziers), in the field's 0..100 square. */
function wander(points: number, spread: number, centre: Point = [0, 0], through?: Point): string {
  const p: Point[] = Array.from({ length: points }, () => [centre[0] + rnd(-spread, spread), centre[1] + rnd(-spread, spread)]);
  if (through) p[0] = through;
  const at = (i: number) => p[(i + points) % points];
  let d = `M${n1(p[0][0])} ${n1(p[0][1])}`;
  for (let i = 0; i < points; i++) {
    const [a, b, c, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const c1 = [b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6];
    const c2 = [c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6];
    d += `C${n1(c1[0])} ${n1(c1[1])} ${n1(c2[0])} ${n1(c2[1])} ${n1(c[0])} ${n1(c[1])}`;
  }
  return d + "Z";
}

/** Values for a slow breathing (radius): `first`, then random levels, looping back to it. */
function breath(min: number, max: number, count: number, first: number): string {
  const v = [first, ...Array.from({ length: count - 1 }, () => n1(rnd(min, max)))];
  return [...v, v[0]].join(";");
}

/** One blob of the field: its colour and size, where it starts, how it wanders (drawn once per start). */
interface Blob {
  color: string;
  r: number;
  start: Point;
  far: string;
  farDur: number;
  near: string;
  nearDur: number;
  breath: string;
  breathDur: number;
}

/** This start's blobs, at random; the moving field and the still one are drawn from the same. */
function blobsOf(colors: readonly string[]): Blob[] {
  return Array.from({ length: BLOBS }, (_, i) => {
    const r = n1(rnd(24, 40));
    const start: Point = [rnd(0, 100), rnd(0, 100)];
    return {
      color: colors[i < colors.length ? i : Math.floor(Math.random() * colors.length)]!,
      r,
      start,
      // The far loop passes through the start point, so the moving field begins where the still one is.
      far: wander(PATH_POINTS, 55, [50, 50], start),
      farDur: n1(rnd(70, 140)),
      near: wander(5, 12, [0, 0], [0, 0]),
      nearDur: n1(rnd(11, 31)),
      breath: breath(r * 0.7, r * 1.3, 5, r),
      breathDur: n1(rnd(17, 43)),
    };
  });
}

/** Point on a path at a fraction of its length (animateMotion moves at a steady pace along it). */
const pathCache = new Map<string, SVGPathElement>();
function pointOn(d: string, frac: number): Point {
  let path = pathCache.get(d);
  if (!path) {
    path = document.createElementNS(NS, "path");
    path.setAttribute("d", d);
    pathCache.set(d, path);
  }
  const pt = path.getPointAtLength(path.getTotalLength() * frac);
  return [pt.x, pt.y];
}

/** The ease of the breathing (keySplines ".45 0 .55 1"): y for x, the curve solved by halving. */
function eased(x: number): number {
  const bx = (t: number) => 3 * (1 - t) * (1 - t) * t * 0.45 + 3 * (1 - t) * t * t * 0.55 + t * t * t;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (bx(mid) < x) lo = mid;
    else hi = mid;
  }
  const t = (lo + hi) / 2;
  return 3 * (1 - t) * t * t + t * t * t;
}

/** Where a blob is, and how big, `at` seconds into its movement: the frame the moving field shows then. */
function blobAt(b: Blob, at: number): { x: number; y: number; r: number } {
  const frac = (dur: number) => (at % dur) / dur;
  const far = pointOn(b.far, frac(b.farDur));
  const near = pointOn(b.near, frac(b.nearDur));
  const levels = b.breath.split(";").map(Number);
  const pos = frac(b.breathDur) * (levels.length - 1);
  const i = Math.min(Math.floor(pos), levels.length - 2);
  const r = levels[i]! + (levels[i + 1]! - levels[i]!) * eased(pos - i);
  return { x: far[0] + near[0], y: far[1] + near[1], r };
}

/**
 * The field as an SVG document. Each blob drifts along a long random loop and, inside it, along a short one: two
 * loops of unrelated lengths, so the whole never visibly repeats. Durations are drawn per blob for the same reason.
 * `at`: seconds of movement so far. Still, the blobs are where the moving field had taken them; moving, it carries
 * on from there (its animations began `at` seconds ago), so stopping and starting again never jumps.
 * `nonce` makes a new image, so a moving field shown again starts its clock when shown.
 */
function fieldOf(colors: readonly string[], blobs: readonly Blob[], tilt: number, still: boolean, at: number, nonce = 0): string {
  const defs: string[] = [];
  const shapes: string[] = [];
  blobs.forEach((b, i) => {
    defs.push(
      `<radialGradient id="g${i}"><stop offset="0" stop-color="${b.color}"/><stop offset=".45" stop-color="${b.color}" stop-opacity=".85"/><stop offset="1" stop-color="${b.color}" stop-opacity="0"/></radialGradient>`,
    );
    if (still) {
      const now = blobAt(b, at);
      shapes.push(`<circle cx="${n1(now.x)}" cy="${n1(now.y)}" r="${n1(now.r)}" fill="url(#g${i})"/>`);
      return;
    }
    const begin = `begin="${-n1(at)}s"`;
    const far = `<animateMotion ${begin} dur="${b.farDur}s" repeatCount="indefinite" path="${b.far}"/>`;
    const near = `<animateMotion ${begin} dur="${b.nearDur}s" repeatCount="indefinite" path="${b.near}"/>`;
    const size = `<animate ${begin} attributeName="r" dur="${b.breathDur}s" repeatCount="indefinite" values="${b.breath}" calcMode="spline" keySplines="${Array(5).fill(".45 0 .55 1").join(";")}"/>`;
    shapes.push(`<g>${far}<g>${near}<circle r="${b.r}" fill="url(#g${i})">${size}</circle></g></g>`);
  });
  // Under the blobs, the seven colours as a band at a random slant, so no spot of the field is ever empty.
  const stops = colors.map((c, i) => `<stop offset="${n1(i / (colors.length - 1))}" stop-color="${c}"/>`).join("");
  defs.push(`<linearGradient id="base" gradientTransform="rotate(${tilt} .5 .5)">${stops}</linearGradient>`);
  const svg =
    `<svg xmlns="${NS}" viewBox="0 0 100 100" preserveAspectRatio="none"><!--${nonce}-->` +
    `<defs>${defs.join("")}</defs><rect x="-50" y="-50" width="200" height="200" fill="url(#base)"/>${shapes.join("")}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

const ICONS = "svg:is(.text-accent, .text-accent-text), :is(.text-accent, .text-accent-text) svg";
/** Masks made so far, by the icon's drawing: the same icon on many rows is serialized once. */
const masks = new Map<string, string>();
const drawn = new WeakMap<SVGSVGElement, string>();

function maskOf(svg: SVGSVGElement, key: string): string {
  let mask = masks.get(key);
  if (mask) return mask;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  for (const name of ["class", "style", "data-rb", "width", "height"]) copy.removeAttribute(name);
  copy.setAttribute("xmlns", NS);
  // currentColor, in fills and strokes, becomes black: the shape, all of it, lets the field through.
  copy.setAttribute("color", "#000");
  copy.style.color = "#000";
  mask = `url("data:image/svg+xml,${encodeURIComponent(copy.outerHTML)}")`;
  masks.set(key, mask);
  return mask;
}

function hole(svg: SVGSVGElement) {
  const key = `${svg.getAttribute("viewBox")}|${svg.innerHTML}`;
  if (drawn.get(svg) === key) return;
  drawn.set(svg, key);
  svg.style.setProperty("--rb-mask", maskOf(svg, key));
  svg.setAttribute("data-rb", "");
}

function unhole(svg: SVGSVGElement) {
  drawn.delete(svg);
  svg.style.removeProperty("--rb-mask");
  svg.removeAttribute("data-rb");
}

function scan() {
  const own = document.documentElement.dataset.accent === "own";
  const want = new Set(own ? [] : document.querySelectorAll<SVGSVGElement>(ICONS));
  for (const svg of document.querySelectorAll<SVGSVGElement>("svg[data-rb]")) if (!want.has(svg)) unhole(svg);
  for (const svg of want) hole(svg);
}

/** The windows onto the field (styles.css): accent fills, faded fills, accent text, accent icons. */
const WINDOWS =
  ".bg-accent, .group-hover\\:bg-accent, .from-accent, .from-accent\\/80, .from-accent-soft, .bg-accent\\/15, .bg-accent\\/50, .bg-accent\\/70, .bg-accent\\/80, .text-accent, .text-accent-text, svg[data-rb]";

/**
 * Before a swipe moves the page sideways (MobileChrome's useTabSwipe; styles.css, [data-swiping]): each window onto the
 * field in `track`'s slots gets, in --rb-at, the part of the field it shows where it ends up on the screen, so it can be
 * painted on it and move with it. Windows onto the fixed field made the browser draw the whole page again at each
 * frame of the move. `left`: the screen's left edge of where the page shows; a slot that far off ends up there.
 * shortcut: the border box stands for the padding box (no window has a border), fine until one does.
 */
export function pinRainbow(track: HTMLElement, left: number): void {
  if (document.documentElement.dataset.accent === "own") return;
  const at: [HTMLElement | SVGElement, string][] = [];
  // Every position read first, then written: a write between reads would lay the page out again at each one.
  for (const slot of track.children) {
    const off = slot.getBoundingClientRect().left - left;
    for (const el of slot.querySelectorAll<HTMLElement | SVGElement>(WINDOWS)) {
      const r = el.getBoundingClientRect();
      at.push([el, `${n1(off - r.left)}px ${n1(-r.top)}px`]);
    }
  }
  for (const [el, pos] of at) el.style.setProperty("--rb-at", pos);
}

/** How long the field keeps moving after the last touch, scroll or key. */
const MOVE_AFTER_INPUT_MS = 2500;

type Field = { name: string; colors: readonly string[]; blobs: Blob[]; tilt: number };

/**
 * One moving copy of the field, with its own clock: it moves while `wanted()` says so and the window is shown, and
 * stops where it was. Both copies are drawn from the same blobs, so they are the same field at different moments.
 */
function mover(fields: readonly Field[], names: readonly string[], wanted: () => boolean) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const root = document.documentElement.style;
  let shown: boolean | null = null;
  let nonce = 0;
  /** Seconds the field has moved, before the current movement; and when the current one began. */
  let moved = 0;
  let since = 0;
  const show = (moving: boolean) => {
    if (moving === shown) return;
    if (shown) moved += (performance.now() - since) / 1000;
    shown = moving;
    since = performance.now();
    nonce++;
    fields.forEach((f, i) => root.setProperty(names[i]!, fieldOf(f.colors, f.blobs, f.tilt, !moving, moved, nonce)));
  };
  const follow = () => show(!reduced && wanted() && document.visibilityState === "visible");
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Something happened: look again now, and when the movement it allows is over. */
  const poke = () => {
    follow();
    clearTimeout(timer);
    timer = setTimeout(follow, MOVE_AFTER_INPUT_MS);
  };
  follow();
  document.addEventListener("visibilitychange", follow);
  return poke;
}

/**
 * Makes this start's field and keeps the accent icons as holes onto it. The field moves only for a moment after the
 * person touches, scrolls or types, with the window shown: every moving frame restyles and repaints the page on the
 * main thread, at the screen's rate (144 Hz: 15-20% of a core on Home, nearly all of it on Profile). Still, it costs
 * nothing, and it stops where it was.
 *
 * Two copies with their own clocks. The page's moves after any input too, but is still while the page scrolls: under
 * scrolling content its frames weren't drawn, and it jumped all at once when the scroll stopped. Once the scroll
 * stops it moves on from where it was. The fixed bars' ([data-rb-bar]: the player, the tabs) move with every input,
 * scrolling too: they stay put, so it shows there.
 */
export function startRainbow() {
  const fields: Field[] = [
    { name: "dark", colors: RAINBOW },
    { name: "light", colors: RAINBOW_LIGHT },
  ].map((f) => ({ ...f, blobs: blobsOf(f.colors), tilt: Math.round(rnd(0, 360)) }));
  let lastScroll = -Infinity;
  let lastInput = -Infinity;
  /** A scroll this recent keeps the page's copy still. */
  const SCROLL_STILL_MS = 400;
  const page = mover(fields, ["--rb-field-dark", "--rb-field-light"], () => {
    const now = performance.now();
    return now - lastInput < MOVE_AFTER_INPUT_MS && now - lastScroll > SCROLL_STILL_MS;
  });
  const bars = mover(fields, ["--rb-bar-dark", "--rb-bar-light"], () => performance.now() - lastInput < MOVE_AFTER_INPUT_MS);
  // Any input counts, focus or not: the wheel over a window that isn't in front (Windows) scrolls it, and the field
  // has to move then too, or what doesn't scroll (the player bar) keeps its colours until a click.
  const tapped = () => {
    lastInput = performance.now();
    page();
    bars();
  };
  let pageAgain: ReturnType<typeof setTimeout> | undefined;
  const scrolled = () => {
    lastScroll = lastInput = performance.now();
    page();
    bars();
    // The scroll over: the page's copy moves on from where it stopped, for the rest of the input's moment.
    clearTimeout(pageAgain);
    pageAgain = setTimeout(page, SCROLL_STILL_MS + 50);
  };
  for (const type of ["click", "keydown"] as const) window.addEventListener(type, tapped, { passive: true });
  for (const type of ["wheel", "touchmove"] as const) window.addEventListener(type, scrolled, { passive: true });
  // Scrolling inside the app's panels doesn't reach window: caught on the way down.
  document.addEventListener("scroll", scrolled, { passive: true, capture: true });

  let queued = false;
  const later = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      scan();
    });
  };
  // Only what can make or unmake an accent icon: nodes coming and going, classes, an icon's drawing changing.
  new MutationObserver(later).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "d"] });
  new MutationObserver(later).observe(document.documentElement, { attributes: true, attributeFilter: ["data-accent"] });
  later();
}
