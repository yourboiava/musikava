import { useEffect, useLayoutEffect, useRef } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useNavigationType } from "react-router";
import { AutoplayPrompt, DevicesDialog } from "./components/Devices";
import { RoomAddDialog, RoomsDialog } from "./components/Rooms";
import { AddToPlaylistDialog, ForgetDialog, RadioReplaceDialog, ShareDialog, ShortcutsDialog } from "./components/Dialogs";
import { DownloadDialog } from "./components/Downloads";
import { GenreRadioDialog } from "./components/GenreRadioDialog";
import { MiniPlayer, TabBar, tabScrollOf, useActiveTab, useTabsBeside, useTabSwipe } from "./components/MobileChrome";
import { NowPlayingSheet, PanelDrawer, SidePanel } from "./components/NowPlaying";
import { LyricsPage } from "./components/Lyrics";
import { PlayerBar } from "./components/PlayerBar";
import { Rail } from "./components/Rail";
import { TitleBar } from "./components/TitleBar";
import { desktop } from "./lib/desktop";
import { AppUpdatePrompt } from "./components/AppUpdateSection";
import { SettingsDialog } from "./components/SettingsDialog";
import { Toasts } from "./components/Toasts";
import { DeleteFileDialog, FileInfoDialog } from "./components/FileInfoDialog";
import { ItemMenu } from "./components/ItemMenu";
import { TrackMenu } from "./components/TrackMenu";
import { FloatingVideo, PipVideo, Theater } from "./components/Video";
import { MD, TOUCH, useMediaQuery } from "./hooks/useMediaQuery";
import { useShortcuts } from "./hooks/useShortcuts";
import { getT } from "./i18n";
import { loadAccountSettings } from "./lib/accountSettings";
import { capabilities, link, openedLinks, startCar, syncAddress } from "./lib/api";
import { playLink } from "./lib/youtubeLink";
import { cn } from "./lib/format";
import { legacyRedirect, NOW_PLAYING_HASH, paths } from "./lib/routes";
import { selectHasShown, usePlayer } from "./player/player";
import { warmOnIntent } from "./player/warm";
import { useAuth } from "./stores/auth";
import { useDevices } from "./stores/devices";
import { useDownloads } from "./stores/downloads";
import { useLibrary } from "./stores/library";
import { useServerFiles } from "./stores/serverFiles";
import { useRecent } from "./stores/recent";
import { openSettings, useSystem } from "./stores/system";
import { toast, useUi } from "./stores/ui";
import Album from "./views/Album";
import YtPlaylist from "./views/YtPlaylist";
import Artist from "./views/Artist";
import ArtistVideos from "./views/ArtistVideos";
import BatchSearch from "./views/BatchSearch";
import Collection from "./views/Collection";
import Genre from "./views/Genre";
import SectionDetail from "./views/SectionDetail";
import DiscoverAll from "./views/DiscoverAll";
import Tag from "./views/Tag";
import Home from "./views/Home";
import Library from "./views/Library";
import LibraryAll from "./views/LibraryAll";
import Profile from "./views/Profile";
import Stats from "./views/Stats";
import Rewind from "./views/Rewind";
import Live from "./views/Live";
import Offline from "./views/Offline";
import Podcasts, { PodcastShow } from "./views/Podcasts";
import Room from "./views/Room";
import OfflineList from "./views/OfflineList";
import Search from "./views/Search";

const SHEET_HASH = `#${NOW_PLAYING_HASH}`;

/** The app's pages; `location`: another address than the one shown (the tab drawn beside the page during a swipe). */
function AppRoutes({ location }: { location?: string }) {
  const shown = useLocation();
  // Always a location given: with one, Routes wraps the page in a provider of its own, without it not, and the page
  // that came in by a swipe (given its address) mounted again, every element, once it became the page (no address).
  return (
    <Routes location={location ?? shown}>
      <Route path={paths.home} element={<Home />} />
      <Route path={paths.search} element={<Search />} />
      <Route path={paths.searchList} element={<BatchSearch />} />
      <Route path="/search/genre/:id" element={<Genre />} />
      <Route path="/search/artist/:id" element={<Artist />} />
      <Route path="/search/artist/:id/videos/:kind" element={<ArtistVideos />} />
      <Route path="/search/album/:id" element={<Album />} />
      <Route path="/search/playlist/:id" element={<YtPlaylist />} />
      <Route path="/discover/section" element={<SectionDetail />} />
      <Route path={paths.discover} element={<DiscoverAll />} />
      <Route path="/search/tag/:tag" element={<Tag />} />
      <Route path={paths.lyrics} element={<LyricsPage />} />
      <Route path={paths.library} element={<Library />} />
      <Route path="/library/:kind" element={<LibraryAll />} />
      <Route path={paths.profile} element={<Profile />} />
      <Route path={paths.stats} element={<Stats />} />
      <Route path="/profile/rewind/:year" element={<Rewind />} />
      <Route path={paths.favorites} element={<Collection kind="favorites" />} />
      <Route path={paths.history} element={<Collection kind="history" />} />
      <Route path="/playlist/:id" element={<Collection kind="playlist" />} />
      <Route path={paths.offline} element={<Offline />} />
      <Route path={paths.room} element={<Room />} />
      <Route path={paths.podcasts} element={<Podcasts />} />
      <Route path="/podcasts/:id" element={<PodcastShow />} />
      <Route path={paths.live} element={<Live />} />
      <Route path="/offline/:kind/:key?" element={<OfflineList />} />
      <Route path="*" element={<Home />} />
    </Routes>
  );
}

export default function App() {
  const location = useLocation();
  const legacy = legacyRedirect(location.pathname, location.search, location.hash);
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const isMd = useMediaQuery(MD);
  const panelOpen = useUi((s) => s.panelOpen);
  // A track here, or one playing on the device this one controls.
  const hasTrack = usePlayer(selectHasShown);
  const loadLibrary = useLibrary((s) => s.load);
  const loadSystem = useSystem((s) => s.load);
  const main = useRef<HTMLElement>(null);
  const touch = useMediaQuery(TOUCH);

  useShortcuts();
  // Phones: a sideways swipe on a tab's page goes to the tab beside it.
  const track = useRef<HTMLDivElement>(null);
  const swipes = touch && !isMd;
  useTabSwipe(main, track, swipes);
  const activeTab = useActiveTab();
  const besideTabs = useTabsBeside(swipes);

  useEffect(() => {
    void loadLibrary();
    void useRecent.getState().load();
    void useServerFiles.getState().refresh();
  }, [loadLibrary]);

  // A finger on a track gets it ready before the tap lands (player/warm.ts).
  useEffect(() => warmOnIntent(), []);

  // What's downloaded on this device (the Android app): the folder checked, its list read.
  useEffect(() => void useDownloads.getState().init(), []);

  // Without the devices' connection (a server on http), what other devices changed isn't heard: fetched again when
  // the window comes back after a while.
  useEffect(() => {
    if (syncAddress) return;
    let away = 0;
    let fetched = Date.now();
    const back = () => {
      if (document.visibilityState === "hidden") {
        away ||= Date.now();
        return;
      }
      const long = (away && Date.now() - away > 60_000) || Date.now() - fetched > 60_000;
      away = 0;
      if (!long) return;
      fetched = Date.now();
      void useLibrary.getState().refresh();
      void useRecent.getState().load();
      void useServerFiles.getState().refresh();
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
  }, []);

  // Android Auto's lists (the Android app only).
  useEffect(() => startCar?.(), []);

  // The iPhone app's check in the iOS Simulator (.github/workflows/ios.yml) waits for this line in the app's output
  // (Capacitor passes the console on in a Debug build): the page is up, whatever the Simulator manages to draw.
  useEffect(() => {
    if ((globalThis as { webkit?: { messageHandlers?: { bridge?: unknown } } }).webkit?.messageHandlers?.bridge) {
      requestAnimationFrame(() => console.info("[musikava] page shown"));
    }
  }, []);

  // A YouTube link opened with the Android app, or shared to it, plays right away.
  useEffect(() => openedLinks?.((url) => void playLink(url, (path) => navigate(path))), [navigate]);

  // Settings that follow the account (the accent colour...): for whoever is signed in.
  const userId = useAuth((s) => s.user?.id);
  useEffect(() => {
    void loadAccountSettings();
  }, [userId]);

  // The server answers again (the Android app, connected to one): show what it has now.
  useEffect(() => {
    if (!link) return;
    let was = link.online;
    return link.subscribe(() => {
      if (link!.online && !was) {
        void loadLibrary();
        void useRecent.getState().load();
        void useServerFiles.getState().refresh();
        void useAuth.getState().load();
        void loadAccountSettings();
      }
      was = link!.online;
    });
  }, [loadLibrary]);

  // Devices of this account in step (over https only; see stores/devices.ts).
  useEffect(() => {
    useDevices.getState().start();
    return () => useDevices.getState().stop();
  }, []);

  // Check yt-dlp shortly after start and say so once if something needs doing (not on Android: no yt-dlp there).
  useEffect(() => {
    if (!capabilities.engineSettings) return;
    const t = setTimeout(async () => {
      await loadSystem();
      const info = useSystem.getState().info;
      if (!info) return;
      const t = getT();
      if (!info.ytdlp.path) {
        toast(t.toasts.ytdlpMissing, "error", { label: t.common.install, run: openSettings });
        return;
      }
      const latest = info.ytdlp.latest[info.ytdlp.channel];
      const auth = useAuth.getState();
      // With accounts on, updating yt-dlp is the admin's job: don't nag the others.
      if (auth.enabled && auth.user?.role !== "admin") return;
      if (info.ytdlp.updateAvailable && latest) {
        try {
          if (sessionStorage.getItem("musikava:update-notice") === latest) return;
          sessionStorage.setItem("musikava:update-notice", latest);
        } catch {
          /* private mode */
        }
        toast(t.toasts.ytdlpUpdate(latest), "info", { label: t.common.update, run: openSettings });
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [loadSystem]);

  // Where each history entry was scrolled to, so Back returns to the same spot (say, deep in a genre's artists).
  const scrollMemo = useRef(new Map<string, number>());
  const entryKey = useRef(location.key);
  useEffect(() => {
    const el = main.current;
    if (!el) return;
    const onScroll = () => scrollMemo.current.set(entryKey.current, el.scrollTop);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  // New page, back to the top; Back and Forward return to where it was (the sheet hash is not a page change). Another
  // tab (swiped to, or tapped on the bar) is where it was left: phones keep each tab's place (MobileChrome).
  // A layout effect, so the scroll the old page's removal causes is already filed under the new entry.
  useLayoutEffect(() => {
    entryKey.current = location.key;
    const saved = navigationType === "POP" ? scrollMemo.current.get(location.key) : undefined;
    const turned = (location.state as { tabTurn?: boolean } | null)?.tabTurn ? tabScrollOf(location.pathname) : 0;
    main.current?.scrollTo({ top: turned });
    // Pages that keep their data (genre, artist) render in full right away, so one frame is enough.
    if (saved) requestAnimationFrame(() => main.current?.scrollTo({ top: saved }));
  }, [location.pathname]);

  const sheetOpen = !isMd && location.hash === SHEET_HASH;
  const closeSheet = () => {
    // Pop the history entry the sheet pushed, so Back and the close button behave the same.
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate({ pathname: location.pathname, search: location.search, hash: "" }, { replace: true, state: location.state });
  };

  return (
    <div className={cn("grain flex h-dvh flex-col bg-bg md:gap-2 md:p-2", desktop && !desktop.lite && "md:pt-0")}>
      {desktop && !desktop.lite && <TitleBar />}
      <div className="flex min-h-0 flex-1 md:gap-2">
        <Rail />
        <main
          ref={main}
          className={cn(
            "scroll-area relative min-w-0 flex-1 overflow-x-hidden overflow-y-auto md:rounded-[20px] md:bg-surface-1 md:ring-1 md:ring-line",
            hasTrack ? "pb-[calc(152px+env(safe-area-inset-bottom))]" : "pb-[calc(88px+env(safe-area-inset-bottom))]",
            "md:pb-0",
          )}
        >
          {legacy ? (
            <Navigate to={legacy} replace />
          ) : (
            <div ref={track} className="relative">
              {/* One list, keyed by tab, so a tab swiped in becomes the page as it is (and the page left stays beside). */}
              {[activeTab, ...(besideTabs ?? [])].map((path, i) =>
                i === 0 ? (
                  // The page, keyed by its tab: a page opened from Home (a Daily Mix) is still Home's. With the tabs
                  // beside, it's the middle of three screens' widths, the page area scrolled sideways to it (useTabSwipe).
                  <div key={path} className={besideTabs ? "relative" : undefined} style={besideTabs ? { left: "var(--slot, 100%)" } : undefined}>
                    <AppRoutes />
                  </div>
                ) : (
                  // The tabs on either side, rendered all along off the screen (loaded before a swipe brings one
                  // in); their tops line up with what shows of the page as a swipe starts.
                  <div
                    key={path}
                    data-tab-side={path}
                    inert
                    aria-hidden="true"
                    className="absolute h-dvh overflow-hidden"
                    style={{ top: "var(--tab-side-top, 0px)", left: i === 1 ? 0 : "calc(2 * var(--slot, 100%))", width: "100%" }}
                  >
                    <AppRoutes location={path} />
                  </div>
                ),
              )}
            </div>
          )}
        </main>
        {panelOpen && hasTrack && <SidePanel />}
      </div>

      {isMd ? (
        <PlayerBar />
      ) : (
        <>
          <MiniPlayer />
          <TabBar />
        </>
      )}

      <PanelDrawer />
      <NowPlayingSheet open={sheetOpen} onClose={closeSheet} />
      <FloatingVideo />
      <Theater />
      <PipVideo />
      <TrackMenu />
      <ItemMenu />
      <AddToPlaylistDialog />
      <ShareDialog />
      <ForgetDialog />
      <FileInfoDialog />
      <DeleteFileDialog />
      <RadioReplaceDialog />
      <DownloadDialog />
      <GenreRadioDialog />
      <AutoplayPrompt />
      <ShortcutsDialog />
      <DevicesDialog />
      <RoomsDialog />
      <RoomAddDialog />
      <SettingsDialog />
      <AppUpdatePrompt />
      <Toasts />
    </div>
  );
}
