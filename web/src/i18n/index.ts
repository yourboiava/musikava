import { create } from "zustand";
import { desktop } from "../lib/desktop";
import { en, type Messages } from "./en";
import { withEnglish } from "./fallback";
import { it } from "./it";
import { pt } from "./pt";
import { de } from "./de";
import { es } from "./es";
import { fr } from "./fr";
import { vi } from "./vi";

export type { Messages };
export type Lang = "en" | "pt-BR" | "it" | "vi" | "de" | "fr" | "es";

/** Each language named in itself, as language pickers do. */
export const LANGUAGES: { id: Lang; name: string }[] = [
  { id: "en", name: "English" },
  { id: "pt-BR", name: "Português (Brasil)" },
  { id: "it", name: "Italiano" },
  { id: "de", name: "Deutsch" },
  { id: "es", name: "Español" },
  { id: "fr", name: "Français" },
  { id: "vi", name: "Tiếng Việt" },
];

const MESSAGES: Record<Lang, Messages> = { en, "pt-BR": pt, it, vi: withEnglish(vi), de, fr, es };
const KEY = "musikava:lang";
/** The server's MUSIKAVA_LANG, last seen: the language until the user picks one. */
const DEFAULT_KEY = "musikava:lang-default";

export const isLang = (v: unknown): v is Lang => v === "en" || v === "pt-BR" || v === "it" || v === "vi" || v === "de" || v === "fr" || v === "es";

/** The language picked on this device (or brought by the account), if any. */
export const chosen = (): Lang | null => {
  try {
    const saved = localStorage.getItem(KEY);
    return isLang(saved) ? saved : null;
  } catch {
    return null; // private mode
  }
};

/**
 * The language picked in Settings on this device; until then the server's (MUSIKAVA_LANG: in the page it serves, or
 * last seen when connecting); English without either.
 */
function readLang(): Lang {
  const fromPage = document.querySelector<HTMLMetaElement>('meta[name="musikava-lang"]')?.content;
  if (isLang(fromPage)) rememberDefault(fromPage);
  let seen: string | null = null;
  try {
    seen = localStorage.getItem(DEFAULT_KEY);
  } catch {
    /* private mode */
  }
  return chosen() ?? (isLang(fromPage) ? fromPage : isLang(seen) ? seen : "en");
}

function rememberDefault(lang: Lang) {
  try {
    localStorage.setItem(DEFAULT_KEY, lang);
  } catch {
    /* private mode */
  }
}

function apply(lang: Lang) {
  document.documentElement.lang = lang;
  // The desktop shell shows its splash screen before the web app loads: tell it which language to use.
  desktop?.setLanguage?.(lang);
}

interface I18nState {
  lang: Lang;
  t: Messages;
  setLang: (lang: Lang) => void;
}

const initial = readLang();
apply(initial);

export const useI18n = create<I18nState>((set) => ({
  lang: initial,
  t: MESSAGES[initial],
  setLang: (lang) => {
    apply(lang);
    try {
      localStorage.setItem(KEY, lang);
    } catch {
      /* private mode */
    }
    set({ lang, t: MESSAGES[lang] });
  },
}));

/** The server says which language it speaks by default (MUSIKAVA_LANG): used on this device until one is picked. */
export function serverLang(lang: unknown) {
  if (!isLang(lang)) return;
  rememberDefault(lang);
  if (chosen() || useI18n.getState().lang === lang) return;
  apply(lang);
  useI18n.setState({ lang, t: MESSAGES[lang] });
}

/** The current language's messages; re-renders when the language changes. */
export const useT = () => useI18n((s) => s.t);

/** For code outside React components (stores, the player): read at the moment of use. */
export const getT = () => useI18n.getState().t;
export const getLang = () => useI18n.getState().lang;
