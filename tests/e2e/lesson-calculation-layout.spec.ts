import { expect, test, type Page } from "@playwright/test";
import type { AttemptDto, TaskDto } from "@learning/contracts";
import { installKidUiFixture, type KidUiFixture } from "./helpers/kid-ui-fixture";
import { expectDockSettled, expectFrameFillsViewport, expectSolutionInView } from "./helpers/kid-frame";

/**
 * Geometria zadania rachunkowego (`lesson_calculation`) na wspólnym widoku
 * odpowiedzi pisemnej: długie polskie polecenie, pole wyniku i „Sprawdź”
 * mieszczą się w ramce lub są osiągalne przez scroll, bez poziomego
 * przepełnienia, z celami dotykowymi ≥48 px i główną akcją ≥54 px.
 */

const childId = "10000000-0000-4000-8000-000000000501";
const deckId = "10000000-0000-4000-8000-000000000502";
const sessionId = "10000000-0000-4000-8000-000000000503";
const taskId = "10000000-0000-4000-8000-000000000505";
const LONG_PROMPT = "Na mapie w skali 1:25 000 odcinek między szkołą a rzeką ma 12,5 cm. Oblicz odległość w terenie w m.";

const VIEWPORTS = [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 768, height: 1024 }, { width: 1280, height: 800 }];
const HINT = "Pomnóż odległość na mapie przez drugą liczbę skali. Jeśli trzeba, zamień jednostkę.";
const WORKING = "12,5\u00a0cm\u00a0×\u00a025\u00a0000 =\u00a0312\u00a0500\u00a0cm =\u00a03125\u00a0m";

const attempt = (n: number, overrides: Partial<AttemptDto>): AttemptDto => ({
  attemptId: `10000000-0000-4000-8000-00000000051${n}`, taskId, state: "completed", modality: "text", feedback: { kind: "great" }, taskState: "answered",
  stepId: `s${n}`, receivedAt: "2026-10-28T10:00:01.000Z", completedAt: "2026-10-28T10:00:01.000Z", ...overrides,
});
const firstError = attempt(1, { taskState: "issued", feedback: { kind: "lesson_hint", hintPl: HINT } });

/** Element osiągalny w całości, bez wyjścia poza ekran; pola i przyciski ≥48 px, główna akcja ≥54 px. */
async function expectReachable(page: Page, viewport: { width: number; height: number }, testIds: readonly string[]): Promise<void> {
  for (const testId of testIds) {
    const element = page.getByTestId(testId);
    await element.scrollIntoViewIfNeeded();
    const bounds = (await element.boundingBox())!;
    const label = `${testId} at ${viewport.width}x${viewport.height}`;
    expect(bounds.x, label).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width, label).toBeLessThanOrEqual(viewport.width + 1);
    expect(bounds.y, label).toBeGreaterThanOrEqual(-1);
    expect(bounds.y + bounds.height, label).toBeLessThanOrEqual(viewport.height + 1);
    if (!TEXT_ONLY.has(testId)) expect(bounds.height, label).toBeGreaterThanOrEqual(PRIMARY.has(testId) ? 54 : 48);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
}
const TEXT_ONLY = new Set(["kid-lesson-source", "kid-correction-hint", "kid-lesson-feedback-hint", "kid-lesson-correct", "kid-feedback-correct-answer"]);
const PRIMARY = new Set(["kid-lesson-check", "kid-next"]);

function calculationFixture(attempts: AttemptDto[] = []): KidUiFixture {
  const task: TaskDto = {
    taskId, sessionId, ordinal: 0, exerciseType: "lesson_calculation", direction: null, state: "issued", remainingAssessed: 1,
    prompt: { kind: "lesson_calculation", instructionPl: "Oblicz i wpisz wynik z jednostką.", prompt: LONG_PROMPT },
  };
  return {
    profiles: [{ childId, displayName: "Ola", avatarKey: "owl", recordingMode: "hold" }],
    decks: [{ deckId, title: "Posługuję się mapą", itemCount: 8, independentlyRecalledCount: 0, testDate: null,
      recommended: true, mockTestAvailable: false, activeSession: null, kind: "lesson", subjectTitle: "Geografia" }],
    session: { mode: "training", sessionId, childId, deckId, deckVersionId: "10000000-0000-4000-8000-000000000504",
      policyId: "lesson-default", microphoneEnabled: false, state: "active", taskBudget: 1, tasksIssued: 1,
      assessedTasksIssued: 1, startedAt: "2026-10-28T10:00:00.000Z", resumed: false },
    tasks: [task], attempts,
  };
}

async function openCalculation(page: Page, attempts: AttemptDto[] = []): Promise<void> {
  await installKidUiFixture(page, calculationFixture(attempts));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-lesson-source")).toHaveText(LONG_PROMPT);
}

test("calculation keeps the Polish prompt, result field and actions inside the frame across form factors", async ({ page }, testInfo) => {
  await openCalculation(page);
  await expect(page.getByTestId("kid-instruction")).toContainText("Oblicz i wpisz wynik");
  await expect(page.getByTestId("kid-lesson-source")).toHaveAttribute("lang", "pl-PL");
  await expect(page.getByTestId("kid-lesson-input")).toHaveAttribute("type", "text");
  await expect(page.getByTestId("kid-lesson-listen")).toHaveCount(0);

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expectFrameFillsViewport(page, viewport);
    const frame = (await page.getByTestId("kid-session-frame").boundingBox())!;
    const material = (await page.getByTestId("kid-material").boundingBox())!;
    expect(material.x, `material left at ${viewport.width}x${viewport.height}`).toBeGreaterThanOrEqual(frame.x - 1);
    expect(material.x + material.width).toBeLessThanOrEqual(frame.x + frame.width + 1);

    await expectReachable(page, viewport, ["kid-lesson-source", "kid-lesson-input", "kid-lesson-check", "kid-not-remember"]);

    // Polecenie nie jest przycięte: cały tekst mieści się w swoim elemencie.
    expect(await page.getByTestId("kid-lesson-source").evaluate((element) =>
      element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
    await page.screenshot({ path: testInfo.outputPath(`calculation-${viewport.width}x${viewport.height}.png`) });
  }
});

test("calculation input accepts Polish decimals and units verbatim and enables the check action", async ({ page }) => {
  await openCalculation(page);
  const input = page.getByTestId("kid-lesson-input");
  await expect(page.getByTestId("kid-lesson-check")).toBeDisabled();
  await input.fill("3 125 m");
  await expect(input).toHaveValue("3 125 m");
  await input.fill("3,125 km");
  await expect(input).toHaveValue("3,125 km");
  await expect(page.getByTestId("kid-lesson-check")).toBeEnabled();
});

test("a wrong result waits for one correction next to the method hint and never shows the solution early", async ({ page }, testInfo) => {
  await openCalculation(page, [firstError, attempt(2, {})]);
  await page.getByTestId("kid-lesson-input").fill("312,5 m");
  await page.getByTestId("kid-lesson-check").click();
  await expect(page.getByTestId("kid-lesson-feedback-hint")).toHaveText(HINT);
  await expect(page.getByTestId("kid-next")).toHaveText("Popraw odpowiedź");
  await expect(page.getByTestId("kid-technical-next")).toHaveText("Pokaż odpowiedź");
  await expect(page.getByTestId("kid-lesson-correct")).toHaveCount(0);
  await expectDockSettled(page);
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expectReachable(page, viewport, ["kid-lesson-feedback-hint", "kid-next", "kid-technical-next"]);
    await page.screenshot({ path: testInfo.outputPath(`calculation-first-error-${viewport.width}x${viewport.height}.png`) });
  }

  // Podwójne dotknięcie tego przycisku sprawdza kid-motion.spec.ts: tu osłona jest wyłączona razem z ruchem.
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue("312,5 m");
  await expect(page.getByTestId("kid-correction-hint")).toHaveText(`Wskazówka: ${HINT}`);
  await expect(page.getByTestId("kid-lesson-check")).toBeDisabled();
  await expect(page.getByTestId("kid-not-remember")).toHaveText("Pokaż odpowiedź");
  await page.getByTestId("kid-lesson-input").fill("3125 m");
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expectReachable(page, viewport, ["kid-correction-hint", "kid-lesson-input", "kid-lesson-check", "kid-not-remember"]);
    await page.screenshot({ path: testInfo.outputPath(`calculation-correcting-${viewport.width}x${viewport.height}.png`) });
  }
  await page.getByTestId("kid-lesson-check").click();
  await expect(page.locator("#kid-feedback-title")).toHaveText("Świetnie!");
  await expect(page.getByTestId("kid-next")).toHaveText("Dalej");
  await expectDockSettled(page);
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.screenshot({ path: testInfo.outputPath(`calculation-corrected-${viewport.width}x${viewport.height}.png`) });
  }
});

for (const from of ["result", "correcting"] as const) {
  test(`„Pokaż odpowiedź” (${from}) shows the solution calmly, in one step`, async ({ page }, testInfo) => {
    await openCalculation(page, [firstError, attempt(3, { modality: "dont_remember", feedback: { kind: "incorrect", hintPl: WORKING, correctText: "3125 m" } })]);
    const sent: { modality: string }[] = [];
    page.on("request", (request) => { if (/\/attempts$/.test(new URL(request.url()).pathname) && request.method() === "POST") sent.push(request.postDataJSON()); });
    await page.getByTestId("kid-lesson-input").fill("312,5 m");
    await page.getByTestId("kid-lesson-check").click();
    if (from === "correcting") await page.getByTestId("kid-next").click();
    await page.getByTestId(from === "correcting" ? "kid-not-remember" : "kid-technical-next").click();
    await expect(page.getByTestId("kid-feedback-correct-answer")).toHaveText("3125 m");
    await expect(page.getByTestId("kid-feedback-dock")).toContainText(WORKING);
    await expect(page.getByTestId("kid-feedback-dock")).toHaveAttribute("data-tone", "neutral");
    await expect(page.getByTestId("kid-reveal")).toHaveCount(0);
    await expect(page.getByTestId("kid-next")).toHaveText("Dalej");
    await expect(page.getByTestId("kid-technical-next")).toHaveCount(0);
    expect(sent.map((body) => body.modality)).toEqual(["text", "dont_remember"]);
    await expectDockSettled(page);
    for (const viewport of VIEWPORTS) {
      await page.setViewportSize(viewport);
      await expectReachable(page, viewport, ["kid-feedback-correct-answer", "kid-next"]);
      await page.screenshot({ path: testInfo.outputPath(`calculation-shown-${viewport.width}x${viewport.height}.png`) });
    }
  });
}

test("a typed answer says it is being checked after half a second, without moving the task", async ({ page }) => {
  await openCalculation(page, [attempt(4, {})]);
  let respond!: () => void;
  const gate = new Promise<void>((resolve) => { respond = resolve; });
  await page.route(/\/attempts$/, async (route) => { await gate; await route.fallback(); });
  await page.getByTestId("kid-lesson-input").fill("3125 m");
  const rects = () => Promise.all(["kid-lesson-source", "kid-lesson-input", "kid-lesson-check"].map((testId) => page.getByTestId(testId).boundingBox()));
  const before = await rects();
  await page.getByTestId("kid-lesson-check").click();
  await expect(page.getByTestId("kid-processing")).toHaveText("Sprawdzam odpowiedź…");
  expect(await rects()).toEqual(before);
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    // Oba prostokąty z jednego odczytu: zaraz po zmianie okna układ jeszcze się przelicza.
    const overflow = await page.getByTestId("kid-processing").evaluate((notice) => {
      const [inner, outer] = [notice, notice.closest("[data-testid='kid-session-status']")!].map((element) => element.getBoundingClientRect());
      return Math.max(outer!.top - inner!.top, inner!.bottom - outer!.bottom);
    });
    expect(overflow, `${viewport.width}x${viewport.height}`).toBeLessThanOrEqual(1);
  }
  respond();
  await expect(page.locator("#kid-feedback-title")).toHaveText("Świetnie!");
  await expect(page.getByTestId("kid-processing")).toHaveCount(0);
});

test("an unreadable result says how to write it and keeps the typed text", async ({ page }, testInfo) => {
  const example = "Wpisz liczbę i jednostkę, np. 7,5 m.";
  await openCalculation(page, [attempt(7, { taskState: "issued", feedback: { kind: "not_assessed" }, answerFormatHint: example })]);
  await expect(page.getByTestId("kid-not-remember")).toHaveText("Nie wiem");
  await page.getByTestId("kid-lesson-input").fill("dużo");
  await page.getByTestId("kid-lesson-check").click();
  await expect(page.locator("#kid-feedback-title")).toHaveText(example);
  await expectDockSettled(page);
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.screenshot({ path: testInfo.outputPath(`calculation-unreadable-${viewport.width}x${viewport.height}.png`) });
  }
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue("dużo");
});

test("a second wrong result ends the task with the working and the solution", async ({ page }, testInfo) => {
  await openCalculation(page, [firstError, attempt(5, { feedback: { kind: "lesson_hint", hintPl: WORKING, correctText: "3125 m" } })]);
  await page.getByTestId("kid-lesson-input").fill("312,5 m");
  await page.getByTestId("kid-lesson-check").click();
  await page.getByTestId("kid-next").click();
  await page.getByTestId("kid-lesson-input").fill("31,25 m");
  await page.getByTestId("kid-lesson-check").click();
  await expect(page.getByTestId("kid-lesson-correct")).toContainText("3125 m");
  await expect(page.getByTestId("kid-next")).toHaveText("Dalej");
  await expect(page.getByTestId("kid-technical-next")).toHaveCount(0);
  await expectDockSettled(page);
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expectReachable(page, viewport, ["kid-lesson-feedback-hint", "kid-lesson-correct", "kid-next"]);
    await page.screenshot({ path: testInfo.outputPath(`calculation-closed-${viewport.width}x${viewport.height}.png`) });
  }
});

test("a second wrong result starts the solution inside the visible card, before any scrolling", async ({ page }, testInfo) => {
  await openCalculation(page, [firstError, attempt(6, { feedback: { kind: "lesson_hint", hintPl: WORKING, correctText: "3125 m" } })]);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.getByTestId("kid-lesson-input").fill("312,5 m");
  await page.getByTestId("kid-lesson-check").click();
  await page.getByTestId("kid-next").click();
  await page.getByTestId("kid-lesson-input").fill("31,25 m");
  await page.getByTestId("kid-lesson-check").click();
  await expect(page.getByTestId("kid-lesson-correct")).toContainText("3125 m");
  await expectSolutionInView(page);
  await page.screenshot({ path: testInfo.outputPath("calculation-closed-unscrolled-844x390.png") });
});
