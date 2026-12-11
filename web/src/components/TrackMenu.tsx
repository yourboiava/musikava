import {
  ArrowsLeftRightIcon,
  ArrowSquareOutIcon,
  CheckSquareIcon,
  CloudArrowUpIcon,
  DownloadSimpleIcon,
  HeartIcon,
  ListPlusIcon,
  MicrophoneStageIcon,
  PencilSimpleIcon,
  VinylRecordIcon,
  PlayIcon,
  PlaylistIcon,
  QueueIcon,
  RadioIcon,
  EraserIcon,
  EyeIcon,
  EyeSlashIcon,
  ShareNetworkIcon,
  TrashIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import { startRadio } from "../lib/radio";
import { askGenreRadio, useLastfm } from "../lib/genres";
import { share } from "../lib/share";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { MD, useMediaQuery } from "../hooks/useMediaQuery";
import { useSwipeDown } from "../hooks/useSwipeDown";
import { getT, useT } from "../i18n";
import type { Track } from "../lib/types";
import { cn } from "../lib/format";
import { paths } from "../lib/routes";
import { usePlayer } from "../player/player";
import { isPersonal, localSource, PERSONAL, personalTrack, useDownloads } from "../stores/downloads";
import { useAuth } from "../stores/auth";
import { isServerFile, serverCopyOf, serverFileOf, useServerFiles } from "../stores/serverFiles";
import { metaOf, setHidden, useFileMeta } from "../stores/fileMeta";
import { useLibrary } from "../stores/library";
import { useRooms } from "../stores/rooms";
import type { UploadSource } from "../lib/api";
import { toast, useUi } from "../stores/ui";
import { Artwork } from "./Artwork";
import { openDeleteFile, openFileInfo } from "./FileInfoDialog";

export function Item({ icon, children, onClick, danger }: { icon: ReactNode; children: ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] transition-colors md:py-2 md:text-sm",
        "hover:bg-surface-3 focus-visible:bg-surface-3",
        danger ? "text-danger" : "text-fg",
      )}
    >
      <span className={cn("shrink-0", danger ? "text-danger" : "text-fg-2")}>{icon}</span>
      {children}
    </button>
  );
}

/** A YouTube track kept on the server, for every account. */
async function saveOnServer(track: Track) {
  const t = getT();
  toast(t.serverFiles.working);
  try {
    await useServerFiles.getState().save(track);
    toast(t.serverFiles.saved(track.title));
  } catch (err) {
    toast((err as Error).message, "error");
  }
}

/**
 * The file behind a play address, read a piece at a time with Range (every platform's address answers it), so a big
 * file is never whole in memory. An address that ignores Range: read whole once.
 */
export async function rangedSource(src: string): Promise<UploadSource> {
  const head = await fetch(src, { headers: { Range: "bytes=0-0" }, cache: "no-store" });
  const total = Number(/\/(\d+)$/.exec(head.headers.get("content-range") ?? "")?.[1]);
  if (head.status !== 206 || !Number.isFinite(total)) {
    const whole = head.status === 206 ? await (await fetch(src, { cache: "no-store" })).blob() : await head.blob();
    return { size: whole.size, read: async (at, n) => whole.slice(at, at + n) };
  }
  void head.body?.cancel().catch(() => {});
  return {
    size: total,
    async read(at, n) {
      const res = await fetch(src, { headers: { Range: `bytes=${at}-${Math.min(at + n, total) - 1}` }, cache: "no-store" });
      if (res.status !== 206) throw new Error(getT().serverFiles.readFailed);
      return res.blob();
    },
  };
}

/**
 * A file of your own on this device, sent to the server: its bytes through the address the player uses, then what you
 * changed in Edit info and its album's cover, so the server's copy is the file as you see it, not as its tags say.
 */
export async function sendOwnFile(id: string): Promise<void> {
  const f = useDownloads.getState().personal.find((x) => PERSONAL + x.uri === id);
  const src = localSource(id);
  if (!f || !src) return;
  const sent = await useServerFiles.getState().upload(f.name, await rangedSource(src), id);
  const meta = useFileMeta.getState();
  if (meta.edits[f.path]) await useServerFiles.getState().edit(sent.id, metaOf(f.path, meta));
  const track = personalTrack(f, meta);
  if (track.art) await useServerFiles.getState().setCover(sent.id, track.art);
}

async function uploadOwn(id: string, title: string) {
  const t = getT();
  toast(t.serverFiles.working);
  try {
    await sendOwnFile(id);
    toast(t.serverFiles.uploaded(title));
  } catch (err) {
    toast((err as Error).message, "error");
  }
}

async function removeFromServer(id: string, title: string) {
  const t = getT();
  // Awaited: in the light app Tauri's confirm answers with a promise (always "true" unawaited).
  if (!(await window.confirm(t.serverFiles.confirmRemove(title)))) return;
  try {
    await useServerFiles.getState().remove(id);
    toast(t.serverFiles.removed(title));
  } catch (err) {
    toast((err as Error).message, "error");
  }
}

export function TrackMenu() {
  const menu = useUi((s) => s.menu);
  const close = useUi((s) => s.closeMenu);
  const openAddToPlaylist = useUi((s) => s.openAddToPlaylist);
  const inRoom = useRooms((s) => s.room?.role === "guest");
  const isFavorite = useLibrary((s) => (menu ? s.favorites.some((t) => t.id === menu.track.id) : false));
  const t = useT();
  const lastfm = useLastfm();
  const navigate = useNavigate();
  const canDownload = useDownloads((s) => s.supported);
  // A download deleted by hand since: "Download" again (the queue takes the missing ones), not "Remove".
  const downloaded = useDownloads((s) => (menu ? !!s.entries[menu.track.id] && !s.missing.has(menu.track.id) : false));
  // A file of your own: it plays, and nothing else (it isn't on YouTube, nor in your library).
  const personal = !!menu && isPersonal(menu.track.id);
  const ownPath = useDownloads((s) => (personal ? s.personal.find((f) => PERSONAL + f.uri === menu.track.id)?.path : undefined));
  const isHidden = useFileMeta((s) => !!ownPath && !!s.hidden[ownPath]);
  // The server's files: on, here, when it lists them. A track on it, its own or a saved YouTube one.
  const filesOn = useServerFiles((s) => s.files !== null);
  const onServer = useServerFiles((s) => (menu ? serverFileOf(menu.track.id, s.files) : null));
  const serverOnly = !!menu && isServerFile(menu.track.id);
  const admin = useAuth((s) => !s.user || s.user.role === "admin");
  const ownName = useDownloads((s) => (personal ? s.personal.find((f) => PERSONAL + f.uri === menu.track.id)?.name : undefined));
  // Already on the server (sent from here, or found by title and artist): sending it again would only make a copy.
  const sent = useServerFiles((s) => (menu && personal ? !!serverCopyOf(menu.track, s) : false));
  const run = (fn: () => void) => () => {
    fn();
    close();
  };

  const content = menu && (
    <div role="menu" aria-label={t.trackMenu.actionsFor(menu.track.title)} data-escape-closes className="flex flex-col">
      {menu.select && (
        <>
          <Item icon={<CheckSquareIcon size={18} weight={menu.select.selected ? "fill" : "regular"} />} onClick={run(menu.select.toggle)}>
            {menu.select.selected ? t.trackMenu.deselect : t.trackMenu.select}
          </Item>
          <div className="mx-3 my-1 h-px bg-line" />
        </>
      )}
      <Item icon={<PlayIcon size={18} />} onClick={run(() => usePlayer.getState().playTrack(menu.track))}>
        {t.trackMenu.playNow}
      </Item>
      <Item icon={<QueueIcon size={18} />} onClick={run(() => usePlayer.getState().playNext(menu.track))}>
        {t.trackMenu.playNext}
      </Item>
      <Item icon={<ListPlusIcon size={18} />} onClick={run(() => usePlayer.getState().addToQueue(menu.track))}>
        {t.trackMenu.addToQueue}
      </Item>
      {inRoom && (
        <Item icon={<UsersThreeIcon size={18} />} onClick={run(() => useRooms.getState().add(menu.track))}>
          {t.rooms.addToRoom}
        </Item>
      )}
      {!menu.noRadio && !personal && !serverOnly && (
        <Item icon={<RadioIcon size={18} />} onClick={run(() => startRadio(menu.track))}>
          {t.trackMenu.startRadio}
        </Item>
      )}
      {lastfm && !personal && !serverOnly && (
        <Item icon={<ArrowsLeftRightIcon size={18} />} onClick={run(() => askGenreRadio(null, menu.track))}>
          {t.genres.radioTowards}
        </Item>
      )}
      {personal && (
        <Item icon={<PencilSimpleIcon size={18} />} onClick={run(() => openFileInfo(menu.track.id))}>
          {t.downloads.editInfo}
        </Item>
      )}
      {ownPath && (
        <Item
          icon={isHidden ? <EyeIcon size={18} /> : <EyeSlashIcon size={18} />}
          onClick={run(() => {
            setHidden(ownPath, !isHidden);
            toast(isHidden ? t.downloads.fileEnabled(menu.track.title) : t.downloads.fileDisabled(menu.track.title));
          })}
        >
          {isHidden ? t.downloads.enableFile : t.downloads.disableFile}
        </Item>
      )}
      {personal && (
        <Item danger icon={<TrashIcon size={18} />} onClick={run(() => openDeleteFile(menu.track.id))}>
          {t.downloads.deleteFile}
        </Item>
      )}
      {filesOn && personal && ownName && !sent && (
        <Item icon={<CloudArrowUpIcon size={18} />} onClick={run(() => void uploadOwn(menu.track.id, menu.track.title))}>
          {t.serverFiles.upload}
        </Item>
      )}
      {filesOn && !personal && !serverOnly && !onServer && menu.track.kind === "song" && (
        <Item icon={<CloudArrowUpIcon size={18} />} onClick={run(() => void saveOnServer(menu.track))}>
          {t.serverFiles.save}
        </Item>
      )}
      {serverOnly && onServer?.canEdit && (
        <Item icon={<PencilSimpleIcon size={18} />} onClick={run(() => openFileInfo(menu.track.id))}>
          {t.downloads.editInfo}
        </Item>
      )}
      {onServer && (onServer.mine || admin) && (
        <Item danger icon={<TrashIcon size={18} />} onClick={run(() => void removeFromServer(onServer.id, menu.track.title))}>
          {t.serverFiles.remove}
        </Item>
      )}
      {/* A file in your lists: favourites and playlists take it (grey on a device without it); one on the server downloads. */}
      {(personal || serverOnly) && (
        <>
          <div className="mx-3 my-1 h-px bg-line" />
          <Item
            icon={<HeartIcon size={18} weight={isFavorite ? "fill" : "regular"} className={isFavorite ? "text-accent-text" : ""} />}
            onClick={run(() => void useLibrary.getState().toggleFavorite(menu.track))}
          >
            {isFavorite ? t.common.removeFromFavorites : t.common.addToFavorites}
          </Item>
          <Item icon={<PlaylistIcon size={18} />} onClick={() => openAddToPlaylist([menu.track])}>
            {t.trackMenu.addToPlaylist}
          </Item>
          {serverOnly && canDownload && (
            <Item
              danger={downloaded}
              icon={downloaded ? <TrashIcon size={18} /> : <DownloadSimpleIcon size={18} />}
              onClick={run(() =>
                downloaded ? void useDownloads.getState().remove([menu.track.id]) : void useDownloads.getState().download([menu.track]),
              )}
            >
              {downloaded ? t.downloads.remove : t.downloads.download}
            </Item>
          )}
          {menu.playlistId && (
            <Item danger icon={<TrashIcon size={18} />} onClick={run(() => void useLibrary.getState().removeFromPlaylist(menu.playlistId!, menu.track.id))}>
              {t.trackMenu.removeFromPlaylist}
            </Item>
          )}
        </>
      )}
      {!personal && !serverOnly && (
      <>
      <div className="mx-3 my-1 h-px bg-line" />
      <Item
        icon={<HeartIcon size={18} weight={isFavorite ? "fill" : "regular"} className={isFavorite ? "text-accent-text" : ""} />}
        onClick={run(() => void useLibrary.getState().toggleFavorite(menu.track))}
      >
        {isFavorite ? t.common.removeFromFavorites : t.common.addToFavorites}
      </Item>
      <Item icon={<PlaylistIcon size={18} />} onClick={() => openAddToPlaylist([menu.track])}>
        {t.trackMenu.addToPlaylist}
      </Item>
      {canDownload && (
        <Item
          danger={downloaded}
          icon={downloaded ? <TrashIcon size={18} /> : <DownloadSimpleIcon size={18} />}
          onClick={run(() =>
            downloaded
              ? void useDownloads.getState().remove([menu.track.id])
              : void useDownloads.getState().download([menu.track]),
          )}
        >
          {downloaded ? t.downloads.remove : t.downloads.download}
        </Item>
      )}
      {menu.forget && (
        <Item danger icon={<TrashIcon size={18} />} onClick={run(menu.forget)}>
          {t.downloads.forget}
        </Item>
      )}
      {menu.playlistId && (
        <Item
          danger
          icon={<TrashIcon size={18} />}
          onClick={run(() => void useLibrary.getState().removeFromPlaylist(menu.playlistId!, menu.track.id))}
        >
          {t.trackMenu.removeFromPlaylist}
        </Item>
      )}
      <div className="mx-3 my-1 h-px bg-line" />
      {menu.track.artistId && (
        <Item
          icon={<MicrophoneStageIcon size={18} />}
          onClick={run(() =>
            navigate(paths.artist(menu.track.artistId!), {
              state: menu.track.artist.includes(",") ? undefined : { name: menu.track.artist },
            }),
          )}
        >
          {t.trackMenu.goToArtist}
        </Item>
      )}
      {menu.track.albumId && (
        <Item
          icon={<VinylRecordIcon size={18} />}
          onClick={run(() => navigate(paths.album(menu.track.albumId!), { state: { name: menu.track.album } }))}
        >
          {t.trackMenu.goToAlbum}
        </Item>
      )}
      <Item
        icon={<ArrowSquareOutIcon size={18} />}
        onClick={run(() => window.open(`https://www.youtube.com/watch?v=${menu.track.id}`, "_blank", "noopener"))}
      >
        {t.trackMenu.openYoutube}
      </Item>
      <Item
        icon={<ShareNetworkIcon size={18} />}
        onClick={run(() => share({ kind: "track", id: menu.track.id, title: menu.track.title, artist: menu.track.artist }))}
      >
        {t.share.share}
      </Item>
      <Item icon={<EraserIcon size={18} />} onClick={() => useUi.getState().openForget(menu.track)}>
        {t.forget.menu}
      </Item>
      </>
      )}
    </div>
  );

  return (
    <MenuShell
      at={menu && { x: menu.x, y: menu.y }}
      onClose={close}
      header={
        menu && {
          art: menu.track.thumb,
          title: menu.track.title,
          // A file on the server says who put it there.
          sub: onServer?.by ? `${menu.track.artist} · ${t.serverFiles.by(onServer.by)}` : menu.track.artist,
        }
      }
    >
      {content}
    </MenuShell>
  );
}

/**
 * The frame of a menu: a popover at the pointer on wide screens, a sheet from the bottom (pulled down to close) on
 * phones, with the item's picture and names on top. `at` null: closed.
 */
export function MenuShell({
  at,
  onClose,
  header,
  round,
  children,
}: {
  at: { x: number; y: number } | null;
  onClose: () => void;
  header: { art?: string; title: string; sub?: string } | null;
  /** An artist: the picture round. */
  round?: boolean;
  children: ReactNode;
}) {
  const isMd = useMediaQuery(MD);
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const y = useSwipeDown(sheet, onClose, !!at && !isMd);

  const open = !!at;
  const ax = at?.x ?? 0;
  const ay = at?.y ?? 0;
  useLayoutEffect(() => {
    if (!open || !isMd || !box.current) return;
    const { width, height } = box.current.getBoundingClientRect();
    setPos({
      left: Math.min(ax, window.innerWidth - width - 12),
      top: ay + height > window.innerHeight - 12 ? Math.max(12, ay - height) : ay,
    });
  }, [open, ax, ay, isMd]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onClose);
    };
  }, [open, onClose]);

  return createPortal(
    <AnimatePresence>
      {at && header && (
        <div className="fixed inset-0 z-50" onContextMenu={(e) => e.preventDefault()}>
          <motion.div
            className={cn("absolute inset-0", isMd ? "bg-transparent" : "bg-scrim")}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          {isMd ? (
            <motion.div
              ref={box}
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              style={pos}
              className="absolute max-h-[calc(100dvh-24px)] w-64 origin-top-left overflow-y-auto rounded-2xl border border-line-strong bg-surface-2 p-1.5 shadow-[0_16px_48px_rgb(0_0_0/0.45)]"
            >
              {children}
            </motion.div>
          ) : (
            <motion.div
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", stiffness: 420, damping: 40 }}
              className="absolute inset-x-0 bottom-0"
            >
              <motion.div ref={sheet} style={{ y }} className="island safe-bottom rounded-b-none">
                <div className="island-core p-2">
                  <div className="mx-auto mt-1 mb-2 h-1 w-9 rounded-full bg-surface-4" />
                  <div className="flex items-center gap-3 px-3 pb-3">
                    <Artwork src={header.art ?? ""} className={cn("size-12", round ? "rounded-full" : "rounded-[10px]")} />
                    <div className="min-w-0">
                      <p className="truncate font-medium">{header.title}</p>
                      {header.sub && <p className="truncate text-sm text-fg-2">{header.sub}</p>}
                    </div>
                  </div>
                  <div className="mx-3 mb-1 h-px bg-line" />
                  {/* A long menu scrolls inside the sheet: pulled down, it closes only from its top. */}
                  <div className="max-h-[calc(100dvh-11rem)] overflow-y-auto overscroll-contain">{children}</div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
