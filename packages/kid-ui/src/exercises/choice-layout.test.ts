import { describe, expect, it } from "vitest";
import { isShortChoiceSet, retryOptionOrder } from "./choice-layout";

describe("retryOptionOrder", () => {
  it.each([2, 3, 4, 5])("moves every one of %i options and keeps the original list", (count) => {
    const options = Array.from({ length: count }, (_, index) => index);
    const retried = retryOptionOrder(options);
    expect([...retried].sort()).toEqual(options);
    expect(retried.filter((option, index) => option === index)).toEqual([]);
    expect(options).toEqual(Array.from({ length: count }, (_, index) => index));
  });
});

describe("isShortChoiceSet", () => {
  it("accepts exactly four short labels", () => {
    expect(isShortChoiceSet(["noga", "ręka", "głowa", "oko"])).toBe(true);
  });

  it("accepts a label of exactly 10 characters and rejects 11", () => {
    expect(isShortChoiceSet(["pomarańcza", "a", "b", "c"])).toBe(true);
    expect(isShortChoiceSet(["abcdefghijk", "a", "b", "c"])).toBe(false);
  });

  it("requires exactly four options", () => {
    expect(isShortChoiceSet(["a", "b", "c"])).toBe(false);
    expect(isShortChoiceSet(["a", "b", "c", "d", "e"])).toBe(false);
    expect(isShortChoiceSet([])).toBe(false);
  });

  it("counts Polish letters as one character each and ignores surrounding whitespace", () => {
    expect(isShortChoiceSet(["żółć".repeat(2) + "żół", "a", "b", "c"])).toBe(false);
    expect(isShortChoiceSet(["żółć".repeat(2) + "żó", "a", "b", "c"])).toBe(true);
    expect(isShortChoiceSet(["  abcdefghij  ", "a", "b", "c"])).toBe(true);
  });
});
