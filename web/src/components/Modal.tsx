import { XIcon } from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MD, useMediaQuery } from "../hooks/useMediaQuery";
import { useSwipeDown } from "../hooks/useSwipeDown";
import { useT } from "../i18n";
import { cn } from "../lib/format";
import { IconButton } from "./IconButton";

/**
 * Layering (z-index) used across the app:
 * 10 sticky headers · 20 app chrome · 30 floating video · 40 sheet/drawer · 50 modal/menu · 60 toasts
 */
interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Wider on a computer: Settings, whose tabs fit one row then. */
  wide?: boolean;
}

export function Modal({ open, onClose, title, children, wide = false }: Props) {
  const isMd = useMediaQuery(MD);
  const reduce = useReducedMotion();
  const t = useT();
  const sheet = useRef<HTMLDivElement>(null);
  // On a phone the dialog is a sheet from the bottom: pulling it down closes it, like the Now Playing sheet.
  const y = useSwipeDown(sheet, onClose, open && !isMd);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // The on-screen keyboard shrinks the page (Android, iPhone): the dialog then fits above it, scrolling inside, and
  // the field being typed in stays in view once the keyboard is up.
  useEffect(() => {
    if (!open) return;
    const keep = () => {
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        if (sheet.current?.contains(el)) el.scrollIntoView({ block: "nearest" });
      }
    };
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", keep);
    window.addEventListener("resize", keep);
    return () => {
      viewport?.removeEventListener("resize", keep);
      window.removeEventListener("resize", keep);
    };
  }, [open]);

  const from = reduce ? { opacity: 0 } : isMd ? { opacity: 0, scale: 0.96, y: 8 } : { y: "100%" };

  return createPortal(
    <AnimatePresence>
      {open && (
        // Never taller than the screen (with the keyboard up, the room above it): below the status bar on a phone,
        // with a margin on a computer; what doesn't fit scrolls inside, under the title.
        <div className="fixed inset-0 z-50 flex items-end justify-center pt-[max(env(safe-area-inset-top),12px)] md:items-center md:p-4">
          <motion.div
            className="absolute inset-0 bg-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            data-escape-closes
            initial={from}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={from}
            transition={{ type: "spring", stiffness: 420, damping: 38 }}
            className={cn("relative flex max-h-full min-h-0 w-full flex-col", wide ? "md:max-w-xl" : "md:max-w-md")}
          >
            <motion.div
              ref={sheet}
              style={{ y }}
              className="island safe-bottom flex min-h-0 flex-col rounded-b-none md:rounded-[20px]"
            >
              <div className="island-core flex min-h-0 flex-col p-4 md:p-5">
                {!isMd && <div aria-hidden="true" className="mx-auto -mt-1.5 mb-2.5 h-1 w-9 shrink-0 rounded-full bg-surface-4" />}
                <div className="mb-3 flex shrink-0 items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
                  <IconButton label={t.common.close} size="sm" onClick={onClose}>
                    <XIcon size={18} />
                  </IconButton>
                </div>
                {/* Room for the fields' focus rings, which a scrolling box would cut. */}
                <div className="scroll-area -m-1 min-h-0 overflow-x-hidden overflow-y-auto p-1">{children}</div>
              </div>
            </motion.div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
