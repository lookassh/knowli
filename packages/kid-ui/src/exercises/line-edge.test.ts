import { describe, expect, it } from "vitest";
import { lineSnap } from "./line-edge";

describe("lineSnap", () => {
  const lines = [{ top: 80, bottom: 108 }, { top: 108, bottom: 136 }, { top: 150, bottom: 200 }];

  it("krawędź między wierszami niczego nie przesuwa", () => {
    expect(lineSnap(lines, 108, 400)).toBe(0);
    expect(lineSnap(lines, 106, 400)).toBe(0);
  });

  it("przecięty wiersz wychodzi cały, a sąsiednia kolumna nie zostaje przecięta w zamian", () => {
    expect(lineSnap(lines, 95, 400)).toBe(13);
    expect(lineSnap([...lines, { top: 90, bottom: 120 }], 95, 400)).toBe(41);
  });

  it("nie chowa ostatniego wiersza nad panelem", () => {
    expect(lineSnap(lines, 170, 400)).toBeNull();
    expect(lineSnap(lines, 120, 140)).toBeNull();
    // Pole z odpowiedzią dziecka też liczy się jako zostająca treść.
    expect(lineSnap(lines, 170, 400, [{ top: 210, bottom: 260 }])).toBe(30);
  });
});
