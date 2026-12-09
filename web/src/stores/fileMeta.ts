import { create } from "zustand";
import type { DeviceFile } from "../lib/apiTypes";
import { hasTags, readTags, type FileTags } from "../lib/tags";

/**
 * Title, artist, album, year and number of the person's own files (Offline > Your files), by the file's path in the
 * music folder: what the file's tags say (read once, again when the file changes), and what the person wrote
 * instead (Edit info). The edits follow the account to every device with the same folder layout (lib/accountSettings);
 * the files themselves aren't touched.
 */

const TAGS_KEY = "musikava:file-tags";
const EDITS_KEY = "musikava:file-edits";
/** Files read between two updates of the page. */
const BATCH = 25;

interface ReadTags extends FileTags {
  /** The file as it was when read: its size and time. */
  sig: string;
}

interface FileMetaState {
  tags: Record<string, ReadTags>;
  edits: Record<string, FileTags>;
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

export const useFileMeta = create<FileMetaState>(() => ({ tags: load(TAGS_KEY), edits: load(EDITS_KEY) }));

// Kept on the device as they change (the edits also coming from the account).
useFileMeta.subscribe((now, before) => {
  if (now.edits !== before.edits) keep(EDITS_KEY, now.edits);
});

const sigOf = (f: DeviceFile) => `${f.size}:${f.modified}`;

/** What a file is: the person's edit, else its tags. */
export function metaOf(path: string, s: FileMetaState = useFileMeta.getState()): FileTags {
  const m = s.edits[path] ?? s.tags[path];
  if (!m) return {};
  const { title, artist, album, albumArtist, year, n } = m;
  return { title, artist, album, albumArtist, year, n };
}

/** The person's own words for a file; null: back to its tags. */
export function setFileEdit(path: string, meta: FileTags | null) {
  const edits = { ...useFileMeta.getState().edits };
  if (meta && hasTags(meta)) edits[path] = meta;
  else delete edits[path];
  useFileMeta.setState({ edits });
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
