/**
 * Electron's ipcRenderer and contextBridge for the page, over the light app's Tauri shell: desktop/src/preload.ts is
 * bundled with "electron" pointing here and runs in every window as its start-up script. What the preload asks
 * synchronously (sendSync) was worked out when the window opened (window.__MUSIKAVA_SYNC__); events from the main
 * process arrive through window.__musikavaEmit, which the shell calls.
 */

type Listener = (event: unknown, ...args: unknown[]) => void;

interface TauriWindow {
  __TAURI_INTERNALS__?: { invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown> };
  __MUSIKAVA_SYNC__?: Record<string, unknown>;
  __MUSIKAVA_MEDIA__?: string;
  __musikavaEmit?: (channel: string, args: unknown[]) => void;
}
const w = window as unknown as TauriWindow & Record<string, unknown>;

function encode(v: unknown): unknown {
  if (v instanceof Uint8Array) {
    let s = "";
    for (let i = 0; i < v.length; i += 0x8000) s += String.fromCharCode(...v.subarray(i, i + 0x8000));
    return { __b64: btoa(s) };
  }
  if (Array.isArray(v)) return v.map(encode);
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)]));
  }
  return v;
}

function decode(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decode);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.__b64 === "string" && Object.keys(o).length === 1) return Uint8Array.from(atob(o.__b64), (c) => c.charCodeAt(0));
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, decode(x)]));
  }
  return v;
}

const invoke = (cmd: string, args: Record<string, unknown>) => {
  const t = w.__TAURI_INTERNALS__;
  if (!t) return Promise.reject(new Error("Not in the Musikava app."));
  return t.invoke(cmd, args);
};

const sync: Record<string, unknown> = (decode(w.__MUSIKAVA_SYNC__ ?? {}) as Record<string, unknown>) ?? {};
const listeners = new Map<string, Set<Listener>>();
w.__musikavaEmit = (channel, args) => {
  for (const fn of listeners.get(channel) ?? []) fn({}, ...((decode(args) as unknown[]) ?? []));
};

export const ipcRenderer = {
  send(channel: string, ...args: unknown[]) {
    // A value the page also reads synchronously stays current (files' settings: written here, read back later).
    if (channel in sync && args.length) sync[channel] = args[0];
    void invoke("ipc_send", { channel, args: encode(args) }).catch(() => {});
  },
  sendSync: (channel: string) => sync[channel],
  async invoke(channel: string, ...args: unknown[]) {
    return decode(await invoke("ipc_invoke", { channel, args: encode(args) }));
  },
  on(channel: string, fn: Listener) {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel)!.add(fn);
  },
  removeListener(channel: string, fn: Listener) {
    listeners.get(channel)?.delete(fn);
  },
};

export const contextBridge = {
  exposeInMainWorld(name: string, api: Record<string, unknown>) {
    w[name] = { ...api, lite: true, mediaBase: w.__MUSIKAVA_MEDIA__ || undefined };
  },
};

export type IpcRendererEvent = unknown;
