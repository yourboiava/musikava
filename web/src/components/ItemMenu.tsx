import {
  CheckCircleIcon,
  ListPlusIcon,
  MicrophoneStageIcon,
  PlayIcon,
  PlusCircleIcon,
  QueueIcon,
  ShareNetworkIcon,
  ShuffleIcon,
} from "@phosphor-icons/react";
import { useEffect } from "react";
import { useNavigate } from "react-router";
import { useT } from "../i18n";
import { api } from "../lib/api";
import { shuffled } from "../lib/format";
import { paths } from "../lib/routes";
import { share } from "../lib/share";
import type { AlbumPage, Track, YtPlaylistPage } from "../lib/types";
import { usePlayer } from "../player/player";
import { useLibrary } from "../stores/library";
import { toast, useUi, type ItemMenuState } from "../stores/ui";
import { Item, MenuShell } from "./TrackMenu";

/** The album, artist or playlist a link leads to, from its address (lib/routes.ts's paths). */
const ROUTES: [RegExp, ItemMenuState["kind"]][] = [
  [/^\/search\/album\/([^/?#]+)$/, "album"],
  [/^\/search\/artist\/([^/?#]+)$/, "artist"],
  [/^\/search\/playlist\/([^/?#]+)$/, "ytPlaylist"],
  [/^\/playlist\/([^/?#]+)$/, "playlist"],
];

export function itemOfLink(pathname: string): Pick<ItemMenuState, "kind" | "id"> | null {
  for (const [re, kind] of ROUTES) {
    const m = re.exec(pathname);
    if (m) return { kind, id: decodeURIComponent(m[1]!) };
  }
  return null;
}

/**
 * A long press (phones) or a right click on any link to an album, an artist or a playlist opens its menu: one
 * listener for the whole app, so every tile, row and shelf has it. A menu of their own (a track's row) goes first.
 */
function useLinkMenus() {
  const open = useUi((s) => s.openItemMenu);
  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      if (e.defaultPrevented || !(e.target instanceof Element)) return;
      const link = e.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.origin !== location.origin) return;
      const item = itemOfLink(link.pathname);
      if (!item) return;
      e.preventDefault();
      // The tile's own words: its first line is the name, the second what's under it.
      const [title = "", sub] = link.innerText.split("\n").map((l) => l.trim()).filter(Boolean);
      const art = link.querySelector("img")?.currentSrc || undefined;
      open({ ...item, title, sub, art, x: e.clientX, y: e.clientY });
    };
    document.addEventListener("contextmenu", onMenu);
    return () => document.removeEventListener("contextmenu", onMenu);
  }, [open]);
}

/** The tracks behind the item, fetched when an action needs them. */
async function tracksOf(m: ItemMenuState): Promise<Track[]> {
  if (m.kind === "playlist") return useLibrary.getState().playlists.find((p) => p.id === m.id)?.tracks ?? [];
  if (m.kind === "album") return (await api.album(m.id)).tracks;
  if (m.kind === "artist") return (await api.artist(m.id)).tracks;
  return (await api.ytPlaylist(m.id)).tracks;
}

const yearOf = (a: AlbumPage) => /\b(?:19|20)\d{2}\b/.exec(`${a.kind} ${a.info}`)?.[0] ?? "";

export function ItemMenu() {
  useLinkMenus();
  const menu = useUi((s) => s.itemMenu);
  const close = useUi((s) => s.closeItemMenu);
  const t = useT();
  const navigate = useNavigate();
  const saved = useLibrary((s) => {
    if (!menu) return false;
    if (menu.kind === "album") return s.albums.some((a) => a.id === menu.id);
    if (menu.kind === "artist") return s.artists.some((a) => a.id === menu.id);
    if (menu.kind === "ytPlaylist") return s.ytPlaylists.some((p) => p.id === menu.id);
    return false;
  });

  const failed = () =>
    toast(
      menu?.kind === "album" ? t.album.openFailed : menu?.kind === "artist" ? t.artist.openFailed : t.ytPlaylist.openFailed,
      "error",
    );

  /** Closes the menu, then does `fn` with the item's tracks (a toast if there are none, or they can't be had). */
  const withTracks = (fn: (tracks: Track[]) => void) => () => {
    if (!menu) return;
    const m = menu;
    close();
    tracksOf(m).then((tracks) => (tracks.length ? fn(tracks) : failed()), failed);
  };

  const toggleSaved = async (m: ItemMenuState) => {
    const lib = useLibrary.getState();
    const now = Date.now();
    if (m.kind === "artist") {
      const art = m.art ?? "";
      return lib.toggleArtist({ id: m.id, name: m.title, thumb: art, art, savedAt: now });
    }
    if (m.kind === "album") {
      const a = saved ? null : await api.album(m.id);
      return lib.toggleAlbum(
        a
          ? { id: a.id, title: a.title || m.title, artist: a.artist, artistId: a.artistId ?? undefined, year: yearOf(a), thumb: a.thumb, art: a.art, savedAt: now }
          : lib.albums.find((x) => x.id === m.id)!,
      );
    }
    const p: YtPlaylistPage | null = saved ? null : await api.ytPlaylist(m.id);
    return lib.toggleYtPlaylist(
      p
        ? { id: p.id, title: p.title || m.title, author: p.author, thumb: p.thumb, art: p.art, savedAt: now }
        : lib.ytPlaylists.find((x) => x.id === m.id)!,
    );
  };

  const run = (fn: () => void) => () => {
    fn();
    close();
  };

  const player = usePlayer.getState;
  const content = menu && (
    <div role="menu" aria-label={t.trackMenu.actionsFor(menu.title)} data-escape-closes className="flex flex-col">
      <Item icon={<PlayIcon size={18} />} onClick={withTracks((tracks) => player().playList(tracks, 0))}>
        {t.common.play}
      </Item>
      <Item icon={<ShuffleIcon size={18} />} onClick={withTracks((tracks) => player().playList(shuffled(tracks), 0))}>
        {t.album.shuffle}
      </Item>
      <Item icon={<QueueIcon size={18} />} onClick={withTracks((tracks) => [...tracks].reverse().forEach((x) => player().playNext(x)))}>
        {t.trackMenu.playNext}
      </Item>
      <Item icon={<ListPlusIcon size={18} />} onClick={withTracks((tracks) => tracks.forEach((x) => player().addToQueue(x)))}>
        {t.trackMenu.addToQueue}
      </Item>
      {menu.kind !== "playlist" && (
        <>
          <div className="mx-3 my-1 h-px bg-line" />
          <Item
            icon={saved ? <CheckCircleIcon size={18} weight="fill" className="text-accent-text" /> : <PlusCircleIcon size={18} />}
            onClick={() => {
              const m = menu;
              close();
              toggleSaved(m).catch(failed);
            }}
          >
            {menu.kind === "artist"
              ? saved
                ? t.artist.unfollowLabel(menu.title)
                : t.artist.followLabel(menu.title)
              : saved
                ? t.album.removeFromLibrary
                : t.album.saveToLibrary}
          </Item>
          <Item
            icon={<ShareNetworkIcon size={18} />}
            onClick={run(() =>
              share(
                menu.kind === "artist"
                  ? { kind: "artist", id: menu.id, name: menu.title }
                  : menu.kind === "album"
                    ? { kind: "album", id: menu.id, title: menu.title }
                    : { kind: "playlist", id: menu.id, title: menu.title },
              ),
            )}
          >
            {t.share.share}
          </Item>
        </>
      )}
      {menu.kind === "album" && (
        <Item
          icon={<MicrophoneStageIcon size={18} />}
          onClick={() => {
            const m = menu;
            close();
            api.album(m.id).then(
              (a) => (a.artistId ? navigate(paths.artist(a.artistId), { state: { name: a.artist } }) : failed()),
              failed,
            );
          }}
        >
          {t.trackMenu.goToArtist}
        </Item>
      )}
    </div>
  );

  return (
    <MenuShell
      at={menu && { x: menu.x, y: menu.y }}
      onClose={close}
      round={menu?.kind === "artist"}
      header={menu && { art: menu.art, title: menu.title, sub: menu.sub }}
    >
      {content}
    </MenuShell>
  );
}
