import { ACCENTS, useAppearance } from "../stores/appearance";
import { appIcon } from "./api";
import { desktop } from "./desktop";

/**
 * The app's icon in the accent colour: the browser tab's at once, the Windows taskbar's and the phone's launcher a
 * moment after the last change (a pass through the colours in Settings shouldn't redraw the launcher at each one).
 * Phones only have the ready-made colours built in: a colour of one's own takes the closest of them.
 */

/** The logo of web/public/favicon.svg, in `hex`. */
const iconSvg = (hex: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="12" fill="#121318"/>` +
  `<g fill="${hex}"><rect x="10" y="10" width="8" height="28" rx="4"/><rect x="20" y="10" width="8" height="16" rx="4"/>` +
  `<rect x="30" y="10" width="8" height="28" rx="4"/></g></svg>`;

const SETTLE_MS = 1500;
const DESKTOP_ICON_PX = 256;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** The ready-made colour closest to `hex` (the icons the Android and iPhone apps carry). */
export function closestAccent(hex: string): string {
  const [r, g, b] = rgb(hex);
  let best: { id: string; d: number } = { id: ACCENTS[0].id, d: Infinity };
  for (const a of ACCENTS) {
    const [ar, ag, ab] = rgb(a.color);
    // "Redmean": closer to how different two colours look than plain RGB distance.
    const mean = (r! + ar!) / 2;
    const d = (2 + mean / 256) * (r! - ar!) ** 2 + 4 * (g! - ag!) ** 2 + (2 + (255 - mean) / 256) * (b! - ab!) ** 2;
    if (d < best.d) best = { id: a.id, d };
  }
  return best.id;
}

async function png(svg: string, size: number): Promise<Uint8Array> {
  const img = new Image();
  img.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
  canvas.getContext("2d")?.drawImage(img, 0, 0, size, size);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("no png");
  return new Uint8Array(await blob.arrayBuffer());
}

let settle: ReturnType<typeof setTimeout> | undefined;

function show(hex: string) {
  const svg = iconSvg(hex);
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (link) link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  clearTimeout(settle);
  settle = setTimeout(() => {
    appIcon?.(closestAccent(hex));
    const setIcon = desktop?.setIcon;
    if (setIcon) png(svg, DESKTOP_ICON_PX).then(setIcon, () => {});
  }, SETTLE_MS);
}

/** Keeps the icon in the accent colour from now on (called once, at startup). */
export function followAccent(): void {
  show(useAppearance.getState().accent);
  useAppearance.subscribe((s, before) => s.accent !== before.accent && show(s.accent));
}
