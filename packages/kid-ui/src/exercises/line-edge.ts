/** Pionowy zakres wiersza tekstu (albo nagłówka sesji) w px ekranu. */
export interface LineSpan {
  top: number;
  bottom: number;
}

/** Zapas kroju nad i pod literami: przycięcie do tylu px nie ucina jeszcze liter. */
const TOLERANCE = 3;

/**
 * O ile px trzeba jeszcze przewinąć, żeby krawędź `edge` nie przecinała żadnego wiersza: przecięty
 * wiersz wychodzi cały. `null`, gdy nad `limit` (górą panelu) nie zostałby wtedy żaden cały wiersz ani pole dziecka (`fields`).
 */
export function lineSnap(lines: readonly LineSpan[], edge: number, limit: number, fields: readonly LineSpan[] = []): number | null {
  let clean = edge;
  for (;;) {
    const cut = lines.filter((line) => line.top < clean - TOLERANCE && line.bottom > clean + TOLERANCE);
    if (cut.length === 0) break;
    clean = Math.max(...cut.map((line) => line.bottom));
  }
  if (clean === edge) return 0;
  return [...lines, ...fields].some((line) => line.top >= clean - TOLERANCE && line.top < limit) ? clean - edge : null;
}

/** Pola odpowiedzi: ich tekst nie jest wierszem w DOM. */
export function fieldSpans(root: Element): LineSpan[] {
  return [...root.querySelectorAll("input, textarea")].map((element) => element.getBoundingClientRect());
}

/** Widoczne wiersze tekstu i nagłówek sesji, bez wnętrza `except` (panel wyniku). */
export function lineSpans(root: Element, except: Element | null = null): LineSpan[] {
  const spans: LineSpan[] = [...root.querySelectorAll(".kid-header")].map((element) => element.getBoundingClientRect());
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.textContent?.trim() || except?.contains(node) || node.parentElement?.closest(".kid-visually-hidden")) continue;
    range.selectNodeContents(node);
    spans.push(...range.getClientRects());
  }
  return spans;
}
