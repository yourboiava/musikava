// Stands in for server/src/config.ts in the Android build: only the YouTube Music settings matter on a phone.
import { Capacitor } from "@capacitor/core";
import { makeFetch, nativeFetch, type Transport } from "../http";

/** The phone's region ("pt-BR" → "BR"), so search results and genres match where the user is. */
function region(): string {
  for (const tag of navigator.languages ?? [navigator.language]) {
    const r = tag?.split("-")[1];
    if (r && /^[A-Z]{2}$/i.test(r)) return r.toUpperCase();
  }
  return "US";
}

// Development only: a desktop browser running this build can't use native HTTP, so a test harness may provide
// a stand-in transport (a local proxy that does the same job).
const devTransport = (globalThis as { __musikavaTransport?: Transport }).__musikavaTransport;

/**
 * The phone's HTTP stack (Capacitor's), or in the Windows app's client its main process (desktop-client/core.ts): a
 * page's own fetch can't reach YouTube, Last.fm or LRCLIB (cross-origin), and the client's engine needs them while
 * the server is out of reach.
 */
const native = Capacitor.isNativePlatform() || Capacitor.getPlatform() === "electron";

export const config = {
  lang: "en",
  location: region(),
  fetch: native ? nativeFetch : devTransport ? makeFetch(devTransport) : undefined,
  // Development only: a stand-in for Last.fm's API, for a test harness.
  lastfmUrl: (globalThis as { __musikavaLastfmUrl?: string }).__musikavaLastfmUrl ?? null,
};
