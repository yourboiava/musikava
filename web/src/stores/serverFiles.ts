import { create } from "zustand";
import { api, type FileEdits, type ServerFile, type UploadSource } from "../lib/api";
import type { Track } from "../lib/types";
import type { DownloadEntry } from "./downloads";

/**
 * The music files on the server (server/src/serverFiles.ts), the same for every account: the ones uploaded or put
 * there by hand play as "srv:<id>", the YouTube tracks the server saved under their own id (favourites and plays stay
 * theirs). Off (no list) on a server without them, and on a phone or computer on its own.
 */

export const SERVER_FILE = "srv:";
export const isServerFile = (id: string) => id.startsWith(SERVER_FILE);

/** A file as a track the player takes. */
export function serverTrack(f: ServerFile): Track {
  const art = f.cover && api.files ? api.files.coverUrl(f.id) : (f.thumb ?? "");
  return {
    id: f.videoId ?? f.id,
    title: f.title,
    artist: f.artist,
    album: f.album,
    duration: f.duration,
    thumb: art,
    art,
    kind: "song",
  };
}

// Files of your own on this device sent to the server: their copy there, so they can play on another device.
const COPIES_KEY = "musikava:server-copies";

function storedCopies(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(COPIES_KEY) ?? "{}") as unknown;
    if (!v || typeof v !== "object") return {};
    return Object.fromEntries(Object.entries(v).filter(([k, x]) => k.startsWith("local:") && typeof x === "string" && x.startsWith(SERVER_FILE)));
  } catch {
    return {};
  }
}

interface ServerFilesState {
  /** null: off here (or not asked yet). */
  files: ServerFile[] | null;
  /** A file of your own ("local:...") by the id of its copy on the server, for the ones sent from this device. */
  copies: Record<string, string>;
  refresh(): Promise<void>;
  /** `from`: the file of your own it is, so it can play elsewhere as its copy. */
  upload(name: string, source: UploadSource, from?: string, progress?: (done: number) => void): Promise<ServerFile>;
  save(track: Track): Promise<ServerFile>;
  edit(id: string, edits: FileEdits): Promise<void>;
  setCover(id: string, image: string | null): Promise<void>;
  remove(id: string): Promise<void>;
}

const files = () => {
  if (!api.files) throw new Error("No files on this server.");
  return api.files;
};

export const useServerFiles = create<ServerFilesState>((set, get) => {
  // One file changed: in place, the rest as it was.
  const put = (f: ServerFile) => set((s) => ({ files: s.files ? [...s.files.filter((x) => x.id !== f.id), f] : [f] }));
  return {
    files: null,
    copies: storedCopies(),
    async refresh() {
      if (!api.files) return;
      const list = await api.files.list().catch(() => get().files);
      set({ files: list });
    },
    async upload(name, source, from, progress) {
      const f = await files().upload(name, source, progress);
      put(f);
      if (from) {
        const copies = { ...get().copies, [from]: f.id };
        set({ copies });
        try {
          localStorage.setItem(COPIES_KEY, JSON.stringify(copies));
        } catch {
          /* storage full or off: known for this session */
        }
      }
      return f;
    },
    async save(track) {
      const f = await files().save(track);
      put(f);
      return f;
    },
    async edit(id, edits) {
      put(await files().edit(id, edits));
    },
    async setCover(id, image) {
      put(await files().setCover(id, image));
    },
    async remove(id) {
      await files().remove(id);
      set((s) => ({ files: s.files?.filter((x) => x.id !== id) ?? null }));
    },
  };
});

/** The file a track is, if it's on the server: its own id, or a saved YouTube track's. */
export const serverFileOf = (id: string, list = useServerFiles.getState().files) =>
  list?.find((f) => f.id === id || f.videoId === id) ?? null;

/**
 * A file of your own's copy on the server: the one sent from this device, else one of yours there with the same title
 * and artist (sent before copies were remembered). Null when it isn't on the server.
 */
export function serverCopyOf(track: Track, s: Pick<ServerFilesState, "files" | "copies"> = useServerFiles.getState()): ServerFile | null {
  if (!s.files) return null;
  const sent = s.copies[track.id];
  return (
    (sent && s.files.find((f) => f.id === sent)) ||
    s.files.find((f) => f.mine && f.kind === "own" && f.title === track.title && f.artist === track.artist) ||
    null
  );
}

/**
 * A track as it can travel to another device to play there: a file of your own only as its copy on the server (the
 * file itself is on this device alone), null without one. Anything else as it is.
 */
export function portable(track: Track): Track | null {
  if (!track.id.startsWith("local:")) return track;
  const copy = serverCopyOf(track);
  return copy ? { ...track, id: copy.id } : null;
}

/** A list that travels to another device, and where in it `start` lands once the files that can't go are out. */
export function portableList(tracks: Track[], start: number): { tracks: Track[]; start: number } {
  const out: Track[] = [];
  let at = -1;
  tracks.forEach((t, i) => {
    const p = portable(t);
    if (!p) return;
    if (i >= start && at < 0) at = out.length;
    out.push(p);
  });
  return { tracks: out, start: Math.max(0, at) };
}

/** The files as Offline's entries, so their artists and albums show next to the downloaded ones. */
export function serverEntries(list: ServerFile[] | null, own: Track[] = []): Record<string, DownloadEntry> {
  // A file of your own here and its copy on the server are one track: the one on this device is listed.
  const copies = new Set(own.map((x) => serverCopyOf(x)?.id));
  const out: Record<string, DownloadEntry> = {};
  for (const f of list ?? []) {
    if (copies.has(f.id)) continue;
    const track = serverTrack(f);
    const album = f.album ? { title: f.album, artist: f.albumArtist || f.artist, n: f.n, year: f.year } : undefined;
    out[track.id] = { track, path: "", uri: "", bytes: f.size, mime: "", at: f.addedAt, album };
  }
  return out;
}
