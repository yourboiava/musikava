import { PlayIcon, ShuffleIcon } from "@phosphor-icons/react";
import { useCallback } from "react";
import { useLocation, useParams } from "react-router";
import { IconButton, PlayDisc } from "../components/IconButton";
import { BackButton, PageHeader } from "../components/Page";
import { VideoTile } from "../components/Shelves";
import { MoreOnScroll, usePagedSearch, type FetchPage } from "../hooks/usePagedSearch";
import { useT } from "../i18n";
import { api } from "../lib/api";
import { shuffled } from "../lib/format";
import { paths } from "../lib/routes";
import type { Track } from "../lib/types";
import { usePlayer } from "../player/player";

/**
 * An artist's videos (or live performances) in full, from their shelf's "See all", as wide tiles with the picture
 * large: YouTube Music's list first, then more found on YouTube as the list is scrolled, for as long as there are more.
 */
export default function ArtistVideos() {
  const { id = "", kind: rawKind } = useParams();
  const kind = rawKind === "live" ? "live" : "videos";
  const title = (useLocation().state as { title?: string } | null)?.title ?? "";
  const t = useT();
  const playList = usePlayer((s) => s.playList);
  const fetchPage = useCallback<FetchPage<Track>>(
    (_q, more, signal) => api.artistVideos(id, kind, more, signal).then((r) => ({ items: r.tracks, more: r.more })),
    [id, kind],
  );
  const paged = usePagedSearch(`${id}|${kind}`, fetchPage);
  const tracks = paged.items ?? [];

  return (
    <div className="pb-8">
      <PageHeader title={title} actions={<BackButton fallback={paths.artist(id)} />} />
      {tracks.length > 0 && (
        <div className="flex items-center gap-2 px-4 pt-2 pb-4 md:px-6">
          <PlayDisc label={t.common.playAll} px={56} onClick={() => playList(tracks, 0)}>
            <PlayIcon size={24} weight="fill" />
          </PlayDisc>
          <IconButton label={t.album.shuffle} size="lg" onClick={() => playList(shuffled(tracks), 0)}>
            <ShuffleIcon size={24} />
          </IconButton>
        </div>
      )}
      {paged.items === null && !paged.failed && <p className="px-4 text-sm text-fg-3 md:px-6">{t.common.loading}</p>}
      {paged.failed && <p className="px-4 text-sm text-fg-2 md:px-6">{t.podcasts.tryAgain}</p>}
      {tracks.length > 0 && (
        <ul className="grid grid-cols-1 gap-5 px-4 sm:grid-cols-2 md:px-6 lg:grid-cols-3 xl:grid-cols-4">
          {tracks.map((v, i) => (
            <VideoTile key={`${i}:${v.id}`} tracks={tracks} index={i} />
          ))}
        </ul>
      )}
      <MoreOnScroll paged={paged} />
    </div>
  );
}
