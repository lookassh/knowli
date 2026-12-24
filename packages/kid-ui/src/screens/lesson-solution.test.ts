import { describe, expect, it } from "vitest";
import type { TaskDto } from "@learning/contracts";
import { lessonQuestion, missedTerms, mostlyRight, movedBlocks, solutionLocale, solutionRows } from "./lesson-solution";

type Prompt = TaskDto["prompt"];
const match: Prompt = {
  kind: "lesson_match", instructionPl: "Połącz.", contentLocale: "en-GB",
  left: [{ id: "l1", text: "I" }, { id: "l2", text: "She" }], right: [{ id: "r1", text: "am" }, { id: "r2", text: "is" }],
};
const cloze: Prompt = {
  kind: "lesson_cloze", instructionPl: "Uzupełnij.", contentLocale: "pl-PL",
  segments: [{ text: "Pająk ma " }, { gapId: "g1" }, { text: " nóg i " }, { gapId: "g2" }, { text: "." }],
  words: [{ id: "w1", text: "osiem" }, { id: "w2", text: "sieć" }, { id: "w3", text: "sześć" }],
};

describe("solutionRows", () => {
  it("pary: tylko pomyłki, w kolejności wyniku", () => {
    expect(solutionRows(match, [{ itemId: "l1", correct: true, correctTargetId: "r1" }, { itemId: "l2", correct: false, correctTargetId: "r2" }]))
      .toEqual([{ id: "l2", from: { text: "She", lang: "en-GB" }, to: [{ text: "is", fix: true }] }]);
  });

  it("luki: cały tekst, a wyróżnione są tylko poprawione słowa", () => {
    const rows = solutionRows(cloze, [{ itemId: "g1", correct: false, correctTargetId: "w1" }, { itemId: "g2", correct: true, correctTargetId: "w2" }])!;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.to.map((part) => part.text).join("")).toBe("Pająk ma osiem nóg i sieć.");
    expect(rows[0]!.to.filter((part) => part.fix).map((part) => part.text)).toEqual(["osiem"]);
  });

  it("brak wyniku, nieznany element albo inny typ zadania: null, czyli dotychczasowy tekst", () => {
    expect(solutionRows(match, undefined)).toBeNull();
    expect(solutionRows(match, [{ itemId: "l9", correct: false, correctTargetId: "r2" }])).toBeNull();
    expect(solutionRows(cloze, [{ itemId: "g1", correct: false, correctTargetId: "w1" }])).toBeNull();
    expect(solutionRows({ kind: "recall", prompt: "kot" }, [{ itemId: "l1", correct: true }])).toBeNull();
  });
});

describe("missedTerms", () => {
  const terms: Prompt = { kind: "lesson_keywords", instructionPl: "Wybierz.", prompt: "Czym?", minSelected: 2, maxSelected: 3, options: [{ id: "a", text: "osiem nóg" }, { id: "b", text: "sześć nóg" }, { id: "c", text: "ogród" }, { id: "d", text: "czułki" }] };
  const results = [{ itemId: "a", correct: true }, { itemId: "c", correct: false }, { itemId: "b", correct: true }, { itemId: "d", correct: true }];
  const text = (given?: string[]) => missedTerms(terms, results, given)?.[0]?.to.map((part) => part.text).join("");

  it("wymienia tylko pominięte pojęcia, w jednym wierszu", () => {
    expect(text(["a", "c"])).toBe("sześć nóg, czułki");
    expect(text(["a", "b", "c"])).toBe("czułki");
  });

  it("null, gdy nic nie zabrakło, nie znamy wyboru dziecka albo to inne zadanie", () => {
    expect(text(["a", "b", "c", "d"])).toBeUndefined();
    expect(text()).toBeUndefined();
    expect(missedTerms(match, results, ["a"])).toBeNull();
    expect(missedTerms(terms, undefined, ["a"])).toBeNull();
  });
});

describe("mostlyRight", () => {
  const cards = (kind: "lesson_match" | "lesson_keywords", ...right: boolean[]) => mostlyRight({ kind }, right.map((correct, index) => ({ itemId: `i${index}`, correct })));

  it("„Prawie!” dopiero powyżej połowy i tylko tam, gdzie dziecko rozstawia elementy", () => {
    expect(cards("lesson_match", true, true, false)).toBe(true);
    expect(cards("lesson_match", true, false)).toBe(false);
    expect(cards("lesson_match", false, false, true)).toBe(false);
    expect(cards("lesson_keywords", true, true, false)).toBe(false);
    expect(mostlyRight({ kind: "lesson_match" }, undefined)).toBe(false);
  });
});

describe("movedBlocks", () => {
  const order = (...texts: string[]): Prompt => ({ kind: "lesson_order", instructionPl: "Ułóż.", items: texts.map((text, index) => ({ id: `i${index}`, text })) });
  const moved = (prompt: Prompt, given: string[], solution: string) => movedBlocks(prompt, given, solution)?.solution.filter((segment) => segment.state === "pill").map((segment) => segment.text);

  it("jeden przestawiony klocek to jedno zaznaczenie, a zapis rozwiązania zostaje", () => {
    const prompt = order("on Monday", "we", "play");
    expect(moved(prompt, ["i1", "i0", "i2"], "On Monday, we play.")).toHaveLength(1);
    expect(movedBlocks(prompt, ["i1", "i0", "i2"], "On Monday, we play.")!.solution.map((segment) => segment.text).join("")).toBe("On Monday, we play.");
  });

  it("ostatni klocek ustawiony na początku: zaznaczony jest tylko on, a nie cała reszta", () => {
    expect(moved(order("he", "plays", "football", "today"), ["i3", "i0", "i1", "i2"], "He plays football today.")).toEqual(["today."]);
  });

  it("takie same klocki są zamienne, a klocek zaczynający się jak inny nie myli", () => {
    const twice = order("the", "dog", "sees", "the", "cat");
    expect(moved(twice, ["i3", "i2", "i1", "i0", "i4"], "the dog sees the cat")).toHaveLength(1);
    expect(moved(twice, ["i0", "i1", "i2", "i4", "i3"], "the dog sees the cat")).toHaveLength(1);
    expect(moved(order("a", "a cat", "sees"), ["i0", "i1", "i2"], "a cat sees a")).toEqual(["a"]);
  });

  it("bez zaznaczeń, gdy nie ma czego przestawić albo zaznaczona byłaby ponad połowa zdania", () => {
    expect(movedBlocks(order("the", "dog", "the", "cat"), ["i2", "i1", "i0", "i3"], "the dog the cat")).toBeNull();
    expect(movedBlocks(order("he", "plays", "football", "today"), ["i3", "i2", "i1", "i0"], "He plays football today.")).toBeNull();
  });

  it("wskazuje te same klocki w zdaniu dziecka i w rozwiązaniu, także przy powtórzonym słowie", () => {
    const prompt = order("the", "dog", "sees", "the", "cat");
    for (const given of [["i1", "i0", "i2", "i3", "i4"], ["i0", "i1", "i2", "i4", "i3"], ["i3", "i2", "i1", "i0", "i4"]]) {
      const result = movedBlocks(prompt, given, "the dog sees the cat")!;
      const textOf = (id: string) => (prompt.kind === "lesson_order" ? prompt.items : []).find((item) => item.id === id)?.text;
      expect(result.ids.map(textOf)).toEqual(result.solution.filter(({ state }) => state === "pill").map(({ text }) => text));
    }
    expect(movedBlocks(order("he", "plays", "football", "today"), ["i3", "i0", "i1", "i2"], "He plays football today.")!.ids).toEqual(["i3"]);
  });

  it("rozwiązanie z innych słów, brak odpowiedzi albo inny typ zadania: bez zaznaczeń", () => {
    expect(movedBlocks(order("we", "play"), ["i1", "i0"], "They play.")).toBeNull();
    expect(movedBlocks(order("we", "play"), ["i1", "i0"], "We play now.")).toBeNull();
    expect(movedBlocks(order("we", "play"), undefined, "We play.")).toBeNull();
    expect(movedBlocks({ kind: "recall", prompt: "kot" }, ["i1"], "cat")).toBeNull();
  });
});

describe("solutionLocale i lessonQuestion", () => {
  it("język rozwiązania bierze z zadania; polskie odpowiedzi słówek zostają bez oznaczenia", () => {
    expect(solutionLocale(cloze)).toBe("pl-PL");
    expect(solutionLocale({ kind: "lesson_open_answer", instructionPl: "O.", prompt: "Q", promptLocale: "pl-PL", answerLocale: "en-GB" })).toBe("en-GB");
    expect(solutionLocale({ kind: "lesson_calculation", instructionPl: "Oblicz.", prompt: "2 + 2" })).toBe("pl-PL");
    expect(solutionLocale({ kind: "lesson_error_fix", instructionPl: "Popraw.", statement: "He go." })).toBe("en-GB");
    expect(solutionLocale({ kind: "recall", prompt: "kot" })).toBe("en-GB");
    expect(solutionLocale({ kind: "spelling", prompt: "kot", contentLocale: "en-US" })).toBe("en-US");
    expect(solutionLocale({ kind: "reverse_recognition", prompt: "kot", options: [{ id: "a", text: "cat" }], contentLocale: "en-US" })).toBe("en-US");
    expect(solutionLocale({ kind: "reading", text: "cat", options: [{ id: "a", text: "kot" }], contentLocale: "en-GB" })).toBeUndefined();
  });

  it("pytanie zostaje przy ujawnieniu w lekcji i w słówkach, które dziecko pisze", () => {
    expect(lessonQuestion({ kind: "lesson_gap", instructionPl: "U.", stemWithGap: "He ___.", contentLocale: "en-GB" })).toEqual({ text: "He ___.", lang: "en-GB" });
    expect(lessonQuestion({ kind: "recall", prompt: "kot" })).toEqual({ text: "kot", lang: "pl-PL" });
    expect(lessonQuestion({ kind: "picture_recall", visual: { kind: "number", count: 4 } })).toBeNull();
  });
});
