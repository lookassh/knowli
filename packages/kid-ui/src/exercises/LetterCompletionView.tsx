import { useEffect, useRef } from "react";
import { messages } from "@learning/contracts";
import { format } from "../format";
import { ActionButton } from "../components/ActionButton";
import { LetterField } from "../components/LetterField";
import { m } from "motion/react";
import { kidEntranceAnimate, kidEntranceInitial, kidSpringGentle, kidStaggerDelay } from "../motion/kid-motion";
import { ExerciseFrame } from "./ExerciseFrame";
import { useAnswerDraft } from "./answer-draft";
import { useRetryReset } from "./useRetryReset";
import type { ExerciseProps } from "./types";
import { wordLocale } from "./word-locale";
import { textFit } from "./text-fit";

/** Luki są jedynymi polami edycji; pełną odpowiedź ocenia istniejące Kid API. */
export function LetterCompletionView({ task, busy, recording, handlers, dock }: ExerciseProps) {
  const [letters, setLetters] = useAnswerDraft<Record<number, string>>({}, (typed) => Object.values(typed).some((letter) => letter !== ""));
  const inputRefs = useRef<Record<number, HTMLInputElement | null>>({});

  const fragment = task.prompt.kind === "letter_completion" ? task.prompt.fragment : "";
  const characters = Array.from(fragment);
  // Słowa to ciągi znaków bez spacji; każda spacja jest osobnym elementem między nimi. Indeksy zostają pozycjami w `characters`.
  const parts: Array<{ space: false; indices: number[] } | { space: true; index: number }> = [];
  characters.forEach((character, index) => {
    const last = parts[parts.length - 1];
    if (character === " ") parts.push({ space: true, index });
    else if (last && !last.space) last.indices.push(index);
    else parts.push({ space: false, indices: [index] });
  });
  const gapPositions = characters.flatMap((character, index) => character === "_" ? [index] : []);
  const complete = gapPositions.length > 0 && gapPositions.every((position) => Boolean(letters[position]));
  const disabled = busy || recording;
  const formId = `kid-letters-${task.taskId}`;

  const focusFirstGap = () => {
    const firstEmpty = gapPositions.find((pos) => !letters[pos]) ?? gapPositions[0];
    if (firstEmpty !== undefined) {
      inputRefs.current[firstEmpty]?.focus({ preventScroll: true });
    }
  };
  useEffect(() => {
    if (task.prompt.kind !== "letter_completion") return;
    focusFirstGap();
  }, [task.taskId, task.prompt.kind]);
  // Wpis celowo zostaje na kolejną próbę tego zadania; wraca tylko fokus.
  useRetryReset(dock, () => {}, focusFirstGap);

  if (task.prompt.kind !== "letter_completion") return null;

  const renderCharacter = (character: string, index: number) => character === "_" ? (
    <LetterField
      key={index}
      ref={(input) => { inputRefs.current[index] = input; }}
      className="kid-letter-input"
      data-testid="kid-letter-input"
      aria-label={format(messages.kid.missingLetterPosition, { n: index + 1 })}
      value={letters[index] ?? ""}
      onChange={(event) => {
        // Druga litera w zajętej luce zastępuje pierwszą, po której stronie by nie stanęła.
        const typed = Array.from(event.target.value.normalize("NFC"));
        if (typed.length > 1 && typed.includes(letters[index] ?? "")) typed.splice(typed.indexOf(letters[index]!), 1);
        const value = typed[0] ?? "";
        setLetters({ ...letters, [index]: value });
        handlers.onEdit();
        if (value !== "") {
          const nextPosition = gapPositions.find((position) => position > index);
          if (nextPosition !== undefined) inputRefs.current[nextPosition]?.focus({ preventScroll: true });
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Backspace") {
          if (!letters[index] || letters[index] === "") {
            const prevPosition = [...gapPositions].reverse().find((position) => position < index);
            if (prevPosition !== undefined) {
              event.preventDefault();
              const prevInput = inputRefs.current[prevPosition];
              prevInput?.focus({ preventScroll: true });
              prevInput?.select();
            }
          }
        } else if (event.key === "ArrowLeft") {
          const prevPosition = [...gapPositions].reverse().find((position) => position < index);
          if (prevPosition !== undefined) {
            event.preventDefault();
            inputRefs.current[prevPosition]?.focus({ preventScroll: true });
          }
        } else if (event.key === "ArrowRight") {
          const nextPosition = gapPositions.find((position) => position > index);
          if (nextPosition !== undefined) {
            event.preventDefault();
            inputRefs.current[nextPosition]?.focus({ preventScroll: true });
          }
        }
      }}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      disabled={disabled}
    />
  ) : (
    <m.span key={index} className="kid-letter-fixed" lang={wordLocale(task.prompt)} initial={kidEntranceInitial} animate={kidEntranceAnimate} transition={{ ...kidSpringGentle, delay: kidStaggerDelay(index) }} style={{ display: "inline-block" }}>{character}</m.span>
  );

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
              if (complete && !disabled) {
                handlers.onSubmitText(characters.map((character, index) => character === "_" ? letters[index] : character).join(""));
              }
            }}
          >
            <div className="kid-letter-fragment" data-testid="kid-fragment" role="group" aria-label={messages.kid.fillLetters}>
              {parts.map((part) => part.space ? renderCharacter(" ", part.index) : (
                <div key={part.indices[0]} className="kid-letter-word">
                  {part.indices.map((index) => renderCharacter(characters[index]!, index))}
                </div>
              ))}
            </div>
          </form>
        </>
      )}
      actions={(
        <ActionButton
          form={formId}
          type="submit"
          className="kid-primary"
          data-testid="kid-submit"
          disabled={disabled || !complete}
        >
          {messages.kid.check}
        </ActionButton>
      )}
      secondaryActions={<div className="kid-secondary-actions">
        <ActionButton priority="secondary" fullWidth={false} size="sm" type="button" data-testid="kid-not-remember" disabled={disabled} onClick={handlers.onNotRemember}>
          {messages.kid.notRemember}
        </ActionButton>
      </div>}
    />
  );
}
