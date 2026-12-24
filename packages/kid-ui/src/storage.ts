/**
 * Lokalne ustawienia interfejsu dziecka za portem — przyszły host Capacitor
 * podmieni implementację bez zmian w logice. Przechowujemy wyłącznie ustawienia
 * na tym urządzeniu (odmowa mikrofonu, wybór mikrofonu dziecka), nigdy dane nauki ani wyniki.
 */
export interface LocalPreferences {
  read(key: string): string | null;
  write(key: string, value: string): void;
  /** Czyści klucz — powrót do wartości domyślnej (np. ponowne włączenie mikrofonu). */
  remove(key: string): void;
}

/** Przeglądarka odmówiła mikrofonu albo go nie ma: dotyczy całego urządzenia i wygrywa z wyborem dziecka (A12). */
export const MIC_DENIED_KEY = "umiem.micDenied";

/**
 * Zmiana 2026-12-24: „1” = to dziecko ma na tym urządzeniu włączony mikrofon; brak i każda inna wartość = wyłączony.
 * Wcześniej był wyłączony przy każdym wejściu, więc dziecko, które nie czyta, potrzebowało dorosłego przed każdym zestawem.
 */
export const micChoiceKey = (childId: string): string => `umiem.mic.${childId}`;

/** Preferencje w pamięci — deterministyczne testy jednostkowe. */
export function createMemoryPreferences(values: Record<string, string> = {}): LocalPreferences {
  const store = new Map(Object.entries(values));
  return {
    read: (key) => store.get(key) ?? null,
    write: (key, value) => {
      store.set(key, value);
    },
    remove: (key) => {
      store.delete(key);
    },
  };
}

/** localStorage odczytywany leniwie — konstrukcja działa też poza DOM. */
export function createBrowserPreferences(): LocalPreferences {
  return {
    read(key) {
      try {
        return globalThis.localStorage?.getItem(key) ?? null;
      } catch {
        // prywatny tryb przeglądarki: ustawienia są opcjonalne
        return null;
      }
    },
    write(key, value) {
      try {
        globalThis.localStorage?.setItem(key, value);
      } catch {
        // ignorujemy — brak trwałego ustawienia nie blokuje nauki
      }
    },
    remove(key) {
      try {
        globalThis.localStorage?.removeItem(key);
      } catch {
        // ignorujemy — brak trwałego ustawienia nie blokuje nauki
      }
    },
  };
}
