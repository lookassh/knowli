import { expect, test, type Locator, type Page } from "@playwright/test";
import type { AttemptDto, FeedbackDto, TaskDto } from "@learning/contracts";
import { kidTokenColor, paintedContrast } from "./helpers/contrast";
import { giveWrongAnswer } from "./helpers/kid-answer";
import { nextFrames, waitForSettledPicture } from "./helpers/kid-frame";
import { recallFixture, taskFor } from "./helpers/kid-fixtures";
import { installFakeMicrophone } from "./helpers/fake-microphone";
import { installKidUiFixture, type KidUiFixture } from "./helpers/kid-ui-fixture";
import { stubListenAudio } from "./helpers/lesson-audio";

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

/** Zatrzymuje wynik, aż test wywoła zwróconą funkcję. */
async function holdAttempts(page: Page): Promise<() => void> {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/v1/kid/tasks/*/attempts", async (route) => { await held; await route.fallback(); });
  return release;
}

/** Otwiera zadanie z wyborem; wynik czeka, aż test wywoła zwróconą funkcję, więc widać też stan „czeka na wynik”. */
async function openChoice(page: Page, shown: TaskDto, feedback: FeedbackDto, viewport = { width: 390, height: 844 }): Promise<() => void> {
  await page.setViewportSize(viewport);
  await installKidUiFixture(page, { ...recallFixture(), tasks: [shown], attempts: [{ attemptId: uid(10), taskId: shown.taskId, state: "completed", modality: "choice",
    feedback, taskState: "issued", stepId: "s1", receivedAt: "2026-12-24T10:00:01.000Z", completedAt: "2026-12-24T10:00:02.000Z" }] });
  const release = await holdAttempts(page);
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

const outline = (option: Locator) => option.evaluate((element) => {
  const { outlineStyle, outlineWidth, outlineColor, outlineOffset } = getComputedStyle(element);
  return { outlineStyle, outlineWidth, outlineColor, outlineOffset };
});

/** Obrys zaznaczenia przy wymuszonych kolorach systemu. */
const highlight = (page: Page) => page.evaluate(() => {
  const probe = document.body.appendChild(document.createElement("span"));
  probe.style.color = "Highlight";
  const { color } = getComputedStyle(probe);
  probe.remove();
  return { outlineStyle: "solid", outlineWidth: "4px", outlineColor: color, outlineOffset: "0px" };
});

test("without borders the answers stay visible in forced colours", async ({ page }) => {
  for (const shown of [reading, notice]) {
    await openChoice(page, shown, { kind: "great" });
    await page.emulateMedia({ forcedColors: "active" });
    const highlighted = await highlight(page);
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
  expect(await outline(answers(page).first()), "chosen").toEqual(await highlight(page));

  for (const shown of [reading, keywords]) {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await openChoice(page, shown, { kind: "great" });
    await answers(page).first().press("Enter");
    await expect(answers(page).first()).toHaveAttribute("aria-pressed", "true");
    await expect(answers(page).first()).toBeFocused();
    expect(await outline(answers(page).first()), "chosen and focused").toEqual({ ...await highlight(page), outlineOffset: "3px" });
  }
});

test("an answer focused from the keyboard shows its outline", async ({ page }) => {
  await openChoice(page, reading, { kind: "great" });
  await answers(page).first().press("Shift");
  expect(await outline(answers(page).first())).toEqual({ outlineStyle: "solid", outlineWidth: "3px", outlineColor: await role(page, "primary"), outlineOffset: "3px" });
  expect((await outline(answers(page).nth(1))).outlineStyle).toBe("none");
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
    expect(await look(page.getByTestId("kid-end"))).toMatchObject({ edge: CLEAR });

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

const items = (from: number, ...texts: string[]) => texts.map((text, index) => ({ id: uid(from + index), text }));
const pairs = taskWith({ kind: "lesson_match", instructionPl: "Połącz w pary.", left: items(200, "I", "She", "They"), right: items(210, "am happy", "play tennis", "are friends", "watches TV"), contentLocale: "en-GB" }, "lesson_match");
const groups = taskWith({ kind: "lesson_group", instructionPl: "Pogrupuj zwierzęta.", groups: items(220, "owady", "pajęczaki"), items: items(230, "mucha", "krzyżak", "kleszcz", "skorpion"), contentLocale: "pl-PL" }, "lesson_group");
const gaps = taskWith({ kind: "lesson_cloze", instructionPl: "Uzupełnij tekst.", segments: [{ text: "Pająk ma " }, { gapId: uid(240) }, { text: " nóg i tka " }, { gapId: uid(241) }, { text: "." }], words: items(250, "osiem", "nić", "sieć"), contentLocale: "pl-PL" }, "lesson_cloze");
const sentence = taskWith({ kind: "lesson_order", instructionPl: "Ułóż zdanie.", items: items(260, "football", "He", "plays", "every day"), contentLocale: "en-GB" }, "lesson_order");

const block = (page: Page, name: string) => page.getByTestId(`kid-lesson-${name}`);
/** Wyglądy bloków lekcji z sekcji 2 `visual-rules.md`. */
async function blockStates(page: Page) {
  const resting = { fill: await role(page, "surface-container-high"), edge: CLEAR, text: await role(page, "on-surface") };
  const placed = { fill: await role(page, "secondary-container"), edge: CLEAR, text: await role(page, "on-secondary-container") };
  const selected = { edge: await role(page, "primary"), frame: 2 };
  return { resting, placed, selected: { ...resting, ...selected }, placedSelected: { ...placed, ...selected },
    correct: { ...placed, edge: await kidTokenColor(page, "--kid-color-success"), frame: 2 }, wrong: { ...resting, edge: await role(page, "outline"), frame: 2 } };
}
type BlockStates = Awaited<ReturnType<typeof blockStates>>;

/** Prostokąty bloków względem zadania: przewinięcie po wyniku ich nie zmienia. */
async function blockBoxes(page: Page): Promise<number[][]> {
  await waitForSettledPicture(page);
  await nextFrames(page);
  return page.locator(".kid-lesson-match-view, .kid-lesson-group, .kid-lesson-cloze, .kid-lesson-order").first().evaluate((root) => {
    const from = root.getBoundingClientRect();
    return [...root.querySelectorAll(".kid-lesson-block")].map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x - from.x, y - from.y, width, height];
    });
  });
}
function expectSameBoxes(now: number[][], before: number[][], what: string): void {
  expect(now.length, what).toBe(before.length);
  for (const [index, box] of now.entries()) {
    for (const [side, value] of box.entries()) expect(Math.abs(value - before[index]![side]!), `${what}, block ${index}: was ${before[index]}, now ${box}`).toBeLessThanOrEqual(1);
  }
}

/** Kolory wyniku użyte gdziekolwiek w zadaniu. */
async function resultColours(page: Page): Promise<string[]> {
  const colours = await Promise.all((["--kid-color-success", "--kid-color-success-container", "--md-sys-color-error", "--md-sys-color-error-container"] as const).map((token) => kidTokenColor(page, token)));
  return page.getByTestId("kid-material").evaluate((root, tokens) => [...root.querySelectorAll("*")].flatMap((element) => {
    const { color, backgroundColor, borderTopColor, borderBottomColor, boxShadow, outlineColor, fill, stroke } = getComputedStyle(element);
    return [color, backgroundColor, borderTopColor, borderBottomColor, boxShadow, outlineColor, fill, stroke].filter((value) => tokens.some((token) => value.includes(token)));
  }), colours);
}

/** Linie i kropki par: kolor, grubość i kreska linii oraz wypełnienie i obrys kropek w kolejności `lewe, prawe`. */
const pairLines = (page: Page) => block(page, "match-line").evaluateAll((lines) => lines.map((line) => {
  const { stroke, strokeWidth, strokeDasharray } = getComputedStyle(line);
  return { stroke, width: strokeWidth, dashed: strokeDasharray !== "none" };
}));
const pairDots = (page: Page) => block(page, "match-dot").evaluateAll((dots) => dots.map((dot) => [getComputedStyle(dot).fill, getComputedStyle(dot).stroke]));

/**
 * `answer` układa odpowiedź i po drodze sprawdza wygląd przed wynikiem; w parach kończy z zaznaczoną parą.
 * `marked` to bloki po wyniku: poprawne, błędne i te bez znaku.
 */
const BLOCK_TASKS: { name: string; shown: TaskDto; attempt: AttemptDto; answer: (page: Page, states: BlockStates) => Promise<void>;
  marked: (page: Page) => Promise<{ correct: Locator[]; wrong: Locator[]; placed: Locator[] }> }[] = [
  { name: "pairs", shown: pairs,
    attempt: attemptWith({ kind: "incorrect", correctText: "I → am happy; She → watches TV; They → are friends" }, { modality: "assignment",
      itemResults: [{ itemId: uid(200), correct: true, correctTargetId: uid(210) }, { itemId: uid(201), correct: false, correctTargetId: uid(213) }, { itemId: uid(202), correct: true, correctTargetId: uid(212) }] }),
    answer: async (page, { resting, selected, placed, placedSelected }) => {
      const [left, right] = [block(page, "match-left"), block(page, "match-right")];
      const [primary, edge, surface] = [await role(page, "primary"), await role(page, "outline"), await role(page, "surface")];
      const [free, joined, lit] = [[surface, edge], [edge, edge], [primary, primary]];
      const quiet = { stroke: edge, width: "4px", dashed: false };
      for (const tile of [...await left.all(), ...await right.all()]) expect(await look(tile)).toMatchObject(resting);
      expect(await pairDots(page)).toEqual([free, free, free, free, free, free, free]);
      await left.nth(0).click();
      expect(await look(left.nth(0))).toMatchObject(selected);
      expect(await pairDots(page), "a selected tile without a pair").toEqual([lit, free, free, free, free, free, free]);
      await right.nth(0).click();
      for (const tile of [left.nth(0), right.nth(0)]) expect(await look(tile)).toMatchObject(placed);
      expect(await pairLines(page)).toEqual([quiet]);
      expect(await pairDots(page)).toEqual([joined, free, free, joined, free, free, free]);
      await left.nth(1).click();
      await right.nth(1).click();
      await left.nth(2).click();
      await right.nth(2).click();
      const before = await blockBoxes(page);
      await left.nth(0).click();
      expect(await look(left.nth(0))).toMatchObject(placedSelected);
      expect(await look(right.nth(0)), "only the line points at the other tile").toMatchObject(placed);
      expect((await outline(right.nth(0))).outlineStyle).toBe("none");
      expect(await pairLines(page), "the selected pair lies on top").toEqual([quiet, quiet, { stroke: primary, width: "6px", dashed: false }]);
      expect(await pairDots(page), "a dot has the colour of its line").toEqual([lit, joined, joined, lit, joined, joined, free]);
      expectSameBoxes(await blockBoxes(page), before, "selected");
    },
    marked: async (page) => ({ correct: [0, 2].flatMap((index) => [block(page, "match-left").nth(index), block(page, "match-right").nth(index)]), wrong: [block(page, "match-left").nth(1), block(page, "match-right").nth(1)], placed: [] }) },
  { name: "groups", shown: groups,
    attempt: attemptWith({ kind: "incorrect", correctText: "owady: mucha; pajęczaki: krzyżak, kleszcz, skorpion" }, { modality: "assignment",
      itemResults: [{ itemId: uid(230), correct: true, correctTargetId: uid(220) }, { itemId: uid(231), correct: false, correctTargetId: uid(221) }, { itemId: uid(232), correct: true, correctTargetId: uid(221) }, { itemId: uid(233), correct: true, correctTargetId: uid(221) }] }),
    answer: async (page, { resting, selected, placed }) => {
      const [pool, members, target] = [block(page, "group-item"), block(page, "group-member"), block(page, "group-target").first()];
      for (const item of await pool.all()) expect(await look(item)).toMatchObject(resting);
      const before = await blockBoxes(page);
      await pool.first().click();
      expect(await look(pool.first())).toMatchObject(selected);
      expect(await look(pool.nth(1))).toMatchObject(resting);
      expectSameBoxes(await blockBoxes(page), before, "selected");
      await target.click();
      expect(await look(members.first())).toMatchObject(placed);
      await pool.first().click();
      await target.click();
      const active = block(page, "group-target").nth(1);
      await active.click();
      await pool.first().click();
      await pool.first().click();
      await expect(active).toHaveAttribute("aria-pressed", "true");
      expect(await look(active), "the name of the active group is a heading, not a word").toMatchObject({ ...resting, fill: CLEAR });
      expect(await look(members.last())).toMatchObject(placed);
    },
    marked: async (page) => ({ correct: [0, 2, 3].map((index) => block(page, "group-member").nth(index)), wrong: [block(page, "group-member").nth(1)], placed: [] }) },
  { name: "gaps", shown: gaps,
    attempt: attemptWith({ kind: "incorrect", correctText: "Pająk ma osiem nóg i tka sieć." }, { modality: "assignment",
      itemResults: [{ itemId: uid(240), correct: true, correctTargetId: uid(250) }, { itemId: uid(241), correct: false, correctTargetId: uid(252) }] }),
    answer: async (page, { resting, selected, placed }) => {
      const [pool, gap] = [block(page, "cloze-option"), block(page, "cloze-gap")];
      const [first, second] = [gap.nth(0), gap.nth(1)];
      const empty = { borderBottomStyle: "dashed", borderBottomWidth: "2px", borderBottomColor: await role(page, "outline") };
      const bottom = (element: Locator) => element.evaluate((node) => {
        const { borderBottomStyle, borderBottomWidth, borderBottomColor } = getComputedStyle(node);
        return { borderBottomStyle, borderBottomWidth, borderBottomColor };
      });
      for (const word of await pool.all()) expect(await look(word)).toMatchObject(resting);
      // Pierwsza pusta luka jest od razu aktywna.
      expect(await look(first)).toMatchObject(selected);
      await expect(first.locator(".kid-lesson-cloze__gap-mark")).toHaveCSS("color", await role(page, "primary"));
      expect(await look(second)).toMatchObject({ fill: resting.fill, edge: await role(page, "outline") });
      expect(await bottom(second), "an empty gap keeps its dashes").toEqual(empty);
      const before = await blockBoxes(page);
      await second.click();
      expect(await look(second)).toMatchObject(selected);
      expect(await bottom(first)).toEqual(empty);
      expectSameBoxes(await blockBoxes(page), before, "another gap selected");
      await first.click();
      await pool.filter({ hasText: "osiem" }).click();
      expect(await look(first)).toMatchObject(placed);
      // Dotknięta luka oddaje słowo i znowu jest pusta i aktywna.
      await first.click();
      expect(await look(first)).toMatchObject(selected);
      await pool.filter({ hasText: "osiem" }).click();
      await pool.filter({ hasText: "nić" }).click();
    },
    marked: async (page) => ({ correct: [block(page, "cloze-gap").nth(0)], wrong: [block(page, "cloze-gap").nth(1)], placed: [] }) },
  { name: "order", shown: sentence,
    attempt: attemptWith({ kind: "incorrect", correctText: "He plays football every day." }, { modality: "sequence" }),
    answer: async (page, { resting, placed }) => {
      for (const item of await block(page, "order-block").all()) expect(await look(item)).toMatchObject(resting);
      for (const text of ["He", "football", "plays", "every day"]) await block(page, "order-block").filter({ hasText: text }).click();
      for (const item of await block(page, "order-placed").all()) expect(await look(item)).toMatchObject(placed);
    },
    marked: async (page) => {
      // Panel nazywa klocek do przestawienia; serwer nie ocenia tu elementów.
      const moved = await page.getByTestId("kid-solution-fix").allTextContents();
      expect(moved).toHaveLength(1);
      const all = await block(page, "order-placed").all();
      const texts = await block(page, "order-placed").allTextContents();
      return { correct: [], wrong: all.filter((_, index) => moved.includes(texts[index]!)), placed: all.filter((_, index) => !moved.includes(texts[index]!)) };
    } },
];

for (const { name, shown, attempt, answer, marked } of BLOCK_TASKS) {
  for (const viewport of [PHONE, { width: 1180, height: 820 }]) {
    test(`lesson blocks speak the same language: ${name}, ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await openTask(page, viewport, { tasks: [shown], attempts: [attempt] });
      const release = await holdAttempts(page);
      const states = await blockStates(page);
      await answer(page, states);
      expect(await resultColours(page), "nothing looks like a result yet").toEqual([]);
      const before = await blockBoxes(page);
      await block(page, "check").click();
      await expect(block(page, "check")).toBeDisabled();
      expectSameBoxes(await blockBoxes(page), before, "checking");
      expect(await resultColours(page), "nothing looks like a result while checking").toEqual([]);

      release();
      await expect(page.getByTestId("kid-feedback-dock")).toBeVisible();
      expectSameBoxes(await blockBoxes(page), before, "result");
      const { correct, wrong, placed } = await marked(page);
      for (const item of correct) expect(await look(item)).toMatchObject(states.correct);
      for (const item of wrong) expect(await look(item)).toMatchObject(states.wrong);
      for (const item of placed) expect(await look(item)).toMatchObject(states.placed);
      for (const item of [...correct, ...wrong]) {
        const contrast = await paintedContrast(item);
        expect(contrast.text).toBeGreaterThanOrEqual(4.5);
        expect(contrast.frame, "the frame against the block").toBeGreaterThanOrEqual(3);
      }
      const looks = { "kid-item-correct": [await kidTokenColor(page, "--kid-color-success"), await kidTokenColor(page, "--kid-color-on-success")],
        "kid-item-wrong": [await role(page, "surface-container-highest"), await role(page, "on-surface-variant")] };
      const marks = (item: Locator | Page) => item.locator("[data-testid^='kid-item-']").evaluateAll((found) => found.map((mark) => [mark.getAttribute("data-testid"), getComputedStyle(mark).backgroundColor, getComputedStyle(mark).color]));
      for (const [testId, marked] of [["kid-item-correct", correct], ["kid-item-wrong", wrong]] as const) {
        for (const item of marked) {
          // W parach znak stoi tylko przy lewym kafelku.
          const bare = await item.getAttribute("data-testid") === "kid-lesson-match-right";
          expect(await marks(item)).toEqual(bare ? [] : [[testId, ...looks[testId]]]);
        }
      }
      for (const item of placed) expect(await marks(item)).toEqual([]);
      if (shown === pairs) {
        const [success, edge] = [await kidTokenColor(page, "--kid-color-success"), await role(page, "outline")];
        expect(await pairLines(page)).toEqual([{ stroke: success, width: "4px", dashed: false }, { stroke: edge, width: "4px", dashed: true }, { stroke: success, width: "4px", dashed: false }]);
        expect(await pairDots(page)).toEqual([...[success, edge, success, success, edge, success].map((colour) => [colour, colour]), [await role(page, "surface"), edge]]);
      }
    });
  }

  test(`lesson blocks without results stay as the child left them: ${name}`, async ({ page }) => {
    // W kolejności rozwiązanie z innych słów nie wskazuje klocka do przestawienia.
    const { itemResults: _omitted, ...older } = attempt;
    await openTask(page, PHONE, { tasks: [shown], attempts: [shown === sentence ? { ...older, feedback: { kind: "incorrect", correctText: "Every day he likes to play." } } : older] });
    const states = await blockStates(page);
    await answer(page, states);
    await block(page, "check").click();
    await expect(page.getByTestId("kid-feedback-correct-answer")).toBeVisible();
    await waitForSettledPicture(page);
    await expect(page.locator("[data-testid^='kid-item-']")).toHaveCount(0);
    expect(await resultColours(page)).toEqual([]);
    const placed = page.locator(".kid-lesson-block:is(.kid-lesson-block--placed, .kid-lesson-cloze__gap--filled)");
    expect(await placed.count()).toBeGreaterThan(0);
    for (const item of await placed.all()) expect(await look(item)).toMatchObject(states.placed);
  });
}

test("a chosen lesson block stays visible in forced colours", async ({ page }) => {
  for (const { shown, chosen, other, tap } of [
    { shown: pairs, chosen: "match-left", other: "match-right", tap: true },
    { shown: groups, chosen: "group-item", other: "group-item", tap: true },
    { shown: gaps, chosen: "cloze-gap", other: "cloze-option", tap: false },
  ]) {
    await openTask(page, PHONE, { tasks: [shown] });
    await page.emulateMedia({ forcedColors: "active" });
    const highlighted = await highlight(page);
    if (tap) {
      expect(await outline(block(page, chosen).first())).not.toEqual(highlighted);
      await block(page, chosen).first().click();
    }
    expect(await outline(block(page, chosen).first()), chosen).toEqual(highlighted);
    const resting = block(page, other).last();
    expect(await outline(resting), other).not.toEqual(highlighted);
    const { edge, fill, frame } = await look(resting);
    expect(frame).toBeGreaterThanOrEqual(1);
    expect([CLEAR, fill], "a visible edge").not.toContain(edge);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("a lesson block chosen from the keyboard shows focus and choice", async ({ page }) => {
  await openTask(page, PHONE, { tasks: [pairs] });
  const [chosen, other] = [block(page, "match-left").nth(0), block(page, "match-left").nth(1)];
  await chosen.press("Enter");
  expect(await look(chosen)).toMatchObject((await blockStates(page)).selected);
  const focus = { outlineStyle: "solid", outlineWidth: "2px", outlineColor: await role(page, "primary"), outlineOffset: "3px" };
  expect(await outline(chosen)).toEqual(focus);

  // Przy wymuszonych kolorach fokus i zaznaczenie mają ten sam kolor, więc różni je grubość i odstęp obrysu.
  await page.emulateMedia({ forcedColors: "active" });
  const highlighted = await highlight(page);
  const both = await outline(chosen);
  await other.focus();
  const [selected, focused] = [await outline(chosen), await outline(other)];
  expect(selected).toEqual(highlighted);
  expect(both, "chosen and focused").toEqual({ ...highlighted, outlineOffset: "3px" });
  expect(focused, "focused only").toMatchObject({ outlineStyle: "solid", outlineWidth: "2px", outlineOffset: "3px" });
  expect((await outline(block(page, "match-left").nth(2))).outlineStyle, "neither").toBe("none");
});

/** Rodzaje zadań z sekcji 5 `visual-rules.md`. */
const KINDS: TaskDto[] = [
  reading, longChoice, pictures, naming, notice, keywords, calculation, lessonCard, pairs, groups, gaps, sentence,
  ...(["reverse_recognition", "listening", "recall", "spelling", "letter_completion", "exposure", "picture_exposure", "speech", "picture_speech", "picture_recall"] as const).map(taskFor),
  taskWith({ kind: "lesson_listen_choice", stem: "She ___ milk every morning.", options: words("drink", "drinks", "drinking") }, "lesson_listen_choice"),
  taskWith({ kind: "lesson_story", story }, "lesson_story"),
  taskWith({ kind: "lesson_story_question", question: "What colour is the bike?", story, options: words("red", "blue", "green") }, "lesson_story_question"),
  taskWith({ kind: "lesson_short_answer", question: "Does your sister play football?", options: words("Yes, she does.", "Yes, she do.", "Yes, she is.") }, "lesson_short_answer"),
  taskWith({ kind: "lesson_gap", instructionPl: "Uzupełnij lukę.", stemWithGap: "He ___ football.", hint: "(play)" }, "lesson_gap"),
  taskWith({ kind: "lesson_error_fix", instructionPl: "Popraw błąd w zdaniu.", statement: "My brother play football every day." }, "lesson_error_fix"),
  taskWith({ kind: "lesson_transform", instructionPl: "Zapisz pytanie.", statement: "She plays football every day." }, "lesson_transform"),
  taskWith({ kind: "lesson_open_answer", instructionPl: "Odpowiedz pełnym zdaniem.", prompt: "Dlaczego pająk nie jest owadem?", promptLocale: "pl-PL", speechInput: { maxSeconds: 30 } }, "lesson_open_answer"),
  taskWith({ kind: "lesson_shorten", instructionPl: "Skróć odpowiedź.", prompt: "Dlaczego pająk nie jest owadem?", originalAnswer: "Pająk ma osiem nóg i mieszka w ogrodzie.",
    answerSegments: [{ text: "Pająk ma osiem nóg", state: "plain" }, { text: " i mieszka w ogrodzie.", state: "pill" }] }, "lesson_open_answer"),
];
/** Okna kontrolne ze specu. Tablety i telefony są dotykowe, komputer ma mysz. */
const TOUCH_WINDOWS = [[390, 844], [360, 688], [320, 568], [844, 390], [1180, 820], [768, 1024], [360, 800]] as const;
const MOUSE_WINDOWS = [[1366, 768]] as const;
/**
 * Okna, w których pierwszy błąd nie rusza obrazków, gdy przy poleceniu stoi „?” (AC-43). Po ostatnim błędzie panel ma
 * wiersz więcej i w 360×688 i 1180×820 kafelki maleją o ok. 10 px, tak samo jak przed kierunkiem „Spokojny”.
 */
const STILL_WINDOWS = ["390x844", "360x800", "360x688", "1180x820"];
const MAIN_ACTION = ["kid-submit", "kid-lesson-check", "kid-record", "kid-done", "kid-lesson-next", "kid-option", "kid-lesson-notice-word"].map((testId) => `[data-testid='${testId}']`).join(", ");

for (const [device, windows] of [["touch", TOUCH_WINDOWS], ["mouse", MOUSE_WINDOWS]] as const) test.describe(device, () => {
  test.use({ hasTouch: device === "touch", isMobile: device === "touch" });

  // `kid-task-size.spec.ts` pilnuje, co jest całe w oknie, dla większości tych rodzajów i okien; szerokości strony, celów 48 px ani dojścia do głównej akcji nie sprawdza.
  for (const shown of KINDS) test(`every task kind fits the control windows: ${shown.prompt.kind}, ${device}`, async ({ page }) => {
    const { kind } = shown.prompt;
    const spoken = ["speech", "picture_speech", "picture_recall"].includes(kind);
    const checkWindow = async (state: string, [width, height]: readonly [number, number], main: Locator) => {
      const at = `${state}, ${width}x${height}`;
      await page.setViewportSize({ width, height });
      await waitForSettledPicture(page);
      const found = await page.evaluate((width) => ({
        page: Math.max(0, document.documentElement.scrollWidth - width),
        material: [...document.querySelectorAll(".kid-material")].filter((element) => element.scrollWidth > element.clientWidth + 1).length,
        targets: [...document.querySelectorAll<HTMLElement>("button, input, textarea, summary, a[href]")].filter((element) => element.checkVisibility()).flatMap((element) => {
          const { left, right, width: wide, height: high } = element.getBoundingClientRect();
          return left >= -1 && right <= width + 1 && wide > 47.9 && high > 47.9 ? [] : [`${element.dataset.testid ?? element.className}: ${left}-${right}, ${wide}x${high}`];
        }),
      }), width);
      expect.soft(found, at).toEqual({ page: 0, material: 0, targets: [] });
      if (kind === "picture_listening" && state === "question") await expect(page.getByTestId("kid-guidance-play"), at).toBeInViewport({ ratio: 1 });
      const boxes = await answers(page).evaluateAll((options) => options.map((option) => { const { x, y, width, height } = option.getBoundingClientRect(); return [x, y, width, height]; }));
      await main.scrollIntoViewIfNeeded();
      expect.soft(await main.evaluate((button) => {
        const { left, right, top, bottom } = button.getBoundingClientRect();
        const whole = left >= -1 && top >= -1 && right <= innerWidth + 1 && bottom <= innerHeight + 1;
        return whole && button.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
      }), `${at}: the main action can be reached`).toBe(true);
      return boxes;
    };

    if (spoken || kind === "lesson_open_answer") await installFakeMicrophone(page, { permission: "prompt" });
    const fixture = recallFixture("toggle");
    const feedback: FeedbackDto = spoken ? { kind: "incorrect", heardText: "dog", correctText: "cat", speech: { recognition: "different", pronunciation: "not_applicable", referenceText: "cat" } }
      : { kind: "incorrect", correctText: "options" in shown.prompt && "text" in shown.prompt.options[1]! ? shown.prompt.options[1].text : "kot", ...(kind === "lesson_choice" ? { hintPl: "Przy jednej osobie czasownik ma końcówkę -s." } : {}) };
    await openTask(page, { width: windows[0][0], height: windows[0][1] }, { profiles: fixture.profiles, session: { ...fixture.session, microphoneEnabled: spoken || kind === "lesson_open_answer" }, uiAudio: { ready: true, assets: {} },
      tasks: [shown], attempts: [attemptWith(feedback, { taskId: shown.taskId, modality: spoken ? "audio" : "options" in shown.prompt ? "choice" : "text", ...(kind === "picture_listening" ? { taskState: "issued" } : {}) })],
      disclosure: { taskId: shown.taskId, stepId: "s0", kind: "audio", reveal: null, audioAssetId: uid(900) } });
    if (kind.includes("listen")) await expect(answers(page).first()).toBeEnabled();
    const before = new Map<readonly number[], number[][]>();
    for (const size of windows) before.set(size, await checkWindow("question", size, page.getByTestId("kid-exercise").locator(MAIN_ACTION).last()));
    if (["exposure", "picture_exposure", "lesson_card", "lesson_story"].includes(kind)) return;

    if (spoken) {
      const record = page.getByTestId("kid-record");
      await record.click();
      await expect(record).toHaveAttribute("data-ready", "true");
      await record.click();
      await expect(record).toHaveAttribute("data-phase", "recording");
      await page.waitForTimeout(700); // krótsze nagranie nie jest wysyłane
      await record.click();
    } else await giveWrongAnswer(page, shown.prompt);
    await expect(page.getByTestId("kid-feedback-dock")).toBeVisible();
    for (const size of [...windows].reverse()) {
      const after = await checkWindow("result", size, page.getByTestId("kid-next"));
      if (kind === "picture_listening" && STILL_WINDOWS.includes(size.join("x"))) expectSameBoxes(after, before.get(size)!, `the result moves no tile in ${size.join("x")}`);
    }
  });
});

for (const { name, shown } of [{ name: "words", shown: taskFor("listening") }, { name: "pictures", shown: pictures }]) {
  test(`when the browser blocks the recording, only the speaker is filled: ${name}`, async ({ page }) => {
    await stubListenAudio(page, "reject");
    await openTask(page, PHONE, { tasks: [shown], uiAudio: { ready: true, assets: {} } });
    await expect(page.getByTestId("kid-play")).toHaveAttribute("data-attention", "true");
    await waitForSettledPicture(page);
    const primary = await role(page, "primary");
    expect(await page.locator("body *").evaluateAll((elements, fill) => elements
      .filter((element) => getComputedStyle(element).backgroundColor === fill && element.getBoundingClientRect().width > 0)
      .map((element) => (element as HTMLElement).dataset.testid ?? element.className), primary)).toEqual(["kid-play"]);
  });
}
