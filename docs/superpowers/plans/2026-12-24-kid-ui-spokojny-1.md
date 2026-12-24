# „Spokojny” 1: ekran zadania i wynik — plan wdrożenia

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Podczas pytania nic się nie rusza i wyróżnia się jedna rzecz, a po odpowiedzi jeden spokojny znak pokazuje wynik.

**Architecture:** Zmiana jest tylko w prezentacji `packages/kid-ui`: tokeny ruchu, komponenty wspólne i CSS. Ekran nadal bierze wynik z `optionOutcomes`, `itemResults` i `shownTone`; klient niczego nie ocenia. Transakcji, API, DTO, MCP i nowych zależności brak.

**Tech Stack:** React 19.2, Motion (`m.*`, `LazyMotion`), CSS Modules, Vitest, Playwright.

**Spec:** `_bmad-output/specs/spec-spokojny-kid-ui/SPEC.md` z companionami, historyjka 1 ze `stories.yaml`. Identyfikatory AC odsyłają do `acceptance-scenarios.md`, kolory do sekcji 2 `visual-rules.md`.

## Global Constraints

- RED → GREEN: najpierw test, uruchomiony i czerwony z właściwego powodu, potem kod. Raport zadania cytuje obie próby.
- Zmieniaj tylko `packages/kid-ui`, testy i dokumenty z zadania 7. `messages.ts` nie wymaga zmian.
- Kolejność zadań, ponowienia, odsłuchy, fokus, blokada drugiego stuknięcia i liczenie postępu zostają bez zmian.
- Animuj tylko `transform` i `opacity`, przez Motion. Liczby ruchu stoją wyłącznie w `motion/kid-motion.ts`.
- Literały koloru, rozmiaru i promienia tylko w bloku tokenów `styles.css`. `vh`/`vw` jako `calc(N * var(--kid-vh))`.
- Żaden stan nie zmienia prostokąta opcji, bloku ani obrazka o więcej niż 1 px.
- Zwierzak, dymek, głośnik, „?” i tokeny `--kid-task-*` zostają. Tabel `BASELINE` i `SIZES` w `kid-task-size.spec.ts` nie wolno zmieniać.
- `SpeechRecordButton` wygląda i działa jak dziś. `CelebrationBurst` na ekranie końca, `ScreenTransition` oraz wejścia kart na liście, profilach i końcu zostają do historyjki 3.
- Test opisujący stary wygląd dostaje następcę sprawdzającego to samo miejsce, kontrast lub dostępność. Nie luzuj progów.
- Komentarze i komunikaty jak w sąsiednim kodzie. Po zadaniu żaden nieużywany token, props ani styl nie zostaje.
- Pracuj tylko w tym worktree, z jego katalogu głównego. Commituj lokalnie; nie wypychaj.

Komendy (Bash):

- jednostkowe: `corepack pnpm vitest run --config vitest.unit.config.ts <pliki>`
- typy: `corepack pnpm typecheck`
- E2E: `corepack pnpm build && UMIEM_E2E_SKIP_BUILD=1 corepack pnpm exec playwright test --project=mocked <spece>`

## Review Focus

1. Odświeżenie ekranu po wyniku, np. odsłuch zdania w panelu, nie uruchamia pulsu drugi raz. → zadanie 3
2. Wymuszone kolory systemu: po zniknięciu ramek nadal widać granice opcji, zaznaczenie i czekanie na wynik. → zadania 3 i 6
3. Kafelek, który sam jest kolorem, zostaje po wyniku w pełnym kolorze, a ✓ i ✕ są na nim czytelne. → zadanie 3
4. Sesja, której liczba zadań rośnie albo którą wznowiono: linia nie cofa się poniżej zera, nie przekracza pełnej i nie znika przy nieznanej liczbie. → zadanie 2
5. Długa odpowiedź w kilku wierszach: przekreślenie i ✕ nie zasłaniają słów, a tekst nie dostaje nowego wiersza po wyniku. → zadanie 3

---

### Task 1: Spokojny ruch

**Files:**
- Modify: `packages/kid-ui/src/motion/kid-motion.ts`, `motion/TaskTransition.tsx`, `components/ActionButton.tsx`, `AnswerGrid.tsx`, `LessonBlockButton.tsx`, `WordChoiceButton.tsx`, `ProfileChoiceButton.tsx`, `LetterField.tsx`, `AnswerSegments.tsx`, `OutcomeMark.tsx`, `exercises/LetterCompletionView.tsx`, `screens/AnswerFeedback.tsx`, `SpeechFeedbackCard.tsx`, `LearnScreen.tsx` (tylko `idleNudge`)
- Test: `packages/kid-ui/src/motion/kid-motion.test.ts`, `tests/e2e/kid-motion.spec.ts`

**Interfaces:**
- Produces w `kid-motion.ts`:
  - `kidTapScale = 0.97` — jedyna skala dotknięcia; `kidTileTapScale` znika
  - `kidTaskInitial`, `kidTaskEnter`, `kidTaskExitTarget` — tylko `opacity`; `kidTaskTransition = { duration: 0.18, ease: "easeOut" }`, `kidTaskExit = { duration: 0.12, ease: "easeIn" }`
  - `kidCorrectPulse = { scale: [0.96, 1.04, 1] }`, `kidCorrectPulseTransition = { duration: 0.42, ease: "easeOut", times: [0, 0.5, 1] }`
  - `kidFade*` (180 ms) to wspólne pojawianie się znaków, tytułów, liter i panelu
- Produces: `SpellingPill({ segment, variant })` — bez `index` i `animation`, zwykły nieruchomy `span`
- Znikają: `idleNudge`, `data-idle-nudge`, `kidIdleBreath*`, `kidLetterPop*`, `kidFeedbackTitle*`, `kidOutcomeShake*`. `kidListenFailWobbleTransition` dostaje własne liczby (dzisiejsze: 0,55 s, `easeOut`, `times` `[0, 0.35, 0.6, 0.8, 1]`) i nie zależy już od `kidWrongIcon*`.

- [ ] **Step 1: Testy jednostkowe tokenów** w `kid-motion.test.ts` (AC-13, AC-14): dokładne wartości z „Produces”; ani jeden klucz `x`, `y`, `scale`, `rotate` w tokenach `kidTask*` i `kidFade*`. Usuń przypadki tokenów, które znikają.
- [ ] **Step 2: Testy E2E** w `kid-motion.spec.ts`:
  - `task switch only fades` (AC-10): dzisiejsze próbkowanie klatek, `maxShift` `toBe(0)`, krycie w trakcie `< 1`, wychodzący panel `inert`
  - `nothing moves while a question waits` (AC-09): `reading`, `picture_listening` po zakończonym nagraniu i `recall`; po ustaniu wejścia próbkuj co 100 ms przez 10 s `getBoundingClientRect`, `transform` i `opacity` wszystkich elementów `.kid-learning *`; każdy ma jedną wartość przez cały czas
  - `a typed letter appears without growing` (AC-14): po wpisaniu litery w `letter_completion` żadna klatka nie ma skali innej niż 1
- [ ] **Step 3: RED.** Oba pliki czerwone: stare wartości, przesunięcie 56 px, „oddychający” przycisk i skacząca litera.
- [ ] **Step 4: Zmień tokeny i ich użycia.** Znaki ✓/✕ (`AnswerGrid`, `OutcomeMark`) i tytuły pojawiają się przez `kidFade*`. W `AnswerGrid` znika wejście opcji (`m.li` → `li`), podskok i kołysanie; cząsteczki zostają do zadania 3. Przy ograniczonym ruchu `initial={false}`, jak w `PairLines` (AC-29).
- [ ] **Step 5: GREEN** oraz `kid-layout-stability`, `spelling-diff-feedback` (jeśli `mocked`), `kid-exercise-mechanics` i typy.
- [ ] **Step 6: Commit** `feat(kid): spokojny ruch — zadania przez krycie, bez zachęt i podskoków`

### Task 2: Jedna linia postępu, bez serii

**Files:**
- Modify: `components/SessionProgress.tsx`, `SessionProgress.module.css`, `session-progress-state.ts`, `screens/learn-screen-state.ts`, `screens/LearnScreen.tsx`, `motion/kid-motion.ts`, komentarz przy `.kid-header` w `styles.css`
- Test: `SessionProgress.test.tsx`, `session-progress-state.test.ts`, `learn-screen-state.test.ts`, `kid-motion.test.ts`; E2E `kid-responsive`, `kid-layout-stability`, `lesson-story`, `kid-motion`

**Interfaces:**
- Produces: `SessionProgress({ remaining, total, done, closingStory })`; `SessionProgressState = { sessionId: string | null; total: number }`; `advanceSessionProgress(state, { sessionId, remainingAssessed })`. `progressDone` i `resultOutcome` bez zmian.
- Produces: `data-testid` `kid-progress-bar` (tor) i `kid-progress-fill` przy każdej długości sesji; token `--kid-progress-height: 4px`
- Znikają: `PEBBLE_LIMIT`, `streakAttemptFor`, `progressAttempt`, `countsTowardStreak`, `kidStreak*`, `kidProgressPop*`. Przenieś test `solutionShown`, jeśli stoi w tym samym opisie co seria.
- `kidProgressFillTransition = { duration: 0.3, ease: "easeOut" }`

- [ ] **Step 1: Testy.** Jednostkowe (AC-06): dla `total` 5 i 30 jest jeden tor i zero kamyków; `done/total` daje `scaleX`; `total` 0 daje tor z wypełnieniem 0; `done` > `total` daje 1; rosnące `total` nie cofa `total`. E2E:
  - `kid-responsive`: `expectSessionHeaderRow` mierzy tor zamiast kamyków — środek ±4 px od ✕ i mikrofonu, wysokość 4 px, w ekranie, napis pod torem albo obok w niskim i szerokim oknie
  - `kid-layout-stability`: odstęp napisu od toru ≥ 4 px, nagłówek 56 px (AC-07)
  - napis: `background-color` przezroczyste, kolor `--md-sys-color-on-surface-variant`, `role="status"`
  - `lesson-story`: „story answers do not grow the streak” → trzy poprawne odpowiedzi, historyjka i pytanie nie dodają nic do nagłówka poza torem i napisem (AC-08)
- [ ] **Step 2: RED**, bo są kamyki, brązowa etykieta i gwiazdka.
- [ ] **Step 3: Kod.** Tor: szerokość kolumny, najwyżej 240 px, promień pełny. Odstępy dają środek toru na wysokości środka przycisków: `padding-top` 22 px i `gap` 6 px, więc napis kończy się na 52 px jak dziś; w bardzo niskim oknie zostają dzisiejsze reguły centrowania.
- [ ] **Step 4: GREEN** i typy. `grep -rnE "pebble|streak|milestone" packages/kid-ui/src` zwraca najwyżej wyniki niezwiązane z postępem sesji.
- [ ] **Step 5: Commit** `feat(kid): jedna cienka linia postępu zamiast kamyków i serii`

### Task 3: Stany odpowiedzi i jeden puls

**Files:**
- Modify: `components/AnswerGrid.tsx`, `answer-controls.module.css`, `exercises/lesson/LessonNoticeView.tsx`, `styles.css` (`.kid-picture-option*`, `.kid-picture-outcome*`, `.kid-lesson-notice__*`)
- Create: `tests/e2e/kid-calm.spec.ts`, wpis w partycji `mocked` w `tests/e2e/spec-projects.ts`
- Test: `answer-controls.test.tsx`, `non-reader-controls.test.tsx`; E2E `kid-answer-contrast`, `kid-ui-layout`, `kid-answer-result`, `kid-motion`, `picture-choice-layout`, `picture-vocabulary`, `picture-recognition`, `kid-responsive`, `kid-task-size`

**Interfaces:**
- Consumes: `kidCorrectPulse*`, `kidFade*`, `kidTapScale`
- Produces: `data-pulse="true"` na elemencie, który pulsuje; w całym ekranie najwyżej jeden
- Produces: `data-dimmed="true"` na opcji tekstowej bez znaku, gdy wybiera się jedną i inna opcja ma `correct`

- [ ] **Step 1: Testy jednostkowe:**
  - trafiony obrazek: `data-pulse` ma przycisk opcji; trafiony tekst: tylko znak ✓ (AC-26)
  - wybór błędny, `celebrate={false}`, wybór wielu (`selection`): brak `data-pulse` (AC-27, AC-28, AC-30)
  - `data-dimmed` mają tylko nieoznaczone opcje tekstowe przy znanej poprawnej; nie ma go w obrazkach, przy samym `wrong`, przy `pending` i w wyborze wielu (AC-21, AC-22)
  - `lesson_notice`: jak tekst; `celebrate={false}` nie pulsuje (AC-32)
  - brak `kid-answer-burst` w `AnswerGrid`
- [ ] **Step 2: E2E w `kid-calm.spec.ts`**, okna 390×844, 360×688, 1180×820:
  - `an answer keeps its box through every state` (AC-25): prostokąty wszystkich opcji i obrazków w spoczynku, przy `pending` i po wyniku różnią się ≤ 1 px, dla `reading`, `lesson_choice` z długimi odpowiedziami, `picture_listening`, `picture_recognition`; w odpowiedzi wielowierszowej liczba wierszy się nie zmienia, a prostokąt ✕ nie przecina prostokątów tekstu (`Range.getClientRects`)
  - `answer states use the calm colours` (AC-20–23): role z tabeli przez `kidTokenColor`; przekreślenie wybranej błędnej; `opacity` 0,6 i `paintedContrast(...).text ≥ 4,5`; kafelek koloru ma krycie 1; „Spróbuj jeszcze raz” przywraca spoczynek
  - `without borders the answers stay visible in forced colours` (AC-12): `forcedColors: "active"`, opcja ma widoczną krawędź, `pending` i zaznaczona mają obrys
- [ ] **Step 3: E2E ruchu w `kid-motion.spec.ts`:** `the right answer pulses once` — próbkuj skalę `[data-pulse]`: maksimum w (1,01; 1,05), koniec 1, dokładnie jeden element; po „Posłuchaj zdania” w panelu skala zostaje 1 (Review Focus 1). Zastępuje asercje o `kid-answer-burst`; brak przejściowego przewijania zostaje.
- [ ] **Step 4: RED.**
- [ ] **Step 5: Kod.**
  - Obwódka zostaje 1 px we wszystkich stanach; grubość dopełnia `box-shadow: inset` 1 px przy tekście i 3 px przy obrazku. Znikają `border: 4px` w `styles.css` i zewnętrzne cienie stanów. Zysk: obrazek po wyniku już nie maleje.
  - W spoczynku obwódka przezroczysta, w `:hover` i fokusie jak dziś. Kolor nieaktywnego tekstu nie nakłada się na krycie 0,6: `data-dimmed` ma `on-surface`.
  - Obrazek bez znaku, gdy inny ma ✓: tło i obwódka przezroczyste, bez krycia.
  - ✕: `surface-container-highest` z `on-surface-variant`, ✓: `success`/`on-success`, w `AnswerGrid` i w `lesson_notice`. Rozmiary i miejsca znaków bez zmian.
  - `@media (forced-colors: active)`: `outline: 2px solid Highlight` dla `pending` i zaznaczonej.
- [ ] **Step 6: GREEN** dla wszystkich plików z „Test”, w tym `kid-task-size` bez zmian w jego tabelach. Stare asercje o `error-container` i `success-container` w opcjach dostają nowe role; `expectReadableOnDarkContainer` przy ✓ zastąp kontrastem ≥ 4,5, bo tło `success` jest jasne.
- [ ] **Step 7: Commit** `feat(kid): spokojne stany odpowiedzi i jeden puls zamiast gwiazdek`

### Task 4: Neutralny panel wyniku

**Files:**
- Modify: `screens/ExerciseFeedbackDock.tsx`, `ExerciseFeedbackDock.module.css`, `motion/kid-motion.ts`, `components/CelebrationBurst.tsx`, `styles.css` (`.kid-feedback--*`, `.kid-speech-feedback--*` tylko jeśli tytuł bierze zły kolor)
- Test: `ExerciseFeedbackDock.test.tsx`, `CelebrationBurst.test.tsx`, `kid-motion.test.ts`; E2E `kid-feedback-dock`, `kid-ui-layout`, `kid-feedback-layout`, `kid-answer-result`, `lesson-sentence-audio`, `kid-motion`

**Interfaces:**
- Consumes: `kidCorrectPulse*`, `kidFade*`, `data-pulse`
- Produces: zmienne doku `--tone-bg`, `--tone-fg` (koło znaku), `--tone-title`; `--dock-bg` zawsze `surface-container`, `--dock-fg` zawsze `on-surface`
- Znikają: `kidDock*` poza tym, co zastępuje `kidFade*`; rozmiar `sm` i props `transient` w `BurstParticles`, bo używa ich już tylko koniec nauki

- [ ] **Step 1: Testy.** Jednostkowe: `celebrate` daje `data-pulse` na znaku, bez `celebrate` go nie ma; brak `kid-answer-burst` (AC-27, AC-28, AC-31). E2E w `toneCases` (AC-24): tło `--md-sys-color-surface-container` w każdym tonie; koło i tytuł według tabeli „Panel wyniku”; kontrast tytułu i tekstu ≥ 4,5, znaku do koła ≥ 3; karta wymowy ma zielone i żółte fragmenty z widocznym tłem (AC-33). Ruch: panel w żadnej klatce nie ma skali; przy ograniczonym ruchu tekst ma krycie 1 w pierwszej klatce, w której jest na ekranie (AC-29).
- [ ] **Step 2: RED**, bo tło ma kolor tonu, a panel rośnie z 0,9.
- [ ] **Step 3: Kod.** Wejście i wyjście przez krycie 180 ms. Usuń `.burstAnchor` i regułę „Fragment w tonie panelu zlałby się z tłem”, bo tło jest już neutralne. `data-tone`, ikony, układ i `inert` bez zmian. Puls znaku nie zmienia układu.
- [ ] **Step 4: GREEN**, typy, `kid-task-size`.
- [ ] **Step 5: Commit** `feat(kid): neutralny panel wyniku, ton w znaku i tytule`

### Task 5: Jedna główna akcja, cichsza reszta

**Files:**
- Modify: `components/answer-controls.module.css` (`filled`), `styles.css` (`.kid-ui .kid-primary`, `.kid-ui .kid-record-button`, `.kid-microphone-status > summary`, `.kid-secondary-actions button`, karty `.kid-lesson-card`, `.kid-lesson-story`, karta nowego słowa), widoki z `data-testid="kid-not-remember"`: `WrittenView`, `LetterCompletionView`, `PictureRecallView`, `LessonGapView`, `LessonSentenceView`, `LessonShortenView`
- Test: `tests/kid-tokens.test.ts`, `answer-controls.test.tsx`; E2E `kid-calm`, `kid-flow-screens`, `kid-answer-contrast`, `kid-back`, `kid-offline`, `kid-task-size`

**Interfaces:**
- Produces: `filled` i `.kid-primary` = `inverse-surface` / `inverse-on-surface`. `.kid-record-button` sam ustawia `--action-*` na `primary`/`on-primary`, a jego fazy bez zmian.

- [ ] **Step 1: Testy.**
  - `kid-tokens`: tekst `inverse-on-surface` na `inverse-surface` ≥ 4,5; `inverse-surface` na `surface` i `surface-container` ≥ 3; `on-success`/`success` ≥ 4,5
  - `kid-calm` `one main action stands out` (AC-11): „Sprawdź”, „Dalej”, „Rozumiem”, start zestawu, przycisk końca, `kid-slow-next` mają nowe kolory; wysokość ≥ 54 px, `kid-slow-next` ≥ 48; `kid-record` ma w spoczynku `--md-sys-color-primary`
  - `kid-calm` `forgot is a quiet text button` (AC-54): `data-variant="text"`, przezroczyste tło i obwódka, prostokąt jak na `6ba2c194` ±1 px w 390×844 i 844×390 (zmierz przed zmianą kodu i wpisz liczby), ≥ 48 px; kliknięcie działa. To samo dla „Pokaż odpowiedź” i „Nie wiem”.
  - `kid-calm` `cards and header buttons have no edge at rest` (AC-12, AC-55): obwódka przezroczysta w mikrofonie, karcie słowa, karcie lekcji i historyjce; po `Tab` widać `outline`; karty przewijają się nie bardziej niż dziś
  - `kid-flow-screens`: `accent` przy głównej akcji → `--md-sys-color-inverse-surface`
- [ ] **Step 2: RED.**
- [ ] **Step 3: Kod.** Obwódki kart i przycisków stają się przezroczyste, nie znikają, więc układ stoi. Karty zadania mają `surface-container`; stany mikrofonu (gotowy, niedostępny) zachowują kolor ikony. Pozostałe przyciski w `.kid-secondary-actions` bez zmian.
- [ ] **Step 4: GREEN** i typy.
- [ ] **Step 5: Commit** `feat(kid): jedna jasna główna akcja, ciche przyciski i karty bez ramek`

### Task 6: Bloki lekcji

**Files:**
- Modify: `styles.css` (sekcje `.kid-lesson-block`, `.kid-lesson-pair__*`, `.kid-lesson-cloze__gap*`, `.kid-outcome-mark*`), `exercises/lesson/PairLines.tsx`
- Test: testy jednostkowe widoków par; E2E `kid-calm`, `kid-answer-result`, `lesson-match*`, `lesson-cloze*`, `lesson-group*`, `lesson-precision-layout`, `kid-task-size` (nazwy potwierdź `ls tests/e2e`)

**Interfaces:**
- Consumes: technika obwódki 1 px z cieniem wewnętrznym z zadania 3
- Produces: kropka pary dostaje klasę wyniku `kid-lesson-pair__dot--correct|--wrong`, jak linia

- [ ] **Step 1: E2E w `kid-calm.spec.ts`** `lesson blocks speak the same language` (AC-50–52), 390×844 i 1180×820, dla par, grup, luk i kolejności:
  - spoczynek: `surface-container-high`, przezroczysta obwódka; zaznaczony: ta sama treść i widoczna ramka `primary`; położony: `secondary-container`, bez ramki
  - przed sprawdzeniem nigdzie nie ma kolorów `success` ani `error*`
  - po `itemResults`: poprawny ma ramkę `success` i ✓; błędny ramkę `outline` i ✕ na `surface-container-highest`; linia błędna `outline` i przerywana, poprawna `success`; kropki jak linia
  - bez `itemResults` i w kolejności: zero znaków
  - prostokąty bloków różnią się ≤ 1 px między zaznaczeniem, sprawdzaniem i wynikiem; w `forcedColors: "active"` zaznaczony ma `Highlight`
- [ ] **Step 2: RED**, bo zaznaczony jest wypełniony, a błędny czerwony.
- [ ] **Step 3: Kod.** Partner zaznaczonego kafelka traci obrys; zostaje grubsza linia. Pusta luka zachowuje przerywaną kreskę, pojemnik grupy wygląd. `.kid-lesson-cloze__gap-mark` ma `primary`. Komentarze o „wypełnionym `primary`” popraw.
- [ ] **Step 4: GREEN**, w tym `kid-answer-result` (znaki, wiersze rozwiązania, kropki z dala od liter).
- [ ] **Step 5: Commit** `feat(kid): bloki lekcji w spokojnych stanach`

### Task 7: Dokumenty i dowód całości

**Files:**
- Modify: `docs/agents/kid-ui.md`, `docs/architecture.md`, `docs/SPEC.md` (tylko zdanie „bez gwiazdek i bez serii” z 2026-12-24), `tests/e2e/kid-calm.spec.ts`

- [ ] **Step 1: Test przekrojowy** `every task kind fits the control windows` (AC-57) w `kid-calm.spec.ts`: rodzaje z sekcji 5 `visual-rules.md` w oknach kontrolnych, przed odpowiedzią i po niej: brak poziomego przewijania, cele ≥ 48 px, główna akcja osiągalna. Rodzaje i okna już pokryte przez `kid-task-size` pomiń i wymień je w komentarzu jednym zdaniem. To test zachowania, które ma już działać: czerwony wynik oznacza błąd wcześniejszego zadania.
- [ ] **Step 2: Dokumenty** z wierszy „1” tabeli w sekcji 7 `visual-rules.md`. W `docs/agents/kid-ui.md` dopisz też jeden akapit: jeden `data-pulse` na ekranie, stan nie zmienia prostokąta (obwódka 1 px i cień wewnętrzny), główna akcja to `inverse-surface`.
- [ ] **Step 3: Martwy kod.** `grep` po nazwach z „Znikają” we wszystkich zadaniach zwraca zero; `corepack pnpm vitest run --config vitest.unit.config.ts tests/docs-architecture-drift.test.ts tests/kid-tokens.test.ts tests/kid-no-mantine.test.ts` zielone.
- [ ] **Step 4: Całość.** `corepack pnpm check`, potem `corepack pnpm test:e2e:shards`; oba zielone. Porażkę rozstrzygnij w zadaniu, z którego pochodzi.
- [ ] **Step 5: Zrzuty** z 390×844, 844×390 i 1180×820: `reading` w pytaniu, po trafieniu i po błędzie; `picture_listening` po błędzie; pary po wyniku; pisanie; karta lekcji.
- [ ] **Step 6: Commit** `docs(kid): zasady spokojnego ekranu zadania`

Nie sprawdza tego żaden test: odbiór na prawdziwym telefonie i tablecie. Robi go właściciel z dziećmi (`done_checkpoint`).
