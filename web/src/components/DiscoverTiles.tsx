import { Link } from "react-router";
import { useT } from "../i18n";
import { paths } from "../lib/routes";
import type { HomeSection } from "../lib/types";
import { Artwork } from "./Artwork";
import { SeeAll } from "./ScrollRow";

/** A shelf heavy enough (a chart, a mix: 40 items) to open on a page of its own, from one tile. */
export type TileSection = HomeSection & { kind: "tracks" | "albums" | "artists" };
export const isTile = (s: HomeSection): s is TileSection => s.kind !== "playlists";

/**
 * One tile for a whole shelf: opens SectionDetail with its items (carried in the link, not fetched again). Its cover:
 * the first item that has one (a chart's first entry can come without).
 */
export function SectionTile({
  section,
  mix = false,
  daily,
}: {
  section: TileSection;
  mix?: boolean;
  /** A Daily Mix: its number on the cover, what it is ("Rock · A, B, C") under it. */
  daily?: string;
}) {
  const t = useT();
  const items = section.items as { art?: string; thumb?: string }[];
  const cover = items.find((i) => i.art || i.thumb);
  const n = section.items.length;
  const count = section.kind === "tracks" ? t.common.songs(n) : section.kind === "albums" ? t.common.albums(n) : t.common.artists(n);
  return (
    <Link to={paths.section} state={{ section }} className="group flex flex-col gap-2">
      <span className="relative block overflow-hidden rounded-[14px]">
        <Artwork
          src={cover?.art}
          fallback={cover?.thumb}
          className="aspect-square w-full transition-transform duration-300 ease-out-expo group-hover:scale-[1.04]"
        />
        {(mix || daily !== undefined || section.cover) && (
          <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-3 pt-8 pb-2.5 text-sm font-semibold text-white">
            {section.cover ?? (daily !== undefined ? section.title : t.home.forYou)}
          </span>
        )}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold">{daily || section.title}</span>
        <span className="block truncate text-xs text-fg-2">{count}</span>
      </span>
    </Link>
  );
}

/**
 * A Discover row's "See all": a mood's own page, the YouTube Music playlist it is, or the shelf in full (its YouTube
 * Music page read again, past the first ones). Not for a row that already holds all there is.
 */
export function SectionSeeAll({ section }: { section: HomeSection }) {
  if (section.genreId) return <SeeAll to={paths.genre(section.genreId)} state={{ name: section.title }} />;
  if (section.more?.browseId.startsWith("VL")) return <SeeAll to={paths.ytPlaylist(section.more.browseId)} state={{ name: section.title }} />;
  if (section.more || section.items.length > 8) return <SeeAll to={paths.section} state={{ section }} />;
  return null;
}
