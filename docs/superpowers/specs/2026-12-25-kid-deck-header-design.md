# Nagłówek listy zestawów — projekt i kroki

Status: wariant 1 wybrany przez właściciela 2026-12-25 na podstawie zrzutów.

## Po co

Na telefonie 385×751 nagłówek „Co dziś robimy?” zajmował 36% wysokości, a elementy stały w czterech różnie wyrównanych rzędach. „Strefa rodzica” była najmocniejszym kształtem i stała między głośnikiem a mikrofonem.

## Rozważone warianty

1. **Dwa rzędy: kto i co (wybrany).** Wszystko zostaje pod ręką, a „Strefa rodzica” jest cichym napisem.
2. Zwierzak pyta w dymku, mikrofon i „Strefa rodzica” pod listą. Najcieplejszy, ale przy długiej liście trzeba do nich przewijać.
3. Dwa rzędy z głośnikiem tuż za pytaniem, minuty pod listą. Minuty rzadko byłyby widoczne.

Odrzucona sama kłódka zamiast napisu „Strefa rodzica”: trzeba zgadywać, co znaczy.

## Zachowanie

- Zwykły nagłówek bez pasa i fali, tylko na ekranie zestawów. Pozostałe ekrany zmienia historyjka 3 specu „Spokojny”.
- Rząd 1: zwierzak 40 px, „Cześć, {imię}!”, pod nim „Zmień profil”. Przy kilku profilach całość to jeden przycisk, nie szerszy niż treść. Przy jednym profilu to zwykły tekst. Po prawej „Strefa rodzica”: napis bez tła i ramki, kolor `--kid-muted`, cel co najmniej 48×48.
- Rząd 2: tytuł do lewej, pod nim „Dziś: N minut nauki” jako zwykły tekst bez ikony (przy 0 znika). Po prawej głośnik i mikrofon 48×48; brak głośnika nie przesuwa mikrofonu.
- Kolejność fokusu: profil, „Strefa rodzica”, głośnik, mikrofon, karty. Fokus po wejściu nadal na pierwszej głównej akcji.
- Długie imię się zawija. Przy tekście 200% „Strefa rodzica” schodzi pod profil; nic nie wychodzi poza ekran i słowa się nie łamią.
- Pierwsza karta przy 385×751 zaczyna się najwyżej na y=145 (było 269).

Bez zmian: API, DTO, MCP, `SKILL.md`, teksty, wybór profilu, panel mikrofonu, karty.

## Kroki

1. Testy: `profile-decks.test.tsx`, `kid-decks-layout.spec.ts` (położenie, cele dotykowe, 200%, długie imię, jeden i kilka profili, brak głośnika, poziomo).
2. `DeckScreen.tsx` i sekcja „Ekran zestawów” w `styles.css`.
3. `docs/architecture.md`, `docs/agents/kid-ui.md`, `visual-rules.md` specu „Spokojny”.
4. `pnpm check`, spece `mocked` dotykające listy zestawów, zrzuty.
