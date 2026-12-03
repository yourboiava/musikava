// Rewind: the year in music, as a story of a few cards, from the first play of the year to now. It opens from
// December 1 (the year that's ending) until the end of January (the year just ended).

/** The year Rewind shows now: this one in December, last year in January, none the rest of the year. */
export function rewindYear(now = new Date()): number | null {
  if (now.getMonth() === 11) return now.getFullYear();
  if (now.getMonth() === 0) return now.getFullYear() - 1;
  return null;
}

/** The year Rewind can always be opened for (Profile): the current one from December, otherwise last year's. */
export function latestRewind(now = new Date()): number {
  return now.getMonth() === 11 ? now.getFullYear() : now.getFullYear() - 1;
}

/** The year's span in this device's time: January 1 to the end of December (or now, for this year). */
export function yearSpan(year: number, now = Date.now()): { since: number; until: number } {
  const since = new Date(year, 0, 1).getTime();
  const end = new Date(year + 1, 0, 1).getTime();
  return { since, until: Math.min(end, now) };
}
