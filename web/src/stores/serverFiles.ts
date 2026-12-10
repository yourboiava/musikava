import { create } from "zustand";
import { api, type FileEdits, type ServerFile } from "../lib/api";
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

interface ServerFilesState {
  /** null: off here (or not asked yet). */
  files: ServerFile[] | null;
  refresh(): Promise<void>;
  upload(name: string, body: Blob): Promise<ServerFile>;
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
    async refresh() {
      if (!api.files) return;
      const list = await api.files.list().catch(() => get().files);
      set({ files: list });
    },
    async upload(name, body) {
      const f = await files().upload(name, body);
      put(f);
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

/** The files as Offline's entries, so their artists and albums show next to the downloaded ones. */
export function serverEntries(list: ServerFile[] | null): Record<string, DownloadEntry> {
  const out: Record<string, DownloadEntry> = {};
  for (const f of list ?? []) {
    const track = serverTrack(f);
    const album = f.album ? { title: f.album, artist: f.albumArtist || f.artist, n: f.n, year: f.year } : undefined;
    out[track.id] = { track, path: "", uri: "", bytes: f.size, mime: "", at: f.addedAt, album };
  }
  return out;
}
