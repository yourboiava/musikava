import type { TileSection } from "../components/DiscoverTiles";
import { getT } from "../i18n";
import { api } from "./api";

/** Discover your artists as a tile: today's mix, made by the server (or the phone on its own), server/src/yourArtists.ts. */
export async function yourArtists(signal: AbortSignal): Promise<TileSection[]> {
  const items = await api.yourArtists(signal);
  return items.length ? [{ title: getT().home.yourArtistsMix, kind: "tracks", items }] : [];
}

/** Discover's tiles: one's own first, then the charts' artists (the shelves with words on their cover), then the rest. */
export function ownFirst(yours: TileSection[], tiles: TileSection[]): TileSection[] {
  return [...yours, ...tiles.filter((s) => s.cover), ...tiles.filter((s) => !s.cover)];
}
