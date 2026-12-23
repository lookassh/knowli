import { expect, test, type Page } from "@playwright/test";
import type { AttemptDto, SessionDto, TaskDto } from "@learning/contracts";
import { installFakeMicrophone } from "./helpers/fake-microphone";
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
const longGroup = task(919, {
  kind: "lesson_group", instructionPl: "Pogrupuj zwierzęta.", contentLocale: "pl-PL", groups: items(930, "zwierzęta z ośmioma odnóżami", "owady", "ssaki"),
  items: items(940, "krzyżak ogrodowy, czyli pająk z krzyżem", "mucha", "jeż", "osa"),
}, "lesson_group");
const order = task(921, { kind: "lesson_order", instructionPl: "Ułóż zdanie.", items: items(950, "football", "He", "plays", "every", "day") }, "lesson_order");
const match = task(922, { kind: "lesson_match", instructionPl: "Połącz w pary.", left: items(960, "dog", "cat", "fox"), right: items(965, "kot", "pies", "lis") }, "lesson_match");
const cloze = task(923, {
  kind: "lesson_cloze", instructionPl: "Uzupełnij tekst.", contentLocale: "pl-PL",
  segments: [{ text: "Pająk ma " }, { gapId: id(970) }, { text: " nóg, a owad ma ich " }, { gapId: id(971) }, { text: "." }], words: items(975, "sześć", "osiem", "dwie"),
}, "lesson_cloze");
const notice = task(925, {
  kind: "lesson_notice", instructionPl: "Dotknij czasownika z końcówką -s.",
  segments: [items(980, "She", "plays", "football")],
}, "lesson_notice");
const keywords = task(926, {
  kind: "lesson_keywords", instructionPl: "Wybierz pojęcia.", prompt: "Czym pająk różni się od owada?", options: items(985, "osiem nóg", "ogród", "czułki", "kolor"), minSelected: 2, maxSelected: 3,
}, "lesson_keywords");
const pictureRecall = task(924, { kind: "picture_recall", visual: { kind: "number", count: 4 } }, "recall");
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
  // Pierwszy element grupy staje obok jej nazwy: ani grupy, ani pula nie zmieniają miejsca.
  const [groupTops, poolTop] = [await targets.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top))), (await page.getByTestId("kid-lesson-group-pool").boundingBox())!.y];
  expect(groupTops).toEqual(start.slice(0, 3));
  expect(Math.abs(poolTop - start[3]!)).toBeLessThanOrEqual(1);
  for (const [word, nth] of [["mucha", 0], ["jeż", 2]] as const) {
    await pool.filter({ hasText: word }).click();
    await targets.nth(nth).click();
  }
  await allVisible("half placed");
});

test("grouping: a hint with long names does not push the words", async ({ page }) => {
  await open(page, PHONE, [longGroup]);
  const poolTop = async () => { await nextFrames(page); return (await page.getByTestId("kid-lesson-group-pool").boundingBox())!.y; };
  const before = await poolTop();
  await page.getByTestId("kid-lesson-group-item").first().click();
  expect(await poolTop()).toBe(before);
  await page.getByTestId("kid-lesson-group-item").first().click();
  await page.getByTestId("kid-lesson-group-target").first().click();
  expect(await poolTop()).toBe(before);
});

for (const { name, shown, box, moves } of [
  { name: "ordering", shown: order, box: "kid-lesson-order-sentence", moves: ["kid-lesson-order-block"] },
  { name: "grouping", shown: group, box: "kid-lesson-group-bin", moves: ["kid-lesson-group-target", "kid-lesson-group-item"] },
  { name: "matching", shown: match, box: "kid-lesson-match", moves: ["kid-lesson-match-left", "kid-lesson-match-right"] },
  { name: "text with gaps", shown: cloze, box: "kid-lesson-cloze-text", moves: ["kid-lesson-cloze-option"] },
  { name: "choosing key ideas", shown: keywords, box: "kid-lesson-keywords", moves: ["kid-option"] },
  { name: "pointing at a word", shown: notice, box: "kid-lesson-notice", moves: [] },
]) {
  test(`${name}: the content stands under the instruction and keeps its place after a tap`, async ({ page }) => {
    await open(page, PHONE, [shown]);
    const top = async () => { await nextFrames(page); return (await page.getByTestId(box).first().boundingBox())!.y; };
    const instruction = (await page.getByTestId("kid-instruction-text").boundingBox())!;
    const start = await top();
    expect(start - instruction.y - instruction.height).toBeLessThanOrEqual(32);
    for (const testId of moves) await page.getByTestId(testId).first().click();
    expect(await top()).toBe(start);
  });
}

test("keyboard alone: blocks and groups can be filled and checked without losing the focus", async ({ page, context }) => {
  await open(page, PHONE, [order]);
  await page.getByTestId("kid-lesson-order-block").first().focus();
  for (let placed = 1; placed <= 5; placed += 1) {
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("kid-lesson-order-placed")).toHaveCount(placed);
  }
  await expect(page.getByTestId("kid-lesson-check")).toBeFocused();

  const grouping = await context.newPage();
  await open(grouping, PHONE, [group]);
  await grouping.getByTestId("kid-lesson-group-target").first().focus();
  await grouping.keyboard.press("Enter");
  await grouping.getByTestId("kid-lesson-group-item").first().focus();
  for (let placed = 1; placed <= 6; placed += 1) {
    await grouping.keyboard.press("Enter");
    await expect(grouping.getByTestId("kid-lesson-group-member")).toHaveCount(placed);
  }
  await expect(grouping.getByTestId("kid-lesson-check")).toBeFocused();
});

test("error fix: typing continues at the end of the sentence, also after a second try", async ({ page }) => {
  await open(page, PHONE, [errorFix, errorFix], [attempt(993, 915, { feedback: { kind: "incorrect" }, taskState: "issued" })]);
  const field = page.getByTestId("kid-lesson-input");
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("enterkeyhint", "go");
  await page.keyboard.type("!");
  await expect(field).toHaveValue(`${STATEMENT}!`);
  await page.keyboard.press("Enter");
  await page.getByTestId("kid-next").click();
  await expect(field).toHaveValue(STATEMENT);
  await expect(field).toBeFocused();
  await page.keyboard.type("?");
  await expect(field).toHaveValue(`${STATEMENT}?`);
});

test("naming a picture stands in the same place with and without the microphone", async ({ page, context }) => {
  const top = async (target: Page) => (await target.locator(".kid-picture-listen").boundingBox())!.y;
  await open(page, PHONE, [pictureRecall]);
  const spoken = await context.newPage();
  await installFakeMicrophone(spoken);
  await open(spoken, PHONE, [pictureRecall], [], { session: { ...session, microphoneEnabled: true } });
  await expect(spoken.getByTestId("kid-record")).toBeVisible();
  await nextFrames(spoken);
  expect(Math.abs(await top(spoken) - await top(page))).toBeLessThanOrEqual(1);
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
