import { randomBytes } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";

/**
 * Writes the file whole into a temp file of its own, then renames it over: a stop halfway never leaves a cut file,
 * and two writes at once never share (and steal) the same temp file. Writes to one file go one after the other:
 * Windows refuses (EPERM) a rename over a file another rename is replacing.
 */
export function writeAtomic(file: string, data: string): Promise<void> {
  return oneAtATime(`write:${file}`, async () => {
    const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      await writeFile(tmp, data, "utf8");
      await rename(tmp, file);
    } catch (err) {
      await unlink(tmp).catch(() => {});
      throw err;
    }
  });
}

const queues = new Map<string, Promise<unknown>>();

/** Runs fn after every earlier call for the same key has finished: a read-change-write never loses another's change. */
export function oneAtATime<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (queues.get(key) ?? Promise.resolve()).then(fn, fn);
  const tail = run.catch(() => {});
  queues.set(key, tail);
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return run;
}
