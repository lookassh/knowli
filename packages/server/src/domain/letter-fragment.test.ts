import { describe, expect, it } from "vitest";
import { buildLetterFragment } from "./letter-fragment";

describe("buildLetterFragment", () => {
  it("reveals every other letter while hiding at least one", () => {
    expect(buildLetterFragment("Monday")).toBe("M_n_a_");
    expect(buildLetterFragment("A")).toBe("_");
    expect(buildLetterFragment("Hi")).toBe("H_");
  });

  it("keeps spaces and punctuation while masking letters only", () => {
    expect(buildLetterFragment("New York!")).toBe("N_w Y_r_!");
  });

  it("odwrotna maska zaczyna ukrywanie od pierwszej litery", () => {
    expect(buildLetterFragment("Monday", true)).toBe("_o_d_y");
    expect(buildLetterFragment("red")).toBe("r_d");
    expect(buildLetterFragment("red", true)).toBe("_e_");
    expect(buildLetterFragment("Hi", true)).toBe("_i");
    expect(buildLetterFragment("A", true)).toBe("_");
    expect(buildLetterFragment("New York!", true)).toBe("_e_ _o_k!");
  });
});
