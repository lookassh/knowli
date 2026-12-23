// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { TaskDto, TaskPrompt } from "@learning/contracts";
import { cleanup, renderKid, screen } from "../test/render-kid";
import { makeExerciseProps } from "../test/exercise-fixtures";
import { LessonCardView } from "../exercises/lesson/LessonCardView";
import { LessonStoryView } from "../exercises/lesson/LessonStoryView";
import { TechnicalNextButton } from "../exercises/TechnicalNextButton";
import { AnswerFeedbackActions, AnswerFeedbackSecondaryActions } from "./AnswerFeedback";
import { MockTestExits } from "./MockTestSummaryScreen";
import { SpeechFeedbackActions, SpeechFeedbackSecondaryActions } from "./SpeechFeedbackCard";

/** Ta sama akcja wygląda tak samo na każdym ekranie: dziecko szuka „Dalej” wzrokiem, nie czyta za każdym razem. */

afterEach(cleanup);

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const lesson = (prompt: TaskPrompt) => makeExerciseProps({
  taskId: id(1), sessionId: id(2), ordinal: 1, exerciseType: prompt.kind as TaskDto["exerciseType"], direction: null, state: "issued", prompt, remainingAssessed: 1,
});
const speech = { dto: { kind: "not_assessed" as const }, busy: false, audioAvailable: false, audioError: false, exerciseType: "speech", onPlay: vi.fn(), onRetry: vi.fn(), onSkip: vi.fn(), onNext: vi.fn() };
const technical = { dto: { kind: "not_assessed" as const }, retry: true, busy: false, onNext: vi.fn(), onSkip: vi.fn() };

it.each([
  ["karta lekcji", <LessonCardView {...lesson({ kind: "lesson_card", card: { title: "Reguła", body: "Dodaj -s", examples: [] } })} />],
  ["historyjka", <LessonStoryView {...lesson({ kind: "lesson_story", story: { sentences: ["Tom has a dog."] }, contentLocale: "en-GB" } as TaskPrompt)} />],
  ["zadanie bez mikrofonu", <TechnicalNextButton disabled={false} onSkip={vi.fn()} />],
  ["wynik odpowiedzi", <AnswerFeedbackActions retry={false} busy={false} onNext={vi.fn()} />],
  ["wynik techniczny", <AnswerFeedbackSecondaryActions {...technical} />],
  ["wynik mowy", <SpeechFeedbackActions {...speech} retry={false} />],
  ["mowa bez oceny", <SpeechFeedbackSecondaryActions {...speech} retry />],
])("„Dalej” ma strzałkę za napisem: %s", (_name, view) => {
  renderKid(view);
  const next = screen.getByRole("button", { name: "Dalej" });
  expect(next.querySelectorAll("svg")).toHaveLength(1);
  const arrow = next.querySelector("svg[data-icon='arrow-right']");
  expect(arrow?.previousSibling?.textContent).toBe("Dalej");
});

it("„Wybierz zestaw” ma książkę także po kartkówce", () => {
  renderKid(<MockTestExits onChooseDeck={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Wybierz zestaw" }).querySelector("svg")?.getAttribute("data-icon")).toBe("book");
});
