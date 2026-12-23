# Obsługa głosu dziecka — przypadki testowe i luki

Stan na 2026-12-22. Przypadków A–G, V i K w testach jednostkowych jest 55: 24 działa, 31 to luki, czyli różnice między dzisiejszym a oczekiwanym zachowaniem, a nie 31 zmierzonych usterek. Luka jest zapisana jako `it.fails`: zestaw testów jest zielony, a po naprawie przypadku test zgłosi błąd, dopóki nie zdejmiesz znacznika. Przypadki K1–K3, E6, E7, E9 i E11 oraz O5 i O6 są naprawione.

| Grupa | Plik |
| --- | --- |
| A–G: co dziecko powiedziało | `packages/server/src/modules/learning/child-speech-cases.test.ts` |
| V: automatyczne nagrywanie | `packages/kid-ui/src/media/vad-child-speech.test.ts` |
| K1, K2, O6: kontroler sesji | `packages/kid-ui/src/session/session-controller.test.ts` |
| K2, K3: rejestrator | `packages/kid-ui/src/media/browser.test.ts` |

**Czego te testy nie dowodzą.** Wejściem grup A–G jest napisany ręcznie zapis rozpoznawania mowy, a grupy V — wymyślony przebieg głośności. Pokazują, co zrobi Umiem!, gdy taki zapis przyjdzie, a nie jak często przychodzi. Nie użyto nagrań dziecka, prawdziwej usługi ani urządzenia.

## Jak działa to dziś

- **Słówka** (przypominanie i ćwiczenie wymowy): nagranie → Azure STT → zapis musi być równy słowu albo zatwierdzonemu wariantowi. Pomijane są wielkość liter, interpunkcja na brzegach oraz spacje, łączniki i przecinki między literami („ice-cream” = „ice cream”). W przypominaniu każdy inny zapis z pewnością ≥ 0,4 jest błędem wiedzy: dziecko widzi „To słowo to: …”, a w historii powstaje mylona para. W ćwiczeniu wymowy inny zapis nie jest oceniany.
- **Dyktowanie w lekcjach szkolnych**: tekst trafia do pola i dziecko może go poprawić, a model oceniający ma instrukcję o wypełniaczach, powtórzeniach i poprawianiu się. Tej tolerancji nie ma w słówkach.

## Przypadki

| Id | Sytuacja | Dziś | Oczekiwane | Pewność, że występuje |
| --- | --- | --- | --- | --- |
| A1–A3 | „yyy, Thursday”, „Thursday, um” | błąd | zaliczone | do sprawdzenia: Azure *może* usuwać „uh/um”, o polskim „yyy” brak informacji |
| A4–A5 | samo „yyy”, „hmm” | błąd | nieocenione | do sprawdzenia; V3 sprawia, że takie nagranie łatwo wysłać |
| B1–B3, B9 | zająknięcie, powtórzenie | błąd | zaliczone | do sprawdzenia: Azure *może* scalać powtórzone słowa |
| B4–B6 | „Tuesday, no, Thursday” | błąd | zaliczone, liczy się wersja ostateczna | do sprawdzenia |
| C1–C3 | „It's Thursday”, „An apple” | błąd | zaliczone | wysoka: poprawna angielska wypowiedź |
| D1 | „I don't know” | błąd i mylona para | „Nie pamiętam” | wysoka |
| D2 | rozmowa z rodzicem | błąd | nieocenione | wysoka |
| E1–E3 | „seven” zapisane jako „7” | błąd | zaliczone | wysoka: Azure dokumentuje stałą zamianę („four” → „4”); nie dotyczy słów z cyfrą w wariantach |
| E4–E5 | „son” / „sun”, „read” / „red” | błąd | zaliczone | wysoka: słów nie da się odróżnić ze słuchu |
| E6, E7, E9, E11 | „ice-cream”, „good bye”, apostrof typograficzny, przecinek | zaliczone (naprawione) | zaliczone | wynika z kodu |
| E8 | „Wed Ness Day” | błąd; przy zmierzonej pewności 0,12–0,36 nieocenione | zaliczone | zmierzone na głosie syntetycznym; po złączeniu wychodzi „wednessday”, z podwójnym „s”, więc samo pomijanie spacji nie wystarcza |
| E10 | „I am” / „I'm” | błąd | zaliczone | wysoka |
| F1–F2 | „three” wypowiedziane jak „tree” | błąd i mylona para | nieocenione | wysoka dla polskiego dziecka; częstość do sprawdzenia |
| — | „Thursday” usłyszane jako „First day.” z pewnością 0,58 | błąd i mylona para | nieocenione | **zmierzone raz** (`docs/speech-spike.md`); sam tekst tego nie rozstrzygnie, więc bez testu |
| V3 | 1,5 s namysłu po „yyy” | nagranie ucięte i wysłane | czeka na słowo | wynika z kodu |
| V4 | kaszel przed odpowiedzią | nagranie zamknięte | czeka na słowo | wynika z kodu |
| V5 | krótkie słowo z ciszą w środku („apple”) | niewykryte, nagranie odrzucone | wykryte | mechanizm z kodu (próbka ok. 5 ms co 100 ms), częstość do sprawdzenia |
| V6–V7 | ciche dziecko; szum tła | odrzucone; nagrywa do 15 s | wykryte; kończy po słowie | mechanizm z kodu; poziomy 0,08 i 0,06 dobrane tuż przy progach, do sprawdzenia na urządzeniu |
| K1 | utrata fokusu w trakcie sprawdzania i awaria wysyłki | komunikat i możliwość ponowienia (naprawione) | jak dziś | wynika z kodu |
| K2 | mikrofon urwany (słuchawki, telefon) | nagranie domknięte: dyktowanie trafia do zapisu, a przy słówku dziecko powtarza, bo ucięte słowo mogłoby wyjść jako błąd (naprawione) | jak dziś | wynika z kodu; niesprawdzone na urządzeniu |
| K3 | przeglądarka nagrywa tylko `audio/mp4` | nagrywa (naprawione) | jak dziś | wynika z kodu; dotyczy starszych Safari, niesprawdzone na urządzeniu |

Działa i musi działać dalej: A6, B7, B8, C4, D3, G1–G9, V1, V2, V8. Pilnują, żeby tolerancja nie zaliczała złej odpowiedzi („Thursday, no, Tuesday”, „It's not Thursday”, „Pineapple”, „1,5” zamiast „15”).

## Odpowiedź na pytanie otwarte (np. historia)

Droga: nagranie do 45 s, które kończy dziecko → zapis Scribe v2 w polu tekstowym → dziecko może poprawić → „Sprawdź” → model ocenia treść. Wypełniacze, powtórzenia i poprawianie się ocenia więc już model. W pomiarze z 2026-11-10 wszystkie 16 przypadków mówionych wyszło zgodnie z oczekiwaniem, ale historii dotyczyły 3, wszystkie o chrzcie Polski.

Dopisane do `tests/probes/fixtures/school-grader-golden-set.json` i **jeszcze niezmierzone na prawdziwym modelu**:

| Id | Sytuacja | Oczekiwana wiedza |
| --- | --- | --- |
| H05 | data powiedziana słowami, „yyy”, bez interpunkcji | pełna |
| H06 | poprawiona data („piętnastym, nie, dziesiątym”) | pełna |
| H07 | przekręcone nazwisko („Władysław i Agiełło”) | pełna |
| H08 | dwie daty bez decyzji | częściowa |
| H09 | wycofana cała błędna myśl („nie czekaj, to nie tak, bo…”) | pełna |
| H10 | długie opowiadanie własnymi słowami | pełna |
| S13 | data 1401 zamiast 1410, być może błąd zapisu (sporny) | częściowa |
| S14 | wtrącenie do mamy (sporny) | pełna |

Słabe miejsca samej drogi, potwierdzone w kodzie:

| Id | Co się dzieje | Gdzie |
| --- | --- | --- |
| O1 | Poprawienie choćby jednego słowa wyłącza tolerancję dla mowy: tekst z „yyy” i „nie, czekaj” jest oceniany jak napisany. Ekran sam zachęca do poprawiania, a dopisanie brakującej części przy poprawce (O5) też liczy się jako tekst poprawiony ręcznie. Decyzja AC-07. **Szkoda niepotwierdzona:** prompt dla tekstu pisanego ocenił 12 z 12 przypadków mówionych zgodnie z oczekiwaniem (`speech-baseline.md`). | `spokenText` w `lesson-attempts.ts` |
| O2 | Kolejne dyktowanie kasuje poprzedni tekst, więc zapomnianego zdania nie da się dopowiedzieć. Dopisywanie (CAP-8) wycofano do czasu odbioru rodzinnego. Zastępowanie służy też poprawieniu złego zapisu: przy dopisywaniu zostałyby obie daty, zła i dobra. | `useDictation.ts` |
| O3 | Za długi zapis (ponad 600 znaków) albo niska średnia pewność odrzuca całą wypowiedź; dziecko mówi od nowa. | `classifyDictation` |
| O4 | Błędnie usłyszana data lub nazwa liczy się jak odpowiedź dziecka, jeśli jej nie zauważy. Pewność STT tego nie wykrywa, a model celowo nie zgaduje. | prompt mowy w `grader.ts` |
| O5 | **Naprawione.** Niepełna lub błędna odpowiedź zostawia zadanie na jedną poprawkę: tekst i podpowiedź zostają na ekranie, a „Pokaż odpowiedź” kończy bez poprawiania. Pierwszy wynik się nie zmienia. | `taskStateAfterAttempt` w `lesson-attempts.ts` |
| O6 | **Naprawione.** Wyjście z aplikacji, gdy nagranie jest skończone i trwa sam zapis, nie kasuje tekstu. Utrata internetu nadal przerywa zapis. | `interruptRecording` w `session-controller.ts` |

## Kolejność poprawek

Ustalona po przeglądzie trzech niezależnych krytyków (2026-12-22).

1. **Dowody.** Próby ustne ze słówek mają zapis STT w `attempts.answer`. Jeśli dziecko ich używało, porównanie zapisu ze słowem pokaże, które przypadki naprawdę występują, bez płatnych prób.
2. **Po obejrzeniu dowodów:** E1–E3 (`Lexical`), E8, V3–V7, A–D, E4, E5, E10, F oraz O3. Lista wypełniaczy w kodzie byłaby regułą rozumiejącą język, a tych projekt nie dodaje; kierunkiem do oceny jest model dostający sam zapis.
3. **Odłożone:** O1, dopóki prawdziwe poprawione odpowiedzi nie są źle oceniane. O2 tylko jako osobny przycisk „Dopowiedz” w pytaniu otwartym, nigdy w kroku skracania i z kontrolą łącznej długości. O4 łagodzi jedna poprawka (O5), ale dziecko nadal musi samo zauważyć zły zapis.

## Próba na nagraniach

- **Usługa.** Te same zdania z grup A–F głosem syntetycznym: `Display` i `Lexical`, pauza 0,5 / 1 / 2 s w środku, „yyy” po polsku. Dokumentacja Azure nie mówi, czy to REST API zwraca mowę po pauzie; jeśli nie, dłuższe czekanie na słowo (V3) nie wystarczy.
- **Dziecko i urządzenie.** Tablet i telefon: ciche mówienie, telewizor w tle, mówienie od razu po bipie, puszczenie przycisku na ostatniej głosce, odłączenie słuchawek. Nagrań nie zapisujemy.

## Do decyzji właściciela

- Wyliczanka „Monday, Tuesday, Wednesday, Thursday”: zaliczać jako przypomnienie?
- Słowo przeliterowane („C-A-T” zamiast „cat”) jest teraz zaliczane, bo łączniki i spacje między literami są pomijane. Odróżnienie go od „T V” wymagałoby osobnej reguły.
- Dotknięcie i przytrzymanie mikrofonu w trakcie automatycznego nagrywania je kończy (SPEC §6); czy przytrzymanie ma je przejmować?
- Po odsłuchu wzorca mikrofon nie włącza się ponownie i nic o tym nie mówi.
