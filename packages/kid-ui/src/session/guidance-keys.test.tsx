// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { messages, type FeedbackDto, type TaskDto } from "@learning/contracts";
import { AnswerFeedbackContent } from "../screens/AnswerFeedback";
import { SpeechFeedbackContent } from "../screens/SpeechFeedbackCard";
import { cleanup, renderKid } from "../test/render-kid";
import { feedbackGuidanceKey, resultSpeakerKey } from "./guidance-keys";
import type { LearningScreen } from "./session-controller";

type Feedback = NonNullable<LearningScreen["feedback"]>;
type Task = Pick<TaskDto, "exerciseType" | "prompt">;
interface Row { name: string; task: Task; dto: FeedbackDto | null; modality?: Feedback["modality"]; retry?: boolean; afterSolution?: boolean; formatHint?: string; screen: string; recording: string | null }

const recall: Task = { exerciseType: "recall", prompt: { kind: "recall", prompt: "królik" } };
const reading: Task = { exerciseType: "reading", prompt: { kind: "reading", text: "rabbit", options: [{ id: "a", text: "królik" }] } };
const listening: Task = { exerciseType: "listening", prompt: { kind: "listening", audioAssetId: "w", options: [{ id: "a", text: "królik" }] } };
const speech: Task = { exerciseType: "speech", prompt: { kind: "speech", text: "rabbit", audioAssetId: "w", imageAssetId: null, visualType: "none" } };
const gap: Task = { exerciseType: "lesson_gap", prompt: { kind: "lesson_gap", instructionPl: "U.", stemWithGap: "He ___.", contentLocale: "en-GB" } };
const open: Task = { exerciseType: "lesson_open_answer", prompt: { kind: "lesson_open_answer", instructionPl: "O.", prompt: "Q?" } };
const calculation: Task = { exerciseType: "lesson_calculation", prompt: { kind: "lesson_calculation", instructionPl: "O.", prompt: "Q?" } };
const spellingDiff = { given: [{ text: "rabit", state: "pill" as const }], expected: [{ text: "rabbit", state: "pill" as const }] };
const say = messages.uiAudio;

const ANSWERS: Row[] = [
  { name: "dobrze", task: recall, dto: { kind: "great" }, screen: "Świetnie!", recording: say.correct },
  { name: "dobrze po pokazanym rozwiązaniu", task: recall, dto: { kind: "great" }, afterSolution: true, screen: "Dobrze!", recording: null },
  { name: "wielka litera", task: recall, dto: { kind: "capitalization_hint", correctText: "Monday" }, screen: "To właściwe słowo!", recording: say.correct },
  { name: "dobrze, ale długo", task: open, dto: { kind: "lesson_precision_hint", hintPl: "Krócej." }, screen: "Świetnie!", recording: say.correct },
  { name: "prawie, z odsłuchem", task: recall, dto: { kind: "almost" }, screen: "Prawie! Posłuchaj jeszcze raz.", recording: say.partial },
  { name: "błąd z drugą próbą", task: reading, dto: { kind: "incorrect", correctText: "królik" }, retry: true, screen: "Jeszcze nie. Poprawnie:", recording: say.retry },
  { name: "błąd bez słowa do usłyszenia", task: reading, dto: { kind: "incorrect", correctText: "królik" }, screen: "Poprawna odpowiedź", recording: null },
  { name: "błąd w słuchaniu: po nagraniu gra słowo", task: listening, dto: { kind: "incorrect", correctText: "królik" }, screen: "Poprawna odpowiedź", recording: say.incorrect },
  { name: "błąd w lekcji: po nagraniu gra zdanie", task: gap, dto: { kind: "incorrect", correctText: "He is.", correctAudioAssetId: "s" }, screen: "Poprawna odpowiedź", recording: say.incorrect },
  { name: "pisownia z drugą próbą", task: recall, dto: { kind: "spelling_hint", correctText: "rabbit", spellingDiff }, retry: true, screen: "Prawie! Popraw zapis:", recording: say.retry },
  { name: "pisownia zamknięta", task: recall, dto: { kind: "spelling_hint", correctText: "rabbit", spellingDiff }, screen: "Jeszcze to poćwiczymy.", recording: null },
  { name: "lekcja prawie", task: gap, dto: { kind: "lesson_almost", correctText: "He is." }, screen: "Prawie!", recording: null },
  { name: "wskazówka do poprawki", task: open, dto: { kind: "lesson_hint", hintPl: "Dodaj resztę." }, retry: true, screen: "Jeszcze nie. Mała wskazówka:", recording: say.retry },
  { name: "wskazówka przy zamkniętym zadaniu", task: gap, dto: { kind: "lesson_hint", hintPl: "Dodaj -s.", correctText: "He plays." }, screen: "Zobacz rozwiązanie", recording: null },
  { name: "nieocenione", task: open, dto: { kind: "not_assessed" }, retry: true, screen: "Nie udało się ocenić. Spróbuj jeszcze raz.", recording: say.unevaluated },
  { name: "nieczytelny rachunek: ekran mówi, jak go zapisać", task: calculation, dto: { kind: "not_assessed" }, retry: true, formatHint: "Wpisz liczbę i jednostkę.", screen: "Wpisz liczbę i jednostkę.", recording: null },
  { name: "nieocenione po pominięciu", task: open, dto: { kind: "not_assessed" }, modality: "skip", screen: "Nie udało się ocenić. Spróbuj jeszcze raz.", recording: say.unevaluated },
  { name: "rozwiązanie na życzenie", task: open, dto: { kind: "incorrect", correctText: "Osiem." }, modality: "dont_remember", screen: "Poprawna odpowiedź", recording: null },
];

const SPOKEN: Row[] = [
  { name: "dobre słowo", task: speech, dto: { kind: "great", speech: { recognition: "matched", pronunciation: "good" } }, screen: "Świetnie!", recording: say.correct },
  { name: "nic nie słychać", task: speech, dto: { kind: "not_assessed", speech: { recognition: "no_speech", pronunciation: "not_applicable" } }, retry: true, screen: "Nie słychać słowa. Spróbuj jeszcze raz.", recording: say.unevaluated },
  { name: "inne słowo, druga próba", task: speech, dto: { kind: "incorrect", correctText: "rabbit", speech: { recognition: "different", pronunciation: "not_applicable" } }, retry: true, screen: "Ćwiczymy: rabbit", recording: say.retry },
  { name: "wymowa do poćwiczenia, druga próba", task: speech, dto: { kind: "great", speech: { recognition: "matched", pronunciation: "practice" } }, retry: true, screen: "Poćwiczmy wymowę.", recording: say.retry },
];

const feedbackOf = ({ dto, retry = false, modality = "text", formatHint }: Row): Feedback => ({ dto, retry, modality, attemptId: "a1", ...(formatHint ? { answerFormatHint: formatHint } : {}) });
const recordingOf = (row: Row, canRead: boolean) => {
  const key = resultSpeakerKey(feedbackOf(row), row.task, canRead, row.afterSolution);
  return key === null ? null : say[key];
};

describe("głośnik wyniku mówi to samo co ekran", () => {
  afterEach(cleanup);

  it.each(ANSWERS)("$name", (row) => {
    const closed = row.retry !== true;
    const { container } = renderKid(<AnswerFeedbackContent dto={row.dto} busy={false} closed={closed} afterSolution={row.afterSolution === true} answerFormatHint={row.formatHint} prompt={row.task.prompt}
      practiceLater={closed && row.task === recall && row.dto?.kind === "spelling_hint"} />);
    expect(container.textContent).toContain(row.screen);
    expect(recordingOf(row, true)).toBe(row.recording);
  });

  it.each(SPOKEN)("mówienie: $name", (row) => {
    const noop = () => undefined;
    const { container } = renderKid(<SpeechFeedbackContent dto={row.dto} retry={row.retry === true} busy={false} audioAvailable={false} audioError={false}
      exerciseType={row.task.exerciseType} onPlay={noop} onRetry={noop} onSkip={noop} onNext={noop} />);
    expect(container.textContent).toContain(row.screen);
    expect(recordingOf({ ...row, modality: "audio" }, true)).toBe(row.recording);
  });

  it("wynik wymowy z nagraniem wzorca ma jeden głośnik: „Posłuchaj, jak to brzmi”", () => {
    const row = { ...SPOKEN[3]!, modality: "audio" as const, dto: { ...SPOKEN[3]!.dto!, referenceAudioAvailable: true } };
    expect([recordingOf(row, true), recordingOf(row, false)]).toEqual([null, null]);
  });

  it("po błędzie czytnik słyszy, że to pomyłka, a rozwiązanie na życzenie nią nie jest", () => {
    const dto: FeedbackDto = { kind: "incorrect", correctText: "cztery" };
    const heading = (props: { closed: boolean; asked?: boolean }) => {
      const { container, unmount } = renderKid(<AnswerFeedbackContent dto={dto} busy={false} {...props} />);
      const text = container.querySelector("h2")!.textContent;
      unmount();
      return text;
    };
    expect(heading({ closed: false })).toBe("Jeszcze nie. Poprawnie: cztery");
    expect(heading({ closed: true })).toBe("Jeszcze nie. Poprawna odpowiedź cztery");
    expect(heading({ closed: true, asked: true })).toBe("Poprawna odpowiedź cztery");
  });

  // Ekran podaje tu `afterSolution={false}` (LearnScreen); sprawdza to kid-answer-result.spec.ts.
  it("dziecko, które nie czyta, po pokazanym rozwiązaniu słyszy i widzi „Świetnie!”", () => {
    const row = ANSWERS[1]!;
    const { container } = renderKid(<AnswerFeedbackContent dto={row.dto} busy={false} closed afterSolution={false} prompt={row.task.prompt} />);
    expect(row.afterSolution).toBe(true);
    expect([container.textContent, recordingOf(row, false)]).toEqual(["Świetnie!", say.correct]);
  });

  // Głos prowadzi to dziecko, więc zawsze coś słyszy, a głośnik powtarza dokładnie to.
  it("dziecko, które nie czyta: głośnik powtarza głos, a nieocenione nie brzmi jak pominięte", () => {
    const heard = (row: Row) => say[feedbackGuidanceKey(feedbackOf(row), row.task.exerciseType, false)];
    for (const row of ANSWERS) expect(recordingOf(row, false), row.name).toBe(heard(row));
    const byName = Object.fromEntries(ANSWERS.map((row) => [row.name, heard(row)]));
    expect(byName).toMatchObject({
      "dobrze": say.correct,
      "prawie, z odsłuchem": say.incorrect,
      "błąd z drugą próbą": say.retry,
      "błąd w słuchaniu: po nagraniu gra słowo": say.incorrect,
      "nieocenione": say.unevaluated,
      "nieocenione po pominięciu": say.unevaluated,
      "rozwiązanie na życzenie": say.dont_remember,
    });
  });
});
