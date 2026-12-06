import { desktop } from "../lib/desktop";

/**
 * The desktop app's side of the stand-ins below (desktop/src/client.ts, through the preload script): HTTP without the
 * browser's cross-origin limits, and files in the app's own folder. Missing only outside the desktop app.
 */
export function clientBridge() {
  const c = desktop?.client;
  if (!c) throw new Error("This build runs in the Musikava desktop app.");
  return c;
}
