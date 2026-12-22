import { describe, expect, it } from "vitest";
import { createSpeechVad } from "./vad";

/**
 * Przebiegi głośności dziecka dla automatycznego nagrywania (docs/voice-test-cases.md,
 * grupa V). Jedna próbka to ok. 100 ms. `it.fails` = znana luka: po naprawie zdejmij znacznik.
 */
const samples = (level: number, count: number): number[] => Array.from({ length: count }, () => level);

/** Numer próbki, na której automat kończy nagranie; null = nagrywa dalej. */
function stopIndex(levels: number[]): number | null {
  const vad = createSpeechVad();
  const index = levels.findIndex((level) => vad.sample(level) === "auto_stop");
  return index === -1 ? null : index;
}

function detectsSpeech(levels: number[]): boolean {
  const vad = createSpeechVad();
  for (const level of levels) vad.sample(level);
  return vad.speechDetected;
}

describe("automatyczne nagrywanie — mowa dziecka", () => {
  it("V1: słowo i cisza kończą nagranie po ok. 1,2 s", () => {
    expect(stopIndex([...samples(0.3, 5), ...samples(0.01, 20)])).toBe(16);
  });

  it("V2: sekunda namysłu po „yyy” nie ucina słowa", () => {
    expect(stopIndex([...samples(0.2, 5), ...samples(0.01, 10), ...samples(0.3, 5)])).toBeNull();
  });

  it.fails("V3: półtorej sekundy namysłu po „yyy” nie ucina słowa", () => {
    expect(stopIndex([...samples(0.2, 5), ...samples(0.01, 15), ...samples(0.3, 5)])).toBeNull();
  });

  it.fails("V4: kaszel przed odpowiedzią nie zamyka nagrania, zanim dziecko coś powie", () => {
    expect(stopIndex([...samples(0.6, 2), ...samples(0.01, 20), ...samples(0.3, 5)])).toBeNull();
  });

  it.fails("V5: krótkie słowo ze zwarciem w środku („apple”) jest wykryte", () => {
    expect(detectsSpeech([0.3, 0.01, 0.2, 0.04, ...samples(0.01, 20)])).toBe(true);
  });

  it.fails("V6: ciche dziecko (poziom 0,08) jest wykryte", () => {
    expect(detectsSpeech([...samples(0.005, 5), ...samples(0.08, 6), ...samples(0.005, 20)])).toBe(true);
  });

  it.fails("V7: stały szum tła (0,06) nie przeciąga nagrania do limitu", () => {
    expect(stopIndex([...samples(0.06, 5), ...samples(0.3, 5), ...samples(0.06, 40)])).not.toBeNull();
  });

  it("V8: sam szum tła nie jest wypowiedzią", () => {
    expect(detectsSpeech(samples(0.06, 100))).toBe(false);
  });
});
