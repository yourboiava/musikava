import { MagnifyingGlassIcon, PlayIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { AlbumGrid } from "../components/AlbumTiles";
import { ArtistGrid } from "../components/ArtistTiles";
import { Artwork } from "../components/Artwork";
import { EmptyState } from "../components/Page";
import { PlaylistGrid } from "../components/PlaylistTiles";
import { TrackList } from "../components/TrackList";
import { useT } from "../i18n";
import { cn } from "../lib/format";
import { paths } from "../lib/routes";
import { pickTopResult, type TopResult } from "../lib/topResult";
import type { AlbumCard, ArtistCard, PlaylistCard, Track } from "../lib/types";
import { usePlayer } from "../player/player";

type SeeAll = "song" | "artist" | "album" | "playlist";
/** How many of each list "All" shows: the rest is one tap away, in its own tab. */
const SONGS = 4;
const TILES = 5;
/** Artists: more of them, a name typed in part matches several. */
const ARTISTS = 10;

/** The big card on top: the song plays, the rest opens. */
function TopCard({ top }: { top: TopResult }) {
  const t = useT();
  const playTrack = usePlayer((s) => s.playTrack);
  const label = { song: t.search.recentSong, artist: t.search.recentArtist, album: t.search.recentAlbum, playlist: t.search.recentPlaylist }[top.kind];
  const name = top.kind === "artist" ? top.item.name : top.item.title;
  const by = top.kind === "song" || top.kind === "album" ? top.item.artist : "";
  const body = (
    <>
      <Artwork src={top.item.art || top.item.thumb} className={cn("size-24 shadow-lg md:size-28", top.kind === "artist" ? "rounded-full" : "rounded-[12px]")} />
      <span className="mt-4 block truncate text-2xl font-bold tracking-tight md:text-3xl">{name}</span>
      <span className="mt-1 flex items-center gap-2 text-sm text-fg-2">
        <span className="rounded-full bg-surface-4 px-2.5 py-0.5 text-xs font-medium text-fg">{label}</span>
        {by && <span className="truncate">{by}</span>}
      </span>
      {top.kind === "song" && (
        <span className="absolute right-4 bottom-4 grid size-12 place-items-center rounded-full bg-accent text-accent-ink opacity-100 shadow-lg transition-[opacity,transform] md:translate-y-1 md:opacity-0 md:group-hover:translate-y-0 md:group-hover:opacity-100">
          <PlayIcon size={22} weight="fill" />
        </span>
      )}
    </>
  );
  const card = "group relative flex min-w-0 flex-col rounded-[18px] bg-surface-2 p-5 text-left ring-1 ring-line transition-colors hover:bg-surface-3";
  if (top.kind === "song") {
    return (
      <button type="button" onClick={() => playTrack(top.item)} className={card}>
        {body}
      </button>
    );
  }
  const to = top.kind === "artist" ? paths.artist(top.item.id) : top.kind === "album" ? paths.album(top.item.id) : paths.ytPlaylist(top.item.id);
  const state = top.kind === "artist" ? { name, art: top.item.art } : { name };
  return (
    <Link to={to} state={state} className={card}>
      {body}
    </Link>
  );
}

function Shelf({ title, onSeeAll, children }: { title: string; onSeeAll: () => void; children: ReactNode }) {
  const t = useT();
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3 px-2 md:px-3">
        <h2 className="text-xl font-bold tracking-tight">{title}</h2>
        <button type="button" onClick={onSeeAll} className="text-sm font-medium text-fg-2 hover:text-fg hover:underline">
          {t.home.seeAll}
        </button>
      </div>
      {children}
    </section>
  );
}

/** Search's "All": the most likely meaning on top, a few songs beside it, then artists, albums and playlists. */
export function AllResults({
  q,
  songs,
  artists,
  albums,
  playlists,
  onSeeAll,
}: {
  q: string;
  songs: Track[];
  artists: ArtistCard[];
  albums: AlbumCard[];
  playlists: PlaylistCard[];
  onSeeAll: (kind: SeeAll) => void;
}) {
  const t = useT();
  const top = pickTopResult(q, { songs, artists, albums, playlists });
  if (!top) {
    return <EmptyState icon={<MagnifyingGlassIcon size={28} />} title={t.search.nothingFound} body={t.search.nothingFoundBody(q, t.search.videos)} />;
  }
  return (
    <div className="flex flex-col gap-8">
      <div className="grid grid-cols-1 gap-5 px-2 md:px-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section className="flex min-w-0 flex-col gap-3">
          <h2 className="text-xl font-bold tracking-tight">{t.search.topResult}</h2>
          <TopCard top={top} />
        </section>
        {songs.length > 0 && (
          <section className="flex min-w-0 flex-col gap-3">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-xl font-bold tracking-tight">{t.search.songs}</h2>
              <button type="button" onClick={() => onSeeAll("song")} className="text-sm font-medium text-fg-2 hover:text-fg hover:underline">
                {t.home.seeAll}
              </button>
            </div>
            <div className="-mx-2 md:-mx-3">
              <TrackList tracks={songs.slice(0, SONGS)} showAlbum={false} radio />
            </div>
          </section>
        )}
      </div>
      {artists.length > 0 && (
        <Shelf title={t.search.artists} onSeeAll={() => onSeeAll("artist")}>
          <ArtistGrid artists={artists.slice(0, ARTISTS)} />
        </Shelf>
      )}
      {albums.length > 0 && (
        <Shelf title={t.search.albums} onSeeAll={() => onSeeAll("album")}>
          <AlbumGrid albums={albums.slice(0, TILES)} />
        </Shelf>
      )}
      {playlists.length > 0 && (
        <Shelf title={t.search.playlists} onSeeAll={() => onSeeAll("playlist")}>
          <PlaylistGrid playlists={playlists.slice(0, TILES)} />
        </Shelf>
      )}
    </div>
  );
}
