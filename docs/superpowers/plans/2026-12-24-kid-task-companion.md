# Plan: zwierzak przy poleceniu i większa treść

Spec: `docs/superpowers/specs/2026-12-24-kid-task-companion-design.md`. Gałąź `feature/kid-task-companion` na bazie `feature/kid-ux-fixes` (438fc742, PR 480). Zmiana tylko w `packages/kid-ui`, testach i dokumentach. Moduł: Kid UI; transakcji i nowych zależności brak.

Zasady: RED → GREEN, testy geometrii zamiast samej widoczności, tokeny w jednym bloku, jednostki okna tylko przez `calc(N * var(--kid-vh))`, bez animacji. CSS makiety jest wzorem wyglądu, nie do kopiowania.

## Zadanie 1: tabela bazowa, zwierzak i dymek

1. **Stan wyjściowy.** Nowy spec `tests/e2e/kid-task-size.spec.ts` (projekt `mocked`): jeden test na okno ze spec §3.1, w pętli typy zadań, także kartkówka i obrazki dziecka nieczytającego (głośnik i „?”). Mierzy, co jest całe i o ile ekran się przewija, przed odpowiedzią i po błędzie. Wynik z 438fc742 trafia do specu jako tabela; asercja: całe zostaje całe, przewijanie ≤ baza + 8 px.
2. **Dymek.** Płaski `<header>` w `components/ExerciseInstruction.tsx`: zwierzak w miejscu ikony i z jej klasą, tło dymku jako `::before` pod tekstem i przyciskami. Dzięki temu zostają selektory `styles.css` (bardzo niskie okno, `--slow-instruction`) i testów. Zwierzak jest w przepływie; w `data-slow-result` pionowe dopełnienie wynosi 0.
3. **Dane.** `avatarKey` czyta się z profilu w kontrolerze lub `KidApp.tsx` (stan `learning` nie niesie profili) i trafia do ramy kontekstem, jak `ExerciseGuidanceProvider`. Usuń `icon` z `exercise-presentation.ts`, jeśli nikt go już nie używa.
4. **„?” po wyniku** zostawia puste 48 px (`frameGuidance` → `null` w `learn-screen-state.ts`).
5. **Testy:** `kid-design-tokens` (tekst, obrys głośnika i „?” na dymku), `ExerciseInstruction.test` (ozdoba ukryta i niefokusowalna, buźka zapasowa, etykiety); E2E: `data-avatar` z profilu, a nie buźka; spoczynek i `data-attention` głośnika różnią się wypełnieniem; polecenie dwuwierszowe nie przesuwa odpowiedzi po wyniku; `kid-responsive.spec.ts:842` rozszerzone o 130 % i 150 % oraz wymuszone kolory.

## Zadanie 2: większa treść

1. Tokeny `--kid-task-*` i poziomy ze spec §2 w `styles.css`; siatka 2×2 i znak wyniku w `components/answer-controls.module.css`; reguły ramy w `exercises/ExerciseFrame.module.css`; zestaw dla `.kid-exercise-frame:has(input, textarea)`; `--picture-rest` jako `calc(stała + przyrost)`.
2. **Testy:** dolne progi rozmiarów w `kid-task-size.spec.ts` na 390×844, 768×1024 i 1024×768; `kid-responsive.spec.ts:668` i `:705` o 768×1024 (znak wyniku, wysokość, szerokie słowo) i 844×390 bez siatki; `kid-exercise-mechanics.spec.ts:334` o klawiaturę na telefonie i tablecie; 1024×400 z całym „Sprawdź”.
3. **Dokumenty:** `docs/agents/kid-ui.md` (dymek, tokeny, poziomy, siatka od 600 px), `docs/SPEC.md` tam, gdzie opisuje ekran zadania.

## Istniejące testy

- Zmienić zgodnie z decyzją: `kid-responsive.spec.ts:736` (jedna kolumna na tablecie → 2×2), `:859` i `:867` tylko wtedy, gdy zmieni się struktura; `kid-exercise-mechanics.spec.ts:150` i `:335` mierzą od dołu dymku, progów nie luzować.
- Nietknięte: `kid-large-screen`, `kid-layout-stability`, `kid-answer-result`, `kid-ui-layout`, `picture-*`, `speech-recording-ux`. Ich porażka oznacza błąd wdrożenia.

## Po zadaniach

Recenzja po każdym zadaniu, potem trzej niezależni krytycy na gałęzi (kod, dziecko i wygląd na zrzutach, dostępność z QA), przegląd zbędnego kodu, `pnpm check`, `pnpm test:e2e:shards`, PR.
