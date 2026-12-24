/** Client-side view of session progress: the line in the header is
 * decoration only; nothing here is sent to the server or
 * affects grading. Total = the largest remaining count seen in a session
 * (the server's task budget minus tasks assessed before the first one
 * this client saw), so a resumed session starts part-way, never past full. */
export interface SessionProgressState {
  sessionId: string | null;
  total: number;
}

export const initialSessionProgress: SessionProgressState = {
  sessionId: null,
  total: 0,
};

export type FeedbackOutcome = "correct" | "wrong" | "neutral";

/** Tone of the result the child actually sees (the feedback dock tone). */
export type ShownResultTone = "correct" | "incorrect" | "partial" | "technical" | "neutral";

/** Correct / wrong exactly as the shown result says, so a celebration never
 * contradicts the dock (e.g. a matched word with pronunciation to practise
 * is "partial", not correct). Skip and technical results are neutral;
 * "nie pamiętam" is a difficulty, so it counts as wrong. */
export function resultOutcome(tone: ShownResultTone, modality: string): FeedbackOutcome {
  if (modality === "skip") return "neutral";
  if (modality === "dont_remember") return "wrong";
  switch (tone) {
    case "correct": return "correct";
    case "incorrect":
    case "partial": return "wrong";
    default: return "neutral";
  }
}

export function advanceSessionProgress(
  state: SessionProgressState,
  event: {
    sessionId: string;
    remainingAssessed: number | null;
  },
): SessionProgressState {
  const current = state.sessionId === event.sessionId ? state : { ...initialSessionProgress, sessionId: event.sessionId };
  return event.remainingAssessed !== null && event.remainingAssessed > current.total
    ? { ...current, total: event.remainingAssessed }
    : current;
}

/** Assessed tasks already done: total minus the tasks still waiting, within 0..total. */
export function progressDone(total: number, remainingAssessed: number | null): number {
  if (total <= 0 || remainingAssessed === null) return 0;
  return Math.min(total, Math.max(0, total - remainingAssessed));
}
