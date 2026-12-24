# Ekrany zadań: zwierzak dziecka przy poleceniu i większa treść

Data: 2026-12-24. Decyzja właściciela po obejrzeniu porównania „Dziś / A / B” na prawdziwych ekranach: „wdróż wersję ze zwierzakiem, na tablecie większa treść”. Powód: krytycy UX ocenili ekrany zadań jako czytelne, ale puste i mało dziecięce.

## Zakres

Każdy ekran zadania dziecka z poleceniem (`ExerciseFrame`): słówka, lekcje, kartkówka. Bez zmian: lista zestawów, profile, podsumowanie, panel wyniku (jego treść i kolory), serwer, API, DTO, baza, nagrania, MCP.

Obowiązuje kierunek „Spokojny”: podczas pytania nic się nie rusza, zwierzak nie reaguje, nie mówi własnych tekstów i nie zmienia miny.

## 1. Zwierzak i dymek

- Polecenie stoi w spokojnym dymku (`secondary-container`), a po jego lewej stronie nieruchomy zwierzak z profilu dziecka (`ProfileAvatar`, ten sam co na liście zestawów). Brak lub nieznany klucz daje istniejącą neutralną buźkę.
- Zwierzak zastępuje ozdobną ikonę polecenia. Głośnik i „?” zostają, stoją w dymku i zachowują cel ≥ 48 px, etykiety, pierścień dźwięku i wyróżnienie (`data-attention`). Głośnik na dymku ma kolor `primary`, żeby się od niego odcinał.
- Zwierzak jest ozdobą: ukryty dla czytnika ekranu, nie jest przyciskiem, nie przyjmuje fokusu ani dotyku. Tekst polecenia i cel fokusu (`kid-instruction-text`) bez zmian.
- Gdy polecenie jest zwinięte przez komunikat o długim sprawdzaniu (`data-slow-result`), znika cały dymek ze zwierzakiem, bez śladu tła, a pytanie nie skacze bardziej niż dziś.
- Rozmiar zwierzaka: 76 px na telefonie w pionie, 96 px na tablecie, 48 px w niskim oknie i w zadaniach z pisaniem na telefonie. Przy powiększonym tekście (`@container (max-width: 13rem)`) zwierzaka nie ma, a dymek ma całą szerokość.
- Tryb wymuszonych kolorów: dymek ma widoczną granicę.

## 2. Większa treść

Rozmiary są tokenami w bloku `.kid-theme, .kid-ui` (`--kid-task-*`), a widoki tylko z nich korzystają. Trzy poziomy:

| Element | Niskie okno, 320 px, telefon w poziomie | Telefon w pionie (390×844) | Tablet i większe okno (od 600 × 701) |
| --- | --- | --- | --- |
| Polecenie | jak dziś | ok. 19–21 px | ≥ 24 px |
| Słowo lub pytanie | jak dziś | ok. 46 px | ≥ 56 px |
| Zdanie lekcji | jak dziś | ok. 28 px | ≥ 34 px |
| Tekst odpowiedzi | jak dziś | ok. 23 px | ≥ 28 px |
| Kafelek krótkiej odpowiedzi | jak dziś | ≥ 100 px w siatce 2×2 | ≥ 112 px w siatce 2×2 |
| Kafelek długiej odpowiedzi | jak dziś | ≥ 72 px | ≥ 72 px |
| Obrazek w „obrazek → słowo” | jak dziś | ok. 240 px | ≥ 240 px |
| Pole pisania | jak dziś | ok. 26 px tekstu | ≥ 32 px tekstu, ≥ 80 px wysokości |

- Na tablecie cztery krótkie odpowiedzi (`isShortChoiceSet`) stoją w siatce 2×2, jak dziś na telefonie. To główne źródło miejsca na większą treść. Dłuższe zostają w jednej kolumnie.
- Pozostałe typy zadań (kolejność, pary, grupy, luki, wybór pojęć, rachunek, odpowiedź otwarta, mówienie) i karty (nowe słowo, karta lekcji, historyjka) dostają większe polecenie ze zwierzakiem, a treść na tablecie o co najmniej jeden stopień skali większą tam, gdzie mieści się bez nowego przewijania.
- Wartości z tabeli to cel. Pierwszeństwo mają gwarancje z §3; odstępstwo opisuje raport.

## 3. Gwarancje (pierwszeństwo przed rozmiarami)

1. Główny przycisk i wszystkie odpowiedzi, które dziś są całe w oknie bez przewijania, nadal są całe: 390×844, 320×640, 844×390, 740×360, 667×375, 768×1024, 1024×768, 1280×800. Tam, gdzie dziś ekran się przewija, nie przewija się więcej o ponad 8 px.
2. Po wyniku odpowiedzi nie zmieniają miejsca ani rozmiaru tam, gdzie dziś stoją; panel wyniku nie zasłania odpowiedzi.
3. Otwarcie i zamknięcie klawiatury nie zmienia wielkości tekstu, pola ani zwierzaka i nie przesuwa pola. Dlatego w zadaniach z pisaniem rozmiar zależy od szerokości, a nie od wysokości okna; wyjątkiem jest telefon w poziomie.
4. Żadne słowo nie łamie się w środku. Odpowiedź, która nie mieści się w połowie wiersza, bierze cały wiersz („hippopotamus”, „Konstantynopolitańczykowianeczka”).
5. Mówienie: słowo, obrazek, mikrofon, komunikat i „Nie pamiętam” są całe jak dziś; `--picture-rest` zmierzone od nowa.
6. Tekst 150–200 % oraz skala dużego monitora (`--kid-zoom`) działają jak dziś.
7. Cele dotykowe ≥ 48 px, kontrast tekstu na dymku ≥ 4,5:1, granicy głośnika ≥ 3:1.

## 4. Ryzyka przyjęte

- Zwierzak przy słówkach o zwierzętach może wyglądać jak podpowiedź. Stoi zawsze w tym samym miejscu, więc przyjmujemy, że dziecko się przyzwyczai; bez badania z dziećmi.
- Pusty dół ekranu zmaleje, ale zostanie: tam pojawia się wynik.
