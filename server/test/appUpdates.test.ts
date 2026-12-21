import assert from "node:assert/strict";
import { test } from "node:test";
import { assetsOf } from "../src/appUpdates.ts";
import { isNewer, PLATFORMS, platformsOf, versionOf } from "../src/appReleases.ts";

const asset = (name: string, url = `https://github.com/yourboiava/musikava/releases/download/t/${name}`) => ({ name, size: 10, browser_download_url: url });

test("each platform gets its own asset from the release", () => {
  const out = assetsOf({
    tag_name: "fork-20261205-1400",
    published_at: "2026-12-05T13:00:00Z",
    assets: [
      asset("Musikava-Setup-1.0.0-Android.apk"),
      asset("Musikava-Setup-1.0.0-Windows.exe"),
      asset("Musikava-Setup-1.0.0-Linux-arm64.AppImage"),
      asset("Musikava-Setup-1.0.0-Linux-x64.deb"),
      asset("Musikava-Setup-1.0.0-Linux-x64.AppImage"),
      asset("Musikava.ipa"),
    ],
  });
  assert.equal(out.android?.name, "Musikava-Setup-1.0.0-Android.apk");
  assert.equal(out.windows?.name, "Musikava-Setup-1.0.0-Windows.exe");
  assert.equal(out.linux?.name, "Musikava-Setup-1.0.0-Linux-x64.AppImage");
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
    assets: [{ ...asset("Musikava-Setup-1.0.0-Android.apk"), updated_at: "2026-12-05T15:00:00Z" }],
  });
  assert.equal(out.android?.date, Date.parse("2026-12-05T15:00:00Z"));
});

test("the light Windows app is its own platform, never taken for the Electron one", () => {
  const out = assetsOf({
    tag_name: "musikava-1.1.0",
    assets: [asset("Musikava-Lite-Setup-1.1.0-Windows-x64.exe"), asset("Musikava-Setup-1.1.0.exe")],
  });
  assert.equal(out.windows?.name, "Musikava-Setup-1.1.0.exe");
  assert.equal(out.windowsLite?.name, "Musikava-Lite-Setup-1.1.0-Windows-x64.exe");
  const lite = assetsOf({ assets: [asset("Musikava-Lite-Setup-1.1.0-Windows-x64.exe")] });
  assert.equal(lite.windows, undefined);
});

test("from 1.2 the light app is the Windows one, under both names, for apps up to 1.1 of either kind", () => {
  const out = assetsOf({
    tag_name: "musikava-1.2.0",
    assets: [asset("Musikava-Lite-Setup-1.2.0-Windows-x64.exe"), asset("Musikava-Setup-1.2.0-Windows-x64.exe")],
  });
  assert.equal(out.windows?.name, "Musikava-Setup-1.2.0-Windows-x64.exe");
  assert.equal(out.windowsLite?.name, "Musikava-Lite-Setup-1.2.0-Windows-x64.exe");
  // What a 1.1 Electron app on its own reads the release with (its appReleases.ts).
  assert.ok(/^(?!.*-Lite-).*\.exe$/i.test("Musikava-Setup-1.2.0-Windows-x64.exe"));
});

test("each macOS .dmg is its processor's platform; the blockmaps are left out", () => {
  const out = assetsOf({
    tag_name: "musikava-1.1.0",
    assets: [asset("Musikava-Setup-1.1.0-macOS-x64.dmg"), asset("Musikava-Setup-1.1.0-macOS-arm64.dmg.blockmap"), asset("Musikava-Setup-1.1.0-macOS-arm64.dmg")],
  });
  assert.equal(out.macArm64?.name, "Musikava-Setup-1.1.0-macOS-arm64.dmg");
  assert.equal(out.macX64?.name, "Musikava-Setup-1.1.0-macOS-x64.dmg");
});

test("the version comes from a musikava tag, and GitHub's SHA-256 is kept only when well formed", () => {
  const sha = "a".repeat(64);
  const out = assetsOf({
    tag_name: "musikava-1.1.0-20261210",
    assets: [
      { ...asset("Musikava-Setup-1.1.0-Android.apk"), digest: `sha256:${sha.toUpperCase()}` },
      { ...asset("Musikava.ipa"), digest: "md5:abc" },
    ],
  });
  assert.equal(out.android?.version, "1.1.0");
  assert.equal(out.android?.sha256, sha);
  assert.equal(out.ios?.sha256, null);
  assert.equal(assetsOf({ tag_name: "community-build", assets: [asset("x.apk")] }).android?.version, null);
});

test("MUSIKAVA_UPDATE_PLATFORMS picks builds by name, any case; unset means all, unknown names come back apart", () => {
  assert.deepEqual(platformsOf(undefined).platforms, [...PLATFORMS]);
  assert.deepEqual(platformsOf(" ").platforms, [...PLATFORMS]);
  assert.deepEqual(platformsOf("ios, WindowsLite,android,mac").platforms, ["android", "windowsLite", "ios"]);
  assert.deepEqual(platformsOf("ios, WindowsLite,android,mac").unknown, ["mac"]);
});

test("versions compare by number, not as text", () => {
  assert.equal(isNewer("1.10.0", "1.9.2"), true);
  assert.equal(isNewer("1.1.0", "1.1.0"), false);
  assert.equal(isNewer("1.0.9", "1.1.0"), false);
  assert.equal(versionOf("fork-20261205-1400"), null);
});

test("the light Linux and macOS apps are their own platforms, never taken for the Electron ones", () => {
  const out = assetsOf({
    tag_name: "musikava-1.1.3",
    assets: [
      asset("Musikava-Lite-Setup-1.1.3-Linux-arm64.deb"),
      asset("Musikava-Lite-Setup-1.1.3-Linux-x64.rpm"),
      asset("Musikava-Lite-Setup-1.1.3-Linux-x64.deb"),
      asset("Musikava-Lite-Setup-1.1.3-macOS-universal.dmg"),
      asset("Musikava-Setup-1.1.3-Linux-x64.AppImage"),
      asset("Musikava-Setup-1.1.3-macOS-arm64.dmg"),
    ],
  });
  assert.equal(out.linuxLite?.name, "Musikava-Lite-Setup-1.1.3-Linux-x64.deb");
  assert.equal(out.macLite?.name, "Musikava-Lite-Setup-1.1.3-macOS-universal.dmg");
  assert.equal(out.linux?.name, "Musikava-Setup-1.1.3-Linux-x64.AppImage");
  assert.equal(out.macArm64?.name, "Musikava-Setup-1.1.3-macOS-arm64.dmg");
  assert.equal(out.macX64, undefined);
});
