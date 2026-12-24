import type { AttemptDto, TaskDto } from "@learning/contracts";
import { wordLocale } from "../exercises/word-locale";

type Prompt = TaskDto["prompt"];

/** Fragment wiersza rozwiązania; `fix` = to, co poprawia błąd dziecka. */
export interface SolutionPart {
  text: string;
  lang?: string | undefined;
  fix?: boolean;
}

/** `from` = element dziecka (para, grupa), do którego należy `to`; bez niego wiersz to samo rozwiązanie. */
export interface SolutionRow {
  id: string;
  from?: SolutionPart;
  to: SolutionPart[];
}

/** Język rozwiązania zadania; `undefined`, gdy odpowiedzią słówka jest polskie znaczenie. Typy lekcji bez pola w prompcie: szkoła po polsku, gramatyka po angielsku. */
export function solutionLocale(prompt: Prompt): string | undefined {
  if (prompt.kind === "reading" || prompt.kind === "listening" || prompt.kind === "picture_listening") return undefined;
  if ("contentLocale" in prompt && prompt.contentLocale) return prompt.contentLocale;
  switch (prompt.kind) {
    case "lesson_open_answer": return prompt.answerLocale ?? prompt.promptLocale ?? "en-GB";
    case "lesson_calculation":
    case "lesson_keywords":
    case "lesson_shorten": return "pl-PL";
    default: return "en-GB";
  }
}

/** Pytanie zadania z „Nie pamiętam” (w słówkach polskie słowo): zostaje nad ujawnionym rozwiązaniem, bo formularz jest wtedy schowany. */
export function lessonQuestion(prompt: Prompt): SolutionPart | null {
  switch (prompt.kind) {
    case "recall":
    case "spelling":
    case "letter_completion": return { text: prompt.prompt, lang: "pl-PL" };
    case "lesson_gap": return { text: prompt.stemWithGap, lang: prompt.contentLocale };
    case "lesson_error_fix":
    case "lesson_transform": return { text: prompt.statement, lang: "en-GB" };
    case "lesson_open_answer": return { text: prompt.prompt, lang: prompt.promptLocale ?? "en-GB" };
    case "lesson_calculation": return { text: prompt.prompt, lang: "pl-PL" };
    default: return null;
  }
}

/** Pary, grupy i luki z ponad połową dobrych elementów: panel mówi „Prawie!”, a ocena serwera zostaje. */
export function mostlyRight(prompt: Pick<Prompt, "kind">, results: AttemptDto["itemResults"]): boolean {
  return (prompt.kind === "lesson_match" || prompt.kind === "lesson_group" || prompt.kind === "lesson_cloze")
    && results !== undefined && results.filter((entry) => entry.correct).length * 2 > results.length;
}

/**
 * Wiersze rozwiązania z wyniku serwera (`itemResults`) i tekstów zadania. Pary i grupy: tylko
 * pomyłki (dobre elementy mają ✓ na ekranie); pojęcia: wszystkie właściwe; luki: cały tekst ze
 * wskazanymi poprawkami. `null` = brak pola albo nieznany element, więc zostaje sam tekst feedbacku.
 */
export function solutionRows(prompt: Prompt, results: AttemptDto["itemResults"]): SolutionRow[] | null {
  if (!results) return null;
  const targetOf = new Map(results.map((entry) => [entry.itemId, entry.correctTargetId]));
  const wrong = results.filter((entry) => !entry.correct);
  const textOf = (list: readonly { id: string; text: string }[], id: string | undefined) => list.find((entry) => entry.id === id)?.text;
  let rows: (SolutionRow | null)[];
  switch (prompt.kind) {
    case "lesson_match":
    case "lesson_group": {
      const [elements, targets] = prompt.kind === "lesson_match" ? [prompt.left, prompt.right] : [prompt.items, prompt.groups];
      rows = wrong.map(({ itemId, correctTargetId }) => {
        const [from, to] = [textOf(elements, itemId), textOf(targets, correctTargetId)];
        return from && to ? { id: itemId, from: { text: from, lang: prompt.contentLocale }, to: [{ text: to, fix: true }] } : null;
      });
      break;
    }
    case "lesson_keywords":
      rows = results.filter((entry) => entry.correct).map(({ itemId }) => {
        const text = textOf(prompt.options, itemId);
        return text ? { id: itemId, to: [{ text, fix: true }] } : null;
      });
      break;
    case "lesson_cloze": {
      const fixes = new Set(wrong.map((entry) => entry.itemId));
      const parts = prompt.segments.map((segment) => {
        const text = "gapId" in segment ? textOf(prompt.words, targetOf.get(segment.gapId)) : segment.text;
        return text ? { text, lang: prompt.contentLocale, ...("gapId" in segment && fixes.has(segment.gapId) ? { fix: true } : {}) } : null;
      });
      rows = [parts.every((part) => part !== null) ? { id: "text", to: parts } : null];
      break;
    }
    default: return null;
  }
  const known = rows.filter((row) => row !== null);
  return known.length > 0 && known.length === rows.length ? known : null;
}
