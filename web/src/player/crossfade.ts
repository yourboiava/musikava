/**
 * Crossfade between tracks (Settings > Playback, off by default): no silence while the next stream starts.
 *
 * The player has one audio element. A few seconds before a track ends, a second ("tail") element picks the same
 * stream up at the same point, muted. When the fade starts the next track loads on the main element, and the tail
 * goes on with the end of the old one, fading out under the new one. Only with a real <audio> (not the native
 * players on iPhone and Android).
 */

/** How long the old track fades under the new one, in seconds. */
export const CROSSFADE_SECONDS = 5;
/** The tail starts this much earlier, muted, so it is playing in step by the time it's heard. */
const PRIME_SECONDS = 3;
/** Tracks shorter than this end as they always did. */
const MIN_TRACK_SECONDS = 30;
const FADE_STEP_MS = 100;
// In the device's log (Settings > Advanced): what the crossfade did, to tell why a fade wasn't heard.
const note = (msg: string) => console.info(`[crossfade] ${msg}`);
/** Out of step by more than this (seconds), the tail is moved; a seek lands late, so it aims that much ahead. */
const IN_STEP = 0.03;
const MAX_LEAD = 0.5;

export type Moment = "wait" | "prime" | "fade";

/** What to do at this point of a track: nothing yet, get the tail ready, or start the fade. Pure, for the test. */
export function momentOf(position: number, duration: number): Moment {
  if (!Number.isFinite(duration) || duration < MIN_TRACK_SECONDS) return "wait";
  const left = duration - position;
  if (left <= CROSSFADE_SECONDS) return "fade";
  if (left <= CROSSFADE_SECONDS + PRIME_SECONDS) return "prime";
  return "wait";
}

export interface Crossfader {
  /** On the main element's timeupdate: true when the next track should load now (the tail has the old one). */
  tick(main: HTMLMediaElement, key: string): boolean;
  /** The next track is loading: the tail becomes audible at the main volume and fades out. */
  takeOver(volume: number, muted: boolean): void;
  /** Paused, skipped, seeked away: the tail goes quiet at once. `why` goes to the log. */
  stop(why?: string): void;
}

export function createCrossfader(): Crossfader {
  const tail = new Audio();
  tail.preload = "auto";
  /** The track (by key) the tail was primed for; empty when idle. */
  let primedFor = "";
  let fading: ReturnType<typeof setInterval> | undefined;
  /** How late the tail's seeks land, learnt while priming. */
  let lead = 0;

  const stop = (why = "done") => {
    if (primedFor || fading) note(`tail stopped (${why}) at ${tail.currentTime.toFixed(1)}s`);
    clearInterval(fading);
    fading = undefined;
    primedFor = "";
    tail.pause();
    if (tail.getAttribute("src")) {
      tail.removeAttribute("src");
      tail.load();
    }
  };

  const prime = (main: HTMLMediaElement, key: string) => {
    primedFor = key;
    lead = 0;
    tail.muted = true;
    tail.src = main.currentSrc || main.src;
    // In step with the main element once it plays (the start takes a moment).
    tail.currentTime = main.currentTime;
    note(`primed ${key} at ${main.currentTime.toFixed(1)}/${main.duration.toFixed(1)}s`);
    tail.play().catch((e: Error) => {
      note(`tail refused to play: ${e.name} ${e.message}`);
      primedFor = "";
    });
  };
  // Stopped by the engine (not by stop()) while it was the one being heard: the old track's end would be lost.
  tail.addEventListener("pause", () => {
    if (!fading || tail.ended) return;
    note(`tail paused by the engine at ${tail.currentTime.toFixed(1)}s, playing it again`);
    tail.play().catch((e: Error) => note(`tail could not go on: ${e.name} ${e.message}`));
  });
  tail.addEventListener("error", () => primedFor && note(`tail stream error ${tail.error?.code ?? "?"} ${tail.error?.message ?? ""}`));

  return {
    tick(main, key) {
      if (fading) return false;
      const moment = momentOf(main.currentTime, main.duration);
      if (moment === "wait") {
        if (primedFor) stop("sought back"); // sought back from the end
        return false;
      }
      if (primedFor !== key) {
        if (moment === "prime") prime(main, key);
        return false; // reached the end without priming (a seek): ends as usual
      }
      // In step with the main element: each correction aims ahead by how late the last one landed.
      if (moment === "prime" && !tail.paused && !tail.seeking && tail.readyState >= 3) {
        const behind = main.currentTime - tail.currentTime;
        if (Math.abs(behind) > IN_STEP) {
          lead = Math.min(MAX_LEAD, Math.max(0, lead + behind));
          tail.currentTime = main.currentTime + lead;
        }
      }
      // Faded only once the tail really plays; otherwise the track ends as it always did.
      return moment === "fade" && !tail.paused && tail.readyState >= 3;
    },
    takeOver(volume, muted) {
      tail.volume = volume;
      tail.muted = muted;
      const left = tail.duration - tail.currentTime;
      const seconds = Number.isFinite(left) && left > 0 ? left : CROSSFADE_SECONDS;
      const steps = Math.max(1, Math.round((seconds * 1000) / FADE_STEP_MS));
      note(`fading out from ${tail.currentTime.toFixed(1)}s over ${seconds.toFixed(1)}s, volume ${volume.toFixed(2)}${muted ? " muted" : ""}`);
      let step = 0;
      fading = setInterval(() => {
        step += 1;
        if (step >= steps || tail.ended) return stop("faded out");
        tail.volume = volume * (1 - step / steps);
      }, FADE_STEP_MS);
    },
    stop,
  };
}
