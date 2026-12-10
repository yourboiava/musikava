import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { oneAtATime, writeAtomic } from "../src/atomicWrite.ts";

test("20 writes at once to the same file all succeed and leave no temp files", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "atomic-"));
  try {
    const file = path.join(dir, "1.json");
    await Promise.all(Array.from({ length: 20 }, (_, i) => writeAtomic(file, JSON.stringify({ i }))));
    assert.equal(typeof JSON.parse(await readFile(file, "utf8")).i, "number");
    assert.deepEqual(await readdir(dir), ["1.json"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("read-change-write one at a time keeps every change", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "atomic-"));
  try {
    const file = path.join(dir, "s.json");
    await writeAtomic(file, "{}");
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        oneAtATime(file, async () => {
          const cur = JSON.parse(await readFile(file, "utf8"));
          await writeAtomic(file, JSON.stringify({ ...cur, [`k${i}`]: i }));
        }),
      ),
    );
    assert.equal(Object.keys(JSON.parse(await readFile(file, "utf8"))).length, 20);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a failed call does not stop the next one", async () => {
  await assert.rejects(oneAtATime("k", async () => { throw new Error("x"); }));
  assert.equal(await oneAtATime("k", async () => 1), 1);
});
