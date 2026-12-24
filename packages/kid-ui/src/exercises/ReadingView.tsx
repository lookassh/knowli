import { messages } from "@learning/contracts";
import type { ExerciseProps } from "./types";
import { wordLocale } from "./word-locale";
import { ExerciseFrame } from "./ExerciseFrame";
import { useChoiceKeyboard } from "./useChoiceKeyboard";
import { AnswerGrid } from "../components/AnswerGrid";
import { isShortChoiceSet } from "./choice-layout";
import { textFit } from "./text-fit";

/**
 * Rozpoznawanie tekstu i odwrotne (SPEC §12.3–12.4): widoczne słowo/prompt
 * i wybór odpowiedzi; wynik nie awansuje samodzielnego przypominania.
 */
export function ReadingView({ task, busy, optionOutcomes, celebrate = true, dock, handlers }: ExerciseProps) {
  const prompt = task.prompt.kind === "reading" || task.prompt.kind === "reverse_recognition" ? task.prompt : null;
  const options = prompt ? prompt.options : [];
  const optionRefs = useChoiceKeyboard({
    options,
    busy,
    onChoice: handlers.onAnswerChoice,
  });

  if (task.prompt.kind !== "reading" && task.prompt.kind !== "reverse_recognition") {
    return null;
  }
  const reading = task.prompt.kind === "reading";
  const visible = task.prompt.kind === "reading" ? task.prompt.text : task.prompt.prompt;
  const locale = wordLocale(task.prompt);
  return (
    <ExerciseFrame
      task={task}
      feedbackLayout="flow"
      content={<>
        <p className="kid-word" style={textFit(visible)} data-testid="kid-word" lang={reading ? locale : undefined}>{visible}</p>
        <AnswerGrid
          className="kid-options"
          choiceList
          shortChoiceGrid={isShortChoiceSet(options.map((option) => option.text))}
          options={options.map((option) => ({ id: option.id, label: option.text, content: null }))}
          outcomes={optionOutcomes}
          celebrate={celebrate}
          disabled={busy}
          optionRefs={optionRefs}
          {...(reading ? {} : { optionLang: locale })}
          onChoose={handlers.onAnswerChoice}
        />
      </>}
      dock={dock}
    />
  );
}
