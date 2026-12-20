/**
 * The same song under another video: YouTube Music has one per release (single, album, deluxe), each with its own id.
 * Favorites take it as one song (a heart on the single shows on the album too, and it isn't saved twice). No Node
 * modules here: the pages use it too.
 */

/** What tells a song apart (a Track, or less). */
export interface SongLike {
  id: string;
  title: string;
  artist: string;
  duration?: number;
  kind?: string;
}

/** Two releases of one song differ in length by a few seconds at most; a remix or a live take by more. */
const DURATION_SLACK = 4;

/** Artist and title, without what's in brackets ("(Remastered)", "[Official Audio]"), case and spacing aside. */
export const songKey = (t: SongLike): string =>
  `${t.artist}|${t.title}`
    .toLowerCase()
    .replace(/\s*[([].*?[)\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const music = (t: SongLike) => t.kind !== "episode" && t.kind !== "live";

export function sameSong(a: SongLike, b: SongLike): boolean {
  if (a.id === b.id) return true;
  if (!music(a) || !music(b) || songKey(a) !== songKey(b)) return false;
  return !a.duration || !b.duration || Math.abs(a.duration - b.duration) <= DURATION_SLACK;
}

/** The entry of `list` that is `t`'s song, if one is. */
export const findSame = <T extends SongLike>(list: readonly T[], t: SongLike): T | undefined => list.find((x) => sameSong(x, t));
