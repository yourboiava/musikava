import { QueueIcon, TrashIcon } from "@phosphor-icons/react";
import type { Messages } from "../i18n/en";
import type { Track } from "../lib/types";
import { usePlayer } from "../player/player";
import { useLibrary } from "../stores/library";
import { useRooms } from "../stores/rooms";
import { toast } from "../stores/ui";
import type { SwipeAction } from "./Swipe";

/**
 * A row swiped right: the track goes in the queue, after what you queued before (see the player's `byYou`). A guest
 * in a room is asked first: this device's queue or the room's (RoomAddDialog).
 */
export function swipeToQueue(track: Track, t: Messages): SwipeAction {
  return {
    run: () => {
      const rooms = useRooms.getState();
      if (rooms.room?.role === "guest") rooms.setAsking(track);
      else usePlayer.getState().addToQueue(track);
    },
    label: t.trackMenu.addToQueue,
    icon: <QueueIcon size={20} weight="bold" />,
  };
}

/**
 * A row of one of your playlists swiped left: out of the playlist, with Undo for a few seconds (a swipe is easy to
 * make by mistake), which puts it back where it was.
 */
export function swipeOutOfPlaylist(playlistId: string, track: Track, t: Messages): SwipeAction {
  return {
    run: () => {
      const lib = useLibrary.getState();
      const playlist = lib.playlists.find((p) => p.id === playlistId);
      if (!playlist) return;
      const order = playlist.tracks.map((x) => x.id);
      void lib.removeFromPlaylist(playlistId, track.id);
      toast(t.swipe.removed(track.title, playlist.name), "info", {
        label: t.swipe.undo,
        run: async () => {
          await useLibrary.getState().addToPlaylist(playlistId, track);
          await useLibrary.getState().reorderPlaylist(playlistId, order);
        },
      });
    },
    label: t.swipe.remove,
    icon: <TrashIcon size={20} weight="bold" />,
  };
}
