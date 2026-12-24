import { expect, test, type Locator, type Page } from "@playwright/test";
import type { AttemptDto, FeedbackDto, TaskDto } from "@learning/contracts";
import { kidTokenColor, paintedContrast } from "./helpers/contrast";
import { nextFrames, waitForSettledPicture } from "./helpers/kid-frame";
import { recallFixture, taskFor } from "./helpers/kid-fixtures";
import { installFakeMicrophone } from "./helpers/fake-microphone";
import { installKidUiFixture, type KidUiFixture } from "./helpers/kid-ui-fixture";

/** Ekran zadania „Spokojny” (spec `spec-spokojny-kid-ui`): układ i wygląd przy wyłączonym ruchu. API zaślepione w przeglądarce. */

async function openWriting(page: Page, kind: "recall" | "spelling", viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await installKidUiFixture(page, { ...recallFixture(), tasks: [taskFor(kind)] });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-input")).toBeVisible();
}

/** Klawiatura telefonu: `visualViewport` niższy od okna, jak w `kid-ui-layout.spec.ts`. */
async function openKeyboard(page: Page): Promise<void> {
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperties(viewport, {
      height: { configurable: true, value: 350 },
      offsetTop: { configurable: true, value: 24 },
      scale: { configurable: true, value: 1 },
    });
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect(page.getByTestId("kid-session-frame")).toHaveAttribute("data-viewport-very-short", "true");
}

/**
 * Zmierzone przed kierunkiem „Spokojny” (2026-12-24); nie poprawiaj pod nowy wygląd. Szerokość liter zależy od systemu,
 * więc słowo ma sprawdzony środek i rozmiar pisma, a „Sprawdź” miejsce w wierszu: odstęp i prawą krawędź „Nie pamiętam”.
 */
const WRITING = [
  { name: "390x844", viewport: { width: 390, height: 844 }, keyboard: false,
    word: { center: 195, y: 168, height: 58 }, input: { x: 16, y: 242, width: 358, height: 61.7 }, row: { left: 16, right: 374, bottom: 828, wraps: false } },
  // „Nie pamiętam” łamie się tu na dwa wiersze o ok. 3 px, więc na innym systemie może stać w jednym.
  { name: "360x688", viewport: { width: 360, height: 688 }, keyboard: false,
    word: { center: 180, y: 160, height: 58 }, input: { x: 16, y: 234, width: 328, height: 61.7 }, row: { left: 16, right: 344, bottom: 672, wraps: true } },
  { name: "390x844 with the keyboard open", viewport: { width: 390, height: 844 }, keyboard: true,
    word: { center: 195, y: 180, height: 58 }, input: { x: 16, y: 254, width: 358, height: 61.7 }, row: { left: 16, right: 374, bottom: 377.7, wraps: false } },
];
/** Wysokość wiersza przycisków, gdy „Nie pamiętam” ma jeden albo dwa wiersze tekstu. */
const ROW_HEIGHT = { 1: 54, 2: 63.2 } as Record<number, number>;
const ROW_GAP = 8;

for (const kind of ["recall", "spelling"] as const) {
  for (const { name, viewport, keyboard, word, input, row } of WRITING) {
    test(`writing keeps its place: ${kind}, ${name}`, async ({ page }) => {
      await openWriting(page, kind, viewport);
      if (keyboard) await openKeyboard(page);
      await waitForSettledPicture(page);
      await nextFrames(page);
      const box = async (testId: string) => (await page.getByTestId(testId).boundingBox())!;
      const [source, field, submit, forgot] = [await box("kid-source"), await box("kid-input"), await box("kid-submit"), await box("kid-not-remember")];
      const labelLines = await page.getByTestId("kid-not-remember").evaluate((button) => {
        const text = document.createRange();
        text.selectNodeContents(button);
        return Math.round(text.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(button).lineHeight));
      });
      expect(labelLines, "lines of „Nie pamiętam”").toBeLessThanOrEqual(row.wraps ? 2 : 1);
      const rowHeight = ROW_HEIGHT[labelLines]!;
      const same = (what: string, now: number, was: number) => expect(Math.abs(now - was), `${what}: was ${was}, now ${now}`).toBeLessThanOrEqual(1);

      await expect(page.getByTestId("kid-source")).toHaveCSS("font-size", "40px");
      same("word centre", source.x + source.width / 2, word.center);
      same("word top", source.y, word.y);
      same("word height", source.height, word.height);
      for (const side of ["x", "y", "width", "height"] as const) same(`field ${side}`, field[side], input[side]);
      same("„Sprawdź” left", submit.x, row.left);
      same("„Sprawdź” height", submit.height, rowHeight);
      same("„Sprawdź” top", submit.y, row.bottom - rowHeight);
      same("gap to „Nie pamiętam”", forgot.x - submit.x - submit.width, ROW_GAP);
      same("„Nie pamiętam” right edge", forgot.x + forgot.width, row.right);
    });
  }
}

const uid = (n: number) => `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const words = (...texts: string[]) => texts.map((text, index) => ({ id: uid(100 + index), text }));
const taskWith = (prompt: TaskDto["prompt"], exerciseType: TaskDto["exerciseType"]): TaskDto => ({ ...taskFor("reading"), exerciseType, direction: null, prompt });

const reading = taskWith({ kind: "reading", text: "hamster", options: words("chomik", "królik", "papuga") }, "reading");
const longChoice = taskWith({ kind: "lesson_choice", instructionPl: "Wybierz właściwe zdanie.", stem: "Every day ___", options: words(
  "my brother plays football with his friends in the park near our school",
  "my brother play football with his friends in the park near our school",
  "my brother playing football with his friends in the park near our school") }, "lesson_choice");
const pictures = taskWith({ kind: "picture_listening", audioAssetId: uid(900), options: [
  { id: uid(100), labelPl: "czerwony", visual: { kind: "color", color: "#ff0000" } },
  { id: uid(101), labelPl: "cztery", visual: { kind: "number", count: 4 } },
  { id: uid(102), labelPl: "kot", visual: { kind: "image", imageAssetId: uid(901) } },
  { id: uid(103), labelPl: "siedem", visual: { kind: "number", count: 7 } }] }, "listening");
const naming = taskWith({ kind: "picture_recognition", visual: { kind: "number", count: 4 }, source: "cztery", options: words("four", "five", "seven", "three") }, "picture_recognition");
const notice = taskWith({ kind: "lesson_notice", instructionPl: "Dotknij czasownika z końcówką -s.", segments: [words("plays", "She", "football")] }, "lesson_notice");

const keywords = taskWith({ kind: "lesson_keywords", instructionPl: "Wybierz pojęcia.", prompt: "Czym pająk różni się od owada?", options: words("osiem nóg", "ogród", "czułki", "kolor"), minSelected: 2, maxSelected: 3 }, "lesson_keywords");

const answers = (page: Page) => page.locator("[data-testid='kid-option'], [data-testid='kid-lesson-notice-word']");

/** Otwiera zadanie z wyborem; wynik czeka, aż test wywoła zwróconą funkcję, więc widać też stan „czeka na wynik”. */
async function openChoice(page: Page, shown: TaskDto, feedback: FeedbackDto, viewport = { width: 390, height: 844 }): Promise<() => void> {
  await page.setViewportSize(viewport);
  await installKidUiFixture(page, { ...recallFixture(), tasks: [shown], attempts: [{ attemptId: uid(10), taskId: shown.taskId, state: "completed", modality: "choice",
    feedback, taskState: "issued", stepId: "s1", receivedAt: "2026-12-24T10:00:01.000Z", completedAt: "2026-12-24T10:00:02.000Z" }] });
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/v1/kid/tasks/*/attempts", async (route) => { await held; await route.fallback(); });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(answers(page).first()).toBeEnabled();
  return release;
}

/**
 * `narrowMark`: rozmiar znaku i odstęp od prawej krawędzi opcji w 360×688, zmierzone przed kierunkiem „Spokojny”
 * (2026-12-24). W długiej odpowiedzi znak zachodzi tam na tekst; to samo miejsce znaku to nie więcej niż wtedy.
 */
for (const { name, shown, correctText, narrowMark } of [
  { name: "reading", shown: reading, correctText: "chomik", narrowMark: [40, 5] },
  { name: "long answers", shown: longChoice, correctText: "my brother plays football with his friends in the park near our school", narrowMark: [18, 3] },
  { name: "listening to pictures", shown: pictures, correctText: "czerwony", narrowMark: null },
  { name: "naming a picture", shown: naming, correctText: "four", narrowMark: [40, 9] },
]) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 688 }, { width: 1180, height: 820 }]) {
    test(`an answer keeps its box through every state: ${name}, ${viewport.width}x${viewport.height}`, async ({ page }) => {
      const release = await openChoice(page, shown, { kind: "incorrect", correctText }, viewport);
      const look = async () => {
        await waitForSettledPicture(page);
        return answers(page).evaluateAll((options) => options.map((option) => {
          const text = document.createRange();
          text.selectNodeContents(option.querySelector("span:not([aria-hidden])")!);
          const lines = option.querySelector(".kid-picture-choice-visual") === null ? [...text.getClientRects()] : [];
          const own = option.getBoundingClientRect();
          const mark = option.querySelector("[data-testid^='kid-outcome-']")?.getBoundingClientRect();
          return {
            boxes: [option, ...option.querySelectorAll(".kid-picture-choice-visual, .kid-picture-choice-visual > *")].map((element) => {
              const { x, y, width, height } = element.getBoundingClientRect();
              return [x, y, width, height];
            }),
            lines: new Set(lines.map((line) => Math.round(line.top))).size,
            mark: mark && { place: [mark.width, own.right - mark.right], offCentre: Math.abs(mark.top + mark.bottom - own.top - own.bottom) / 2 },
            covered: mark !== undefined && lines.some((line) => mark.left < line.right && mark.right > line.left && mark.top < line.bottom && mark.bottom > line.top),
          };
        }));
      };
      const rest = await look();
      const same = async (state: string) => {
        const now = await look();
        for (const [index, option] of now.entries()) {
          for (const [part, box] of option.boxes.entries()) {
            for (const [side, value] of box.entries()) {
              expect(Math.abs(value - rest[index]!.boxes[part]![side]!), `${state}, answer ${index}, part ${part}: was ${rest[index]!.boxes[part]}, now ${box}`).toBeLessThanOrEqual(1);
            }
          }
          expect(option.lines, `${state}, answer ${index}: lines of text`).toBe(rest[index]!.lines);
        }
        return now;
      };
      await answers(page).nth(1).click();
      await expect(answers(page).nth(1)).toHaveAttribute("data-outcome", "pending");
      await same("waiting");
      release();
      await expect(page.getByTestId("kid-feedback-dock")).toBeVisible();
      const result = await same("result");
      expect(result.map(({ mark }) => mark !== undefined)).toEqual(result.map((_, index) => index < 2));
      if (viewport.width !== 360) expect(result.map(({ covered }) => covered), "no mark lies on the words").toEqual(result.map(() => false));
      else if (narrowMark !== null) {
        for (const { mark } of result.slice(0, 2)) {
          expect(mark!.place).toEqual(narrowMark);
          expect(mark!.offCentre).toBeLessThanOrEqual(1);
        }
      }
    });
  }
}

/** Kolor wypełnienia, ramki i tekstu, krycie i przekreślenie opcji; `frame` to grubość widocznej ramki (obwódka i cień do środka). */
const look = (option: Locator) => option.evaluate((element) => {
  const style = getComputedStyle(element);
  const inset = /(\d+)px inset/.exec(style.boxShadow);
  return {
    fill: style.backgroundColor, edge: style.borderTopColor, text: style.color, opacity: style.opacity,
    frame: Number.parseFloat(style.borderTopWidth) + (inset === null ? 0 : Number(inset[1])),
    struck: [element, ...element.querySelectorAll("*")].some((part) => getComputedStyle(part).textDecorationLine === "line-through"),
  };
});
const CLEAR = "rgba(0, 0, 0, 0)";
const role = (page: Page, name: string) => kidTokenColor(page, `--md-sys-color-${name}`);
const markColors = (option: Locator) => option.locator("[data-testid^='kid-outcome-'], [data-testid='kid-lesson-notice-outcome']")
  .evaluate((mark) => ({ fill: getComputedStyle(mark).backgroundColor, icon: getComputedStyle(mark).color }));

/** Wskaźnik myszy zostaje po poprzednim ekranie, a opcja pod nim ma wygląd najechania. */
const movePointerAway = (page: Page) => page.mouse.move(0, 0);

for (const { name, shown, correctText } of [
  { name: "reading, the right answer shown", shown: reading, correctText: "chomik" },
  { name: "reading, only the mistake", shown: reading, correctText: undefined },
  // Poprawne słowo nazywa tu tylko panel wyniku.
  { name: "pointing at a word", shown: notice, correctText: "plays" },
]) {
  test(`answer states use the calm colours after a mistake: ${name}`, async ({ page }) => {
    const release = await openChoice(page, shown, { kind: "incorrect", ...(correctText === undefined ? {} : { correctText }) });
    await movePointerAway(page);
    const [right, wrong, other] = [answers(page).nth(0), answers(page).nth(1), answers(page).nth(2)];
    const [resting, onSurface, quiet, inactive] = [await role(page, "surface-container-high"), await role(page, "on-surface"), await role(page, "on-surface-variant"), await kidTokenColor(page, "--kid-color-disabled-content")];
    const rest = { fill: resting, edge: CLEAR, text: onSurface, opacity: "1", struck: false };
    for (const option of [right, wrong, other]) expect(await look(option)).toMatchObject(rest);

    await wrong.click();
    await expect(wrong).toHaveAttribute("aria-pressed", "true");
    expect(await look(wrong)).toEqual({ fill: await role(page, "secondary-container"), edge: await role(page, "primary"), text: await role(page, "on-secondary-container"), opacity: "1", frame: 2, struck: false });
    for (const option of [right, other]) expect(await look(option), "the others wait as before").toMatchObject({ fill: resting, text: inactive, opacity: "1" });

    release();
    await expect(page.getByTestId("kid-feedback-dock")).toBeVisible();
    expect(await look(wrong)).toEqual({ fill: CLEAR, edge: await role(page, "outline"), text: quiet, opacity: "1", frame: 2, struck: true });
    expect(await markColors(wrong)).toEqual({ fill: await role(page, "surface-container-highest"), icon: quiet });
    expect((await paintedContrast(wrong)).text).toBeGreaterThanOrEqual(4.5);
    if (shown === reading && correctText !== undefined) {
      expect(await look(right)).toMatchObject({ fill: await kidTokenColor(page, "--kid-color-success"), text: await kidTokenColor(page, "--kid-color-on-success"), opacity: "1", struck: false });
      expect(await look(other)).toMatchObject({ fill: resting, edge: CLEAR, text: onSurface, opacity: "0.6", struck: false });
    } else {
      for (const option of [right, other]) expect(await look(option), "nothing points at the right answer").toMatchObject({ fill: resting, text: inactive, opacity: "1", struck: false });
    }

    await page.getByTestId("kid-next").click();
    await expect(page.getByTestId("kid-feedback-dock")).toHaveCount(0);
    for (const option of [right, wrong, other]) {
      await expect(option).toBeEnabled();
      expect(await look(option), "a new try starts from rest").toMatchObject(rest);
    }
  });
}

for (const { name, shown } of [{ name: "reading", shown: reading }, { name: "pointing at a word", shown: notice }]) {
  test(`the right answer is filled and the others step back: ${name}`, async ({ page }) => {
    const release = await openChoice(page, shown, { kind: "great" });
    release();
    await answers(page).first().click();
    await expect(page.getByTestId("kid-feedback-dock")).toContainText("Świetnie!");
    const [success, onSuccess] = [await kidTokenColor(page, "--kid-color-success"), await kidTokenColor(page, "--kid-color-on-success")];
    expect(await look(answers(page).first())).toMatchObject({ fill: success, text: onSuccess, opacity: "1", struck: false });
    expect(await markColors(answers(page).first())).toEqual({ fill: success, icon: onSuccess });
    for (const index of [1, 2]) {
      expect(await look(answers(page).nth(index))).toMatchObject({ fill: await role(page, "surface-container-high"), edge: CLEAR, text: await role(page, "on-surface"), opacity: "0.6", struck: false });
    }
    for (const option of await answers(page).all()) expect((await paintedContrast(option)).text).toBeGreaterThanOrEqual(4.5);
  });
}

test("picture answers keep their full colour in every state", async ({ page }) => {
  const release = await openChoice(page, pictures, { kind: "incorrect", correctText: "czerwony" });
  const [right, wrong] = [answers(page).nth(0), answers(page).nth(1)];
  const onSurface = await role(page, "on-surface");
  const digits = () => page.locator("[data-testid='kid-option'] .kid-visual-number--digit text").evaluateAll((texts) => texts.map((text) => getComputedStyle(text).fill));
  /** Najmniejsze krycie kafelka, jego treści i przodków. */
  const faintest = () => page.locator("[data-testid='kid-option']").evaluateAll((tiles) => Math.min(...tiles.flatMap((tile) => {
    const chain: Element[] = [tile, ...tile.querySelectorAll("*")];
    for (let parent = tile.parentElement; parent !== null; parent = parent.parentElement) chain.push(parent);
    return chain.map((element) => Number(getComputedStyle(element).opacity));
  })));
  await wrong.click();
  await expect(wrong).toHaveAttribute("data-outcome", "pending");
  expect(await look(wrong)).toMatchObject({ fill: await role(page, "secondary-container"), edge: await role(page, "primary"), frame: 4 });
  expect(await digits()).toEqual([onSurface, onSurface]);

  release();
  await expect(page.getByTestId("kid-feedback-dock")).toBeVisible();
  await waitForSettledPicture(page);
  expect(await look(right)).toMatchObject({ edge: await kidTokenColor(page, "--kid-color-success"), frame: 4 });
  expect(await markColors(right)).toEqual({ fill: await kidTokenColor(page, "--kid-color-success"), icon: await kidTokenColor(page, "--kid-color-on-success") });
  expect(await look(wrong)).toMatchObject({ edge: await role(page, "outline"), frame: 4 });
  expect(await markColors(wrong)).toEqual({ fill: await role(page, "surface-container-highest"), icon: await role(page, "on-surface-variant") });
  for (const index of [2, 3]) expect(await look(answers(page).nth(index)), "a tile without a mark").toMatchObject({ fill: CLEAR, edge: CLEAR });
  expect(await digits()).toEqual([onSurface, onSurface]);
  expect(await faintest(), "nothing fades").toBe(1);
});

test("without borders the answers stay visible in forced colours", async ({ page }) => {
  const system = (name: string) => page.evaluate((color) => {
    const probe = document.body.appendChild(document.createElement("span"));
    probe.style.color = color;
    const { color: computed } = getComputedStyle(probe);
    probe.remove();
    return computed;
  }, name);
  const outline = (option: Locator) => option.evaluate((element) => {
    const { outlineStyle, outlineWidth, outlineColor, outlineOffset } = getComputedStyle(element);
    return { outlineStyle, outlineWidth, outlineColor, outlineOffset };
  });
  for (const shown of [reading, notice]) {
    await openChoice(page, shown, { kind: "great" });
    await page.emulateMedia({ forcedColors: "active" });
    const highlighted = { outlineStyle: "solid", outlineWidth: "2px", outlineColor: await system("Highlight"), outlineOffset: "0px" };
    const { edge, fill, frame } = await look(answers(page).first());
    expect(frame).toBeGreaterThanOrEqual(1);
    expect(edge, "a visible edge").not.toBe(fill);
    expect(edge).not.toBe(CLEAR);
    expect(await outline(answers(page).first())).not.toEqual(highlighted);
    await answers(page).first().click();
    await expect(answers(page).first()).toHaveAttribute("aria-pressed", "true");
    expect(await outline(answers(page).first()), "waiting for the result").toEqual(highlighted);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
  await openChoice(page, keywords, { kind: "great" });
  await answers(page).first().click();
  await expect(answers(page).first()).toHaveAttribute("data-selected", "true");
  expect(await outline(answers(page).first()), "chosen").toMatchObject({ outlineStyle: "solid", outlineWidth: "2px", outlineColor: await system("Highlight") });
});

const PHONE = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };
const attemptWith = (feedback: FeedbackDto, extra: Partial<AttemptDto> = {}): AttemptDto => ({ attemptId: uid(10), taskId: taskFor("recall").taskId, state: "completed", modality: "text",
  feedback, taskState: "answered", stepId: "s1", receivedAt: "2026-12-24T10:00:01.000Z", completedAt: "2026-12-24T10:00:02.000Z", ...extra });

async function openTask(page: Page, viewport: { width: number; height: number }, fixture: Partial<KidUiFixture>): Promise<void> {
  await page.setViewportSize(viewport);
  await installKidUiFixture(page, { ...recallFixture(), ...fixture });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-exercise")).toBeVisible();
  await movePointerAway(page);
}

/** Jedyny przycisk ekranu w kolorze głównej akcji. */
async function expectMainAction(page: Page, testId: string, minHeight = 54): Promise<void> {
  await movePointerAway(page);
  const button = page.getByTestId(testId);
  await expect(button).toBeEnabled();
  const bright = await role(page, "inverse-surface");
  expect(await look(button), testId).toMatchObject({ fill: bright, edge: bright, text: await role(page, "inverse-on-surface"), opacity: "1" });
  expect((await button.boundingBox())!.height, testId).toBeGreaterThanOrEqual(minHeight);
  expect(await page.locator("button").evaluateAll((buttons, fill) => buttons.filter((other) => getComputedStyle(other).backgroundColor === fill).map((other) => other.dataset.testid), bright)).toEqual([testId]);
}

test("one main action stands out from the list of sets to the end", async ({ page }) => {
  const fixture = recallFixture();
  await page.setViewportSize(PHONE);
  await installKidUiFixture(page, { ...fixture, decks: [fixture.decks[0]!, { ...fixture.decks[0]!, deckId: uid(12), title: "Zwierzęta", recommended: false }],
    tasks: [taskFor("exposure"), { ...taskFor("recall"), taskId: uid(11) }, null],
    presentation: { taskId: taskFor("exposure").taskId, state: "completed", completedAt: "2026-12-24T10:00:01.000Z" },
    attempts: [attemptWith({ kind: "great" }, { taskId: uid(11) })],
    summary: { sessionId: fixture.session.sessionId, state: "completed", tasksIssued: 2, assessedTasksIssued: 1, endedAt: "2026-12-24T10:05:00.000Z", independentSuccesses: { recall: 1, spelling: 0 }, practiceItems: [] } });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await expect(page.getByTestId("kid-deck")).toHaveCount(2);
  // Na liście kolor ma tylko pierwszy zestaw.
  await movePointerAway(page);
  const starts = await Promise.all([0, 1].map((index) => look(page.getByTestId("kid-deck").nth(index))));
  expect(starts.map(({ fill }) => fill)).toEqual([await role(page, "inverse-surface"), await role(page, "secondary-container")]);
  expect(starts[0]!.text).toBe(await role(page, "inverse-on-surface"));
  expect((await page.getByTestId("kid-deck").first().boundingBox())!.height).toBeGreaterThanOrEqual(54);

  await page.getByTestId("kid-deck").first().click();
  await expectMainAction(page, "kid-done");
  await page.getByTestId("kid-done").click();
  await page.getByTestId("kid-input").fill("cat");
  await expectMainAction(page, "kid-submit");
  await page.getByTestId("kid-submit").click();
  await expect(page.getByTestId("kid-feedback-dock")).toBeVisible();
  await expectMainAction(page, "kid-next");
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-summary")).toBeVisible();
  await expectMainAction(page, "kid-choose-deck");
});

test("one main action stands out when the check takes long", async ({ page }) => {
  await page.clock.install();
  await openTask(page, PHONE, { tasks: [taskFor("recall")] });
  await page.route("**/api/v1/kid/tasks/*/attempts", () => undefined);
  await page.getByTestId("kid-input").fill("cat");
  const sent = page.waitForRequest("**/api/v1/kid/tasks/*/attempts");
  await page.getByTestId("kid-submit").click();
  await sent;
  await page.clock.fastForward(12_000);
  await expectMainAction(page, "kid-slow-next", 48);
});

/** Przycisk mówienia ma swój kolor, a ikona mikrofonu w nagłówku mówi o jego stanie. */
for (const { name, deny, icon } of [{ name: "ready", deny: false, icon: "primary" }, { name: "unavailable", deny: true, icon: "error" }]) {
  test(`the speaking button and the microphone icon keep their colours: ${name}`, async ({ page }) => {
    await installFakeMicrophone(page, { permission: "prompt", deny });
    const fixture = recallFixture("toggle");
    await openTask(page, PHONE, { profiles: fixture.profiles, session: { ...fixture.session, microphoneEnabled: true }, tasks: [taskFor("speech")] });
    const record = page.getByTestId("kid-record");
    const primary = await role(page, "primary");
    expect(await look(record)).toMatchObject({ fill: primary, edge: primary, text: await role(page, "on-primary") });
    await record.click();
    const status = page.getByTestId("kid-microphone-status");
    await expect(status.locator("..")).toHaveAttribute("data-microphone-state", name);
    expect(await look(status)).toMatchObject({ fill: await role(page, "surface-container"), edge: CLEAR, text: await role(page, icon) });
  });
}

const calculation = taskWith({ kind: "lesson_calculation", instructionPl: "Oblicz.", prompt: "2 m + 5 m" }, "lesson_calculation");
const answerWrongly = async (page: Page) => {
  await page.getByTestId("kid-lesson-input").fill("8 m");
  await page.getByTestId("kid-lesson-check").click();
  await expect(page.getByTestId("kid-technical-next")).toBeVisible();
};

/** `y` i `height` zmierzone przed kierunkiem „Spokojny” (2026-12-24); szerokość liter zależy od systemu, więc w poziomie liczy się miejsce względem głównej akcji. */
for (const { label, place, shown, testId, main, prepare, phone, landscape } of [
  { label: "Nie pamiętam", place: "in the task", shown: taskFor("recall"), testId: "kid-not-remember", main: "kid-submit", prepare: async () => undefined, phone: { y: 774, height: 54 }, landscape: { y: 286.4, height: 54 } },
  { label: "Nie wiem", place: "in the task", shown: calculation, testId: "kid-not-remember", main: "kid-lesson-check", prepare: async () => undefined, phone: { y: 774, height: 54 }, landscape: { y: 272.5, height: 54 } },
  { label: "Pokaż odpowiedź", place: "in the task", shown: calculation, testId: "kid-not-remember", main: "kid-lesson-check", phone: { y: 764.8, height: 63.2 }, landscape: { y: 311.2, height: 54 },
    prepare: async (page: Page) => { await answerWrongly(page); await page.getByTestId("kid-next").click(); await expect(page.getByTestId("kid-feedback-dock")).toHaveCount(0); } },
  { label: "Pokaż odpowiedź", place: "in the result panel", shown: calculation, testId: "kid-technical-next", main: "kid-next", prepare: answerWrongly, phone: { y: 766, height: 52 }, landscape: { y: 328.2, height: 52 } },
]) {
  for (const [viewport, was] of [[PHONE, phone], [LANDSCAPE, landscape]] as const) {
    test(`forgot is a quiet text button: „${label}” ${place}, ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await openTask(page, viewport, { tasks: [shown], disclosure: { taskId: shown.taskId, stepId: "s0", kind: "hint", reveal: { target: "cat" } },
        attempts: [attemptWith({ kind: "lesson_hint", hintPl: "Dodaj liczby." }, { taskState: "issued" }), attemptWith({ kind: "incorrect", correctText: "7 m" }, { attemptId: uid(13), modality: "dont_remember" })] });
      await prepare(page);
      await movePointerAway(page);
      await waitForSettledPicture(page);
      await nextFrames(page);
      const quiet = page.getByTestId(testId);
      await expect(quiet).toHaveText(label);
      const [box, mainBox] = [(await quiet.boundingBox())!, (await page.getByTestId(main).boundingBox())!];
      const same = (what: string, now: number, before: number) => expect(Math.abs(now - before), `${what}: was ${before}, now ${now}`).toBeLessThanOrEqual(1);
      same("top", box.y, was.y);
      same("height", box.height, was.height);
      expect(box.height).toBeGreaterThanOrEqual(48);
      if (testId === "kid-not-remember") {
        const actions = (await page.getByTestId("kid-exercise-actions").boundingBox())!;
        same("gap to the main action", box.x - mainBox.x - mainBox.width, ROW_GAP);
        same("right edge", box.x + box.width, actions.x + actions.width);
      } else same("centre under the main action", box.x + box.width / 2, mainBox.x + mainBox.width / 2);

      await expect(quiet).toHaveAttribute("data-variant", "text");
      expect(await look(quiet)).toMatchObject({ fill: CLEAR, edge: CLEAR, text: await role(page, "primary") });
      expect((await paintedContrast(quiet)).text).toBeGreaterThanOrEqual(4.5);
      await quiet.press("Shift");
      await expect(quiet).toHaveCSS("outline-style", "solid");
      await quiet.click();
      if (label === "Pokaż odpowiedź") await expect(page.getByTestId("kid-feedback-correct-answer")).toHaveText("7 m");
      else await expect(page.getByTestId("kid-reveal")).toContainText("cat");
    });
  }
}

const story = { sentences: ["Sam has a red bike.", "He rides it to school.", "He likes it."] };
const lessonCard = taskWith({ kind: "lesson_card", card: { title: "Present Simple", body: "W 3. osobie dodajemy końcówkę -s.", examples: ["He plays football.", "She watches TV."] } }, "lesson_card");
const none = async () => undefined;

/** `scroll`: ile px chowa się pod ekranem telefonu w poziomie, zmierzone przed kierunkiem „Spokojny” (2026-12-24); w pionie karta mieści się cała. */
for (const { name, shown, testId, show, scroll } of [
  { name: "a lesson card", shown: lessonCard, testId: "kid-lesson-card", show: none, scroll: 32 },
  { name: "a story", shown: taskWith({ kind: "lesson_story", story }, "lesson_story"), testId: "kid-lesson-story", show: none, scroll: 9 },
  { name: "a story under its question", shown: taskWith({ kind: "lesson_story_question", question: "What colour is the bike?", story, options: words("red", "blue", "green") }, "lesson_story_question"), testId: "kid-lesson-story-reread", show: none, scroll: 60 },
  { name: "the revealed answer", shown: taskFor("recall"), testId: "kid-reveal", show: (page: Page) => page.getByTestId("kid-not-remember").click(), scroll: 33 },
  { name: "no connection", shown: taskFor("recall"), testId: "kid-offline", show: (page: Page) => page.context().setOffline(true), scroll: 0 },
]) {
  test(`cards and header buttons have no edge at rest: ${name}`, async ({ page }) => {
    await openTask(page, PHONE, { tasks: [shown], disclosure: { taskId: shown.taskId, stepId: "s0", kind: "hint", reveal: { target: "cat" } } });
    await show(page);
    const [card, microphone] = [page.getByTestId(testId), page.getByTestId("kid-microphone-status")];
    await expect(card).toBeVisible();
    const hidden = async () => {
      await waitForSettledPicture(page);
      return page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".kid-ui, .kid-ui *")]
        .filter((element) => element === document.documentElement || /auto|scroll/.test(getComputedStyle(element).overflowY)).map((element) => element.scrollHeight - element.clientHeight)));
    };
    expect(await hidden(), "scrolls on a phone").toBe(0);
    await page.setViewportSize(LANDSCAPE);
    expect(await hidden(), "scrolls on a phone held sideways").toBeLessThanOrEqual(scroll + 1);

    await movePointerAway(page);
    const surface = await role(page, "surface-container");
    for (const element of [card, microphone]) expect(await look(element)).toMatchObject({ fill: surface, edge: CLEAR });

    await page.getByTestId("kid-end").focus();
    await page.keyboard.press("Tab");
    await expect(microphone).toBeFocused();
    await expect(microphone).toHaveCSS("outline-style", "solid");
    await page.emulateMedia({ forcedColors: "active" });
    for (const element of [card, microphone]) {
      const { edge, fill, frame } = await look(element);
      expect(frame).toBeGreaterThanOrEqual(1);
      expect([CLEAR, fill], "a visible edge in forced colours").not.toContain(edge);
    }
  });
}

test("a new word has no card and an error keeps its red edge", async ({ page }) => {
  await openTask(page, PHONE, { tasks: [taskFor("exposure")] });
  const newWord = page.locator(".kid-exposure-content");
  await expect(newWord).toContainText("cat");
  expect(await look(newWord)).toMatchObject({ fill: CLEAR, frame: 0 });
  await page.route("**/complete-presentation", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ code: "internal", retryable: true }) }));
  await page.getByTestId("kid-done").click();
  await expect(page.getByTestId("kid-error")).toBeVisible();
  expect(await look(page.getByTestId("kid-error"))).toMatchObject({ fill: await role(page, "error-container"), edge: await role(page, "error"), text: await role(page, "on-error-container"), frame: 2 });
});
