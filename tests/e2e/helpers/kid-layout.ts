import { expect, type Locator, type Page } from "@playwright/test";

export interface Rect { left: number; top: number; right: number; bottom: number; width: number; height: number }
export interface Viewport { width: number; height: number }

/** Resizes the page and waits two frames (KidPage re-measures) and the web fonts, so geometry is not taken with fallback fonts under font-display: swap. */
export async function resizeAndSettle(page: Page, viewport: Viewport): Promise<void> {
  await page.setViewportSize(viewport);
  await page.evaluate(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    await document.fonts.ready;
  });
}

/** Page width, document scroll width and the rectangle of each selector (each must exist). */
export async function measure<K extends string>(page: Page, selectors: Record<K, string>): Promise<{ innerWidth: number; scrollWidth: number } & Record<K, Rect>> {
  return page.evaluate((entries) => {
    const rects = Object.fromEntries(Object.entries(entries).map(([key, selector]) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`missing ${selector}`);
      const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
      return [key, { left, top, right, bottom, width, height }];
    }));
    return { innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, ...rects };
  }, selectors as Record<string, string>) as Promise<{ innerWidth: number; scrollWidth: number } & Record<K, Rect>>;
}

/** The band header starts at the top edge and spans the KidScreen column exactly. */
export function expectBandSpansRoot(layout: { band: Rect; root: Rect }, name: string): void {
  expect(Math.round(layout.band.top), `band top: ${name}`).toBe(0);
  expect(Math.abs(layout.band.left - layout.root.left), `band left: ${name}`).toBeLessThanOrEqual(1);
  expect(Math.abs(layout.band.right - layout.root.right), `band right: ${name}`).toBeLessThanOrEqual(1);
}

/** A rectangle stays inside the KidScreen column (1 px rounding tolerance). */
export function expectInsideRoot(rect: Rect, root: Rect, label: string): void {
  expect(rect.left, `${label} left`).toBeGreaterThanOrEqual(root.left - 1);
  expect(rect.right, `${label} right`).toBeLessThanOrEqual(root.right + 1);
}

/** Text that leaves its button, row or screen, words broken between two lines, and the sideways scroll of the page. */
export async function textProblems(root: Locator): Promise<{ scroll: number; outside: string[]; broken: string[] }> {
  return root.evaluate((screen) => {
    const outside: string[] = [];
    const broken: string[] = [];
    const texts = document.createTreeWalker(screen, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const parent = texts.currentNode.parentElement!;
      if (texts.currentNode.textContent!.trim() === "") continue;
      // Names for a screen reader only and the initial value of a text field are not on the screen.
      if (parent.closest(".kid-visually-hidden, textarea") || parent.clientWidth === 1) continue;
      const range = document.createRange();
      range.selectNodeContents(texts.currentNode);
      const [text, box] = [range.getBoundingClientRect(), (parent.closest("button, li, .kid-mock-score") ?? screen).getBoundingClientRect()];
      if (text.left < box.left - 1 || text.right > box.right + 1) outside.push(texts.currentNode.textContent!);
      for (const word of texts.currentNode.textContent!.matchAll(/\p{L}+\p{P}?/gu)) {
        range.setStart(texts.currentNode, word.index);
        range.setEnd(texts.currentNode, word.index + word[0].length);
        if (new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size > 1) broken.push(word[0]);
      }
    }
    return { scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth, outside, broken };
  });
}
