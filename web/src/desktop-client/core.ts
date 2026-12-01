import { clientBridge } from "./bridge";

/**
 * @capacitor/core in the Windows app's client (see vite.config.ts, desktopClient): no native platform, HTTP through
 * the app's main process (CapacitorHttp: the phone's way of reaching the server and YouTube without cross-origin
 * limits), and plugins that aren't there answering nothing.
 */
export const Capacitor = {
  getPlatform: () => "electron",
  // Not a phone: no Android-only plugins, and media straight from the server (no proxy needed on http://127.0.0.1).
  isNativePlatform: () => false,
};

export interface PluginListenerHandle {
  remove(): Promise<void>;
}

const handle: PluginListenerHandle = { remove: async () => {} };

/** A plugin of the phone app: its web stand-in when it has one, otherwise one whose calls do nothing. */
export function registerPlugin<T>(_name: string, implementations?: { web?: unknown }): T {
  const web = implementations?.web;
  if (web) return (typeof web === "function" ? (web as () => T)() : web) as T;
  return new Proxy(
    {},
    {
      get: (_, key) => (key === "addListener" ? async () => handle : async () => undefined),
    },
  ) as T;
}

export const SystemBars = { setStyle: async (_: unknown) => {} };
export const SystemBarsStyle = { Light: "LIGHT", Dark: "DARK" } as const;

interface HttpOptions {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  data?: unknown;
  responseType?: string;
  connectTimeout?: number;
  readTimeout?: number;
}

export const CapacitorHttp = {
  async request(o: HttpOptions): Promise<{ status: number; headers: Record<string, string>; data: unknown; url: string }> {
    const body = o.data == null ? undefined : typeof o.data === "string" ? o.data : JSON.stringify(o.data);
    const res = await clientBridge().http({
      url: o.url,
      method: o.method ?? "GET",
      headers: o.headers ?? {},
      body,
      timeoutMs: o.readTimeout ?? o.connectTimeout,
    });
    if ("error" in res) throw new Error(String(res.error));
    const type = Object.entries(res.headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
    let data: unknown = res.body;
    if (o.responseType === "json" || (!o.responseType && /json/i.test(type))) {
      try {
        data = JSON.parse(res.body);
      } catch {
        /* not JSON after all: the text */
      }
    }
    return { status: res.status, headers: res.headers, data, url: o.url };
  },
};
