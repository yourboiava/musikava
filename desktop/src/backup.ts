import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const BACKUPS_KEPT = 5;

/**
 * First launch of a new version: keep a dated copy of the library from before the update,
 * so nothing the user saved can be lost to one. Returns the backup's path, if one was made.
 * Never throws: a failed backup must not keep the app from opening (it retries on the next launch).
 *
 * The library is musikava.db (with its -wal file, when the app last stopped without folding it in: copied with it,
 * so the copy opens with everything) or, before the move to SQLite, library.json. Both when both are there (the
 * update that moves library.json into musikava.db). Restoring: Musikava closed, the copy back as data/musikava.db (its
 * -wal as data/musikava.db-wal), or as data/library.json.
 */
export function backupLibraryOnUpdate(userData: string, version: string, now = new Date()): string | null {
  const versionFile = path.join(userData, "version.json");
  let previous: string | undefined;
  try {
    previous = (JSON.parse(readFileSync(versionFile, "utf8")) as { version?: string }).version;
  } catch {
    // first launch, or a version from before this file existed
  }
  if (previous === version) return null;

  try {
    let made: string | null = null;
    const data = path.join(userData, "data");
    const dir = path.join(userData, "backups");
    // Sortable by name: library-2026-10-15_14-05-00-before-1.2.0.db
    const stamp = now.toISOString().slice(0, 19).replace("T", "_").replaceAll(":", "-");
    const base = path.join(dir, `library-${stamp}-before-${version}`);
    const copy = (from: string, to: string) => {
      mkdirSync(dir, { recursive: true });
      copyFileSync(from, to);
      return to;
    };
    // musike.db: the library before 1.0, not yet renamed by the server (it does that when it starts, after this copy).
    const db = [path.join(data, "musikava.db"), path.join(data, "musike.db")].find((f) => existsSync(f));
    if (db) {
      made = copy(db, `${base}.db`);
      if (existsSync(`${db}-wal`)) copy(`${db}-wal`, `${base}.db-wal`);
    }
    const json = path.join(data, "library.json");
    if (existsSync(json)) {
      const copied = copy(json, `${base}.json`);
      made ??= copied;
    }
    if (made) {
      // The newest BACKUPS_KEPT copies, each with its -wal if it has one.
      const stamps = [...new Set(readdirSync(dir).flatMap((f) => /^(library-\d{4}-\d\d-\d\d_[^.]+)\./.exec(f)?.[1] ?? []))].sort().reverse();
      const old = new Set(stamps.slice(BACKUPS_KEPT));
      for (const f of readdirSync(dir)) {
        const s = /^(library-\d{4}-\d\d-\d\d_[^.]+)\./.exec(f)?.[1];
        if (s && old.has(s)) rmSync(path.join(dir, f), { force: true });
      }
    }
    writeFileSync(versionFile, JSON.stringify({ version }));
    return made;
  } catch (err) {
    console.error("Library backup failed:", err);
    return null;
  }
}
