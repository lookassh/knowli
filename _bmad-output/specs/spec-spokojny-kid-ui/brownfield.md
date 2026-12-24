# Stan kodu przed zmianą

Commit `6ba2c194`, scalenie PR #480 z 2026-12-24. Ścieżki bez prefiksu są w `packages/kid-ui/src`.

## Gdzie to jest

| CAP | Gdzie | Co jest dziś |
| --- | --- | --- |
| 1 | `components/SessionProgress.tsx`, `components/session-progress-state.ts`, `screens/learn-screen-state.ts` | Do 20 zadań kamyki, powyżej pasek 8 px; brązowa etykieta; seria trzech daje gwiazdkę i podskok. `total`, `progressDone` i `resultOutcome` (decyduje o pulsie w panelu) są potrzebne dalej. |
| 1 | `styles.css`: tokeny `--kid-task-*`; `exercises/text-fit.ts`; `tests/e2e/kid-task-size.spec.ts` | Rozmiary treści z PR #480; test pilnuje, co widać w całości. |
| 1 | `components/ActionButton.tsx` | Warianty przez zmienne `--action-*`; klasa `.kid-primary` w `styles.css` nadpisuje je akcentem i ma ją także przycisk mówienia; `idleNudge`; ściśnięcie 0,92, kafelki 0,95. |
| 1 | `motion/kid-motion.ts`, `TaskTransition` | Zadanie wjeżdża z boku o 56 px. |
| 2 | `components/AnswerGrid.tsx`, `answer-controls.module.css` | Ramka 1 px w spoczynku; stany kolorowym kontenerem; kafelek po wyniku ma ramkę 4 px, więc obrazek maleje o 6 px; podskok i cząsteczki przy wybranej poprawnej (`choseCorrectly`, `celebrate`). |
| 2 | `exercises/option-outcome.ts` | Zaznacza wybraną błędną i, gdy zna `correctText`, poprawną — także gdy dziecko może spróbować ponownie. |
| 2 | `screens/ExerciseFeedbackDock.tsx` i `.module.css` | Ton ustawia `--dock-bg`/`--dock-fg`; `celebrate` dodaje cząsteczki. |
| 2 | `components/OutcomeMark.tsx`, `AnswerSegments.tsx`, `screens/SpeechFeedbackCard.tsx` | Znaki wyskakują, litery w różnicach drgają lub wyskakują. |
| 3 | `components/ExerciseInstruction.tsx` i `.module.css` | Dymek zwierzaka: głośnik, tekst, opcjonalne „?”. Po odpowiedzi zostaje pusty `.kid-guidance-slot`, więc kafelki stoją. |
| 2 | `exercises/lesson/LessonKeywordsView.tsx`, `LessonNoticeView.tsx` | Słowa kluczowe używają `AnswerGrid` i dają znaki tylko wybranym. `lesson_notice` ma własne przyciski słów i własne kolory wyniku, w tym czerwień. |
| 4 | `styles.css`: `.kid-lesson-block` i linie par | Zaznaczony blok jest wypełniony `primary`; położony ma `secondary-container` i ramkę `primary`; błąd czerwony. |
| 5 | `exercises/SpeechRecordButton.tsx`; `SpeechView.tsx`; `styles.css`: `.kid-record-controls`, `.kid-input-level`, `--picture-rest`; `ExerciseFrame.tsx`: `visibleBottomOf` | Pastylka 64 px, 40 px statusu, 12 px paska; razem 132 px. Nagrywanie na czerwono. Miernik `role="meter"` stoi obok przycisku. Używany także w pisaniu i dyktowaniu. Odsłuch stoi przy słowie, stopka z mikrofonem jest pusta, a obrazek ustępuje nagrywaniu. |
| 6 | `screens/DeckScreen.tsx`, `deck-presentation.ts` | Duże karty dla wszystkich zaczętych i polecanych, wiersze dla reszty; `DeckRow` obsługuje już obie słabsze akcje. |
| 7 | `screens/SummaryScreen.tsx`, `components/CelebrationBurst.tsx` | Pas, cząsteczki po ukończeniu, kafelki wyników. |
| 8 | `layout/KidScreen.tsx`, `illustrations/HeaderWave.tsx` | Pas z falą mają: zestawy, profile, koniec, początek i oba wyniki kartkówki. |
| 8 | `components/ScoreStars.tsx`; `styles.css`: `.kid-mock-row--*`, `.kid-mock-status--*` | Gwiazdki wyskakują; błędy na czerwono. |

## Pomiary układu

**Nieaktualne dla układu:** zmierzone przed zwierzakiem i większą treścią. Zostają jako punkt wyjścia historyjki 2; kontrasty i szerokości słów nadal obowiązują.

Styl próbny nałożony na build PR #480, Chromium, 2026-12-24. Porównanie z tym samym ekranem bez stylu. Mówienie i kafelki „jak dziś” zmierzono na podanym commicie; słowo, `reading`, odsłuch i `recall` na wcześniejszym `c2dd6bba`, a późniejsze zmiany nie dotyczą ich na telefonie.

| Próba | Wynik |
| --- | --- |
| Słowo 60 px, Nunito 700 | cat 84 px, strawberry 308, przedszkole 331, poniedziałek 350, international 358, grandmother 365, „I have got a dog” 446, dziewięćdziesiąt 451. Dostępne: 358 px przy oknie 390, 328 przy 360, 288 przy 320. |
| `reading`, 390×844 | Bez przewijania; odpowiedzi 10 px niżej niż dziś; panel ich nie dotyka. |
| Krąg odsłuchu, `listening` | 96 px przy 390×844, 78 px przy 360×688, 93 px przy 1180×820; bez przewijania. |
| Krąg, `picture_listening`, warunek z tabeli rozmiarów, 48 px na polecenie | 390×844: kafelki 173 px, 360×800: 158 px, 412×839: 184 px — jak dziś i nieruchome po odpowiedzi. |
| Jw. bez 48 px na polecenie | Kafelki uciekały o 26 px, gdy znikało „?”. |
| Jw. bez warunku szerokości i wysokości | 1180×820: kafelki 255 → 204 px; 360×688: 158 → 144 px po odpowiedzi. |
| Krąg mówienia, `speech` | 176 px przy 390×844, 143 px przy 360×688, 171 px przy 1180×820; bez przewijania. |
| Krąg 128 px w zadaniach z obrazkiem, `--picture-rest` większe o 44 px | Bez przewijania przy 390×781, 390×844, 360×800, 412×839, 600×800, 768×1024, 1024×781 i 1180×820. Obrazek w `speech`: 260 px przy 390×844, 232 przy 360×800, 252 przy 1180×820, 213 przy 390×781; w pozostałych zadaniach 260. |
| Jw. poniżej 781 px | `picture_recall`: 44 px dodatkowego przewijania przy 360×688 i 4 px przy 1366×768; obrazek w `speech` maleje z 164 do 137 px i z 244 do 200 px. Stąd próg. |
| Napisy w kręgu 128 px, 1rem | „Przytrzymaj i powiedz”, „Słucham — mów teraz”, „Włącz mikrofon”, „Wznów naukę”: najwyżej 2 wiersze, co najmniej 12 px od zewnętrznej krawędzi. |

### Stan „jak dziś”

Kafelki `picture_listening` przed odpowiedzią i po niej; przy mówieniu nadmiar treści w px (0 znaczy brak przewijania) i wysokość obrazka.

| Okno | Kafelek | `speech` | `speech` z ilustracją | `picture_speech` | `picture_recall` |
| --- | --- | --- | --- | --- | --- |
| 390×844 | 173 → 173 | 0 | 0, 260 | 0, 260 | 0, 260 |
| 360×800 | 158 → 158 | 0 | 0, 260 | 0, 260 | 0, 260 |
| 360×688 | 158 → 158 | 0 | 0, 164 | 0, 216 | 20, 248 |
| 320×568 | 138 → 114 | 0 | 48, 114 | 6, 114 | 96, 204 |
| 844×390 | 123 → 123 (przewija się cała strona) | 0 | 0, 78 | 0, 78 | 0, 78 |
| 1180×820 | 255 → 255 | 0 | 0, 260 | 0, 260 | 0, 260 |
| 768×1024 | 258 → 258 | 0 | 0, 260 | 0, 260 | 0, 260 |
| 1366×768 | 229 → 229 | 0 | 0, 244 | 0, 260 | 0, 260 |

`recall` ze słowem „cat”, klawiatura zamknięta: przy 390×844 słowo zajmuje 47×46 px od y 168, a „Sprawdź” 201×54 px od y 774; przy 360×688 słowo 47×46 px od y 160, a „Sprawdź” 184×63 px od y 609. Z otwartą klawiaturą nie zmierzono; robi to historyjka 1.

Kontrast ról z palety: `on-success`/`success` 5,73; `inverse-on-surface`/`inverse-surface` 10,16; `on-surface-variant`/`surface` 10,87; `success`/`surface-container` 7,15; `on-warm`/`warm` 7,74; `outline`/`surface` 5,83; `primary`/`surface` 10,87.

Długi panel wyniku (karta wymowy) zasłania dół zadania. Jaka część słowa lub obrazka zostaje widoczna; „nowa reguła” to pominięcie całego przycisku mówienia:

| Okno i zadanie | Dziś | Krąg bez nowej reguły | Krąg z nową regułą |
| --- | --- | --- | --- |
| 390×844 `speech`, słowo | 100% | 0% | 100% |
| 360×688 `speech`, słowo | 0% | 0% | 100% |
| 390×844 `speech` z ilustracją, słowo i obrazek | 100% i 5% | 38% i 0% | 100% i 38% |
| 390×844 `picture_speech` i `picture_recall`, obrazek | 25% | 1% | 55% |
| 1180×820 `picture_speech` i `picture_recall`, obrazek | 36% | 12% | 65% |
| 360×688 `picture_recall`, pastylka, obrazek | 0% | — | 19% |

Krótki panel („Świetnie!”) z nową regułą zostawia słowo i obrazek w całości we wszystkich oknach od 360×688.

Szerokość słów w czcionce aplikacji, w em: „hammerhead” 6,09; „grandmother” 6,09; „washing machine” 8,04. Stąd 14,7vw i 11,3vw.

Nie zmierzono: prawdziwych urządzeń oraz listy zestawów i końca z kręgiem; te dwa ekrany i tak się przewijają.

## Testy związane ze starym wyglądem

Każda historyjka zaczyna od `grep` po podanych nazwach, bo PR #480 może się jeszcze zmienić.

| Historyjka | Szukaj | Gdzie dziś |
| --- | --- | --- |
| 1 | `kid-answer-burst`, `BurstParticles` | `kid-motion.spec.ts`, `picture-vocabulary.spec.ts`, `answer-controls.test.tsx`, `CelebrationBurst.test.tsx`, `non-reader-controls.test.tsx` |
| 1 | `kid-streak-star`, `streak`, `milestone` | `lesson-story.spec.ts`, `kid-motion.spec.ts`, `SessionProgress.test.tsx`, `session-progress-state.test.ts`, `learn-screen-state.test.ts`, `kid-motion.test.ts` |
| 1 | `kid-progress-pebble`, `kid-progress-bar` | `kid-motion.spec.ts`, `kid-responsive.spec.ts`, `kid-layout-stability.spec.ts`, `lesson-story.spec.ts`, `SessionProgress.test.tsx` |
| 1 | kolory panelu i opcji: `error-container`, `expectReadableOnDarkContainer`, `kidTokenColor` | `kid-feedback-dock.spec.ts`, `kid-ui-layout.spec.ts`, `kid-answer-contrast.spec.ts`, `kid-flow.spec.ts`, `picture-choice-layout.spec.ts`, `kid-responsive.spec.ts`, `helpers/contrast.ts` |
| 1 | odsłuch w wierszu polecenia, tło `kid-play` | `kid-ui-layout.spec.ts`, `kid-responsive.spec.ts`, `kid-answer-contrast.spec.ts` |
| 1 | kolor głównej akcji: `expectThemeToken`, `--kid-accent` | `kid-flow-screens.spec.ts` |
| 1 | `lesson_notice`: `kid-lesson-notice` | `lesson-kid.spec.ts`, `kid-exercise-mechanics.spec.ts`, `lesson-real-flow.spec.ts` |
| 1 | przesunięcie zadania, `idle`, podskoki | `kid-motion.spec.ts`, `kid-motion.test.ts` |
| 2 | `kid-input-level`, `kid-recording-ring`, `kid-record-controls` | `kid-ui-layout.spec.ts`, `kid-responsive.spec.ts`, `lesson-dictation-layout.spec.ts` i testy jednostkowe widoków z mikrofonem |
| 2 | „the speaker stands by the word and the recording area stays whole” | `kid-ui-layout.spec.ts` |
| 3 | `data-kid-header`, `expectBandSpansRoot`, `HeaderWave` | `kid-flow-screens.spec.ts`, `kid-decks-layout.spec.ts`, `kid-responsive.spec.ts`, `helpers/kid-layout.ts`, `illustrations.test.tsx`, `KidScreen.test.tsx`, `profile-decks.test.tsx`, `mock-test-views.test.tsx`, `summary-states.test.tsx` |
| 3 | `kid-celebration`, `kid-stat` | `kid-motion.spec.ts`, `kid-flow-screens.spec.ts`, `summary-states.test.tsx`, `CelebrationBurst.test.tsx`; klasy `kid-stat` używa też `MockTestSummaryScreen`, więc jej style zostają |
| 3 | `kid-deck-card`, `kid-section-` | `kid-decks-layout.spec.ts`, `profile-decks.test.tsx` |

Muszą przejść bez osłabienia: `tests/kid-tokens.test.ts`, `tests/kid-no-mantine.test.ts`, `kid-large-screen.spec.ts`, `kid-back.spec.ts`, `kid-offline.spec.ts`, `kid-exercise-mechanics.spec.ts`, „stimulus words stay larger than the answers on phones” oraz testy gwiazdek zestawu. Nazwy `data-testid`, których używają spece spoza wyglądu (`kid-deck`, `kid-option`, `kid-play`, `kid-record`, `kid-next`, `kid-input-level`, `kid-remaining`, `kid-summary-*`), zostają.
