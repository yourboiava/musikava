import { fileURLToPath } from "node:url";
import path from "node:path";
import { platformsOf } from "./appReleases.js";

// Folder of the server package (bundled builds pass every path through env instead).
const root = typeof import.meta.url === "string" ? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..") : process.cwd();

// Before 1.0 the variables were MUSIKE_*: a server set up then keeps its settings (the new name wins when both are set).
for (const [key, value] of Object.entries(process.env)) {
  const name = key.startsWith("MUSIKE_") ? `MUSIKAVA_${key.slice("MUSIKE_".length)}` : null;
  if (name && process.env[name] === undefined) process.env[name] = value;
}

export const config = {
  port: Number(process.env.PORT ?? 4180),
  host: process.env.HOST ?? "0.0.0.0",
  /** Explicit yt-dlp executable. When unset it is located automatically (see tools.ts). */
  ytdlpPath: process.env.YTDLP_PATH || null,
  // Extra yt-dlp flags, e.g. YTDLP_EXTRA_ARGS="--cookies-from-browser firefox"
  ytdlpExtraArgs: (process.env.YTDLP_EXTRA_ARGS ?? "").split(" ").filter(Boolean),
  /**
   * YTDLP_CHANNEL=stable|nightly: keep yt-dlp on that channel and up to date, at start and once a day (a recreated
   * container comes back with the image's yt-dlp). Unset: yt-dlp changes only from Settings.
   */
  ytdlpChannel: (["stable", "nightly"].includes(process.env.YTDLP_CHANNEL ?? "") ? process.env.YTDLP_CHANNEL : null) as
    | "stable"
    | "nightly"
    | null,
  /**
   * Audio starts from YouTube's API directly (in-process, about a tenth of a second, the way the phones play), and
   * yt-dlp only when that fails. MUSIKAVA_DIRECT_AUDIO=off puts yt-dlp first (a few seconds per track).
   */
  directAudioFirst: process.env.MUSIKAVA_DIRECT_AUDIO !== "off",
  dataDir: process.env.MUSIKAVA_DATA_DIR ?? path.join(root, "data"),
  /**
   * The GitHub repository whose latest release the server keeps for its apps to update from (Settings > Update the
   * app): its APK, Windows installer and IPA, in data/updates. MUSIKAVA_UPDATE_REPO="" turns it off.
   */
  updateRepo: /^[\w.-]+\/[\w.-]+$/.test(process.env.MUSIKAVA_UPDATE_REPO ?? "yourboiava/musikava")
    ? (process.env.MUSIKAVA_UPDATE_REPO ?? "yourboiava/musikava")
    : null,
  /**
   * Which builds the server keeps: "release" (default), the repository's latest release; "community", the
   * community-build prerelease the CI refreshes on every push to the community branch (a test server's choice).
   */
  updateChannel: process.env.MUSIKAVA_UPDATE_CHANNEL === "community" ? ("community" as const) : ("release" as const),
  /**
   * Which builds the server keeps (MUSIKAVA_UPDATE_PLATFORMS, comma separated: android, windows, windowsLite, linux, linuxLite,
   * macArm64, macX64, macLite, ios). Unset: all.
   */
  updatePlatforms: platformsOf(process.env.MUSIKAVA_UPDATE_PLATFORMS),
  /** MUSIKAVA_AUTH=on: accounts. Everyone signs in and has their own library; an admin manages the accounts. */
  auth: ["on", "true", "1"].includes((process.env.MUSIKAVA_AUTH ?? "").toLowerCase()),
  /**
   * Behind a reverse proxy, which proxies to believe for the client's address (X-Forwarded-For) and for HTTPS:
   * "true" (any), or addresses and ranges (e.g. "127.0.0.1,172.16.0.0/12"). Unset: none.
   */
  trustProxy: trustProxy(process.env.MUSIKAVA_TRUST_PROXY ?? ""),
  /**
   * Other addresses Musikava's pages are opened from (e.g. "https://musikava.example.com"), for proxies that don't
   * pass the original Host on: requests that change something are refused from any other origin.
   */
  allowedOrigins: (process.env.MUSIKAVA_ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  /** Where the library lives: "sqlite" (data/musikava.db) or "json" (data/library.json). Unset: SQLite when Node has it. */
  library: (["sqlite", "json"].includes(process.env.MUSIKAVA_LIBRARY ?? "") ? process.env.MUSIKAVA_LIBRARY : "auto") as "sqlite" | "json" | "auto",
  /**
   * Music files on the server, for every account (Offline > On the server): MUSIKAVA_MUSIC_DIR holds the ones uploaded
   * from the apps or put there by hand, MUSIKAVA_SAVED_DIR the tracks the server saves from YouTube. Both needed, and
   * the library in SQLite; unset, the feature is off.
   */
  musicDir: process.env.MUSIKAVA_MUSIC_DIR || null,
  savedDir: process.env.MUSIKAVA_SAVED_DIR || null,
  cacheDir: process.env.MUSIKAVA_CACHE_DIR ?? path.join(root, "cache"),
  /** HD video cache limit; least recently played videos are evicted first. */
  cacheMaxBytes: Number(process.env.MUSIKAVA_CACHE_MAX_MB ?? 2048) * 1024 * 1024,
  /**
   * The highest video quality offered (lines: 1080 is Full HD, 2160 is 4K). Higher ones are left out: they take long
   * to download and fill the cache, and 1440/2160 exist only as VP9/AV1, which older devices decode slowly.
   */
  /** Daily copies of the library kept in <data>/backups (0: none). */
  backups: Math.max(0, Math.trunc(Number(process.env.MUSIKAVA_BACKUPS ?? 7)) || 0),
  videoMaxHeight: Math.max(144, Math.min(Math.trunc(Number(process.env.MUSIKAVA_VIDEO_MAX_HEIGHT)) || 1080, 4320)),
  webDist: process.env.MUSIKAVA_WEB_DIST ?? path.resolve(root, "..", "web", "dist"),
  /**
   * Private folder for yt-dlp, Deno and FFmpeg downloaded by Musikava itself (the desktop app sets it).
   * Searched before the system PATH, and where "Instalar" puts the tools when set.
   */
  binDir: process.env.MUSIKAVA_BIN_DIR || null,
  /**
   * MUSIKAVA_LANG: the app's language on devices that haven't picked one in Settings (en, it, pt-BR, vi), and
   * YouTube Music's when a request doesn't say.
   */
  appLang: appLangOf(process.env.MUSIKAVA_LANG),
  /** YouTube Music language when a request doesn't say (the app always does). */
  lang: youtubeHl(appLangOf(process.env.MUSIKAVA_LANG)),
  /** YouTube Music's country: MUSIKAVA_LOCATION, else the system's (a choice in Settings wins over both: region.ts). */
  location: process.env.MUSIKAVA_LOCATION ?? systemRegion(),
  /** Last.fm API key (free, last.fm/api/account/create): genres in the statistics, genre pages, radio between genres. */
  lastfmKey: (process.env.MUSIKAVA_LASTFM_KEY ?? "").trim(),
  /** Tests only: a stand-in for Last.fm's API. */
  lastfmUrl: process.env.MUSIKAVA_LASTFM_URL || null,
  /** HTTP for youtubei.js; the platform's own fetch here (the Android app passes its native one). */
  fetch: undefined as typeof fetch | undefined,
};

/** The system's country ("it-IT", or "it" alone, gives "IT"); "US" when the system doesn't say. */
function systemRegion(): string {
  try {
    const region = new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale).maximize().region;
    if (region && /^[A-Z]{2}$/.test(region)) return region;
  } catch {
    /* no Intl data */
  }
  return "US";
}

function trustProxy(v: string): boolean | string[] {
  const list = v.split(",").map((s) => s.trim()).filter(Boolean);
  if (!list.length) return false;
  return list.length === 1 && list[0] === "true" ? true : list;
}

/** "it", "IT", "it-IT", "it_IT.UTF-8" -> "it"; "pt", "pt-BR" -> "pt-BR"; unknown or unset -> "en". */
export function appLangOf(v: string | undefined): "en" | "pt-BR" | "it" | "vi" | "de" | "fr" | "es" {
  const code = (v ?? "").trim().toLowerCase().split(/[-_.]/)[0];
  return code === "it" ? "it" : code === "pt" ? "pt-BR" : code === "vi" ? "vi" : code === "de" ? "de" : code === "fr" ? "fr" : code === "es" ? "es" : "en";
}

function youtubeHl(lang: "en" | "pt-BR" | "it" | "vi" | "de" | "fr" | "es") {
  return lang === "pt-BR" ? "pt" : lang;
}
