import { expect, test, type Page } from "@playwright/test";
import type { AttemptDto, SessionDto, TaskDto } from "@learning/contracts";
import { nextFrames } from "./helpers/kid-frame";
import { installKidUiFixture, type KidUiFixture } from "./helpers/kid-ui-fixture";

/** Mechanika ćwiczeń: zastępowanie liter, grupowanie, pola wielowierszowe, fokus i miejsce treści. API zaślepione w przeglądarce. */
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sessionId = id(903);
const session: SessionDto = {
  mode: "training", sessionId, childId: id(901), deckId: id(902), deckVersionId: id(905), policyId: "default", microphoneEnabled: false,
  state: "active", taskBudget: 8, tasksIssued: 1, assessedTasksIssued: 1, startedAt: "2026-12-23T10:00:00.000Z", resumed: false,
};
const task = (n: number, prompt: TaskDto["prompt"], exerciseType: TaskDto["exerciseType"]): TaskDto => ({
  taskId: id(n), sessionId, ordinal: 1, exerciseType, direction: null, state: "issued", prompt, remainingAssessed: 5,
});
const items = (from: number, ...texts: string[]) => texts.map((text, index) => ({ id: id(from + index), text }));
const attempt = (n: number, taskN: number, overrides: Partial<AttemptDto> = {}): AttemptDto => ({
  attemptId: id(n), taskId: id(taskN), state: "completed", modality: "text", feedback: { kind: "great" }, taskState: "answered",
  stepId: `s${n}`, receivedAt: "2026-12-23T10:00:01.000Z", completedAt: "2026-12-23T10:00:02.000Z", ...overrides,
});

const letters = task(911, { kind: "letter_completion", prompt: "królik", fragment: "r_bb_t" }, "letter_completion");
const recall = (n = 912) => task(n, { kind: "recall", prompt: "królik" }, "recall");
const reading = (n = 913) => task(n, { kind: "reading", text: "hamster", options: items(920, "chomik", "królik", "papuga") }, "reading");
const group = task(914, {
  kind: "lesson_group", instructionPl: "Pogrupuj zwierzęta.", contentLocale: "pl-PL", groups: items(930, "owady", "pajęczaki", "ssaki"),
  items: items(940, "mucha", "krzyżak", "pszczoła", "kleszcz", "nietoperz", "jeż"),
}, "lesson_group");
const STATEMENT = "My brother play football with his friends in the park every day.";
const errorFix = task(915, { kind: "lesson_error_fix", instructionPl: "Popraw błąd w zdaniu.", statement: STATEMENT }, "lesson_error_fix");
const transform = task(916, { kind: "lesson_transform", instructionPl: "Zamień zdanie na przeczenie.", statement: "My brother plays football with his friends every day." }, "lesson_transform");
const openAnswer = task(917, { kind: "lesson_open_answer", instructionPl: "Odpowiedz pełnym zdaniem.", prompt: "Czym pająk różni się od owada?", promptLocale: "pl-PL" }, "lesson_open_answer");

async function open(page: Page, viewport: { width: number; height: number }, tasks: TaskDto[], attempts: AttemptDto[] = [], overrides: Partial<KidUiFixture> = {}): Promise<void> {
  await page.setViewportSize(viewport);
  await installKidUiFixture(page, {
    profiles: [{ childId: id(901), displayName: "Ola", avatarKey: "fox", recordingMode: "hold" }],
    decks: [{ deckId: id(902), title: "Zwierzęta", itemCount: 6, independentlyRecalledCount: 0, testDate: null, recommended: true, mockTestAvailable: false, activeSession: null }],
    session, tasks, attempts, ...overrides,
  });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-exercise")).toBeVisible();
  await nextFrames(page);
}
const PHONE = { width: 390, height: 844 };

test("letters: a letter typed into a filled gap replaces it after a tap, an arrow and a second try", async ({ page }) => {
  await open(page, PHONE, [letters, letters], [attempt(990, 911, { feedback: { kind: "incorrect" }, taskState: "issued" })]);
  const gaps = page.getByTestId("kid-letter-input");
  const values = () => gaps.evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
  await page.keyboard.type("ei");
  expect(await values()).toEqual(["e", "i"]);
  await gaps.first().click();
  await page.keyboard.type("o");
  expect(await values()).toEqual(["o", "i"]);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("u");
  expect(await values()).toEqual(["u", "i"]);
  await page.getByTestId("kid-submit").click();
  await page.getByTestId("kid-next").click();
  await expect(gaps.first()).toBeFocused();
  await page.keyboard.type("a");
  expect(await values()).toEqual(["a", "i"]);
});

test("grouping: three groups and six words fit on a phone in every step, and choosing moves nothing", async ({ page }) => {
  await open(page, PHONE, [group]);
  const [targets, pool] = [page.getByTestId("kid-lesson-group-target"), page.getByTestId("kid-lesson-group-item")];
  const tops = () => page.getByTestId("kid-lesson-group").locator("button").evaluateAll((buttons) => buttons.map((button) => Math.round(button.getBoundingClientRect().top)));
  const material = page.getByTestId("kid-material");
  const allVisible = async (step: string) => {
    await nextFrames(page);
    for (const button of await page.getByTestId("kid-lesson-group").locator("button").all()) {
      await expect(button, `${step}: ${await button.textContent()}`).toBeInViewport({ ratio: 1 });
      expect((await button.boundingBox())!.height, step).toBeGreaterThanOrEqual(48);
    }
    expect(await material.evaluate((node) => node.scrollHeight - node.clientHeight), `${step}: nothing to scroll`).toBeLessThanOrEqual(1);
  };
  await expect(page.getByTestId("kid-lesson-group").locator("[aria-pressed='true']")).toHaveCount(0);
  await allVisible("start");
  const start = await tops();
  await targets.nth(1).click();
  await allVisible("active group");
  expect(await tops()).toEqual(start);
  await targets.nth(1).click();
  await pool.filter({ hasText: "krzyżak" }).click();
  await allVisible("chosen word");
  expect(await tops()).toEqual(start);
  await targets.nth(1).click();
  await expect(page.getByTestId("kid-lesson-group").locator("[aria-pressed='true']")).toHaveCount(0);
  await allVisible("one placed");
  for (const [word, nth] of [["mucha", 0], ["jeż", 2]] as const) {
    await pool.filter({ hasText: word }).click();
    await targets.nth(nth).click();
  }
  await allVisible("half placed");
});

for (const { name, shown, text } of [
  { name: "error fix", shown: errorFix, text: STATEMENT.replace("play", "plays") },
  { name: "transform", shown: transform, text: "My brother doesn't play football with his friends every day." },
  { name: "open answer", shown: openAnswer, text: "Pająk ma osiem nóg, a owad ma ich tylko sześć i zwykle ma też skrzydła." },
]) {
  test(`${name}: a long sentence is whole in the field and „Sprawdź” stays in reach above the keyboard`, async ({ page }) => {
    await open(page, PHONE, [shown]);
    const [field, check] = [page.getByTestId("kid-lesson-input"), page.getByTestId("kid-lesson-check")];
    await expect(field).toBeFocused();
    await expect(check).toBeDisabled();
    await field.fill(text);
    expect(await field.evaluate((node) => [node.scrollWidth - node.clientWidth, node.scrollHeight - node.clientHeight])).toEqual([0, 0]);
    // Wysokość okna z klawiaturą na ekranie: telefon w pionie i w poziomie.
    for (const viewport of [{ width: 390, height: 460 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport);
      await nextFrames(page);
      await expect(field).toBeFocused();
      await expect(check, `${viewport.width}x${viewport.height}`).toBeInViewport({ ratio: 1 });
      await expect(field, `${viewport.width}x${viewport.height}`).toBeInViewport({ ratio: 1 });
    }
  });
}

test("a new task takes the focus: the instruction in a choice, the field in a written task", async ({ page }) => {
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName);
  await open(page, PHONE, [reading(), recall(), reading(918)], [
    attempt(991, 913, { modality: "choice", feedback: { kind: "great" } }), attempt(992, 912),
  ]);
  await expect.poll(focused).toBe("kid-instruction-text");
  await page.getByTestId("kid-option").first().click();
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-input")).toBeVisible();
  await expect.poll(focused).toBe("kid-input");
  await page.keyboard.type("rabbit");
  await page.keyboard.press("Enter");
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-option").first()).toBeVisible();
  await expect.poll(focused).toBe("kid-instruction-text");
  expect(await page.evaluate(() => [window.scrollY, document.querySelector("[data-testid='kid-material']")!.scrollTop])).toEqual([0, 0]);
});

test("on a phone the content of a written task stands right under the instruction, like in a choice", async ({ page, context }) => {
  const gapUnderInstruction = async (target: Page, content: string) => {
    const [instruction, first] = [(await target.getByTestId("kid-instruction-text").boundingBox())!, (await target.getByTestId(content).boundingBox())!];
    return first.y - instruction.y - instruction.height;
  };
  await open(page, PHONE, [reading()]);
  const choice = await gapUnderInstruction(page, "kid-word");
  for (const [shown, content] of [[recall(), "kid-source"], [letters, "kid-source"], [openAnswer, "kid-lesson-source"], [errorFix, "kid-lesson-source"]] as const) {
    const written = await context.newPage();
    await open(written, PHONE, [shown]);
    expect(Math.abs(await gapUnderInstruction(written, content) - choice), shown.exerciseType).toBeLessThanOrEqual(1);
    await written.close();
  }
});
