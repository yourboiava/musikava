import assert from "node:assert/strict";
import { test } from "node:test";
import { assetsOf } from "../src/appUpdates.ts";

const asset = (name: string, url = `https://github.com/yourboiava/musike/releases/download/t/${name}`) => ({ name, size: 10, browser_download_url: url });

test("each platform gets its own asset from the release", () => {
  const out = assetsOf({
    tag_name: "fork-20261205-1400",
    published_at: "2026-12-05T13:00:00Z",
    assets: [
      asset("Musike-Setup-1.5.1-Android.apk"),
      asset("Musike-Setup-1.5.1-Windows.exe"),
      asset("Musike-Setup-1.5.1-Linux-arm64.AppImage"),
      asset("Musike-Setup-1.5.1-Linux-x64.deb"),
      asset("Musike-Setup-1.5.1-Linux-x64.AppImage"),
      asset("Musikava.ipa"),
    ],
  });
  assert.equal(out.android?.name, "Musike-Setup-1.5.1-Android.apk");
  assert.equal(out.windows?.name, "Musike-Setup-1.5.1-Windows.exe");
  assert.equal(out.linux?.name, "Musike-Setup-1.5.1-Linux-x64.AppImage");
  assert.equal(out.ios?.name, "Musikava.ipa");
  assert.equal(out.android?.tag, "fork-20261205-1400");
  assert.equal(out.android?.date, Date.parse("2026-12-05T13:00:00Z"));
});

test("names that aren't plain file names and links off GitHub are left out", () => {
  const out = assetsOf({ assets: [asset("../evil.apk"), asset("ok.exe", "https://example.com/ok.exe"), { name: 3 }] as never });
  assert.deepEqual(out, {});
});

test("a file's date is its upload, so a community build re-uploaded under the same name is seen as new", () => {
  const out = assetsOf({
    tag_name: "community-build",
    published_at: "2026-12-01T10:00:00Z",
    assets: [{ ...asset("Musike-Setup-1.5.1-Android.apk"), updated_at: "2026-12-05T15:00:00Z" }],
  });
  assert.equal(out.android?.date, Date.parse("2026-12-05T15:00:00Z"));
});
