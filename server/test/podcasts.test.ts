import assert from "node:assert/strict";
import { test } from "node:test";
import { durationOf, episodeOf, picturesOf } from "../src/podcasts.ts";

test("reads episode lengths as YouTube Music words them", () => {
  assert.equal(durationOf("1 hr 27 min"), 5220);
  assert.equal(durationOf("1 h 27 min"), 5220);
  assert.equal(durationOf("45 min"), 2700);
  assert.equal(durationOf("2 hr"), 7200);
  assert.equal(durationOf(""), 0);
});

test("reads an episode row, and skips one without a video", () => {
  const row = {
    onTap: { watchEndpoint: { videoId: "VIpS8k4Qdhs" } },
    title: { runs: [{ text: "Tintoria #325" }] },
    subtitle: { runs: [{ text: "470K views" }, { text: " • " }, { text: "4d ago" }] },
    playbackProgress: { musicPlaybackProgressRenderer: { durationText: { runs: [{ text: " • " }, { text: "1 hr 27 min" }] } } },
    thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: "https://a/400", width: 400 }, { url: "https://a/800", width: 800 }] } } },
  };
  const ep = episodeOf(row, { title: "TINTORIA", author: "Tintoria Podcast" });
  assert.deepEqual(ep, {
    id: "VIpS8k4Qdhs",
    title: "Tintoria #325",
    artist: "Tintoria Podcast",
    album: "TINTORIA",
    duration: 5220,
    thumb: "https://a/400",
    art: "https://a/800",
    kind: "episode",
    published: "4d ago",
  });
  assert.equal(episodeOf({ ...row, onTap: {} }, { title: "", author: "" }), null);
});

test("picks a row picture and a page picture", () => {
  assert.deepEqual(picturesOf([{ url: "https://p/60", width: 60 }, { url: "https://p/226", width: 226 }, { url: "https://p/544", width: 544 }]), {
    thumb: "https://p/226",
    art: "https://p/544",
  });
  assert.deepEqual(picturesOf(undefined), { thumb: "", art: "" });
});
