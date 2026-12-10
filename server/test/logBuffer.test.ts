import { test } from "node:test";
import assert from "node:assert/strict";
import { keepLog, recentLogs } from "../src/logBuffer.js";

test("log lines older than 24 hours are dropped", () => {
  const now = Date.UTC(2026, 11, 11);
  keepLog('{"msg":"old"}\n', now - 25 * 60 * 60_000);
  keepLog('{"msg":"new"}\n', now - 60_000);
  assert.deepEqual(recentLogs(now), ['{"msg":"new"}']);
});
