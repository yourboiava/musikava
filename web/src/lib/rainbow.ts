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

/**
 * The field as an SVG document. Each blob drifts along a long random loop and, inside it, along a short one: two
 * loops of unrelated lengths, so the whole never visibly repeats. Durations are drawn per blob for the same reason.
 * Still (reduced motion, or the window not in front): the same blobs where the moving field starts.
 * `nonce` makes a new image, so a moving field shown again starts from the beginning (where the still one is).
 */
function fieldOf(colors: readonly string[], blobs: readonly Blob[], tilt: number, still: boolean, nonce = 0): string {
  const defs: string[] = [];
  const shapes: string[] = [];
  blobs.forEach((b, i) => {
    defs.push(
      `<radialGradient id="g${i}"><stop offset="0" stop-color="${b.color}"/><stop offset=".45" stop-color="${b.color}" stop-opacity=".85"/><stop offset="1" stop-color="${b.color}" stop-opacity="0"/></radialGradient>`,
    );
    if (still) {
      shapes.push(`<circle cx="${n1(b.start[0])}" cy="${n1(b.start[1])}" r="${b.r}" fill="url(#g${i})"/>`);
      return;
    }
    const far = `<animateMotion dur="${b.farDur}s" repeatCount="indefinite" path="${b.far}"/>`;
    const near = `<animateMotion dur="${b.nearDur}s" repeatCount="indefinite" path="${b.near}"/>`;
    const size = `<animate attributeName="r" dur="${b.breathDur}s" repeatCount="indefinite" values="${b.breath}" calcMode="spline" keySplines="${Array(5).fill(".45 0 .55 1").join(";")}"/>`;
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

/**
 * Makes this start's field and keeps the accent icons as holes onto it. The field moves only while the window is in
 * front: every moving frame repaints each coloured element on the main thread (~9% of it on a PC), for nobody when
 * another window has the focus. Hidden pages (minimized, the phone's app in the background) aren't drawn anyway.
 */
export function startRainbow() {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const root = document.documentElement.style;
  const fields = [
    { name: "--rb-field-dark", colors: RAINBOW },
    { name: "--rb-field-light", colors: RAINBOW_LIGHT },
  ].map((f) => ({ ...f, blobs: blobsOf(f.colors), tilt: Math.round(rnd(0, 360)) }));
  let shown: boolean | null = null;
  let nonce = 0;
  const show = (moving: boolean) => {
    if (moving === shown) return;
    shown = moving;
    nonce++;
    for (const f of fields) root.setProperty(f.name, fieldOf(f.colors, f.blobs, f.tilt, !moving, nonce));
  };
  const follow = () => show(!reduced && document.hasFocus() && document.visibilityState === "visible");
  follow();
  window.addEventListener("focus", follow);
  window.addEventListener("blur", follow);
  document.addEventListener("visibilitychange", follow);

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
