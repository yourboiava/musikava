import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { dbFile } from "../src/db.ts";

test("a data folder from before 1.0: musike.db and its -wal become musikava.db", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "musikava-legacy-"));
  writeFileSync(path.join(dir, "musike.db"), "db");
  writeFileSync(path.join(dir, "musike.db-wal"), "wal");
  assert.equal(dbFile(dir), path.join(dir, "musikava.db"));
  assert.equal(readFileSync(path.join(dir, "musikava.db"), "utf8"), "db");
  assert.equal(readFileSync(path.join(dir, "musikava.db-wal"), "utf8"), "wal");
  assert.equal(existsSync(path.join(dir, "musike.db")), false);
});

test("musikava.db already there: an old musike.db is left alone", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "musikava-legacy-"));
  writeFileSync(path.join(dir, "musikava.db"), "new");
  writeFileSync(path.join(dir, "musike.db"), "old");
  dbFile(dir);
  assert.equal(readFileSync(path.join(dir, "musikava.db"), "utf8"), "new");
  assert.equal(readFileSync(path.join(dir, "musike.db"), "utf8"), "old");
});
