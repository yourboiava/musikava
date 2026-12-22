import { transaction, type Db } from "./db.js";

const DAY = 24 * 3600_000;
/** The longest any answer in lastfm_cache is used for (lastfm.ts): older rows are never read again. */
const CACHE_MAX_AGE = 30 * DAY;

/**
 * Drops what nobody can reach any more: tracks no list or play names (left by radios replaced or deleted) and expired
 * genre answers. Favorites, playlists, history and plays are never touched. SQLite reuses the freed space, so the file
 * stops growing rather than shrinking.
 */
export function tidyDb(db: Db, now = Date.now()): { tracks: number; cache: number } {
  // Off for this delete only: each track removed would have every list scanned for it (no index starts with track_id).
  // The query itself leaves the tracks in use, and node:sqlite is synchronous: no other write comes in between.
  db.exec("PRAGMA foreign_keys = OFF");
  try {
    return transaction(db, () => ({
      tracks: Number(
        db
          .prepare(
            `DELETE FROM tracks WHERE id NOT IN (
               SELECT track_id FROM favorites UNION SELECT track_id FROM history
               UNION SELECT track_id FROM playlist_tracks UNION SELECT track_id FROM plays)`,
          )
          .run().changes,
      ),
      cache: Number(db.prepare("DELETE FROM lastfm_cache WHERE at < ?").run(now - CACHE_MAX_AGE).changes),
    }));
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
}

/** Tidies a few minutes after starting (after the day's backup, see backups.ts), then once a day. */
export function keepTidy(db: Db | null): () => void {
  if (!db) return () => {};
  const run = () => {
    try {
      const gone = tidyDb(db);
      if (gone.tracks || gone.cache) console.log(`  Library tidied: ${gone.tracks} unused tracks, ${gone.cache} expired genre answers removed`);
    } catch (e) {
      console.warn(`  Library tidying failed: ${(e as Error).message}`);
    }
  };
  const first = setTimeout(run, 5 * 60_000);
  const daily = setInterval(run, DAY);
  first.unref();
  daily.unref();
  return () => {
    clearTimeout(first);
    clearInterval(daily);
  };
}
