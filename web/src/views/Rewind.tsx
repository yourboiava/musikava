import { CaretLeftIcon, CaretRightIcon, PlayIcon, ShareNetworkIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";
import { Artwork } from "../components/Artwork";
import { LogoMark } from "../components/Brand";
import { useRemote } from "../hooks/useRemote";
import { useI18n, useT } from "../i18n";
import { api, shareImage } from "../lib/api";
import { APP_NAME } from "../lib/brand";
import { genreLabel, genreShares, useArtistGenres, useLastfm } from "../lib/genres";
import { reportImage } from "../lib/report";
import { yearSpan } from "../lib/rewind";
import { paths } from "../lib/routes";
import { computeStats, type Stats } from "../lib/stats";
import { usePlayer } from "../player/player";
import { useAppearance } from "../stores/appearance";
import { useAuth } from "../stores/auth";
import { toast } from "../stores/ui";

/** Each card stays this long, then the next one comes (a tap goes on at once, or back on the left). */
const CARD_MS = 7000;

/**
 * Rewind: the year in music as a story of cards, the time listened, the artist of the year, the top artists and
 * songs, the genres, when you listen and your longest streak; at the end, the top songs to play and the year as a
 * picture to share (the Replay report of the year).
 */
export default function Rewind() {
  const t = useT();
  const lang = useI18n((s) => s.lang);
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const year = Number(useParams().year) || new Date().getFullYear();
  const page = useRemote(`rewind:${year}`, async (signal) => {
    const { since, until } = yearSpan(year);
    return { log: await api.playLog(since, until, signal), since, until };
  });
  const stats = useMemo(() => (page.status === "ok" ? computeStats(page.data.log, page.data.since, page.data.until, false) : null), [page]);
  const enabled = useLastfm();
  const artists = useMemo(() => (stats?.topArtists ?? []).slice(0, 30).map((a) => ({ name: a.name, count: a.count })), [stats]);
  const { tags } = useArtistGenres(
    artists.map((a) => a.name),
    enabled && artists.length > 0,
  );
  const genres = genreShares(artists, tags).slice(0, 5);

  const close = () => (history.length > 1 ? navigate(-1) : navigate(paths.home));
  const cards = stats && stats.plays > 0 ? cardsOf(stats, genres, year, t, lang, user?.username) : [];
  const [at, setAt] = useState(0);
  const shown = Math.min(at, Math.max(0, cards.length - 1));
  // On to the next card by itself, except on the last one.
  useEffect(() => {
    if (!cards.length || shown >= cards.length - 1) return;
    const timer = setTimeout(() => setAt(shown + 1), CARD_MS);
    return () => clearTimeout(timer);
  }, [shown, cards.length]);

  const playTop = () => {
    if (!stats?.topTracks.length) return;
    usePlayer.getState().playList(
      stats.topTracks.slice(0, 50).map((x) => x.track),
      0,
    );
  };
  const share = async () => {
    if (!stats) return;
    try {
      const blob = await reportImage(
        stats,
        {
          title: `${APP_NAME} Rewind`,
          period: String(year),
          name: user?.username ?? t.profile.you,
          numbers: [
            { value: Math.round(stats.minutes / 60).toLocaleString(lang), label: t.stats.hours },
            { value: stats.plays.toLocaleString(lang), label: t.stats.plays },
            { value: stats.tracks.toLocaleString(lang), label: t.stats.tracks },
            { value: stats.artists.toLocaleString(lang), label: t.stats.artists },
          ],
          deltaNote: "",
          artists: t.stats.topArtists,
          tracks: t.stats.topTracks,
          albums: t.stats.topAlbums,
          plays: t.stats.playsN,
        },
        useAppearance.getState().accent,
      );
      const result = await shareImage(blob, `musikava-rewind-${year}.png`, t.rewind.open(year));
      if (result === "saved") toast(t.stats.reportSaved);
    } catch {
      toast(t.stats.reportFailed, "error");
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      // Opaque: the accent fading into the page's background, nothing of the app behind showing through.
      style={{ background: "linear-gradient(to bottom, color-mix(in srgb, var(--accent) 38%, var(--bg)), var(--bg) 60%)" }}
    >
      <div className="flex gap-1 px-4 pt-3">
        {cards.map((_, i) => (
          <span key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-fg/20">
            <span className={i <= shown ? "block h-full w-full bg-fg" : "block h-full w-0 bg-fg"} />
          </span>
        ))}
      </div>
      <div className="flex items-center justify-between px-4 pt-3">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <LogoMark className="size-5 text-accent-text" /> Rewind {year}
        </span>
        <button type="button" onClick={close} aria-label={t.rewind.close} className="grid size-10 place-items-center rounded-full hover:bg-fg/10">
          <XIcon size={22} />
        </button>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
        {page.status === "loading" && <span className="skeleton h-40 w-full max-w-md rounded-[20px]" />}
        {page.status === "error" && <p className="text-sm text-fg-2">{page.message}</p>}
        {stats && stats.plays === 0 && <p className="text-fg-2">{t.rewind.empty(year)}</p>}
        {cards.length > 0 && <div className="w-full max-w-md">{cards[shown]}</div>}
        {cards.length > 1 && (
          <>
            {/* Tapping the left third goes back, the rest goes on: as stories do. */}
            <button
              type="button"
              aria-label={t.rewind.previous}
              onClick={() => setAt(Math.max(0, shown - 1))}
              className="absolute inset-y-0 left-0 w-1/3"
            />
            <button
              type="button"
              aria-label={t.rewind.next}
              onClick={() => setAt(Math.min(cards.length - 1, shown + 1))}
              className="absolute inset-y-0 right-0 w-2/3"
            />
          </>
        )}
      </div>

      <div className="flex items-center justify-center gap-2 px-4 pb-6">
        {cards.length > 1 && (
          <button type="button" onClick={() => setAt(Math.max(0, shown - 1))} aria-label={t.rewind.previous} className="grid size-11 place-items-center rounded-full bg-surface-2 ring-1 ring-line">
            <CaretLeftIcon size={20} />
          </button>
        )}
        {stats && stats.plays > 0 && (
          <>
            <button type="button" onClick={playTop} className="flex h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink">
              <PlayIcon size={18} weight="fill" /> {t.rewind.playTop}
            </button>
            <button type="button" onClick={() => void share()} aria-label={t.rewind.share} className="grid size-11 place-items-center rounded-full bg-surface-2 ring-1 ring-line">
              <ShareNetworkIcon size={20} />
            </button>
          </>
        )}
        {cards.length > 1 && (
          <button type="button" onClick={() => setAt(Math.min(cards.length - 1, shown + 1))} aria-label={t.rewind.next} className="grid size-11 place-items-center rounded-full bg-surface-2 ring-1 ring-line">
            <CaretRightIcon size={20} />
          </button>
        )}
      </div>
    </div>
  );
}

type T = ReturnType<typeof useT>;

function Big({ over, value, under }: { over: string; value: ReactNode; under?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3">
      <p className="text-sm font-semibold tracking-wide text-accent-text uppercase">{over}</p>
      <div className="text-4xl leading-tight font-bold tracking-tight md:text-5xl">{value}</div>
      {under && <div className="text-base text-fg-2">{under}</div>}
    </div>
  );
}

function List({ over, rows }: { over: string; rows: { key: string; art?: string; title: string; sub?: string }[] }) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm font-semibold tracking-wide text-accent-text uppercase">{over}</p>
      <ol className="flex flex-col gap-3 text-left">
        {rows.map((r, i) => (
          <li key={r.key} className="flex items-center gap-3">
            <span className="w-6 text-right text-lg font-bold text-fg-3 tabular-nums">{i + 1}</span>
            {r.art !== undefined && <Artwork src={r.art} className="size-12 shrink-0 rounded-[10px]" />}
            <span className="min-w-0">
              <span className="block truncate font-semibold">{r.title}</span>
              {r.sub && <span className="block truncate text-sm text-fg-2">{r.sub}</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The cards there's something for: the time-based ones only when plays have their time (with a server). */
function cardsOf(s: Stats, genres: { name: string; share: number }[], year: number, t: T, lang: string, name?: string): ReactNode[] {
  const cards: ReactNode[] = [];
  const minutes = Math.round(s.minutes);
  cards.push(<Big key="intro" over={t.rewind.intro} value={<span className="text-7xl md:text-8xl">{year}</span>} under={name} />);
  cards.push(<Big key="time" over={t.rewind.listened} value={t.rewind.minutes(minutes)} under={t.rewind.days(s.days, s.plays)} />);
  const top = s.topArtists[0];
  if (top) {
    cards.push(
      <div key="artist" className="flex flex-col items-center gap-4">
        <p className="text-sm font-semibold tracking-wide text-accent-text uppercase">{t.rewind.artistOfYear}</p>
        <Artwork src={top.art} className="size-44 rounded-full shadow-lg md:size-56" />
        <p className="text-3xl font-bold tracking-tight">{top.name}</p>
        <p className="text-fg-2">{t.rewind.artistPlays(top.count, Math.round(top.minutes))}</p>
      </div>,
    );
  }
  if (s.topArtists.length > 1) {
    cards.push(
      <List
        key="artists"
        over={t.rewind.topArtists}
        rows={s.topArtists.slice(0, 5).map((a) => ({ key: a.key, art: a.art, title: a.name, sub: t.stats.playsN(a.count) }))}
      />,
    );
  }
  if (s.topTracks.length) {
    cards.push(
      <List
        key="songs"
        over={t.rewind.topSongs}
        rows={s.topTracks.slice(0, 5).map((x) => ({ key: x.track.id, art: x.track.thumb, title: x.track.title, sub: x.track.artist }))}
      />,
    );
  }
  if (genres.length) {
    cards.push(
      <List
        key="genres"
        over={t.rewind.genres}
        rows={genres.map((g) => ({ key: g.name, title: genreLabel(g.name), sub: `${Math.round(g.share * 100)}%` }))}
      />,
    );
  }
  if (s.dated) {
    const hour = s.hours.indexOf(Math.max(...s.hours));
    const day = s.weekdays.indexOf(Math.max(...s.weekdays));
    // Monday first, as the stats count them.
    const dayName = new Date(2024, 0, 1 + day).toLocaleDateString(lang, { weekday: "long" });
    cards.push(
      <Big
        key="when"
        over={t.rewind.when}
        value={`${hour}:00`}
        under={
          <>
            <p>{t.rewind.peak(hour, dayName)}</p>
            {s.bestDay && <p className="mt-2">{t.rewind.bestDay(new Date(s.bestDay.day).toLocaleDateString(lang, { day: "numeric", month: "long" }), s.bestDay.plays)}</p>}
          </>
        }
      />,
    );
    cards.push(<Big key="streak" over={t.rewind.streak} value={t.rewind.streakDays(s.streak.longest)} under={t.rewind.variety(s.tracks, s.artists)} />);
  }
  cards.push(<Big key="outro" over={t.rewind.outro} value={APP_NAME} under={t.rewind.outroBody} />);
  return cards;
}
