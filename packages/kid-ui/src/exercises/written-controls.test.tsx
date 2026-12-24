// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import type { TaskDto } from "@learning/contracts";
import { cleanup, fireEvent, renderKid, screen } from "../test/render-kid";
import { makeExerciseProps } from "../test/exercise-fixtures";
import { ExerciseView } from "./ExerciseView";
import { WRITTEN_PROMPTS } from "./exercise-presentation";

afterEach(cleanup);

function task(kind: "recall" | "spelling" = "recall", taskId = "10000000-0000-4000-8000-000000000005"): TaskDto {
  return {
    taskId,
    sessionId: "10000000-0000-4000-8000-000000000003",
    ordinal: 0,
    exerciseType: kind,
    direction: "source_to_target",
    state: "issued",
    prompt: { kind, prompt: "kot" },
    remainingAssessed: 1,
  };
}

function letterTask(taskId = "10000000-0000-4000-8000-000000000015"): TaskDto {
  return {
    taskId,
    sessionId: "10000000-0000-4000-8000-000000000003",
    ordinal: 0,
    exerciseType: "letter_completion",
    direction: "source_to_target",
    state: "issued",
    prompt: { kind: "letter_completion", prompt: "Uzupełnij słowo", fragment: "c_t" },
    remainingAssessed: 1,
  };
}

const option = { id: "10000000-0000-4000-8000-000000000020", text: "cat" };
const word = { audioAssetId: null, imageAssetId: null, visualType: "none" as const };
const color = { kind: "color" as const, color: "#ff0000" };
const story = { sentences: ["Sam has a red bike."] };
type Prompts = { [Kind in TaskDto["prompt"]["kind"]]: Extract<TaskDto["prompt"], { kind: Kind }> };
/** Nowy typ zadania bez wpisu tutaj się nie skompiluje. */
const PROMPTS: Prompts = {
  exposure: { kind: "exposure", source: "kot", target: "cat", example: null, exampleAudioAssetId: null, ...word },
  picture_exposure: { kind: "picture_exposure", visual: color, audioAssetId: null },
  listening: { kind: "listening", audioAssetId: option.id, options: [option] },
  picture_listening: { kind: "picture_listening", audioAssetId: option.id, options: [{ id: option.id, labelPl: "kot", visual: color }] },
  picture_recall: { kind: "picture_recall", visual: color },
  picture_recognition: { kind: "picture_recognition", visual: color, source: "kot", options: [option] },
  reading: { kind: "reading", text: "cat", options: [option] },
  reverse_recognition: { kind: "reverse_recognition", prompt: "kot", options: [option] },
  recall: { kind: "recall", prompt: "kot" },
  spelling: { kind: "spelling", prompt: "kot" },
  letter_completion: { kind: "letter_completion", prompt: "kot", fragment: "c_t" },
  speech: { kind: "speech", text: "cat", ...word },
  picture_speech: { kind: "picture_speech", visual: color, audioAssetId: null },
  lesson_card: { kind: "lesson_card", card: { title: "Tytuł", body: "Treść.", examples: [] } },
  lesson_story: { kind: "lesson_story", story },
  lesson_story_question: { kind: "lesson_story_question", question: "Kto ma rower?", story, options: [option] },
  lesson_notice: { kind: "lesson_notice", instructionPl: "Dotknij.", segments: [[option]] },
  lesson_choice: { kind: "lesson_choice", instructionPl: "Wybierz.", stem: "He ___.", options: [option] },
  lesson_listen_choice: { kind: "lesson_listen_choice", stem: "He ___.", options: [option] },
  lesson_order: { kind: "lesson_order", instructionPl: "Ułóż.", items: [option] },
  lesson_match: { kind: "lesson_match", instructionPl: "Połącz.", left: [option], right: [option] },
  lesson_group: { kind: "lesson_group", instructionPl: "Pogrupuj.", groups: [option], items: [option] },
  lesson_cloze: { kind: "lesson_cloze", instructionPl: "Uzupełnij.", segments: [{ gapId: option.id }], words: [option] },
  lesson_short_answer: { kind: "lesson_short_answer", question: "Does he?", options: [option] },
  lesson_gap: { kind: "lesson_gap", instructionPl: "Uzupełnij.", stemWithGap: "He ___." },
  lesson_error_fix: { kind: "lesson_error_fix", instructionPl: "Popraw.", statement: "He go." },
  lesson_transform: { kind: "lesson_transform", instructionPl: "Zamień.", statement: "He goes." },
  lesson_open_answer: { kind: "lesson_open_answer", instructionPl: "Odpowiedz.", prompt: "Dlaczego?" },
  lesson_calculation: { kind: "lesson_calculation", instructionPl: "Oblicz.", prompt: "2 + 5" },
  lesson_keywords: { kind: "lesson_keywords", instructionPl: "Wybierz.", prompt: "Co?", options: [option], minSelected: 1, maxSelected: 1 },
  lesson_shorten: { kind: "lesson_shorten", instructionPl: "Skróć.", prompt: "Co?", originalAnswer: "Kot.", answerSegments: [{ text: "Kot.", state: "plain" }] },
};

const FORGETTABLE = new Set<TaskDto["prompt"]["kind"]>(["listening", "picture_recall", "picture_recognition", "recall", "spelling", "letter_completion",
  "lesson_gap", "lesson_error_fix", "lesson_transform", "lesson_open_answer", "lesson_calculation"]);

it.each(Object.values(PROMPTS))("$kind: WRITTEN_PROMPTS says whether the child types an answer", (prompt) => {
  renderKid(<ExerciseView {...makeExerciseProps({ ...task(), exerciseType: prompt.kind as TaskDto["exerciseType"], prompt })} />);
  const frame = screen.getByTestId("kid-exercise");
  expect(frame.querySelector("input, textarea") !== null).toBe(WRITTEN_PROMPTS.has(prompt.kind));
});

it.each(Object.values(PROMPTS))("$kind: „Nie pamiętam” is a text button, „Pomiń” is not", (prompt) => {
  // W kartkówce „Nie pamiętam” ma też słuchanie.
  renderKid(<ExerciseView {...makeExerciseProps({ ...task(), exerciseType: prompt.kind as TaskDto["exerciseType"], prompt }, { mockTest: true })} />);
  const forgot = screen.queryByTestId("kid-not-remember");
  expect(forgot !== null).toBe(FORGETTABLE.has(prompt.kind));
  if (forgot !== null) expect(forgot.getAttribute("data-variant")).toBe("text");
  // „Pomiń” słuchania sprawdza `lesson-views.test.tsx`: widać je dopiero bez nagrania.
  expect(screen.queryByTestId("kid-skip")?.dataset.variant).toBe(prompt.kind === "lesson_shorten" ? "tonal" : undefined);
});

describe("written exercise controls", () => {
  it("offers a clear recall action without skipping or submitting an empty answer", () => {
    const props = makeExerciseProps(task());
    renderKid(<ExerciseView {...props} />);
    expect(screen.queryByTestId("kid-skip")).toBeNull();
    expect(screen.getByTestId("kid-not-remember").textContent).toBe("Nie pamiętam");
    fireEvent.click(screen.getByTestId("kid-not-remember"));
    expect(props.handlers.onNotRemember).toHaveBeenCalledTimes(1);
    expect(props.handlers.onSubmitText).not.toHaveBeenCalled();
  });
  it("submits the exact controlled value with Enter and the external form button", () => {
    const props = makeExerciseProps(task());
    const { rerender } = renderKid(<ExerciseView {...props} />);
    const input = screen.getByTestId("kid-input") as HTMLInputElement;

    fireEvent.change(input, { target: { value: " ca " } });
    fireEvent.submit(input.form!);
    expect(props.handlers.onSubmitText).toHaveBeenCalledExactlyOnceWith(" ca ");
    expect(props.handlers.onEdit).toHaveBeenCalledTimes(1);
    expect(input.tagName).toBe("INPUT");

    rerender(<ExerciseView {...makeExerciseProps(task("recall", "10000000-0000-4000-8000-000000000006"), { handlers: props.handlers })} />);
    const nextInput = screen.getByTestId("kid-input") as HTMLInputElement;
    fireEvent.change(nextInput, { target: { value: " dog " } });
    fireEvent.click(screen.getByTestId("kid-submit"));
    expect(props.handlers.onSubmitText).toHaveBeenLastCalledWith(" dog ");
    expect(screen.getByTestId("kid-submit").tagName).toBe("BUTTON");
  });

  it("rejects empty/space-only values and disables submission while busy", () => {
    const handlers = makeExerciseProps(task()).handlers;
    const { rerender } = renderKid(<ExerciseView {...makeExerciseProps(task(), { handlers })} />);
    const input = screen.getByTestId("kid-input") as HTMLInputElement;
    fireEvent.submit(input.form!);
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.submit(input.form!);
    expect(handlers.onSubmitText).not.toHaveBeenCalled();

    rerender(<ExerciseView {...makeExerciseProps(task(), { handlers, busy: true })} />);
    expect(screen.getByTestId("kid-input").hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("kid-submit").hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("kid-not-remember").hasAttribute("disabled")).toBe(true);

    for (const overrides of [{ recording: true }, { recordingPhase: "preparing" as const }]) {
      rerender(<ExerciseView {...makeExerciseProps(task(), { handlers, ...overrides })} />);
      expect(screen.getByTestId("kid-input").hasAttribute("disabled")).toBe(true);
      expect(screen.getByTestId("kid-submit").hasAttribute("disabled")).toBe(true);
    }
  });

  it("keeps text across same-task rerenders and resets only when taskId changes", () => {
    const handlers = makeExerciseProps(task()).handlers;
    const { rerender } = renderKid(<ExerciseView {...makeExerciseProps(task(), { handlers })} />);
    fireEvent.change(screen.getByTestId("kid-input"), { target: { value: "ca" } });
    rerender(<ExerciseView {...makeExerciseProps(task(), { handlers, busy: true })} />);
    expect((screen.getByTestId("kid-input") as HTMLInputElement).value).toBe("ca");

    rerender(<ExerciseView {...makeExerciseProps(task("recall", "10000000-0000-4000-8000-000000000006"), { handlers })} />);
    expect((screen.getByTestId("kid-input") as HTMLInputElement).value).toBe("");
  });

  it("keeps spelling flags and preserves letter draft, sequence and exact submitted word", () => {
    const handlers = makeExerciseProps(letterTask()).handlers;
    renderKid(<ExerciseView {...makeExerciseProps(letterTask(), { handlers })} />);
    const input = screen.getByTestId("kid-letter-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "a" } });
    expect(input.value).toBe("a");
    expect(input.autocomplete).toBe("off");
    expect(input.getAttribute("autocorrect")).toBe("off");
    expect(input.getAttribute("autocapitalize")).toBe("off");
    expect(input.getAttribute("spellcheck")).toBe("false");
    expect(input.tagName).toBe("INPUT");
    fireEvent.submit(input.form!);
    expect(handlers.onSubmitText).toHaveBeenCalledExactlyOnceWith("cat");
  });

  it("keeps the letter draft but restores focus to the gap after retry", () => {
    const handlers = makeExerciseProps(letterTask()).handlers;
    const base = makeExerciseProps(letterTask(), { handlers });
    const { rerender } = renderKid(<ExerciseView {...base} />);
    const input = screen.getByTestId("kid-letter-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "a" } });
    rerender(<ExerciseView {...base} dock={<span>wynik</span>} />);
    input.blur();
    expect(document.activeElement).not.toBe(input);
    rerender(<ExerciseView {...base} />);
    expect(input.value).toBe("a");
    expect(document.activeElement).toBe(input);
  });

  it("clears the written draft and restores focus after retry", () => {
    const handlers = makeExerciseProps(task()).handlers;
    const { rerender } = renderKid(<ExerciseView {...makeExerciseProps(task(), { handlers })} />);
    fireEvent.change(screen.getByTestId("kid-input"), { target: { value: "dog" } });
    rerender(<ExerciseView {...makeExerciseProps(task(), { handlers, dock: <span>wynik</span> })} />);
    const dockedInput = screen.getByTestId("kid-input") as HTMLInputElement;
    dockedInput.blur();
    expect(document.activeElement).not.toBe(dockedInput);
    rerender(<ExerciseView {...makeExerciseProps(task(), { handlers })} />);
    const input = screen.getByTestId("kid-input") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
  });
});
