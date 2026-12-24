import { useRef } from "react";
import { messages } from "@learning/contracts";
import { format } from "../../format";
import { LessonBlockButton } from "../../components/LessonBlockButton";
import { OutcomeMark, outcomeClass, outcomeLabel } from "../../components/OutcomeMark";
import { ExerciseFrame } from "../ExerciseFrame";
import { useAnswerDraft } from "../answer-draft";
import { useRetryReset } from "../useRetryReset";
import type { ExerciseProps } from "../types";
import { AssignmentCheckButton } from "./AssignmentPool";
import { addBlock, blockState, isComplete, placedIds, removeAt } from "./block-order";
import { ignoreHeldEnter, useTileFocus } from "./tile-focus";

/**
 * Układanie klocków (`lesson_order`): dotknięcie klocka w puli dodaje go do
 * zdania, dotknięcie klocka w zdaniu cofa go do puli; „Sprawdź” aktywne po
 * ułożeniu wszystkich klocków i wysyła odpowiedź `sequence` z kolejnością id.
 * Klocki to przyciski — dostępne z klawiatury (focus, Enter/Spacja) — a stan
 * jest czysty (`block-order`), więc widok pozostaje cienki. Kolor nie jest
 * jedynym nośnikiem: pula i zdanie są osobnymi, opisanymi grupami.
 */
export function LessonOrderView({ task, busy, dock, handlers, optionOutcomes }: ExerciseProps) {
  const [state, setState] = useAnswerDraft(() => blockState(task.prompt.kind === "lesson_order" ? task.prompt.items : []), ({ placed }) => placed.length > 0);
  const passFocus = useTileFocus();
  const containerRef = useRef<HTMLDivElement>(null);
  useRetryReset(dock, () => {
    if (task.prompt.kind === "lesson_order") setState(blockState(task.prompt.items));
  }, () => containerRef.current?.querySelector("button")?.focus({ preventScroll: true }));
  if (task.prompt.kind !== "lesson_order") return null;
  const complete = isComplete(state);
  const disabled = busy;
  const contentLocale = task.prompt.contentLocale;

  return (
    <ExerciseFrame
      dock={dock}
      task={task}
      content={(
        <div ref={containerRef} className="kid-lesson-order" data-testid="kid-lesson-order">
          <div
            className="kid-lesson-order__sentence"
            data-testid="kid-lesson-order-sentence"
            role="list"
            aria-label={messages.kid.lessonOrderSentence}
          >
            {state.placed.length === 0 && <span className="kid-hint">{messages.kid.lessonOrderEmpty}</span>}
            {state.placed.map((item, index) => (
              <div key={item.id} role="listitem" className="kid-lesson-assign__entry">
                <LessonBlockButton
                  type="button"
                  className={`kid-lesson-block kid-lesson-block--placed${outcomeClass(optionOutcomes.get(item.id))}`}
                  data-testid="kid-lesson-order-placed"
                  lang={contentLocale}
                  disabled={disabled}
                  aria-label={optionOutcomes.has(item.id) ? `${item.text}${outcomeLabel(optionOutcomes.get(item.id))}` : format(messages.kid.lessonOrderRemoveBlock, { word: item.text })}
                  onKeyDown={ignoreHeldEnter}
                  onClick={(event) => { passFocus(event.currentTarget); setState((current) => removeAt(current, index)); handlers.onEdit(); }}
                >
                  {item.text}
                  <OutcomeMark outcome={optionOutcomes.get(item.id)} />
                </LessonBlockButton>
              </div>
            ))}
          </div>
          <div
            className="kid-lesson-order__pool"
            data-testid="kid-lesson-order-pool"
            role="list"
            aria-label={messages.kid.lessonOrderPool}
          >
            {state.pool.map((item) => (
              <div key={item.id} role="listitem" className="kid-lesson-assign__entry">
                <LessonBlockButton
                  type="button"
                  className="kid-lesson-block"
                  data-testid="kid-lesson-order-block"
                  lang={contentLocale}
                  disabled={disabled}
                  aria-label={format(messages.kid.lessonOrderAddBlock, { word: item.text })}
                  onKeyDown={ignoreHeldEnter}
                  onClick={(event) => { passFocus(event.currentTarget); setState((current) => addBlock(current, item.id)); handlers.onEdit(); }}
                >
                  {item.text}
                </LessonBlockButton>
              </div>
            ))}
          </div>
        </div>
      )}
      actions={(
        <AssignmentCheckButton disabled={disabled} complete={complete} onCheck={() => handlers.onAnswerSequence(placedIds(state))} />
      )}
    />
  );
}
