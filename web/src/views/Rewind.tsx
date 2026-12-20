import { CaretLeftIcon, CaretRightIcon, PauseIcon, PlayIcon, ShareNetworkIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useNavigate, useParams } from "react-router";
import { Artwork } from "../components/Artwork";
import { LogoMark } from "../components/Brand";
import { useRemote } from "../hooks/useRemote";
import { useI18n, useT } from "../i18n";
import { api, shareFile, shareImage, shareNeedsTap } from "../lib/api";
import { APP_NAME, APP_WORDMARK } from "../lib/brand";
import { cn } from "../lib/format";
import { genreLabel, genreShares, useArtistGenres, useLastfm } from "../lib/genres";
import { reportImage } from "../lib/report";
import { yearSpan } from "../lib/rewind";
import { rewindVideo, type RewindSlide } from "../lib/rewindVideo";
import { paths } from "../lib/routes";
import { computeStats, type Stats } from "../lib/stats";
import { usePlayer } from "../player/player";
import { useAppearance } from "../stores/appearance";
import { useAuth } from "../stores/auth";
import { useLibrary } from "../stores/library";
import { toast } from "../stores/ui";

/** Each card stays this long, then the next one comes (a tap goes on at once, or back on the left; holding pauses). */
const CARD_MS = 7000;
/** The cards are laid out this wide and scaled to the window: as big on a computer as on a phone, for its size. */
const CARD_W = 360;
const CARD_H = 440;

/**
 * Rewind: the year in music as a story of cards, the time listened, the artist of the year, the top artists and
 * songs, the genres, when you listen and your longest streak; at the end, the top songs to play. Shared as a vertical
 * video of the same cards (lib/rewindVideo.ts), or as the year's picture where no video can be made.
 */
export default function Rewind() {
  const t = useT();
  const lang = useI18n((s) => s.lang);
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const playsVersion = useLibrary((s) => s.playsVersion);
  const year = Number(useParams().year) || new Date().getFullYear();
  const page = useRemote(`rewind:${year}:${playsVersion}`, async (signal) => {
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
  const slides = stats && stats.plays > 0 ? slidesOf(stats, genres, year, t, lang, user?.username) : [];
  const [at, setAt] = useState(0);
  const shown = Math.min(at, Math.max(0, slides.length - 1));
  const last = slides.length - 1;
  const go = (n: number) => setAt(Math.min(Math.max(0, n), Math.max(0, last)));

  // Paused while held down (as stories are), by the space bar, or while the app is out of sight.
  const [held, setHeld] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [hidden, setHidden] = useState(document.visibilityState === "hidden");
  const paused = held || stopped || hidden;
  // The app behind the backdrop stops being drawn while this is open (styles.css).
  useEffect(() => {
    document.documentElement.dataset.rewind = "";
    return () => {
      delete document.documentElement.dataset.rewind;
    };
  }, []);
  useEffect(() => {
    const seen = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") go(shown + 1);
      else if (e.key === "ArrowLeft") go(shown - 1);
      else if (e.key === " ") setStopped((v) => !v);
      else if (e.key === "Escape") close();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  // A tap goes back (left third) or on; a press held longer only pauses.
  const down = useRef(0);
  const press = (e: PointerEvent) => {
    if (e.button !== 0) return;
    down.current = Date.now();
    setHeld(true);
  };
  const release = (e: PointerEvent<HTMLDivElement>) => {
    if (!down.current) return;
    const tap = Date.now() - down.current < 280;
    down.current = 0;
    setHeld(false);
    if (!tap) return;
    const box = e.currentTarget.getBoundingClientRect();
    go(e.clientX - box.left < box.width / 3 ? shown - 1 : shown + 1);
  };

  // The cards' scale: as large as the window allows (a card taller than most gets a little less).
  const stage = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const box = stage.current;
    if (!box) return;
    const fit = () => {
      const w = box.clientWidth - 32;
      const h = box.clientHeight - 16;
      const tall = Math.max(CARD_H, card.current?.offsetHeight ?? 0);
      setScale(Math.max(0.6, Math.min(2.4, w / CARD_W, h / tall)));
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    return () => watch.disconnect();
  }, [shown, slides.length]);

  const playTop = () => {
    if (!stats?.topTracks.length) return;
    usePlayer.getState().playList(
      stats.topTracks.slice(0, 50).map((x) => x.track),
      0,
    );
  };

  // Sharing: the video of the cards, made here (about half a minute); kept, so a second tap shares it at once.
  const [making, setMaking] = useState<number | null>(null);
  const made = useRef<{ blob: Blob; name: string; key: string } | null>(null);
  const shareKey = `${year}:${slides.map((s) => s.key).join(",")}:${stats?.plays ?? 0}`;
  const send = async (file: { blob: Blob; name: string }) => {
    const result = await shareFile(file.blob, file.name, t.rewind.open(year));
    if (result === "saved") toast(t.rewind.videoSaved);
  };
  const picture = async () => {
    if (!stats) return;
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
    if (result === "copied") toast(t.stats.reportCopied, undefined, { label: t.stats.saveAs, run: () => void shareFile(blob, `musikava-rewind-${year}.png`, t.rewind.open(year)) });
    else if (result === "saved") toast(t.stats.reportSaved);
  };
  const share = async () => {
    if (!slides.length || making !== null) return;
    if (made.current?.key === shareKey) return void send(made.current).catch(() => toast(t.rewind.videoFailed, "error"));
    setMaking(0);
    try {
      const video = await rewindVideo(slides, {
        title: `Rewind ${year}`,
        brand: APP_WORDMARK,
        accent: useAppearance.getState().accent,
        progress: (share) => setMaking(Math.round(share * 100)),
      });
      if (!video) return await picture();
      const file = { blob: video.blob, name: `musikava-rewind-${year}.${video.ext}`, key: shareKey };
      made.current = file;
      // A browser only opens its share sheet from a tap: after half a minute of making, one more.
      if (shareNeedsTap()) toast(t.rewind.videoReady, undefined, { label: t.rewind.shareNow, run: () => void send(file) });
      else await send(file);
    } catch {
      toast(t.rewind.videoFailed, "error");
    } finally {
      setMaking(null);
    }
  };

  return (
    <div
      // Its own taps and holds: no swipe to the tab beside (MobileChrome).
      data-no-tab-swipe
      className="rewind-backdrop fixed inset-0 z-[70] flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] select-none"
    >
      {/* The story's bars: the one shown fills in its time, then the next card comes. */}
      <div className="flex gap-1 px-4 pt-3">
        {slides.map((s, i) => (
          <span key={s.key} className="h-1 flex-1 overflow-hidden rounded-full bg-fg/20">
            {i < shown && <span className="block h-full w-full bg-fg" />}
            {i === shown && (
              <span
                key={`${shown}:${s.key}`}
                data-rewind-bar
                className="block h-full w-full origin-left bg-fg"
                style={{ animation: `rewind-fill ${CARD_MS}ms linear forwards`, animationPlayState: paused ? "paused" : "running" }}
                onAnimationEnd={() => shown < last && setAt(shown + 1)}
              />
            )}
          </span>
        ))}
      </div>
      <div className="flex items-center justify-between px-4 pt-3">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <LogoMark className="size-5 text-accent-text" /> Rewind {year}
        </span>
        <span className="flex items-center">
          {slides.length > 1 && (
            <button
              type="button"
              onClick={() => setStopped((v) => !v)}
              aria-label={stopped ? t.rewind.resume : t.rewind.pause}
              className="grid size-10 place-items-center rounded-full hover:bg-fg/10"
            >
              {stopped ? <PlayIcon size={20} weight="fill" /> : <PauseIcon size={20} weight="fill" />}
            </button>
          )}
          <button type="button" onClick={close} aria-label={t.rewind.close} className="grid size-10 place-items-center rounded-full hover:bg-fg/10">
            <XIcon size={22} />
          </button>
        </span>
      </div>

      <div
        ref={stage}
        className="relative min-h-0 flex-1 touch-none overflow-hidden"
        onPointerDown={slides.length > 1 ? press : undefined}
        onPointerUp={slides.length > 1 ? release : undefined}
        onPointerCancel={() => ((down.current = 0), setHeld(false))}
        onPointerLeave={() => ((down.current = 0), setHeld(false))}
      >
        <div className="absolute inset-0 flex items-center justify-center px-6 text-center">
          {page.status === "loading" && <span className="skeleton h-40 w-full max-w-md rounded-[20px]" />}
          {page.status === "error" && <p className="text-sm text-fg-2">{page.message}</p>}
          {stats && stats.plays === 0 && <p className="text-fg-2">{t.rewind.empty(year)}</p>}
        </div>
        {slides[shown] && (
          <div
            ref={card}
            data-rewind-card
            className="absolute top-1/2 left-1/2 text-center"
            style={{ width: CARD_W, transform: `translate(-50%, -50%) scale(${scale})` }}
          >
            <SlideView key={slides[shown].key} slide={slides[shown]} />
          </div>
        )}
      </div>

      <div className="flex items-center justify-center gap-2 px-4 pt-2 pb-6">
        {slides.length > 1 && (
          <button type="button" onClick={() => go(shown - 1)} aria-label={t.rewind.previous} className="grid size-11 place-items-center rounded-full bg-surface-2 ring-1 ring-line">
            <CaretLeftIcon size={20} />
          </button>
        )}
        {stats && stats.plays > 0 && (
          <>
            <button type="button" onClick={playTop} className="flex h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink">
              <PlayIcon size={18} weight="fill" /> {t.rewind.playTop}
            </button>
            <button
              type="button"
              onClick={() => void share()}
              aria-label={t.rewind.share}
              title={t.rewind.share}
              disabled={making !== null}
              className={cn(
                "flex h-11 min-w-11 items-center justify-center gap-2 rounded-full bg-surface-2 ring-1 ring-line",
                making !== null && "px-4 text-sm font-semibold tabular-nums",
              )}
            >
              <ShareNetworkIcon size={20} />
              {making !== null && <span data-rewind-making>{t.rewind.making(making)}</span>}
            </button>
          </>
        )}
        {slides.length > 1 && (
          <button type="button" onClick={() => go(shown + 1)} aria-label={t.rewind.next} className="grid size-11 place-items-center rounded-full bg-surface-2 ring-1 ring-line">
            <CaretRightIcon size={20} />
          </button>
        )}
      </div>
    </div>
  );
}

type T = ReturnType<typeof useT>;

const OVER = "text-[13px] font-semibold tracking-wide text-accent-text uppercase";

/** One card, laid out CARD_W wide (the stage scales it). */
function SlideView({ slide }: { slide: RewindSlide }) {
  if (slide.kind === "big") {
    return (
      <div className="rewind-in flex flex-col items-center gap-3">
        <p className={OVER}>{slide.over}</p>
        <div className={cn("leading-tight font-bold tracking-tight", slide.huge ? "text-[88px] leading-none" : "text-[40px]")}>{slide.value}</div>
        {slide.under.map((line) => (
          <p key={line} className="text-base text-fg-2">
            {line}
          </p>
        ))}
      </div>
    );
  }
  if (slide.kind === "artist") {
    return (
      <div className="rewind-in flex flex-col items-center gap-4">
        <p className={OVER}>{slide.over}</p>
        <Artwork src={slide.art} className="size-44 rounded-full shadow-lg" />
        <p className="text-3xl font-bold tracking-tight">{slide.name}</p>
        <p className="text-fg-2">{slide.sub}</p>
      </div>
    );
  }
  return (
    <div className="rewind-in flex flex-col gap-4">
      <p className={OVER}>{slide.over}</p>
      <ol className="flex flex-col gap-3 text-left">
        {slide.rows.map((r, i) => (
          <li key={r.key} className="flex items-center gap-3">
            <span className="w-6 text-right text-lg font-bold text-fg-3 tabular-nums">{i + 1}</span>
            {r.art !== undefined && <Artwork src={r.art} className={cn("size-12 shrink-0", slide.round ? "rounded-full" : "rounded-[10px]")} />}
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
function slidesOf(s: Stats, genres: { name: string; share: number }[], year: number, t: T, lang: string, name?: string): RewindSlide[] {
  const slides: RewindSlide[] = [];
  slides.push({ kind: "big", key: "intro", over: t.rewind.intro, value: String(year), under: name ? [name] : [], huge: true });
  slides.push({ kind: "big", key: "time", over: t.rewind.listened, value: t.rewind.minutes(Math.round(s.minutes)), under: [t.rewind.days(s.days, s.plays)] });
  const top = s.topArtists[0];
  if (top) {
    slides.push({ kind: "artist", key: "artist", over: t.rewind.artistOfYear, art: top.art, name: top.name, sub: t.rewind.artistPlays(top.count, Math.round(top.minutes)) });
  }
  if (s.topArtists.length > 1) {
    slides.push({
      kind: "list",
      key: "artists",
      over: t.rewind.topArtists,
      round: true,
      rows: s.topArtists.slice(0, 5).map((a) => ({ key: a.key, art: a.art, title: a.name, sub: t.stats.playsN(a.count) })),
    });
  }
  if (s.topTracks.length) {
    slides.push({
      kind: "list",
      key: "songs",
      over: t.rewind.topSongs,
      rows: s.topTracks.slice(0, 5).map((x) => ({ key: x.track.id, art: x.track.thumb, title: x.track.title, sub: x.track.artist })),
    });
  }
  if (genres.length) {
    slides.push({
      kind: "list",
      key: "genres",
      over: t.rewind.genres,
      rows: genres.map((g) => ({ key: g.name, title: genreLabel(g.name), sub: `${Math.round(g.share * 100)}%` })),
    });
  }
  if (s.dated) {
    const hour = s.hours.indexOf(Math.max(...s.hours));
    const day = s.weekdays.indexOf(Math.max(...s.weekdays));
    // Monday first, as the stats count them.
    const dayName = new Date(2024, 0, 1 + day).toLocaleDateString(lang, { weekday: "long" });
    const under = [t.rewind.peak(hour, dayName)];
    if (s.bestDay) under.push(t.rewind.bestDay(new Date(s.bestDay.day).toLocaleDateString(lang, { day: "numeric", month: "long" }), s.bestDay.plays));
    slides.push({ kind: "big", key: "when", over: t.rewind.when, value: `${hour}:00`, under });
    slides.push({ kind: "big", key: "streak", over: t.rewind.streak, value: t.rewind.streakDays(s.streak.longest), under: [t.rewind.variety(s.tracks, s.artists)] });
  }
  slides.push({ kind: "big", key: "outro", over: t.rewind.outro, value: APP_NAME, under: [t.rewind.outroBody] });
  return slides;
}
