import { BroadcastIcon, StarIcon, XIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Artwork } from "../components/Artwork";
import { IconButton } from "../components/IconButton";
import { EmptyState, PageHeader, Section } from "../components/Page";
import { ScrollRow } from "../components/ScrollRow";
import { MoreOnScroll, usePagedSearch, type FetchPage } from "../hooks/usePagedSearch";
import { useT } from "../i18n";
import { api } from "../lib/api";
import { cn } from "../lib/format";
import type { Station } from "../lib/types";
import { selectCurrent, usePlayer } from "../player/player";
import { usePodcasts } from "../stores/podcasts";
import { Chips, ClearRecent, SearchBox } from "./Podcasts";

/*
 * Live streams: 24/7 radios on YouTube, a section of their own. Pick a station and it plays on by itself (the player
 * tunes in again when the stream drops); nothing reaches the music's stats, history or playlists. Stations come from
 * live searches (categories or your own), so the choice is always what's live now.
 */

/** A station "on air": the dot that says it's live. */
export function OnAir({ className }: { className?: string }) {
  const t = useT();
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-danger", className)}>
      <span aria-hidden="true" className="size-2 animate-pulse rounded-full bg-danger" />
      {t.live.onAir}
    </span>
  );
}

/** How many recent stations the page shows, in one row. */
const RECENT_SHOWN = 6;

const findStations: FetchPage<Station> = (q, more, signal) => api.searchLive(q, more, signal).then((r) => ({ items: r.stations, more: r.more }));

/** `onForget`: a recent station, with a button that takes it off the recent ones. */
function StationTile({ station, className, onForget }: { station: Station; className?: string; onForget?: () => void }) {
  const t = useT();
  const playList = usePlayer((s) => s.playList);
  const playing = usePlayer((s) => selectCurrent(s)?.id === station.id);
  const favorite = usePodcasts((s) => s.stations.some((x) => x.id === station.id));
  const toggleStation = usePodcasts((s) => s.toggleStation);
  const tuned = usePodcasts((s) => s.tuned);
  const tuneIn = () => {
    tuned(station);
    playList([station], 0);
  };
  return (
    <li className={cn("flex flex-col gap-2", className)}>
      <button type="button" onClick={tuneIn} aria-label={t.live.tuneIn(station.title)} className={cn("group relative overflow-hidden rounded-[14px]", playing && "after:pointer-events-none after:absolute after:inset-0 after:rounded-[14px] after:ring-2 after:ring-accent after:ring-inset")}>
        <Artwork src={station.art} fallback={station.thumb} alt="" className="aspect-video w-full transition-transform duration-300 group-hover:scale-[1.03]" iconSize={32} />
        {playing && <OnAir className="absolute top-2 left-2 rounded-full bg-bg/80 px-2 py-1" />}
      </button>
      <div className="flex items-start gap-2">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="line-clamp-2 text-[14px] font-medium text-fg">{station.title}</span>
          <span className="truncate text-[12px] text-fg-3">{[station.artist, station.watching].filter(Boolean).join(" · ")}</span>
        </span>
        <IconButton label={favorite ? t.live.unfavorite : t.live.favorite} active={favorite} onClick={() => toggleStation(station)} size="sm">
          <StarIcon size={16} weight={favorite ? "fill" : "regular"} className={favorite ? "text-accent-text" : undefined} />
        </IconButton>
        {onForget && (
          <IconButton label={t.common.forgetRecent} onClick={onForget} size="sm">
            <XIcon size={16} />
          </IconButton>
        )}
      </div>
    </li>
  );
}

const stationGrid = "grid grid-cols-1 gap-5 px-4 sm:grid-cols-2 md:px-6 lg:grid-cols-3 xl:grid-cols-4";

function Stations({ items }: { items: Station[] }) {
  return (
    <ul className={stationGrid}>
      {items.map((s) => (
        <StationTile key={s.id} station={s} />
      ))}
    </ul>
  );
}

export default function Live() {
  const t = useT();
  const favorites = usePodcasts((s) => s.stations);
  const recent = usePodcasts((s) => s.recentStations);
  const forgetStation = usePodcasts((s) => s.forgetStation);
  const current = usePlayer(selectCurrent);
  const [query, setQuery] = useState(t.live.categories[0][1]);
  const paged = usePagedSearch(query, findStations);
  const { items: found, failed } = paged;

  const onAir = current?.kind === "live" ? (current as Station) : null;
  return (
    <div className="flex flex-col gap-8 pb-8">
      <PageHeader title={t.live.title} mobileOnly />
      <div className="flex items-center gap-4 px-4 pt-2 md:px-6 md:pt-10">
        <span className="grid size-16 shrink-0 place-items-center rounded-[18px] bg-surface-3 text-accent-text">
          <BroadcastIcon size={34} weight="fill" />
        </span>
        <h1 className="text-3xl font-semibold tracking-tight md:text-5xl">{t.live.title}</h1>
      </div>

      {onAir && (
        <Section title={t.live.nowPlaying}>
          <div className="mx-4 flex items-center gap-4 rounded-[16px] bg-surface-2 p-3 md:mx-6">
            <Artwork src={onAir.art} fallback={onAir.thumb} alt="" className="aspect-video w-32 shrink-0 rounded-[10px]" />
            <span className="flex min-w-0 flex-col gap-1">
              <OnAir />
              <span className="line-clamp-2 text-[15px] font-semibold">{onAir.title}</span>
              <span className="truncate text-[12px] text-fg-3">{onAir.artist}</span>
            </span>
          </div>
        </Section>
      )}

      {favorites.length > 0 && (
        <Section title={t.live.favorites}>
          <Stations items={favorites} />
        </Section>
      )}
      {recent.length > 0 && (
        <ScrollRow title={t.live.recent} action={<ClearRecent onClear={() => forgetStation()} />}>
          {recent.slice(0, RECENT_SHOWN).map((s) => (
            <StationTile key={s.id} station={s} onForget={() => forgetStation(s.id)} className="w-64 shrink-0 snap-start md:w-72" />
          ))}
        </ScrollRow>
      )}

      <Section title={t.live.discover}>
        <SearchBox label={t.live.searchLabel} placeholder={t.live.searchPlaceholder} onSearch={setQuery} />
        <Chips items={t.live.categories} chosen={query} onPick={setQuery} />
        {failed ? (
          <EmptyState icon={<BroadcastIcon size={28} />} title={t.live.unavailable} body={t.podcasts.tryAgain} />
        ) : found === null ? (
          <p className="px-4 text-[14px] text-fg-3 md:px-6">{t.common.loading}</p>
        ) : found.length ? (
          <>
            <Stations items={found} />
            <MoreOnScroll paged={paged} />
          </>
        ) : (
          <p className="px-4 text-[14px] text-fg-3 md:px-6">{t.live.noResults}</p>
        )}
      </Section>
    </div>
  );
}
