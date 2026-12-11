import { create } from "zustand";
import type { DeviceFile } from "../lib/apiTypes";
import { hasTags, readTags, type FileTags } from "../lib/tags";

/**
 * Title, artist, album, year and number of the person's own files (Offline > Your files), by the file's path in the
 * music folder: what the file's tags say (read once, again when the file changes), and what the person wrote
 * instead (Edit info), and the covers picked for their albums. Edits and covers follow the account to every device
 * with the same folder layout (lib/accountSettings); the files themselves aren't touched.
 */

const TAGS_KEY = "musikava:file-tags";
const EDITS_KEY = "musikava:file-edits";
const COVERS_KEY = "musikava:file-covers";
const HIDDEN_KEY = "musikava:file-hidden";
/** A cover's side in pixels, and how many are kept: small enough to follow the account (server/src/app.ts). */
export const COVER_PX = 320;
export const COVERS_MAX = 60;
const COVER_CHARS = 58_000;
/** Files read between two updates of the page. */
const BATCH = 25;

interface ReadTags extends FileTags {
  /** The file as it was when read: its size and time. */
  sig: string;
}

export interface FileMetaState {
  tags: Record<string, ReadTags>;
  edits: Record<string, FileTags>;
  /** Covers picked for albums of your own files, by album (albumKey), as JPEG data URLs. */
  covers: Record<string, string>;
  /** Files taken out of Musikava without deleting them (Offline > Disabled), by path: when. */
  hidden: Record<string, number>;
}

function load<T>(key: string): Record<string, T> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function keep(key: string, v: object) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage full: read again next time */
  }
}

export const useFileMeta = create<FileMetaState>(() => ({ tags: load(TAGS_KEY), edits: load(EDITS_KEY), covers: load(COVERS_KEY), hidden: load(HIDDEN_KEY) }));

// Kept on the device as they change (the edits and covers also coming from the account).
useFileMeta.subscribe((now, before) => {
  if (now.edits !== before.edits) keep(EDITS_KEY, now.edits);
  if (now.covers !== before.covers) keep(COVERS_KEY, now.covers);
  if (now.hidden !== before.hidden) keep(HIDDEN_KEY, now.hidden);
});

/** Takes a file out of Musikava (it stays on the device), or puts it back. */
export function setHidden(path: string, on: boolean) {
  const hidden = { ...useFileMeta.getState().hidden };
  if (on) hidden[path] = Date.now();
  else delete hidden[path];
  useFileMeta.setState({ hidden });
}

/** An album of your own files: its artist (the album artist, else the artist) and its title. */
export const albumKey = (artist: string, title: string) => `${artist}|${title}`;

const sigOf = (f: DeviceFile) => `${f.size}:${f.modified}`;

/** What a file is: the person's edit, else its tags. */
export function metaOf(path: string, s: FileMetaState = useFileMeta.getState()): FileTags {
  const m = s.edits[path] ?? s.tags[path];
  if (!m) return {};
  const { title, artist, album, albumArtist, year, n } = m;
  return { title, artist, album, albumArtist, year, n };
}

/** The person's own words for some files, by path, in one change; null: back to the file's tags. */
export function setFileEdits(patch: Record<string, FileTags | null>) {
  const edits = { ...useFileMeta.getState().edits };
  for (const [path, meta] of Object.entries(patch)) {
    if (meta && hasTags(meta)) edits[path] = meta;
    else delete edits[path];
  }
  useFileMeta.setState({ edits });
}

export const setFileEdit = (path: string, meta: FileTags | null) => setFileEdits({ [path]: meta });

/**
 * An album of your own files edited (Offline > the album > Edit): its name on every one of its files, its cover. One
 * change for both, so the account gets them in one request. `from`: the album's key now. Returns its key after.
 */
export function editAlbum(o: { paths: string[]; from: string; artist: string; name: string; cover: string | null }): string {
  const s = useFileMeta.getState();
  const key = albumKey(o.artist, o.name);
  const edits = { ...s.edits };
  if (key !== o.from) for (const p of o.paths) edits[p] = { ...metaOf(p, s), album: o.name };
  useFileMeta.setState({ edits, covers: withCover(s.covers, key, o.cover, o.from) });
  return key;
}

/** The covers with an album's set (or taken off, null); `from`: its key before a rename. */
function withCover(all: Record<string, string>, key: string, cover: string | null, from = key): Record<string, string> {
  const covers = { ...all };
  delete covers[from];
  delete covers[key];
  if (cover) covers[key] = cover;
  // The oldest go past the limit (insertion order: the last set is the last key).
  const keys = Object.keys(covers);
  for (const k of keys.slice(0, Math.max(0, keys.length - COVERS_MAX))) delete covers[k];
  return covers;
}

/** An album of your own files given a cover (Edit info of one of its files), or none. */
export const setAlbumCover = (key: string, cover: string | null) => useFileMeta.setState((s) => ({ covers: withCover(s.covers, key, cover) }));

/** A picture picked by the person, as a square JPEG of COVER_PX (cropped to its middle). */
export async function coverFrom(file: Blob): Promise<string> {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = COVER_PX;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, COVER_PX, COVER_PX);
  img.close();
  // Within what the server keeps (COVER_CHARS): a busy picture gets a lower quality.
  let url = "";
  for (const q of [0.82, 0.7, 0.55, 0.4]) {
    url = canvas.toDataURL("image/jpeg", q);
    if (url.length <= COVER_CHARS) break;
  }
  return url;
}

let reading = false;

/**
 * Reads the tags of the files not read yet (or changed since), one at a time, in the background. `url`: where the
 * file is fetched from (the player's address for it). Files gone from the folder are forgotten.
 */
export async function readMissing(files: DeviceFile[], url: (f: DeviceFile) => string) {
  if (reading || !files.length) return;
  reading = true;
  try {
    const before = useFileMeta.getState().tags;
    const here = new Set(files.map((f) => f.path));
    let tags: Record<string, ReadTags> = Object.fromEntries(Object.entries(before).filter(([path]) => here.has(path)));
    const todo = files.filter((f) => tags[f.path]?.sig !== sigOf(f));
    let n = 0;
    for (const f of todo) {
      const read = await readTags(url(f), f.size);
      // Not readable now (the folder gone, a fetch refused): tried again at the next listing.
      if (read) tags = { ...tags, [f.path]: { ...read, sig: sigOf(f) } };
      if (++n % BATCH === 0) useFileMeta.setState({ tags });
    }
    if (todo.length || Object.keys(tags).length !== Object.keys(before).length) {
      useFileMeta.setState({ tags });
      keep(TAGS_KEY, tags);
    }
  } finally {
    reading = false;
  }
}
