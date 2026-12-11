/**
 * Crossfade between tracks (Settings > Playback, off by default): no silence while the next stream starts.
 *
 * The player has one audio element. A few seconds before a track ends, a second ("tail") element picks the same
 * stream up at the same point, muted. Then the next track loads on the main element and the tail carries the end of
 * the old one, at full volume until the new one is really playing; from there one fades out as the other fades in
 * (equal power, so the sum stays as loud). Only with a real <audio> (not the native players on iPhone and Android).
 */

/** How long before the end the next track starts loading, in seconds: its start and the fade both fit in it. */
export const CROSSFADE_SECONDS = 5;
/** The tail starts this much earlier, muted, so it is playing in step by the time it's heard. */
const PRIME_SECONDS = 3;
/** Tracks shorter than this end as they always did. */
const MIN_TRACK_SECONDS = 30;
/** Less of the old track left than this when the new one starts: no fade, the old one just ends. */
const MIN_FADE_SECONDS = 0.3;
const FADE_STEP_MS = 50;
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

/** Equal-power levels at `x` (0..1) through the fade: the old track's and the new one's. */
export function levelsAt(x: number): { out: number; in: number } {
  const t = Math.min(1, Math.max(0, x));
  return { out: Math.cos((t * Math.PI) / 2), in: Math.sin((t * Math.PI) / 2) };
}

export interface Crossfader {
  /** On the main element's timeupdate: true when the next track should load now (the tail has the old one). */
  tick(main: HTMLMediaElement, key: string): boolean;
  /** The next track is loading: the tail is heard at the old volume, the new track held at 0 until it plays. */
  takeOver(volume: number, muted: boolean): void;
  /** On the playing element's timeupdate: once the new track really plays, the two cross. */
  follow(main: HTMLMediaElement): void;
  /** The old track's end is being heard (a retry of the new track must not cut it). */
  busy(): boolean;
  /** Paused, skipped, seeked away: the tail goes quiet at once, the new track at full volume. `why` goes to the log. */
  stop(why?: string): void;
}

/** `onLevel` gets the new track's level (0..1), which the player multiplies into its volume. */
export function createCrossfader(onLevel: (level: number) => void): Crossfader {
  const tail = new Audio();
  tail.preload = "auto";
  /** The track (by key) the tail was primed for; empty when idle. */
  let primedFor = "";
  /** The tail is the one heard: from the hand-over to the end of the fade. */
  let handedOver = false;
  let fading: ReturnType<typeof setInterval> | undefined;
  /** The old track's volume when it was handed over. */
  let volume = 1;
  /** How late the tail's seeks land, learnt while priming. */
  let lead = 0;

  const stop = (why = "done") => {
    const wasHeard = handedOver;
    if (primedFor || handedOver) note(`tail stopped (${why}) at ${tail.currentTime.toFixed(1)}s`);
    clearInterval(fading);
    fading = undefined;
    primedFor = "";
    handedOver = false; // before pause(): the pause listener must not play it again
    tail.pause();
    if (tail.getAttribute("src")) {
      tail.removeAttribute("src");
      tail.load();
    }
    if (wasHeard) onLevel(1);
  };

  const prime = (main: HTMLMediaElement, key: string) => {
    primedFor = key;
    lead = 0;
    tail.muted = true;
    tail.src = main.currentSrc || main.src;
    tail.currentTime = main.currentTime;
    note(`primed ${key} at ${main.currentTime.toFixed(1)}/${main.duration.toFixed(1)}s`);
    tail.play().catch((e: Error) => {
      note(`tail refused to play: ${e.name} ${e.message}`);
      primedFor = "";
    });
  };

  const fade = (main: HTMLMediaElement) => {
    const left = tail.duration - tail.currentTime;
    if (!Number.isFinite(left) || left < MIN_FADE_SECONDS) return stop("ended before the next one played");
    note(`next track playing at ${main.currentTime.toFixed(1)}s: crossing over ${left.toFixed(1)}s`);
    const start = performance.now();
    fading = setInterval(() => {
      // By the clock, not by steps: timers run late in a window in the background.
      const x = (performance.now() - start) / (left * 1000);
      if (x >= 1 || tail.ended) return stop("faded out");
      const { out, in: level } = levelsAt(x);
      tail.volume = volume * out;
      onLevel(level);
    }, FADE_STEP_MS);
  };

  // Stopped by the engine (not by stop()) while it was the one being heard: the old track's end would be lost.
  tail.addEventListener("pause", () => {
    if (!handedOver || tail.ended) return;
    note(`tail paused by the engine at ${tail.currentTime.toFixed(1)}s, playing it again`);
    tail.play().catch((e: Error) => note(`tail could not go on: ${e.name} ${e.message}`));
  });
  // The new track never got going: the old one played to its end, and the new one comes in at full volume.
  tail.addEventListener("ended", () => handedOver && stop("ended"));
  tail.addEventListener("error", () => primedFor && note(`tail stream error ${tail.error?.code ?? "?"} ${tail.error?.message ?? ""}`));

  return {
    tick(main, key) {
      if (handedOver) return false;
      const moment = momentOf(main.currentTime, main.duration);
      if (moment === "wait") {
        if (primedFor) stop("sought back");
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
      // Handed over only once the tail really plays; otherwise the track ends as it always did.
      return moment === "fade" && !tail.paused && tail.readyState >= 3;
    },
    takeOver(level, muted) {
      handedOver = true;
      volume = level;
      tail.volume = level;
      tail.muted = muted;
      onLevel(0);
      note(`handed over at ${tail.currentTime.toFixed(1)}/${tail.duration.toFixed(1)}s, volume ${level.toFixed(2)}${muted ? " muted" : ""}`);
    },
    follow(main) {
      if (handedOver && !fading && !main.paused && main.currentTime > 0) fade(main);
    },
    busy: () => handedOver,
    stop,
  };
}
