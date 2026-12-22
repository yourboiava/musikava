import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb, type Db } from "../src/db.ts";
import { tidyDb } from "../src/tidy.ts";

const DAY = 24 * 3600_000;
const column = (db: Db, sql: string) => db.prepare(sql).all().map((r) => Object.values(r)[0]);

test("only tracks nothing names and expired genre answers go", async () => {
  const db = await openDb(":memory:");
  const now = Date.now();
  for (const id of ["fav", "hist", "listed", "played", "orphan"]) db.prepare("INSERT INTO tracks (id, title, artist) VALUES (?, 't', 'a')").run(id);
  db.exec(`
    INSERT INTO favorites VALUES (1, 'fav', 0);
    INSERT INTO history VALUES (1, 'hist', 0);
    INSERT INTO playlists (user_id, id, name, created_at, updated_at, pos) VALUES (1, 'p', 'P', 0, 0, 0);
    INSERT INTO playlist_tracks VALUES (1, 'p', 'listed', 0);
    INSERT INTO plays (user_id, track_id, played_at) VALUES (1, 'played', 0);
  `);
  const answer = db.prepare("INSERT INTO lastfm_cache VALUES (?, '[]', ?)");
  answer.run("old", now - 31 * DAY);
  answer.run("fresh", now - 29 * DAY);

  assert.deepEqual(tidyDb(db, now), { tracks: 1, cache: 1 });

  assert.deepEqual(column(db, "SELECT id FROM tracks ORDER BY id"), ["fav", "hist", "listed", "played"]);
  assert.deepEqual(column(db, "SELECT key FROM lastfm_cache"), ["fresh"]);
  assert.deepEqual(column(db, "PRAGMA foreign_key_check"), []);
  assert.deepEqual(column(db, "PRAGMA foreign_keys"), [1]);
  db.close();
});
