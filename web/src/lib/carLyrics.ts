import { create } from "zustand";

const KEY = "musikava:car-lyrics";

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Android Auto: the line of the synced lyrics being sung, under the title in the car (native/car.ts). Off unless
 * chosen, from the car's Lyrics button or Settings > Android Auto: it's text to read while driving.
 */
export const useCarLyrics = create<{ on: boolean; set: (on: boolean) => void }>((set) => ({
  on: read(),
  set: (on) => {
    try {
      localStorage.setItem(KEY, on ? "1" : "0");
    } catch {
      /* this session only */
    }
    set({ on });
  },
}));
