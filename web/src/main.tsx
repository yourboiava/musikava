import "./lib/legacyStorage";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import { AuthGate } from "./components/AuthScreens";
import { showRainbowIcon } from "./lib/appIcon";
import { desktop } from "./lib/desktop";
import { startRainbow } from "./lib/rainbow";
import "./styles.css";
import "./tv/tv.css";
import { installTvMode } from "./tv/tvMode";

// The desktop app ships its files locally; a service worker would only risk serving an old version after updates.
if (!desktop) registerSW({ immediate: true });

// Android TV: spatial D-pad navigation + 10-foot styling (no-op elsewhere).
installTvMode();

// The app's icon, always the rainbow: the tab's, the taskbar's, the launcher's.
showRainbowIcon();

// The rainbow accent's field, and the accent icons as windows onto it.
startRainbow();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthGate>
        <App />
      </AuthGate>
    </BrowserRouter>
  </StrictMode>,
);
