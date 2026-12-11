/*
 * Live streams (24/7 radios on YouTube): found by search, played like a web radio. Kept apart from the music: a
 * station is a Track of kind "live" (no duration, no stats, no history). Also runs on the phone (web/src/native/api.ts).
 */
import { YT, YTNodes } from "youtubei.js";
import { msg, type Lang } from "./i18n.js";
import { MORE } from "./podcasts.js";
import { text, videoThumbs, withClient } from "./search.js";
import { HttpError, VIDEO_ID, type Track } from "./types.js";

/** A stream live now, with how many watch it as YouTube words it ("7,679 watching"). */
export type Station = Track & { kind: "live"; watching: string };

/** Where the next results are: the continuation item at the end of a search page. */
export function nextOf(page: any): string | undefined {
  const items = [...(page?.contents_memo?.getType?.(YTNodes.ContinuationItem) ?? []), ...(page?.on_response_received_commands_memo?.getType?.(YTNodes.ContinuationItem) ?? [])];
  const token = items[0]?.endpoint?.payload?.token;
  return typeof token === "string" && MORE.test(token) ? token : undefined;
}

/** Streams live now matching a search ("lofi radio", "jazz 24/7"...), and where the next ones are; with `more`, only those. */
export async function searchLive(query: string, lang?: Lang, more?: string): Promise<{ stations: Station[]; more?: string }> {
  if (more !== undefined && !MORE.test(more)) throw new HttpError(400, msg("emptyQuery"));
  const r: any = await withClient(
    async (yt) =>
      more ? new YT.Search(yt.actions, await yt.actions.execute("/search", { continuation: more, parse: true }), true) : yt.search(query, { type: "video", features: ["live"] }),
    lang,
  );
  const seen = new Set<string>();
  const stations: Station[] = [];
  for (const v of r?.videos ?? []) {
    const id = v?.id;
    // A search for live streams can still slip in a premiere or a past one: only what's live now.
    if (typeof id !== "string" || !VIDEO_ID.test(id) || seen.has(id) || v?.is_live === false) continue;
    const title = text(v.title);
    if (!title) continue;
    seen.add(id);
    stations.push({
      id,
      title,
      artist: text(v.author?.name),
      duration: 0,
      ...videoThumbs(id),
      kind: "live",
      watching: text(v.view_count ?? v.short_view_count),
    });
  }
  return { stations, more: nextOf(r?.page) };
}
