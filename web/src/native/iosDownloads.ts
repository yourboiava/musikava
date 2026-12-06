import { CapacitorHttp } from "@capacitor/core";
import { APP_NAME } from "../lib/brand";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import type { DeviceFile, DownloadsBackend, SavedFile } from "../lib/apiTypes";
import { base64Head, base64Length, coded, extensionOf, isAudioName, MIME, rangeLoop } from "../lib/rangeLoop";

/**
 * Downloads in the iPhone app. An iPhone app has one folder of its own for the person's files, the one the Files app
 * shows as On My iPhone > Musikava (Info.plist: UIFileSharingEnabled): the downloads go in it, under Downloads, sorted
 * by artist and album like on Android, and any audio file put anywhere else in it is "your own music". There is no
 * folder to pick, and the folder goes with the app when it's deleted.
 *
 * The track is handed to iOS (MusikavaDownloads.swift: background transfers, which go on with the app in the
 * background or closed, in pieces of 10 MB with Range) and the page is told when it's done, or told again at the next
 * start if it wasn't there. Without that bridge (tests): in pieces (lib/rangeLoop.ts) through iOS's own HTTP stack
 * (CapacitorHttp: no cross-origin limits, the User-Agent YouTube wants), each appended to a .part file, renamed once
 * complete. The player plays the file natively (lib/audio.ts: AVPlayer opens file:// URLs).
 */

export const IOS_TREE = "documents";
const where = { directory: Directory.Documents } as const;
/** Smaller than Android's 4 MB: a piece is the unit of progress here (iOS hands it over whole). */
const CHUNK = 1024 * 1024;
const MAX_FILES = 20_000;

let docsUrl: Promise<string> | null = null;
/** The Documents folder's file:// URL, once known: it changes when the app is updated, so files are kept by path. */
let docs = "";

function documentsUrl(): Promise<string> {
  docsUrl ??= Filesystem.getUri({ path: "", ...where }).then(
    ({ uri }) => (docs = uri.endsWith("/") ? uri : `${uri}/`),
    () => {
      docsUrl = null;
      return "";
    },
  );
  return docsUrl;
}

function checkTree(tree: string) {
  if (tree !== IOS_TREE) throw coded("no_folder", "Unknown folder");
}

const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

function header(headers: Record<string, string> | undefined, name: string): string | null {
  if (!headers) return null;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
  return key ? String(headers[key]) : null;
}

/** A full disk shows up as an error from the write: told apart so the downloads stop instead of failing one by one. */
function writeError(e: unknown): Error {
  const message = (e as Error)?.message ?? String(e);
  return /space|ENOSPC|full/i.test(message) ? coded("no_space", message) : (e as Error);
}

const stops = new Map<string, { now: boolean }>();

// ---- iOS's background transfers (MusikavaDownloads.swift) --------------------------------------------------------------

interface NativeEvent {
  id: string;
  bytes?: number;
  total?: number;
  path?: string;
  mime?: string;
  meta?: string;
  code?: string;
}
type Waiting = { onProgress: (bytes: number, total: number) => void; resolve: (s: SavedFile) => void; reject: (e: Error) => void };

const host = globalThis as unknown as {
  webkit?: { messageHandlers?: { musikavaDownloads?: { postMessage(message: unknown): void } } };
  __musikavaDownloadsEvent?: (event: string, data: NativeEvent) => void;
};
/** The app's native downloader: there in the iPhone app (not in tests, nor in an older build). */
const native = host.webkit?.messageHandlers?.musikavaDownloads;
const waiting = new Map<string, Waiting>();
/** Finished with no page waiting for them (the app was closed meanwhile): for the store, once it's ready. */
let orphans: { saved: SavedFile & { id: string }; meta: string }[] = [];
let adopt: ((saved: SavedFile & { id: string }, meta: string) => void) | null = null;

if (native) {
  host.__musikavaDownloadsEvent = (event, data) => {
    const w = waiting.get(data.id);
    if (event === "progress") {
      w?.onProgress(data.bytes ?? 0, data.total ?? 0);
    } else if (event === "done" && data.path) {
      const saved = { id: data.id, uri: data.path, path: data.path, bytes: data.bytes ?? 0, mime: data.mime ?? "audio/mp4" };
      if (w) {
        waiting.delete(data.id);
        w.resolve({ uri: saved.uri, path: saved.path, bytes: saved.bytes, mime: saved.mime });
      } else if (adopt) {
        adopt(saved, data.meta ?? "");
      } else {
        orphans.push({ saved, meta: data.meta ?? "" });
      }
    } else if (event === "failed") {
      if (w) {
        waiting.delete(data.id);
        w.reject(coded(data.code || "http"));
      } else {
        // Nobody to tell: forgotten.
        native.postMessage({ cmd: "ack", id: data.id });
      }
    }
  };
  // What finished (or failed) while this page wasn't there is told again now.
  native.postMessage({ cmd: "hello" });
}

export function iosDownloads(source: DownloadsBackend["source"]): DownloadsBackend {
  return {
    folderPicker: false,
    handsOver: !!native,

    onFinished(handler) {
      adopt = handler;
      const pending = orphans;
      orphans = [];
      for (const o of pending) handler(o.saved, o.meta);
    },

    recorded(id) {
      native?.postMessage({ cmd: "ack", id });
    },

    async pickFolder() {
      await documentsUrl();
      return { tree: IOS_TREE, name: APP_NAME, base: "Downloads" };
    },

    async canWrite(tree) {
      return tree === IOS_TREE && !!(await documentsUrl());
    },

    // iOS gives apps no free-space figure through Capacitor: the disk-full error stops the downloads instead.
    freeBytes: async () => null,

    source,

    async download(job, onProgress): Promise<SavedFile> {
      checkTree(job.tree);
      if (native) {
        // Handed to iOS: it goes on with the app in the background or closed (pieces of 10 MB, like yt-dlp).
        return new Promise<SavedFile>((resolve, reject) => {
          waiting.set(job.id, { onProgress, resolve, reject });
          native.postMessage({
            cmd: "start",
            job: { id: job.id, url: job.url, headers: job.headers, dir: job.dir, name: job.name, meta: job.meta ?? "" },
          });
        });
      }
      const stop = { now: false };
      stops.set(job.id, stop);
      const part = `${job.dir}/${job.name}.part`;
      let written = false;
      try {
        await Filesystem.mkdir({ path: job.dir, recursive: true, ...where }).catch(() => {});
        await Filesystem.deleteFile({ path: part, ...where }).catch(() => {});
        const r = await rangeLoop({
          chunk: CHUNK,
          patient: job.patient,
          stopped: () => stop.now,
          onProgress,
          piece: async (start, end) => {
            const res = await CapacitorHttp.request({
              url: job.url,
              method: "GET",
              headers: { ...job.headers, Range: `bytes=${start}-${end}` },
              responseType: "blob",
              connectTimeout: 15_000,
              readTimeout: 20_000,
            });
            const type = header(res.headers, "content-type") ?? "";
            const data = typeof res.data === "string" ? res.data : "";
            const usable = (res.status === 206 || (res.status === 200 && start === 0)) && !/^(text\/|application\/json)/i.test(type);
            if (usable && data) {
              try {
                if (written) await Filesystem.appendFile({ path: part, data, ...where });
                else await Filesystem.writeFile({ path: part, data, ...where });
              } catch (e) {
                throw writeError(e);
              }
              written = true;
            }
            return {
              status: res.status,
              type,
              range: header(res.headers, "content-range"),
              bytes: usable && data ? base64Length(data) : 0,
              head: usable ? base64Head(data) : new Uint8Array(0),
            };
          },
        });
        const ext = extensionOf(r.head, r.type);
        const path = `${job.dir}/${job.name}.${ext}`;
        await Filesystem.deleteFile({ path, ...where }).catch(() => {});
        await Filesystem.rename({ from: part, to: path, ...where, toDirectory: Directory.Documents });
        return { uri: path, path, bytes: r.bytes, mime: MIME[ext] ?? "audio/mp4" };
      } catch (e) {
        await Filesystem.deleteFile({ path: part, ...where }).catch(() => {});
        throw e;
      } finally {
        stops.delete(job.id);
      }
    },

    async cancel(id) {
      if (native && waiting.has(id)) native.postMessage({ cmd: "cancel", id });
      const stop = stops.get(id);
      if (stop) stop.now = true;
    },

    async remove({ tree, uri, path, dir, keep }) {
      checkTree(tree);
      const file = uri || path;
      if (file) await Filesystem.deleteFile({ path: file, ...where }).catch(() => {});
      // Its folders, once empty, up to the downloads' own.
      let at = dir;
      while (at && at !== keep && (!keep || at.startsWith(`${keep}/`))) {
        const listed = await Filesystem.readdir({ path: at, ...where }).catch(() => null);
        if (!listed || listed.files.length) break;
        await Filesystem.rmdir({ path: at, ...where }).catch(() => {});
        at = parentOf(at);
      }
    },

    async writeText(tree, path, text) {
      checkTree(tree);
      const tmp = `${path}.tmp`;
      try {
        await Filesystem.writeFile({ path: tmp, data: text, encoding: Encoding.UTF8, recursive: true, ...where });
        await Filesystem.deleteFile({ path, ...where }).catch(() => {});
        await Filesystem.rename({ from: tmp, to: path, ...where, toDirectory: Directory.Documents });
      } catch (e) {
        throw writeError(e);
      }
    },

    async readText(tree, path) {
      checkTree(tree);
      try {
        const { data } = await Filesystem.readFile({ path, encoding: Encoding.UTF8, ...where });
        return typeof data === "string" ? data : await data.text();
      } catch {
        return null;
      }
    },

    async list(tree) {
      checkTree(tree);
      const out: DeviceFile[] = [];
      const walk = async (dir: string, depth: number) => {
        if (depth > 12 || out.length >= MAX_FILES) return;
        const listed = await Filesystem.readdir({ path: dir, ...where }).catch(() => null);
        for (const f of listed?.files ?? []) {
          if (out.length >= MAX_FILES) return;
          if (f.name.startsWith(".")) continue;
          const path = dir ? `${dir}/${f.name}` : f.name;
          if (f.type === "directory") await walk(path, depth + 1);
          else if (isAudioName(f.name)) {
            const ext = f.name.slice(f.name.lastIndexOf(".") + 1).toLowerCase();
            out.push({ uri: path, path, name: f.name, size: f.size, mime: MIME[ext] ?? "audio/mp4", modified: f.mtime });
          }
        }
      };
      await walk("", 0);
      return out;
    },

    // Handed to iOS, the downloads go on in the background on their own (see download); there is no notification.
    keepAwake: async () => {},

    playUrl(uri) {
      if (!docs) void documentsUrl();
      return docs + uri.split("/").map(encodeURIComponent).join("/");
    },
  };
}
