import { create } from "zustand";
import { api } from "./api";
import { isPeriod, type PeriodId } from "./periods";
import type { FileTags } from "./tags";
import { useAppearance } from "../stores/appearance";
import { useFileMeta } from "../stores/fileMeta";
import { chosen, isLang, useI18n, type Lang } from "../i18n";

// Settings that follow the account to every device, with a server: the accent colour, the colours one saved, the period
// the profile opens on, the name Home greets you with and the language. Without one (the phone on its own), they stay on the device like the others.

export interface AccountSettings {
  accent: string | null;
  profilePeriod: PeriodId | null;
  /** "" chosen empty (Home uses the account's username); null: never set on any device. */
  greetName: string | null;
  /** Picked on any device; null: never picked (the server's MUSIKAVA_LANG until then). */
  lang: Lang | null;
  /** Colours of one's own; null: never saved on any device. */
  savedColors: string[] | null;
  /** What one wrote for files of one's own (Edit info), by their path in the music folder; null: never edited. */
  fileEdits: Record<string, FileTags> | null;
  /** Covers picked for albums of one's own files (data URLs), by album; null: never picked. */
  fileCovers: Record<string, string> | null;
  /** Files of one's own taken out of Musikava (not deleted), by path: when; null: never. */
  fileHidden: Record<string, number> | null;
}

export const useAccountSettings = create<AccountSettings & { loaded: boolean }>(() => ({
  accent: null,
  profilePeriod: null,
  greetName: null,
  lang: null,
  savedColors: null,
  fileEdits: null,
  fileCovers: null,
  fileHidden: null,
  loaded: false,
}));

/** Fetched at start, when the account changes, and when another device changed them. */
export async function loadAccountSettings() {
  try {
    const s = await api.profileSettings();
    const profilePeriod = isPeriod(s.profilePeriod) ? s.profilePeriod : null;
    const greetName = typeof s.greetName === "string" ? s.greetName : null;
    const lang = isLang(s.lang) ? s.lang : null;
    const savedColors = Array.isArray(s.savedColors) ? s.savedColors : null;
    const fileEdits = s.fileEdits && typeof s.fileEdits === "object" && !Array.isArray(s.fileEdits) ? s.fileEdits : null;
    const fileCovers = s.fileCovers && typeof s.fileCovers === "object" && !Array.isArray(s.fileCovers) ? s.fileCovers : null;
    const fileHidden = s.fileHidden && typeof s.fileHidden === "object" && !Array.isArray(s.fileHidden) ? s.fileHidden : null;
    useAccountSettings.setState({ accent: s.accent, profilePeriod, greetName, lang, savedColors, fileEdits, fileCovers, fileHidden, loaded: true });
    // The account's language here too, kept as this device's choice: the next start opens in it from the first frame.
    if (lang && (lang !== useI18n.getState().lang || chosen() !== lang)) useI18n.getState().setLang(lang);
    // A language picked on this device before it followed the account: it goes to the account, for the others.
    const mine = chosen();
    if (!lang && mine) saveAccountSettings({ lang: mine });
    // The account's colour and name on this device too (set first above, so they aren't sent back).
    const here = useAppearance.getState();
    if (s.accent && s.accent !== here.accent) here.set({ accent: s.accent });
    if (greetName !== null && greetName !== here.greetName) here.set({ greetName });
    // A name set on this device before it followed the account: it goes to the account, for the others.
    if (greetName === null && here.greetName) saveAccountSettings({ greetName: here.greetName });
    // The colours saved on the account here too; saved here before they followed it: they go to the account.
    if (savedColors && savedColors.join() !== here.savedColors.join()) here.set({ savedColors });
    if (!savedColors && here.savedColors.length) saveAccountSettings({ savedColors: here.savedColors });
    // The same for the edits of your own files (set on the account's state first, so they aren't sent back).
    const edits = useFileMeta.getState().edits;
    if (fileEdits && JSON.stringify(fileEdits) !== JSON.stringify(edits)) useFileMeta.setState({ edits: fileEdits });
    if (!fileEdits && Object.keys(edits).length) saveAccountSettings({ fileEdits: edits });
    const covers = useFileMeta.getState().covers;
    if (fileCovers && JSON.stringify(fileCovers) !== JSON.stringify(covers)) useFileMeta.setState({ covers: fileCovers });
    if (!fileCovers && Object.keys(covers).length) saveAccountSettings({ fileCovers: covers });
    const hidden = useFileMeta.getState().hidden;
    if (fileHidden && JSON.stringify(fileHidden) !== JSON.stringify(hidden)) useFileMeta.setState({ hidden: fileHidden });
    if (!fileHidden && Object.keys(hidden).length) saveAccountSettings({ fileHidden: hidden });
  } catch {
    useAccountSettings.setState({ loaded: true });
  }
}

export function saveAccountSettings(patch: Partial<AccountSettings>) {
  useAccountSettings.setState(patch);
  void api.setProfileSettings(patch).catch(() => {});
}

// A language picked on this device goes to the account.
useI18n.subscribe((now, before) => {
  const s = useAccountSettings.getState();
  if (s.loaded && now.lang !== before.lang && now.lang !== s.lang && chosen() === now.lang) saveAccountSettings({ lang: now.lang });
});

// A colour or a name set on this device goes to the account (the name once typing stops, not at every letter).
let typing: ReturnType<typeof setTimeout> | undefined;
useAppearance.subscribe((a, before) => {
  const s = useAccountSettings.getState();
  if (!s.loaded) return;
  // One request for both: two at once would each write the file over the other's change.
  const patch: Partial<AccountSettings> = {};
  if (a.accent !== before.accent && a.accent !== s.accent) patch.accent = a.accent;
  if (a.savedColors !== before.savedColors && a.savedColors.join() !== (s.savedColors ?? []).join()) patch.savedColors = a.savedColors;
  if (Object.keys(patch).length) saveAccountSettings(patch);
  if (a.greetName !== before.greetName) {
    clearTimeout(typing);
    typing = setTimeout(() => {
      const name = useAppearance.getState().greetName;
      if (name !== useAccountSettings.getState().greetName) saveAccountSettings({ greetName: name });
    }, 800);
  }
});

// An edit of one of your own files goes to the account, for your other devices with the same folder.
useFileMeta.subscribe((now, before) => {
  const s = useAccountSettings.getState();
  if (!s.loaded) return;
  const patch: Partial<AccountSettings> = {};
  if (now.edits !== before.edits && now.edits !== s.fileEdits) patch.fileEdits = now.edits;
  if (now.covers !== before.covers && now.covers !== s.fileCovers) patch.fileCovers = now.covers;
  if (now.hidden !== before.hidden && now.hidden !== s.fileHidden) patch.fileHidden = now.hidden;
  // One request for both: two at once would each write the file over the other's change.
  if (Object.keys(patch).length) saveAccountSettings(patch);
});
