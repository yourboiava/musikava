import { ArrowsLeftRightIcon, CircleNotchIcon, MusicNotesIcon, RadioIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router";
import { AlbumGrid } from "../components/AlbumTiles";
import { Artwork } from "../components/Artwork";
import { BackButton, EmptyState, PageHeader } from "../components/Page";
import { SelectableTrackList, Short } from "../components/Selection";
import { TrackListSkeleton } from "../components/TrackList";
import { useRemote, type Remote } from "../hooks/useRemote";
import { api } from "../lib/api";
import { useI18n, useT, type Lang } from "../i18n";
import { cn } from "../lib/format";
import { askGenreRadio, genreLabel, startGenreRadio, useLastfm } from "../lib/genres";
import { paths } from "../lib/routes";
import type { AlbumCard, AnyGenre, ArtistCard, GenreArtist, GenrePage, Track } from "../lib/types";
import { replacingRadio } from "../lib/radio";

type View = "artists" | "tracks" | "albums";

/** A YouTube Music genre (/search/genre/:id): with Last.fm, its tag's songs, artists and albums too. */
export default function Genre() {
  const { id = "" } = useParams();
  const lang = useI18n((s) => s.lang);
  // Keyed, so switching genres (or languages: names and artists come from YouTube in it) starts clean.
  return <GenreView key={`${lang}:yt:${id}`} ytId={id} lang={lang} />;
}

/** A Last.fm genre (/search/tag/:tag): with its YouTube Music genre too, when YouTube Music has one. */
export function TagGenre() {
  const { tag = "" } = useParams();
  const lang = useI18n((s) => s.lang);
  return <GenreView key={`${lang}:tag:${tag}`} tag={decodeURIComponent(tag).toLowerCase()} lang={lang} />;
}

interface MoreArtists {
  artists: GenreArtist[];
  hasMore: boolean;
}

// Artists added with "Load more", kept per genre and language: coming back from an artist shows the same long list.
const moreMemo = new Map<string, MoreArtists>();

const plain = (s: string) => s.toLowerCase().replace(/\s*[([].*?[)\]]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * One genre page for both sources: YouTube Music's genre (its artists, from its playlists, and its songs) and
 * Last.fm's tag (the most listened songs, artists and albums, by its listeners), merged and each once. Either may
 * be missing: a genre only YouTube Music lists, or only Last.fm; without a Last.fm key, YouTube Music's alone.
 */
function GenreView({ ytId, tag, lang }: { ytId?: string; tag?: string; lang: Lang }) {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const t = useT();
  const lastfm = useLastfm();
  // The other half: a YouTube genre's tag, or a tag's YouTube genre.
  const match = useRemote<AnyGenre>(`genre-match:${lang}:${ytId ?? ""}:${tag ?? ""}:${lastfm}`, () =>
    lastfm ? api.matchGenre(ytId ? { id: ytId } : { tag }) : Promise.resolve({ name: "", id: ytId ?? null, tag: tag ?? null }),
  );
  const id = ytId ?? (match.status === "ok" ? match.data.id : null);
  const tagKey = tag ?? (match.status === "ok" && lastfm ? match.data.tag : null);
  const matched = match.status !== "loading";

  const page = useRemote<GenrePage | null>(`genre:${lang}:${id ?? "-"}:${matched}`, (signal) =>
    id ? api.genre(id, signal) : matched ? Promise.resolve(null) : new Promise(() => {}),
  );
  const songs = useRemote<Track[]>(`tag-songs:${lang}:${tagKey ?? "-"}`, (signal) => (tagKey ? api.tagSongs(tagKey, signal) : Promise.resolve([])));
  const lfArtists = useRemote<ArtistCard[]>(`tag-artists:${lang}:${tagKey ?? "-"}`, (signal) =>
    tagKey ? api.tagArtists(tagKey, signal) : Promise.resolve([]),
  );
  const albums = useRemote<AlbumCard[]>(`tag-albums:${lang}:${tagKey ?? "-"}`, (signal) => (tagKey ? api.tagAlbums(tagKey, signal) : Promise.resolve([])));
  const lf = (r: Remote<unknown>) => (tagKey ? r : ({ status: "ok", data: [] } as const));

  const name =
    (page.status === "ok" && page.data?.name) ||
    (location.state as { name?: string } | null)?.name ||
    (match.status === "ok" && match.data.name) ||
    (tagKey ? genreLabel(tagKey) : t.genre.fallbackName);

  const memoKey = `${lang}:${id}`;
  const [more, setMore] = useState<MoreArtists | undefined>(() => moreMemo.get(memoKey));
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");
  const [starting, setStarting] = useState(false);

  const ytArtists = page.status === "ok" && page.data ? [...page.data.artists, ...(more?.artists ?? [])] : [];
  const hasMore = page.status === "ok" && !!page.data && (more ? more.hasMore : page.data.hasMoreArtists);
  // Last.fm's most listened first, then YouTube Music's; each artist and song once.
  const artists = mergeArtists(lfArtists.status === "ok" ? lfArtists.data : [], ytArtists);
  const tracks = mergeTracks(songs.status === "ok" ? songs.data : [], page.status === "ok" && page.data ? page.data.tracks : []);
  const albumList = albums.status === "ok" ? albums.data : [];

  const view: View = params.get("view") === "songs" ? "tracks" : params.get("view") === "albums" && tagKey ? "albums" : "artists";
  const loadingArtists = (id && page.status === "loading") || lf(lfArtists).status === "loading" || !matched;
  const loadingTracks = (id && page.status === "loading") || lf(songs).status === "loading" || !matched;
  const failed = page.status === "error" && (!tagKey || (songs.status === "error" && lfArtists.status === "error"));

  const loadMore = async () => {
    if (!id) return;
    setLoadingMore(true);
    setMoreError("");
    try {
      const next = await api.genreArtists(id, ytArtists.length);
      const known = new Set(ytArtists.map((a) => a.id));
      const merged = { artists: [...(more?.artists ?? []), ...next.artists.filter((a) => !known.has(a.id))], hasMore: next.hasMore };
      moreMemo.set(memoKey, merged);
      setMore(merged);
    } catch (e) {
      setMoreError((e as Error).message);
    } finally {
      setLoadingMore(false);
    }
  };

  const tab = (v: View, label: ReactNode, count?: string | number) => (
    <button
      type="button"
      role="tab"
      aria-selected={view === v}
      onClick={() => setParams(v === "tracks" ? { view: "songs" } : v === "albums" ? { view: "albums" } : {}, { replace: true, state: location.state })}
      className={cn(
        "h-9 rounded-full px-4 text-sm font-medium whitespace-nowrap transition-colors duration-200",
        view === v ? "bg-fg text-bg" : "bg-surface-3 text-fg-2 hover:text-fg",
      )}
    >
      {label}
      {count !== undefined && <span className="ml-1.5 font-mono text-xs opacity-60">{count}</span>}
    </button>
  );

  return (
    <div className="pb-8">
      <PageHeader title={name} actions={<BackButton fallback={paths.search} />} />

      {lastfm && tagKey && (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-3 md:px-6">
          <button
            type="button"
            disabled={starting}
            onClick={async () => {
              setStarting(true);
              await replacingRadio(() => startGenreRadio(tagKey, null));
              setStarting(false);
            }}
            className="flex h-10 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-60"
          >
            <RadioIcon size={18} weight="bold" /> {t.genres.radio}
          </button>
          <button
            type="button"
            onClick={() => askGenreRadio(tagKey)}
            className="flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium ring-1 ring-line hover:bg-surface-3"
          >
            <ArrowsLeftRightIcon size={18} /> {t.genres.towardsAnother}
          </button>
        </div>
      )}

      <div role="tablist" aria-label={t.genre.viewBy} className="flex gap-2 overflow-x-auto px-4 pt-1 pb-4 md:px-6">
        {tab("artists", <Short phone={t.genre.artistsShort} wide={t.genre.artistsTab} />, loadingArtists ? undefined : `${artists.length}${hasMore ? "+" : ""}`)}
        {tab("tracks", <Short phone={t.genre.songsShort} wide={t.genre.songsTab} />, loadingTracks ? undefined : tracks.length)}
        {tagKey && lastfm && tab("albums", t.genres.albums, albums.status === "ok" ? albumList.length : undefined)}
      </div>

      {failed && (
        <EmptyState
          icon={<WarningCircleIcon size={28} />}
          title={t.genre.openFailed}
          body={page.status === "error" ? page.message : ""}
          action={
            <button type="button" onClick={page.retry} className="mt-2 h-11 rounded-full bg-surface-3 px-6 text-sm font-medium hover:bg-surface-4">
              {t.common.retry}
            </button>
          }
        />
      )}

      {!failed && view === "artists" && (
        <>
          {artists.length > 0 && (
            <>
              <p className="px-4 pb-3 text-sm text-fg-2 md:px-6">{t.genre.pickArtist}</p>
              <ul className="grid grid-cols-2 gap-x-3 gap-y-5 px-4 sm:grid-cols-3 md:px-6 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
                {artists.map((a) => (
                  <li key={a.id}>
                    <Link to={paths.artist(a.id)} state={{ name: a.name }} className="group flex flex-col gap-2">
                      <span className="block overflow-hidden rounded-[14px]">
                        <Artwork
                          src={a.art}
                          fallback={a.thumb}
                          className="aspect-square w-full transition-transform duration-300 ease-out-expo group-hover:scale-[1.04]"
                        />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{a.name}</span>
                        {a.sub && <span className="block truncate text-xs text-fg-2">{a.sub}</span>}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          {loadingArtists && <ArtistGridSkeleton />}
          {!loadingArtists && !artists.length && <EmptyState icon={<MusicNotesIcon size={28} />} title={t.genre.noArtists} body={t.genre.noArtistsBody} />}
          {id && page.status === "ok" && (
            <div className="flex flex-col items-center gap-2 px-4 pt-8 md:px-6">
              {hasMore ? (
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                  className="flex h-11 items-center gap-2 rounded-full bg-surface-3 px-6 text-sm font-medium transition-transform hover:bg-surface-4 active:scale-[0.97] disabled:opacity-70"
                >
                  {loadingMore ? (
                    <>
                      <CircleNotchIcon size={18} className="animate-spin" /> {t.genre.loadingMore}
                    </>
                  ) : (
                    t.genre.loadMore
                  )}
                </button>
              ) : (
                ytArtists.length > (page.data?.artists.length ?? 0) && <p className="text-sm text-fg-3">{t.genre.endOfList(artists.length)}</p>
              )}
              {moreError && (
                <p role="alert" className="text-sm text-danger">
                  {moreError}
                </p>
              )}
            </div>
          )}
        </>
      )}

      {!failed && view === "tracks" && (
        <>
          {tracks.length > 0 && <SelectableTrackList key={`${id}:${tagKey}`} tracks={tracks} />}
          {loadingTracks && <TrackListSkeleton />}
          {!loadingTracks && !tracks.length && (
            // The genre's songs failed (MusicBrainz busy...): its reason, not "no songs".
            <EmptyState
              icon={songs.status === "error" ? <WarningCircleIcon size={28} /> : <MusicNotesIcon size={28} />}
              title={t.genre.noSongs}
              body={songs.status === "error" ? songs.message : t.genre.noSongsBody}
              action={
                songs.status === "error" ? (
                  <button type="button" onClick={songs.retry} className="mt-2 h-11 rounded-full bg-surface-3 px-6 text-sm font-medium hover:bg-surface-4">
                    {t.common.retry}
                  </button>
                ) : undefined
              }
            />
          )}
        </>
      )}

      {!failed && view === "albums" && (
        <>
          {albumList.length > 0 && <AlbumGrid albums={albumList} dense />}
          {albums.status === "loading" && <ArtistGridSkeleton />}
          {albums.status === "ok" && !albumList.length && <EmptyState icon={<MusicNotesIcon size={28} />} title={t.genres.nothing} body="" />}
          {albums.status === "error" && (
            <EmptyState
              icon={<WarningCircleIcon size={28} />}
              title={t.genres.nothing}
              body={albums.message}
              action={
                <button type="button" onClick={albums.retry} className="mt-2 h-11 rounded-full bg-surface-3 px-6 text-sm font-medium hover:bg-surface-4">
                  {t.common.retry}
                </button>
              }
            />
          )}
        </>
      )}
    </div>
  );
}

/** Artists of both sources as one list: id, name, cover and a line under (their hits, or YouTube Music's info). */
function mergeArtists(lastfm: ArtistCard[], youtube: GenreArtist[]) {
  const seen = new Set<string>();
  const out: { id: string; name: string; thumb: string; art: string; sub: string }[] = [];
  for (const a of lastfm) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    out.push({ id: a.id, name: a.name, thumb: a.thumb, art: a.art, sub: a.info });
  }
  for (const a of youtube) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    out.push({ id: a.id, name: a.name, thumb: a.thumb, art: a.art, sub: (a.hits ?? []).join(" · ") });
  }
  return out;
}

/** Songs of both sources, each once (the same song can be another upload). */
function mergeTracks(lastfm: Track[], youtube: Track[]): Track[] {
  const seen = new Set<string>();
  return [...lastfm, ...youtube].filter((t) => {
    const key = `${plain(t.title)}|${plain(t.artist)}`;
    if (seen.has(t.id) || seen.has(key)) return false;
    seen.add(t.id);
    seen.add(key);
    return true;
  });
}

function ArtistGridSkeleton() {
  const t = useT();
  return (
    <ul aria-label={t.common.loading} className="grid grid-cols-2 gap-x-3 gap-y-5 px-4 sm:grid-cols-3 md:px-6 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
      {Array.from({ length: 12 }, (_, i) => (
        <li key={i} className="flex flex-col gap-2">
          <span className="skeleton aspect-square w-full rounded-[14px]" />
          <span className="skeleton h-3.5 w-2/3 rounded-full" />
          <span className="skeleton h-3 w-1/2 rounded-full" />
        </li>
      ))}
    </ul>
  );
}
