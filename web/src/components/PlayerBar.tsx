import { DotsThreeIcon, KeyboardIcon, QueueIcon, SidebarSimpleIcon } from "@phosphor-icons/react";
import { cn } from "../lib/format";
import { useT } from "../i18n";
import { selectShown, selectShownStatus, usePlayer, useStatusText } from "../player/player";
import { useUi } from "../stores/ui";
import { ArtistLink } from "./ArtistLink";
import { DevicesButton, ElsewhereNote } from "./Devices";
import { RoomsButton } from "./Rooms";
import { Marquee } from "./Marquee";
import { Artwork } from "./Artwork";
import { FavoriteButton, ModeSwitch, Scrubber, SleepButton, Transport, Volume, VolumePopover } from "./Controls";
import { TrackDownloadButton } from "./Downloads";
import { IconButton } from "./IconButton";
import { LyricsButton, useLyricsNavigation } from "./Lyrics";

/** Desktop and tablet player: a floating island under the content. */
export function PlayerBar() {
  // This device's track, or the one playing on the device it controls.
  const track = usePlayer(selectShown);
  const statusText = useStatusText();
  const t = useT();
  const status = usePlayer(selectShownStatus);
  const panelOpen = useUi((s) => s.panelOpen || s.drawerOpen);
  const storeTab = useUi((s) => s.panelTab);
  // On the lyrics page the panel hides its Lyrics tab and shows Playing instead.
  const panelTab = useLyricsNavigation().atLyrics && storeTab === "lyrics" ? "playing" : storeTab;
  const togglePanel = useUi((s) => s.togglePanel);
  const setShortcutsOpen = useUi((s) => s.setShortcutsOpen);
  const openMenu = useUi((s) => s.openMenu);

  return (
    <div data-rb-bar className="island shrink-0">
      <div className="island-core grid h-[84px] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 px-3 lg:px-4">
        {/* A container: in a narrow window the title keeps its room, the buttons by the track give way (all of them are
            in its menu too). */}
        <div className="@container flex min-w-0 items-center gap-3">
          {track ? (
            <>
              <button
                type="button"
                onClick={() => togglePanel("playing")}
                aria-label={t.player.showNowPlaying}
                className="group relative shrink-0 rounded-[10px] transition-transform active:scale-[0.96]"
              >
                <Artwork src={track.thumb} className="size-14 rounded-[10px]" />
              </button>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{track.title}</p>
                <div className={cn("text-[13px]", status === "error" ? "text-danger" : "text-fg-2")}>
                  {statusText ? (
                    <p className="truncate">{statusText}</p>
                  ) : (
                    <Marquee key={track.id}>
                      <ArtistLink track={track} />
                    </Marquee>
                  )}
                </div>
              </div>
              <FavoriteButton track={track} size="sm" className="@max-[228px]:hidden" />
              <TrackDownloadButton track={track} className="@max-[300px]:hidden" />
              {/* The track's menu (playlist, radio, share, download...), opening above the bar. */}
              <IconButton
                label={t.trackList.moreFor(track.title)}
                size="sm"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  openMenu({ track, x: r.left, y: r.top - 8 });
                }}
              >
                <DotsThreeIcon size={20} weight="bold" />
              </IconButton>
            </>
          ) : (
            <p className="truncate pl-1 text-sm text-fg-3">{t.player.nothingPlaying}</p>
          )}
        </div>

        <div className="flex w-[min(44vw,560px)] flex-col items-center gap-1">
          <Transport />
          <Scrubber className="w-full" />
        </div>

        <div className="flex items-center justify-end gap-1">
          <ModeSwitch className="max-2xl:hidden" />
          <LyricsButton />
          <RoomsButton />
          <DevicesButton />
          <SleepButton />
          <IconButton
            label={t.player.queue}
            size="sm"
            active={panelOpen && panelTab === "queue"}
            onClick={() => togglePanel("queue")}
          >
            <QueueIcon size={18} />
          </IconButton>
          <IconButton
            label={t.player.nowPlayingPanel}
            size="sm"
            active={panelOpen && panelTab === "playing"}
            onClick={() => togglePanel("playing")}
          >
            <SidebarSimpleIcon size={18} mirrored />
          </IconButton>
          <Volume className="max-lg:hidden" />
          <VolumePopover className="lg:hidden" />
          <IconButton label={t.player.shortcuts} size="sm" onClick={() => setShortcutsOpen(true)} className="max-xl:hidden">
            <KeyboardIcon size={18} />
          </IconButton>
        </div>
      </div>
      <ElsewhereNote className="pt-1.5 pb-0.5" />
    </div>
  );
}
