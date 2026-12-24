import type { CSSProperties } from "react";

/** Pytanie powyżej tylu znaków ma mniejszy tekst, bo zajmuje kilka wierszy. */
const LONG_TEXT = 60;

/** Długość najdłuższego słowa i całego tekstu jako zmienne CSS: tekst rośnie tylko tyle, ile się mieści. */
export function textFit(...texts: readonly string[]): CSSProperties {
  return {
    "--kid-longest-word": Math.max(1, ...texts.flatMap((text) => text.split(/\s+/)).map((word) => [...word].length)),
    "--kid-text-length": Math.max(1, ...texts.map((text) => [...text].length)),
  } as CSSProperties;
}

/** Atrybut długiego pytania dla `styles.css`. */
export function longText(text: string): { "data-long": true | undefined } {
  return { "data-long": text.length > LONG_TEXT || undefined };
}
