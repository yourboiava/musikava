import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAYER_CLIENTS, withYoutubeArg } from "../src/ytdlp.ts";

const both = (extra: string[]) => [PLAYER_CLIENTS, "formats=dashy"].reduce(withYoutubeArg, extra);

test("the clients and the download's formats go in one set of youtube arguments", () => {
  assert.deepEqual(both([]), ["--extractor-args", `youtube:${PLAYER_CLIENTS};formats=dashy`]);
});

test("joined to the admin's youtube arguments, without replacing them", () => {
  assert.deepEqual(both(["--extractor-args", "youtube:pot_trace=true"]), ["--extractor-args", `youtube:pot_trace=true;${PLAYER_CLIENTS};formats=dashy`]);
});

test("the admin's own clients stay as they set them", () => {
  assert.deepEqual(both(["--extractor-args=youtube:player_client=web"]), ["--extractor-args=youtube:player_client=web;formats=dashy"]);
});
