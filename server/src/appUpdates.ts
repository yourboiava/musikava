import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";

/**
 * The apps' latest builds, kept by the server for its devices (Settings > Update the app): the Android APK, the
 * Windows installer, the Linux AppImage and the iPhone IPA of the repository's latest release on GitHub, fetched at start and every few
 * hours into data/updates (or, with the "community" channel, the community-build prerelease the CI refreshes on
 * every push to the community branch), one file per platform (the one before it removed once the new one is whole).
 */

export const PLATFORMS = ["android", "windows", "linux", "ios"] as const;
export type Platform = (typeof PLATFORMS)[number];

export interface AppFile {
  name: string;
  size: number;
  /** When the file was uploaded (ms): a community build keeps its tag and often its name. */
  date: number;
  /** The release's tag (musikava-<version>, fork-YYYYMMDD-HHMM before 1.0, or community-build). */
  tag: string;
}
export type AppFiles = Record<Platform, AppFile | null>;

/** Which release asset is which platform's. */
const ASSET: Record<Platform, RegExp> = {
  android: /\.apk$/i,
  windows: /\.exe$/i,
  // One file for Linux: the x64 AppImage (runs on any distribution; the .deb and arm64 builds stay on GitHub).
  linux: /-Linux-x64\.AppImage$/i,
  ios: /\.ipa$/i,
};
const CHECK_MS = 3 * 3600_000;
const MANIFEST = "manifest.json";
export const COMMUNITY_TAG = "community-build";

export const isPlatform = (v: unknown): v is Platform => typeof v === "string" && (PLATFORMS as readonly string[]).includes(v);

interface Release {
  tag_name?: unknown;
  published_at?: unknown;
  assets?: { name?: unknown; size?: unknown; browser_download_url?: unknown; updated_at?: unknown }[];
}

/** What a release offers, per platform: only well-formed assets of a known kind. */
export function assetsOf(release: Release): Partial<Record<Platform, AppFile & { url: string }>> {
  const tag = typeof release.tag_name === "string" ? release.tag_name : "";
  const published = Date.parse(typeof release.published_at === "string" ? release.published_at : "") || 0;
  const out: Partial<Record<Platform, AppFile & { url: string }>> = {};
  for (const a of release.assets ?? []) {
    if (typeof a.name !== "string" || typeof a.size !== "number" || typeof a.browser_download_url !== "string") continue;
    if (!a.browser_download_url.startsWith("https://github.com/")) continue;
    // A plain file name only: it becomes a path in data/updates.
    if (!/^[\w.-]+$/.test(a.name)) continue;
    const platform = PLATFORMS.find((p) => ASSET[p].test(a.name as string));
    const date = Date.parse(typeof a.updated_at === "string" ? a.updated_at : "") || published;
    if (platform && !out[platform]) out[platform] = { name: a.name, size: a.size, date, tag, url: a.browser_download_url };
  }
  return out;
}

export function appUpdates(dataDir: string, repo: string, channel: "release" | "community", log: { warn: (o: object, m: string) => void }) {
  const dir = path.join(dataDir, "updates");
  const empty = (): AppFiles => ({ android: null, windows: null, linux: null, ios: null });

  const read = (): AppFiles => {
    try {
      const v = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), "utf8")) as Record<string, unknown>;
      const out = empty();
      for (const p of PLATFORMS) {
        const f = v[p] as AppFile | null | undefined;
        if (f && typeof f.name === "string" && /^[\w.-]+$/.test(f.name) && fs.existsSync(path.join(dir, f.name))) out[p] = f;
      }
      return out;
    } catch {
      return empty();
    }
  };

  const write = async (files: AppFiles) => {
    await fs.promises.writeFile(path.join(dir, `${MANIFEST}.tmp`), JSON.stringify(files));
    await fs.promises.rename(path.join(dir, `${MANIFEST}.tmp`), path.join(dir, MANIFEST));
  };

  /** Downloads into a .part file, renamed when whole: a stop halfway never leaves a cut installer to hand out. */
  const fetchFile = async (url: string, name: string, size: number) => {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(30 * 60_000) });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const part = path.join(dir, `${name}.part`);
    await pipeline(Readable.fromWeb(res.body as WebReadableStream), fs.createWriteStream(part));
    if ((await fs.promises.stat(part)).size !== size) throw new Error("incomplete download");
    await fs.promises.rename(part, path.join(dir, name));
  };

  let running = false;
  const check = async () => {
    if (running) return;
    running = true;
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      const which = channel === "community" ? `tags/${COMMUNITY_TAG}` : "latest";
      const res = await fetch(`https://api.github.com/repos/${repo}/releases/${which}`, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "Musikava" },
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`GitHub ${res.status}`);
      const offered = assetsOf((await res.json()) as Release);
      let files = read();
      for (const p of PLATFORMS) {
        const next = offered[p];
        const have = files[p];
        if (!next || (have && have.name === next.name && have.size === next.size && have.tag === next.tag && have.date === next.date)) continue;
        try {
          await fetchFile(next.url, `${p}-${next.name}`, next.size);
          const { url: _u, ...file } = next;
          files = { ...files, [p]: { ...file, name: `${p}-${next.name}` } };
          await write(files);
          if (have && have.name !== files[p]!.name) await fs.promises.rm(path.join(dir, have.name), { force: true });
        } catch (e) {
          log.warn({ err: e, platform: p }, "app update download failed");
        }
      }
    } catch (e) {
      log.warn({ err: e }, "app update check failed");
    } finally {
      running = false;
    }
  };

  return {
    files: read,
    pathOf: (p: Platform): { file: string; name: string; size: number } | null => {
      const f = read()[p];
      return f ? { file: path.join(dir, f.name), name: f.name.slice(p.length + 1), size: f.size } : null;
    },
    /** Checks now and every few hours; returns the stop. */
    keep(): () => void {
      const first = setTimeout(() => void check(), 20_000);
      const every = setInterval(() => void check(), CHECK_MS);
      first.unref();
      every.unref();
      return () => {
        clearTimeout(first);
        clearInterval(every);
      };
    },
  };
}
