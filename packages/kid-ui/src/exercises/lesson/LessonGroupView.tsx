import { useRef, useState } from "react";
import { messages } from "@learning/contracts";
import { format } from "../../format";
import { LessonBlockButton } from "../../components/LessonBlockButton";
import { OutcomeMark, outcomeClass, outcomeLabel } from "../../components/OutcomeMark";
import { ExerciseFrame } from "../ExerciseFrame";
import { useAnswerDraft } from "../answer-draft";
import { useRetryReset } from "../useRetryReset";
import type { ExerciseProps } from "../types";
import { AssignmentCheckButton, AssignmentPool } from "./AssignmentPool";
import { groupAssignments, groupComplete, groupPool, groupState, itemsIn, removeFromGroup, tapGroup, tapGroupItem } from "./assignment-state";
import { ignoreHeldEnter, useTileFocus } from "./tile-focus";

/**
 * „Pogrupuj” (`lesson_group`, design szkoły §10.5): na starcie nic nie jest
 * wybrane, a dziecko zaczyna od grupy (zostaje aktywna i zbiera kolejne
 * elementy) albo od elementu (trafia do dotkniętej grupy i nic nie zostaje
 * wybrane). Dotknięcie elementu w grupie oddaje go do puli. Tylko stukanie.
 * „Sprawdź” wysyła przypisania, gdy pula jest pusta.
 */
export function LessonGroupView({ task, busy, dock, handlers, optionOutcomes }: ExerciseProps) {
  const prompt = task.prompt.kind === "lesson_group" ? task.prompt : null;
  const [state, setState] = useAnswerDraft(() => groupState(prompt?.groups ?? [], prompt?.items ?? []), ({ placed }) => placed.size > 0);
  // Ogłoszenie dla czytnika: przy aktywnej grupie podpowiedź się nie zmienia, więc sama nie powie, że element wszedł.
  const [placedText, setPlacedText] = useState("");
  const passFocus = useTileFocus();
  const containerRef = useRef<HTMLDivElement>(null);
  useRetryReset(dock, () => {
    if (prompt) setState(groupState(prompt.groups, prompt.items));
  }, () => containerRef.current?.querySelector("button")?.focus({ preventScroll: true }));
  if (prompt === null) return null;
  const disabled = busy || dock !== undefined;
  const complete = groupComplete(state);
  const pool = groupPool(state);
  const activeGroup = prompt.groups.find((group) => group.id === state.active) ?? null;
  const selectedItem = pool.find((item) => item.id === state.selected) ?? null;
  const hint = disabled || pool.length === 0 ? ""
    : activeGroup ? format(messages.kid.lessonGroupActiveHint, { group: activeGroup.text })
      : selectedItem ? format(messages.kid.lessonGroupItemHint, { item: selectedItem.text })
        : messages.kid.lessonGroupStartHint;

  return (
    <ExerciseFrame
      dock={dock}
      task={task}
      content={(
        <div ref={containerRef} className="kid-lesson-group" data-testid="kid-lesson-group">
          <div className="kid-lesson-group__bins">
            {prompt.groups.map((group) => {
              // Wynik zamyka układanie: ramka wyboru wyglądałaby jak ocena tej grupy.
              const active = dock === undefined && state.active === group.id;
              const members = itemsIn(state, group.id);
              return (
                <section
                  key={group.id}
                  className={`kid-lesson-group__bin${active ? " kid-lesson-group__bin--active" : ""}`}
                  data-testid="kid-lesson-group-bin"
                  aria-label={group.text}
                >
                  <LessonBlockButton
                    type="button"
                    className="kid-lesson-block kid-lesson-group__target"
                    data-testid="kid-lesson-group-target"
                    onKeyDown={ignoreHeldEnter}
                    aria-pressed={active}
                    disabled={disabled}
                    aria-label={selectedItem
                      ? format(messages.kid.lessonGroupAdd, { item: selectedItem.text, group: group.text })
                      : format(messages.kid.lessonGroupChoose, { group: group.text })}
                    onClick={() => {
                      setPlacedText(selectedItem ? format(messages.kid.lessonGroupPlaced, { item: selectedItem.text, group: group.text }) : "");
                      setState((current) => tapGroup(current, group.id));
                      handlers.onEdit();
                    }}
                  >
                    {group.text}
                  </LessonBlockButton>
                  {members.length > 0 && <div className="kid-lesson-group__members" role="list" aria-label={group.text}>
                    {members.map((item) => (
                      <div key={item.id} role="listitem" className="kid-lesson-assign__entry">
                        <LessonBlockButton
                          type="button"
                          className={`kid-lesson-block kid-lesson-block--placed${outcomeClass(optionOutcomes.get(item.id))}`}
                          data-testid="kid-lesson-group-member"
                          lang={prompt.contentLocale}
                          disabled={disabled}
                          aria-label={optionOutcomes.has(item.id) ? `${item.text}${outcomeLabel(optionOutcomes.get(item.id))}` : format(messages.kid.lessonGroupRemove, { item: item.text, group: group.text })}
                          onKeyDown={ignoreHeldEnter}
                          onClick={(event) => {
                            passFocus(event.currentTarget);
                            setPlacedText("");
                            setState((current) => removeFromGroup(current, item.id));
                            handlers.onEdit();
                          }}
                        >
                          {item.text}
                          <OutcomeMark outcome={optionOutcomes.get(item.id)} />
                        </LessonBlockButton>
                      </div>
                    ))}
                  </div>}
                </section>
              );
            })}
          </div>
          <p className="kid-hint kid-lesson-group__hint" data-testid="kid-lesson-group-hint" aria-live="polite">{hint}</p>
          <p className="kid-visually-hidden" data-testid="kid-lesson-group-placed" aria-live="polite">{placedText}</p>
          <AssignmentPool
            items={pool}
            className="kid-lesson-assign__pool"
            testId="kid-lesson-group-pool"
            optionTestId="kid-lesson-group-item"
            label={messages.kid.lessonGroupPool}
            disabled={disabled}
            lang={prompt.contentLocale}
            selectedId={activeGroup ? undefined : state.selected}
            labelOf={(item) => (activeGroup ? format(messages.kid.lessonGroupAdd, { item: item.text, group: activeGroup.text }) : item.text)}
            onPick={(itemId) => {
              const item = pool.find((entry) => entry.id === itemId);
              setPlacedText(activeGroup && item ? format(messages.kid.lessonGroupPlaced, { item: item.text, group: activeGroup.text }) : "");
              setState((current) => tapGroupItem(current, itemId));
              handlers.onEdit();
            }}
          />
        </div>
      )}
      actions={(
        <AssignmentCheckButton disabled={disabled} complete={complete} onCheck={() => handlers.onAnswerAssignment(groupAssignments(state))} />
      )}
    />
  );
}
