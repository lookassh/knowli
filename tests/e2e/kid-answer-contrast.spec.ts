import { expect, test, type Locator } from "@playwright/test";
import { installKidUiFixture } from "./helpers/kid-ui-fixture";
import { openPictureChoice, pictureVocabularyFixture } from "./helpers/picture-fixtures";
import { kidTokenColor, ownColorContrast, paintedContrast } from "./helpers/contrast";
import { resizeAndSettle } from "./helpers/kid-layout";

async function expectReadable(control: Locator) {
  const contrast = await control.evaluate((element) => {
    const style = getComputedStyle(element);
    const luminance = (color: string) => {
      const channels = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
    };
    const text = luminance(style.color);
    const background = luminance(style.backgroundColor);
    return { color: style.color, background: style.backgroundColor,
      ratio: (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05) };
  });
  expect(contrast.ratio, JSON.stringify(contrast)).toBeGreaterThanOrEqual(4.5);
}

test("round audio buttons keep a readable icon on their resting background", async ({ page }, testInfo) => {
  const fixture = pictureVocabularyFixture();
  const assetId = "10000000-0000-4000-8000-000000000012";
  fixture.tasks = [{ ...fixture.tasks[0]!, exerciseType: "exposure", direction: null, prompt: {
    kind: "exposure", source: "kot", target: "cat", example: "The cat is sleeping.",
    audioAssetId: assetId, exampleAudioAssetId: assetId, imageAssetId: assetId, visualType: "image",
  } }];
  await installKidUiFixture(page, fixture);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").first().click();
  for (const testId of ["kid-play", "kid-play-example"]) {
    const control = page.getByTestId(testId);
    await expect(control).toBeVisible();
    await expectReadable(control);
  }
  /* The word's ListenButton (lg) keeps its 64px square and tonal resting
     surface, not the filled primary pill. */
  const play = page.getByTestId("kid-play");
  const box = await play.boundingBox();
  expect(box).not.toBeNull();
  expect(Math.round(box!.width)).toBe(64);
  expect(Math.round(box!.height)).toBe(64);
  const tonal = await kidTokenColor(page, "--md-sys-color-secondary-container");
  await expect.poll(() => play.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(tonal);
  await page.screenshot({ path: testInfo.outputPath("exposure-1366x768.png") });
});

test("round audio button under the picture stays tonal", async ({ page }, testInfo) => {
  /* PictureRecallView renders the lg ListenButton under the picture; it must
     keep the tonal surface regardless of stylesheet order. */
  const fixture = pictureVocabularyFixture();
  const listening = fixture.tasks[1]!;
  fixture.tasks = [{ ...listening, exerciseType: "recall", prompt: { kind: "picture_recall", visual: { kind: "color", color: "#ff0000" } } }];
  fixture.session.microphoneEnabled = false;
  await installKidUiFixture(page, fixture);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").first().click();
  // The pointer still stands where the list button was: off the new screen, so nothing shows its hover color.
  await page.mouse.move(0, 0);
  const play = page.getByTestId("kid-material").locator(".kid-listen");
  await expect(play).toBeVisible();
  await expect(play).toHaveAttribute("data-variant", "tonal");
  const [tonal, onTonal] = await Promise.all([
    kidTokenColor(page, "--md-sys-color-secondary-container"),
    kidTokenColor(page, "--md-sys-color-on-secondary-container"),
  ]);
  const style = await play.evaluate((element) => {
    const computed = getComputedStyle(element);
    return { background: computed.backgroundColor, color: computed.color, border: computed.borderTopColor };
  });
  expect(style).toEqual({ background: tonal, color: onTonal, border: "rgba(0, 0, 0, 0)" });
  await expectReadable(play);
  await page.screenshot({ path: testInfo.outputPath("picture-recall-390x844.png") });
  // The playback stays below the picture in portrait and tablet; a phone on its side has it beside the picture.
  const visual = page.locator(".kid-material .kid-visual");
  for (const viewport of [{ width: 360, height: 800 }, { width: 844, height: 390 }, { width: 768, height: 1024 }]) {
    await resizeAndSettle(page, viewport);
    await play.scrollIntoViewIfNeeded();
    const [picture, button] = [(await visual.boundingBox())!, (await play.boundingBox())!];
    const name = `${viewport.width}x${viewport.height}`;
    if (viewport.height < 480) {
      expect(button.x, `playback beside the picture: ${name}`).toBeGreaterThanOrEqual(picture.x + picture.width - 1);
      expect(Math.abs((button.y + button.height / 2) - (picture.y + picture.height / 2)), `playback centred beside the picture: ${name}`).toBeLessThanOrEqual(2);
      continue;
    }
    expect(button.y, `playback below the picture: ${name}`).toBeGreaterThanOrEqual(picture.y + picture.height - 1);
    expect(Math.abs((button.x + button.width / 2) - (picture.x + picture.width / 2)), `playback centred under the picture: ${name}`).toBeLessThanOrEqual(2);
  }
});

for (const colorScheme of ["light", "dark"] as const) {
  for (const kind of ["reading", "lesson_gap"] as const) {
    test(`${kind} answers remain readable with ${colorScheme} system theme`, async ({ page }, testInfo) => {
      const fixture = pictureVocabularyFixture();
      fixture.profiles[0]!.canRead = true;
      fixture.session.canRead = true;
      fixture.tasks = [{ ...fixture.tasks[0]!, exerciseType: kind, direction: null, prompt: kind === "reading"
        ? { kind, text: "leg", options: [
          { id: "10000000-0000-4000-8000-000000000081", text: "noga" },
          { id: "10000000-0000-4000-8000-000000000082", text: "ręka" },
          { id: "10000000-0000-4000-8000-000000000083", text: "głowa" },
        ] }
        : { kind, instructionPl: "Wpisz poprawną formę czasownika w okienko.", stemWithGap: "We ___ pizza.", hint: "eat" } }];
      await installKidUiFixture(page, fixture);
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.goto("/");
      await page.getByTestId("kid-profile").click();
      await page.getByTestId("kid-deck").first().click();
      const control = page.getByTestId(kind === "reading" ? "kid-option" : "kid-lesson-gap-input");
      await expect(control.first()).toBeVisible();
      if (kind === "lesson_gap") await control.fill("eat");
      for (const element of await control.all()) await expectReadable(element);
      await page.screenshot({ path: testInfo.outputPath(`${kind}-${colorScheme}.png`) });
    });
  }
}

async function openWrittenRecall(page: import("@playwright/test").Page, viewport: { width: number; height: number }) {
  const fixture = pictureVocabularyFixture();
  fixture.tasks = [{ ...fixture.tasks[0]!, exerciseType: "recall", direction: "source_to_target", prompt: { kind: "recall", prompt: "kot" } }];
  fixture.session.microphoneEnabled = false;
  await installKidUiFixture(page, fixture);
  await page.setViewportSize(viewport);
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").first().click();
  await expect(page.getByTestId("kid-input")).toBeVisible();
}

for (const viewport of [{ width: 360, height: 800 }, { width: 844, height: 390 }]) {
  test(`written answer text is large and readable at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    await openWrittenRecall(page, viewport);
    const input = page.getByTestId("kid-input");
    await input.fill("leg");
    const style = await input.evaluate((element) => {
      const computed = getComputedStyle(element);
      return { fontSize: parseFloat(computed.fontSize), fontWeight: Number(computed.fontWeight), fontFamily: computed.fontFamily };
    });
    expect(style.fontSize).toBeGreaterThanOrEqual(24);
    expect(style.fontWeight).toBeGreaterThanOrEqual(600);
    expect(style.fontFamily).toContain("KnowliKidNunito");
    const contrast = await ownColorContrast(input);
    expect(contrast.ratio, JSON.stringify(contrast)).toBeGreaterThanOrEqual(4.5);
    await page.screenshot({ path: testInfo.outputPath(`written-${viewport.width}x${viewport.height}.png`) });
  });
}

test("stimulus word uses the strongest text color", async ({ page }) => {
  await openWrittenRecall(page, { width: 360, height: 800 });
  const onSurface = await kidTokenColor(page, "--md-sys-color-on-surface");
  await expect(page.getByTestId("kid-source")).toBeVisible();
  expect(await page.getByTestId("kid-source").evaluate((element) => getComputedStyle(element).color)).toBe(onSurface);

  const reading = pictureVocabularyFixture();
  reading.profiles[0]!.canRead = true;
  reading.session.canRead = true;
  reading.tasks = [{ ...reading.tasks[0]!, exerciseType: "reading", direction: null, prompt: { kind: "reading", text: "leg", options: [
    { id: "10000000-0000-4000-8000-000000000081", text: "noga" },
    { id: "10000000-0000-4000-8000-000000000082", text: "ręka" },
    { id: "10000000-0000-4000-8000-000000000083", text: "głowa" },
  ] } }];
  await installKidUiFixture(page, reading);
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").first().click();
  await expect(page.getByTestId("kid-word")).toBeVisible();
  expect(await page.getByTestId("kid-word").evaluate((element) => getComputedStyle(element).color)).toBe(onSurface);
});

test("focused answer field and primary slot stay in the viewport on a short screen", async ({ page }) => {
  await openWrittenRecall(page, { width: 360, height: 800 });
  const input = page.getByTestId("kid-input");
  await input.focus();
  await resizeAndSettle(page, { width: 360, height: 400 });
  await expect(input).toBeFocused();
  await expect(input).toBeInViewport();
  await expect(page.getByTestId("kid-primary-slot")).toBeInViewport();
});

test("a disabled main action stays legible and looks inactive", async ({ page }) => {
  await openWrittenRecall(page, { width: 390, height: 844 });
  const check = page.getByTestId("kid-submit");
  await expect(check).toBeDisabled();
  const fill = () => check.evaluate((element) => getComputedStyle(element).backgroundColor);
  const contrast = await paintedContrast(check);
  expect(contrast.text, JSON.stringify(contrast)).toBeGreaterThanOrEqual(3);
  const disabledFill = await fill();
  await page.getByTestId("kid-input").fill("cat");
  await expect(check).toBeEnabled();
  expect(await fill()).not.toBe(disabledFill);
});

test("locked answers stay legible but quieter than the active ones", async ({ page }) => {
  const fixture = pictureVocabularyFixture();
  fixture.profiles[0]!.canRead = true;
  fixture.session.canRead = true;
  fixture.tasks = [{ ...fixture.tasks[0]!, exerciseType: "reading", direction: null, prompt: { kind: "reading", text: "leg", options: [
    { id: "10000000-0000-4000-8000-000000000081", text: "noga" },
    { id: "10000000-0000-4000-8000-000000000082", text: "ręka" },
  ] } }];
  await installKidUiFixture(page, fixture);
  await page.route("**/api/v1/kid/tasks/*/attempts", () => undefined); // odpowiedź w drodze: opcje są zablokowane
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").first().click();
  const other = page.getByTestId("kid-option").nth(1);
  const active = await paintedContrast(other);
  await page.getByTestId("kid-option").first().click();
  await expect(other).toBeDisabled();
  const locked = await paintedContrast(other);
  expect(locked.text, JSON.stringify(locked)).toBeGreaterThanOrEqual(3);
  expect(locked.text).toBeLessThan(active.text);
});

test("locked picture answers get a quieter tile, the picture itself does not fade", async ({ page }, testInfo) => {
  await openPictureChoice(page, pictureVocabularyFixture());
  await page.route("**/api/v1/kid/tasks/*/attempts", () => undefined); // odpowiedź w drodze: opcje są zablokowane
  const other = page.getByTestId("kid-option").nth(1);
  await expect(other).toBeEnabled();
  const active = await paintedContrast(other);
  await page.getByTestId("kid-option").first().click();
  await expect(other).toBeDisabled();
  // Ramka jest przezroczysta, więc „border” mierzy tło kafelka na tle ekranu.
  await expect.poll(async () => (await paintedContrast(other)).border).toBeLessThan(active.border);
  await page.screenshot({ path: testInfo.outputPath("locked-tiles.png") });
  expect(await other.evaluate((tile) => [tile, ...tile.querySelectorAll("*")].map((element) => getComputedStyle(element).opacity).every((opacity) => opacity === "1"))).toBe(true);
});
