import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir, readdir, readFile, rename, rm, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { ipcMain, net } from "electron";

/**
 * The app's own client for a Musikava server: the phone's build (web/dist-desktop: the copy of the server's library
 * kept here, the queue of changes made without it, the music from YouTube with the server out of reach), served on
 * this computer's loopback address and shown instead of the server's own page. http://127.0.0.1 is a secure context
 * (sign-in tokens, crypto) where a server on plain http on the home network can still be reached.
 *
 * Its HTTP goes through here (no cross-origin limits: the server's API, YouTube's), and its files go to
 * userData/client: the phone app's Capacitor plugins, played by the desktop app (web/src/desktop-client).
 */

/** A fixed port, so the client's storage (its origin's) stays the same from one start to the next. */
const PORTS = [4281, 4282, 4283, 4284, 4285];
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};
const DIRS = new Set(["DATA", "DOCUMENTS", "LIBRARY", "CACHE", "EXTERNAL", "EXTERNAL_STORAGE"]);

export interface Client {
  url: string;
  close(): Promise<void>;
}

type Sender = Electron.IpcMainEvent | Electron.IpcMainInvokeEvent;

/** The page's inline scripts, as CSP hashes (the theme set before the page draws). */
function inlineHashes(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
    out.push(`'sha256-${createHash("sha256").update(m[1] ?? "").digest("base64")}'`);
  }
  return out;
}

export async function startClient(dir: string): Promise<Client> {
  const index = path.join(dir, "index.html");
  const html = readFileSync(index, "utf8");
  // Its own code only (YouTube's player script runs through the page's interpreter, hence eval); media and pictures
  // from the server and YouTube; requests to the server's socket (Devices).
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' ${inlineHashes(html).join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src * data: blob:",
    "media-src * data: blob: musikava-media:",
    "connect-src 'self' http: https: ws: wss: data: blob:",
    "font-src 'self' data:",
    "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  const server: Server = createServer((req, res) => {
    void (async () => {
      const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
      let file = path.resolve(dir, `.${pathname}`);
      if (!file.startsWith(dir + path.sep) && file !== dir) {
        res.writeHead(403).end();
        return;
      }
      const s = await stat(file).catch(() => null);
      // The app's own routes (/library, /search...): its page.
      if (!s?.isFile()) file = index;
      const ext = path.extname(file).toLowerCase();
      const body = await readFile(file);
      res.writeHead(200, {
        "content-type": TYPES[ext] ?? "application/octet-stream",
        "cache-control": file === index ? "no-store" : "public, max-age=31536000, immutable",
        "content-security-policy": csp,
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      });
      res.end(req.method === "HEAD" ? undefined : body);
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  for (const port of PORTS) {
    const ok = await new Promise<boolean>((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => resolve(true));
    });
    if (ok) {
      return {
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>((resolve) => server.close(() => resolve())),
      };
    }
  }
  throw new Error("No free port for the app's client (4281 to 4285 are taken).");
}

/** The client's bundle: next to the app when installed, in web/dist-desktop when run from the sources. */
export function clientDir(packaged: boolean, resources: string, here: string): string | null {
  const dir = packaged ? path.join(resources, "web-client") : path.resolve(here, "..", "..", "web", "dist-desktop");
  return existsSync(path.join(dir, "index.html")) ? dir : null;
}

/** HTTP and files for the client's page (`fromClient`: only that page may ask). */
export function registerClientBridge(userData: string, fromClient: (event: Sender) => boolean) {
  const root = path.join(userData, "client");

  ipcMain.handle(
    "musikava:client-http",
    async (event, req: { url?: unknown; method?: unknown; headers?: unknown; body?: unknown; timeoutMs?: unknown }) => {
      if (!fromClient(event)) return { error: "denied" };
      const url = typeof req.url === "string" ? req.url : "";
      if (!/^https?:\/\//i.test(url)) return { error: "Only http and https" };
      const headers: Record<string, string> = {};
      if (req.headers && typeof req.headers === "object") {
        for (const [k, v] of Object.entries(req.headers as Record<string, unknown>)) if (typeof v === "string") headers[k] = v;
      }
      const timeout = typeof req.timeoutMs === "number" && req.timeoutMs > 0 ? req.timeoutMs : 30_000;
      try {
        const res = await net.fetch(url, {
          method: typeof req.method === "string" ? req.method : "GET",
          headers,
          body: typeof req.body === "string" ? req.body : undefined,
          signal: AbortSignal.timeout(timeout),
          // The client signs in with its own token: not with cookies a page might have left.
          credentials: "omit",
        });
        const out: Record<string, string> = {};
        res.headers.forEach((v, k) => (out[k] = v));
        return { status: res.status, headers: out, body: await res.text() };
      } catch (e) {
        return { error: (e as Error).message || "network" };
      }
    },
  );

  /** A file the client keeps (Capacitor's Directory + its path), never outside userData/client. */
  function at(dirName: unknown, rel: unknown): string {
    if (typeof dirName !== "string" || !DIRS.has(dirName) || typeof rel !== "string") throw new Error("Bad path");
    const base = path.join(root, dirName.toLowerCase());
    const full = path.resolve(base, ...rel.split("/").filter(Boolean));
    const r = path.relative(base, full);
    if (r.startsWith("..") || path.isAbsolute(r)) throw new Error("Outside the app's folder");
    return full;
  }

  ipcMain.handle("musikava:client-fs", async (event, op: unknown, a: Record<string, unknown>) => {
    if (!fromClient(event)) return { error: "denied" };
    try {
      const file = at(a.dir, a.path);
      switch (op) {
        case "read": {
          const data = await readFile(file);
          return { data: a.text ? data.toString("utf8") : data.toString("base64") };
        }
        case "write":
        case "append": {
          await mkdir(path.dirname(file), { recursive: true });
          const data = typeof a.data === "string" ? (a.text ? Buffer.from(a.data, "utf8") : Buffer.from(a.data, "base64")) : Buffer.alloc(0);
          if (op === "write") await writeFile(file, data);
          else await appendFile(file, data);
          return { uri: `file://${file}` };
        }
        case "delete":
          await unlink(file);
          return {};
        case "rename": {
          const to = at(a.toDir, a.to);
          await mkdir(path.dirname(to), { recursive: true });
          await rename(file, to);
          return {};
        }
        case "mkdir":
          await mkdir(file, { recursive: true });
          return {};
        case "rmdir":
          await rmdir(file).catch(() => rm(file, { recursive: true }));
          return {};
        case "readdir": {
          const entries = await readdir(file, { withFileTypes: true });
          const files = [];
          for (const e of entries) {
            const s = await stat(path.join(file, e.name)).catch(() => null);
            files.push({ name: e.name, type: e.isDirectory() ? "directory" : "file", size: s?.size ?? 0, mtime: s?.mtimeMs ?? 0, uri: `file://${path.join(file, e.name)}` });
          }
          return { files };
        }
        case "stat": {
          const s = await stat(file);
          return { type: s.isDirectory() ? "directory" : "file", size: s.size, mtime: s.mtimeMs, uri: `file://${file}` };
        }
        case "uri":
          return { uri: `file://${file}` };
        default:
          return { error: "Unknown operation" };
      }
    } catch (e) {
      return { error: (e as Error).message || "failed" };
    }
  });
}
