import { CloudArrowDownIcon, CloudIcon, EyeSlashIcon, FileAudioIcon, PencilSimpleIcon, PlayIcon, ShuffleIcon, TrashIcon } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { Artwork } from "../components/Artwork";
import { askRemoveDownloads } from "../components/Downloads";
import { IconButton, PlayDisc } from "../components/IconButton";
import { OfflineAlbumDialog } from "../components/OfflineAlbumDialog";
import { BackButton, EmptyState, PageHeader } from "../components/Page";
import { TrackList } from "../components/TrackList";
import { useT } from "../i18n";
import { shuffled } from "../lib/format";
import { paths, type OfflineKind } from "../lib/routes";
import type { Track } from "../lib/types";
import { usePlayer } from "../player/player";
import { albumsOf, artistsOf, inOrder, isPersonal, ownFiles, personalEntries, personalTrack, toMb, useDownloads } from "../stores/downloads";
import { serverEntries, serverTrack, useServerFiles } from "../stores/serverFiles";
import { useFileMeta } from "../stores/fileMeta";
import { usePlayCounts } from "./Offline";

/**
 * One of the Offline page's lists, plain: an artist's downloads, an album's, a playlist's, Download (all of them),
 * the most played, your own files. Opens without a connection, like the rest of Offline.
 */
export default function OfflineList() {
  const { kind = "all", key = "" } = useParams<{ kind: OfflineKind; key: string }>();
  const t = useT();
  const entries = useDownloads((s) => s.entries);
  const collections = useDownloads((s) => s.collections);
  const personal = useDownloads((s) => s.personal);
  const listed = useDownloads((s) => s.listed);
  const playList = usePlayer((s) => s.playList);
  const counts = usePlayCounts();
  const meta = useFileMeta();
  const onServer = useServerFiles((s) => s.files);
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if ((kind === "files" || kind === "hidden" || kind === "artist" || kind === "album") && !listed) void useDownloads.getState().refresh();
  }, [kind, listed]);

  const { title, sub, art, tracks, collection, own } = useMemo(() => {
    const none = {
      title: "",
      sub: "",
      art: "",
      tracks: [] as Track[],
      collection: null as string | null,
      /** An album made only of your own files: it can be renamed and given a cover. */
      own: null as { artist: string; paths: string[] } | null,
    };
    if (kind === "all") return { ...none, title: t.downloads.all, sub: t.downloads.allBody, tracks: inOrder(Object.values(entries)).map((e) => e.track).filter((x) => x.kind !== "episode") };
    if (kind === "files") return { ...none, title: t.downloads.yourFiles, sub: t.downloads.fileTrack, tracks: ownFiles(personal, meta).map((f) => personalTrack(f, meta)) };
    if (kind === "server") return { ...none, title: t.serverFiles.onServer, sub: t.serverFiles.onServerBody, tracks: (onServer ?? []).map(serverTrack) };
    if (kind === "hidden") return { ...none, title: t.downloads.disabled, sub: t.downloads.disabledBody, tracks: ownFiles(personal, meta, false).map((f) => personalTrack(f, meta)) };
    if (kind === "top") {
      const top = Object.values(entries)
        .map((e) => e.track)
        .filter((x) => (counts.get(x.id) ?? 0) > 0)
        .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0))
        .map(({ plays: _plays, ...x }) => x);
      return { ...none, title: t.downloads.mostPlayed, tracks: top };
    }
    // Artists and albums of your own files too (stores/fileMeta), as on the Offline page.
    const grouped =
      kind === "artist" || kind === "album" ? { ...serverEntries(onServer, ownFiles(personal, meta).map((f) => personalTrack(f, meta))), ...entries, ...personalEntries(ownFiles(personal, meta), meta) } : entries;
    if (kind === "artist") {
      const g = artistsOf(grouped).find((a) => a.key === key);
      return g ? { ...none, title: g.name, art: g.art, tracks: g.entries.map((e) => e.track) } : { ...none, title: key };
    }
    if (kind === "album") {
      const g = albumsOf(grouped).find((a) => a.key === key);
      const c = Object.values(collections).find((x) => x.kind === "album" && x.id === key);
      if (!g) return none;
      const own = g.entries.every((e) => isPersonal(e.track.id)) ? { artist: g.entries[0]?.album?.artist ?? "", paths: g.entries.map((e) => e.path) } : null;
      const removed = Object.values(c?.removed ?? {}).filter((x) => !entries[x.id]);
      return { ...none, title: g.name, sub: g.sub ?? "", art: g.art, tracks: [...g.entries.map((e) => e.track), ...removed], collection: c?.key ?? null, own };
    }
    const c = collections[key];
    if (!c) return none;
    // Its tracks in order, those whose download was removed too (grey).
    const tracks = c.ids.map((id) => entries[id]?.track ?? c.removed?.[id]).filter((x): x is Track => !!x);
    return { ...none, title: c.name, tracks, collection: c.key };
  }, [kind, key, entries, collections, personal, meta, counts, t, onServer]);

  const mb = toMb(tracks.reduce((n, x) => n + (entries[x.id]?.bytes ?? 0), 0));
  const c = collection ? collections[collection] : undefined;
  // Removed downloads still in the list: grey, with "Download" and "Remove from this list" in their menu.
  const gone = useMemo(() => {
    const ids = new Set(Object.keys(c?.removed ?? {}).filter((id) => !entries[id]));
    return ids.size && c ? { ids, forget: (track: Track) => useDownloads.getState().forget(c.key, track.id) } : undefined;
  }, [c, entries]);
  const playable = gone ? tracks.filter((x) => !gone.ids.has(x.id)) : tracks;

  return (
    <div className="pb-8">
      <PageHeader title={title} actions={<BackButton fallback={paths.offline} />} />

      <div className="relative flex flex-col items-center gap-5 px-4 pt-2 pb-6 md:flex-row md:items-end md:gap-6 md:px-6 md:pt-6">
        {art ? (
          <Artwork src={art} iconSize={56} className="size-40 shrink-0 rounded-[18px] shadow-[0_24px_60px_rgb(0_0_0/0.4)] md:size-48" />
        ) : (
          <span className="grid size-40 shrink-0 place-items-center rounded-[18px] bg-surface-3 text-accent-text md:size-48">
            {kind === "hidden" ? <EyeSlashIcon size={56} /> : kind === "files" ? <FileAudioIcon size={56} /> : kind === "server" ? <CloudIcon size={56} weight="fill" /> : <CloudArrowDownIcon size={56} weight="fill" />}
          </span>
        )}
        <div className="flex min-w-0 flex-col items-center gap-2 text-center md:items-start md:text-left">
          <h1 className="max-w-full text-[28px] leading-[1.1] font-bold tracking-tight break-words md:text-5xl">{title}</h1>
          {sub && <p className="text-sm text-fg-2">{sub}</p>}
          <p className="font-mono text-[13px] text-fg-2">
            {kind === "files" || kind === "hidden" ? t.common.tracks(tracks.length) : t.downloads.summary(tracks.length, mb)}
          </p>
        </div>
      </div>

      {tracks.length > 0 && (
        <div className="flex items-center gap-2 px-4 pb-4 md:px-6">
          <PlayDisc label={t.common.playX(title)} px={56} onClick={() => playList(playable, 0)}>
            <PlayIcon size={24} weight="fill" />
          </PlayDisc>
          <IconButton label={t.collection.shuffle} size="lg" onClick={() => playList(shuffled(playable), 0)}>
            <ShuffleIcon size={24} />
          </IconButton>
          {own && (
            <IconButton label={t.downloads.editAlbum} size="lg" onClick={() => setEditing(true)}>
              <PencilSimpleIcon size={22} />
            </IconButton>
          )}
          {c && (
            <IconButton
              label={t.downloads.removeX(c.name)}
              size="lg"
              onClick={() =>
                askRemoveDownloads({ name: c.name, tracks, collection: { kind: c.kind, id: c.id, name: c.name, artist: c.artist, art: c.art } })
              }
            >
              <TrashIcon size={22} />
            </IconButton>
          )}
        </div>
      )}

      {own && (
        <OfflineAlbumDialog
          open={editing}
          onClose={() => setEditing(false)}
          albumKey={key}
          artist={own.artist}
          name={title}
          paths={own.paths}
          onSaved={(next) => next !== key && navigate(paths.offlineList("album", next), { replace: true })}
        />
      )}

      {tracks.length ? (
        <div className="px-2 md:px-3">
          <TrackList
            key={`${kind}:${key}`}
            tracks={tracks}
            gone={gone}
            selection={{}}
            showAlbum={kind !== "album" && kind !== "files" && kind !== "hidden"}
          />
        </div>
      ) : (
        <EmptyState
          icon={kind === "hidden" ? <EyeSlashIcon size={28} /> : kind === "files" ? <FileAudioIcon size={28} /> : kind === "server" ? <CloudIcon size={28} /> : <CloudArrowDownIcon size={28} />}
          title={kind === "hidden" ? t.downloads.disabled : kind === "files" ? t.downloads.yourFiles : t.downloads.empty}
          body={kind === "hidden" ? t.downloads.noDisabled : kind === "files" ? (listed ? t.downloads.noFiles : t.downloads.reading) : t.downloads.emptyBody}
        />
      )}
    </div>
  );
}
