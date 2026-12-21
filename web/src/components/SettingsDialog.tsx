import {
  ArrowsClockwiseIcon,
  CheckCircleIcon,
  CoffeeIcon,
  DownloadSimpleIcon,
  FileTextIcon,
  CarProfileIcon,
  MoonIcon,
  ShareNetworkIcon,
  SpeakerHighIcon,
  SunIcon,
  TranslateIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { LANGUAGES, useI18n, useT, type Lang } from "../i18n";
import { api, capabilities, type Channel } from "../lib/api";
import { desktop } from "../lib/desktop";
import { cn } from "../lib/format";
import { useShare } from "../lib/share";
import { car } from "../lib/api";
import { useCarLyrics } from "../lib/carLyrics";
import { canCrossfade, usePlayer } from "../player/player";
import { useAuth } from "../stores/auth";
import { useSystem } from "../stores/system";
import { toast, useUi, type SettingsTab } from "../stores/ui";
import { exportLogs } from "../lib/logs";
import { AccountSection } from "./AccountSection";
import { RegionSection } from "./RegionSection";
import { ServerSection } from "./ServerSection";
import { AppUpdateSection } from "./AppUpdateSection";
import { BackupSection } from "./BackupSection";
import { SpotifyImport } from "./SpotifyImport";
import { DownloadsSection } from "./DownloadsSection";
import { LastfmSection } from "./LastfmSection";
import { AccentPicker, LayoutSection, SwitchRow } from "./CustomizeSection";
import { Modal } from "./Modal";

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  grid = false,
}: {
  label: string;
  value: T;
  options: [T, ReactNode][];
  onChange: (v: T) => void;
  /** Two per row: for longer lists (the languages), which don't fit one row on a phone. */
  grid?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("bg-surface-1 p-1 ring-1 ring-line", grid ? "grid grid-cols-2 gap-1 rounded-[22px]" : "flex rounded-full")}
    >
      {options.map(([v, content]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-full px-2.5 py-1.5 text-center text-[13px] font-medium leading-tight transition-colors duration-200",
            value === v ? "bg-surface-4 text-fg shadow-[inset_0_1px_0_var(--highlight)]" : "text-fg-2 hover:text-fg",
          )}
        >
          {content}
        </button>
      ))}
    </div>
  );
}

/**
 * The "install it yourself" hint is shell-specific: winget only exists on Windows, so the desktop app
 * picks the command for the platform it is running on. The browser build has no bridge and keeps winget.
 */
function depFix(tool: "deno" | "ffmpeg", platform: string | undefined): string {
  if (!platform || platform === "win32") return tool === "deno" ? "winget install DenoLand.Deno" : "winget install yt-dlp.FFmpeg";
  if (platform === "darwin") return `brew install ${tool}`;
  return tool === "deno" ? "curl -fsSL https://deno.land/install.sh | sh" : "sudo apt install ffmpeg";
}

function Dependency({ name, role, path, fix }: { name: string; role: string; path: string | null; fix: string }) {
  const t = useT();
  return (
    <li className="flex items-center gap-3 py-2.5" title={path ?? undefined}>
      {path ? (
        <CheckCircleIcon size={20} weight="fill" className="shrink-0 text-accent-text" />
      ) : (
        <WarningCircleIcon size={20} weight="fill" className="shrink-0 text-danger" />
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{name}</span>
        <span className="block text-xs text-fg-2">
          {path ? (
            role
          ) : (
            <>
              {t.settings.depMissingBefore} <code className="font-mono text-fg">{fix}</code> {t.settings.depMissingAfter}
            </>
          )}
        </span>
      </span>
    </li>
  );
}

export function SettingsDialog() {
  const open = useUi((s) => s.settingsOpen);
  const setOpen = useUi((s) => s.setSettingsOpen);
  const theme = useUi((s) => s.theme);
  const setTheme = useUi((s) => s.setTheme);
  const { info, status, load, update } = useSystem();
  const [channel, setChannel] = useState<Channel>("stable");
  const logBox = useRef<HTMLPreElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // Advanced everywhere (the logs); its yt-dlp part only where this app runs it or reaches the server's.
  const tabs: SettingsTab[] = ["general", "appearance", "listening", "library", "advanced"];
  const chosen = useUi((s) => s.settingsTab);
  // A phone that lost its server while on the yt-dlp tab goes back to General.
  const tab = tabs.includes(chosen) ? chosen : "general";
  const t = useT();
  const lang = useI18n((s) => s.lang);
  const setLang = useI18n((s) => s.setLang);
  // With accounts on, only admins update yt-dlp (it changes the server for everyone).
  const canManage = useAuth((s) => !s.enabled || s.user?.role === "admin");

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  useEffect(() => {
    if (info) setChannel(info.ytdlp.channel);
  }, [info?.ytdlp.channel]);

  const job = info?.job;
  const running = job?.status === "running";

  useEffect(() => {
    logBox.current?.scrollTo({ top: logBox.current.scrollHeight });
  }, [job?.log.length]);

  const y = info?.ytdlp;
  const missing = !!info && !y?.path;
  const switching = !!y?.version && channel !== y.channel;
  const target = y?.latest[channel];

  let action: string;
  if (running) action = job?.kind === "install" ? t.settings.installing : t.settings.updating;
  else if (missing) action = t.settings.install;
  else if (switching) action = channel === "nightly" ? t.settings.toNightly : t.settings.toStable;
  else if (y?.updateAvailable && target) action = t.settings.updateTo(target);
  else action = t.settings.check;

  const chip = !info ? null : missing ? (
    <span className="rounded-full bg-danger/15 px-2.5 py-1 text-xs font-medium text-danger">{t.settings.chipMissing}</span>
  ) : y?.updateAvailable ? (
    <span className="rounded-full bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent-text">{t.settings.chipUpdate}</span>
  ) : (
    <span className="rounded-full bg-surface-3 px-2.5 py-1 text-xs font-medium text-fg-2">{t.settings.chipOk}</span>
  );

  return (
    <Modal open={open} onClose={() => setOpen(false)} title={t.settings.title} wide>
      <div role="tablist" aria-label={t.settings.title} className="scroll-area -mx-2 mb-3 flex gap-1.5 overflow-x-auto px-2 py-1.5">
        {tabs.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              setOpen(true, id);
              body.current?.scrollTo({ top: 0 });
            }}
            className={cn(
              "h-9 shrink-0 rounded-full px-4 text-[13px] font-medium ring-1 transition-colors duration-200",
              tab === id ? "bg-accent text-accent-ink ring-accent" : "bg-surface-1 text-fg-2 ring-line hover:text-fg",
            )}
          >
            {t.settings.tabs[id]}
          </button>
        ))}
      </div>
      {/* Side padding keeps outset rings and the scrollbar from clipping the cards' edges. */}
      <div ref={body} role="tabpanel" className="scroll-area -mx-2 flex max-h-[64dvh] flex-col gap-5 overflow-y-auto px-2 pb-1">
        {tab === "general" && (
          <>
            <ServerSection />
            <AccountSection />
            <section className="flex flex-col gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
                <TranslateIcon size={14} /> {t.settings.language}
              </h3>
              <Segmented
                label={t.settings.language}
                value={lang}
                onChange={setLang}
                grid={LANGUAGES.length > 3}
                options={LANGUAGES.map(({ id, name }): [Lang, ReactNode] => [id, <span lang={id}>{name}</span>])}
              />
            </section>
            {canManage && <RegionSection />}
            <ShareSection />
            <AppUpdateSection />
            <SupportSection />
          </>
        )}

        {tab === "appearance" && (
          <>
            <section className="flex flex-col gap-2">
              <h3 className="text-xs font-medium text-fg-3">{t.settings.theme}</h3>
              <Segmented
                label={t.settings.theme}
                value={theme}
                onChange={setTheme}
                options={[
                  ["dark", <><MoonIcon size={15} /> {t.settings.dark}</>],
                  ["light", <><SunIcon size={15} /> {t.settings.light}</>],
                ]}
              />
              <AccentPicker />
            </section>
            <LayoutSection />
          </>
        )}

        {tab === "listening" && (
          <>
            <PlaybackSection />
            {car && <CarSection />}
            <LastfmSection />
          </>
        )}

        {tab === "library" && (
          <>
            <DownloadsSection />
            <BackupSection />
            <SpotifyImport />
          </>
        )}

        {tab === "advanced" && <LogsSection />}
        {tab === "advanced" && canManage && info?.restartable && <RestartSection />}
        {tab === "advanced" && capabilities.engineSettings && (
        <section className="flex flex-col gap-3">
          <h3 className="text-xs font-medium text-fg-3">{t.settings.engine}</h3>

          <div className="flex flex-col gap-4 rounded-[16px] bg-surface-1 p-4 ring-1 ring-line">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold tracking-tight">yt-dlp</p>
                <p className="font-mono text-[13px] text-fg-2 tabular-nums">
                  {status === "loading" && !info ? t.settings.checking : y?.version ?? t.settings.noVersion}
                  {y?.version && <span className="text-fg-3"> · {y.channel === "nightly" ? t.settings.nightly : t.settings.stable}</span>}
                </p>
              </div>
              {chip}
            </div>

            <p className="text-sm text-fg-2">
              {t.settings.engineBody}
            </p>

            {!missing && (
              <div className="flex flex-col gap-1.5">
                <Segmented
                  label={t.settings.channel}
                  value={channel}
                  onChange={setChannel}
                  options={[
                    ["stable", t.settings.stableOption],
                    ["nightly", t.settings.nightlyOption],
                  ]}
                />
                <p className="px-1 text-xs text-fg-3">
                  {channel === "nightly"
                    ? t.settings.nightlyBody + (y?.latest.nightly ? t.settings.latest(y.latest.nightly) : "")
                    : t.settings.stableBody + (y?.latest.stable ? t.settings.latest(y.latest.stable) : "")}
                </p>
              </div>
            )}

            {canManage && (
            <button
              type="button"
              disabled={running || !info || (missing && !info.canInstall)}
              onClick={() => void update(channel)}
              className="flex h-12 items-center justify-center gap-2 rounded-full bg-accent px-6 font-semibold text-accent-ink transition-transform active:scale-[0.98] disabled:opacity-60"
            >
              {running ? (
                <ArrowsClockwiseIcon size={20} weight="bold" className="animate-spin" />
              ) : missing ? (
                <DownloadSimpleIcon size={20} weight="bold" />
              ) : (
                <ArrowsClockwiseIcon size={20} weight="bold" />
              )}
              {action}
            </button>
            )}

            {missing && info && !info.canInstall && (
              <p className="text-sm text-danger">
                {t.settings.noWinget}
              </p>
            )}

            {job && (job.status === "running" || Date.now() - (job.finishedAt ?? 0) < 5 * 60_000) && (
              <div className="flex flex-col gap-2">
                {job.status !== "running" && (
                  <p className={cn("text-sm font-medium", job.status === "error" ? "text-danger" : "text-accent-text")}>
                    {job.message}
                  </p>
                )}
                <pre
                  ref={logBox}
                  aria-live="polite"
                  className="max-h-36 overflow-y-auto rounded-[10px] bg-bg p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-fg-2 scroll-area"
                >
                  {job.log.length ? job.log.join("\n") : t.settings.starting}
                </pre>
              </div>
            )}
          </div>

          {info && (
            <ul className="divide-y divide-line px-1">
              <Dependency name="Deno" role={t.settings.denoRole} path={info.deno} fix={depFix("deno", desktop?.platform)} />
              <Dependency name="FFmpeg" role={t.settings.ffmpegRole} path={info.ffmpeg} fix={depFix("ffmpeg", desktop?.platform)} />
            </ul>
          )}
        </section>
        )}
      </div>
    </Modal>
  );
}

/** The server in a container: ended on request, for Docker to start it again (admins only). */
function RestartSection() {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const restart = async () => {
    if (!(await window.confirm(t.settings.restartConfirm))) return;
    setBusy(true);
    try {
      await api.restartServer();
      toast(t.settings.restarting);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-fg-3">{t.settings.restartTitle}</h3>
      <div className="flex flex-col gap-3 rounded-[16px] bg-surface-1 p-4 ring-1 ring-line">
        <p className="text-sm text-fg-2">{t.settings.restartBody}</p>
        <button
          type="button"
          disabled={busy}
          onClick={() => void restart()}
          className="flex h-11 items-center justify-center gap-2 rounded-full bg-surface-3 px-5 text-sm font-semibold text-fg transition-transform active:scale-[0.98] disabled:opacity-60"
        >
          <ArrowsClockwiseIcon size={18} weight="bold" className={busy ? "animate-spin" : undefined} />
          {t.settings.restartButton}
        </button>
      </div>
    </section>
  );
}

/** The last 24 hours of logs, this device's and the server's, saved as a text file. */
function LogsSection() {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const run = (errorsOnly: boolean) => {
    setBusy(true);
    exportLogs(errorsOnly)
      .catch((e) => toast((e as Error).message, "error"))
      .finally(() => setBusy(false));
  };
  const button =
    "flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full bg-surface-1 px-4 text-sm font-medium ring-1 ring-line hover:bg-surface-3 active:scale-[0.98] disabled:opacity-50";
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <FileTextIcon size={14} /> {t.settings.logs}
      </h3>
      <p className="text-sm text-fg-2">{t.settings.logsBody}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => run(false)} className={button}>
          <DownloadSimpleIcon size={18} /> {t.settings.exportLogs}
        </button>
        <button type="button" disabled={busy} onClick={() => run(true)} className={button}>
          <WarningCircleIcon size={18} /> {t.settings.exportErrors}
        </button>
      </div>
    </section>
  );
}

/** How this device plays: the same volume for every track. */
function PlaybackSection() {
  const t = useT();
  const even = usePlayer((s) => s.evenVolume);
  const setEven = usePlayer((s) => s.setEvenVolume);
  const crossfade = usePlayer((s) => s.crossfade);
  const setCrossfade = usePlayer((s) => s.setCrossfade);
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <SpeakerHighIcon size={14} /> {t.settings.playback}
      </h3>
      <label className="flex cursor-pointer items-center justify-between gap-3 rounded-[14px] bg-surface-1 p-3 ring-1 ring-line">
        <span>
          <span className="block text-sm font-medium">{t.settings.evenVolume}</span>
          <span className="block text-xs text-fg-2">{t.settings.evenVolumeBody}</span>
        </span>
        <input type="checkbox" checked={even} onChange={(e) => setEven(e.target.checked)} className="peer sr-only" />
        <span
          aria-hidden="true"
          className={cn(
            "relative h-6 w-10 shrink-0 rounded-full transition-colors duration-200 peer-focus-visible:outline-2 peer-focus-visible:outline-accent",
            even ? "bg-accent" : "bg-surface-4",
          )}
        >
          <span
            className={cn(
              "absolute top-1 left-1 size-4 rounded-full transition-transform duration-200 ease-out-expo",
              even ? "translate-x-4 bg-accent-ink" : "bg-fg-2",
            )}
          />
        </span>
      </label>
      {canCrossfade && (
        <div className="rounded-[14px] bg-surface-1 ring-1 ring-line">
          <SwitchRow label={t.settings.crossfade} body={t.settings.crossfadeBody} checked={crossfade} onChange={setCrossfade} />
        </div>
      )}
    </section>
  );
}

function ShareSection() {
  const t = useT();
  const site = useShare((s) => s.site) ?? "youtube";
  const setSite = useShare((s) => s.setSite);
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <ShareNetworkIcon size={14} /> {t.share.setting}
      </h3>
      <Segmented
        label={t.share.setting}
        value={site}
        onChange={setSite}
        options={[
          ["youtube", t.share.youtube],
          ["ytmusic", t.share.ytmusic],
        ]}
      />
    </section>
  );
}

/** Ko-fi's page for the project. */
const KOFI_URL = "https://ko-fi.com/M0Y222IE94";

/**
 * Support on Ko-fi: a plain link in the accent, at the end of General, never anywhere else. Ko-fi's own widget would
 * load their script into the app (blocked by its CSP, and nothing to run in the car or offline); the link does the same.
 */
function SupportSection() {
  const t = useT();
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <CoffeeIcon size={14} /> {t.settings.support}
      </h3>
      <p className="text-sm text-fg-2">{t.settings.supportBody}</p>
      <a
        href={KOFI_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="flex h-10 items-center gap-2 self-start rounded-full bg-accent px-4 text-sm font-semibold whitespace-nowrap text-accent-ink transition-transform active:scale-[0.97]"
      >
        <CoffeeIcon size={18} weight="fill" /> {t.settings.supportButton}
      </a>
    </section>
  );
}

/**
 * Android Auto (whether the app may open itself from the car) or CarPlay (what it needs), the lyrics in the car, and
 * the car's log to send along.
 */
function CarSection() {
  const t = useT();
  const carLyrics = useCarLyrics((s) => s.on);
  const setCarLyrics = useCarLyrics((s) => s.set);
  const [info, setInfo] = useState<{
    background?: boolean;
    battery?: boolean;
    xiaomi?: boolean;
    log: string[];
  } | null>(null);
  const carPlay = car?.kind === "carPlay";
  useEffect(() => {
    const read = () => void car?.info().then(setInfo).catch(() => {});
    read();
    // Back from the system's settings: read it again.
    const back = () => document.visibilityState === "visible" && read();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  if (!info) return null;
  return (
    <section className="flex flex-col gap-3">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <CarProfileIcon size={14} /> {carPlay ? t.car.carPlay : t.car.settings}
      </h3>
      {carPlay ? (
        <p className="rounded-[14px] bg-surface-1 p-3 text-xs text-fg-2 ring-1 ring-line">{t.car.carPlayBody}</p>
      ) : (
        <>
          <CarPermission
            label={t.car.background}
            body={`${t.car.backgroundBody} ${info.xiaomi ? t.car.backgroundXiaomi : ""}`}
            allowed={!!info.background}
            open={() => car?.openSettings?.("background")}
            always={!!info.xiaomi}
          />
          <CarPermission
            label={t.car.battery}
            body={t.car.batteryBody}
            allowed={!!info.battery}
            open={() => car?.openSettings?.("battery")}
          />
          {info.xiaomi && (
            <CarPermission
              label={t.car.autostart}
              body={t.car.autostartBody}
              allowed={null}
              open={() => car?.openSettings?.("autostart")}
              always
            />
          )}
          <p className="px-1 text-xs text-fg-3">{t.car.unknownSources}</p>
        </>
      )}
      <p className="px-1 text-xs text-fg-3">{t.car.videoInCar}</p>
      <div className="rounded-[14px] bg-surface-1 ring-1 ring-line">
        <SwitchRow label={t.car.lyrics} body={t.car.lyricsBody} checked={carLyrics} onChange={setCarLyrics} />
      </div>
      <div className="flex items-center justify-between gap-3 rounded-[14px] bg-surface-1 p-3 ring-1 ring-line">
        <span className="flex min-w-0 flex-col">
          <span className="text-sm font-medium">{t.car.log}</span>
          <span className="text-xs text-fg-2">{t.car.logBody(info.log.length)}</span>
        </span>
        {info.log.length > 0 && (
          <button
            type="button"
            onClick={() => void car?.shareLog(info.log.join("\n"))}
            className="flex h-9 shrink-0 items-center rounded-full bg-surface-2 px-4 text-sm font-medium ring-1 ring-line hover:bg-surface-3"
          >
            {t.car.sendLog}
          </button>
        )}
      </div>
    </section>
  );
}

/** One thing Android has to allow for the car: whether it is, why it matters, and the system page for it. */
function CarPermission({
  label,
  body,
  allowed,
  open,
  always,
}: {
  label: string;
  body: string;
  /** null: Android doesn't say (Xiaomi's autostart): no state shown, the page always reachable. */
  allowed: boolean | null;
  open: () => Promise<void> | undefined;
  /** The page stays reachable when allowed (something there isn't readable from here). */
  always?: boolean;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-2 rounded-[14px] bg-surface-1 p-3 ring-1 ring-line">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium">{label}</span>
        {allowed !== null && (
          <span className={cn("shrink-0 text-xs font-medium", allowed ? "text-accent" : "text-fg-3")}>
            {allowed ? t.car.allowed : t.car.notAllowed}
          </span>
        )}
      </div>
      <p className="text-xs text-fg-2">{body.trim()}</p>
      {(!allowed || always) && (
        <button
          type="button"
          onClick={() => void open()?.catch(() => {})}
          className="flex h-9 items-center self-start rounded-full bg-surface-2 px-4 text-sm font-medium ring-1 ring-line hover:bg-surface-3"
        >
          {t.car.allow}
        </button>
      )}
    </div>
  );
}
