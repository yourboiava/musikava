import { create } from "zustand";
import { usePlayer } from "../player/player";
import { useLibrary } from "../stores/library";
import type { Track } from "./types";

/**
 * Something that makes a new radio, waiting until the changed radio playlist it would replace is let go (see
 * RadioReplaceDialog): a radio from a track, a radio towards a genre, the queue steered towards a genre.
 */
export const useRadioAsk = create<{ run: (() => unknown) | null }>(() => ({ run: null }));

/**
 * Runs `run` (it makes a new radio playlist) at once when the radio playlist not saved yet is as it was made, or
 * after asking when it changed (tracks kept, regenerated, renamed...). Asking touches nothing: the track playing goes
 * on. True when asked (the asking takes over), else what `run` says.
 */
export async function replacingRadio(run: () => unknown): Promise<unknown> {
  const radio = useLibrary.getState().playlists.find((p) => p.radio);
  if (radio?.radio?.edited) {
    useRadioAsk.setState({ run });
    return true;
  }
  return run();
}

/** Start radio, from a button. */
export function startRadio(track: Track) {
  void replacingRadio(() => usePlayer.getState().startRadio(track));
}
