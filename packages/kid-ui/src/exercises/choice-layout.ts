/** Longest option label (in characters) that still fits a half-width card on a 320px phone without breaking mid-word. */
const SHORT_CHOICE_MAX_CHARS = 10;
const SHORT_CHOICE_COUNT = 4;

/**
 * Four short text options sit in a 2×2 grid on phones in portrait and on tablets;
 * anything else stays in a single column. Spread counts code points, so Polish letters
 * (and any emoji) are one character each.
 */
export function isShortChoiceSet(labels: readonly string[]): boolean {
  return labels.length === SHORT_CHOICE_COUNT
    && labels.every((label) => [...label.trim()].length <= SHORT_CHOICE_MAX_CHARS);
}

/**
 * Druga próba po pokazanym rozwiązaniu: każda odpowiedź zmienia miejsce, więc dziecko szuka jej po treści, nie po pozycji.
 * Odwrócenie zachowuje pary w wierszach siatki; przy nieparzystej liczbie środkowa by nie drgnęła, stąd przesunięcie o jedną.
 */
export function retryOptionOrder<T>(options: readonly T[]): T[] {
  return options.length % 2 === 0 ? [...options].reverse() : [...options.slice(1), ...options.slice(0, 1)];
}
