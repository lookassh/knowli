---
id: SPEC-spokojny-kid-ui
companions:
  - visual-rules.md
  - brownfield.md
  - acceptance-scenarios.md
  - ../../../docs/agents/kid-ui.md
  - ../../../docs/agents/testing.md
sources: []
---

> **Canonical contract.** This SPEC and the files in `companions:` are the complete, preservation-validated contract for what to build, test, and validate. Source documents listed in frontmatter are for traceability — consult them only if you need narrative rationale or prose color this contract intentionally omits.

# „Spokojny” — wygląd Kid UI, który nie odciąga od zadania

## Why

Ekran zadania pokazuje dziś naraz kamyki postępu, obramowane przyciski, kolorowe panele, wybuch gwiazdek i „oddychający” przycisk. Właściciel ocenił, że to rozprasza dzieci, i 2026-12-24 wybrał kierunek „Spokojny”: podczas pytania nic się nie rusza, na ekranie wyróżnia się jedna rzecz, a jedyny efekt pojawia się po odpowiedzi. Zmienia się wygląd i ruch. Nauka i ocenianie zostają takie same.

## Capabilities

- **CAP-1**
  - **intent:** Podczas pytania dziecko widzi przede wszystkim słowo i odpowiedzi; reszta ekranu jest cicha i nieruchoma.
  - **success:** AC-01 i AC-05–AC-14 przechodzą.
- **CAP-2**
  - **intent:** Po odpowiedzi dziecko od razu widzi, co było dobrze, bez czerwonych paneli i bez efektów odciągających od dobrej odpowiedzi.
  - **success:** AC-20–AC-33 przechodzą.
- **CAP-3**
  - **intent:** W zadaniu ze słuchu dziecko od razu widzi, że najpierw ma nacisnąć odsłuch.
  - **success:** AC-43–AC-47 przechodzą. Wygląd głośnika w dymku dostarczył już PR #480; ta zmiana ma go nie zepsuć.
- **CAP-4**
  - **intent:** Zadania pisane, układane, karty i historyjki mówią tym samym językiem wyglądu co wybór odpowiedzi.
  - **success:** AC-50–AC-57 przechodzą.
- **CAP-5**
  - **intent:** Dziecko mówi do jednego wyraźnego przycisku, który sam pokazuje, że słucha i słyszy głos, także dziecku, które nie czyta.
  - **success:** AC-60–AC-75 przechodzą.
- **CAP-6**
  - **intent:** Na liście zestawów jedna nauka jest wyraźnie pierwsza, a pozostałe są łatwe do przejrzenia.
  - **success:** AC-80–AC-88 przechodzą.
- **CAP-7**
  - **intent:** Koniec nauki spokojnie pokazuje jeden prawdziwy wynik i następny krok.
  - **success:** AC-90–AC-97 przechodzą.
- **CAP-8**
  - **intent:** Profile i kartkówka nie odstają od reszty ekranów po zniknięciu kolorowego pasa.
  - **success:** AC-100–AC-104 przechodzą.

## Constraints

- PR #480 jest scalony (`6ba2c194`). Zwierzak, dymek polecenia, głośnik w dymku i rozmiary treści z tego PR to późniejsza decyzja właściciela i zostają bez zmian, także tam, gdzie makieta pokazuje co innego. Pierwszy krok planu każdej historyjki porównuje `brownfield.md` z tym `main` i poprawia plan, jeśli kod się różni.
- Zmieniają się tylko `packages/kid-ui`, testy, dokumenty wskazane w `visual-rules.md` i, jeśli trzeba, teksty w `packages/contracts/src/messages.ts`. API, DTO, baza, MCP, `SKILL.md` i worker pozostają bez zmian; opis każdego PR to uzasadnia.
- Kolejność zadań, budżet sesji, ponowienia, ujawnianie odpowiedzi, odsłuchy, automatyczne nagrywanie, prowadzenie głosem i liczenie postępu działają jak przed zmianą.
- Rama zadania i panel wyniku zachowują obecne położenie i zasady przewijania, poza jednym wyjątkiem dla przycisku mówienia opisanym w `visual-rules.md`. Odpowiedź, wynik i ponowienie nie przesuwają opcji bardziej niż dziś, a nowy wygląd nie dodaje przewijania tam, gdzie go nie było.
- Wynik zawsze niosą tekst i znak, nie sam kolor ani ruch.
- Wartości kolorów, rozmiarów i ruchu bierze się z `visual-rules.md`. Paleta zostaje; używamy ról, które już w niej są.
- Reguły `docs/agents/kid-ui.md` obowiązują w całości, poza zdaniami, które `visual-rules.md` każe zmienić.
- Każda historyjka to osobny PR, który można scalić i wydać bez następnych.

## Non-goals

- Gra, nagrody, serie, odznaki i dźwięki efektów.
- Blokowanie sprawdzonej odpowiedzi albo automatyczna druga próba.
- Przycisk odsłuchu tam, gdzie dziś go nie ma, np. w czytaniu albo na liście słów na końcu.
- Jasny motyw, wybór motywu i nowa paleta.
- Zmiany w panelu rodzica i w powłoce Android.
- Nowe rodzaje zadań i nowe dane z serwera.

## Success signal

Po każdym PR dzieci właściciela przechodzą jedną zwykłą sesję na swoim telefonie lub tablecie bez pytania „co mam nacisnąć?” na zmienionych ekranach, a właściciel potwierdza, że ekran nie rozprasza. Testy automatyczne nie zastępują tego odbioru.

## Assumptions

- Makieta jest wzorem charakteru, nie kopią do odtworzenia co do piksela. Odstępstwa i powody są w `visual-rules.md`.
- Pomiary kręgu mówienia w `brownfield.md` pochodzą sprzed zwierzaka i większej treści. Historyjka 2 mierzy je od nowa, zanim powstanie jej plan. Prawdziwego telefonu i tabletu jeszcze nie sprawdzono.
- Do potwierdzenia przez właściciela przy planie, bo to propozycje autora: dwa napisy przy mówieniu (historyjka 2), kolejność wyników w kręgu na końcu oraz CAP-8 (historyjka 3).
- Ekrany nienarysowane w makiecie dostają ogólne reguły z `visual-rules.md`, bez osobnych projektów.
