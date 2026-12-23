import { createContext, useContext, useEffect, useState, type Dispatch, type ReactElement, type ReactNode, type SetStateAction } from "react";

/** Niewysłana odpowiedź jednego zadania, trzymana tylko w pamięci ekranu nauki. */
export interface AnswerDraftSlot {
  readonly taskId: string | null;
  value?: unknown;
  /** Dziecko coś już wpisało albo ułożyło. */
  filled?: boolean;
}

const AnswerDraftContext = createContext<AnswerDraftSlot | null>(null);

/** Miejsce na szkic żyje w `LearnScreen`, nad kartą braku sieci i kartą błędu, które odmontowują zadanie. */
export function AnswerDraftProvider({ slot, children }: { slot: AnswerDraftSlot; children: ReactNode }): ReactElement {
  return <AnswerDraftContext.Provider value={slot}>{children}</AnswerDraftContext.Provider>;
}

/**
 * Jak `useState`, ale po ponownym zamontowaniu widoku tego samego zadania stan
 * wraca. Jedno wywołanie na widok: slot ma jedną wartość, a jej typ (i to, czy
 * jest w niej odpowiedź: `filled`) zna widok.
 */
export function useAnswerDraft<T>(initial: T | (() => T), filled: (value: T) => boolean): [T, Dispatch<SetStateAction<T>>] {
  const slot = useContext(AnswerDraftContext);
  const [value, setValue] = useState<T>(slot?.value === undefined ? initial : slot.value as T);
  useEffect(() => {
    if (slot) Object.assign(slot, { value, filled: filled(value) });
  }, [slot, value]);
  return [value, setValue];
}
