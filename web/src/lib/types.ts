export interface Track {
  id: string;
  title: string;
  artist: string;
  album?: string;
  /** YouTube Music channel of the main artist, when known: opens their artist page. */
  artistId?: string;
  /** YouTube Music album the track belongs to, when known: opens the album page. */
  albumId?: string;
  /** YouTube Music's play count as it words it ("235M plays"), on an artist's top songs. Not saved. */
  plays?: string;
  duration: number;
  thumb: string;
  art: string;
  /** A podcast episode or a live stream: played like the music, never counted with it (stats, history, radio). */
  kind: "song" | "video" | "episode" | "live";
}

/** A podcast show (server/src/podcasts.ts). */
export interface PodcastCard {
  id: string;
  title: string;
  author: string;
  thumb: string;
  art: string;
}

/** An episode: a track, with when it came out as YouTube words it. */
export type Episode = Track & { kind: "episode"; published: string };

export interface PodcastPage extends PodcastCard {
  description: string;
  episodes: Episode[];
  /** Where the next (older) episodes are, when there are more. */
  more?: string;
}

/** A live stream (server/src/live.ts): a station, with how many watch it. */
export type Station = Track & { kind: "live"; watching: string };

export interface Playlist {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  tracks: Track[];
  /** A radio playlist not saved yet (server/src/types.ts RadioInfo); absent on a playlist of yours. */
  radio?: RadioInfo;
}

/** The radio playlist's state: what it started from, the tracks kept and taken out, changed since it was made. */
export interface RadioInfo {
  seed: string;
  kept: string[];
  discarded: string[];
  edited: boolean;
}

/** A change to a radio playlist: any of these. */
export interface RadioPatch {
  tracks?: Track[];
  kept?: string[];
  discarded?: string[];
}

/** An artist kept in the library. */
export interface SavedArtist {
  id: string;
  name: string;
  thumb: string;
  art: string;
  savedAt: number;
}

/** An album kept in the library. */
export interface SavedAlbum {
  id: string;
  title: string;
  artist: string;
  artistId?: string;
  year: string;
  thumb: string;
  art: string;
  savedAt: number;
}

/** A YouTube Music playlist as a search result. */
export interface PlaylistCard {
  id: string;
  title: string;
  /** YouTube Music's own line, already in the app language: "Playlist • Someone • 1.2M views". */
  info: string;
  thumb: string;
  art: string;
}

/** A YouTube Music playlist and its tracks. */
export interface YtPlaylistPage {
  id: string;
  title: string;
  author: string;
  info: string;
  description: string;
  thumb: string;
  art: string;
  tracks: Track[];
}

/** A YouTube Music playlist kept in the library: a link, it shows whatever the playlist holds when opened. */
export interface SavedYtPlaylist {
  id: string;
  title: string;
  author: string;
  thumb: string;
  art: string;
  savedAt: number;
}

/**
 * Something you searched for, opened or played, for the Search page's "Recent" list: a search, a track, an artist,
 * an album or a YouTube Music playlist. Newest first; one entry per thing (opening it again moves it on top).
 */
export type RecentItem =
  | { kind: "query"; id: string; q: string; at: number }
  | { kind: "track"; id: string; track: Track; at: number }
  | { kind: "artist"; id: string; name: string; thumb: string; at: number }
  | { kind: "album"; id: string; title: string; artist: string; artistId?: string; thumb: string; at: number }
  | { kind: "playlist"; id: string; title: string; author: string; thumb: string; at: number };

/** What the app sends to add one: the server sets the id and the time. */
export type RecentInput =
  | { kind: "query"; q: string }
  | { kind: "track"; track: Track }
  | { kind: "artist"; id: string; name: string; thumb: string }
  | { kind: "album"; id: string; title: string; artist: string; artistId?: string; thumb: string }
  | { kind: "playlist"; id: string; title: string; author: string; thumb: string };

export type RecentKind = RecentItem["kind"];

/** How often a track was played here, and when last. */
export interface PlayEntry {
  track: Track;
  count: number;
  lastPlayed: number;
}

export interface Library {
  favorites: Track[];
  playlists: Playlist[];
  history: Track[];
  /** Newest first. */
  artists: SavedArtist[];
  albums: SavedAlbum[];
  ytPlaylists: SavedYtPlaylist[];
  /** Only in backups: the server sends the play log on its own (api.plays). */
  plays?: PlayEntry[];
  /**
   * Only in backups (from this version on): the plays with their time, [track id, when (ms), how many, restored]
   * (restored, 1: plays with no time of their own, dated at the last of them).
   */
  log?: [string, number, number, 0 | 1][];
}

export interface Genre {
  id: string;
  name: string;
}

export interface GenreArtist {
  id: string;
  name: string;
  /** Cover of one of their releases in the genre. */
  thumb: string;
  art: string;
  /** A few of their songs in the genre. */
  hits: string[];
}

export interface GenrePage {
  id: string;
  name: string;
  /** First page of artists; `api.genreArtists` brings the next ones. */
  artists: GenreArtist[];
  hasMoreArtists: boolean;
  tracks: Track[];
}

/** An album or single as a cover in a list. */
export interface AlbumCard {
  id: string;
  title: string;
  /** Empty on an artist's own page. */
  artist: string;
  year: string;
  thumb: string;
  art: string;
}

/** An artist as a search result. */
export interface ArtistCard {
  id: string;
  name: string;
  /** YouTube Music's own line, already in the app language: "Artist • 1.2M subscribers". */
  info: string;
  thumb: string;
  art: string;
}

export interface ArtistPage {
  id: string;
  name: string;
  description: string;
  banner: string;
  /** Top songs, most played first. */
  tracks: Track[];
  albums: AlbumCard[];
  singles: AlbumCard[];
  /** The page's other shelves, in YouTube Music's order and with its titles. Missing from older servers. */
  shelves?: ArtistShelf[];
  /** The artist's mix on YouTube Music (api.mix), null or missing when there is none (older servers). */
  mix?: string | null;
  /** The albums' first-release years (MusicBrainz) still on their way: the page asks again in a moment. */
  yearsPending?: boolean;
}

/** A shelf of an artist page: videos (live performances too), playlists or artists; `more`: its "See all". */
export type ArtistShelf = { title: string; more?: MoreLink } & (
  | { kind: "videos"; tracks: Track[] }
  | { kind: "playlists"; playlists: PlaylistCard[] }
  | { kind: "artists"; artists: ArtistCard[] }
);

/** A genre as Last.fm's listeners tag it, with how much (0-100). */
export interface GenreTag {
  name: string;
  weight: number;
}

/** A genre, YouTube Music's and Last.fm's as one: its YouTube Music page (`id`), its Last.fm tag, or both. */
export interface AnyGenre {
  name: string;
  id: string | null;
  tag: string | null;
}

/** `fade`: over from one genre to the other; `mix`: songs to mix in, for more of the other genre. */
export type RadioMode = "fade" | "mix";

/** A queue in a genre, or moving from one genre to another (`to`). */
export interface GenreRadio {
  from: string;
  to: string | null;
  tracks: Track[];
}

/** A shelf's "See all" on YouTube Music: the page it opens. A VL... browseId is a playlist. */
export interface MoreLink {
  browseId: string;
  params?: string;
}

/**
 * A Discover shelf on Home (Ernani1234/musike#54): YouTube Music's picks, or this person's Weekly Mix. `more`: its
 * page on YouTube Music, with everything in it ("See all"); `genreId`: a mood's own page.
 */
/** `cover`: words written over the tile's picture (which chart a shelf of songs is). */
export type HomeSection = { title: string; more?: MoreLink; genreId?: string; cover?: string } & (
  | { kind: "tracks"; items: Track[] }
  | { kind: "albums"; items: AlbumCard[] }
  | { kind: "playlists"; items: PlaylistCard[] }
  | { kind: "artists"; items: ArtistCard[] }
);

/** A Daily Mix: "Daily Mix 1", what it is ("Rock · A, B, C"), its songs. */
export type DailyMixSection = { title: string; subtitle: string; kind: "tracks"; items: Track[] };

export interface HomeFeed {
  sections: HomeSection[];
}

/** The profile's "You might also like" and the live performances its artists' pages list. */
export interface Discover {
  artists: ArtistCard[];
  live: string[];
}

export interface AlbumPage {
  id: string;
  title: string;
  artist: string;
  artistId: string | null;
  /** YouTube Music's own lines, already in the app language: "Album • 1991", "13 songs • 49 minutes". */
  kind: string;
  info: string;
  thumb: string;
  art: string;
  tracks: Track[];
  /** The album as a playlist (OLAK5uy_...): its address on YouTube. Missing from older servers. */
  playlistId?: string;
}
