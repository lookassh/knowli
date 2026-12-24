import { expect, test, type Page } from "@playwright/test";
import { installKidUiFixture, type KidUiFixture } from "./helpers/kid-ui-fixture";
import { installFakeMicrophone } from "./helpers/fake-microphone";
import { completedRecallFixture, recallFixture as sharedRecallFixture, taskFor } from "./helpers/kid-fixtures";
import { boxes, expectRectsUnchanged, nextFrames } from "./helpers/kid-frame";
import { lessonAudioFixture, listenChoiceTask, openLessonTask, stubListenAudio } from "./helpers/lesson-audio";

const childId = "10000000-0000-4000-8000-000000000001";
const deckId = "10000000-0000-4000-8000-000000000002";
const sessionId = "10000000-0000-4000-8000-000000000003";
const taskId = "10000000-0000-4000-8000-000000000004";
const attemptId = "10000000-0000-4000-8000-000000000010";
const nextTaskId = "10000000-0000-4000-8000-000000000020";
const optionIds = ["10000000-0000-4000-8000-000000000007", "10000000-0000-4000-8000-000000000008", "10000000-0000-4000-8000-000000000009"];

function recallFixture() {
  const processing = {
    attemptId,
    taskId,
    state: "processing" as const,
    modality: "text" as const,
    feedback: null,
    taskState: "issued" as const,
    stepId: null,
    receivedAt: "2026-10-11T10:00:00.000Z",
    completedAt: null,
  };
  return {
    profiles: [{ childId, displayName: "Szymon", avatarKey: "cat", recordingMode: "hold" as const }],
    decks: [{ deckId, title: "Dni tygodnia", itemCount: 7, independentlyRecalledCount: 0, testDate: null,
      recommended: true, mockTestAvailable: false, activeSession: null }],
    session: { mode: "training" as const, sessionId, childId, deckId, deckVersionId: "10000000-0000-4000-8000-000000000005",
      policyId: "default", microphoneEnabled: false, state: "active" as const, taskBudget: 1, tasksIssued: 1,
      assessedTasksIssued: 1, startedAt: "2026-10-11T10:00:00.000Z", resumed: false },
    tasks: [{ taskId, sessionId, ordinal: 0, exerciseType: "recall" as const, direction: "source_to_target" as const,
      state: "issued" as const, prompt: { kind: "recall" as const, prompt: "kot" }, remainingAssessed: 1 }],
    attempts: [processing, processing, {
      ...processing,
      state: "completed" as const,
      feedback: { kind: "great" as const },
      taskState: "completed" as const,
      stepId: null,
      completedAt: "2026-10-11T10:00:01.000Z",
    }],
  };
}

function completedReadingFixture() {
  const base = recallFixture();
  return {
    ...base,
    tasks: [{ taskId, sessionId, ordinal: 0, exerciseType: "reading" as const, direction: "target_to_source" as const,
      state: "issued" as const, prompt: { kind: "reading" as const, text: "cat",
        options: ["kot", "pies", "ptak"].map((text, index) => ({ id: optionIds[index]!, text })) }, remainingAssessed: 1 }],
    attempts: [{ attemptId, taskId, state: "completed" as const, modality: "choice" as const,
      feedback: { kind: "great" as const }, taskState: "completed" as const, stepId: null,
      receivedAt: "2026-10-11T10:00:00.000Z", completedAt: "2026-10-11T10:00:01.000Z" }],
  };
}

test("processing status does not move task slots", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installKidUiFixture(page, recallFixture());
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();

  const bounds = async () => {
    const frame = await page.getByTestId("kid-exercise").boundingBox();
    const instruction = await page.getByTestId("kid-instruction").boundingBox();
    const material = await page.getByTestId("kid-material").boundingBox();
    expect(frame).not.toBeNull();
    expect(instruction).not.toBeNull();
    expect(material).not.toBeNull();
    return { frame: frame!, instruction: instruction!, material: material! };
  };
  const before = await bounds();
  await page.getByTestId("kid-input").fill("cat");
  await page.getByTestId("kid-submit").click();
  await expect(page.getByTestId("kid-processing")).toBeVisible();
  // ćwiczenie słówek: tekst oczekiwania bez zmian (AC-30)
  await expect(page.getByTestId("kid-processing")).toHaveText("Sprawdzam nagranie…");
  const during = await bounds();
  const status = await page.getByTestId("kid-session-status").boundingBox();
  const processing = await page.getByTestId("kid-processing").boundingBox();
  expect(processing!.y).toBeGreaterThanOrEqual(status!.y - 1);
  expect(processing!.y + processing!.height).toBeLessThanOrEqual(status!.y + status!.height + 1);

  for (const key of ["frame", "instruction", "material"] as const) {
    expect(Math.abs(during[key].y - before[key].y), `${key} moved vertically during processing`).toBeLessThanOrEqual(2);
    expect(Math.abs(during[key].height - before[key].height), `${key} changed height during processing`).toBeLessThanOrEqual(2);
  }
  await expect(page.getByTestId("kid-feedback")).toBeVisible();
});

/** Nagranie wysłane, a serwer milczy: ekran sprawdzania z zegarem w rękach testu. */
async function openStuckRecording(page: Page, viewport: { width: number; height: number }, kind: "speech" | "picture_recall" = "speech") {
  await page.setViewportSize(viewport);
  await page.clock.install();
  await installFakeMicrophone(page, { permission: "prompt" });
  const fixture = sharedRecallFixture("toggle");
  fixture.session.microphoneEnabled = true;
  await installKidUiFixture(page, {
    ...fixture,
    tasks: [taskFor(kind), { ...taskFor("recall"), taskId: nextTaskId }],
    summary: { sessionId: fixture.session.sessionId, state: "completed", tasksIssued: 1, assessedTasksIssued: 1,
      endedAt: "2026-10-11T10:05:00.000Z", independentSuccesses: { recall: 0, spelling: 0 }, practiceItems: [] },
  });
  const posted: string[] = [];
  let answerLate!: () => Promise<void>;
  await page.route("**/tasks/*/attempts", async (route) => {
    const skip = route.request().headers()["content-type"]?.includes("application/json") === true;
    posted.push(skip ? "skip" : "audio");
    const attempt = (extra: object) => ({ taskId: fixture.tasks[0]!.taskId, state: "completed", stepId: null,
      receivedAt: "2026-10-11T10:00:00.000Z", completedAt: "2026-10-11T10:00:09.000Z", ...extra });
    if (skip) return route.fulfill({ json: attempt({ attemptId: "10000000-0000-4000-8000-000000000021", modality: "skip", taskState: "skipped", feedback: { kind: "not_assessed" } }) });
    answerLate = () => route.fulfill({ json: attempt({ attemptId, modality: "audio", taskState: "answered", feedback: { kind: "great" } }) });
  });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.locator("[data-tap-guard]")).toHaveCount(0);
  const record = page.getByTestId("kid-record");
  await record.click();
  await expect(page.getByTestId("kid-record-status")).toHaveText("Mikrofon działa. Dotknij i powiedz.");
  await record.click();
  await expect(record).toHaveAttribute("data-phase", "recording");
  await page.clock.fastForward(1_000);
  await record.click();
  await expect(page.getByTestId("kid-processing")).toHaveText("Sprawdzam nagranie…");
  await expect.poll(() => posted).toEqual(["audio"]);
  return { posted, answerLate: () => answerLate() };
}

for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1024, height: 768 }, { width: 320, height: 640 }]) {
  test(`a slow check offers the next step without moving the task (${viewport.width}x${viewport.height})`, async ({ page }, testInfo) => {
    const { posted, answerLate } = await openStuckRecording(page, viewport);
    const slots = ["kid-session-status", "kid-exercise", "kid-instruction", "kid-material", "kid-record", "kid-end"]
      .map((id) => `[data-testid='${id}']`).join(", ");
    const before = await boxes(page, slots);
    await page.screenshot({ path: testInfo.outputPath("checking.png") });
    await expect(page.getByTestId("kid-slow-result")).toHaveCount(0);

    await page.clock.fastForward(8_000);
    const notice = page.getByTestId("kid-slow-result");
    await expect(notice).toBeInViewport({ ratio: 1 });
    await expect(notice.locator("p")).toHaveText("To trwa dłużej niż zwykle. Możesz poczekać albo iść dalej.");
    // Grzeczne ogłoszenie: komunikat stoi w stałym obszarze statusu i nie zabiera fokusu.
    await expect(page.locator("[role=status][aria-live=polite]").getByTestId("kid-slow-result")).toHaveCount(1);
    const next = page.getByTestId("kid-slow-next");
    await expect(next).toHaveText("Dalej");
    await expect(next).not.toBeFocused();
    await page.screenshot({ path: testInfo.outputPath("slow.png") });
    expect(before).toHaveLength(6);
    expectRectsUnchanged(before, await boxes(page, slots), "slow check");

    const [box, noticeBox, end] = [(await next.boundingBox())!, (await notice.boundingBox())!, (await page.getByTestId("kid-end").boundingBox())!];
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(48);
    expect(noticeBox.y).toBeGreaterThanOrEqual(end.y + end.height - 1);
    expect(noticeBox.y + noticeBox.height, "notice covers the task").toBeLessThanOrEqual((await page.getByTestId("kid-material").boundingBox())!.y + 1);
    expect(noticeBox.x).toBeGreaterThanOrEqual(0);
    expect(noticeBox.x + noticeBox.width).toBeLessThanOrEqual(viewport.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

    await next.click();
    await expect(page.locator("main.kid-learning")).toHaveAttribute("data-task-id", nextTaskId);
    expect(posted).toEqual(["audio", "skip"]);
    await answerLate();
    await expect(page.getByTestId("kid-input")).toBeEnabled();
    await expect(page.getByTestId("kid-feedback")).toHaveCount(0);
    await expect(notice).toHaveCount(0);
  });
}

/** Odpowiedź pisemna lekcji bez wyniku: w treningu milczy sama wysyłka, w kartkówce serwer potwierdził ją (202) i dalej ocenia. */
async function openStuckAnswer(page: Page, mode: "training" | "mock_test", viewport: { width: number; height: number }, rootFontSize?: string) {
  // W kartkówce pytanie jest drugie z kolei: poprzednia odpowiedź zostawia „Zapisano odpowiedź”.
  const savedTaskId = "10000000-0000-4000-8000-000000000022";
  const fixture = lessonAudioFixture({ childId, deckId, sessionId, deckVersionId: deckId }, [
    ...(mode === "mock_test" ? [{ ...taskFor("recall"), taskId: savedTaskId }] : []), {
    taskId, sessionId, ordinal: 1, exerciseType: "lesson_open_answer", direction: null, state: "issued", remainingAssessed: 4,
    prompt: { kind: "lesson_open_answer", instructionPl: "Odpowiedz własnymi słowami.", promptLocale: "pl-PL",
      prompt: "Na czym polega fotosynteza i dlaczego jest ważna dla organizmów żyjących na Ziemi?" },
  }, { ...taskFor("recall"), taskId: nextTaskId }]);
  await page.setViewportSize(viewport);
  await page.clock.install();
  await installKidUiFixture(page, { ...fixture,
    decks: fixture.decks.map((deck) => ({ ...deck, mockTestAvailable: true })), session: { ...fixture.session, mode } });
  const posted: string[] = [];
  const attempt = (modality: string, extra: object) => ({ attemptId, taskId, stepId: null, modality, feedback: null,
    receivedAt: "2026-10-11T10:00:00.000Z", completedAt: null, ...extra });
  const processing = attempt("text", { state: "processing", taskState: "issued" });
  await page.route("**/kid/attempts/*", (route) => route.fulfill({ json: processing }));
  await page.route("**/tasks/*/attempts", async (route) => {
    const { modality } = route.request().postDataJSON() as { modality: string };
    if (route.request().url().includes(savedTaskId)) return route.fulfill({ json: attempt(modality, { attemptId: savedTaskId, taskId: savedTaskId, state: "completed", taskState: "answered" }) });
    posted.push(modality);
    if (modality === "skip") return route.fulfill({ json: attempt("skip", { attemptId: "10000000-0000-4000-8000-000000000021", state: "completed", taskState: "skipped", feedback: { kind: "not_assessed" } }) });
    if (mode === "mock_test") return route.fulfill({ status: 202, json: processing });
  });
  await page.goto("/");
  if (rootFontSize) await page.addStyleTag({ content: `html { font-size: ${rootFontSize}; }` });
  await page.getByTestId("kid-profile").click();
  if (mode === "mock_test") {
    await page.getByTestId("kid-mock-start").click();
    await page.getByTestId("kid-mock-confirm").click();
    await page.getByTestId("kid-input").fill("cat");
    await page.getByTestId("kid-submit").click();
  } else await page.getByTestId("kid-deck").click();
  await expect(page.locator("[data-tap-guard]")).toHaveCount(0);
  await page.getByTestId("kid-lesson-input").fill("Roślina robi cukier ze światła.");
  await page.getByTestId("kid-lesson-check").click();
  await expect.poll(() => posted).toEqual(["text"]);
  if (mode === "mock_test") await expect(page.getByTestId("kid-processing")).toBeVisible();
  return { posted };
}

for (const mode of ["training", "mock_test"] as const) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 640 }, { width: 844, height: 390 }]) {
    test(`a slow check of a written answer keeps the question readable (${mode}, ${viewport.width}x${viewport.height})`, async ({ page }, testInfo) => {
      const { posted } = await openStuckAnswer(page, mode, viewport);
      await expect(page.getByTestId("kid-end")).toBeEnabled({ timeout: 1_500 });
      const slots = ["kid-session-status", "kid-exercise", "kid-instruction", "kid-material", "kid-lesson-input", "kid-end"]
        .map((id) => `[data-testid='${id}']`).join(", ");
      const before = await boxes(page, slots);
      expect(before).toHaveLength(6);
      await page.screenshot({ path: testInfo.outputPath("checking.png") });
      await page.clock.fastForward(12_000);
      const notice = page.getByTestId("kid-slow-result");
      await expect(notice).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath("slow.png") });
      expectRectsUnchanged(before, await boxes(page, slots), "slow check");
      const noticeBox = (await notice.boundingBox())!;
      expect(noticeBox.y + noticeBox.height, "notice covers the question").toBeLessThanOrEqual((await page.getByTestId("kid-material").boundingBox())!.y + 1);
      if (mode === "mock_test") {
        const info = (await page.getByText("Odpowiedzi omówimy na końcu.").boundingBox())!;
        expect(noticeBox.y, "notice covers the mock test info").toBeGreaterThanOrEqual(info.y + info.height - 1);
      }
      const next = page.getByTestId("kid-slow-next");
      await expect(next.locator("svg")).toHaveAttribute("data-icon", "arrow-right");
      const nextBox = (await next.boundingBox())!;
      expect(Math.min(nextBox.width, nextBox.height)).toBeGreaterThanOrEqual(48);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await next.click();
      await expect(page.locator("main.kid-learning")).toHaveAttribute("data-task-id", nextTaskId);
      expect(posted).toEqual(["text", "skip"]);
    });
  }
}

// Powiększony tekst: dłuższy komunikat odsuwa pytanie, zamiast je zakrywać, a „Dalej” jest od razu w oknie.
for (const mode of ["training", "mock_test"] as const) for (const rootFontSize of ["150%", "200%"]) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 640 }, { width: 844, height: 390 }]) {
    test(`a slow check with enlarged text covers nothing and „Dalej” is in view (${mode}, ${rootFontSize}, ${viewport.width}x${viewport.height})`, async ({ page }, testInfo) => {
      await openStuckAnswer(page, mode, viewport, rootFontSize);
      await nextFrames(page);
      await page.screenshot({ path: testInfo.outputPath("checking.png") });
      const status = await page.evaluate(() => {
        const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const headerBottom = Math.max(...[...document.querySelectorAll(".kid-header, [data-testid='kid-remaining']")].map((element) => element.getBoundingClientRect().bottom));
        // Przy powiększonym tekście rama się przewija: liczy się widoczna część polecenia.
        const instructionTop = Math.max(rect("[data-testid='kid-instruction-text']").top, rect("[data-testid='kid-exercise']").top);
        return [...document.querySelectorAll(".kid-session-status > .kid-notice")].map((notice) => {
          const { left, right, top, bottom } = notice.getBoundingClientRect();
          return { text: notice.textContent, inWidth: left >= 0 && right <= innerWidth && notice.scrollWidth <= notice.clientWidth, belowHeader: top >= headerBottom - 1, aboveInstruction: bottom <= instructionTop + 1 };
        });
      });
      expect(status).toEqual((mode === "mock_test" ? ["Odpowiedzi omówimy na końcu.", "Sprawdzam odpowiedź…"] : [])
        .map((text) => ({ text, inWidth: true, belowHeader: true, aboveInstruction: true })));
      await page.clock.fastForward(12_000);
      const [notice, next] = [page.getByTestId("kid-slow-result"), page.getByTestId("kid-slow-next")];
      await expect(notice).toBeVisible();
      await nextFrames(page);
      await page.screenshot({ path: testInfo.outputPath("slow.png") });
      // 0.99: przewinięcie strony zaokrągla się do piksela.
      await expect(notice).toBeInViewport({ ratio: 0.99 });
      await expect(next).toBeInViewport({ ratio: 0.99 });
      const box = async (testId: string) => (await page.getByTestId(testId).boundingBox())!;
      const [noticeBox, nextBox, material, frame] = [await box("kid-slow-result"), await box("kid-slow-next"), await box("kid-material"), await box("kid-exercise")];
      const [questionTop, questionBottom] = [Math.max(material.y, frame.y), Math.min(material.y + material.height, frame.y + frame.height)];
      expect(noticeBox.y + noticeBox.height, "notice covers the question").toBeLessThanOrEqual(questionTop + 1);
      // Najciaśniej (kartkówka, 320x640, 200%) zostaje jeden wiersz pytania, które się przewija.
      expect(questionBottom - questionTop, "the question can still be read").toBeGreaterThanOrEqual(36);
      expect(nextBox.y, "button inside the notice").toBeGreaterThanOrEqual(noticeBox.y);
      expect(nextBox.y + nextBox.height, "button inside the notice").toBeLessThanOrEqual(noticeBox.y + noticeBox.height);
      if (mode === "mock_test") {
        const info = (await page.getByText("Odpowiedzi omówimy na końcu.").boundingBox())!;
        expect(noticeBox.y, "notice covers the mock test info").toBeGreaterThanOrEqual(info.y + info.height - 1);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await next.click();
      await expect(page.locator("main.kid-learning")).toHaveAttribute("data-task-id", nextTaskId);
    });
  }
}

// 320 px: trzy komunikaty obok siebie łamały się na wąskie wieże i wchodziły na „Jeszcze 4 i koniec!”.
for (const width of [320, 390]) {
  test(`mock test status stays in its own row while an answer is checked (${width} px)`, async ({ page }, testInfo) => {
    await openStuckAnswer(page, "mock_test", { width, height: 640 });
    await page.screenshot({ path: testInfo.outputPath("status.png") });
    const pill = (await page.getByTestId("kid-remaining").boundingBox())!;
    const status = (await page.getByTestId("kid-session-status").boundingBox())!;
    const notices = page.getByTestId("kid-session-status").locator(":scope > .kid-notice");
    expect(await notices.count()).toBeGreaterThan(1);
    for (const notice of await notices.all()) {
      const box = (await notice.boundingBox())!;
      expect(box.y, "notice runs into the remaining count").toBeGreaterThanOrEqual(pill.y + pill.height);
      expect(box.y).toBeGreaterThanOrEqual(status.y - 1);
      expect(box.y + box.height).toBeLessThanOrEqual(status.y + status.height + 1);
    }
    // Trwa sprawdzanie tej odpowiedzi, więc potwierdzenie poprzedniej już nic nie mówi.
    await expect(page.getByText("Zapisano odpowiedź")).toHaveCount(0);
  });
}

for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }]) {
  test(`„Jeszcze N” does not touch the progress dots and the task stays where it was (${viewport.width}x${viewport.height})`, async ({ page }) => {
    await openStuckAnswer(page, "mock_test", viewport);
    const dots = (await page.getByTestId("kid-progress-pebbles").boundingBox())!;
    const pill = (await page.getByTestId("kid-remaining").boundingBox())!;
    expect(pill.y - dots.y - dots.height).toBeGreaterThanOrEqual(4);
    // Pasek ma 56 px i to on wyznacza miejsce zadania: znacznik mieści się w środku.
    const header = (await page.locator(".kid-header").boundingBox())!;
    expect(header.height).toBe(56);
    expect(pill.y + pill.height).toBeLessThanOrEqual(header.y + header.height);
  });
}

test("on a poor network the next step says it is loading and the session can still be ended", async ({ page }, testInfo) => {
  await openStuckRecording(page, { width: 320, height: 640 });
  await page.clock.fastForward(8_000);
  await page.route("**/tasks/*/attempts", () => undefined);
  await page.getByTestId("kid-slow-next").click();
  await expect(page.locator("[role=status][aria-live=polite]").getByTestId("kid-loading-next")).toHaveText("Chwilka…");
  await page.screenshot({ path: testInfo.outputPath("loading-next.png") });
  await expect(page.getByTestId("kid-end")).toBeEnabled({ timeout: 1_500 });
  await page.getByTestId("kid-end").click();
  await expect(page.locator("[data-tap-guard]")).toHaveCount(0);
  await page.getByTestId("kid-end-confirm-end").click({ timeout: 1_500 });
  await expect(page.getByTestId("kid-summary")).toBeVisible();
});

test("the session can be ended while a recording is being checked", async ({ page }) => {
  await openStuckRecording(page, { width: 390, height: 844 }, "picture_recall");
  // Bez czekania: po 30 s wysyłka i tak pada, a karta braku sieci odblokowuje ✕.
  await expect(page.getByTestId("kid-end")).toBeEnabled({ timeout: 1_500 });
  await page.getByTestId("kid-end").click();
  await expect(page.locator("[data-tap-guard]")).toHaveCount(0);
  await expect(page.getByTestId("kid-processing")).toBeVisible();
  await page.getByTestId("kid-end-confirm-end").click({ timeout: 1_500 });
  await expect(page.getByTestId("kid-summary")).toBeVisible();
});

test("typing preserves the exercise frame", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await installKidUiFixture(page, recallFixture());
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  const frame = page.getByTestId("kid-exercise");
  const before = await frame.boundingBox();
  await page.getByTestId("kid-input").fill("cat");
  const shortAnswer = await frame.boundingBox();
  await page.getByTestId("kid-input").fill("an exceptionally long answer for the same prompt");
  const longAnswer = await frame.boundingBox();
  expect(before).not.toBeNull();
  expect(shortAnswer).not.toBeNull();
  expect(longAnswer).not.toBeNull();
  for (const after of [shortAnswer!, longAnswer!]) {
    expect(Math.abs(after.y - before!.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(after.height - before!.height)).toBeLessThanOrEqual(2);
  }
});

test("written feedback keeps the material and primary action position", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installKidUiFixture(page, completedRecallFixture());
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();

  const material = page.getByTestId("kid-material");
  const materialBefore = await material.boundingBox();
  const actionBefore = await page.getByTestId("kid-submit").boundingBox();
  await page.getByTestId("kid-input").fill("cat");
  await page.getByTestId("kid-submit").click();
  await expect(page.getByTestId("kid-feedback")).toBeVisible();
  const materialAfter = await material.boundingBox();
  await expect(page.getByTestId("kid-next")).toBeInViewport();
  const dockBox = await page.getByTestId("kid-feedback-dock").boundingBox();
  const actionAfter = await page.getByTestId("kid-next").boundingBox();

  expect(materialBefore).not.toBeNull();
  expect(materialAfter).not.toBeNull();
  expect(actionBefore).not.toBeNull();
  expect(actionAfter).not.toBeNull();
  expect(Math.abs(materialAfter!.y - materialBefore!.y), "material top moved").toBeLessThanOrEqual(2);
  expect(Math.abs(materialAfter!.height - materialBefore!.height),
    `material height changed from ${materialBefore!.height} to ${materialAfter!.height}`).toBeLessThanOrEqual(2);
  expect(actionAfter!.y).toBeGreaterThanOrEqual(dockBox!.y);
  expect(actionAfter!.y + actionAfter!.height).toBeLessThanOrEqual(dockBox!.y + dockBox!.height + 1);
  // Slot akcji nie zmienia miejsca, a akcja docka kończy się dokładnie
  // nad dolną krawędzią panelu (padding 10, bez pustego wiersza secondary).
  const slotAfter = await page.getByTestId("kid-primary-slot").boundingBox();
  expect(slotAfter).not.toBeNull();
  expect(Math.abs(slotAfter!.y - actionBefore!.y), "primary slot moved").toBeLessThanOrEqual(2);
  await expect.poll(async () => {
    const action = await page.getByTestId("kid-next").boundingBox();
    const dockNow = await page.getByTestId("kid-feedback-dock").boundingBox();
    return action && dockNow ? Math.abs(Math.round((action.y + action.height) - (dockNow.y + dockNow.height - 10))) : 999;
  }, { message: "dock action settles exactly above the dock bottom edge" }).toBeLessThanOrEqual(2);

});

test("choice feedback keeps each option in place", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installKidUiFixture(page, completedReadingFixture());
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();

  const options = page.getByTestId("kid-option");
  await expect(options).toHaveCount(3);
  const before = await options.evaluateAll((elements) => elements.map((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  }));
  await options.first().click();
  await expect(page.getByTestId("kid-feedback")).toContainText("Świetnie");
  const feedbackMetrics = await page.getByTestId("kid-feedback").locator(".kid-feedback-content").evaluate((element) => {
    const title = element.querySelector<HTMLElement>(".kid-feedback-text");
    return {
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      titleHeight: title?.getBoundingClientRect().height,
      titleFontSize: title ? getComputedStyle(title).fontSize : null,
      titleLineHeight: title ? getComputedStyle(title).lineHeight : null,
    };
  });
  expect(feedbackMetrics.scrollHeight, JSON.stringify(feedbackMetrics)).toBeLessThanOrEqual(feedbackMetrics.clientHeight);
  const after = await options.evaluateAll((elements) => elements.map((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  }));
  expect(after).toHaveLength(before.length);
  after.forEach((box, index) => {
    expect(Math.abs(box.y - before[index]!.y), `option ${index} moved vertically`).toBeLessThanOrEqual(2);
    expect(Math.abs(box.x - before[index]!.x), `option ${index} moved horizontally`).toBeLessThanOrEqual(2);
  });
  await expect(page.getByTestId("kid-next")).toBeInViewport();
});

test("long choice labels keep their geometry when feedback markers appear", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const fixture = completedReadingFixture();
  const task = fixture.tasks[0]!;
  if (task.prompt.kind !== "reading") throw new Error("reading fixture expected");
  task.prompt.options = [
    { id: optionIds[0]!, text: "mała zielona żaba na kamieniu" },
    { id: optionIds[1]!, text: "zielona papuga siedzi na gałęzi" },
    { id: optionIds[2]!, text: "niebieski motyl" },
  ];
  await installKidUiFixture(page, fixture);
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-exercise")).toBeVisible();

  const options = page.getByTestId("kid-option");
  await expect(options).toHaveCount(3);
  const before = await options.evaluateAll((elements) => elements.map((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  }));
  await options.first().click();
  await expect(options.first()).toHaveClass(/kid-option--correct/);
  const after = await options.evaluateAll((elements) => elements.map((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  }));

  after.forEach((box, index) => {
    expect(Math.abs(box.x - before[index]!.x), `option ${index} moved horizontally`).toBeLessThanOrEqual(2);
    expect(Math.abs(box.y - before[index]!.y), `option ${index} moved vertically`).toBeLessThanOrEqual(2);
    expect(Math.abs(box.height - before[index]!.height), `option ${index} changed height`).toBeLessThanOrEqual(2);
  });
});

for (const kind of ["reading", "listening", "lesson_choice"] as const) {
  test(`${kind}: long feedback leaves choices and actions reachable on short windows`, async ({ page }) => {
    const fixture: KidUiFixture = completedReadingFixture();
    const task = fixture.tasks[0]!;
    if (task.prompt.kind !== "reading") throw new Error("reading fixture expected");
    const options = task.prompt.options;
    fixture.tasks = [{ ...task, exerciseType: kind, prompt: kind === "reading" ? task.prompt
      : kind === "listening" ? { kind, options, audioAssetId: "10000000-0000-4000-8000-000000000012" }
        : { kind, options, instructionPl: "Wybierz odpowiedź", stem: "He ___ a cat." } }];
    fixture.attempts = [{ ...fixture.attempts![0]!, taskState: "issued",
      feedback: { kind: "incorrect", correctText: "Poprawna odpowiedź wymaga przeczytania dłuższego objaśnienia. ".repeat(8) } }];
    fixture.uiAudio = { ready: true, assets: {} };
    await installKidUiFixture(page, fixture);
    await page.setViewportSize({ width: 360, height: 500 });
    await page.goto("/");
    await page.getByTestId("kid-profile").click();
    await page.getByTestId("kid-deck").click();
    await expect(page.getByTestId("kid-exercise-actions")).toBeEmpty();
    await page.getByTestId("kid-option").first().click();
    await expect(page.getByTestId("kid-feedback-dock")).toBeVisible();

    await expect(page.locator(".kid-page")).toHaveAttribute("data-zoomed", "false");
      for (const option of await page.getByTestId("kid-option").all()) {
        await option.evaluate((element) => element.scrollIntoView({ block: "center" }));
        await expect(option).toBeInViewport({ ratio: 0.98 });
      }
      const next = page.getByTestId("kid-next");
      await next.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await expect(next).toBeInViewport({ ratio: 0.98 });
      const material = await page.getByTestId("kid-material").boundingBox();
      const dock = await page.getByTestId("kid-feedback-dock").boundingBox();
      expect(material!.y + material!.height).toBeLessThanOrEqual(dock!.y + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  });
}

test("lesson_choice pictogram keeps geometry across viewports", async ({ page }) => {
  const fixture: KidUiFixture = completedReadingFixture();
  const task = fixture.tasks[0]!;
  fixture.tasks = [{ ...task, exerciseType: "lesson_choice", prompt: {
    kind: "lesson_choice", instructionPl: "Kto to jest? Wybierz.", visualSubject: "girl", stem: "___ is happy.",
    options: ["She", "He", "They"].map((text, index) => ({ id: optionIds[index]!, text })),
  } }];
  fixture.uiAudio = { ready: true, assets: {} };
  await installKidUiFixture(page, fixture);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-lesson-visual")).toBeVisible();

  for (const viewport of [
    { width: 360, height: 640 },
    { width: 640, height: 360 },
    { width: 768, height: 1024 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    // The previous viewport may have scrolled the material (options were
    // scrolled into view) and scroll anchoring can re-apply that offset
    // after the resize; let it settle, then measure from the top.
    await page.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      document.querySelector<HTMLElement>("[data-testid=kid-material]")!.scrollTop = 0;
    });
    const visual = await page.getByTestId("kid-lesson-visual").boundingBox();
    const material = await page.getByTestId("kid-material").boundingBox();
    const stem = await page.getByTestId("kid-lesson-stem").boundingBox();
    expect(visual, `visual at ${viewport.width}x${viewport.height}`).not.toBeNull();
    expect(material).not.toBeNull();
    expect(visual!.x).toBeGreaterThanOrEqual(material!.x - 1);
    expect(visual!.x + visual!.width).toBeLessThanOrEqual(material!.x + material!.width + 1);
    expect(visual!.y).toBeGreaterThanOrEqual(material!.y - 1);
    expect(visual!.y + visual!.height).toBeLessThanOrEqual(stem!.y + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
    for (const option of await page.getByTestId("kid-option").all()) {
      const box = await option.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(48);
      await option.scrollIntoViewIfNeeded();
      await expect(option).toBeInViewport({ ratio: 0.95 });
    }
  }
});

/**
 * „Posłuchaj i wybierz” (spec 2026-11-01 §8): przycisk odsłuchu w poleceniu zostaje na miejscu po odpowiedzi
 * (odtwarza wtedy nagranie z feedbacku), a zdanie i opcje nie przesuwają się, gdy pojawia się dok wyniku.
 * Najgorszy przypadek treści (zdanie 193 znaki, 4 opcje); telefon i desktop.
 */
for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test(`lesson_listen_choice keeps the play button, sentence and options in place under the dock at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    const listenTaskId = "10000000-0000-4000-8000-000000000041";
    const listenOptionIds = ["42", "43", "44", "45"].map((suffix) => `10000000-0000-4000-8000-0000000000${suffix}`);
    await stubListenAudio(page, "end");
    await installKidUiFixture(page, {
      ...lessonAudioFixture({ childId, deckId, sessionId, deckVersionId: "10000000-0000-4000-8000-000000000005" },
        [listenChoiceTask(sessionId, listenTaskId, listenOptionIds)]),
      disclosure: { taskId: listenTaskId, stepId: "d1", kind: "audio", reveal: null, audioAssetId: "10000000-0000-4000-8000-000000000046" },
      attempts: [{ attemptId, taskId: listenTaskId, state: "completed", modality: "choice", taskState: "answered", stepId: "s1",
        receivedAt: "2026-11-01T10:00:00.000Z", completedAt: "2026-11-01T10:00:01.000Z",
        feedback: { kind: "great", correctAudioAssetId: "10000000-0000-4000-8000-000000000047" } }],
    });
    await openLessonTask(page, "kid-lesson-stem");
    await page.setViewportSize(viewport);
    const options = page.getByTestId("kid-option");
    await expect(options).toHaveCount(4);
    for (const option of await options.all()) await expect(option).toBeEnabled();
    await page.evaluate(async () => { await document.fonts.ready; });
    await nextFrames(page);

    const measure = async () => ({
      play: await boxes(page, "[data-testid='kid-play']"),
      stem: await boxes(page, "[data-testid='kid-lesson-stem']"),
      options: await boxes(page, "[data-testid='kid-option']"),
    });
    const before = await measure();
    await options.first().click();
    await expect(page.getByTestId("kid-feedback-dock")).toBeVisible();
    await expect(page.getByTestId("kid-feedback")).toContainText("Świetnie");
    await expect(options.first()).toHaveClass(/kid-option--correct/);
    await nextFrames(page);
    const after = await measure();

    const label = `${viewport.width}x${viewport.height}`;
    expectRectsUnchanged(before.play, after.play, `play button under the dock at ${label}`, 2);
    expectRectsUnchanged(before.stem, after.stem, `sentence under the dock at ${label}`, 2);
    expectRectsUnchanged(before.options, after.options, `options under the dock at ${label}`, 2);
    await expect(page.getByTestId("kid-play")).toBeEnabled();
    await expect(page.getByTestId("kid-next")).toBeInViewport();
  });
}

test("choice selection and transition feedback appear while the answer request is still pending", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture: KidUiFixture = completedReadingFixture();
  await installKidUiFixture(page, fixture);
  // Opóźnienie rejestrujemy PO fixture'u, żeby przejął routing; `fallback()`
  // oddaje żądanie fixture'owi po wprowadzonym opóźnieniu.
  let releaseAttempt!: () => void;
  const pendingAttempt = new Promise<void>((resolve) => { releaseAttempt = resolve; });
  await page.route("**/api/v1/kid/tasks/*/attempts", async (route) => {
    await pendingAttempt;
    await route.fallback();
  });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();

  const option = page.getByTestId("kid-option").first();
  await option.scrollIntoViewIfNeeded();
  const before = await page.getByTestId("kid-exercise").boundingBox();
  expect(before).not.toBeNull();
  await option.click();

  await expect(option).toHaveClass(/kid-option--pending/);
  await expect(option).toHaveAttribute("aria-pressed", "true");
  await expect(option).not.toHaveClass(/kid-option--correct|kid-option--wrong/);
  await expect(page.getByTestId("kid-transitioning")).toHaveCount(0);
  const during = await page.getByTestId("kid-exercise").boundingBox();
  expect(during).not.toBeNull();
  expect(Math.abs(during!.x - before!.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(during!.y - before!.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(during!.height - before!.height)).toBeLessThanOrEqual(2);

  releaseAttempt();
  await expect(page.getByTestId("kid-next")).toBeVisible();
  await expect(page.getByTestId("kid-next")).toBeInViewport();
  await expect(option).toHaveClass(/kid-option--correct/);
});

for (const kind of ["recall", "speech"] as const) {
test(`${kind} microphone phases keep exercise controls in place`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    let microphoneCalls = 0;
    const track = { kind: "audio", stop: () => undefined, addEventListener: () => undefined };
    const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
    const browserWindow = window as typeof window & { resolveMicrophonePreparation?: () => void };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => {
        microphoneCalls += 1;
        if (microphoneCalls === 1) {
          await new Promise<void>((resolve) => { browserWindow.resolveMicrophonePreparation = resolve; });
        }
        return stream;
      } },
    });
    // WR-02: uprawnienie mikrofonu "granted" — auto-próba na zadaniu speech
    // sama rozpoczyna przygotowanie (pierwsze getUserMedia jest bramkowane)
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: { query: async () => ({ state: "granted" }) },
    });
    // PR #109 P1 #2: auto-próba wymaga sprawnego monitora poziomów — fake
    // AudioContext z analizatorem (cisza), bo realny createMediaStreamSource
    // odrzuciłby strumień-testowy obiekt i przerwał auto-start
    class FakeAudioContext {
      // PR #109 r2: auto-próba akceptuje wyłącznie stan "running"
      readonly state = "running";
      createAnalyser() {
        return {
          fftSize: 256,
          getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0),
          disconnect: () => undefined,
        };
      }
      createMediaStreamSource() { return { connect: () => undefined }; }
      async close(): Promise<void> {}
    }
    Object.defineProperty(window, "AudioContext", { configurable: true, value: FakeAudioContext });
    class FakeMediaRecorder {
      static isTypeSupported(): boolean { return true; }
      state = "inactive";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      start(): void { this.state = "recording"; }
      stop(): void { this.state = "inactive"; this.onstop?.(); }
    }
    (window as unknown as { MediaRecorder: typeof FakeMediaRecorder }).MediaRecorder = FakeMediaRecorder;
  });
  const base = recallFixture();
  const fixture: KidUiFixture = {
    ...base,
    profiles: [{ ...base.profiles[0]!, recordingMode: "toggle" }],
    session: { ...base.session, microphoneEnabled: true },
    tasks: [{
      ...base.tasks[0]!,
      ...(kind === "speech" ? {
        exerciseType: "speech" as const,
        prompt: { kind: "speech" as const, text: "cat", audioAssetId: null, imageAssetId: null, visualType: "none" as const },
      } : {}),
    }],
  };
  await installKidUiFixture(page, fixture);
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-exercise")).toBeVisible();

  const measure = async () => page.evaluate(() => {
    const rect = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing layout element: ${selector}`);
      const bounds = element.getBoundingClientRect();
      return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
    };
    return {
      frame: rect("[data-testid='kid-exercise']"),
      instruction: rect("[data-testid='kid-instruction']"),
      material: rect("[data-testid='kid-material']"),
      record: rect("[data-testid='kid-record']"),
      // „Powiedz na głos” z mikrofonem nie ma akcji w stopce: odsłuch stoi przy słowie.
      primary: document.querySelector("[data-testid='kid-primary-slot']")
        ? rect("[data-testid='kid-primary-slot']")
        : null,
      input: document.querySelector("[data-testid='kid-input']")
        ? rect("[data-testid='kid-input']")
        : null,
    };
  });
  const record = page.getByTestId("kid-record");
  type PhaseMeasure = Awaited<ReturnType<typeof measure>>;
  let before: PhaseMeasure;
  let preparing: PhaseMeasure;
  if (kind === "speech") {
    // Auto-cykl mowy (quick 261021-lsw): przygotowanie mikrofonu startuje samo
    // po wyświetleniu zadania i wisi na pierwszym wywołaniu fake getUserMedia.
    // Stan idle jest ulotny, więc punktem odniesienia pomiarów jest preparing;
    // po zwolnieniu sondy auto-start osiąga recording bez żadnego kliku (drugie
    // wywołanie getUserMedia nie jest bramkowane, bip degraduje się po cichu).
    await expect(record).toHaveAttribute("data-phase", "preparing");
    before = await measure();
    preparing = before;
    await page.evaluate(() => {
      const browserWindow = window as typeof window & { resolveMicrophonePreparation?: () => void };
      browserWindow.resolveMicrophonePreparation?.();
    });
    await expect(record).toHaveAttribute("data-phase", "recording", { timeout: 10_000 });
  } else {
    // recall (WrittenView) pozostaje na ścieżce ręcznej — przygotowanie i start
    // przez kliknięcia, jak dotychczas
    before = await measure();
    await record.click();
    await expect(record).toHaveAttribute("data-phase", "preparing");
    preparing = await measure();
    await page.evaluate(() => {
      const browserWindow = window as typeof window & { resolveMicrophonePreparation?: () => void };
      browserWindow.resolveMicrophonePreparation?.();
    });
    await expect(record).toHaveAttribute("data-ready", "true");
    await record.click();
    await expect(record).toHaveAttribute("data-phase", "recording");
  }
  const recording = await measure();

  for (const phase of [preparing, recording]) {
    expect(phase.primary === null, "footer action").toBe(kind === "speech");
    for (const key of ["frame", "instruction", "material", "primary", "record"] as const) {
      const [now, was] = [phase[key], before[key]];
      if (!now || !was) continue;
      expect(Math.abs(now.x - was.x), `${key} moved horizontally`).toBeLessThanOrEqual(2);
      expect(Math.abs(now.y - was.y), `${key} moved vertically while microphone was ${key === "record" ? "used" : "active"}`).toBeLessThanOrEqual(2);
      expect(Math.abs(now.height - was.height), `${key} changed height`).toBeLessThanOrEqual(2);
    }
    if (before.input !== null && phase.input !== null) {
      expect(Math.abs(phase.input.x - before.input.x), "written input moved horizontally").toBeLessThanOrEqual(2);
      expect(Math.abs(phase.input.y - before.input.y), "written input moved vertically while recording").toBeLessThanOrEqual(2);
      expect(Math.abs(phase.input.height - before.input.height), "written input changed height").toBeLessThanOrEqual(2);
    }
  }
  await page.keyboard.press("Escape");
});
}
