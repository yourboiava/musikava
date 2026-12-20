import { create } from "zustand";
import type { Episode, PodcastCard, Station } from "../lib/types";

/*
 * Podcasts and live streams, kept on this device and apart from the music's library: shows followed, the podcasts'
 * own list ("Up next"), favourite and recent stations. Nothing here reaches stats, history or playlists.
 * shortcut: stored on this device only (localStorage), not synced through the server; move to the library's sync
 * when people want it on every device.
 */

const KEY = "musikava:podcasts";
const RECENT_STATIONS = 12;
const RECENT_SHOWS = 12;

interface Saved {
  followed: PodcastCard[];
  list: Episode[];
  stations: Station[];
  recentStations: Station[];
  recentShows: PodcastCard[];
}

interface PodcastsState extends Saved {
  toggleFollow(show: PodcastCard): void;
  /** Adds an episode to the podcasts' list, or takes it out when it's there. */
  toggleList(episode: Episode): void;
  removeFromList(id: string): void;
  toggleStation(station: Station): void;
  /** A station just tuned in: first among the recent ones. */
  tuned(station: Station): void;
  /** A show one of whose episodes just started: first among the recent ones. */
  played(show: PodcastCard): void;
  /** One station off the recent ones, or all of them (no id). */
  forgetStation(id?: string): void;
  /** One show off the recent ones, or all of them (no id). */
  forgetShow(id?: string): void;
}

function read(): Saved {
  const empty: Saved = { followed: [], list: [], stations: [], recentStations: [], recentShows: [] };
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Saved>;
    const arr = <T,>(x: unknown): T[] => (Array.isArray(x) ? (x as T[]) : []);
    return { followed: arr(v.followed), list: arr(v.list), stations: arr(v.stations), recentStations: arr(v.recentStations), recentShows: arr(v.recentShows) };
  } catch {
    return empty;
  }
}

const without = <T extends { id: string }>(items: T[], id: string) => items.filter((x) => x.id !== id);
const toggled = <T extends { id: string }>(items: T[], item: T) => (items.some((x) => x.id === item.id) ? without(items, item.id) : [item, ...items]);

export const usePodcasts = create<PodcastsState>((set, get) => {
  const save = (patch: Partial<Saved>) => {
    set(patch);
    const { followed, list, stations, recentStations, recentShows } = get();
    try {
      localStorage.setItem(KEY, JSON.stringify({ followed, list, stations, recentStations, recentShows }));
    } catch {
      /* storage full or off: kept for this session */
    }
  };
  return {
    ...read(),
    toggleFollow: (show) => save({ followed: toggled(get().followed, show) }),
    // The list plays in the order things were added: new ones at the end.
    toggleList: (ep) => save({ list: get().list.some((x) => x.id === ep.id) ? without(get().list, ep.id) : [...get().list, ep] }),
    removeFromList: (id) => save({ list: without(get().list, id) }),
    toggleStation: (station) => save({ stations: toggled(get().stations, station) }),
    tuned: (station) => save({ recentStations: [station, ...without(get().recentStations, station.id)].slice(0, RECENT_STATIONS) }),
    played: (show) => save({ recentShows: [show, ...without(get().recentShows, show.id)].slice(0, RECENT_SHOWS) }),
    forgetStation: (id) => save({ recentStations: id ? without(get().recentStations, id) : [] }),
    forgetShow: (id) => save({ recentShows: id ? without(get().recentShows, id) : [] }),
  };
});
