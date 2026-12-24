import type { AttemptDto, SpellingDiffSegmentDto, TaskDto } from "@learning/contracts";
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
 * Klocki układania, które trzeba przestawić: `ids` w zdaniu dziecka i `pill` w rozwiązaniu. To klocki spoza najdłuższego ciągu,
 * który dziecko ma już w dobrej kolejności. Miejsca bierze z tekstu serwera (`solution`). `null`, gdy ten tekst nie
 * składa się z klocków zadania (inny zatwierdzony wariant) albo zaznaczona byłaby ponad połowa z nich.
 */
export function movedBlocks(prompt: Prompt, given: readonly string[] | undefined, solution: string | undefined): { solution: SpellingDiffSegmentDto[]; ids: string[] } | null {
  if (prompt.kind !== "lesson_order" || given === undefined || solution === undefined) return null;
  // Klocki nie mają kropki końcowej ani wielkiej litery z początku zdania.
  const plain = (text: string) => text.toLowerCase().replace(/[.,!?…;:]+(?=\s|$)/gu, "").trim();
  const words = solution.trim().split(/\s+/u);
  const place = (from: number, left: readonly string[]): string[][] | null => {
    if (left.length === 0) return from === words.length ? [] : null;
    for (const block of new Set(left)) {
      const part = words.slice(from, from + block.split(/\s+/u).length);
      if (plain(part.join(" ")) !== block) continue;
      const rest = place(from + part.length, left.filter((_, index) => index !== left.indexOf(block)));
      if (rest !== null) return [part, ...rest];
    }
    return null;
  };
  const textOf = new Map(prompt.items.map((item) => [item.id, plain(item.text)]));
  const parts = place(0, [...textOf.values()])?.map((part) => part.join(" "));
  if (!parts) return null;
  // Najdłuższy wspólny podciąg: `best[i]` to pary (miejsce rozwiązania, klocek) dla pierwszych `i` klocków dziecka.
  type Match = { index: number; id: string };
  let best: Match[][] = Array.from({ length: given.length + 1 }, () => []);
  for (const [index, text] of parts.entries()) {
    const next: Match[][] = [[]];
    for (const [at, id] of given.entries()) {
      const [without, before] = [best[at + 1]!, next[at]!];
      next.push(textOf.get(id) === plain(text) ? [...best[at]!, { index, id }] : before.length > without.length ? before : without);
    }
    best = next;
  }
  const kept = new Set(best.at(-1)!.map(({ index }) => index));
  const keptIds = new Set(best.at(-1)!.map(({ id }) => id));
  const moved = parts.length - kept.size;
  if (moved === 0 || moved * 2 > parts.length) return null;
  const segments = parts.flatMap((text, index) => {
    const segment: SpellingDiffSegmentDto = { text, state: kept.has(index) ? "plain" : "pill" };
    return index === 0 ? [segment] : [{ text: " ", state: "plain" as const }, segment];
  });
  return { solution: segments, ids: given.filter((id) => !keptIds.has(id)) };
}

/** Właściwe pojęcia, których dziecko nie wybrało, w jednym wierszu; `null`, gdy nic nie zabrakło albo nie znamy jego wyboru. */
export function missedTerms(prompt: Prompt, results: AttemptDto["itemResults"], given: readonly string[] | undefined): SolutionRow[] | null {
  if (prompt.kind !== "lesson_keywords" || !results || !given) return null;
  const missed = results.filter((entry) => entry.correct && !given.includes(entry.itemId));
  const texts = missed.flatMap(({ itemId }) => prompt.options.find((option) => option.id === itemId)?.text ?? []);
  if (texts.length === 0 || texts.length !== missed.length) return null;
  return [{ id: "missed", to: texts.flatMap((text, index) => [...(index === 0 ? [] : [{ text: ", " }]), { text, fix: true }]) }];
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
