import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { messages } from "@learning/contracts";
import { LearnScreen } from "../../../../packages/kid-ui/src/screens/LearnScreen";
import type { LearningScreen, LearningSessionController } from "../../../../packages/kid-ui/src/session/session-controller";
import { KidThemeProvider } from "../../../../packages/kid-ui/src/theme/KidThemeProvider";

const screen: LearningScreen = {
  kind: "learning",
  session: {
    mode: "training", sessionId: "10000000-0000-4000-8000-000000000001",
    childId: "10000000-0000-4000-8000-000000000002",
    deckId: "10000000-0000-4000-8000-000000000003",
    deckVersionId: "10000000-0000-4000-8000-000000000004",
    policyId: "default", microphoneEnabled: true, state: "active",
    taskBudget: 10, tasksIssued: 0, assessedTasksIssued: 0,
    startedAt: "2026-10-11T10:00:00.000Z", resumed: false,
  },
  task: null, feedback: null, reveal: null, offline: false, busy: false,
  micDenied: false, microphoneReady: false, recordingPhase: "idle", inputLevel: null,
  recordingNotice: null, recordingMode: "hold", recording: false, processing: false, error: null,
};

function render(overrides: Partial<LearningScreen> = {}) {
  // Rendering does not execute handlers; only the remaining counter and the recordings are read.
  const controller = { remainingFor: () => null, hasGuidance: () => false } as unknown as LearningSessionController;
  return renderToStaticMarkup(createElement(KidThemeProvider, null,
    createElement(LearnScreen, { screen: { ...screen, ...overrides }, controller }),
  ));
}

describe("status mikrofonu w nagłówku sesji", () => {
  it("odmowa pokazuje nazwany wskaźnik i zwijane wyjaśnienie zamiast stałego banera", () => {
    const html = render({ micDenied: true });
    const header = html.match(/<header[\s\S]*?<\/header>/)?.[0] ?? "";
    expect(header).toContain('aria-label="Mikrofon niedostępny"');
    expect(header).toContain('data-microphone-state="unavailable"');
    expect(header).toContain("<details");
    expect(header).not.toMatch(/<details[^>]* open/);
    expect(html).not.toContain(messages.kid.micDenied);
  });

  it("nie obiecuje gotowości przed uzyskaniem dostępu", () => {
    expect(render()).toContain('aria-label="Mikrofon wymaga włączenia"');
    expect(render()).not.toContain('data-microphone-state="ready"');
  });

  it("gotowy mikrofon ma nazwę i stan dostępności", () => {
    const html = render({ microphoneReady: true });
    expect(html).toContain('aria-label="Mikrofon gotowy"');
    expect(html).toContain('data-microphone-state="ready"');
  });

  it("wyłączone nagrywanie nie jest przedstawione jako awaria", () => {
    // A denial remembered on the device stays in micDenied also when the session records nothing.
    const html = render({ session: { ...screen.session, microphoneEnabled: false }, micDenied: true });
    expect(html).toContain('aria-label="Nagrywanie wyłączone"');
    expect(html).toContain('data-microphone-state="off"');
    expect(html).not.toContain('data-microphone-state="unavailable"');
  });

  // Zadanie mówione mogło być wydane, zanim dziecko wyłączyło mikrofon: zostaje droga dalej, bez słowa o awarii.
  it.each([
    ["speech", { kind: "speech", text: "cat", audioAssetId: null, imageAssetId: null, visualType: "none" }],
    ["speech", { kind: "picture_speech", visual: { kind: "number", count: 2 }, audioAssetId: null }],
    ["recall", { kind: "picture_recall", visual: { kind: "number", count: 2 } }],
    ["recall", { kind: "recall", prompt: "kot" }],
  ] as const)("wyłączone nagrywanie nie zamyka dziecka w zadaniu mówionym: %s %o", (exerciseType, prompt) => {
    for (const canRead of [true, false]) {
      const html = render({ session: { ...screen.session, canRead, microphoneEnabled: false }, task: {
        taskId: "10000000-0000-4000-8000-000000000005", sessionId: screen.session.sessionId, ordinal: 0, exerciseType, direction: null,
        state: "issued", remainingAssessed: 1, prompt,
      } as LearningScreen["task"] });
      expect(html).toContain(prompt.kind === "recall" ? 'data-testid="kid-input"' : 'data-testid="kid-technical-next"');
      expect(html).not.toContain('data-testid="kid-record"');
      expect(html).not.toContain(messages.kid.micDenied);
    }
  });

  it("pisemna kartkówka nie przedstawia zapamiętanej odmowy jako problemu", () => {
    const html = render({ session: { ...screen.session, mode: "mock_test", microphoneEnabled: false }, micDenied: true });
    expect(html).toContain('aria-label="Nagrywanie wyłączone"');
    expect(html).not.toContain('data-microphone-state="unavailable"');
  });

  it("awaria urządzenia nie jest przedstawiona jako oczekiwanie na zgodę", () => {
    const html = render({ recordingNotice: messages.kid.recordingUnavailable });
    expect(html).toContain('data-microphone-state="unavailable"');
  });
});
