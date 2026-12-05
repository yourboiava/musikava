import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useT } from "../i18n";
import { isHex } from "../lib/accent";
import { cn } from "../lib/format";
import { Modal } from "./Modal";

/** A colour as hue (0-360), saturation and brightness (0-1): kept so, the hue survives a grey or black. */
export interface Hsv {
  h: number;
  s: number;
  v: number;
}

export function hsvToRgb({ h, s, v }: Hsv): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [f(5), f(3), f(1)];
}

export function rgbToHsv([r, g, b]: number[]): Hsv {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const d = max - Math.min(R, G, B);
  let h = 0;
  if (d) h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
}

export const hexOf = (rgb: number[]) => `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
export const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

const HUES = "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)";

interface Props {
  open: boolean;
  /** The colour to start from (a hex; anything else starts from red). */
  start: string;
  /** Whether one more can be saved (the saved colours aren't full). */
  canSave: boolean;
  onClose: () => void;
  onPick: (hex: string, save: boolean) => void;
}

/**
 * A colour of one's own: picked on a board (saturation across, brightness down) with sliders for hue, saturation and
 * brightness under it, or typed as its RGB values or hex code. Used, or saved and used.
 */
export function ColorPicker({ open, start, canSave, onClose, onPick }: Props) {
  const t = useT();
  const [hsv, setHsv] = useState<Hsv>(() => rgbToHsv(rgbOf(isHex(start) ? start : "#e11d2a")));
  const rgb = hsvToRgb(hsv);
  const hex = hexOf(rgb);
  // What's typed, kept as typed while it isn't a colour yet ("2" on the way to "255").
  const [typed, setTyped] = useState<{ rgb: string[]; hex: string } | null>(null);
  useEffect(() => {
    if (open) {
      setHsv(rgbToHsv(rgbOf(isHex(start) ? start : "#e11d2a")));
      setTyped(null);
    }
  }, [open, start]);

  const board = useRef<HTMLDivElement>(null);
  const fromBoard = (e: ReactPointerEvent) => {
    const r = board.current!.getBoundingClientRect();
    const s = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const v = 1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    setHsv((c) => ({ ...c, s, v }));
    setTyped(null);
  };

  const typeChannel = (i: number, value: string) => {
    const fields = (typed?.rgb ?? rgb.map(String)).map((v, n) => (n === i ? value.replace(/\D/g, "").slice(0, 3) : v));
    setTyped({ rgb: fields, hex: typed?.hex ?? hex });
    const nums = fields.map(Number);
    if (fields.every((v) => v !== "") && nums.every((v) => v <= 255)) setHsv(rgbToHsv(nums));
  };
  const typeHex = (value: string) => {
    const v = value.trim().toLowerCase();
    setTyped({ rgb: typed?.rgb ?? rgb.map(String), hex: v });
    const full = v.startsWith("#") ? v : `#${v}`;
    if (/^#[0-9a-f]{6}$/.test(full)) setHsv(rgbToHsv(rgbOf(full)));
  };

  const field = "h-9 rounded-[10px] bg-surface-3 px-2 text-center text-sm tabular-nums ring-1 ring-line outline-none focus:ring-2 focus:ring-accent";
  const pure = hexOf(hsvToRgb({ h: hsv.h, s: 1, v: 1 }));
  const sliders = [
    { key: "h", label: t.customize.hue, max: 360, value: hsv.h, track: HUES },
    {
      key: "s",
      label: t.customize.saturation,
      max: 100,
      value: hsv.s * 100,
      track: `linear-gradient(to right, ${hexOf(hsvToRgb({ ...hsv, s: 0 }))}, ${hexOf(hsvToRgb({ ...hsv, s: 1 }))})`,
    },
    {
      key: "v",
      label: t.customize.brightness,
      max: 100,
      value: hsv.v * 100,
      track: `linear-gradient(to right, #000, ${hexOf(hsvToRgb({ ...hsv, v: 1 }))})`,
    },
  ] as const;

  return (
    <Modal open={open} onClose={onClose} title={t.customize.pickerTitle}>
      <div className="flex flex-col gap-4">
        <div
          ref={board}
          role="presentation"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            fromBoard(e);
          }}
          onPointerMove={(e) => e.buttons && fromBoard(e)}
          className="relative h-44 cursor-crosshair touch-none rounded-[14px] ring-1 ring-line"
          style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${pure})` }}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white shadow-[0_0_0_1px_rgb(0_0_0/0.4)]"
            style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hex }}
          />
        </div>

        {sliders.map((sl) => (
          <label key={sl.key} className="flex flex-col gap-1.5 text-xs font-medium text-fg-2">
            {sl.label}
            <input
              type="range"
              min={0}
              max={sl.max}
              value={Math.round(sl.value)}
              onChange={(e) => {
                const n = Number(e.target.value);
                setHsv((c) => ({ ...c, [sl.key]: sl.key === "h" ? n : n / 100 }));
                setTyped(null);
              }}
              className="color-slider h-3 w-full cursor-pointer appearance-none rounded-full"
              style={{ background: sl.track }}
            />
          </label>
        ))}

        <div className="flex flex-wrap items-center gap-2">
          <span aria-hidden="true" className="size-9 shrink-0 rounded-full ring-1 ring-line" style={{ background: hex }} />
          {(["R", "G", "B"] as const).map((letter, i) => (
            <label key={letter} className="flex items-center gap-1.5 text-xs font-semibold text-fg-2">
              {letter}
              <input
                inputMode="numeric"
                value={typed?.rgb[i] ?? String(rgb[i])}
                onChange={(e) => typeChannel(i, e.target.value)}
                onBlur={() => setTyped(null)}
                aria-label={[t.customize.rgbRed, t.customize.rgbGreen, t.customize.rgbBlue][i]}
                className={cn(field, "w-14")}
              />
            </label>
          ))}
          <input
            value={typed?.hex ?? hex}
            onChange={(e) => typeHex(e.target.value)}
            onBlur={() => setTyped(null)}
            aria-label={t.customize.hex}
            spellCheck={false}
            className={cn(field, "w-[5.5rem] font-mono")}
          />
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className="h-10 rounded-full px-4 text-sm font-medium text-fg-2 hover:text-fg">
            {t.customize.cancelColor}
          </button>
          <button
            type="button"
            onClick={() => onPick(hex, false)}
            className="h-10 rounded-full bg-surface-3 px-4 text-sm font-medium ring-1 ring-line hover:bg-surface-4"
          >
            {t.customize.useColor}
          </button>
          <button
            type="button"
            onClick={() => onPick(hex, true)}
            disabled={!canSave}
            className="h-10 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-40"
          >
            {t.customize.saveAndUse}
          </button>
        </div>
      </div>
    </Modal>
  );
}
