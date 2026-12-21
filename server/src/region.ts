import fs from "node:fs";
import path from "node:path";
import { writeAtomic } from "./atomicWrite.js";
import { config } from "./config.js";

/**
 * The country of YouTube Music's content (charts, Home's shelves, search ranking): the one chosen in Settings, kept in
 * <data>/region.json, else MUSIKAVA_LOCATION, else the system's own (config.ts).
 */

/** A country as YouTube takes it: two capital letters ("IT"). */
export const isRegion = (v: unknown): v is string => typeof v === "string" && /^[A-Z]{2}$/.test(v);

const fallback = config.location;
let chosen = false;
const file = () => path.join(config.dataDir, "region.json");

/** At start: the country chosen in Settings, if one was. */
export async function loadRegion(): Promise<void> {
  try {
    const { region } = JSON.parse(await fs.promises.readFile(file(), "utf8")) as { region?: unknown };
    if (isRegion(region)) {
      config.location = region;
      chosen = true;
    }
  } catch {
    /* none chosen */
  }
}

export interface RegionInfo {
  region: string;
  /** Chosen in Settings (null there goes back to the server's own). */
  chosen: boolean;
}

export const regionInfo = (): RegionInfo => ({ region: config.location, chosen });

/** Saves the country (null: back to MUSIKAVA_LOCATION or the system's). Throws on anything but two letters. */
export async function setRegion(region: string | null): Promise<RegionInfo> {
  if (region === null) {
    await fs.promises.rm(file(), { force: true });
    config.location = fallback;
    chosen = false;
    return regionInfo();
  }
  if (!isRegion(region)) throw new Error("not a country");
  await fs.promises.mkdir(config.dataDir, { recursive: true });
  await writeAtomic(file(), JSON.stringify({ region }));
  config.location = region;
  chosen = true;
  return regionInfo();
}
