import assert from "node:assert/strict";
import { test } from "node:test";
import { balanced, yourArtistsMix } from "../src/yourArtists.js";

const tr = (a: number, j: number) => ({ id: `${a}-${j}`, title: `Song ${j}${j % 5 === 0 ? " (Official Video)" : ""}`, artist: `A${a}`, duration: 1, thumb: "" });
const artists = Array.from({ length: 50 }, (_, a) => ({ id: `UC${a}` }));
const page = async (id: string) => ({ tracks: Array.from({ length: 20 }, (_, j) => tr(Number(id.slice(2)), j)) });
const store = new Map<string, unknown>();
const shelf = { get: async (w: string, d: string) => (store.get(w + d) as never) ?? null, set: async (w: string, d: string, m: unknown) => void store.set(w + d, m) };
const plays = [{ track: tr(3, 1), count: 5 }, { track: { ...tr(4, 2), id: "other" }, count: 3 }];
test("discover your artists: thirty artists two songs each, nothing heard, the same all day", async () => {
  const a = await yourArtistsMix("u1", { plays, artists }, page, shelf);
  assert.equal(a.length, 60);
  const per = new Map<string, number>(); a.forEach((t) => per.set(t.artist, (per.get(t.artist) ?? 0) + 1));
  assert.equal(per.size, 30); assert.ok([...per.values()].every((n) => n === 2));
  assert.ok(!a.some((t) => t.id === "3-1" || t.id === "4-2"), "heard songs out, also under another video");
  assert.equal(new Set(a.map((t) => t.id)).size, 60);
  // Same on another device (from the shelf) even with other plays now.
  const b = await yourArtistsMix("u1", { plays: [], artists: artists.slice(0, 2) }, page, shelf);
  assert.deepEqual(b, a);
  // Few artists: all their songs, in turn.
  const c = await yourArtistsMix("u2", { plays: [], artists: artists.slice(0, 3) }, page, shelf);
  assert.equal(c.length, 60);
  assert.deepEqual(balanced([[1, 2], [3]], "s").length, 3);
});
