// @vitest-environment jsdom
import type { ReactElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { messages, type TaskDto, type TaskPrompt } from "@learning/contracts";
import { cleanup, fireEvent, renderKid, screen } from "../../test/render-kid";
import { makeExerciseProps } from "../../test/exercise-fixtures";
import { AnswerDraftProvider } from "../answer-draft";
import type { ExerciseProps } from "../types";
import { LessonSentenceView } from "./LessonSentenceView";
import { LessonShortenView } from "./LessonShortenView";

afterEach(cleanup);

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function task(prompt: TaskPrompt): TaskDto {
  return { taskId: id(1), sessionId: id(2), ordinal: 1, exerciseType: "lesson_open_answer", direction: null, state: "issued", prompt, remainingAssessed: 4 };
}

const openPrompt: TaskPrompt = {
  kind: "lesson_open_answer",
  instructionPl: "Odpowiedz własnymi słowami.",
  prompt: "Co to jest poziomica?",
  promptLocale: "pl-PL",
  speechInput: { maxSeconds: 45 },
};
const shortenPrompt: TaskPrompt = {
  kind: "lesson_shorten",
  instructionPl: "Skróć odpowiedź.",
  prompt: "Co to jest poziomica?",
  originalAnswer: "Wczoraj na wycieczce poziomica to linia łącząca punkty o tej samej wysokości.",
  answerSegments: [{ text: "Wczoraj na wycieczce ", state: "pill" }, { text: "poziomica to linia łącząca punkty o tej samej wysokości.", state: "plain" }],
  speechInput: { maxSeconds: 45 },
};

const heard = (seq: number, text: string) => ({ taskId: id(1), seq, status: "heard", text, failures: 0 });
const field = () => screen.getByTestId("kid-lesson-input") as HTMLTextAreaElement;
const check = () => screen.getByTestId("kid-lesson-check") as HTMLButtonElement;

/** Szkic trzyma ekran nad zadaniem: `remount` to powrót z ekranu braku sieci. */
function renderWithDraft(view: (next: Partial<ExerciseProps>) => ReactElement) {
  const slot = { taskId: id(1) };
  const ui = (next: Partial<ExerciseProps> | null) => <AnswerDraftProvider slot={slot}>{next && view(next)}</AnswerDraftProvider>;
  const { rerender } = renderKid(ui({}));
  return {
    rerender: (next: Partial<ExerciseProps>) => rerender(ui(next)),
    remount: (next: Partial<ExerciseProps>) => { rerender(ui(null)); rerender(ui(next)); },
  };
}

function renderSentence(overrides: Partial<ExerciseProps> = {}, prompt: TaskPrompt = openPrompt) {
  const props = makeExerciseProps(task(prompt), { micAvailable: true, microphoneReady: true, ...overrides });
  return { props, ...renderWithDraft((next) => <LessonSentenceView {...props} {...next} />) };
}

describe("odpowiedź otwarta z dyktowaniem", () => {
  it("pokazuje mikrofon w trybie przełącznika obok pola wieloliniowego", () => {
    const { props } = renderSentence({ recordingMode: "hold" });
    expect(field().tagName).toBe("TEXTAREA");
    expect(field().getAttribute("aria-label")).toBe(messages.kid.lessonAnswerInput);
    const record = screen.getByTestId("kid-record");
    // dotknij — mów — dotknij, mimo profilu „przytrzymaj”: zwykły klik startuje nagrywanie
    expect(record.textContent).toBe("Powiedz odpowiedź");
    fireEvent.click(record);
    expect(props.handlers.onRecord).toHaveBeenCalledTimes(1);
  });

  it("bez speechInput, w kartkówce albo bez mikrofonu nie ma przycisku nagrywania", () => {
    const { speechInput: _omit, ...withoutSpeech } = openPrompt as Extract<TaskPrompt, { kind: "lesson_open_answer" }>;
    renderSentence({}, withoutSpeech);
    expect(screen.queryByTestId("kid-record")).toBeNull();
    expect(field().tagName).toBe("TEXTAREA");
    cleanup();
    renderSentence({ mockTest: true });
    expect(screen.queryByTestId("kid-record")).toBeNull();
    cleanup();
    renderSentence({ micAvailable: false });
    expect(screen.queryByTestId("kid-record")).toBeNull();
  });

  it("rozpoznany tekst trafia do pola raz i można go poprawić; „Sprawdź” zgłasza mowę", () => {
    const { props, rerender } = renderSentence();
    rerender({ dictation: heard(1, "Poziomica to linia na mapie.") });
    expect(field().value).toBe("Poziomica to linia na mapie.");
    fireEvent.change(field(), { target: { value: "Poziomica to linia łącząca punkty." } });
    // ten sam wynik przy kolejnym renderze nie nadpisuje poprawki dziecka
    rerender({ dictation: heard(1, "Poziomica to linia na mapie.") });
    expect(field().value).toBe("Poziomica to linia łącząca punkty.");
    fireEvent.click(check());
    expect(props.handlers.onSubmitText).toHaveBeenCalledWith("Poziomica to linia łącząca punkty.", "speech");
  });

  it("wyczyszczenie pola wraca do klawiatury", () => {
    const { props, rerender } = renderSentence();
    rerender({ dictation: heard(1, "Linia.") });
    fireEvent.change(field(), { target: { value: "" } });
    fireEvent.change(field(), { target: { value: "Linia łącząca punkty." } });
    fireEvent.click(check());
    expect(props.handlers.onSubmitText).toHaveBeenCalledWith("Linia łącząca punkty.", "keyboard");
  });

  it("nieudane dyktowanie nie zmienia pola, a podczas nagrywania pole i „Sprawdź” czekają", () => {
    const { rerender } = renderSentence();
    fireEvent.change(field(), { target: { value: "Moja odpowiedź" } });
    rerender({ dictation: { taskId: id(1), seq: 2, status: "uncertain", failures: 1 }, recordingNotice: messages.kid.dictationNotHeard });
    expect(field().value).toBe("Moja odpowiedź");
    expect(screen.getByTestId("kid-record-status").textContent).toBe(messages.kid.dictationNotHeard);
    rerender({ recordingPhase: "recording" });
    expect(field().disabled).toBe(true);
    expect(check().disabled).toBe(true);
  });

  it("po dwóch nieudanych dyktowaniach z rzędu fokus wraca do pola", () => {
    const { rerender } = renderSentence();
    (screen.getByTestId("kid-record") as HTMLButtonElement).focus();
    rerender({ dictation: { taskId: id(1), seq: 3, status: "no_speech", failures: 2 } });
    expect(document.activeElement).toBe(field());
  });
});

describe("ponowienie po odpowiedzi otwartej", () => {
  const dock = <span>dock</span>;

  it("po nieudanej ocenie zostawia podyktowany tekst i sposób wprowadzenia; kolejne dyktowanie go zastępuje (AC-15)", () => {
    const dictation = heard(1, "Roślina wytwarza cukry");
    const { props, rerender } = renderSentence({ dictation });
    rerender({ dictation, dock, keepDraftOnRetry: true });
    rerender({ dictation });
    expect(field().value).toBe("Roślina wytwarza cukry");
    fireEvent.click(check());
    expect(props.handlers.onSubmitText).toHaveBeenCalledWith("Roślina wytwarza cukry", "speech");
    rerender({ dictation: heard(2, "Nowa odpowiedź") });
    expect(field().value).toBe("Nowa odpowiedź");
  });

  it("po nieudanej ocenie zostawia tekst wpisany z klawiatury (AC-15)", () => {
    const { props, rerender } = renderSentence();
    fireEvent.change(field(), { target: { value: "Roślina wytwarza cukry" } });
    rerender({ dock, keepDraftOnRetry: true });
    rerender({});
    expect(field().value).toBe("Roślina wytwarza cukry");
    fireEvent.click(check());
    expect(props.handlers.onSubmitText).toHaveBeenCalledWith("Roślina wytwarza cukry", "keyboard");
  });

  it("zwykłe ponowienie czyści pole jak dotąd (AC-16)", () => {
    const dictation = heard(1, "Roślina wytwarza cukry");
    const { rerender } = renderSentence({ dictation });
    rerender({ dictation, dock });
    rerender({ dictation });
    expect(field().value).toBe("");
  });
});

describe("jedna poprawka odpowiedzi otwartej", () => {
  const dock = <span>dock</span>;
  const correction = { hint: "Dodaj brakującą część.", answer: "Poziomica to linia" };

  function renderCorrection(prompt?: TaskPrompt) {
    const view = renderSentence({}, prompt);
    fireEvent.change(field(), { target: { value: "Poziomica to linia" } });
    fireEvent.click(check());
    view.rerender({ dock, keepDraftOnRetry: true, correction });
    // przy panelu wyniku podpowiedź pokazuje panel, nie widok
    expect(screen.queryByTestId("kid-correction-hint")).toBeNull();
    view.rerender({ correction });
    return view;
  }

  it("zostawia tekst dziecka i podpowiedź, a „Sprawdź” czeka na zmianę", () => {
    const { props } = renderCorrection();
    expect(field().value).toBe("Poziomica to linia");
    expect(screen.getByTestId("kid-correction-hint").textContent).toBe(`Wskazówka: ${correction.hint}`);
    expect(screen.getByTestId("kid-not-remember").textContent).toBe("Pokaż odpowiedź");
    expect(check().disabled).toBe(true);
    fireEvent.submit(field().form!);
    expect(props.handlers.onSubmitText).toHaveBeenCalledTimes(1);
    fireEvent.change(field(), { target: { value: "Poziomica to linia łącząca punkty." } });
    fireEvent.click(check());
    expect(props.handlers.onSubmitText).toHaveBeenLastCalledWith("Poziomica to linia łącząca punkty.", "keyboard");
  });

  it("mikrofon uprzedza, że mowa zastąpi odpowiedź; po wyczyszczeniu pola wraca zwykły napis", () => {
    const { rerender } = renderCorrection();
    expect(screen.getByTestId("kid-record").textContent).toBe(messages.kid.dictationAgain);
    rerender({ correction, dictation: heard(1, "Poziomica łączy punkty.") });
    expect(field().value).toBe("Poziomica łączy punkty.");
    fireEvent.change(field(), { target: { value: "" } });
    expect(screen.getByTestId("kid-record").textContent).toBe(messages.kid.dictationRecord);
  });

  it("poprawkę, której nie udało się ocenić, można wysłać jeszcze raz bez zmian", () => {
    const { props, rerender } = renderCorrection();
    fireEvent.change(field(), { target: { value: "Poziomica łączy punkty." } });
    fireEvent.click(check());
    rerender({ dock, keepDraftOnRetry: true, correction });
    rerender({ correction });
    expect(check().disabled).toBe(false);
    fireEvent.click(check());
    expect(props.handlers.onSubmitText).toHaveBeenCalledTimes(3);
  });

  it("po powrocie z ekranu braku sieci pole ma wysłany tekst, a nie surowe dyktowanie", () => {
    const dictation = heard(3, "yyy Poziomica to linia");
    const { props, rerender, remount } = renderSentence();
    rerender({ dictation });
    fireEvent.change(field(), { target: { value: correction.answer } });
    fireEvent.click(check());
    remount({ dictation });
    expect(field().value).toBe(correction.answer);
    // ocena przychodzi dopiero po zamontowaniu pola
    rerender({ correction, dictation });
    expect(field().value).toBe(correction.answer);
    expect(check().disabled).toBe(true);
    fireEvent.change(field(), { target: { value: "Poziomica to linia i punkty" } });
    fireEvent.click(check());
    expect(props.handlers.onSubmitText).toHaveBeenLastCalledWith("Poziomica to linia i punkty", "speech");
  });

  it("dyktowanie nowsze niż wysłany tekst wraca do pola po ekranie braku sieci", () => {
    const { remount } = renderSentence();
    fireEvent.change(field(), { target: { value: correction.answer } });
    remount({ correction, dictation: heard(4, "Poziomica łączy punkty.") });
    expect(field().value).toBe("Poziomica łączy punkty.");
  });

  it("czytnik ekranu czyta podpowiedź razem z polem", () => {
    renderCorrection();
    expect(field().getAttribute("aria-describedby")).toBe(screen.getByTestId("kid-correction-hint").id);
  });

  it("po odświeżeniu w trakcie oceny pole trzyma wysłany tekst", () => {
    for (const [view, prompt] of [[LessonSentenceView, openPrompt], [LessonShortenView, shortenPrompt]] as const) {
      const pending = { ...task(prompt), pendingAttemptId: id(9), pendingAnswer: { text: "Poziomica łączy punkty." } };
      const View = view;
      renderKid(<View {...makeExerciseProps(pending, { busy: true })} />);
      expect(field().value).toBe("Poziomica łączy punkty.");
      cleanup();
    }
  });

  it("po wznowieniu zaczyna od tekstu dziecka i czeka na zmianę; tekst z mikrofonu zostaje mową", () => {
    const { props } = renderSentence({ correction: { ...correction, text: correction.answer, inputMethod: "speech" } });
    expect(field().value).toBe(correction.answer);
    expect(screen.getByTestId("kid-correction-hint").textContent).toBe(`Wskazówka: ${correction.hint}`);
    expect(check().disabled).toBe(true);
    fireEvent.change(field(), { target: { value: "Poziomica to linia i punkty" } });
    fireEvent.click(check());
    expect(props.handlers.onSubmitText).toHaveBeenCalledWith("Poziomica to linia i punkty", "speech");
    cleanup();
    // wersja, której nie udało się ocenić, może iść jeszcze raz bez zmian
    renderSentence({ correction: { ...correction, text: "Poziomica łączy punkty." } });
    expect(field().value).toBe("Poziomica łączy punkty.");
    expect(check().disabled).toBe(false);
  });

  it("działa też w polu bez dyktowania", () => {
    const { speechInput: _omit, ...withoutSpeech } = openPrompt as Extract<TaskPrompt, { kind: "lesson_open_answer" }>;
    renderCorrection(withoutSpeech);
    expect(field().tagName).toBe("TEXTAREA");
    expect(field().value).toBe("Poziomica to linia");
    expect(screen.getByTestId("kid-correction-hint")).toBeTruthy();
  });
});

describe("„Skróć odpowiedź” z dyktowaniem", () => {
  function renderShorten(overrides: Partial<ExerciseProps> = {}) {
    const props = makeExerciseProps(task(shortenPrompt), { micAvailable: true, microphoneReady: true, ...overrides });
    return { props, ...renderWithDraft((next) => <LessonShortenView {...props} {...next} />) };
  }

  it("dyktowanie zastępuje treść pola, a oryginał z zaznaczeniami zostaje widoczny", () => {
    const { props, rerender } = renderShorten();
    expect(screen.getByTestId("kid-record").textContent).toBe("Powiedz odpowiedź");
    expect(field().value).toBe(shortenPrompt.kind === "lesson_shorten" ? shortenPrompt.originalAnswer : "");
    expect(screen.getByTestId("kid-record")).toBeTruthy();
    rerender({ dictation: heard(4, "Poziomica łączy punkty o tej samej wysokości.") });
    expect(field().value).toBe("Poziomica łączy punkty o tej samej wysokości.");
    expect(screen.getByTestId("kid-lesson-shorten-original")).toBeTruthy();
    fireEvent.click(check());
    expect(props.handlers.onSubmitText).toHaveBeenCalledWith("Poziomica łączy punkty o tej samej wysokości.", "speech");
  });

  it("po ekranie braku sieci wraca wysłana wersja, nie oryginał", () => {
    const dictation = heard(2, "Dłuższa podyktowana wersja.");
    const { rerender, remount } = renderShorten();
    rerender({ dictation });
    fireEvent.change(field(), { target: { value: "Krótsza wersja." } });
    remount({ dictation });
    expect(field().value).toBe("Krótsza wersja.");
  });

  it("po nieudanej ocenie zostaje wersja dziecka, a zwykłe ponowienie wraca do oryginału (AC-15, AC-16)", () => {
    const original = shortenPrompt.kind === "lesson_shorten" ? shortenPrompt.originalAnswer : "";
    const dock = <span>dock</span>;
    const { rerender } = renderShorten();
    fireEvent.change(field(), { target: { value: "Krótsza wersja." } });
    rerender({ dock, keepDraftOnRetry: true });
    rerender({});
    expect(field().value).toBe("Krótsza wersja.");
    rerender({ dock });
    rerender({});
    expect(field().value).toBe(original);
  });

  it("bez dyktowania wysyła tekst jak dotąd, bez sposobu wprowadzenia", () => {
    const { speechInput: _omit, ...withoutSpeech } = shortenPrompt as Extract<TaskPrompt, { kind: "lesson_shorten" }>;
    const props = makeExerciseProps(task(withoutSpeech), { micAvailable: true });
    renderKid(<LessonShortenView {...props} />);
    expect(screen.queryByTestId("kid-record")).toBeNull();
    fireEvent.click(check());
    expect(props.handlers.onSubmitText).toHaveBeenCalledWith(withoutSpeech.originalAnswer);
  });
});
