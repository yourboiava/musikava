import { SectionTile, isTile, type TileSection } from "../components/DiscoverTiles";
import { BackButton, PageHeader } from "../components/Page";
import { PlaylistGrid } from "../components/PlaylistTiles";
import { useRemote } from "../hooks/useRemote";
import { useI18n, useT } from "../i18n";
import { yourArtists } from "../lib/yourArtists";
import { api } from "../lib/api";
import { paths } from "../lib/routes";
import type { HomeFeed, HomeSection } from "../lib/types";

/**
 * Discover in full ("See all" on Home): the Weekly Mix and every shelf as a tile, in a grid, then the rows of
 * playlists, each with all its playlists. The same feed as Home's (already in memory when coming from there).
 */
export default function DiscoverAll() {
  const t = useT();
  const lang = useI18n((s) => s.lang);
  const feed = useRemote<HomeFeed>(`home:${lang}`, (signal) => api.home(signal));
  const mix = useRemote<HomeSection | null>(`weekly-mix:${lang}`, (signal) => api.weeklyMix(signal));
  const weekly = mix.status === "ok" && mix.data?.kind === "tracks" && mix.data.items.length ? (mix.data as TileSection) : null;
  // One's own artists: the most played of all time, and a mix of their songs (lib/yourArtists.ts).
  const yours = useRemote<TileSection[]>(`your-artists:${lang}`, yourArtists);
  const sections = feed.status === "ok" ? feed.data.sections : [];
  const tiles = [...(yours.status === "ok" ? yours.data : []), ...sections.filter(isTile)];
  const rows = sections.filter((s): s is HomeSection & { kind: "playlists" } => s.kind === "playlists");

  return (
    <div className="pb-8">
      <PageHeader title={t.home.discover} actions={<BackButton fallback={paths.home} />} />
      {feed.status === "loading" && (
        <div className="grid grid-cols-2 gap-x-3 gap-y-5 px-4 sm:grid-cols-3 md:px-6 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {Array.from({ length: 8 }, (_, i) => (
            <span key={i} className="skeleton aspect-square w-full rounded-[14px]" />
          ))}
        </div>
      )}
      {feed.status === "error" && (
        <p className="flex items-center gap-3 px-4 text-sm text-fg-2 md:px-6">
          {feed.message}
          <button type="button" onClick={feed.retry} className="font-medium text-fg underline-offset-2 hover:underline">
            {t.common.retry}
          </button>
        </p>
      )}
      <ul className="grid grid-cols-2 gap-x-3 gap-y-5 px-4 sm:grid-cols-3 md:px-6 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
        {weekly && (
          <li>
            <SectionTile section={weekly} mix />
          </li>
        )}
        {tiles.map((section, i) => (
          <li key={`${section.kind}:${i}`}>
            <SectionTile section={section} />
          </li>
        ))}
      </ul>
      {rows.map((section, i) => (
        <section key={`${section.title}:${i}`} className="flex flex-col gap-3 pt-8">
          <h2 className="px-4 text-xl font-semibold tracking-tight md:px-6">{section.title}</h2>
          <PlaylistGrid dense playlists={section.items} />
        </section>
      ))}
    </div>
  );
}
