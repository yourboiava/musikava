import { ArrowsLeftRightIcon, RadioIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useParams } from "react-router";
import { AlbumGrid } from "../components/AlbumTiles";
import { ArtistGrid } from "../components/ArtistTiles";
import { BackButton, PageHeader } from "../components/Page";
import { SelectableTrackList } from "../components/Selection";
import { TrackListSkeleton } from "../components/TrackList";
import { useRemote } from "../hooks/useRemote";
import { useI18n, useT } from "../i18n";
import { api } from "../lib/api";
import { askGenreRadio, genreLabel, startGenreRadio } from "../lib/genres";
import { paths } from "../lib/routes";
import type { AlbumCard, ArtistCard, Track } from "../lib/types";

/**
 * A genre as Last.fm's listeners know it: its most listened songs, artists and albums, found on YouTube Music, and
 * its radio (also towards another genre). Each part loads on its own: the first visit to a genre asks YouTube for
 * every name, so it takes a few seconds; after that it's kept.
 */
export default function Tag() {
  const { tag = "" } = useParams();
  const lang = useI18n((s) => s.lang);
  const t = useT();
  const name = genreLabel(decodeURIComponent(tag));
  const key = `${lang}:${tag}`;
  const songs = useRemote<Track[]>(`tag-songs:${key}`, (signal) => api.tagSongs(tag, signal));
  const artists = useRemote<ArtistCard[]>(`tag-artists:${key}`, (signal) => api.tagArtists(tag, signal));
  const albums = useRemote<AlbumCard[]>(`tag-albums:${key}`, (signal) => api.tagAlbums(tag, signal));
  const [starting, setStarting] = useState(false);

  return (
    <div className="pb-8">
      <PageHeader title={name} actions={<BackButton fallback={paths.search} />} />
      <div className="flex flex-col gap-1 px-4 pt-2 md:px-6">
        <p className="text-xs font-medium text-fg-3">{t.genres.kicker}</p>
        <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">{name}</h1>
      </div>
      <div className="flex flex-wrap items-center gap-2 px-4 pt-4 pb-2 md:px-6">
        <button
          type="button"
          disabled={starting}
          onClick={async () => {
            setStarting(true);
            await startGenreRadio(tag, null);
            setStarting(false);
          }}
          className="flex h-11 items-center gap-2 rounded-full bg-accent px-5 text-[15px] font-semibold text-accent-ink disabled:opacity-60"
        >
          <RadioIcon size={18} weight="bold" /> {t.genres.radio}
        </button>
        <button
          type="button"
          onClick={() => askGenreRadio(tag)}
          className="flex h-11 items-center gap-2 rounded-full px-5 text-[15px] font-medium ring-1 ring-line hover:bg-surface-3"
        >
          <ArrowsLeftRightIcon size={18} /> {t.genres.towardsAnother}
        </button>
      </div>

      <Part title={t.genres.songs} status={songs.status} message={songs.status === "error" ? songs.message : ""} retry={songs.retry} empty={songs.status === "ok" && !songs.data.length}>
        {songs.status === "loading" && <TrackListSkeleton rows={6} />}
        {songs.status === "ok" && <SelectableTrackList tracks={songs.data} numbered />}
      </Part>
      <Part title={t.genres.artists} status={artists.status} message={artists.status === "error" ? artists.message : ""} retry={artists.retry} empty={artists.status === "ok" && !artists.data.length}>
        {artists.status === "loading" && <Skeletons />}
        {artists.status === "ok" && <ArtistGrid artists={artists.data} dense />}
      </Part>
      <Part title={t.genres.albums} status={albums.status} message={albums.status === "error" ? albums.message : ""} retry={albums.retry} empty={albums.status === "ok" && !albums.data.length}>
        {albums.status === "loading" && <Skeletons />}
        {albums.status === "ok" && <AlbumGrid albums={albums.data} dense />}
      </Part>
    </div>
  );
}

function Part({
  title,
  status,
  message,
  retry,
  empty,
  children,
}: {
  title: string;
  status: string;
  message: string;
  retry: () => void;
  empty: boolean;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <section className="flex flex-col gap-3 pt-7">
      <h2 className="px-4 text-xl font-semibold tracking-tight md:px-6">{title}</h2>
      {status === "error" && (
        <p className="px-4 text-sm text-fg-2 md:px-6">
          {message}{" "}
          <button type="button" onClick={retry} className="font-medium text-fg underline-offset-2 hover:underline">
            {t.common.retry}
          </button>
        </p>
      )}
      {empty && <p className="px-4 text-sm text-fg-2 md:px-6">{t.genres.nothing}</p>}
      {children}
    </section>
  );
}

function Skeletons() {
  return (
    <div className="grid grid-cols-3 gap-x-3 gap-y-5 px-4 sm:grid-cols-4 md:px-6 lg:grid-cols-6">
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} className="skeleton aspect-square w-full rounded-[14px]" />
      ))}
    </div>
  );
}
