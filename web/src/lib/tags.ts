/**
 * The tags inside an audio file of the person's own (Offline > Your files), read from the first bytes of the file
 * through the same address the player uses (lib/api's `downloads.playUrl`, which answers Range on every platform), so
 * nothing native is needed. The parsing is the server's own (server/src/tags.ts).
 */
import { HEAD, hasTags, id3v1, MAX, parseTags, type FileTags } from "../../../server/src/tags";

export { hasTags, id3v1, parseTags, type FileTags } from "../../../server/src/tags";

/** `n` bytes of the file from `from` (fewer at its end); null when it can't be read that way. */
async function bytes(url: string, from: number, n: number): Promise<Uint8Array | null> {
  const res = await fetch(url, { headers: { Range: `bytes=${from}-${from + n - 1}` }, cache: "no-store" });
  // Read from the middle, only a real Range answer will do (a whole file from its start would be read as its end).
  if (!res.ok || !res.body || (from > 0 && res.status !== 206)) {
    void res.body?.cancel().catch(() => {});
    return null;
  }
  const reader = res.body.getReader();
  const out = new Uint8Array(n);
  let got = 0;
  while (got < n) {
    const { done, value } = await reader.read();
    if (done) break;
    const take = Math.min(value.length, n - got);
    out.set(value.subarray(0, take), got);
    got += take;
  }
  void reader.cancel().catch(() => {});
  return out.subarray(0, got);
}

/**
 * The tags of the file at `url` (`size` bytes): {} when it has none, null when it couldn't be read (asked again
 * another time).
 */
export async function readTags(url: string, size: number): Promise<FileTags | null> {
  try {
    let want = size > 0 ? Math.min(HEAD, size) : HEAD;
    let found: FileTags = {};
    for (let i = 0; i < 3; i++) {
      const b = await bytes(url, 0, want);
      if (!b) return null;
      const r = parseTags(b, size);
      if (r && "need" in r) {
        if (r.need > MAX || r.need <= b.length || (size > 0 && r.need > size)) break;
        want = r.need;
        continue;
      }
      if (r) {
        // Where its picture is, the server's business (serverFiles.ts): only the text here.
        const { cover: _cover, ...text } = r;
        found = text;
      }
      break;
    }
    if (hasTags(found) || size <= 128 || !/\.mp3$/i.test(decodeURIComponent(url))) return found;
    const tail = await bytes(url, size - 128, 128);
    return tail ? id3v1(tail) : found;
  } catch {
    return null;
  }
}
