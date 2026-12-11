export type LibraryKind = "playlists" | "artists" | "albums" | "saved";

/** The Offline page's lists: an artist's downloads, an album's, a playlist's, all of them, your own files. */
export type OfflineKind = "artist" | "album" | "playlist" | "all" | "files" | "top" | "hidden" | "server";

/** Every page's address, in one place. */
export const paths = {
  home: "/",
  search: "/search",
  searchList: "/search/list",
  genre: (id: string) => `/search/genre/${encodeURIComponent(id)}`,
  artist: (id: string) => `/search/artist/${id}`,
  artistVideos: (id: string, kind: "videos" | "live") => `/search/artist/${id}/videos/${kind}`,
  album: (id: string) => `/search/album/${id}`,
  ytPlaylist: (id: string) => `/search/playlist/${id}`,
  /** Discover in full: every shelf as a tile, every row of playlists. */
  discover: "/discover",
  /** A Discover shelf in full (its items come with the link, from Home). */
  section: "/discover/section",
  /** A genre as Last.fm knows it (its songs, artists, albums and radio). */
  tag: (name: string) => `/search/tag/${encodeURIComponent(name)}`,
  lyrics: "/lyrics",
  library: "/library",
  /** One of the Library's rows in full: your playlists, artists, albums, saved YouTube playlists. */
  libraryAll: (kind: LibraryKind) => `/library/${kind}`,
  favorites: "/favorites",
  history: "/history",
  playlist: (id: string) => `/playlist/${id}`,
  profile: "/profile",
  stats: "/profile/stats",
  rewind: (year: number) => `/profile/rewind/${year}`,
  /** What's downloaded on this device (the Android app), and the audio files of your own next to it. */
  offline: "/offline",
  /** The room this device is in (hosting or a guest): what plays, what's next, who's there. */
  room: "/room",
  /** Podcasts and live streams: sections of their own, apart from the music. */
  podcasts: "/podcasts",
  podcast: (id: string) => `/podcasts/${encodeURIComponent(id)}`,
  live: "/live",
  offlineList: (kind: OfflineKind, key = "") => `/offline/${kind}${key ? `/${encodeURIComponent(key)}` : ""}`,
};

/** Hash that opens the full-screen Now Playing sheet on phones (so Back closes it). */
export const NOW_PLAYING_HASH = "now-playing";

// Musikava 1.1 and earlier used Portuguese addresses; bookmarks and installed shortcuts may still point there.
const LEGACY_PATHS: [string, string][] = [
  ["/buscar/lista", paths.searchList],
  ["/buscar/genero/", "/search/genre/"],
  ["/buscar/artista/", "/search/artist/"],
  ["/buscar", paths.search],
  ["/biblioteca", paths.library],
  ["/favoritas", paths.favorites],
  ["/historico", paths.history],
];

/** The current address for an old one, or null when it is already current. */
export function legacyRedirect(pathname: string, search: string, hash: string): string | null {
  let path = pathname;
  for (const [from, to] of LEGACY_PATHS) {
    if (pathname === from || pathname.startsWith(from.endsWith("/") ? from : `${from}/`)) {
      path = to + pathname.slice(from.length);
      break;
    }
  }
  let query = search;
  const params = new URLSearchParams(search);
  if (params.has("tipo") || params.has("ver")) {
    if (params.get("tipo") === "videos") params.set("type", "videos");
    if (params.get("ver") === "musicas") params.set("view", "songs");
    params.delete("tipo");
    params.delete("ver");
    query = params.toString() ? `?${params}` : "";
  }
  const fragment = hash === "#tocando" ? `#${NOW_PLAYING_HASH}` : hash;
  const next = path + query + fragment;
  return next === pathname + search + hash ? null : next;
}
