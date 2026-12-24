import { describe, expect, it } from "vitest";
import { advanceSessionProgress, initialSessionProgress, progressDone, resultOutcome } from "./session-progress-state";

describe("session progress state", () => {
  it("takes the largest remaining count of the session as its total", () => {
    let state = advanceSessionProgress(initialSessionProgress, { sessionId: "s1", remainingAssessed: 8 });
    state = advanceSessionProgress(state, { sessionId: "s1", remainingAssessed: 7 });
    expect(state).toEqual({ sessionId: "s1", total: 8 });
    expect(progressDone(state.total, 7)).toBe(1);
    expect(progressDone(state.total, 1)).toBe(7);
  });

  it("grows with the session and never takes the total back", () => {
    let state = initialSessionProgress;
    const totals = [5, 4, 9, null, 6].map((remainingAssessed) => {
      state = advanceSessionProgress(state, { sessionId: "s1", remainingAssessed });
      return state.total;
    });
    expect(totals).toEqual([5, 5, 9, 9, 9]);
  });

  it("starts over for a new session", () => {
    let state = advanceSessionProgress(initialSessionProgress, { sessionId: "s1", remainingAssessed: 8 });
    state = advanceSessionProgress(state, { sessionId: "s2", remainingAssessed: 4 });
    expect(state).toEqual({ sessionId: "s2", total: 4 });
  });

  it("follows the tone of the result the child actually sees", () => {
    expect(resultOutcome("correct", "choice")).toBe("correct");
    expect(resultOutcome("incorrect", "text")).toBe("wrong");
    // A matched word with pronunciation to practise is shown as partial: no celebration.
    expect(resultOutcome("partial", "audio")).toBe("wrong");
    expect(resultOutcome("technical", "audio")).toBe("neutral");
    expect(resultOutcome("neutral", "skip")).toBe("neutral");
    expect(resultOutcome("neutral", "dont_remember")).toBe("wrong");
  });

  it("never reports done tasks outside 0..total", () => {
    expect(progressDone(0, 3)).toBe(0);
    expect(progressDone(4, null)).toBe(0);
    expect(progressDone(4, 9)).toBe(0);
    expect(progressDone(4, 0)).toBe(4);
  });
});
