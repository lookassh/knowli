# Pisanie w dodatkowych sesjach — plan wdrożenia

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gdy planer nie ma nic należnego ani nowego, czytające dziecko w co drugim zadaniu uzupełnia litery zamiast tylko rozpoznawać słowo.

**Architecture:** Zmiana mieści się w ostatnim kroku czystej funkcji `selectTask`. Moduł sesji podaje jej liczbę dotychczasowych zadań z literami, a materializacja dostaje wybór maski. Granica transakcji (start sesji), API, DTO, baza i Kid UI bez zmian.

**Tech Stack:** TypeScript strict, Vitest, PostgreSQL (testy integracyjne w Dockerze).

**Spec:** `docs/superpowers/specs/2026-12-24-extra-practice-letters-design.md`

## Global Constraints

- Tylko powody `filler-practice` i `extra-practice` w zestawie standardowym; wcześniejsze kroki planera bez zmian.
- Bez migracji, nowych zapytań, zmian API, DTO, Kid UI, tekstów i zależności.
- Domena bez losowości, zegara i env; dokumentacja i nazwy testów po polsku, identyfikatory po angielsku.
- Commit kończy linia `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Bez push.

## Review Focus

1. Dwa słowa albo prawie cały zestaw opanowany: każde słowo dostaje litery (Zadanie 2, przebieg 4 × 20).
2. Słowo dopiero poznane, bez pierwszego przypominania: nie dostaje liter (Zadanie 2).
3. Słowo zarezerwowane dla należnego sprawdzenia: litery go nie zdradzają (Zadanie 2).
4. Słowo jednoliterowe i dwuliterowe: zawsze jest co najmniej jedna luka (Zadanie 1).
5. Dobre uzupełnienie liter nie zmienia serii ani terminu powtórki (Zadanie 3).

---

### Zadanie 1: Druga maska liter

**Files:**
- Modify: `packages/server/src/domain/letter-fragment.ts`, `packages/server/src/domain/task-materialization.ts`, `packages/server/src/domain/scheduler.ts` (tylko pole w `TaskPlan`)
- Test: `packages/server/src/domain/letter-fragment.test.ts`, `packages/server/src/domain/task-materialization.test.ts`

**Interfaces:**
- Produces: `buildLetterFragment(target: string, alternate = false): string`; opcjonalne `alternateLetters?: boolean` w `TaskPlan`, dopisane do `Pick` w `TaskContentInput.plan`.

- [ ] **Krok 1: Testy, które nie przechodzą**

```ts
it("odwrotna maska ukrywa drugą połowę liter", () => {
  expect(buildLetterFragment("Monday", true)).toBe("_o_d_y");
  expect(buildLetterFragment("red", true)).toBe("_e_");
  expect(buildLetterFragment("Hi", true)).toBe("_i");
  expect(buildLetterFragment("A", true)).toBe("_");
  expect(buildLetterFragment("New York!", true)).toBe("_e_ _o_k!");
});
```

W tabeli `task-materialization.test.ts` obok „letter completion” wiersz „letter completion, odwrotna maska”: `plan: { exerciseType: "letter_completion", alternateLetters: true }`, `fragment: "_o_d_y"`, ten sam klucz odpowiedzi.

- [ ] **Krok 2:** `corepack pnpm vitest run packages/server/src/domain/letter-fragment.test.ts packages/server/src/domain/task-materialization.test.ts` → oba nowe przypadki FAIL.
- [ ] **Krok 3: Implementacja.** W `maskWord` pętla zaczyna od `0` przy `alternate`, inaczej od `1`; słowo jednoliterowe jak dziś. Materializacja przekazuje `plan.alternateLetters`.
- [ ] **Krok 4:** to samo polecenie → PASS.
- [ ] **Krok 5: Commit** `feat: druga maska liter w uzupełnianiu`.

### Zadanie 2: Litery w ostatnim kroku planera

**Files:**
- Modify: `packages/server/src/domain/scheduler.ts` (krok 6 w `selectTask`, `ScheduleCandidate`)
- Test: `packages/server/src/domain/scheduler.test.ts`

**Interfaces:**
- Consumes: `TaskPlan.alternateLetters?: boolean` z Zadania 1.
- Produces: `ScheduleCandidate.letterCompletionCount?: number` (brak = 0).

- [ ] **Krok 1: Testy, które nie przechodzą**, w bloku `selectTask — extra-practice`. Kandydaci: `startedCandidate` z `introducedSkills: { recall: true, pronunciation: true }`; pary „Thursday”/„Friday”.
  - „nieparzysty slot daje uzupełnianie liter”: `nextOrdinal: 1` → `toMatchObject({ exerciseType: "letter_completion", reason: "extra-practice", assessed: true, alternateLetters: false, revealsTargetKeys: [KEY_THURSDAY] })`; ten sam kandydat z `usedThisSession: 1` → `reason: "filler-practice"`.
  - „wybiera słowo z najmniejszą liczbą liter i odwraca maskę”: liczniki 2 i 1 → `rev-b`, `alternateLetters: true`.
  - „parzyste sloty dają słuch i tekst na zmianę”: `nextOrdinal` 0 → `listening`, 2 → `reading`, 4 → `listening`.
  - „bez wprowadzonego przypominania zostaje rozpoznawanie jak dziś”: `introducedSkills.recall: false`, `nextOrdinal` 1 → `reading`, 2 → `listening`.
  - „nieczytający nie dostaje liter”: `canRead: false`, `nextOrdinal: 1` → `exerciseType: "listening"`.
  - „słowo zarezerwowane nie dostaje liter”: `reservedTargetKeys: [KEY_THURSDAY]`, `nextOrdinal: 1` → `itemRevisionId: "rev-b"`.
  - `it.each([[2, 0], [6, 0], [10, 0], [10, 8], [20, 0], [26, 0]])` „4 sesje po 20 zadań: %i słów, w tym %i opanowanych — litery po równo”: pętla woła `selectTask` i aktualizuje `usedThisSession`, `practiceMix`, `readingDirections`, `lastUsedOrdinal`, `letterCompletionCount`, a między sesjami zeruje liczniki sesji i przepisuje `lastContactAt` z czasu ostatniego zadania słowa. Asercje: 40 zadań z literami; `min(liczników) > 0`; `max − min ≤ 1`.
- [ ] **Krok 2:** `corepack pnpm vitest run packages/server/src/domain/scheduler.test.ts` → nowe testy FAIL (poza trzema opisującymi stan bez zmian).
- [ ] **Krok 3: Implementacja** przed pętlą kroku 6:

```ts
const letterTarget = capabilities.exerciseTypes.includes("letter_completion")
  ? practicePool(input.candidates, input)
      .filter((candidate) => candidate.introducedSkills.recall && !reserved.has(keyOfCandidate(candidate)))
      .sort((a, b) => (a.letterCompletionCount ?? 0) - (b.letterCompletionCount ?? 0))[0]
  : undefined;
```

Przy `letterTarget` i nieparzystym `nextOrdinal` zwraca zadanie z testu 1; `alternateLetters` to nieparzystość licznika. Świeże słowo w pętli rozpoznawania: `input.nextOrdinal % (letterTarget ? 4 : 2) === 0`. Komentarz kroku 6 mówi też o literach i o tym, że widoczne litery są wsparciem, więc nie budują serii.
- [ ] **Krok 4:** to samo polecenie, potem `corepack pnpm vitest run packages/server/src/domain` → PASS.
- [ ] **Krok 5: Commit** `feat: co drugie dodatkowe zadanie to uzupełnianie liter`.

### Zadanie 3: Licznik z historii, test na bazie i dokumentacja

**Files:**
- Modify: `packages/server/src/modules/learning/sessions.ts` (`planNextTask`), `docs/SPEC.md` §12.7 i §17, `docs/architecture.md` §9.3
- Test: `tests/integration/sessions.test.ts` (blok „ćwiczenie zestawu w dowolnym momencie”)

**Interfaces:**
- Consumes: `ScheduleCandidate.letterCompletionCount?: number`.

- [ ] **Krok 1: Test integracyjny, który nie przechodzi:** „dodatkowe sesje dają litery kolejnym słowom i nie ruszają postępu”.
  - 4 słowa z `DAY_ITEMS`, `sessionTaskBudget: 4`, bez mikrofonu. Sesje z poprawnymi odpowiedziami powtarzane, aż każde z 4 słów ma odpowiedziane zadanie `recall` (limit 12 sesji, inaczej test pada). Ten sam zegar, więc nic nie staje się należne; jeśli zegar testu trzeba przesuwać, to najwyżej o minuty.
  - Dwie kolejne sesje: każda ma dokładnie 2 zadania `letter_completion`; razem obejmują 4 różne `item_revision_id`.
  - Zrzut `skill_version_id, status, independent_success_streak, next_review_at` dla `recall` i `spelling` przed tymi sesjami i po nich: `toEqual`.
- [ ] **Krok 2:** `corepack pnpm test:integration tests/integration/sessions.test.ts` → nowy test FAIL na „4 różne”, bo bez licznika obie sesje wybierają według samej kolejki. Gdyby przeszedł, zmienić liczbę słów albo budżet tak, by pilnował licznika.
- [ ] **Krok 3: Implementacja.** `inArray` w `introRows` dostaje `"letter_completion"`; mapa licznika na rewizję zlicza te wiersze oraz sloty `plannedPrefix` z tym typem, przed `continue` pomijającym powody inne niż `stage-introduction`. Kandydat dostaje `letterCompletionCount`. Wiersz `letter_completion` nie ustawia flag wprowadzenia.
- [ ] **Krok 4:** to samo polecenie oraz `corepack pnpm test:integration tests/integration/attempts.test.ts` i `tests/integration/training-session-plan.test.ts` → PASS. Istniejącego testu nie osłabiać; jeśli zakładał samo rozpoznawanie, zmiana musi wynikać ze specu.
- [ ] **Krok 5: Dokumentacja**, z datą 2026-12-24. SPEC §12.7: litery także w dodatkowych sesjach czytających, dwie maski na zmianę, poprawka po wsparciu zawsze z pierwszą. SPEC §17: dodatkowe ćwiczenie to dla czytających na zmianę rozpoznawanie i litery (słowa po pierwszym przypominaniu), bez wpływu na postęp. Architektura §9.3, akapit „Zestaw można ćwiczyć w dowolnym momencie”: reguły 2–5 specu i źródło licznika.
- [ ] **Krok 6: Commit** `feat: licznik zadań z literami w planie sesji` (z dokumentacją).

### Zadanie 4: Sprawdzenie całości

- [ ] `corepack pnpm check` → PASS.
- [ ] `corepack pnpm test:integration` → PASS.
- [ ] `corepack pnpm test:e2e:shards` → PASS. Jeśli `driveUntil` w `tests/e2e/kid-flow.spec.ts` trafi na litery, dopisać obsługę `kid-letter-input` i powtórzyć.
- [ ] Trzej niezależni krytycy na gałęzi, poprawki, `/ponytail:ponytail-review`, potem PR do scalenia przez właściciela. W opisie: MCP bez zmiany kontraktu, `correctNotIndependent` wzrośnie; wynik na prawdziwym urządzeniu niesprawdzony.
