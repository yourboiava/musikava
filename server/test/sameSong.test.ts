import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openDb } from "../src/db.ts";
import { jsonLibrary } from "../src/library.ts";
import { sqliteLibraries } from "../src/librarySqlite.ts";
import { sameSong } from "../src/sameSong.ts";
import type { Track } from "../src/types.ts";

const song = (id: string, title = "Halo", duration = 261): Track => ({ id, title, artist: "Beyoncé", duration, thumb: "", art: "", kind: "song" });

test("the same song on another release is the same; a remix or another length isn't", () => {
  assert.ok(sameSong(song("aaaaaaaaaaa"), song("bbbbbbbbbbb", "Halo (Remastered)", 263)));
  assert.ok(!sameSong(song("aaaaaaaaaaa"), song("bbbbbbbbbbb", "Halo (Remix)", 330)));
  assert.ok(!sameSong(song("aaaaaaaaaaa"), song("bbbbbbbbbbb", "Single Ladies")));
});

for (const [name, open] of [
  ["JSON", async () => { let json: string | null = null; return jsonLibrary({ read: async () => json, write: async (j) => void (json = j) }); }],
  ["SQLite", async () => { const dir = mkdtempSync(path.join(tmpdir(), "musikava-fav-")); after.push(() => rmSync(dir, { recursive: true, force: true })); return sqliteLibraries(await openDb(path.join(dir, "musikava.db"))).forUser(1); }],
] as const) {
  test(`${name}: a heart on the album's release of a song saved from the single keeps one entry`, async () => {
    const lib = await open();
    await lib.addFavorite(song("aaaaaaaaaaa"));
    const favs = await lib.addFavorite(song("bbbbbbbbbbb", "Halo", 262));
    assert.deepEqual(favs.map((t) => t.id), ["bbbbbbbbbbb"]);
    const many = await lib.addFavorites([song("aaaaaaaaaaa"), song("ccccccccccc", "Single Ladies"), song("ddddddddddd", "Single Ladies")]);
    assert.deepEqual(many.map((t) => t.id).sort(), ["bbbbbbbbbbb", "ccccccccccc"]);
  });
}
const after: (() => void)[] = [];
// Windows: the database still open at exit can't be removed; the temporary folder stays then.
process.on("exit", () => after.forEach((f) => { try { f(); } catch { /* left to the system's cleanup */ } }));
