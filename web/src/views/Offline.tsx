import { CloudArrowDownIcon, CloudIcon, EyeSlashIcon, FileAudioIcon, MicrophoneStageIcon, PlayIcon, PlaylistIcon, ShuffleIcon, VinylRecordIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Artwork } from "../components/Artwork";
import { DownloadProgress } from "../components/Downloads";
import { IconButton, PlayDisc } from "../components/IconButton";
import { EmptyState, PageHeader, Section } from "../components/Page";
import { ScrollRow, SeeAll } from "../components/ScrollRow";
import { TrackList } from "../components/TrackList";
import { useT } from "../i18n";
import { api } from "../lib/api";
import { cn, shuffled } from "../lib/format";
import { paths } from "../lib/routes";
import type { Track } from "../lib/types";
import { usePlayer } from "../player/player";
import {
  albumsOf,
  artistsOf,
  inOrder,
  ownFiles,
  personalEntries,
  personalTrack,
  playlistEntries,
  toMb,
  usedBytes,
  useDownloads,
} from "../stores/downloads";
import { useFileMeta } from "../stores/fileMeta";
import { serverEntries, serverTrack, useServerFiles } from "../stores/serverFiles";
import { useLibrary } from "../stores/library";
import { openSettings } from "../stores/system";

const TOP = 5;

/** Your plays of each track, by id: for "most played offline". Fetched again when your plays change. */
export function usePlayCounts(): Map<string, number> {
  const version = useLibrary((s) => s.playsVersion);
  const [counts, setCounts] = useState<Map<string, number>>(() => new Map());
  useEffect(() => {
    const ctrl = new AbortController();
    api
      .plays(undefined, undefined, ctrl.signal)
      .then((plays) => {
        if (!ctrl.signal.aborted && Array.isArray(plays)) setCounts(new Map(plays.map((p) => [p.track.id, p.count])));
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [version]);
  return counts;
}

/** A tile in the Offline page's rows: a picture (or an icon), a name, a line under it. */
export function OfflineTile({ to, art, icon, name, sub, round }: { to: string; art?: string; icon: ReactNode; name: string; sub?: string; round?: boolean }) {
  return (
    <li className="w-36 shrink-0 snap-start md:w-44">
      <Link to={to} className="group flex flex-col gap-2">
        <span className={cn("block overflow-hidden", round ? "rounded-full" : "rounded-[14px]")}>
          {art ? (
            <Artwork src={art} className="aspect-square w-full transition-transform duration-300 ease-out-expo group-hover:scale-[1.04]" />
          ) : (
            <span className="grid aspect-square w-full place-items-center bg-surface-3 text-fg-2">{icon}</span>
          )}
        </span>
        <span className={cn("min-w-0", round && "text-center")}>
          <span className="block truncate text-sm font-semibold">{name}</span>
          {sub && <span className="block truncate text-xs text-fg-2">{sub}</span>}
        </span>
      </Link>
    </li>
  );
}

/**
 * Offline: what's downloaded on this device, laid out like an artist's page. The most played, the artists, the
 * albums, the playlists (Download, always there: everything downloaded, in one list) and your own audio files.
 */
export default function Offline() {
  const t = useT();
  const entries = useDownloads((s) => s.entries);
  const collections = useDownloads((s) => s.collections);
  const personal = useDownloads((s) => s.personal);
  const listed = useDownloads((s) => s.listed);
  const tree = useDownloads((s) => s.settings.tree);
  const musicTree = useDownloads((s) => s.settings.musicTree);
  const folderOk = useDownloads((s) => s.folderOk);
  const playList = usePlayer((s) => s.playList);
  const counts = usePlayCounts();
  const meta = useFileMeta();
  // Your own files, less those taken out with Disable (listed apart, to put back).
  const shown = useMemo(() => ownFiles(personal, meta), [personal, meta]);
  const disabled = useMemo(() => ownFiles(personal, meta, false).length, [personal, meta]);
  const onServer = useServerFiles((s) => s.files);
  const serverTracks = useMemo(() => (onServer ?? []).map(serverTrack), [onServer]);

  // The person's own files, and downloads deleted by hand: read from the folder each time the page opens.
  useEffect(() => {
    void useDownloads.getState().refresh();
    void useServerFiles.getState().refresh();
  }, []);

  // Podcast episodes have their own page (Podcasts): the music's Offline lists only music.
  const all = useMemo(() => inOrder(Object.values(entries)).map((e) => e.track).filter((x) => x.kind !== "episode"), [entries]);
  // Your own files with an artist or an album (their tags, or what you wrote) join the downloads' artists and albums.
  // And the files on the server (a download of one here wins: it plays without the server).
  const files = useMemo(() => shown.map((f) => personalTrack(f, meta)), [shown, meta]);
  const copies = useServerFiles((s) => s.copies);
  // Your own files' copies on the server stay out: the file here is the same track.
  const grouped = useMemo(
    () => ({ ...serverEntries(onServer, files), ...entries, ...personalEntries(shown, meta) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- copies: serverEntries reads them from the store
    [onServer, entries, shown, meta, files, copies],
  );
  const artists = useMemo(() => artistsOf(grouped), [grouped]);
  const albums = useMemo(() => albumsOf(grouped), [grouped]);
  const playlists = useMemo(
    () => Object.values(collections).filter((c) => c.kind === "playlist").sort((a, b) => b.at - a.at),
    [collections],
  );
  const top: Track[] = useMemo(
    () =>
      all
        .filter((x) => (counts.get(x.id) ?? 0) > 0)
        .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0))
        .map(({ plays: _plays, ...x }) => x),
    [all, counts, t],
  );
  const mb = toMb(usedBytes(entries));

  return (
    <div className="pb-8">
      <PageHeader title={t.downloads.title} mobileOnly />

      <div className="relative">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-20 h-72 bg-linear-to-b from-accent-soft to-transparent" />
        <div className="relative flex flex-col items-center gap-5 px-4 pt-2 pb-6 md:flex-row md:items-end md:gap-6 md:px-6 md:pt-10">
          <span className="grid size-44 shrink-0 place-items-center rounded-[18px] bg-surface-3 text-accent-text shadow-[0_24px_60px_rgb(0_0_0/0.4)] md:size-52">
            <CloudArrowDownIcon size={72} weight="fill" />
          </span>
          <div className="flex min-w-0 flex-col items-center gap-2 text-center md:items-start md:text-left">
            <h1 className="text-[28px] leading-[1.1] font-bold tracking-tight md:text-5xl lg:text-6xl">{t.downloads.title}</h1>
            <p className="font-mono text-[13px] text-fg-2">{t.downloads.summary(all.length, mb)}</p>
          </div>
        </div>
      </div>

      {all.length > 0 && (
        <div className="flex items-center gap-2 px-4 pb-4 md:px-6">
          <PlayDisc label={t.common.playX(t.downloads.all)} px={56} onClick={() => playList(all, 0)}>
            <PlayIcon size={24} weight="fill" />
          </PlayDisc>
          <IconButton label={t.collection.shuffle} size="lg" onClick={() => playList(shuffled(all), 0)}>
            <ShuffleIcon size={24} />
          </IconButton>
        </div>
      )}

      {tree && !folderOk && (
        <button
          type="button"
          onClick={openSettings}
          className="mx-4 mb-4 flex items-start gap-2 rounded-[14px] bg-surface-2 p-3 text-left text-sm text-danger md:mx-6"
        >
          <WarningCircleIcon size={18} className="mt-px shrink-0" /> {t.downloads.folderGone}
        </button>
      )}

      <DownloadProgress className="mx-4 mb-4 md:mx-6" />

      {!all.length && !files.length && !serverTracks.length && (
        <EmptyState icon={<CloudArrowDownIcon size={28} />} title={t.downloads.empty} body={t.downloads.emptyBody} />
      )}

      {top.length > 0 && (
        <Section
          title={t.downloads.mostPlayed}
          className="pt-2"
          action={top.length > TOP ? <SeeAll to={paths.offlineList("top")} /> : undefined}
        >
          <div className="px-2 md:px-3">
            <TrackList tracks={top.slice(0, TOP)} context={top} header={false} showAlbum={false} />
          </div>
        </Section>
      )}

      {artists.length > 0 && (
        <ScrollRow title={t.downloads.artists}>
          {artists.map((a) => (
            <OfflineTile
              key={a.key}
              round
              to={paths.offlineList("artist", a.key)}
              art={a.art}
              icon={<MicrophoneStageIcon size={40} />}
              name={a.name}
              sub={t.common.tracks(a.entries.length)}
            />
          ))}
        </ScrollRow>
      )}

      {albums.length > 0 && (
        <ScrollRow title={t.downloads.albums}>
          {albums.map((a) => (
            <OfflineTile
              key={a.key}
              to={paths.offlineList("album", a.key)}
              art={a.art}
              icon={<VinylRecordIcon size={40} />}
              name={a.name}
              sub={a.sub}
            />
          ))}
        </ScrollRow>
      )}

      {(all.length > 0 || files.length > 0 || disabled > 0 || serverTracks.length > 0) && (
        <ScrollRow title={t.downloads.playlists}>
          {all.length > 0 && (
            <OfflineTile
              to={paths.offlineList("all")}
              icon={<CloudArrowDownIcon size={40} weight="fill" className="text-accent-text" />}
              name={t.downloads.all}
              sub={t.common.tracks(all.length)}
            />
          )}
          {/* Your own audio files: a list of their own, like the downloads. */}
          {files.length > 0 && (
            <OfflineTile
              to={paths.offlineList("files")}
              icon={<FileAudioIcon size={40} weight="fill" className="text-accent-text" />}
              name={t.downloads.yourFiles}
              sub={t.common.tracks(files.length)}
            />
          )}
          {serverTracks.length > 0 && (
            <OfflineTile
              to={paths.offlineList("server")}
              icon={<CloudIcon size={40} weight="fill" className="text-accent-text" />}
              name={t.serverFiles.onServer}
              sub={t.common.tracks(serverTracks.length)}
            />
          )}
          {disabled > 0 && (
            <OfflineTile
              to={paths.offlineList("hidden")}
              icon={<EyeSlashIcon size={40} className="text-fg-2" />}
              name={t.downloads.disabled}
              sub={t.common.tracks(disabled)}
            />
          )}
          {playlists.map((c) => (
            <OfflineTile
              key={c.key}
              to={paths.offlineList("playlist", c.key)}
              art={playlistEntries(c, entries)[0]?.track.thumb}
              icon={<PlaylistIcon size={40} />}
              name={c.name}
              sub={t.common.tracks(playlistEntries(c, entries).length)}
            />
          ))}
        </ScrollRow>
      )}

      {(tree || musicTree) && files.length === 0 && (
        <p className="flex items-center gap-2 px-4 pt-6 text-sm text-fg-3 md:px-6">
          <FileAudioIcon size={16} /> {listed ? t.downloads.noFiles : t.downloads.reading}
        </p>
      )}
    </div>
  );
}
