import { create } from "zustand";
import { getT } from "../i18n";
import { toast } from "../stores/ui";
import { isPersonal, localSource } from "../stores/downloads";
import { copyLink, hasShareSheet, shareFile, shareLink } from "./api";
import { paths } from "./routes";

// Sharing: a link to the track, album, artist or playlist on YouTube or YouTube Music (not Musikava: whoever gets it
// may not have it), copied or sent to another app. Which of the two sites is asked the first time, and kept; Settings
// changes it.

export type ShareSite = "youtube" | "ytmusic";

export type Shareable =
  | { kind: "track"; id: string; title: string; artist?: string }
  | { kind: "album"; id: string; title: string; artist?: string; playlistId?: string }
  | { kind: "artist"; id: string; name: string }
  | { kind: "playlist"; id: string; title: string };

const KEY = "musikava:share";

function stored(): ShareSite | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "youtube" || v === "ytmusic" ? v : null;
  } catch {
    return null;
  }
}

interface ShareState {
  /** Where links point; null until chosen (the first share asks). */
  site: ShareSite | null;
  /** What is being shared: the dialog asks how (and, the first time, where links point). */
  asking: Shareable | null;
  setSite: (site: ShareSite) => void;
}

export const useShare = create<ShareState>((set) => ({
  site: stored(),
  asking: null,
  setSite: (site) => {
    try {
      localStorage.setItem(KEY, site);
    } catch {
      /* this session only */
    }
    set({ site });
  },
}));

const YT = "https://www.youtube.com";
const YTM = "https://music.youtube.com";

export function linkFor(item: Shareable, site: ShareSite): string {
  const base = site === "ytmusic" ? YTM : YT;
  switch (item.kind) {
    case "track":
      return `${base}/watch?v=${item.id}`;
    case "artist":
      return `${base}/channel/${item.id}`;
    case "playlist":
      return `${base}/playlist?list=${item.id.replace(/^VL/, "")}`;
    case "album":
      // On YouTube an album is a playlist; without its id (an older server), YouTube Music's page.
      return site === "youtube" && item.playlistId ? `${YT}/playlist?list=${item.playlistId}` : `${YTM}/browse/${item.id}`;
  }
}

const titleOf = (item: Shareable) =>
  item.kind === "artist" ? item.name : item.kind !== "playlist" && item.artist ? `${item.title} - ${item.artist}` : item.title;

/**
 * A track on this device (a file of one's own; a download, from the Offline pages): the audio file itself, not a link. True when it was.
 * shortcut: the whole file is read into memory first, fine for songs (a few MB); a long video download would weigh.
 */
async function shareLocal(item: Shareable): Promise<boolean> {
  if (item.kind !== "track") return false;
  // A download goes as its file from the Offline pages; elsewhere as a link, like any track.
  if (!isPersonal(item.id) && !location.pathname.startsWith(paths.offline)) return false;
  const url = localSource(item.id);
  if (!url) {
    // A file of one's own has no link: it can only go as itself.
    if (isPersonal(item.id)) toast(getT().share.failed, "error");
    return isPersonal(item.id);
  }
  try {
    const blob = await (await fetch(url)).blob();
    const last = decodeURIComponent(url.split("?")[0]!.split("/").pop() ?? "");
    const name = /\.\w{2,4}$/.test(last) ? last : `${titleOf(item)}.m4a`;
    if ((await shareFile(blob, name, titleOf(item))) === "copied") toast(getT().share.copied);
  } catch {
    toast(getT().share.failed, "error");
  }
  return true;
}

/**
 * Asks how (copy the link, or send it to an app) and, the first time, where links point. Where there is no share
 * sheet (the desktop apps) the link is copied at once once the site is known. A track on this device goes as its file.
 */
export function share(item: Shareable) {
  void shareLocal(item).then((done) => done || shareOnline(item));
}

function shareOnline(item: Shareable) {
  const { site } = useShare.getState();
  if (site && !hasShareSheet()) void send(item, site, "copy");
  else useShare.setState({ asking: item });
}

/** `copy`: the link to the clipboard; `app`: the share sheet (called straight from a tap: it needs one). */
export async function send(item: Shareable, site: ShareSite, how: "copy" | "app") {
  try {
    const url = linkFor(item, site);
    if (how === "copy") {
      await copyLink(url);
      toast(getT().share.copied);
    } else if ((await shareLink(titleOf(item), url)) === "copied") toast(getT().share.copied);
  } catch {
    toast(getT().share.failed, "error");
  }
}
