import { CheckIcon, PaletteIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useT } from "../i18n";
import { DEFAULT_ACCENT, inkFor, isHex, RAINBOW, RED } from "../lib/accent";
import { cn } from "../lib/format";
import { ACCENTS, GREET_NAME_MAX, SAVED_COLORS_MAX, useAppearance } from "../stores/appearance";
import { useAuth } from "../stores/auth";
import { ColorPicker } from "./ColorPicker";
import { useUi } from "../stores/ui";

/** The default accent's swatch. */
const RAINBOW_SWATCH = `linear-gradient(135deg, ${RAINBOW.join(", ")})`;

/**
 * Ready-made accent swatches, the colours one saved (with the account, on every device), and a colour of one's own
 * picked in a window (ColorPicker: a board, sliders, RGB or hex), used or saved.
 */
export function AccentPicker() {
  const t = useT();
  const accent = useAppearance((s) => s.accent);
  const saved = useAppearance((s) => s.savedColors);
  const set = useAppearance((s) => s.set);
  const [picking, setPicking] = useState(false);
  const ready = ACCENTS.some((a) => a.color === accent);
  const custom = !ready && !saved.includes(accent);
  const swatch = "grid size-8 shrink-0 place-items-center rounded-full ring-offset-2 ring-offset-surface-2 transition-transform active:scale-90";
  const pick = (color: string, label: string) => {
    const on = accent === color;
    return (
      <button
        key={color}
        type="button"
        role="radio"
        aria-checked={on}
        aria-label={label}
        title={label}
        onClick={() => set({ accent: color })}
        className={cn(swatch, on && "ring-2 ring-fg")}
        style={{ background: color === DEFAULT_ACCENT ? RAINBOW_SWATCH : color }}
      >
        {on && <CheckIcon size={15} weight="bold" style={{ color: inkFor(color) }} />}
      </button>
    );
  };
  const isSaved = saved.includes(accent);

  return (
    <div className="flex flex-col gap-2 pt-1">
      <p className="text-[13px] text-fg-2">{t.customize.accent}</p>
      <div role="radiogroup" aria-label={t.customize.accent} className="flex flex-wrap items-center gap-2.5">
        {ACCENTS.map(({ id, color }) => pick(color, t.customize.colors[id]))}
        {saved.map((color) => pick(color, t.customize.savedColor(color)))}
        <button
          type="button"
          onClick={() => setPicking(true)}
          aria-label={t.customize.customColor}
          title={t.customize.customColor}
          className={cn(swatch, custom && "ring-2 ring-fg")}
          style={{ background: custom ? accent : "conic-gradient(#f43f5e, #fbbf24, #a3e635, #22d3ee, #6366f1, #d946ef, #f43f5e)" }}
        >
          {custom ? (
            <CheckIcon size={15} weight="bold" style={{ color: inkFor(accent) }} />
          ) : (
            <PaletteIcon size={15} weight="bold" className="text-white drop-shadow" />
          )}
        </button>
      </div>
      {isSaved && (
        <button
          type="button"
          onClick={() => set({ savedColors: saved.filter((c) => c !== accent) })}
          className="self-start text-[13px] font-medium text-fg-2 underline-offset-2 hover:text-fg hover:underline"
        >
          {t.customize.unsaveColor}
        </button>
      )}
      <ColorPicker
        open={picking}
        start={isHex(accent) ? accent : RED}
        canSave={isSaved || saved.length < SAVED_COLORS_MAX}
        onClose={() => setPicking(false)}
        onPick={(hex, keep) => {
          setPicking(false);
          set({ accent: hex, ...(keep && !saved.includes(hex) ? { savedColors: [...saved, hex].slice(-SAVED_COLORS_MAX) } : {}) });
        }}
      />
    </div>
  );
}

export function SwitchRow({ label, body, checked, onChange }: { label: string; body?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {body && <span className="block text-xs text-fg-2">{body}</span>}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden="true"
        className={cn(
          "relative h-6 w-10 shrink-0 rounded-full transition-colors duration-200 peer-focus-visible:outline-2 peer-focus-visible:outline-accent",
          checked ? "bg-accent" : "bg-surface-4",
        )}
      >
        <span
          className={cn(
            "absolute top-1 left-1 size-4 rounded-full transition-transform duration-200 ease-out-expo",
            checked ? "translate-x-4 bg-accent-ink" : "bg-fg-2",
          )}
        />
      </span>
    </label>
  );
}

/** The name in Home's greeting: optional, the account's when empty. Saved when leaving the field. */
function GreetName() {
  const t = useT();
  const saved = useAppearance((s) => s.greetName);
  const account = useAuth((s) => s.user?.username ?? "");
  const [value, setValue] = useState(saved);
  useEffect(() => setValue(saved), [saved]);
  const save = () => useAppearance.getState().set({ greetName: value });
  return (
    <label className="flex flex-col gap-1.5">
      <span className="sr-only">{t.customize.greetName}</span>
      <input
        value={value}
        maxLength={GREET_NAME_MAX}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
        placeholder={account ? t.customize.greetNameAccount(account) : t.customize.greetNamePlaceholder}
        aria-label={t.customize.greetName}
        className="h-10 rounded-[12px] bg-surface-1 px-3.5 text-sm ring-1 ring-line outline-none placeholder:text-fg-3 focus:ring-accent"
      />
      <span className="text-xs text-fg-3">{t.customize.greetNameHint}</span>
    </label>
  );
}

/** What the app shows: panels, sidebar, list columns and the Home sections. */
export function LayoutSection() {
  const t = useT();
  const a = useAppearance();
  const panelOpen = useUi((s) => s.panelOpen);
  const setPanelDocked = useUi((s) => s.setPanelDocked);

  const homeSections = [
    ["homeShortcuts", t.customize.homeShortcuts],
    ["homeRecent", t.nav.recentlyPlayed],
    ["homeFavorites", t.home.yourFavorites],
    ["homeDiscover", t.home.discover],
  ] as const;

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-fg-3">{t.customize.layout}</h3>
      <div className="flex flex-col divide-y divide-line rounded-[16px] bg-surface-1 ring-1 ring-line">
        <SwitchRow label={t.customize.panel} body={t.customize.panelBody} checked={panelOpen} onChange={setPanelDocked} />
        <SwitchRow label={t.customize.sidebarPlaylists} checked={a.sidebarPlaylists} onChange={(v) => a.set({ sidebarPlaylists: v })} />
        <SwitchRow
          label={t.customize.compactSidebar}
          body={t.customize.compactSidebarBody}
          checked={a.compactSidebar}
          onChange={(v) => a.set({ compactSidebar: v })}
        />
        <SwitchRow label={t.customize.albumColumn} checked={a.albumColumn} onChange={(v) => a.set({ albumColumn: v })} />
        <SwitchRow label={t.customize.texture} checked={a.texture} onChange={(v) => a.set({ texture: v })} />
      </div>

      <p className="pt-2 text-[13px] text-fg-2">{t.customize.home}</p>
      <GreetName />
      <div className="flex flex-wrap gap-2">
        {homeSections.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="checkbox"
            aria-checked={a[key]}
            onClick={() => a.set({ [key]: !a[key] })}
            className={cn(
              "flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium ring-1 transition-colors",
              a[key] ? "bg-accent-soft text-accent-text ring-accent/40" : "text-fg-2 ring-line hover:text-fg",
            )}
          >
            {a[key] && <CheckIcon size={14} weight="bold" />}
            {label}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={() => {
          a.reset();
          setPanelDocked(true);
        }}
        className="mt-1 self-start text-[13px] font-medium text-fg-2 underline-offset-2 hover:text-fg hover:underline"
      >
        {t.customize.reset}
      </button>
    </section>
  );
}
