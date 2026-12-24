import { useEffect, useRef, type RefObject } from "react";
import type { TaskDto } from "@learning/contracts";

/** Wychodzący panel wyniku jest `inert`: przeglądarka zabierze mu fokus dopiero przy następnej klatce. */
const focusIsLost = () => document.activeElement === document.body || document.activeElement?.closest("[inert]") != null;

/**
 * Nowe zadanie oraz karta braku sieci i karta błędu (`interrupted`) odmontowują panel, więc fokus spada na `body`.
 * Wraca do zadania dopiero, gdy pola są aktywne (`busy`); nie zabiera go przyciskowi panelu wyniku ani otwartemu
 * pytaniu o koniec. `taskRef` obejmuje zadanie, a `focusMountedTask` woła świeżo zamontowany panel.
 */
export function useTaskFocus({ task, feedback, interrupted, busy }: {
  task: TaskDto | null;
  /** Pokazany wynik próby albo `null`. */
  feedback: object | null;
  interrupted: boolean;
  busy: boolean;
}): { taskRef: RefObject<HTMLDivElement | null>; focusMountedTask: () => void } {
  const taskRef = useRef<HTMLDivElement>(null);
  const focusLostRef = useRef(false);
  const restoreFocus = () => {
    if (!focusLostRef.current || interrupted || busy) return;
    if (focusIsLost()) {
      const fields = [...taskRef.current?.querySelectorAll<HTMLElement & { value: string }>("input:enabled, textarea:enabled") ?? []];
      // Skracanie: klawiatura zasłoniłaby zaznaczenia, więc fokus dostaje polecenie.
      const field = task?.prompt.kind === "lesson_shorten" ? undefined : fields.find((input) => input.value === "") ?? fields[0];
      (field ?? taskRef.current?.querySelector<HTMLElement>("[data-testid='kid-instruction-text']"))?.focus({ preventScroll: true });
    }
    // Wychodzący panel jest `inert` i fokusu nie przyjmie: spróbuje następny (`focusMountedTask`).
    if (!focusIsLost()) focusLostRef.current = false;
  };
  const focusMountedTask = () => {
    focusLostRef.current = true;
    restoreFocus();
  };

  useEffect(() => {
    if (interrupted) focusLostRef.current = true;
    else restoreFocus();
  }, [interrupted, busy]);

  // „Spróbuj jeszcze raz” zabiera panel wyniku razem z fokusem; pole tekstowe odzyskuje go samo (`useRetryReset`).
  const answeredTaskRef = useRef<string | null>(null);
  useEffect(() => {
    if (feedback === null && answeredTaskRef.current !== null && answeredTaskRef.current === task?.taskId) focusMountedTask();
    answeredTaskRef.current = feedback === null ? null : task?.taskId ?? null;
  }, [feedback, task?.taskId]);

  return { taskRef, focusMountedTask };
}
