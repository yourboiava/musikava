import assert from "node:assert/strict";
import { test } from "node:test";
import { dubbed } from "../src/directAudio.ts";

test("dubbed and described audio tracks rank after the original", () => {
  const tracks = [
    { id: "auto", is_auto_dubbed: true },
    { id: "dub", is_dubbed: true },
    { id: "orig" },
    { id: "desc", is_descriptive: true },
  ];
  assert.equal([...tracks].sort((a, b) => dubbed(a) - dubbed(b))[0].id, "orig");
});
