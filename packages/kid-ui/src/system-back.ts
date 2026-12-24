import { createContext, useContext } from "react";
import { useIsPresent } from "motion/react";
import { useIsomorphicLayoutEffect } from "./layout/isomorphic-layout-effect";

/**
 * Systemowe „Wstecz” (gest telefonu, przycisk przeglądarki) za adapterem hosta: ekran mówi, co ono
 * robi, a historią przeglądarki zajmuje się wyłącznie adapter.
 *
 * - funkcja: ta sama akcja co przycisk na ekranie;
 * - `"hold"`: trwa wczytywanie albo akcja, „Wstecz” nic nie robi;
 * - `null`: nic nad tym ekranem, „Wstecz” zwyczajnie opuszcza aplikację.
 */
export type SystemBack = (() => void) | "hold" | null;

export interface PlatformNavigation {
  /** Obowiązuje do następnego wywołania; wołane przy każdym renderze ekranu. */
  setBack(back: SystemBack): void;
}

/** Brak adaptera (host bez historii, testy widoków): „Wstecz” działa jak w systemie. */
export const NavigationContext = createContext<PlatformNavigation | null>(null);

/** `undefined`: ekran pod spodem zgłasza się sam. Ekran wychodzący z animacją nie zabiera głosu następnemu. */
export function useSystemBack(back: SystemBack | undefined): void {
  const navigation = useContext(NavigationContext);
  const present = useIsPresent();
  // Razem z ekranem, nie po nim: „Wstecz” wciśnięte od razu nie może trafić na poprzednią akcję.
  useIsomorphicLayoutEffect(() => {
    if (present && back !== undefined) navigation?.setBack(back);
  });
}
