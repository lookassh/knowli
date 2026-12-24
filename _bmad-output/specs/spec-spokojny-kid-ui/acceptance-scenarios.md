# Scenariusze akceptacji

Okna kontrolne: telefon 390×844, 360×800, 360×688, 320×568; telefon poziomo 844×390; tablet 1180×820 i 768×1024; komputer 1366×768. „Jak dziś” oznacza commit scalenia PR #480 w każdej historyjce. Liczby dla tego stanu są w `brownfield.md`; historyjka 1 mierzy je ponownie na tym commicie i wpisuje do testów jako stałe. Wartości nowego wyglądu są w `visual-rules.md`.

## Historyjka 1: ekran zadania i wynik

| ID | CAP | Sytuacja | Oczekiwane zachowanie |
| --- | --- | --- | --- |
| AC-01 | 1 | `reading` ze słowem „cat”, 390×844 | Słowo ma ok. 57,3 px (14,7vw) i jest większe niż tekst odpowiedzi. |
| AC-02 | 1 | `reading` i `speech` bez wizualizacji, słowa 10, 11, 16 i 17 znaków | Stopnie rozmiaru zmieniają się dokładnie między 10 a 11 i między 16 a 17 znakami. |
| AC-03 | 1 | „hammerhead”, „grandmother”, „dziewięćdziesiąt”, „I have got a dog” w oknach o szerokości 320, 360 i 390 i wysokości ≥ 681 | Tekst zajmuje jeden wiersz, nie dzieli się w środku słowa i nie wychodzi poza ekran. |
| AC-04 | 1 | `reading` i `listening`: wysokość 680/681. `picture_listening`: wysokość 780/781 przy szerokości 390 oraz szerokość 599/600 przy wysokości 844 | Rozmiar słowa i kształt odsłuchu zmieniają się dokładnie według tabeli rozmiarów. |
| AC-05 | 1 | `recall` i `spelling`: 390×844 i 360×688 z zamkniętą klawiaturą oraz 390×844 z otwartą (`visualViewport` 350 px) | Słowo, pole i „Sprawdź” mają rozmiar i miejsce jak dziś. |
| AC-06 | 1 | Sesja z 5 i z 30 zadaniami | W obu jest jedna linia 4 px; kamyków nie ma. Wypełnienie odpowiada zakończonym zadaniom. |
| AC-07 | 1 | Zostały 3 zadania; ostatnia jest historyjka | „Jeszcze 3 i koniec!” albo „Jeszcze 3 i historyjka!” jest zwykłym tekstem w `role="status"`. Zadanie się nie przesuwa. |
| AC-08 | 1 | Trzy poprawne odpowiedzi z rzędu | Nie ma gwiazdki ani podskoku. |
| AC-09 | 1 | Pytanie stoi na ekranie 10 s, ruch włączony, nic nie gra i się nie nagrywa | Żaden element nie zmienia położenia, skali ani krycia. |
| AC-10 | 1 | Dotknięcie „Dalej” | Następne zadanie pojawia się przez krycie; w żadnej klatce nie jest przesunięte w poziomie. Blokada drugiego stuknięcia 500 ms działa. |
| AC-11 | 1 | Główna akcja na każdym ekranie dziecka | Ma tło `inverse-surface`, tekst `inverse-on-surface` i co najmniej 54 px. Nie dotyczy kręgów, przycisku mówienia ani akcji w wierszach zestawów; `kid-slow-next` ma te kolory i 48 px. |
| AC-12 | 1 | Opcje, polecenie i przyciski nagłówka w spoczynku | Nie mają widocznej ramki; fokus klawiatury jest widoczny. |
| AC-13 | 1 | Tokeny ruchu i rozmiaru (Vitest) | Wartości elementów zmienianych w tej historyjce są zgodne z sekcjami 1 i 3 `visual-rules.md`. Historyjki 2 i 3 dopisują do tego testu swoje kręgi. |
| AC-14 | 1 | Dotknięcie przycisku i opcji; wpisanie litery w lukę; zmiana postępu | Ściśnięcie do 0,97; litera pojawia się bez zmiany skali; linia postępu nie odbija się poza wartość. |
| AC-20 | 2 | Dobra odpowiedź tekstowa | Opcja ma tło `success` i ✓, opcje bez znaku mają krycie 0,6 i kontrast tekstu co najmniej 4,5, a panel mówi „Świetnie!”. |
| AC-21 | 2 | Błędna odpowiedź, serwer podaje poprawną | Wybrana opcja jest przekreślona z ✕, poprawna ma ✓, pozostałe krycie 0,6. Kafelki z obrazkami i kolorami nie blakną. |
| AC-22 | 2 | Błędna odpowiedź bez wskazania poprawnej | Tylko wybrana ma ✕; pozostałe wyglądają jak dzisiejsze nieaktywne opcje i żadna nie jest wskazana jako poprawna. |
| AC-23 | 2 | „Spróbuj jeszcze raz” | Wszystkie opcje wracają do stanu „do wyboru” i można wybrać każdą. |
| AC-24 | 2 | Wynik w każdym tonie panelu | Tło panelu to `surface-container`; znak i tytuł mają kolory z tabeli; kontrast tekstu co najmniej 4,5. |
| AC-25 | 2 | Przejście: do wyboru → czeka → wynik, okna 390×844, 360×688 i 1180×820 | Prostokąty opcji i obrazków zmieniają się najwyżej o 1 px. Tekst opcji może się zawęzić o miejsce na znak, jak dziś. |
| AC-26 | 2 | Dobra odpowiedź, ruch włączony | Pulsuje dokładnie jeden element, raz, i wraca do skali 1; nie pojawia się poziome przewijanie. |
| AC-27 | 2 | Poprawna odpowiedź pisana, mówiona, układana albo wybór wielu | Pulsuje tylko znak w panelu. |
| AC-28 | 2 | Błąd, „Prawie”, odpowiedź pokazana po „Nie pamiętam” | Nic nie pulsuje. |
| AC-29 | 2 | Ograniczony ruch | Nie ma pulsu; tekst wyniku i znak są widoczne od razu. |
| AC-30 | 2 | Wybór wielu odpowiedzi: jedna trafna, jedna błędna, jedna pominięta | Trafna ma ✓, błędna ✕, pominięta nie ma znaku i wygląda jak dzisiejsza opcja nieaktywna; stoi w tekście rozwiązania. |
| AC-31 | 2 | Kod `packages/kid-ui` po zmianie | `AnswerGrid` i panel wyniku nie używają `BurstParticles`. Nie ma `idleNudge`, serii ani ich tokenów. `CelebrationBurst`, `BurstParticles` i rozmiar `lg` zostają tylko dla ekranu końca, do historyjki 3. |
| AC-32 | 2 | `lesson_notice`: trafione i nietrafione słowo | Słowa mają stany jak odpowiedzi tekstowe, bez czerwieni; przy trafieniu pulsuje tylko znak ✓ przy słowie. |
| AC-33 | 2 | Karta wyniku wymowy | Dobre fragmenty są zielone, a fragmenty do ćwiczenia żółte, zgodnie z legendą. |
| AC-40 | 3 | `listening`, okna o wysokości ≥ 681 | Krąg stoi na środku nad poleceniem, ma 64–96 px; odpowiedzi mieszczą się bez przewijania. |
| AC-41 | 3 | `picture_listening`, 390×844 i 360×800 | Jest krąg; cztery kafelki mają taki rozmiar jak dziś i mieszczą się bez przewijania. |
| AC-42 | 3 | `picture_listening`, 360×688, 1180×820, 1366×768 i 844×390 | Odsłuch zostaje w wierszu polecenia, kafelki jak dziś. |
| AC-43 | 3 | Odpowiedź w `picture_listening`, gdy przed nią widać „?” | Po pojawieniu się panelu kafelki nie zmieniają położenia ani rozmiaru o więcej niż 1 px (390×844, 360×800, 360×688, 1180×820). |
| AC-44 | 3 | Opcje przed pierwszym udanym odsłuchem | Są nieaktywne jak dziś; po odsłuchu można odpowiadać. |
| AC-45 | 3 | Nagranie gra; potem nagranie się nie udaje | Podczas gry widać ruch pierścienia, a przy ograniczonym ruchu wypełnienie kręgu. Po błędzie działają dzisiejszy komunikat, „Posłuchaj jeszcze raz” i „Dalej”. |
| AC-46 | 3 | Klawiatura i czytnik ekranu | Kolejność fokusu, nazwa „Posłuchaj” i skróty są jak dziś. |
| AC-47 | 3 | Zablokowane autoodtwarzanie; potem wynik na ekranie | Odsłuch z `data-attention` jest wypełniony `primary`, w kręgu i w wierszu. Po wyniku krąg wygląda na nieaktywny. |
| AC-48 | 3 | `listening` i `picture_listening` z kręgiem, tekst 150% i 200%, długie sprawdzanie | Komunikat niczego nie zakrywa, a „Dalej” jest w oknie, jak dziś w odpowiedzi pisanej. |
| AC-50 | 4 | Pary, grupy, luki, kolejność przed sprawdzeniem | Zaznaczony blok ma ramkę `primary`, położony `secondary-container`; nic nie wygląda jak wynik. |
| AC-51 | 4 | Pary, grupy i luki po sprawdzeniu z `itemResults` | Poprawne mają `success` i ✓, błędne neutralny ✕. Znaki nie przesuwają odpowiedzi. |
| AC-52 | 4 | Kolejność zawsze, pary, grupy i luki bez `itemResults` | Nie ma żadnych znaków przy elementach; jest tekst rozwiązania. |
| AC-53 | 4 | Różnice pisowni | Kolory różnic są jak dziś, ale litery nie drgają ani nie wyskakują. |
| AC-54 | 4 | „Nie pamiętam” | Jest przyciskiem tekstowym co najmniej 48 px w dzisiejszym miejscu i działa jak dziś. |
| AC-55 | 4 | Karta nowego słowa, karta lekcji, historyjka | Nie mają ramki; treść, odsłuchy i „Rozumiem”/„Dalej” są jak dziś. Typowa karta mieści się bez przewijania tam, gdzie dziś. |
| AC-56 | 4 | Brak sieci, błąd, pytanie o koniec, ładowanie | Treść, akcje i systemowe „Wstecz” działają jak dziś. |
| AC-57 | 4 | Wszystkie rodzaje zadań z sekcji 5 `visual-rules.md` w oknach kontrolnych | Nie ma poziomego przewijania, cele mają co najmniej 48 px, główna akcja jest osiągalna. |

## Historyjka 2: mówienie

| ID | CAP | Sytuacja | Oczekiwane zachowanie |
| --- | --- | --- | --- |
| AC-60 | 5 | `speech` bez wizualizacji, słowo do 16 znaków, wysokość ≥ 681 | Jeden krąg 128–176 px na środku; wszystko mieści się bez przewijania. |
| AC-61 | 5 | `picture_speech`, `picture_recall` i `speech` z ilustracją, 390×844, 360×800, 768×1024 i 1180×820 | Krąg 128 px, bez przewijania; obrazek w `speech` ma co najmniej 230 px, w pozostałych 260 px; w `speech` słowo 44 px, przy szerokości 360 ok. 40,7 px; „Nie pamiętam” widoczne w `picture_recall`. |
| AC-62 | 5 | Zadania z AC-61 w oknach 360×688, 1366×768 i 844×390; `speech` w 844×390 i 320×568; `speech` z tekstem 17 znaków w 390×844 | Pastylka 64 px; obrazek i przewijanie jak dziś. |
| AC-63 | 5 | Mikrofon obok pola tekstowego | Pastylka 64 px w dzisiejszym miejscu; pole i „Sprawdź” jak dziś. |
| AC-64 | 5 | Fazy: brak zgody, włączanie, gotowy, nagrywanie, kończenie; tryb przytrzymania i dotknięcia | Napisy jak dziś; mieszczą się w przycisku, nie dotykają krawędzi i nie są ucięte. |
| AC-65 | 5 | Przejście przez te fazy | Przycisk i treść nad nim nie zmieniają położenia ani rozmiaru o więcej niż 1 px. |
| AC-66 | 5 | Nagrywanie, dziecko mówi ciszej i głośniej | Linia w przycisku jest ledwo widoczna w ciszy, wyraźna od progu mowy i mocniejsza przy głośniejszym głosie. `role="meter"` jest w drzewie dostępności i podaje wartość, a nazwa przycisku się nie zmienia. |
| AC-67 | 5 | Nagrywanie w ciszy | Cały przycisk jest wypełniony `primary`; widać różnicę względem spoczynku bez czytania napisu (kontrast wypełnienia do tła ekranu co najmniej 3). |
| AC-68 | 5 | Kontrast w każdej fazie; linia głośności przy progu mowy i przy najgłośniejszym dźwięku | Tekst co najmniej 4,5; krawędź co najmniej 3; linia głośności co najmniej 3 od progu mowy. |
| AC-69 | 5 | Nagrywanie | Nie ma czerwonego koloru, osobnego paska ani powtarzającego się pierścienia. |
| AC-70 | 5 | Mysz, palec, klawiatura, Escape, utrata fokusu, start automatyczny | Zaczynanie, kończenie i anulowanie działają jak dziś. |
| AC-71 | 5 | Odmowa mikrofonu | Komunikat i nauka bez mikrofonu działają jak dziś. |
| AC-72 | 5 | Ograniczony ruch | Linia nadal pokazuje głośność. |
| AC-73 | 5 | Zakończenie, błąd i anulowanie nagrania | Mikrofon i bufory są zwalniane jak dziś. |
| AC-74 | 5 | `speech`: wysokość 680/681. Zadania z obrazkiem: wysokość 780/781 przy szerokości 390 i 1024. Obrót podczas nagrywania | Kształt zmienia się dokładnie według tabeli rozmiarów. Obrót nie przerywa nagrania i nie zabiera fokusu. |
| AC-75 | 5 | Wynik krótki i długi (karta wymowy) w `speech`, `picture_speech`, `picture_recall`, 390×844 i 360×688 | W `speech` bez wizualizacji słowo jest widoczne w całości nad panelem. W pozostałych widać co najmniej tyle obrazka i słowa co dziś. |

## Historyjka 3: wybór zestawu, koniec i pozostałe ekrany

| ID | CAP | Sytuacja | Oczekiwane zachowanie |
| --- | --- | --- | --- |
| AC-80 | 6 | Jeden zaczęty, dwa polecane, trzy inne zestawy | Duży jest tylko zaczęty. Polecane i inne są wierszami pod swoimi nagłówkami. |
| AC-81 | 6 | Dwa zaczęte zestawy (dane testowe; w aplikacji aktywna sesja jest jedna) | Duży jest pierwszy; drugi jest wierszem tuż pod nim, z „Zakończ naukę”. Napis „Zaczęte” i jego `data-testid` są raz. |
| AC-82 | 6 | Brak zaczętych, dwa polecane | Duży jest pierwszy polecany z kręgiem „Ucz się”. |
| AC-83 | 6 | Same inne zestawy; brak zestawów | Same wiersze; dzisiejszy pusty ekran. |
| AC-84 | 6 | Duży zestaw i wiersze | Okładka, opis, gwiazdki, data sprawdzianu, „Próbna kartkówka” i „Zakończ naukę” są dostępne tak jak dziś. |
| AC-85 | 6 | Dotknięcie treści zestawu i okolicy słabszej akcji | Treść zaczyna naukę, okolica słabszej akcji nie robi nic. |
| AC-86 | 6 | Wejście na ekran; zakończenie zaczętej sesji z listy | Fokus trafia na pierwszą główną akcję, jak dziś. |
| AC-87 | 6 | Długi tytuł, okna kontrolne | Nic nie wychodzi poza ekran; wiersze mają cele co najmniej 48 px, krąg 128 px. Poniżej 681 px wysokości główna akcja jest zwykłym przyciskiem na całą szerokość. |
| AC-88 | 6 | Wejście i najechanie myszą | Karty nie wjeżdżają, nie unoszą się, okładki się nie powiększają. Nie ma fali w nagłówku. |
| AC-90 | 7 | Ukończona sesja: `recall` 3, `spelling` 2, `firstTryWords` 4, 390×844 | Krąg 176 px: „3 słowa”, „Z pamięci, bez pomocy”. Pozostałe dwa wyniki są wierszami. |
| AC-91 | 7 | Ukończona sesja: tylko `firstTryWords` 1 | Krąg: „1 słowo”, „Rozpoznane od razu”. |
| AC-92 | 7 | Ukończona sesja bez niezerowych wyników | Nie ma kręgu; są „Gotowe!” i „Do następnego razu!”. |
| AC-93 | 7 | Przerwana sesja z wynikami | „Na dziś koniec”, wyniki jako wiersze, bez kręgu. |
| AC-94 | 7 | Czytnik ekranu na kręgu | Czyta etykietę, liczbę i jednostkę; krąg nie jest przyciskiem. Fokus po wejściu jest na tytule. |
| AC-95 | 7 | Słowa do poćwiczenia, cele lekcji, aktywność, jeden i kilka profili | Treść i akcje są jak dziś; „Zmień profil” tylko przy kilku profilach. |
| AC-96 | 7 | Każdy koniec | Nie ma cząsteczek ani animacji liczb. |
| AC-97 | 7 | Okna kontrolne i długa lista słów | Główna akcja jest osiągalna, nic nie wychodzi poza ekran. Poniżej 681 px wysokości wynik jest wierszem, bez kręgu. |
| AC-100 | 8 | Wybór profilu, początek i koniec kartkówki | Zwykły nagłówek; treść i akcje jak dziś. |
| AC-101 | 8 | Wynik kartkówki | Gwiazdki stoją nieruchomo; teksty, kolory i układ jak dziś. |
| AC-102 | 8 | Zmiana ekranu: profil → zestawy → nauka → koniec | Krycie bez przesuwania; fokus i „Wstecz” jak dziś. |
| AC-103 | 8 | Kod po zmianie | Nie ma `HeaderWave`, wariantu `band`, `CelebrationBurst`, `BurstParticles` ani nieużywanych tokenów ruchu. |
| AC-104 | 8 | Zestawy, profile, koniec nauki i kartkówka | Karty i listy nie mają ramki; kreski między wierszami i fokus są widoczne. |

## Dowód dla każdej historyjki

1. Nowe i zmienione scenariusze mają testy: czyste reguły w Vitest, układ i ruch w Playwright. Ruch sprawdza `kid-motion.spec.ts`; pozostałe spece mają ruch wyłączony.
2. Testy z listy w `brownfield.md` opisują nowy wygląd. Nie usuwa się sprawdzeń położenia, kontrastu ani dostępności bez równoważnego następcy.
3. Przechodzą `pnpm check` i pełne `pnpm test:e2e:shards`.
4. Opis PR ma zrzuty zmienionych ekranów z okien 390×844, 844×390 i 1180×820 oraz mówi, że symulacja nie zastępuje odbioru na urządzeniu.
5. Właściciel sprawdza zmianę z dziećmi, zanim zacznie się następna historyjka.
