import type { KidDeckDto } from "@learning/contracts";

export type DeckGroups = {
  started: readonly KidDeckDto[];
  recommended: readonly KidDeckDto[];
  other: readonly KidDeckDto[];
};

/**
 * Zestaw, który dziecko może wznowić albo zakończyć z listy. Kartkówka czytającego wznawia się sama,
 * a wycofana runda dnia nie jest nauką do wznowienia, więc bez `resumeOnly` nie dostają etykiety.
 */
export function isStartedDeck(deck: KidDeckDto): boolean {
  return Boolean(deck.activeSession && (deck.resumeOnly || deck.activeSession.mode === "training"));
}

/** Karty: najpierw zaczęty zestaw, potem polecane; reszta trafia do listy wierszy. Każda grupa w kolejności API. */
export function groupDecks(decks: readonly KidDeckDto[]): DeckGroups {
  const rest = decks.filter((deck) => !isStartedDeck(deck));
  return {
    started: decks.filter(isStartedDeck),
    recommended: rest.filter((deck) => deck.recommended),
    other: rest.filter((deck) => !deck.recommended),
  };
}

const POLISH_MONTHS = ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"];

export function formatDeckTestDate(date: string | null, currentYear: number): string | null {
  if (date === null) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) {
    return null;
  }
  const yearSuffix = year === currentYear ? "" : ` ${year}`;
  return `${day} ${POLISH_MONTHS[month - 1]}${yearSuffix}`;
}
