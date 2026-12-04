import { CaretRightIcon, SparkleIcon } from "@phosphor-icons/react";
import { useMemo } from "react";
import { Link } from "react-router";
import { useRemote } from "../hooks/useRemote";
import { useT } from "../i18n";
import { api } from "../lib/api";
import { startOf } from "../lib/periods";
import { rewindYear } from "../lib/rewind";
import { paths } from "../lib/routes";
import { computeStats } from "../lib/stats";
import { useLibrary } from "../stores/library";
import { Artwork } from "./Artwork";

/**
 * Home's cards about your listening: this week's Replay (time, plays, the artist you played most; opens Replay on
 * "This week"), and in December and January the year's Rewind.
 */
export function ReplayCards() {
  const t = useT();
  const playsVersion = useLibrary((s) => s.playsVersion);
  const since = startOf("week");
  const week = useRemote(`replay-week:${since}:${playsVersion}`, async (signal) => {
    const until = Date.now();
    return { log: await api.playLog(since, until, signal), until };
  });
  const stats = useMemo(() => (week.status === "ok" ? computeStats(week.data.log, since, week.data.until, false) : null), [week, since]);
  const year = rewindYear();
  const artist = stats?.topArtists[0];
  if (!year && !(stats && stats.plays > 0)) return null;
  return (
    // One column that is the screen's width (grid-cols-1), not as wide as the longest line: a long line is cut, it
    // doesn't push the page wider than the phone.
    <div className="grid grid-cols-1 gap-2 px-4 md:grid-cols-2 md:px-6">
      {year && (
        <Link
          to={paths.rewind(year)}
          className="flex min-w-0 items-center gap-3 rounded-[16px] bg-gradient-to-br from-accent to-accent/60 p-4 text-accent-ink shadow-sm transition-transform active:scale-[0.99]"
        >
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-black/15">
            <SparkleIcon size={22} weight="fill" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-semibold">{t.rewind.open(year)}</span>
            <span className="truncate text-sm opacity-85">{t.rewind.openBody}</span>
          </span>
          <CaretRightIcon size={18} />
        </Link>
      )}
      {stats && stats.plays > 0 && (
        <Link
          to={paths.stats}
          state={{ period: "week" }}
          className="flex min-w-0 items-center gap-3 rounded-[16px] bg-surface-1 p-4 ring-1 ring-line transition-colors hover:bg-surface-2"
        >
          <Artwork src={artist?.art} className="size-11 shrink-0 rounded-full" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-xs font-medium text-accent-text">{t.replay.week}</span>
            <span className="truncate font-semibold">
              {t.replay.time(stats.minutes)} <span className="text-sm font-normal text-fg-2">· {t.replay.playsSongs(stats.plays, stats.tracks)}</span>
            </span>
            {artist && <span className="truncate text-sm text-fg-2">{t.replay.top(artist.name)}</span>}
          </span>
          <CaretRightIcon size={18} className="text-fg-3" />
        </Link>
      )}
    </div>
  );
}
