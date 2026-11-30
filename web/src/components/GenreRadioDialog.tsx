import { ArrowRightIcon, ArrowsMergeIcon, RadioIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { TOUCH, useMediaQuery } from "../hooks/useMediaQuery";
import { useRemote } from "../hooks/useRemote";
import { useI18n, useT } from "../i18n";
import { api } from "../lib/api";
import { genreLabel, genreOfTrack, startGenreRadio, steerQueue, useGenreRadioAsk } from "../lib/genres";
import type { RadioMode } from "../lib/types";
import { replacingRadio } from "../lib/radio";
import { useLibrary } from "../stores/library";
import { Modal } from "./Modal";

/**
 * A genre to go to, for three things:
 * - a new radio (`play`), from a genre or from a track (its artist's main genre on Last.fm): over to the genre asked,
 *   or only the starting one;
 * - what's up next in the queue (`queue`), from the genre of the track playing;
 * - the radio playlist (`playlist`), regenerated: the ticked tracks stay, the others give way.
 * For the queue and the playlist, two ways: over to the genre step by step ("fade"), or more of it mixed in ("mix").
 */
export function GenreRadioDialog() {
  const { open, from: given, seed, purpose, playlistId } = useGenreRadioAsk();
  const t = useT();
  const [from, setFrom] = useState<string | null>(given);
  const [finding, setFinding] = useState(false);
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  // On a touch screen the keyboard waits for a tap in the field: the genres below can be picked without it.
  const touch = useMediaQuery(TOUCH);
  // Last.fm's most used genres, to pick from: asked when the dialog opens (once per session).
  const popular = useRemote(open ? "tags:popular" : "tags:closed", () => (open ? api.popularTags() : Promise.resolve([] as string[])));
  // What to suggest while typing, in the chips under the field (no drop-down list: the system's, on a phone, floats
  // loose over the dialog and the keyboard): the genres known to both lists (YouTube Music's with a tag, Last.fm's
  // most used).
  const lang = useI18n((s) => s.lang);
  const all = useRemote(open ? `genres-all:${lang}:true` : "genres-all:closed", () => (open ? api.allGenres() : Promise.resolve([])));
  const known = [
    ...new Set([
      ...(all.status === "ok" ? all.data.flatMap((g) => (g.tag ? [genreLabel(g.tag)] : [])) : []),
      ...(popular.status === "ok" ? popular.data.map(genreLabel) : []),
    ]),
  ];
  const close = () => useGenreRadioAsk.setState({ open: false, from: null, seed: null, purpose: "play", playlistId: null });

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

  const target = to.trim();
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    const ok = await fn();
    setBusy(false);
    if (ok !== false) close();
  };
  // A new radio, and so a new radio playlist: after asking, if the one there is has changes (replacingRadio).
  const play = (dest: string | null) =>
    run(() => (from ? replacingRadio(() => startGenreRadio(from, dest, seed)) : Promise.resolve(false)));
  const steer = (mode: RadioMode) =>
    run(async () => {
      if (!target) return false;
      if (purpose === "queue") return replacingRadio(() => steerQueue(from, target, mode));
      // Not done (a genre Last.fm doesn't know...): the dialog stays, to fix what was typed.
      return playlistId ? useLibrary.getState().regenerateRadio(playlistId, { to: target, mode }) : false;
    });

  // The most used genres; while typing, the known genres with what was typed in them (starting with it first).
  const typed = target.toLocaleLowerCase();
  const fromLabel = from ? genreLabel(from).toLocaleLowerCase() : "";
  const suggestions = typed
    ? known
        .filter((g) => g.toLocaleLowerCase().includes(typed) && g.toLocaleLowerCase() !== typed && g.toLocaleLowerCase() !== fromLabel)
        .sort((a, b) => Number(!a.toLocaleLowerCase().startsWith(typed)) - Number(!b.toLocaleLowerCase().startsWith(typed)))
        .slice(0, 12)
    : popular.status === "ok"
      ? popular.data.filter((g) => g !== from).slice(0, 14).map(genreLabel)
      : [];
  // A new radio needs where it starts; the queue and the playlist can go to a genre even without one.
  const canPick = purpose !== "play" || !!from;
  const title = purpose === "queue" ? t.genres.steerQueueTitle : purpose === "playlist" ? t.genres.steerPlaylistTitle : t.genres.radioTitle;
  const intro = finding
    ? t.genres.findingGenre
    : purpose === "queue"
      ? t.genres.steerQueueIntro(from ? genreLabel(from) : null)
      : purpose === "playlist"
        ? t.genres.steerPlaylistIntro(from ? genreLabel(from) : null)
        : from
          ? t.genres.radioFrom(genreLabel(from), seed?.title ?? null)
          : seed
            ? t.genres.noGenre(seed.artist)
            : "";

  return (
    <Modal open={open} onClose={close} title={title}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!target) return;
          void (purpose === "play" ? play(target) : steer("fade"));
        }}
        className="flex flex-col gap-4"
      >
        <p className="text-sm text-fg-2">{intro}</p>
        {canPick && !finding && (
          <>
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-fg-2">{t.genres.towards}</span>
              <input
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder={t.genres.towardsPlaceholder}
                maxLength={60}
                autoComplete="off"
                autoFocus={!touch}
                enterKeyHint="go"
                className="h-11 rounded-[12px] bg-surface-1 px-3.5 text-[15px] ring-1 ring-line outline-none placeholder:text-fg-3 focus:ring-accent"
              />
            </label>
            <p className="-mt-2 text-xs text-fg-3">{t.genres.towardsHint}</p>
            {/* As tall while typing as before, the chips fewer or none: the dialog keeps its size (no jumping above the
                keyboard). */}
            {(suggestions.length > 0 || popular.status === "ok") && (
              <div className="flex min-h-[7rem] flex-wrap content-start gap-2">
                {suggestions.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setTo(g)}
                    className="h-8 rounded-full px-3 text-[13px] font-medium text-fg-2 ring-1 ring-line hover:text-fg"
                  >
                    {g}
                  </button>
                ))}
              </div>
            )}
            <div className="flex flex-col gap-2 pt-1">
              {purpose === "play" ? (
                <>
                  <button
                    type="submit"
                    disabled={busy || !target}
                    className="flex h-11 items-center justify-center gap-2 rounded-full bg-accent text-[15px] font-semibold text-accent-ink disabled:opacity-50"
                  >
                    {genreLabel(from!)} <ArrowRightIcon size={16} weight="bold" /> {target ? genreLabel(target) : "…"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void play(null)}
                    className="flex h-11 items-center justify-center gap-2 rounded-full bg-surface-3 text-[15px] font-medium hover:bg-surface-4 disabled:opacity-50"
                  >
                    <RadioIcon size={18} /> {t.genres.onlyThis(genreLabel(from!))}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="submit"
                    disabled={busy || !target}
                    className="flex min-h-11 flex-col items-center justify-center rounded-[22px] bg-accent px-4 py-2 text-[15px] font-semibold text-accent-ink disabled:opacity-50"
                  >
                    <span className="flex items-center gap-2">
                      <ArrowRightIcon size={16} weight="bold" /> {t.genres.fadeTo(target ? genreLabel(target) : "…")}
                    </span>
                    <span className="text-xs font-normal opacity-80">{purpose === "queue" ? t.genres.fadeQueueHint : t.genres.fadePlaylistHint}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy || !target}
                    onClick={() => void steer("mix")}
                    className="flex min-h-11 flex-col items-center justify-center rounded-[22px] bg-surface-3 px-4 py-2 text-[15px] font-medium hover:bg-surface-4 disabled:opacity-50"
                  >
                    <span className="flex items-center gap-2">
                      <ArrowsMergeIcon size={18} /> {t.genres.mixIn(target ? genreLabel(target) : "…")}
                    </span>
                    <span className="text-xs font-normal text-fg-2">{purpose === "queue" ? t.genres.mixQueueHint : t.genres.mixPlaylistHint}</span>
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}
