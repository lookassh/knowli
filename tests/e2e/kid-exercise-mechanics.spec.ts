import { expect, test, type Locator, type Page } from "@playwright/test";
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
const pictureExposure = task(927, { kind: "picture_exposure", visual: { kind: "image", imageAssetId: id(995) }, audioAssetId: id(996) }, "exposure");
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
const LAPTOP = { width: 1024, height: 768 };
const TABLET = { width: 768, height: 1024 };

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
  // One tap answers this task, so there is no half-done state to compare.
  { name: "pointing at a word", shown: notice, box: "kid-lesson-notice", moves: [] },
]) {
  for (const viewport of [PHONE, LAPTOP, TABLET]) test(`${name}: the content stands under the instruction${moves.length > 0 ? " and keeps its place after a tap" : ""} (${viewport.width}x${viewport.height})`, async ({ page }) => {
    await open(page, viewport, [shown]);
    const top = async () => { await nextFrames(page); return (await page.getByTestId(box).first().boundingBox())!.y; };
    const instruction = (await page.getByTestId("kid-instruction").boundingBox())!;
    const start = await top();
    expect(start - instruction.y - instruction.height).toBeLessThanOrEqual(20);
    for (const testId of moves) {
      await page.getByTestId(testId).first().click();
      expect(await top(), testId).toBe(start);
    }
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

test("keyboard alone: pairs, gaps and key terms can be filled and checked with Tab and Enter", async ({ page, context }) => {
  const sent: unknown[] = [];
  context.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith("/attempts")) sent.push(request.postDataJSON()); });
  /** Tab from wherever the focus is now: a focus lost to the page would start again at the header. */
  const tabTo = async (target: Page, control: Locator, back = false) => {
    for (let step = 0; step < 12; step += 1) {
      if (await control.evaluate((node) => node === document.activeElement)) return;
      expect(await target.evaluate(() => document.activeElement !== document.body), "the focus is on a control").toBe(true);
      await target.keyboard.press(back ? "Shift+Tab" : "Tab");
    }
    await expect(control).toBeFocused();
  };
  const press = async (target: Page, control: Locator, back = false) => { await tabTo(target, control, back); await target.keyboard.press("Enter"); };
  const check = async (target: Page) => {
    await press(target, target.getByTestId("kid-lesson-check"));
    // The result takes the focus with its title; the next action follows it.
    await expect(target.locator("#kid-feedback-title")).toBeFocused();
    await tabTo(target, target.getByTestId("kid-next"));
  };

  await open(page, PHONE, [match], [attempt(994, 922, { modality: "assignment" })]);
  const [left, right] = [page.getByTestId("kid-lesson-match-left"), page.getByTestId("kid-lesson-match-right")];
  for (const [from, to] of [[0, 1], [1, 0], [2, 2]] as const) {
    await press(page, left.nth(from), from > 0);
    await press(page, right.nth(to));
  }
  await check(page);

  const gaps = await context.newPage();
  await open(gaps, PHONE, [cloze], [attempt(995, 923, { modality: "assignment" })]);
  await press(gaps, gaps.getByTestId("kid-lesson-cloze-option").filter({ hasText: "osiem" }));
  await press(gaps, gaps.getByTestId("kid-lesson-cloze-option").filter({ hasText: "sześć" }), true);
  await expect(gaps.getByTestId("kid-lesson-cloze-gap")).toContainText(["osiem", "sześć"]);
  await check(gaps);

  const terms = await context.newPage();
  await open(terms, PHONE, [keywords], [attempt(996, 926, { modality: "selection" })]);
  await press(terms, terms.getByTestId("kid-option").nth(0));
  await press(terms, terms.getByTestId("kid-option").nth(2));
  await expect(terms.getByTestId("kid-option").nth(2)).toHaveAttribute("aria-pressed", "true");
  await check(terms);

  expect(sent).toEqual([
    expect.objectContaining({ modality: "assignment", assignments: expect.arrayContaining([{ itemId: id(960), targetId: id(966) }, { itemId: id(961), targetId: id(965) }, { itemId: id(962), targetId: id(967) }]) }),
    expect.objectContaining({ modality: "assignment", assignments: expect.arrayContaining([{ itemId: id(970), targetId: id(976) }, { itemId: id(971), targetId: id(975) }]) }),
    expect.objectContaining({ modality: "selection", itemIds: [id(985), id(987)] }),
  ]);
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

for (const failed of [false, true]) {
  test(`a new word on a phone on its side: „Rozumiem” is in view${failed ? " also after a failed recording" : ""}`, async ({ page }) => {
    await open(page, { width: 844, height: 390 }, [pictureExposure]);
    if (failed) {
      await page.route("**/api/v1/media/**", (route) => route.fulfill({ status: 500, body: "" }));
      await page.getByTestId("kid-play").click();
    }
    await expect(page.getByTestId("kid-task-audio-error")).toHaveCount(failed ? 1 : 0);
    await nextFrames(page);
    await expect(page.getByTestId("kid-done")).toBeInViewport({ ratio: 1 });
    const [picture, listen] = [(await page.getByTestId("kid-illustration").boundingBox())!, (await page.getByTestId("kid-play").boundingBox())!];
    expect(picture.x + picture.width).toBeLessThanOrEqual(listen.x);
    expect(picture.height).toBeGreaterThanOrEqual(64);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
}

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

// Większy obrazek tylko bez komunikatu o nagraniu; w obu stanach „Rozumiem” jest w oknie bez przewijania.
for (const { width, height, picture: least } of [{ width: 844, height: 390, picture: 130 }, { width: 932, height: 430, picture: 170 }, { width: 667, height: 375, picture: 115 }, { width: 568, height: 320, picture: 64 }]) {
  test(`a new word in a low window: the picture uses the free height (${width}x${height})`, async ({ page }, testInfo) => {
    await open(page, { width, height }, [pictureExposure]);
    const [picture, listen, done] = ["kid-illustration", "kid-play", "kid-done"].map((testId) => page.getByTestId(testId)) as [Locator, Locator, Locator];
    expect((await picture.boundingBox())!.height).toBeGreaterThanOrEqual(least);
    await expect(done).toBeInViewport({ ratio: 1 });
    expect(await page.locator(".kid-page").evaluate((element) => element.scrollHeight - element.clientHeight), "nothing to scroll").toBeLessThanOrEqual(0);
    await page.screenshot({ path: testInfo.outputPath("new-word.png") });
    await page.route("**/api/v1/media/**", (route) => route.fulfill({ status: 500, body: "" }));
    await listen.click();
    await expect(page.getByTestId("kid-task-audio-error")).toBeVisible();
    await nextFrames(page);
    expect((await picture.boundingBox())!.height).toBe(height * 0.2);
    // 568x320: komunikat z przyciskiem i cały panel nie mieszczą się razem.
    if (height >= 375) await expect(done).toBeInViewport({ ratio: 1 });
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

// Klawiatura ekranowa zmniejsza okno: rozmiary i miejsce pola zostają, a pole i przycisk są całe.
test.describe("on-screen keyboard", () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const [width, height, keyboard] of [[390, 844, 560], [768, 1024, 560], [1366, 1024, 600], [1024, 768, 400]] as const) test(`the keyboard does not resize a written task (${width}x${height})`, async ({ page, context }) => {
    for (const [shown, content] of [[recall(), "kid-source"], [letters, "kid-source"], [errorFix, "kid-lesson-source"]] as const) {
      const written = await context.newPage();
      await open(written, { width, height }, [shown]);
      for (const field of await written.getByRole("textbox").all()) await field.fill("a");
      const parts = () => written.evaluate((testId) => {
        const frame = document.querySelector("[data-testid='kid-exercise']")!.getBoundingClientRect().top;
        return ["[data-testid='kid-instruction']", `[data-testid='${testId}']`, ".kid-exercise-frame :is(input, textarea)"].flatMap((selector) => {
          const node = document.querySelector<HTMLElement>(selector)!;
          const rect = node.getBoundingClientRect();
          return [rect.top - frame, rect.height, Number.parseFloat(getComputedStyle(node).fontSize)];
        });
      }, content);
      const before = await parts();
      await written.setViewportSize({ width, height: keyboard });
      await nextFrames(written);
      if (keyboard > 479) for (const [index, value] of (await parts()).entries()) expect(Math.abs(value - before[index]!), `${shown.exerciseType}: ${index}, ${before} → ${await parts()}`).toBeLessThanOrEqual(1);
      await expect(written.getByRole("textbox").last()).toBeInViewport({ ratio: 1 });
      await expect(written.getByTestId(shown.exerciseType.startsWith("lesson") ? "kid-lesson-check" : "kid-submit")).toBeInViewport({ ratio: 1 });
      await written.close();
    }
  });
});

for (const viewport of [PHONE, LAPTOP, TABLET]) test(`the content of a written task stands right under the instruction, before and after the answer (${viewport.width}x${viewport.height})`, async ({ page, context }) => {
  const gapUnderInstruction = async (target: Page, content: string) => {
    const [instruction, first] = [(await target.getByTestId("kid-instruction").boundingBox())!, (await target.getByTestId(content).boundingBox())!];
    return first.y - instruction.y - instruction.height;
  };
  await open(page, PHONE, [reading()]);
  const choice = await gapUnderInstruction(page, "kid-word");
  for (const [shown, content] of [[recall(), "kid-source"], [letters, "kid-source"], [openAnswer, "kid-lesson-source"], [errorFix, "kid-lesson-source"]] as const) {
    const written = await context.newPage();
    await open(written, viewport, [shown], [attempt(998, Number(shown.taskId.slice(-3)), shown.exerciseType.startsWith("lesson") ? { feedback: { kind: "incorrect", correctText: "Pająk ma osiem nóg.", hintPl: "Policz nogi." } } : {})]);
    expect(Math.abs(await gapUnderInstruction(written, content) - choice), shown.exerciseType).toBeLessThanOrEqual(1);
    const top = async () => (await written.getByTestId(content).boundingBox())!.y;
    const before = await top();
    for (const field of await written.getByRole("textbox").all()) await field.fill("a");
    const check = written.getByTestId(shown.exerciseType.startsWith("lesson") ? "kid-lesson-check" : "kid-submit");
    if (viewport === TABLET) {
      const field = async () => (await written.getByRole("textbox").last().boundingBox())!;
      const underField = async () => { const { y, height } = await field(); return (await check.boundingBox())!.y - y - height; };
      expect(await underField(), `${shown.exerciseType}: the button is right under the answer`).toBeLessThanOrEqual(80);
      // Klawiatura ekranowa obniża okno: pole stoi tam, gdzie stało, a przycisk zostaje w oknie.
      const gap = await gapUnderInstruction(written, content);
      await written.setViewportSize({ width: TABLET.width, height: 560 });
      await nextFrames(written);
      expect(Math.abs(await gapUnderInstruction(written, content) - gap), `${shown.exerciseType}: the keyboard moves the field`).toBeLessThanOrEqual(1);
      await expect(check).toBeInViewport({ ratio: 1 });
      expect(await underField(), `${shown.exerciseType}: the button does not cover the answer`).toBeGreaterThanOrEqual(0);
      await written.setViewportSize(TABLET);
      await nextFrames(written);
    }
    await check.click();
    await expect(written.getByTestId("kid-next")).toBeVisible();
    await nextFrames(written);
    expect(await top(), `${shown.exerciseType} after the answer`).toBe(before);
    await written.close();
  }
});
