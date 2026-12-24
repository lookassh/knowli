import { m, useReducedMotion } from "motion/react";
import { ExerciseFrame } from "../ExerciseFrame";
import { KidIcon } from "../../components/KidIcon";
import { WordChoiceButton } from "../../components/WordChoiceButton";
import { kidFadeAnimate, kidFadeInitial, kidFadeTransition, kidMarkPulse } from "../../motion/kid-motion";
import type { ExerciseProps } from "../types";

/**
 * Wskazanie (`lesson_notice`): zdania złożone z dotykowych słów; dotknięcie
 * słowa wysyła odpowiedź `choice` z id segmentu. Podświetlenie po próbie
 * pochodzi wyłącznie z feedbacku serwera (`optionOutcomes`), nigdy lokalnie —
 * wynik nie zapala się przy braku sieci.
 */
export function LessonNoticeView({ task, busy, optionOutcomes, celebrate = true, dock, handlers }: ExerciseProps) {
  const reduceMotion = useReducedMotion();
  if (task.prompt.kind !== "lesson_notice") return null;
  // Jak w AnswerGrid: pokazane słowo nie pulsuje, a słowa bez znaku bledną tylko przy znanym poprawnym.
  const outcomes = [...optionOutcomes.values()];
  const choseCorrectly = celebrate && !outcomes.includes("wrong");
  const dimUnmarked = outcomes.includes("correct");
  return (
    <ExerciseFrame
      task={task}
      content={(
        <div className="kid-lesson-notice" data-testid="kid-lesson-notice">
          {task.prompt.segments.map((sentence, sentenceIndex) => (
            <p key={sentenceIndex} className="kid-lesson-notice__sentence">
              {sentence.map((segment) => {
                const outcome = optionOutcomes.get(segment.id);
                const pulses = outcome === "correct" && choseCorrectly;
                return (
                  <WordChoiceButton
                    key={segment.id}
                    type="button"
                    data-testid="kid-lesson-notice-word"
                    className={["kid-lesson-notice__word", outcome === undefined ? "" : `kid-option--${outcome}`].filter(Boolean).join(" ")}
                    data-dimmed={(dimUnmarked && outcome === undefined) || undefined}
                    aria-pressed={outcome === "pending"}
                    // Jak w AnswerGrid: wybrane słowo zatrzymuje fokus do wyniku.
                    disabled={busy && outcome !== "pending"}
                    aria-disabled={busy || undefined}
                    onClick={() => { if (!busy) handlers.onAnswerChoice(segment.id); }}
                  >
                    {segment.text}
                    {(outcome === "correct" || outcome === "wrong") && (
                      <m.span
                        className="kid-lesson-notice__outcome"
                        aria-hidden="true"
                        data-outcome={outcome}
                        data-testid="kid-lesson-notice-outcome"
                        data-pulse={pulses || undefined}
                        initial={reduceMotion ? false : kidFadeInitial}
                        animate={pulses ? kidMarkPulse : kidFadeAnimate}
                        transition={kidFadeTransition}
                      >
                        <KidIcon name={outcome === "correct" ? "check" : "close"} />
                      </m.span>
                    )}
                  </WordChoiceButton>
                );
              })}
            </p>
          ))}
        </div>
      )}
      dock={dock}
    />
  );
}
