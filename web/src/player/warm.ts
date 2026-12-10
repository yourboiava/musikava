import { api } from "../lib/api";
import { isPersonal, localSource } from "../stores/downloads";
import { isServerFile } from "../stores/serverFiles";
import { usePlayer } from "./player";

/**
 * A finger on a track (or the mouse resting on it) gets it ready before the tap lands: resolved, and on a server its
 * first bytes fetched (api.warmAudio). Elements that play a track say which with data-warm="<track id>".
 */

/** The mouse resting this long on a track means it may well be clicked; passing over doesn't count. */
const HOVER_MS = 150;
/** A track warmed is ready for a while: not asked again sooner. */
const AGAIN_MS = 45_000;

const warmed = new Map<string, number>();

function warm(id: string) {
  const now = Date.now();
  if (now - (warmed.get(id) ?? 0) < AGAIN_MS) return;
  if (isPersonal(id) || isServerFile(id) || localSource(id) || usePlayer.getState().queue[usePlayer.getState().index]?.id === id) return;
  warmed.set(id, now);
  if (warmed.size > 200) warmed.delete(warmed.keys().next().value!);
  api.warmAudio(id).catch(() => {});
}

const idAt = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>("[data-warm]")?.dataset.warm : undefined);

/** Listens on the whole page; returns the way to stop. */
export function warmOnIntent(): () => void {
  let hover: ReturnType<typeof setTimeout> | undefined;
  const down = (e: PointerEvent) => {
    const id = idAt(e.target);
    if (id) warm(id);
  };
  const over = (e: PointerEvent) => {
    clearTimeout(hover);
    const id = e.pointerType === "mouse" ? idAt(e.target) : undefined;
    if (id) hover = setTimeout(() => warm(id), HOVER_MS);
  };
  document.addEventListener("pointerdown", down, { capture: true, passive: true });
  document.addEventListener("pointerover", over, { passive: true });
  return () => {
    clearTimeout(hover);
    document.removeEventListener("pointerdown", down, { capture: true });
    document.removeEventListener("pointerover", over);
  };
}
