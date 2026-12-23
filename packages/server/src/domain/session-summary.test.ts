import { describe, expect, it } from "vitest";
import { LEARNING_V1_POLICY } from "../policies/learning-v1";
import { evaluateChoice, evaluateNonAnswer } from "./evaluate";
import { resolveTaskAssistance } from "./task-assistance";
import type { EvaluationContext, ExerciseType } from "./types";
import { summarizeSessionAssessments, type SummaryAssessment } from "./session-summary";

function row(overrides: Partial<SummaryAssessment> = {}): SummaryAssessment {
  return { itemId: "monday", target: "Monday", skill: "recall", outcome: "correct", reason: null, independent: true, ...overrides };
}

describe("podsumowanie rzeczywistych wyników sesji", () => {
  it("liczy różne słowa osobno dla Recall i pisowni, bez sukcesów ze wsparciem", () => {
    expect(summarizeSessionAssessments([
      row(), row(), row({ skill: "spelling", outcome: "incorrect" }),
      row({ itemId: "tuesday", target: "Tuesday", independent: false }),
      row({ itemId: "tuesday", target: "Tuesday", skill: "spelling" }),
      row({ skill: "listening" }),
    ])).toEqual({
      independentSuccesses: { recall: 1, spelling: 1 },
      practiceItems: [{ itemId: "monday", target: "Monday", skills: ["spelling"] }],
      recognition: { practicedWords: 2, firstTryWords: 1 },
    });
  });

  it("dopiero późniejszy samodzielny sukces usuwa trudność danej umiejętności", () => {
    expect(summarizeSessionAssessments([
      row({ outcome: "incorrect" }), row({ skill: "spelling", outcome: "incorrect" }),
      row(), row({ skill: "spelling", independent: false }),
    ])).toEqual({
      independentSuccesses: { recall: 1, spelling: 0 },
      practiceItems: [{ itemId: "monday", target: "Monday", skills: ["spelling"] }],
      recognition: { practicedWords: 1, firstTryWords: 0 },
    });
    expect(summarizeSessionAssessments([
      row({ outcome: "incorrect" }), row(), row({ outcome: "incorrect" }),
    ]).practiceItems).toEqual([{ itemId: "monday", target: "Monday", skills: ["recall"] }]);
  });

  it("brak oceny nie tworzy trudności ani nie usuwa wcześniejszej", () => {
    expect(summarizeSessionAssessments([row({ outcome: "unassessed", reason: "technical" })])).toEqual({
      independentSuccesses: { recall: 0, spelling: 0 }, practiceItems: [],
    });
    expect(summarizeSessionAssessments([
      row({ outcome: "incorrect" }), row({ outcome: "unassessed" }),
    ]).practiceItems).toEqual([{ itemId: "monday", target: "Monday", skills: ["recall"] }]);
    expect(summarizeSessionAssessments([])).toEqual({
      independentSuccesses: { recall: 0, spelling: 0 }, practiceItems: [],
    });
  });
});

/** Ocena rozpoznawania z prawdziwych reguł domeny: numer próby, ujawnienia i liczba opcji. */
function recognized(itemId: string, answer: "right" | "wrong" | "dont_remember" | "skip", given: {
  exerciseType?: ExerciseType; attemptNumber?: number; optionCount?: number; disclosures?: ("audio_issued" | "hint_issued")[];
} = {}): SummaryAssessment {
  const exerciseType = given.exerciseType ?? "reading";
  const key = { exerciseType, target: itemId, acceptedAnswers: [], correctOptionId: "right" };
  const ctx: EvaluationContext = {
    receivedAt: "2026-12-23T10:00:00.000Z", policy: LEARNING_V1_POLICY, lastExposureAt: null, firstTry: (given.attemptNumber ?? 1) === 1,
    assistance: resolveTaskAssistance({ exerciseType, visibleLetterFragment: false,
      distinctChoiceCount: given.optionCount ?? 3, disclosureKinds: given.disclosures ?? [] }),
    previousSessionContactAt: null, timezone: "Europe/Warsaw",
  };
  const grade = answer === "right" || answer === "wrong" ? evaluateChoice(answer, key, ctx) : evaluateNonAnswer(answer, key, ctx);
  const [skill, result] = Object.entries(grade.skills)[0]!;
  return row({ itemId, target: itemId, skill, independent: result.independent, reason: result.reason ?? null,
    outcome: result.outcome === "unevaluated" ? "unassessed" : result.outcome });
}
const recognitionOf = (...rows: SummaryAssessment[]) => summarizeSessionAssessments(rows).recognition;

describe("rozpoznane od razu", () => {
  it("liczy różne słowa, a o słowie decyduje jego pierwsza ocena rozpoznawania", () => {
    expect(recognitionOf(
      recognized("cat", "right", { exerciseType: "listening", disclosures: ["audio_issued"] }), recognized("cat", "right"), recognized("cat", "wrong"),
      recognized("dog", "wrong"), recognized("dog", "right", { exerciseType: "listening" }),
      recognized("fox", "right", { exerciseType: "picture_recognition" }),
    )).toEqual({ practicedWords: 3, firstTryWords: 2 });
  });

  it.each([
    ["poprawiona próba", [recognized("cat", "wrong"), recognized("cat", "right", { attemptNumber: 2 })]],
    ["„Nie pamiętam”", [recognized("cat", "dont_remember")]],
    ["podpowiedź w zadaniu", [recognized("cat", "right", { disclosures: ["hint_issued"] })]],
    ["odsłuchany wzorzec przy czytaniu", [recognized("cat", "right", { disclosures: ["audio_issued"] })]],
    ["jedna opcja do wyboru", [recognized("cat", "right", { optionCount: 1 })]],
  ])("ćwiczone, ale nie od razu: %s", (_name, rows) => {
    expect(recognitionOf(...rows)).toEqual({ practicedWords: 1, firstTryWords: 0 });
  });

  it("pominięcie i ocena techniczna nie świadczą ani za, ani przeciw", () => {
    const technical = row({ itemId: "cat", skill: "reading", outcome: "unassessed", reason: "technical", independent: false });
    expect(recognitionOf(recognized("cat", "skip"), technical)).toBeUndefined();
    expect(recognitionOf(recognized("cat", "skip"), technical, recognized("cat", "right"))).toEqual({ practicedWords: 1, firstTryWords: 1 });
  });

  it("ćwiczone słowa obejmują pisanie i mówienie, ale nie są rozpoznaniem", () => {
    expect(recognitionOf(
      recognized("cat", "right"), row({ itemId: "dog", outcome: "incorrect" }), row({ itemId: "dog", skill: "spelling" }),
      // Wypowiedziane i zrozumiane słowo bez skalibrowanej oceny wymowy: ocena „unassessed” bez powodu.
      row({ itemId: "fox", skill: "pronunciation", outcome: "unassessed", independent: false }),
      row({ itemId: "owl", skill: "pronunciation", outcome: "unassessed", reason: "technical", independent: false }),
    )).toEqual({ practicedWords: 3, firstTryWords: 1 });
  });

  it("sesja bez odpowiedzi i lekcja nie mają tego pola", () => {
    expect(summarizeSessionAssessments([])).not.toHaveProperty("recognition");
    expect(summarizeSessionAssessments([row({ skill: "objective" })])).not.toHaveProperty("recognition");
  });
});
