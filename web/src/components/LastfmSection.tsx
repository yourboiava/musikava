import { ArrowSquareOutIcon, TagIcon } from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";
import { useT } from "../i18n";
import { api } from "../lib/api";
import { lastfmChanged, useLastfmStatus } from "../lib/genres";
import { toast } from "../stores/ui";

const CREATE_KEY = "https://www.last.fm/api/account/create";

/**
 * Settings > Genres, where the app is its own server (the desktop app on this computer, the phone on its own): where
 * the genres come from (MusicBrainz and ListenBrainz, free, no key), and a Last.fm API key, optional: with one that
 * works (a Last.fm Pro account since December 2026) Last.fm answers instead. Checked with Last.fm before it's kept,
 * kept on this device only, never shown again. Connected to a server, the key here is this device's, used only
 * while the server can't be reached (api.deviceLastfm).
 */
export function LastfmSection() {
  const t = useT();
  const status = useLastfmStatus();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Connected to a server: this device's own key, not the server's.
  const [device, setDevice] = useState<{ enabled: boolean; own?: boolean; lastfm?: boolean } | null>(null);
  const askDevice = useCallback(() => void api.deviceLastfm?.().then(setDevice, () => {}), []);
  useEffect(askDevice, [askDevice]);
  if (!api.setLastfmKey) return null;
  const forServer = !!api.deviceLastfm;
  const own = forServer ? !!device?.own : status.own;
  const fromLastfm = forServer ? !!device?.lastfm : status.lastfm;

  const save = async (value: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await api.setLastfmKey!(value);
      setKey("");
      lastfmChanged();
      askDevice();
      toast(value ? t.genres.keySaved : t.genres.keyRemoved);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <TagIcon size={14} /> {t.genres.settingsTitle}
      </h3>
      <div className="flex flex-col gap-3 rounded-[16px] bg-surface-1 p-4 ring-1 ring-line">
        <div className="flex items-start justify-between gap-3">
          <p className="font-semibold tracking-tight">{t.genres.sourceLabel}</p>
          <span className="rounded-full bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent-text">
            {fromLastfm ? "Last.fm" : "MusicBrainz, ListenBrainz"}
          </span>
        </div>
        <p className="text-sm text-fg-2">{forServer ? t.genres.deviceBody : t.genres.settingsBody}</p>
        <a
          href={CREATE_KEY}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1.5 self-start text-sm font-medium text-fg underline-offset-2 hover:underline"
        >
          {t.genres.getKey} <ArrowSquareOutIcon size={14} />
        </a>
        {own && (
          <div className="flex items-center justify-between gap-3 rounded-[12px] bg-surface-2 px-3 py-2">
            <p className="text-sm text-fg-2">{fromLastfm ? t.genres.keySet : t.genres.keyRefused}</p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void save(null)}
              className="shrink-0 text-sm font-medium text-danger hover:underline disabled:opacity-50"
            >
              {t.genres.keyRemove}
            </button>
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (key.trim()) void save(key.trim());
          }}
          className="flex gap-2"
        >
          <input
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder={own ? t.genres.keyReplace : t.genres.keyPlaceholder}
            aria-label={t.genres.keyLabel}
            autoComplete="off"
            spellCheck={false}
            maxLength={100}
            className="h-10 min-w-0 flex-1 rounded-[12px] bg-surface-2 px-3 font-mono text-[14px] ring-1 ring-line outline-none placeholder:font-sans placeholder:text-fg-3 focus:ring-accent"
          />
          <button
            type="submit"
            disabled={busy || !key.trim()}
            className="h-10 shrink-0 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-50"
          >
            {busy ? t.genres.keyChecking : t.genres.keySave}
          </button>
        </form>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
