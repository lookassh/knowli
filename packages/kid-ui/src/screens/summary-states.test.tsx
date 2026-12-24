// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KidProfileDto, SessionSummaryDto } from "@learning/contracts";
import { cleanup, fireEvent, renderKid, screen } from "../test/render-kid";
import { SummaryScreen } from "./SummaryScreen";

afterEach(cleanup);

const profile: KidProfileDto = {
  childId: "10000000-0000-4000-8000-000000000001", displayName: "Ola", avatarKey: "cat", recordingMode: "hold", rewardPoints: 3,
};
const summary: SessionSummaryDto = {
  sessionId: "10000000-0000-4000-8000-000000000003", state: "completed", tasksIssued: 1, assessedTasksIssued: 1,
  endedAt: "2026-10-16T10:00:00.000Z", independentSuccesses: { recall: 1, spelling: 0 }, practiceItems: [],
};

const activityCases = [
  { name: "pending", activity: { status: "already_started" as const, pointsAwarded: 0, errorCode: null }, message: "Punkty z tej nauki są jeszcze liczone." },
  { name: "evaluated", activity: { status: "evaluated" as const, pointsAwarded: 5, approvedSeconds: 125, errorCode: null }, message: "Punkty: +5" },
  { name: "error", activity: { status: "error" as const, pointsAwarded: 0, errorCode: "model_timeout" as const }, message: "Punktów nie udało się policzyć." },
];

describe("summary screen states", () => {
  it.each(activityCases)("renders the $name result and usable summary actions", ({ activity, message }) => {
    const onChooseDeck = vi.fn();
    const onSwitchProfile = vi.fn();
    renderKid(<SummaryScreen summary={{ ...summary, activity }} profiles={[profile, { ...profile, childId: "10000000-0000-4000-8000-000000000002" }]} onChooseDeck={onChooseDeck} onSwitchProfile={onSwitchProfile} />);
    expect(screen.getByRole("main").getAttribute("data-kid-screen")).toBe("true");
    expect(screen.getByRole("status").textContent).toContain(message);
    expect(screen.getByTestId("kid-summary").tagName).toBe("H1");
    fireEvent.click(screen.getByTestId("kid-choose-deck"));
    fireEvent.click(screen.getByTestId("kid-switch-profile"));
    expect(onChooseDeck).toHaveBeenCalledTimes(1);
    expect(onSwitchProfile).toHaveBeenCalledTimes(1);
  });

  it("shows the avatar of the child who learned, hidden from the screen reader", () => {
    const props = { summary, profiles: [profile], onChooseDeck: vi.fn(), onSwitchProfile: vi.fn() };
    const view = renderKid(<SummaryScreen {...props} avatarKey="owl" />);
    const avatar = document.querySelector("svg[data-avatar]")!;
    expect(avatar.getAttribute("data-avatar")).toBe("owl");
    expect(avatar.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Na dziś koniec");
    view.rerender(<SummaryScreen {...props} />);
    expect(document.querySelector("svg[data-avatar='fallback']")).toBeTruthy();
  });

  it("renders a summary without activity as a kid screen and does not invent a reward", () => {
    renderKid(<SummaryScreen summary={summary} profiles={[profile]} onChooseDeck={vi.fn()} onSwitchProfile={vi.fn()} />);
    expect(screen.getByRole("main").getAttribute("data-kid-screen")).toBe("true");
    expect(screen.queryByTestId("kid-summary-reward")).toBeNull();
    expect(screen.queryByTestId("kid-switch-profile")).toBeNull();
  });

  it("renders recall and spelling counts as stat tiles with a separate number and label", () => {
    renderKid(<SummaryScreen summary={{ ...summary, independentSuccesses: { recall: 3, spelling: 1 } }} profiles={[profile]} onChooseDeck={vi.fn()} onSwitchProfile={vi.fn()} />);
    const recall = screen.getByTestId("kid-summary-recall");
    expect(recall.querySelector(".kid-stat__value")?.textContent).toBe("3");
    expect(recall.querySelector(".kid-stat__label")?.textContent).toBe("Z pamięci, bez pomocy");
    expect(recall.textContent).toContain("3 słowa");
    // Czytnik ekranu dostaje frazę „Etykieta: 3 słowa”: etykieta pierwsza w DOM, ukryty separator, potem liczba.
    expect(recall.textContent).toBe("Z pamięci, bez pomocy: 3 słowa");
    const spelling = screen.getByTestId("kid-summary-spelling");
    expect(spelling.querySelector(".kid-stat__value")?.textContent).toBe("1");
    expect(spelling.querySelector(".kid-stat__label")?.textContent).toBe("Napisane bez pomocy");
    expect(spelling.textContent).toContain("1 słowo");
  });

  it("shows only the tile with a positive count and no neutral hint", () => {
    renderKid(<SummaryScreen finished summary={{ ...summary, independentSuccesses: { recall: 2, spelling: 0 } }} profiles={[profile]} onChooseDeck={vi.fn()} onSwitchProfile={vi.fn()} />);
    expect(screen.getByTestId("kid-summary-recall")).toBeTruthy();
    expect(screen.queryByTestId("kid-summary-spelling")).toBeNull();
    expect(screen.queryByTestId("kid-summary-neutral")).toBeNull();
  });

  it("keeps the neutral hint and no tiles when there are no independent successes", () => {
    renderKid(<SummaryScreen summary={{ ...summary, independentSuccesses: { recall: 0, spelling: 0 } }} profiles={[profile]} onChooseDeck={vi.fn()} onSwitchProfile={vi.fn()} />);
    expect(screen.getByTestId("kid-summary-neutral")).toBeTruthy();
    expect(screen.queryByTestId("kid-summary-recall")).toBeNull();
    expect(screen.queryByTestId("kid-summary-spelling")).toBeNull();
    expect(document.querySelector(".kid-stat")).toBeNull();
  });

  const results = (over: Partial<SessionSummaryDto>, finished = true) => renderKid(<SummaryScreen finished={finished}
    summary={{ ...summary, independentSuccesses: { recall: 0, spelling: 0 }, ...over }} profiles={[profile]} onChooseDeck={vi.fn()} onSwitchProfile={vi.fn()} />);

  it("tells a child who only recognised words what went well", () => {
    results({ recognition: { practicedWords: 6, firstTryWords: 4 } });
    expect(screen.getByTestId("kid-summary-practiced").textContent).toBe("Ćwiczone słowa: 6");
    expect(screen.getByTestId("kid-summary-first-try").textContent).toBe("Rozpoznane od razu: 4 słowa");
    expect(screen.queryByTestId("kid-summary-neutral")).toBeNull();
  });

  it("shows no zero and no blame when nothing was recognised at once", () => {
    results({ recognition: { practicedWords: 6, firstTryWords: 0 } });
    expect(screen.getByTestId("kid-summary-practiced").textContent).toBe("Ćwiczone słowa: 6");
    expect(document.querySelector(".kid-stat")).toBeNull();
    expect(screen.getByTestId("kid-summary-neutral").textContent).toBe("Do następnego razu!");
    expect(screen.getByRole("main").textContent).not.toContain("0");
    // Najpierw wynik, potem pożegnanie.
    expect(screen.getByRole("main").textContent).toContain("Ćwiczone słowa: 6Do następnego razu!");
  });

  it("only says goodbye when no word was practised or the summary was frozen without the counts", () => {
    results({});
    expect(screen.queryByTestId("kid-summary-practiced")).toBeNull();
    expect(screen.getByTestId("kid-summary-neutral").textContent).toBe("Do następnego razu!");
  });

  it("says kindly that the time ran out, only when that ended the session", () => {
    const { unmount } = renderKid(<SummaryScreen timeLimitReached summary={summary} profiles={[profile]} onChooseDeck={vi.fn()} onSwitchProfile={vi.fn()} />);
    expect(screen.getByTestId("kid-summary-neutral").textContent).toBe("Czas nauki minął. Do następnego razu!");
    unmount();
    // Sam zapis serwera nie wystarcza: dziecko mogło zakończyć samo.
    results({ timeLimitReached: true }, false);
    expect(screen.getByTestId("kid-summary-neutral").textContent).toBe("Do następnego razu!");
  });

  it.each([[1, "1 słowo"], [2, "2 słowa"], [5, "5 słów"], [12, "12 słów"], [22, "22 słowa"]])("uses the right plural for %i", (n, text) => {
    results({ recognition: { practicedWords: n, firstTryWords: n }, independentSuccesses: { recall: n, spelling: n } });
    expect([...document.querySelectorAll(".kid-stat__figure")].map(figure => figure.textContent)).toEqual([text, text, text]);
  });

  it.each([[1, "Wrócimy do tego słowa."], [3, "Wrócimy do tych słów."]])("promises to come back to %i word(s)", (n, text) => {
    results({ practiceItems: Array.from({ length: n }, (_, i) => ({ itemId: `10000000-0000-4000-8000-00000000010${i}`, target: `word-${i}`, skills: ["recall" as const] })) });
    expect(screen.getByTestId("kid-summary-practice").querySelector("p")?.textContent).toBe(text);
  });

  it("celebrates only a finished session", () => {
    const props = { summary: { ...summary, independentSuccesses: { recall: 0, spelling: 0 } }, profiles: [profile], onChooseDeck: vi.fn(), onSwitchProfile: vi.fn() };
    const view = renderKid(<SummaryScreen {...props} finished />);
    expect(screen.getByTestId("kid-summary").textContent).toBe("Gotowe!");
    expect(screen.getByTestId("kid-celebration")).toBeTruthy();
    view.rerender(<SummaryScreen {...props} finished={false} />);
    expect(screen.getByTestId("kid-summary").textContent).toBe("Na dziś koniec");
    expect(screen.getByTestId("kid-summary-neutral").textContent).toBe("Do następnego razu!");
    expect(screen.queryByTestId("kid-celebration")).toBeNull();
  });

  it("says goodbye calmly next to the results of a session ended early", () => {
    renderKid(<SummaryScreen summary={summary} profiles={[profile]} onChooseDeck={vi.fn()} onSwitchProfile={vi.fn()} />);
    expect(screen.getByTestId("kid-summary").textContent).toBe("Na dziś koniec");
    expect(screen.getByTestId("kid-summary-neutral").textContent).toBe("Do następnego razu!");
    expect(screen.getByTestId("kid-summary-recall")).toBeTruthy();
  });

  it("names the main action after where it leads and moves the focus to the heading", () => {
    renderKid(<SummaryScreen summary={summary} profiles={[profile]} onChooseDeck={vi.fn()} onSwitchProfile={vi.fn()} />);
    const choose = screen.getByRole("button", { name: "Wybierz zestaw" });
    expect(choose.getAttribute("data-variant")).toBe("filled");
    // Dziecko, które nie czyta, rozpoznaje akcję po ikonie; ta sama stoi przy pustej liście zestawów.
    expect(choose.querySelector("svg")?.getAttribute("data-icon")).toBe("book");
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  });

  it("uses the band header as the first child of the screen", () => {
    renderKid(<SummaryScreen summary={summary} profiles={[profile]} onChooseDeck={vi.fn()} onSwitchProfile={vi.fn()} />);
    expect(screen.getByRole("main").firstElementChild?.getAttribute("data-kid-header")).toBe("band");
  });

  it("przy temacie mówi, ile poszło dobrze za pierwszym razem, a zera nie pokazuje", () => {
    renderKid(<SummaryScreen
      summary={{ ...summary, practiceItems: [], objectives: [
        { objectiveId: "a", titlePl: "Skala mapy", practiced: 6, correct: 4 },
        { objectiveId: "b", titlePl: "Legenda", practiced: 2, correct: 0 },
      ] }}
      profiles={[profile]} onChooseDeck={vi.fn()} onSwitchProfile={vi.fn()} />);
    const [scale, legend] = screen.getAllByTestId("kid-summary-objective");
    expect(scale!.textContent).toBe("Skala mapyDobrze za pierwszym razem: 4");
    expect(legend!.textContent).toBe("Legenda");
  });

  const lesson = (practiced: number[]) => ({
    assessedTasksIssued: 8, objectives: practiced.map((n, i) => ({ objectiveId: `o${i}`, titlePl: `Temat ${i}`, practiced: n, correct: 0 })),
  });

  it("ukończonej lekcji mówi, co zostało zrobione", () => {
    results(lesson([6, 2]));
    expect(screen.getByTestId("kid-summary-neutral").textContent).toBe("Wszystkie zadania zrobione!");
    expect(screen.getByRole("main").textContent).not.toContain("Do następnego razu!");
  });

  it.each([
    { name: "przerwana", over: lesson([6, 2]), finished: false },
    { name: "z pominiętym zadaniem", over: lesson([5, 2]), finished: true },
    { name: "bez ocenionej odpowiedzi", over: { assessedTasksIssued: 0, objectives: [] }, finished: true },
    { name: "słówka", over: { recognition: { practicedWords: 6, firstTryWords: 0 } }, finished: true },
  ])("nie mówi „wszystkie”, gdy to nieprawda: $name", ({ over, finished }) => {
    results(over, finished);
    expect(screen.getByTestId("kid-summary-neutral").textContent).toBe("Do następnego razu!");
  });

  it("renders practice items and lesson objectives as named lists", () => {
    renderKid(<SummaryScreen
      summary={{
        ...summary,
        practiceItems: [{ itemId: "10000000-0000-4000-8000-000000000101", target: "cat", skills: ["recall", "spelling"] }],
        objectives: [
          { objectiveId: "10000000-0000-4000-8000-000000000201", titlePl: "-s w 3. osobie" },
          { objectiveId: "10000000-0000-4000-8000-000000000202", titlePl: "have got" },
        ],
      } as SessionSummaryDto}
      profiles={[profile]} onChooseDeck={vi.fn()} onSwitchProfile={vi.fn()} />);
    const practice = screen.getByRole("list", { name: "Jeszcze poćwiczymy" });
    expect(practice.querySelectorAll("li")).toHaveLength(1);
    expect(practice.textContent).toContain("cat");
    expect(practice.textContent).toContain("z pamięci, pisanie");
    const objectives = screen.getByRole("list", { name: "Dziś ćwiczyliśmy" });
    expect(objectives.querySelectorAll("li")).toHaveLength(2);
    expect(screen.getAllByTestId("kid-summary-objective")).toHaveLength(2);
    // Cele lekcji nie są wynikiem: neutralna ikona książki, nie znacznik sukcesu.
    for (const row of screen.getAllByTestId("kid-summary-objective")) {
      const icon = row.querySelector("svg.kid-summary-row-icon");
      expect(icon).toBeTruthy();
      expect(icon!.innerHTML).toContain("M4 5.5A2.5");
      expect(icon!.innerHTML).not.toContain("m5 12 4 4L19 6");
    }
  });
});
