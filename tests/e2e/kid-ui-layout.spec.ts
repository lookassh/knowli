import { expect as baseExpect, test, type Locator } from "@playwright/test";
import type { TaskDto } from "@learning/contracts";
import { assertKidLayout, installKidUiFixture, type KidUiFixture } from "./helpers/kid-ui-fixture";
import { expectReadableOnDarkContainer, kidTokenColor, paintedContrast } from "./helpers/contrast";
import { installFakeMicrophone, releaseMicrophone } from "./helpers/fake-microphone";
import { waitForSettledPicture } from "./helpers/kid-frame";
import { recallFixture, taskFor, taskId } from "./helpers/kid-fixtures";

const expect = baseExpect.configure({ timeout: 1_500 });

async function openRecall(page: Parameters<typeof installKidUiFixture>[0]) {
  await installKidUiFixture(page, recallFixture());
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-input")).toBeVisible();
}

async function openTask(page: Parameters<typeof installKidUiFixture>[0], task: ReturnType<typeof taskFor>) {
  await installKidUiFixture(page, { ...recallFixture(), tasks: [task] });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`microphone help is compact and does not request access in ${colorScheme} theme`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await page.emulateMedia({ colorScheme });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia: async () => { throw new DOMException("Permission denied", "NotAllowedError"); } },
      });
    });
    const fixture = recallFixture();
    fixture.session.microphoneEnabled = true;
    await installKidUiFixture(page, fixture);
    await page.goto("/");
    await page.getByTestId("kid-profile").click();
    await page.getByTestId("kid-deck").click();
    const status = page.getByTestId("kid-microphone-status");
    await expect(status).toHaveAccessibleName("Mikrofon wymaga włączenia");
    await page.getByTestId("kid-input").fill("cat");
    await status.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("kid-microphone-hint")).toBeVisible();
    await expect(status).toHaveAccessibleName("Mikrofon wymaga włączenia");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("kid-microphone-hint")).toBeHidden();
    await page.getByTestId("kid-record").click();
    await expect(status).toHaveAccessibleName("Mikrofon niedostępny");
    await expect(page.getByTestId("kid-mic-denied")).toBeHidden();
    await expect(page.getByTestId("kid-record")).toHaveCount(0);
    await expect(page.getByTestId("kid-mic-denied-notice")).toHaveText("Nie udało się włączyć mikrofonu. Możesz uczyć się bez nagrywania.");
    await expect(page.getByTestId("kid-mic-denied-notice")).toBeInViewport();
    await expect(page.getByTestId("kid-input")).toHaveValue("cat");
    await assertKidLayout(page);
    await page.screenshot({ path: testInfo.outputPath(`microphone-${colorScheme}.png`) });
    await status.click();
    await expect(page.getByTestId("kid-mic-denied")).toHaveText("Mikrofon niedostępny. Możesz ćwiczyć bez nagrywania.");
    await expect(page.getByTestId("kid-mic-denied")).toBeInViewport();
    await expect(status.locator("svg")).toBeVisible();
    const bounds = await status.boundingBox();
    expect(bounds!.width).toBeGreaterThanOrEqual(44);
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
  });

  test(`retry feedback uses the incorrect tone dock in ${colorScheme} theme`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await page.emulateMedia({ colorScheme });
    const task = taskFor("reading");
    const attempt = {
      attemptId: "10000000-0000-4000-8000-000000000010", taskId, state: "completed" as const,
      modality: "choice" as const, feedback: { kind: "incorrect" as const, correctText: "kot" },
      taskState: "issued" as const, stepId: "retry-feedback",
      receivedAt: "2026-10-11T10:00:01.000Z", completedAt: "2026-10-11T10:00:01.000Z",
    };
    await installKidUiFixture(page, { ...recallFixture(), tasks: [task], attempts: [attempt] });
    await page.goto("/");
    await page.getByTestId("kid-profile").click();
    await page.getByTestId("kid-deck").click();
    await page.getByTestId("kid-option").nth(1).click();
    const feedback = page.getByTestId("kid-feedback");
    await expect(feedback.getByTestId("kid-feedback-correct-answer")).toHaveText("kot");
    await expect(page.getByTestId("kid-next")).toBeInViewport();
    // The incorrect tone is the error-container dock with a close icon; the
    // correct answer stays readable on that dock (measured against the dock).
    const dock = page.getByTestId("kid-feedback-dock");
    await expect(dock).toHaveAttribute("data-tone", "incorrect");
    await expect(dock.getByTestId("kid-feedback-tone-icon")).toHaveAttribute("data-icon", "close");
    const answer = feedback.getByTestId("kid-feedback-correct-answer");
    const colors = await Promise.all([
      answer.evaluate((element) => getComputedStyle(element).color),
      dock.evaluate((element) => getComputedStyle(element).backgroundColor),
    ]).then(([color, background]) => {
      const luminance = (value: string) => {
        const [red, green, blue] = value.match(/[\d.]+/g)!.slice(0, 3).map(Number).map((channel) => {
          const unit = channel / 255;
          return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
        });
        return red! * 0.2126 + green! * 0.7152 + blue! * 0.0722;
      };
      const fg = luminance(color);
      const bg = luminance(background);
      return { background, color, contrast: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) };
    });
    expect(colors.background).toBe(await kidTokenColor(page, "--md-sys-color-error-container"));
    expect(colors.contrast, JSON.stringify(colors)).toBeGreaterThanOrEqual(4.5);
    await expect(page.getByTestId("kid-option").nth(0)).toHaveClass(/kid-option--correct/);
    await expect(page.getByTestId("kid-option").nth(1)).toHaveClass(/kid-option--wrong/);
    // Outcome colors come from AnswerGrid's M3 containers, never a light card.
    await expectReadableOnDarkContainer(page.getByTestId("kid-option").nth(0));
    await expectReadableOnDarkContainer(page.getByTestId("kid-option").nth(1));
    await expect(page.getByTestId("kid-option").nth(1).getByTestId("kid-outcome-wrong")).toHaveCount(1);
    expect(await page.getByTestId("kid-option").nth(1).evaluate((element) => getComputedStyle(element, "::before").content)).toBe("none");
    await page.screenshot({ path: testInfo.outputPath(`feedback-${colorScheme}.png`) });
  });
}

test("turning recording off on the deck screen gives a neutral session status", async ({ page }) => {
  await installKidUiFixture(page, recallFixture());
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-mic-settings").click();
  await page.getByTestId("kid-mic-toggle").uncheck();
  await page.getByTestId("kid-mic-settings").click();
  await page.getByTestId("kid-deck").click();
  const status = page.getByTestId("kid-microphone-status");
  await expect(status).toHaveAccessibleName("Nagrywanie wyłączone");
  await expect(status.locator("..")).toHaveAttribute("data-microphone-state", "off");
  await expect(page.getByTestId("kid-record")).toHaveCount(0);
  await expect(page.getByTestId("kid-input")).toBeVisible();
});

test("session frame remains inside visible viewport after resize", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await openRecall(page);
  await assertKidLayout(page);

  await page.setViewportSize({ width: 390, height: 520 });
  await expect(page.getByTestId("kid-input")).toHaveValue("");
  await assertKidLayout(page, { allowDetailsScroll: true });
});

test("session frame honors visual viewport height and offset", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await openRecall(page);
  await page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) throw new Error("visualViewport is required for this browser test");
    Object.defineProperties(viewport, {
      height: { configurable: true, value: 350 },
      offsetTop: { configurable: true, value: 24 },
      scale: { configurable: true, value: 1 },
    });
    viewport.dispatchEvent(new Event("resize"));
  });
  const bounds = await page.getByTestId("kid-session-frame").boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.y).toBeGreaterThanOrEqual(24);
  expect(bounds!.height).toBeLessThanOrEqual(350);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(374);
});

test("short visual viewport keeps the written input and actions reachable on a tall layout viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRecall(page);
  await page.getByTestId("kid-input").fill("kot");
  await page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) throw new Error("visualViewport is required for this browser test");
    Object.defineProperties(viewport, {
      height: { configurable: true, value: 350 },
      offsetTop: { configurable: true, value: 24 },
      scale: { configurable: true, value: 1 },
    });
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect(page.getByTestId("kid-session-frame")).toHaveAttribute("data-viewport-very-short", "true");
  const material = page.getByTestId("kid-material");
  const input = page.getByTestId("kid-input");
  await input.scrollIntoViewIfNeeded();
  const [materialBounds, inputBounds] = await Promise.all([material.boundingBox(), input.boundingBox()]);
  expect(materialBounds).not.toBeNull();
  expect(inputBounds).not.toBeNull();
  expect(inputBounds!.y).toBeGreaterThanOrEqual(materialBounds!.y - 1);
  expect(inputBounds!.y + inputBounds!.height).toBeLessThanOrEqual(materialBounds!.y + materialBounds!.height + 1);

  const action = page.getByTestId("kid-submit");
  await action.scrollIntoViewIfNeeded();
  const actionBounds = await action.boundingBox();
  expect(actionBounds).not.toBeNull();
  expect(actionBounds!.y).toBeGreaterThanOrEqual(24);
  // visualViewport offsets can produce a subpixel fractional remainder.
  expect(actionBounds!.y + actionBounds!.height).toBeLessThanOrEqual(375);
  await expect(input).toHaveValue("kot");
});

test("pinch zoom fallback preserves input and reachable actions", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await openRecall(page);
  const input = page.getByTestId("kid-input");
  await input.fill("kot");
  await expect(input).toBeFocused();

  await page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) throw new Error("visualViewport is required for this browser test");
    Object.defineProperty(viewport, "scale", { configurable: true, value: 2 });
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect(page.getByTestId("kid-session-frame")).toHaveAttribute("data-zoomed", "true");
  await expect(input).toHaveValue("kot");
  expect(await input.evaluate((element) => element === document.activeElement)).toBe(true);
  await page.getByTestId("kid-submit").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("kid-submit")).toBeVisible();
});

for (const [kind, instruction] of [
  ["exposure", "Poznaj nowe słowo."],
  ["listening", "Posłuchaj i wybierz."],
  ["reading", "Wybierz znaczenie słowa."],
  ["reverse_recognition", "Wybierz angielskie słowo."],
  ["recall", "Jak jest po angielsku?"],
  ["spelling", "Napisz po angielsku."],
  ["letter_completion", "Uzupełnij litery."],
  ["speech", "Powiedz na głos."],
] as const) {
  test(`instruction is separated from material for every prompt: ${kind}`, async ({ page }) => {
    await openTask(page, taskFor(kind));
    const label = page.getByTestId("kid-instruction");
    await expect(label).toHaveText(instruction);
    const styles = await label.evaluate((element) => ({
      backgroundColor: getComputedStyle(element).backgroundColor,
      borderStyle: getComputedStyle(element).borderStyle,
    }));
    expect(styles.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(styles.borderStyle).toBe("none");
    const instructionBox = await label.boundingBox();
    const materialBox = await page.getByTestId("kid-material").boundingBox();
    expect(instructionBox).not.toBeNull();
    expect(materialBox).not.toBeNull();
    expect(materialBox!.y).toBeGreaterThan(instructionBox!.y + instructionBox!.height);
  });
}

test("listening shows a named icon button without answer disclosure", async ({ page }) => {
  await openTask(page, taskFor("listening"));
  const speaker = page.getByTestId("kid-play");
  await expect(speaker).toHaveAccessibleName("Posłuchaj");
  await expect(page.getByTestId("kid-option")).toHaveCount(3);
  await expect(page.getByText("October")).toHaveCount(0);
  await expect(page.getByTestId("kid-word")).toHaveCount(0);
  await expect(speaker.locator("svg")).toBeVisible();
});

test("exposure keeps image and both audio actions visible", async ({ page }) => {
  await openTask(page, taskFor("exposure"));
  await expect(page.getByTestId("kid-illustration")).toBeVisible();
  await expect(page.getByTestId("kid-play")).toBeVisible();
  await expect(page.getByTestId("kid-play-example")).toBeVisible();
  await expect(page.getByTestId("kid-done")).toBeVisible();
});

test("exposure works without an image", async ({ page }) => {
  const task = taskFor("exposure");
  if (task.prompt.kind !== "exposure") throw new Error("invalid exposure fixture");
  task.prompt.imageAssetId = null;
  task.prompt.visualType = "none";
  await openTask(page, task);
  await expect(page.getByTestId("kid-illustration")).toHaveCount(0);
  await expect(page.getByTestId("kid-target")).toHaveText("cat");
  await expect(page.getByTestId("kid-done")).toBeVisible();
});

test("an image request failure does not block exposure", async ({ page }) => {
  const brokenTask = taskFor("exposure");
  if (brokenTask.prompt.kind !== "exposure") throw new Error("invalid exposure fixture");
  await installKidUiFixture(page, { ...recallFixture(), tasks: [brokenTask] });
  await page.route("**/api/v1/media/**", (route) => route.fulfill({ status: 404, body: "missing test image" }));
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-target")).toHaveText("cat");
  await expect(page.getByTestId("kid-done")).toBeVisible();
});

for (const [visualType, visualData, label] of [
  ["color", { color: "#ff0000" }, "Red"],
  ["number", { count: 3 }, "Three"],
  ["sequence", { position: 2, total: 7, sequenceStart: "Monday" }, "Tuesday"],
] as const) {
  test(`exposure keeps the deterministic ${visualType} visual`, async ({ page }) => {
    const task = taskFor("exposure");
    if (task.prompt.kind !== "exposure") throw new Error("invalid exposure fixture");
    task.prompt.target = label;
    task.prompt.imageAssetId = null;
    task.prompt.visualType = visualType;
    task.prompt.visualData = visualData;
    await openTask(page, task);
    await expect(page.locator(`svg.kid-visual[aria-label="${label}"]`)).toBeVisible();
    const visualBounds = await page.locator(`svg.kid-visual[aria-label="${label}"]`).boundingBox();
    expect(visualBounds).not.toBeNull();
    expect(visualBounds!.width).toBeGreaterThan(48);
  });
}

test("long exposure word and example remain complete with the main action reachable", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const task = taskFor("exposure");
  if (task.prompt.kind !== "exposure") throw new Error("invalid exposure fixture");
  const longWord = "a".repeat(120);
  const longExample = "A long example sentence for careful reading. ".repeat(7).slice(0, 300);
  task.prompt.target = longWord;
  task.prompt.source = "długi przykład";
  task.prompt.example = longExample;
  task.prompt.visualType = "none";
  task.prompt.imageAssetId = null;
  await openTask(page, task);
  await expect(page.getByTestId("kid-target")).toHaveText(longWord);
  await expect(page.getByTestId("kid-example")).toHaveText(longExample);
  await expect(page.getByTestId("kid-done")).toBeInViewport();
});

test("long exposure remains readable from the start of its scrollable material", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const task = taskFor("exposure");
  if (task.prompt.kind !== "exposure") throw new Error("invalid exposure fixture");
  task.prompt.target = "a".repeat(120);
  task.prompt.source = "długi przykład";
  task.prompt.example = "A long example sentence for careful reading. ".repeat(7).slice(0, 300);
  task.prompt.visualType = "none";
  task.prompt.imageAssetId = null;
  await openTask(page, task);

  // The material slot is the scrolling box; the long card must start at its top
  // and end inside it once scrolled through.
  const material = page.getByTestId("kid-material");
  expect(await material.evaluate((element) => element.scrollHeight > element.clientHeight), "long card scrolls").toBe(true);
  await material.evaluate((element) => { element.scrollTop = 0; });
  const [materialBox, targetBox] = await Promise.all([
    material.boundingBox(),
    page.getByTestId("kid-target").boundingBox(),
  ]);
  expect(materialBox).not.toBeNull();
  expect(targetBox).not.toBeNull();
  expect(targetBox!.y).toBeGreaterThanOrEqual(materialBox!.y);
  await material.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  const sourceBox = await page.getByTestId("kid-source").boundingBox();
  expect(sourceBox).not.toBeNull();
  expect(sourceBox!.y + sourceBox!.height).toBeLessThanOrEqual(materialBox!.y + materialBox!.height);
});

test("reading prompt retains space beside a short option list", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 350 });
  const task = taskFor("reading");
  if (task.prompt.kind !== "reading") throw new Error("invalid reading fixture");
  await openTask(page, task);

  const material = page.getByTestId("kid-material");
  const [materialBox, promptBox] = await Promise.all([
    material.boundingBox(),
    page.getByTestId("kid-word").boundingBox(),
  ]);
  expect(materialBox).not.toBeNull();
  expect(promptBox).not.toBeNull();
  expect(materialBox!.height).toBeGreaterThan(40);
  expect(promptBox!.height).toBeGreaterThan(0);
});

test("listening instruction contains one playback action with a touch-sized target", async ({ page }) => {
  const task = taskFor("listening");
  await openTask(page, task);
  const playback = page.getByTestId("kid-instruction").getByTestId("kid-play");
  await expect(playback).toBeVisible();
  await expect(page.getByTestId("kid-play")).toHaveCount(1);
  const bounds = await playback.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.width).toBeGreaterThanOrEqual(48);
  expect(bounds!.height).toBeGreaterThanOrEqual(48);
});

test("dark theme keeps text controls and notices readable", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const fixture: KidUiFixture = recallFixture();
  fixture.decks[0]!.mockTestAvailable = true;
  fixture.session = { ...fixture.session, mode: "mock_test" };
  fixture.tasks = [taskFor("spelling")];
  await installKidUiFixture(page, fixture);
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-mock-start").click();
  await page.getByTestId("kid-mock-confirm").click();
  await expect(page.getByTestId("kid-input")).toBeVisible();

  const ratios = await page.evaluate(() => {
    const readRgb = (value: string) => {
      const channels = value.match(/[\d.]+/g)?.slice(0, 3).map(Number);
      if (!channels || channels.length !== 3) throw new Error(`Unsupported computed color: ${value}`);
      return channels.map((channel) => {
        const normalized = channel / 255;
        return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
      });
    };
    const contrast = (foreground: string, background: string) => {
      const luminance = (color: string) => {
        const [red, green, blue] = readRgb(color);
        return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
      };
      const first = luminance(foreground);
      const second = luminance(background);
      return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
    };
    const styles = (selector: string) => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) throw new Error(`Missing ${selector}`);
      const computed = getComputedStyle(element);
      return { color: computed.color, background: computed.backgroundColor };
    };
    const app = getComputedStyle(document.querySelector<HTMLElement>(".kid-ui")!).backgroundColor;
    const input = styles('[data-testid="kid-input"]');
    const end = styles('[data-testid="kid-end"]');
    const source = styles('[data-testid="kid-source"]');
    const notice = styles(".kid-notice");
    return {
      input: contrast(input.color, input.background),
      end: contrast(end.color, end.background),
      source: contrast(source.color, source.background === "rgba(0, 0, 0, 0)" ? app : source.background),
      notice: contrast(notice.color, notice.background),
    };
  });

  for (const [control, ratio] of Object.entries(ratios)) {
    expect.soft(ratio, `${control} contrast`).toBeGreaterThanOrEqual(4.5);
  }
});

test("dark theme keeps exposure details and remaining count readable", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const task = taskFor("exposure");
  if (task.prompt.kind !== "exposure") throw new Error("invalid exposure fixture");
  task.prompt.example = "The cat sleeps on the sofa.";
  await openTask(page, task);
  await expect(page.getByTestId("kid-remaining")).toBeVisible();

  const ratios = await page.evaluate(() => {
    const rgb = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).map(Number).map((channel) => {
      const normalized = channel / 255;
      return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    const contrast = (foreground: string, background: string) => {
      const lum = (color: string) => {
        const [red, green, blue] = rgb(color);
        return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
      };
      const [first, second] = [lum(foreground), lum(background)];
      return (Math.max(first!, second!) + 0.05) / (Math.min(first!, second!) + 0.05);
    };
    const background = getComputedStyle(document.querySelector<HTMLElement>(".kid-ui")!).backgroundColor;
    return ["kid-source", "kid-example", "kid-remaining"].map((className) => {
      const element = document.querySelector<HTMLElement>(`.${className}`)!;
      return contrast(getComputedStyle(element).color, background);
    });
  });
  for (const [index, ratio] of ratios.entries()) {
    expect.soft(ratio, ["source", "example", "remaining"][index]).toBeGreaterThanOrEqual(4.5);
  }
});

test("long options remain readable and selectable", async ({ page }) => {
  const task = taskFor("reading");
  if (task.prompt.kind !== "reading") throw new Error("invalid reading fixture");
  task.prompt.options[2]!.text = "bardzo długi wariant odpowiedzi z wyjaśnieniem dla dziecka";
  const attempt = {
    attemptId: "10000000-0000-4000-8000-000000000010", taskId, state: "completed" as const,
    modality: "choice" as const, feedback: { kind: "great" as const, correctText: "kot" },
    taskState: "completed" as const, stepId: null, receivedAt: "2026-10-11T10:00:00.000Z", completedAt: "2026-10-11T10:00:01.000Z",
  };
  await installKidUiFixture(page, { ...recallFixture(), tasks: [task], attempts: [attempt] });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  const longOption = page.getByTestId("kid-option").filter({ hasText: task.prompt.options[2]!.text });
  await expect(longOption).toContainText(task.prompt.options[2]!.text);
  await longOption.click();
  await expect(page.getByTestId("kid-feedback")).toBeVisible();
});

test("written input preserves its value and focus when the viewport shrinks", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await openTask(page, taskFor("spelling"));
  const input = page.getByTestId("kid-input");
  await input.fill("Monday");
  await input.focus();
  await page.setViewportSize({ width: 390, height: 520 });
  await expect(input).toHaveValue("Monday");
  expect(await input.evaluate((element) => element === document.activeElement)).toBe(true);
});

test("letter input preserves its value and focus when the viewport shrinks", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await openTask(page, taskFor("letter_completion"));
  const gap = page.getByTestId("kid-letter-input");
  await gap.fill("a");
  await gap.focus();
  await page.setViewportSize({ width: 390, height: 470 });
  await expect(gap).toHaveValue("a");
  expect(await gap.evaluate((element) => element === document.activeElement)).toBe(true);
});

test("written actions remain reachable at a 350px viewport height", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 350 });
  await openTask(page, taskFor("recall"));
  for (const action of ["kid-submit", "kid-record", "kid-not-remember"]) {
    if (action === "kid-record") continue; // This fixture disables the microphone.
    const button = page.getByTestId(action);
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await expect(page.getByTestId("kid-input")).toBeVisible();
});

for (const recordingMode of ["hold", "toggle"] as const) {
  test(`speech recording honors the ${recordingMode} profile without a child mode picker`, async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia: () => new Promise<MediaStream>(() => undefined) },
      });
      // WR-02: uprawnienie mikrofonu "granted", aby auto-próba mogła sama
      // rozpocząć przygotowanie (wiszący getUserMedia utrzymuje fazę preparing)
      Object.defineProperty(navigator, "permissions", {
        configurable: true,
        value: { query: async () => ({ state: "granted" }) },
      });
    });
    const fixture = recallFixture(recordingMode);
    fixture.session.microphoneEnabled = true;
    await installKidUiFixture(page, { ...fixture, tasks: [taskFor("speech")] });
    await page.goto("/");
    await page.getByTestId("kid-profile").click();
    await page.getByTestId("kid-deck").click();
    await expect(page.getByTestId("kid-record")).toBeVisible();
    await expect(page.getByTestId("kid-record-mode")).toHaveCount(0);
    await expect(page.getByText("Wolisz nacisnąć raz? Zmień tryb")).toHaveCount(0);
    const recordButton = page.getByTestId("kid-record");
    // Auto-próba mowy (quick 261021-lsw): przygotowanie mikrofonu startuje
    // samo po wyświetleniu zadania — data-phase=preparing pojawia się bez
    // kliku i wisi na nie rozwiązującym się getUserMedia
    await expect(recordButton).toHaveAttribute("data-phase", "preparing");
    if (recordingMode === "hold") {
      await expect(recordButton).toContainText("Przytrzymaj");
    } else {
      await expect(recordButton).toContainText("Nagraj");
    }
  });
}

type MicrophoneOptions = NonNullable<Parameters<typeof installFakeMicrophone>[1]>;

/** Wysokość samego tekstu: pole statusu ma stałą wysokość, więc jego prostokąt nie pokazałby wylania. */
const textHeight = (element: Locator) => element.evaluate((node) => {
  const range = document.createRange();
  range.selectNodeContents(node);
  const lines = [...range.getClientRects()].map((rect) => rect.top);
  return new Set(lines).size * parseFloat(getComputedStyle(node).lineHeight);
});

/** Zadanie „Powiedz na głos” z mikrofonem, o który aplikacja jeszcze nie prosiła. */
async function openSpeech(page: Parameters<typeof installKidUiFixture>[0], recordingMode: "hold" | "toggle", microphone: MicrophoneOptions = {}, task = taskFor("speech"), attempts: KidUiFixture["attempts"] = []) {
  await installFakeMicrophone(page, { permission: "prompt", ...microphone });
  const fixture = recallFixture(recordingMode);
  fixture.session.microphoneEnabled = true;
  await installKidUiFixture(page, { ...fixture, tasks: [task], attempts });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  // Świeży panel przez chwilę nie przyjmuje dotknięć (useTapGuard).
  await expect(page.locator("[data-tap-guard]")).toHaveCount(0);
}

for (const recordingMode of ["hold", "toggle"] as const) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 320, height: 640 }]) {
    test(`the record control looks like a button in every phase (${recordingMode}, ${viewport.width}x${viewport.height})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await page.clock.install();
      await openSpeech(page, recordingMode, { hold: true });
      const record = page.getByTestId("kid-record");
      const status = page.getByTestId("kid-record-status");
      const fill = () => record.evaluate((element) => getComputedStyle(element).backgroundColor);
      const expectButton = async (phase: string) => {
        await record.scrollIntoViewIfNeeded();
        const contrast = await paintedContrast(record);
        expect(contrast.border, `${phase} edge`).toBeGreaterThanOrEqual(3);
        expect(contrast.text, `${phase} text`).toBeGreaterThanOrEqual(4.5);
        const box = (await record.boundingBox())!;
        expect(box.height, `${phase} height`).toBeGreaterThanOrEqual(54);
        expect(box.x, `${phase} left`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `${phase} right`).toBeLessThanOrEqual(viewport.width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${phase} overflow`).toBeLessThanOrEqual(0);
        await page.screenshot({ path: testInfo.outputPath(`record-${phase}.png`) });
      };
      // Tekst pod przyciskiem mieści się w zarezerwowanym wierszu, więc nie nachodzi na wskaźnik nagrywania.
      const expectStatus = async (text: string) => {
        await expect(status).toHaveText(text);
        expect(await textHeight(status), text).toBeLessThanOrEqual(40);
      };
      const press = async () => {
        if (recordingMode === "toggle") return record.click();
        const box = (await record.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
      };

      await expectStatus(recordingMode === "hold" ? "Przytrzymaj, żeby włączyć mikrofon." : "Dotknij, żeby włączyć mikrofon.");
      await expectButton("not-ready");

      await press();
      await expect(record).toHaveAttribute("data-phase", "preparing");
      await expectStatus("Włączam mikrofon…");
      await expectButton("preparing");

      await releaseMicrophone(page);
      await expect(record).toHaveAttribute("data-ready", "true");
      await page.mouse.up();
      await expectStatus(recordingMode === "hold" ? "Mikrofon działa. Przytrzymaj i powiedz." : "Mikrofon działa. Dotknij i powiedz.");
      await expectButton("ready");
      const resting = await fill();

      // Zegar stoi, więc nagranie trwa 0 ms i jest „za krótkie” niezależnie od tego, jak długo trwają pomiary i zrzut.
      await page.clock.setFixedTime(Date.now());
      await press();
      await expect(record).toHaveAttribute("data-phase", "recording");
      await expect(record).toHaveText("Słucham — mów teraz");
      await expectStatus(recordingMode === "hold" ? "Puść, gdy skończysz." : "Dotknij, gdy skończysz.");
      await expect(page.getByTestId("kid-record-controls")).not.toContainText("Nagrywam");
      await expect(page.getByTestId("kid-input-level")).toBeVisible();
      await expectButton("recording");
      expect(await fill(), "recording differs from rest by more than text").not.toBe(resting);
      if (recordingMode === "hold") await page.mouse.up(); else await record.click();
      await expectStatus(recordingMode === "hold" ? "Za krótko. Przytrzymaj i powiedz całe słowo." : "Za krótko. Dotknij i powiedz całe słowo.");
    });
  }
}

for (const recordingMode of ["hold", "toggle"] as const) {
  test(`silence after an automatic recording says what to do next (${recordingMode})`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openSpeech(page, recordingMode, { permission: "granted", level: 0 });
    const record = page.getByTestId("kid-record");
    await expect(record).toHaveAttribute("data-phase", "recording", { timeout: 10_000 });
    const status = page.getByTestId("kid-record-status");
    await expect(status).toHaveText("Dotknij, gdy skończysz."); // nikt nie trzyma przycisku, także w trybie „przytrzymaj”
    await record.click();
    await expect(status).toHaveText(recordingMode === "hold"
      ? "Nie słychać słowa. Przytrzymaj i powiedz jeszcze raz."
      : "Nie słychać słowa. Dotknij i powiedz jeszcze raz.");
    expect(await textHeight(status)).toBeLessThanOrEqual(40);
  });
}

// Głośnik stoi przy słowie, a nie samotnie na dole; miejsce nagrywania jest całe w oknie i nie rusza się aż do wyniku.
const spokenAssetId = "10000000-0000-4000-8000-000000000006";
const SPOKEN: Record<string, TaskDto["prompt"]> = {
  "no picture": { kind: "speech", text: "caterpillar", audioAssetId: spokenAssetId, imageAssetId: null, visualType: "none" },
  picture: { kind: "speech", text: "caterpillar", audioAssetId: spokenAssetId, imageAssetId: spokenAssetId, visualType: "image" },
  number: { kind: "speech", text: "twelve", audioAssetId: spokenAssetId, imageAssetId: null, visualType: "number", visualData: { count: 12 } },
  sequence: { kind: "speech", text: "Wednesday", audioAssetId: spokenAssetId, imageAssetId: null, visualType: "sequence", visualData: { position: 3, total: 7, sequenceStart: "Monday" } },
  "picture alone": { kind: "picture_speech", visual: { kind: "image", imageAssetId: spokenAssetId }, audioAssetId: spokenAssetId },
};
for (const [stimulus, prompt] of Object.entries(SPOKEN)) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 640 }, { width: 320, height: 640 }, { width: 844, height: 390 }]) {
    test(`speaking: the speaker stands by the word and the recording area stays whole (${stimulus}, ${viewport.width}x${viewport.height})`, async ({ page, context }, testInfo) => {
      const task: TaskDto = { ...taskFor("speech"), prompt };
      const target = prompt.kind === "speech" ? "kid-target" : "kid-illustration";
      await page.setViewportSize(viewport);
      await openSpeech(page, "toggle", {}, task, [{ attemptId: "10000000-0000-4000-8000-000000000010", taskId: task.taskId, state: "completed", modality: "audio", feedback: { kind: "great" },
        taskState: "answered", stepId: "s", receivedAt: "2026-10-11T10:00:01.000Z", completedAt: "2026-10-11T10:00:02.000Z" }]);
      const [word, listen, recorder, record] = [target, "kid-play", "kid-record-controls", "kid-record"].map((testId) => page.getByTestId(testId)) as [Locator, Locator, Locator, Locator];
      const box = async (locator: Locator) => (await locator.boundingBox())!;
      const landscape = viewport.height < 480;
      const byTheWord = async (target: { word: Locator; listen: Locator }) => {
        const [text, speaker] = [await box(target.word), await box(target.listen)];
        if (landscape) {
          expect(speaker.x - text.x - text.width, "speaker beside the word").toBeGreaterThanOrEqual(8);
          expect(Math.abs(speaker.y + speaker.height / 2 - text.y - text.height / 2), "on one line with the word").toBeLessThanOrEqual(2);
        } else {
          expect(speaker.y - text.y - text.height, "speaker right under the word").toBeGreaterThanOrEqual(8);
          expect(speaker.y - text.y - text.height, "speaker right under the word").toBeLessThanOrEqual(16);
        }
      };
      const expectWhole = async (phase: string) => {
        await expect(recorder, phase).toBeInViewport({ ratio: 1 });
        const [area, material] = [await box(recorder), await box(page.getByTestId("kid-material"))];
        expect(area.y + area.height, `${phase}: not cut by the material`).toBeLessThanOrEqual(material.y + material.height + 1);
        return area;
      };
      await byTheWord({ word, listen });
      if (stimulus === "sequence") {
        const strip = await box(page.locator(".kid-visual-sequence"));
        expect(strip.width / strip.height, "the days fill the strip").toBeGreaterThanOrEqual(3);
        expect(strip.height, "the days are readable").toBeGreaterThanOrEqual(64);
      }
      const idle = await expectWhole("not ready");
      await record.click();
      await expect(record).toHaveAttribute("data-ready", "true");
      expect(await expectWhole("ready")).toEqual(idle);
      await record.click();
      await expect(record).toHaveAttribute("data-phase", "recording");
      expect(await expectWhole("recording")).toEqual(idle);
      await expect(listen).toBeDisabled();
      await page.screenshot({ path: testInfo.outputPath("recording.png") });
      await page.waitForTimeout(700); // krótsze nagranie nie jest wysyłane
      await record.click();
      await expect(page.getByTestId("kid-next")).toBeVisible({ timeout: 5_000 });
      await expect(listen).toBeDisabled();
      const [button, panel] = [await box(record), await box(page.getByTestId("kid-feedback-dock"))];
      expect(button.y + button.height, "result under the button").toBeLessThanOrEqual(panel.y);
      // W niskim oknie przewija się cała strona; w pionie wynik niczego nie rusza.
      if (!landscape) expect(await box(recorder), "nothing moves for the result").toEqual(idle);
      await byTheWord({ word, listen });
      await waitForSettledPicture(page);
      await page.screenshot({ path: testInfo.outputPath("result.png") });

      const silent = await context.newPage();
      await silent.setViewportSize(viewport);
      await openTask(silent, task);
      await byTheWord({ word: silent.getByTestId(target), listen: silent.getByTestId("kid-play") });
    });
  }
}

for (const kind of ["speech", "picture_speech", "picture_recall"] as const) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    for (const path of ["denied", "off"] as const) {
      test(`${kind} without a microphone continues with the main action (${path}, ${viewport.width}x${viewport.height})`, async ({ page }, testInfo) => {
        await page.setViewportSize(viewport);
        const task = taskFor(kind);
        if (task.prompt.kind === "picture_speech") task.prompt.audioAssetId = "10000000-0000-4000-8000-000000000006";
        // Ilustracja jest wyższa niż kolor: najciaśniejszy przypadek w niskim oknie.
        if ("visual" in task.prompt) task.prompt.visual = { kind: "image", imageAssetId: "10000000-0000-4000-8000-000000000006" };
        if (path === "denied") {
          await openSpeech(page, "hold", { deny: true }, task);
          await page.getByTestId("kid-record").click();
          await expect(page.getByTestId("kid-mic-denied-notice")).toHaveText("Nie udało się włączyć mikrofonu. Możesz uczyć się bez nagrywania.");
          await expect(page.getByTestId("kid-mic-denied-notice")).toBeInViewport({ ratio: 1 });
        } else {
          await openTask(page, task);
          await expect(page.getByTestId("kid-technical-next")).toBeVisible();
          await expect(page.getByTestId("kid-mic-denied-notice")).toBeEmpty();
        }
        await expect(page.getByTestId("kid-record")).toHaveCount(0);
        await expect(page.getByText(kind === "picture_recall" ? "Jak jest po angielsku?" : "Powiedz na głos.")).toHaveCount(1);
        const next = page.getByTestId("kid-technical-next");
        await expect(next).toHaveAttribute("data-variant", "filled");
        await expect(next).toBeInViewport({ ratio: 0.99 }); // bez przewijania
        if (kind === "picture_recall") {
          await expect(page.getByTestId("kid-not-remember")).toBeInViewport({ ratio: 0.99 });
          expect((await page.getByTestId("kid-not-remember").boundingBox())!.height).toBeGreaterThanOrEqual(48);
        }
        const listen = kind === "picture_recall" ? page.getByRole("button", { name: "Posłuchaj", exact: true }) : page.getByTestId("kid-play");
        const [button, slot, play] = [(await next.boundingBox())!, (await page.getByTestId("kid-primary-slot").boundingBox())!, (await listen.boundingBox())!];
        expect(button.height).toBeGreaterThanOrEqual(54);
        expect(Math.abs(button.width - slot.width), "full-width main action").toBeLessThanOrEqual(1);
        expect(Math.min(play.width, play.height)).toBeGreaterThanOrEqual(48);
        expect(play.y + play.height, "listen button above the main action").toBeLessThanOrEqual(button.y);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        await page.screenshot({ path: testInfo.outputPath(`${kind}-${path}.png`) });
      });
    }
  }
}

test("a denied microphone stays explained after losing focus and in the next spoken task", async ({ page }) => {
  await installFakeMicrophone(page, { permission: "prompt", deny: true });
  const fixture = recallFixture("hold");
  fixture.session.microphoneEnabled = true;
  const nextId = "10000000-0000-4000-8000-000000000099";
  await installKidUiFixture(page, {
    ...fixture,
    tasks: [taskFor("speech"), { ...taskFor("picture_speech"), taskId: nextId }],
    attempts: [{ attemptId: "10000000-0000-4000-8000-000000000098", taskId, state: "completed", modality: "skip", feedback: null,
      taskState: "completed", stepId: null, receivedAt: "2026-10-11T10:00:00.000Z", completedAt: "2026-10-11T10:00:01.000Z" }],
  });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.locator("[data-tap-guard]")).toHaveCount(0);
  await page.getByTestId("kid-record").click();
  const notice = page.getByTestId("kid-mic-denied-notice");
  await expect(notice).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(notice).toHaveText("Nie udało się włączyć mikrofonu. Możesz uczyć się bez nagrywania.");
  await page.getByTestId("kid-technical-next").click();
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-exercise")).toHaveAttribute("data-prompt-kind", "picture_speech");
  await expect(notice).toHaveText("Nie udało się włączyć mikrofonu. Możesz uczyć się bez nagrywania.");
});

test("a long written answer remains fully available after viewport shrink", async ({ page }) => {
  const task = taskFor("spelling");
  if (task.prompt.kind !== "spelling") throw new Error("invalid spelling fixture");
  task.prompt.prompt = "bardzo długi opis polecenia, który powinien pozostać czytelny przy zmianie wysokości";
  await page.setViewportSize({ width: 360, height: 520 });
  await openTask(page, task);
  const input = page.getByTestId("kid-input");
  const answer = "long-answer-with-every-letter-preserved";
  await input.fill(answer);
  await page.setViewportSize({ width: 360, height: 350 });
  await expect(input).toHaveValue(answer);
  await expect(page.getByTestId("kid-source")).toHaveText(task.prompt.prompt);
  await page.getByTestId("kid-submit").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("kid-submit")).toBeEnabled();
});

for (const kind of ["recall", "spelling", "letter_completion", "speech"] as const) {
  test(`${kind} uses the shared material surface without a nested task card`, async ({ page }) => {
    await openTask(page, taskFor(kind));
    await expect(page.getByTestId("kid-material").locator(".kid-card")).toHaveCount(0);
    if (kind === "recall" || kind === "spelling" || kind === "letter_completion") {
      await expect(page.getByTestId("kid-submit").locator("xpath=ancestor::*[@data-testid='kid-exercise-actions']")).toHaveCount(1);
    }
  });
}

test("speech play action uses the shared speaker icon instead of an emoji", async ({ page }) => {
  await openTask(page, taskFor("speech"));
  const play = page.getByTestId("kid-play");
  await expect(play).toHaveAccessibleName("Posłuchaj");
  await expect(play.locator("svg")).toBeVisible();
  await expect(play).not.toContainText("🔊");
});

test("record control uses the shared microphone icon instead of an emoji", async ({ page }) => {
  // Auto-próba mowy przygotowuje mikrofon zaraz po wyświetleniu zadania;
  // wiszący getUserMedia utrzymuje fazę preparing, więc przycisk (i ikona)
  // pozostaje w DOM deterministycznie — realne API headless odmawia od razu.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: () => new Promise<MediaStream>(() => undefined) },
    });
  });
  const fixture = recallFixture();
  fixture.session.microphoneEnabled = true;
  await installKidUiFixture(page, { ...fixture, tasks: [taskFor("speech")] });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  const record = page.getByTestId("kid-record");
  await expect(record.locator("svg")).toBeVisible();
  await expect(record).not.toContainText("🎤");
});

for (const kind of ["reading", "listening"] as const) {
test(`${kind} choice keeps the highlighted option and readable success action in the frame`, async ({ page }) => {
  const task = taskFor(kind);
  const attempt = {
    attemptId: "10000000-0000-4000-8000-000000000010", taskId, state: "completed" as const,
    modality: "choice" as const, feedback: { kind: "great" as const }, taskState: "completed" as const,
    stepId: null, receivedAt: "2026-10-11T10:00:00.000Z", completedAt: "2026-10-11T10:00:01.000Z",
  };
  await installKidUiFixture(page, { ...recallFixture(), tasks: [task], attempts: [attempt] });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  if (kind === "listening") {
    // Pierwszy odsłuch otwiera odpowiedzi, powtórny pada: komunikat ma rozpychać
    // pasek statusu i nie może przykrywać celu dotykowego odpowiedzi (regresja
    // dłuższego tekstu PR #145).
    await expect(page.getByTestId("kid-option").first()).toBeEnabled();
    await page.route("**/api/v1/media/**", (route) => route.fulfill({ status: 500, body: "" }));
    await page.getByTestId("kid-play").click();
    const notice = page.getByTestId("kid-task-audio-error");
    await expect(notice).toBeVisible();
    const noticeBox = await notice.boundingBox();
    const materialBox = await page.getByTestId("kid-material").boundingBox();
    expect(noticeBox).not.toBeNull();
    expect(materialBox).not.toBeNull();
    expect(noticeBox!.y + noticeBox!.height).toBeLessThanOrEqual(materialBox!.y + 1);
  }
  const correct = page.getByTestId("kid-option").first();
  await correct.click();
  await expect(correct).toHaveClass(/kid-option--correct/);
  await expect(correct).toBeDisabled();
  // One non-color outcome marker: AnswerGrid's ✓ badge, no legacy ::before copy.
  await expect(correct.getByTestId("kid-outcome-correct")).toBeVisible();
  expect(await correct.evaluate((element) => getComputedStyle(element, "::before").content)).toBe("none");
  await expectReadableOnDarkContainer(correct);
  await expect(page.getByTestId("kid-feedback-dock")).toContainText("Świetnie");
  await expect(page.getByTestId("kid-next")).toBeInViewport();
});
}

test("written feedback moves focus out of the answer field without opening a modal", async ({ page }) => {
  const task = taskFor("spelling");
  const attempt = {
    attemptId: "10000000-0000-4000-8000-000000000010", taskId, state: "completed" as const,
    modality: "text" as const, feedback: { kind: "incorrect" as const, correctText: "cat" },
    taskState: "issued" as const, stepId: "feedback-step", receivedAt: "2026-10-11T10:00:00.000Z", completedAt: "2026-10-11T10:00:01.000Z",
  };
  await installKidUiFixture(page, { ...recallFixture(), tasks: [task], attempts: [attempt] });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  const input = page.getByTestId("kid-input");
  await input.fill("wrong");
  await input.focus();
  await page.getByTestId("kid-submit").click();
  const feedback = page.getByTestId("kid-feedback");
  await expect(feedback.getByTestId("kid-feedback-correct-answer")).toHaveText("cat");
  await expect(feedback).not.toHaveJSProperty("open", true);
  await expect(page.getByTestId("kid-next")).toBeInViewport();
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("kid-feedback-title");
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe("hidden");
});
