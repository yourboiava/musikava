import assert from "node:assert/strict";
import { test } from "node:test";
import { cached } from "../src/browse.ts";

const later = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("a stale value is given at once while a fresh one loads behind it", async () => {
  let n = 0;
  const get = cached(
    20,
    async () => {
      await later(10);
      return ++n;
    },
    1000,
  );
  assert.equal(await get("k"), 1);
  assert.equal(await get("k"), 1, "fresh: from the memo");
  await later(30);
  assert.equal(await get("k"), 1, "stale: the old value, at once");
  assert.equal(await get("k"), 1, "one refresh at a time");
  await later(20);
  assert.equal(n, 2);
  assert.equal(await get("k"), 2, "then the new one");
});

test("a failed refresh keeps the stale value; a failed first load is tried again", async () => {
  let fail = false;
  let n = 0;
  const get = cached(
    20,
    async () => {
      if (fail) throw new Error("down");
      return ++n;
    },
    1000,
  );
  assert.equal(await get("k"), 1);
  await later(30);
  fail = true;
  assert.equal(await get("k"), 1);
  await later(5);
  assert.equal(await get("k"), 1, "still the stale one");
  await assert.rejects(get("other"));
  fail = false;
  assert.equal(await get("other"), 2, "not kept as a failure");
});

test("past the stale time, the value is loaded again and waited for", async () => {
  let n = 0;
  const get = cached(10, async () => ++n, 10);
  await get("k");
  await later(30);
  assert.equal(await get("k"), 2);
});
