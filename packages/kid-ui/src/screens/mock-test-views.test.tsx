// @vitest-environment jsdom
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, renderKid, screen, cleanup } from "../test/render-kid";
import type { SessionDto } from "@learning/contracts";
import { KidApiError, KidTimeoutError } from "../api/client";
import { LessonMockTestSummaryScreen } from "./LessonMockTestSummaryScreen";
import { MockTestReadyScreen, MockTestSummaryScreen, SessionConflictScreen } from "./MockTestSummaryScreen";

afterEach(cleanup);

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const session: SessionDto = {
  mode: "mock_test", sessionId: id(1), childId: id(2), deckId: id(3), deckVersionId: id(4), policyId: "default",
  microphoneEnabled: false, state: "active", taskBudget: 3, tasksIssued: 0, assessedTasksIssued: 0,
  startedAt: "2026-10-24T10:00:00.000Z", resumed: false,
};
const summary: ComponentProps<typeof MockTestSummaryScreen>["summary"] = {
  sessionId: id(1), deckId: id(3), state: "ended", complete: false, taskBudget: 3, answeredCount: 2,
  solutions: [
    { taskId: id(5), source: "kot", target: "cat", audioAssetId: id(8), results: [{ skill: "recall", outcome: "correct" }] },
    { taskId: id(6), source: "pies", target: "dog", audioAssetId: null, results: [{ skill: "spelling", outcome: "incorrect" }] },
    { taskId: id(7), source: "ptak", target: "bird", audioAssetId: null, results: [{ skill: "recall", outcome: "skipped" }] },
  ],
};

type Outcome = "correct" | "incorrect" | "skipped" | "unassessed";

describe("mock test screens", () => {
  it("shows the API task budget and starts or cancels through existing callbacks", () => {
    const props: ComponentProps<typeof MockTestReadyScreen> = { session, onStart: vi.fn(async () => {}), onCancel: vi.fn(async () => {}) };
    renderKid(<MockTestReadyScreen {...props} />);
    expect(screen.getByRole("main").getAttribute("data-kid-screen")).toBe("true");
    expect(screen.getByTestId("kid-mock-budget").textContent).toContain("3");
    expect(screen.getByTestId("kid-mock-budget").querySelector(".kid-stat__value")?.textContent).toBe("3");
    expect(screen.getByTestId("kid-mock-budget").textContent).toBe("W tej kartkówce 3 zadania");
    expect(document.querySelector('[data-kid-header="band"]')?.textContent).toContain("Próbna kartkówka");
    expect(screen.getByTestId("kid-mock-confirm").tagName).toBe("BUTTON");
    fireEvent.click(screen.getByTestId("kid-mock-confirm"));
    fireEvent.click(screen.getByRole("button", { name: "Wróć" }));
    expect(props.onStart).toHaveBeenCalledOnce();
    expect(props.onCancel).toHaveBeenCalledOnce();
  });

  it("does not start the mock test while it is being cancelled", async () => {
    let fail: (error: Error) => void = () => undefined;
    const onStart = vi.fn(async () => {});
    renderKid(<MockTestReadyScreen session={session} onStart={onStart} onCancel={() => new Promise((_resolve, reject) => { fail = reject; })} />);
    fireEvent.click(screen.getByRole("button", { name: "Wróć" }));
    fireEvent.click(screen.getByTestId("kid-mock-confirm"));
    expect(onStart).not.toHaveBeenCalled();
    await act(async () => fail(new TypeError("Failed to fetch")));
    fireEvent.click(screen.getByTestId("kid-mock-confirm"));
    expect(onStart).toHaveBeenCalledOnce();
  });

  it("declines the task unit with Polish plural rules for the budget", () => {
    const expected: Array<[number, string]> = [[1, "zadanie"], [2, "zadania"], [5, "zadań"], [12, "zadań"], [22, "zadania"]];
    for (const [taskBudget, unit] of expected) {
      const view = renderKid(<MockTestReadyScreen session={{ ...session, taskBudget }} onStart={vi.fn(async () => {})} onCancel={vi.fn(async () => {})} />);
      expect(screen.getByTestId("kid-mock-budget").textContent, String(taskBudget)).toBe(`W tej kartkówce ${taskBudget} ${unit}`);
      view.unmount();
    }
  });

  it("says how long the child has, declined after „około”, and nothing when the server did not say", () => {
    const callbacks = { onStart: vi.fn(async () => {}), onCancel: vi.fn(async () => {}) };
    const view = renderKid(<MockTestReadyScreen session={session} {...callbacks} />);
    expect(screen.getByTestId("kid-mock-info").textContent).toBe("Odpowiedzi omówimy na końcu.");
    for (const [timeRemainingSeconds, text] of [
      [600, "Masz na to około 10 minut."], [599, "Masz na to około 10 minut."], [1320, "Masz na to około 22 minut."], [120, "Masz na to około 2 minut."],
      [60, "Masz na to około 1 minuty."], [20, "Masz na to około 1 minuty."],
    ] as const) {
      view.rerender(<MockTestReadyScreen session={{ ...session, timeRemainingSeconds }} {...callbacks} />);
      expect(screen.getByTestId("kid-mock-info").textContent, String(timeRemainingSeconds)).toContain(text);
    }
    view.rerender(<MockTestReadyScreen session={{ ...session, timeRemainingSeconds: 0 }} {...callbacks} />);
    expect(screen.getByTestId("kid-mock-info").textContent).not.toContain("Masz na to");
  });

  describe.each([
    { kind: "word", unit: (n: number) => n === 1 ? "słowa" : "słów", render: (outcomes: Outcome[], { taskBudget = outcomes.length, complete = true, ...extra }: Record<string, unknown> & { taskBudget?: number; complete?: boolean } = {}) => (
      <MockTestSummaryScreen summary={{ ...summary, taskBudget, complete, solutions: outcomes.map((outcome, index) => ({ taskId: id(100 + index), source: "kot", target: "cat", audioAssetId: null, results: [{ skill: "recall", outcome }] })) }}
        activity={null} detailsLoading={false} detailsError={false} onRetryDetails={vi.fn(async () => {})} onPlay={vi.fn(async () => {})} onPractice={vi.fn(async () => {})} onChooseDeck={vi.fn(async () => {})} {...extra} />) },
    { kind: "lesson", unit: (n: number) => n === 1 ? "pytania" : "pytań", render: (outcomes: Outcome[], { taskBudget = outcomes.length, complete = true, ...extra }: Record<string, unknown> & { taskBudget?: number; complete?: boolean } = {}) => (
      <LessonMockTestSummaryScreen summary={{ sessionId: id(1), deckId: id(3), state: "ended", complete, taskBudget, answeredCount: 2,
        solutions: outcomes.map((outcome, index) => ({ taskId: id(100 + index), objectiveId: "o", titlePl: "Cel", exerciseType: "lesson_choice", prompt: "He ___ .", childAnswer: "play", correctAnswer: "plays", outcome })) }}
        activity={null} detailsLoading={false} detailsError={false} onRetryDetails={vi.fn(async () => {})} onPractice={vi.fn(async () => {})} onChooseDeck={vi.fn(async () => {})} {...extra} />) },
  ])("$kind mock test review", ({ unit, render }) => {
    const outcomes = (correct: number, total: number) => Array.from({ length: total }, (_, index) => index < correct ? "correct" as const : "incorrect" as const);

    it("the review is the main region of the page", () => {
      renderKid(render(outcomes(1, 2)));
      expect(screen.getByRole("main").getAttribute("data-kid-screen")).toBe("true");
    });

    it("counts correct answers in words, without a percent", () => {
      for (const [correct, total] of [[1, 1], [0, 2], [1, 4], [1, 8], [5, 12], [21, 22]] as const) {
        const view = renderKid(render(outcomes(correct, total)));
        expect(document.querySelector(".kid-mock-score__value")?.textContent).toBe(`Dobrze: ${correct} z ${total} ${unit(total)}`);
        expect(document.body.textContent).not.toContain("%");
        view.unmount();
      }
    });

    it("draws stars only when there is at least one", () => {
      const view = renderKid(render(outcomes(1, 8)));
      expect(document.querySelector(".kid-mock-score__stars")).toBeNull();
      view.unmount();
      renderKid(render(outcomes(2, 8)));
      expect(screen.getByRole("img", { name: "1 z 6 gwiazdek" })).toBeTruthy();
    });

    it("counts an unfinished test without calling the rest wrong, and draws no stars", () => {
      const answers = (correct: number, wrong: number, open: number): Outcome[] => [...outcomes(correct, correct + wrong), ...Array.from({ length: open }, () => "unassessed" as const)];
      for (const [given, taskBudget, text] of [
        // Zadanie bez odpowiedzi jest na liście, a niewydanych na niej nie ma: liczby sumują się do całej kartkówki.
        [answers(3, 0, 1), 8, "Dobrze: 3. Niesprawdzone: 5."],
        [answers(3, 1, 1), 8, "Dobrze: 3. Źle: 1. Niesprawdzone: 4."],
        [answers(0, 0, 1), 1, "Dobrze: 0. Niesprawdzone: 1."],
        [answers(1, 0, 0), 2, "Dobrze: 1. Niesprawdzone: 1."],
        [answers(0, 2, 0), 24, "Dobrze: 0. Źle: 2. Niesprawdzone: 22."],
      ] as const) {
        const view = renderKid(render([...given], { taskBudget, complete: false }));
        expect(document.querySelector(".kid-mock-score__value")?.textContent).toBe(text);
        expect(document.querySelector(".kid-mock-score__stars")).toBeNull();
        view.unmount();
      }
    });

    it("calls a task without an answer unchecked, like the score, and skipped only when the child skipped it", () => {
      renderKid(render(["correct", "unassessed", "skipped"], { taskBudget: 4, complete: false }));
      expect([...document.querySelectorAll(".kid-mock-status")].map((chip) => chip.textContent)).toEqual(["Poprawnie", "Niesprawdzone", "Pominięte"]);
    });

    it("shows a failed action, and clears the message only after a try that worked, so the buttons stay under the finger", async () => {
      let finish!: () => void;
      const onChooseDeck = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("offline")).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
      renderKid(render(outcomes(1, 2), { onChooseDeck }));
      fireEvent.click(screen.getByRole("button", { name: "Wybierz zestaw" }));
      expect((await screen.findByRole("alert")).className).toContain("kid-alert");
      fireEvent.click(screen.getByRole("button", { name: "Wybierz zestaw" }));
      expect(screen.getByRole("alert")).toBeTruthy();
      await act(async () => finish());
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("says why it is incomplete: time or the child's own decision", () => {
      const title = () => screen.getByRole("heading", { level: 1 }).textContent;
      const view = renderKid(render(outcomes(1, 2), { timedOut: true, complete: false }));
      expect(document.querySelector(".kid-mock-band__note")?.textContent).toBe("Czas się skończył. Wcześniejsze odpowiedzi są zapisane.");
      expect(title()).toBe("Kartkówka zakończona");
      view.unmount();
      renderKid(render(outcomes(1, 2), { complete: false }));
      expect(title()).toBe("Kartkówka przerwana");
      expect(document.querySelector(".kid-mock-band__note")?.textContent).toBe("Reszta zadań jest niesprawdzona.");
    });

    it("offers practice first, the deck list next and another profile only when there is one", () => {
      const view = renderKid(render(outcomes(1, 2)));
      expect(screen.getByRole("button", { name: "Poćwicz ten zestaw" }).getAttribute("data-variant")).toBe("filled");
      expect(screen.getByRole("button", { name: "Wybierz zestaw" }).getAttribute("data-variant")).toBe("tonal");
      expect(screen.queryByRole("button", { name: "Zmień profil" })).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
      view.unmount();
      renderKid(render(outcomes(1, 2), { onSwitchProfile: vi.fn(async () => {}) }));
      expect(screen.getByRole("button", { name: "Zmień profil" }).getAttribute("data-variant")).toBe("text");
    });
  });

  it("keeps verdicts in the summary and wires details, audio, practice and profile callbacks", () => {
    const onRetryDetails = vi.fn(async () => {});
    const onPlay = vi.fn(async () => {});
    const onPractice = vi.fn(async () => {});
    const onChooseDeck = vi.fn(async () => {});
    const onSwitchProfile = vi.fn(async () => {});
    renderKid(<MockTestSummaryScreen summary={summary} activity={null} detailsLoading={false} detailsError onRetryDetails={onRetryDetails} onPlay={onPlay} onPractice={onPractice} onChooseDeck={onChooseDeck} onSwitchProfile={onSwitchProfile} />);
    expect(screen.getAllByTestId("kid-mock-solution").map((row) => row.getAttribute("data-status"))).toEqual(["correct", "incorrect", "notAssessed"]);
    const retry = screen.getByRole("button", { name: "Spróbuj jeszcze raz" });
    expect(retry.style.minHeight).toBe("48px");
    fireEvent.click(retry);
    expect(onRetryDetails).toHaveBeenCalledOnce();
    const audio = screen.getByRole("button", { name: "Posłuchaj" });
    expect(audio.tagName).toBe("BUTTON");
    fireEvent.click(audio);
    fireEvent.click(screen.getByTestId("kid-mock-practice"));
    fireEvent.click(screen.getByRole("button", { name: "Wybierz zestaw" }));
    fireEvent.click(screen.getByRole("button", { name: "Zmień profil" }));
    expect(onPlay).toHaveBeenCalledWith(id(5), expect.any(Function));
    expect(onPractice).toHaveBeenCalledOnce();
    expect(onChooseDeck).toHaveBeenCalledOnce();
    expect(onSwitchProfile).toHaveBeenCalledOnce();
    expect(screen.getByTestId("kid-mock-practice").tagName).toBe("BUTTON");
  });

  it("calls a completed mock test finished and adds no note", () => {
    renderKid(<MockTestSummaryScreen summary={{ ...summary, state: "completed", complete: true }} activity={null} detailsLoading={false} detailsError={false} onRetryDetails={vi.fn(async () => {})} onPlay={vi.fn(async () => {})} onPractice={vi.fn(async () => {})} onChooseDeck={vi.fn(async () => {})} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Kartkówka zakończona");
    expect(document.querySelector(".kid-mock-band__note")).toBeNull();
  });

  it("marks every word status with one icon and badge text, not just colour", () => {
    renderKid(<MockTestSummaryScreen summary={summary} activity={null} detailsLoading={false} detailsError={false} onRetryDetails={vi.fn(async () => {})} onPlay={vi.fn(async () => {})} onPractice={vi.fn(async () => {})} onChooseDeck={vi.fn(async () => {})} onSwitchProfile={vi.fn(async () => {})} />);
    const rows = screen.getAllByTestId("kid-mock-solution");
    expect(document.querySelector('[data-kid-header="band"]')?.textContent).toContain("Kartkówka przerwana");
    expect(rows.map((row) => row.getAttribute("data-status"))).toEqual(["correct", "incorrect", "notAssessed"]);
    expect(rows.map((row) => row.querySelector('[data-testid="kid-mock-status"]')?.textContent)).toEqual(["Poprawnie", "Do poprawy", "Pominięte"]);
    for (const row of rows) {
      expect(row.querySelector(".kid-mock-row__icon svg")).toBeTruthy();
      expect(row.querySelector('[data-testid="kid-mock-status"] svg')).toBeNull();
    }
    expect(rows[0]!.textContent).toContain("kot");
    expect(rows[0]!.textContent).toContain("cat");
  });

  it("renders the listen action as a 48px icon button", () => {
    renderKid(<MockTestSummaryScreen summary={summary} activity={null} detailsLoading={false} detailsError={false} onRetryDetails={vi.fn(async () => {})} onPlay={vi.fn(async () => {})} onPractice={vi.fn(async () => {})} onChooseDeck={vi.fn(async () => {})} onSwitchProfile={vi.fn(async () => {})} />);
    const audio = screen.getByRole("button", { name: "Posłuchaj" });
    expect(audio.style.width).toBe("48px");
    expect(audio.style.height).toBe("48px");
    expect(audio.classList.contains("kid-mock-row__audio")).toBe(true);
  });

  it("shows per-skill badges next to the word status for mixed results", () => {
    const mixed: ComponentProps<typeof MockTestSummaryScreen>["summary"] = {
      ...summary,
      solutions: [{ taskId: id(5), source: "kot", target: "cat", audioAssetId: null, results: [{ skill: "recall", outcome: "correct" }, { skill: "spelling", outcome: "incorrect" }] }],
    };
    renderKid(<MockTestSummaryScreen summary={mixed} activity={null} detailsLoading={false} detailsError={false} onRetryDetails={vi.fn(async () => {})} onPlay={vi.fn(async () => {})} onPractice={vi.fn(async () => {})} onChooseDeck={vi.fn(async () => {})} onSwitchProfile={vi.fn(async () => {})} />);
    const row = screen.getByTestId("kid-mock-solution");
    expect(row.getAttribute("data-status")).toBe("incorrect");
    expect(row.querySelector('[data-testid="kid-mock-status"]')?.textContent).toBe("Do poprawy");
    expect(row.textContent).toContain("Tłumaczenie ✓");
    expect(row.textContent).toContain("Pisownia ✗");
  });

  it("przy błędzie pokazuje odpowiedź dziecka, a „Nie pamiętam” nie udaje błędnej odpowiedzi", () => {
    const wrong = { source: "kot", target: "cat", audioAssetId: null, results: [{ skill: "recall" as const, outcome: "incorrect" as const }] };
    renderKid(<MockTestSummaryScreen summary={{ ...summary, solutions: [
      { ...wrong, taskId: id(5), childAnswer: "kat" }, { ...wrong, taskId: id(6), dontRemember: true }, { ...wrong, taskId: id(7) },
    ] }} activity={null} detailsLoading={false} detailsError={false} onRetryDetails={vi.fn(async () => {})} onPlay={vi.fn(async () => {})} onPractice={vi.fn(async () => {})} onChooseDeck={vi.fn(async () => {})} />);
    expect(screen.getAllByTestId("kid-mock-solution").map((row) => row.querySelector(".kid-mock-answer")?.textContent))
      .toEqual(["Twoja odpowiedź: kat", "Wybrane: „Nie pamiętam”", undefined]);
  });

  it("błąd odsłuchu znika, gdy ponowione nagranie zaczyna grać, a nie dopiero po jego końcu", async () => {
    const onPlay = vi.fn<ComponentProps<typeof MockTestSummaryScreen>["onPlay"]>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockImplementationOnce((_taskId, onStarted) => { onStarted?.(); return new Promise(() => {}); });
    renderKid(<MockTestSummaryScreen summary={summary} activity={null} detailsLoading={false} detailsError={false} onRetryDetails={vi.fn(async () => {})} onPlay={onPlay} onPractice={vi.fn(async () => {})} onChooseDeck={vi.fn(async () => {})} />);
    fireEvent.click(screen.getByRole("button", { name: "Posłuchaj" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Posłuchaj" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("uses the shared alert class instead of inline colour", async () => {
    renderKid(<MockTestSummaryScreen summary={summary} activity={null} detailsLoading={false} detailsError={false} onRetryDetails={vi.fn(async () => {})} onPlay={vi.fn(async () => { throw new Error("offline"); })} onPractice={vi.fn(async () => {})} onChooseDeck={vi.fn(async () => {})} onSwitchProfile={vi.fn(async () => {})} />);
    fireEvent.click(screen.getByRole("button", { name: "Posłuchaj" }));
    const alert = await screen.findByRole("alert");
    expect(alert.className).toContain("kid-alert");
    expect(alert.getAttribute("style")).toBeNull();
  });

  it.each([["training", "Twoje odpowiedzi są już zapisane."], ["mock_test", "Jeśli go zakończysz, reszta zadań będzie niesprawdzona."]] as const)(
    "says which deck is started and what ending it does (%s), below the illustration", (mode, consequence) => {
      renderKid(<SessionConflictScreen title="Dni tygodnia" mockTest={mode === "mock_test"} onResume={vi.fn(async () => {})} onClose={vi.fn(async () => {})} onBack={vi.fn(async () => {})} />);
      const info = screen.getByTestId("kid-conflict-info");
      const scene = document.querySelector("svg.kid-conflict-scene");
      expect(scene).toBeTruthy();
      expect(scene!.compareDocumentPosition(info) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(info.textContent).toBe(`Masz zaczęty zestaw: Dni tygodnia. ${consequence}`);
      expect(document.body.textContent).not.toMatch(/sesj/i);
      // „Wróć do niego” means nothing alone: the screen reader starts from the sentence that names the deck.
      expect(document.activeElement).toBe(info);
    });

  it("locks both conflict actions while one is under way and opens them again after a failure", async () => {
    let fail!: (error: Error) => void;
    const onResume = vi.fn(async () => {});
    renderKid(<SessionConflictScreen title="Dni tygodnia" mockTest={false} onResume={onResume} onClose={() => new Promise((_resolve, reject) => { fail = reject; })} onBack={vi.fn(async () => {})} />);
    const buttons = ["kid-conflict-resume", "kid-conflict-close"].map((id) => screen.getByTestId<HTMLButtonElement>(id));
    fireEvent.click(buttons[1]!);
    expect(buttons.map((button) => button.disabled)).toEqual([true, true]);
    fireEvent.click(buttons[0]!);
    expect(onResume).not.toHaveBeenCalled();
    await act(async () => { fail(new TypeError("fetch failed")); });
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(buttons.map((button) => button.disabled)).toEqual([false, false]);
  });

  it("marks both conflict actions like the end question and shows the cover instead of the scene", () => {
    renderKid(<SessionConflictScreen title="Dni tygodnia" mockTest={false} cover={<img alt="" src="/cover" />} onResume={vi.fn(async () => {})} onClose={vi.fn(async () => {})} onBack={vi.fn(async () => {})} />);
    const resumeIcon = screen.getByTestId("kid-conflict-resume").querySelector("svg");
    expect(resumeIcon?.getAttribute("data-icon")).toBe("arrow-right");
    expect(resumeIcon?.previousSibling?.textContent).toBe("Wróć do niego");
    const closeIcon = screen.getByTestId("kid-conflict-close").querySelector("svg");
    expect(closeIcon?.getAttribute("data-icon")).toBe("close");
    expect(closeIcon?.nextSibling?.textContent).toBe("Zakończ go i wybierz inny");
    expect(document.querySelector("img[src='/cover']")).toBeTruthy();
    expect(document.querySelector("svg.kid-conflict-scene")).toBeNull();
  });

  it.each([
    ["no connection", new TypeError("fetch failed"), "Nie ma internetu. Zaczekaj chwilę."],
    ["timeout", new KidTimeoutError(), "To trwa za długo. Spróbuj jeszcze raz."],
    ["server error", new KidApiError("internal", true), "Coś nie zadziałało. Spróbuj ponownie."],
  ] as const)("says what really happened: %s", async (_name, error, text) => {
    const reject = vi.fn(async () => { throw error; });
    const ok = vi.fn(async () => {});
    const said = async () => (await screen.findByRole("alert")).textContent;
    renderKid(<SessionConflictScreen title="Dni tygodnia" mockTest={false} onResume={reject} onClose={ok} onBack={ok} />);
    fireEvent.click(screen.getByTestId("kid-conflict-resume"));
    expect(await said()).toBe(text);
    cleanup();
    renderKid(<MockTestReadyScreen session={session} onStart={reject} onCancel={ok} />);
    fireEvent.click(screen.getByTestId("kid-mock-confirm"));
    expect(await said()).toBe(text);
    cleanup();
    renderKid(<MockTestSummaryScreen summary={summary} activity={null} detailsLoading={false} detailsError={false} onRetryDetails={ok} onPlay={ok} onPractice={reject} onChooseDeck={ok} />);
    fireEvent.click(screen.getByTestId("kid-mock-practice"));
    expect(await said()).toBe(text);
  });

  it("wires conflict resume and close", async () => {
    const onResume = vi.fn(async () => {});
    const onClose = vi.fn(async () => {});
    renderKid(<SessionConflictScreen title="Dni tygodnia" mockTest={false} onResume={onResume} onClose={onClose} onBack={vi.fn(async () => {})} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Wróć do niego" })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Zakończ go i wybierz inny" })); });
    expect(onResume).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("renders lesson mock answers and keeps practice callback available", () => {
    const props: ComponentProps<typeof LessonMockTestSummaryScreen> = {
      summary: {
        sessionId: id(1), deckId: id(3), state: "ended", complete: false, taskBudget: 2, answeredCount: 1,
        solutions: [{ taskId: id(5), objectiveId: "objective-1", titlePl: "Present Simple", exerciseType: "lesson_choice", prompt: "He ___ .", childAnswer: "play", correctAnswer: "plays", outcome: "incorrect" }],
      },
      activity: null, detailsLoading: true, detailsError: false,
      onRetryDetails: vi.fn(async () => {}), onPractice: vi.fn(async () => {}), onChooseDeck: vi.fn(async () => {}), onSwitchProfile: vi.fn(async () => {}),
    };
    const view = renderKid(<LessonMockTestSummaryScreen {...props} />);
    expect(screen.getByTestId("kid-lesson-mock-details-loading")).toBeTruthy();
    expect(screen.getByTestId("kid-lesson-mock-solution").textContent).toContain("play");
    expect(screen.getByTestId("kid-lesson-mock-solution").querySelector(".kid-mock-row__detail--answers")).toBeTruthy();
    expect(screen.getByTestId("kid-lesson-mock-solution").textContent).toContain("plays");
    const lessonRow = screen.getByTestId("kid-lesson-mock-solution");
    expect(lessonRow.getAttribute("data-status")).toBe("incorrect");
    expect(lessonRow.querySelector(".kid-mock-row__icon svg")).toBeTruthy();
    expect(lessonRow.querySelector('[data-testid="kid-lesson-mock-status"]')?.textContent).toBe("Do poprawy");
    expect(lessonRow.querySelector('[data-testid="kid-lesson-mock-status"] svg')).toBeNull();
    expect(document.querySelector('[data-kid-header="band"]')).toBeTruthy();
    expect(screen.getByTestId("kid-lesson-mock-practice").tagName).toBe("BUTTON");
    fireEvent.click(screen.getByTestId("kid-lesson-mock-practice"));
    expect(props.onPractice).toHaveBeenCalledOnce();
    view.rerender(<LessonMockTestSummaryScreen {...props} detailsLoading={false} detailsError />);
    expect(screen.getByRole("button", { name: "Spróbuj jeszcze raz" }).style.minHeight).toBe("48px");
  });

  it("tells a failed practice in the action area, above the buttons", async () => {
    const reject = vi.fn(async () => { throw new Error("500"); });
    renderKid(<LessonMockTestSummaryScreen activity={null} detailsLoading={false} detailsError={false}
      summary={{ sessionId: id(1), deckId: id(3), state: "completed", complete: true, taskBudget: 1, answeredCount: 0, solutions: [] }}
      onRetryDetails={vi.fn(async () => {})} onPractice={reject} onChooseDeck={vi.fn(async () => {})} />);
    fireEvent.click(screen.getByTestId("kid-lesson-mock-practice"));
    const alert = await screen.findByRole("alert");
    expect(alert.parentElement).toBe(document.querySelector(".kid-sticky-actions"));
    expect(alert.compareDocumentPosition(screen.getByTestId("kid-lesson-mock-practice")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("nie powtarza celu przy każdym pytaniu, a pary pokazuje w osobnych wierszach", () => {
    renderKid(<LessonMockTestSummaryScreen activity={null} detailsLoading={false} detailsError={false}
      summary={{ sessionId: id(1), deckId: id(3), state: "completed", complete: true, taskBudget: 1, answeredCount: 1, solutions: [
        { taskId: id(5), objectiveId: "o1", titlePl: "Fotosynteza", exerciseType: "lesson_match", prompt: "Połącz w pary.", outcome: "incorrect",
          childAnswer: "woda → liść\nświatło → korzeń", correctAnswer: "woda → korzeń\nświatło → liść" },
      ] }}
      onRetryDetails={vi.fn(async () => {})} onPractice={vi.fn(async () => {})} onChooseDeck={vi.fn(async () => {})} />);
    const row = screen.getByTestId("kid-lesson-mock-solution");
    expect(row.textContent).not.toContain("Fotosynteza");
    expect([...row.querySelectorAll(".kid-mock-answer--child > span")].map((line) => line.textContent)).toEqual(["woda → liść", "światło → korzeń"]);
    expect([...row.querySelectorAll(".kid-mock-answer--correct > span")].map((line) => line.textContent)).toEqual(["woda → korzeń", "światło → liść"]);
  });

  it("repeats the right answer only when the child wrote something else", () => {
    const solution = { objectiveId: "o1", titlePl: "Cel", exerciseType: "lesson_gap" as const, prompt: "He ___ .", correctAnswer: "plays" };
    renderKid(<LessonMockTestSummaryScreen activity={null} detailsLoading={false} detailsError={false}
      summary={{ sessionId: id(1), deckId: id(3), state: "completed", complete: true, taskBudget: 4, answeredCount: 3, solutions: [
        { ...solution, taskId: id(5), childAnswer: "plays ", outcome: "correct" },
        { ...solution, taskId: id(6), childAnswer: "Plays", outcome: "correct" },
        { ...solution, taskId: id(7), childAnswer: "play", outcome: "incorrect" },
        { ...solution, taskId: id(8), childAnswer: "", outcome: "skipped" },
      ] }}
      onRetryDetails={vi.fn(async () => {})} onPractice={vi.fn(async () => {})} onChooseDeck={vi.fn(async () => {})} />);
    expect(screen.getAllByTestId("kid-lesson-mock-solution").map((row) => row.textContent!.includes("Poprawna odpowiedź: plays"))).toEqual([false, true, true, true]);
    expect(screen.getAllByText(/^Twoja odpowiedź: /)).toHaveLength(4);
  });

  it("shows the school precision hint and objectives worth reviewing only when present", () => {
    const base: ComponentProps<typeof LessonMockTestSummaryScreen> = {
      summary: {
        sessionId: id(1), deckId: id(3), state: "completed", complete: true, taskBudget: 1, answeredCount: 1,
        solutions: [{ taskId: id(5), objectiveId: "o1", titlePl: "Fotosynteza", exerciseType: "lesson_open_answer", prompt: "Co to jest fotosynteza?", childAnswer: "Długa odpowiedź…", correctAnswer: "Roślina wytwarza cukry.", outcome: "correct", hintPl: "Dobrze! Następnym razem spróbuj krócej." }],
        reviewObjectives: [{ objectiveId: "o2", titlePl: "Skala mapy" }],
      },
      activity: null, detailsLoading: false, detailsError: false,
      onRetryDetails: vi.fn(async () => {}), onPractice: vi.fn(async () => {}), onChooseDeck: vi.fn(async () => {}), onSwitchProfile: vi.fn(async () => {}),
    };
    const view = renderKid(<LessonMockTestSummaryScreen {...base} />);
    expect(screen.getByTestId("kid-lesson-mock-hint").textContent).toBe("Dobrze! Następnym razem spróbuj krócej.");
    expect(screen.getByRole("region", { name: "Warto powtórzyć" }).textContent).toContain("Skala mapy");
    const { reviewObjectives: _omit, ...plain } = base.summary;
    view.rerender(<LessonMockTestSummaryScreen {...base} summary={{ ...plain, solutions: plain.solutions.map(({ hintPl: _hint, ...rest }) => rest) }} />);
    expect(screen.queryByTestId("kid-lesson-mock-hint")).toBeNull();
    expect(screen.queryByTestId("kid-lesson-mock-review")).toBeNull();
  });
});
