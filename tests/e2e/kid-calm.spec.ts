import { expect, test, type Page } from "@playwright/test";
import { nextFrames, waitForSettledPicture } from "./helpers/kid-frame";
import { recallFixture, taskFor } from "./helpers/kid-fixtures";
import { installKidUiFixture } from "./helpers/kid-ui-fixture";

/** Ekran zadania „Spokojny” (spec `spec-spokojny-kid-ui`): układ i wygląd przy wyłączonym ruchu. API zaślepione w przeglądarce. */

/** Lewa krawędź, góra, szerokość i wysokość w pikselach. */
type Box = readonly [x: number, y: number, width: number, height: number];
const WRITING_PARTS = ["kid-source", "kid-input", "kid-submit"] as const;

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

/** Zmierzone przed kierunkiem „Spokojny” (2026-12-24, Windows); nie poprawiaj pod nowy wygląd. */
const WRITING: ReadonlyArray<{ name: string; viewport: { width: number; height: number }; keyboard?: true; boxes: Record<(typeof WRITING_PARTS)[number], Box> }> = [
  { name: "390x844", viewport: { width: 390, height: 844 },
    boxes: { "kid-source": [165.4, 168, 59.3, 58], "kid-input": [16, 242, 358, 61.7], "kid-submit": [16, 774, 201.1, 54] } },
  { name: "360x688", viewport: { width: 360, height: 688 },
    boxes: { "kid-source": [150.4, 160, 59.3, 58], "kid-input": [16, 234, 328, 61.7], "kid-submit": [16, 608.8, 183.8, 63.2] } },
  { name: "390x844 with the keyboard open", viewport: { width: 390, height: 844 }, keyboard: true,
    boxes: { "kid-source": [165.4, 180, 59.3, 58], "kid-input": [16, 254, 358, 61.7], "kid-submit": [16, 323.7, 201.1, 54] } },
];

for (const kind of ["recall", "spelling"] as const) {
  for (const { name, viewport, keyboard, boxes } of WRITING) {
    test(`writing keeps its place: ${kind}, ${name}`, async ({ page }) => {
      await openWriting(page, kind, viewport);
      if (keyboard) await openKeyboard(page);
      await waitForSettledPicture(page);
      await nextFrames(page);
      for (const part of WRITING_PARTS) {
        const { x, y, width, height } = (await page.getByTestId(part).boundingBox())!;
        [x, y, width, height].forEach((value, index) => {
          expect(Math.abs(value - boxes[part][index]!), `${part}: ${JSON.stringify({ was: boxes[part], now: [x, y, width, height] })}`).toBeLessThanOrEqual(1);
        });
      }
    });
  }
}
