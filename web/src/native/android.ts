import { App } from "@capacitor/app";
import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle } from "@capacitor/core";
import { installTvMode } from "../tv/tvMode";

/** MusikavaDevicePlugin.java: what kind of device this is, and the cinema view's full screen. */
const Device = registerPlugin<{
  info(): Promise<{ tv: boolean }>;
  fullscreen(options: { on: boolean; landscape: boolean }): Promise<void>;
  setIcon(options: { id: string }): Promise<void>;
  certificate(options: { url: string }): Promise<{ fingerprint: string; trusted: boolean }>;
  trust(options: { fingerprint: string }): Promise<void>;
}>("MusikavaDevice", {
  web: () => ({ info: async () => ({ tv: false }), fullscreen: async () => {}, setIcon: async () => {} }),
});

/**
 * An https:// server's certificate nobody vouches for (a Musikava desktop app serving the home network): its
 * fingerprint is shown and, confirmed, accepted from then on (Pins.java). False when the person says no. Elsewhere than
 * Android, or a certificate the system trusts: true without asking.
 */
export async function acceptCertificate(url: string, ask: (fingerprint: string) => Promise<boolean>): Promise<boolean> {
  if (!url.startsWith("https://") || Capacitor.getPlatform() !== "android") return true;
  const seen = await Device.certificate({ url }).catch(() => null);
  if (!seen || seen.trusted) return true;
  if (!(await ask(seen.fingerprint))) return false;
  await Device.trust({ fingerprint: seen.fingerprint });
  return true;
}

/** The launcher icon in a ready-made colour (its id): Android switches it when the app goes to the background. */
export const androidIcon = (id: string) => void Device.setIcon({ id }).catch(() => {});

/**
 * Full screen in the Android app: the system bars hide (a swipe from the edge shows them for a moment) and a landscape
 * clip turns the screen sideways, whatever the rotation setting; off, both come back as they were. The web view's own
 * Fullscreen API ends at once (Capacitor's BridgeWebChromeClient), so the page can't do it alone.
 */
export const androidFullscreen =
  Capacitor.getPlatform() === "android"
    ? (on: boolean, landscape: boolean) => Device.fullscreen({ on, landscape }).catch(() => {})
    : null;

// How the app fits into Android itself: Android TV, the Back button and the system bars. (The iPhone build has none
// of Android's plugins; its status bar follows the theme the same way, below.)
const android = Capacitor.getPlatform() === "android";
if (android) {
  // One APK for phones and TVs: on a TV, switch to the remote-friendly 10-foot UI (web/src/tv).
  void Device.info()
    .then(({ tv }) => {
      if (!tv) return;
      document.documentElement.dataset.tv = "1";
      installTvMode();
    })
    .catch(() => {});

  // Back closes what's on top (a dialog, a menu), then goes back through pages, then sends the app to the
  // background, where the music keeps playing.
  void App.addListener("backButton", () => {
    const overlay = [...document.querySelectorAll("[data-escape-closes]")].some((el) => el.getClientRects().length > 0);
    if (overlay) {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      return;
    }
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) window.history.back();
    else void App.minimizeApp();
  });
}

if (Capacitor.isNativePlatform()) {
  // Status and navigation bar icons stay readable in both themes.
  const syncBars = () => {
    const light = document.documentElement.dataset.theme === "light";
    void SystemBars.setStyle({ style: light ? SystemBarsStyle.Light : SystemBarsStyle.Dark });
  };
  syncBars();
  new MutationObserver(syncBars).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}
