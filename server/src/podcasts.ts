/*
 * Podcasts, as YouTube Music lists them: shows found by search, each show's episodes. Kept apart from the music: an
 * episode is a Track of kind "episode" (no stats, no history, no radio). youtubei.js reads neither the podcast search
 * filter nor the episode rows, so both are asked and read here. Also runs on the phone (web/src/native/api.ts).
 */
import { msg, type Lang } from "./i18n.js";
import { withClient } from "./search.js";
import { HttpError, VIDEO_ID, type Track } from "./types.js";

/** A show: its YouTube Music page id (MPSP + its playlist), as search finds it. */
export interface PodcastCard {
  id: string;
  title: string;
  author: string;
  thumb: string;
  art: string;
}

/** An episode: a track, with when it came out as YouTube words it ("4 days ago", "Nov 25, 2025"). */
export type Episode = Track & { kind: "episode"; published: string };

export interface PodcastPage extends PodcastCard {
  description: string;
  episodes: Episode[];
  /** Where the next episodes are (older ones), when there are more. */
  more?: string;
}

/** YouTube Music's search filter for podcasts (the "Podcasts" chip), as ytmusicapi spells it. */
const PODCASTS_FILTER = "EgWKAQJQAWoMEA4QChADEAQQCRAF";
export const PODCAST_ID = /^MPSP[A-Za-z0-9_-]{10,60}$/;
/** A continuation token: base64url-ish, bounded. */
export const MORE = /^[A-Za-z0-9_%=-]{10,1000}$/;

type Thumb = { url?: string; width?: number };

/** The smallest picture at least 120 px wide (rows) and the largest (pages), from YouTube's list. */
export function picturesOf(list: Thumb[] | undefined): { thumb: string; art: string } {
  const all = (list ?? []).filter((t): t is Required<Thumb> => typeof t.url === "string").sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  const thumb = all.find((t) => (t.width ?? 0) >= 120) ?? all[all.length - 1];
  return { thumb: thumb?.url ?? "", art: all[all.length - 1]?.url ?? "" };
}

const runs = (t: any): string => (Array.isArray(t?.runs) ? t.runs.map((r: any) => r?.text ?? "").join("") : typeof t === "string" ? t : "");

/** "1 hr 27 min", "45 min", "1 h 5 min 30 s": seconds, or 0 when it can't be read (the player learns it). */
export function durationOf(text: string): number {
  const n = (re: RegExp) => Number(re.exec(text)?.[1] ?? 0);
  return n(/(\d+)\s*(?:h|hr|hrs|hour|hours|or[ae]|giờ)\b/i) * 3600 + n(/(\d+)\s*(?:m|min|mins|minut[eoi]s?|phút)\b/i) * 60 + n(/(\d+)\s*(?:s|sec|secs|second[oi]?s?|giây)\b/i);
}

/** Every renderer of one kind in a raw response, in order. */
function collect(node: any, key: string, out: any[] = []): any[] {
  if (!node || typeof node !== "object") return out;
  if (node[key]) out.push(node[key]);
  for (const v of Object.values(node)) collect(v, key, out);
  return out;
}

/** An episode row (musicMultiRowListItemRenderer), or null without a video. */
export function episodeOf(row: any, show: { title: string; author: string }): Episode | null {
  const id = row?.onTap?.watchEndpoint?.videoId;
  const title = runs(row?.title);
  if (typeof id !== "string" || !VIDEO_ID.test(id) || !title) return null;
  const progress = row?.playbackProgress?.musicPlaybackProgressRenderer;
  const length = runs(progress?.durationText ?? progress?.playbackProgressText).replace(/^\s*•\s*/, "");
  const sub = (row?.subtitle?.runs ?? []).map((r: any) => r?.text ?? "").filter((t: string) => t.trim() && t.trim() !== "•");
  const { thumb, art } = picturesOf(row?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);
  return {
    id,
    title,
    artist: show.author || show.title,
    album: show.title,
    duration: durationOf(length),
    thumb,
    art,
    kind: "episode",
    published: sub[sub.length - 1] ?? "",
  };
}

/** Shows matching a search, and where the next ones are; with `more`, only those next ones. */
export async function searchPodcasts(query: string, lang?: Lang, more?: string): Promise<{ podcasts: PodcastCard[]; more?: string }> {
  if (more !== undefined && !MORE.test(more)) throw new HttpError(400, msg("podcastNotFound"));
  const r: any = await withClient(
    (yt) => yt.actions.execute("/search", more ? { client: "YTMUSIC", continuation: more, parse: true } : { client: "YTMUSIC", query, params: PODCASTS_FILTER, parse: true }),
    lang,
  );
  // The first page is a shelf among the contents; the next ones come as the shelf's continuation.
  const shelf = more ? r?.continuation_contents : r?.contents_memo?.get?.("MusicShelf")?.[0];
  const items: any[] = (more ? r?.continuation_contents_memo : r?.contents_memo)?.get?.("MusicResponsiveListItem") ?? shelf?.contents ?? [];
  const seen = new Set<string>();
  const cards: PodcastCard[] = [];
  for (const item of items) {
    const id = item?.id;
    if (item?.item_type !== "podcast_show" || typeof id !== "string" || !PODCAST_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    const title = String(item.title ?? "");
    const author = item.flex_columns?.[1]?.title?.toString?.() ?? "";
    cards.push({ id, title, author, ...picturesOf(item.thumbnail?.contents) });
  }
  const next = shelf?.continuation;
  return { podcasts: cards, more: typeof next === "string" && MORE.test(next) ? next : undefined };
}

/** A show's page: its header and newest episodes; with `more`, only the next (older) episodes. */
export async function podcast(id: string, lang?: Lang, more?: string): Promise<PodcastPage> {
  if (!PODCAST_ID.test(id) || (more !== undefined && !MORE.test(more))) throw new HttpError(400, msg("podcastNotFound"));
  const r: any = await withClient(
    (yt) => yt.actions.execute("/browse", more ? { client: "YTMUSIC", continuation: more } : { client: "YTMUSIC", browseId: id }),
    lang,
  ).catch(() => {
    throw new HttpError(502, msg("podcastUnavailable"));
  });
  const header = collect(r?.data, "musicResponsiveHeaderRenderer")[0];
  const title = runs(header?.title);
  const author = runs(header?.straplineTextOne);
  const show = { title, author };
  const episodes = collect(r?.data, "musicMultiRowListItemRenderer")
    .map((row) => episodeOf(row, show))
    .filter((e): e is Episode => !!e);
  if (!more && !title && !episodes.length) throw new HttpError(404, msg("podcastNotFound"));
  const next = collect(r?.data, "continuationItemRenderer")[0]?.continuationEndpoint?.continuationCommand?.token ?? collect(r?.data, "nextContinuationData")[0]?.continuation;
  const description = runs(collect(header, "musicDescriptionShelfRenderer")[0]?.description ?? header?.description);
  return {
    id,
    title,
    author,
    description,
    ...picturesOf(header?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails),
    episodes,
    more: typeof next === "string" && MORE.test(next) ? next : undefined,
  };
}
