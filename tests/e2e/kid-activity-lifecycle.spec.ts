import { expect, test, type Page } from "@playwright/test";
import type { SessionActivityReport, SessionActivityResultDto } from "@learning/contracts";
import { installKidUiFixture } from "./helpers/kid-ui-fixture";

const childId = "10000000-0000-4000-8000-000000000001";
const deckId = "10000000-0000-4000-8000-000000000002";
const sessionId = "10000000-0000-4000-8000-000000000003";
const taskId = "10000000-0000-4000-8000-000000000004";

const summary = {
  sessionId, state: "completed" as const, tasksIssued: 1, assessedTasksIssued: 1,
  endedAt: "2026-10-16T10:01:00.000Z", independentSuccesses: { recall: 0, spelling: 0 }, practiceItems: [],
  activity: { status: "evaluated" as const, pointsAwarded: 2, errorCode: null },
};

async function openWrittenTask(page: Page, onEndSession: (report: SessionActivityReport) => void, options: { dropFirstEndResponse?: boolean; endActivityResults?: SessionActivityResultDto[]; activityResultResults?: SessionActivityResultDto[]; profiles?: Array<{ childId: string; displayName: string; avatarKey: string; recordingMode: "hold" | "toggle" }> } = {}) {
  await page.clock.install();
  await installKidUiFixture(page, {
    profiles: options.profiles ?? [{ childId, displayName: "Ola", avatarKey: "cat", recordingMode: "hold" }],
    decks: [{ deckId, title: "Zwierzęta", itemCount: 1, independentlyRecalledCount: 0, testDate: null,
      recommended: true, mockTestAvailable: false, activeSession: null }],
    session: { mode: "training", sessionId, childId, deckId,
      deckVersionId: "10000000-0000-4000-8000-000000000005", policyId: "default", microphoneEnabled: false,
      state: "active", taskBudget: 1, tasksIssued: 1, assessedTasksIssued: 1,
      startedAt: "2026-10-16T10:00:00.000Z", resumed: false },
    tasks: [
      { taskId, sessionId, ordinal: 0, exerciseType: "recall" as const,
        direction: "source_to_target" as const, state: "issued" as const,
        prompt: { kind: "recall" as const, prompt: "kot" }, remainingAssessed: 1 },
      null,
    ],
    attempts: [{
      attemptId: "10000000-0000-4000-8000-000000000006", taskId, state: "completed" as const,
      modality: "text" as const, feedback: { kind: "great" as const }, taskState: "completed" as const,
      stepId: `${taskId}:s1`, receivedAt: "2026-10-16T10:00:30.000Z", completedAt: "2026-10-16T10:00:30.000Z",
    }],
    summary,
    onEndSession,
    ...options,
  });
  await page.goto("/");
  await page.getByTestId("kid-profile").first().click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-input")).toBeVisible();
}

test("editing and ending the session freezes one local report with points for the child", async ({ page }) => {
  const reports: SessionActivityReport[] = [];
  await openWrittenTask(page, (report) => { reports.push(report); });
  const input = page.getByTestId("kid-input");
  await input.fill("c");
  await input.fill("ca");
  await input.fill("cat");
  await page.getByTestId("kid-submit").click();
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-summary")).toBeVisible();
  await expect(page.getByTestId("kid-summary-reward")).toContainText("Zdobyto 2 pkt");

  expect(reports).toHaveLength(1);
  const report = reports[0]!;
  expect(report.version).toBe(1);
  expect(report.tasks).toHaveLength(1);
  expect(report.tasks[0]!.taskId).toBe(taskId);
  expect(report.tasks[0]!.editCount).toBeGreaterThanOrEqual(3);
  expect(report.tasks[0]!.submittedAttempts).toHaveLength(1);
  // Ruch sieciowy pomiaru nie istnieje: raport poszedł wyłącznie z żądaniem końca.
});

test("background blur becomes an explicit pause in the frozen report", async ({ page }) => {
  const reports: SessionActivityReport[] = [];
  await openWrittenTask(page, (report) => { reports.push(report); });
  await page.evaluate(() => {
    Object.defineProperty(document, "hasFocus", { configurable: true, value: () => false });
    window.dispatchEvent(new Event("blur"));
  });
  const input = page.getByTestId("kid-input");
  await input.fill("cat");
  await page.getByTestId("kid-submit").click();
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-summary")).toBeVisible();
  const pauses = reports[0]!.tasks[0]!.pauses;
  expect(pauses.some((pause) => pause.kind === "blur" || pause.kind === "technical_wait")).toBe(true);
});

test("reload resumes the active report draft before ending the same session", async ({ page }) => {
  const reports: SessionActivityReport[] = [];
  await openWrittenTask(page, (report) => { reports.push(report); });
  await page.getByTestId("kid-input").fill("ca");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.reload();
  await page.getByTestId("kid-profile").first().click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-input")).toBeVisible();
  await page.getByTestId("kid-input").fill("cat");
  await page.getByTestId("kid-submit").click();
  await expect(page.getByTestId("kid-feedback")).toBeVisible();
  await expect(page.getByTestId("kid-next")).toBeEnabled();
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-summary")).toBeVisible();
  expect(reports).toHaveLength(1);
  expect(reports[0]!.tasks[0]!.editCount).toBeGreaterThanOrEqual(2);
  expect(reports[0]!.tasks[0]!.pauses.some((pause) => pause.kind === "unobserved")).toBe(true);
});

test("lost end ACK retries the exact browser draft, keeps it on already_started, and removes it on final result", async ({ page }) => {
  const reports: SessionActivityReport[] = [];
  await openWrittenTask(page, (report) => { reports.push(report); }, {
    dropFirstEndResponse: true,
    endActivityResults: [
      { status: "already_started", pointsAwarded: 0, errorCode: null },
      { status: "evaluated", pointsAwarded: 2, errorCode: null },
    ],
    activityResultResults: [{ status: "evaluated", pointsAwarded: 2, errorCode: null }],
  });
  await page.getByTestId("kid-input").fill("cat");
  await page.getByTestId("kid-submit").click();
  await page.getByTestId("kid-next").click();
  await expect.poll(() => reports.length).toBe(1);

  await page.reload();
  await page.getByTestId("kid-profile").first().click();
  await expect(page.getByTestId("kid-deck")).toBeVisible();
  await expect.poll(() => reports.length).toBe(2);
  expect(reports[1]).toEqual(reports[0]);
  const draftKey = `umiem.activity-draft.${sessionId}`;
  expect(await page.evaluate((key) => localStorage.getItem(key) !== null, draftKey)).toBe(true);

  await page.reload();
  await page.getByTestId("kid-profile").first().click();
  await expect(page.getByTestId("kid-deck")).toBeVisible();
  await page.clock.fastForward(1_100);
  expect(reports).toHaveLength(2);
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), draftKey)).toBeNull();
});

test("accepted pending reward keeps the summary usable and reaches one terminal result through GET status", async ({ page }) => {
  const reports: SessionActivityReport[] = [];
  const reads: string[] = [];
  await openWrittenTask(page, (report) => { reports.push(report); }, {
    endActivityResults: [{ status: "already_started", pointsAwarded: 0, errorCode: null }],
  });
  const statuses: SessionActivityResultDto[] = [
    { status: "already_started", pointsAwarded: 0, errorCode: null },
    { status: "evaluated", pointsAwarded: 5, errorCode: null },
  ];
  await page.route(`**/api/v1/kid/sessions/${sessionId}/activity-result`, async (route) => {
    reads.push(route.request().method());
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(statuses.shift() ?? { status: "evaluated", pointsAwarded: 5, errorCode: null }) });
  });

  await page.getByTestId("kid-input").fill("cat");
  await page.getByTestId("kid-submit").click();
  await expect(page.getByTestId("kid-feedback")).toBeVisible();
  await expect(page.getByTestId("kid-next")).toBeEnabled();
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-summary")).toBeVisible();
  await expect(page.getByTestId("kid-summary-reward")).toContainText("Punkty z tej nauki są jeszcze liczone.");
  await expect(page.getByTestId("kid-choose-deck")).toBeEnabled();

  await page.clock.fastForward(2_100);
  await expect(page.getByTestId("kid-summary-reward")).toContainText("Zdobyto 5 pkt");
  expect(reads).toEqual(["GET", "GET"]);
  expect(reports).toHaveLength(1);
});

for (const pointsAwarded of [0, 5]) {
  test(`buttons stay in place when the pending reward settles with ${pointsAwarded} points`, async ({ page }) => {
    await openWrittenTask(page, () => undefined, {
      profiles: [
        { childId, displayName: "Ola", avatarKey: "cat", recordingMode: "hold" },
        { childId: "10000000-0000-4000-8000-000000000009", displayName: "Maja", avatarKey: "fox", recordingMode: "hold" },
      ],
      endActivityResults: [{ status: "already_started", pointsAwarded: 0, errorCode: null }],
    });
    let reads = 0;
    let settled = false;
    await page.route(`**/api/v1/kid/sessions/${sessionId}/activity-result`, async (route) => {
      reads += 1;
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(settled
        ? { status: "evaluated", pointsAwarded, errorCode: null } : { status: "already_started", pointsAwarded: 0, errorCode: null }) });
    });
    await page.getByTestId("kid-input").fill("cat");
    await page.getByTestId("kid-submit").click();
    await page.getByTestId("kid-next").click();
    const reward = page.getByTestId("kid-summary-reward");
    await expect(reward).toContainText("Punkty z tej nauki są jeszcze liczone.");
    const tops = () => page.evaluate(() => ["kid-choose-deck", "kid-switch-profile"].map((id) =>
      document.querySelector(`[data-testid='${id}']`)!.getBoundingClientRect().top));
    const viewports = [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 320, height: 640 }];
    const before: number[][] = [];
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await page.clock.runFor(500);
      before.push(await tops());
    }
    settled = true;
    const readsBefore = reads;
    await page.clock.fastForward(1_100);
    await expect.poll(() => reads).toBeGreaterThan(readsBefore);
    if (pointsAwarded === 0) await expect(reward).toBeHidden();
    else await expect(reward).toContainText("Zdobyto 5 pkt");
    for (const viewport of viewports.toReversed()) {
      await page.setViewportSize(viewport);
      await page.clock.runFor(500);
      expect(await tops(), `${viewport.width}x${viewport.height}`).toEqual(before[viewports.indexOf(viewport)]);
    }
  });
}

test("pending result keeps summary responsive and cannot leak after switching children", async ({ page }) => {
  const reports: SessionActivityReport[] = [];
  const secondChildId = "10000000-0000-4000-8000-000000000009";
  await openWrittenTask(page, (report) => { reports.push(report); }, {
    profiles: [
      { childId, displayName: "Ola", avatarKey: "cat", recordingMode: "hold" },
      { childId: secondChildId, displayName: "Maja", avatarKey: "fox", recordingMode: "hold" },
    ],
    endActivityResults: [{ status: "already_started", pointsAwarded: 0, errorCode: null }],
    activityResultResults: [{ status: "evaluated", pointsAwarded: 99, errorCode: null }],
  });

  let releaseOldResult!: () => void;
  const oldResultGate = new Promise<void>((resolve) => { releaseOldResult = resolve; });
  let pendingReads = 0;
  await page.route(`**/api/v1/kid/sessions/${sessionId}/activity-result`, async (route) => {
    pendingReads += 1;
    await oldResultGate;
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ status: "evaluated", pointsAwarded: 99, errorCode: null }) });
  });

  await page.setViewportSize({ width: 360, height: 360 });
  await page.getByTestId("kid-input").fill("cat");
  await page.getByTestId("kid-submit").click();
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-summary")).toBeVisible();
  await expect(page.getByTestId("kid-summary-reward")).toContainText("Punkty z tej nauki są jeszcze liczone.");
  await page.clock.fastForward(1_100);
  await expect.poll(() => pendingReads).toBe(1);
  await expect(page.getByTestId("kid-summary")).toBeVisible();

  await page.setViewportSize({ width: 360, height: 760 });
  await page.getByTestId("kid-switch-profile").click();
  await page.getByTestId("kid-profile").nth(1).click();
  await expect(page.getByTestId("kid-deck-screen")).toBeVisible();
  await expect(page.getByTestId("kid-deck-screen")).toContainText("Cześć, Maja!");
  const staleResponse = page.waitForResponse(response => new URL(response.url()).pathname === `/api/v1/kid/sessions/${sessionId}/activity-result`);
  releaseOldResult();
  await (await staleResponse).finished();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(page.getByTestId("kid-deck-screen")).toContainText("Cześć, Maja!");
  await expect(page.getByTestId("kid-summary-reward")).toHaveCount(0);
  expect(reports).toHaveLength(1);
});
