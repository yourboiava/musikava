import { clientBridge } from "./bridge";

/**
 * @capacitor/filesystem in the Windows app's client: files in the app's own folder (userData/client/<directory>), for
 * the library copies of native/storage.ts and the images shared from native/api.ts. Text (UTF-8) or base64.
 */
export enum Directory {
  Documents = "DOCUMENTS",
  Data = "DATA",
  Library = "LIBRARY",
  Cache = "CACHE",
  External = "EXTERNAL",
  ExternalStorage = "EXTERNAL_STORAGE",
}

export enum Encoding {
  UTF8 = "utf8",
}

interface At {
  path: string;
  directory?: Directory;
}

const where = (o: At) => ({ dir: (o.directory ?? Directory.Data) as string, path: o.path });

async function call<T>(op: string, args: Record<string, unknown>): Promise<T> {
  const r = (await clientBridge().fs(op, args)) as T | { error: string };
  if (r && typeof r === "object" && "error" in r) throw new Error((r as { error: string }).error);
  return r as T;
}

export const Filesystem = {
  readFile: (o: At & { encoding?: Encoding }) =>
    call<{ data: string }>("read", { ...where(o), text: o.encoding === Encoding.UTF8 }),
  writeFile: (o: At & { data: string | Blob; encoding?: Encoding; recursive?: boolean }) =>
    (typeof o.data === "string" ? Promise.resolve(o.data) : blobBase64(o.data)).then((data) =>
      call<{ uri: string }>("write", { ...where(o), data, text: typeof o.data === "string" && o.encoding === Encoding.UTF8 }),
    ),
  appendFile: (o: At & { data: string; encoding?: Encoding }) =>
    call<void>("append", { ...where(o), data: o.data, text: o.encoding === Encoding.UTF8 }),
  deleteFile: (o: At) => call<void>("delete", where(o)),
  rename: (o: { from: string; to: string; directory?: Directory; toDirectory?: Directory }) =>
    call<void>("rename", { dir: o.directory ?? Directory.Data, path: o.from, toDir: o.toDirectory ?? o.directory ?? Directory.Data, to: o.to }),
  mkdir: (o: At & { recursive?: boolean }) => call<void>("mkdir", where(o)),
  rmdir: (o: At & { recursive?: boolean }) => call<void>("rmdir", where(o)),
  readdir: (o: At) =>
    call<{ files: { name: string; type: "file" | "directory"; size: number; mtime: number; uri: string }[] }>("readdir", where(o)),
  stat: (o: At) => call<{ type: "file" | "directory"; size: number; mtime: number; uri: string }>("stat", where(o)),
  getUri: (o: At) => call<{ uri: string }>("uri", where(o)),
};

function blobBase64(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then((buf) => {
    let bin = "";
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  });
}
