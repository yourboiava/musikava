import { DownloadSimpleIcon, FolderOpenIcon, MusicNotesIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useT } from "../i18n";
import { cn } from "../lib/format";
import { toMb, usedBytes, useDownloads } from "../stores/downloads";
import { toast } from "../stores/ui";
import { DownloadProgress } from "./Downloads";

/**
 * Settings > Downloads: the folder they go to (Android's picker: the phone or the SD card; the desktop app's dialog;
 * on the iPhone the app's own folder, nothing to pick), the space this device gives them, what's downloading now.
 * Kept on this device only: another device has its own.
 */
export function DownloadsSection() {
  const t = useT();
  const supported = useDownloads((s) => s.supported);
  const canPick = useDownloads((s) => s.canPick);
  const settings = useDownloads((s) => s.settings);
  const folderOk = useDownloads((s) => s.folderOk);
  const musicOk = useDownloads((s) => s.musicOk);
  const entries = useDownloads((s) => s.entries);
  const [quota, setQuota] = useState<string>("");
  const [sure, setSure] = useState(false);
  if (!supported) return null;
  const used = toMb(usedBytes(entries));
  const count = Object.keys(entries).length;
  const share = settings.quotaMb > 0 ? Math.min(100, (used / settings.quotaMb) * 100) : 0;
  const typed = Number(quota);
  const valid = quota.trim() !== "" && Number.isFinite(typed) && typed >= 50 && Math.round(typed) !== settings.quotaMb;

  const saveQuota = () => {
    if (!valid) return;
    useDownloads.getState().setQuota(typed);
    setQuota("");
    toast(t.downloads.quotaSaved);
  };

  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <DownloadSimpleIcon size={14} /> {t.downloads.settings}
      </h3>
      <div className="flex flex-col gap-4 rounded-[16px] bg-surface-1 p-4 ring-1 ring-line">
        <p className="text-sm text-fg-2">{canPick ? t.downloads.settingsBody : t.downloads.settingsBodyApp}</p>

        {canPick ? (
          <>
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 flex-col">
                  <span className="text-sm font-medium">{t.downloads.folder}</span>
                  <span className={cn("truncate text-xs", settings.tree && !folderOk ? "text-danger" : "text-fg-2")}>
                    {settings.tree ? settings.folderName || settings.tree : t.downloads.noFolder}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void useDownloads.getState().pickFolder()}
                  className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-surface-2 px-4 text-sm font-medium ring-1 ring-line hover:bg-surface-3"
                >
                  <FolderOpenIcon size={16} /> {settings.tree ? t.downloads.change : t.downloads.pick}
                </button>
              </div>
              {settings.tree && !folderOk && (
                <p className="flex items-start gap-1.5 text-xs text-danger">
                  <WarningCircleIcon size={14} className="mt-px shrink-0" /> {t.downloads.folderGone}
                </p>
              )}
              {settings.tree && <p className="text-xs text-fg-3">{t.downloads.folderHint}</p>}
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 flex-col">
                  <span className="text-sm font-medium">{t.downloads.musicFolder}</span>
                  <span className={cn("truncate text-xs", settings.musicTree && !musicOk ? "text-danger" : "text-fg-2")}>
                    {settings.musicTree
                      ? settings.musicName || settings.musicTree
                      : settings.tree
                        ? t.downloads.sameAsDownloads
                        : t.downloads.musicNone}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void useDownloads.getState().pickMusicFolder()}
                  className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-surface-2 px-4 text-sm font-medium ring-1 ring-line hover:bg-surface-3"
                >
                  <MusicNotesIcon size={16} /> {t.downloads.musicPick}
                </button>
              </div>
              {settings.musicTree && !musicOk && (
                <p className="flex items-start gap-1.5 text-xs text-danger">
                  <WarningCircleIcon size={14} className="mt-px shrink-0" /> {t.downloads.musicGone}
                </p>
              )}
              <p className="text-xs text-fg-3">{t.downloads.musicHint}</p>
              {settings.musicTree && settings.tree && (
                <button
                  type="button"
                  onClick={() => void useDownloads.getState().pickMusicFolder(true)}
                  className="self-start text-sm font-medium text-accent-text hover:underline"
                >
                  {t.downloads.musicSame}
                </button>
              )}
            </div>
          </>
        ) : (
          // The iPhone: one folder, the app's own, which the Files app shows. Your own music goes in it too.
          <div className="flex flex-col gap-2">
            <span className="flex min-w-0 flex-col">
              <span className="text-sm font-medium">{t.downloads.folder}</span>
              <span className={cn("text-xs", settings.tree && !folderOk ? "text-danger" : "text-fg-2")}>{t.downloads.appFolder}</span>
            </span>
            <p className="text-xs text-fg-3">{t.downloads.appFolderHint}</p>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm font-medium">{t.downloads.space}</span>
            <span className="font-mono text-xs text-fg-2 tabular-nums">{t.downloads.spaceUsed(used, settings.quotaMb)}</span>
          </div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-surface-3"
            role="meter"
            aria-label={t.downloads.space}
            aria-valuemin={0}
            aria-valuemax={settings.quotaMb}
            aria-valuenow={used}
          >
            <div className={cn("h-full rounded-full", share >= 100 ? "bg-danger" : "bg-accent")} style={{ width: `${share}%` }} />
          </div>
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              saveQuota();
            }}
          >
            <input
              type="number"
              inputMode="numeric"
              min={50}
              step={50}
              value={quota}
              placeholder={String(settings.quotaMb)}
              aria-label={t.downloads.quotaLabel}
              onChange={(e) => setQuota(e.target.value)}
              className="h-10 min-w-0 flex-1 rounded-full bg-surface-2 px-4 text-sm ring-1 ring-line focus:ring-accent focus:outline-none"
            />
            <span className="text-xs text-fg-3">MB</span>
            <button
              type="submit"
              disabled={!valid}
              className="flex h-10 shrink-0 items-center rounded-full bg-surface-2 px-4 text-sm font-medium ring-1 ring-line hover:bg-surface-3 disabled:opacity-50"
            >
              {t.downloads.save}
            </button>
          </form>
        </div>

        <DownloadProgress className="bg-surface-2" />

        {count > 0 && (
          <button
            type="button"
            onClick={() => {
              if (!sure) return setSure(true);
              setSure(false);
              void useDownloads.getState().removeAll();
            }}
            onBlur={() => setSure(false)}
            className="self-start text-sm font-medium text-danger hover:underline"
          >
            {sure ? t.downloads.removeAllConfirm : `${t.downloads.removeAll} (${t.downloads.summary(count, used)})`}
          </button>
        )}
      </div>
    </section>
  );
}
