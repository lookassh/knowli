// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KidDeckDto, KidProfileDto, SessionSummaryDto } from "@learning/contracts";
import { cleanup, fireEvent, renderKid, screen } from "../test/render-kid";
import { ProfileScreen } from "./ProfileScreen";
import { DeckCard, DeckScreen } from "./DeckScreen";
import { SummaryScreen } from "./SummaryScreen";
import { SessionActivityResultView } from "./SessionActivityResultView";

afterEach(cleanup);

const profile: KidProfileDto = {
  childId: "10000000-0000-4000-8000-000000000001", displayName: "Ola", avatarKey: "cat", recordingMode: "hold", rewardPoints: 9,
};
const deck: KidDeckDto = {
  deckId: "10000000-0000-4000-8000-000000000002", title: "Kolory", itemCount: 4, independentlyRecalledCount: 2,
  testDate: null, recommended: false, mockTestAvailable: false, activeSession: null,
};
const summary: SessionSummaryDto = {
  sessionId: "10000000-0000-4000-8000-000000000003", state: "completed", tasksIssued: 1, assessedTasksIssued: 1,
  endedAt: "2026-10-16T10:00:00.000Z", independentSuccesses: { recall: 0, spelling: 0 }, practiceItems: [],
};

describe("kid reward views", () => {
  it("shows today's learning in whole, correctly declined minutes and nothing below a minute or without data", () => {
    const props = { decks: [], childName: "Ola", microphone: false, micDenied: false, onToggleMicrophone: vi.fn(), onStart: vi.fn() };
    const view = renderKid(<DeckScreen {...props} todayActivitySeconds={60} />);
    for (const [seconds, text] of [
      [60, "Dziś: 1 minuta nauki"], [125, "Dziś: 2 minuty nauki"], [4 * 60 + 59, "Dziś: 4 minuty nauki"], [5 * 60, "Dziś: 5 minut nauki"],
      [12 * 60, "Dziś: 12 minut nauki"], [14 * 60, "Dziś: 14 minut nauki"], [21 * 60, "Dziś: 21 minut nauki"], [22 * 60, "Dziś: 22 minuty nauki"],
    ] as const) {
      view.rerender(<DeckScreen {...props} todayActivitySeconds={seconds} />);
      expect(screen.getByTestId("kid-daily-activity").textContent).toBe(text);
    }
    for (const seconds of [0, 59]) {
      view.rerender(<DeckScreen {...props} todayActivitySeconds={seconds} />);
      expect(screen.queryByTestId("kid-daily-activity")).toBeNull();
    }
    view.rerender(<DeckScreen {...props} />);
    expect(screen.queryByTestId("kid-daily-activity")).toBeNull();
  });

  it("shows one earned-points counter without spending or daily-goal language", () => {
    renderKid(<ProfileScreen profiles={[profile]} onSelect={vi.fn()} />);
    expect(screen.getByText("Punkty: 9")).toBeTruthy();
    expect(screen.queryByText(/Xbox|Do wykorzystania|30 min/)).toBeNull();
  });

  it("keeps mastery stars on deck cards without per-deck points", () => {
    renderKid(<DeckCard deck={deck} mediaUrl={() => ""} onStart={vi.fn()} />);
    expect(screen.getByTestId("kid-deck-stars").textContent).toContain("★★★");
    expect(screen.queryByText(/Zdobyte tutaj/)).toBeNull();
  });

  it("shows only the earned points, and nothing at all for zero points", () => {
    const evaluated = (pointsAwarded: number) => ({ status: "evaluated" as const, pointsAwarded, approvedSeconds: 125, errorCode: null });
    const view = renderKid(<SessionActivityResultView activity={evaluated(7)} />);
    expect(screen.getByTestId("kid-summary-reward").textContent).toBe("Punkty: +7");
    view.rerender(<SessionActivityResultView activity={evaluated(0)} />);
    expect(screen.queryByTestId("kid-summary-reward")).toBeNull();
  });

  it("renders the reward in the warm tone of the points on the profile, still a polite status region", () => {
    renderKid(<SummaryScreen summary={{ ...summary, activity: { status: "evaluated", pointsAwarded: 7, approvedSeconds: 125, errorCode: null } }} profiles={[profile]} onChooseDeck={vi.fn()} onSwitchProfile={vi.fn()} />);
    const reward = screen.getByTestId("kid-summary-reward");
    expect(reward.getAttribute("data-tone")).toBe("warm");
    expect(reward.getAttribute("role")).toBe("status");
    expect(reward.getAttribute("aria-live")).toBe("polite");
  });

  it.each([
    ["error", "Punktów nie udało się policzyć."],
    ["already_started", "Punkty z tej nauki są jeszcze liczone."],
  ] as const)("shows %s activity status", (status, message) => {
    const activity = status === "error"
      ? { status, pointsAwarded: 0, errorCode: "model_timeout" as const }
      : { status, pointsAwarded: 0, errorCode: null };
    renderKid(<SessionActivityResultView activity={activity} />);
    const result = screen.getByRole("status");
    expect(result.textContent).toContain(message);
    expect(result.getAttribute("aria-live")).toBe("polite");
  });

  it("keeps the place of the pending text when it settles with zero points, silently", () => {
    const view = renderKid(<SessionActivityResultView activity={{ status: "already_started", pointsAwarded: 0, errorCode: null }} />);
    view.rerender(<SessionActivityResultView activity={{ status: "evaluated", pointsAwarded: 0, errorCode: null }} />);
    expect(screen.getByTestId("kid-summary-reward").style.visibility).toBe("hidden");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps summary actions usable while reward calculation is pending", () => {
    const onChooseDeck = vi.fn();
    const onSwitchProfile = vi.fn();
    renderKid(<SummaryScreen summary={{ ...summary, activity: { status: "already_started", pointsAwarded: 0, errorCode: null } }} profiles={[profile, { ...profile, childId: "other" }]} onChooseDeck={onChooseDeck} onSwitchProfile={onSwitchProfile} />);
    fireEvent.click(screen.getByTestId("kid-choose-deck"));
    fireEvent.click(screen.getByTestId("kid-switch-profile"));
    expect(onChooseDeck).toHaveBeenCalledTimes(1);
    expect(onSwitchProfile).toHaveBeenCalledTimes(1);
  });

  it("hides reward content when activity is missing or explicitly null", () => {
    const view = renderKid(<SummaryScreen summary={summary} profiles={[profile]} onChooseDeck={vi.fn()} onSwitchProfile={vi.fn()} />);
    expect(screen.queryByTestId("kid-summary-reward")).toBeNull();
    view.rerender(<SessionActivityResultView activity={null} />);
    expect(screen.queryByTestId("kid-summary-reward")).toBeNull();
  });
});
