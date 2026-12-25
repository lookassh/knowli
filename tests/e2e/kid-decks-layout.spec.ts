import { expect as baseExpect, test, type Locator, type Page } from "@playwright/test";
import { kidTokenColor } from "./helpers/contrast";
import { makeDeck, openDeckScreen, sessionId } from "./helpers/kid-fixtures";
import { expectInsideRoot, measure, resizeAndSettle, textProblems } from "./helpers/kid-layout";

const expect = baseExpect.configure({ timeout: 1_500 });
test.use({ viewport: { width: 390, height: 844 } });

test("deck card actions address the same deck", async ({ page }) => {
  const decks = [makeDeck(0), makeDeck(1)];
  await openDeckScreen(page, decks);
  await page.route("**/api/v1/kid/sessions", async (route) => route.abort());
  const card = page.getByTestId("kid-deck-card").filter({ hasText: decks[1]!.title });
  const learningRequest = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/v1/kid/sessions" && request.method() === "POST");
  await card.getByRole("button", { name: "Ucz się" }).click();
  expect((await learningRequest).postDataJSON()).toMatchObject({ deckId: decks[1]!.deckId, mode: "training" });

  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  const sameCard = page.getByTestId("kid-deck-card").filter({ hasText: decks[1]!.title });
  const mockRequest = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/v1/kid/sessions" && request.method() === "POST");
  await sameCard.getByRole("button", { name: "Próbna kartkówka" }).click();
  expect((await mockRequest).postDataJSON()).toMatchObject({ deckId: decks[1]!.deckId, mode: "mock_test" });
});

test("all assigned decks render in one scrollable list in group order", async ({ page }) => {
  const decks = Array.from({ length: 4 }, (_, index) => makeDeck(index));
  const expectedOrder = [decks[0]!, decks[2]!, decks[1]!, decks[3]!];
  await openDeckScreen(page, decks);

  await expect(page.getByTestId("kid-deck-card")).toHaveCount(4);
  await expect(page.getByTestId("kid-deck-title")).toHaveText(expectedOrder.map((deck) => deck.title));
  await expect(page.getByTestId("kid-deck-meta")).toHaveText(expectedOrder.map(() => "12 słów"));
  await expect(page.getByTestId("kid-section-recommended")).toBeVisible();
  await expect(page.getByTestId("kid-section-other")).toBeVisible();
  await expect(page.getByTestId("kid-decks-next")).toHaveCount(0);
  await expect(page.getByTestId("kid-decks-previous")).toHaveCount(0);
  await expect(page.getByTestId("kid-decks-page")).toHaveCount(0);
});

test("short phone viewport reaches lower decks with microphone settings in the header", async ({ page }) => {
  const decks = [
    makeDeck(0, { recommended: true, title: "Dni tygodnia i pory roku" }),
    makeDeck(1, { recommended: true }),
    makeDeck(2, { recommended: false }),
    makeDeck(3, { recommended: false }),
  ];
  await page.setViewportSize({ width: 360, height: 640 });
  await openDeckScreen(page, decks);
  await expect(page.getByTestId("kid-deck-card")).toHaveCount(4);
  const layout = await page.evaluate(() => ({
    viewportHeight: window.innerHeight,
    documentHeight: document.documentElement.scrollHeight,
  }));
  expect(layout.documentHeight, JSON.stringify(layout)).toBeGreaterThan(layout.viewportHeight);
  await expect(page.getByTestId("kid-mic-settings")).toBeInViewport();
  const microphoneButton = await page.getByTestId("kid-mic-settings").boundingBox();
  expect(microphoneButton?.width ?? 0).toBeGreaterThanOrEqual(48);
  expect(microphoneButton?.height ?? 0).toBeGreaterThanOrEqual(48);
  await page.getByTestId("kid-mic-settings").click();
  await expect(page.getByTestId("kid-mic-toggle")).not.toBeChecked();
  await expect(page.getByTestId("kid-microphone-hint")).toBeVisible();
  await page.getByTestId("kid-mic-settings").click();

  const lastCard = page.getByTestId("kid-deck-card").filter({ hasText: decks[3]!.title });
  const lastDeckAction = lastCard.getByRole("button", { name: "Ucz się" });
  await lastDeckAction.scrollIntoViewIfNeeded();
  const actionBox = await lastDeckAction.boundingBox();
  expect(actionBox?.y ?? -1).toBeGreaterThanOrEqual(0);
  expect((actionBox?.y ?? Infinity) + (actionBox?.height ?? 0)).toBeLessThanOrEqual(640);

  // Ten test sprawdza dane żądania startu. Nie uruchamia sesji z pustą
  // kolejką zadań fixture (następny request /next nie jest tu skonfigurowany).
  await page.route("**/api/v1/kid/sessions", async (route) => route.abort());
  const learningRequest = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/v1/kid/sessions" && request.method() === "POST");
  await lastCard.getByRole("button", { name: "Ucz się" }).click();
  expect((await learningRequest).postDataJSON()).toMatchObject({ deckId: decks[3]!.deckId, mode: "training", microphoneEnabled: false });
});

test("unavailable mock test is omitted", async ({ page }) => {
  await openDeckScreen(page, [makeDeck(0, { mockTestAvailable: false })]);
  await expect(page.getByTestId("kid-deck-card")).toBeVisible();
  await expect(page.getByTestId("kid-deck-card")).toContainText("Sprawdzian: 23 paź");
  await expect(page.getByTestId("kid-mock-start")).toHaveCount(0);
});

test("long deck titles and actions remain available", async ({ page }) => {
  const title = `Słownictwo ${"bardzo-długa-nazwa-".repeat(8)}`;
  await openDeckScreen(page, [makeDeck(0, { title, mockTestAvailable: false })]);
  const card = page.getByTestId("kid-deck-card");
  await expect(card.getByTestId("kid-deck-title")).toHaveText(title);
  await expect(card.getByTestId("kid-deck-meta")).toHaveText("12 słów");
  const titleFits = await card.getByTestId("kid-deck-title").evaluate((element) => element.scrollWidth <= element.clientWidth + 1);
  expect(titleFits, "long title wraps instead of being clipped").toBe(true);
  const microphoneButton = page.getByTestId("kid-mic-settings");
  await microphoneButton.click();
  const microphonePanel = page.getByTestId("kid-mic-settings-panel");
  await expect(microphonePanel).toBeVisible();
  const panelBox = await microphonePanel.boundingBox();
  expect(panelBox!.x).toBeGreaterThanOrEqual(0);
  expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(390);
  expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(844);
  await microphoneButton.click();
  const start = card.getByRole("button", { name: "Ucz się" });
  await start.scrollIntoViewIfNeeded();
  await expect(start).toBeVisible();
});

test("empty decks and a denied microphone still offer recovery", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("umiem.micDenied", "1"));
  await openDeckScreen(page, []);
  await expect(page.getByText("Poproś rodzica o zestaw do nauki.")).toBeVisible();
  await page.getByTestId("kid-mic-settings").click();
  await expect(page.getByTestId("kid-mic-denied-hint")).toBeVisible();
  const micBottom = await page.getByTestId("kid-mic-toggle").boundingBox();
  expect(micBottom?.y ?? 0).toBeGreaterThan(0);
  await page.getByTestId("kid-mic-toggle").check();
  await expect(page.getByTestId("kid-mic-denied-hint")).toHaveCount(0);
  await expect(page.getByTestId("kid-parent-link")).toBeVisible();
});

for (const viewport of [{ width: 320, height: 640 }, { width: 430, height: 932 }, { width: 844, height: 390 }]) {
  test(`empty decks: a late audio catalogue adds the speaker without moving the other icons (${viewport.width}x${viewport.height})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    let release!: () => void;
    const catalogue = new Promise<void>((resolve) => { release = resolve; });
    await openDeckScreen(page, [], { beforeOpen: () => {
      page.setDefaultTimeout(15_000); // start czeka na katalog kilka sekund, zanim pokaże profile bez niego
      return page.route("**/api/v1/kid/ui-audio", async (route) => {
        await catalogue;
        await route.fulfill({ json: { ready: true, assets: {}, extraAssets: { ask_parent_deck: "20000000-0000-4000-8000-000000000101" } } });
      });
    } });
    await expect(page.getByTestId("kid-no-decks")).toBeVisible();
    const header = page.locator(".kid-deck-header").locator("[data-testid='kid-daily-activity'], [data-testid='kid-parent-link'], [data-testid='kid-mic-settings']");
    await expect(header).toHaveCount(3);
    const places = () => header.evaluateAll((elements) => elements.map((element) => { const { x, y, width, height } = element.getBoundingClientRect(); return [x, y, width, height].map(Math.round); }));
    const before = await places();
    release();
    await expect(page.getByTestId("kid-deck-guidance")).toBeInViewport({ ratio: 1 });
    expect(await places()).toEqual(before);
    const speaker = (await page.getByTestId("kid-deck-guidance").boundingBox())!;
    expect(Math.min(speaker.width, speaker.height)).toBeGreaterThanOrEqual(48);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test("deck cards and rows fit portrait, landscape, tablet and desktop", async ({ page }, testInfo) => {
  const longTitle = `Słownictwo ${"bardzo-długa-nazwa-".repeat(4)}`;
  const decks = [
    makeDeck(0, { recommended: true, title: "Dni tygodnia i pory roku" }),
    makeDeck(2, { recommended: false, title: longTitle, activeSession: { sessionId, mode: "training" } }),
    makeDeck(1, { recommended: false }),
    makeDeck(3, { recommended: false, testDate: null, mockTestAvailable: false }),
    makeDeck(5, { recommended: false, title: longTitle }),
  ];
  await openDeckScreen(page, decks);
  await expect(page.getByTestId("kid-deck-card")).toHaveCount(5);

  const cases = [
    { width: 360, height: 800 },
    { width: 844, height: 390 },
    { width: 820, height: 1180 },
    { width: 1440, height: 900 },
  ];
  for (const viewport of cases) {
    const name = `${viewport.width}x${viewport.height}`;
    await resizeAndSettle(page, viewport);
    const layout = await page.evaluate(() => {
      const rect = (element: Element) => {
        const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
        return { left, top, right, bottom, width, height };
      };
      return {
        innerWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        root: rect(document.querySelector("[data-kid-screen]")!),
        header: rect(document.querySelector(".kid-deck-header")!),
        cards: [...document.querySelectorAll("[data-testid='kid-deck-card']")].map((card) => ({
          ...rect(card),
          overflowX: card.scrollWidth > card.clientWidth + 1,
          buttons: [...card.querySelectorAll("button")].map((button) => ({ testId: button.dataset.testid ?? "", ...rect(button) })),
          title: (() => { const title = card.querySelector("[data-testid='kid-deck-title']")!; return title.scrollWidth > title.clientWidth + 1; })(),
        })),
      };
    });
    expect(layout.scrollWidth, `horizontal overflow: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
    expect(Math.abs(layout.header.left - layout.cards[0]!.left), `header starts with the cards: ${name}`).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.header.right - layout.cards[0]!.right), `header ends with the cards: ${name}`).toBeLessThanOrEqual(1);
    for (const [index, card] of layout.cards.entries()) {
      expectInsideRoot(card, layout.root, `card ${index}: ${name}`);
      expect(card.right, `card ${index} in viewport: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
      expect(card.overflowX, `card ${index} content overflow: ${name}`).toBe(false);
      expect(card.title, `card ${index} title clipped: ${name}`).toBe(false);
      for (const button of card.buttons) {
        expect(button.height, `card ${index} ${button.testId} height: ${name}`).toBeGreaterThanOrEqual(48);
        expect(button.width, `card ${index} ${button.testId} width: ${name}`).toBeGreaterThanOrEqual(48);
        expect(button.right, `card ${index} ${button.testId} right: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
        if (index < 2 && button.testId !== "kid-mock-start" && button.testId !== "kid-end-active-session") {
          expect(button.height, `card ${index} main action height: ${name}`).toBeGreaterThanOrEqual(54);
          const weaker = card.buttons.find((other) => other !== button);
          if (weaker) expect(button.height, `card ${index} main action is the bigger one: ${name}`).toBeGreaterThan(weaker.height);
        }
      }
    }
    // Kolumna ekranu to --kid-column-max-width: 560 px, od 840 × 480 px 720 px (1440 × 900 nie jest skalowane). Lista kart jest
    // jednokolumnowa niezależnie od szerokości, więc karty rekomendowane stoją jedna pod drugą w tej samej kolumnie.
    const columnCap = viewport.width >= 840 && viewport.height >= 480 ? 720 : 560;
    expect(Math.abs(layout.root.width - Math.min(columnCap, viewport.width)), `screen column is the token width: ${name}`).toBeLessThanOrEqual(1);
    expect(layout.cards[0]!.top, `recommended cards stack: ${name}`).toBeLessThan(layout.cards[1]!.top);
    expect(Math.abs(layout.cards[0]!.left - layout.cards[1]!.left), `recommended cards share a column: ${name}`).toBeLessThanOrEqual(1);
    if (viewport.width === 360 || viewport.width === 844) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect.poll(() => page.evaluate(() => [...document.querySelectorAll("li:has([data-testid='kid-deck-card'])")].every((item) => getComputedStyle(item).opacity === "1"))).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`decks-${name}.png`) });
    }
    const last = page.getByTestId("kid-deck-card").last();
    await last.scrollIntoViewIfNeeded();
    await expect(last, `last deck reachable: ${name}`).toBeInViewport({ ratio: 0.98 });
    await page.evaluate(() => window.scrollTo(0, 0));
  }
});

test("rows stay short: both actions share one line, and wrap on a narrow phone instead of squeezing", async ({ page }) => {
  await openDeckScreen(page, Array.from({ length: 7 }, (_, index) => makeDeck(index, { recommended: false, testDate: null })));
  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 360, height: 800 }, { width: 320, height: 640 }]) {
    const name = `${viewport.width}x${viewport.height}`;
    await resizeAndSettle(page, viewport);
    const rows = await page.getByTestId("kid-deck-card").evaluateAll((cards) => cards.map((card) => {
      const box = (selector: string) => card.querySelector(selector)!.getBoundingClientRect().toJSON() as DOMRect;
      return { height: card.getBoundingClientRect().height, right: card.getBoundingClientRect().right, start: box("[data-testid='kid-deck']"), mock: box("[data-testid='kid-mock-start']") };
    }));
    for (const { height, right, start, mock } of rows) {
      const oneLine = Math.abs(start.top - mock.top) <= 1;
      if (viewport.width >= 390) {
        expect(oneLine, `one line: ${name}`).toBe(true);
        expect(height, `row height: ${name}`).toBeLessThanOrEqual(155);
      }
      const gap = oneLine ? mock.left - start.right : mock.top - start.bottom;
      expect(gap, `actions apart: ${name}`).toBeGreaterThanOrEqual(8);
      expect(Math.min(start.height, mock.height), `targets: ${name}`).toBeGreaterThanOrEqual(48);
      expect(start.width, `start width: ${name}`).toBeGreaterThanOrEqual(130);
      expect(mock.right, `mock inside the row: ${name}`).toBeLessThanOrEqual(right - 8);
    }
  }
});

test("a list left open past the resume window stops offering the session when the page comes back", async ({ page }) => {
  const expired = makeDeck(1, { recommended: false });
  await openDeckScreen(page, [makeDeck(0), { ...expired, activeSession: { sessionId, mode: "training" } }]);
  await expect(page.getByTestId("kid-resume-session")).toBeVisible();
  await page.route("**/api/v1/kid/decks**", (route) => route.fulfill({ json: [makeDeck(0), expired] }));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByTestId("kid-resume-session")).toHaveCount(0);
  await expect(page.getByTestId("kid-deck")).toHaveCount(2);
});

test("a started deck is the first card, resumes and asks before ending, also for a reader", async ({ page }) => {
  // Kształt z serwera: zaczęty zestaw nie jest rekomendowany, a czytający nie ma `resumeOnly` (reporting/kid.ts).
  const startedDeck = makeDeck(1, { recommended: false, activeSession: { sessionId, mode: "training" } });
  await openDeckScreen(page, [makeDeck(0, { recommended: true }), startedDeck, makeDeck(2, { recommended: false })]);

  const cards = page.getByTestId("kid-deck-card");
  await expect(cards).toHaveCount(3);
  const first = cards.first();
  await expect(first).toHaveAttribute("data-deck-id", startedDeck.deckId);
  await expect(first.getByRole("heading", { name: "Zaczęte" })).toBeVisible();
  await expect(first.getByTestId("kid-mock-start")).toHaveCount(0);
  const resume = first.getByRole("button", { name: "Wznów naukę" });
  const end = first.getByRole("button", { name: "Zakończ naukę" });
  await expect(resume).toBeFocused();
  await expect(cards.nth(1).getByTestId("kid-resume-session")).toHaveCount(0);

  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1024, height: 768 }]) {
    const name = `${viewport.width}x${viewport.height}`;
    await resizeAndSettle(page, viewport);
    const resumeBox = (await resume.boundingBox())!;
    const endBox = (await end.boundingBox())!;
    expect(resumeBox.height, `resume height: ${name}`).toBeGreaterThanOrEqual(54);
    expect(endBox.height, `end height: ${name}`).toBeGreaterThanOrEqual(48);
    expect(resumeBox.height, `resume is taller than end: ${name}`).toBeGreaterThan(endBox.height);
    expect(endBox.y - (resumeBox.y + resumeBox.height), `end keeps its distance: ${name}`).toBeGreaterThanOrEqual(8);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no horizontal overflow: ${name}`).toBe(true);
    await end.click();
    const sheet = page.getByTestId("kid-end-confirm");
    await expect(sheet).toBeInViewport({ ratio: 1 });
    for (const action of ["kid-end-continue", "kid-end-confirm-end"]) {
      await expect(page.getByTestId(action), `${action}: ${name}`).toBeInViewport({ ratio: 1 });
      expect((await page.getByTestId(action).boundingBox())!.height, `${action} height: ${name}`).toBeGreaterThanOrEqual(48);
    }
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(end).toBeFocused();
    await page.evaluate(() => window.scrollTo(0, 0));
  }

  // Pusta sesja z atrapy zaraz sama by się zakończyła, a `/end` nie ma tu odpowiedzi.
  await page.route("**/api/v1/kid/sessions", (route) => route.abort());
  const resumed = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/v1/kid/sessions" && request.method() === "POST");
  await end.click();
  await page.getByTestId("kid-end-continue").click();
  expect((await resumed).postDataJSON()).toMatchObject({ deckId: startedDeck.deckId, mode: "training" });
});

test.describe("touch", () => {
  test.use({ hasTouch: true });

  /** Decks sent to POST /sessions; the request fails, so the screen after it does not matter. */
  async function countStarts(page: Page): Promise<string[]> {
    const starts: string[] = [];
    await page.route("**/api/v1/kid/sessions", async (route) => {
      starts.push((route.request().postDataJSON() as { deckId: string; mode: string }).deckId);
      await route.abort();
    });
    return starts;
  }
  const centre = async (locator: Locator) => {
    const box = (await locator.boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };

  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    for (const [kind, recommended] of [["card", true], ["row", false]] as const) {
      test(`the whole ${kind} starts learning, but not the space around the mock test (${viewport.width}x${viewport.height})`, async ({ page }) => {
        await page.setViewportSize(viewport);
        const deck = makeDeck(1, { recommended });
        await openDeckScreen(page, [deck]);
        const starts = await countStarts(page);
        const mock = page.getByTestId("kid-mock-start");
        await mock.scrollIntoViewIfNeeded();
        // The mouse lifts the card, and the button with it: measure where the clicks will find it.
        await mock.hover();
        if (recommended) await expect(page.getByRole("listitem").filter({ has: mock })).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, -4)");
        const box = (await mock.boundingBox())!;
        const [x, y] = await centre(mock);
        for (const point of [[box.x - 7, y], [box.x + box.width + 7, y], [x, box.y - 7], [x, box.y + box.height + 7]] as const) {
          // A mouse click lands exactly there; Chrome moves a finger's near miss onto the button itself.
          await page.mouse.click(...point);
        }
        await page.waitForTimeout(200);
        expect(starts, "nothing starts 7 px off the mock test button").toEqual([]);
        await expect(page.getByTestId("kid-deck-screen")).toBeVisible();

        await page.touchscreen.tap(...await centre(page.getByTestId("kid-deck-title")));
        await expect.poll(() => starts).toEqual([deck.deckId]);
      });
    }

    test(`scrolling the list with a finger on the decks starts nothing (${viewport.width}x${viewport.height})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openDeckScreen(page, Array.from({ length: 8 }, (_, index) => makeDeck(index)));
      const starts = await countStarts(page);
      const client = await page.context().newCDPSession(page);
      const [x, y] = await centre(page.getByTestId("kid-deck-title").first());
      const finger = (type: "touchStart" | "touchMove" | "touchEnd", dy: number) =>
        client.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: y - dy }] });
      await finger("touchStart", 0);
      for (let dy = 20; dy <= 160; dy += 20) await finger("touchMove", dy);
      await finger("touchEnd", 160);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
      await page.waitForTimeout(200);
      expect(starts).toEqual([]);
      await expect(page.getByTestId("kid-deck-screen")).toBeVisible();
    });
  }
});

test("microphone settings stay inside portrait, landscape, tablet and desktop viewports", async ({ page }) => {
  const viewports = [
    { width: 360, height: 640 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 768, height: 1024 },
    { width: 1280, height: 800 },
  ];

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => {
      Object.defineProperty(window, "microphonePermissionRequests", { configurable: true, writable: true, value: 0 });
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = async () => {
          (window as unknown as Window & { microphonePermissionRequests: number }).microphonePermissionRequests++;
          throw new DOMException("Unexpected microphone request", "NotAllowedError");
        };
      }
    });
    await openDeckScreen(page, [makeDeck(0), makeDeck(1)]);
    const button = page.getByTestId("kid-mic-settings");
    const buttonBox = await button.boundingBox();
    expect(buttonBox?.width ?? 0, JSON.stringify(viewport)).toBeGreaterThanOrEqual(48);
    expect(buttonBox?.height ?? 0, JSON.stringify(viewport)).toBeGreaterThanOrEqual(48);
    expect(buttonBox!.x, JSON.stringify(viewport)).toBeGreaterThanOrEqual(0);
    expect(buttonBox!.x + buttonBox!.width, JSON.stringify(viewport)).toBeLessThanOrEqual(viewport.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), JSON.stringify(viewport)).toBe(true);

    await button.focus();
    await page.keyboard.press("Enter");
    const panel = page.getByTestId("kid-mic-settings-panel");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("kid-mic-toggle").locator("input")).toBeFocused();
    expect(await page.evaluate(() => (window as unknown as Window & { microphonePermissionRequests: number }).microphonePermissionRequests)).toBe(0);
    await page.getByTestId("kid-daily-activity").click();
    await expect(panel).toHaveCount(0);
    await button.click();
    await expect(panel).toBeVisible();
    const panelBox = await panel.boundingBox();
    expect(panelBox!.x, JSON.stringify(viewport)).toBeGreaterThanOrEqual(0);
    expect(panelBox!.x + panelBox!.width, JSON.stringify(viewport)).toBeLessThanOrEqual(viewport.width);
    expect(panelBox!.y, JSON.stringify(viewport)).toBeGreaterThanOrEqual(0);
    expect(panelBox!.y + panelBox!.height, JSON.stringify(viewport)).toBeLessThanOrEqual(viewport.height);
    await page.keyboard.press("Escape");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(button).toBeFocused();
    await page.goto("/");
  }
});

test("microphone settings respect safe-area insets", async ({ page }) => {
  const viewport = { width: 844, height: 390 };
  await page.setViewportSize(viewport);
  await openDeckScreen(page, [makeDeck(0)]);
  await page.addStyleTag({ content: ".kid-ui { --kid-safe-left: 32px; --kid-safe-right: 47px; --kid-safe-top: 12px; --kid-safe-bottom: 21px; }" });

  await page.getByTestId("kid-mic-settings").click();
  const panel = page.getByTestId("kid-mic-settings-panel");
  const panelBox = await panel.boundingBox();
  expect(panelBox!.x).toBeGreaterThanOrEqual(32);
  expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(viewport.width - 47);
  expect(panelBox!.y).toBeGreaterThanOrEqual(12);
  expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(viewport.height - 21);
});

test("microphone settings remain inside a short viewport when denial details appear", async ({ page }) => {
  const viewport = { width: 360, height: 320 };
  await page.setViewportSize(viewport);
  await page.addInitScript(() => localStorage.setItem("umiem.micDenied", "1"));
  await openDeckScreen(page, [makeDeck(0)]);

  await page.getByTestId("kid-mic-settings").click();
  await expect(page.getByTestId("kid-mic-toggle")).not.toBeChecked();
  await expect(page.getByTestId("kid-mic-denied-hint")).toBeVisible();

  const panel = page.getByTestId("kid-mic-settings-panel");
  const panelBox = await panel.boundingBox();
  expect(panelBox!.y).toBeGreaterThanOrEqual(0);
  expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(viewport.height);
});

for (const siblings of [false, true]) {
  test(`the avatar stands by the greeting and pushes nothing down (${siblings ? "siblings" : "one profile"})`, async ({ page }) => {
    await openDeckScreen(page, [makeDeck(0), makeDeck(1)], { siblings });
    const rects = { root: "[data-kid-screen]", avatar: ".kid-greeting-row svg[data-avatar]", greeting: ".kid-deck-profile__text", action: "[data-testid='kid-deck']" };
    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 320, height: 640 }]) {
      const name = `${viewport.width}x${viewport.height}`;
      await resizeAndSettle(page, viewport);
      await page.evaluate(() => window.scrollTo(0, 0));
      // The cards enter from a smaller scale: measure once they are full size.
      await expect.poll(async () => (await page.getByTestId("kid-deck").first().boundingBox())?.height ?? 0, { message: name }).toBeGreaterThanOrEqual(54);
      const layout = await measure(page, rects);
      expect(layout.scrollWidth, `horizontal overflow: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
      expectInsideRoot(layout.avatar, layout.root, `avatar: ${name}`);
      expect(layout.avatar.right, `avatar before the name: ${name}`).toBeLessThanOrEqual(layout.greeting.left);
      expect(Math.abs(layout.avatar.top + layout.avatar.bottom - layout.greeting.top - layout.greeting.bottom) / 2, `beside the text: ${name}`).toBeLessThanOrEqual(2);
      if (siblings) {
        // „Zmień profil” zachowuje pełny cel: nic go nie przykrywa przy górnej ani dolnej krawędzi i nie zachodzi na sąsiadów.
        expect(await page.getByTestId("kid-switch-profile").evaluate((button) => {
          const { left, right, top, bottom, height } = button.getBoundingClientRect();
          const hit = (y: number) => button.contains(document.elementFromPoint((left + right) / 2, y));
          const bar = [...document.querySelectorAll(".kid-deck-header button, .kid-deck-header a")].filter((node) => node !== button).map((node) => node.getBoundingClientRect());
          return { tall: height >= 47.5, top: hit(top + 2), bottom: hit(bottom - 2), clear: bar.every((other) => other.top >= bottom - 0.5 || other.right <= left || other.left >= right) };
        }), `switch profile target: ${name}`).toEqual({ tall: true, top: true, bottom: true, clear: true });
      }
      expect(layout.action.bottom, `first action in the window: ${name}`).toBeLessThanOrEqual(viewport.height);
      // W oknie 320 px powitanie zawija się obok „Strefy rodzica”; akcja zostaje w oknie (wyżej).
      if (siblings && viewport.width < 360) continue;
      const hidden = await page.addStyleTag({ content: ".kid-inline-avatar { display: none !important; }" });
      expect((await measure(page, { action: rects.action, root: rects.root })).action.top, `avatar costs no height: ${name}`).toBeCloseTo(layout.action.top, 0);
      await hidden.evaluate((style) => (style as HTMLStyleElement).remove());
      expect(layout.action.height, `action height: ${name}`).toBeGreaterThanOrEqual(54);
    }
  });
}

const HEADER = { root: "[data-kid-screen]", avatar: ".kid-greeting-row svg[data-avatar]", profile: ".kid-greeting-row", parent: "[data-testid='kid-parent-link']",
  title: ".kid-deck-header h1", minutes: "[data-testid='kid-daily-activity']", speaker: "[data-testid='kid-deck-guidance']", microphone: "[data-testid='kid-mic-settings']",
  card: "[data-testid='kid-deck-card']" };

test("the header keeps two short rows: who learns with the parent link, then the title with the icons", async ({ page }) => {
  await openDeckScreen(page, [makeDeck(0), makeDeck(1)], { siblings: true });
  // `top` is the highest place the first card may start at; the old header put it at 269 px on the first phone.
  for (const { top, ...viewport } of [{ width: 385, height: 751, top: 145 }, { width: 360, height: 640, top: 135 }, { width: 740, height: 360, top: 135 }, { width: 820, height: 1180, top: 145 }]) {
    const name = `${viewport.width}x${viewport.height}`;
    await resizeAndSettle(page, viewport);
    const layout = await measure(page, HEADER);
    expect(layout.scrollWidth, `horizontal overflow: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
    expect(layout.card.top, `first card: ${name}`).toBeLessThanOrEqual(top);
    expect(layout.card.top - Math.max(layout.minutes.bottom, layout.microphone.bottom), `air above the card: ${name}`).toBeGreaterThanOrEqual(8);
    for (const part of ["title", "minutes"] as const) expect(Math.abs(layout[part].left - layout.card.left), `${part} on the card edge: ${name}`).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.microphone.right - layout.card.right), `microphone on the card edge: ${name}`).toBeLessThanOrEqual(1);
    expect(layout.parent.bottom, `parent link clear of the child's icons: ${name}`).toBeLessThanOrEqual(layout.speaker.top - 8 + 1);
    expect(layout.parent.left, `parent link clear of the profile: ${name}`).toBeGreaterThanOrEqual(layout.profile.right);
    for (const control of ["parent", "speaker", "microphone"] as const) {
      expect(Math.min(layout[control].width, layout[control].height), `${control} target: ${name}`).toBeGreaterThanOrEqual(48);
    }
    // A tap between the greeting and the parent link changes nothing: the profile button ends with its text.
    const { button, text } = await measure(page, { button: "[data-testid='kid-switch-profile']", text: ".kid-deck-profile__text" });
    expect(button.right - text.right, `profile button hugs its text: ${name}`).toBeLessThanOrEqual(10);
    expect(await textProblems(page.locator(".kid-deck-header")), name).toEqual({ scroll: 0, outside: [], broken: [] });
  }
  const muted = await kidTokenColor(page, "--kid-muted");
  expect(await page.getByTestId("kid-parent-link").evaluate((link) => {
    const { backgroundColor, borderTopColor, color } = getComputedStyle(link);
    return { backgroundColor, borderTopColor, color };
  }), "the parent link is quiet text").toEqual({ backgroundColor: "rgba(0, 0, 0, 0)", borderTopColor: "rgba(0, 0, 0, 0)", color: muted });
});

for (const siblings of [false, true]) {
  test(`the header holds a long name and text enlarged to 200% (${siblings ? "siblings" : "one profile"})`, async ({ page }) => {
    await openDeckScreen(page, [makeDeck(0)], { siblings, displayName: "Maksymilian-Aleksander Szczęsny" });
    for (const viewport of [{ width: 320, height: 640 }, { width: 360, height: 640 }, { width: 385, height: 751 }, { width: 740, height: 360 }]) for (const scale of [100, 200]) {
      const name = `${viewport.width}x${viewport.height} ${scale}%`;
      await resizeAndSettle(page, viewport);
      await page.evaluate((size) => { document.documentElement.style.fontSize = `${size}%`; }, scale);
      const layout = await measure(page, HEADER);
      expect(layout.scrollWidth, `horizontal overflow: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
      for (const part of ["avatar", "profile", "parent", "title", "minutes", "speaker", "microphone"] as const) expectInsideRoot(layout[part], layout.root, `${part}: ${name}`);
      if (scale === 200 && viewport.width < 400) expect(layout.parent.top, `parent link under the profile: ${name}`).toBeGreaterThanOrEqual(layout.profile.bottom);
      const parts = [layout.profile, layout.parent, layout.title, layout.speaker, layout.microphone];
      for (const [index, one] of parts.entries()) for (const other of parts.slice(index + 1)) {
        expect(one.right <= other.left + 1 || other.right <= one.left + 1 || one.bottom <= other.top + 1 || other.bottom <= one.top + 1, `nothing overlaps: ${name} ${JSON.stringify([one, other])}`).toBe(true);
      }
      const problems = await textProblems(page.locator(".kid-deck-header"));
      // A single long name may break inside; every other word stays whole.
      expect({ ...problems, broken: problems.broken.filter((word) => !/Maksymilian|Aleksander/.test(word)) }, name).toEqual({ scroll: 0, outside: [], broken: [] });
    }
  });
}

test("an ordinary long name stays whole beside the parent link at every text size", async ({ page }) => {
  await openDeckScreen(page, [makeDeck(0)], { siblings: true, displayName: "Maksymilian" });
  for (const width of [320, 360, 385]) for (const scale of [100, 115, 130, 140, 150, 200]) {
    await resizeAndSettle(page, { width, height: 751 });
    await page.evaluate((size) => { document.documentElement.style.fontSize = `${size}%`; }, scale);
    expect(await textProblems(page.locator(".kid-deck-header")), `${width} px, ${scale}%`).toEqual({ scroll: 0, outside: [], broken: [] });
  }
});

test("a single profile has no switch profile action on the deck screen", async ({ page }) => {
  await openDeckScreen(page, [makeDeck(0)]);
  await expect(page.getByTestId("kid-deck-card")).toBeVisible();
  await expect(page.getByTestId("kid-switch-profile")).toHaveCount(0);
});

test("switch profile on the deck screen fits every viewport and returns to profiles without starting a session", async ({ page }) => {
  const sessionPosts: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/v1/kid/sessions" && request.method() === "POST") sessionPosts.push(request.url());
  });
  await openDeckScreen(page, [makeDeck(0), makeDeck(1)], { siblings: true });
  const action = page.getByTestId("kid-switch-profile");
  await expect(action).toHaveAccessibleName("Cześć, Szymon! Zmień profil");

  for (const viewport of [{ width: 360, height: 800 }, { width: 844, height: 390 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
    const name = `${viewport.width}x${viewport.height}`;
    await resizeAndSettle(page, viewport);
    await page.evaluate(() => window.scrollTo(0, 0));
    // The screen enters from 0.98 scale: measure once it is full size.
    await expect.poll(async () => (await action.boundingBox())?.height ?? 0, { message: name }).toBeGreaterThanOrEqual(48);
    const layout = await measure(page, { root: "[data-kid-screen]", action: "[data-testid='kid-switch-profile']" });
    expect(layout.scrollWidth, `horizontal overflow: ${name}`).toBeLessThanOrEqual(layout.innerWidth);
    expect(layout.action.width, `action width: ${name}`).toBeGreaterThanOrEqual(48);
    expectInsideRoot(layout.action, layout.root, `action: ${name}`);
    expect(layout.action.top, `action top: ${name}`).toBeGreaterThanOrEqual(0);
  }

  await action.click();
  await expect(page.getByRole("heading", { name: "Kto się dziś uczy?" })).toBeVisible();
  await expect(page.getByTestId("kid-profile")).toHaveCount(2);
  expect(sessionPosts).toEqual([]);
});
