// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import type { TaskDto } from "@learning/contracts";
import type { LearningScreen, LearningSessionController } from "../session/session-controller";
import { cleanup, renderKid } from "../test/render-kid";
import { LearnScreen } from "./LearnScreen";

/** Which element of the whole screen pulses for a right answer, and when a result pulses again. */

afterEach(cleanup);

// jsdom prints an error whenever the style of a pseudo-element is asked for.
const styleOf = window.getComputedStyle.bind(window);
window.getComputedStyle = (element) => styleOf(element);

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const task = (exerciseType: TaskDto["exerciseType"], prompt: TaskDto["prompt"]): TaskDto =>
  ({ taskId: id(4), sessionId: id(3), ordinal: 0, exerciseType, direction: "source_to_target", state: "issued", prompt, remainingAssessed: 3 });
const recall = task("recall", { kind: "recall", prompt: "kot" });
const waiting: LearningScreen = {
  kind: "learning", task: recall, feedback: null, reveal: null, offline: false, busy: false, micDenied: false, microphoneReady: false,
  recordingPhase: "idle", inputLevel: null, recordingNotice: null, recordingMode: "hold", recording: false, processing: false, error: null,
  session: { mode: "training", sessionId: id(3), childId: id(1), deckId: id(2), deckVersionId: id(5), policyId: "default", microphoneEnabled: false,
    canRead: true, state: "active", taskBudget: 3, tasksIssued: 1, assessedTasksIssued: 1, startedAt: "2026-12-24T10:00:00.000Z", resumed: false },
};
const great: LearningScreen["feedback"] = { dto: { kind: "great" }, retry: false, attemptId: id(10), modality: "text" };
const controller = { remainingFor: () => 3, releaseEndConfirm: () => undefined, hasGuidance: () => false, autoCaptureSpeech: () => undefined,
  mediaUrl: (assetId: string) => assetId } as unknown as LearningSessionController;

function show(first: LearningScreen) {
  const view = (screen: LearningScreen) => <LearnScreen screen={screen} controller={controller} />;
  const { rerender } = renderKid(view(first));
  return (next: LearningScreen) => rerender(view(next));
}
const pulsing = () => [...document.querySelectorAll<HTMLElement>("[data-pulse]")].map((element) => element.dataset.testid);

const words = ["kot", "pies", "ptak"].map((text, index) => ({ id: id(20 + index), text }));
it.each<[string, TaskDto, LearningScreen["feedback"], string[]]>([
  ["a written answer", recall, great, ["kid-feedback-tone-icon"]],
  ["a spoken answer", task("speech", { kind: "speech", text: "cat", audioAssetId: null, imageAssetId: null, visualType: "none" }),
    { ...great!, modality: "audio", dto: { kind: "great", speech: { recognition: "matched", pronunciation: "good", referenceText: "cat" } } }, ["kid-feedback-tone-icon"]],
  ["a chosen answer", task("reading", { kind: "reading", text: "cat", options: words }), { ...great!, modality: "choice", chosenOptionId: words[0]!.id }, ["kid-outcome-correct"]],
  ["an ordered answer", task("lesson_order", { kind: "lesson_order", instructionPl: "Ułóż.", items: words }), { ...great!, modality: "choice" }, ["kid-feedback-tone-icon"]],
  ["a choice of many", task("lesson_keywords", { kind: "lesson_keywords", instructionPl: "Wybierz.", prompt: "Co?", options: words, minSelected: 1, maxSelected: 2 }), { ...great!, modality: "choice" }, ["kid-feedback-tone-icon"]],
  ["almost right", recall, { ...great!, dto: { kind: "almost" } }, []],
  ["a mistake", recall, { ...great!, dto: { kind: "incorrect", correctText: "cat" } }, []],
])("one element pulses at most: %s", (_name, shown, feedback, expected) => {
  show({ ...waiting, task: shown, feedback });
  expect(pulsing()).toEqual(expected);
});

it.each<[string, Partial<LearningScreen>]>([
  ["a lost connection", { offline: true }],
  ["an error", { error: "Coś poszło nie tak." }],
])("a result that comes back after %s does not pulse again", (_name, interruption) => {
  const next = show({ ...waiting, feedback: great });
  expect(pulsing()).toEqual(["kid-feedback-tone-icon"]);
  next({ ...waiting, feedback: great, ...interruption });
  next({ ...waiting, feedback: great });
  expect(document.querySelector("[data-testid='kid-feedback-dock']")).not.toBeNull();
  expect(pulsing()).toEqual([]);
});

it("an attempt that timed out, was interrupted and is graded right later still pulses", () => {
  const timedOut: LearningScreen["feedback"] = { ...great!, dto: null, retry: true };
  const next = show({ ...waiting, feedback: timedOut });
  next({ ...waiting, feedback: timedOut, offline: true });
  next({ ...waiting, feedback: timedOut });
  next(waiting);
  next({ ...waiting, feedback: great });
  expect(pulsing()).toEqual(["kid-feedback-tone-icon"]);
});
