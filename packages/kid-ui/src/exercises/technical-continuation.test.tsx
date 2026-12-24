// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { messages, type TaskDto } from "@learning/contracts";
import { cleanup, fireEvent, renderKid, screen } from "../test/render-kid";
import { makeExerciseProps } from "../test/exercise-fixtures";
import { ExerciseView } from "./ExerciseView";

afterEach(cleanup);

const task: TaskDto = {
  taskId: "10000000-0000-4000-8000-000000000005",
  sessionId: "10000000-0000-4000-8000-000000000003",
  ordinal: 0, exerciseType: "speech", direction: "source_to_target", state: "issued",
  prompt: { kind: "speech", text: "cat", visualType: "none", imageAssetId: null, audioAssetId: null },
  remainingAssessed: 1,
};

it("offers neutral continuation when the microphone is unavailable", () => {
  const props = makeExerciseProps(task, { micAvailable: false });
  renderKid(<ExerciseView {...props} />);
  expect(screen.queryByText("Pomiń")).toBeNull();
  fireEvent.click(screen.getByTestId("kid-technical-next"));
  expect(props.handlers.onSkip).toHaveBeenCalledTimes(1);
  expect(props.handlers.onNotRemember).not.toHaveBeenCalled();
});

it("does not offer technical continuation when the microphone is available", () => {
  renderKid(<ExerciseView {...makeExerciseProps(task, { micAvailable: true, recordingNotice: "Za krótko. Przytrzymaj i powiedz całe słowo." })} />);
  expect(screen.queryByTestId("kid-technical-next")).toBeNull();
});

it("offers continuation after a technical recording problem", () => {
  renderKid(<ExerciseView {...makeExerciseProps(task, { micAvailable: true, technicalRecordingIssue: true })} />);
  expect(screen.getByTestId("kid-technical-next")).toBeTruthy();
});

const visual = { kind: "color" as const, color: "#ff0000" };
const spokenTasks: Array<[string, TaskDto]> = [
  ["speech", task],
  ["picture_speech", { ...task, prompt: { kind: "picture_speech", visual, audioAssetId: null } }],
  ["picture_recall", { ...task, exerciseType: "recall", prompt: { kind: "picture_recall", visual } }],
];

it.each(spokenTasks)("%s: a denied microphone is explained and the next step is the main action", (_kind, spoken) => {
  renderKid(<ExerciseView {...makeExerciseProps(spoken, { micAvailable: false, micDenied: true })} />);
  const notice = screen.getByTestId("kid-mic-denied-notice");
  expect(notice.textContent).toBe(messages.kid.micDenied);
  // Wraca przy każdym zadaniu mówionym, więc nie przerywa czytnikowi ekranu.
  expect(notice.getAttribute("role")).toBe("status");
  expect(screen.getByTestId("kid-primary-slot").contains(screen.getByTestId("kid-technical-next"))).toBe(true);
});

it.each([
  ...spokenTasks,
  ["recall", { ...task, exerciseType: "recall", prompt: { kind: "recall", prompt: "królik" } }],
  ["lesson_open_answer", { ...task, exerciseType: "lesson_open_answer", prompt: { kind: "lesson_open_answer", instructionPl: "Odpowiedz.", prompt: "Dlaczego?", speechInput: { maxSeconds: 30 } } }],
  ["lesson_shorten", { ...task, exerciseType: "lesson_shorten", prompt: { kind: "lesson_shorten", instructionPl: "Skróć.", prompt: "Dlaczego?", originalAnswer: "Bo tak.", answerSegments: [{ text: "Bo tak.", state: "plain" }], speechInput: { maxSeconds: 30 } } }],
] as Array<[string, TaskDto]>)("%s: the live region is there, empty, before the microphone is lost", (_kind, spoken) => {
  const { rerender } = renderKid(<ExerciseView {...makeExerciseProps(spoken, { micAvailable: true })} />);
  const notice = screen.getByTestId("kid-mic-denied-notice");
  expect(notice.textContent).toBe("");
  rerender(<ExerciseView {...makeExerciseProps(spoken, { micAvailable: false, micDenied: true, recordingNotice: messages.kid.micDenied })} />);
  expect(screen.getByTestId("kid-mic-denied-notice")).toBe(notice);
  expect(notice.textContent).toBe(messages.kid.micDenied);
});

it("lesson dictation: a denied microphone is explained next to the answer field", () => {
  const dictated: TaskDto = { ...task, exerciseType: "lesson_open_answer", prompt: { kind: "lesson_open_answer", instructionPl: "Odpowiedz.", prompt: "Dlaczego?", speechInput: { maxSeconds: 30 } } };
  renderKid(<ExerciseView {...makeExerciseProps(dictated, { micAvailable: false, micDenied: true, recordingNotice: messages.kid.micDenied })} />);
  expect(screen.getByTestId("kid-mic-denied-notice").textContent).toBe(messages.kid.micDenied);
  expect(screen.getByTestId("kid-lesson-input")).toBeTruthy();
});

it.each([true, false])("says „Powiedz na głos.” once (microphone: %s)", (micAvailable) => {
  for (const [kind, spoken] of spokenTasks.slice(0, 2)) {
    renderKid(<ExerciseView {...makeExerciseProps(spoken, { micAvailable })} />);
    expect(screen.getAllByText("Powiedz na głos."), kind).toHaveLength(1);
    cleanup();
  }
});
