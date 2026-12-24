import { useEffect, useRef } from "react";
import { ExerciseFrame } from "./ExerciseFrame";
import { MeaningVisualView } from "../visuals/MeaningVisualView";
import { listenRetryActions, ListenStatus } from "./listen-stimulus";
import type { ExerciseProps } from "./types";
import { useChoiceKeyboard } from "./useChoiceKeyboard";
import { AnswerGrid } from "../components/AnswerGrid";
import classes from "./PictureListeningView.module.css";

export function PictureListeningView({ task, busy, mediaUrl, optionOutcomes, celebrate = true, dock, listenStimulus = null, handlers }: ExerciseProps) {
  const prompt = task.prompt.kind === "picture_listening" ? task.prompt : null;
  const options = prompt ? prompt.options : [];
  const playRef = useRef<HTMLButtonElement>(null);
  // Opcje czekają na pierwszy udany odsłuch: bez niego wybór byłby zgadywaniem.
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
    if (task.prompt.kind === "picture_listening") {
      playRef.current?.focus({ preventScroll: true });
    }
  }, [task.taskId, task.prompt.kind]);

  if (task.prompt.kind !== "picture_listening") return null;

  return (
    <ExerciseFrame
      task={task}
      feedbackLayout="flow"
      instructionAudio={{ ref: playRef, disabled: busy, onPlay: handlers.onPlay, playing: listenStimulus?.playing === true, attention: listenStimulus?.state === "blocked" }}
      content={(
        <>
          <div className={classes.answers}>
            <AnswerGrid
              options={options.map((option) => ({
                id: option.id,
                label: option.labelPl,
                content: <span className="kid-picture-choice-visual"><MeaningVisualView visual={option.visual} mediaUrl={mediaUrl} numberDisplay="digit" /></span>,
              }))}
              outcomes={optionOutcomes}
              celebrate={celebrate}
              disabled={optionsLocked}
              onChoose={handlers.onAnswerChoice}
              optionRefs={optionRefs}
              visualOnly
              className="kid-picture-options"
              optionClassName="kid-picture-option"
              labelClassName="kid-picture-choice-label"
            />
          </div>
          <ListenStatus listenStimulus={listenStimulus} />
        </>
      )}
      dock={dock}
      actions={actions}
      actionLayout={next ? "inline" : "stacked"}
      secondaryActions={next && <div className="kid-secondary-actions">{next}</div>}
    />
  );
}
