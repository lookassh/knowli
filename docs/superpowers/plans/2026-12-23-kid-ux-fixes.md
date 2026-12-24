# Poprawki UX ekranów dziecka — plan

> Wykonanie: `superpowers:subagent-driven-development`, zadania po kolei, każde RED → GREEN → review.

**Goal:** usunąć wady UX ekranów dziecka znalezione w audycie pięciu krytyków (2026-12), bez zmian w panelu rodzica.

**Spec:** raporty krytyków `.superpowers/ux-audit/report-1.md` … `report-5.md` (dydaktyka, wizualny, motywacja, dziecko, dostępność; lokalne, poza gitem) oraz decyzje właściciela z 2026-12-23: poprawić wszystkie punkty, także te oznaczone jako decyzje, według rekomendacji z raportu zbiorczego. Audyt robiono na `c7aea8bb`; gałąź startuje z `9017af40` (doszły m.in. #473 „Zmień profil” na liście zestawów, #479 jedna poprawka odpowiedzi otwartej i usterki mikrofonu, #478 powłoka Android). Każde zadanie najpierw potwierdza, że wada nadal istnieje.

**Architecture:** większość zmian w `packages/kid-ui` i tekstach `packages/contracts/src/messages.ts`; reguły nauki i DTO tylko w zadaniach 4, 5, 6, 8, 9 i 11.

**Przegląd planu:** trzej niezależni krytycy (serwer i kontrakty, UX i dydaktyka, frontend i testy) przejrzeli wersję pierwszą; poniższa zawiera ich poprawki. Skróty: LS = `packages/kid-ui/src/screens/LearnScreen.tsx`, SC = `packages/kid-ui/src/session/session-controller.ts`, S = `packages/server/src/modules/learning`, K = `packages/kid-ui/src`, C = `packages/contracts/src`.

## Global Constraints

- Obowiązuje `AGENTS.md`; przed pracą w `packages/kid-ui` lub `tests/e2e/kid-*` przeczytaj `docs/agents/kid-ui.md`, przed testami E2E i integracyjnymi `docs/agents/testing.md`, przed zmianą lekcji `docs/agents/lessons.md`.
- RED przed GREEN: test ma najpierw paść z oczekiwanego powodu, na niezmienionym kodzie produkcyjnym; oba przebiegi z poleceniem i wyjściem w raporcie.
- Zmiana układu ma test geometrii Playwright (prostokąty, brak przepełnienia poziomego, cele ≥ 48 px) co najmniej dla 390×844 i jednego z: 844×390, 1024×768. Samo „widoczny” nie wystarcza.
- Ekrany dziecka tylko ze wspólnych komponentów; bez surowych `<button>/<input>/<textarea>/<select>` poza ich wnętrzem, bez literałów koloru/rozmiaru/promienia poza blokiem tokenów, ruch tylko przez Motion (`transform`/`opacity`), viewport jako `calc(N * var(--kid-vh))`, bez Mantine i Next.js.
- Teksty dla dziecka po polsku, krótkie, naturalne, bez form zależnych od płci dziecka i bez aplikacji mówiącej o sobie w rodzaju męskim; tylko w `messages.kid`. Nie chwal błędnej odpowiedzi. Bez procentów, modeli i terminów technicznych.
- Kid DTO nie zawiera klucza odpowiedzi przed odpowiedzią, kryteriów oceny ani score'ów. Treść ujawniana dopiero po zapisaniu i zamknięciu ekspozycji. „Pomiń”, cisza i awaria techniczna nie są dowodem błędnej wiedzy; „Nie pamiętam” jest trudnością.
- Zmiana kontraktu: pola nowe wyłącznie opcjonalne, w schematach, które nie są `.strict()` (otwarta karta ze starym klientem waliduje odpowiedzi; `FeedbackDtoSchema` JEST strict); w tym samym commicie sprawdzony wpływ API → MCP → skill, w raporcie zapisany wynik.
- Nie zmieniaj panelu rodzica. Nie wołaj płatnych API. Nie dotykaj sekretów. Nie zmieniaj istniejącej asercji tylko po to, żeby przeszła — jeżeli test zapisuje stare zachowanie, które zadanie świadomie zmienia, zmień go i nazwij to w raporcie.
- Najmniejsza pełna zmiana: bez nowych zależności, bez abstrakcji „na później”. Dokument (`docs/SPEC.md`, `docs/architecture.md`, `docs/agents/*.md`) zmień tylko tam, gdzie zadanie zmienia opisaną w nim regułę.
- Commity po polsku w stylu repo (`fix(kid): …`), bez push i bez PR.

---

### Task 1: Podwójne dotknięcie nie odpowiada za dziecko

Źródło: report-5 pkt D. Pliki: K/motion (`PresencePane`, `TaskTransition`, `ScreenTransition`), `screens/ExerciseFeedbackDock.tsx` (sam ustawia `pointerEvents: "auto"`), `screens/useFeedbackCooldown.ts`, `exercises/lesson/LessonStoryView.tsx`.

Projekt: jeden hook `useTapGuard(key)` — przez 500 ms od pojawienia się nowego panelu zadania, doku wyniku albo ekranu warstwa ma `pointer-events: none`, z wyjątkiem trwającego gestu przycisku nagrywania. Założony raz we wspólnych kontenerach, nie w każdym przycisku. Zastępuje `guardPointer` w `LessonStoryView`.

Kryteria:
1. Drugie dotknięcie w ciągu 500 ms od pojawienia się nowego ekranu lub akcji nic nie robi: „Dalej”, „Spróbuj jeszcze raz”, „Rozumiem”, „Pomiń”, „Nie pamiętam”, opcje i kafelki świeżego zadania, akcje podsumowań, lista zestawów (podwójne dotknięcie profilu nie uruchamia zestawu).
2. Brak zmiany wyglądu, fokus nietknięty, pierwsze świadome dotknięcie po 500 ms działa. Próg jest jedną nazwaną stałą.
3. Klawiatura i czytnik ekranu omijają strażnika; istniejące 300 ms i `event.repeat` dla klawiszy zostają.
4. Test Playwright z dotykiem i włączonymi animacjami: 844×390 i 390×844, odstęp 180 i 450 ms, „Dalej”, „Rozumiem” i opcje: zero odpowiedzi wysłanych na następne zadanie, zero przeskoczonych ekranów.
5. Dotknięte testy: `lesson-views.test.tsx:125-134`, kliknięcia `force` w `lesson-real-flow.spec.ts:273,280,302`. Zmierz czas projektu `mocked` dla speców `kid-*` przed i po.

### Task 2: Brak internetu nie kasuje odpowiedzi

Źródło: report-5 pkt C. Pliki: LS, widoki w `exercises/` i `exercises/lesson/`, w tym `LessonOrderView.tsx:21-23` (dziś nadpisuje stan przy montażu) i `useDictation.ts:17-28` (ponownie wstawia dyktowanie), SC:2404-2408.

Projekt: jeden ref w LS `{ taskId, value }` i hook `useAnswerDraft(initial)`, który inicjuje stan z refa i zapisuje do niego. Obejmuje istniejący `letterDraft`. Dla dyktowania także `inputMethod` i numer ostatnio wstawionego tekstu.

Kryteria:
1. Po utracie i powrocie sieci (także powyżej 1 s) wracają: słowo, litery, odpowiedź otwarta, rachunek, luka, skracanie, klocki, pary, grupy, tekst z lukami, wybrane pojęcia. Treść zadania nadal znika offline (świadoma reguła).
2. Szkic należy do jednego `taskId`, ginie z zadaniem i sesją, nie trafia do trwałej pamięci ani logów.
3. Po „Spróbuj jeszcze raz” obowiązuje dotychczasowe `keepDraftOnRetry`.
4. Karta offline i karta błędu są ogłaszane czytnikowi; po powrocie, gdy `busy` spadnie, fokus trafia do zadania, nie na `body`.
5. Brak sieci przy starcie aplikacji lub sesji daje „Nie ma internetu. Zaczekaj chwilę.” z ponowieniem, nie „Coś nie zadziałało”.

### Task 3: Przycisk nagrywania i pierwsze użycie mikrofonu

Źródło: report-2 pkt 1, 2 i 7; report-5 pkt A, B, G. Pliki: `exercises/SpeechRecordButton.tsx`, `exercises/SpeechView.tsx`, `styles.css`, SC, `messages.ts`. Testy zapisujące stare zachowanie: `SpeechRecordButton.test.tsx:84-90`, `technical-continuation.test.tsx:28`, `kid-ui-layout.spec.ts:551`, `kid-layout-stability.spec.ts:400`.

Kryteria:
1. `kid-record` ma w każdym stanie widoczne tło i ramkę z tokenów akcji głównej (granica ≥ 3:1, tekst ≥ 4,5:1), wysokość ≥ 54 px; nagrywanie różni się od spoczynku nie tylko tekstem. Tylko CSS, bez `ActionButton` (jego `whileTap` kłóci się z przytrzymaniem). Dotyczy też dyktowania.
2. Reguła `opacity: .55` z `apps/web/src/app/globals.css:75` nie działa w Kid UI: nadpisz ją w stylach Kid UI dla wszystkich wyłączonych przycisków, dając czytelny stan nieaktywny (tekst ≥ 3:1). Panel rodzica bez zmian.
3. Teksty zależne od trybu (hold / toggle), wiersz statusu nadal mieści się w zarezerwowanych 40 px na 320 i 390 px:
   - prośba o mikrofon: „Przytrzymaj, żeby włączyć mikrofon.” / „Dotknij, żeby włączyć mikrofon.”
   - po zgodzie, gdy pierwszy gest tylko włączył mikrofon: „Mikrofon działa. Przytrzymaj i powiedz.” / „Mikrofon działa. Dotknij i powiedz.”
   - cisza: „Nie słychać słowa. Przytrzymaj i powiedz jeszcze raz.” / „… Dotknij i powiedz jeszcze raz.”
   - za krótko: „Za krótko. Przytrzymaj i powiedz całe słowo.” / „Za krótko. Dotknij i powiedz całe słowo.”
4. Po odmowie zgody przy zadaniu widać `micDenied`, a „Dalej” jest pełną akcją główną. Tak samo w zadaniu mówionym bez mikrofonu.
5. „Powiedz na głos” pojawia się na ekranie raz, z mikrofonem i bez.

### Task 4: Długie sprawdzanie nagrania nie więzi dziecka

Źródło: report-5 pkt F. Pliki: S/`attempts.ts` (`startAttempt` ~495, `:56`, `:611-614`, `finalizeAttempt` ~807, `lazyFinalizeProcessing` ~887), S/`lessons/lesson-attempts.ts:979`, S/`sessions.ts` (`closeSessionKnowledge`), S/`speech.ts:39`, SC (`endNow` ~1198), LS:353, K/`api/client.ts:89-94`.

Kryteria:
1. `skip` przy próbie `processing` kończy ją pod tą samą blokadą jako techniczną (wymuszone `lazyFinalizeProcessing`), potem zapisuje pominięcie. Późny `finalizeAttempt` nie dopisuje oceny ani ekspozycji. `disableSessionMicrophone` nie jest właściwą operacją i mikrofon w następnych zadaniach zostaje włączony.
2. Zakończenie sesji najpierw zamyka trwające próby jako techniczne; podsumowanie i postęp nie rozjeżdżają się.
3. Po 8 s od wysłania nagrania (licznik obejmuje sam POST, który może czekać do 30 s) widać „To trwa dłużej niż zwykle. Możesz poczekać albo iść dalej.” i „Dalej”; ✕ działa podczas sprawdzania. Klient ignoruje wynik porzuconej próby.
4. Test integracyjny: skip w trakcie, późny wynik, powtórzone żądanie z tym samym kluczem, koniec sesji w trakcie. Test kontrolera z kontrolowanym zegarem.

### Task 5: Druga próba w rachunkach i rozwiązanie po błędzie

Źródło: report-1 pkt 1. Pliki: S/`lessons/lesson-attempts.ts` (`:366`, `:654-713`, `taskStateAfterAttempt` ~785, obie finalizacje przed `withExerciseExplanation` ~1261 i ~1770), S/`lessons/lesson-shorten.ts:147-160`, LS (`correction` ~302, `submittedTextRef` ~207-219), `LessonSentenceView.tsx`, `docs/architecture.md`, `docs/SPEC.md`. Przeczytaj `docs/agents/lessons.md`. Testy: `lesson-calculation*.spec.ts`.

Kryteria:
1. Trening: po pierwszym błędnym wyniku `lesson_calculation` (`verdict === "closed_incorrect"`, bez wcześniejszej oceny, nie zadanie następcze) zadanie zostaje `issued` na dokładnie jedną poprawkę. Osobna gałąź obok `offersCorrection`, bez warunku gradera. Dziecko widzi podpowiedź metody i „Popraw odpowiedź”.
2. Druga akcja przy poprawce (rachunki i odpowiedź otwarta szkoły) brzmi „Pokaż odpowiedź” zamiast „Dalej”: pokazuje rozwiązanie tonem neutralnym i zamyka zadanie bez drugiej liczonej oceny. Użyj istniejącej modalności, jeśli daje dokładnie ten skutek.
3. Gdy zadanie się zamyka, wynik jest błędny lub niepełny, a feedback nie ma rozwiązania, dziecko dostaje rozwiązanie (`correctTextFor`), a ekspozycja jest zapisana i zamknięta przed wysłaniem. Dotyczy też pierwszego błędu bez wolnego wywołania gradera; nie dotyczy „Skróć odpowiedź”. Skutek (późniejsze próby celu nie są samodzielne) opisz w architekturze.
4. Pierwsza ocena pozostaje jedyną liczoną. Kartkówka bez zmian. Ponowienie z tym samym kluczem zwraca ten sam wynik.
5. Test integracyjny: obie próby, „Pokaż odpowiedź”, kartkówka, powtórzone żądanie, ekspozycja przed odpowiedzią. Wybór w lekcjach zostaje bez drugiej próby (świadomie, P3).

### Task 6: Czytelny wynik odpowiedzi

Źródło: report-2 pkt 2; report-3 pkt 2 i 3; report-1 pkt 2 i 5; report-5 pkt G i H. Pliki: `styles.css`, `components/AnswerGrid.tsx:151-152`, LS (`answerDockTone`), `ExerciseFeedbackDock.tsx`, `AnswerFeedback.tsx:85-90`, `SpeechFeedbackCard.tsx`, widoki par, grup, pojęć i tekstu z lukami, C/`kid.ts` (`AttemptDtoSchema`), S/`attempts.ts` (`dtoOf` ~446), S/`lessons/lesson-attempts.ts` (~1188, ~1804).

Kryteria:
1. Po odpowiedzi tekst wybranej i poprawnej opcji ma kontrast ≥ 4,5:1 liczony z przezroczystością. Ikony ✓/✕ wyśrodkowane w odznace (± 1 px).
2. „Nie pamiętam” w lekcji: ton neutralny z ikoną informacji; treść, nagranie i zapis trudności bez zmian.
3. Po ostatniej nieudanej próbie w słówkach panel mówi „Jeszcze to poćwiczymy.”.
4. Ujawnienie w lekcji: „Poprawna odpowiedź:”, rozmiar tekstu dopasowany do długości, pytanie widoczne. Słówka zachowują „To słowo to:”.
5. Pary, grupy, pojęcia i tekst z lukami po błędzie: ✓/✕ na elementach dziecka i rozwiązanie w osobnych wierszach (nie z dzielenia `correctText`). Pole `itemResults?: [{ itemId, correct, correctTargetId? }]` na `AttemptDtoSchema`, liczone przy odczycie z `attempts.answer` i `answerKey`, więc ponowienie daje to samo bez migracji. Tylko w treningu, po zamknięciu zadania i gdy feedback już ujawnił rozwiązanie. Bez pola klient pokazuje dotychczasowy tekst. Odpowiedzi dziecka w grupach nie wyjeżdżają poza osiągalny obszar przy 390×844.
6. 844×390: poprawny zapis w panelu widoczny w całości, „Dalej” go nie zasłania. Legenda wymowy przy 390×844 widoczna cała, próbki nie łamią się po literze.

### Task 7: Mechanika ćwiczeń

Źródło: report-1 pkt 3, 4, 6, 7; report-2 pkt 4 i 6; report-5 pkt I. Pliki: `LetterCompletionView.tsx`, `lesson/assignment-state.ts`, `LessonGroupView.tsx`, `LessonSentenceView.tsx:33`, `LessonOrderView.tsx`, `ExerciseFrame*`, LS (`handlePaneMount` ~247). Testy: `assignment-state.test.ts`, `lesson-assignment-layout.spec.ts`, `helpers/lesson-assignment-task.ts`.

Kryteria:
1. „Uzupełnij litery”: litera wpisana w zajętą lukę zastępuje ją (klik, strzałka, powrót po „Spróbuj jeszcze raz”).
2. Grupowanie: na starcie żadna grupa nie jest aktywna. Grupa → elementy: grupa zostaje aktywna. Element → grupa: nie zostawia aktywnej grupy. Podpowiedzi: „Dotknij grupy albo słowa.”, „Wybierz, co pasuje do grupy: {group}”, „Do której grupy pasuje: {item}?”. Na 390×844 przy trzech grupach i sześciu elementach wszystkie elementy widoczne bez przewijania.
3. Odpowiedź otwarta, poprawianie i przekształcanie zdania: pole wielowierszowe także bez mikrofonu i w kartkówce. Rozdziel `multiline` od `speech` (dziś jedno steruje polem, mikrofonem i `inputMethod`). Enter działa jak dotąd.
4. `lesson_error_fix` zaczyna z tekstem zdania w polu; „Sprawdź” nieaktywne, dopóki tekst się nie zmieni (jak `canSubmit` poprawki). Jeżeli klucze ocen tego typu przyjmują samo słowo zamiast zdania, sprawdź to w domenie i nie pogarszaj oceny.
5. Klocki zdania są przyciskami w drzewie dostępności. Angielskie słowa w słówkach mają `lang` z locale treści.
6. Po przejściu do nowego zadania fokus trafia na polecenie (`tabIndex=-1`) lub pole, nigdy na `body`; robi to `handlePaneMount`, tylko gdy fokusu nie ma już w panelu (`AnimatePresence mode="wait"` montuje panel po wyjściu starego).
7. Na telefonie w pionie treść zadań pisemnych stoi pod poleceniem z takim samym odstępem jak w zadaniach z wyborem. Pozycja głównej akcji (rezerwa drugiego slotu) zostaje bez zmian: to zapisana decyzja o stabilności układu.

### Task 8: Wyjścia z podsumowań i uczciwy koniec sesji

Źródło: report-2 pkt 3; report-3 pkt 4–7 i #266; report-4 pkt 3 i 7. Pliki: `SummaryScreen.tsx`, `MockTestSummaryScreen.tsx`, `LessonMockTestSummaryScreen.tsx`, `SessionActivityResultView.tsx`, `DeckScreen.tsx` (znacznik czasu), `KidApp.tsx`, SC (`:1087`, `learnAgain`), C/`kid.ts` (`SessionDtoSchema` ~469), S/`sessions.ts` (`sessionDto` ~231, `:1070`, `:1141-1157`), `docs/SPEC.md` §19.1 i §36. Testy ze starym zachowaniem: `kid-flow-screens.spec.ts:296,370`, `mock-test-views.test.tsx:65`, `mock-test.spec.ts:34,65,88`, `lesson-mock-test.spec.ts:140`, `lesson-mock-precision-layout.spec.ts:114`, `kid-activity-lifecycle.spec.ts:57,161`, `reward-summary.test.tsx`, `summary-states.test.tsx`, `kid-motion.spec.ts`.

Kryteria:
1. Po nauce przycisk główny „Wybierz zestaw” (bez ikony powtórki) otwiera listę. „Zmień profil” przy wielu profilach.
2. Po obu kartkówkach: główna „Poćwicz ten zestaw”, obok „Wybierz zestaw”; „Zmień profil” tylko przy wielu profilach, jako najsłabsza akcja. Przycisk nigdzie nie nazywa się „Kto się dziś uczy?”. Wyjście ze startu kartkówki: „Wróć”.
3. Konfetti i „Gotowe!” tylko, gdy nie było ręcznego końca i ostatnie zadanie miało `(remainingScreens ?? remainingAssessed) <= 1`. W pozostałych i nieznanych przypadkach tytuł „Na dziś koniec”, a pod nim tylko „Do następnego razu!” (bez powtórzenia).
4. Punkty: samo „Zdobyto {n} pkt”, przy 0 nic. Dziecko nie widzi słowa „zatwierdzony”, sekund ani „—”: na liście „Dziś: 12 minut nauki” (poprawna odmiana; poniżej minuty i bez danych nic).
5. Omówienie kartkówki: „Dobrze: 1 z 8 słów” (po „z” zawsze dopełniacz: „z 1 słowa”, „z 2 słów”; dla lekcji „pytań”), bez procentu. Gwiazdki tylko, gdy jest co najmniej jedna. Raport rodzica bez zmian. SPEC §19.1 zaktualizowany.
6. Opcjonalne `timeRemainingSeconds` w `SessionDto`, liczone przez serwer przy odpowiedzi ze wspólnej reguły `domain/session-limits.ts`. Start kartkówki: „Masz na to około {n} minut.” (dopełniacz). Po czasie: „Czas się skończył. Wcześniejsze odpowiedzi są zapisane.” bez ekranu błędu, także gdy odpowiedź dostała 409. Ręczne przerwanie: „Kartkówka przerwana. Reszta zadań jest niesprawdzona.”
7. Reguła treningu po limicie czasu bez zmian (koniec od razu, spokojny tytuł z pkt 3).

### Task 9: Podsumowanie mówi, co się udało

Źródło: report-3 pkt 1. Pliki: `packages/server/src/domain/session-summary.ts`, S/`sessions.ts` (`closeSessionKnowledge`, zapytanie ~1398-1409), C/`kid.ts` (`SessionSummaryDtoSchema` ~568), `SummaryScreen.tsx`.

Kryteria:
1. Opcjonalne `recognition?: { practicedWords, firstTryWords }` w `SessionSummaryDto`. O słowie decyduje pierwsza ocena listening/reading w sesji: `attemptNumber = 1`, poprawna, bez wcześniejszego ujawnienia odpowiedzi w zadaniu i bez zadania z jedną opcją. Pomijane w lekcji i kartkówce. Stara zamrożona `context.summary` i starszy klient działają.
2. Ekran: „Ćwiczone słowa: 6”, a przy `firstTryWords > 0` także „Rozpoznane od razu: 4”. Nic nie sugeruje opanowania.
3. Etykiety: „Z pamięci, bez pomocy”, „Napisane bez pomocy”; w liście „przypominanie”, „pisanie”. „Jeszcze poćwiczymy” z dopiskiem „Jeszcze do nich wrócimy.”.
4. Test domenowy: powtórzona próba, pominięcie, ocena techniczna, jedna opcja. Integracyjny: zakończenie i ponowny odczyt. `kid-flow.spec.ts:1183` ma nadal coś sprawdzać.

### Task 10: Lista zestawów i rozpoczęta sesja

Źródło: report-4 pkt 4; report-2 pkt 5; zgłoszenia 264 i 272. Pliki: `packages/server/src/modules/reporting/kid.ts` (`listKidDecksSnapshot`, `:86`, `:217`), `DeckScreen.tsx`, `MockTestSummaryScreen.tsx` (`SessionConflictScreen`), SC (`:820`, `:877`, `:954`, `:972`). Testy: `profile-decks.test.tsx:139`, `deck-screen.test.ts`, `kid-decks-layout.spec.ts`.

Kryteria:
1. Rozpoczęty zestaw jest pierwszy, oznaczony „Zaczęte”, główna akcja „Wznów naukę”, także dla czytającego. Źródłem jest `activeSession`, nie `resumeOnly` (to pole zostaje bez zmian). Sesja po oknie wznowienia (`lastActivityAt`, `RESUME_WINDOW_MS` przez barrel learning) nie jest pokazywana jako zaczęta. Aktywna kartkówka wznawia się sama i nie wymaga etykiety; `daily_round` bez zmian.
2. Zakończenie zaczętej sesji z listy: „Zakończ naukę”, dostępne też dla czytającego, pyta istniejącym `EndSessionConfirm`; „Ćwiczę dalej” wznawia sesję.
3. Konflikt: „Masz zaczęty zestaw: {title}.”, przyciski „Wróć do niego” i „Zakończ go i wybierz inny”; przy kartkówce dodatkowo „Niezrobione zadania zostaną niesprawdzone.”. Po zakończeniu dziecko trafia na listę.
4. W wierszu „Ucz się” jest główną, podpisaną akcją, kartkówka słabszą. Dotknięcie wiersza lub karty uruchamia naukę: `onClick` na wierszu ignorujący `closest("button")`; dla klawiatury i czytnika jedyną kontrolką pozostaje przycisk. Odstęp ≥ 8 px wokół „Próbna kartkówka” nic nie uruchamia.
5. „Rekomendowane” → „Polecane” (także SPEC i spec Zatoki etap 1, jeśli to opisuje).

### Task 11: Ścieżka dziecka, które nie czyta

Źródło: report-4 pkt 1, 2, 6; report-5 pkt E. Pliki: SC (`:514-537`, `loadNext` ~1067, `autoPlayStoryAudio` ~1911), `session/guidance-audio.ts`, LS (`handlePaneMount`), `DeckScreen.tsx`, `EndSessionConfirm.tsx`, C/`ui-audio.ts:26`, `messages.uiAudio`, `domain/ui-audio-catalog.ts`, `packages/server/src/modules/materials/ui-audio.ts:172`, S/`sessions.ts:378`, `apps/worker/src/main.ts:12`.

Projekt: jedna cicha metoda kontrolera na wzór `autoPlayStoryAudio`, wołana z `handlePaneMount`: polecenie → wzorzec → auto-nagrywanie. Po każdym kroku sprawdza epokę, generację odtwarzania i otwarte potwierdzenie końca. Dla nieczytających zastępuje start z `loadNext`.

Kryteria:
1. Przy `canRead === false`: polecenie gra samo przy pierwszym zadaniu danego typu w sesji, potem z przycisku; wzorzec jak dotąd. Lista zestawów i podsumowanie grają raz po wejściu. Wybór profilu tylko z przycisku. Dziecko czytające nie słyszy nic nowego.
2. Feedback gra sam: sukces `correct`; przy możliwej drugiej próbie `retry`; po ostatniej próbie `incorrect`, a po nim ujawnione słowo, jeśli jest nagranie.
3. Dotknięcie odpowiedzi lub mikrofonu, zmiana zadania i wyjście zatrzymują głos. Auto-nagrywanie nie nagrywa polecenia. Zablokowany autoplay jest cichy.
4. `picture_recognition`: nagranie polecenia i „Nie pamiętam” z ikoną `question` (ikona także w `picture_recall`). `dont_remember` idzie bez wcześniejszego hint; dziecko widzi poprawną opcję z nagraniem z feedbacku. Angielskie słowo nie gra przed odpowiedzią (SPEC §12.4a). Opisz w architekturze skutek: samodzielna trudność.
5. Nowe nagrania: polecenie `picture_recognition`, „Kończymy na dziś?”, „Poproś rodzica o zestaw do nauki.”. `ready` i `assets` zostają przy 17 kluczach; nowe w opcjonalnym polu najwyższego poziomu `extraAssets`. Brak nagrania = brak głośnika, bez błędu i bez blokady startu. Test: stary schemat klienta przyjmuje nową odpowiedź.
6. „Kończymy na dziś?”, „Zakończ naukę” i pusty stan („Poproś rodzica o zestaw do nauki.”) mają ikony, a dla nieczytającego głos. Błąd startu dla nieczytającego ma ikony ponowienia i wyjścia.
7. Nieudane nagranie w „Posłuchaj i wybierz”: „Posłuchaj jeszcze raz” i neutralne „Dalej” (SPEC §36, bez oceny wiedzy); opcje nieaktywne do pierwszego udanego odsłuchu.

### Task 12: „Wstecz” w aplikacji dziecka

Źródło: report-4 pkt 5. Pliki: opcjonalny adapter `navigation` w `KidApp` (interfejs w kid-ui, implementacja w hoście `apps/web`), `MainActivity.kt:80` tylko do sprawdzenia. Test ryzyka: `kid-theme-scope.spec.ts:43-45`.

Projekt: jeden wpis-strażnik ze znacznikiem w `history.state`, dodawany po geście od listy zestawów w głąb, bez `push`/`back` w cleanupie. `popstate` woła akcję ekranu i odnawia wpis; bez akcji przepuszcza.

| Ekran | „Wstecz” |
|---|---|
| profil | zwyczajnie poza aplikację |
| lista zestawów, wiele profili | wybór profilu |
| lista zestawów, jeden profil | zwyczajnie poza aplikację |
| start kartkówki | `cancelMockTest`, lista |
| nauka, zamknięte pytanie | otwiera „Kończymy na dziś?” |
| nauka, otwarte pytanie | zamyka pytanie |
| podsumowania, konflikt, błąd startu | lista zestawów (konflikt: bez kończenia sesji) |
| wczytywanie, `busy` | nic, wpis odnowiony |

Kryteria: tabela działa (test jednostkowy i Playwright z gestem); przeładowanie w sesji i StrictMode nie mnożą wpisów; „Strefa rodzica” i powrót z panelu jak dotąd; kid-ui nie sięga do `window.history` poza adapterem. Brak testu na prawdziwym Chrome Android i w WebView raportuj.

### Task 13: Język i drobne niespójności

Źródło: report-2 pkt 8, 9, 10; report-1 „Drobne”. Pliki: `messages.ts`, `exercise-presentation.ts`, `SpeechFeedbackCard.tsx`, `DeckScreen.tsx`, `SummaryScreen.tsx`, `docs/SPEC.md` §6 (cytuje „Usłyszałem: …”).

Kryteria:
1. Aplikacja nie mówi o sobie w rodzaju męskim; pilnuje tego test na jawnej liście form w `messages.kid` i `messages.uiAudio`. Zamiany: „Słychać: {word}”; „Nie słychać słowa. Spróbuj jeszcze raz.”; „Nie udało się rozpoznać słowa.”; „To właściwe słowo. Wymowa nie została sprawdzona.” (`feedbackContentMatched`); „Nie słychać wyraźnie. Powiedz jeszcze raz.” (`dictationNotHeard`); „Sprawdź, czy wszystko się zgadza. Możesz poprawić.” (`dictationHeard`).
2. Prostsze słowa: „Pogrupuj.” → „Dopasuj do grup.”; „Wybierz 2–3 najważniejsze słowa do odpowiedzi.”; „Pomnóż odległość na mapie przez drugą liczbę skali. Potem zamień jednostkę.”; „Tak to brzmi” / „Posłuchaj, jak to brzmi”; legenda „podkreślone — poćwicz”, „bez koloru — nie wiadomo”, „zielone — brzmi dobrze”.
3. Teksty będące częścią zapisanego materiału, generatora lub walidacji: sprawdź użycia; nie psuj opublikowanych lekcji. Co zostaje, zapisz w raporcie.
4. Zadania dotykowe i wybór angielskiego słowa nie mają ikony ucha. Zdublowane „Dotknij słowa” znika.
5. Awatar dziecka przy „Cześć, …!” i na podsumowaniu.
6. Istniejących tekstów `uiAudio` nie zmieniaj (nowy fingerprint = nowe nagranie i przerwa w gotowości).

### Task 14: Domknięcie

1. Uruchom `.superpowers/ux-audit/gallery.spec.ts` na gałęzi, obejrzyj zrzuty i popraw regresje wyglądu.
2. `pnpm check`, `pnpm test:integration`, `pnpm test:e2e:shards --base-port=25600` zielone.
3. Dokumentacja zgodna z zachowaniem; `docs/agents/kid-ui.md` uzupełnione o wspólne mechanizmy (szkic odpowiedzi, strażnik dotyku, „wstecz”).
