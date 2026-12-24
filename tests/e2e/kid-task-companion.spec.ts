import { expect, test, type Page } from "@playwright/test";
import type { AttemptDto, SessionDto, TaskDto } from "@learning/contracts";
import { nextFrames } from "./helpers/kid-frame";
import { installKidUiFixture } from "./helpers/kid-ui-fixture";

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

async function open(page: Page, tasks: TaskDto[], canRead = true): Promise<void> {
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
  ["a choice", reading, { "390x844": 64, "390x664": 48, "320x640": 0, "844x390": 48, "1024x768": 72, "768x1024": 96 }],
  // Klawiatura zmniejsza okno, więc rozmiar przy pisaniu nie zależy od wysokości.
  ["writing", recall, { "390x844": 48, "390x560": 48, "768x1024": 72, "768x560": 72, "1366x600": 72 }],
  ["listening to pictures", colours, { "390x844": 64, "768x1024": 72 }],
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
  }
});

test("the result removes „?” but a two-line instruction and the answers keep their place", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await open(page, [naming], false);
  const boxes = async () => {
    await nextFrames(page);
    return Promise.all([page.getByTestId("kid-instruction-text"), ...await page.getByTestId("kid-option").all()].map((node) => node.boundingBox()));
  };
  await expect(page.getByTestId("kid-instruction").getByTestId("kid-guidance-play")).toBeVisible();
  const before = await boxes();
  expect(before[0]!.height, "two lines").toBeGreaterThan(40);
  await page.getByTestId("kid-option").first().click();
  await page.getByTestId("kid-feedback-dock").waitFor();
  await expect(page.getByTestId("kid-instruction").getByRole("button")).toHaveCount(0);
  expect(await boxes()).toEqual(before);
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
