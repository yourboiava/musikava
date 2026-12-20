import { ClockIcon, DotsThreeIcon, HeartIcon, VideoCameraIcon } from "@phosphor-icons/react";
import { memo, useRef, useState, type MouseEvent } from "react";
import { TOUCH, useMediaQuery } from "../hooks/useMediaQuery";
import { useT } from "../i18n";
import { cn, formatTime } from "../lib/format";
import type { Track } from "../lib/types";
import { isShownTrack, usePlayer } from "../player/player";
import { useAppearance } from "../stores/appearance";
import { useLibrary } from "../stores/library";
import { useRecent } from "../stores/recent";
import { availableNow, isPersonal, useAvailability } from "../stores/downloads";
import { serverCopyOf, useServerFiles } from "../stores/serverFiles";
import { useUi } from "../stores/ui";
import { AlbumLink, ArtistLink } from "./ArtistLink";
import { Artwork } from "./Artwork";
import { Equalizer } from "./Brand";
import { DownloadedMark } from "./Downloads";
import { swipeOutOfPlaylist, swipeToQueue } from "./swipeActions";
import { Swipe } from "./Swipe";
import { Check, pressedOn, SelectedCount, SelectionBar, Short } from "./Selection";

interface RowProps {
  track: Track;
  position: number;
  onPlay: () => void;
  playlistId?: string;
  showAlbum: boolean;
  /** Lists you can pick tracks from (see TrackList). */
  selectable?: boolean;
  selected?: boolean;
  /** Something is picked: taps pick instead of playing (and on a touch screen, the checkboxes show). */
  selecting?: boolean;
  onToggle?: () => void;
  /** A touch screen rather than a mouse (see TrackList). */
  touch?: boolean;
  /** In the radio playlist: the checkbox keeps the track, on every device (see TrackList's keep). */
  kept?: boolean;
  onKeep?: () => void;
  /** A removed download still in a downloaded playlist: grey, and its menu can take it off the list. */
  forget?: () => void;
}

const TrackRow = memo(function TrackRow({
  track,
  position,
  onPlay,
  playlistId,
  showAlbum,
  selectable,
  selected,
  selecting,
  onToggle: toggleGiven,
  touch,
  kept,
  onKeep,
  forget,
}: RowProps) {
  // Also a track playing on the device this one controls.
  const isCurrent = usePlayer((s) => isShownTrack(s, track));
  const isPlaying = usePlayer((s) => s.remote?.playing ?? (s.status === "playing" || s.status === "loading"));
  const isFavorite = useLibrary((s) => s.favorites.some((t) => t.id === track.id));
  const hasCopy = useServerFiles((s) => isPersonal(track.id) && !!serverCopyOf(track, s));
  const toggleFavorite = useLibrary((s) => s.toggleFavorite);
  // A file not on this device, or nothing to stream it with: grey, and a tap does nothing.
  // Playing on another device: a file of your own goes there only with a copy on the server; without one it's grey here
  // until the music comes back to this device.
  const stuckHere = usePlayer((s) => !!s.remote) && isPersonal(track.id) && !hasCopy;
  const offHere = useAvailability(track.id) !== "ok" || stuckHere;
  const unavailable = offHere || !!forget;
  // A greyed row can't be picked either: it would go in the queue.
  const onToggle = offHere ? undefined : toggleGiven;
  const openMenu = useUi((s) => s.openMenu);
  const art = useRef<HTMLDivElement>(null);
  const t = useT();
  // Checkboxes only while something is picked, mouse or touch: the first pick comes from the menu's "Select".
  const checks = !!onKeep || !!(selectable && selecting);

  const menuAt = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const fromButton = e.type === "click";
    openMenu({
      track,
      playlistId,
      x: fromButton ? r.right - 256 : e.clientX,
      y: fromButton ? r.bottom + 6 : e.clientY,
      select: selectable && onToggle ? { selected: !!selected, toggle: onToggle } : undefined,
      forget,
    });
  };

  return (
    <Swipe
      as="li"
      right={selecting || offHere ? undefined : swipeToQueue(track, t)}
      left={selecting || !playlistId ? undefined : swipeOutOfPlaylist(playlistId, track, t)}
      onContextMenu={(e) => {
        // On a touch screen, in a list you can pick from, a long press on the artwork picks the track; anywhere else
        // it opens the menu, which has "Select" too. A right click always opens the menu.
        if (touch && selectable && onToggle && pressedOn(art.current, e)) {
          e.preventDefault();
          onToggle();
          return;
        }
        menuAt(e);
      }}
      className={cn(
        "group relative grid items-center gap-3 rounded-xl px-2 py-1.5 transition-colors duration-150 select-none hover:bg-surface-2 md:px-3 [-webkit-touch-callout:none]",
        unavailable && "opacity-40",
        // Narrow: the heart and duration, then the "..." button where there's no long press (a mouse).
        checks ? (touch ? "grid-cols-[auto_auto_1fr_auto]" : "grid-cols-[auto_auto_1fr_auto_auto]") : touch ? "grid-cols-[auto_1fr_auto]" : "grid-cols-[auto_1fr_auto_auto]",
        checks
          ? showAlbum
            ? "md:grid-cols-[auto_28px_auto_1fr_auto_auto] lg:grid-cols-[auto_28px_auto_minmax(0,1.4fr)_minmax(0,1fr)_auto_auto]"
            : "md:grid-cols-[auto_28px_auto_1fr_auto_auto]"
          : showAlbum
            ? "md:grid-cols-[28px_auto_1fr_auto_auto] lg:grid-cols-[28px_auto_minmax(0,1.4fr)_minmax(0,1fr)_auto_auto]"
            : "md:grid-cols-[28px_auto_1fr_auto_auto]",
      )}
    >
      <button
        type="button"
        onClick={selecting && onToggle ? onToggle : unavailable ? undefined : onPlay}
        aria-disabled={unavailable || undefined}
        data-warm={selecting ? undefined : track.id}
        aria-label={t.common.playX(track.title)}
        className="absolute inset-0 rounded-xl focus-visible:outline-offset-[-2px]"
      />

      {checks && (
        <button
          type="button"
          role="checkbox"
          aria-checked={onKeep ? !!kept : !!selected}
          aria-label={onKeep ? (kept ? t.radio.unkeep(track.title) : t.radio.keep(track.title)) : t.selection.select(track.title)}
          title={onKeep ? (kept ? t.radio.unkeep(track.title) : t.radio.keep(track.title)) : undefined}
          onClick={onKeep ?? onToggle}
          className="relative z-10 -my-1.5 -ml-2 flex h-14 w-10 items-center justify-center"
        >
          <Check on={onKeep ? !!kept : !!selected} />
        </button>
      )}

      <span className="pointer-events-none hidden justify-center font-mono text-[13px] text-fg-3 tabular-nums md:flex">
        {isCurrent ? <Equalizer live={isPlaying} /> : position + 1}
      </span>

      <div ref={art} className="pointer-events-none relative">
        <Artwork src={track.thumb} className="size-11 rounded-[10px]" />
        {isCurrent && (
          <span className="absolute inset-0 grid place-items-center rounded-[10px] bg-black/45 md:hidden">
            <Equalizer live={isPlaying} />
          </span>
        )}
      </div>

      <div className="pointer-events-none min-w-0">
        <p className={cn("truncate text-[15px] leading-tight font-medium", isCurrent ? "text-accent-text" : "text-fg")}>
          {track.title}
        </p>
        <p className="mt-0.5 flex items-center gap-1.5 truncate text-[13px] text-fg-2">
          <DownloadedMark track={track} />
          {track.kind === "video" && <VideoCameraIcon size={13} className="shrink-0 text-fg-3" aria-label={t.common.video} />}
          {/* On phones the whole row plays; there the artist is one tap away in the row's menu. */}
          <ArtistLink track={track} className="relative z-10 truncate md:pointer-events-auto" />
          {track.plays && <span className="shrink-0 text-fg-3">· {track.plays}</span>}
        </p>
      </div>

      {showAlbum && (
        <p className="pointer-events-none hidden truncate text-sm text-fg-2 lg:block">
          <AlbumLink track={track} className="pointer-events-auto relative z-10" />
        </p>
      )}

      {/* The heart: a song into Favorites at a tap, without playing it (the row's own button is under it). */}
      <div className="relative z-10 flex items-center gap-0.5 md:gap-1">
        <button
          type="button"
          onClick={() => void toggleFavorite(track)}
          aria-label={isFavorite ? t.common.removeFromFavorites : t.common.addToFavorites}
          title={isFavorite ? t.common.removeFromFavorites : t.common.addToFavorites}
          className={cn(
            "grid size-9 place-items-center rounded-full transition-[color,transform] active:scale-90 md:size-8",
            isFavorite ? "text-accent-text" : "text-fg-3 hover:text-fg focus-visible:text-fg",
          )}
        >
          <HeartIcon size={17} weight={isFavorite ? "fill" : "regular"} />
        </button>
        <span className="pointer-events-none w-10 text-right font-mono text-[13px] text-fg-3 tabular-nums md:w-11">
          {track.duration ? formatTime(track.duration) : ""}
        </span>
      </div>

      {/* On a touch screen a long press on the row opens the menu: no button for it. */}
      {!touch && (
      <button
        type="button"
        onClick={menuAt}
        aria-label={t.trackList.moreFor(track.title)}
        title={t.trackList.more}
        className="relative z-10 grid size-9 place-items-center rounded-full text-fg-2 transition-[opacity,background-color] hover:bg-surface-3 hover:text-fg md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
      >
        <DotsThreeIcon size={22} weight="bold" />
      </button>
      )}
    </Swipe>
  );
});

/** Picking tracks from a list (Favorites, your playlists, history): the selection bar's extras. */
export interface ListSelection {
  /** Takes the picked tracks out of this list (the "..." menu's "Remove"); `done` clears the selection. */
  remove?: (chosen: Track[], done: () => void) => void;
  /** No "Favorite" action (the Favorites page itself). */
  noFavorite?: boolean;
  /** The page shows no header bar on a computer: the selection bar sticks to the top. */
  noPageHeader?: boolean;
}

interface ListProps {
  tracks: Track[];
  /** Full list to queue when a row is played, if `tracks` is only a preview of it. */
  context?: Track[];
  playlistId?: string;
  showAlbum?: boolean;
  header?: boolean;
  /**
   * Tracks can be picked, Spotify-style: with nothing picked, tapping a row plays it; while picking, taps pick. With a
   * mouse every row has a checkbox. On a touch screen there are none until something is picked: a long press on the
   * artwork picks a track, and so does "Select" in the row's menu. A selection bar plays, favorites or adds them.
   */
  selection?: ListSelection;
  /**
   * The radio playlist: each row's checkbox keeps the track (regenerating replaces the others), shown on every device,
   * a phone too; it takes the place of picking tracks.
   */
  keep?: { kept: ReadonlySet<string>; toggle: (track: Track) => void; setAll: (on: boolean) => void };
  /** Removed downloads listed in a downloaded playlist (Offline): grey, and off the list from their menu. */
  gone?: { ids: ReadonlySet<string>; forget: (track: Track) => void };
  /** Search results: a tapped track plays with its radio after it (similar tracks), not the other results. */
  radio?: boolean;
}

export function TrackList({ tracks, context, playlistId, showAlbum: albumWanted = true, header = true, selection, keep, gone, radio }: ListProps) {
  const playFrom = usePlayer((s) => s.playFrom);
  const playList = usePlayer((s) => s.playList);
  const startRadio = usePlayer((s) => s.startRadio);
  const pushRecent = useRecent((s) => s.push);
  const t = useT();
  // Pages ask for the album column where it makes sense; Settings can turn it off everywhere.
  const showAlbum = useAppearance((s) => s.albumColumn) && albumWanted;
  const touch = useMediaQuery(TOUCH);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  // On a touch screen every list can be picked from (a long press on the artwork); with a mouse, the lists that ask.
  const pickable = !keep && (!!selection || touch);
  const chosen = pickable ? tracks.filter((x) => picked.has(x.id)) : [];
  // "Select all" leaves out the greyed rows.
  const usable = pickable ? tracks.filter((x) => availableNow(x.id) === "ok") : [];
  const allSelected = usable.length > 0 && usable.every((x) => picked.has(x.id));
  const checks = !!keep || (pickable && chosen.length > 0);
  const keptHere = keep ? tracks.filter((x) => keep.kept.has(x.id)).length : 0;
  const allKept = !!keep && tracks.length > 0 && keptHere === tracks.length;
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <div>
      {keep && (
        <div className="-mx-2 mb-2 flex items-center gap-3 px-2 md:-mx-3 md:px-3">
          <button
            type="button"
            role="checkbox"
            aria-checked={allKept}
            onClick={() => keep.setAll(!allKept)}
            className="flex h-10 items-center gap-2.5 rounded-full pr-3 pl-1.5 text-sm font-medium text-fg-2 hover:text-fg"
          >
            <Check on={allKept} />
            {allKept ? t.radio.keepNone : t.radio.keepAll}
          </button>
          <span className="font-mono text-xs text-fg-3">{t.radio.keptCount(keptHere)}</span>
        </div>
      )}
      {pickable && (selection || chosen.length > 0) && (
        <SelectionBar
          className="-mx-2 mb-2 md:-mx-3"
          chosen={chosen}
          all={tracks}
          allSelected={allSelected}
          onToggleAll={() => setPicked(allSelected ? new Set() : new Set(usable.map((x) => x.id)))}
          label={chosen.length ? <SelectedCount n={chosen.length} total={tracks.length} /> : <Short phone={t.selection.all} wide={t.selection.selectAll} />}
          noFavorite={selection?.noFavorite}
          noPageHeader={selection?.noPageHeader}
          onRemove={selection?.remove ? (c) => selection.remove?.(c, () => setPicked(new Set())) : undefined}
        />
      )}
      {header && (
        <div
          className={cn(
            "mb-1 hidden items-center gap-3 border-b border-line px-3 pb-2 text-xs font-medium tracking-wide text-fg-3 md:grid",
            checks
              ? showAlbum
                ? "md:grid-cols-[32px_28px_44px_1fr_auto_auto] lg:grid-cols-[32px_28px_44px_minmax(0,1.4fr)_minmax(0,1fr)_auto_auto]"
                : "md:grid-cols-[32px_28px_44px_1fr_auto_auto]"
              : showAlbum
                ? "md:grid-cols-[28px_44px_1fr_auto_auto] lg:grid-cols-[28px_44px_minmax(0,1.4fr)_minmax(0,1fr)_auto_auto]"
                : "md:grid-cols-[28px_44px_1fr_auto_auto]",
          )}
        >
          {checks && <span />}
          <span className="text-center font-mono">#</span>
          <span />
          <span>{t.trackList.title}</span>
          {showAlbum && <span className="hidden lg:block">{t.trackList.album}</span>}
          <span className="flex w-[84px] justify-end pr-0.5">
            <ClockIcon size={15} aria-label={t.trackList.duration} />
          </span>
          <span className="w-9" />
        </div>
      )}
      <ul className="flex flex-col">
        {tracks.map((t, i) => (
          <TrackRow
            key={`${t.id}-${i}`}
            track={t}
            position={i}
            playlistId={playlistId}
            showAlbum={showAlbum}
            onPlay={() => {
              // The list in the queue (the radio playlist, the album playing): the track plays from the queue, and the
              // tracks before it stay up next.
              if (radio) {
                // It starts at once; the radio follows it as soon as it comes (startRadio keeps the track going).
                playList([t], 0);
                void startRadio(t, true);
              } else playFrom(context ?? tracks, i);
              // A file of your own stays out of Recent: it plays on this device only.
              if (!isPersonal(t.id)) pushRecent({ kind: "track", track: tracks[i] });
            }}
            selectable={pickable}
            selected={picked.has(t.id)}
            selecting={chosen.length > 0}
            onToggle={pickable ? () => toggle(t.id) : undefined}
            touch={touch}
            kept={keep?.kept.has(t.id)}
            onKeep={keep ? () => keep.toggle(t) : undefined}
            forget={gone?.ids.has(t.id) ? () => gone.forget(t) : undefined}
          />
        ))}
      </ul>
    </div>
  );
}

export function TrackListSkeleton({ rows = 8 }: { rows?: number }) {
  const t = useT();
  return (
    <ul aria-label={t.common.loading} className="flex flex-col gap-1">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-3 px-2 py-1.5 md:px-3">
          <span className="hidden w-7 md:block" />
          <span className="skeleton size-11 rounded-[10px]" />
          <span className="flex flex-1 flex-col gap-2">
            <span className="skeleton h-3.5 rounded-full" style={{ width: `${46 + ((i * 17) % 38)}%` }} />
            <span className="skeleton h-3 rounded-full" style={{ width: `${22 + ((i * 11) % 20)}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}
