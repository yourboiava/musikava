import assert from "node:assert/strict";
import { test } from "node:test";
import { contentRange, firstPiece } from "../src/stream.ts";

const MB10 = 10 * 1024 * 1024;

test("a client's range is asked of YouTube 10 MB at a time", () => {
  assert.deepEqual(firstPiece(undefined), { start: 0, header: `bytes=0-${MB10 - 1}` });
  assert.deepEqual(firstPiece("bytes=0-"), { start: 0, end: undefined, header: `bytes=0-${MB10 - 1}` });
  assert.deepEqual(firstPiece("bytes=5000-"), { start: 5000, end: undefined, header: `bytes=5000-${5000 + MB10 - 1}` });
  // A small range stays as it is.
  assert.deepEqual(firstPiece("bytes=0-1"), { start: 0, end: 1, header: "bytes=0-1" });
  // Ranges it can't split go through untouched.
  assert.equal(firstPiece("bytes=-500"), null);
  assert.equal(firstPiece("bytes=0-1,5-9"), null);
});

test("YouTube's content-range is read as numbers", () => {
  assert.deepEqual(contentRange("bytes 0-10485759/65000000"), { from: 0, to: 10485759, total: 65000000 });
  assert.equal(contentRange("bytes */65000000"), null);
  assert.equal(contentRange(null), null);
});
