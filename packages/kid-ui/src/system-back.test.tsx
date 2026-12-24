// @vitest-environment jsdom
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KidDeckDto, KidProfileDto, SessionDto, SessionSummaryDto, TaskDto } from "@learning/contracts";
import { KidApiError } from "./api/client";
import type { KidApi } from "./api/KidApi";
import { KidApp } from "./KidApp";
import type { PlatformMedia } from "./media/platform";
import { createMemoryPreferences } from "./storage";
import type { SystemBack } from "./system-back";
import { act, cleanup, fireEvent, renderKid, screen, waitFor } from "./test/render-kid";

/** What the system "Back" does on every screen of the child's app, seen by the host's adapter. */

const childId = "10000000-0000-4000-8000-000000000001";
const deckId = "10000000-0000-4000-8000-000000000002";
const sessionId = "10000000-0000-4000-8000-000000000003";
const ola: KidProfileDto = { childId, displayName: "Ola", avatarKey: "cat", recordingMode: "hold", canRead: true };
const maja: KidProfileDto = { ...ola, childId: "10000000-0000-4000-8000-000000000011", displayName: "Maja" };
const deck: KidDeckDto = { deckId, title: "Dni tygodnia", itemCount: 7, independentlyRecalledCount: 0, testDate: null,
  recommended: true, mockTestAvailable: true, activeSession: null };
const session: SessionDto = { mode: "training", sessionId, childId, deckId, deckVersionId: "10000000-0000-4000-8000-000000000005",
  policyId: "default", microphoneEnabled: false, canRead: true, state: "active", taskBudget: 1, tasksIssued: 0,
  assessedTasksIssued: 0, startedAt: "2026-10-11T10:00:00.000Z", resumed: false };
const task: TaskDto = { taskId: "10000000-0000-4000-8000-000000000004", sessionId, ordinal: 0, exerciseType: "recall",
  direction: "source_to_target", state: "issued", prompt: { kind: "recall", prompt: "kot" }, remainingAssessed: 1 };
const summary: SessionSummaryDto = { sessionId, state: "ended", tasksIssued: 1, assessedTasksIssued: 1,
  independentSuccesses: { recall: 0, spelling: 0 }, practiceItems: [], endedAt: "2026-10-11T10:01:00.000Z" };

const media: PlatformMedia = {
  prepareMicrophone: async () => undefined,
  createRecorder: () => { throw new Error("no recording in these tests"); },
  player: { play: async () => undefined, stop: () => undefined },
  playBeep: async () => undefined,
  getMicrophonePermission: async () => "prompt",
};

afterEach(cleanup);

function renderApp(overrides: Partial<KidApi> = {}) {
  const api = {
    listProfiles: vi.fn(async () => [ola]),
    readUiAudio: async () => ({ ready: false, assets: {} }),
    listDecks: async () => [deck],
    startSession: vi.fn(async () => session),
    nextTask: async () => task,
    endSession: vi.fn(async () => summary),
    recordObservation: async () => undefined,
    readMockTestSummary: async () => ({ sessionId, deckId, state: "ended", complete: false, taskBudget: 1, answeredCount: 0, solutions: [] }),
    mediaUrl: (id: string) => id,
    ...overrides,
  } as unknown as KidApi;
  let current: SystemBack | undefined;
  const navigation = { setBack: vi.fn((back: SystemBack) => { current = back; }) };
  // Leaving screens need no animation frames here.
  window.matchMedia = ((query: string) => ({ matches: query.includes("prefers-reduced-motion"), media: query,
    addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as unknown as typeof window.matchMedia;
  renderKid(<StrictMode><KidApp api={api} media={media} storage={createMemoryPreferences()} navigation={navigation} /></StrictMode>);
  return {
    api,
    back: () => current,
    pressBack: () => act(() => { if (typeof current !== "function") throw new Error(`Back has no action: ${String(current)}`); current(); }),
  };
}

async function tap(testId: string) {
  fireEvent.click(await screen.findByTestId(testId));
}

async function openDecks(overrides?: Partial<KidApi>) {
  const app = renderApp(overrides);
  await tap("kid-profile");
  await screen.findByTestId("kid-deck-screen");
  return app;
}

async function openLearning(overrides?: Partial<KidApi>) {
  const app = await openDecks(overrides);
  await tap("kid-deck");
  await screen.findByTestId("kid-input");
  return app;
}

describe("system Back in the child's app", () => {
  it("is left to the platform on the profile screen", async () => {
    const app = renderApp();
    expect(app.back()).toBe("hold");
    await screen.findByTestId("kid-profile");
    expect(app.back()).toBeNull();
  });

  it("is left to the platform when the profiles did not load, so the child is not trapped", async () => {
    const app = renderApp({ listProfiles: async () => { throw new TypeError("Failed to fetch"); } });
    await screen.findByTestId("kid-init-error");
    expect(app.back()).toBeNull();
  });

  it("is left to the platform on the deck list with one profile", async () => {
    const app = await openDecks();
    expect(app.back()).toBeNull();
  });

  it("changes the profile from the deck list with more profiles", async () => {
    const app = renderApp({ listProfiles: async () => [ola, maja] });
    fireEvent.click((await screen.findAllByTestId("kid-profile"))[0]!);
    await screen.findByTestId("kid-deck-screen");
    app.pressBack();
    expect(await screen.findAllByTestId("kid-profile")).toHaveLength(2);
    expect(app.back()).toBeNull();
  });

  it("closes the deck list's question without ending or starting anything", async () => {
    const app = await openDecks({ listDecks: async () => [{ ...deck, activeSession: { sessionId, mode: "training" } }] });
    await tap("kid-end-active-session");
    await screen.findByTestId("kid-end-confirm");
    app.pressBack();
    await waitFor(() => expect(screen.queryByTestId("kid-end-confirm")).toBeNull());
    expect(app.back()).toBeNull();
    expect(app.api.endSession).not.toHaveBeenCalled();
    expect(app.api.startSession).not.toHaveBeenCalled();
  });

  it("opens and closes the end question in learning", async () => {
    const app = await openLearning();
    fireEvent.change(screen.getByTestId("kid-input"), { target: { value: "ca" } });
    app.pressBack();
    expect(screen.getByTestId("kid-end-confirm")).toBeTruthy();
    app.pressBack();
    await waitFor(() => expect(screen.queryByTestId("kid-end-confirm")).toBeNull());
    expect((screen.getByTestId("kid-input") as HTMLInputElement).value).toBe("ca");
    expect(app.api.endSession).not.toHaveBeenCalled();
  });

  it("asks also while an answer is being checked, but waits while a task is loading", async () => {
    let load: (next: TaskDto) => void = () => undefined;
    const app = await openDecks({
      nextTask: () => new Promise<TaskDto>((resolve) => { load = resolve; }),
      submitAnswer: () => new Promise(() => undefined),
    });
    await tap("kid-deck");
    await screen.findByTestId("kid-loading-step");
    expect(app.back()).toBe("hold");
    act(() => load(task));
    fireEvent.change(await screen.findByTestId("kid-input"), { target: { value: "cat" } });
    fireEvent.click(screen.getByTestId("kid-submit"));
    app.pressBack();
    expect(screen.getByTestId("kid-end-confirm")).toBeTruthy();
  });

  it("does nothing while a session is starting", async () => {
    const app = await openDecks({ startSession: () => new Promise(() => undefined) });
    await tap("kid-deck");
    expect(app.back()).toBe("hold");
  });

  it("cancels the mock test from its start screen once and shows a failed cancel", async () => {
    let fail: (error: Error) => void = () => undefined;
    const app = await openDecks({
      startSession: async () => ({ ...session, mode: "mock_test" }),
      endSession: vi.fn()
        .mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }))
        .mockResolvedValue(summary),
    });
    await tap("kid-mock-start");
    await screen.findByTestId("kid-mock-confirm");
    app.pressBack();
    expect(app.back()).toBe("hold");
    fireEvent.click(screen.getByRole("button", { name: "Wróć" }));
    expect(app.api.endSession).toHaveBeenCalledTimes(1);
    await act(async () => fail(new TypeError("Failed to fetch")));
    expect(screen.getByRole("alert")).toBeTruthy();
    app.pressBack();
    await screen.findByTestId("kid-deck-screen");
    expect(app.api.endSession).toHaveBeenCalledTimes(2);
  });

  it("goes from both summaries to the deck list", async () => {
    const app = await openLearning();
    app.pressBack();
    await tap("kid-end-confirm-end");
    await screen.findByTestId("kid-summary");
    app.pressBack();
    await screen.findByTestId("kid-deck-screen");

    vi.mocked(app.api.startSession).mockResolvedValue({ ...session, mode: "mock_test" });
    await tap("kid-mock-start");
    await tap("kid-mock-confirm");
    await screen.findByTestId("kid-input");
    app.pressBack();
    await tap("kid-end-confirm-end");
    await screen.findByTestId("kid-mock-summary");
    app.pressBack();
    expect(await screen.findByTestId("kid-deck-screen")).toBeTruthy();
  });

  it("goes from the conflict to the deck list without ending a session, and waits while an action runs", async () => {
    const app = await openDecks({
      listDecks: async () => [{ ...deck, activeSession: { sessionId, mode: "training" } }, { ...deck, deckId: "10000000-0000-4000-8000-000000000012", title: "Pory roku" }],
      startSession: vi.fn().mockRejectedValue(new KidApiError("conflict", false)),
      endSession: vi.fn(() => new Promise(() => undefined)) as unknown as KidApi["endSession"],
    });
    await tap("kid-deck");
    await screen.findByTestId("kid-conflict-info");
    app.pressBack();
    await screen.findByTestId("kid-deck-screen");
    expect(app.api.endSession).not.toHaveBeenCalled();

    await tap("kid-deck");
    await tap("kid-conflict-close");
    expect(app.back()).toBe("hold");
  });

  it.each([
    { name: "no network", error: new TypeError("Failed to fetch"), focused: "kid-retry" },
    { name: "refused by the server", error: new KidApiError("conflict", false), focused: "kid-back-decks" },
  ])("puts the focus on the way out of an error outside a task: $name", async ({ error, focused }) => {
    await openDecks({ startSession: vi.fn().mockRejectedValue(error) });
    await tap("kid-deck");
    await screen.findByTestId("kid-init-error");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId(focused)));
  });

  it("keeps the focus on the retry button when the retry fails too", async () => {
    renderApp({ listProfiles: async () => { throw new TypeError("Failed to fetch"); } });
    await tap("kid-retry");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("kid-retry")));
  });

  it("goes from a failed start to the deck list", async () => {
    const app = await openDecks({ startSession: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) });
    await tap("kid-deck");
    await screen.findByTestId("kid-init-error");
    app.pressBack();
    expect(await screen.findByTestId("kid-deck-screen")).toBeTruthy();
  });

  it.each([
    ["internal", new KidApiError("internal", false)],
    ["conflict", new KidApiError("conflict", false)],
    ["no voice recordings", new KidApiError("validation", false, "picture_guidance_unavailable")],
  ])("tells a child who can only go back to go back, not to retry (%s)", async (_name, error) => {
    await openDecks({ startSession: vi.fn().mockRejectedValue(error) });
    await tap("kid-deck");
    expect((await screen.findByTestId("kid-init-error")).textContent).toBe("Coś nie zadziałało. Wróć i spróbuj jeszcze raz.");
    expect(screen.queryByTestId("kid-retry")).toBeNull();
    // ✕ oznacza gdzie indziej „Zakończ”, a tu się wraca.
    expect(screen.getByRole("button", { name: "Wróć do zestawów" }).querySelector("svg")?.getAttribute("data-icon")).toBe("chevron-left");
  });

  it("keeps the retry message where a retry button stands, also without voice recordings", async () => {
    await openDecks({ listProfiles: async () => [{ ...ola, canRead: false }],
      startSession: vi.fn().mockRejectedValue(new KidApiError("validation", false, "picture_guidance_unavailable")) });
    await tap("kid-deck");
    expect((await screen.findByTestId("kid-init-error")).textContent).toBe("Coś nie zadziałało. Spróbuj ponownie.");
    expect(screen.getByTestId("kid-retry")).toBeTruthy();
  });

  it("leaves the app from a failed deck list with one profile, also after a failed start, instead of looping", async () => {
    const offline = async () => { throw new TypeError("Failed to fetch"); };
    const listDecks = vi.fn(async () => [deck]);
    const app = await openDecks({ listDecks, startSession: offline });
    await tap("kid-deck");
    await screen.findByTestId("kid-init-error");
    listDecks.mockImplementation(offline);
    app.pressBack();
    await waitFor(() => expect(app.back()).toBeNull());
    expect(screen.getByTestId("kid-init-error")).toBeTruthy();
    expect(screen.getByTestId("kid-retry")).toBeTruthy();
    expect(screen.queryByTestId("kid-back-decks")).toBeNull();
    expect(screen.queryByTestId("kid-switch-profile")).toBeNull();
  });

  it.each(["Back", "the button"])("goes with %s from a failed deck list to the profiles, never to the previous child", async (way) => {
    let online = true;
    const listDecks = vi.fn(async (_childId: string) => { if (!online) throw new TypeError("Failed to fetch"); return [deck]; });
    const app = renderApp({ listProfiles: async () => [ola, maja], listDecks });
    fireEvent.click((await screen.findAllByTestId("kid-profile"))[0]!);
    await tap("kid-switch-profile");
    online = false;
    fireEvent.click((await screen.findAllByTestId("kid-profile"))[1]!);
    await screen.findByTestId("kid-init-error");
    fireEvent.click(screen.getByTestId("kid-retry"));
    await screen.findByTestId("kid-init-error");
    online = true;
    if (way === "Back") app.pressBack();
    else fireEvent.click(screen.getByRole("button", { name: "Zmień profil" }));
    expect(await screen.findAllByTestId("kid-profile")).toHaveLength(2);
    expect(listDecks.mock.calls.map(([child]) => child)).toEqual([ola.childId, maja.childId, maja.childId]);
  });

  it("offers after an offline start the same way back as a button, and the network alone takes it without starting anything", async () => {
    const app = await openDecks({ startSession: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) });
    await tap("kid-deck");
    await screen.findByTestId("kid-init-error");
    fireEvent.click(screen.getByRole("button", { name: "Wróć do zestawów" }));
    await screen.findByTestId("kid-deck-screen");
    await tap("kid-deck");
    await screen.findByTestId("kid-init-error");
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await screen.findByTestId("kid-deck-screen");
    expect(app.api.startSession).toHaveBeenCalledTimes(2);
  });
});
