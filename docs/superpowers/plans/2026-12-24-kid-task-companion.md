# Plan: zwierzak przy poleceniu i większa treść

Spec: `docs/superpowers/specs/2026-12-24-kid-task-companion-design.md`. Gałąź `feature/kid-task-companion` na bazie `feature/kid-ux-fixes` (438fc742, PR 480). Zmiana tylko w `packages/kid-ui`, testach i dokumentach. Moduł: Kid UI; transakcji i nowych zależności brak.

Zasady: RED → GREEN, testy geometrii zamiast samej widoczności, tokeny w jednym bloku, bez surowych `vh/vw` poza `calc(N * var(--kid-vh))`, bez animacji. Kod makiety (wstrzykiwany CSS z `!important`) jest tylko wzorem wyglądu, nie do kopiowania.

## Zadanie 1: zwierzak i dymek
- Pliki: `components/ExerciseInstruction.tsx` i `.module.css`, `exercises/ExerciseFrame.tsx`, przekazanie `avatarKey` z `KidApp.tsx` przez `LearnScreen.tsx`, `styles.css` (stan `data-slow-result`, `data-attention`), `exercises/exercise-presentation.ts` (usuń `icon`, jeśli nikt go już nie używa).
- Testy jednostkowe: zwierzak z profilu, buźka zapasowa, ukryty dla czytnika i niefokusowalny, głośnik i „?” zachowują etykiety.
- Testy E2E: dymek i zwierzak w oknie we wszystkich oknach ze spec §3.1; głośnik i „?” ≥ 48 px; długie polecenie zawija się w dymku; tekst 200 % bez zwierzaka; `data-slow-result` nie zostawia tła; zwierzak nie zmienia miejsca ani wyglądu przed odpowiedzią i po wyniku.

## Zadanie 2: większa treść
- Pliki: `styles.css` (tokeny `--kid-task-*`), `components/answer-controls.module.css` (siatka 2×2 od 600 px), `exercises/ExerciseFrame.module.css`, w razie potrzeby CSS widoków lekcji.
- Najpierw zapisz stan wyjściowy: skrypt mierzy dla każdego typu zadania i okna ze spec §3.1, co jest całe w oknie i o ile ekran się przewija, na 438fc742. Potem ten sam pomiar po zmianie.
- Testy E2E: rozmiary z tabeli na 390×844, 768×1024 i 1024×768; siatka 2×2 na tablecie wraz ze strzałkami i cyframi; długie słowa; brak przesunięcia odpowiedzi po dobrym i złym wyniku; klawiatura (zmniejszenie okna) nie rusza pola na telefonie i tablecie; mówienie z mikrofonem.
- Dokumenty: `docs/agents/kid-ui.md` (dymek, tokeny, siatka od 600 px), `docs/SPEC.md` §16 lub §18 tam, gdzie opisuje ekran zadania.

## Po zadaniach
Recenzja po każdym zadaniu, potem trzej niezależni krytycy na gałęzi (kod, dziecko i wygląd na zrzutach, dostępność z QA), przegląd zbędnego kodu, `pnpm check`, `pnpm test:e2e:shards`, PR.
