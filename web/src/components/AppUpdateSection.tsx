import { Capacitor } from "@capacitor/core";
import { DownloadSimpleIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { getLang, useT } from "../i18n";
import { api, type AppFiles, type AppPlatform } from "../lib/api";
import { desktop } from "../lib/desktop";

const NAMES: Record<AppPlatform, string> = { android: "Android", windows: "Windows", linux: "Linux", ios: "iPhone" };

/** The app this is, if it's one: its update comes first. */
function thisApp(): AppPlatform | null {
  if (desktop) return desktop.platform === "win32" ? "windows" : desktop.platform === "linux" ? "linux" : null;
  const p = Capacitor.getPlatform();
  return p === "android" || p === "ios" ? p : null;
}

/**
 * Settings > Update the app: the latest builds the server keeps (server/src/appUpdates.ts), this app's first. The
 * file opens in the system's browser with a signed link (it has no session), which downloads it; Android then offers
 * to install it. Not shown without a server (the phone on its own) or with a server too old to keep them.
 */
export function AppUpdateSection() {
  const t = useT();
  const [files, setFiles] = useState<AppFiles | null>(null);
  const [busy, setBusy] = useState<AppPlatform | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    api.appUpdates(ctl.signal).then(setFiles, () => setFiles(null));
    return () => ctl.abort();
  }, []);
  if (!files) return null;

  const mine = thisApp();
  const all: AppPlatform[] = ["android", "windows", "linux", "ios"];
  const order = mine ? [mine, ...all.filter((p) => p !== mine)] : all;
  const download = async (p: AppPlatform) => {
    setBusy(p);
    setError(null);
    try {
      const app = !!desktop || Capacitor.isNativePlatform();
      const a = Object.assign(document.createElement("a"), {
        href: await api.appUpdateUrl(p),
        // In the apps, the system's browser downloads it. In a browser, a download link: opening the file in this tab
        // would be a navigation, which stops what plays.
        ...(app ? { target: "_blank", rel: "noopener" } : { download: "" }),
      });
      a.click();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-fg-3">{t.appUpdate.title}</h3>
      <p className="text-xs text-fg-2">{t.appUpdate.body}</p>
      <div className="flex flex-col divide-y divide-line rounded-[16px] bg-surface-1 ring-1 ring-line">
        {order.map((p, i) => {
          const f = files[p];
          return (
            <div key={p} className="flex items-center justify-between gap-3 px-3 py-2.5">
              <span className="min-w-0">
                <span className="block text-sm font-medium">
                  {NAMES[p]}
                  {mine && i === 1 && <span className="ml-2 text-xs font-normal text-fg-3">{t.appUpdate.others}</span>}
                </span>
                <span className="block truncate text-xs text-fg-2">
                  {f
                    ? t.appUpdate.file(f.tag, new Date(f.date).toLocaleDateString(getLang()), `${(f.size / 1_048_576).toFixed(1)} MB`)
                    : t.appUpdate.none}
                </span>
                {p === "ios" && f && <span className="block text-xs text-fg-3">{t.appUpdate.ios}</span>}
              </span>
              <button
                type="button"
                disabled={!f || busy !== null}
                onClick={() => void download(p)}
                className={
                  p === mine
                    ? "flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-accent px-3.5 text-sm font-semibold text-accent-ink disabled:opacity-40"
                    : "flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-surface-3 px-3.5 text-sm font-medium ring-1 ring-line hover:bg-surface-4 disabled:opacity-40"
                }
              >
                <DownloadSimpleIcon size={16} weight="bold" />
                {t.appUpdate.download}
              </button>
            </div>
          );
        })}
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
    </section>
  );
}
