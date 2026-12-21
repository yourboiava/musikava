/**
 * The apps' builds as a GitHub release offers them: which file is which platform's, and the release asked for. No
 * Node modules here: the apps on their own (web/src/native/api.ts) read the release the same way the server does.
 */

export const PLATFORMS = ["android", "windows", "windowsLite", "linux", "linuxLite", "macArm64", "macX64", "macLite", "ios"] as const;
export type Platform = (typeof PLATFORMS)[number];

export interface AppFile {
  name: string;
  size: number;
  /** When the file was uploaded (ms): a community build keeps its tag and often its name. */
  date: number;
  /** The release's tag (musikava-<version>, fork-YYYYMMDD-HHMM before 1.0, or community-build). */
  tag: string;
  /** The app's version, from a musikava-<version> tag; null for other tags (community-build). */
  version: string | null;
  /** Where to download it from GitHub, when the file isn't kept by a server. */
  url?: string;
}
export type AppFiles = Record<Platform, AppFile | null>;

/** A release asset: its link, and its SHA-256 (hex) when GitHub gives one. */
export type OfferedFile = AppFile & { url: string; sha256: string | null };

/** Which release asset is which platform's. */
const ASSET: Record<Platform, RegExp> = {
  android: /\.apk$/i,
  // From 1.2 the light app (desktop-lite, Tauri); up to 1.1 the Electron one, whose apps look for this name.
  windows: /^(?!.*-Lite-).*\.exe$/i,
  // The same file under the name the light apps up to 1.1 look for (windows-lite.yml): only for their update.
  windowsLite: /-Lite-.*\.exe$/i,
  // One file for Linux: the x64 AppImage (runs on any distribution; the .deb and arm64 builds stay on GitHub).
  linux: /-Linux-x64\.AppImage$/i,
  // The light Linux app: the x64 .deb (the .rpm and arm64 builds stay on GitHub).
  linuxLite: /-Lite-.*-Linux-x64\.deb$/i,
  // macOS: one .dmg per processor (Apple silicon, Intel).
  macArm64: /-macOS-arm64\.dmg$/i,
  macX64: /-macOS-x64\.dmg$/i,
  // The light macOS app: one .dmg for both processors.
  macLite: /-Lite-.*-macOS-universal\.dmg$/i,
  ios: /\.ipa$/i,
};
export const COMMUNITY_TAG = "community-build";
export const RELEASES_PAGE = (repo: string) => `https://github.com/${repo}/releases/latest`;

export const isPlatform = (v: unknown): v is Platform => typeof v === "string" && (PLATFORMS as readonly string[]).includes(v);
/**
 * MUSIKAVA_UPDATE_PLATFORMS: which builds a server keeps, as a list ("android,windowsLite,macArm64"; case and spaces
 * don't matter). Unset or empty: all of them. Names it doesn't know come back apart, to be logged.
 */
export function platformsOf(list: string | undefined): { platforms: Platform[]; unknown: string[] } {
  const names = (list ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (names.length === 0) return { platforms: [...PLATFORMS], unknown: [] };
  const known = (n: string) => PLATFORMS.find((p) => p.toLowerCase() === n.toLowerCase());
  return {
    platforms: PLATFORMS.filter((p) => names.some((n) => known(n) === p)),
    unknown: names.filter((n) => !known(n)),
  };
}
export const emptyFiles = (): AppFiles => ({
  android: null,
  windows: null,
  windowsLite: null,
  linux: null,
  linuxLite: null,
  macArm64: null,
  macX64: null,
  macLite: null,
  ios: null,
});

/** "musikava-1.1.0" -> "1.1.0" (a date after it, for a version released twice, is dropped). */
export function versionOf(tag: string): string | null {
  return /^musikava-(\d+\.\d+\.\d+)/.exec(tag)?.[1] ?? null;
}

/** Whether version `a` is newer than `b` ("1.10.0" > "1.9.2"). */
export function isNewer(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}

export interface Release {
  tag_name?: unknown;
  published_at?: unknown;
  assets?: { name?: unknown; size?: unknown; browser_download_url?: unknown; updated_at?: unknown; digest?: unknown }[];
}

/** What a release offers, per platform: only well-formed assets of a known kind. */
export function assetsOf(release: Release): Partial<Record<Platform, OfferedFile>> {
  const tag = typeof release.tag_name === "string" ? release.tag_name : "";
  const published = Date.parse(typeof release.published_at === "string" ? release.published_at : "") || 0;
  const out: Partial<Record<Platform, OfferedFile>> = {};
  for (const a of release.assets ?? []) {
    if (typeof a.name !== "string" || typeof a.size !== "number" || typeof a.browser_download_url !== "string") continue;
    if (!a.browser_download_url.startsWith("https://github.com/")) continue;
    // A plain file name only: it becomes a path in data/updates.
    if (!/^[\w.-]+$/.test(a.name)) continue;
    const platform = PLATFORMS.find((p) => ASSET[p].test(a.name as string));
    const date = Date.parse(typeof a.updated_at === "string" ? a.updated_at : "") || published;
    const sha256 = typeof a.digest === "string" ? (/^sha256:([0-9a-f]{64})$/i.exec(a.digest)?.[1]?.toLowerCase() ?? null) : null;
    if (platform && !out[platform]) {
      out[platform] = { name: a.name, size: a.size, date, tag, version: versionOf(tag), url: a.browser_download_url, sha256 };
    }
  }
  return out;
}

/** The release a channel follows: the latest release, or the community-build prerelease. */
export async function fetchRelease(repo: string, channel: "release" | "community", signal?: AbortSignal): Promise<Release> {
  const which = channel === "community" ? `tags/${COMMUNITY_TAG}` : "latest";
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/${which}`, {
    headers: { Accept: "application/vnd.github+json" },
    signal: signal ?? AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  return (await res.json()) as Release;
}

/** The release's files as links to GitHub: what an app with no server to keep them downloads. */
export async function githubFiles(repo: string, channel: "release" | "community", signal?: AbortSignal): Promise<AppFiles> {
  const offered = assetsOf(await fetchRelease(repo, channel, signal));
  const out = emptyFiles();
  for (const p of PLATFORMS) {
    const f = offered[p];
    if (f) out[p] = { name: f.name, size: f.size, date: f.date, tag: f.tag, version: f.version, url: f.url };
  }
  return out;
}
