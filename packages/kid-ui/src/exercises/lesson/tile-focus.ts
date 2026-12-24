import { useLayoutEffect, useRef, type KeyboardEvent } from "react";

/**
 * Kafelek znika z listy razem z fokusem klawiatury. Zwrócona funkcja, wołana tuż przed
 * zmianą stanu, przenosi fokus na sąsiedni kafelek. Gdy lista się opróżniła albo sąsiad
 * jest już wyłączony, po renderze fokus dostaje „Sprawdź”, a bez niego pierwszy kafelek puli.
 */
export function useTileFocus(): (tile: HTMLElement) => void {
  const leftFrame = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const frame = leftFrame.current;
    leftFrame.current = null;
    if (!frame || !(document.activeElement === document.body || document.activeElement?.matches(":disabled"))) return;
    // Pula jest zawsze ostatnią listą zadania.
    const pool = [...frame.querySelectorAll("[role='list']")].at(-1);
    (frame.querySelector<HTMLElement>("[data-testid='kid-lesson-check']:enabled") ?? pool?.querySelector("button"))?.focus({ preventScroll: true });
  });
  return (tile) => {
    if (document.activeElement !== tile) return;
    leftFrame.current = tile.closest("[data-testid='kid-exercise']");
    const entry = tile.closest("[role='listitem']");
    (entry?.nextElementSibling ?? entry?.previousElementSibling)?.querySelector("button")?.focus({ preventScroll: true });
  };
}

/** Przytrzymany Enter: skoro fokus idzie dalej, kolejne kliknięcia przełożyłyby następne kafelki i wysłały odpowiedź. */
export function ignoreHeldEnter(event: KeyboardEvent): void {
  if (event.repeat && event.key === "Enter") event.preventDefault();
}
