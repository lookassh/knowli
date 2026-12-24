import { expect, test, type Page } from "@playwright/test";
import type { AttemptDto, SessionDto, TaskDto } from "@learning/contracts";
import { nextFrames } from "./helpers/kid-frame";
import { installKidUiFixture, type KidUiFixture } from "./helpers/kid-ui-fixture";

/** Zwierzak z profilu dziecka i dymek z poleceniem. API zaślepione w przeglądarce. */
test.use({ hasTouch: true, isMobile: true });

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const items = (from: number, ...texts: string[]) => texts.map((text, index) => ({ id: id(from + index), text }));
const task = (n: number, prompt: TaskDto["prompt"], exerciseType = prompt.kind as TaskDto["exerciseType"]): TaskDto => ({
  taskId: id(n), sessionId: id(3), ordinal: n, exerciseType, direction: null, state: "issued", prompt, remainingAssessed: 5,
});
const reading = task(11, { kind: "reading", text: "hamster", options: items(100, "królik", "chomik", "papuga", "żółw") });
const recall = task(12, { kind: "recall", prompt: "królik" });
const colours = task(13, { kind: "picture_listening", audioAssetId: id(900), options: ["#ffff00", "#ff00ff", "#00ffff", "#ff8800"].map((color, index) => ({ id: id(110 + index), labelPl: `Kolor ${index + 1}`, visual: { kind: "color", color } })) }, "listening");
const naming = task(14, { kind: "picture_recognition", visual: { kind: "image", imageAssetId: id(901) }, source: "banan", options: items(120, "apple", "banana", "pear", "orange") });
const longChoice = (length: number) => task(16, { kind: "lesson_choice", instructionPl: "Wybierz formę czasownika do zdania. ".repeat(4).slice(0, length), stem: "She ___ to school.", options: items(130, "go", "goes", "going") });
const longWriting = task(17, { kind: "lesson_error_fix", instructionPl: "Znajdź błąd w tym zdaniu i napisz całe zdanie jeszcze raz.", statement: "He play football." });
const question = task(15, { kind: "lesson_choice", instructionPl: "Wybierz formę czasownika do zdania.", stem: "She ___ to school.", options: items(130, "go", "goes", "going"), questionAudioAssetId: id(903) });

async function open(page: Page, tasks: TaskDto[], canRead = true, extra: Partial<KidUiFixture> = {}): Promise<void> {
  const session: SessionDto = {
    mode: "training", sessionId: id(3), childId: id(1), deckId: id(2), deckVersionId: id(4), policyId: "default", microphoneEnabled: false, canRead,
    state: "active", taskBudget: 8, tasksIssued: 1, assessedTasksIssued: 1, startedAt: "2026-12-24T10:00:00.000Z", resumed: false,
  };
  await installKidUiFixture(page, {
    profiles: [{ childId: id(1), displayName: "Ola", avatarKey: "owl", recordingMode: "toggle", canRead }],
    decks: [{ deckId: id(2), title: "Zwierzęta", itemCount: 6, independentlyRecalledCount: 0, testDate: null, recommended: true, mockTestAvailable: false, activeSession: null }],
    session, tasks, uiAudio: { ready: true, assets: {}, extraAssets: { recognition: id(902) } },
    attempts: tasks.map(({ taskId }, index): AttemptDto => ({
      attemptId: id(50 + index), taskId, state: "completed", modality: "choice", feedback: { kind: "incorrect" }, taskState: "answered",
      stepId: `s${index}`, receivedAt: "2026-12-24T10:00:01.000Z", completedAt: "2026-12-24T10:00:02.000Z",
    })),
    ...extra,
  });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-exercise")).toBeVisible();
}

async function resize(page: Page, size: string): Promise<void> {
  const [width, height] = size.split("x").map(Number) as [number, number];
  await page.setViewportSize({ width, height });
  await expect.poll(() => page.evaluate(() => `${innerWidth}x${innerHeight}`)).toBe(size);
  await nextFrames(page);
}

for (const [name, shown, sizes] of [
  ["a choice", reading, { "390x844": 64, "390x839": 48, "390x664": 48, "320x640": 0, "844x390": 48, "1080x735": 48, "1024x767": 48, "1024x768": 72, "768x1024": 96 }],
  // Klawiatura zmniejsza okno, więc rozmiar przy pisaniu nie zależy od wysokości.
  ["writing", recall, { "390x844": 48, "390x560": 48, "768x1024": 72, "768x560": 72, "1366x600": 72 }],
  ["listening to pictures", colours, { "390x844": 64, "768x1024": 72 }],
  // Na wysokim telefonie obok zwierzaka jest miejsce; przy pisaniu decyduje sama długość, bo okno zmniejsza klawiatura.
  ["a choice with an instruction of 100 characters", longChoice(100), { "390x844": 64, "390x840": 64, "390x839": 0, "768x1024": 96 }],
  ["a choice with an instruction of 101 characters", longChoice(101), { "390x844": 0, "844x390": 0, "768x1024": 96 }],
  ["writing with an instruction of 58 characters", longWriting, { "390x844": 0, "390x560": 0, "768x1024": 72 }],
] as const) test(`the pet of the profile stands by the instruction: ${name}`, async ({ page }) => {
  await open(page, [shown]);
  const pet = page.locator("[data-testid='kid-instruction'] > .kid-exercise-instruction-icon");
  await expect(pet.locator("svg")).toHaveAttribute("data-avatar", "owl");
  for (const [size, side] of Object.entries(sizes)) {
    await resize(page, size);
    const box = await pet.boundingBox();
    expect([box?.width ?? 0, box?.height ?? 0], size).toEqual([side, side]);
  }
});

for (const kind of ["lesson_short_answer", "lesson_story_question"] as const) test(`a question in the bubble is as big as a lesson sentence only while it takes two lines: ${kind}`, async ({ page }) => {
  const questions = ["Does Sam ride?", "Does your brother play tennis?", "Dlaczego Kuba nie pojechał w sobotę rowerem?", "Dlaczego najstarsza siostra Kuby nie chciała pojechać z nim rowerem nad jezioro w ostatnią sobotę?",
    "Dlaczego najstarsza siostra Kuby nie chciała pojechać z nim nowym rowerem nad jezioro w ostatnią sobotę wakacji, chociaż od rana świeciło słońce i było ciepło?"];
  for (const [index, text] of questions.entries()) {
    const shown = await page.context().newPage();
    await open(shown, [task(20, kind === "lesson_short_answer" ? { kind, question: text, options: items(130, "Tak.", "Nie.") } : { kind, question: text, options: items(130, "Tak.", "Nie.", "Nie wiem."), story: { sentences: ["Kuba ma rower.", "Lubi jeździć."] } })]);
    for (const [size, instruction, most] of [["390x844", 19, 26], ["768x1024", 24, 34], ["1024x768", 24, kind === "lesson_short_answer" ? 28 : 24]] as const) {
      await resize(shown, size);
      const [font, lines] = await shown.getByTestId("kid-instruction-text").evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return [Number.parseFloat(getComputedStyle(node).fontSize), new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size] as const;
      });
      const details = `${text} (${size}): ${font} px, ${lines} lines`;
      expect(font, details).toBeGreaterThanOrEqual(16.8);
      expect(font, details).toBeLessThanOrEqual(most);
      if (lines > 2) expect(font, details).toBeLessThanOrEqual(instruction);
      if (index === 0) expect(font, details).toBe(most);
      // Bardzo długie maleje jak polecenie: inaczej zajmowałoby ponad cztery wiersze.
      if (index === questions.length - 1 && size !== "1024x768") expect(font, details).toBeLessThan(instruction);
    }
    await shown.close();
  }
});

test.describe("mouse", () => {
  test.use({ hasTouch: false, isMobile: false });

  // W pikselach CSS przed skalą okna (`--kid-zoom`).
  for (const [name, shown, sizes] of [
    ["a choice", reading, { "1920x1080": 56, "1280x800": 48, "1366x650": 48, "700x600": 48, "700x800": 48 }],
    ["writing", recall, { "1920x1080": 56, "1366x900": 56, "1366x650": 56, "1366x400": 56, "844x390": 48, "700x600": 56, "700x800": 56 }],
  ] as const) test(`the pet in a computer window: ${name}`, async ({ page }) => {
    await open(page, [shown]);
    for (const [size, side] of Object.entries(sizes)) {
      await resize(page, size);
      expect(await page.locator(".kid-exercise-instruction-icon").evaluate((pet) => Number.parseFloat(getComputedStyle(pet).width)), size).toBeCloseTo(side, 1);
    }
  });
});

test.describe("large monitor", () => {
  test.use({ hasTouch: false, isMobile: false });

  test("the window scale does not enlarge the word and the answers a second time", async ({ page }) => {
    await open(page, [reading]);
    await resize(page, "3440x1440");
    const [zoom, word, option] = await page.evaluate(() => {
      const scale = Number(getComputedStyle(document.querySelector(".kid-page")!).getPropertyValue("--kid-zoom"));
      return [scale, ...[".kid-word", "[data-testid='kid-option']"].map((selector) => Number.parseFloat(getComputedStyle(document.querySelector(selector)!).fontSize) * scale)] as [number, number, number];
    });
    expect(zoom).toBeCloseTo(1.6, 2);
    // Dotychczasowe rozmiary razem ze skalą są już większe niż 56 i 28 px na tablecie.
    expect(word, "word on the screen").toBeCloseTo(38.4 * 1.6, 0);
    expect(option, "answer on the screen").toBeCloseTo(18.4 * 1.6, 0);
  });
});

test("the speaker is filled only when the child should press it, and is larger in a listening task", async ({ page }) => {
  await open(page, [colours]);
  const speaker = page.getByTestId("kid-play");
  await expect(speaker).toBeEnabled();
  const background = () => speaker.evaluate((button) => getComputedStyle(button).backgroundColor);
  expect(await background(), "at rest").toBe("rgba(0, 0, 0, 0)");
  await speaker.evaluate((button) => { button.dataset.attention = "true"; });
  expect(await background(), "asking for a tap").toBe("rgb(138, 206, 253)");
  for (const [size, side] of [["390x844", 64], ["1024x768", 72], ["844x390", 48]] as const) {
    await resize(page, size);
    const [button, text] = [(await speaker.boundingBox())!, (await page.getByTestId("kid-instruction-text").boundingBox())!];
    expect([button.width, button.height], size).toEqual([side, side]);
    expect(button.x + button.width, `${size}: speaker before the text`).toBeLessThanOrEqual(text.x);
    const icon = (await speaker.locator(".kid-icon").boundingBox())!;
    expect(icon.width, `${size}: icon`).toBeCloseTo(side === 48 ? 24 : side * 0.45, 0);
  }
});

for (const [name, shown, canRead, button] of [["„?”", naming, false, "kid-guidance-play"], ["the speaker of the question", question, true, "kid-question-audio"]] as const) test(`the result removes ${name} but a two-line instruction and the answers keep their place`, async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await open(page, [shown], canRead);
  const boxes = async () => {
    await nextFrames(page);
    return Promise.all([page.getByTestId("kid-instruction-text"), ...await page.getByTestId("kid-option").all()].map((node) => node.boundingBox()));
  };
  await expect(page.getByTestId("kid-instruction").getByTestId(button)).toBeVisible();
  const before = await boxes();
  expect(before[0]!.height, "two lines").toBeGreaterThan(40);
  await page.getByTestId("kid-option").first().click();
  await page.getByTestId("kid-feedback-dock").waitFor();
  await expect(page.getByTestId("kid-instruction").getByRole("button")).toHaveCount(0);
  expect(await boxes()).toEqual(before);
});

test("a very low window with the keyboard does not break the sentence into other lines", async ({ page }) => {
  await open(page, [task(28, { kind: "lesson_error_fix", instructionPl: "Popraw błąd w zdaniu.", statement: "My brother play football with his friends in the park every day." })]);
  const field = () => page.evaluate(() => document.querySelector("[data-testid='kid-material'] :is(input, textarea)")!.getBoundingClientRect().top - document.querySelector("[data-testid='kid-material']")!.getBoundingClientRect().top);
  for (const width of [360, 375, 390, 412]) {
    await resize(page, `${width}x800`);
    const before = await field();
    await resize(page, `${width}x470`);
    expect(Math.abs(await field() - before), `${width}`).toBeLessThanOrEqual(1);
  }
});

test("the on-screen keyboard moves neither the instruction nor the field", async ({ page }) => {
  await open(page, [recall]);
  const places = () => page.evaluate(() => {
    const top = document.querySelector("[data-testid='kid-exercise']")!.getBoundingClientRect().top;
    return ["kid-instruction", "kid-instruction-text", "kid-input"].flatMap((name) => {
      const box = document.querySelector(`[data-testid='${name}']`)!.getBoundingClientRect();
      return [box.top - top, box.height];
    });
  });
  for (const [whole, withKeyboard] of [["390x844", "390x560"], ["768x1024", "768x560"], ["1366x1024", "1366x600"]] as const) {
    await resize(page, whole);
    const before = await places();
    await resize(page, withKeyboard);
    for (const [index, value] of (await places()).entries()) expect(Math.abs(value - before[index]!), `${withKeyboard} ${index}`).toBeLessThanOrEqual(1);
  }
});

/** Każde zadanie z polem do pisania. */
const written = [
  recall,
  task(20, { kind: "spelling", prompt: "królik" }),
  task(21, { kind: "letter_completion", prompt: "królik", fragment: "r_bb_t" }),
  task(22, { kind: "lesson_gap", instructionPl: "Uzupełnij lukę.", stemWithGap: "He ___ football.", hint: "(play)" }),
  task(23, { kind: "lesson_error_fix", instructionPl: "Popraw błąd w zdaniu.", statement: "He play football." }),
  task(24, { kind: "lesson_transform", instructionPl: "Zamień zdanie na pytanie.", statement: "He plays football." }),
  task(25, { kind: "lesson_open_answer", instructionPl: "Odpowiedz pełnym zdaniem.", prompt: "Czym pająk różni się od owada?", promptLocale: "pl-PL", answerLocale: "pl-PL" }),
  task(26, { kind: "lesson_calculation", instructionPl: "Oblicz i podaj jednostkę.", prompt: "Ile to jest 2 m + 5 m?" }),
];
const shorten = task(27, { kind: "lesson_shorten", instructionPl: "Skróć odpowiedź.", prompt: "Ile nóg ma pająk?", originalAnswer: "Pająk ma osiem nóg i mieszka w ogrodzie.", answerSegments: [{ text: "Pająk ma osiem nóg", state: "plain" }, { text: " i mieszka w ogrodzie.", state: "offtopic" }] }, "lesson_open_answer");
const reply = (shown: TaskDto, extra: Partial<AttemptDto>): AttemptDto => ({
  attemptId: id(60), taskId: shown.taskId, state: "completed", modality: "text", feedback: { kind: "incorrect" }, taskState: "issued", stepId: "s1",
  receivedAt: "2026-12-24T10:00:01.000Z", completedAt: "2026-12-24T10:00:02.000Z", ...extra,
});
/** Zwierzak i góra treści pod dymkiem. */
async function header(page: Page): Promise<number[]> {
  await nextFrames(page);
  return page.evaluate(() => {
    const pet = document.querySelector(".kid-exercise-instruction-icon")!.getBoundingClientRect();
    return [pet.left, pet.top, pet.width, pet.height, document.querySelector("[data-testid='kid-material']")!.getBoundingClientRect().top];
  });
}

for (const size of ["390x844", "768x1024"]) for (const shown of written) test(`the solution of a written task keeps the pet and the content in place: ${shown.prompt.kind} (${size})`, async ({ page }) => {
  const [width, height] = size.split("x").map(Number) as [number, number];
  await page.setViewportSize({ width, height });
  await open(page, [shown], true, {
    attempts: [reply(shown, { modality: "dont_remember" })],
    disclosure: { taskId: shown.taskId, stepId: "d1", kind: "hint", reveal: { target: "rabbit" } },
  });
  const before = await header(page);
  await page.getByTestId("kid-not-remember").click();
  await expect(page.getByTestId("kid-reveal")).toBeVisible();
  expect(await header(page), "the solution").toEqual(before);
  await page.getByTestId("kid-next").click();
  await expect(page.locator(".kid-exercise-frame").locator("input, textarea").first()).toBeVisible();
  expect(await header(page), "back in the form").toEqual(before);
});

for (const size of ["390x844", "768x1024"]) for (const shown of [recall, written.at(-1)!, shorten]) test(`a hint and a lost connection leave the pet and the content in place: ${shown.prompt.kind} (${size})`, async ({ page }) => {
  const [width, height] = size.split("x").map(Number) as [number, number];
  await page.setViewportSize({ width, height });
  await open(page, [shown], true, { attempts: [
    reply(shown, shown.prompt.kind === "recall" ? {} : { feedback: { kind: "lesson_hint", hintPl: "Sprawdź jednostkę." }, answerFormatHint: "Wpisz liczbę i jednostkę, np. 7,5 m." }),
    reply(shown, { attemptId: id(61) }),
  ] });
  const before = await header(page);
  const send = async (text: string) => {
    await page.locator(".kid-exercise-frame").locator("input, textarea").first().fill(text);
    await page.getByRole("button", { name: "Sprawdź" }).click();
  };
  await send("7");
  await page.getByTestId("kid-feedback-dock").waitFor();
  expect(await header(page), "the hint").toEqual(before);
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-feedback-dock")).toHaveCount(0);
  expect(await header(page), "second try").toEqual(before);
  await page.route("**/api/v1/kid/tasks/*/attempts", (route) => route.abort("failed"));
  await send("7 m");
  await expect(page.getByTestId("kid-offline")).toBeVisible();
  await page.unroute("**/api/v1/kid/tasks/*/attempts");
  await page.getByTestId("kid-retry").click();
  await expect(page.getByTestId("kid-exercise")).toBeVisible();
  expect(await header(page), "after the lost connection").toEqual(before);
});
