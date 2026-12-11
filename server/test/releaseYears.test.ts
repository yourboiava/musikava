import assert from "node:assert/strict";
import { test } from "node:test";
import { firstYear, withFirstYears } from "../src/browse.ts";

const releases = [
  { title: "bollicine", year: 1983 },
  { title: "colpa d'alfredo", year: 1980 },
  { title: "in rainbows", year: 2007 },
  { title: "kid a", year: 2000 },
];

test("a reissue gets the year of its first release", () => {
  assert.equal(firstYear("Bollicine 40° RPLAY Special Edition (Remastered 2023)", releases), 1983);
  assert.equal(firstYear("Colpa D’Alfredo (40° RPLAY Special Edition)", releases), 1980);
  assert.equal(firstYear("In Rainbows (Disk 2)", releases), 2007);
});

test("another release that starts with the same words keeps its own year", () => {
  assert.equal(firstYear("KID A MNESIA", releases), undefined);
  assert.equal(firstYear("Kid Alone", releases), undefined);
});

test("cards are redated only to an earlier year, newest first again", () => {
  const card = (title: string, year: string) => ({ id: title, title, artist: "", year, thumb: "", art: "" });
  const out = withFirstYears([card("Bollicine (Remastered 2023)", "2023"), card("Kid A", "1999"), card("New", "2010")], releases);
  assert.deepEqual(out.map((c) => [c.title, c.year]), [["New", "2010"], ["Kid A", "1999"], ["Bollicine (Remastered 2023)", "1983"]]);
});
