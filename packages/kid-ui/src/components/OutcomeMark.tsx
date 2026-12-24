import type { ReactElement } from "react";
import { m, useReducedMotion } from "motion/react";
import { messages } from "@learning/contracts";
import type { OptionOutcome } from "../exercises/option-outcome";
import { kidFadeAnimate, kidFadeInitial, kidFadeTransition } from "../motion/kid-motion";
import { KidIcon } from "./KidIcon";

/** Dopowiedzenie wyniku do nazwy dostępnej elementu (znak ✓/✕ jest dekoracyjny). */
export function outcomeLabel(outcome: OptionOutcome | undefined): string {
  return outcome === "correct" ? messages.kid.lessonItemCorrect : outcome === "wrong" ? messages.kid.lessonItemWrong : "";
}

/** Klasa klocka lekcji z wynikiem; pusta przed wynikiem. */
export function outcomeClass(outcome: OptionOutcome | undefined): string {
  return outcome === "correct" || outcome === "wrong" ? ` kid-lesson-block--${outcome}` : "";
}

/** ✓/✕ w rogu klocka: poza układem, więc wynik nie przesuwa odpowiedzi dziecka. */
export function OutcomeMark({ outcome }: { outcome: OptionOutcome | undefined }): ReactElement | null {
  const reduceMotion = useReducedMotion();
  if (outcome !== "correct" && outcome !== "wrong") return null;
  return (
    <m.span className={`kid-outcome-mark kid-outcome-mark--${outcome}`} data-testid={`kid-item-${outcome}`} aria-hidden="true"
      initial={reduceMotion ? false : kidFadeInitial} animate={kidFadeAnimate} transition={kidFadeTransition}>
      <KidIcon name={outcome === "correct" ? "check" : "close"} />
    </m.span>
  );
}
