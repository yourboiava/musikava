import { PauseIcon, PlayIcon, PlusIcon, ShuffleIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { AlbumGrid } from "../components/AlbumTiles";
import { ArtistGrid } from "../components/ArtistTiles";
import { PlaylistGrid } from "../components/PlaylistTiles";
import { IconButton, PlayDisc } from "../components/IconButton";
import { BackButton, PageHeader } from "../components/Page";
import { SelectableTrackList } from "../components/Selection";
import { useRemote } from "../hooks/useRemote";
import { useI18n, useT } from "../i18n";
import { api } from "../lib/api";
import { shuffled } from "../lib/format";
import { paths } from "../lib/routes";
import type { HomeSection } from "../lib/types";
import { usePlayer } from "../player/player";
import { useLibrary } from "../stores/library";

/**
 * A Discover shelf from Home in full (a chart, the Weekly Mix, a mood, new releases). From Ernani1234/musike#54: the
 * items come with the link (route state), shown at once; a shelf with a page on YouTube Music (`more`) is then read
 * there in full, past the first ones. The last shelf opened is kept for the tab: reloaded, or come back to without
 * its state, it shows that one (Home only when there's none).
 */
const KEPT = "musikava:discover-section";

function keptSection(): HomeSection | undefined {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEPT) ?? "null") as HomeSection | null;
    return s && typeof s.title === "string" && Array.isArray(s.items) ? s : undefined;
  } catch {
    return undefined;
  }
}

function keepSection(section: HomeSection) {
  try {
    sessionStorage.setItem(KEPT, JSON.stringify(section));
  } catch {
    /* too large, or no storage: reloaded, it goes back to Home */
  }
}

export default function SectionDetail() {
  const location = useLocation();
  const navigate = useNavigate();
  const t = useT();
  const lang = useI18n((s) => s.lang);
  const passed = (location.state as { section?: HomeSection } | null)?.section;
  const given = passed ?? keptSection();
  useEffect(() => {
    if (passed) keepSection(passed);
  }, [passed]);
  const more = given?.more;
  const full = useRemote<HomeSection | null>(more ? `discover-more:${lang}:${more.browseId}~${more.params ?? ""}` : "discover-more:none", (signal) =>
    more ? api.discoverMore(more, signal) : Promise.resolve(null),
  );
  // The page's own list once it's there, if it holds more of the same; else the shelf as it came.
  const section =
    given && full.status === "ok" && full.data && full.data.kind === given.kind && full.data.items.length > given.items.length
      ? ({ ...given, items: full.data.items } as HomeSection)
      : given;
  const playList = usePlayer((s) => s.playList);
  const toggle = usePlayer((s) => s.toggle);
  const queue = usePlayer((s) => s.queue);
  const status = usePlayer((s) => s.status);
  const createPlaylist = useLibrary((s) => s.createPlaylist);
  const [saving, setSaving] = useState(false);

  if (!section) return <Navigate to={paths.home} replace />;

  const tracks = section.kind === "tracks" ? section.items : [];
  const isThisPlaying = tracks.length > 0 && queue.length === tracks.length && queue.every((q, i) => q.id === tracks[i]?.id);
  const playing = isThisPlaying && (status === "playing" || status === "loading");

  return (
    <div className="pb-8">
      <PageHeader title={section.title} actions={<BackButton fallback={paths.home} />} />

      {tracks.length > 0 && (
        <div className="flex items-center gap-2 px-4 pt-2 pb-4 md:px-6">
          <PlayDisc label={playing ? t.common.pause : t.common.playAll} px={56} onClick={() => (isThisPlaying ? toggle() : playList(tracks, 0))}>
            {playing ? <PauseIcon size={24} weight="fill" /> : <PlayIcon size={24} weight="fill" />}
          </PlayDisc>
          <IconButton label={t.album.shuffle} size="lg" onClick={() => playList(shuffled(tracks), 0)}>
            <ShuffleIcon size={24} />
          </IconButton>
          {/* A shelf only lives on Home (the Weekly Mix changes every week): kept as a playlist of your own. */}
          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              const p = await createPlaylist(section.title, tracks);
              setSaving(false);
              if (p) navigate(paths.playlist(p.id));
            }}
            className="ml-1 flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium ring-1 ring-line transition-colors hover:bg-surface-3 disabled:opacity-50"
          >
            <PlusIcon size={18} /> {t.home.saveAsPlaylist}
          </button>
        </div>
      )}

      {(more || section.genreId) && (
        <div className="flex flex-wrap items-center gap-3 px-4 pb-3 text-sm text-fg-2 md:px-6">
          {more && full.status === "loading" && <span>{t.home.loadingAll}</span>}
          {more && full.status === "error" && (
            <span>
              {full.message}{" "}
              <button type="button" onClick={full.retry} className="font-medium text-fg underline-offset-2 hover:underline">
                {t.common.retry}
              </button>
            </span>
          )}
          {section.genreId && (
            <Link to={paths.genre(section.genreId)} state={{ name: section.title }} className="font-medium text-fg underline-offset-2 hover:underline">
              {t.home.openMood(section.title)}
            </Link>
          )}
        </div>
      )}

      {section.kind === "tracks" && <SelectableTrackList tracks={section.items} numbered />}
      {section.kind === "playlists" && <PlaylistGrid playlists={section.items} />}
      {section.kind === "albums" && <AlbumGrid albums={section.items} />}
      {section.kind === "artists" && <ArtistGrid artists={section.items} />}
    </div>
  );
}
