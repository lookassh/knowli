import { useEffect, useRef } from "react";
import { messages } from "@learning/contracts";
import { MicDeniedNotice, SpeechRecordButton } from "./SpeechRecordButton";
import { ExerciseFrame } from "./ExerciseFrame";
import { useAnswerDraft } from "./answer-draft";
import { useRetryReset } from "./useRetryReset";
import type { ExerciseProps } from "./types";
import { wordLocale } from "./word-locale";
import { AnswerField } from "../components/AnswerField";
import { ActionButton } from "../components/ActionButton";
import { textFit } from "./text-fit";

/**
 * Samodzielne przypomnienie i samodzielna pisownia
 * (SPEC §12.5, §12.8). Pola pisowni wyłączają autokorektę, sprawdzanie
 * pisowni, autouzupełnianie i automatyczną kapitalizację w zakresie dostępnym
 * na urządzeniu. Odpowiedź ustna jest dostępna wyłącznie dla samodzielnego
 * Recall; wsparcie pisowni pozostaje zadaniem tekstowym. Dostępne są też
 * „Nie pamiętam”.
 */
export function WrittenView({ task, busy, recording, recordingPhase, microphoneReady, inputLevel, recordingNotice, recordingMode, tapToRecord, micAvailable, dock, handlers, mockTest }: ExerciseProps) {
  const [text, setText] = useAnswerDraft("", (value) => value.trim() !== "");
  const inputRef = useRef<HTMLInputElement>(null);
  const formId = `kid-written-${task.taskId}`;

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, [task.taskId]);
  useRetryReset(dock, () => setText(""), () => inputRef.current?.focus({ preventScroll: true }));
  if (task.prompt.kind !== "recall" && task.prompt.kind !== "spelling") {
    return null;
  }
  const disabled = busy || recording || recordingPhase !== "idle";
  return (
    <ExerciseFrame
      actionLayout="inline"
      dock={dock}
      task={task}
      content={(
        <>
          <p className="kid-source" style={textFit(task.prompt.prompt)} data-testid="kid-source">{task.prompt.prompt}</p>
          <form
            id={formId}
            className="kid-written"
            onSubmit={(event) => {
              event.preventDefault();
              if (text.trim() !== "" && !disabled) {
                handlers.onSubmitText(text);
              }
            }}
          >
            <AnswerField
              ref={inputRef}
              data-testid="kid-input"
              lang={wordLocale(task.prompt)}
              value={text}
              onChange={(event) => { setText(event.target.value); handlers.onEdit(); }}
              placeholder={messages.kid.typeWord}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              disabled={disabled}
              aria-label={messages.kid.typeWord}
            />
          </form>
          {micAvailable && task.prompt.kind === "recall" && (
            <SpeechRecordButton
              phase={recordingPhase}
              ready={microphoneReady}
              disabled={busy}
              level={inputLevel}
              notice={recordingNotice}
              mode={recordingMode}
              tapToRecord={tapToRecord}
              onPrepare={handlers.onPrepareRecording}
              onStart={handlers.onRecord}
              onHandsFree={handlers.onHandsFreeRecording}
              onStop={handlers.onStopRecording}
              onCancel={handlers.onCancelRecording}
            />
          )}
          <MicDeniedNotice notice={micAvailable ? null : recordingNotice} />
        </>
      )}
      actions={(
        <ActionButton
          form={formId}
          type="submit"
          className="kid-primary"
          data-testid="kid-submit"
          disabled={disabled || text.trim() === ""}
        >
          {mockTest ? messages.kid.mockTestSubmit : messages.kid.check}
        </ActionButton>
      )}
      secondaryActions={<div className="kid-secondary-actions">
        <ActionButton priority="secondary" fullWidth={false} size="sm" type="button" data-testid="kid-not-remember" disabled={disabled} onClick={handlers.onNotRemember}>
          {mockTest ? messages.kid.mockTestNotRemember : messages.kid.notRemember}
        </ActionButton>
      </div>}
    />
  );
}
