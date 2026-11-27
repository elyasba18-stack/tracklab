import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/**
 * Mode Poche OLED (V8.1) : écran noir pur (pixels AMOLED éteints) pendant la course,
 * Wake Lock conservé pour que le GPS continue, et verrouillage tactile contre les
 * appuis accidentels. Déverrouillage : double-tap, ou glisser vers le haut.
 */

const DOUBLE_TAP_MS = 350;
const SWIPE_PX = 120;

export function PocketMode({ chrono, distance, onExit }: { chrono: string; distance: string; onExit: () => void }) {
  const overlay = useRef<HTMLDivElement>(null);
  const lastTap = useRef(0);
  const startY = useRef<number | null>(null);

  useEffect(() => {
    overlay.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onExit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onExit]);

  return createPortal(
    <div
      ref={overlay}
      className="pocket"
      role="dialog"
      aria-modal="true"
      aria-label="Mode Poche OLED : écran verrouillé. Double-taper ou glisser vers le haut pour déverrouiller."
      tabIndex={-1}
      onPointerDown={(e) => {
        startY.current = e.clientY;
      }}
      onPointerUp={(e) => {
        const swipe = startY.current !== null ? startY.current - e.clientY : 0;
        startY.current = null;
        if (swipe >= SWIPE_PX) {
          onExit();
          return;
        }
        const now = Date.now();
        if (now - lastTap.current < DOUBLE_TAP_MS) onExit();
        lastTap.current = now;
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <p className="pocket-value num" aria-hidden="true">
        {chrono}
      </p>
      <p className="pocket-sub num" aria-hidden="true">
        {distance}
      </p>
      <p className="pocket-hint">Double-taper ou glisser vers le haut pour déverrouiller</p>
    </div>,
    document.body,
  );
}
