import assert from "node:assert/strict";
import { test } from "node:test";
import { sanitizePlayable, sanitizeTrack } from "../src/library.ts";

const base = { id: "jfKfPfyJRdk", title: "lofi hip hop radio", artist: "Lofi Girl", thumb: "", art: "" };

test("a live stream travels between devices as live, with no length", () => {
  const track = sanitizePlayable({ ...base, kind: "live", duration: 86_400 });
  assert.equal(track.kind, "live");
  assert.equal(track.duration, 0);
});

test("a podcast episode travels as an episode, its length kept", () => {
  const track = sanitizePlayable({ ...base, kind: "episode", duration: 5220 });
  assert.equal(track.kind, "episode");
  assert.equal(track.duration, 5220);
});

test("songs and videos travel as before; the library still saves only those", () => {
  assert.equal(sanitizePlayable({ ...base, kind: "video", duration: 200 }).kind, "video");
  assert.equal(sanitizePlayable({ ...base, kind: "other", duration: 200 }).kind, "song");
  assert.equal(sanitizeTrack({ ...base, kind: "live" }).kind, "song");
});
