import { useEffect, useState } from "react";
import { create } from "zustand";
import { useT } from "../i18n";
import type { FileTags } from "../lib/tags";
import { PERSONAL, useDownloads } from "../stores/downloads";
import { metaOf, setFileEdit, useFileMeta } from "../stores/fileMeta";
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
  const edited = useFileMeta((s) => !!file && !!s.edits[file.path]);
  const t = useT();
  const [fields, setFields] = useState<Fields>(() => toFields({}));
  const close = () => useEditing.setState({ id: null });

  // By its path: the folder read again while typing gives a new object for the same file.
  const path = file?.path;
  useEffect(() => {
    if (path) setFields(toFields(metaOf(path)));
  }, [path]);

  const labels: Record<keyof Fields, string> = {
    title: t.downloads.infoTitle,
    artist: t.downloads.infoArtist,
    album: t.downloads.infoAlbum,
    albumArtist: t.downloads.infoAlbumArtist,
    year: t.downloads.infoYear,
    n: t.downloads.infoNumber,
  };

  return (
    <Modal open={!!file} onClose={close} title={t.downloads.editInfo}>
      {file && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setFileEdit(file.path, toTags(fields));
            close();
          }}
          className="flex flex-col gap-3"
        >
          <p className="truncate text-xs text-fg-3">{file.path}</p>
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
              </label>
            ))}
          </div>
          <p className="text-xs text-fg-3">{t.downloads.infoHint}</p>
          <div className="flex items-center justify-end gap-2 pt-1">
            {edited && (
              <button
                type="button"
                onClick={() => {
                  setFileEdit(file.path, null);
                  close();
                }}
                className="mr-auto h-11 rounded-full px-4 text-sm font-medium text-fg-2 hover:text-fg"
              >
                {t.downloads.infoReset}
              </button>
            )}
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
