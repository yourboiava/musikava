// Search's "Top result" (web/src/lib/topResult.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickTopResult } from "../../web/src/lib/topResult.js";

const song = (title: string, artist: string) => ({ id: title, title, artist, duration: 0, thumb: "", art: "" });
const artist = (name: string) => ({ id: name, name, info: "", thumb: "", art: "" });
const album = (title: string, by: string) => ({ id: title, title, artist: by, year: "", thumb: "", art: "" });
const playlist = (title: string) => ({ id: title, title, info: "", thumb: "", art: "" });

const lists = {
  songs: [song("Bohemian Rhapsody", "Queen"), song("Don't Stop Me Now", "Queen")],
  artists: [artist("Queen"), artist("Queen Naija")],
  albums: [album("A Night at the Opera", "Queen")],
  playlists: [playlist("Queen Best Of"), playlist("Rock anthems")],
};

test("an artist's name finds the artist", () => {
  assert.equal(pickTopResult("queen", lists)?.kind, "artist");
});

test("artist and title find the song", () => {
  const top = pickTopResult("queen bohemian rhapsody", lists);
  assert.equal(top?.kind, "song");
  assert.equal(top?.item.id, "Bohemian Rhapsody");
});

test("an album's title finds the album", () => {
  assert.equal(pickTopResult("night at the opera", lists)?.kind, "album");
});

test("a playlist wins only when nothing else matches as well", () => {
  assert.equal(pickTopResult("rock anthems", lists)?.kind, "playlist");
  assert.equal(pickTopResult("queen best of", { ...lists, songs: [song("Best Of", "Queen")] })?.kind, "song");
});

test("accents and punctuation don't matter", () => {
  assert.equal(pickTopResult("dont stop me now", lists)?.item.id, "Don't Stop Me Now");
});
