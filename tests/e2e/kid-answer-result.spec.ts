import { expect, test, type Page } from "@playwright/test";
import type { AttemptDto, FeedbackDto, TaskDto } from "@learning/contracts";
import { installKidUiFixture, type KidUiFixture } from "./helpers/kid-ui-fixture";
import { installFakeMicrophone } from "./helpers/fake-microphone";
import { expectDockSettled, nextFrames } from "./helpers/kid-frame";
import { textProblems } from "./helpers/kid-layout";
import { kidTokenColor, paintedContrast } from "./helpers/contrast";

/**
 * Czytelny wynik odpowiedzi (API zaślepione w przeglądarce): ✓/✕ na elementach dziecka
 * i rozwiązanie w wierszach (`itemResults`), tytuł zamkniętego zadania, ujawnienie w lekcji,
 * komunikat po ostatniej próbie słówka oraz brak przeciętych wierszy przy otwartym panelu.
 */
const PHONE = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };
const u = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [childId, deckId, sessionId, taskId] = [u(1), u(2), u(3), u(4)] as const;
const items = (from: number, ...texts: string[]) => texts.map((text, index) => ({ id: u(from + index), text }));

const task = (prompt: TaskDto["prompt"], exerciseType: TaskDto["exerciseType"], direction: TaskDto["direction"] = null): TaskDto =>
  ({ taskId, sessionId, ordinal: 2, exerciseType, direction, state: "issued", prompt, remainingAssessed: 5 });
const attempt = (feedback: FeedbackDto, modality: AttemptDto["modality"], extra: Partial<AttemptDto> = {}): AttemptDto => ({
  attemptId: u(10), taskId, state: "completed", modality, feedback, taskState: "answered", stepId: "s1",
  receivedAt: "2026-12-23T10:00:01.000Z", completedAt: "2026-12-23T10:00:02.000Z", ...extra,
});

async function open(page: Page, viewport: { width: number; height: number }, shown: TaskDto, attempts: AttemptDto[], extra: { reveal?: string; microphone?: boolean | "prompt"; canRead?: boolean } = {}): Promise<void> {
  const lesson = shown.exerciseType.startsWith("lesson");
  const fixture: KidUiFixture = {
    profiles: [{ childId, displayName: "Ola", avatarKey: "fox", recordingMode: "hold", canRead: extra.canRead ?? true }],
    decks: [{ deckId, title: "Zestaw", itemCount: 12, independentlyRecalledCount: 5, testDate: null, recommended: true, mockTestAvailable: false, activeSession: null,
      ...(lesson ? { kind: "lesson" as const, subjectTitle: "Przyroda" } : {}) }],
    session: { mode: "training", sessionId, childId, deckId, deckVersionId: u(5), policyId: "default", microphoneEnabled: Boolean(extra.microphone), canRead: extra.canRead ?? true, state: "active",
      taskBudget: 8, tasksIssued: 3, assessedTasksIssued: 3, startedAt: "2026-12-23T10:00:00.000Z", resumed: false },
    tasks: [shown], attempts, uiAudio: { ready: true, assets: {} },
    ...(extra.reveal ? { disclosure: { taskId, stepId: "s0", kind: "hint" as const, reveal: { target: extra.reveal } } } : {}),
  };
  if (extra.microphone) await installFakeMicrophone(page, { permission: extra.microphone === "prompt" ? "prompt" : "granted" });
  await page.setViewportSize(viewport);
  await installKidUiFixture(page, fixture);
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-exercise")).toBeVisible();
  await page.evaluate(async () => { await document.fonts.ready; });
}

/** Panel stoi, a przewinięcie po nim już się odbyło. */
async function settled(page: Page): Promise<void> {
  await expectDockSettled(page);
  await nextFrames(page);
}

async function write(page: Page, text: string): Promise<void> {
  await page.locator(".kid-exercise-frame").locator("input, textarea").first().fill(text);
  await page.getByRole("button", { name: "Sprawdź" }).click();
  await settled(page);
}

/** Wiersze rozwiązania przecięte krawędzią karty wyniku (nad nią, przy przewijanej stronie, wiersz pytania może być lekko ucięty). */
async function cutLines(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const cut: string[] = [];
    const check = (root: Element, box: { top: number; bottom: number }) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.textContent?.trim() || node.parentElement?.closest(".kid-visually-hidden")) continue;
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          for (const edge of [box.top, box.bottom]) {
            // Krój ma zapas nad i pod literami, więc 3 px to jeszcze cały wiersz.
            if (rect.top < edge - 3 && rect.bottom > edge + 3) cut.push(`${node.textContent.trim().slice(0, 40)} @${Math.round(rect.top)}-${Math.round(rect.bottom)} edge ${Math.round(edge)}`);
          }
        }
      }
    };
    const card = document.querySelector(".kid-feedback-content, .kid-speech-feedback__body")!;
    check(card, card.getBoundingClientRect());
    return cut;
  });
}

const result = (list: [number, boolean, number?][]): Pick<AttemptDto, "itemResults"> =>
  ({ itemResults: list.map(([item, correct, target]) => ({ itemId: u(item), correct, ...(target === undefined ? {} : { correctTargetId: u(target) }) })) });

const match = task({ kind: "lesson_match", instructionPl: "Połącz w pary.", left: items(140, "I", "She", "They", "It"),
  right: items(150, "sleeps a lot", "are friends", "am happy", "watches TV", "play tennis"), contentLocale: "en-GB" }, "lesson_match");
const matchAttempt = attempt({ kind: "incorrect", correctText: "I → am happy; She → watches TV; They → are friends; It → sleeps a lot" }, "assignment",
  result([[140, true, 152], [141, true, 153], [142, false, 151], [143, false, 150]]));
async function answerMatch(page: Page): Promise<void> {
  for (const [left, right] of [[0, 2], [1, 3], [2, 0], [3, 1]] as const) {
    await page.getByTestId("kid-lesson-match-left").nth(left).click();
    await page.getByTestId("kid-lesson-match-right").nth(right).click();
  }
  await page.getByTestId("kid-lesson-check").click();
  await settled(page);
}

const animals = ["mucha", "krzyżak", "pszczoła", "kleszcz", "lis", "jeż", "nietoperz", "skorpion"];
const group = task({ kind: "lesson_group", instructionPl: "Pogrupuj zwierzęta.", groups: items(160, "owady", "pajęczaki", "ssaki"), items: items(170, ...animals), contentLocale: "pl-PL" }, "lesson_group");
const groupAttempt = attempt({ kind: "incorrect", correctText: "owady: mucha, pszczoła; pajęczaki: krzyżak, kleszcz, skorpion; ssaki: lis, jeż, nietoperz" }, "assignment",
  result([[170, true, 160], [171, false, 161], [172, true, 160], [173, true, 161], [174, true, 162], [175, true, 162], [176, true, 162], [177, true, 161]]));
async function answerGroup(page: Page): Promise<void> {
  for (const [target, names] of [[0, ["mucha", "krzyżak", "pszczoła"]], [1, ["kleszcz", "skorpion"]], [2, ["lis", "jeż", "nietoperz"]]] as const) {
    await page.getByTestId("kid-lesson-group-target").nth(target).click();
    for (const name of names) await page.getByTestId("kid-lesson-group-item").filter({ hasText: name }).click();
  }
  await page.getByTestId("kid-lesson-check").click();
  await settled(page);
}

const cloze = task({ kind: "lesson_cloze", instructionPl: "Uzupełnij tekst.", segments: [{ text: "Pająk ma " }, { gapId: u(180) }, { text: " nóg, a owad ma ich " }, { gapId: u(181) }, { text: ". Pająk tka " }, { gapId: u(182) }, { text: "." }],
  words: items(190, "sześć", "sieć", "osiem", "skrzydła"), contentLocale: "pl-PL" }, "lesson_cloze");
const clozeAttempt = attempt({ kind: "incorrect", correctText: "Pająk ma osiem nóg, a owad ma ich sześć. Pająk tka sieć." }, "assignment",
  result([[180, false, 192], [181, false, 190], [182, true, 191]]));

const keywords = task({ kind: "lesson_keywords", instructionPl: "Wybierz 2–3 najważniejsze słowa do odpowiedzi.", prompt: "Czym pająk różni się od owada?", options: items(100, "osiem nóg", "sześć nóg", "ogród", "czułki", "kolor"), minSelected: 2, maxSelected: 3 }, "lesson_keywords");
const keywordsAttempt = attempt({ kind: "incorrect", correctText: "osiem nóg, czułki" }, "selection", result([[100, true], [102, false], [103, true]]));

const solutionRows = (page: Page) => page.getByTestId("kid-solution-row");

test("pairs: the child's pairs carry right and wrong marks and the mistakes are listed in rows", async ({ page }) => {
  await open(page, PHONE, match, [matchAttempt]);
  await answerMatch(page);
  const left = page.getByTestId("kid-lesson-match-left");
  await expect(left.getByTestId("kid-item-correct")).toHaveCount(2);
  await expect(left.getByTestId("kid-item-wrong")).toHaveCount(2);
  // Wynik nie tylko kolorem: znak i nazwa dostępna.
  await expect(page.getByRole("button", { name: "I, połączone z: am happy, dobrze" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "They, połączone z: sleeps a lot, źle" })).toHaveCount(1);
  await expect(solutionRows(page)).toHaveText(["They: are friends", "It: sleeps a lot"]);
  await expect(page.getByTestId("kid-feedback")).toContainText("Poprawna odpowiedź");
  // Połowa dobrze to jeszcze nie „prawie”.
  await expect(page.getByTestId("kid-feedback-dock")).toHaveAttribute("data-tone", "incorrect");
  // Fokus stoi na tytule: rozwiązanie z wierszy należy do jego opisu.
  await expect(page.locator("#kid-feedback-title")).toHaveAccessibleDescription(/They ?: are friends.*It ?: sleeps a lot/);
  for (const mark of ["kid-item-correct", "kid-item-wrong"]) {
    const tile = page.getByTestId("kid-lesson-match-left").filter({ has: page.getByTestId(mark) }).first();
    expect((await paintedContrast(tile)).text, `${mark} tile text`).toBeGreaterThanOrEqual(4.5);
  }
});

test("groups: every placed item is marked and stays reachable with the panel open", async ({ page }) => {
  await open(page, PHONE, group, [groupAttempt]);
  await answerGroup(page);
  const members = page.getByTestId("kid-lesson-group-member");
  await expect(members.getByTestId("kid-item-correct")).toHaveCount(7);
  await expect(members.getByTestId("kid-item-wrong")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "krzyżak, źle" })).toHaveCount(1);
  await expect(solutionRows(page)).toHaveText(["krzyżak: pajęczaki"]);
  await expect(page.locator(".kid-lesson-group__bin--active, [data-testid='kid-lesson-group-target'][aria-pressed='true']"), "no group looks chosen after the result").toHaveCount(0);
  // Siedem z ośmiu: „Prawie!” na bursztynowo, bez krzyżyka w panelu.
  await expect(page.locator("#kid-feedback-title")).toHaveText("Prawie!");
  await expect(page.getByTestId("kid-feedback")).toContainText("Poprawna odpowiedź");
  await expect(page.getByTestId("kid-feedback-dock")).toHaveAttribute("data-tone", "partial");
  await expect(page.getByTestId("kid-feedback-tone-icon")).toHaveAttribute("data-icon", "almost");
  const material = page.getByTestId("kid-material");
  for (let index = 0; index < animals.length; index += 1) {
    const box = await members.nth(index).evaluate((member) => {
      const scroller = member.closest(".kid-material")!;
      const place = () => member.getBoundingClientRect();
      scroller.scrollTop += place().top - scroller.getBoundingClientRect().top - 10;
      const rect = place();
      return { top: rect.top, bottom: rect.bottom };
    });
    const [frame, dock] = [(await material.boundingBox())!, (await page.getByTestId("kid-feedback-dock").boundingBox())!];
    expect(box.top, `${index} below the top edge`).toBeGreaterThanOrEqual(frame.y - 1);
    expect(box.bottom, `${index} above the panel`).toBeLessThanOrEqual(dock.y + 1);
  }
});

// Panel nazywa pomyłkę, więc pierwszy zły element widać od razu, a nie dopiero po przewinięciu.
for (const [name, shown, wrongAttempt, answer, wrongItem] of [
  ["groups", group, groupAttempt, answerGroup, "kid-lesson-group-member"],
  ["pairs", task({ ...match.prompt, instructionPl: "Połącz w pary słowa, które razem tworzą zdanie o tym, co ktoś robi." } as TaskDto["prompt"], "lesson_match"),
    { ...matchAttempt, ...result([[140, false, 153], [141, false, 152], [142, false, 151], [143, false, 150]]) }, answerMatch, "kid-lesson-match-left"],
] as [string, TaskDto, AttemptDto, (page: Page) => Promise<void>, string][]) {
  test(`${name}: the first wrong item is in view above the panel on a small phone`, async ({ page }) => {
    await open(page, NARROW, shown, [wrongAttempt]);
    await answer(page);
    const item = page.getByTestId(wrongItem).filter({ has: page.getByTestId("kid-item-wrong") }).first();
    await expect(item).toBeInViewport({ ratio: 0.99 });
    expect((await item.boundingBox())!.y + (await item.boundingBox())!.height).toBeLessThanOrEqual((await page.getByTestId("kid-feedback-dock").boundingBox())!.y + 1);
    await expect(page.locator("#kid-feedback-title")).toBeFocused();
    await expect(page.getByTestId("kid-next")).toBeInViewport({ ratio: 1 });
  });
}

// Wiersz bez zawijania ściskał obie strony naraz: słowa pękały w środku i wychodziły poza panel.
const LONG_WORD = "Konstantynopolitańczykowianeczkaprzedwczorajsza";
const wideMatch = (last: string) => task({ kind: "lesson_match", instructionPl: "Połącz w pary.", left: items(140, "krzyżak", "It", "krzyżak ogrodowy", "osa"),
  right: items(150, "pajęczaki", "is my favourite animal", "pajęczaki sieciowe", last), contentLocale: "pl-PL" }, "lesson_match");
const wideAttempt = attempt({ kind: "incorrect", correctText: "krzyżak → pajęczaki" }, "assignment",
  result([[140, false, 150], [141, false, 151], [142, false, 152], [143, false, 153]]));
for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }]) for (const last of ["owady", LONG_WORD]) {
  test(`every word of the solution rows stays whole and inside the panel at ${viewport.width} px (${last})`, async ({ page }) => {
    await open(page, viewport, wideMatch(last), [wideAttempt]);
    await answerMatch(page);
    await expect(solutionRows(page)).toHaveText(["krzyżak: pajęczaki", "It: is my favourite animal", "krzyżak ogrodowy: pajęczaki sieciowe", `osa: ${last}`]);
    const broken = await page.locator(".kid-feedback-content").evaluate((panel, longWord) => {
      const box = panel.getBoundingClientRect();
      const found: string[] = [];
      const walker = document.createTreeWalker(panel.querySelector(".kid-solution")!, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node.parentElement?.closest(".kid-visually-hidden")) continue;
        for (const match of node.textContent!.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          const rects = [...range.getClientRects()];
          if (match[0] !== longWord && rects.length !== 1) found.push(`${match[0]}: ${rects.length} lines`);
          if (rects.some((rect) => rect.left < box.left - 0.5 || rect.right > box.right + 0.5)) found.push(`${match[0]}: outside`);
        }
      }
      return found;
    }, LONG_WORD);
    expect(broken).toEqual([]);
  });
}

const order = task({ kind: "lesson_order", instructionPl: "Ułóż zdanie.", items: items(110, "football", "He", "plays", "every day"), contentLocale: "en-GB" }, "lesson_order");
for (const [name, feedback] of Object.entries({
  "a plain solution": { kind: "incorrect", correctText: "He plays football every day." },
  "a solution with a hint": { kind: "lesson_hint", hintPl: "Najpierw osoba, potem czynność.", correctText: "He plays football every day.", answerSegments: [{ text: "He football plays every day", state: "plain" }] },
} satisfies Record<string, FeedbackDto>)) {
  test(`order: blocks standing in another place are pointed out in ${name}`, async ({ page }) => {
    await open(page, PHONE, order, [attempt(feedback, "sequence")]);
    for (const block of ["He", "football", "plays", "every day"]) await page.getByTestId("kid-lesson-order-block").filter({ hasText: block }).click();
    const placed = page.getByTestId("kid-lesson-order-placed").first();
    const before = await placed.boundingBox();
    await page.getByTestId("kid-lesson-check").click();
    await settled(page);
    expect(await placed.boundingBox(), "the panel moves no block").toEqual(before);
    const marks = page.getByTestId("kid-feedback").locator("[data-testid='kid-solution-fix'], [data-testid='kid-spelling-pill']");
    // Przestawiony jest jeden klocek, więc jeden jest zaznaczony.
    await expect(marks).toHaveCount(1);
    await expect(marks).toHaveText(/^(?:plays|football)$/);
    // Ten sam klocek ma ✕ w zdaniu dziecka: zielone słowo w panelu nie wygląda wtedy jak trafienie.
    const moved = page.getByTestId("kid-lesson-order-placed").filter({ has: page.getByTestId("kid-item-wrong") });
    await expect(moved).toHaveText([(await marks.textContent())!]);
    await expect(moved).toHaveAccessibleName(`${await marks.textContent()}, źle`);
    await expect(moved).toHaveClass(/kid-lesson-block--wrong/);
    await expect(moved.getByTestId("kid-item-wrong")).toBeInViewport({ ratio: 0.99 });
    await expect(page.getByTestId("kid-feedback-dock")).toHaveAttribute("data-tone", feedback.kind === "incorrect" ? "incorrect" : "partial");
    await expect(page.getByTestId("kid-feedback")).toContainText("He plays football every day.");
    // Nie sam kolor: podkreślenie widać też bez barw.
    for (const mark of await marks.all()) expect(await mark.evaluate((node) => getComputedStyle(node).textDecorationLine)).toBe("underline");
    expect((await paintedContrast(marks.first())).text).toBeGreaterThanOrEqual(4.5);
  });
}

test("text with gaps: wrong gaps are marked and the solution text points at the corrected words", async ({ page }) => {
  await open(page, PHONE, cloze, [clozeAttempt]);
  for (const word of ["sześć", "osiem", "sieć"]) await page.getByTestId("kid-lesson-cloze-option").filter({ hasText: word }).click();
  await page.getByTestId("kid-lesson-check").click();
  await settled(page);
  await expect(page.getByTestId("kid-lesson-cloze-gap").getByTestId("kid-item-wrong")).toHaveCount(2);
  await expect(page.getByTestId("kid-lesson-cloze-gap").getByTestId("kid-item-correct")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Luka 1: sześć, źle" })).toHaveCount(1);
  await expect(solutionRows(page)).toHaveText(["Pająk ma osiem nóg, a owad ma ich sześć. Pająk tka sieć."]);
  await expect(page.getByTestId("kid-solution-fix")).toHaveText(["osiem", "sześć"]);
  // Poprawki odróżniają się od reszty tekstu tłem i grubością, z czytelnym kontrastem.
  const fix = page.getByTestId("kid-solution-fix").first();
  const look = await fix.evaluate((node) => [node, node.parentElement!].map((element) => ({ weight: getComputedStyle(element).fontWeight, background: getComputedStyle(element).backgroundColor })));
  expect(Number(look[0]!.weight)).toBeGreaterThan(Number(look[1]!.weight));
  expect(look[0]!.background).not.toBe(look[1]!.background);
  expect((await paintedContrast(fix)).text).toBeGreaterThanOrEqual(4.5);
  // Tło kończy się tuż za słowem: szerszy margines wygląda jak spacja przed kropką („sześć .”).
  expect(await fix.evaluate((node) => parseFloat(getComputedStyle(node).paddingInlineEnd))).toBeLessThanOrEqual(3);
});

test("key terms: only the child's picks are marked and the panel names what was missing", async ({ page }) => {
  await open(page, PHONE, keywords, [keywordsAttempt]);
  await page.getByTestId("kid-option").nth(0).click();
  await page.getByTestId("kid-option").nth(2).click();
  await page.getByTestId("kid-lesson-check").click();
  await settled(page);
  await expect(page.locator("[data-testid='kid-option'][data-outcome]")).toHaveCount(2);
  // Znak wyniku nie zasłania tekstu pojęcia.
  for (const outcome of ["correct", "wrong"]) {
    const gap = await page.getByTestId(`kid-outcome-${outcome}`).evaluate((mark) => {
      const range = document.createRange();
      range.selectNodeContents([...mark.parentElement!.children].find((child) => child !== mark && child.textContent)!);
      return mark.getBoundingClientRect().left - range.getBoundingClientRect().right;
    });
    expect(gap, `${outcome} mark beside the text`).toBeGreaterThanOrEqual(0);
  }
  await expect(page.getByRole("button", { name: "Poprawna odpowiedź: osiem nóg" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Twój błędny wybór: ogród" })).toHaveCount(1);
  await expect(page.locator("#kid-feedback-title")).toHaveText(/Zabrakło:\s*$/);
  await expect(solutionRows(page)).toHaveText(["czułki"]);
});

test("key terms: several missing terms stand in one row", async ({ page }) => {
  await open(page, NARROW, keywords, [attempt({ kind: "incorrect", correctText: "osiem nóg, sześć nóg, czułki" }, "selection", result([[100, true], [102, false], [101, true], [103, true]]))]);
  await page.getByTestId("kid-option").nth(0).click();
  await page.getByTestId("kid-option").nth(2).click();
  await page.getByTestId("kid-lesson-check").click();
  await settled(page);
  await expect(solutionRows(page)).toHaveText(["sześć nóg, czułki"]);
  await expect(page.getByTestId("kid-solution-fix")).toHaveText(["sześć nóg", "czułki"]);
});

test("key terms: with nothing missing, only a wrong pick, the panel lists the right terms", async ({ page }) => {
  await open(page, PHONE, keywords, [keywordsAttempt]);
  for (const index of [0, 2, 3]) await page.getByTestId("kid-option").nth(index).click();
  await page.getByTestId("kid-lesson-check").click();
  await settled(page);
  await expect(page.locator("#kid-feedback-title")).toHaveText(/Poprawna odpowiedź\s*$/);
  await expect(solutionRows(page)).toHaveText(["osiem nóg", "czułki"]);
});

test("without item results the panel keeps the plain solution text", async ({ page }) => {
  const { itemResults: _omitted, ...older } = matchAttempt;
  await open(page, PHONE, match, [older]);
  await answerMatch(page);
  await expect(page.getByTestId("kid-feedback-correct-answer")).toContainText("They → are friends");
  await expect(solutionRows(page)).toHaveCount(0);
  await expect(page.getByTestId("kid-item-wrong")).toHaveCount(0);
});

test("in landscape the marks, the rows and the action fit without cut lines", async ({ page }) => {
  await open(page, LANDSCAPE, match, [matchAttempt]);
  await answerMatch(page);
  await expect(page.getByTestId("kid-lesson-match-left").getByTestId("kid-item-correct")).toHaveCount(2);
  await expect(page.getByTestId("kid-lesson-match-left").getByTestId("kid-item-wrong")).toHaveCount(2);
  await expect(solutionRows(page)).toHaveCount(2);
  const next = (await page.getByTestId("kid-next").boundingBox())!;
  for (const row of await solutionRows(page).all()) {
    const box = (await row.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(next.y);
  }
  expect(next.y + next.height).toBeLessThanOrEqual(LANDSCAPE.height);
  expect(await cutLines(page)).toEqual([]);
});

const choice = task({ kind: "lesson_choice", instructionPl: "Wybierz właściwą formę", stem: "He ___ football every day.", options: items(100, "play", "plays", "playing"), contentLocale: "en-GB" }, "lesson_choice");

test("outcome icons sit in the middle of their badges and both answers stay readable", async ({ page }) => {
  await open(page, PHONE, choice, [attempt({ kind: "incorrect", correctText: "plays" }, "choice")]);
  await page.getByTestId("kid-option").first().click();
  await settled(page);
  for (const outcome of ["correct", "wrong"]) {
    const offset = await page.getByTestId(`kid-outcome-${outcome}`).evaluate((badge) => {
      const [outer, icon] = [badge.getBoundingClientRect(), badge.querySelector("svg")!.getBoundingClientRect()];
      return { x: Math.abs(outer.left + outer.right - icon.left - icon.right) / 2, y: Math.abs(outer.top + outer.bottom - icon.top - icon.bottom) / 2 };
    });
    expect(offset.x, `${outcome} icon, horizontal`).toBeLessThanOrEqual(1);
    expect(offset.y, `${outcome} icon, vertical`).toBeLessThanOrEqual(1);
    expect((await paintedContrast(page.locator(`[data-testid='kid-option'][data-outcome='${outcome}']`))).text).toBeGreaterThanOrEqual(4.5);
  }
});

/** Pod przyciskiem i treścią (obok siebie albo jedno pod drugim) zostaje tylko zwykły margines panelu. */
async function expectNoEmptyBand(page: Page): Promise<void> {
  const [next, card, dock] = [(await page.getByTestId("kid-next").boundingBox())!, (await page.getByTestId("kid-feedback").boundingBox())!, (await page.getByTestId("kid-feedback-dock").boundingBox())!];
  expect(next.y + next.height).toBeLessThanOrEqual(LANDSCAPE.height + 1);
  expect(dock.y + dock.height - Math.max(next.y + next.height, card.y + card.height), "empty band under the action").toBeLessThanOrEqual(12);
}

const pictures: Extract<TaskDto["prompt"], { kind: "picture_listening" }>["options"] = [
  { id: u(100), labelPl: "czerwony", visual: { kind: "color", color: "#ff0000" } },
  { id: u(101), labelPl: "niebieski", visual: { kind: "color", color: "#0000ff" } },
  { id: u(102), labelPl: "cztery", visual: { kind: "number", count: 4 } },
];

const ANIMALS = ["chomik", "królik", "papuga"] as const;
const reading = task({ kind: "reading", text: "hamster", options: items(100, ...ANIMALS) }, "reading", "target_to_source");

test("in landscape the word stays readable while the child tries again", async ({ page }) => {
  await open(page, LANDSCAPE, reading, [attempt({ kind: "incorrect", correctText: "chomik" }, "choice", { taskState: "issued" })]);
  await page.getByTestId("kid-option").nth(2).click();
  await settled(page);
  await expect(page.getByText("hamster", { exact: true })).toBeInViewport({ ratio: 0.75 }); // Bez zapasu kroju nad literami.
  await expectNoEmptyBand(page);
});

test("in landscape the word stays readable after the last try", async ({ page }) => {
  await open(page, LANDSCAPE, reading, [attempt({ kind: "incorrect", correctText: "chomik" }, "choice")]);
  await page.getByTestId("kid-option").nth(2).click();
  await settled(page);
  await expect(page.getByText(LATER)).toBeVisible();
  await expect(page.getByText("hamster", { exact: true })).toBeInViewport({ ratio: 0.75 });
  await expectNoEmptyBand(page);
});

test("in landscape a second try at spelling starts with the word and the field in view", async ({ page }) => {
  await open(page, LANDSCAPE, recall, [attempt(spelling, "text", { taskState: "issued" })]);
  await write(page, "rabit");
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-feedback-dock")).toHaveCount(0);
  await nextFrames(page);
  await expect(page.getByTestId("kid-source")).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("kid-input")).toBeInViewport({ ratio: 1 });
});

test("in landscape the picture to name stays visible with the result", async ({ page }) => {
  const recognition = task({ kind: "picture_recognition", visual: { kind: "number", count: 4 }, source: "cztery", options: items(100, "four", "five", "seven", "three") }, "picture_recognition");
  await open(page, LANDSCAPE, recognition, [attempt({ kind: "incorrect", correctText: "four" }, "choice")]);
  await page.getByTestId("kid-option").nth(1).click();
  await settled(page);
  await expect(page.locator(".kid-recognition-prompt")).toBeInViewport({ ratio: 0.9 });
  await expectNoEmptyBand(page);
});

test("in landscape the chosen and the right picture stay whole above the panel", async ({ page }) => {
  await open(page, LANDSCAPE, task({ kind: "picture_listening", audioAssetId: u(900), options: pictures }, "listening"), [attempt({ kind: "incorrect", correctText: "czerwony" }, "choice")]);
  await page.getByTestId("kid-option").nth(1).click();
  await settled(page);
  const dock = (await page.getByTestId("kid-feedback-dock").boundingBox())!;
  for (const outcome of ["correct", "wrong"]) {
    for (const part of [page.locator(`[data-testid='kid-option'][data-outcome='${outcome}']`), page.getByTestId(`kid-outcome-${outcome}`)]) {
      const box = (await part.boundingBox())!;
      expect(box.y, `${outcome} below the top edge`).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `${outcome} above the panel`).toBeLessThanOrEqual(dock.y);
    }
  }
  const later = page.getByText(LATER);
  expect(await later.evaluate((node) => { const range = document.createRange(); range.selectNodeContents(node); return range.getClientRects().length; }), "one row").toBe(1);
  await expectNoEmptyBand(page);
});

test("in landscape the outcome badge sits in the middle of its row", async ({ page }) => {
  await open(page, LANDSCAPE, choice, [attempt({ kind: "incorrect", correctText: "plays" }, "choice")]);
  await page.getByTestId("kid-option").first().click();
  await settled(page);
  for (const outcome of ["correct", "wrong"]) {
    const offset = await page.getByTestId(`kid-outcome-${outcome}`).evaluate((badge) => {
      const [mark, row] = [badge.getBoundingClientRect(), badge.parentElement!.getBoundingClientRect()];
      return Math.abs(mark.top + mark.bottom - row.top - row.bottom) / 2;
    });
    expect(offset, `${outcome} badge`).toBeLessThanOrEqual(1);
  }
});

const recall = task({ kind: "recall", prompt: "królik" }, "recall", "source_to_target");
const spelling: FeedbackDto = { kind: "spelling_hint", correctText: "rabbit", spellingDiff: {
  given: [{ text: "ra", state: "plain" }, { text: "b", state: "pill" }, { text: "it", state: "plain" }],
  expected: [{ text: "ra", state: "plain" }, { text: "bb", state: "pill" }, { text: "it", state: "plain" }] } };
const LATER = "Jeszcze to poćwiczymy.";

test("the last failed attempt at a word says it will be practised again", async ({ page }) => {
  await open(page, PHONE, recall, [attempt({ kind: "incorrect", correctText: "rabbit" }, "text")]);
  await write(page, "hamster");
  await expect(page.getByTestId("kid-feedback")).toContainText(LATER);
  await expect(page.getByTestId("kid-feedback")).toContainText("rabbit");
});

for (const viewport of [{ width: 320, height: 640 }, LANDSCAPE]) {
  test(`a mistake with another try says „Jeszcze nie” in the one row of the label at ${viewport.width} px`, async ({ page }) => {
    await open(page, viewport, reading, [attempt({ kind: "incorrect", correctText: "chomik" }, "choice", { taskState: "issued" })]);
    await page.getByTestId("kid-option").nth(2).click();
    await settled(page);
    const label = page.locator("#kid-feedback-title .kid-feedback-answer-label");
    await expect(label).toHaveText("Jeszcze nie. Poprawnie:");
    expect(await label.evaluate((node) => Math.round(node.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(node).lineHeight))), "lines").toBe(1);
    await expect(page.getByTestId("kid-next")).toBeInViewport({ ratio: 1 });
  });
}

test("a closed mistake keeps its label on the screen and tells a screen reader it was not right", async ({ page }) => {
  await open(page, PHONE, recall, [attempt({ kind: "incorrect", correctText: "rabbit" }, "text")]);
  await write(page, "hamster");
  await expect(page.locator("#kid-feedback-title")).toHaveAccessibleName(/^Jeszcze nie\. Poprawna odpowiedź rabbit$/);
  await expect(page.locator("#kid-feedback-title .kid-visually-hidden")).toHaveText("Jeszcze nie.");
});

test("a closed spelling mistake no longer asks for a correction, an open one still does", async ({ page }) => {
  await open(page, PHONE, recall, [attempt(spelling, "text", { taskState: "issued" }), attempt(spelling, "text", { attemptId: u(11) })]);
  await write(page, "rabit");
  await expect(page.getByTestId("kid-feedback")).toContainText("Prawie! Popraw zapis:");
  await expect(page.getByTestId("kid-feedback")).not.toContainText(LATER);
  await page.getByTestId("kid-next").click();
  await write(page, "rabit");
  await expect(page.getByTestId("kid-feedback")).toContainText(LATER);
  await expect(page.getByTestId("kid-feedback")).not.toContainText("Popraw zapis");
});

/** Etykiety obok odpowiedzi czyta dziecko: zwykłe litery, nie mniejsze niż tekst pomocniczy (#271). */
async function expectReadableLabels(page: Page, selector: string, count: number): Promise<void> {
  const labels = page.locator(selector);
  await expect(labels).toHaveCount(count);
  for (const label of await labels.all()) {
    const look = await label.evaluate((node) => {
      const style = getComputedStyle(node);
      return { size: parseFloat(style.fontSize), transform: style.textTransform, spacing: style.letterSpacing, cut: node.scrollWidth - node.clientWidth };
    });
    expect(look).toMatchObject({ transform: "none", spacing: "normal" });
    expect(look.size).toBeGreaterThanOrEqual(14.4);
    expect(look.cut).toBeLessThanOrEqual(1);
  }
}

const NARROW = { width: 320, height: 640 };
test("on a small phone the labels of a spelling mistake are readable", async ({ page }) => {
  await open(page, NARROW, recall, [attempt(spelling, "text", { taskState: "issued" })]);
  await write(page, "rabit");
  await expectReadableLabels(page, ".kid-spelling-row-label", 2);
});

for (const [name, shown, wrong, answer] of [
  ["a choice", reading, { kind: "incorrect", correctText: "chomik" }, async (page: Page, turn: number) => { await page.getByTestId("kid-option").filter({ hasText: turn === 0 ? "papuga" : "chomik" }).click(); await settled(page); }],
  ["a written word", recall, spelling, async (page: Page, turn: number) => write(page, turn === 0 ? "rabit" : "rabbit")],
] as const) {
  test(`copying the solution that was just shown gets a calm "Dobrze!" without a reward: ${name}`, async ({ page }) => {
    const modality = shown === reading ? "choice" : "text";
    await open(page, PHONE, shown, [attempt(wrong, modality, { taskState: "issued" }), attempt({ kind: "great" }, modality, { attemptId: u(11) })]);
    // Puls to atrybut, który może dojść do stojącej opcji albo przyjść ze znakiem panelu: liczy go obserwator, nie zrzut po fakcie.
    await page.evaluate(() => {
      const seen = window as unknown as { rewards: number };
      seen.rewards = 0;
      const reward = "[data-pulse]";
      new MutationObserver((records) => {
        for (const changed of records.flatMap((record) => record.type === "attributes" ? [record.target] : [...record.addedNodes])) {
          if (changed instanceof Element && (changed.matches(reward) || changed.querySelector(reward))) seen.rewards += 1;
        }
      }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-pulse"] });
    });
    await answer(page, 0);
    await page.getByTestId("kid-next").click();
    await expect(page.getByTestId("kid-feedback-dock")).toHaveCount(0);
    await answer(page, 1);
    await expect(page.locator("#kid-feedback-title")).toHaveText("Dobrze!");
    await expect(page.getByTestId("kid-feedback-dock")).toHaveAttribute("data-tone", "correct");
    expect(await page.evaluate(() => (window as unknown as { rewards: number }).rewards)).toBe(0);
  });
}

const RETRY_CHOICES: Record<string, { shown: TaskDto; correctText: string }> = {
  reading: { shown: reading, correctText: "chomik" },
  "reading, four short words": { shown: task({ kind: "reading", text: "cat", options: items(100, "kot", "pies", "ptak", "ryba") }, "reading", "target_to_source"), correctText: "pies" },
  "reading, two words": { shown: task({ kind: "reading", text: "cat", options: items(100, "kot", "pies") }, "reading", "target_to_source"), correctText: "kot" },
  "the English word": { shown: task({ kind: "reverse_recognition", prompt: "kot", options: items(100, "cat", "dog", "bird") }, "reverse_recognition", "target_to_source"), correctText: "dog" },
  listening: { shown: task({ kind: "listening", audioAssetId: u(900), options: items(100, "marzec", "kwiecień", "październik") }, "listening", "target_to_source"), correctText: "kwiecień" },
  "listening to pictures": { shown: task({ kind: "picture_listening", audioAssetId: u(900), options: pictures }, "listening", "target_to_source"), correctText: "czerwony" },
  "naming a picture": { shown: task({ kind: "picture_recognition", visual: { kind: "number", count: 4 }, source: "cztery", options: items(100, "four", "five", "seven", "three") }, "picture_recognition"), correctText: "four" },
};
for (const [name, { shown, correctText }] of Object.entries(RETRY_CHOICES)) {
  test(`the second try shows the answers in a new order: ${name}`, async ({ page }) => {
    if (!("options" in shown.prompt)) throw new Error("choice expected");
    const names = shown.prompt.options.map((option) => "labelPl" in option ? option.labelPl : "text" in option ? option.text : "");
    const ids = shown.prompt.options.map(({ id }) => id);
    const right = names.indexOf(correctText);
    const wrong = right === 0 ? 1 : 0;
    await open(page, PHONE, shown, [attempt({ kind: "incorrect", correctText }, "choice", { taskState: "issued" }), attempt({ kind: "great" }, "choice", { attemptId: u(11) })]);
    const options = page.getByTestId("kid-option");
    const order = () => options.evaluateAll((cards, known) => cards.map((card) => known.findIndex((text) => `${card.getAttribute("aria-label") ?? ""} ${card.textContent}`.includes(text))), names);
    const grid = async () => { const { x, y, width, height } = (await options.first().locator("xpath=ancestor::ul[1]").boundingBox())!; return [x, y, width, height].map(Math.round); };
    const sent: string[] = [];
    page.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith("/attempts")) sent.push((request.postDataJSON() as { optionId: string }).optionId); });
    await expect(options.first()).toBeEnabled();
    const first = await order();
    expect(first).toEqual(names.map((_, index) => index));
    const place = await grid();

    await options.nth(wrong).click();
    await settled(page);
    expect(await order(), "nothing moves under the result").toEqual(first);
    await page.getByTestId("kid-next").click();
    await expect(page.getByTestId("kid-feedback-dock")).toHaveCount(0);
    const second = await order();
    expect([...second].sort()).toEqual(first);
    expect(second.filter((option, index) => option === index), "every answer has a new place").toEqual([]);
    expect(await grid(), "the grid stays in its place").toEqual(place);

    // Strzałki i cyfry idą po tym, co widać.
    await options.first().focus();
    await page.keyboard.press("ArrowDown");
    await expect(options.nth(1)).toBeFocused();
    await page.keyboard.press(String(second.indexOf(right) + 1));
    await settled(page);
    expect(sent).toEqual([ids[wrong], ids[right]]);
    await expect(options.nth(second.indexOf(right))).toHaveAttribute("data-outcome", "correct");
    expect(await order(), "nothing moves after the second answer").toEqual(second);
  });
}

test("the new order of answers survives a lost connection", async ({ page }) => {
  await open(page, PHONE, reading, [attempt({ kind: "incorrect", correctText: "chomik" }, "choice", { taskState: "issued" }), attempt({ kind: "great" }, "choice", { attemptId: u(11) })]);
  const options = page.getByTestId("kid-option");
  await options.nth(2).click();
  await settled(page);
  await page.getByTestId("kid-next").click();
  await expect(options.first()).not.toContainText("chomik");
  const second = await options.allTextContents();
  let down = true;
  await page.route("**/api/v1/kid/tasks/*/attempts", (route) => down ? route.abort("failed") : route.fallback());
  await options.filter({ hasText: "chomik" }).click();
  await expect(page.getByTestId("kid-offline")).toBeVisible();
  down = false;
  await page.getByTestId("kid-retry").click();
  await expect(page.locator("#kid-feedback-title")).toHaveText("Dobrze!");
  await expect(options.filter({ hasText: "chomik" })).toHaveAttribute("data-outcome", "correct");
  expect((await options.allTextContents()).map((text) => ANIMALS.find((name) => text.includes(name)))).toEqual(second.map((text) => ANIMALS.find((name) => text.includes(name))));
});

test("an answer that was not assessed comes back in the same order", async ({ page }) => {
  await open(page, PHONE, reading, [attempt({ kind: "not_assessed" }, "choice", { taskState: "issued" })]);
  const options = page.getByTestId("kid-option");
  await options.nth(2).click();
  await settled(page);
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-feedback-dock")).toHaveCount(0);
  for (const [index, name] of ANIMALS.entries()) await expect(options.nth(index)).toContainText(name);
});

// Nagranie mówi „Świetnie!”, więc dziecko, które słucha zamiast czytać, widzi to samo słowo.
test("a child who cannot read sees the praise it hears after copying the solution, still without a reward", async ({ page }) => {
  await open(page, PHONE, reading, [attempt({ kind: "incorrect", correctText: "chomik" }, "choice", { taskState: "issued" }), attempt({ kind: "great" }, "choice", { attemptId: u(11) })], { canRead: false });
  await page.getByTestId("kid-option").nth(2).click();
  await settled(page);
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-feedback-dock")).toHaveCount(0);
  await page.getByTestId("kid-option").filter({ hasText: "chomik" }).click();
  await expect(page.locator("#kid-feedback-title")).toHaveText("Świetnie!");
  await expect(page.getByTestId("kid-outcome-correct")).toHaveCount(1);
  await expect(page.locator("[data-pulse]")).toHaveCount(0);
});

const openAnswer = task({ kind: "lesson_open_answer", instructionPl: "Odpowiedz pełnym zdaniem.", prompt: "Czym pająk różni się od owada? Podaj dwie różnice w budowie ciała.", promptLocale: "pl-PL", answerLocale: "pl-PL" }, "lesson_open_answer");
const LONG = "Pająk ma osiem nóg, a owad ma sześć nóg. Ciało pająka składa się z dwóch części, głowotułowia i odwłoka, a ciało owada z trzech: głowy, tułowia i odwłoka. Pająk nie ma czułków ani skrzydeł, a owad ma jedną parę czułków i najczęściej dwie pary skrzydeł. Pająk ma też kilka par oczu prostych.";

test("a lesson reveal names the answer, keeps the question and fits a long answer", async ({ page }) => {
  await open(page, PHONE, openAnswer, [], { reveal: LONG });
  await page.getByTestId("kid-not-remember").click();
  const reveal = page.getByTestId("kid-reveal");
  await expect(reveal).toContainText("Poprawna odpowiedź:");
  await expect(reveal).not.toContainText("To słowo to:");
  await expect(page.getByTestId("kid-reveal-question")).toHaveText(/^Czym pająk różni się od owada/);
  await expect(page.getByTestId("kid-reveal-question")).toBeInViewport({ ratio: 1 });
  await expect(reveal).toBeInViewport({ ratio: 1 });
  expect((await reveal.boundingBox())!.y + (await reveal.boundingBox())!.height).toBeLessThanOrEqual((await page.getByTestId("kid-next").boundingBox())!.y);
  await expect(reveal.getByText(LONG)).toHaveAttribute("lang", "pl-PL");
});

test("the text typed before „Nie pamiętam” stays visible above the solution", async ({ page }) => {
  await open(page, PHONE, openAnswer, [attempt({ kind: "lesson_hint", hintPl: "Porównaj swoją odpowiedź z poprawną.", correctText: "Pająk ma osiem nóg, a owad sześć." }, "dont_remember")], { reveal: "Pająk ma osiem nóg, a owad sześć." });
  await page.getByTestId("kid-lesson-input").fill("Pająk ma osiem nóg");
  await page.getByTestId("kid-not-remember").click();
  await page.getByTestId("kid-reveal").waitFor();
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-feedback")).toContainText("Pająk ma osiem nóg, a owad sześć.");
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue("Pająk ma osiem nóg");
  await expect(page.getByTestId("kid-lesson-input")).toBeInViewport({ ratio: 1 });
});

test("on a small phone the label of a marked answer is readable", async ({ page }) => {
  await open(page, NARROW, openAnswer, [attempt({ kind: "lesson_hint", hintPl: "Usuń to, co nie odpowiada na pytanie.",
    answerSegments: [{ text: "Pająk ma osiem nóg", state: "plain" }, { text: " i jest i jest", state: "pill" }, { text: " i się go boję", state: "offtopic" }, { text: ".", state: "plain" }] }, "text", { taskState: "issued" })]);
  await write(page, "Pająk ma osiem nóg i jest i jest i się go boję.");
  await expectReadableLabels(page, ".kid-spelling-row-label", 1);
});

for (const [kind, prompt] of Object.entries({
  recall: { kind: "recall", prompt: "papuga" }, spelling: { kind: "spelling", prompt: "papuga" }, letter_completion: { kind: "letter_completion", prompt: "papuga", fragment: "p_rr_t" },
} satisfies Record<string, TaskDto["prompt"]>)) for (const viewport of [PHONE, LANDSCAPE, NARROW]) {
  test(`a revealed word stands with its Polish meaning: ${kind} at ${viewport.width} px`, async ({ page }) => {
    await open(page, viewport, task(prompt, kind as TaskDto["exerciseType"], "source_to_target"), [], { reveal: "parrot" });
    await page.getByTestId("kid-not-remember").click();
    const [polish, english] = [page.getByTestId("kid-reveal-question"), page.getByTestId("kid-reveal").getByText("parrot", { exact: true })];
    await expect(polish).toHaveText("papuga");
    await expect(polish).toHaveAttribute("lang", "pl-PL");
    for (const word of [polish, english]) await expect(word).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("kid-next")).toBeInViewport({ ratio: 1 });
    const size = (word: typeof polish) => word.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
    expect(await size(english), "the English word leads").toBeGreaterThanOrEqual(await size(polish));
  });
}

test("a revealed word keeps its own title and size", async ({ page }) => {
  await open(page, PHONE, recall, [], { reveal: "rabbit" });
  await page.getByTestId("kid-not-remember").click();
  await expect(page.getByTestId("kid-reveal")).toContainText("To słowo to:");
  // Jak „Rozumiem” przy nowym słowie.
  await expect(page.getByTestId("kid-next").locator("svg")).toHaveAttribute("data-icon", "check");
  // Słówko jest duże, a rozwiązanie zadania lekcji ma wielkość tekstu.
  const size = () => page.locator(".kid-reveal .kid-word").evaluate((word) => Number.parseFloat(getComputedStyle(word).fontSize));
  expect(await size()).toBeGreaterThanOrEqual(28);
  await open(page, PHONE, openAnswer, [], { reveal: "Pająk ma osiem nóg, a owad sześć." });
  await page.getByTestId("kid-not-remember").click();
  await expect(page.getByTestId("kid-reveal")).toContainText("Pająk ma osiem nóg");
  expect(await size()).toBeLessThan(28);
});

test("on a small phone the correct result of a closed calculation is visible without scrolling, before the hint", async ({ page }) => {
  await open(page, { width: 320, height: 640 }, task({ kind: "lesson_calculation", instructionPl: "Oblicz i podaj jednostkę.", prompt: "Na mapie w skali 1 : 1000 droga ma 5 cm. Ile to metrów w terenie?" }, "lesson_calculation"), [
    attempt({ kind: "lesson_hint", hintPl: "Pomnóż odległość na mapie przez drugą liczbę skali. Jeśli trzeba, zamień jednostkę.", correctText: "50 m", answerSegments: [{ text: "75 m", state: "plain" }] }, "text"),
  ]);
  await write(page, "75 m");
  const correct = (await page.getByTestId("kid-lesson-correct").boundingBox())!;
  const card = (await page.locator(".kid-feedback-content").boundingBox())!;
  expect(correct.y + correct.height).toBeLessThanOrEqual(card.y + card.height);
  expect(correct.y).toBeLessThan((await page.getByTestId("kid-lesson-feedback-hint").boundingBox())!.y);
});

test("a closed lesson task is titled as a solution, in the language of the answer", async ({ page }) => {
  await open(page, PHONE, openAnswer, [attempt({ kind: "lesson_hint", hintPl: "Porównaj swoją odpowiedź z poprawną.", correctText: LONG }, "text")]);
  await write(page, "Pająk ma więcej nóg niż owad i nie ma skrzydeł.");
  await expect(page.locator("#kid-feedback-title")).toHaveText("Zobacz rozwiązanie");
  await expect(page.getByTestId("kid-lesson-correct")).toHaveAttribute("lang", "pl-PL");
  // Rozwiązanie ma pierwszeństwo, ale odpowiedź dziecka zostaje cała.
  await expect(page.getByTestId("kid-lesson-input")).toBeInViewport({ ratio: 1 });
  // Karta pokazuje, że pod dolną krawędzią jest dalszy ciąg, dopóki jest co przewijać.
  const card = page.locator(".kid-feedback-content");
  const mask = () => card.evaluate((node) => getComputedStyle(node).maskImage);
  expect(await card.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(1);
  expect(await mask()).toContain("gradient");
  await card.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await expect.poll(mask).toBe("none");
});

test("a short solution has no sign of more text", async ({ page }) => {
  await open(page, PHONE, recall, [attempt({ kind: "incorrect", correctText: "rabbit" }, "text")]);
  await write(page, "hamster");
  const card = page.locator(".kid-feedback-content");
  const mask = () => card.evaluate((node) => getComputedStyle(node).maskImage);
  expect(await mask()).toBe("none");
  // Kilka pikseli zapasu kroju pod ostatnim wierszem to jeszcze nie dalszy ciąg.
  const cutBy = (px: number) => card.evaluate((node, cut) => { node.style.flex = "none"; node.style.height = ""; node.style.height = `${node.scrollHeight - cut}px`; }, px);
  await cutBy(20);
  await expect.poll(mask).toContain("gradient");
  await cutBy(3);
  await expect.poll(mask).toBe("none");
});

const calculation = task({ kind: "lesson_calculation", instructionPl: "Oblicz i wpisz wynik z jednostką.", prompt: "Na mapie w skali 1:25 000 odcinek między szkołą a rzeką ma 12,5 cm. Oblicz odległość w terenie w m." }, "lesson_calculation");

for (const { name, shown, feedback, answer, solution } of [
  { name: "a spelling mistake", shown: recall, feedback: spelling, answer: "rabit", solution: "kid-spelling-expected" },
  { name: "a calculation", shown: calculation, answer: "312 m", solution: "kid-lesson-feedback-hint",
    feedback: { kind: "lesson_hint", hintPl: "Pomnóż odległość na mapie przez drugą liczbę skali. Jeśli trzeba, zamień jednostkę.", correctText: "3125 m" } as FeedbackDto },
  { name: "a long answer", shown: openAnswer, answer: "Pająk ma więcej nóg.", solution: "kid-lesson-correct",
    feedback: { kind: "lesson_hint", hintPl: "Porównaj swoją odpowiedź z poprawną.", correctText: LONG } as FeedbackDto },
]) {
  test(`landscape shows the whole solution above the action: ${name}`, async ({ page }) => {
    await open(page, LANDSCAPE, shown, [attempt(feedback, "text")]);
    await write(page, answer);
    const [solutionBox, next] = [(await page.getByTestId(solution).boundingBox())!, (await page.getByTestId("kid-next").boundingBox())!];
    expect(solutionBox.y).toBeGreaterThanOrEqual(0);
    expect(solutionBox.y + solutionBox.height).toBeLessThanOrEqual(next.y);
    expect(next.y + next.height).toBeLessThanOrEqual(LANDSCAPE.height + 1);
    // Karta mieści całą treść: nic nie jest schowane pod jej dolną krawędzią.
    expect(await page.locator(".kid-feedback-content").evaluate((card) => card.scrollHeight - card.clientHeight)).toBeLessThanOrEqual(1);
    expect(await cutLines(page)).toEqual([]);
  });
}

test("the pronunciation legend is whole and its samples stay in one line", async ({ page }) => {
  const speech = task({ kind: "speech", text: "rabbit", audioAssetId: u(900), imageAssetId: null, visualType: "none" }, "speech", "source_to_target");
  await open(page, PHONE, speech, [attempt({ kind: "almost", heardText: "rabbit", correctText: "rabbit", referenceAudioAvailable: true,
    fragments: [{ text: "ra", verdict: "good" }, { text: "bb", verdict: "almost" }, { text: "it", verdict: "unknown" }],
    speech: { recognition: "matched", pronunciation: "practice", referenceText: "rabbit" } }, "audio", { taskState: "issued" })], { microphone: true });
  await expectDockSettled(page);
  const card = (await page.getByTestId("kid-speech-feedback").boundingBox())!;
  const legend = page.getByRole("list", { name: "Legenda wymowy" });
  // Nazwy mówią to, co widać na próbce (sprawdzone niżej), także komuś, kto nie rozróżnia kolorów.
  await expect(legend.getByRole("listitem")).toHaveText(["abczielone — brzmi dobrze", "abcpodkreślone — poćwicz", "abcbez koloru — nie wiadomo"]);
  await expect(page.locator("#kid-speech-feedback-title")).toHaveText("Słychać: rabbit");
  await expect(page.getByTestId("kid-reference-text").locator("span").nth(1)).toHaveAttribute("aria-label", "bb: poćwicz");
  const box = (await legend.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(card.y + card.height + 1);
  expect(await page.locator(".kid-speech-feedback__body").evaluate((body) => body.scrollHeight - body.clientHeight), "nothing is left under the card edge").toBeLessThanOrEqual(1);
  for (const sample of await legend.locator(".kid-speech-feedback__legend-sample").all()) {
    expect(await sample.evaluate((node) => node.getBoundingClientRect().height / parseFloat(getComputedStyle(node).lineHeight))).toBeLessThan(1.6);
  }
  // Próbki różnią się nie tylko kolorem: „dobrze” ma tło i gruby krój, „poćwicz” podkreślenie, „nie wiadomo” zwykły tekst bez tła.
  const look = (verdict: string) => legend.locator(`.kid-fragment--${verdict}`).evaluate((node) => {
    const style = getComputedStyle(node);
    return { filled: style.backgroundColor !== "rgba(0, 0, 0, 0)", underlined: style.textDecorationLine === "underline", bold: Number(style.fontWeight) >= 800 };
  });
  expect(await look("good")).toEqual({ filled: true, underlined: false, bold: true });
  expect(await look("almost")).toMatchObject({ underlined: true, bold: false });
  expect(await look("unknown")).toEqual({ filled: false, underlined: false, bold: false });
});

for (const { tone, kind, pronunciation, title } of [
  { tone: "correct", kind: "great", pronunciation: "good", title: "--kid-color-success" },
  { tone: "partial", kind: "almost", pronunciation: "practice", title: "--kid-color-warm" },
] as const) {
  test(`the pronunciation card shows good parts green and parts to practise amber: ${tone} result`, async ({ page }) => {
    const speech = task({ kind: "speech", text: "rabbit", audioAssetId: u(900), imageAssetId: null, visualType: "none" }, "speech", "source_to_target");
    await open(page, PHONE, speech, [attempt({ kind, heardText: "rabbit", correctText: "rabbit",
      fragments: [{ text: "ra", verdict: "good" }, { text: "bbit", verdict: "almost" }],
      speech: { recognition: "matched", pronunciation, referenceText: "rabbit" } }, "audio")], { microphone: true });
    await expectDockSettled(page);
    const dock = page.getByTestId("kid-feedback-dock");
    await expect(dock).toHaveAttribute("data-tone", tone);
    await expect(dock).toHaveCSS("background-color", await kidTokenColor(page, "--md-sys-color-surface-container"));
    await expect(page.locator("#kid-speech-feedback-title")).toHaveCSS("color", await kidTokenColor(page, title));
    for (const [verdict, role] of [["good", "success"], ["almost", "warm"]] as const) {
      // Fragment w słowie i jego próbka w legendzie.
      const parts = dock.locator(`.kid-fragment--${verdict}`);
      await expect(parts).toHaveCount(2);
      for (const part of await parts.all()) {
        await expect(part).toHaveCSS("background-color", await kidTokenColor(page, `--kid-color-${role}-container`));
        await expect(part).toHaveCSS("color", await kidTokenColor(page, `--kid-color-on-${role}-container`));
      }
    }
  });
}

test("on the narrowest phone the pronunciation card cuts no text and its reference button stays whole", async ({ page }) => {
  const speech = task({ kind: "speech", text: "rabbit", audioAssetId: u(900), imageAssetId: null, visualType: "none" }, "speech", "source_to_target");
  await open(page, { width: 320, height: 640 }, speech, [attempt({ kind: "almost", heardText: "rabbit", correctText: "rabbit", referenceAudioAvailable: true,
    fragments: [{ text: "ra", verdict: "good" }, { text: "bb", verdict: "almost" }, { text: "it", verdict: "unknown" }],
    speech: { recognition: "matched", pronunciation: "practice", referenceText: "rabbit" } }, "audio", { taskState: "issued" })], { microphone: true });
  await expectDockSettled(page);
  const button = page.getByRole("button", { name: "Posłuchaj, jak to brzmi" });
  await expect(button).toBeInViewport({ ratio: 1 });
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  for (const part of [button, ...await page.getByRole("list", { name: "Legenda wymowy" }).getByRole("listitem").all()]) {
    expect(await part.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  // Wzorzec stoi cały ponad blednącym brzegiem karty, a głośnik jest jeden.
  const [word, view] = [(await page.getByTestId("kid-reference-text").boundingBox())!, (await page.locator(".kid-speech-feedback__body").boundingBox())!];
  expect(word.y).toBeGreaterThanOrEqual(view.y);
  expect(word.y + word.height, "the word above the fading edge").toBeLessThanOrEqual(view.y + view.height - 32);
  await expect(page.getByTestId("kid-feedback-dock").locator("button:has(.kid-icon)").filter({ has: page.locator("[data-icon='volume']") })).toHaveCount(1);
  await expect(page.getByTestId("kid-feedback-dock").getByTestId("kid-guidance-play")).toHaveCount(0);
  // Legenda stoi pod krawędzią karty: tekst przy niej blednie, dopóki dziecko nie przewinie do końca.
  const body = page.locator(".kid-speech-feedback__body");
  expect(await body.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(8);
  await expect(body).toHaveAttribute("data-more", "");
  await expect(body).toHaveCSS("mask-image", /gradient/);
  await body.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await expect(body).not.toHaveAttribute("data-more");
  await expect(body).toHaveCSS("mask-image", "none");
  await expect(page.getByRole("list", { name: "Legenda wymowy" }).getByRole("listitem").last()).toBeInViewport({ ratio: 1 });
});

test("in landscape the pronunciation card shows its title and the word whole", async ({ page }) => {
  const speech = task({ kind: "speech", text: "rabbit", audioAssetId: u(900), imageAssetId: null, visualType: "none" }, "speech", "source_to_target");
  await open(page, LANDSCAPE, speech, [attempt({ kind: "incorrect", heardText: "hamster", correctText: "rabbit", referenceAudioAvailable: true,
    speech: { recognition: "different", pronunciation: "not_applicable", referenceText: "rabbit" } }, "audio")], { microphone: true });
  await settled(page);
  await expect(page.getByTestId("kid-speech-feedback")).toContainText(LATER);
  for (const part of [page.locator("#kid-speech-feedback-title"), page.getByTestId("kid-reference-text"), page.getByTestId("kid-next")]) {
    await expect(part).toBeInViewport({ ratio: 1 });
  }
  expect(await cutLines(page)).toEqual([]);
});

/** Lewy brzeg pierwszego wiersza każdego widocznego tekstu w karcie wyniku (z zapasem na tło zaznaczenia). */
async function textEdges(page: Page): Promise<Record<string, number>> {
  return page.locator(".kid-feedback-content, .kid-speech-feedback__body").evaluate((card) => {
    const edges: Record<string, number> = {};
    for (const block of card.closest("[data-testid='kid-feedback-dock']")!.querySelectorAll("[data-testid='kid-explanation-text'], h2, h2 > *, h3, p, li, .kid-lesson-compare__label, .kid-lesson-compare__answer, .kid-spelling-row-label, .kid-spelling-row > :last-child")) {
      const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      const lefts: number[] = [];
      while (texts.nextNode()) {
        if (texts.currentNode.parentElement!.closest(".kid-visually-hidden")) continue;
        range.selectNodeContents(texts.currentNode);
        lefts.push(...[...range.getClientRects()].map((rect) => rect.left));
      }
      if (lefts.length > 0) edges[block.textContent!.slice(0, 40)] = Math.round(Math.min(...lefts) - card.getBoundingClientRect().left);
    }
    return edges;
  });
}

const gap = task({ kind: "lesson_gap", instructionPl: "Uzupełnij.", stemWithGap: "He ___ football.", contentLocale: "en-GB" }, "lesson_gap");
for (const [name, shown, feedback, answer] of [
  ["a choice", choice, { kind: "incorrect", correctText: "plays", hintPl: "Przy he, she, it dodajemy -s." }, null],
  ["a spelling mistake", recall, spelling, "rabit"],
  ["a gap", gap, { kind: "lesson_hint", hintPl: "Dodaj -s.", correctText: "He plays football.", answerSegments: [{ text: "He ", state: "plain" }, { text: "play", state: "pill" }, { text: " football.", state: "plain" }] }, "play"],
  ["a calculation", calculation, { kind: "lesson_hint", hintPl: "Zamień jednostkę.", correctText: "50 m", answerSegments: [{ text: "75 m", state: "plain" }] }, "75 m"],
] as [string, TaskDto, FeedbackDto, string | null][]) {
  test(`everything in the result panel starts at the same left edge: ${name}`, async ({ page }) => {
    await open(page, PHONE, shown, [attempt(feedback, answer === null ? "choice" : "text")]);
    if (answer === null) {
      await page.getByTestId("kid-option").first().click();
      await settled(page);
    } else await write(page, answer);
    const edges = Object.entries(await textEdges(page));
    for (const [text, left] of edges) {
      expect(left, text).toBeLessThanOrEqual(10);
      expect(left, text).toBeGreaterThanOrEqual(0);
    }
    expect(edges.some(([text]) => text.startsWith("Przy he")), "the explanation is measured").toBe(name === "a choice");
    // Odpowiedź bez zaznaczeń stoi już w polu powyżej; z zaznaczeniem zostaje w panelu.
    await expect(page.getByTestId("kid-lesson-answer-segments")).toHaveCount(name === "a gap" ? 1 : 0);
    if (answer !== null) await expect(page.locator(".kid-exercise-frame").locator("input, textarea").first()).toBeInViewport({ ratio: 1 });
  });
}

test("the pronunciation result does not look like a field, and keyboard focus stays visible", async ({ page }) => {
  const speech = task({ kind: "speech", text: "rabbit", audioAssetId: u(900), imageAssetId: null, visualType: "none" }, "speech", "source_to_target");
  await open(page, PHONE, speech, [attempt({ kind: "great", heardText: "rabbit", referenceAudioAvailable: true, speech: { recognition: "matched", pronunciation: "good", referenceText: "rabbit" } }, "audio")], { microphone: true });
  await settled(page);
  const title = page.locator("#kid-speech-feedback-title");
  await expect(title).toBeFocused();
  await expect(title).toHaveCSS("outline-style", "none");
  for (const [text, left] of Object.entries(await textEdges(page))) expect(left, text).toBeLessThanOrEqual(10);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await title.evaluate((node: HTMLElement) => { node.blur(); node.focus(); });
  await expect(title).toHaveCSS("outline-style", "solid");
});

const lessonCard = task({ kind: "lesson_card", card: { title: "Present Simple", body: "Mówimy o tym, co się powtarza.", examples: ["He plays football."] } }, "lesson_card");
const speechTask = task({ kind: "speech", text: "rabbit", audioAssetId: u(900), imageAssetId: null, visualType: "none" }, "speech", "source_to_target");
const newWord = task({ kind: "exposure", source: "królik", target: "rabbit", example: null, audioAssetId: null, exampleAudioAssetId: null, imageAssetId: null, visualType: "none" }, "exposure");
const freeBelowMain = (page: Page) => page.getByTestId("kid-primary-slot").evaluate((slot) => Math.round(slot.closest(".kid-exercise-frame")!.getBoundingClientRect().bottom - slot.getBoundingClientRect().bottom));
for (const viewport of [PHONE, NARROW]) {
  test(`the main button stands at the same height in tasks that never have a second one, at ${viewport.width} px`, async ({ page }) => {
    const free: Record<string, number> = {};
    for (const [name, shown] of Object.entries({ newWord, lessonCard, speechTask, order })) {
      await open(page, viewport, shown, []);
      free[name] = await freeBelowMain(page);
    }
    // Rozwiązanie po „Nie pamiętam”: „Rozumiem” staje w rzędzie „Sprawdź”.
    await open(page, viewport, recall, [], { reveal: "rabbit" });
    free["written"] = await freeBelowMain(page);
    await page.getByTestId("kid-not-remember").click();
    await page.getByTestId("kid-reveal").waitFor();
    free["reveal"] = await freeBelowMain(page);
    expect(new Set(Object.values(free)).size, JSON.stringify(free)).toBe(1);
  });
}

const SIDEWAYS = [LANDSCAPE, { width: 740, height: 360 }, { width: 667, height: 375 }];
const exampleWord = task({ kind: "exposure", source: "królik", target: "rabbit", example: "The rabbit is eating a carrot.", audioAssetId: u(900), exampleAudioAssetId: u(900), imageAssetId: null, visualType: "none" }, "exposure");
const pictureWord = task({ kind: "picture_exposure", visual: { kind: "number", count: 4 }, audioAssetId: u(900) }, "exposure");
for (const viewport of SIDEWAYS) for (const [name, shown, broken] of [["with an example", exampleWord, false], ["with an example under a notice", exampleWord, true], ["as a picture under a notice", pictureWord, true]] as const) {
  test(`a new word: „Rozumiem” is whole on a phone on its side, ${name}, at ${viewport.width} px`, async ({ page }, testInfo) => {
    await open(page, viewport, shown, []);
    if (broken) {
      await page.route("**/api/v1/media/**", (route) => route.fulfill({ status: 500, body: "x" }));
      await page.getByTestId("kid-play").click();
      await expect(page.getByTestId("kid-task-audio-error")).toBeVisible();
    }
    await nextFrames(page);
    await page.screenshot({ path: testInfo.outputPath("word.png") });
    await expect(page.getByTestId("kid-done")).toBeInViewport({ ratio: 1 });
    const button = (await page.getByTestId("kid-done").boundingBox())!;
    for (const testId of shown === pictureWord ? [] : broken ? ["kid-target", "kid-source"] : ["kid-target", "kid-source", "kid-example"]) {
      const word = (await page.getByTestId(testId).boundingBox())!;
      expect(word.y + word.height, `${testId} above the button`).toBeLessThanOrEqual(button.y);
    }
  });
}

for (const viewport of SIDEWAYS) for (const [visual, permission] of [[{ kind: "number", count: 4 }, "granted"], [{ kind: "image", imageAssetId: u(901) }, "granted"], [{ kind: "number", count: 4 }, "prompt"]] as const) {
  test(`naming a picture (${visual.kind}) with the microphone (${permission}): „Nie pamiętam” is whole at ${viewport.width} px and nothing moves while recording, checking or after a recording that did not work`, async ({ page }, testInfo) => {
    await open(page, viewport, task({ kind: "picture_recall", visual }, "recall"), [], { microphone: permission === "prompt" ? "prompt" : true });
    await expect(page.locator("[data-tap-guard]")).toHaveCount(0);
    const [record, forgot] = [page.getByTestId("kid-record"), page.getByTestId("kid-not-remember")];
    const status = page.getByTestId("kid-record-status");
    const places = async (name: string, message: string | null, phase = "idle") => {
      await expect(record).toHaveAttribute("data-phase", phase);
      await expect(status).toHaveText(message === null ? [] : [message]);
      await nextFrames(page);
      await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
      for (const button of [record, forgot]) await expect(button).toBeInViewport({ ratio: 1 });
      const [mic, other] = [(await record.boundingBox())!, (await forgot.boundingBox())!];
      expect(other.height).toBeGreaterThanOrEqual(48);
      if (message !== null) {
        await expect(status).toBeInViewport({ ratio: 1 });
        const text = (await status.boundingBox())!;
        expect(text.y + text.height, "the bar covers no message").toBeLessThanOrEqual(other.y);
      }
      return { mic, other };
    };
    // Przy nadanej zgodzie nie ma czego włączać: sam przycisk mówi „Przytrzymaj i powiedz”.
    await expect(record).toHaveAttribute("data-ready", String(permission === "granted"));
    await expect(record).toHaveText(permission === "granted" ? "Przytrzymaj i powiedz" : "Włącz mikrofon");
    const before = await places("idle", permission === "granted" ? null : "Przytrzymaj, żeby włączyć mikrofon.");
    if (permission === "prompt") {
      await record.click();
      expect(await places("ready", "Mikrofon działa. Przytrzymaj i powiedz.")).toEqual(before);
    }
    await page.mouse.move(before.mic.x + 40, before.mic.y + 20);
    // Zegar strony stoi, więc długość nagrania zależy od testu, a nie od szybkości maszyny.
    const speak = async (milliseconds: number) => {
      await page.evaluate(() => { const now = Date.now(); Date.now = () => now; });
      await page.mouse.down();
      expect(await places("recording", "Puść, gdy skończysz.", "recording")).toEqual(before);
      await page.evaluate((length) => { const now = Date.now() + length; Date.now = () => now; }, milliseconds);
      await page.mouse.up();
    };
    // Ciszę w tym zadaniu ocenia serwer (panel wyniku); komunikat przy mikrofonie daje za krótkie nagranie.
    await speak(100);
    expect(await places("too short", "Za krótko. Przytrzymaj i powiedz całe słowo.")).toEqual(before);

    let answerNow!: () => void;
    const held = new Promise<void>((resolve) => { answerNow = resolve; });
    await page.route("**/tasks/*/attempts", async (route) => { await held; await route.abort(); });
    await speak(1_000);
    const checking = page.getByTestId("kid-processing");
    await expect(checking).toBeInViewport({ ratio: 1 });
    // W czasie sprawdzania komunikat stoi u góry, nie przy mikrofonie.
    expect(await places("checking", null)).toEqual(before);
    // Odczyt bez ponawiania: po 8 s komunikat o długim sprawdzaniu sam chowa polecenie. Krój ma 3 px zapasu nad literami.
    const covered = await page.getByTestId("kid-instruction").evaluate((instruction) => {
      const bottom = document.querySelector("[data-testid='kid-processing']")!.getBoundingClientRect().bottom;
      return [...instruction.children].filter((part) => getComputedStyle(part).visibility === "visible" && part.getBoundingClientRect().top < bottom - 3).map((part) => part.outerHTML.slice(0, 80));
    });
    expect(covered, "nothing sticks out half-covered from under the message").toEqual([]);
    await expect(page.getByTestId("kid-instruction-text")).toBeVisible();
    answerNow();
  });
}

for (const viewport of [NARROW, PHONE]) test(`the joining dots of pairs stand clear of the letters at ${viewport.width} px`, async ({ page }) => {
  await open(page, viewport, match, []);
  for (const selected of [null, "kid-lesson-match-left", "kid-lesson-match-right"]) {
    if (selected) await page.getByTestId(selected).nth(1).click();
    if (selected === "kid-lesson-match-right") await page.getByTestId(selected).nth(3).click();
    const touching = await page.getByTestId("kid-lesson-match").evaluate((pair) => {
      const dots = [...pair.querySelectorAll("circle[data-side]")].map((dot) => dot.getBoundingClientRect());
      return [...pair.querySelectorAll("button > span:not(.kid-visually-hidden)")].flatMap((text) => {
        const range = document.createRange();
        range.selectNodeContents(text);
        return [...range.getClientRects()].filter((line) => dots.some((dot) => line.left < dot.right + 4 && line.right > dot.left - 4 && line.top < dot.bottom && line.bottom > dot.top)).map(() => text.textContent);
      });
    });
    expect(touching, `selected: ${selected}`).toEqual([]);
  }
});

// Tekst 200 %: słowa w całości, przyciski jeden pod drugim, a po błędzie widać kawałek zadania i da się wrócić do polecenia.
const enlarge = (page: Page) => page.addStyleTag({ content: "html { font-size: 200%; }" });
const WHOLE = { scroll: 0, outside: [], broken: [] };
const pictureListening = task({ kind: "picture_listening", audioAssetId: u(900), options: pictures }, "listening", "target_to_source");
const tapOption = (index: number) => (page: Page) => page.getByTestId("kid-option").nth(index).click();
const ENLARGED: Record<string, { shown: TaskDto; feedback: AttemptDto; answer: (page: Page) => Promise<void> }> = {
  "words, another try": { shown: reading, feedback: attempt({ kind: "incorrect", correctText: "chomik" }, "choice", { taskState: "issued" }), answer: tapOption(1) },
  "words, closed": { shown: reading, feedback: attempt({ kind: "incorrect", correctText: "chomik" }, "choice"), answer: tapOption(1) },
  "words, right": { shown: reading, feedback: attempt({ kind: "great" }, "choice"), answer: tapOption(0) },
  pictures: { shown: pictureListening, feedback: attempt({ kind: "incorrect", correctText: "niebieski" }, "choice"), answer: tapOption(0) },
  "a written word": { shown: recall, feedback: attempt(spelling, "text"), answer: (page) => page.getByTestId("kid-input").fill("rabit") },
  "a lesson choice": { shown: choice, feedback: attempt({ kind: "incorrect", correctText: "plays", hintPl: "Przy he, she, it dodajemy -s." }, "choice"), answer: tapOption(0) },
  "key words": { shown: keywords, feedback: keywordsAttempt, answer: async (page) => { for (const index of [0, 2, 3]) await tapOption(index)(page); } },
  "a lesson hint": { shown: openAnswer, feedback: attempt({ kind: "lesson_hint", hintPl: "Dodaj brakującą część.", answerSegments: [{ text: "Pająk ma osiem nóg.", state: "plain" }] }, "text", { taskState: "issued" }),
    answer: (page) => page.getByTestId("kid-lesson-input").fill("Pająk ma osiem nóg.") },
};
for (const viewport of [NARROW, PHONE]) for (const [name, { shown, feedback, answer }] of Object.entries(ENLARGED)) {
  test(`text enlarged to 200% keeps the task and the result readable: ${name}, ${viewport.width} px`, async ({ page }, testInfo) => {
    await open(page, viewport, shown, [feedback]);
    await enlarge(page);
    await nextFrames(page);
    const exercise = page.getByTestId("kid-exercise");
    expect(await textProblems(exercise), "the task").toEqual(WHOLE);
    await answer(page);
    const check = page.getByRole("button", { name: "Sprawdź" });
    if (await check.count() > 0) {
      const main = (await check.boundingBox())!;
      for (const other of await page.getByTestId("kid-not-remember").all()) expect((await other.boundingBox())!.y, "one button under the other").toBeGreaterThanOrEqual(main.y + main.height);
      await check.click();
    }
    await settled(page);
    await page.screenshot({ path: testInfo.outputPath("result.png") });
    expect(await textProblems(exercise), "the result").toEqual(WHOLE);
    await expect(page.getByTestId("kid-feedback-dock").getByRole("button").last()).toBeInViewport({ ratio: 0.99 });
    const [material, dock] = [(await page.getByTestId("kid-material").boundingBox())!, (await page.getByTestId("kid-feedback-dock").boundingBox())!];
    const top = Math.max(material.y, (await exercise.boundingBox())!.y);
    expect(Math.min(material.y + material.height, dock.y) - top, "a part of the task above the result").toBeGreaterThanOrEqual(48);
    if (name === "a lesson hint") {
      const [hint, card] = [(await page.getByTestId("kid-lesson-feedback-hint").boundingBox())!, (await page.locator(".kid-feedback-content").boundingBox())!];
      const line = await page.getByTestId("kid-lesson-feedback-hint").evaluate((node) => Number.parseFloat(getComputedStyle(node).lineHeight) || Number.parseFloat(getComputedStyle(node).fontSize) * 1.2);
      expect(hint.y + line, "the first line of the hint shows in the card").toBeLessThanOrEqual(card.y + card.height);
    }
    const instruction = (await page.getByTestId("kid-instruction-text").boundingBox())!;
    expect(instruction.y + instruction.height, "the instruction covers no task").toBeLessThanOrEqual(material.y + 1);
    await page.getByTestId("kid-instruction-text").evaluate((node) => node.scrollIntoView({ block: "start" }));
    await expect(page.getByTestId("kid-instruction-text"), "the child can scroll back to the instruction").toBeInViewport({ ratio: 0.99 });
  });
}
