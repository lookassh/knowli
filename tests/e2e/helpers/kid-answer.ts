import type { TaskDto } from "@learning/contracts";
import type { Page } from "@playwright/test";

/** Błędna (dowolna) odpowiedź na pokazane zadanie. */
export async function giveWrongAnswer(page: Page, prompt: TaskDto["prompt"]): Promise<void> {
  const clickAll = async (testId: string) => { for (let left = await page.getByTestId(testId).count(); left > 0; left -= 1) await page.getByTestId(testId).first().click(); };
  switch (prompt.kind) {
    case "lesson_notice": return page.getByTestId("kid-lesson-notice-word").first().click();
    case "lesson_order": await clickAll("kid-lesson-order-block"); break;
    case "lesson_cloze": for (const _ of prompt.segments.filter((segment) => "gapId" in segment)) await page.getByTestId("kid-lesson-cloze-option").first().click(); break;
    case "lesson_keywords": for (const nth of [0, 1]) await page.getByTestId("kid-option").nth(nth).click(); break;
    case "lesson_match":
      for (const nth of prompt.left.keys()) {
        await page.getByTestId("kid-lesson-match-left").nth(nth).click();
        await page.getByTestId("kid-lesson-match-right").nth(nth).click();
      }
      break;
    case "lesson_group":
      for (const _ of prompt.items) {
        await page.getByTestId("kid-lesson-group-item").first().click();
        await page.getByTestId("kid-lesson-group-target").first().click();
      }
      break;
    default:
      if ("options" in prompt) return page.getByTestId("kid-option").first().click();
      for (const field of await page.getByRole("textbox").all()) await field.fill("a");
  }
  await page.locator("[data-testid='kid-submit'], [data-testid='kid-lesson-check']").click();
}
