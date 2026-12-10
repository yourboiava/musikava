/**
 * Whether a track in a list can play here and now. "gone": a file of your own that isn't on this device, or a file on
 * the server that isn't there any more, or a download deleted while there's no network to stream it; "offline": it
 * needs the network and there's none. No imports: the server's tests check it too.
 */
export type Availability = "ok" | "gone" | "offline";

export interface AvailabilityState {
  online: boolean;
  /** Downloaded here and still there. */
  downloaded(id: string): boolean;
  /** Downloaded here once, deleted by hand since. */
  missing(id: string): boolean;
  /** Files of your own on this device, by track id ("local:..."). */
  personal: ReadonlySet<string>;
  /** The server's files by track id ("srv:..."); null when not known (off, or not listed yet). */
  server: ReadonlySet<string> | null;
  /** false: the server is there but can't reach YouTube (no internet of its own). Not known: as if it can. */
  youtube?: boolean;
  /** The YouTube tracks the server keeps a copy of: they play from it without YouTube. */
  saved?: ReadonlySet<string>;
}

export function availability(id: string, s: AvailabilityState): Availability {
  if (id.startsWith("local:")) return s.personal.has(id) ? "ok" : "gone";
  if (s.downloaded(id)) return "ok";
  if (!s.online) return s.missing(id) ? "gone" : "offline";
  if (id.startsWith("srv:")) return s.server && !s.server.has(id) ? "gone" : "ok";
  if (s.youtube === false && !s.saved?.has(id)) return s.missing(id) ? "gone" : "offline";
  return "ok";
}
