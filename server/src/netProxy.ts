import { execFile } from "node:child_process";
import http from "node:http";
import { promisify } from "node:util";

const run = promisify(execFile);

/** The proxy the app goes out through: its URL (http://host:port) and the hosts reached without it (NO_PROXY form). */
export interface NetProxy {
  url: string;
  bypass: string;
}

/** Never through a proxy: this machine. */
const LOCAL = ["localhost", "127.0.0.1", "::1"];

/**
 * Sends everything Node fetches (YouTube, MusicBrainz, LRCLIB, GitHub's downloads) and the tools it starts (yt-dlp, which
 * reads the same variables) through the proxy this machine is set to use, in this order:
 * - HTTPS_PROXY / HTTP_PROXY / ALL_PROXY (any case), with NO_PROXY: Docker, Linux, macOS, or anyone setting them;
 * - `chromium`, in the Electron app: Chromium's answer for YouTube, which knows the system's settings everywhere
 *   (Windows' Internet Options, a PAC script or WPAD, macOS' Network settings, GNOME and KDE);
 * - on Windows, Internet Options (the user's proxy, as Chromium and WebView2 read it), then WinHTTP's own
 *   (`netsh winhttp set proxy`), which nothing in Node or Chromium reads by itself.
 * The answer is null with no proxy; with one, the app's web view is pointed at the same (see desktop/src/main.mts).
 */
export async function useSystemProxy(chromium?: (url: string) => Promise<string>): Promise<NetProxy | null> {
  const env = process.env;
  const set = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy;
  const found = set
    ? { url: set, bypass: env.NO_PROXY ?? env.no_proxy ?? "" }
    : ((await fromChromium(chromium)) ?? (process.platform === "win32" ? await fromWindows() : null));
  if (!found) return null;
  const url = /^[a-z0-9+]+:\/\//i.test(found.url) ? found.url : `http://${found.url}`;
  if (!/^https?:/i.test(url)) {
    console.warn(`  Proxy ${url} not used: only HTTP proxies are supported, not SOCKS.`);
    return null;
  }
  const bypass = [...new Set([...LOCAL, ...bypassList(found.bypass)])].join(",");
  env.HTTP_PROXY = env.HTTP_PROXY || env.http_proxy || url;
  env.HTTPS_PROXY = env.HTTPS_PROXY || env.https_proxy || url;
  env.NO_PROXY = bypass;
  env.no_proxy = bypass;
  // Node 24.5 and later (the Electron app, the light app's Node). On Docker's Node 22: NODE_USE_ENV_PROXY in the Dockerfile.
  (http as { setGlobalProxyFromEnv?: (e: NodeJS.ProcessEnv) => unknown }).setGlobalProxyFromEnv?.(env);
  console.log(`  Going out through the proxy ${redact(url)}`);
  return { url, bypass };
}

/** Chromium's PAC-style answer ("PROXY host:port; DIRECT"): its first HTTP proxy, if any. */
async function fromChromium(resolve?: (url: string) => Promise<string>): Promise<NetProxy | null> {
  const rule = resolve ? await resolve("https://www.youtube.com").catch(() => "") : "";
  const m = /(?:^|;)\s*(PROXY|HTTPS)\s+([^;\s]+)/i.exec(rule);
  return m ? { url: `${m[1].toUpperCase() === "HTTPS" ? "https" : "http"}://${m[2]}`, bypass: "" } : null;
}

const INTERNET_SETTINGS = String.raw`Software\Microsoft\Windows\CurrentVersion\Internet Settings`;

async function fromWindows(): Promise<NetProxy | null> {
  const [user, winhttp] = await Promise.all([
    regValues(`HKCU\\${INTERNET_SETTINGS}`),
    regValues(`HKLM\\${INTERNET_SETTINGS}\\Connections`),
  ]);
  const url = /^0x0*1$/i.test(user.ProxyEnable ?? "") && user.ProxyServer ? pickServer(user.ProxyServer) : null;
  if (url) return { url, bypass: user.ProxyOverride ?? "" };
  return winhttp.WinHttpSettings ? parseWinHttp(winhttp.WinHttpSettings) : null;
}

/** A key's values, from `reg query` (the same output in every language: names, types and data aren't translated). */
async function regValues(key: string): Promise<Record<string, string>> {
  try {
    const { stdout } = await run("reg", ["query", key], { windowsHide: true, timeout: 5000 });
    const out: Record<string, string> = {};
    for (const line of stdout.split(/\r?\n/)) {
      const m = /^\s+(\S+)\s+REG_\w+\s+(.*)$/.exec(line);
      if (m) out[m[1]] = m[2].trim();
    }
    return out;
  } catch {
    return {};
  }
}

/** "host:port", or one per protocol ("http=h:p;https=h:p;socks=h:p"): the HTTPS one, else the HTTP one. */
export function pickServer(value: string): string | null {
  if (!value.includes("=")) return value.trim() || null;
  const by = Object.fromEntries(
    value.split(";").map((p) => {
      const [k, v = ""] = p.split("=");
      return [k.trim().toLowerCase(), v.trim()];
    }),
  );
  return by.https || by.http || null;
}

/**
 * WinHTTP's setting (`netsh winhttp set proxy`), REG_BINARY in hex: a 4-byte size, a counter, the flags (3 with a proxy,
 * 1 direct), then the proxy and the bypass list, each a 4-byte length (little-endian) and that many ASCII bytes.
 */
export function parseWinHttp(hex: string): NetProxy | null {
  const b = Buffer.from(hex.replace(/\s/g, ""), "hex");
  if (b.length < 16 || (b.readUInt32LE(8) & 2) === 0) return null;
  const text = (at: number): [string, number] => {
    const len = at + 4 <= b.length ? b.readUInt32LE(at) : 0;
    return [b.toString("latin1", at + 4, Math.min(b.length, at + 4 + len)), at + 4 + len];
  };
  const [server, next] = text(12);
  const [bypass] = text(next);
  const url = pickServer(server);
  return url ? { url, bypass } : null;
}

/**
 * Windows' bypass list ("<local>;*.corp;10.*") or NO_PROXY ("a,b") as NO_PROXY entries. Node matches names and their
 * subdomains ("*.corp", ".corp", "corp") and exact addresses, not "10.*" or "<local>": those are left out.
 */
export function bypassList(list: string): string[] {
  return list
    .split(/[;,\s]+/)
    .map((h) => h.trim().replace(/^\*\./, "."))
    .filter((h) => h && !h.startsWith("<") && !h.includes("*"));
}

/** The proxy's address without a password, for the log. */
function redact(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return "(set)";
  }
}
