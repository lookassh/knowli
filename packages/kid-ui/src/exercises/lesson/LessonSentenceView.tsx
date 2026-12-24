import { useEffect, useRef } from "react";
import { MAX_TEXT_ATTEMPT_LENGTH, messages } from "@learning/contracts";
import { ListenButton } from "../../components/ListenButton";
import { ActionButton } from "../../components/ActionButton";
import { AnswerField, AnswerTextArea } from "../../components/AnswerField";
import { format } from "../../format";
import { ExerciseFrame } from "../ExerciseFrame";
import { MicDeniedNotice, SpeechRecordButton } from "../SpeechRecordButton";
import { useRetryReset } from "../useRetryReset";
import { useDictationField } from "./useDictation";
import type { ExerciseProps } from "../types";
import { longText } from "../text-fit";

/** Tekst bez różnic w samych odstępach. */
const words = (text: string) => text.trim().replace(/\s+/g, " ");

/**
 * Pole zdania dla `lesson_error_fix` / `lesson_transform` / `lesson_open_answer`
 * oraz wyniku `lesson_calculation`:
 * polecenie (z ramki), zdanie wyjściowe i pole tekstowe bez autokorekty.
 * „Sprawdź” wysyła odpowiedź `text`. `lesson_open_answer` nie ma deterministycznej
 * oceny do czasu zadania 15 — serwer odpowie wtedy `not_assessed`, a widok
 * feedbacku pokaże komunikat techniczny bez sugerowania błędu. Gdy przedmiot ma
 * TTS odpowiedzi, pojawia się „Posłuchaj” — odsłuch zdania wzorcowego jest
 * dozwolonym wsparciem (wym. 4.6; serwer pieczętuje ekspozycję przed bajtami).
 *
 * Zdania mają pole wieloliniowe (Enter sprawdza, Shift+Enter łamie wiersz),
 * rachunek zwykłe. Poprawianie zdania zaczyna się od zdania z błędem w polu,
 * a „Sprawdź” czeka na zmianę.
 *
 * Odpowiedź otwarta z `speechInput` (Etap 3 szkoły) dostaje też mikrofon
 * dyktowania: rozpoznany tekst trafia do pola, dziecko może go
 * poprawić, a „Sprawdź” ocenia dopiero zatwierdzony tekst.
 *
 * Poprawka (`correction`): tekst dziecka zostaje w polu, podpowiedź nad nim,
 * a „Sprawdź” czeka na zmianę, żeby ten sam tekst nie zużył jedynej poprawki.
 * Zamiast „Nie pamiętam” stoi „Pokaż odpowiedź”.
 */
export function LessonSentenceView({ task, busy, dock, handlers, mockTest, micAvailable, recordingPhase, microphoneReady, inputLevel, recordingNotice, dictation, keepDraftOnRetry, correction = null }: ExerciseProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const multiline = task.prompt.kind !== "lesson_calculation";
  // Dyktowanie: mikrofon i sposób wprowadzenia w odpowiedzi; nie decyduje o polu.
  const speech = task.prompt.kind === "lesson_open_answer" && task.prompt.speechInput !== undefined;
  const focusField = () => {
    const field = multiline ? areaRef.current : inputRef.current;
    field?.focus({ preventScroll: true });
    // Wypełnione pole: dziecko pisze na końcu tekstu, nie przed nim.
    field?.setSelectionRange(field.value.length, field.value.length);
  };
  const initialText = task.prompt.kind === "lesson_error_fix" ? task.prompt.statement : "";
  const dictationField = useDictationField(dictation, initialText, focusField, task.pendingAnswer ?? correction);
  const { text } = dictationField;

  useEffect(() => {
    // fokus tylko przy nowym zadaniu
    focusField();
  }, [task.taskId]);
  useRetryReset(dock, dictationField.reset, focusField, keepDraftOnRetry);

  if (
    task.prompt.kind !== "lesson_error_fix" &&
    task.prompt.kind !== "lesson_transform" &&
    task.prompt.kind !== "lesson_open_answer" &&
    task.prompt.kind !== "lesson_calculation"
  ) {
    return null;
  }
  // Rachunek: polskie polecenie i wynik z jednostką wpisany dosłownie (przecinek,
  // spacje tysięcy); poprawność liczy wyłącznie serwer.
  const calculation = task.prompt.kind === "lesson_calculation";
  const source = task.prompt.kind === "lesson_open_answer" || task.prompt.kind === "lesson_calculation"
    ? task.prompt.prompt
    : task.prompt.statement;
  const hasAudio = task.prompt.kind !== "lesson_calculation" && task.prompt.audioAssetId !== undefined;
  // Język pytania: rachunek zawsze po polsku; odpowiedź otwarta podaje go, gdy jest
  // jednoznaczny (szkoła) — wtedy dziecko odpowiada w tym samym języku.
  const knownLocale = calculation ? "pl-PL" : task.prompt.kind === "lesson_open_answer" ? task.prompt.promptLocale : undefined;
  const sourceLang = knownLocale ?? "en-GB";
  // Pole odpowiedzi: język odpowiedzi z serwera (np. polskie źródło, angielska odpowiedź);
  // bez niego dziedziczy język pytania, jak dotąd.
  const fieldLocale = (task.prompt.kind === "lesson_open_answer" ? task.prompt.answerLocale : undefined) ?? knownLocale;
  const showMic = speech && micAvailable && !mockTest;
  const disabled = busy || (showMic && recordingPhase !== "idle");
  const correcting = correction !== null && dock === undefined;
  const canSubmit = !disabled && text.trim() !== "" && words(text) !== words(initialText) && !(correcting && text.trim() === correction.answer.trim());
  const formId = `kid-lesson-sentence-${task.taskId}`;
  const hintId = `${formId}-hint`;
  const changeText = (value: string) => {
    dictationField.changeText(value);
    handlers.onEdit();
  };
  const fieldProps = {
    "data-testid": "kid-lesson-input",
    value: text,
    ...(fieldLocale ? { lang: fieldLocale } : {}),
    // Same cap as the server contract, so a long answer is never rejected after typing.
    maxLength: MAX_TEXT_ATTEMPT_LENGTH,
    autoComplete: "off",
    autoCorrect: "off",
    autoCapitalize: "off",
    spellCheck: false,
    disabled,
    ...(correcting ? { "aria-describedby": hintId } : {}),
  } as const;

  return (
    <ExerciseFrame
      actionLayout="inline"
      dock={dock}
      task={task}
      content={(
        <>
          <p className="kid-lesson-source" {...longText(source)} data-testid="kid-lesson-source" lang={sourceLang}>{source}</p>
          {correcting && <p id={hintId} className="kid-lesson-feedback__hint" data-testid="kid-correction-hint">{format(messages.kid.lessonCorrectionHint, { hint: correction.hint })}</p>}
          <form
            id={formId}
            className="kid-written"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSubmit) return;
              if (speech) handlers.onSubmitText(text, dictationField.inputMethod); else handlers.onSubmitText(text);
            }}
          >
            {multiline ? (
              <AnswerTextArea
                ref={areaRef}
                {...fieldProps}
                onChange={(event) => changeText(event.target.value)}
                submitOnEnter
                placeholder={messages.kid.lessonAnswerPlaceholder}
                aria-label={messages.kid.lessonAnswerInput}
              />
            ) : (
              <AnswerField
                ref={inputRef}
                variant="sentence"
                {...fieldProps}
                onChange={(event) => changeText(event.target.value)}
                placeholder={messages.kid.lessonCalculationPlaceholder}
                aria-label={messages.kid.lessonCalculationInput}
              />
            )}
          </form>
          {showMic && (
            <SpeechRecordButton
              phase={recordingPhase}
              ready={microphoneReady}
              disabled={busy}
              level={inputLevel}
              notice={recordingNotice}
              // długa odpowiedź: dotknij — mów — dotknij, niezależnie od ustawienia profilu
              mode="toggle"
              dictation
              dictateAgain={correcting && text.trim() !== ""}
              onPrepare={handlers.onPrepareRecording}
              onStart={handlers.onRecord}
              onStop={handlers.onStopRecording}
              onCancel={handlers.onCancelRecording}
            />
          )}
          <MicDeniedNotice notice={micAvailable ? null : recordingNotice} />
          {hasAudio && (
            <ListenButton
              data-testid="kid-lesson-listen"
              disabled={disabled}
              onClick={handlers.onPlay}
              aria-label={messages.kid.listen}
            />
          )}
        </>
      )}
      actions={(
        <ActionButton
          form={formId}
          type="submit"
          className="kid-primary"
          data-testid="kid-lesson-check"
          disabled={!canSubmit}
        >
          {messages.kid.lessonCheck}
        </ActionButton>
      )}
      secondaryActions={<div className="kid-secondary-actions">
        <ActionButton priority="secondary" size="sm" fullWidth={false} type="button" data-testid="kid-not-remember" disabled={disabled} onClick={handlers.onNotRemember}>
          {correcting ? messages.kid.lessonShowAnswer : calculation ? messages.kid.lessonCalculationDontKnow : messages.kid.notRemember}
        </ActionButton>
      </div>}
    />
  );
}
