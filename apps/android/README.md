# Umiem! na Androida

Cienka powłoka: pokazuje serwer Umiem! w systemowym **Android System WebView**, nie w Chrome. W Family Link wystarczy odblokować aplikację „Umiem!”, a Chrome może zostać zablokowany. Cała logika i interfejs zostają na serwerze, więc nowe wersje Umiem! działają bez przebudowy APK.

Co robi powłoka:

- otwiera `umiem.url` i trzyma ciasteczka sesji (wybór profilu, sesja rodzica);
- daje stronie mikrofon tylko dla originu serwera; jeśli odmówisz zgody, nauka idzie dalej bez mikrofonu;
- nie otwiera stron spoza serwera Umiem!;
- przy braku sieci pokazuje „Brak połączenia” z przyciskiem „Spróbuj jeszcze raz”.

Nie obsługuje wysyłania plików z panelu rodzica (dodawaj źródła z komputera).

## Wymagania

- JDK 17+ (`JAVA_HOME`),
- Android SDK z `platforms;android-36` i `build-tools;36.0.0`,
- Gradle 9.3.1+ (albo wrapper `gradlew`, jeśli jest w katalogu).

## Budowanie

1. Skopiuj `local.properties.example` do `local.properties` i uzupełnij `sdk.dir` oraz `umiem.url` (tylko `https://`; ten plik nie trafia do repo).
2. W `apps/android`:

   ```powershell
   .\gradlew.bat assembleRelease
   ```

   Bez klucza podpisu użyj `assembleDebug` (plik `build/outputs/apk/debug/umiem-android-debug.apk`, podpisany kluczem debug tej maszyny).

3. Klucz podpisu (raz, trzymaj go poza repo; aktualizacja APK wymaga tego samego klucza):

   ```powershell
   keytool -genkeypair -v -keystore umiem-release.jks -alias umiem -keyalg RSA -keysize 4096 -validity 10000
   ```

   i wpisz `umiem.keystore`, hasła oraz alias w `local.properties`. Wynik: `build/outputs/apk/release/umiem-android-release.apk`.

## Instalacja na telefonie dziecka

Skopiuj APK na telefon i zainstaluj (Android zapyta o zgodę na instalację z tego źródła; przy Family Link zgodę daje rodzic). Potem w Family Link odblokuj „Umiem!”. Przy pierwszym ćwiczeniu z nagrywaniem Android zapyta o mikrofon.

Do sprawdzenia na urządzeniu: start, wybór profilu, odtwarzanie nagrań, nagrywanie odpowiedzi, odmowa mikrofonu, utrata sieci i działanie przy zablokowanym Chrome.
