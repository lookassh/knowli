# Umiem! na Androida

Cienka powłoka: pokazuje serwer Umiem! w systemowym **Android System WebView**, nie w Chrome. W Family Link wystarczy odblokować aplikację „Umiem!”, a Chrome może zostać zablokowany. Cała logika i interfejs zostają na serwerze, więc nowe wersje Umiem! działają bez przebudowy APK.

Co robi powłoka:

- otwiera `umiem.url` i trzyma ciasteczka sesji (wybór profilu, sesja rodzica);
- daje stronie mikrofon tylko dla originu serwera; jeśli odmówisz zgody, nauka idzie dalej bez mikrofonu;
- nie otwiera stron spoza serwera Umiem! ani innych aplikacji: obce linki są ignorowane, każda inna nawigacja wraca na stronę startową, a pasek zaznaczania tekstu ma tylko kopiuj/wytnij/wklej/zaznacz wszystko (bez „Wyszukaj”, „Udostępnij”, „Tłumacz”);
- nie pokazuje pól strony autouzupełnianiu Androida, żeby menedżer haseł nie proponował zapisania odpowiedzi dziecka ani wpisania PIN-u rodzica (od wersji 1.1);
- przy braku sieci pokazuje „Brak połączenia” z przyciskiem „Spróbuj jeszcze raz”.

Nie obsługuje wysyłania plików z panelu rodzica (dodawaj źródła z komputera). Wymaga Androida 10+ — od tej wersji WebView jest osobnym pakietem systemowym, więc blokada Chrome go nie dotyczy.

## Wymagania

- JDK 17+ (`JAVA_HOME`),
- Android SDK z `platforms;android-36` i `build-tools;36.0.0`,
- Gradle nie jest potrzebny osobno: `gradlew.bat` sam pobierze wersję 9.3.1 (sprawdza sumę SHA-256).

## Budowanie

1. Skopiuj `local.properties.example` do `local.properties` i uzupełnij `sdk.dir` oraz `umiem.url` (tylko `https://`; ten plik nie trafia do repo).
2. Raz utwórz klucz podpisu i trzymaj go poza repo — każda aktualizacja APK musi być podpisana tym samym kluczem:

   ```powershell
   keytool -genkeypair -v -keystore umiem-release.jks -alias umiem -keyalg RSA -keysize 4096 -validity 10000
   ```

   Wpisz `umiem.keystore`, hasła i alias w `local.properties`.
3. W `apps/android`:

   ```powershell
   .\gradlew.bat assembleRelease
   ```

   Wynik: `build/outputs/apk/release/umiem-android-release.apk`. Bez klucza powstaje `umiem-android-release-unsigned.apk`, którego Android nie zainstaluje.

Przy każdej zmianie APK podnieś `versionCode` w `build.gradle.kts` (zmiany na serwerze Umiem! nie wymagają nowego APK).

`.\gradlew.bat assembleDebug` służy tylko do testów na własnym urządzeniu: wersja debug pozwala podejrzeć i sterować stroną (z sesją rodzica) przez USB, więc nie instaluj jej na telefonie dziecka.

## Instalacja na telefonie dziecka

Skopiuj podpisany APK na telefon i zainstaluj (Android zapyta o zgodę na instalację z tego źródła; przy Family Link zgodę daje rodzic). Potem w Family Link odblokuj „Umiem!”. Przy pierwszym ćwiczeniu z nagrywaniem Android zapyta o mikrofon.

Panel rodzica na telefonie dziecka: po pracy wyloguj się z panelu, zanim oddasz telefon — sesja rodzica trwa do 12 godzin i przetrwa zamknięcie aplikacji.

Do sprawdzenia na urządzeniu: start, wybór profilu, odtwarzanie nagrań, nagrywanie odpowiedzi, odmowa mikrofonu, utrata sieci i powrót, klawiatura przy pisowni (czy pole nie chowa się pod klawiaturą, czy nad klawiszami nie ma podpowiedzi słów i czy telefon nie proponuje zapisania odpowiedzi jako hasła ani wpisania zapisanego PIN-u rodzica, czy da się wpisać „ł” i „ó”), działanie przy zablokowanym Chrome, pasek po przytrzymaniu tekstu (bez „Wyszukaj” i „Udostępnij”).
