import { accentOnDark, isHex, rainbowGradient } from "./accent";

// Rewind's cards as data: shown by views/Rewind.tsx, and drawn here into a vertical video (1080x1920, as stories are)
// that goes through the cards with the same bars at the top. Recorded from a canvas with the browser's MediaRecorder:
// MP4 where the browser makes it (Chrome and the Android app, Safari and the iPhone), WebM otherwise.

export type RewindSlide =
  | { kind: "big"; key: string; over: string; value: string; under: string[]; huge?: boolean }
  | { kind: "artist"; key: string; over: string; art?: string; name: string; sub: string }
  | { kind: "list"; key: string; over: string; round?: boolean; rows: { key: string; art?: string; title: string; sub?: string }[] };

export interface RewindVideo {
  blob: Blob;
  ext: "mp4" | "webm";
}

const W = 1080;
const H = 1920;
const FPS = 30;
const BG = "#0b0c0f";
const INK = "#f4f5f2";
const INK2 = "#b4b7ae";
const INK3 = "#7a7e73";
const FONT = `"Geist Variable", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

/** How long each card stays in the video (shorter than in the app: a video to watch, not to read at leisure). */
export function slideMs(s: RewindSlide): number {
  if (s.kind === "list") return 3600;
  if (s.kind === "artist") return 3200;
  return s.huge ? 2400 : 2800;
}

const TYPES: [string, RewindVideo["ext"]][] = [
  ["video/mp4;codecs=avc1.640028", "mp4"],
  ["video/mp4;codecs=avc1", "mp4"],
  ["video/mp4", "mp4"],
  ["video/webm;codecs=vp9", "webm"],
  ["video/webm;codecs=vp8", "webm"],
  ["video/webm", "webm"],
];

/** What this browser records into, or null where there's no video to be made (the picture is shared instead). */
export function videoType(): [string, RewindVideo["ext"]] | null {
  if (typeof MediaRecorder === "undefined" || typeof HTMLCanvasElement.prototype.captureStream !== "function") return null;
  return TYPES.find(([type]) => MediaRecorder.isTypeSupported(type)) ?? null;
}

/** A picture for the video, or nothing where its site doesn't allow drawing it (a circle in its place). */
function loadImage(src: string | undefined): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((done) => {
    const img = new Image();
    const timer = setTimeout(() => done(null), 8000);
    img.crossOrigin = "anonymous";
    img.referrerPolicy = "no-referrer";
    img.onload = () => {
      clearTimeout(timer);
      done(img.naturalWidth > 0 ? img : null);
    };
    img.onerror = () => {
      clearTimeout(timer);
      done(null);
    };
    img.src = src;
  });
}

const hexRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a: string, b: string, share: number) => {
  const [x, y] = [hexRgb(a), hexRgb(b)];
  return `rgb(${x.map((v, i) => Math.round(v * share + y[i]! * (1 - share))).join(",")})`;
};
const ease = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);

/**
 * The cards as a video, made in real time (as long as the video lasts, about half a minute). `progress` goes from 0
 * to 1. Null where the browser can't record a canvas.
 */
export async function rewindVideo(
  slides: RewindSlide[],
  opts: { title: string; brand: string; accent: string; progress?: (share: number) => void },
): Promise<RewindVideo | null> {
  const type = videoType();
  if (!type || !slides.length) return null;
  // One colour, or the rainbow (the default, or anything else).
  const solid = isHex(opts.accent) ? opts.accent : null;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  // In the page, out of sight: some browsers only record a canvas that is part of it.
  Object.assign(canvas.style, { position: "fixed", left: "-2000px", top: "0", width: "10px", height: "18px", opacity: "0", pointerEvents: "none" });
  document.body.appendChild(canvas);
  const c = canvas.getContext("2d")!;

  try {
    await Promise.all(["800 100px", "700 50px", "500 40px"].map((f) => document.fonts?.load(`${f} "Geist Variable"`).catch(() => null)));
    const pictures = new Map<string, HTMLImageElement | null>();
    const srcs = new Set<string>();
    for (const s of slides) {
      if (s.kind === "artist" && s.art) srcs.add(s.art);
      if (s.kind === "list") s.rows.forEach((r) => r.art && srcs.add(r.art));
    }
    await Promise.all([...srcs].map(async (src) => pictures.set(src, await loadImage(src))));

    const font = (size: number, weight: number) => `${weight} ${size}px ${FONT}`;
    /** The accent across x to x + w, passed through `tint`. */
    const paint = (x: number, w: number, tint: (hex: string) => string = (h) => h) =>
      solid ? tint(solid) : rainbowGradient(c, [x, 0, x + w, 0], tint);
    const fit = (text: string, max: number) => {
      if (c.measureText(text).width <= max) return text;
      let t = text;
      while (t.length > 1 && c.measureText(`${t}...`).width > max) t = t.slice(0, -1);
      return `${t.trimEnd()}...`;
    };
    const wrap = (text: string, max: number, most = 3) => {
      const lines: string[] = [];
      let line = "";
      for (const word of text.split(/\s+/)) {
        const next = line ? `${line} ${word}` : word;
        if (line && c.measureText(next).width > max) {
          lines.push(line);
          line = word;
        } else line = next;
      }
      if (line) lines.push(line);
      if (lines.length > most) lines.splice(most - 1, lines.length, fit(lines.slice(most - 1).join(" "), max));
      return lines;
    };
    const picture = (src: string | undefined, x: number, y: number, size: number, radius: number, label: string) => {
      const img = src ? pictures.get(src) : null;
      c.save();
      c.beginPath();
      c.roundRect(x, y, size, size, radius);
      c.clip();
      if (img) {
        // Filled like object-fit: cover.
        const k = Math.max(size / img.naturalWidth, size / img.naturalHeight);
        const w = img.naturalWidth * k;
        const h = img.naturalHeight * k;
        c.drawImage(img, x + (size - w) / 2, y + (size - h) / 2, w, h);
      } else {
        c.fillStyle = paint(x, size, (h) => mix(h, BG, 0.45));
        c.fillRect(x, y, size, size);
        c.fillStyle = INK;
        c.font = font(size * 0.42, 800);
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText((label.trim()[0] ?? "").toUpperCase(), x + size / 2, y + size / 2);
      }
      c.restore();
      c.textBaseline = "alphabetic";
    };
    const over = (text: string, y: number) => {
      c.font = font(40, 700);
      c.textAlign = "center";
      const line = fit(text.toUpperCase(), 960);
      const w = c.measureText(line).width;
      c.fillStyle = paint(W / 2 - w / 2, w, accentOnDark);
      c.fillText(line, W / 2, y);
    };

    /** One card's content, drawn around the middle of the picture. */
    const content = (s: RewindSlide) => {
      c.textAlign = "center";
      if (s.kind === "big") {
        c.font = font(s.huge ? 300 : 124, 800);
        const value = wrap(s.value, 960, 2);
        const valueLine = s.huge ? 300 : 136;
        c.font = font(52, 400);
        const under = s.under.flatMap((u) => wrap(u, 900, 3));
        const height = 40 + 70 + value.length * valueLine + (under.length ? 40 + under.length * 68 : 0);
        let y = (H - height) / 2 + 40;
        over(s.over, y);
        y += 70;
        c.fillStyle = INK;
        c.font = font(s.huge ? 300 : 124, 800);
        for (const line of value) {
          y += valueLine * 0.82;
          c.fillText(line, W / 2, y);
          y += valueLine * 0.18;
        }
        y += 40;
        c.fillStyle = INK2;
        c.font = font(52, 400);
        for (const line of under) {
          y += 60;
          c.fillText(line, W / 2, y);
          y += 8;
        }
      } else if (s.kind === "artist") {
        const size = 600;
        c.font = font(104, 800);
        const name = wrap(s.name, 960, 2);
        const height = 40 + 60 + size + 70 + name.length * 112 + 30 + 56;
        let y = (H - height) / 2 + 40;
        over(s.over, y);
        y += 60;
        picture(s.art, (W - size) / 2, y, size, size / 2, s.name);
        y += size + 70;
        c.fillStyle = INK;
        c.font = font(104, 800);
        for (const line of name) {
          y += 92;
          c.fillText(line, W / 2, y);
          y += 20;
        }
        y += 50;
        c.fillStyle = INK2;
        c.font = font(50, 400);
        c.fillText(fit(s.sub, 960), W / 2, y);
      } else {
        const rows = s.rows.slice(0, 5);
        const rowH = 150;
        const gap = 34;
        const height = 40 + 80 + rows.length * rowH + (rows.length - 1) * gap;
        let y = (H - height) / 2 + 40;
        over(s.over, y);
        y += 80;
        const withArt = rows.some((r) => r.art !== undefined);
        rows.forEach((r, i) => {
          const top = y + i * (rowH + gap);
          c.textAlign = "right";
          c.fillStyle = INK3;
          c.font = font(64, 800);
          c.fillText(String(i + 1), 150, top + rowH / 2 + 22);
          const x = withArt ? 370 : 200;
          if (withArt) picture(r.art, 186, top, rowH, s.round ? rowH / 2 : 26, r.title);
          c.textAlign = "left";
          c.fillStyle = INK;
          c.font = font(54, 700);
          const max = W - x - 70;
          if (r.sub) {
            c.fillText(fit(r.title, max), x, top + 66);
            c.fillStyle = INK2;
            c.font = font(44, 400);
            c.fillText(fit(r.sub, max), x, top + 124);
          } else c.fillText(fit(r.title, max), x, top + rowH / 2 + 20);
        });
      }
    };

    const lengths = slides.map(slideMs);
    const total = lengths.reduce((a, b) => a + b, 0);
    // The accent at the top fading into the background (the rainbow: across, under a fade down).
    const background = c.createLinearGradient(0, 0, 0, H * 0.62);
    background.addColorStop(0, solid ? mix(solid, BG, 0.4) : "rgba(11,12,15,0)");
    background.addColorStop(1, BG);
    const under = paint(0, W, (h) => mix(h, BG, 0.4));

    const draw = (t: number) => {
      // Which card, and how far into it.
      let i = 0;
      let start = 0;
      while (i < slides.length - 1 && t >= start + lengths[i]!) start += lengths[i++]!;
      const into = Math.min(1, (t - start) / lengths[i]!);

      c.fillStyle = solid ? BG : under;
      c.fillRect(0, 0, W, H);
      c.fillStyle = background;
      c.fillRect(0, 0, W, H);

      // The bars at the top, as in the app.
      const gap = 12;
      const barW = (W - 96 - gap * (slides.length - 1)) / slides.length;
      slides.forEach((_, n) => {
        const x = 48 + n * (barW + gap);
        c.fillStyle = "rgba(255,255,255,0.22)";
        c.beginPath();
        c.roundRect(x, 64, barW, 10, 5);
        c.fill();
        const filled = n < i ? 1 : n === i ? into : 0;
        if (filled > 0) {
          c.fillStyle = INK;
          c.beginPath();
          c.roundRect(x, 64, Math.max(10, barW * filled), 10, 5);
          c.fill();
        }
      });
      c.textAlign = "left";
      c.fillStyle = paint(50, 32);
      c.beginPath();
      c.arc(66, 152, 16, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = INK;
      c.font = font(44, 700);
      c.fillText(opts.title, 100, 168);

      // The card comes in from a little lower, fading in.
      const enter = ease((t - start) / 450);
      c.save();
      c.globalAlpha = enter;
      c.translate(0, (1 - enter) * 60);
      content(slides[i]!);
      c.restore();

      c.textAlign = "center";
      c.fillStyle = INK3;
      c.font = font(44, 800);
      c.fillText(opts.brand, W / 2, H - 90);
    };

    const stream = canvas.captureStream(FPS);
    const recorder = new MediaRecorder(stream, { mimeType: type[0], videoBitsPerSecond: 6_000_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    const stopped = new Promise<void>((done, fail) => {
      recorder.onstop = () => done();
      recorder.onerror = () => fail(new Error("recorder"));
    });
    draw(0);
    recorder.start(1000);
    const t0 = performance.now();
    await new Promise<void>((done) => {
      const tick = () => {
        const t = performance.now() - t0;
        draw(Math.min(t, total - 1));
        opts.progress?.(Math.min(1, t / total));
        // A moment on the last frame, so the video doesn't end on its very first one.
        if (t >= total + 250) return done();
        setTimeout(tick, 1000 / FPS);
      };
      tick();
    });
    recorder.stop();
    await stopped;
    stream.getTracks().forEach((track) => track.stop());
    if (!chunks.length) return null;
    return { blob: new Blob(chunks, { type: type[0].split(";")[0] }), ext: type[1] };
  } finally {
    canvas.remove();
  }
}
