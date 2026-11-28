import { ArrowRightIcon, RadioIcon } from "@phosphor-icons/react";
import { useEffect, useState, type FormEvent } from "react";
import { useRemote } from "../hooks/useRemote";
import { useT } from "../i18n";
import { api } from "../lib/api";
import { genreLabel, genreOfTrack, startGenreRadio, useGenreRadioAsk } from "../lib/genres";
import { Modal } from "./Modal";

/**
 * Radio towards a genre: from a genre (its page) or from a track (its artist's main genre on Last.fm), to the genre
 * asked for. The queue moves over gradually: first the starting genre, then artists of both, then the other one.
 */
export function GenreRadioDialog() {
  const { open, from: given, seed } = useGenreRadioAsk();
  const t = useT();
  const [from, setFrom] = useState<string | null>(given);
  const [finding, setFinding] = useState(false);
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  // Last.fm's most used genres, to pick from: asked when the dialog opens (once per session).
  const popular = useRemote(open ? "tags:popular" : "tags:closed", () => (open ? api.popularTags() : Promise.resolve([] as string[])));
  const close = () => useGenreRadioAsk.setState({ open: false, from: null, seed: null });

  useEffect(() => {
    if (!open) return;
    setTo("");
    setFrom(given);
    if (given || !seed) return;
    // From a track: its artist's main genre, asked to Last.fm.
    setFinding(true);
    void genreOfTrack(seed)
      .then((g) => setFrom(g))
      .catch(() => setFrom(null))
      .finally(() => setFinding(false));
  }, [open, given, seed]);

  const go = async (target: string | null) => {
    if (!from) return;
    setBusy(true);
    const ok = await startGenreRadio(from, target, seed);
    setBusy(false);
    if (ok) close();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (to.trim()) void go(to.trim());
  };
  const suggestions = popular.status === "ok" ? popular.data.filter((g) => g !== from).slice(0, 14) : [];

  return (
    <Modal open={open} onClose={close} title={t.genres.radioTitle}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <p className="text-sm text-fg-2">
          {finding
            ? t.genres.findingGenre
            : from
              ? t.genres.radioFrom(genreLabel(from), seed?.title ?? null)
              : seed
                ? t.genres.noGenre(seed.artist)
                : ""}
        </p>
        {from && (
          <>
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-fg-2">{t.genres.towards}</span>
              <input
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder={t.genres.towardsPlaceholder}
                maxLength={60}
                autoFocus
                className="h-11 rounded-[12px] bg-surface-1 px-3.5 text-[15px] ring-1 ring-line outline-none placeholder:text-fg-3 focus:ring-accent"
              />
            </label>
            {suggestions.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {suggestions.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setTo(genreLabel(g))}
                    className="h-8 rounded-full px-3 text-[13px] font-medium text-fg-2 ring-1 ring-line hover:text-fg"
                  >
                    {genreLabel(g)}
                  </button>
                ))}
              </div>
            )}
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="submit"
                disabled={busy || !to.trim()}
                className="flex h-11 items-center justify-center gap-2 rounded-full bg-accent text-[15px] font-semibold text-accent-ink disabled:opacity-50"
              >
                {genreLabel(from)} <ArrowRightIcon size={16} weight="bold" /> {to.trim() ? genreLabel(to.trim()) : "…"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void go(null)}
                className="flex h-11 items-center justify-center gap-2 rounded-full bg-surface-3 text-[15px] font-medium hover:bg-surface-4 disabled:opacity-50"
              >
                <RadioIcon size={18} /> {t.genres.onlyThis(genreLabel(from))}
              </button>
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}
