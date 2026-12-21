import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { writeAtomic } from "./atomicWrite.js";
import { config } from "./config.js";
import { DEFAULT_USER } from "./db.js";
import { regionFrom } from "./regionNow.js";

/**
 * The country of YouTube Music's content (charts, Home's shelves, search ranking), one per account: the one it chose
 * in Settings, kept in <data>/region.json, else MUSIKAVA_LOCATION, else the system's own (config.ts).
 */

/** A country as YouTube takes it: two capital letters ("IT"). */
export const isRegion = (v: unknown): v is string => typeof v === "string" && /^[A-Z]{2}$/.test(v);

const chosen = new Map<number, string>();
const asked = new AsyncLocalStorage<string>();
const file = () => path.join(config.dataDir, "region.json");

regionFrom(() => asked.getStore() ?? config.location);

/** At start: the countries the accounts chose. */
export async function loadRegion(): Promise<void> {
  try {
    const saved = JSON.parse(await fs.promises.readFile(file(), "utf8")) as { region?: unknown; accounts?: unknown };
    // The first test builds kept one country for the whole server: the account of a server without accounts.
    if (isRegion(saved.region)) chosen.set(DEFAULT_USER, saved.region);
    if (saved.accounts && typeof saved.accounts === "object") {
      for (const [id, region] of Object.entries(saved.accounts)) if (isRegion(region)) chosen.set(Number(id), region);
    }
  } catch {
    /* none chosen */
  }
}

/** Runs `next` (the rest of a request) in the country of `account`. */
export function inRegionOf(account: number, next: () => void): void {
  const region = chosen.get(account);
  if (region) asked.run(region, next);
  else next();
}

export interface RegionInfo {
  region: string;
  /** Chosen in Settings (null there goes back to the server's own). */
  chosen: boolean;
}

export function regionInfo(account: number): RegionInfo {
  const region = chosen.get(account);
  return { region: region ?? config.location, chosen: !!region };
}

/** Saves the account's country (null: back to MUSIKAVA_LOCATION or the system's). Throws on anything but two letters. */
export async function setRegion(account: number, region: string | null): Promise<RegionInfo> {
  if (region !== null && !isRegion(region)) throw new Error("not a country");
  if (region === null) chosen.delete(account);
  else chosen.set(account, region);
  await fs.promises.mkdir(config.dataDir, { recursive: true });
  await writeAtomic(file(), JSON.stringify({ accounts: Object.fromEntries(chosen) }));
  return regionInfo(account);
}
