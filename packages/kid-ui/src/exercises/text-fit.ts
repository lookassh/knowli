import type { CSSProperties } from "react";

/** Pytanie powyżej tylu znaków ma mniejszy tekst, bo zajmuje kilka wierszy. */
const LONG_TEXT = 60;

/** Długość najdłuższego słowa jako zmienna CSS: tekst rośnie tylko tyle, ile się mieści. */
export function textFit(...texts: readonly string[]): CSSProperties {
  return { "--kid-longest-word": Math.max(1, ...texts.flatMap((text) => text.split(/\s+/)).map((word) => [...word].length)) } as CSSProperties;
}

/** Jak `textFit`, a do tego długość najdłuższego tekstu: rozmiar zależy też od liczby wierszy. */
export function lineFit(...texts: readonly string[]): CSSProperties {
  return { ...textFit(...texts), "--kid-text-length": Math.max(1, ...texts.map((text) => [...text].length)) } as CSSProperties;
}

/** Atrybut długiego tekstu dla `styles.css`. */
export function longText(text: string, limit = LONG_TEXT): { "data-long": true | undefined } {
  return { "data-long": text.length > limit || undefined };
}
