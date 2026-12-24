// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, renderKid, screen } from "../test/render-kid";
import { SpeechFeedbackContent, SpeechFeedbackReferenceAction, SpeechFeedbackSecondaryActions, type SpeechFeedbackCardProps } from "./SpeechFeedbackCard";
import { AnswerFeedbackActions, AnswerFeedbackContent, AnswerFeedbackSecondaryActions } from "./AnswerFeedback";

afterEach(cleanup);

it("offers neutral continuation for an unassessed lesson", () => {
  const skip = vi.fn();
  renderKid(<AnswerFeedbackSecondaryActions dto={{ kind: "not_assessed" }} retry busy={false} onNext={vi.fn()} onSkip={skip} />);
  fireEvent.click(screen.getByRole("button", { name: "Dalej" }));
  expect(skip).toHaveBeenCalledTimes(1);
});

it("nieczytelny wynik rachunku: tytułem jest wskazówka, jak go zapisać", () => {
  renderKid(<AnswerFeedbackContent dto={{ kind: "not_assessed" }} busy={false} answerFormatHint="Wpisz liczbę i jednostkę, np. 7,5 m." />);
  expect(screen.getByRole("heading").textContent).toBe("Wpisz liczbę i jednostkę, np. 7,5 m.");
});

it("Enter goes on from anywhere on the screen, but not from a control that has its own Enter", () => {
  vi.useFakeTimers();
  try {
    const next = vi.fn();
    renderKid(<>
      <details><summary data-testid="mic">Mikrofon</summary></details>
      <a href="#parent" data-testid="link">Strefa rodzica</a>
      <h2 tabIndex={-1} data-testid="title">Wynik</h2>
      <AnswerFeedbackActions dto={{ kind: "incorrect" }} retry={false} busy={false} onNext={next} />
    </>);
    vi.advanceTimersByTime(1_000);
    for (const id of ["mic", "link"]) {
      screen.getByTestId(id).focus();
      expect(document.activeElement).toBe(screen.getByTestId(id));
      fireEvent.keyDown(screen.getByTestId(id), { key: "Enter" });
      expect(next, id).not.toHaveBeenCalled();
    }
    screen.getByTestId("title").focus();
    fireEvent.keyDown(screen.getByTestId("title"), { key: "Enter" });
    expect(next).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("offers one correction and showing the answer instead of it", () => {
  const [next, skip] = [vi.fn(), vi.fn()];
  const dto = { kind: "lesson_hint" as const, hintPl: "Dodaj brakującą część." };
  renderKid(<>
    <AnswerFeedbackActions dto={dto} retry correction busy={false} onNext={next} />
    <AnswerFeedbackSecondaryActions dto={dto} retry correction busy={false} onNext={next} onSkip={skip} />
  </>);
  expect(screen.getByRole("button", { name: "Popraw odpowiedź" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Dalej" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Pokaż odpowiedź" }));
  expect(skip).toHaveBeenCalledTimes(1);
});

it("offers speech continuation for a technical result, but not a knowledge error", () => {
  const skip = vi.fn();
  const base: SpeechFeedbackCardProps = { dto: null, retry: true, busy: false, audioAvailable: false, audioError: false,
    exerciseType: "speech", onPlay: vi.fn(), onRetry: vi.fn(), onSkip: skip, onNext: vi.fn() };
  const { rerender } = renderKid(<SpeechFeedbackSecondaryActions {...base} />);
  fireEvent.click(screen.getByRole("button", { name: "Dalej" }));
  expect(skip).toHaveBeenCalledTimes(1);
  rerender(<SpeechFeedbackSecondaryActions {...base} dto={{ kind: "not_assessed" }} />);
  expect(screen.getByRole("button", { name: "Dalej" })).toBeTruthy();
  rerender(<SpeechFeedbackSecondaryActions {...base} dto={{ kind: "incorrect" }} />);
  expect(screen.queryByRole("button", { name: "Dalej" })).toBeNull();
});

it("promises how the word sounds only when there is a recording to play", () => {
  const props: SpeechFeedbackCardProps = { dto: { kind: "almost", heardText: "rabbit", speech: { recognition: "matched", pronunciation: "practice", referenceText: "rabbit" } },
    retry: false, busy: false, audioAvailable: false, audioError: false, exerciseType: "speech", onPlay: vi.fn(), onRetry: vi.fn(), onSkip: vi.fn(), onNext: vi.fn() };
  const { rerender } = renderKid(<SpeechFeedbackContent {...props} />);
  expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("Ćwiczone słowo");
  expect(screen.getByRole("region", { name: "Ćwiczone słowo" })).toBeTruthy();
  rerender(<SpeechFeedbackContent {...props} audioAvailable />);
  expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("Tak to brzmi");
  expect(screen.getByRole("region", { name: "Tak to brzmi" })).toBeTruthy();
});

it("shows a child who does not read which button plays the word", () => {
  renderKid(<SpeechFeedbackReferenceAction dto={null} retry={false} busy={false} audioAvailable audioError={false} exerciseType="speech" onPlay={vi.fn()} onRetry={vi.fn()} onSkip={vi.fn()} onNext={vi.fn()} />);
  expect(screen.getByTestId("kid-play-reference").querySelector("[data-icon='volume']")).toBeTruthy();
});

it("says that the answer is not right yet before the hint", () => {
  renderKid(<AnswerFeedbackContent dto={{ kind: "lesson_hint", hintPl: "Dodaj brakującą część." }} busy={false} />);
  expect(screen.getByRole("status", { name: "Jeszcze nie. Mała wskazówka:" })).toBeTruthy();
});

it("renders a precision hint as praise with the shortening tip and no neutral continuation", () => {
  const hintPl = "Wiesz to! Teraz spróbuj powiedzieć to krócej, bez dodatkowych historii.";
  renderKid(<AnswerFeedbackContent dto={{ kind: "lesson_precision_hint", hintPl }} busy={false} />);
  const feedback = screen.getByTestId("kid-feedback");
  expect(feedback.className).toContain("kid-feedback--correct");
  expect(screen.getByRole("heading").textContent).toBe("Świetnie!");
  expect(screen.getByTestId("kid-lesson-feedback-hint").textContent).toBe(hintPl);
  expect(screen.queryByTestId("kid-lesson-answer-segments")).toBeNull();
  expect(screen.queryByTestId("kid-lesson-correct")).toBeNull();
  cleanup();
  renderKid(<AnswerFeedbackSecondaryActions dto={{ kind: "lesson_precision_hint", hintPl }} retry busy={false} onNext={vi.fn()} onSkip={vi.fn()} />);
  expect(screen.queryByTestId("kid-technical-next")).toBeNull();
});

it("shows the answer with a quiet text button, but goes on with the usual one", () => {
  const props = { dto: { kind: "not_assessed" as const, technical: true }, retry: true, busy: false, onNext: vi.fn(), onSkip: vi.fn() };
  const { rerender } = renderKid(<AnswerFeedbackSecondaryActions {...props} correction />);
  expect(screen.getByRole("button", { name: "Pokaż odpowiedź" }).getAttribute("data-variant")).toBe("text");
  rerender(<AnswerFeedbackSecondaryActions {...props} />);
  expect(screen.getByRole("button", { name: "Dalej" }).getAttribute("data-variant")).toBe("tonal");
});

it("marks off-topic fragments in lesson feedback with their own style and a spoken label", () => {
  renderKid(<AnswerFeedbackContent busy={false} dto={{
    kind: "lesson_hint",
    hintPl: "Usuń to, co nie odpowiada na pytanie.",
    answerSegments: [
      { text: "Południk łączy bieguny. ", state: "plain" },
      { text: "Wczoraj grałem w piłkę.", state: "offtopic" },
    ],
  }} />);
  const segments = screen.getByTestId("kid-lesson-answer-segments");
  const offTopic = screen.getByTestId("kid-spelling-offtopic");
  expect(segments.contains(offTopic)).toBe(true);
  expect(offTopic.className).toContain("kid-spelling-pill--offtopic");
  expect(offTopic.textContent).toContain("nie na temat");
});
