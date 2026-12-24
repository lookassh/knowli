# Reguły wyglądu i ruchu

Wzór: makieta <https://claude.ai/artifact/QSrHT5jQqZtk2QMJoCXNQJ> (prywatna, właściciela), wiersze „Spokojny” i „Spokojny: trudniejsze ekrany”. Gdy makieta i ten plik się różnią, obowiązuje ten plik.

Nazwy ról to tokeny `--md-sys-color-*`; `success`, `on-success`, `warm`, `on-warm` to `--kid-color-*`. Nowe rozmiary (słowo, kręgi, linia postępu) trafiają do bloku tokenów w `styles.css`. Wysokość i szerokość w warunkach to `@media (min-height)` i `@media (width)`, jak w dzisiejszych regułach. `vh` i `vw` zapisuj jako `calc(N * var(--kid-vh))` i `calc(N * var(--kid-vw))`.

## 1. Rozmiary

| Element | Warunek | Rozmiar |
| --- | --- | --- |
| Słowo w `reading`, `reverse_recognition` i `speech` bez wizualizacji, do 10 znaków | wysokość ≥ 681 px | `min(3.75rem, 14.7vw)` |
| Jw., 11–16 znaków | wysokość ≥ 681 px | `min(2.75rem, 11.3vw)` |
| Słowo w `speech` z wizualizacją, do 16 znaków | jak krąg w tym zadaniu | `min(2.75rem, 11.3vw)` |
| Słowo dłuższe niż 16 znaków, niższe okno i pozostałe zadania | — | jak dziś |
| Krąg odsłuchu, `listening` | wysokość ≥ 681 px | `clamp(64px, 11.4vh, 96px)` |
| Krąg odsłuchu, `picture_listening` | szerokość < 600 px i wysokość ≥ 781 px | jw. |
| Krąg mówienia, `speech` bez wizualizacji, do 16 znaków | wysokość ≥ 681 px | `clamp(128px, 20.8vh, 176px)` |
| Krąg mówienia, `picture_speech`, `picture_recall` oraz `speech` z wizualizacją i tekstem do 16 znaków | wysokość ≥ 781 px | `128px` |
| Krąg na liście zestawów | wysokość ≥ 681 px | `128px` |
| Krąg na końcu nauki | wysokość ≥ 681 px | `176px` |
| Linia postępu | zawsze | wysokość 4 px |

- „Z wizualizacją” znaczy: `SpeechView` pokazuje nad słowem ilustrację albo `Visual` (kolor, liczbę, sekwencję). Zwykły zestaw z obrazkami daje właśnie taki `speech`.
- Długość liczy się w znakach całego tekstu, ze spacjami (`Array.from(text).length`). Wybór stopnia to jedna czysta funkcja z testem na granicach 10/11 i 16/17.
- Interlinia dużego słowa wynosi 1,1. Słowo nie łamie się w środku.
- Poza warunkami z tabeli kontrolka zachowuje dzisiejszy kształt i miejsce: odsłuch jest w wierszu polecenia, mówienie jest pastylką 64 px, zestaw i koniec mają zwykły układ bez kręgu.
- Główna akcja ma co najmniej 54 px, każdy inny cel co najmniej 48 px. Wyjątki są dzisiejsze: 48 px mają akcje w wierszach zestawów i `kid-slow-next`.

## 2. Kolory i ramki

| Element | Wygląd |
| --- | --- |
| Główna akcja: `ActionButton` `filled` i klasa `.kid-primary` | tło `inverse-surface`, tekst `inverse-on-surface`; na wszystkich ekranach dziecka. Nie dotyczy przycisku mówienia: do historyjki 2 zachowuje on dzisiejszy kolor |
| „Nie pamiętam” | `ActionButton` `text`, w tym samym miejscu co dziś |
| Polecenie | `on-surface-variant`, także jego ikona |
| Przycisk ustawień mikrofonu i „?” (`GuidanceButton`) | w spoczynku ramka przezroczysta; wariant i `data-variant` bez zmian |
| Krąg (odsłuch, mówienie, zestaw) i pastylka mówienia | bez wypełnienia, treść `on-surface`, krawędź `primary`: 4 px w odsłuchu, 5 px w kręgu mówienia i zestawu, 2 px w pastylce |
| Krąg i pastylka nieaktywne (po wyniku, przy włączaniu mikrofonu, kończeniu nagrania i sprawdzaniu) | bez wypełnienia, krawędź `outline`, treść `on-surface-variant` |
| Krąg wyniku na końcu nauki | krawędź 5 px `outline-variant`, liczba `on-surface`; ma nie wyglądać jak przycisk |
| Karty, panele, listy | samo wypełnienie `surface-container`, bez ramki; kreski między wierszami listy zostają. Ekran zadania zmienia historyjka 1; zestawy, profile, koniec nauki, kartkówkę i wspólną `RowList` — historyjka 3 |
| „Pokaż odpowiedź” | jak „Nie pamiętam” |
| Pozostałe przyciski poboczne z ramką | jak dziś |
| Pole tekstowe i puste miejsce na odpowiedź | zachowuje ramkę `outline`, bo pokazuje, gdzie pisać lub położyć odpowiedź |
| Fokus klawiatury | jak dziś, na każdym elemencie |

Czerwone role (`error*`) zostają tylko tam, gdzie dziś: w różnicach pisowni, fragmentach „nie na temat”, komunikatach błędu aplikacji, stanie „mikrofon niedostępny” i wyniku kartkówki.

### Stany odpowiedzi

Dotyczy opcji `AnswerGrid`, także słów kluczowych, oraz słów do wskazania w `lesson_notice`. Ramka ma w każdym stanie tę samą szerokość: 2 px przy tekście, 4 px przy obrazku.

| Stan | Tekst | Obrazek |
| --- | --- | --- |
| Do wyboru | `surface-container-high`, ramka przezroczysta | jw. |
| Zaznaczona (wybór wielu) | ramka `primary` i dzisiejszy znak zaznaczenia | jw. |
| Czeka na wynik | ramka `primary`, wypełnienie `secondary-container` | jw. |
| Poprawna | tło `success`, tekst `on-success`, znak ✓ | ramka `success`, ✓ na kole `success` |
| Wybrana błędnie | bez tła, ramka `outline`, tekst `on-surface-variant` przekreślony, znak ✕ na `surface-container-highest` | ramka `outline`, taki sam ✕ |
| Bez znaku, wybór jednej, inna opcja ma ✓ | tekst `on-surface`, cała opcja z kryciem 0,6 | bez tła i ramki |
| Bez znaku w pozostałych przypadkach | jak dzisiejsza opcja nieaktywna | jw. |

- Znaki i stany pochodzą tylko z `outcomes` przekazanych do `AnswerGrid`. Klient niczego nie zgaduje.
- „Bez tła i ramki” znaczy: ramka przezroczysta, więc rozmiar się nie zmienia.
- Obrazek nigdy nie blaknie: bywa samym kolorem, którego dziecko się uczy.
- Krycie 0,6 zastępuje dzisiejszy kolor nieaktywnego tekstu, nie nakłada się na niego. Kontrast wynosi wtedy 5,0.
- Przy wyborze wielu pominięta dobra odpowiedź nie ma znaku i nie blaknie. Podaje ją tekst rozwiązania, jak dziś.
- Nic nie znika i nie przesuwa się.

### Bloki lekcji

Dotyczy łączenia w pary, grup, luk i kolejności. Znaki przy elementach mają pary, grupy i luki; kolejność ma tylko tekst rozwiązania, bo serwer nie podaje dla niej `itemResults`.

| Stan | Wygląd |
| --- | --- |
| Do wyboru | `surface-container-high`, bez ramki |
| Zaznaczony | ramka `primary` |
| Położony lub połączony | `secondary-container` z tekstem `on-secondary-container`; linia pary `outline`; znak aktywnej luki `primary` |
| Poprawny | ramka i linia `success`, znak ✓ |
| Błędny | ramka `outline`, linia `outline` przerywana, znak ✕ na `surface-container-highest` |

Kafelek połączony z zaznaczonym nie ma ramki; wskazuje go grubsza linia, jak dziś. Kropki mają kolor linii. Pojemnik grupy, także aktywny, wygląda jak dziś.

### Panel wyniku

Tło to zawsze `surface-container`, tekst `on-surface`. Ton widać w znaku i tytule:

| `data-tone` | Koło znaku | Tytuł |
| --- | --- | --- |
| `correct` | `success` / `on-success` | `success` |
| `partial` | `warm` / `on-warm` | `warm` |
| `incorrect`, `technical`, `neutral` | `surface-container-highest` / `on-surface` | `on-surface` |

Teksty, ikony, kolejność treści, odsłuchy i akcje zostają. Fragmenty w karcie wymowy zachowują dzisiejszą zieleń (`success-container`) i żółć (`warm-container`), bo legenda nazywa te kolory. `data-tone` też, bo korzystają z niego testy.

## 3. Ruch

| Chwila | Co się rusza |
| --- | --- |
| Pytanie | nic, poza: dzisiejszym pierścieniem (`SoundRing`) na każdym przycisku, którego nagranie właśnie gra, wskaźnikiem głosu podczas mówienia, wskaźnikiem ładowania i pojawieniem się wpisanej litery (180 ms, samo krycie) |
| Dotknięcie | ściśnięcie do 0,97, wszędzie tam, gdzie dziś jest 0,92 albo 0,95 |
| Dobra odpowiedź | jeden puls 420 ms: skala .96 → 1.04 → 1 |
| „Prawie”, błąd, brak wyniku | znak i panel pojawiają się przez krycie, bez pulsu |
| Zmiana zadania lub ekranu | krycie: wyjście 120 ms, wejście 180 ms, bez przesuwania |
| Panel wyniku | krycie 180 ms |
| Pasek postępu | dotychczasowe `scaleX`, bez sprężystego odbicia |
| Nieudany odsłuch | dzisiejsze poruszenie ikoną zostaje, bo odpowiada na dotknięcie |
| Okno pytania o koniec | jak dziś |

- Puls dostaje jeden element: wybrana poprawna opcja albo, gdy dziecko nie wybierało opcji, znak w panelu wyniku. Opcja pokazana, a nie wybrana (`celebrate={false}`), nie pulsuje. Przy wyborze wielu poprawnych pulsuje znak w panelu. W `lesson_notice` pulsuje znak ✓ przy wskazanym słowie.
- Opcja tekstowa ma pełną szerokość, więc pulsuje jej znak ✓, nie cała opcja. Kafelek obrazka pulsuje w całości; 1.04 mieści się w odstępie 12 px.
- Przy ograniczonym ruchu nie ma pulsu, a wynik jest widoczny od razu. Krąg odsłuchu pokazuje wtedy grające nagranie wypełnieniem `secondary-container`, bo nieruchomy pierścień zlałby się z krawędzią.
- Czasy i skale to tokeny w `kid-motion.ts`; sprawdza je test jednostkowy.
- Znikają: cząsteczki (`BurstParticles`, `CelebrationBurst`; na ekranie końca dopiero w historyjce 3), „oddychanie” przycisku (`idleNudge`), seria z gwiazdką i podskokiem, fala wejścia opcji, kart i liczników, podskoki i kołysanie znaków, unoszenie kart i powiększanie okładek po najechaniu, odbijanie gwiazdek kartkówki. Usuń też nieużywane tokeny, komponenty, pola stanu i testy.

## 4. Układ poszczególnych elementów

- **Nagłówek zadania.** ✕, linia postępu, przycisk mikrofonu. Linia zastępuje kamyki przy każdej długości sesji: część wypełniona `primary`, tor `outline-variant`. „Jeszcze N i koniec!” i „Jeszcze N i historyjka!” to zwykły tekst `on-surface-variant` w dzisiejszym miejscu, nadal `role="status"`. Pojawienie się napisu nie przesuwa zadania.
- **Krąg odsłuchu.** Stoi nad tekstem polecenia, na środku. Wiersz polecenia rezerwuje 48 px wysokości także wtedy, gdy „?” znika po odpowiedzi; bez tego kafelki uciekają o 26 px. `data-attention` wypełnia przycisk `primary` z ikoną `on-primary`, w kręgu i w wierszu, jak dziś. Kolejność w DOM i fokus bez zmian.
- **`lesson_listen_choice`** zachowuje dzisiejszy wiersz z przyciskiem 48 px.
- **Mówienie.** Jeden przycisk we wszystkich zadaniach z mikrofonem. Kształt kręgu tylko według tabeli rozmiarów; w pozostałych miejscach pastylka 64 px. W kręgu ikona stoi nad napisem, oba na środku; napis ma 1rem, najwyżej dwa wiersze i nie dotyka krawędzi ani linii głośności.
  - Podczas nagrywania cały przycisk wypełnia się `primary`, a ikona i napis są `on-primary`. To znak „słucham” także dla dziecka, które nie czyta. Czerwień i powtarzający się pierścień `kid-recording-ring` znikają.
  - Osobny pasek głośności znika. Głośność pokazuje linia `on-primary` 4 px biegnąca 4 px od zewnętrznego brzegu przycisku, w jego kształcie. Poniżej progu mowy (`VAD_SPEECH_LEVEL_THRESHOLD`) ma krycie 0,15, od progu 0,6 i dalej liniowo do 1 przy `level` 1. Dzięki temu zwykły głos widać od razu. Nic nie zmienia rozmiaru, więc działa tak samo przy ograniczonym ruchu.
  - Ta linia to dzisiejszy miernik: `data-testid="kid-input-level"`, `role="meter"`, nazwa i wartości bez zmian. W DOM stoi obok przycisku, nie w nim, i ma `pointer-events: none`; nazwa przycisku się nie zmienia. Gdy `level` to `null`, miernika nie ma, jak dziś.
  - Pastylka zachowuje dzisiejszą rezerwę 132 px razem ze statusem. Pod kręgiem jest 8 px odstępu i 40 px na status. Przejście między fazami nie zmienia położenia ani rozmiaru przycisku.
  - Przy kręgu 128 px `--picture-rest` w `speech` i `picture_speech` rośnie o 44 px, więc obrazek ustępuje kręgowi tak, jak dziś ustępuje pastylce. Odsłuch zostaje przy słowie, a `SpeechRecordButton` bezpośrednim dzieckiem treści.
  - W `speech`, `picture_speech` i `picture_recall` rama po wyniku odsłania słowo lub obrazek, a nie przycisk mówienia: `visibleBottomOf` w `ExerciseFrame` pomija cały `.kid-record-controls`, a nie tylko pusty status, jak dziś. Przycisk jest wtedy i tak zablokowany. Bez tego większy krąg wypycha słowo poza ekran.
  - Napisy, gesty, klawiatura, blokady i `MicDeniedNotice` działają jak dziś.
- **Wybór zestawu.** Zwykły nagłówek bez fali. Pierwszy zestaw z „Zaczęte”, a gdy ich nie ma — z „Polecane”, jest duży: etykieta grupy, okładka, tytuł, opis, gwiazdki, data sprawdzianu, krąg z ikoną → i napisem „Wznów naukę” albo „Ucz się”, pod nim dzisiejsza słabsza akcja. Pozostałe zestawy tej samej grupy są wierszami tuż pod nim, bez drugiego nagłówka; druga grupa to nagłówek i wiersze, jak „Wszystkie zestawy”. `kid-section-started` i `kid-section-recommended` występują najwyżej raz: na etykiecie dużego zestawu albo na nagłówku grupy. Wiersz zaczętego zestawu też ma „Zakończ naukę”. Gdy nie ma zaczętych ani polecanych, są same wiersze, jak dziś.
- **Koniec nauki.** Zwykły nagłówek; reguła dla okien niższych niż 480 px, która stawia odsłuch obok tytułu, przechodzi na ten nagłówek. Gdy sesja jest ukończona i ma wynik, krąg pokazuje liczbę i „słowo/słowa/słów”, a pod nim etykietę. Wybór: `recall`, gdy > 0; inaczej `spelling`, gdy > 0; inaczej `firstTryWords`. Pozostałe niezerowe wyniki, „Ćwiczone słowa” i aktywność to zwykłe wiersze tekstu. Gdy sesję przerwano, kręgu nie ma: wszystkie wyniki są wierszami, a „Do następnego razu!” zostaje. Lista „Jeszcze poćwiczymy”, cele lekcji i akcje zachowują treść.
- **Profile i kartkówka.** Zwykły nagłówek; gwiazdki kartkówki nieruchome. Kolory wyniku, treść i układ kafelków i wierszy kartkówki zostają jak dziś; ramki według sekcji 2.
- `KidScreen.Header variant="band"`, `HeaderWave` i ich style znikają. Tokeny `--kid-color-header` i `--kid-color-on-header` zostają, bo wymaga ich `tests/kid-tokens.test.ts`.

## 5. Rodzaje zadań

| Rodzaj | Co się zmienia |
| --- | --- |
| `reading`, `reverse_recognition` | duże słowo, stany odpowiedzi |
| `listening`, `picture_listening` | krąg odsłuchu, stany odpowiedzi |
| `picture_recognition`, `lesson_choice`, `lesson_listen_choice`, `lesson_story_question`, `lesson_short_answer`, `lesson_keywords`, `lesson_notice` | stany odpowiedzi |
| `recall`, `spelling`, `letter_completion`, `lesson_gap`, `lesson_calculation`, `lesson_error_fix`, `lesson_transform`, `lesson_open_answer`, `lesson_shorten` | przyciski i panel; mikrofon, jeśli jest, jako pastylka |
| `lesson_match`, `lesson_group`, `lesson_cloze`, `lesson_order` | stany bloków, przyciski i panel |
| `speech`, `picture_speech`, `picture_recall` | przycisk mówienia; w `speech` także duże słowo |
| `exposure`, `picture_exposure`, `lesson_card`, `lesson_story` | karta bez ramki, przyciski; treść i odsłuchy jak dziś |

Rodzaje kartkówki używają tych samych widoków. Karta wyniku wymowy, odsłonięta odpowiedź, brak sieci, błąd i ładowanie dostają reguły z sekcji 2 i 3 bez zmiany treści.

## 6. Odstępstwa od makiety

| Makieta | Spec | Powód |
| --- | --- | --- |
| Przyciski wysoko, przy treści | w stopce ramy | stopka już stoi nad klawiaturą, a jej położenia pilnują testy |
| Znikające odpowiedzi | tekst z kryciem 0,6, obrazek bez tła | nic się nie przesuwa i dziecko może porównać odpowiedzi |
| „Dobrze!” w miejscu polecenia, zielony krąg lub pole po odpowiedzi | wynik w dolnym panelu, jak dziś | panel niesie też rozwiązanie, wyjaśnienie, odsłuch i „Dalej”; jedno miejsce wyniku we wszystkich zadaniach |
| Poprawne pary zostają przy ponowieniu | czyszczą się jak dziś | to zmieniałoby zasady nauki |
| Sprawdzona odpowiedź zostaje przekreślona przy drugiej próbie | wracają wszystkie opcje | to zmieniałoby zasady nauki |
| Słowo zawsze 60 px | trzy stopnie, a przy pisaniu jak dziś | „grandmother” ma przy 60 px 365 px, a telefon 390 px mieści 358; przy pisaniu klawiatura zabiera pół ekranu |
| Na tablecie słowo 104 px i odpowiedzi w rzędzie | najwyżej 60 px i dzisiejszy układ odpowiedzi | osobny układ tabletu to osobna praca; ten sam układ jest sprawdzony we wszystkich oknach |
| Krąg odsłuchu przy czytaniu | brak | odsłuch podpowiadałby odpowiedź |
| Przy mówieniu jeden napis i „Gotowe” w kręgu | dzisiejszy napis w kręgu i wiersz statusu pod nim | status tłumaczy, jak skończyć, i zgłasza kłopot z mikrofonem |
| Mówienie zawsze z kręgiem | pastylka w niższych oknach i obok pola tekstowego | krąg dodawałby tam przewijanie albo za bardzo zmniejszał obrazek |
| Słowo wskakuje w lukę po dobrej odpowiedzi | luka zostaje, jak dziś | pełne zdanie podaje panel wyniku |
| Dotknięcie wiersza zamienia duży zestaw | dotknięcie od razu zaczyna naukę | tak działa dziś i wymaga jednego dotknięcia mniej |
| „5 z 7” na końcu | jeden wynik z nazwą | serwer nie liczy takiej wspólnej liczby |
| Głośniki przy słowach na końcu | brak | serwer nie podaje tam nagrań |
| „Koniec” i „Jeszcze raz” na końcu | „Wybierz zestaw”, „Zmień profil” | takie akcje istnieją |

## 7. Dokumenty do zmiany w tym samym PR

| Historyjka | Miejsce | Co ma mówić po zmianie |
| --- | --- | --- |
| 1 | `docs/agents/kid-ui.md`: „Ramki dekoracyjne używają `outline-variant` (`--kid-line`), a granice kontrolek interaktywnych `outline`.” | Na ekranie zadania karty, opcje i przyciski ikon nie mają widocznej ramki w spoczynku; `outline` zostaje w polu tekstowym, pustym miejscu na odpowiedź i przyciskach pobocznych. |
| 1 | `docs/architecture.md`, „Responsywny układ Kid UI”, akapit o `AnswerGrid` i `ExerciseInstruction` | Odsłuch w `listening` i `picture_listening` jest kręgiem nad poleceniem w oknach z sekcji 1; kolor wyniku mają opcje, a tło panelu jest neutralne. |
| 1 | `docs/architecture.md`, opis `LessonStoryQuestionView`: „pytania nie zmieniają serii ani gwiazdki kamienia milowego” | Fragment znika razem z serią. |
| 2 | `docs/architecture.md`, „Responsywny układ Kid UI” | Nowe zdanie: kiedy przycisk mówienia jest kręgiem, że głośność pokazuje linia w przycisku i że po wyniku rama odsłania słowo lub obrazek, nie przycisk. |
| 2 | `docs/agents/kid-ui.md`, akapit „W mówieniu odsłuch stoi przy słowie” | `--picture-rest` zależy też od kształtu przycisku, a panel wyniku pomija cały przycisk mówienia. |
| 3 | `docs/architecture.md`, „Koniec sesji (2026-12-23)”: „»Gotowe!« i konfetti” | „»Gotowe!« i krąg z wynikiem”; warunek bez zmian. |
| 3 | `docs/agents/kid-ui.md`, zdanie o ramkach zmienione w historyjce 1 | Obejmuje wszystkie ekrany dziecka, nie tylko zadanie. |
| 3 | `docs/agents/kid-ui.md`: „wyjątek: wiersze listy »Wszystkie zestawy«” | Wyjątek obejmuje wszystkie wiersze zestawów. |
