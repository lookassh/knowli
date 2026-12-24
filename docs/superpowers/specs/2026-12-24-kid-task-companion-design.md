# Ekrany zadań: zwierzak dziecka przy poleceniu i większa treść

Data: 2026-12-24. Decyzja właściciela po obejrzeniu porównania „Dziś / A / B” na prawdziwych ekranach: „wdróż wersję ze zwierzakiem, na tablecie większa treść”. Powód: krytycy UX ocenili ekrany zadań jako czytelne, ale puste i mało dziecięce. Wartości poniżej są po przeglądzie trzech krytyków; rozmiary dla 1024×768 i 390×844 pochodzą z pomiaru kodu z próbnym CSS.

## Zakres

Każdy ekran zadania dziecka z poleceniem (`ExerciseFrame`): słówka, lekcje, kartkówka. Bez zmian: lista zestawów, profile, podsumowanie, treść i kolory panelu wyniku, serwer, API, DTO, baza, nagrania, MCP.

Obowiązuje kierunek „Spokojny”: podczas pytania nic się nie rusza, zwierzak nie reaguje, nie mówi własnych tekstów i nie zmienia miny.

Hierarchia ekranu: 1. słowo, obrazek albo głośnik, 2. odpowiedzi, 3. polecenie, 4. zwierzak. Gdy brakuje miejsca, ustępują od końca.

## 1. Zwierzak i dymek

- Polecenie stoi w spokojnym dymku (`secondary-container`) z ogonkiem w stronę nieruchomego zwierzaka z profilu dziecka (`ProfileAvatar`), po lewej. Brak lub nieznany klucz daje istniejącą neutralną buźkę. Dymek nie ma stanów hover ani wciśnięcia, żeby nie udawał przycisku.
- Zwierzak zastępuje ozdobną ikonę polecenia. Jest ozdobą: ukryty dla czytnika, bez fokusu i dotyku. Tekst polecenia i cel fokusu (`kid-instruction-text`) bez zmian.
- Tekst w dymku: wyśrodkowany na telefonie, gdy ma jeden wiersz; od 600 px szerokości i przy kilku wierszach zaczyna się od strony zwierzaka.
- **Głośnik** stoi pierwszy od strony zwierzaka. W spoczynku ma ikonę i obrys `primary` bez wypełnienia; pełne wypełnienie `primary` zostaje sygnałem „naciśnij mnie” (`data-attention`), jak dziś. W zadaniach słuchania ma 64 px na telefonie i 72 px na tablecie, w pozostałych i w niskim oknie rozmiar jak dziś.
- **„?”** ma na dymku obrys `on-secondary-container`. W dymku o wysokości 48 px ramki „?” i głośnika stoją 4 px od krawędzi, a cel dotyku dalej ma 48 px. Po wyniku znika, ale jego miejsce (48 px) zostaje puste, żeby polecenie nie zawinęło się inaczej i odpowiedzi nie skoczyły. To samo dotyczy głośnika pytania.
- Długie sprawdzanie (`data-slow-result`) zwija polecenie razem ze zwierzakiem i tłem, bez resztki wysokości. Bardzo niskie okno z komunikatem: tło, zwierzak i przyciski ukryte, tekst widoczny.
- Tryb wymuszonych kolorów: dymek ma widoczną granicę.
- Zwierzaka nie ma przy szerokości okna poniżej 360 px ani przy powiększonym tekście (kontener poniżej 17 rem); dymek bierze wtedy całą szerokość.
- Na telefonie zwierzaka nie ma też przy długim poleceniu: obok zwierzaka ma ono wiersz lub dwa więcej (od 21 px), więc ekran po wyniku przewijał się dalej niż w §3. Próg to 50 znaków w zadaniach pisemnych (przy każdej wysokości okna, bo zmienia ją klawiatura) i w oknie niższym niż 840 px, a w pozostałych zadaniach na wyższym telefonie 100 znaków. Tak samo jest w oknie niższym niż 480 px (telefon w poziomie) od 101 znaków, poza pisaniem.

## 2. Większa treść

Rozmiary są tokenami `--kid-task-*` w bloku `.kid-theme, .kid-ui`. Okno, którego tabela nie obejmuje (320 px, telefon w poziomie, niskie okno), zostaje jak dziś, ze zwierzakiem 48 px.

| Element | Telefon: 360–599 × ≥ 840 | Tablet: ≥ 600 × ≥ 735 | Wysoki tablet: ≥ 600 × ≥ 912, dotyk |
| --- | --- | --- | --- |
| Zwierzak | 64 px | 72 px | 96 px (słuchanie z obrazkami 72) |
| Polecenie | 19 px | 24 px | 24 px |
| Słowo (`.kid-word`, `.kid-source`) | 46 px | 48 px | 56 px |
| Zdanie i pytanie lekcji | 26 px | 28 px | 34 px |
| Tekst odpowiedzi, o ile stoi w | 22 px, jednym wierszu (przy obrazku dwóch) | 24 px, jednym wierszu | 28 px, dwóch wierszach |
| Kafelek odpowiedzi w kolumnie | 60 px | 60 px, w lekcjach poniżej 912 px wysokości 56 px | 72 px |
| Cztery krótkie odpowiedzi (słówka) | 2×2, 100 px | 2×2, 112 px; słowo 56, odpowiedź 28 | 2×2, 112 px |
| „Obrazek → słowo” | obrazek 220, kafelek 60, tekst 20 | obrazek 220, kafelek 64, tekst 24 | obrazek 240, kafelek 72, tekst 28 |
| Klocki, grupy, luki | jak dziś | ≥ 24 px, grupy 20 px | ≥ 24 px, grupy poniżej 960 px wysokości 20 px |
| Tekst karty, historyjki, par | jak dziś | ≥ 22 px | ≥ 22 px |
| Przykład, podpowiedź w luce, podpis obrazka | jak dziś | 22 px, cichszym kolorem | 22 px, cichszym kolorem |
| „Sprawdź”, „Nie pamiętam”, „Dalej”, „Rozumiem” | jak dziś | 20 px od 768 px wysokości | 20 px |

- **Niższy telefon (360–599 × 600–839, np. 360×800, 375×812, Safari z paskami):** rosną tylko teksty, o ile mieszczą się w §3; wysokości kafelków i obrazek jak dziś. Próg to 840, a nie 800 px, bo na 360×800 i 375×812 pełne rozmiary wypychały odpowiedzi po błędzie. Odpowiedź przy obrazku ma 20 px od 660 px wysokości, a dwuwyrazowa zostaje przy 16, gdy w dwóch wierszach powiększyłaby kafelek. Słowo 40, odpowiedź 22 (poniżej 660 px wysokości 20: przy 22 trzecia długa odpowiedź na 360×640 nie była cała). Zdanie lekcji jak dziś (24), bo przy 26 dostawało dodatkowy wiersz i panel zasłaniał ostatnią odpowiedź (375×667, 360×740). Polecenie jak dziś, bo przy 19 px ekran przewijał się dalej niż w §3; przy mówieniu słowo też jak dziś, bo wypychało przycisk nagrywania.
- **Najniższy tablet i laptop (≥ 600 × 735–767, np. iPad poziomo z paskami Safari):** poza pisaniem zwierzak i głośnik 48 px, kafelek 56, obrazek 200, przyciski jak dziś; przy większych wynik zasłaniał ostatnią odpowiedź. Między 701 a 734 px (1280×720, 1024×701) treść zostaje jak dziś, bo większa się nie mieściła. Pisanie ma większe rozmiary także tam.
- **Długa treść wraca do dzisiejszego rozmiaru:** odpowiedź, która dużym tekstem nie stoi w liczbie wierszy z tabeli, tekst z lukami powyżej 235 znaków i historyjka powyżej 500 znaków. Inaczej ostatnia odpowiedź albo „Dalej” wychodziły z okna.
- **Pytanie do historyjki** ma pod sobą całą historyjkę, więc jej tekst jest jak dziś na każdym oknie, odpowiedź rośnie tylko do jednego wiersza, zwierzak ma 48 px (na wysokim tablecie 72), a karta, poza monitorem z myszą od 912 px wysokości, mniejsze marginesy. Przy myszy odstęp ramy od góry ma na każdej wysokości 48 px, bo przy 90 wynik przesuwał pytanie i odpowiedzi o 38–45 px (1920×940). Historyjka i luki na wysokim telefonie też mają zwierzaka 48 i kafelek 56.
- **Odstępstwa zmierzone na 1024×768:** kafelki lekcji 56 zamiast 60 px (czwarta odpowiedź nie była cała po błędzie), grupy 20 zamiast 24 px (już przy 22 grupy nie były całe), pytanie do historyjki w rozmiarze polecenia (ekran po wyniku przewijał się o 21 px dalej niż w §3).
- Tekst rośnie tylko tyle, żeby najdłuższe słowo zostało w jednym wierszu. Polecenie dłuższe niż ok. cztery wiersze maleje płynnie, najdalej do dzisiejszego rozmiaru: inaczej na 360×800 pierwsza luka chowała się po błędzie pod panelem, a na dotykowym 1280×800 komunikat odsłuchu przesuwał przyciski.
- **Siatka 2×2 na tablecie dotyczy tylko słówek** (`isShortChoiceSet` w czytaniu i słuchaniu). Wybory w lekcjach zostają kolumną. Od 600 px szerokości znak wyniku na kafelku ma 40 px, stoi z prawej i nie zachodzi na tekst; w lekcjach margines na znak jest od 735 px wysokości, bo na telefonie w poziomie dokładał wiersz.
- **Znak wyniku na telefonie** w odpowiedziach lekcji ma od 40 px przy krótkiej do 18 px przy długiej odpowiedzi, bo stałe miejsce na duży znak dokładałoby wiersz. Poniżej 360 px szerokości zostaje jak dziś i może zajść na koniec długiej odpowiedzi: na 320×640 dodatkowy margines ucinał trzecią odpowiedź. W oknie niższym niż 735 px margines jest jak dziś (375×667), więc znak może zajść na długą odpowiedź o kilka pikseli. W zadaniu ze wskazywaniem słowa znak stoi w rogu klocka.
- **Grupy:** od 600 px szerokości klocki włożone do grupy mają 48 px wysokości, bo wyższe wypychały grupy z okna.
- **Pytanie w dymku** (pytanie do historyjki, krótka odpowiedź lekcji) ma rozmiar zdania lekcji, a dłuższe maleje tak, żeby zmieścić się w dwóch wierszach, najdalej do rozmiaru polecenia. Bardzo długie maleje dalej tak jak polecenie, ale nie poniżej dzisiejszego rozmiaru. W pytaniu do historyjki tekst do ponownego czytania ma pierwszeństwo przed wielkością kafelków.
- Pytanie dłuższe niż 60 znaków nie rośnie ponad 28 px na tablecie i 24 px na telefonie. Nowe słowo na telefonie ma najwyżej 40 px. Liter w zadaniu z brakującymi literami nie powiększamy.
- **Pisanie** ma własny zestaw, niezależny od wysokości okna, żeby klawiatura niczego nie zmieniała. Tablet (`(min-width:600px) and (min-height:480px), (min-width:960px)`): zwierzak 72, słowo 48, pole 28 px tekstu i 72 px wysokości. Telefon (szerokość 360–479 px): zwierzak 48, słowo 40, pole 26 px tekstu; zdanie jak dziś, bo większe dokładało wiersz nad klawiaturą.
- Duży monitor ma skalę okna (`--kid-zoom`): rozmiary z tabeli są w pikselach ekranu, więc skala nie powiększa ich drugi raz. Nie dostaje więcej, niż mieści się w §3; dotychczasowe testy `kid-large-screen` pozostają bez zmian.
- Komputer z myszą (szerokość ≥ 600 px, wysokość ≥ 735 px): zwierzak 56 px, a w oknie niższym niż 912 px 48 px, bo przy 1280×800 wynik przesuwał odpowiedzi o 7 px dalej niż przedtem; głośnik 48 px. W oknie niższym niż 912 px odstęp zwartej ramy od góry ma 48 zamiast 90 px, bo większa treść zajmuje jego część, a wynik odsuwałby odpowiedzi. Przy pisaniu 56 px także w niskim oknie (poza oknem niższym niż 480 px i węższym niż 960 px, gdzie zostaje 48). Przy 72 px kafelki z obrazkami na 3440×1440 malały poniżej 290 px, karta wyniku traciła zapas, a głośnik przy 1280×800 przesuwał się po wyniku.

Wartości są celem; pierwszeństwo mają gwarancje. Odstępstwo zapisuje raport i ta tabela.

## 3. Gwarancje

1. Odpowiedzi i główny przycisk, które dziś są całe w oknie bez przewijania, nadal są całe, przed odpowiedzią i po błędzie: 390×844, 390×664, 360×640, 360×740, 360×800, 375×667, 375×812, 320×640, 844×390, 740×360, 667×375, 768×1024, 1024×768, 1024×701, 1080×735, 1133×744, 1280×720, 1280×800, 1920×940, także przy długich treściach z testu. Tam, gdzie dziś ekran się przewija, nie przewija się więcej o ponad 8 px. Wyjątek: samo czytanie (karta, historyjka), którego tekst już dziś jest dłuższy niż okno; przycisk zostaje dostępny.
2. Po wyniku odpowiedzi nie zmieniają miejsca ani rozmiaru tam, gdzie dziś stoją; panel ich nie zasłania.
3. Klawiatura nie zmienia rozmiarów, a pole i polecenie stoją względem ramy zadania (±1 px): 390×844 → 390×560, 768×1024 → 768×560, 1366×1024 → 1366×600. Przy wysokości do 479 px pole i „Sprawdź” są całe w oknie, także 1024×400.
4. Słowo, które dziś jest całe, jest całe po zmianie, także w dymku przy tekście 130 % i 150 %. Za szeroka krótka odpowiedź bierze cały wiersz.
5. Mówienie: słowo, obrazek, mikrofon, komunikat i „Nie pamiętam” są całe jak dziś; `--picture-rest` rośnie o tyle, o ile rosną polecenie i słowo (`calc` z tokenów).
6. Tekst 150–200 % i skala dużego monitora działają jak dziś.
7. Cele dotykowe ≥ 48 px. Na dymku: tekst ≥ 4,5:1, ikony i obrysy głośnika i „?” ≥ 3:1.

## 4. Ryzyka przyjęte

- Zwierzak przy słówkach o zwierzętach może wyglądać jak podpowiedź. Stoi zawsze przy lewej krawędzi, u góry; bez badania z dziećmi.
- Pusty dół ekranu zmaleje, ale zostanie: tam pojawia się wynik.
- Na niskim tablecie (1024×768) kafelki słuchania z obrazkami maleją z 229 do 213 px, bo biorą wysokość materiału, a obrazek przy mówieniu z 244 do 206 px, bo ustępuje większemu słowu i poleceniu.
- Krótka odpowiedź z samych szerokich liter („Mama gromadzi mydła dom.”) może na telefonie wejść pod znak wyniku o ok. 7 px.
- Na wąskim wysokim tablecie (800×912) po błędzie czwarta z odpowiedzi po 40 znaków jest zasłonięta o 28 px.
- Na iOS klawiatura zmienia tylko `visualViewport`; symulacja zmniejszeniem okna tego nie odtwarza. Do sprawdzenia na urządzeniu.
