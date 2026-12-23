import { useEffect, useState } from "react";

/** How long a freshly shown pane ignores taps and clicks. */
export const TAP_GUARD_MS = 500;

/**
 * True for `TAP_GUARD_MS` after mounting and after every change of `key`. The
 * caller marks its pane with `data-tap-guard`, which takes `pointer-events` from
 * the controls inside (styles.css), so the second tap of a double tap does not
 * hit the control that has just replaced the tapped one. Scrolling, keyboard and
 * screen readers are not affected, and a hold on the record button that already
 * started keeps its pointer capture.
 */
export function useTapGuard(key: string): boolean {
  const [openKey, setOpenKey] = useState<string | null>(null);
  useEffect(() => {
    setOpenKey(null);
    // An ignored tap lands behind the control, where the browser would drop the focus (and the screen keyboard).
    const keepFocus = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("button, a, input, textarea, select, summary") === null) event.preventDefault();
    };
    document.addEventListener("mousedown", keepFocus, true);
    const timer = setTimeout(() => {
      document.removeEventListener("mousedown", keepFocus, true);
      setOpenKey(key);
    }, TAP_GUARD_MS);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", keepFocus, true);
    };
  }, [key]);
  return openKey !== key;
}
