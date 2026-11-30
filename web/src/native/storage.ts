import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import type { LibraryStorage } from "../../../server/src/library";

// On the iPhone, Directory.Data is the Documents folder, the one the Files app shows (downloads and your own music,
// native/iosDownloads.ts): the library lives in Library/ instead, out of sight. A copy an earlier version left in
// Documents is read when there is none here yet, and removed once the library is saved here.
const ios = Capacitor.getPlatform() === "ios";
const home = ios ? Directory.Library : Directory.Data;
const legacy = ios ? Directory.Data : null;

async function readText(path: string, directory: Directory): Promise<string | null> {
  try {
    const { data } = await Filesystem.readFile({ path, directory, encoding: Encoding.UTF8 });
    return typeof data === "string" ? data : await data.text();
  } catch {
    return null;
  }
}

/**
 * A library in the app's private storage. Each save goes to a temp file first and then replaces the real one,
 * so a crash mid-write can't leave a half-written library; if it happens between the two steps, the temp file
 * is the newest complete copy.
 */
export function fileStorage(file: string): LibraryStorage & { remove(): Promise<void> } {
  const tmp = file.replace(/\.json$/, "") + ".tmp.json";
  const fromLegacy = async () => (legacy ? ((await readText(file, legacy)) ?? (await readText(tmp, legacy))) : null);
  return {
    read: async () => (await readText(file, home)) ?? (await readText(tmp, home)) ?? (await fromLegacy()),
    write: async (json) => {
      await Filesystem.writeFile({ path: tmp, data: json, directory: home, encoding: Encoding.UTF8 });
      await Filesystem.deleteFile({ path: file, directory: home }).catch(() => {});
      await Filesystem.rename({ from: tmp, to: file, directory: home, toDirectory: home });
      if (legacy) for (const path of [file, tmp]) await Filesystem.deleteFile({ path, directory: legacy }).catch(() => {});
    },
    remove: async () => {
      for (const directory of legacy ? [home, legacy] : [home]) {
        for (const path of [file, tmp]) await Filesystem.deleteFile({ path, directory }).catch(() => {});
      }
    },
  };
}

/** The phone's own library. */
export const nativeStorage = fileStorage("library.json");
