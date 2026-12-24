# Pisanie w dodatkowych sesjach słówek

Data: 2026-12-24. Zlecenie właściciela: „przygotuj projekt pisania w dodatkowych sesjach”. Status: zaakceptowany przez właściciela 2026-12-24 po przeglądzie trzech krytyków.

## Po co

Gdy planer nie ma nic należnego ani nowego, reszta sesji to wyłącznie rozpoznawanie (`docs/SPEC.md` §17). W raporcie nauki najaktywniejszego profilu dzień przed sprawdzianem dał 140 prób rozpoznawania i 11 przypominania, a trzy dni wcześniej 144 i 12.

Cel: czytające dziecko, które samo ćwiczy dalej, w co drugim dodatkowym zadaniu pisze słowo z podpowiedzią liter.

To uzupełnienie, nie zamiennik daty sprawdzianu. Z wpisaną datą planer już dziś przez 48 godzin daje pisanie całych słów (§19) i w przeddzień jest to mocniejsze. Czy data była wtedy wpisana, nie sprawdzono.

## Co zobaczy dziecko

Dziesięć słów, każde miało już zadanie wpisania z pamięci, nic należnego:

| Zadanie | Dziś | Po zmianie |
| --- | --- | --- |
| 1 | posłuchaj i wybierz | posłuchaj i wybierz |
| 2 | przeczytaj i wybierz | „poniedziałek” → `M_n_a_` |
| 3 | posłuchaj i wybierz | przeczytaj i wybierz |
| 4 | przeczytaj i wybierz | „środa” → `W_d_e_d_y` |

Gdy „poniedziałek” wróci z literami następnym razem, luki będą w drugiej połowie: `_o_d_y`.

Ekran uzupełniania liter już istnieje (dziś jako poprawka po błędzie w pisowni) i się nie zmienia, tak samo „Nie pamiętam” i druga próba.

## Reguły

1. Dotyczy tylko ostatniego kroku planera w zestawie standardowym (powody `filler-practice` i `extra-practice`). Wszystko, co planer wybiera wcześniej, zostaje bez zmian.
2. Litery wypadają przy nieparzystym `nextOrdinal`, gdy profil czyta (`capabilities.exerciseTypes`) i pula utrwalania ma słowo po pierwszym zadaniu przypominania (`introducedSkills.recall`), niezarezerwowane dla należnego sprawdzenia.
3. Z tych słów wybieramy to, które miało najmniej zadań z literami. Remis rozstrzyga dotychczasowa kolejność puli.
4. W pozostałych slotach zostaje rozpoznawanie. Gdy jest słowo do liter, świeże słowa dostają słuch przy `nextOrdinal % 4 === 0`, inaczej tekst; bez tego parzyste sloty dawałyby sam słuch. Gdy takiego słowa nie ma, wszystko jest jak dziś.
5. Maska na zmianę: przy parzystej liczbie dotychczasowych zadań z literami dzisiejsza (`M_n_a_`), przy nieparzystej odwrotna (`_o_d_y`). Inaczej dziecko w kółko wpisywałoby te same litery, w `red` zawsze samo `e`. Poprawka po wsparciu zostaje przy dzisiejszej masce.
6. Odpowiedź jest oceniana, ale widoczne litery to wsparcie: nie wydłuża ani nie przerywa serii, nie przesuwa terminu powtórki i nie przybliża opanowania. Tak jest już dziś (`task-assistance.ts`, `series-projection.ts`).
7. Budżet i limit czasu sesji bez zmian.

Reguła 3 jest potrzebna. Zwykłe „co drugie słowo z kolejki” daje litery stale tym samym słowom. Symulacja na kopii `selectTask`, 4 sesje po 20 zadań, bez błędów i zadań należnych:

| Słów w zestawie | Bez liter: zwykła kolejka | Bez liter: reguła 3 | Liter na słowo: reguła 3 |
| --- | --- | --- | --- |
| 2 | 1 | 0 | 20 |
| 6 | 3 | 0 | 6–7 |
| 10 | 5 | 0 | 4 |
| 10, w tym 8 opanowanych | 9 | 0 | 4 |
| 20 | 10 | 0 | 2 |
| 26 | 13 | 0 | 1–2 |

Litery to 10 z 20 zadań sesji.

## Warianty

- **A. Uzupełnianie liter (wybrany).** Gotowy ekran, ocena i kwalifikacja; zmiana w jednym kroku planera. Wada: to słabsze przypominanie niż pisanie od zera, zwłaszcza w krótkich słowach.
- **B. Zwykłe wpisywanie z pamięci.** Mocniejsze, ale po 5 minutach od ujawnienia liczyłoby się jako samodzielne, więc kilka sesji jednego dnia budowałoby serię i oddalało powtórki.
- **C. Wpisywanie z pamięci oznaczone jako ćwiczenie.** Mocniejsze i bez wady B, ale wymaga nowego rodzaju wsparcia w ocenie, historii i odbudowie postępu. Do rozważenia, gdy A okaże się za łatwe.

## Zmiany w kodzie

- `packages/server/src/domain/scheduler.ts`: krok 6 w `selectTask`, pole kandydata `letterCompletionCount`, wybór maski w `TaskPlan`. Zadanie ujawnia klucz własnego celu, jak poprawka po wsparciu.
- `packages/server/src/domain/letter-fragment.ts` i `task-materialization.ts`: druga maska.
- `packages/server/src/modules/learning/sessions.ts`: istniejące zapytanie o wprowadzone etapy czyta też `letter_completion` i liczy zadania na słowo. Sloty planu układanego przy starcie trzeba doliczyć przed warunkiem, który pomija wszystko poza `stage-introduction`.
- Dokumentacja: `docs/SPEC.md` §12.7 (litery nie tylko w cyklu wsparcia, dwie maski) i §17, `docs/architecture.md` §9.3.

Bez migracji, nowych zapytań, zmian API, DTO, Kid UI i tekstów. Plan nadal powstaje w transakcji startu sesji; trwające sesje kończą się według przypiętego planu.

**MCP i skill:** kontrakt bez zmian. Poprawne uzupełnienia trafiają do istniejącego `correctNotIndependent` dla `recall` i `spelling`, więc te liczby wzrosną.

## Testy

- Domena: slot nieparzysty daje litery z kluczem celu w ujawnieniach; słowo bez wprowadzonego przypominania i zarezerwowane jest pomijane; nieczytający i brak kandydata → dzisiejsze rozpoznawanie; przebieg 4 × 20 dla zestawów z tabeli, w którym liczby liter różnią się najwyżej o 1.
- Maska: obie dla `Monday`, `red`, `Hi`, `New York!` i `A`; każda ma co najmniej jedną lukę.
- Integracja (blok `extra-practice` w `sessions.test.ts`), słowa z ocenionym już przypominaniem: poprawne uzupełnienie nie zmienia serii, statusu ani `next_review_at`; przy 4 słowach i budżecie 4 druga sesja daje litery dwóm pozostałym słowom.
- E2E: bez nowego specu, ekran jest pokryty; przed PR pełny `pnpm test:e2e:shards`. `driveUntil` w `kid-flow.spec.ts` nie obsługuje liter; uzupełnić tylko, jeśli na nie trafi.

## Skutki uboczne do zaakceptowania

- Pisanie trwa dłużej niż wybór, więc wolniej piszące dziecko może częściej skończyć sesję limitem czasu.
- Po dwóch błędach albo „Nie pamiętam” wsparcie przychodzi na początku następnej sesji, bo plan powstaje przy starcie. Tak jest dziś, ale pisanie uruchomi to częściej: pięć trudnych słów to pięć kart i pięć poprawek na początku.
- Słowo z błędem w literach trafia do „Jeszcze poćwiczymy” w podsumowaniu i do raportu rodzica. Znika dopiero po samodzielnym sukcesie, także gdy druga próba była dobra. Dziś dodatkowe sesje nie miały pisania, więc ta lista bywała pusta.
- Rozpoznawania ze słuchu będzie mniej: z około 40 na 80 zadań do 12–20.
- Druga maska zasłania pierwszą literę, więc w `Monday` dziecko musi wpisać wielkie „M”, jak przy pisaniu całego słowa (§12.8).
- Słowo jednoliterowe nie ma widocznej podpowiedzi, a odpowiedź i tak liczy się jako wspomagana.
- Nowa wersja zestawu zaczyna liczenie od zera. To tylko kolejność ćwiczeń.

## Poza zakresem

Zestawy obrazkowe, dzieci nieczytające, limit nowych słów, data sprawdzianu przy przypisaniu, karta „Dziś”, dłuższe odstępy powtórek.

## Po czym poznamy, że działa

W raporcie nauki, w dniu z kilkoma dodatkowymi sesjami czytającego dziecka, zadań z pisaniem jest mniej więcej tyle, co rozpoznawania. To mierzy ćwiczenie, nie pamięć: tę pokażą dopiero samodzielne sprawdzenia w kolejnych dniach.
