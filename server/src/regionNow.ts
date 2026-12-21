import { config } from "./config.js";

/**
 * The country of YouTube Music's content for what is being answered now: on a server the asking account's (region.ts
 * puts its own source here), on a phone on its own the phone's (config.location). No Node imports: phones run this too.
 */
let source = (): string => config.location;

export const regionNow = (): string => source();

export function regionFrom(next: () => string): void {
  source = next;
}
