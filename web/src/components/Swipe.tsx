import { useRef, useState, type HTMLAttributes, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { TOUCH, useMediaQuery } from "../hooks/useMediaQuery";
import { cn } from "../lib/format";

/** Moving this far sideways first makes it a swipe; up or down first, a scroll. */
const START = 14;
/** Let go past this (a third of the row, at most 140 px) and it happens; before, the row goes back. */
const commitAt = (width: number) => Math.min(140, width * 0.33);
/** Sideways with nothing to do that way: the row follows the finger only a little. */
const STIFF = 0.15;

export interface SwipeAction {
  run: () => void;
  label: string;
  icon: ReactNode;
}

/**
 * A row that a finger swipes sideways (touch screens only: the phone apps, a tablet): to the right, `right` (add to
 * the queue); to the left, `left` (take it out of the playlist), each shown under the row as it moves and done once
 * it's past a third of the row. Up and down still scroll; taps, a long press (the menu) and the mouse are untouched.
 *
 * `as`: the outer element (an `li` in a list), which holds what shows under the row; the rest of the props and
 * `className` go to the row itself, which is what moves.
 */
export function Swipe({
  as: Outer = "div",
  right,
  left,
  className,
  children,
  ...row
}: { as?: "div" | "li"; right?: SwipeAction; left?: SwipeAction; className?: string; children: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  const touch = useMediaQuery(TOUCH);
  const on = touch && (!!right || !!left);
  const [dx, setDx] = useState(0);
  const [settling, setSettling] = useState(false);
  const gesture = useRef<{ id: number; x: number; y: number; moving: boolean; width: number; armed: boolean; dx: number } | null>(null);
  /** When a swipe ended: the click that may follow it isn't a tap on the row. */
  const ended = useRef(0);

  const back = () => {
    setSettling(true);
    setDx(0);
  };

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!on || e.pointerType !== "touch") return;
    setSettling(false);
    gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moving: false, width: e.currentTarget.offsetWidth, armed: false, dx: 0 };
  };

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const mx = e.clientX - g.x;
    const my = e.clientY - g.y;
    if (!g.moving) {
      if (Math.abs(my) > START && Math.abs(my) >= Math.abs(mx)) {
        gesture.current = null; // a scroll
        return;
      }
      if (Math.abs(mx) < START || Math.abs(mx) < Math.abs(my) * 1.4) return;
      g.moving = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    const way = mx > 0 ? right : left;
    const x = way ? mx : Math.sign(mx) * Math.min(24, Math.abs(mx) * STIFF);
    const armed = !!way && Math.abs(x) >= commitAt(g.width);
    if (armed && !g.armed) navigator.vibrate?.(8);
    g.armed = armed;
    g.dx = x;
    setDx(x);
  };

  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (!g.moving) return;
    ended.current = Date.now();
    if (!g.armed) return back();
    if (g.dx > 0) {
      right?.run();
      return back();
    }
    // Out to the left, then gone: the list closes over it.
    setSettling(true);
    setDx(-g.width);
    window.setTimeout(() => {
      left?.run();
      setSettling(false);
      setDx(0);
    }, 180);
  };

  const cancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (gesture.current?.id !== e.pointerId) return;
    const moving = gesture.current.moving;
    gesture.current = null;
    if (moving) back();
  };

  const showing = dx > 0 ? right : dx < 0 ? left : undefined;
  const armed = !!showing && Math.abs(dx) >= commitAt(gesture.current?.width ?? 320);

  return (
    <Outer className="relative" data-row-swipe={on || undefined}>
      {showing && (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-0 flex items-center gap-2 rounded-xl px-5 text-sm font-semibold transition-opacity",
            dx > 0 ? "justify-start bg-accent text-accent-ink" : "justify-end bg-danger text-white",
            armed ? "opacity-100" : "opacity-60",
          )}
        >
          {dx > 0 ? (
            <>
              {showing.icon} {showing.label}
            </>
          ) : (
            <>
              {showing.label} {showing.icon}
            </>
          )}
        </div>
      )}
      <div
        {...row}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onClickCapture={(e) => {
          if (Date.now() - ended.current < 400) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        style={{
          ...row.style,
          transform: dx ? `translateX(${dx}px)` : undefined,
          transition: settling ? "transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)" : undefined,
        }}
        onTransitionEnd={() => setSettling(false)}
        className={cn(className, on && "touch-pan-y", dx !== 0 && "bg-bg md:bg-surface-1")}
      >
        {children}
      </div>
    </Outer>
  );
}
