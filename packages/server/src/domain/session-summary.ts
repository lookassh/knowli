import type { SessionSummaryResults } from "@learning/contracts";
import { isVocabularySkill } from "./types";

export interface SummaryAssessment {
  itemId: string;
  target: string;
  skill: string;
  outcome: string;
  reason: string | null;
  independent: boolean;
}

/** Oceny w kolejności prób. Sukces jest faktem sesji, trudność jej ostatnim stanem. */
export function summarizeSessionAssessments(rows: readonly SummaryAssessment[]): SessionSummaryResults {
  const successes = { recall: new Set<string>(), spelling: new Set<string>() };
  const practice = new Map<string, { target: string; skills: Set<"recall" | "spelling"> }>();
  const practiced = new Set<string>();
  // O słowie decyduje pierwsza ocena rozpoznawania. `independent` oznacza tu pierwszą
  // próbę bez ujawnienia i z wyborem: reguła 300 s nie dotyczy słuchu i czytania.
  const recognizedAtOnce = new Map<string, boolean>();
  for (const row of rows) {
    const assessed = row.outcome === "correct" || row.outcome === "incorrect";
    // Bez powodu nieocenione jest tylko słowo wypowiedziane i zrozumiane, bez oceny samej wymowy.
    if (isVocabularySkill(row.skill) && (assessed || row.reason === null)) practiced.add(row.itemId);
    if (assessed && (row.skill === "listening" || row.skill === "reading") && !recognizedAtOnce.has(row.itemId)) {
      recognizedAtOnce.set(row.itemId, row.outcome === "correct" && row.independent);
    }
    if (row.skill !== "recall" && row.skill !== "spelling") continue;
    if (row.outcome === "correct" && row.independent) {
      successes[row.skill].add(row.itemId);
      practice.get(row.itemId)?.skills.delete(row.skill);
    } else if (row.outcome === "incorrect") {
      const item = practice.get(row.itemId) ?? { target: row.target, skills: new Set<"recall" | "spelling">() };
      item.skills.add(row.skill);
      practice.set(row.itemId, item);
    }
  }
  return {
    independentSuccesses: { recall: successes.recall.size, spelling: successes.spelling.size },
    practiceItems: [...practice].filter(([, item]) => item.skills.size > 0).map(([itemId, item]) => ({
      itemId, target: item.target,
      skills: (["recall", "spelling"] as const).filter(skill => item.skills.has(skill)),
    })),
    ...(practiced.size > 0 ? { recognition: {
      practicedWords: practiced.size, firstTryWords: [...recognizedAtOnce.values()].filter(Boolean).length,
    } } : {}),
  };
}
