import type { DownloadsBackend, SavedFile } from "./apiTypes";
import { desktop, type DesktopFiles } from "./desktop";
import { coded, extensionOf, rangeLoop } from "./rangeLoop";

/**
 * Downloads in the desktop app. The folders are the person's (the system's dialog), the files are written by the app
 * itself (desktop/src/files.ts); the track is fetched here, by the page, in pieces (lib/rangeLoop.ts), from the server
 * the page came from: this computer's own (its yt-dlp) or the Musikava server it's connected to, with the page's own
 * sign-in. A downloaded file plays from musikava-media:, which the app serves from the folder.
 */

const CHUNK = 2 * 1024 * 1024;
/** No bytes for this long: the piece is asked for again. */
const STALL_MS = 20_000;

type Failed = { error: string };
const failed = (r: unknown): r is Failed => !!r && typeof r === "object" && "error" in r;

/** The app's answer, or its error as a coded one (no_space stops the downloads instead of failing each). */
function ok<T>(r: T | Failed): T {
  if (failed(r)) throw coded(r.error === "no_space" ? "no_space" : "io", r.error);
  return r;
}

function base64url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Reads a response's body, giving up when it stops arriving. */
async function readAll(res: Response, controller: AbortController): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(await res.arrayBuffer());
  const parts: Uint8Array[] = [];
  let length = 0;
  let timer = setTimeout(() => controller.abort(), STALL_MS);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      length += value.byteLength;
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), STALL_MS);
    }
  } finally {
    clearTimeout(timer);
  }
  const out = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

const running = new Map<string, { stopped: boolean; controller: AbortController | null }>();

/**
 * `inApp`: the pieces are fetched by the app itself (the client for a server: its page can't fetch across origins,
 * and the link carries its own sign-in); otherwise by this page, with its own sign-in.
 */
export function desktopDownloads(files: DesktopFiles, source: DownloadsBackend["source"], inApp = false): DownloadsBackend {
  return {
    folderPicker: true,
    pickFolder: () => files.pick(),
    canWrite: (tree) => files.canWrite(tree).then((r) => r === true, () => false),
    freeBytes: (tree) => files.freeBytes(tree).then((r) => (typeof r === "number" ? r : null), () => null),
    source,

    async download(job, onProgress): Promise<SavedFile> {
      const run = { stopped: false, controller: null as AbortController | null };
      running.set(job.id, run);
      try {
        ok(await files.open({ id: job.id, tree: job.tree, dir: job.dir, name: job.name }));
        const r = await rangeLoop({
          chunk: CHUNK,
          patient: job.patient,
          stopped: () => run.stopped,
          onProgress,
          piece: async (start, end) => {
            if (inApp && files.fetchPiece) {
              const r = await files.fetchPiece(job.id, { url: job.url, headers: job.headers, start, end });
              if ("error" in r) throw coded(r.error === "no_space" ? "no_space" : "io", r.error);
              return { status: r.status, type: r.type, range: r.range, bytes: r.bytes, head: new Uint8Array(r.head) };
            }
            const controller = new AbortController();
            run.controller = controller;
            const connect = setTimeout(() => controller.abort(), STALL_MS);
            let res: Response;
            try {
              res = await fetch(job.url, { headers: { ...job.headers, Range: `bytes=${start}-${end}` }, signal: controller.signal });
            } finally {
              clearTimeout(connect);
            }
            const type = res.headers.get("content-type") ?? "";
            const range = res.headers.get("content-range");
            const usable = (res.status === 206 || (res.status === 200 && start === 0)) && !/^(text\/|application\/json)/i.test(type);
            if (!usable) {
              await res.body?.cancel().catch(() => {});
              return { status: res.status, type, range, bytes: 0, head: new Uint8Array(0) };
            }
            const data = await readAll(res, controller);
            if (data.byteLength) ok(await files.append(job.id, data));
            return { status: res.status, type, range, bytes: data.byteLength, head: data.subarray(0, 12) };
          },
        });
        return ok(await files.finish(job.id, extensionOf(r.head, r.type)));
      } catch (e) {
        await files.discard(job.id).catch(() => {});
        throw run.stopped ? coded("cancelled") : e;
      } finally {
        running.delete(job.id);
      }
    },

    async cancel(id) {
      const run = running.get(id);
      if (!run) return;
      run.stopped = true;
      run.controller?.abort();
    },

    remove: async (job) => void ok(await files.remove(job)),
    writeText: async (tree, path, text) => void ok(await files.writeText(tree, path, text)),
    readText: (tree, path) => files.readText(tree, path).then((r) => (failed(r) ? null : r.text), () => null),
    async list(tree) {
      return ok(await files.list(tree)).files;
    },
    keepAwake: async (on) => files.keepAwake(on),
    playUrl: (uri, name) => `${desktop?.mediaBase ?? "musikava-media://file"}/${base64url(uri)}/${encodeURIComponent(name)}`,
    settings: { read: () => files.readSettings(), write: (json) => files.writeSettings(json) },
  };
}
