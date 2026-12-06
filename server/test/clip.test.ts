import assert from "node:assert/strict";
import { test } from "node:test";
import { pickClip } from "../src/search.ts";
import type { Track } from "../src/types.ts";

const clip = (id: string, title: string, artist: string, duration = 200): Track => ({ id, title, artist, duration, thumb: "", art: "", kind: "video" });

test("takes the artist's own clip first", () => {
  const found = pickClip([clip("aaaaaaaaaaa", "Song (Official Video)", "Some Label"), clip("bbbbbbbbbbb", "Song", "Artist")], "Song", "Artist", 200);
  assert.equal(found?.id, "bbbbbbbbbbb");
});

test("takes a label's upload when it names the artist and says official video", () => {
  const found = pickClip([clip("aaaaaaaaaaa", "Artist - Song (Official Video)", "Island Records")], "Song", "Artist", 200);
  assert.equal(found?.id, "aaaaaaaaaaa");
});

test("leaves out fan uploads, and covers even when they say official", () => {
  assert.equal(pickClip([clip("aaaaaaaaaaa", "Artist - Song", "fan channel")], "Song", "Artist", 200), null);
  assert.equal(pickClip([clip("aaaaaaaaaaa", "Artist - Song cover (Official Video)", "Someone")], "Song", "Artist", 200), null);
});
