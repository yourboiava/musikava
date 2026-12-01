/**
 * @capacitor/app in the Windows app's client: the window coming back to the front stands for the phone app resuming;
 * links opened with the app and the back button are the phone's own.
 */
type Listener = (data: { isActive?: boolean; url?: string; canGoBack?: boolean }) => void;

export const App = {
  async addListener(event: string, fn: Listener) {
    if (event === "appStateChange" || event === "resume" || event === "pause") {
      const on = () => {
        const active = document.visibilityState === "visible";
        if (event === "appStateChange") fn({ isActive: active });
        else if ((event === "resume") === active) fn({});
      };
      document.addEventListener("visibilitychange", on);
      return { remove: async () => document.removeEventListener("visibilitychange", on) };
    }
    return { remove: async () => {} };
  },
  getLaunchUrl: async () => undefined,
  minimizeApp: async () => {},
  exitApp: async () => window.close(),
};
