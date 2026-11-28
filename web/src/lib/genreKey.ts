import type { RadioMode } from "./types";

/** "Hip-Hop", "hip hop", " Hip  hop " -> "hip hop": one genre however it's written. */
export const genreKey = (s: string) => s.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");

/**
 * What to ask the genre radio for, steering towards `to` from `from` (the genre playing, when known): the way from
 * one to the other, or only `to` when there's no other genre to start from.
 */
export function towards(from: string | null, to: string, mode: RadioMode): [string, string | null, RadioMode] {
  return from && genreKey(from) !== genreKey(to) ? [from, to, mode] : [to, null, mode];
}
