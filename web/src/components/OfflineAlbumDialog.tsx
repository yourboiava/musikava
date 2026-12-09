import { ImageIcon, TrashIcon, VinylRecordIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { coverFrom, editAlbum, useFileMeta } from "../stores/fileMeta";
import { toast } from "../stores/ui";
import { Modal } from "./Modal";

interface Props {
  open: boolean;
  onClose: () => void;
  /** The album's key (stores/fileMeta albumKey), its artist and name, and the paths of its files. */
  albumKey: string;
  artist: string;
  name: string;
  paths: string[];
  /** Told the album's key after the edit (a new name: a new key, the page follows it). */
  onSaved: (key: string) => void;
}

/**
 * Edit an album made of your own files: its name (on every one of its files, asked first) and its cover (a picture
 * from the device, cut square). Only what Musikava shows: the files stay as they are.
 */
export function OfflineAlbumDialog({ open, onClose, albumKey, artist, name, paths, onSaved }: Props) {
  const t = useT();
  const saved = useFileMeta((s) => s.covers[albumKey] ?? null);
  const [title, setTitle] = useState(name);
  const [cover, setCover] = useState<string | null>(saved);
  const [asking, setAsking] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(name);
    setCover(saved);
    setAsking(false);
  }, [open, name, saved]);

  const clean = title.replace(/\s+/g, " ").trim().slice(0, 200);
  const renamed = !!clean && clean !== name;
  const save = () => {
    onSaved(editAlbum({ paths, from: albumKey, artist, name: clean || name, cover }));
    onClose();
  };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      setCover(await coverFrom(file));
    } catch {
      toast(t.downloads.coverFailed, "error");
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={asking ? t.downloads.renameAlbumTitle : t.downloads.editAlbum}>
      {asking ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-fg-2">{t.downloads.renameAlbumBody(name, clean, paths.length)}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setAsking(false)} className="h-11 rounded-full px-5 text-sm font-medium text-fg-2 hover:text-fg">
              {t.common.cancel}
            </button>
            <button
              type="button"
              onClick={save}
              className="h-11 rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform active:scale-[0.97]"
            >
              {t.downloads.renameAlbumConfirm(paths.length)}
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (renamed) setAsking(true);
            else save();
          }}
          className="flex flex-col gap-4"
        >
          <div className="flex items-center gap-4">
            <span className="grid size-24 shrink-0 place-items-center overflow-hidden rounded-[14px] bg-surface-3 text-fg-2">
              {cover ? <img src={cover} alt="" className="size-full object-cover" /> : <VinylRecordIcon size={36} />}
            </span>
            <div className="flex min-w-0 flex-col items-start gap-1">
              <button
                type="button"
                onClick={() => input.current?.click()}
                className="flex min-h-10 items-center gap-2 rounded-full bg-surface-3 px-4 py-2 text-left text-sm font-medium hover:bg-surface-4"
              >
                <ImageIcon size={18} className="shrink-0" /> {cover ? t.downloads.coverChange : t.downloads.coverPick}
              </button>
              {cover && (
                <button
                  type="button"
                  onClick={() => setCover(null)}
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
          <label className="flex flex-col gap-1.5">
            <span className="px-1 text-sm text-fg-2">{t.downloads.infoAlbum}</span>
            <input
              value={title}
              maxLength={200}
              onChange={(e) => setTitle(e.target.value)}
              className="h-11 min-w-0 rounded-full border border-line-strong bg-surface-1 px-4 text-[15px] focus:border-accent focus:outline-none"
            />
          </label>
          <p className="text-xs text-fg-3">{t.downloads.infoHint}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={onClose} className="h-11 rounded-full px-5 text-sm font-medium text-fg-2 hover:text-fg">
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
