import { expect, test, type Page } from "@playwright/test";
import { nextFrames, waitForSettledPicture } from "./helpers/kid-frame";
import { recallFixture, taskFor } from "./helpers/kid-fixtures";
import { installKidUiFixture } from "./helpers/kid-ui-fixture";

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
