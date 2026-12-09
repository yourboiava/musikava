import { create } from "zustand";
import { accentCss, DEFAULT_ACCENT, isAccent, isHex, RED, VOLT } from "../lib/accent";

/** How the app looks and what it shows, per device. The Now Playing panel lives in the UI store (it has a button too). */
export interface Appearance {
  accent: string;
  sidebarPlaylists: boolean;
  compactSidebar: boolean;
  albumColumn: boolean;
  texture: boolean;
  homeShortcuts: boolean;
  homeRecent: boolean;
  homeFavorites: boolean;
  /** Discover on Home: the Weekly Mix and YouTube Music's picks. */
  homeDiscover: boolean;
  /** The name in Home's greeting ("Good morning, Ava"): empty is the account's, or none on the phone on its own. */
  greetName: string;
  /** Colours of one's own kept next to the ready-made ones (Settings > Appearance, set by their RGB values). */
  savedColors: string[];
}

/** How many colours of one's own are kept. */
export const SAVED_COLORS_MAX = 12;

/** The longest name the greeting takes. */
export const GREET_NAME_MAX = 40;

export const DEFAULT_APPEARANCE: Appearance = {
  accent: DEFAULT_ACCENT,
  sidebarPlaylists: true,
  compactSidebar: false,
  albumColumn: true,
  texture: true,
  homeShortcuts: true,
  homeRecent: true,
  homeFavorites: true,
  homeDiscover: true,
  greetName: "",
  savedColors: [],
};

/** Ready-made accents. "rainbow" is the default; "red" was before it, "volt" before that (Musike's). */
export const ACCENTS = [
  { id: "rainbow", color: DEFAULT_ACCENT },
  { id: "red", color: RED },
  { id: "volt", color: VOLT },
  { id: "green", color: "#1db954" },
  { id: "mint", color: "#34d399" },
  { id: "aqua", color: "#22d3ee" },
  { id: "sky", color: "#60a5fa" },
  { id: "violet", color: "#a78bfa" },
  { id: "pink", color: "#f472b6" },
  { id: "coral", color: "#fb7c5c" },
  { id: "amber", color: "#fbbf24" },
] as const;

const KEY = "musikava:appearance";
// The accent CSS itself, so index.html can apply it before the app loads (no flash of the default colour).
const CSS_KEY = "musikava:accent-css";

/**
 * Which default the preferences were saved under; the default was saved like any colour. Saved before Musikava (no
 * mark), lime means "the default"; saved before the rainbow (2), red does; the rainbow's first test builds (3) saved
 * it as its purple. Each becomes the rainbow; picked again now, a colour stays.
 */
const SAVED_SINCE_RED = 2;
const SAVED_SINCE_RAINBOW = 3;
const SAVED_SINCE_RAINBOW_WORD = 4;
const RAINBOW_STAND_IN = "#af52de";

/** Keeps only known keys with the right types: the value may come from an old version or a backup file. */
export function cleanAppearance(input: unknown): Appearance {
  const v = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out: Appearance = { ...DEFAULT_APPEARANCE };
  const saved = typeof v.accent === "string" ? v.accent.toLowerCase() : "";
  const since = typeof v.v === "number" ? v.v : 0;
  const oldDefault =
    (since < SAVED_SINCE_RED && saved === VOLT) ||
    (since < SAVED_SINCE_RAINBOW && saved === RED) ||
    (since === SAVED_SINCE_RAINBOW && saved === RAINBOW_STAND_IN);
  if (isAccent(saved) && !oldDefault) out.accent = saved;
  for (const k of Object.keys(DEFAULT_APPEARANCE) as (keyof Appearance)[]) {
    if (typeof DEFAULT_APPEARANCE[k] === "boolean" && typeof v[k] === "boolean") (out[k] as boolean) = v[k];
  }
  if (typeof v.greetName === "string") out.greetName = v.greetName.replace(/\s+/g, " ").trim().slice(0, GREET_NAME_MAX);
  if (Array.isArray(v.savedColors)) {
    out.savedColors = [...new Set(v.savedColors.filter(isHex).map((c) => c.toLowerCase()))].slice(0, SAVED_COLORS_MAX);
  }
  return out;
}

function read(): Appearance {
  try {
    return cleanAppearance(JSON.parse(localStorage.getItem(KEY) ?? "{}"));
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

/** Applies what CSS needs: the accent colours and two switches read by stylesheets (compact rail, texture). */
function apply(a: Appearance) {
  const root = document.documentElement;
  const custom = a.accent !== DEFAULT_ACCENT;
  let style = document.getElementById("musikava-accent");
  if (custom) {
    style ??= Object.assign(document.createElement("style"), { id: "musikava-accent" });
    style.textContent = accentCss(a.accent);
    document.head.appendChild(style);
    root.dataset.accent = "own";
  } else {
    style?.remove();
    delete root.dataset.accent;
  }
  if (a.compactSidebar) root.dataset.rail = "compact";
  else delete root.dataset.rail;
  if (a.texture) delete root.dataset.texture;
  else root.dataset.texture = "off";
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...a, v: SAVED_SINCE_RAINBOW_WORD }));
    if (custom) localStorage.setItem(CSS_KEY, accentCss(a.accent));
    else localStorage.removeItem(CSS_KEY);
  } catch {
    /* private mode */
  }
}

interface AppearanceState extends Appearance {
  set: (patch: Partial<Appearance>) => void;
  reset: () => void;
}

const initial = read();
apply(initial);

export const useAppearance = create<AppearanceState>((set, get) => ({
  ...initial,
  set: (patch) => {
    const { set: _s, reset: _r, ...current } = get();
    // Marked as today's: unmarked, red and lime would read as an old default and turn back into the rainbow.
    const next = cleanAppearance({ ...current, ...patch, v: SAVED_SINCE_RAINBOW_WORD });
    apply(next);
    set(next);
  },
  // Back to how it all was, keeping the colours one saved (they're one's own, not a setting).
  reset: () => {
    const next = { ...DEFAULT_APPEARANCE, savedColors: get().savedColors };
    apply(next);
    set(next);
  },
}));

/** The current preferences without the store's functions (for backups: marked with today's default, see cleanAppearance). */
export function currentAppearance(): Appearance {
  const { set: _s, reset: _r, ...a } = useAppearance.getState();
  return { ...a, v: SAVED_SINCE_RAINBOW_WORD } as Appearance;
}
