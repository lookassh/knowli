import { useEffect, useRef } from "react";
import { messages } from "@learning/contracts";
import { ActionButton } from "../components/ActionButton";
import { AnswerGrid } from "../components/AnswerGrid";
import { isShortChoiceSet } from "./choice-layout";
import { ExerciseFrame } from "./ExerciseFrame";
import { listenRetryActions, ListenStatus } from "./listen-stimulus";
import type { ExerciseProps } from "./types";
import { useChoiceKeyboard } from "./useChoiceKeyboard";

/**
 * Rozpoznawanie ze słuchu (SPEC §12.2): audio jest pytaniem — angielski
 * zapis nie jest widoczny przed odpowiedzią; ponowny odsłuch nie zdradza
 * polskiej odpowiedzi (§13.2). Opcje czekają na pierwszy udany odsłuch.
 */
export function ListeningView({ task, busy, optionOutcomes, celebrate = true, dock, listenStimulus = null, handlers, mockTest }: ExerciseProps) {
  const prompt = task.prompt.kind === "listening" ? task.prompt : null;
  const options = prompt ? prompt.options : [];
  const playRef = useRef<HTMLButtonElement>(null);
  const optionsLocked = busy || listenStimulus?.state !== "open";
  const { actions, next } = listenRetryActions({ busy, listenStimulus, handlers });
  const optionRefs = useChoiceKeyboard({
    options,
    busy: optionsLocked,
    playBusy: busy,
    playRef,
    onChoice: handlers.onAnswerChoice,
    onPlay: handlers.onPlay,
  });

  useEffect(() => {
    if (task.prompt.kind === "listening") {
      playRef.current?.focus({ preventScroll: true });
    }
  }, [task.taskId, task.prompt.kind]);

  if (task.prompt.kind !== "listening") {
    return null;
  }

  return (
    <ExerciseFrame
      task={task}
      feedbackLayout="flow"
      instructionAudio={{ ref: playRef, disabled: busy, onPlay: handlers.onPlay, playing: listenStimulus?.playing === true, attention: listenStimulus?.state === "blocked" }}
      content={(
        <>
          <AnswerGrid
            className="kid-options"
            choiceList
            shortChoiceGrid={isShortChoiceSet(options.map((option) => option.text))}
            options={options.map((option) => ({ id: option.id, label: option.text, content: null }))}
            outcomes={optionOutcomes}
            celebrate={celebrate}
            disabled={optionsLocked}
            optionRefs={optionRefs}
            onChoose={handlers.onAnswerChoice}
          />
          <ListenStatus listenStimulus={listenStimulus} />
        </>
      )}
      dock={dock}
      actions={actions}
      actionLayout={next ? "inline" : "stacked"}
      secondaryActions={(mockTest || next) && <div className="kid-secondary-actions">
        {next}
        {mockTest && <ActionButton priority="secondary" fullWidth={false} size="sm" type="button" data-testid="kid-not-remember" disabled={busy} onClick={handlers.onNotRemember}>{messages.kid.mockTestNotRemember}</ActionButton>}
      </div>}
    />
  );
}
