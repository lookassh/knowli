import { expect, test, type Page } from "@playwright/test";
import type { KidDeckDto, KidProfileDto, SessionDto } from "@learning/contracts";
import { baseFixture, childId, deckId, recallFixture, sessionId } from "./helpers/kid-fixtures";
import { installKidUiFixture, type KidUiFixture } from "./helpers/kid-ui-fixture";
import { endSessionFromHeader } from "./helpers/kid-session";

/** The system "Back" (phone gesture, browser button) in the child's app: one level up instead of out of the app. */

const otherDeckId = "10000000-0000-4000-8000-000000000012";
const [olaProfile] = baseFixture().profiles as [KidProfileDto];
const maja: KidProfileDto = { ...olaProfile, childId: "10000000-0000-4000-8000-000000000011", displayName: "Maja" };
const started = { sessionId, mode: "training" as const };

function deck(overrides: Partial<KidDeckDto> = {}): KidDeckDto {
  return { ...baseFixture().decks[0]!, ...overrides };
}

/** Opens the app the way a child gets there: from another page, so that leaving the app is visible. */
async function open(page: Page, overrides: Partial<KidUiFixture> = {}, path = "/") {
  const fixture: KidUiFixture = {
    ...recallFixture(),
    summary: { sessionId, state: "ended", tasksIssued: 1, assessedTasksIssued: 1, endedAt: "2026-10-11T10:01:00.000Z",
      independentSuccesses: { recall: 0, spelling: 0 }, practiceItems: [] },
    ...overrides,
  };
  await installKidUiFixture(page, fixture);
  const requests = { end: 0, navigation: [] as string[] };
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() === "POST" && url.pathname.endsWith("/end")) requests.end += 1;
    if (request.isNavigationRequest() || url.searchParams.has("_rsc")) requests.navigation.push(url.pathname + url.search);
  });
  await page.route("**/before", (route) => route.fulfill({ contentType: "text/html", body: "<h1>Poprzednia strona</h1>" }));
  await page.goto("/before");
  await page.goto(path);
  requests.navigation.length = 0;
  return { fixture, requests };
}

const historyLength = (page: Page) => page.evaluate(() => history.length);
const sheet = (page: Page) => page.getByTestId("kid-end-confirm");
const deckScreen = (page: Page) => page.getByTestId("kid-deck-screen");

/**
 * Whether the app's own entry is on top. The adapter puts it back (or takes it away) a few milliseconds after Back or
 * a tap: no finger is faster, but the next `goBack` of a test is.
 */
async function expectGuard(page: Page, present: boolean) {
  await expect.poll(() => page.evaluate(() => (history.state as { umiemBack?: boolean } | null)?.umiemBack === true)).toBe(present);
}

/** Back that keeps the child in the app. */
async function backAndStay(page: Page) {
  await page.goBack();
  await expectGuard(page, true);
}

async function expectLeft(page: Page) {
  await expect(page.getByRole("heading", { name: "Poprzednia strona" })).toBeVisible();
}

async function openDecks(page: Page) {
  await page.getByTestId("kid-profile").first().click();
  await expect(deckScreen(page)).toBeVisible();
}

async function openLearning(page: Page) {
  await openDecks(page);
  await page.getByTestId("kid-deck").first().click();
  await expect(page.getByTestId("kid-input")).toBeVisible();
}

test("the profile screen lets Back leave the app", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("kid-profile")).toBeVisible();
  await page.goBack();
  await expectLeft(page);
});

test("the deck list with one profile lets Back leave the app", async ({ page }) => {
  await open(page);
  await openDecks(page);
  await page.goBack();
  await expectLeft(page);
});

test("the deck list with more profiles goes back to the profiles, then out", async ({ page }) => {
  const { requests } = await open(page, { profiles: [olaProfile, maja] });
  await openDecks(page);
  await page.goBack();
  await expect(page.getByTestId("kid-profile")).toHaveCount(2);
  // The browser's Forward has nothing to show and must not cost an extra Back.
  await page.goForward();
  await expect(page.getByTestId("kid-profile")).toHaveCount(2);
  await expectGuard(page, false);
  expect(requests.navigation).toEqual([]);
  await page.goBack();
  await expectLeft(page);
});

test("in learning Back asks about the end and the next Back closes the question, with the answer kept", async ({ page }) => {
  const { requests } = await open(page);
  const before = await historyLength(page);
  await openLearning(page);
  await page.getByTestId("kid-input").fill("ca");
  for (let round = 0; round < 3; round += 1) {
    await backAndStay(page);
    await expect(sheet(page)).toBeVisible();
    await backAndStay(page);
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.getByTestId("kid-input")).toHaveValue("ca");
  }
  expect(await historyLength(page)).toBe(before + 1);
  expect(requests).toEqual({ end: 0, navigation: [] });

  // ✕ and Back lead to the same question.
  await backAndStay(page);
  await page.getByTestId("kid-end-continue").click();
  await page.getByTestId("kid-end").click();
  await expect(sheet(page)).toBeVisible();
  await backAndStay(page);
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByTestId("kid-input")).toHaveValue("ca");
});

test("a quick double Back in learning ends where it started", async ({ page }) => {
  const { requests } = await open(page, { profiles: [olaProfile, maja] });
  await openLearning(page);
  // The question lives for one tenth of a second: the page itself notes that it opened.
  await page.evaluate(() => {
    const seen = window as unknown as { sheets: number };
    seen.sheets = 0;
    let open = false;
    new MutationObserver(() => {
      const now = document.querySelector("[data-testid='kid-end-confirm']") !== null;
      if (now && !open) seen.sheets += 1;
      open = now;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.goBack();
  // As fast as a finger can repeat the gesture; `goBack` alone would press again within a few milliseconds.
  await page.waitForTimeout(100);
  await page.goBack();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByTestId("kid-input")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { sheets: number }).sheets)).toBe(1);
  expect(requests).toEqual({ end: 0, navigation: [] });
});

test("the mock-test start screen goes back to the deck list and cancels the mock test once", async ({ page }) => {
  const { requests } = await open(page, {
    decks: [deck({ mockTestAvailable: true })],
    session: { ...baseFixture().session, mode: "mock_test", tasksIssued: 0, assessedTasksIssued: 0 } as SessionDto,
  });
  await openDecks(page);
  await page.getByTestId("kid-mock-start").click();
  await expect(page.getByTestId("kid-mock-confirm")).toBeVisible();
  // The end request takes a while: further Backs wait for it.
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/end", async (route) => { await gate; await route.fallback(); });
  await backAndStay(page);
  await backAndStay(page);
  await expect(page.getByTestId("kid-mock-confirm")).toBeVisible();
  release();
  await expect(deckScreen(page)).toBeVisible();
  expect(requests).toEqual({ end: 1, navigation: [] });
});

test("the summary goes back to the deck list, then out", async ({ page }) => {
  await open(page);
  await openLearning(page);
  await endSessionFromHeader(page);
  await expect(page.getByTestId("kid-summary")).toBeVisible();
  await page.goBack();
  await expect(deckScreen(page)).toBeVisible();
  await expectGuard(page, false);
  await page.goBack();
  await expectLeft(page);
});

test("the mock-test summary goes back to the deck list", async ({ page }) => {
  await open(page, {
    decks: [deck({ mockTestAvailable: true })],
    session: { ...baseFixture().session, mode: "mock_test" } as SessionDto,
    mockSummary: { sessionId, deckId, state: "ended", complete: false, taskBudget: 1, answeredCount: 0, solutions: [] },
  });
  await openDecks(page);
  await page.getByTestId("kid-mock-start").click();
  await page.getByTestId("kid-mock-confirm").click();
  await endSessionFromHeader(page);
  await expect(page.getByTestId("kid-mock-summary")).toBeVisible();
  await page.goBack();
  await expect(deckScreen(page)).toBeVisible();
});

test("the conflict screen goes back to the deck list without ending any session", async ({ page }) => {
  const { requests } = await open(page, { decks: [deck({ activeSession: started }), deck({ deckId: otherDeckId, title: "Pory roku" })] });
  await page.route("**/api/v1/kid/sessions", (route) =>
    route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ code: "conflict", retryable: false }) }));
  await openDecks(page);
  await page.getByRole("button", { name: "Ucz się: Pory roku" }).click();
  await expect(page.getByTestId("kid-conflict-info")).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("kid-resume-session")).toBeVisible();
  expect(requests).toEqual({ end: 0, navigation: [] });
});

test("a failed start goes back to the deck list", async ({ page }) => {
  await open(page);
  await page.route("**/api/v1/kid/sessions", (route) => route.abort("failed"));
  await openDecks(page);
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-init-error")).toBeVisible();
  await page.goBack();
  await expect(deckScreen(page)).toBeVisible();
});

test("a child whose decks did not load goes back to the profiles, not to the previous child's decks", async ({ page }) => {
  await open(page, { profiles: [olaProfile, maja] });
  const asked: string[] = [];
  let offline = false;
  await page.route("**/api/v1/kid/decks?*", (route) => {
    asked.push(new URL(route.request().url()).searchParams.get("childId")!);
    return offline ? route.abort("internetdisconnected") : route.fallback();
  });
  await openDecks(page);
  await page.getByTestId("kid-switch-profile").click();
  offline = true;
  await page.getByTestId("kid-profile").nth(1).click();
  await expect(page.getByTestId("kid-init-error")).toBeVisible();
  offline = false;
  await page.goBack();
  await expect(page.getByTestId("kid-profile")).toHaveCount(2);
  expect(asked).toEqual([olaProfile.childId, maja.childId]);
});

test("with one profile and no network Back leaves the app instead of looping on the error", async ({ page }) => {
  await open(page);
  await openDecks(page);
  await page.route("**/api/v1/kid/**", (route) => route.abort("internetdisconnected"));
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-back-decks")).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("kid-back-decks")).toHaveCount(0);
  await expect(page.getByTestId("kid-init-error")).toBeVisible();
  await expectGuard(page, false);
  await page.goBack();
  await expectLeft(page);
});

test("Back does nothing while the session or its task is loading", async ({ page }) => {
  await open(page, { profiles: [olaProfile, maja] });
  const gates: (() => void)[] = [];
  for (const path of ["**/api/v1/kid/sessions", "**/next"]) {
    const gate = new Promise<void>((resolve) => { gates.push(resolve); });
    await page.route(path, async (route) => { await gate; await route.fallback(); });
  }
  await openDecks(page);
  await page.getByTestId("kid-deck").first().click();
  await expect(page.getByTestId("kid-loading-dots")).toBeVisible();
  await backAndStay(page);
  await backAndStay(page);
  await expect(page.getByTestId("kid-loading-dots")).toBeVisible();
  gates[0]!();
  await expect(page.getByTestId("kid-loading-step")).toBeVisible();
  await backAndStay(page);
  await expect(sheet(page)).toHaveCount(0);
  gates[1]!();
  await expect(page.getByTestId("kid-input")).toBeVisible();
  await backAndStay(page);
  await expect(sheet(page)).toBeVisible();
});

for (const profiles of [[olaProfile], [olaProfile, maja]]) {
  test(`Back closes the end question of the deck list (${profiles.length} profiles)`, async ({ page }) => {
    const { requests } = await open(page, { profiles, decks: [deck({ activeSession: started })] });
    await openDecks(page);
    await page.getByTestId("kid-end-active-session").click();
    await expect(sheet(page)).toBeVisible();
    await page.goBack();
    await expect(sheet(page)).toHaveCount(0);
    await expect(deckScreen(page)).toBeVisible();
    await expect(page.getByTestId("kid-end-active-session")).toBeFocused();
    await expectGuard(page, profiles.length > 1);
    expect(requests).toEqual({ end: 0, navigation: [] });
    await page.goBack();
    if (profiles.length > 1) await expect(page.getByTestId("kid-profile")).toHaveCount(2);
    else await expectLeft(page);
  });
}

test("a reload in a session does not add history entries and one Back leaves the profile screen", async ({ page }) => {
  await open(page);
  const before = await historyLength(page);
  await openLearning(page);
  for (let round = 0; round < 2; round += 1) {
    await page.reload();
    await expect(page.getByTestId("kid-profile")).toBeVisible();
    await openLearning(page);
    expect(await historyLength(page)).toBe(before + 1);
  }
  await backAndStay(page);
  await expect(sheet(page)).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("kid-profile")).toBeVisible();
  await expectGuard(page, false);
  await page.goBack();
  await expectLeft(page);
});

test("repeated deck, learning and summary rounds keep one history entry", async ({ page }) => {
  await open(page, { profiles: [olaProfile, maja] });
  const before = await historyLength(page);
  await openDecks(page);
  for (let round = 0; round < 3; round += 1) {
    await page.getByTestId("kid-deck").first().click();
    await expect(page.getByTestId("kid-input")).toBeVisible();
    await endSessionFromHeader(page);
    await expect(page.getByTestId("kid-summary")).toBeVisible();
    if (round === 1) await page.goBack();
    else await page.getByTestId("kid-choose-deck").click();
    await expect(deckScreen(page)).toBeVisible();
    await page.getByTestId("kid-switch-profile").click();
    await openDecks(page);
    expect(await historyLength(page)).toBe(before + 1);
  }
  await page.getByTestId("kid-switch-profile").click();
  await expect(page.getByTestId("kid-profile")).toHaveCount(2);
  await expectGuard(page, false);
  await page.goBack();
  await expectLeft(page);
});

test("after a visit in the parent zone Back works as before in both places", async ({ page }) => {
  const reached: string[] = [];
  await page.route("**/api/v1/parent/**", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/parent/login") return route.fulfill({ json: { authenticated: false, setupRequired: false } });
    reached.push(pathname);
    return route.abort("failed");
  });
  await open(page, { profiles: [olaProfile, maja] }, "/parent");
  await page.getByTestId("to-learning").click();
  await openDecks(page);
  await page.getByTestId("kid-parent-link").click();
  await expect(page.getByTestId("auth-secret")).toBeVisible();
  await page.goBack();
  // The browser either restores the page as it was left or loads it again.
  await expect(page.getByTestId("kid-profile").first().or(deckScreen(page))).toBeVisible();
  if (await deckScreen(page).isVisible()) await page.goBack();
  await expect(page.getByTestId("kid-profile")).toHaveCount(2);
  await openLearning(page);
  await backAndStay(page);
  await expect(sheet(page)).toBeVisible();
  await backAndStay(page);
  await expect(sheet(page)).toHaveCount(0);
  await endSessionFromHeader(page);
  await page.getByTestId("kid-switch-profile").click();
  await expect(page.getByTestId("kid-profile")).toHaveCount(2);
  await expectGuard(page, false);
  await page.goBack();
  await expect(page.getByTestId("auth-secret")).toBeVisible();
  // The parent zone asked only whether somebody is signed in, and the browser answered.
  expect(reached).toEqual([]);
});

test("a direct link to a profile adds its entry only after the first tap", async ({ page }) => {
  const { requests } = await open(page, { profiles: [olaProfile, maja] }, `/kids/${childId}/learn`);
  await expect(deckScreen(page)).toBeVisible();
  const before = await historyLength(page);
  await page.getByRole("heading", { level: 1 }).click();
  await expect.poll(() => historyLength(page)).toBe(before + 1);
  await page.goBack();
  await expect(page.getByTestId("kid-profile")).toHaveCount(2);
  await expectGuard(page, false);
  // The only dynamic route of the child's app: moving between its two entries fetches nothing.
  expect(requests.navigation).toEqual([]);
  await page.goBack();
  await expectLeft(page);
});
