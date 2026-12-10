import {
  CloudArrowUpIcon,
  DotsThreeIcon,
  DownloadSimpleIcon,
  EyeSlashIcon,
  HeartIcon,
  ListPlusIcon,
  PlaylistIcon,
  QueueIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { useState } from "react";
import { getT, useT } from "../i18n";
import type { Track } from "../lib/types";
import { usePlayer } from "../player/player";
import { useAuth } from "../stores/auth";
import { isPersonal, localSource, PERSONAL, useDownloads } from "../stores/downloads";
import { setHidden, useFileMeta } from "../stores/fileMeta";
import { useLibrary } from "../stores/library";
import { isServerFile, serverCopyOf, serverFileOf, useServerFiles } from "../stores/serverFiles";
import { toast, useUi } from "../stores/ui";
import { Action } from "./Selection";
import { Item, MenuShell, rangedSource } from "./TrackMenu";

/** Runs `step` on each in turn, one message at the end; the first failure stops and says why. */
async function eachOf<T>(items: T[], step: (x: T) => Promise<unknown>, done: (n: number) => string) {
  toast(getT().serverFiles.working);
  try {
    for (const x of items) await step(x);
    toast(done(items.length));
  } catch (err) {
    toast((err as Error).message, "error");
  }
}

/**
 * The "..." of the selection bar: what can be done with the picked tracks at once. Only what applies to at least one
 * of them, with how many when it's not all.
 */
export function SelectionMenu({ chosen, noFavorite, onRemove }: { chosen: Track[]; noFavorite?: boolean; onRemove?: (chosen: Track[]) => void }) {
  const t = useT();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const close = () => setAt(null);
  const favorites = useLibrary((s) => s.favorites);
  const d = useDownloads();
  const files = useServerFiles((s) => s.files);
  const copies = useServerFiles((s) => s.copies);
  const hidden = useFileMeta((s) => s.hidden);
  const admin = useAuth((s) => !s.user || s.user.role === "admin");

  const n = chosen.length;
  const counted = (label: string, k: number) => (k < n ? `${label} (${k})` : label);
  const run = (fn: () => void) => () => {
    close();
    fn();
  };
  const own = (id: string) => d.personal.find((f) => PERSONAL + f.uri === id);
  const isFav = (x: Track) => favorites.some((f) => f.id === x.id);
  const isDownloaded = (x: Track) => !!d.entries[x.id] && !d.missing.has(x.id);

  const notFav = chosen.filter((x) => !isFav(x));
  const fav = chosen.filter(isFav);
  const toDownload = d.supported ? chosen.filter((x) => !isPersonal(x.id) && !isDownloaded(x)) : [];
  const toUndownload = d.supported ? chosen.filter((x) => !isPersonal(x.id) && isDownloaded(x)) : [];
  const toSave = files ? chosen.filter((x) => !isPersonal(x.id) && !isServerFile(x.id) && !serverFileOf(x.id, files) && x.kind === "song") : [];
  const toUpload = files ? chosen.filter((x) => isPersonal(x.id) && !!own(x.id)?.name && !serverCopyOf(x, { files, copies })) : [];
  const onServer = files
    ? chosen.flatMap((x) => {
        const f = serverFileOf(x.id, files);
        return f && (f.mine || admin) ? [f] : [];
      })
    : [];
  const toHide = chosen.flatMap((x) => {
    const path = isPersonal(x.id) ? own(x.id)?.path : undefined;
    return path && !hidden[path] ? [path] : [];
  });

  const upload = (x: Track) => {
    const src = localSource(x.id);
    const name = own(x.id)?.name;
    if (!src || !name) return Promise.resolve();
    return rangedSource(src).then((source) => useServerFiles.getState().upload(name, source, x.id));
  };

  return (
    <>
      <Action
        icon={<DotsThreeIcon size={16} weight="bold" />}
        label={t.selection.more}
        disabled={!n}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.left, y: r.bottom + 6 });
        }}
      />
      <MenuShell at={at} onClose={close} header={n ? { art: chosen[0].thumb, title: t.common.songs(n) } : null}>
        <div role="menu" aria-label={t.selection.more} className="flex flex-col">
          <Item icon={<QueueIcon size={18} />} onClick={run(() => usePlayer.getState().playNext(chosen))}>
            {t.trackMenu.playNext}
          </Item>
          <Item icon={<ListPlusIcon size={18} />} onClick={run(() => usePlayer.getState().addToQueue(chosen))}>
            {t.trackMenu.addToQueue}
          </Item>
          <div className="mx-3 my-1 h-px bg-line" />
          <Item icon={<PlaylistIcon size={18} />} onClick={run(() => useUi.getState().openAddToPlaylist(chosen))}>
            {t.trackMenu.addToPlaylist}
          </Item>
          {!noFavorite && notFav.length > 0 && (
            <Item icon={<HeartIcon size={18} />} onClick={run(() => void useLibrary.getState().addFavorites(notFav))}>
              {counted(t.common.addToFavorites, notFav.length)}
            </Item>
          )}
          {!noFavorite && fav.length > 0 && (
            <Item icon={<HeartIcon size={18} weight="fill" />} onClick={run(() => void useLibrary.getState().removeFavorites(fav.map((x) => x.id)))}>
              {counted(t.common.removeFromFavorites, fav.length)}
            </Item>
          )}
          {toDownload.length > 0 && (
            <Item icon={<DownloadSimpleIcon size={18} />} onClick={run(() => void useDownloads.getState().download(toDownload))}>
              {counted(t.downloads.download, toDownload.length)}
            </Item>
          )}
          {toUndownload.length > 0 && (
            <Item danger icon={<TrashIcon size={18} />} onClick={run(() => void useDownloads.getState().remove(toUndownload.map((x) => x.id)))}>
              {counted(t.downloads.remove, toUndownload.length)}
            </Item>
          )}
          {(toSave.length > 0 || toUpload.length > 0 || onServer.length > 0) && <div className="mx-3 my-1 h-px bg-line" />}
          {toSave.length > 0 && (
            <Item
              icon={<CloudArrowUpIcon size={18} />}
              onClick={run(() => void eachOf(toSave, (x) => useServerFiles.getState().save(x), (k) => t.serverFiles.saved(t.common.songs(k))))}
            >
              {counted(t.serverFiles.save, toSave.length)}
            </Item>
          )}
          {toUpload.length > 0 && (
            <Item icon={<CloudArrowUpIcon size={18} />} onClick={run(() => void eachOf(toUpload, upload, (k) => t.serverFiles.uploaded(t.common.songs(k))))}>
              {counted(t.serverFiles.upload, toUpload.length)}
            </Item>
          )}
          {onServer.length > 0 && (
            <Item
              danger
              icon={<TrashIcon size={18} />}
              onClick={run(() => {
                if (!window.confirm(t.serverFiles.confirmRemove(t.common.songs(onServer.length)))) return;
                void eachOf(onServer, (f) => useServerFiles.getState().remove(f.id), (k) => t.serverFiles.removed(t.common.songs(k)));
              })}
            >
              {counted(t.serverFiles.remove, onServer.length)}
            </Item>
          )}
          {toHide.length > 0 && (
            <Item
              icon={<EyeSlashIcon size={18} />}
              onClick={run(() => {
                for (const path of toHide) setHidden(path, true);
                toast(t.downloads.fileDisabled(t.common.songs(toHide.length)));
              })}
            >
              {counted(t.downloads.disableFile, toHide.length)}
            </Item>
          )}
          {onRemove && (
            <Item danger icon={<TrashIcon size={18} />} onClick={run(() => onRemove(chosen))}>
              {t.selection.remove}
            </Item>
          )}
        </div>
      </MenuShell>
    </>
  );
}
