import { DatabaseIcon, PlusIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { AlbumTile } from "../components/AlbumTiles";
import { Artwork } from "../components/Artwork";
import { PlaylistTile } from "../components/PlaylistTiles";
import { ScrollRow, SeeAll } from "../components/ScrollRow";
import { Cover, type CoverKind } from "../components/Cover";
import { NamePlaylistDialog } from "../components/Dialogs";
import { PageHeader } from "../components/Page";
import { useT } from "../i18n";
import { paths } from "../lib/routes";
import type { Track } from "../lib/types";
import { IconButton } from "../components/IconButton";
import { useLibrary } from "../stores/library";
import { useUi } from "../stores/ui";

function Entry({ to, name, kind, tracks, sub }: { to: string; name: string; kind: CoverKind; tracks: Track[]; sub: string }) {
  return (
    <li>
      <Link
        to={to}
        className="group flex items-center gap-3 rounded-[16px] p-2 transition-colors hover:bg-surface-2 md:flex-col md:items-stretch md:gap-3 md:p-3"
      >
        <Cover
          kind={kind}
          tracks={tracks}
          iconSize={26}
          className="size-16 shrink-0 rounded-[12px] md:aspect-square md:size-auto md:w-full md:rounded-[14px] md:shadow-[0_12px_32px_rgb(0_0_0/0.3)]"
        />
        <span className="min-w-0">
          <span className="block truncate font-medium">{name}</span>
          <span className="block truncate text-sm text-fg-2">{sub}</span>
        </span>
      </Link>
    </li>
  );
}

/** How many of each a row of the Library shows; "See all" has the rest. */
const ROW_MAX = 20;

export default function Library() {
  const { favorites, playlists, history, artists, albums, ytPlaylists, createPlaylist } = useLibrary();
  const [creating, setCreating] = useState(false);
  const setSettingsOpen = useUi((s) => s.setSettingsOpen);
  const navigate = useNavigate();
  const t = useT();
  const own = playlists.filter((p) => !p.radio);

  return (
    <div className="pb-8">
      <PageHeader
        title={t.nav.library}
        actions={
          <>
          <IconButton label={t.library.backup} onClick={() => setSettingsOpen(true, "library")}>
            <DatabaseIcon size={20} />
          </IconButton>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="flex h-10 items-center gap-1.5 rounded-full bg-accent pr-4 pl-3 text-sm font-semibold text-accent-ink transition-transform active:scale-[0.97]"
          >
            <PlusIcon size={18} weight="bold" /> <span className="hidden sm:inline">{t.nav.newPlaylist}</span>
            <span className="sm:hidden">{t.library.newShort}</span>
          </button>
          </>
        }
      />

      <ul className="grid grid-cols-1 gap-1 px-2 pt-2 md:grid-cols-3 md:gap-2 md:px-4 lg:grid-cols-4 2xl:grid-cols-6">
        <Entry to={paths.favorites} name={t.nav.favorites} kind="favorites" tracks={favorites} sub={t.common.tracks(favorites.length)} />
        <Entry to={paths.history} name={t.nav.recentlyPlayed} kind="history" tracks={history} sub={t.common.tracks(history.length)} />
        {/* The radio playlist not saved yet: third, after Recently played, as in the side column. */}
        {playlists
          .filter((p) => p.radio)
          .map((p) => (
            <Entry key={p.id} to={paths.playlist(p.id)} name={p.name} kind="playlist" tracks={p.tracks} sub={t.radio.badge} />
          ))}
      </ul>

      {/* Each a row of the first ones, and "See all" for the rest (a filter by name there). */}
      {own.length > 0 && (
        <ScrollRow title={t.library.yourPlaylists} action={<SeeAll to={paths.libraryAll("playlists")} />}>
          {own.slice(0, ROW_MAX).map((p) => (
            <li key={p.id} className="w-32 shrink-0 snap-start md:w-40">
              <Link to={paths.playlist(p.id)} className="group flex flex-col gap-2">
                <Cover kind="playlist" tracks={p.tracks} iconSize={26} className="aspect-square w-full rounded-[14px]" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{p.name}</span>
                  <span className="block truncate text-xs text-fg-2">{t.common.tracks(p.tracks.length)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ScrollRow>
      )}

      {own.length === 0 && <p className="px-4 pt-6 text-sm text-fg-2 md:px-6">{t.library.noPlaylists}</p>}

      {artists.length > 0 && (
        <ScrollRow title={t.library.artists} action={<SeeAll to={paths.libraryAll("artists")} />}>
          {artists.slice(0, ROW_MAX).map((a) => (
            <li key={a.id} className="w-28 shrink-0 snap-start md:w-36">
              <Link to={paths.artist(a.id)} state={{ name: a.name, art: a.art }} className="group flex flex-col items-center gap-2 text-center">
                <Artwork src={a.art} fallback={a.thumb} className="aspect-square w-full rounded-full" />
                <span className="block w-full truncate text-sm font-semibold">{a.name}</span>
              </Link>
            </li>
          ))}
        </ScrollRow>
      )}

      {albums.length > 0 && (
        <ScrollRow title={t.library.albums} action={<SeeAll to={paths.libraryAll("albums")} />}>
          {albums.slice(0, ROW_MAX).map((a) => (
            <li key={a.id} className="w-32 shrink-0 snap-start md:w-40">
              <AlbumTile album={{ id: a.id, title: a.title, artist: a.artist, year: a.year, thumb: a.thumb, art: a.art }} />
            </li>
          ))}
        </ScrollRow>
      )}

      {ytPlaylists.length > 0 && (
        <ScrollRow title={t.library.savedPlaylists} action={<SeeAll to={paths.libraryAll("saved")} />}>
          {ytPlaylists.slice(0, ROW_MAX).map((p) => (
            <li key={p.id} className="w-32 shrink-0 snap-start md:w-40">
              <PlaylistTile playlist={{ id: p.id, title: p.title, info: p.author, thumb: p.thumb, art: p.art }} />
            </li>
          ))}
        </ScrollRow>
      )}

      <NamePlaylistDialog
        open={creating}
        title={t.nav.newPlaylist}
        action={t.library.create}
        onClose={() => setCreating(false)}
        onSubmit={async (name) => {
          const p = await createPlaylist(name);
          setCreating(false);
          if (p) navigate(paths.playlist(p.id));
        }}
      />
    </div>
  );
}
