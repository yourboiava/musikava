import { ImageIcon, TrashIcon, VinylRecordIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useT } from "../i18n";
import type { FileTags } from "../lib/tags";
import { PERSONAL, personalTrack, useDownloads } from "../stores/downloads";
import { isServerFile, serverFileOf, serverTrack, useServerFiles } from "../stores/serverFiles";
import { toast } from "../stores/ui";
import { albumKey, coverFrom, metaOf, setAlbumCover, setFileEdit, useFileMeta } from "../stores/fileMeta";
import { Modal } from "./Modal";

/** The file of your own being edited (its track id), null: closed. */
const useEditing = create<{ id: string | null }>(() => ({ id: null }));
export const openFileInfo = (id: string) => useEditing.setState({ id });

type Fields = Record<Exclude<keyof FileTags, "n">, string> & { n: string };
const FIELDS: (keyof Fields)[] = ["title", "artist", "album", "albumArtist", "year", "n"];

const toFields = (m: FileTags): Fields => ({
  title: m.title ?? "",
  artist: m.artist ?? "",
  album: m.album ?? "",
  albumArtist: m.albumArtist ?? "",
  year: m.year ?? "",
  n: m.n ? String(m.n) : "",
});

function toTags(f: Fields): FileTags {
  const s = (v: string) => v.replace(/\s+/g, " ").trim().slice(0, 200) || undefined;
  const n = parseInt(f.n, 10);
  return {
    title: s(f.title),
    artist: s(f.artist),
    album: s(f.album),
    albumArtist: s(f.albumArtist),
    year: /^\d{4}$/.test(f.year.trim()) ? f.year.trim() : undefined,
    n: n > 0 && n < 1000 ? n : undefined,
  };
}

/**
 * Edit info, for a file of your own: title, artist, album, album artist, year, number. Only how Musikava shows it and
 * files it in Offline (its artists and albums): the file stays as it is.
 */
export function FileInfoDialog() {
  const id = useEditing((s) => s.id);
  const file = useDownloads((s) => (id ? s.personal.find((f) => PERSONAL + f.uri === id) : undefined));
  // A file on the server (its own id): the edit is kept on the server, for every account.
  const server = useServerFiles((s) => (id && isServerFile(id) ? serverFileOf(id, s.files) : null));
  const edited = useFileMeta((s) => !!file && !!s.edits[file.path]);
  const t = useT();
  const [fields, setFields] = useState<Fields>(() => toFields({}));
  // The cover picked here: undefined unchanged, null taken off.
  const [cover, setCover] = useState<string | null | undefined>(undefined);
  const now = useFileMeta((s) => (file ? personalTrack(file, s).art : server ? serverTrack(server).art : "")) || null;
  const close = () => {
    setCover(undefined);
    useEditing.setState({ id: null });
  };

  // By its path: the folder read again while typing gives a new object for the same file.
  const path = file?.path;
  useEffect(() => {
    if (path) setFields(toFields(metaOf(path)));
  }, [path]);
  const serverId = server?.id;
  useEffect(() => {
    const f = serverId ? serverFileOf(serverId) : null;
    if (f) setFields(toFields(f));
  }, [serverId]);

  const labels: Record<keyof Fields, string> = {
    title: t.downloads.infoTitle,
    artist: t.downloads.infoArtist,
    album: t.downloads.infoAlbum,
    albumArtist: t.downloads.infoAlbumArtist,
    year: t.downloads.infoYear,
    n: t.downloads.infoNumber,
  };

  return (
    <Modal open={!!file || !!server} onClose={close} title={t.downloads.editInfo}>
      {(file || server) && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const failed = (err: Error) => toast(err.message, "error");
            const files = useServerFiles.getState();
            if (file) {
              const tags = toTags(fields);
              setFileEdit(file.path, tags);
              // A file of your own has its album's cover: the album is named (the picker needs it).
              const track = personalTrack(file);
              if (cover !== undefined && tags.album) setAlbumCover(albumKey(tags.albumArtist || track.artist, tags.album), cover);
              // Its copy on the server, if it has one, changes with it: the two stay the same file.
              const sent = id ? files.copies[id] : undefined;
              const copy = sent ? serverFileOf(sent) : null;
              if (copy?.mine) {
                void files.edit(copy.id, tags).catch(failed);
                if (cover !== undefined) void files.setCover(copy.id, cover).catch(failed);
              }
            } else if (server) {
              void files.edit(server.id, toTags(fields)).catch(failed);
              if (cover !== undefined) void files.setCover(server.id, cover).catch(failed);
            }
            close();
          }}
          className="flex flex-col gap-3"
        >
          <p className="truncate text-xs text-fg-3">{file?.path ?? (server?.by ? `${t.serverFiles.onServer} · ${t.serverFiles.by(server.by)}` : t.serverFiles.onServer)}</p>
          <CoverRow
            shown={cover === undefined ? now : cover}
            needsAlbum={!!file && !fields.album.trim()}
            onPick={setCover}
          />
          <div className="grid grid-cols-2 gap-3">
            {FIELDS.map((k) => (
              <label key={k} className={k === "year" || k === "n" ? "flex flex-col gap-1.5" : "col-span-2 flex flex-col gap-1.5"}>
                <span className="px-1 text-sm text-fg-2">{labels[k]}</span>
                <input
                  value={fields[k]}
                  inputMode={k === "year" || k === "n" ? "numeric" : undefined}
                  maxLength={k === "year" ? 4 : k === "n" ? 3 : 200}
                  onChange={(e) => setFields({ ...fields, [k]: e.target.value })}
                  className="h-11 min-w-0 rounded-full border border-line-strong bg-surface-1 px-4 text-[15px] focus:border-accent focus:outline-none"
                />
                {k === "albumArtist" && <span className="px-1 text-xs text-fg-3">{t.downloads.infoAlbumArtistHint}</span>}
              </label>
            ))}
          </div>
          <p className="text-xs text-fg-3">{t.downloads.infoHint}</p>
          {/* On its own line: next to the other two it didn't fit a phone's width. */}
          {file && edited && (
            <button
              type="button"
              onClick={() => {
                setFileEdit(file.path, null);
                close();
              }}
              className="self-start rounded-full px-1 py-1 text-left text-sm font-medium text-accent-text hover:underline"
            >
              {t.downloads.infoReset}
            </button>
          )}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button type="button" onClick={close} className="h-11 rounded-full px-5 text-sm font-medium text-fg-2 hover:text-fg">
              {t.common.cancel}
            </button>
            <button
              type="submit"
              className="h-11 rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform active:scale-[0.97]"
            >
              {t.downloads.save}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** The file of your own about to be deleted (its track id), and which of the two questions is asked. */
const useDeleting = create<{ id: string | null; sure: boolean }>(() => ({ id: null, sure: false }));
export const openDeleteFile = (id: string) => useDeleting.setState({ id, sure: false });

/**
 * Deleting a file of your own from the device: asked twice, the second time in red, since it can't be undone (it
 * isn't Musikava's download, there may be no other copy).
 */
export function DeleteFileDialog() {
  const { id, sure } = useDeleting();
  const file = useDownloads((s) => (id ? s.personal.find((f) => PERSONAL + f.uri === id) : undefined));
  const t = useT();
  const [busy, setBusy] = useState(false);
  const close = () => useDeleting.setState({ id: null, sure: false });
  const remove = async () => {
    if (!file) return;
    setBusy(true);
    const ok = await useDownloads.getState().removePersonal(file.uri);
    setBusy(false);
    close();
    toast(ok ? t.downloads.fileDeleted(file.name) : t.downloads.fileDeleteFailed, ok ? undefined : "error");
  };
  return (
    <Modal open={!!file} onClose={close} title={file ? t.downloads.deleteFileTitle(file.name) : ""}>
      {file && (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-fg-2">{sure ? t.downloads.deleteFileSure : t.downloads.deleteFileBody}</p>
          <p className="truncate text-xs text-fg-3">{file.path}</p>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" onClick={close} className="h-11 rounded-full px-5 text-sm font-medium text-fg-2 hover:text-fg">
              {t.common.cancel}
            </button>
            {sure ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void remove()}
                className="h-11 rounded-full bg-danger px-6 text-sm font-semibold text-white transition-transform active:scale-[0.97] disabled:opacity-50"
              >
                {t.downloads.deleteFileForever}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => useDeleting.setState({ sure: true })}
                className="h-11 rounded-full bg-surface-3 px-6 text-sm font-semibold text-danger hover:bg-surface-4"
              >
                {t.downloads.deleteFile}
              </button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** The cover of a file being edited: a picture from the device (cut square), or none. */
function CoverRow({ shown, needsAlbum, onPick }: { shown: string | null; needsAlbum: boolean; onPick: (cover: string | null) => void }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    try {
      onPick(await coverFrom(f));
    } catch {
      toast(t.downloads.coverFailed, "error");
    }
  };
  return (
    <div className="flex items-center gap-4">
      <span className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-[12px] bg-surface-3 text-fg-2">
        {shown ? <img src={shown} alt="" className="size-full object-cover" /> : <VinylRecordIcon size={30} />}
      </span>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <button
          type="button"
          disabled={needsAlbum}
          onClick={() => input.current?.click()}
          className="flex min-h-10 items-center gap-2 rounded-full bg-surface-3 px-4 py-2 text-left text-sm font-medium hover:bg-surface-4 disabled:opacity-50"
        >
          <ImageIcon size={18} className="shrink-0" /> {shown ? t.downloads.coverChange : t.downloads.coverPick}
        </button>
        {needsAlbum && <span className="px-1 text-xs text-fg-3">{t.downloads.coverNeedsAlbum}</span>}
        {shown && !needsAlbum && (
          <button
            type="button"
            onClick={() => onPick(null)}
            className="flex min-h-10 items-center gap-2 rounded-full px-4 py-2 text-left text-sm font-medium text-fg-2 hover:text-danger"
          >
            <TrashIcon size={18} className="shrink-0" /> {t.downloads.coverRemove}
          </button>
        )}
        <input
          ref={input}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            void pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
