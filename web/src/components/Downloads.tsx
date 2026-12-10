import { ArrowCircleDownIcon, CheckCircleIcon, CloudCheckIcon, DownloadSimpleIcon, StopIcon } from "@phosphor-icons/react";
import { useMemo } from "react";
import { create } from "zustand";
import { useT } from "../i18n";
import { cn } from "../lib/format";
import type { Track } from "../lib/types";
import {
  collectionKey,
  estimateBytes,
  isPersonal,
  toMb,
  usedBytes,
  useDownloads,
  type OfflineCollection,
} from "../stores/downloads";
import { isServerFile, serverCopyOf, serverFileOf, useServerFiles } from "../stores/serverFiles";
import { IconButton } from "./IconButton";
import { Modal } from "./Modal";

/**
 * The downloads' pieces on the other pages: the question before an album or a playlist is downloaded (how much space
 * it takes) or removed, the button on those pages, the mark on a downloaded track's row, the progress line.
 */

type Collection = Omit<OfflineCollection, "ids" | "at" | "key">;

interface Ask {
  kind: "download" | "remove";
  name: string;
  tracks: Track[];
  collection: Collection;
  album?: { title: string; artist: string };
}

const useAsk = create<{ ask: Ask | null }>(() => ({ ask: null }));

export const askDownload = (ask: Omit<Ask, "kind">) => useAsk.setState({ ask: { ...ask, kind: "download" } });
export const askRemoveDownloads = (ask: Omit<Ask, "kind">) => useAsk.setState({ ask: { ...ask, kind: "remove" } });

export function DownloadDialog() {
  const ask = useAsk((s) => s.ask);
  const entries = useDownloads((s) => s.entries);
  const collections = useDownloads((s) => s.collections);
  const quota = useDownloads((s) => s.settings.quotaMb);
  const t = useT();
  const close = () => useAsk.setState({ ask: null });
  if (!ask) return null;

  const fresh = ask.tracks.filter((x) => !entries[x.id]);
  const already = ask.tracks.length - fresh.length;
  const need = toMb(fresh.reduce((n, x) => n + estimateBytes(x), 0));
  const used = toMb(usedBytes(entries));
  // Removing: the tracks not in another downloaded album or playlist.
  const key = collectionKey(ask.collection.kind, ask.collection.id);
  const elsewhere = new Set(Object.values(collections).filter((c) => c.key !== key).flatMap((c) => c.ids));
  const going = ask.tracks.filter((x) => entries[x.id] && !elsewhere.has(x.id));
  const freed = toMb(going.reduce((n, x) => n + (entries[x.id]?.bytes ?? 0), 0));

  const confirm = () => {
    close();
    if (ask.kind === "download") void useDownloads.getState().download(ask.tracks, ask.collection, ask.album);
    else void useDownloads.getState().removeCollection(key);
  };

  return (
    <Modal open onClose={close} title={ask.kind === "download" ? t.downloads.askTitle(ask.name) : t.downloads.removeAskTitle(ask.name)}>
      <div className="flex flex-col gap-4">
        {ask.kind === "download" ? (
          <div className="flex flex-col gap-1.5 text-sm text-fg-2">
            <p className="text-fg">
              {t.downloads.askBody(fresh.length, need)} {already > 0 && t.downloads.askAlready(already)}
            </p>
            <p>{t.downloads.askSpace(used, quota)}</p>
            {used + need > quota && <p className="text-danger">{t.downloads.askOver}</p>}
          </div>
        ) : (
          <p className="text-sm text-fg-2">{t.downloads.removeAskBody(going.length, freed)}</p>
        )}
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={confirm}
            className={cn(
              "flex h-11 items-center justify-center rounded-full text-[15px] font-semibold transition-transform active:scale-[0.98]",
              ask.kind === "download" ? "bg-accent text-accent-ink" : "bg-danger text-white",
            )}
          >
            {ask.kind === "download" ? t.downloads.confirm : t.downloads.removeConfirm}
          </button>
          <button
            type="button"
            onClick={close}
            className="flex h-11 items-center justify-center rounded-full text-[15px] font-medium text-fg-2 hover:bg-surface-3 hover:text-fg"
          >
            {t.common.cancel}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * An album's or a playlist's download button: asks before downloading (with the space it takes); once everything in
 * it is downloaded, asks before removing. Downloading meanwhile, it says how far it is.
 */
export function DownloadButton({ tracks, collection, album }: { tracks: Track[]; collection: Collection; album?: { title: string; artist: string } }) {
  const t = useT();
  const supported = useDownloads((s) => s.supported);
  const ids = useMemo(() => new Set(tracks.map((x) => x.id)), [tracks]);
  const done = useDownloads((s) => tracks.filter((x) => s.entries[x.id]).length);
  const busy = useDownloads((s) => !!s.active && (ids.has(s.active.id) || s.queue.some((j) => ids.has(j.track.id))));
  const saved = useDownloads((s) => !!s.collections[collectionKey(collection.kind, collection.id)]);
  if (!supported || !tracks.length) return null;
  const all = done === tracks.length;
  const label = all && saved ? t.downloads.removeX(collection.name) : t.downloads.downloadX(collection.name);
  return (
    <IconButton
      label={done > 0 && !all ? `${label} (${t.downloads.partly(done, tracks.length)})` : label}
      size="lg"
      active={all}
      onClick={() =>
        all && saved
          ? askRemoveDownloads({ name: collection.name, tracks, collection, album })
          : askDownload({ name: collection.name, tracks, collection, album })
      }
    >
      {all ? (
        <CheckCircleIcon size={26} weight="fill" />
      ) : (
        <DownloadSimpleIcon size={24} className={cn(busy && "animate-pulse")} />
      )}
      {done > 0 && !all && (
        <span className="absolute -right-0.5 -bottom-0.5 rounded-full bg-surface-3 px-1 font-mono text-[10px] leading-4 text-fg-2 tabular-nums">
          {done}
        </span>
      )}
    </IconButton>
  );
}

/**
 * The track playing's download button (the desktop player bar): downloads it; once downloaded, a tick that removes the
 * download. Nothing for your own files, which are on this device already.
 */
export function TrackDownloadButton({ track, className }: { track: Track | null; className?: string }) {
  const t = useT();
  const supported = useDownloads((s) => s.supported);
  const downloaded = useDownloads((s) => !!track && !!s.entries[track.id] && !s.missing.has(track.id));
  const busy = useDownloads((s) => !!track && (s.active?.id === track.id || s.queue.some((j) => j.track.id === track.id)));
  if (!supported || !track || isPersonal(track.id)) return null;
  return (
    <IconButton
      label={downloaded ? t.downloads.remove : t.downloads.download}
      size="sm"
      active={downloaded}
      className={className}
      onClick={() =>
        downloaded ? void useDownloads.getState().remove([track.id]) : busy ? undefined : void useDownloads.getState().download([track])
      }
    >
      {downloaded ? (
        <CheckCircleIcon size={19} weight="fill" />
      ) : (
        <DownloadSimpleIcon size={19} className={cn(busy && "animate-pulse")} />
      )}
    </IconButton>
  );
}

/** The marks on a track's row: on the server (a file there, a file of your own's copy, a YouTube track saved there), downloaded here. */
export function DownloadedMark({ track }: { track: Track }) {
  const t = useT();
  const id = track.id;
  const on = useDownloads((s) => !!s.entries[id]);
  const missing = useDownloads((s) => s.missing.has(id));
  const onServer = useServerFiles((s) =>
    isServerFile(id) ? true : isPersonal(id) ? !!serverCopyOf(track, s) : !!serverFileOf(id, s.files),
  );
  return (
    <>
      {onServer && (
        <CloudCheckIcon size={14} weight="fill" role="img" aria-label={t.serverFiles.onServer} className="shrink-0 text-accent-text">
          <title>{t.serverFiles.onServer}</title>
        </CloudCheckIcon>
      )}
      {on && <DownloadedIcon missing={missing} />}
    </>
  );
}

function DownloadedIcon({ missing }: { missing: boolean }) {
  const t = useT();
  return (
    <ArrowCircleDownIcon
      size={14}
      weight="fill"
      role="img"
      aria-label={missing ? t.downloads.missing : t.downloads.downloaded}
      className={cn("shrink-0", missing ? "text-fg-3" : "text-accent-text")}
    >
      <title>{missing ? t.downloads.missing : t.downloads.downloaded}</title>
    </ArrowCircleDownIcon>
  );
}

const mb = (bytes: number) => (bytes / (1024 * 1024)).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** What's downloading now, and a way to stop: Settings and the Offline page. */
export function DownloadProgress({ className }: { className?: string }) {
  const t = useT();
  const active = useDownloads((s) => s.active);
  const waiting = useDownloads((s) => s.queue.length);
  if (!active) return null;
  const pct = active.total > 0 ? Math.min(100, Math.round((active.bytes / active.total) * 100)) : null;
  return (
    <div className={cn("flex items-center gap-3 rounded-[14px] bg-surface-1 p-3 ring-1 ring-line", className)} role="status">
      <DownloadSimpleIcon size={18} className="shrink-0 animate-pulse text-accent-text" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{t.downloads.progress(active.title, pct)}</p>
        <p className="text-xs text-fg-2">
          {active.bytes > 0 && (
            <span className="font-mono tabular-nums">
              {mb(active.bytes)}
              {active.total > 0 ? ` / ${mb(active.total)}` : ""} MB
            </span>
          )}
          {active.bytes > 0 && waiting > 0 && " · "}
          {waiting > 0 && t.downloads.waiting(waiting)}
        </p>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-3">
          <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct ?? 0}%` }} />
        </div>
      </div>
      <button
        type="button"
        onClick={() => void useDownloads.getState().cancelAll()}
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-surface-2 px-3 text-sm font-medium ring-1 ring-line hover:bg-surface-3"
      >
        <StopIcon size={14} weight="fill" /> {t.downloads.stopAll}
      </button>
    </div>
  );
}
