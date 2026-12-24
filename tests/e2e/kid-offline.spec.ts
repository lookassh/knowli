import { expect, test, type Page } from "@playwright/test";
import type { AttemptDto, SessionDto, TaskDto } from "@learning/contracts";
import { installKidUiFixture, type KidUiFixture } from "./helpers/kid-ui-fixture";

/**
 * Krótka utrata internetu: treść zadania znika (świadoma reguła), ale to, co
 * dziecko już wpisało albo ułożyło, wraca razem z zadaniem. API zaślepione w
 * przeglądarce, sieć odcinana prawdziwym `setOffline`.
 */
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const childId = id(801);
const deckId = id(802);
const sessionId = id(803);
const session: SessionDto = {
  mode: "training", sessionId, childId, deckId, deckVersionId: id(805), policyId: "default", microphoneEnabled: false,
  state: "active", taskBudget: 8, tasksIssued: 1, assessedTasksIssued: 1, startedAt: "2026-12-23T10:00:00.000Z", resumed: false,
};
const task = (n: number, prompt: TaskDto["prompt"], exerciseType: TaskDto["exerciseType"]): TaskDto => ({
  taskId: id(n), sessionId, ordinal: 1, exerciseType, direction: null, state: "issued", prompt, remainingAssessed: 5,
});
const items = (from: number, ...texts: string[]) => texts.map((text, index) => ({ id: id(from + index), text }));
const attempt = (n: number, taskN: number, overrides: Partial<AttemptDto>): AttemptDto => ({
  attemptId: id(n), taskId: id(taskN), state: "completed", modality: "text", feedback: { kind: "great" }, taskState: "answered",
  stepId: "s1", receivedAt: "2026-12-23T10:00:01.000Z", completedAt: "2026-12-23T10:00:02.000Z", ...overrides,
});

const recall = (n = 811) => task(n, { kind: "recall", prompt: "królik" }, "recall");
const openAnswer = task(811, { kind: "lesson_open_answer", instructionPl: "Odpowiedz pełnym zdaniem.", prompt: "Czym pająk różni się od owada?", promptLocale: "pl-PL" }, "lesson_open_answer");
const reading = task(811, { kind: "reading", text: "hamster", options: items(820, "chomik", "królik", "papuga") }, "reading");
const shorten = task(811, {
  kind: "lesson_shorten", instructionPl: "Skróć odpowiedź.", prompt: "Ile nóg ma pająk?", originalAnswer: "Pająk ma osiem nóg i się go boję.",
  answerSegments: [{ text: "Pająk ma osiem nóg", state: "plain" }, { text: " i się go boję", state: "offtopic" }, { text: ".", state: "plain" }],
}, "lesson_open_answer");

const texts = (page: Page, testId: string) => page.getByTestId(testId).allTextContents();
const typed = (testId: string, text: string) => ({
  act: (page: Page) => page.getByTestId(testId).fill(text),
  read: (page: Page) => page.getByTestId(testId).inputValue(),
});

/** Każdy typ zadania z własnym szkicem: co dziecko robi i po czym poznaje swoją pracę. */
const DRAFTS: { name: string; task: TaskDto; act: (page: Page) => Promise<unknown>; read: (page: Page) => Promise<unknown> }[] = [
  { name: "słowo", task: recall(), ...typed("kid-input", "rabbi") },
  { name: "odpowiedź otwarta", task: openAnswer, ...typed("kid-lesson-input", "Pająk ma osiem nóg") },
  { name: "rachunek", task: task(811, { kind: "lesson_calculation", instructionPl: "Oblicz.", prompt: "12 km + 7 km" }, "lesson_calculation"), ...typed("kid-lesson-input", "19 k") },
  { name: "luka", task: task(811, { kind: "lesson_gap", instructionPl: "Uzupełnij lukę.", stemWithGap: "He ___ football.", hint: "play" }, "lesson_gap"), ...typed("kid-lesson-gap-input", "play") },
  { name: "skracanie", task: shorten, ...typed("kid-lesson-input", "Pająk ma osiem nóg") },
  {
    name: "litery", task: task(811, { kind: "letter_completion", prompt: "królik", fragment: "r_bb_t" }, "letter_completion"),
    act: (page) => page.getByTestId("kid-letter-input").first().fill("a"),
    read: (page) => page.getByTestId("kid-letter-input").evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value)),
  },
  {
    name: "klocki", task: task(811, { kind: "lesson_order", instructionPl: "Ułóż zdanie.", items: items(830, "football", "He", "plays") }, "lesson_order"),
    act: async (page) => { for (const word of ["He", "plays"]) await page.getByTestId("kid-lesson-order-block").filter({ hasText: word }).click(); },
    read: (page) => texts(page, "kid-lesson-order-placed"),
  },
  {
    name: "pary", task: task(811, { kind: "lesson_match", instructionPl: "Połącz w pary.", left: items(840, "dog", "cat", "fox"), right: items(850, "kot", "pies", "lis") }, "lesson_match"),
    act: async (page) => {
      await page.getByTestId("kid-lesson-match-left").filter({ hasText: "dog" }).click();
      await page.getByTestId("kid-lesson-match-right").filter({ hasText: "pies" }).click();
    },
    read: (page) => page.locator(".kid-lesson-pair .kid-lesson-block--placed").evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute("data-item-id"))),
  },
  {
    name: "grupy", task: task(811, { kind: "lesson_group", instructionPl: "Pogrupuj.", groups: items(860, "owady", "ssaki"), items: items(870, "mucha", "lis", "jeż", "osa") }, "lesson_group"),
    act: async (page) => {
      await page.getByTestId("kid-lesson-group-target").filter({ hasText: "ssaki" }).click();
      await page.getByTestId("kid-lesson-group-item").filter({ hasText: "lis" }).click();
    },
    read: (page) => texts(page, "kid-lesson-group-bin"),
  },
  {
    name: "tekst z lukami", task: task(811, { kind: "lesson_cloze", instructionPl: "Uzupełnij tekst.", segments: [{ text: "Pająk ma " }, { gapId: id(880) }, { text: " nóg, a owad " }, { gapId: id(881) }], words: items(885, "sześć", "osiem", "dwie") }, "lesson_cloze"),
    act: (page) => page.getByTestId("kid-lesson-cloze-option").filter({ hasText: "osiem" }).click(),
    read: (page) => texts(page, "kid-lesson-cloze-gap"),
  },
  {
    name: "wybrane pojęcia", task: task(811, { kind: "lesson_keywords", instructionPl: "Wybierz pojęcia.", prompt: "Czym pająk różni się od owada?", options: items(890, "osiem nóg", "ogród", "czułki", "kolor"), minSelected: 2, maxSelected: 3 }, "lesson_keywords"),
    act: async (page) => { for (const word of ["osiem nóg", "czułki"]) await page.getByTestId("kid-option").filter({ hasText: word }).click(); },
    read: (page) => page.getByTestId("kid-option").evaluateAll((options) => options.map((option) => option.getAttribute("aria-pressed"))),
  },
];

async function open(page: Page, tasks: TaskDto[], overrides: Partial<KidUiFixture> = {}, reducedMotion = true): Promise<void> {
  await page.setViewportSize({ width: 390, height: 844 });
  await installKidUiFixture(page, {
    profiles: [{ childId, displayName: "Ola", avatarKey: "fox", recordingMode: "hold" }],
    decks: [{ deckId, title: "Zwierzęta", itemCount: 6, independentlyRecalledCount: 0, testDate: null, recommended: true, mockTestAvailable: false, activeSession: null }],
    session, tasks, ...overrides,
  }, { reducedMotion });
  await page.goto("/");
}

async function enter(page: Page): Promise<void> {
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-exercise")).toBeVisible();
}

/** Ponad sekunda bez sieci, potem samoczynny powrót (zdarzenie `online`). */
async function loseConnection(page: Page, waits: boolean): Promise<void> {
  await page.context().setOffline(true);
  await expect(page.getByTestId("kid-offline").getByRole("alert")).toHaveText(`Nie ma internetu. Zaczekaj chwilę.${waits ? " Twoja odpowiedź czeka." : ""}`);
  await expect(page.getByTestId("kid-exercise")).toHaveCount(0);
  if (!await page.getByTestId("kid-end-continue").isVisible()) await expect(page.getByTestId("kid-retry")).toBeFocused();
  await page.waitForTimeout(1_200);
  await page.context().setOffline(false);
  await expect(page.getByTestId("kid-exercise")).toBeVisible();
}

const focusInTask = (page: Page) => page.evaluate(() => document.activeElement?.closest(".kid-task") !== null);

test.describe("szkic odpowiedzi po utracie internetu", () => {
  for (const draft of DRAFTS) {
    test(`${draft.name}: praca dziecka i fokus wracają do zadania`, async ({ page }) => {
      await open(page, [draft.task, draft.task]);
      await enter(page);
      const untouched = await draft.read(page);
      await draft.act(page);
      const before = await draft.read(page);
      expect(before).not.toEqual(untouched);
      await loseConnection(page, true);
      expect(await draft.read(page)).toEqual(before);
      await expect.poll(() => focusInTask(page)).toBe(true);
    });
  }

  test("serwer, który nie zdążył odpowiedzieć, nie udaje braku internetu", async ({ page }) => {
    await page.clock.install();
    await open(page, [recall(), recall()]);
    await enter(page);
    await page.getByTestId("kid-input").fill("rabbit");
    await page.route("**/api/v1/kid/tasks/*/attempts", () => new Promise(() => {}));
    const sent = page.waitForRequest("**/api/v1/kid/tasks/*/attempts");
    await page.getByTestId("kid-submit").click();
    await sent;
    await page.clock.fastForward(30_000);
    await expect(page.getByTestId("kid-offline").getByRole("alert")).toHaveText("To trwa za długo. Spróbuj jeszcze raz. Twoja odpowiedź czeka.");
    await page.getByTestId("kid-retry").click();
    await expect(page.getByTestId("kid-input")).toHaveValue("rabbit");
  });

  test("szkic nie trafia do pamięci przeglądarki", async ({ page }) => {
    await open(page, [recall(), recall()]);
    await enter(page);
    await page.getByTestId("kid-input").fill("rabbitek");
    await loseConnection(page, true);
    await expect(page.getByTestId("kid-input")).toHaveValue("rabbitek");
    expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain("rabbitek");
    await page.reload();
    await enter(page);
    await expect(page.getByTestId("kid-input")).toHaveValue("");
  });

  // Z ruchem stare zadanie wychodzi, zanim wejdzie nowe: szkic nie może przejść między nimi.
  for (const reducedMotion of [true, false]) {
    test(`następne zadanie tego samego typu zaczyna z pustym polem (${reducedMotion ? "bez ruchu" : "z ruchem"})`, async ({ page }) => {
      await open(page, [recall(), recall(), recall(812)], { attempts: [attempt(891, 811, {})] }, reducedMotion);
      await enter(page);
      await page.getByTestId("kid-input").fill("rabbit");
      await loseConnection(page, true);
      await page.getByTestId("kid-submit").click();
      await page.getByTestId("kid-next").click();
      await expect(page.locator(`[data-task-id="${id(812)}"]`)).toBeVisible();
      await expect(page.getByTestId("kid-input")).toHaveValue("");
      await expect(page.getByTestId("kid-input")).toBeFocused();
    });
  }

  test("„Spróbuj jeszcze raz” czyści pole także wtedy, gdy sieć zniknęła przy wyniku", async ({ page }) => {
    await open(page, [recall()], { attempts: [attempt(891, 811, { taskState: "issued", feedback: { kind: "incorrect" } })] });
    await enter(page);
    await page.getByTestId("kid-input").fill("rabbi");
    await page.getByTestId("kid-submit").click();
    await expect(page.getByTestId("kid-feedback")).toBeVisible();
    // Ta odpowiedź jest już sprawdzona: nic nie czeka.
    await loseConnection(page, false);
    await expect(page.getByTestId("kid-input")).toHaveValue("rabbi");
    await page.getByTestId("kid-next").click();
    await expect(page.getByTestId("kid-input")).toHaveValue("");
    await expect(page.getByTestId("kid-input")).toBeFocused();
  });

  test("zadanie z wyborem: po powrocie fokus stoi na poleceniu", async ({ page }) => {
    await open(page, [reading, reading]);
    await enter(page);
    await loseConnection(page, false);
    await expect(page.getByTestId("kid-instruction-text")).toBeFocused();
  });

  test("skracanie: po powrocie klawiatura nie zasłania zaznaczeń", async ({ page }) => {
    await open(page, [shorten, shorten]);
    await enter(page);
    await loseConnection(page, false);
    await expect(page.getByTestId("kid-instruction-text")).toBeFocused();
  });

  test("otwarte pytanie o koniec zachowuje fokus", async ({ page }) => {
    await open(page, [recall(), recall()]);
    await enter(page);
    await page.getByTestId("kid-end").click();
    await expect(page.getByTestId("kid-end-continue")).toBeFocused();
    await loseConnection(page, false);
    await page.waitForTimeout(300);
    await expect(page.getByTestId("kid-end-continue")).toBeFocused();
  });
});

for (const [mode, width, height] of [["training", 390, 844], ["mock_test", 390, 844], ["mock_test", 320, 640]] as const) {
  test(`wolny serwer po wyborze (${mode}, ${width}x${height}): komunikat bez przesuwania ekranu, a fokus zostaje na wybranej odpowiedzi`, async ({ page }) => {
    const mock = mode === "mock_test";
    await page.clock.install();
    await open(page, [reading, recall(812)], {
      session: { ...session, mode },
      decks: [{ deckId, title: "Zwierzęta", itemCount: 6, independentlyRecalledCount: 0, testDate: null, recommended: true, mockTestAvailable: mock, activeSession: null }],
      attempts: [attempt(891, 811, { modality: "choice", ...(mock ? { feedback: null, stepId: null } : {}) })],
    });
    await page.setViewportSize({ width, height });
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    let sent = 0;
    await page.route("**/api/v1/kid/tasks/*/attempts", async (route) => { sent += 1; await answered; await route.fallback(); });
    if (mock) {
      await page.getByTestId("kid-profile").click();
      await page.getByTestId("kid-mock-start").click();
      await page.getByTestId("kid-mock-confirm").click();
      await expect(page.getByTestId("kid-exercise")).toBeVisible();
    } else await enter(page);
    const rects = () => page.locator("[data-testid='kid-exercise'], [data-testid='kid-option']").evaluateAll((elements) => elements.map((element) => JSON.stringify(element.getBoundingClientRect())));
    const chosen = page.getByTestId("kid-option").first();
    await chosen.focus();
    // Od tej chwili zegar strony rusza tylko z testem: wolna maszyna nie dobije sama do 2 s.
    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1_000);
    await page.keyboard.press("Enter");
    await expect(chosen).toHaveAttribute("data-outcome", "pending");
    await page.clock.runFor(1_900);
    await expect(page.getByTestId("kid-processing")).toHaveCount(0);
    const before = await rects();
    await page.clock.runFor(200);
    await expect(page.getByTestId("kid-session-status").getByTestId("kid-processing")).toHaveText("Sprawdzam odpowiedź…");
    expect(await rects()).toEqual(before);
    await expect(chosen).toBeFocused();
    // Druga odpowiedź nie wychodzi, choć przycisk ma fokus.
    await page.keyboard.press("Enter");
    await page.clock.resume();
    answer();
    await expect(mock ? page.getByTestId("kid-input") : page.getByTestId("kid-feedback")).toBeVisible();
    await expect(page.getByTestId("kid-processing")).toHaveCount(0);
    expect(sent).toBe(1);
  });
}

test("karta braku internetu nie wygląda jak błędna odpowiedź i mówi o odpowiedzi tylko wtedy, gdy ona czeka", async ({ page }) => {
  await open(page, [reading, recall(812)], { attempts: [attempt(891, 811, { modality: "choice" })] });
  let failing = "attempts";
  await page.route("**/api/v1/kid/**", (route) => route.request().url().includes(failing) ? route.abort("failed") : route.fallback());
  await enter(page);
  const card = page.getByTestId("kid-offline");
  const waits = page.getByText("Twoja odpowiedź czeka.");
  // Wysłany wybór czeka na powtórzenie.
  await page.getByTestId("kid-option").first().click();
  await expect(waits).toBeVisible();
  const colors = await card.evaluate((element) => {
    const probe = element.appendChild(document.createElement("span"));
    const read = (token: string) => { probe.style.color = `var(${token})`; return getComputedStyle(probe).color; };
    const { backgroundColor, borderTopColor, color } = getComputedStyle(element);
    const result = { used: [backgroundColor, borderTopColor, color], error: [read("--md-sys-color-error"), read("--md-sys-color-error-container"), read("--md-sys-color-on-error-container")] };
    probe.remove();
    return result;
  });
  for (const color of colors.error) expect(colors.used).not.toContain(color);
  // Po wyniku na następne zadanie czeka ekran, nie odpowiedź.
  failing = "/next";
  await page.getByTestId("kid-retry").click();
  await page.getByTestId("kid-next").click();
  await expect(card).toBeVisible();
  await expect(waits).toHaveCount(0);
  failing = "attempts";
  await page.getByTestId("kid-retry").click();
  // „Nie pamiętam” porzuca wpisany tekst, więc on też nie czeka.
  failing = "disclosures";
  await page.getByTestId("kid-input").fill("rab");
  await page.getByTestId("kid-not-remember").click();
  await expect(card).toBeVisible();
  await expect(waits).toHaveCount(0);
});

test("nieudane wysłanie: karta jest ogłaszana, a odpowiedź i fokus wracają po ponowieniu", async ({ page }) => {
  await open(page, [recall()], { attempts: [attempt(891, 811, { taskState: "issued", feedback: { kind: "not_assessed" } })] });
  let failure: "network" | "server" | null = "network";
  await page.route("**/api/v1/kid/tasks/*/attempts", (route) => failure === "network" ? route.abort("failed")
    : failure === "server" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ code: "internal", retryable: true }) })
      : route.fallback());
  await enter(page);
  await page.getByTestId("kid-input").fill("rabbit");
  await page.getByTestId("kid-submit").click();
  await expect(page.getByTestId("kid-offline").getByRole("alert")).toHaveText("Nie ma internetu. Zaczekaj chwilę. Twoja odpowiedź czeka.");
  failure = "server";
  await page.getByTestId("kid-retry").click();
  await expect(page.getByTestId("kid-error").getByRole("alert")).toHaveText("Coś nie zadziałało. Spróbuj ponownie.");
  failure = null;
  await page.getByTestId("kid-retry").click();
  await expect(page.getByTestId("kid-feedback")).toBeVisible();
  await expect(page.getByTestId("kid-input")).toHaveValue("rabbit");
  await expect.poll(() => focusInTask(page)).toBe(true);
});

test("brak internetu przy starcie aplikacji: właściwy komunikat, ponowienie i samoczynny powrót", async ({ page }) => {
  await open(page, [recall()]);
  let offline = true;
  let reads = 0;
  await page.route("**/api/v1/kid/profiles", (route) => { reads += 1; return offline ? route.abort("internetdisconnected") : route.fallback(); });
  await page.reload();
  const alert = page.getByTestId("kid-init-error");
  await expect(alert).toHaveText("Nie ma internetu. Zaczekaj chwilę.");
  await expect(alert).toHaveAttribute("role", "alert");
  await expect(page.getByTestId("kid-retry")).toHaveText("Spróbuj jeszcze raz");
  await expect(page.getByTestId("kid-retry")).toBeFocused();
  const before = reads;
  await page.getByTestId("kid-retry").click();
  await expect.poll(() => reads).toBe(before + 1);
  await expect(alert).toBeVisible();
  offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByTestId("kid-profile")).toBeVisible();
});

test("brak internetu przy starcie sesji: ponowienie od razu otwiera ten zestaw", async ({ page }) => {
  await open(page, [recall()]);
  let offline = true;
  await page.route("**/api/v1/kid/sessions", (route) => offline ? route.abort("internetdisconnected") : route.fallback());
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-init-error")).toHaveText("Nie ma internetu. Zaczekaj chwilę.");
  offline = false;
  await page.getByTestId("kid-retry").click();
  await expect(page.getByTestId("kid-input")).toBeFocused();
});

for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 320, height: 640 }]) {
  test(`brak internetu poza zadaniem zostawia drogę wyjścia i nic nie zaczyna samo ${viewport.width}x${viewport.height}`, async ({ page }, info) => {
    await open(page, [recall()], { profiles: ["Ola", "Maja"].map((displayName, index) => ({ childId: id(801 + index * 100), displayName, avatarKey: "fox", recordingMode: "hold" as const })) });
    await page.setViewportSize(viewport);
    let offline = false;
    let starts = 0;
    await page.route("**/api/v1/kid/sessions", (route) => { starts += 1; return offline ? route.abort("internetdisconnected") : route.fallback(); });
    await page.route("**/api/v1/kid/decks?*", (route) => offline ? route.abort("internetdisconnected") : route.fallback());
    const expectActions = async (exit: string, exitText: string) => {
      await expect(page.getByTestId("kid-init-error")).toHaveText("Nie ma internetu. Zaczekaj chwilę.");
      await expect(page.getByTestId(exit)).toHaveText(exitText);
      for (const testId of ["kid-retry", exit]) {
        const box = (await page.getByTestId(testId).boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(48);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      }
      await expect(page.locator(".kid-init-error-screen .kid-primary")).toHaveCount(1);
      await expect(page.getByTestId("kid-retry")).toBeFocused();
      if (process.env.UMIEM_E2E_SCREENSHOTS === "1") await info.attach(`${exit}-${viewport.width}x${viewport.height}`, { body: await page.screenshot(), contentType: "image/png" });
    };

    await page.getByTestId("kid-profile").first().click();
    await expect(page.getByTestId("kid-deck")).toBeVisible();
    offline = true;
    await page.getByTestId("kid-deck").click();
    await expectActions("kid-back-decks", "Wróć do zestawów");
    offline = false;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.getByTestId("kid-deck")).toBeVisible();
    await page.waitForTimeout(300);
    expect(starts).toBe(1);
    offline = true;
    await page.getByTestId("kid-deck").click();
    await expectActions("kid-back-decks", "Wróć do zestawów");
    offline = false;
    await page.getByTestId("kid-back-decks").click();
    await expect(page.getByTestId("kid-deck")).toBeVisible();

    await page.getByTestId("kid-switch-profile").click();
    offline = true;
    await page.getByTestId("kid-profile").last().click();
    await expectActions("kid-switch-profile", "Zmień profil");
    await page.getByTestId("kid-switch-profile").click();
    await expect(page.getByTestId("kid-profile")).toHaveCount(2);
  });
}

const START_URL = `/kids/${childId}/learn?from=parent`;

/** Strona, której skrypty nie doszły: żaden kod aplikacji nie działa, zostaje HTML z serwera i style. */
for (const reducedMotion of [false, true]) {
  test(`utracony plik aplikacji przy starcie: „Chwilka…”, potem ponowienie${reducedMotion ? " (ograniczony ruch)" : ""}`, async ({ page }) => {
    let lost = 0;
    await page.route("**/_next/static/chunks/**", (route) => {
      if (route.request().resourceType() !== "script" || lost > 0) return route.fallback();
      lost += 1;
      return route.abort("failed");
    });
    // Bez `open`: przy ograniczonym ruchu fixture wyłącza osłonę dotknięć, a przycisk ma działać także pod nią.
    await installKidUiFixture(page, {
      profiles: [{ childId, displayName: "Ola", avatarKey: "fox", recordingMode: "hold" }], decks: [], session, tasks: [],
    }, { reducedMotion: false });
    await page.emulateMedia({ reducedMotion: reducedMotion ? "reduce" : "no-preference" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(START_URL);
    expect(lost).toBe(1);
    const entries = await page.evaluate(() => history.length);
    const pane = page.getByTestId("kid-screen-transition");
    await expect(pane.getByRole("status")).toContainText("Chwilka…");
    await expect(pane).toHaveCSS("opacity", "1");
    const retry = page.getByRole("link", { name: "Spróbuj jeszcze raz" });
    const notice = page.getByRole("alert").filter({ hasText: "Coś długo się wczytuje." });
    await expect(retry).toBeHidden();
    await expect(notice).toHaveCount(0);
    await expect(retry).toBeVisible({ timeout: 20_000 });
    await expect(notice).toBeVisible();
    const box = (await retry.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(54);
    await retry.click();
    // Adres wskazuje to dziecko, więc aplikacja otwiera od razu jego listę.
    await expect(page.getByTestId("kid-deck-screen")).toBeVisible();
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(START_URL);
    expect(await page.evaluate(() => history.length)).toBe(entries);
  });
}

test("zwykły start: kropki „Chwilka…” się ruszają, a ukrytego ponowienia nie ma", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await open(page, []);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.route("**/api/v1/kid/profiles", async (route) => { await held; await route.fallback(); });
  await page.reload();
  await expect(page.getByRole("status")).toContainText("Chwilka…");
  await expect(page.getByTestId("kid-start-stalled")).toHaveCount(0);
  const dots = page.getByTestId("kid-loading-dots").locator("span");
  await expect(dots).toHaveCount(3);
  for (const dot of await dots.all()) {
    const seen = await dot.evaluate(async (element) => {
      const values = new Set<string>();
      for (const until = performance.now() + 1_500; performance.now() < until;) {
        values.add(getComputedStyle(element).opacity);
        await new Promise(requestAnimationFrame);
      }
      return values.size;
    });
    expect(seen).toBeGreaterThan(5);
  }
  release();
  await expect(page.getByTestId("kid-profile")).toBeVisible();
});
