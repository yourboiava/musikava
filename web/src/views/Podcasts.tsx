import { CheckIcon, CloudArrowDownIcon, MicrophoneStageIcon, PlayIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { Artwork } from "../components/Artwork";
import { IconButton } from "../components/IconButton";
import { BackButton, EmptyState, PageHeader, Section } from "../components/Page";
import { MoreOnScroll, usePagedSearch, type FetchPage } from "../hooks/usePagedSearch";
import { useT } from "../i18n";
import { api } from "../lib/api";
import { cn, formatTime } from "../lib/format";
import { paths } from "../lib/routes";
import type { Episode, PodcastCard, PodcastPage } from "../lib/types";
import { selectCurrent, usePlayer } from "../player/player";
import { downloadedEpisodes, useDownloads } from "../stores/downloads";
import { usePodcasts } from "../stores/podcasts";

/*
 * Podcasts: a section of their own, apart from the music. Shows found by search or by a category, followed shows,
 * the podcasts' own list (Up next) and the episodes downloaded on this device. Episodes play like tracks but never
 * reach stats, history or playlists (player.ts isMusic).
 */

/** A search box that runs on submit: the podcasts' and the live streams' pages. */
export function SearchBox({ label, placeholder, onSearch }: { label: string; placeholder: string; onSearch: (q: string) => void }) {
  const [q, setQ] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim()) onSearch(q.trim());
  };
  return (
    <form role="search" onSubmit={submit} className="px-4 md:px-6">
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        className="h-11 w-full rounded-full border border-line bg-surface-2 px-5 text-[15px] text-fg outline-none placeholder:text-fg-3 focus:border-line-strong"
      />
    </form>
  );
}

/** Ready-made searches: each a chip, the chosen one marked. */
export function Chips({ items, chosen, onPick }: { items: readonly (readonly [string, string])[]; chosen: string; onPick: (query: string) => void }) {
  return (
    <ul className="scroll-area flex gap-2 overflow-x-auto px-4 pb-1 md:px-6">
      {items.map(([label, query]) => (
        <li key={label} className="shrink-0">
          <button
            type="button"
            onClick={() => onPick(query)}
            aria-pressed={chosen === query}
            className={cn(
              "h-9 rounded-full px-4 text-[13px] font-medium transition-colors",
              chosen === query ? "bg-fg text-bg" : "bg-surface-3 text-fg-2 hover:text-fg",
            )}
          >
            {label}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** "Clear": a list of the ones heard lately, emptied (Live, Podcasts). */
export function ClearRecent({ onClear }: { onClear: () => void }) {
  const t = useT();
  return (
    <button type="button" onClick={onClear} className="rounded-full px-3 py-1.5 text-[13px] font-medium text-fg-2 hover:bg-surface-3 hover:text-fg">
      {t.common.clearRecent}
    </button>
  );
}

/** `onForget`: a recent show, with a button on its cover that takes it off the recent ones. */
function ShowTile({ show, onForget }: { show: PodcastCard; onForget?: () => void }) {
  const t = useT();
  return (
    <li className="relative">
      {onForget && (
        <button
          type="button"
          onClick={onForget}
          aria-label={t.common.forgetRecent}
          title={t.common.forgetRecent}
          className="absolute top-1.5 right-1.5 z-10 grid size-8 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm active:scale-90"
        >
          <XIcon size={15} />
        </button>
      )}
      <Link to={paths.podcast(show.id)} state={{ show }} className="group flex flex-col gap-2">
        <Artwork src={show.art || show.thumb} alt="" className="aspect-square w-full rounded-[14px]" iconSize={36} />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-[14px] font-medium text-fg group-hover:underline">{show.title}</span>
          <span className="truncate text-[12px] text-fg-3">{show.author}</span>
        </span>
      </Link>
    </li>
  );
}

const findShows: FetchPage<PodcastCard> = (q, more, signal) => api.searchPodcasts(q, more, signal).then((r) => ({ items: r.podcasts, more: r.more }));

const showGrid = "grid grid-cols-2 gap-4 px-4 sm:grid-cols-3 md:grid-cols-4 md:px-6 lg:grid-cols-5";

/** An episode: play it (the list it's in plays on), put it in Up next or take it out, download it. */
export function EpisodeRow({ episode, list, index, onRemove, show }: { episode: Episode; list: Episode[]; index: number; onRemove?: () => void; show?: PodcastCard }) {
  const t = useT();
  const playOn = usePlayer((s) => s.playList);
  const played = usePodcasts((s) => s.played);
  const playList = (items: Episode[], at: number) => {
    playOn(items, at);
    if (show) played(show);
  };
  const current = usePlayer((s) => selectCurrent(s)?.id === episode.id);
  const inList = usePodcasts((s) => s.list.some((x) => x.id === episode.id));
  const toggleList = usePodcasts((s) => s.toggleList);
  const canDownload = useDownloads((s) => s.supported);
  const downloaded = useDownloads((s) => !!s.entries[episode.id]);
  const download = useDownloads((s) => s.download);
  const info = [episode.published, episode.duration ? formatTime(episode.duration) : ""].filter(Boolean).join(" · ");
  return (
    <li className="flex items-center gap-3 rounded-[12px] px-2 py-2 hover:bg-surface-2 md:px-3">
      <button type="button" onClick={() => playList(list, index)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <Artwork src={episode.thumb} alt="" className="aspect-video w-24 shrink-0 rounded-[8px]" />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className={cn("line-clamp-2 text-[14px] font-medium", current ? "text-accent-text" : "text-fg")}>{episode.title}</span>
          <span className="truncate text-[12px] text-fg-3">{[episode.album, info].filter(Boolean).join(" · ")}</span>
        </span>
      </button>
      <IconButton label={t.podcasts.play} onClick={() => playList(list, index)} size="sm">
        <PlayIcon size={16} weight="fill" />
      </IconButton>
      {onRemove ? (
        <IconButton label={t.podcasts.removeFromList} onClick={onRemove} size="sm">
          <XIcon size={16} />
        </IconButton>
      ) : (
        <IconButton label={inList ? t.podcasts.removeFromList : t.podcasts.addToList} active={inList} onClick={() => toggleList(episode)} size="sm">
          {inList ? <CheckIcon size={16} weight="bold" className="text-accent-text" /> : <PlusIcon size={16} />}
        </IconButton>
      )}
      {canDownload && (
        <IconButton label={downloaded ? t.podcasts.downloaded : t.podcasts.download} disabled={downloaded} onClick={() => void download([episode])} size="sm">
          <CloudArrowDownIcon size={16} weight={downloaded ? "fill" : "regular"} className={downloaded ? "text-accent-text" : undefined} />
        </IconButton>
      )}
    </li>
  );
}

export default function Podcasts() {
  const t = useT();
  const followed = usePodcasts((s) => s.followed);
  const recentShows = usePodcasts((s) => s.recentShows);
  const forgetShow = usePodcasts((s) => s.forgetShow);
  const list = usePodcasts((s) => s.list);
  const removeFromList = usePodcasts((s) => s.removeFromList);
  const entries = useDownloads((s) => s.entries);
  const downloaded = downloadedEpisodes(entries) as Episode[];
  const [query, setQuery] = useState(t.podcasts.categories[0][1]);
  const paged = usePagedSearch(query, findShows);
  const { items: found, failed } = paged;

  return (
    <div className="flex flex-col gap-8 pb-8">
      <PageHeader title={t.podcasts.title} mobileOnly />
      <div className="flex items-center gap-4 px-4 pt-2 md:px-6 md:pt-10">
        <span className="grid size-16 shrink-0 place-items-center rounded-[18px] bg-surface-3 text-accent-text">
          <MicrophoneStageIcon size={34} weight="fill" />
        </span>
        <h1 className="text-3xl font-semibold tracking-tight md:text-5xl">{t.podcasts.title}</h1>
      </div>

      {list.length > 0 && (
        <Section title={t.podcasts.upNext}>
          <ul className="flex flex-col gap-1 px-2 md:px-3">
            {list.map((ep, i) => (
              <EpisodeRow key={ep.id} episode={ep} list={list} index={i} onRemove={() => removeFromList(ep.id)} />
            ))}
          </ul>
        </Section>
      )}

      {recentShows.length > 0 && (
        <Section title={t.podcasts.recentShows} action={<ClearRecent onClear={() => forgetShow()} />}>
          <ul className={showGrid}>
            {recentShows.map((s) => (
              <ShowTile key={s.id} show={s} onForget={() => forgetShow(s.id)} />
            ))}
          </ul>
        </Section>
      )}

      {followed.length > 0 && (
        <Section title={t.podcasts.following}>
          <ul className={showGrid}>
            {followed.map((s) => (
              <ShowTile key={s.id} show={s} />
            ))}
          </ul>
        </Section>
      )}

      {downloaded.length > 0 && (
        <Section title={t.podcasts.downloadedTitle}>
          <ul className="flex flex-col gap-1 px-2 md:px-3">
            {downloaded.map((ep, i) => (
              <EpisodeRow key={ep.id} episode={ep} list={downloaded} index={i} />
            ))}
          </ul>
        </Section>
      )}

      <Section title={t.podcasts.discover}>
        <SearchBox label={t.podcasts.searchLabel} placeholder={t.podcasts.searchPlaceholder} onSearch={setQuery} />
        <Chips items={t.podcasts.categories} chosen={query} onPick={setQuery} />
        {failed ? (
          <EmptyState icon={<MicrophoneStageIcon size={28} />} title={t.podcasts.unavailable} body={t.podcasts.tryAgain} />
        ) : found === null ? (
          <p className="px-4 text-[14px] text-fg-3 md:px-6">{t.common.loading}</p>
        ) : found.length ? (
          <>
            <ul className={showGrid}>
              {found.map((s) => (
                <ShowTile key={s.id} show={s} />
              ))}
            </ul>
            <MoreOnScroll paged={paged} />
          </>
        ) : (
          <p className="px-4 text-[14px] text-fg-3 md:px-6">{t.podcasts.noResults}</p>
        )}
      </Section>
    </div>
  );
}

/** A show: its header, follow, its episodes newest first (older ones on demand). */
export function PodcastShow() {
  const t = useT();
  const { id = "" } = useParams();
  const [page, setPage] = useState<PodcastPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [stalled, setStalled] = useState(false);
  const following = usePodcasts((s) => s.followed.some((x) => x.id === id));
  const toggleFollow = usePodcasts((s) => s.toggleFollow);
  const card: PodcastCard | undefined = page ? { id: page.id, title: page.title, author: page.author, thumb: page.thumb, art: page.art } : undefined;

  useEffect(() => {
    const ctrl = new AbortController();
    setPage(null);
    setFailed(false);
    setStalled(false);
    api.podcast(id, undefined, ctrl.signal).then(setPage, () => !ctrl.signal.aborted && setFailed(true));
    return () => ctrl.abort();
  }, [id]);

  const more = async () => {
    if (!page?.more || loadingMore) return;
    setLoadingMore(true);
    setStalled(false);
    try {
      const next = await api.podcast(id, page.more);
      // Older episodes come without the show's header: they take its names.
      const episodes = next.episodes.map((e) => ({ ...e, artist: page.author || page.title, album: page.title }));
      setPage({ ...page, episodes: [...page.episodes, ...episodes], more: next.more });
    } catch {
      setStalled(true); // a button to try again
    } finally {
      setLoadingMore(false);
    }
  };

  if (failed) return <EmptyState icon={<MicrophoneStageIcon size={28} />} title={t.podcasts.unavailable} body={t.podcasts.tryAgain} />;
  return (
    <div className="flex flex-col gap-6 pb-8">
      <PageHeader title={page?.title} />
      <div className="px-4 md:px-6">
        <BackButton fallback={paths.podcasts} />
      </div>
      {page && (
        <>
          <div className="flex flex-col items-center gap-5 px-4 md:flex-row md:items-end md:px-6">
            <Artwork src={page.art} alt="" className="size-44 shrink-0 rounded-[18px] shadow-[0_24px_60px_rgb(0_0_0/0.4)] md:size-52" iconSize={56} />
            <div className="flex min-w-0 flex-col items-center gap-2 md:items-start">
              <h1 className="text-center text-3xl font-semibold tracking-tight md:text-left md:text-4xl">{page.title}</h1>
              <p className="text-[14px] text-fg-2">{page.author}</p>
              <button
                type="button"
                onClick={() => card && toggleFollow(card)}
                aria-pressed={following}
                className={cn("mt-1 h-9 rounded-full px-5 text-[13px] font-semibold", following ? "border border-line-strong text-fg" : "bg-accent text-accent-ink")}
              >
                {following ? t.podcasts.unfollow : t.podcasts.follow}
              </button>
            </div>
          </div>
          {page.description && <p className="line-clamp-4 px-4 text-[14px] text-fg-2 md:px-6">{page.description}</p>}
          <Section title={t.podcasts.episodes}>
            <ul className="flex flex-col gap-1 px-2 md:px-3">
              {page.episodes.map((ep, i) => (
                <EpisodeRow key={ep.id} episode={ep} list={page.episodes} index={i} show={card} />
              ))}
            </ul>
            <MoreOnScroll paged={{ hasMore: !!page.more, loading: loadingMore, stalled, loadMore: () => void more() }} />
          </Section>
        </>
      )}
      {!page && <p className="px-4 text-[14px] text-fg-3 md:px-6">{t.common.loading}</p>}
    </div>
  );
}
