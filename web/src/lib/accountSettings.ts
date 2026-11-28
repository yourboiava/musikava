import { create } from "zustand";
import { api } from "./api";
import { isPeriod, type PeriodId } from "./periods";
import { useAppearance } from "../stores/appearance";

// Settings that follow the account to every device, with a server: the accent colour, the period the profile opens
// on and the name Home greets you with. Without one (the phone on its own), they stay on the device like the others.

export interface AccountSettings {
  accent: string | null;
  profilePeriod: PeriodId | null;
  /** "" chosen empty (Home uses the account's username); null: never set on any device. */
  greetName: string | null;
}

export const useAccountSettings = create<AccountSettings & { loaded: boolean }>(() => ({
  accent: null,
  profilePeriod: null,
  greetName: null,
  loaded: false,
}));

/** Fetched at start, when the account changes, and when another device changed them. */
export async function loadAccountSettings() {
  try {
    const s = await api.profileSettings();
    const profilePeriod = isPeriod(s.profilePeriod) ? s.profilePeriod : null;
    const greetName = typeof s.greetName === "string" ? s.greetName : null;
    useAccountSettings.setState({ accent: s.accent, profilePeriod, greetName, loaded: true });
    // The account's colour and name on this device too (set first above, so they aren't sent back).
    const here = useAppearance.getState();
    if (s.accent && s.accent !== here.accent) here.set({ accent: s.accent });
    if (greetName !== null && greetName !== here.greetName) here.set({ greetName });
    // A name set on this device before it followed the account: it goes to the account, for the others.
    if (greetName === null && here.greetName) saveAccountSettings({ greetName: here.greetName });
  } catch {
    useAccountSettings.setState({ loaded: true });
  }
}

export function saveAccountSettings(patch: Partial<AccountSettings>) {
  useAccountSettings.setState(patch);
  void api.setProfileSettings(patch).catch(() => {});
}

// A colour or a name set on this device goes to the account (the name once typing stops, not at every letter).
let typing: ReturnType<typeof setTimeout> | undefined;
useAppearance.subscribe((a, before) => {
  const s = useAccountSettings.getState();
  if (!s.loaded) return;
  if (a.accent !== before.accent && a.accent !== s.accent) saveAccountSettings({ accent: a.accent });
  if (a.greetName !== before.greetName) {
    clearTimeout(typing);
    typing = setTimeout(() => {
      const name = useAppearance.getState().greetName;
      if (name !== useAccountSettings.getState().greetName) saveAccountSettings({ greetName: name });
    }, 800);
  }
});
