import { expect as baseExpect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { messages } from "@learning/contracts";
import type { AttemptDto, KidDeckDto, KidProfileDto, LessonMockTestSummaryDto, MockTestSummaryDto, SessionDto, SessionSummaryDto, TaskDto } from "@learning/contracts";
import { ownColorContrast } from "./helpers/contrast";
import { installKidUiFixture } from "./helpers/kid-ui-fixture";
import { expectBandSpansRoot, expectInsideRoot, measure, resizeAndSettle, textProblems, type Viewport } from "./helpers/kid-layout";

const expect = baseExpect.configure({ timeout: 1_500 });
test.setTimeout(15_000);

const childId = "10000000-0000-4000-8000-000000000001";
const otherChildId = "10000000-0000-4000-8000-000000000011";
const deckId = "10000000-0000-4000-8000-000000000002";
const otherDeckId = "10000000-0000-4000-8000-000000000012";
const sessionId = "10000000-0000-4000-8000-000000000003";
const taskId = "10000000-0000-4000-8000-000000000004";
const assetId = "10000000-0000-4000-8000-000000000006";

function profile(id = childId, displayName = "Szymon"): KidProfileDto {
  return { childId: id, displayName, avatarKey: "cat", recordingMode: "hold" };
}

function deck(overrides: Partial<KidDeckDto> = {}): KidDeckDto {
  return { deckId, title: "Dni tygodnia", itemCount: 7, independentlyRecalledCount: 2,
    testDate: null, recommended: true, mockTestAvailable: false, activeSession: null, ...overrides };
}

function session(mode: SessionDto["mode"] = "training", overrides: Partial<SessionDto> = {}): SessionDto {
  return { mode, sessionId, childId, deckId, deckVersionId: "10000000-0000-4000-8000-000000000005",
    policyId: "default", microphoneEnabled: false, state: "active", taskBudget: 1, tasksIssued: 0,
    assessedTasksIssued: 0, startedAt: "2026-10-11T10:00:00.000Z", resumed: false, ...overrides };
}

function recallTask(): TaskDto {
  return { taskId, sessionId, ordinal: 0, exerciseType: "recall", direction: "source_to_target",
    state: "issued", prompt: { kind: "recall", prompt: "kot" }, remainingAssessed: 1 };
}

function summary(practiceCount = 0): SessionSummaryDto {
  return { sessionId, state: "ended", tasksIssued: 1, assessedTasksIssued: 1,
    independentSuccesses: { recall: 0, spelling: 0 },
    practiceItems: Array.from({ length: practiceCount }, (_, index) => ({
      itemId: `10000000-0000-4000-8000-${String(index + 100).padStart(12, "0")}`,
      target: `word-${index + 1}`, skills: ["recall" as const, "spelling" as const],
    })),
    endedAt: "2026-10-11T10:01:00.000Z" };
}

async function setup(page: Parameters<typeof installKidUiFixture>[0], options: {
  profiles?: KidProfileDto[];
  decks?: KidDeckDto[];
  session?: SessionDto;
  tasks?: (TaskDto | null)[];
  attempts?: AttemptDto[];
  summary?: SessionSummaryDto;
  mockSummary?: MockTestSummaryDto;
  lessonMockSummary?: LessonMockTestSummaryDto;
}) {
  await installKidUiFixture(page, {
    profiles: options.profiles ?? [profile()],
    decks: options.decks ?? [deck()],
    session: options.session ?? session(),
    tasks: options.tasks ?? [],
    attempts: options.attempts ?? [],
    // Jak serwer: /end i szczegóły kartkówki mówią o tym samym stanie.
    summary: options.summary ?? { ...summary(), state: options.mockSummary?.state ?? options.lessonMockSummary?.state ?? "completed" },
    mockSummary: options.mockSummary,
    lessonMockSummary: options.lessonMockSummary,
  });
  await page.goto("/");
}

const SCREEN_VIEWPORTS: Viewport[] = [
  { width: 360, height: 800 },
  { width: 320, height: 640 },
  { width: 844, height: 390 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
];
const NARROW_VIEWPORTS = SCREEN_VIEWPORTS.slice(0, 3);

async function screenshotAt360(page: Page, path: string) {
  await resizeAndSettle(page, { width: 360, height: 800 });
  await expect.poll(() => page.evaluate(() => {
    const { right, width } = document.querySelector("[data-kid-screen]")!.getBoundingClientRect();
    return window.innerWidth === 360 && width > 300 && Math.round(right) <= 360;
  })).toBe(true);
  await page.screenshot({ path });
}

/** One deck is started; the first POST /sessions answers 409, so "Ucz się" on the other deck lands on the conflict screen. */
async function openSessionConflict(page: Page, { title = "Dni tygodnia", mode = "training", cover = false }: { title?: string; mode?: "training" | "mock_test"; cover?: boolean } = {}) {
  await setup(page, {
    decks: [deck({ title, activeSession: { sessionId, mode: "training" }, ...(cover ? { coverVisual: { kind: "number", count: 4 } } : {}) }), deck({ deckId: otherDeckId, title: "Pory roku" })],
    session: session(mode, { tasksIssued: 1, assessedTasksIssued: 1, resumed: true }),
    tasks: [recallTask()],
  });
  let conflictSent = false;
  await page.route("**/api/v1/kid/sessions", async (route) => {
    if (route.request().method() === "POST" && !conflictSent) {
      conflictSent = true;
      await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ code: "conflict", retryable: false }) });
      return;
    }
    await route.fallback();
  });
  await page.getByTestId("kid-profile").click();
  if (mode === "mock_test") {
    // A mock test started on another device after this list was read: the list itself would resume it at once.
    await page.route("**/api/v1/kid/decks?*", (route) => route.fulfill({ json: [deck({ title, activeSession: { sessionId, mode } }), deck({ deckId: otherDeckId, title: "Pory roku" })] }));
  }
  await page.getByRole("button", { name: "Ucz się: Pory roku" }).click();
}

async function expectThemeToken(page: Page, locator: Locator, token: `--${string}` = "--kid-surface") {
  const colors = await locator.evaluate((element, tokenName) => ({
    background: getComputedStyle(element).backgroundColor,
    token: getComputedStyle(document.querySelector(".kid-ui")!).getPropertyValue(tokenName).trim(),
  }), token);
  const normalizedToken = await page.evaluate((value) => {
    const probe = document.createElement("span");
    probe.style.color = value;
    document.body.append(probe);
    const result = getComputedStyle(probe).color;
    probe.remove();
    return result;
  }, colors.token);
  expect(colors.background).toBe(normalizedToken);
}

test("profile keeps child and parent navigation within the blue theme", async ({ page }) => {
  // Dwie asercje po 10 s (kompilacja /parent on-demand) nie mieszczą się w
  // file-wide 15 s — budżet testu podnosimy, żeby porażkę zgłaszała asercja
  // z czytelnym komunikatem, nie test-timeout.
  test.setTimeout(20_000);
  await page.emulateMedia({ colorScheme: "dark" });
  await setup(page, { profiles: [profile(), profile(otherChildId, "Maja")] });
  const firstProfile = page.getByTestId("kid-profile").first();
  await expect(firstProfile).toContainText("Szymon");
  await expect(page.getByTestId("kid-profile")).toHaveCount(2);
  await expectThemeToken(page, firstProfile);
  await firstProfile.click();
  await expect(page.getByTestId("kid-deck-card")).toBeVisible();
  await page.getByTestId("kid-parent-link").click();
  // Prawdziwa nawigacja do /parent: next dev kompiluje tę trasę on-demand przy
  // pierwszym wejściu w shardzie — na CI pod obciążeniem to sekundy, nie 1,5 s
  // (file-wide timeout); te dwie asercje dostają realistyczny limit.
  await expect(page.getByTestId("auth-secret")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator(".kid-ui")).toHaveCount(0, { timeout: 10_000 });
});

test("mock-test ready screen styles start and cancel as clear actions", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await setup(page, { decks: [deck({ mockTestAvailable: true })], session: session("mock_test") });
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-mock-start").click();
  // The pointer still stands where the list button was: off the new screen, so nothing shows its hover color.
  await page.mouse.move(0, 0);
  await expect(page.getByTestId("kid-mock-budget")).toContainText("1 zadanie");
  const start = page.getByTestId("kid-mock-confirm");
  await expect(start).toBeVisible();
  await expect(start).toHaveClass(/kid-action/);
  await expectThemeToken(page, start, "--md-sys-color-inverse-surface");
  const info = page.getByTestId("kid-mock-info");
  await expect(info).toContainText("Odpowiedzi omówimy na końcu.");
  await expectThemeToken(page, info);
  const cancel = page.getByRole("button", { name: "Wróć" });
  // Regresja kaskady: reset przycisku nie może kasować lokalnych
  // stylów przycisku drugorzędnego (ramka, wypełnienie, tło).
  const cancelStyle = await cancel.evaluate((element) => {
    const style = getComputedStyle(element);
    return { borderTopWidth: style.borderTopWidth, paddingLeft: style.paddingLeft, backgroundColor: style.backgroundColor };
  });
  expect(cancelStyle.borderTopWidth).not.toBe("0px");
  expect(cancelStyle.paddingLeft).not.toBe("0px");
  expect(cancelStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  await cancel.click();
  await expect(page.getByTestId("kid-deck-card")).toBeVisible();
});

test("the microphone switch is remembered per child after a session and a reload", async ({ page }) => {
  await page.addInitScript(() => {
    const seen = window as unknown as { microphoneRequests: number };
    seen.microphoneRequests = 0;
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => {
      seen.microphoneRequests += 1;
      throw new DOMException("Unexpected microphone request", "NotAllowedError");
    } } });
  });
  const lists: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/v1/kid/decks") lists.push(`${url.searchParams.get("childId") === childId ? "Szymon" : "Maja"} ${url.searchParams.get("microphoneEnabled")}`);
  });
  await setup(page, { profiles: [profile(), profile(otherChildId, "Maja")], tasks: [{ ...recallTask(), remainingAssessed: 6 }] });
  const settings = page.getByTestId("kid-mic-settings");
  const toggle = async (on: boolean) => {
    await settings.click();
    await page.getByTestId("kid-mic-toggle").setChecked(on);
    await settings.click();
  };
  const open = async (name: string) => {
    await page.goto("/");
    await page.getByTestId("kid-profile").filter({ hasText: name }).click();
    await expect(settings).toBeVisible();
  };
  const expectSwitch = async (name: string, on: boolean) => {
    await expect(settings).toHaveAccessibleName(on ? "Odpowiedzi głosowe włączone" : "Odpowiedzi głosowe wyłączone");
    expect(lists.at(-1)).toBe(`${name} ${on}`);
  };

  await open("Szymon");
  await expectSwitch("Szymon", false);
  await toggle(true);
  await page.getByTestId("kid-deck").click();
  await page.getByTestId("kid-end").click();
  await page.getByTestId("kid-end-confirm").getByRole("button", { name: "Zakończ" }).click();
  await page.getByRole("button", { name: "Wybierz zestaw" }).click();
  await expectSwitch("Szymon", true);

  await open("Maja");
  await expectSwitch("Maja", false);
  await toggle(true);
  await toggle(false);
  await settings.click();
  await expect(page.getByTestId("kid-mic-toggle")).not.toBeChecked();
  await expect(page.getByTestId("kid-mic-denied-hint")).toHaveCount(0);

  await open("Szymon");
  await expectSwitch("Szymon", true);
  await open("Maja");
  await expectSwitch("Maja", false);
  expect(await page.evaluate(() => (window as unknown as { microphoneRequests: number }).microphoneRequests)).toBe(0);
});

test("session conflict resumes the already active task", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openSessionConflict(page);
  const conflictInfo = page.getByTestId("kid-conflict-info");
  await expect(conflictInfo).toHaveText("Masz zaczęty zestaw: Dni tygodnia. Twoje odpowiedzi są już zapisane.");
  await expectThemeToken(page, conflictInfo);
  const resume = page.getByRole("button", { name: "Wróć do niego" });
  await expectThemeToken(page, resume, "--md-sys-color-inverse-surface");
  await resume.click();
  await expect(page.getByTestId("kid-input")).toBeVisible();
  await expect(page.getByTestId("kid-source")).toHaveText("kot");
  await expect(page.getByTestId("kid-instruction").locator("svg[data-avatar]")).toHaveAttribute("data-avatar", "cat");
});

test("ending the conflicting session returns to the deck list", async ({ page }) => {
  await openSessionConflict(page, { mode: "mock_test" });
  await expect(page.getByTestId("kid-conflict-info")).toHaveText("Masz zaczęty zestaw: Dni tygodnia. Jeśli go zakończysz, reszta zadań będzie niesprawdzona.");
  await page.route("**/api/v1/kid/decks?*", (route) => route.fulfill({ json: [deck(), deck({ deckId: otherDeckId, title: "Pory roku" })] }));
  const ended = page.waitForRequest((request) => request.url().endsWith(`/sessions/${sessionId}/end`));
  await page.getByRole("button", { name: "Zakończ go i wybierz inny" }).click();
  await ended;
  await expect(page.getByTestId("kid-deck-card")).toHaveCount(2);
  await expect(page.getByTestId("kid-resume-session")).toHaveCount(0);
});

test("mock-test ready screen screenshot at 360x800", async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await setup(page, { decks: [deck({ mockTestAvailable: true })], session: session("mock_test") });
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-mock-start").click();
  await expect(page.getByTestId("kid-mock-confirm")).toBeVisible();
  await screenshotAt360(page, testInfo.outputPath("mock-ready-360x800.png"));
});

test("session conflict screenshot at 360x800", async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openSessionConflict(page);
  await expect(page.getByTestId("kid-conflict-info")).toBeVisible();
  await screenshotAt360(page, testInfo.outputPath("conflict-360x800.png"));
});

test("long session summary remains readable and its actions stay reachable", async ({ page }) => {
  await setup(page, { profiles: [profile(), profile(otherChildId, "Maja")], tasks: [null], summary: summary(20) });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByTestId("kid-profile").first().click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-summary")).toBeVisible();
  await expect(page.getByTestId("kid-summary-practice").getByRole("listitem")).toHaveCount(20);
  await expect(page.getByTestId("kid-summary-practice").getByText("word-20")).toBeVisible();
  await page.getByTestId("kid-switch-profile").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("kid-choose-deck")).toBeVisible();
  await expect(page.getByTestId("kid-switch-profile")).toBeVisible();
  await expectThemeToken(page, page.getByTestId("kid-summary-practice"));
  await expect(page.locator("[data-kid-header='band']")).toHaveCount(1);
  const again = await page.getByTestId("kid-choose-deck").boundingBox();
  expect(again?.height ?? 0).toBeGreaterThanOrEqual(54);
});

test("session summary tiles, band and actions fit portrait, landscape, tablet and desktop", async ({ page }, testInfo) => {
  const richSummary: SessionSummaryDto = {
    ...summary(3),
    independentSuccesses: { recall: 3, spelling: 2 },
    recognition: { practicedWords: 7, firstTryWords: 5 },
    activity: { status: "evaluated", pointsAwarded: 4, approvedSeconds: 245, errorCode: null },
  };
  await setup(page, { profiles: [profile(), profile(otherChildId, "Maja")], tasks: [null], summary: richSummary });
  await page.getByTestId("kid-profile").first().click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-summary")).toBeVisible();
  await expect(page.getByTestId("kid-summary-practiced")).toHaveText("Ćwiczone słowa: 7");
  await expect(page.getByTestId("kid-summary-first-try").locator(".kid-stat__value")).toHaveText("5");
  await expect(page.getByTestId("kid-summary-recall").locator(".kid-stat__value")).toHaveText("3");
  await expect(page.getByTestId("kid-summary-spelling").locator(".kid-stat__value")).toHaveText("2");
  await expect(page.getByRole("list", { name: "Jeszcze poćwiczymy" }).getByRole("listitem")).toHaveCount(3);
  for (const viewport of SCREEN_VIEWPORTS) {
    const name = `${viewport.width}x${viewport.height}`;
    await resizeAndSettle(page, viewport);
    const layout = await measure(page, {
      root: "[data-kid-screen]",
      band: "[data-kid-header='band']",
      reward: "[data-testid='kid-summary-reward']",
      again: "[data-testid='kid-choose-deck']",
      switchProfile: "[data-testid='kid-switch-profile']",
    });
    const tiles = await page.locator(".kid-stat").evaluateAll((elements) => elements.map((tile) => {
      const { left, top, right, bottom, width, height } = tile.getBoundingClientRect();
      const label = tile.querySelector(".kid-stat__label")!;
      const valueTop = tile.querySelector(".kid-stat__value")!.getBoundingClientRect().top;
      return { valueTop, left, top, right, bottom, width, height, overflowX: tile.scrollWidth > tile.clientWidth + 1, labelClipped: label.scrollWidth > label.clientWidth + 1 };
    }));
    expect(layout.scrollWidth, `horizontal overflow: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
    expectBandSpansRoot(layout, name);
    expect(tiles, `tiles: ${name}`).toHaveLength(3);
    for (const tile of tiles.slice(1)) {
      const neighbour = tiles.find((other) => other !== tile && Math.abs(other.top - tile.top) < 1);
      if (neighbour) expect(tile.valueTop, `numbers in one line: ${name}`).toBeCloseTo(neighbour.valueTop, 0);
    }
    for (const [index, tile] of tiles.entries()) {
      expectInsideRoot(tile, layout.root, `tile ${index}: ${name}`);
      expect(tile.overflowX, `tile ${index} content overflow: ${name}`).toBe(false);
      expect(tile.labelClipped, `tile ${index} label clipped: ${name}`).toBe(false);
    }
    const starts = await page.getByTestId("kid-summary-practice").evaluate((card) => ["h2", "p", "li strong"].map((selector) => {
      const range = document.createRange();
      range.selectNodeContents(card.querySelector(selector)!);
      return Math.round(range.getBoundingClientRect().left);
    }));
    expect(new Set(starts).size, `heading, note and words start on one line: ${name} (${starts.join()})`).toBe(1);
    expect(layout.reward.right, `reward in viewport: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
    expect(layout.again.height, `again height: ${name}`).toBeGreaterThanOrEqual(54);
    expect(layout.switchProfile.height, `switch height: ${name}`).toBeGreaterThanOrEqual(48);
    expect(layout.again.right, `again in viewport: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
    await page.getByTestId("kid-choose-deck").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("kid-choose-deck"), `again reachable: ${name}`).toBeInViewport({ ratio: 0.98 });
    await page.getByTestId("kid-switch-profile").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("kid-switch-profile"), `switch reachable: ${name}`).toBeInViewport({ ratio: 0.98 });
    if (viewport.width === 360) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect.poll(() => page.evaluate(() => [...document.querySelectorAll(".kid-stat")].every((tile) => getComputedStyle(tile).opacity === "1"))).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`summary-${name}.png`) });
    }
    await page.evaluate(() => window.scrollTo(0, 0));
  }
});

test("dark session summary keeps switch-profile text readable", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await setup(page, { profiles: [profile(), profile(otherChildId, "Maja")], tasks: [null], summary: summary() });
  await page.getByTestId("kid-profile").first().click();
  await page.getByTestId("kid-deck").click();
  const button = page.getByTestId("kid-switch-profile");
  await expect(button).toBeVisible();
  const contrast = await ownColorContrast(button);
  expect(contrast.ratio, JSON.stringify(contrast)).toBeGreaterThanOrEqual(4.5);
});

test("mock-test summary retains word outcomes and reachable follow-up actions", async ({ page }) => {
  const mockSummary: MockTestSummaryDto = {
    sessionId, deckId, state: "completed", complete: true, taskBudget: 1, answeredCount: 1,
    solutions: [{ taskId, source: "kot", target: "cat", audioAssetId: assetId, results: [{ skill: "recall", outcome: "correct" }] }],
  };
  await setup(page, { decks: [deck({ mockTestAvailable: true })], session: session("mock_test"),
    tasks: [null], mockSummary });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-mock-start").click();
  await page.getByTestId("kid-mock-confirm").click();
  await expect(page.getByTestId("kid-mock-summary")).toBeVisible();
  await expect(page.getByTestId("kid-mock-practice")).toHaveClass(/kid-action/);
  await expect(page.getByTestId("kid-mock-solution")).toHaveClass(/kid-mock-row/);
  await expect(page.getByTestId("kid-mock-score")).toContainText("Dobrze: 1 z 1 słowa");
  await expect(page.getByTestId("kid-mock-solution")).toHaveAttribute("data-status", "correct");
  await expect(page.getByTestId("kid-mock-practice")).toBeVisible();
  await expect(page.getByRole("button", { name: "Wybierz zestaw" })).toBeVisible();
  await expect(page.getByTestId("kid-switch-profile")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Posłuchaj" }).locator("svg")).toBeVisible();
  await expectThemeToken(page, page.getByTestId("kid-mock-score"), "--kid-good-bg");
  await expectThemeToken(page, page.getByTestId("kid-mock-solution"), "--kid-good-bg");
});

function mockTaskId(index: number): string {
  return `10000000-0000-4000-8000-${String(index + 200).padStart(12, "0")}`;
}

test("mock-test summary rows, band and actions fit portrait, landscape, tablet and desktop", async ({ page }, testInfo) => {
  const mockSummary: MockTestSummaryDto = {
    sessionId, deckId, state: "ended", complete: false, taskBudget: 5, answeredCount: 4,
    solutions: [
      { taskId: mockTaskId(1), source: "kot", target: "cat", audioAssetId: assetId, results: [{ skill: "recall", outcome: "correct" }] },
      { taskId: mockTaskId(2), source: "pies", target: "dog", audioAssetId: assetId, results: [{ skill: "recall", outcome: "correct" }, { skill: "spelling", outcome: "incorrect" }] },
      { taskId: mockTaskId(3), source: "ptak", target: "bird", audioAssetId: null, results: [{ skill: "spelling", outcome: "incorrect" }] },
      { taskId: mockTaskId(4), source: "ryba", target: "fish", audioAssetId: assetId, results: [{ skill: "recall", outcome: "skipped" }] },
      { taskId: mockTaskId(5), source: "koń", target: "horse", audioAssetId: null, results: [{ skill: "recall", outcome: "not_tested" }] },
    ],
  };
  await setup(page, { decks: [deck({ mockTestAvailable: true })], session: session("mock_test", { taskBudget: 5 }), tasks: [null], mockSummary });
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-mock-start").click();
  await page.getByTestId("kid-mock-confirm").click();
  await expect(page.getByTestId("kid-mock-summary")).toBeVisible();
  await expect(page.getByTestId("kid-mock-solution")).toHaveCount(5);
  // Status rozpoznawalny bez koloru: ikona w kafelku i odznaka z tekstem w każdym wierszu.
  await expect(page.locator("[data-testid='kid-mock-status']")).toHaveText(["Poprawnie", "Do poprawy", "Do poprawy", "Pominięte", "Niesprawdzone"]);
  await expect(page.locator("[data-testid='kid-mock-solution'] .kid-mock-row__icon svg")).toHaveCount(5);
  for (const viewport of SCREEN_VIEWPORTS) {
    const name = `${viewport.width}x${viewport.height}`;
    await resizeAndSettle(page, viewport);
    const layout = await measure(page, {
      root: "[data-kid-screen]",
      band: "[data-kid-header='band']",
      score: "[data-testid='kid-mock-score']",
      practice: "[data-testid='kid-mock-practice']",
    });
    const rows = await page.getByTestId("kid-mock-solution").evaluateAll((elements) => elements.map((row) => {
      const box = (element: Element) => {
        const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
        return { left, top, right, bottom, width, height };
      };
      const audio = row.querySelector(".kid-mock-row__audio");
      return {
        ...box(row),
        overflowX: row.scrollWidth > row.clientWidth + 1,
        badges: [...row.querySelectorAll("[data-testid='kid-mock-status'], .kid-mock-badge")].map(box),
        audio: audio ? box(audio) : null,
      };
    }));
    expect(layout.scrollWidth, `horizontal overflow: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
    expectBandSpansRoot(layout, name);
    expectInsideRoot(layout.score, layout.root, `score: ${name}`);
    expect(rows, `rows: ${name}`).toHaveLength(5);
    for (const [index, row] of rows.entries()) {
      expectInsideRoot(row, layout.root, `row ${index}: ${name}`);
      expect(row.height, `row ${index} height: ${name}`).toBeGreaterThanOrEqual(48);
      expect(row.overflowX, `row ${index} content overflow: ${name}`).toBe(false);
      for (const badge of row.badges) {
        expect(badge.left, `row ${index} badge left: ${name}`).toBeGreaterThanOrEqual(row.left - 1);
        expect(badge.right, `row ${index} badge right: ${name}`).toBeLessThanOrEqual(row.right + 1);
      }
      if (row.audio) {
        expect(row.audio.width, `row ${index} audio width: ${name}`).toBeGreaterThanOrEqual(48);
        expect(row.audio.height, `row ${index} audio height: ${name}`).toBeGreaterThanOrEqual(48);
        expect(row.audio.right, `row ${index} audio inside row: ${name}`).toBeLessThanOrEqual(row.right + 1);
      }
    }
    expect(layout.practice.height, `practice height: ${name}`).toBeGreaterThanOrEqual(54);
    expect(layout.practice.right, `practice in viewport: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
    await page.getByTestId("kid-mock-practice").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("kid-mock-practice"), `practice reachable: ${name}`).toBeInViewport({ ratio: 0.98 });
    await page.getByRole("button", { name: "Wybierz zestaw" }).scrollIntoViewIfNeeded();
    await expect(page.getByRole("button", { name: "Wybierz zestaw" }), `decks reachable: ${name}`).toBeInViewport({ ratio: 0.98 });
    if (viewport.width === 360) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect.poll(() => page.evaluate(() => [...document.querySelectorAll(".kid-mock-score__stars span")].every((star) => getComputedStyle(star).opacity === "1"))).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`mock-summary-${name}.png`) });
    }
    await page.evaluate(() => window.scrollTo(0, 0));
  }
});

test("mock-test ready and session conflict screens fit narrow and landscape viewports", async ({ page }) => {
  await setup(page, {
    decks: [deck({ mockTestAvailable: true })],
    session: session("mock_test"),
    tasks: [recallTask()],
  });
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-mock-start").click();
  await expect(page.getByTestId("kid-mock-budget").locator(".kid-stat__value")).toHaveText("1");
  for (const viewport of NARROW_VIEWPORTS) {
    const name = `${viewport.width}x${viewport.height}`;
    await resizeAndSettle(page, viewport);
    const layout = await measure(page, {
      root: "[data-kid-screen]",
      band: "[data-kid-header='band']",
      budget: "[data-testid='kid-mock-budget']",
      info: "[data-testid='kid-mock-info']",
      confirm: "[data-testid='kid-mock-confirm']",
    });
    expect(layout.scrollWidth, `ready overflow: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
    expectBandSpansRoot(layout, `ready ${name}`);
    expectInsideRoot(layout.budget, layout.root, `ready budget: ${name}`);
    expectInsideRoot(layout.info, layout.root, `ready info: ${name}`);
    expect(layout.confirm.height, `ready confirm height: ${name}`).toBeGreaterThanOrEqual(54);
    await page.getByTestId("kid-mock-confirm").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("kid-mock-confirm"), `ready confirm reachable: ${name}`).toBeInViewport({ ratio: 0.98 });
    await page.evaluate(() => window.scrollTo(0, 0));
  }
});

for (const { title, cover } of [{ title: "Dni tygodnia", cover: false }, { title: "Dni tygodnia", cover: true }, { title: `Słownictwo ${"bardzo-długa-nazwa-".repeat(4)}`, cover: true }]) {
  test(`session conflict keeps ${cover ? "cover" : "scene"}, message and both actions apart and inside the viewport (${title.length} characters)`, async ({ page }) => {
    const scene = cover ? ".kid-conflict-cover > *" : "svg.kid-conflict-scene";
    await openSessionConflict(page, { title, cover });
    await expect(page.getByTestId("kid-conflict-info")).toContainText(title);
    await expect(page.locator(scene)).toBeVisible();
    const resume = page.getByRole("button", { name: "Wróć do niego" });
    const close = page.getByRole("button", { name: "Zakończ go i wybierz inny" });
    for (const viewport of [...NARROW_VIEWPORTS, { width: 390, height: 844 }, { width: 1024, height: 768 }]) {
      const name = `${viewport.width}x${viewport.height}`;
      await resizeAndSettle(page, viewport);
      const layout = await measure(page, {
        root: "[data-kid-screen]",
        scene,
        info: "[data-testid='kid-conflict-info']",
        resume: "[data-testid='kid-conflict-resume']",
        close: "[data-testid='kid-conflict-close']",
      });
      expect(layout.scrollWidth, `conflict overflow: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
      expectInsideRoot(layout.scene, layout.root, `conflict scene: ${name}`);
      expect(layout.info.top, `message below the picture: ${name}`).toBeGreaterThanOrEqual(layout.scene.bottom);
      expectInsideRoot(layout.info, layout.root, `conflict info: ${name}`);
      expect(layout.resume.top - layout.info.bottom, `air above the main action: ${name}`).toBeGreaterThanOrEqual(8);
      expect(layout.close.top - layout.resume.bottom, `actions apart: ${name}`).toBeGreaterThanOrEqual(8);
      expect(layout.resume.height, `conflict resume height: ${name}`).toBeGreaterThanOrEqual(54);
      expect(layout.close.height, `conflict close height: ${name}`).toBeGreaterThanOrEqual(48);
      for (const action of [resume, close]) {
        // A phone on its side shows the whole choice at once; only smaller windows may scroll to it.
        if (viewport.width === 844) await expect(action, `conflict action visible at once: ${name}`).toBeInViewport({ ratio: 1 });
        await action.scrollIntoViewIfNeeded();
        await expect(action, `conflict action reachable: ${name}`).toBeInViewport({ ratio: 0.98 });
      }
      await page.evaluate(() => window.scrollTo(0, 0));
    }
  });
}

const EXIT_VIEWPORTS: Viewport[] = [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 320, height: 640 }];

test("a session ended early says goodbye calmly and its main action opens the deck list", async ({ page }) => {
  await setup(page, { profiles: [profile(), profile(otherChildId, "Maja")], tasks: [{ ...recallTask(), remainingAssessed: 6 }] });
  await page.getByTestId("kid-profile").first().click();
  await page.getByTestId("kid-deck").click();
  await page.getByTestId("kid-end").click();
  await page.getByTestId("kid-end-confirm").getByRole("button", { name: "Zakończ" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Na dziś koniec" })).toBeFocused();
  await expect(page.getByTestId("kid-summary-neutral")).toHaveText("Do następnego razu!");
  await expect(page.getByTestId("kid-celebration")).toHaveCount(0);
  const choose = page.getByRole("button", { name: "Wybierz zestaw" });
  for (const viewport of EXIT_VIEWPORTS) {
    const name = `${viewport.width}x${viewport.height}`;
    await resizeAndSettle(page, viewport);
    const layout = await measure(page, { root: "[data-kid-screen]", band: "[data-kid-header='band']", hint: "[data-testid='kid-summary-neutral']",
      choose: "[data-testid='kid-choose-deck']", switchProfile: "[data-testid='kid-switch-profile']" });
    expect(layout.scrollWidth, `overflow: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
    expect(layout.hint.top, `hint under the band: ${name}`).toBeGreaterThanOrEqual(layout.band.bottom - 1);
    expect(layout.choose.top, `main action under the hint: ${name}`).toBeGreaterThanOrEqual(layout.hint.bottom);
    expect(layout.choose.height, `main action height: ${name}`).toBeGreaterThanOrEqual(54);
    expect(layout.choose.width, `main action is a wide target: ${name}`).toBeGreaterThanOrEqual(viewport.height < 480 ? 240 : 280);
    expect(layout.choose.width, `the main action is not the narrower one: ${name}`).toBeGreaterThanOrEqual(layout.switchProfile.width - 1);
    expect(layout.choose.top - layout.hint.bottom, `the goodbye is not glued to the action: ${name}`).toBeGreaterThanOrEqual(12);
    if (viewport.height < 480) expect(layout.switchProfile.left, `actions side by side: ${name}`).toBeGreaterThanOrEqual(layout.choose.right);
    else expect(layout.switchProfile.top, `actions apart: ${name}`).toBeGreaterThanOrEqual(layout.choose.bottom);
    expect(layout.switchProfile.height, `secondary height: ${name}`).toBeGreaterThanOrEqual(48);
    expect(layout.switchProfile.bottom, `everything without scrolling: ${name}`).toBeLessThanOrEqual(viewport.height);
  }
  await choose.click();
  await expect(page.getByTestId("kid-deck-card")).toBeVisible();
});

test("a session stopped by the time limit says kindly why it ended", async ({ page }) => {
  await setup(page, {
    tasks: [null],
    summary: { ...summary(), recognition: { practicedWords: 7, firstTryWords: 0 }, timeLimitReached: true },
  });
  await page.getByTestId("kid-profile").first().click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByRole("heading", { level: 1, name: "Na dziś koniec" })).toBeFocused();
  const reason = page.getByTestId("kid-summary-neutral");
  await expect(reason).toHaveText("Czas nauki minął. Do następnego razu!");
  await expect(page.getByTestId("kid-celebration")).toHaveCount(0);
  for (const viewport of EXIT_VIEWPORTS) {
    const name = `${viewport.width}x${viewport.height}`;
    await resizeAndSettle(page, viewport);
    const layout = await measure(page, { root: "[data-kid-screen]", practiced: "[data-testid='kid-summary-practiced']", reason: "[data-testid='kid-summary-neutral']", choose: "[data-testid='kid-choose-deck']" });
    expect(layout.scrollWidth, `overflow: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
    expectInsideRoot(layout.reason, layout.root, `reason: ${name}`);
    expect(layout.reason.top, `the result comes before the reason: ${name}`).toBeGreaterThanOrEqual(layout.practiced.bottom);
    expect(layout.choose.bottom, `main action without scrolling: ${name}`).toBeLessThanOrEqual(viewport.height);
  }
});

const allTiles = { ...summary(), independentSuccesses: { recall: 4, spelling: 2 }, recognition: { practicedWords: 8, firstTryWords: 5 },
  activity: { status: "evaluated" as const, pointsAwarded: 6, approvedSeconds: 372, errorCode: null } };
const goals = { ...summary(), objectives: [{ objectiveId: "a", titlePl: "końcówka -s w 3. osobie", practiced: 5, correct: 2 }, { objectiveId: "b", titlePl: "szyk zdania oznajmującego", practiced: 3, correct: 3 }],
  activity: allTiles.activity };
for (const [name, result, last] of [["words", allTiles, "kid-summary-spelling"], ["a lesson", goals, "kid-summary-objectives"]] as const) {
  test(`a finished session greets the child with a big animal and fits without scrolling: ${name}`, async ({ page }) => {
    await setup(page, { tasks: [recallTask(), null], session: session("training", { taskBudget: 8 }), summary: { ...result, state: "completed", assessedTasksIssued: 8 },
      attempts: [{ attemptId: "10000000-0000-4000-8000-000000000077", taskId: recallTask().taskId, state: "completed", modality: "text", feedback: { kind: "great" }, taskState: "answered", stepId: "s1",
        receivedAt: "2026-10-16T10:00:01.000Z", completedAt: "2026-10-16T10:00:02.000Z" }] });
    await page.getByTestId("kid-profile").first().click();
    await page.getByTestId("kid-deck").click();
    await page.getByTestId("kid-input").fill("rabbit");
    await page.getByRole("button", { name: "Sprawdź" }).click();
    await page.getByTestId("kid-next").click();
    await expect(page.getByRole("heading", { level: 1, name: "Gotowe!" })).toBeFocused();
    // Ukończona lekcja mówi, co się stało; słówka mają zamiast tego kafelki wyniku.
    const lead = page.getByTestId("kid-summary-neutral");
    if (name === "a lesson") await expect(lead).toHaveText("Wszystkie zadania zrobione!");
    else await expect(lead).toHaveCount(0);
    await expect(page.getByTestId("kid-summary-reward")).toHaveText("Punkty: +6");
    await expect(page.getByTestId("kid-summary-reward")).toHaveAttribute("data-tone", "warm");
    for (const viewport of EXIT_VIEWPORTS) {
      const size = `${viewport.width}x${viewport.height}`;
      await resizeAndSettle(page, viewport);
      const layout = await measure(page, { root: "[data-kid-screen]", band: "[data-kid-header='band']", avatar: "[data-kid-header='band'] svg[data-avatar]", title: "[data-testid='kid-summary']",
        voice: "[data-testid='kid-summary-guidance']", last: `[data-testid='${last}']`, choose: "[data-testid='kid-choose-deck']" });
      expect(layout.scrollWidth, `overflow: ${size}`).toBeLessThanOrEqual(layout.innerWidth);
      expect(layout.avatar.top, `the animal inside the band: ${size}`).toBeGreaterThanOrEqual(layout.band.top);
      expect(layout.avatar.right, `the animal clear of the speaker: ${size}`).toBeLessThanOrEqual(layout.voice.left);
      expect(layout.choose.bottom, `main action without scrolling: ${size}`).toBeLessThanOrEqual(viewport.height);
      if (viewport.height < 480) continue;
      expect(layout.avatar.height, `a big animal: ${size}`).toBeGreaterThanOrEqual(88);
      expect(layout.title.top, `the title under the animal: ${size}`).toBeGreaterThanOrEqual(layout.avatar.bottom - 8);
      expect(layout.last.bottom, `the action covers no result: ${size}`).toBeLessThanOrEqual(layout.choose.top);
    }
  });
}

test("a session ended early with results shows them and the main action without scrolling", async ({ page }) => {
  await setup(page, {
    tasks: [{ ...recallTask(), remainingAssessed: 6 }],
    summary: { ...summary(), recognition: { practicedWords: 2, firstTryWords: 1 },
      activity: { status: "evaluated", pointsAwarded: 3, approvedSeconds: 185, errorCode: null } },
  });
  await page.getByTestId("kid-profile").first().click();
  await page.getByTestId("kid-deck").click();
  await page.getByTestId("kid-end").click();
  await page.getByTestId("kid-end-confirm").getByRole("button", { name: "Zakończ" }).click();
  await expect(page.getByTestId("kid-summary-first-try")).toContainText("1 słowo");
  for (const viewport of EXIT_VIEWPORTS) {
    const name = `${viewport.width}x${viewport.height}`;
    await resizeAndSettle(page, viewport);
    const layout = await measure(page, { root: "[data-kid-screen]", hint: "[data-testid='kid-summary-neutral']", practiced: "[data-testid='kid-summary-practiced']",
      band: "[data-kid-header='band']", avatar: "[data-kid-header='band'] svg[data-avatar]", title: "[data-testid='kid-summary']", voice: "[data-testid='kid-summary-guidance']",
      reward: "[data-testid='kid-summary-reward']", tile: "[data-testid='kid-summary-first-try']", choose: "[data-testid='kid-choose-deck']" });
    expect(layout.scrollWidth, `overflow: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
    expectInsideRoot(layout.practiced, layout.root, `practised words: ${name}`);
    expect(layout.avatar.right, `avatar before the title: ${name}`).toBeLessThanOrEqual(layout.title.left);
    expect(layout.avatar.top, `avatar inside the band: ${name}`).toBeGreaterThanOrEqual(layout.band.top);
    expect(layout.title.right <= layout.voice.left || layout.title.top >= layout.voice.bottom, `title clear of the speaker: ${name}`).toBe(true);
    expect(layout.hint.top, `the result comes before the goodbye: ${name}`).toBeGreaterThanOrEqual(layout.practiced.bottom);
    expect(layout.reward.top, `points under both texts: ${name}`).toBeGreaterThanOrEqual(layout.hint.bottom);
    expect(layout.tile.top, `tile under the points: ${name}`).toBeGreaterThanOrEqual(layout.reward.bottom);
    expect(layout.choose.height, `main action height: ${name}`).toBeGreaterThanOrEqual(54);
    expect(layout.choose.bottom, `main action without scrolling: ${name}`).toBeLessThanOrEqual(viewport.height);
    expect(layout.choose.top - layout.tile.bottom, `the action covers no result and stays right under it: ${name}`).toBeGreaterThanOrEqual(8);
    expect(layout.choose.top - layout.tile.bottom, `the action covers no result and stays right under it: ${name}`).toBeLessThanOrEqual(24);
  }
});

const LONG = 12;
const LONG_SUMMARIES: { kind: string; action: string; exits: string[]; rows: string; options: { summary?: SessionSummaryDto; mockSummary?: MockTestSummaryDto; lessonMockSummary?: LessonMockTestSummaryDto } }[] = [
  { kind: "training", action: "kid-choose-deck", exits: [], rows: "[data-testid='kid-summary-practice'] li",
    options: { summary: { ...summary(LONG), recognition: { practicedWords: 14, firstTryWords: 2 } } } },
  { kind: "word mock test", action: "kid-mock-practice", exits: ["kid-mock-choose-deck"], rows: "[data-testid='kid-mock-solution']",
    options: { mockSummary: { sessionId, deckId, state: "completed", complete: true, taskBudget: LONG, answeredCount: LONG,
      solutions: Array.from({ length: LONG }, (_, index) => ({ taskId: mockTaskId(index), source: `słowo ${index + 1}`, target: `word-${index + 1}`,
        audioAssetId: assetId, results: [{ skill: "recall", outcome: index % 2 ? "correct" : "incorrect" }] })) } } },
  { kind: "lesson mock test", action: "kid-lesson-mock-practice", exits: ["kid-mock-choose-deck"], rows: "[data-testid='kid-lesson-mock-solution']",
    options: { lessonMockSummary: { sessionId, deckId, state: "completed", complete: true, taskBudget: LONG, answeredCount: LONG,
      solutions: Array.from({ length: LONG }, (_, index) => ({ taskId: mockTaskId(index), objectiveId: "o", titlePl: "Present Simple", exerciseType: "lesson_choice",
        prompt: `He ___ football (${index + 1}).`, childAnswer: "play", correctAnswer: "plays", outcome: index % 2 ? "correct" : "incorrect" })) } } },
];

for (const { kind, action, exits, rows, options } of LONG_SUMMARIES) for (const many of [false, true]) {
  test(`${kind}: the actions stay in reach of a long list and cover nothing at its end, ${many ? "many profiles" : "one profile"}`, async ({ page }) => {
    const mock = kind !== "training";
    await setup(page, { ...options, profiles: many ? [profile(), profile(otherChildId, "Maja")] : [profile()], tasks: [null],
      decks: [deck({ mockTestAvailable: mock, ...(kind === "lesson mock test" ? { kind: "lesson", subjectTitle: "Angielski" } : {}) })], session: session(mock ? "mock_test" : "training") });
    await page.getByTestId("kid-profile").first().click();
    await page.getByTestId(mock ? "kid-mock-start" : "kid-deck").click();
    if (mock) await page.getByTestId("kid-mock-confirm").click();
    await expect(page.locator(rows)).toHaveCount(LONG);
    const buttons = [action, ...exits, ...(many ? ["kid-switch-profile"] : [])];
    /** Buttons that are whole on screen and on top at their middle, their tops, and the lowest edge of the last row. */
    const look = () => page.evaluate(({ ids, selector }) => {
      const boxes = ids.map((id) => {
        const element = document.querySelector(`[data-testid='${id}']`)!;
        const { left, top, right, bottom } = element.getBoundingClientRect();
        return { top, whole: top >= 0 && bottom <= innerHeight && element.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)) };
      });
      const last = [...document.querySelectorAll(selector)].at(-1)!.getBoundingClientRect();
      return { hidden: ids.filter((_, index) => !boxes[index]!.whole), tops: boxes.map((box) => Math.round(box.top)), lastRow: last.bottom,
        scrollable: document.documentElement.scrollHeight - innerHeight };
    }, { ids: buttons, selector: rows });
    for (const viewport of EXIT_VIEWPORTS) {
      const name = `${viewport.width}x${viewport.height}`;
      await resizeAndSettle(page, viewport);
      await page.evaluate(() => window.scrollTo(0, 0));
      const rest = await look();
      expect(rest.scrollable, `the list is longer than the screen: ${name}`).toBeGreaterThan(200);
      expect(rest.hidden, `actions whole at rest: ${name}`).toEqual([]);
      if (viewport.height < 480) expect(Math.min(...rest.tops), `one row of actions: ${name}`).toBeGreaterThan(viewport.height - 80);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const end = await look();
      expect(end.hidden, `actions whole at the end: ${name}`).toEqual([]);
      expect(Math.min(...end.tops) - end.lastRow, `last row clear of the actions: ${name}`).toBeGreaterThanOrEqual(12);
      if (kind !== "word mock test") continue;
      // Keyboard: „Posłuchaj” of every row lands above the actions, also when tabbing back up from them.
      for (const key of ["Shift+Tab", "Tab"]) {
        await page.getByTestId(key === "Tab" ? "kid-mock-summary" : action).locator(key === "Tab" ? "h1" : "xpath=.").focus();
        for (let step = 0; step < LONG; step += 1) {
          await page.keyboard.press(key);
          const focus = await page.evaluate((id) => {
            const { top, bottom } = document.activeElement!.getBoundingClientRect();
            return { audio: document.activeElement!.matches(".kid-mock-row__audio"), top, gap: document.querySelector(`[data-testid='${id}']`)!.getBoundingClientRect().top - bottom };
          }, action);
          expect(focus.audio, `step ${step} of ${key} is a listen button: ${name}`).toBe(true);
          expect(focus.top, `step ${step} of ${key} on screen: ${name}`).toBeGreaterThanOrEqual(0);
          expect(focus.gap, `step ${step} of ${key} above the actions: ${name}`).toBeGreaterThanOrEqual(8);
        }
      }
    }
    // Low and narrow (a zoomed-in window): no room for a row, so the stack follows the list instead of covering it.
    await resizeAndSettle(page, { width: 480, height: 320 });
    await page.evaluate(() => window.scrollTo(0, 0));
    expect((await look()).hidden, "no actions over the content: 480x320").toEqual(buttons);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect((await look()).hidden, "actions whole at the end: 480x320").toEqual([]);
    const main = (await page.getByTestId(action).boundingBox())!;
    expect(Math.abs(main.x + main.width / 2 - 240), "main action centred: 480x320").toBeLessThanOrEqual(1);
  });
}

// Przerwana kartkówka ma najdłuższe napisy: „Niesprawdzone: 10.” w wyniku i „Tłumaczenie: Pominięte” w wierszu.
for (const { kind, action, options } of LONG_SUMMARIES.slice(1)) for (const rootFontSize of ["150%", "200%"]) {
  test(`${kind}: text enlarged to ${rootFontSize} fits the width and keeps every button whole`, async ({ page }, testInfo) => {
    const ended = { state: "ended" as const, complete: false, answeredCount: 2 };
    const word = options.mockSummary && { ...options.mockSummary, ...ended, solutions: options.mockSummary.solutions.map((solution, index) => ({ ...solution,
      results: (["recall", "spelling"] as const).map((skill) => ({ skill, outcome: index === 0 ? "correct" as const : index === 1 ? "incorrect" as const : skill === "recall" ? "skipped" as const : "not_tested" as const })) })) };
    const lesson = options.lessonMockSummary && { ...options.lessonMockSummary, ...ended, solutions: options.lessonMockSummary.solutions.map((solution, index) => ({ ...solution, outcome: index === 0 ? "correct" as const : index === 1 ? "incorrect" as const : "skipped" as const })) };
    await setup(page, { ...(word ? { mockSummary: word } : { lessonMockSummary: lesson! }), profiles: [profile(), profile(otherChildId, "Maja")], tasks: [null],
      decks: [deck({ mockTestAvailable: true, ...(lesson ? { kind: "lesson", subjectTitle: "Angielski" } : {}) })], session: session("mock_test") });
    await page.addStyleTag({ content: `html { font-size: ${rootFontSize}; }` });
    await page.getByTestId("kid-profile").first().click();
    await page.getByTestId("kid-mock-start").click();
    await page.getByTestId("kid-mock-confirm").click();
    await expect(page.getByTestId(action)).toBeVisible();
    for (const viewport of EXIT_VIEWPORTS) {
      const name = `${viewport.width}x${viewport.height}`;
      await resizeAndSettle(page, viewport);
      await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
      const wide = await textProblems(page.locator(".kid-screen"));
      expect(wide, name).toEqual({ scroll: 0, outside: [], broken: [] });
      for (const id of [action, "kid-mock-choose-deck", "kid-switch-profile"]) await expect(page.getByTestId(id), `${id}: ${name}`).toBeInViewport({ ratio: 0.99 });
    }
  });
}

test("a failed „Posłuchaj” in a long mock-test summary is told above the buttons, and the last row stays clear of them", async ({ page }) => {
  const words = LONG_SUMMARIES[1]!;
  await setup(page, { ...words.options, profiles: [profile(), profile(otherChildId, "Maja")], tasks: [null], decks: [deck({ mockTestAvailable: true })], session: session("mock_test") });
  await page.getByTestId("kid-profile").first().click();
  await page.getByTestId("kid-mock-start").click();
  await page.getByTestId("kid-mock-confirm").click();
  await expect(page.locator(words.rows)).toHaveCount(LONG);
  await page.route("**/mock-test-summary", (route) => route.fulfill({ status: 500, json: { code: "internal", retryable: true } }));
  for (const viewport of EXIT_VIEWPORTS) {
    const name = `${viewport.width}x${viewport.height}`;
    await resizeAndSettle(page, viewport);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator(".kid-mock-row__audio").nth(1).click();
    const alert = page.locator(".kid-screen").getByRole("alert");
    await expect(alert).toHaveText(messages.errors.internal);
    await page.evaluate(() => window.scrollTo(0, 0));
    const main = page.getByTestId("kid-mock-practice");
    for (const element of [alert, main, page.getByTestId("kid-mock-choose-deck"), page.getByTestId("kid-switch-profile")]) await expect(element, name).toBeInViewport({ ratio: 1 });
    const [message, button] = [(await alert.boundingBox())!, (await main.boundingBox())!];
    expect(message.y + message.height, `message above the buttons: ${name}`).toBeLessThanOrEqual(button.y);
    expect(button.height, `main action height: ${name}`).toBeGreaterThanOrEqual(54);
    expect(await alert.evaluate((element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    }), `message on top: ${name}`).toBe(true);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const last = (await page.locator(words.rows).last().boundingBox())!;
    expect((await alert.boundingBox())!.y - last.y - last.height, `last row clear of the message: ${name}`).toBeGreaterThanOrEqual(12);
  }
});

test("mock-test exits fit side by side, with another profile as the weakest one", async ({ page }) => {
  const mockSummary: MockTestSummaryDto = { sessionId, deckId, state: "ended", complete: false, taskBudget: 1, answeredCount: 0,
    solutions: [{ taskId, source: "kot", target: "cat", audioAssetId: null, results: [{ skill: "recall", outcome: "not_tested" }] }] };
  await setup(page, { profiles: [profile(), profile(otherChildId, "Maja")], decks: [deck({ mockTestAvailable: true })],
    session: session("mock_test", { timeRemainingSeconds: 600 }), tasks: [recallTask()], mockSummary });
  await page.getByTestId("kid-profile").first().click();
  await page.getByTestId("kid-mock-start").click();
  await expect(page.getByTestId("kid-mock-info")).toHaveText("Masz na to około 10 minut. Odpowiedzi omówimy na końcu.");
  await page.getByTestId("kid-mock-confirm").click();
  await expect(page.getByTestId("kid-instruction").locator("svg[data-avatar]")).toHaveAttribute("data-avatar", "cat");
  await page.getByTestId("kid-end").click();
  await page.getByTestId("kid-end-confirm").getByRole("button", { name: "Zakończ" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Kartkówka przerwana" })).toBeFocused();
  await expect(page.getByText("Reszta zadań jest niesprawdzona.", { exact: true })).toBeVisible();
  await expect(page.getByTestId("kid-mock-score")).toHaveText("Dobrze: 0. Niesprawdzone: 1.");
  await expect(page.locator(".kid-mock-score__stars")).toHaveCount(0);
  for (const viewport of EXIT_VIEWPORTS) {
    const name = `${viewport.width}x${viewport.height}`;
    await resizeAndSettle(page, viewport);
    const inRow = viewport.height < 480;
    // The gap under the list is seen at the end of the scroll; before it the list goes on under the actions.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const layout = await measure(page, { root: "[data-kid-screen]", list: ".kid-mock-list", practice: "[data-testid='kid-mock-practice']",
      decks: "[data-testid='kid-mock-choose-deck']", switchProfile: "[data-testid='kid-switch-profile']" });
    expect(layout.scrollWidth, `overflow: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
    expect(layout.practice.height, `practice height: ${name}`).toBeGreaterThanOrEqual(54);
    expect(layout.practice.top - layout.list.bottom, `practice is not glued to the answers: ${name}`).toBeGreaterThan(11);
    for (const [key, exit] of Object.entries({ decks: layout.decks, switchProfile: layout.switchProfile })) {
      expectInsideRoot(exit, layout.root, `${key}: ${name}`);
      if (inRow) expect(exit.left, `${key} beside practice: ${name}`).toBeGreaterThanOrEqual(layout.practice.right);
      else expect(exit.top, `${key} under practice: ${name}`).toBeGreaterThanOrEqual(layout.practice.bottom);
      expect(exit.height, `${key} height: ${name}`).toBeGreaterThanOrEqual(48);
    }
    const exitsCentre = (layout.decks.left + layout.switchProfile.right) / 2;
    if (!inRow) expect(Math.abs(exitsCentre - (layout.practice.left + layout.practice.right) / 2), `exits centred under practice: ${name}`).toBeLessThanOrEqual(1);
    expect(layout.switchProfile.left, `exits apart: ${name}`).toBeGreaterThanOrEqual(layout.decks.right);
    // Each label stays on one line (the text alone: an icon beside it has its own top).
    for (const testId of ["kid-mock-choose-deck", "kid-switch-profile"]) {
      expect(await page.getByTestId(testId).evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents([...element.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)!);
        return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
      }), `${testId} on one line: ${name}`).toBe(1);
    }
  }
  await page.getByTestId("kid-mock-choose-deck").click();
  await expect(page.getByTestId("kid-deck-card")).toBeVisible();
});

test("mock-test start fits whole, with its way back, and the button keeps its distance", async ({ page }) => {
  await setup(page, { decks: [deck({ mockTestAvailable: true })], session: session("mock_test", { timeRemainingSeconds: 600 }), tasks: [recallTask()] });
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-mock-start").click();
  await expect(page.getByTestId("kid-mock-info")).toBeVisible();
  const back = page.getByRole("button", { name: "Wróć" });
  for (const viewport of EXIT_VIEWPORTS) {
    const name = `${viewport.width}x${viewport.height}`;
    await resizeAndSettle(page, viewport);
    const layout = await measure(page, { root: "[data-kid-screen]", band: "[data-kid-header='band']", budget: "[data-testid='kid-mock-budget']",
      info: "[data-testid='kid-mock-info']", confirm: "[data-testid='kid-mock-confirm']" });
    const backBox = (await back.boundingBox())!;
    expectBandSpansRoot(layout, name);
    expect(layout.budget.top, `budget under the band: ${name}`).toBeGreaterThanOrEqual(layout.band.bottom - 1);
    expect(layout.info.top, `info under the budget: ${name}`).toBeGreaterThanOrEqual(layout.budget.bottom);
    expect(layout.confirm.top - layout.info.bottom, `start is not glued to the info: ${name}`).toBeGreaterThanOrEqual(12);
    expect(layout.confirm.height, `start height: ${name}`).toBeGreaterThanOrEqual(54);
    expect(backBox.y, `back under start: ${name}`).toBeGreaterThanOrEqual(layout.confirm.bottom);
    expect(backBox.height, `back height: ${name}`).toBeGreaterThanOrEqual(48);
    expect(backBox.y + backBox.height, `back whole without scrolling: ${name}`).toBeLessThanOrEqual(viewport.height);
  }
});

test("an answer sent after the mock test ran out of time leads to the review, not to an error", async ({ page }) => {
  await page.clock.install();
  const mockSummary: MockTestSummaryDto = { sessionId, deckId, state: "ended", complete: false, taskBudget: 1, answeredCount: 0,
    solutions: [{ taskId, source: "kot", target: "cat", audioAssetId: null, results: [{ skill: "recall", outcome: "not_tested" }] }] };
  await setup(page, { decks: [deck({ mockTestAvailable: true })], session: session("mock_test", { timeRemainingSeconds: 600 }), tasks: [recallTask()], mockSummary });
  await page.route("**/api/v1/kid/tasks/*/attempts", (route) =>
    route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ code: "conflict", retryable: false }) }));
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-mock-start").click();
  await page.getByTestId("kid-mock-confirm").click();
  await page.getByTestId("kid-input").fill("cat");
  await page.clock.fastForward(601_000);
  await page.getByTestId("kid-submit").click();
  await expect(page.getByText("Czas się skończył. Wcześniejsze odpowiedzi są zapisane.")).toBeVisible();
  await expect(page.getByTestId("kid-error")).toHaveCount(0);
});

test("on the profile screen the parent link stands clear of the speaker", async ({ page }) => {
  await setup(page, {});
  await expect(page.getByTestId("kid-parent-link")).toBeVisible();
  await resizeAndSettle(page, { width: 320, height: 640 });
  const { link, voice } = await measure(page, { link: "[data-testid='kid-parent-link']", voice: "[data-testid='kid-profile-guidance']" });
  expect(voice.left - link.right).toBeGreaterThanOrEqual(8);
});

test("text enlarged to 200% breaks no name and no points on the profile screen", async ({ page }) => {
  await setup(page, { profiles: [profile(childId, "Szymon"), { ...profile(otherChildId, "Aleksandra"), rewardPoints: 212 }] });
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  await expect(page.getByTestId("kid-profile").first()).toBeVisible();
  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 640 }]) {
    await resizeAndSettle(page, viewport);
    expect(await textProblems(page.locator(".kid-screen")), `${viewport.width}`).toEqual({ scroll: 0, outside: [], broken: [] });
  }
});

test("text enlarged to 200% breaks no name on the deck list and keeps the stars inside", async ({ page }) => {
  await setup(page, { decks: [
    deck({ title: "Zwierzęta domowe", coverVisual: { kind: "color", color: "#ff8800" }, testDate: "2027-01-12" }),
    deck({ deckId: otherDeckId, title: "Dni tygodnia" }),
  ] });
  await page.getByTestId("kid-profile").click();
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  await expect(page.getByTestId("kid-deck-card").first()).toBeVisible();
  await resizeAndSettle(page, { width: 320, height: 640 });
  expect(await textProblems(page.locator(".kid-deck-content"))).toEqual({ scroll: 0, outside: [], broken: [] });
});

test("the points of each profile stand in one line on the narrowest phone", async ({ page }) => {
  await setup(page, { profiles: [profile(childId, "Szymon"), { ...profile(otherChildId, "Aleksandra"), rewardPoints: 212 }] });
  await expect(page.getByTestId("kid-profile").first()).toBeVisible();
  await resizeAndSettle(page, { width: 320, height: 640 });
  for (const points of await page.getByTestId("kid-profile-points").all()) {
    expect(await points.evaluate((chip) => {
      const text = document.createRange();
      text.selectNodeContents(chip.lastChild!);
      return new Set([...text.getClientRects()].map((line) => Math.round(line.top))).size;
    })).toBe(1);
  }
  expect(await textProblems(page.locator(".kid-screen"))).toEqual({ scroll: 0, outside: [], broken: [] });
});

test("text enlarged to 200% breaks no word of the summary", async ({ page }) => {
  await setup(page, { tasks: [null], summary: { ...summary(), state: "completed", tasksIssued: 10, assessedTasksIssued: 8,
    independentSuccesses: { recall: 4, spelling: 2 }, recognition: { practicedWords: 8, firstTryWords: 5 } } });
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").first().click();
  await expect(page.getByTestId("kid-summary")).toBeVisible();
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await resizeAndSettle(page, viewport);
    expect(await textProblems(page.locator(".kid-summary-stats")), `${viewport.width}`).toEqual({ scroll: 0, outside: [], broken: [] });
  }
});
