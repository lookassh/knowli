import { toLayoutPx } from "../layout/css-zoom";
import { fieldSpans, lineSnap, lineSpans } from "./line-edge";

export interface FeedbackDockRevealState {
  overlay: HTMLElement | null;
  required: boolean;
}

export function shouldRevealFeedbackDock(
  state: FeedbackDockRevealState,
  overlay: HTMLElement,
  required: boolean,
): boolean {
  const shouldReveal = required && (state.overlay !== overlay || !state.required);
  state.overlay = overlay;
  state.required = required;
  return shouldReveal;
}

export function scheduleFeedbackDockReveal(
  overlay: HTMLElement,
  requestFrame: typeof requestAnimationFrame = requestAnimationFrame,
  cancelFrame: typeof cancelAnimationFrame = cancelAnimationFrame,
): () => void {
  let cancelled = false;
  const frame = requestFrame(() => {
    if (cancelled || !overlay.isConnected) return;
    overlay.scrollIntoView({ block: "end" });
    clearCutLine(overlay);
  });
  return () => {
    cancelled = true;
    cancelFrame(frame);
  };
}

/**
 * Bardzo niskie okno przewija całą stronę do panelu, więc górna krawędź okna wypada w dowolnym
 * miejscu pytania. Panel rośnie w dół o resztę przeciętego wiersza i strona dojeżdża do jego
 * końca: wiersz wychodzi cały, a panel nadal stoi przy dolnej krawędzi.
 */
function clearCutLine(overlay: HTMLElement): void {
  const page = overlay.closest<HTMLElement>(".kid-page[data-viewport-very-short='true']");
  if (page === null) return;
  overlay.style.removeProperty(DOCK_TAIL_PROPERTY);
  overlay.scrollIntoView({ block: "end" });
  const edge = page.getBoundingClientRect().top;
  const dock = overlay.getBoundingClientRect();
  const fields = fieldSpans(page);
  // Przecięte pole z odpowiedzią dziecka też wychodzi całe: przy tak długim rozwiązaniu i tak nie ma na nie miejsca.
  const snap = lineSnap(lineSpans(page, overlay), edge, dock.top, fields)
    || (fields.find((field) => field.top < edge && field.bottom > edge)?.bottom ?? edge) - edge;
  if (snap === 0 || dock.height + snap > page.clientHeight) return;
  overlay.style.setProperty(DOCK_TAIL_PROPERTY, `${Math.ceil(toLayoutPx(snap, overlay))}px`);
  overlay.scrollIntoView({ block: "end" });
}

/** Dodatkowa wysokość panelu na przewijanej stronie (ExerciseFeedbackDock.module.css). */
const DOCK_TAIL_PROPERTY = "--kid-dock-tail";
