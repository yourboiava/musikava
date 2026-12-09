import { appIcon } from "./api";
import { desktop } from "./desktop";

/**
 * The app's icon is always the rainbow, whatever the accent. Set once at startup: the browser tab's, the Windows
 * taskbar's and the phone's launcher, which an older version may have left in another colour.
 */

const RAINBOW =
  `<defs><linearGradient id="r" x1="10" y1="10" x2="38" y2="38" gradientUnits="userSpaceOnUse">` +
  `<stop offset="0" stop-color="#ff3b30"/><stop offset="0.2" stop-color="#ff9500"/><stop offset="0.4" stop-color="#ffcc00"/>` +
  `<stop offset="0.6" stop-color="#34c759"/><stop offset="0.8" stop-color="#007aff"/><stop offset="1" stop-color="#af52de"/></linearGradient></defs>`;

/** The logo of web/public/favicon.svg, in the rainbow. */
const ICON_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="12" fill="#121318"/>` +
  `${RAINBOW}<g fill="url(#r)">` +
  `<rect x="10" y="10" width="8" height="28" rx="4"/><circle cx="24" cy="14" r="4"/><circle cx="24" cy="24" r="4"/>` +
  `<rect x="30" y="10" width="8" height="28" rx="4"/></g></svg>`;

const SETTLE_MS = 1500;
const DESKTOP_ICON_PX = 256;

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

/** Puts the rainbow icon everywhere (called once, at startup, after the first screen is up). */
export function showRainbowIcon(): void {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (link) link.href = `data:image/svg+xml,${encodeURIComponent(ICON_SVG)}`;
  setTimeout(() => {
    appIcon?.("rainbow");
    const setIcon = desktop?.setIcon;
    if (setIcon) png(ICON_SVG, DESKTOP_ICON_PX).then(setIcon, () => {});
  }, SETTLE_MS);
}
