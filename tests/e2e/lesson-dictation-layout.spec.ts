import { expect, test, type Page } from "@playwright/test";
import type { AttemptDto, DictationDto, TaskDto } from "@learning/contracts";
import { installKidUiFixture, type KidUiFixture } from "./helpers/kid-ui-fixture";
import { expectDockSettled, expectFrameFillsViewport, expectSolutionInView } from "./helpers/kid-frame";
import { installFakeMicrophone } from "./helpers/fake-microphone";
import { paintedContrast } from "./helpers/contrast";

/**
 * Dyktowanie odpowiedzi otwartej w interfejsie dziecka (Etap 3 przedmiotów
 * szkolnych, API i mikrofon zaślepione w przeglądarce): mikrofon obok pola
 * wieloliniowego, rozpoznany tekst trafia do
 * pola przed „Sprawdź”, a odpowiedź idzie jako tekst z `inputMethod: "speech"`.
 * Dyktowanie to osobny multipart bez klucza próby. W portrecie, niskim
 * landscape (<480 px), na tablecie i desktopie pole, mikrofon i akcje są
 * osiągalne, bez poziomego przepełnienia, z celami ≥48 px i główną akcją
 * ≥54 px. Symulacja nie zastępuje odbioru na fizycznym urządzeniu.
 */

const childId = "10000000-0000-4000-8000-000000000701";
const deckId = "10000000-0000-4000-8000-000000000702";
const sessionId = "10000000-0000-4000-8000-000000000703";
const versionId = "10000000-0000-4000-8000-000000000704";
const openTaskId = "10000000-0000-4000-8000-000000000711";
const shortenTaskId = "10000000-0000-4000-8000-000000000712";

const QUESTION = "Co to jest poziomica i do czego służy na mapie hipsometrycznej?";
const HEARD = "Poziomica to linia na mapie, która łączy punkty położone na tej samej wysokości nad poziomem morza.";
const EDITED = "Poziomica to linia łącząca punkty o tej samej wysokości nad poziomem morza.";
const ORIGINAL = "Wczoraj na wycieczce pani pokazała nam mapę i powiedziała, że poziomica łączy punkty o tej samej wysokości.";

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
];

const base = (taskId: string) => ({
  taskId, sessionId, ordinal: 0, exerciseType: "lesson_open_answer" as const, direction: null, state: "issued" as const, remainingAssessed: 4,
});

const openTask: TaskDto = {
  ...base(openTaskId),
  prompt: { kind: "lesson_open_answer", instructionPl: "Odpowiedz własnymi słowami.", prompt: QUESTION, promptLocale: "pl-PL", speechInput: { maxSeconds: 45 } },
};

const shortenTask: TaskDto = {
  ...base(shortenTaskId),
  prompt: {
    kind: "lesson_shorten",
    instructionPl: "Skróć odpowiedź. Usuń zaznaczone fragmenty, zostaw to, co najważniejsze.",
    prompt: QUESTION,
    originalAnswer: ORIGINAL,
    answerSegments: [
      { text: "Wczoraj na wycieczce pani pokazała nam mapę i powiedziała, że ", state: "pill" },
      { text: "poziomica łączy punkty o tej samej wysokości.", state: "plain" },
    ],
    speechInput: { maxSeconds: 45 },
  },
};

const attempt = (attemptId: string, taskId: string): AttemptDto => ({
  attemptId, taskId, state: "completed", modality: "text", feedback: { kind: "great" }, taskState: "answered", stepId: "s1",
  receivedAt: "2026-10-29T10:00:01.000Z", completedAt: "2026-10-29T10:00:01.000Z",
});

function fixture(tasks: TaskDto[], attempts: AttemptDto[] = []): KidUiFixture {
  return {
    profiles: [{ childId, displayName: "Ola", avatarKey: "owl", recordingMode: "hold" }],
    decks: [{ deckId, title: "Mapa", itemCount: 6, independentlyRecalledCount: 0, testDate: null,
      recommended: true, mockTestAvailable: false, activeSession: null, kind: "lesson", subjectTitle: "Geografia" }],
    session: { mode: "training", sessionId, childId, deckId, deckVersionId: versionId,
      policyId: "lesson-default", microphoneEnabled: true, state: "active", taskBudget: 4, tasksIssued: 1,
      assessedTasksIssued: 1, startedAt: "2026-10-29T10:00:00.000Z", resumed: false },
    tasks,
    attempts,
  };
}

interface DictationCall { path: string; contentType: string; body: string }

async function microphoneTrackStops(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __microphoneTrackStops?: number }).__microphoneTrackStops ?? 0);
}

async function open(page: Page, kidFixture: KidUiFixture, results: DictationDto[]): Promise<DictationCall[]> {
  // `prompt`: pierwsze dotknięcie włącza mikrofon; przy nadanej zgodzie od razu by nagrywało.
  await installFakeMicrophone(page, { permission: "prompt" });
  await installKidUiFixture(page, kidFixture);
  const calls: DictationCall[] = [];
  // po fixture, więc ma pierwszeństwo przed jego trasą „brak dopasowania”
  await page.route("**/api/v1/kid/tasks/*/dictation", async (route) => {
    const request = route.request();
    calls.push({
      path: new URL(request.url()).pathname,
      contentType: request.headers()["content-type"] ?? "",
      body: request.postDataBuffer()?.toString("latin1") ?? "",
    });
    const result = results.shift() ?? { status: "unavailable" };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "cache-control": "no-store" }, body: JSON.stringify(result) });
  });
  await page.setViewportSize(VIEWPORTS[0]!);
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-lesson-input")).toBeVisible();
  return calls;
}

/** Dotknij — mów — dotknij: pierwsze dotknięcie włącza mikrofon, kolejne startuje i kończy nagranie. */
async function dictate(page: Page): Promise<void> {
  const record = page.getByTestId("kid-record");
  if ((await record.getAttribute("data-ready")) !== "true") {
    await record.click();
    await expect(record).toHaveAttribute("data-ready", "true");
  }
  await record.click();
  await expect(record).toHaveAttribute("data-phase", "recording");
  await page.waitForTimeout(700);
  await record.click();
  await expect(record).toHaveAttribute("data-phase", "idle");
}

interface Target { testId: string; minHeight?: number }

async function expectReachable(page: Page, viewport: { width: number; height: number }, targets: readonly Target[]): Promise<void> {
  const label = `${viewport.width}x${viewport.height}`;
  await expectFrameFillsViewport(page, viewport);
  const frame = (await page.getByTestId("kid-session-frame").boundingBox())!;
  const material = (await page.getByTestId("kid-material").boundingBox())!;
  expect(material.x, `material left at ${label}`).toBeGreaterThanOrEqual(frame.x - 1);
  expect(material.x + material.width, `material right at ${label}`).toBeLessThanOrEqual(frame.x + frame.width + 1);
  for (const target of targets) {
    const element = page.getByTestId(target.testId);
    // dokładnie do krawędzi: `scrollIntoViewIfNeeded` pomija element wystający o ułamek piksela
    await element.evaluate((node) => node.scrollIntoView({ block: "nearest" }));
    const bounds = (await element.boundingBox())!;
    const name = `${target.testId} at ${label}`;
    expect(bounds.x, name).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width, name).toBeLessThanOrEqual(viewport.width + 1);
    expect(bounds.y, name).toBeGreaterThanOrEqual(-1);
    expect(bounds.y + bounds.height, name).toBeLessThanOrEqual(viewport.height + 1);
    // w kontenerze materiału, nie tylko w viewporcie
    expect(bounds.x, `${name} inside material`).toBeGreaterThanOrEqual(material.x - 1);
    expect(bounds.x + bounds.width, `${name} inside material`).toBeLessThanOrEqual(material.x + material.width + 1);
    if (target.minHeight !== undefined) {
      expect(bounds.height, name).toBeGreaterThanOrEqual(target.minHeight);
      expect(bounds.width, name).toBeGreaterThanOrEqual(48);
    }
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), `page overflow at ${label}`).toBe(false);
  expect(await page.getByTestId("kid-material").evaluate((element) => element.scrollWidth > element.clientWidth + 1), `material overflow at ${label}`).toBe(false);
}

const FIELD_TARGETS: Target[] = [
  { testId: "kid-lesson-source" },
  { testId: "kid-lesson-input", minHeight: 48 },
  { testId: "kid-record", minHeight: 54 },
  { testId: "kid-lesson-check", minHeight: 54 },
];

test("open answer: microphone, multi-line field and check fit every form factor", async ({ page }, testInfo) => {
  await open(page, fixture([openTask]), []);
  await expect(page.getByTestId("kid-lesson-source")).toHaveText(QUESTION);
  expect(await page.getByTestId("kid-lesson-input").evaluate((element) => element.tagName)).toBe("TEXTAREA");
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expectReachable(page, viewport, [...FIELD_TARGETS, { testId: "kid-not-remember", minHeight: 48 }]);
    await page.screenshot({ path: testInfo.outputPath(`dictation-open-${viewport.width}x${viewport.height}.png`) });
  }
});

test("open answer: heard text lands in the field, can be corrected and is sent as speech", async ({ page }, testInfo) => {
  const posted: Record<string, unknown>[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && /\/tasks\/[^/]+\/attempts$/.test(path)) posted.push(request.postDataJSON() as Record<string, unknown>);
  });
  const calls = await open(page, fixture([openTask], [attempt("10000000-0000-4000-8000-000000000721", openTaskId)]), [{ status: "heard", text: HEARD }]);

  await dictate(page);
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue(HEARD);
  await expect(page.getByTestId("kid-record-status")).toHaveText("Sprawdź, czy wszystko się zgadza. Możesz poprawić.");
  expect(calls).toHaveLength(1);
  expect(calls[0]!.path).toBe(`/api/v1/kid/tasks/${openTaskId}/dictation`);
  expect(calls[0]!.contentType).toContain("multipart/form-data");
  expect(calls[0]!.body).toContain('name="audio"');
  expect(calls[0]!.body).not.toContain("clientAttemptId");
  expect(calls[0]!.body).toContain("audio/wav");
  // mikrofon zwolniony po nagraniu (przygotowanie + nagranie zatrzymują swoje ścieżki)
  expect(await microphoneTrackStops(page)).toBeGreaterThanOrEqual(1);
  // nagranie nie tworzy próby
  expect(posted).toEqual([]);

  // długi rozpoznany tekst: pole rośnie albo przewija się, akcje dalej osiągalne
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expectReachable(page, viewport, [...FIELD_TARGETS, { testId: "kid-record-status" }]);
    await page.screenshot({ path: testInfo.outputPath(`dictation-heard-${viewport.width}x${viewport.height}.png`) });
  }

  await page.setViewportSize({ width: 844, height: 390 });
  await page.getByTestId("kid-lesson-input").fill(EDITED);
  await expectReachable(page, { width: 844, height: 390 }, [{ testId: "kid-lesson-check", minHeight: 54 }]);
  await page.getByTestId("kid-lesson-check").click();
  await expect(page.locator("#kid-feedback-title")).toHaveText("Świetnie!");
  expect(posted).toEqual([expect.objectContaining({ modality: "text", text: EDITED, inputMethod: "speech" })]);
});

test("open answer: one correction keeps the text and the hint and fits every form factor", async ({ page }, testInfo) => {
  const hint = "Część już masz. Brakuje jeszcze czegoś ważnego.";
  const first: AttemptDto = { ...attempt("10000000-0000-4000-8000-000000000724", openTaskId), taskState: "issued", feedback: { kind: "lesson_hint", hintPl: hint } };
  await open(page, fixture([openTask], [first, attempt("10000000-0000-4000-8000-000000000725", openTaskId)]), [{ status: "heard", text: EDITED }]);
  await page.getByTestId("kid-lesson-input").fill(HEARD);
  await page.getByTestId("kid-lesson-check").click();
  await expect(page.getByTestId("kid-next")).toHaveText("Popraw odpowiedź");
  await expect(page.getByTestId("kid-technical-next")).toHaveText("Pokaż odpowiedź");
  await expectDockSettled(page);
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expectReachable(page, viewport, [{ testId: "kid-next", minHeight: 54 }, { testId: "kid-technical-next", minHeight: 48 }]);
    await page.screenshot({ path: testInfo.outputPath(`correction-dock-${viewport.width}x${viewport.height}.png`) });
  }
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue(HEARD);
  await expect(page.getByTestId("kid-correction-hint")).toHaveText(`Wskazówka: ${hint}`);
  await expect(page.getByTestId("kid-lesson-check")).toBeDisabled();
  await expect(page.getByTestId("kid-not-remember")).toHaveText("Pokaż odpowiedź");
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expectReachable(page, viewport, [{ testId: "kid-correction-hint" }, ...FIELD_TARGETS, { testId: "kid-not-remember", minHeight: 48 }]);
    await page.screenshot({ path: testInfo.outputPath(`correction-${viewport.width}x${viewport.height}.png`) });
  }
  await dictate(page);
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue(EDITED);
  await expect(page.getByTestId("kid-record")).toHaveText("Powiedz od nowa");
  await page.getByTestId("kid-lesson-check").click();
  await expect(page.locator("#kid-feedback-title")).toHaveText("Świetnie!");
  await expect(page.getByTestId("kid-next")).toHaveText("Dalej");
  await expectDockSettled(page);
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.screenshot({ path: testInfo.outputPath(`corrected-${viewport.width}x${viewport.height}.png`) });
  }
});

test("open answer: the correction survives a lost connection and „Pokaż odpowiedź” shows the solution before the next task", async ({ page }, testInfo) => {
  const first: AttemptDto = { ...attempt("10000000-0000-4000-8000-000000000726", openTaskId), taskState: "issued", feedback: { kind: "lesson_hint", hintPl: "Dodaj brakującą część." } };
  const shown: AttemptDto = { ...attempt("10000000-0000-4000-8000-000000000727", openTaskId), modality: "dont_remember", feedback: { kind: "incorrect", correctText: EDITED } };
  const nextTask: TaskDto = { ...openTask, taskId: "10000000-0000-4000-8000-000000000728" };
  await open(page, fixture([openTask, nextTask], [first, shown]), []);
  await page.getByTestId("kid-lesson-input").fill(HEARD);
  await page.getByTestId("kid-lesson-check").click();
  await expect(page.getByTestId("kid-next")).toHaveText("Popraw odpowiedź");
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(page.getByTestId("kid-lesson-input")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue(HEARD);
  await page.getByTestId("kid-technical-next").click();
  await expect(page.getByTestId("kid-feedback-correct-answer")).toHaveText(EDITED);
  await expect(page.getByTestId("kid-feedback-dock")).toHaveAttribute("data-tone", "neutral");
  await expectDockSettled(page);
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expectReachable(page, viewport, [{ testId: "kid-feedback-correct-answer" }, { testId: "kid-next", minHeight: 54 }]);
    await page.screenshot({ path: testInfo.outputPath(`correction-shown-${viewport.width}x${viewport.height}.png`) });
  }
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue("");
  await expect(page.locator("#kid-feedback-title")).toHaveCount(0);
});

test("open answer: the result panel does not cut the question while empty microphone space is left above it", async ({ page }, testInfo) => {
  const first: AttemptDto = { ...attempt("10000000-0000-4000-8000-000000000735", openTaskId), taskState: "issued", feedback: { kind: "lesson_hint", hintPl: "Część już masz. Brakuje jeszcze czegoś ważnego." } };
  const shown: AttemptDto = { ...attempt("10000000-0000-4000-8000-000000000736", openTaskId), modality: "dont_remember", feedback: { kind: "incorrect", correctText: EDITED } };
  await open(page, fixture([openTask], [first, shown]), [{ status: "heard", text: HEARD }]);
  await dictate(page);
  await page.getByTestId("kid-lesson-check").click();
  for (const state of ["error", "shown"] as const) {
    if (state === "shown") await page.getByTestId("kid-technical-next").click();
    await expect(page.getByTestId(state === "error" ? "kid-technical-next" : "kid-feedback-correct-answer")).toBeVisible();
    await expect(page.getByTestId("kid-record-status")).toHaveCount(0);
    await expectDockSettled(page);
    const [question, material] = await page.getByTestId("kid-lesson-source").evaluate((source) =>
      [source, source.closest("[data-testid='kid-material']")!].map((element) => element.getBoundingClientRect().top));
    expect(question!, state).toBeGreaterThanOrEqual(material!);
    await page.screenshot({ path: testInfo.outputPath(`question-${state}-390x844.png`) });
  }
});

test("open answer: a correction that could not be assessed still offers the solution instead of „Dalej”", async ({ page }) => {
  const first: AttemptDto = { ...attempt("10000000-0000-4000-8000-000000000732", openTaskId), taskState: "issued", feedback: { kind: "lesson_hint", hintPl: "Dodaj brakującą część." } };
  const failed: AttemptDto = { ...attempt("10000000-0000-4000-8000-000000000733", openTaskId), taskState: "issued", feedback: { kind: "not_assessed" } };
  const shown: AttemptDto = { ...attempt("10000000-0000-4000-8000-000000000734", openTaskId), modality: "dont_remember", feedback: { kind: "incorrect", correctText: EDITED } };
  await open(page, fixture([openTask], [first, failed, shown]), []);
  await page.getByTestId("kid-lesson-input").fill("Poziomica to linia.");
  await page.getByTestId("kid-lesson-check").click();
  await page.getByTestId("kid-next").click();
  await page.getByTestId("kid-lesson-input").fill(HEARD);
  await page.getByTestId("kid-lesson-check").click();
  await expect(page.locator("#kid-feedback-title")).toHaveText("Nie udało się ocenić. Spróbuj jeszcze raz.");
  await expect(page.getByTestId("kid-next")).toHaveText("Spróbuj jeszcze raz");
  await expect(page.getByTestId("kid-technical-next")).toHaveText("Pokaż odpowiedź");
  const [sent] = await Promise.all([
    page.waitForRequest((request) => /\/attempts$/.test(new URL(request.url()).pathname) && request.method() === "POST"),
    page.getByTestId("kid-technical-next").click(),
  ]);
  expect(sent.postDataJSON()).toMatchObject({ modality: "dont_remember" });
  await expect(page.getByTestId("kid-feedback-correct-answer")).toHaveText(EDITED);
});

test("open answer: after a reload the correction is back with its hint and the child's text", async ({ page }, testInfo) => {
  const hint = "Część już masz. Brakuje jeszcze czegoś ważnego.";
  const resumed: TaskDto = { ...openTask, correction: { hintPl: hint, answer: HEARD, text: HEARD } };
  const failed: AttemptDto = { ...attempt("10000000-0000-4000-8000-000000000737", openTaskId), taskState: "issued", feedback: { kind: "not_assessed" } };
  const shown: AttemptDto = { ...attempt("10000000-0000-4000-8000-000000000738", openTaskId), modality: "dont_remember", feedback: { kind: "incorrect", correctText: EDITED } };
  await open(page, fixture([resumed], [failed, shown]), []);
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue(HEARD);
  await expect(page.getByTestId("kid-correction-hint")).toHaveText(`Wskazówka: ${hint}`);
  await expect(page.getByTestId("kid-lesson-check")).toBeDisabled();
  await expect(page.getByTestId("kid-not-remember")).toHaveText("Pokaż odpowiedź");
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expectReachable(page, viewport, [{ testId: "kid-correction-hint" }, ...FIELD_TARGETS, { testId: "kid-not-remember", minHeight: 48 }]);
    await page.screenshot({ path: testInfo.outputPath(`correction-resumed-${viewport.width}x${viewport.height}.png`) });
  }
  await page.getByTestId("kid-lesson-input").fill(ORIGINAL);
  await page.getByTestId("kid-lesson-check").click();
  // Błąd jest już policzony: nieoceniona poprawka nie zamyka zadania bez rozwiązania.
  await expect(page.getByTestId("kid-technical-next")).toHaveText("Pokaż odpowiedź");
  await page.getByTestId("kid-technical-next").click();
  await expect(page.getByTestId("kid-feedback-correct-answer")).toHaveText(EDITED);
});

test("open answer: a reload while the answer is being checked keeps the text and its one correction", async ({ page }) => {
  const hint = "Część już masz. Brakuje jeszcze czegoś ważnego.";
  const pendingAttemptId = "10000000-0000-4000-8000-000000000739";
  const result: AttemptDto = { ...attempt(pendingAttemptId, openTaskId), taskState: "issued", feedback: { kind: "lesson_hint", hintPl: hint } };
  const processing: AttemptDto = { ...result, state: "processing", feedback: null };
  await open(page, fixture([{ ...openTask, pendingAttemptId, pendingAnswer: { text: HEARD } }], [processing, processing, processing, result]), []);
  const field = page.getByTestId("kid-lesson-input");
  await expect(field).toHaveValue(HEARD);
  await expect(field).toBeDisabled();
  await page.getByTestId("kid-next").click();
  await expect(field).toHaveValue(HEARD);
  await expect(page.getByTestId("kid-correction-hint")).toHaveText(`Wskazówka: ${hint}`);
  // Ten sam tekst nie zużyje jedynej poprawki.
  await expect(page.getByTestId("kid-lesson-check")).toBeDisabled();
  await field.fill(EDITED);
  await expect(page.getByTestId("kid-lesson-check")).toBeEnabled();
});

test("open answer: a corrected dictation survives a lost connection and is still sent as speech", async ({ page }) => {
  const calls = await open(page, fixture([openTask, openTask], [attempt("10000000-0000-4000-8000-000000000729", openTaskId)]), [{ status: "heard", text: HEARD }]);
  await dictate(page);
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue(HEARD);
  await page.getByTestId("kid-lesson-input").fill(EDITED);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(page.getByTestId("kid-lesson-input")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue(EDITED);
  await expect(page.getByTestId("kid-lesson-input")).toBeFocused();
  const [sent] = await Promise.all([
    page.waitForRequest((request) => /\/attempts$/.test(new URL(request.url()).pathname)),
    page.getByTestId("kid-lesson-check").click(),
  ]);
  expect(sent.postDataJSON()).toMatchObject({ modality: "text", text: EDITED, inputMethod: "speech" });
  expect(calls).toHaveLength(1);
});

test("open answer: failed dictations leave the field untouched and point to typing", async ({ page }) => {
  await open(page, fixture([openTask]), [{ status: "uncertain" }, { status: "no_speech" }]);
  await page.getByTestId("kid-lesson-input").fill("Moja odpowiedź");
  await dictate(page);
  await expect(page.getByTestId("kid-record-status")).toHaveText("Nie słychać wyraźnie. Powiedz jeszcze raz.");
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue("Moja odpowiedź");
  await dictate(page);
  await expect(page.getByTestId("kid-record-status")).toHaveText("Nie słychać wyraźnie. Powiedz jeszcze raz. Napisz odpowiedź w polu.");
  await expect(page.getByTestId("kid-lesson-input")).toBeFocused();
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue("Moja odpowiedź");
});

test("open answer: dictation texts name the answer, an interrupted recording says so, the waiting text has no „nagranie”", async ({ page }, testInfo) => {
  const done = attempt("10000000-0000-4000-8000-000000000723", openTaskId);
  const processing: AttemptDto = { ...done, state: "processing", feedback: null, taskState: "issued", stepId: null, completedAt: null };
  const calls = await open(page, fixture([openTask], [processing, processing, done]), []);
  const record = page.getByTestId("kid-record");
  const status = page.getByTestId("kid-record-status");
  if ((await record.getAttribute("data-ready")) !== "true") {
    await expect(record).toHaveText("Włącz mikrofon");
    await record.click();
    await expect(record).toHaveAttribute("data-ready", "true");
  }
  await expect(record).toHaveText("Powiedz odpowiedź");
  await expect(status).toHaveText("Mikrofon działa. Dotknij i powiedz.");
  const ready = await paintedContrast(record);
  expect(ready.border, JSON.stringify(ready)).toBeGreaterThanOrEqual(3);
  expect(ready.text, JSON.stringify(ready)).toBeGreaterThanOrEqual(4.5);
  await page.screenshot({ path: testInfo.outputPath("dictation-ready.png") });
  await record.click();
  await expect(record).toHaveAttribute("data-phase", "recording");
  // w trakcie nagrania widać, jak skończyć; najdłuższa etykieta mieści się w przycisku
  await expect(record).toHaveText("Dotknij, gdy skończysz");
  await page.screenshot({ path: testInfo.outputPath("dictation-recording.png") });
  await expect(page.getByTestId("kid-record-controls")).not.toContainText(/nagraj|przytrzymaj|słowo/i);
  for (const viewport of [VIEWPORTS[0]!, VIEWPORTS[2]!]) {
    await page.setViewportSize(viewport);
    await record.scrollIntoViewIfNeeded();
    const bounds = (await record.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(bounds.height).toBeGreaterThanOrEqual(48);
    // Etykieta w jednym wierszu i w całości wewnątrz przycisku (pierścień dźwięku celowo wystaje poza obrys).
    const label = await record.evaluate((element) => {
      const span = element.querySelector("span")!.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      return { inside: span.left >= box.left && span.right <= box.right && span.top >= box.top && span.bottom <= box.bottom, height: span.height };
    });
    expect(label.inside).toBe(true);
    expect(label.height).toBeLessThan(32);
  }
  await expect(record).toHaveAttribute("data-phase", "recording");

  // utrata fokusu okna: komunikat, mikrofon zwolniony, nic nie poszło do rozpoznawania (AC-29)
  const stopsBefore = await microphoneTrackStops(page);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(record).toHaveAttribute("data-phase", "idle");
  await expect(status).toHaveText("Nagranie przerwane. Powiedz jeszcze raz.");
  expect(await microphoneTrackStops(page)).toBeGreaterThan(stopsBefore);
  expect(calls).toHaveLength(0);

  // odpowiedź otwarta: oceniany jest tekst, więc komunikat oczekiwania nie mówi o nagraniu (AC-30)
  await page.getByTestId("kid-lesson-input").fill("Poziomica to linia na mapie.");
  await page.getByTestId("kid-lesson-check").click();
  await expect(page.getByTestId("kid-processing")).toHaveText("Sprawdzam odpowiedź…");
  expect(calls).toHaveLength(0);
});

test("shorten: dictation replaces the field while the marked original stays visible", async ({ page }, testInfo) => {
  await open(page, fixture([shortenTask]), [{ status: "heard", text: EDITED }]);
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue(ORIGINAL);
  await dictate(page);
  await expect(page.getByTestId("kid-lesson-input")).toHaveValue(EDITED);
  await expect(page.getByTestId("kid-lesson-shorten-original")).toBeVisible();
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await expectReachable(page, viewport, [
      { testId: "kid-lesson-shorten-original" },
      { testId: "kid-lesson-input", minHeight: 48 },
      { testId: "kid-record", minHeight: 48 },
      { testId: "kid-lesson-check", minHeight: 54 },
      { testId: "kid-skip", minHeight: 48 },
    ]);
    await page.screenshot({ path: testInfo.outputPath(`dictation-shorten-${viewport.width}x${viewport.height}.png`) });
  }
});

// Wzorzec szkolny ma do 300 znaków: jego początek stoi w panelu od razu, bez przewijania karty.
const LONG_SOLUTION = "Poziomica to linia na mapie, która łączy punkty położone na tej samej wysokości nad poziomem morza. Dzięki poziomicom można odczytać wysokość miejsca, rozpoznać wzniesienia i doliny oraz ocenić, czy zbocze jest strome, czy łagodne: im gęściej leżą poziomice, tym bardziej stromy jest stok w terenie.";
const CLOSED_FEEDBACK: AttemptDto["feedback"] = {
  kind: "lesson_hint", hintPl: "Porównaj swoją odpowiedź z poprawną.", correctText: LONG_SOLUTION,
};
for (const viewport of [VIEWPORTS[0]!, VIEWPORTS[1]!]) {
  test(`open answer: a closed task starts the solution inside the visible card at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    const first: AttemptDto = { ...attempt("10000000-0000-4000-8000-000000000730", openTaskId), taskState: "issued", feedback: { kind: "lesson_hint", hintPl: "Dodaj brakującą część." } };
    const closed: AttemptDto = { ...attempt("10000000-0000-4000-8000-000000000731", openTaskId), feedback: CLOSED_FEEDBACK };
    await open(page, fixture([openTask], [first, closed]), []);
    await page.setViewportSize(viewport);
    await page.getByTestId("kid-lesson-input").fill("Poziomica to linia.");
    await page.getByTestId("kid-lesson-check").click();
    await page.getByTestId("kid-next").click();
    await page.getByTestId("kid-lesson-input").fill(HEARD);
    await page.getByTestId("kid-lesson-check").click();
    await expect(page.getByTestId("kid-lesson-correct")).toContainText(LONG_SOLUTION);
    await expect(page.getByTestId("kid-lesson-answer-segments")).toHaveCount(0);
    await expectSolutionInView(page);
    await page.screenshot({ path: testInfo.outputPath(`closed-solution-${viewport.width}x${viewport.height}.png`) });
  });
}
