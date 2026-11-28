import { useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { AlbumGrid, DENSE_GRID } from "../components/AlbumTiles";
import { ArtistGrid } from "../components/ArtistTiles";
import { Cover } from "../components/Cover";
import { BackButton, PageHeader } from "../components/Page";
import { PlaylistGrid } from "../components/PlaylistTiles";
import { useT } from "../i18n";
import { paths, type LibraryKind } from "../lib/routes";
import { useLibrary } from "../stores/library";

const KINDS: LibraryKind[] = ["playlists", "artists", "albums", "saved"];
const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * One of the Library's rows in full ("See all"): your playlists, the artists you follow, the albums and the YouTube
 * Music playlists you saved, with a filter by name.
 */
export default function LibraryAll() {
  const { kind } = useParams<{ kind: LibraryKind }>();
  const t = useT();
  const { playlists, artists, albums, ytPlaylists } = useLibrary();
  const [typed, setTyped] = useState("");
  if (!kind || !KINDS.includes(kind)) return <Navigate to={paths.library} replace />;
  const q = plain(typed.trim());
  const has = (...names: string[]) => !q || names.some((n) => plain(n).includes(q));

  const title =
    kind === "playlists" ? t.library.yourPlaylists : kind === "artists" ? t.library.artists : kind === "albums" ? t.library.albums : t.library.savedPlaylists;
  const own = playlists.filter((p) => !p.radio && has(p.name));
  const people = artists.filter((a) => has(a.name));
  const records = albums.filter((a) => has(a.title, a.artist));
  const saved = ytPlaylists.filter((p) => has(p.title, p.author));
  const n = kind === "playlists" ? own.length : kind === "artists" ? people.length : kind === "albums" ? records.length : saved.length;

  return (
    <div className="pb-8">
      <PageHeader title={title} actions={<BackButton fallback={paths.library} />} />
      <div className="px-4 pt-2 pb-4 md:px-6">
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder={t.library.filter}
          aria-label={t.library.filter}
          maxLength={80}
          className="h-10 w-full max-w-sm rounded-full bg-surface-2 px-4 text-sm ring-1 ring-line outline-none placeholder:text-fg-3 focus:ring-accent"
        />
      </div>
      {!n && <p className="px-4 text-sm text-fg-2 md:px-6">{t.library.noMatch}</p>}
      {kind === "playlists" && (
        <ul className={DENSE_GRID}>
          {own.map((p) => (
            <li key={p.id}>
              <Link to={paths.playlist(p.id)} className="group flex flex-col gap-2">
                <Cover kind="playlist" tracks={p.tracks} iconSize={26} className="aspect-square w-full rounded-[14px]" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{p.name}</span>
                  <span className="block truncate text-xs text-fg-2">{t.common.tracks(p.tracks.length)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {kind === "artists" && <ArtistGrid dense artists={people.map((a) => ({ id: a.id, name: a.name, info: "", thumb: a.thumb, art: a.art }))} />}
      {kind === "albums" && (
        <AlbumGrid dense albums={records.map((a) => ({ id: a.id, title: a.title, artist: a.artist, year: a.year, thumb: a.thumb, art: a.art }))} />
      )}
      {kind === "saved" && <PlaylistGrid dense playlists={saved.map((p) => ({ id: p.id, title: p.title, info: p.author, thumb: p.thumb, art: p.art }))} />}
    </div>
  );
}
