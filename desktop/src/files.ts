import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, rmdir, stat, statfs, unlink, writeFile, type FileHandle } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { BrowserWindow, dialog, ipcMain, net, powerSaveBlocker, protocol } from "electron";

/**
 * Downloads for offline listening in the desktop app: the folders are picked with the system's dialog, the files are
 * written here, in the main process, and played back through the musikava-media: scheme. The page fetches the track
 * itself, in pieces, from the server it came from (this computer's, or a Musikava server's) and hands each piece over
 * (web/src/lib/desktopDownloads.ts): the same stream it plays, with its own sign-in.
 *
 * A page can only reach the folders the person picked in that dialog, and in them only audio files, the index
 * (.json) and the playlists (.m3u8): never a path outside them, never a file of another kind.
 */

export const MEDIA_SCHEME = "musikava-media";

/** Before the app is ready: the scheme plays in <audio> (with seeking) and isn't held back by the page's CSP. */
export function registerMediaScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true, bypassCSP: true, supportFetchAPI: true } },
  ]);
}

const AUDIO: Record<string, string> = {
  m4a: "audio/mp4",
  mp4: "audio/mp4",
  aac: "audio/aac",
  webm: "audio/webm",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  flac: "audio/flac",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  aiff: "audio/aiff",
  aif: "audio/aiff",
};
const TEXT = new Set(["json", "m3u8"]);
const MAX_FILES = 20_000;
const MAX_FOLDERS = 16;

const extOf = (name: string) => (name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "");

interface Stored {
  /** Every folder the person picked (most recent first): the only places a page may touch. */
  folders: string[];
  /** The page's own settings (folders, space), shared by this computer's page and a server's. */
  settings: string | null;
}

type Sender = Electron.IpcMainEvent | Electron.IpcMainInvokeEvent;

export function registerFiles(userData: string, trusted: (event: Sender) => boolean) {
  const file = path.join(userData, "downloads.json");

  function load(): Stored {
    try {
      const s = JSON.parse(readFileSync(file, "utf8")) as Partial<Stored>;
      return {
        folders: Array.isArray(s.folders) ? s.folders.filter((f): f is string => typeof f === "string" && path.isAbsolute(f)) : [],
        settings: typeof s.settings === "string" ? s.settings : null,
      };
    } catch {
      return { folders: [], settings: null };
    }
  }
  let stored = load();
  const save = () => {
    try {
      writeFileSync(file, JSON.stringify(stored));
    } catch {
      /* not critical: picked again next time */
    }
  };

  const same = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
  /** Inside `root` (or root itself), after resolving any ".." in it. */
  function inside(root: string, full: string): boolean {
    const rel = path.relative(root, full);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  }
  /** A folder the person picked, as the page names it. */
  function root(tree: unknown): string {
    if (typeof tree !== "string") throw new Error("No folder");
    const found = stored.folders.find((f) => same(f, path.resolve(tree)));
    if (!found) throw new Error("Not a folder picked here");
    return found;
  }
  /** `rel` ("Musikava/Artist/Album/01 - Title.m4a") under a picked folder, refused if it leads out of it. */
  function under(tree: unknown, rel: unknown): string {
    const base = root(tree);
    if (typeof rel !== "string") throw new Error("No path");
    const full = path.resolve(base, ...rel.split("/").filter(Boolean));
    if (!inside(base, full)) throw new Error("Outside the folder");
    return full;
  }
  /** An absolute path in one of the picked folders. */
  function anywhere(full: unknown): string {
    if (typeof full !== "string" || !path.isAbsolute(full)) throw new Error("No path");
    const resolved = path.resolve(full);
    if (!stored.folders.some((f) => inside(f, resolved))) throw new Error("Outside the folders");
    return resolved;
  }
  const relative = (base: string, full: string) => path.relative(base, full).split(path.sep).join("/");

  function guard<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
    return async (event: Electron.IpcMainInvokeEvent, ...args: A): Promise<R | { error: string }> => {
      if (!trusted(event)) return { error: "denied" };
      try {
        return await fn(...args);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        return { error: code === "ENOSPC" ? "no_space" : (e as Error).message || "failed" };
      }
    };
  }

  ipcMain.on("musikava:files-settings", (event, json?: unknown) => {
    if (json === undefined) {
      event.returnValue = trusted(event) ? stored.settings : null;
      return;
    }
    if (!trusted(event) || typeof json !== "string" || json.length > 20_000) return;
    stored = { ...stored, settings: json };
    save();
  });

  ipcMain.handle("musikava:files-pick", async (event) => {
    if (!trusted(event)) return null;
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = { properties: ["openDirectory", "createDirectory"] };
    const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    const picked = r.canceled ? null : r.filePaths[0];
    if (!picked) return null;
    const folder = path.resolve(picked);
    stored = { ...stored, folders: [folder, ...stored.folders.filter((f) => !same(f, folder))].slice(0, MAX_FOLDERS) };
    save();
    return { tree: folder, name: path.basename(folder) || folder };
  });

  ipcMain.handle(
    "musikava:files-can-write",
    guard(async (tree: unknown) => {
      const base = root(tree);
      const s = await stat(base);
      if (!s.isDirectory()) return false;
      const probe = path.join(base, `.musikava-probe-${process.pid}`);
      await writeFile(probe, "");
      await unlink(probe).catch(() => {});
      return true;
    }),
  );

  ipcMain.handle(
    "musikava:files-free",
    guard(async (tree: unknown) => {
      const s = await statfs(root(tree));
      return s.bavail * s.bsize;
    }),
  );

  // ---- A download: opened, filled piece by piece, then named after its type (or thrown away) ------------------

  const jobs = new Map<string, { handle: FileHandle; part: string; dir: string; name: string; base: string; bytes: number }>();

  async function discard(id: string) {
    const job = jobs.get(id);
    if (!job) return;
    jobs.delete(id);
    await job.handle.close().catch(() => {});
    await unlink(job.part).catch(() => {});
  }

  ipcMain.handle(
    "musikava:files-open",
    guard(async (job: { id?: unknown; tree?: unknown; dir?: unknown; name?: unknown }) => {
      const id = String(job.id ?? "");
      const name = String(job.name ?? "");
      if (!id || !name || name !== path.basename(name) || name.startsWith(".") || name.length > 200) throw new Error("Bad name");
      const dir = under(job.tree, job.dir);
      await discard(id);
      await mkdir(dir, { recursive: true });
      const part = path.join(dir, `${name}.part`);
      const handle = await open(part, "w");
      jobs.set(id, { handle, part, dir, name, base: root(job.tree), bytes: 0 });
      return { ok: true };
    }),
  );

  ipcMain.handle(
    "musikava:files-append",
    guard(async (id: unknown, data: unknown) => {
      const job = jobs.get(String(id));
      if (!job) throw new Error("Not open");
      if (!(data instanceof Uint8Array)) throw new Error("No data");
      await job.handle.write(data);
      job.bytes += data.byteLength;
      return { ok: true };
    }),
  );

  // A piece fetched here and appended to the open download (the client's page can't fetch across origins).
  ipcMain.handle(
    "musikava:files-fetch-piece",
    guard(async (id: unknown, req: { url?: unknown; headers?: unknown; start?: unknown; end?: unknown }) => {
      const job = jobs.get(String(id));
      if (!job) throw new Error("Not open");
      const url = typeof req.url === "string" ? req.url : "";
      if (!/^https?:\/\//i.test(url)) throw new Error("Only http and https");
      const start = Number(req.start);
      const end = Number(req.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) throw new Error("Bad range");
      const headers: Record<string, string> = {};
      if (req.headers && typeof req.headers === "object") {
        for (const [k, v] of Object.entries(req.headers as Record<string, unknown>)) if (typeof v === "string") headers[k] = v;
      }
      headers.Range = `bytes=${start}-${end}`;
      const res = await net.fetch(url, { headers, credentials: "omit", signal: AbortSignal.timeout(60_000) });
      const type = res.headers.get("content-type") ?? "";
      const range = res.headers.get("content-range");
      const usable = (res.status === 206 || (res.status === 200 && start === 0)) && !/^(text\/|application\/json)/i.test(type);
      if (!usable) {
        await res.body?.cancel().catch(() => {});
        return { status: res.status, type, range, bytes: 0, head: [] as number[] };
      }
      const data = new Uint8Array(await res.arrayBuffer());
      await job.handle.write(data);
      job.bytes += data.byteLength;
      return { status: res.status, type, range, bytes: data.byteLength, head: Array.from(data.subarray(0, 12)) };
    }),
  );

  ipcMain.handle(
    "musikava:files-finish",
    guard(async (id: unknown, ext: unknown) => {
      const job = jobs.get(String(id));
      if (!job) throw new Error("Not open");
      const kind = String(ext ?? "").toLowerCase();
      if (!AUDIO[kind]) throw new Error("Not audio");
      jobs.delete(String(id));
      await job.handle.close();
      const full = path.join(job.dir, `${job.name}.${kind}`);
      await rm(full, { force: true });
      await rename(job.part, full);
      return { uri: full, path: relative(job.base, full), bytes: job.bytes, mime: AUDIO[kind] };
    }),
  );

  ipcMain.handle(
    "musikava:files-discard",
    guard(async (id: unknown) => {
      await discard(String(id));
      return { ok: true };
    }),
  );

  // ---- The folder's files --------------------------------------------------------------------------------------

  ipcMain.handle(
    "musikava:files-remove",
    guard(async (job: { tree?: unknown; uri?: unknown; path?: unknown; dir?: unknown; keep?: unknown }) => {
      const base = root(job.tree);
      const target = job.uri ? anywhere(job.uri) : job.path ? under(base, job.path) : null;
      if (target) {
        const ext = extOf(target);
        if (!AUDIO[ext] && !TEXT.has(ext) && ext !== "part") throw new Error("Not a file of Musikava's");
        await unlink(target).catch(() => {});
      }
      // Its folders, once empty, up to the downloads' own.
      const keep = typeof job.keep === "string" ? job.keep : "";
      let at = typeof job.dir === "string" ? job.dir : "";
      while (at && at !== keep && (!keep || at.startsWith(`${keep}/`))) {
        const full = under(base, at);
        const left = await readdir(full).catch(() => null);
        if (!left || left.length) break;
        await rmdir(full).catch(() => {});
        at = at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : "";
      }
      return { ok: true };
    }),
  );

  ipcMain.handle(
    "musikava:files-write-text",
    guard(async (tree: unknown, rel: unknown, text: unknown) => {
      const full = under(tree, rel);
      if (!TEXT.has(extOf(full)) || typeof text !== "string") throw new Error("Not a text file of Musikava's");
      await mkdir(path.dirname(full), { recursive: true });
      const tmp = `${full}.tmp`;
      await writeFile(tmp, text, "utf8");
      await rename(tmp, full);
      return { ok: true };
    }),
  );

  ipcMain.handle(
    "musikava:files-read-text",
    guard(async (tree: unknown, rel: unknown) => {
      const full = under(tree, rel);
      if (!TEXT.has(extOf(full))) throw new Error("Not a text file of Musikava's");
      return { text: await readFile(full, "utf8").catch(() => null) };
    }),
  );

  ipcMain.handle(
    "musikava:files-list",
    guard(async (tree: unknown) => {
      const base = root(tree);
      const files: { uri: string; path: string; name: string; size: number; mime: string; modified: number }[] = [];
      const walk = async (dir: string, depth: number) => {
        if (depth > 12 || files.length >= MAX_FILES) return;
        const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const e of entries) {
          if (files.length >= MAX_FILES) return;
          if (e.name.startsWith(".")) continue;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) await walk(full, depth + 1);
          else if (e.isFile() && AUDIO[extOf(e.name)]) {
            const s = await stat(full).catch(() => null);
            if (s) files.push({ uri: full, path: relative(base, full), name: e.name, size: s.size, mime: AUDIO[extOf(e.name)], modified: s.mtimeMs });
          }
        }
      };
      await walk(base, 0);
      return { files };
    }),
  );

  // While downloads run, the computer doesn't go to sleep.
  let blocker: number | null = null;
  ipcMain.on("musikava:files-keep-awake", (event, on: unknown) => {
    if (!trusted(event)) return;
    if (on && blocker === null) blocker = powerSaveBlocker.start("prevent-app-suspension");
    if (!on && blocker !== null) {
      powerSaveBlocker.stop(blocker);
      blocker = null;
    }
  });

  // ---- Playing a file: musikava-media://file/<path in base64url>/<name>, with Range for seeking -------------------

  protocol.handle(MEDIA_SCHEME, async (req) => {
    try {
      const url = new URL(req.url);
      const encoded = url.pathname.split("/")[1] ?? "";
      const full = anywhere(Buffer.from(encoded, "base64url").toString("utf8"));
      const mime = AUDIO[extOf(full)];
      if (!mime) return new Response(null, { status: 403 });
      const size = (await stat(full)).size;
      let start = 0;
      let end = size - 1;
      let status = 200;
      const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get("range") ?? "");
      if (m && (m[1] || m[2])) {
        if (!m[1]) start = Math.max(0, size - Number(m[2]));
        else {
          start = Number(m[1]);
          if (m[2]) end = Math.min(size - 1, Number(m[2]));
        }
        if (start >= size || start > end) {
          return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
        }
        status = 206;
      }
      const body = size === 0 ? null : (Readable.toWeb(createReadStream(full, { start, end })) as ReadableStream<Uint8Array>);
      const headers: Record<string, string> = {
        "content-type": mime,
        "content-length": String(size === 0 ? 0 : end - start + 1),
        "accept-ranges": "bytes",
        "cache-control": "no-store",
      };
      if (status === 206) headers["content-range"] = `bytes ${start}-${end}/${size}`;
      return new Response(body, { status, headers });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}
