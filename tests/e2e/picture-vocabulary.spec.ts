import { expect, test, type Page } from "@playwright/test";
import { installFakeMicrophone } from "./helpers/fake-microphone";
import { assertKidLayout, installKidUiFixture } from "./helpers/kid-ui-fixture";
import { markCoversWord, pictureVocabularyFixture } from "./helpers/picture-fixtures";

for (const viewport of [{ width: 360, height: 800 }, { width: 390, height: 844 }, { width: 768, height: 1024 }]) {
test(`dziecko nieczytające uczy się bez pola tekstowego (${viewport.width}x${viewport.height})`, async ({ page }, testInfo) => {
  await page.setViewportSize(viewport);
  await installKidUiFixture(page, pictureVocabularyFixture());
  await page.goto("/");
  await expect(page.getByText("Uczę się bez czytania")).toBeVisible();
  await page.getByTestId("kid-profile").click();
  await expect(page.getByTestId("kid-deck-card").locator(".kid-visual")).toHaveCount(2);
  await expect(page.getByTestId("kid-deck-card").nth(0).locator(".kid-visual")).toHaveAttribute("aria-label", "Kolor");
  await expect(page.getByTestId("kid-deck-card").nth(1).locator(".kid-visual")).toHaveAttribute("aria-label", "4 elementy");
  await page.getByTestId("kid-deck").first().click();
  await assertKidLayout(page);
  await page.screenshot({ path: testInfo.outputPath("picture-task.png") });
  await expect(page.getByTestId("kid-illustration").or(page.locator(".kid-visual"))).toBeVisible();
  await expect(page.getByTestId("kid-done").locator("svg")).toHaveCount(1);
  await expect(page.getByTestId("kid-input")).toHaveCount(0);
  await page.getByTestId("kid-done").click();

  const options = page.getByTestId("kid-option");
  await expect(options).toHaveCount(2);
  await expect(options.first()).toContainText("czerwony");
  await expect(options.first()).not.toContainText("red");
  await options.first().click();
  await assertKidLayout(page);
  await page.screenshot({ path: testInfo.outputPath("picture-feedback.png") });
  await page.getByTestId("kid-next").click();
  await expect(page.getByTestId("kid-summary")).toBeVisible();
  await expect(page.getByTestId("kid-choose-deck")).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("picture-summary.png") });
});
}

test("karta wznowienia używa trybu aktywnej sesji i nie pokazuje nowych startów", async ({ page }) => {
  const fixture = pictureVocabularyFixture();
  fixture.decks = [
    { ...fixture.decks[0]!, resumeOnly: true, activeSession: { sessionId: fixture.session.sessionId, mode: "training" } },
  ];
  fixture.session.resumed = true;
  const startRequest = page.waitForRequest((request) => request.url().endsWith("/api/v1/kid/sessions") && request.method() === "POST");
  await installKidUiFixture(page, fixture);
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await expect(page.getByTestId("kid-deck")).toHaveCount(0);
  await expect(page.getByTestId("kid-mock-start")).toHaveCount(0);
  await expect(page.getByTestId("kid-end-active-session")).toBeVisible();
  await page.getByTestId("kid-resume-session").click();
  const request = await startRequest;
  expect(request.postDataJSON()).toMatchObject({ mode: "training", supportsPictureVocabulary: true });
  await expect(page.getByTestId("kid-exercise")).toHaveAttribute("data-prompt-kind", "picture_exposure");
});

test("mówione instrukcje prowadzą od profilu przez ćwiczenia i feedback do podsumowania", async ({ page }) => {
  const fixture = pictureVocabularyFixture();
  const attempts = fixture.attempts;
  if (!attempts?.[0]) throw new Error("picture attempt fixture missing");
  const listening = fixture.tasks[1];
  if (!listening || listening.prompt.kind !== "picture_listening") throw new Error("picture listening fixture missing");
  const recall = {
    ...listening,
    taskId: "10000000-0000-4000-8000-000000000015",
    ordinal: 2,
    exerciseType: "recall" as const,
    prompt: { kind: "picture_recall" as const, visual: { kind: "color" as const, color: "#ff0000" } },
    remainingAssessed: 1,
  };
  const skipAttempt = {
    ...attempts[0],
    attemptId: "10000000-0000-4000-8000-000000000018",
    taskId: recall.taskId,
    modality: "skip" as const,
    feedback: { kind: "not_assessed" as const },
    stepId: "step-2",
  };
  fixture.tasks = [fixture.tasks[0]!, listening, recall, null];
  fixture.attempts = [attempts[0], skipAttempt];
  fixture.session.microphoneEnabled = false;
  const keys = ["profile_select", "deck_select", "exposure", "listening", "speech", "recall", "correct", "partial", "incorrect", "unevaluated", "skip", "dont_remember", "end", "retry", "mic_unavailable", "audio_unavailable", "summary"] as const;
  const audioIds = Object.fromEntries(keys.map((key, index) => [key, `20000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`]));
  fixture.uiAudio = { ready: true, assets: audioIds };
  const requested = recordMedia(page);
  // Przebieg w odtwarzaczu: kolejność pobrań nie mówi, czy słowo nie weszło na polecenie.
  await page.addInitScript(() => {
    const log: string[] = [];
    (window as unknown as { __played: string[] }).__played = log;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      log.push("start");
      this.addEventListener("ended", () => log.push("end"), { once: true });
      return play.call(this);
    };
  });
  await installKidUiFixture(page, fixture);
  await page.goto("/");
  // „Spróbuj jeszcze raz” pobiera się w tle na wypadek braku sieci: raz i bez odtwarzania.
  const retryFetches = () => requested.filter((id) => id === audioIds.retry);
  const heard = async (...ids: string[]) => { await expect.poll(() => requested.filter((id) => id !== audioIds.retry)).toEqual(ids); };

  // Wybór profilu mówi tylko na prośbę: dziecko może nie być tym, które nie czyta.
  await expect(page.getByTestId("kid-profile")).toBeVisible();
  await heard();
  await page.getByTestId("kid-profile-guidance").click();
  const spoken = [audioIds.profile_select!];
  await heard(...spoken);

  await page.getByTestId("kid-profile").click();
  spoken.push(audioIds.deck_select!);
  await heard(...spoken);
  await page.getByTestId("kid-deck").first().click();
  spoken.push(audioIds.exposure!);
  await heard(...spoken);
  await page.getByTestId("kid-done").click();
  // Najpierw polecenie, potem słowo; dopiero po słowie da się wybrać.
  spoken.push(audioIds.listening!, word);
  await heard(...spoken);
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __played: string[] }).__played)).slice(-4))
    .toEqual(["start", "end", "start", "end"]);
  await expect(page.getByTestId("kid-instruction").getByTestId("kid-guidance-play")).toHaveCount(1);
  await page.getByTestId("kid-option").first().click();
  spoken.push(audioIds.correct!);
  await heard(...spoken);
  // Przycisk w panelu wyniku powtarza ten sam komunikat.
  await expect(page.getByTestId("kid-instruction").getByTestId("kid-guidance-play")).toHaveCount(0);
  await page.getByTestId("kid-feedback-dock").getByTestId("kid-guidance-play").click();
  spoken.push(audioIds.correct!);
  await heard(...spoken);
  await page.getByTestId("kid-next").click();
  spoken.push(audioIds.recall!);
  await heard(...spoken);
  // „Dalej” bez mikrofonu nie ma wyniku do pokazania ani powiedzenia.
  await page.getByTestId("kid-technical-next").click();
  await expect(page.getByTestId("kid-summary")).toBeVisible();
  spoken.push(audioIds.summary!);
  await heard(...spoken);
  expect(retryFetches()).toHaveLength(1);
});

const word = "10000000-0000-4000-8000-000000000012";
const recognitionTaskId = "10000000-0000-4000-8000-000000000019";
const extra = { recognition: "20000000-0000-4000-8000-000000000201", end_question: "20000000-0000-4000-8000-000000000202", ask_parent_deck: "20000000-0000-4000-8000-000000000203" };

/** Kolejność pobranych nagrań. Zadanie bez obrazków, więc każde `/media/` to głos. */
function recordMedia(page: Page): string[] {
  const requested: string[] = [];
  page.on("request", (request) => {
    const match = request.url().match(/\/api\/v1\/media\/([^/?]+)/);
    if (match) requested.push(match[1]!);
  });
  return requested;
}

/** Akcja ma ikonę, pełny cel dotykowy i da się do niej dojść na ekranie. */
async function expectIconAction(page: Page, testId: string, name: string): Promise<void> {
  const action = page.getByTestId(testId);
  await action.scrollIntoViewIfNeeded();
  await expect(action).toBeInViewport({ ratio: 0.99 });
  await expect(action.locator("svg").first()).toHaveAttribute("data-icon", name);
  const box = (await action.boundingBox())!;
  expect(box.height, testId).toBeGreaterThanOrEqual(48);
  expect(box.width, testId).toBeGreaterThanOrEqual(48);
}

const recognitionTask = {
  taskId: recognitionTaskId, exerciseType: "picture_recognition" as const,
  prompt: { kind: "picture_recognition" as const, visual: { kind: "number" as const, count: 4 }, source: "cztery", options: ["five", "seventeen", "three", "twelve"].map((text, i) => ({ id: `10000000-0000-4000-8000-${String(8 + i).padStart(12, "0")}`, text })) },
};

// Najniższe telefony w poziomie: odstęp od dołu okna, bo „Nie pamiętam” ucięte na krawędzi wygląda jak koniec ekranu.
for (const { width, height, margin } of [{ width: 640, height: 360, margin: 0 }, { width: 667, height: 375, margin: 8 }]) {
  test(`obrazek, słowa i „Nie pamiętam” mieszczą się bez przewijania (${width}x${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const fixture = pictureVocabularyFixture();
    fixture.tasks = [{ ...fixture.tasks[0]!, ...recognitionTask }, null];
    fixture.uiAudio = { ready: true, assets: { exposure: "20000000-0000-4000-8000-000000000101" }, extraAssets: extra };
    await installKidUiFixture(page, fixture);
    await page.goto("/");
    await page.getByTestId("kid-profile").click();
    await page.getByTestId("kid-deck").first().click();
    await expect(page.getByTestId("kid-option")).toHaveCount(4);
    await expect(page.getByTestId("kid-guidance-play")).toBeVisible();
    await expect.poll(async () => { const box = (await page.getByTestId("kid-not-remember").boundingBox())!; return box.y + box.height; }).toBeLessThanOrEqual(height - margin);
    for (const target of [page.getByTestId("kid-instruction"), page.locator(".kid-recognition-prompt"), ...await page.getByTestId("kid-option").all(), page.getByTestId("kid-not-remember")]) {
      const box = (await target.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
    }
    for (const target of [page.getByTestId("kid-not-remember"), page.getByTestId("kid-guidance-play"), ...await page.getByTestId("kid-option").all()]) {
      expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }
    await assertKidLayout(page);
  });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
  test(`w nazywaniu obrazka „?” czyta polecenie, a „Nie pamiętam” ma inny znak (${viewport.width}x${viewport.height})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const fixture = pictureVocabularyFixture();
    fixture.tasks = [{ ...fixture.tasks[0]!, exerciseType: "recall", prompt: { kind: "picture_recall", visual: { kind: "number", count: 4 } } }, null];
    fixture.uiAudio = { ready: true, assets: { recall: "20000000-0000-4000-8000-000000000101" } };
    const requested = recordMedia(page);
    await installKidUiFixture(page, fixture);
    await page.goto("/");
    await page.getByTestId("kid-profile").click();
    await page.getByTestId("kid-deck").first().click();
    await expectIconAction(page, "kid-not-remember", "forgot");
    await expectIconAction(page, "kid-guidance-play", "question");
    await expect(page.locator("[data-icon='question']")).toHaveCount(1);
    // Obrysowany „?” powtarza polecenie, wypełniony głośnik gra słowo, czyli odpowiedź.
    await expect(page.getByTestId("kid-guidance-play")).toHaveAttribute("data-variant", "outlined");
    await expect(page.getByTestId("kid-material").locator(".kid-listen")).toHaveAttribute("data-variant", "tonal");
    // Nadal powtarza polecenie, a nie słowo, które jest odpowiedzią.
    await expect(page.getByTestId("kid-guidance-play")).toHaveAccessibleName("Posłuchaj polecenia");
    const before = requested.length;
    await page.getByTestId("kid-guidance-play").click();
    await expect.poll(() => requested.slice(before)).toEqual(["20000000-0000-4000-8000-000000000101"]);
    await assertKidLayout(page);
  });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
  const at = `(${viewport.width}x${viewport.height})`;

  test(`„Nie pamiętam” przy obrazku i słowach pokazuje i odtwarza poprawne słowo bez wcześniejszej podpowiedzi ${at}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const fixture = pictureVocabularyFixture();
    fixture.tasks = [{ ...fixture.tasks[0]!, ...recognitionTask }, null];
    fixture.attempts = [{ ...fixture.attempts![0]!, taskId: recognitionTaskId, modality: "dont_remember", feedback: { kind: "incorrect", correctText: "seventeen", correctAudioAssetId: word } }];
    fixture.uiAudio = { ready: true, assets: { dont_remember: "20000000-0000-4000-8000-000000000102" }, extraAssets: extra };
    const requested = recordMedia(page);
    await installKidUiFixture(page, fixture);
    const posts: string[] = [];
    page.on("request", (request) => { if (request.method() === "POST" && request.url().includes("/tasks/")) posts.push(`${new URL(request.url()).pathname.split("/").at(-1)} ${request.postData() ?? ""}`); });
    await page.goto("/");
    await page.getByTestId("kid-profile").click();
    await page.getByTestId("kid-deck").first().click();
    await expect.poll(() => requested).toEqual([extra.recognition]);
    // Bez przewijania: dziecko, które nie czyta, nie wie, że niżej jest coś jeszcze.
    await expect(page.getByTestId("kid-option")).toHaveCount(4);
    for (const target of [page.locator(".kid-recognition-prompt"), ...await page.getByTestId("kid-option").all(), page.getByTestId("kid-not-remember")]) {
      await expect(target).toBeInViewport({ ratio: 0.99 });
    }
    // „?” czyta polecenie jak wszędzie; „Nie pamiętam” kończy zadanie i ma inny znak.
    await expect(page.getByTestId("kid-guidance-play")).toHaveAttribute("data-guidance-icon", "question");
    await expect(page.getByTestId("kid-guidance-play")).toHaveAttribute("data-variant", "outlined");
    await expectIconAction(page, "kid-not-remember", "forgot");
    await assertKidLayout(page);
    await page.getByTestId("kid-not-remember").click();
    await expect(page.getByTestId("kid-option").nth(1).getByTestId("kid-outcome-correct")).toBeVisible();
    await expect(page.getByTestId("kid-option-audio")).toBeVisible();
    expect(await markCoversWord(page.getByTestId("kid-option").nth(1)), "znak wyniku nie zasłania słowa").toBe(false);
    await expect(page.getByTestId("kid-answer-burst")).toHaveCount(0);
    await expect(page.getByTestId("kid-feedback-dock")).not.toContainText("Świetnie");
    // Słowo gra dopiero po wyniku, a żądanie ujawnienia podpowiedzi w ogóle nie wychodzi.
    await expect.poll(() => requested).toEqual([extra.recognition, "20000000-0000-4000-8000-000000000102", word]);
    expect(posts.some((post) => post.startsWith("disclosures"))).toBe(false);
    expect(posts.filter((post) => post.startsWith("attempts")).map((post) => JSON.parse(post.slice("attempts ".length)))).toMatchObject([{ modality: "dont_remember" }]);
    for (const target of [page.getByTestId("kid-next"), page.locator(".kid-recognition-prompt"), ...await page.getByTestId("kid-option").all()]) {
      await expect(target).toBeInViewport({ ratio: 0.99 });
    }
  });

  test(`„Posłuchaj i wybierz” z nieudanym nagraniem: ponowienie albo „Dalej”, bez zgadywania ${at}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const fixture = pictureVocabularyFixture();
    fixture.tasks = [fixture.tasks[1]!, null];
    fixture.attempts = [{ ...fixture.attempts![0]!, modality: "skip", feedback: { kind: "not_assessed" } }];
    await installKidUiFixture(page, fixture);
    let broken = true;
    await page.route(`**/api/v1/media/${word}`, (route) => broken ? route.fulfill({ status: 500, body: "" }) : route.fallback());
    await page.goto("/");
    await page.getByTestId("kid-profile").click();
    await page.getByTestId("kid-deck").first().click();
    await expectIconAction(page, "kid-listen-retry", "volume");
    await expectIconAction(page, "kid-technical-next", "arrow-right");
    await expect(page.getByTestId("kid-task-audio-retry")).toHaveCount(0);
    for (const option of await page.getByTestId("kid-option").all()) await expect(option).toBeDisabled();
    await assertKidLayout(page);

    broken = false;
    await page.getByTestId("kid-listen-retry").click();
    await expect(page.getByTestId("kid-option").first()).toBeEnabled();
    await expect(page.getByTestId("kid-listen-retry")).toHaveCount(0);

    broken = true;
    await page.reload();
    await page.getByTestId("kid-profile").click();
    await page.getByTestId("kid-deck").first().click();
    const skipped = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/attempts"));
    await page.getByTestId("kid-technical-next").click();
    expect((await skipped).postDataJSON()).toMatchObject({ modality: "skip" });
  });

  test(`koniec, pusta lista i błąd startu dają się obsłużyć bez czytania ${at}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const fixture = pictureVocabularyFixture();
    fixture.uiAudio = { ready: true, assets: {}, extraAssets: extra };
    const requested = recordMedia(page);
    await installKidUiFixture(page, fixture);
    let failStart = true;
    await page.route("**/api/v1/kid/sessions", (route) => failStart
      ? route.fulfill({ status: 500, contentType: "application/json", body: "{}" }) : route.fallback());
    await page.goto("/");
    await page.getByTestId("kid-profile").click();
    await page.getByTestId("kid-deck").first().click();
    await expect(page.getByTestId("kid-init-error")).toBeVisible();
    await expectIconAction(page, "kid-retry", "retry");
    await expectIconAction(page, "kid-back-decks", "chevron-left");
    failStart = false;
    await page.getByTestId("kid-retry").click();
    await expect(page.getByTestId("kid-exercise")).toBeVisible();

    await page.getByTestId("kid-end").click();
    await expect.poll(() => requested).toEqual([extra.end_question]);
    await expectIconAction(page, "kid-end-continue", "arrow-right");
    await expectIconAction(page, "kid-end-confirm-end", "close");
    await expectIconAction(page, "kid-end-voice", "volume");

    fixture.decks = [];
    await page.reload();
    await page.getByTestId("kid-profile").click();
    await expect(page.getByTestId("kid-no-decks")).toHaveText("Poproś rodzica o zestaw do nauki.");
    await expect.poll(() => requested).toEqual([extra.end_question, extra.ask_parent_deck]);
  });
}

test("karta odsłonięcia po „Nie pamiętam” odtwarza polecenie zadania, nie komunikat wyniku", async ({ page }) => {
  const fixture = pictureVocabularyFixture();
  const listening = fixture.tasks[1]!;
  const taskId = "10000000-0000-4000-8000-000000000017";
  fixture.tasks = [{ ...listening, taskId, exerciseType: "recall", remainingAssessed: 1,
    prompt: { kind: "picture_recall", visual: { kind: "color", color: "#ff0000" } } }];
  fixture.session.microphoneEnabled = false;
  fixture.disclosure = { taskId, stepId: "hint", kind: "hint", reveal: { target: "red" } };
  const audioIds = { recall: "20000000-0000-4000-8000-000000000101", dont_remember: "20000000-0000-4000-8000-000000000102" };
  fixture.uiAudio = { ready: true, assets: audioIds };
  const requested: string[] = [];
  page.on("request", (request) => {
    const match = request.url().match(/\/api\/v1\/media\/([^/?]+)/);
    if (match) requested.push(match[1]!);
  });
  await installKidUiFixture(page, fixture);
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").first().click();
  await page.getByTestId("kid-not-remember").click();
  await expect(page.getByTestId("kid-reveal")).toContainText("red");
  const guidance = page.getByTestId("kid-instruction").getByTestId("kid-guidance-play");
  await expect(guidance).toHaveAttribute("aria-label", "Posłuchaj polecenia");
  await guidance.click();
  await expect.poll(() => requested).toContain(audioIds.recall);
  expect(requested).not.toContain(audioIds.dont_remember);
});

test("awaria nagrania nowego słowa: „Rozumiem” prowadzi dalej, więc komunikat nie wysyła do „Koniec”", async ({ page }) => {
  const fixture = pictureVocabularyFixture();
  const [exposure, ...rest] = fixture.tasks;
  if (exposure?.prompt.kind !== "picture_exposure") throw new Error("picture exposure fixture missing");
  fixture.tasks = [{ ...exposure, prompt: { ...exposure.prompt, audioAssetId: "30000000-0000-4000-8000-000000000001" } }, ...rest];
  await installKidUiFixture(page, fixture);
  await page.route("**/api/v1/media/30000000-0000-4000-8000-000000000001", (route) => route.fulfill({ status: 500, body: "audio unavailable" }));
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").first().click();
  const notice = page.getByTestId("kid-task-audio-error");
  await expect(notice.locator("p")).toHaveText("Nie słychać nagrania. Spróbuj jeszcze raz.");
  await expect(notice.getByRole("button")).toHaveText(["Posłuchaj jeszcze raz"]);
  await page.getByTestId("kid-done").click();
  await expect(page.getByTestId("kid-exercise")).toHaveAttribute("data-prompt-kind", "picture_listening");
});

// Mówienie bez usłyszanego słowa: bez „Dalej” jedynym wyjściem jest „Koniec”.
test("awaria pliku dźwiękowego pokazuje ponowienie i wymaga potwierdzenia zakończenia sesji", async ({ page }) => {
  await installFakeMicrophone(page, { permission: "prompt" });
  const fixture = pictureVocabularyFixture();
  fixture.session.microphoneEnabled = true;
  const badAudioId = "30000000-0000-4000-8000-000000000001";
  let badAudioRequests = 0;
  const [exposure, ...rest] = fixture.tasks;
  if (!exposure || exposure.prompt.kind !== "picture_exposure") throw new Error("picture exposure fixture missing");
  fixture.tasks = [{ ...exposure, exerciseType: "speech", prompt: { kind: "picture_speech", visual: exposure.prompt.visual, audioAssetId: badAudioId } }, ...rest];
  fixture.disclosure = { taskId: exposure.taskId, stepId: "audio-disclosure-step", kind: "audio", reveal: null, audioAssetId: badAudioId };
  await installKidUiFixture(page, fixture);
  await page.route(`**/api/v1/media/${badAudioId}`, (route) => { badAudioRequests += 1; return route.fulfill({ status: 500, body: "audio unavailable" }); });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").first().click();
  await page.getByTestId("kid-play").click();
  await expect(page.getByTestId("kid-task-audio-error")).toContainText("Nie słychać nagrania. Spróbuj jeszcze raz albo zakończ.");
  await expect(page.getByTestId("kid-task-audio-retry")).toHaveText("Posłuchaj jeszcze raz");
  await expectIconAction(page, "kid-task-audio-retry", "volume");
  await page.setViewportSize({ width: 320, height: 640 });
  for (const testId of ["kid-task-audio-retry", "kid-task-audio-end"]) {
    await expect(page.getByTestId(testId)).toBeInViewport({ ratio: 1 });
    expect(await page.getByTestId(testId).evaluate((button) => button.scrollWidth - button.clientWidth)).toBeLessThanOrEqual(1);
  }
  const requestsBeforeRetry = badAudioRequests;
  await page.getByTestId("kid-task-audio-end").click();
  await expect(page.getByTestId("kid-end-confirm")).toBeVisible();
  await expect(page.getByTestId("kid-summary")).toHaveCount(0);
  await page.getByTestId("kid-end-continue").click();
  await expect(page.getByTestId("kid-end-confirm")).toHaveCount(0);
  await expect(page.getByTestId("kid-task-audio-error")).toBeVisible();
  await page.getByTestId("kid-task-audio-retry").click();
  await expect.poll(() => badAudioRequests).toBeGreaterThan(requestsBeforeRetry);
  await expect(page.getByTestId("kid-task-audio-error")).toBeVisible();
  await page.getByTestId("kid-task-audio-end").click();
  await page.getByTestId("kid-end-confirm-end").click();
  await expect(page.getByTestId("kid-summary")).toBeVisible();
});

test("odmowa mikrofonu pozwala zakończyć obrazkowe ćwiczenie mowy bez oceny", async ({ page }) => {
  const fixture = pictureVocabularyFixture();
  const source = fixture.tasks[0];
  if (!source || source.prompt.kind !== "picture_exposure") throw new Error("picture exposure fixture missing");
  const taskId = "10000000-0000-4000-8000-000000000016";
  const attempts = fixture.attempts;
  const attempt = attempts?.[0];
  if (!attempt) throw new Error("skip attempt fixture missing");
  fixture.session.microphoneEnabled = true;
  fixture.tasks = [{
    ...source,
    taskId,
    exerciseType: "speech",
    prompt: { kind: "picture_speech", audioAssetId: "10000000-0000-4000-8000-000000000014", visual: source.prompt.visual },
  }, null];
  fixture.attempts = [{ ...attempt, taskId, modality: "skip" }];
  // WR-02: uprawnienie "prompt" (nienadane) blokuje auto-start próby — zgodnie
  // z intencją testu dziecko dopiero świadomie wywołuje próbę dostępu.
  await page.addInitScript(() => {
    let calls = 0;
    (window as unknown as { __gumCalls: () => number }).__gumCalls = () => calls;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          calls += 1;
          throw new DOMException("Unexpected getUserMedia call", "NotAllowedError");
        },
      },
    });
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: { query: async () => ({ state: "prompt" }) },
    });
  });
  await installKidUiFixture(page, fixture);
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").first().click();

  await expect(page.getByTestId("kid-exercise")).toHaveAttribute("data-prompt-kind", "picture_speech");
  await expect(page.getByTestId("kid-input")).toHaveCount(0);
  // bez nadanego uprawnienia auto-start nie rusza — przycisk pozostaje w idle
  await expect(page.getByTestId("kid-record")).toHaveAttribute("data-phase", "idle");
  await page.waitForTimeout(1_500);
  expect(await page.evaluate(() => (window as unknown as { __gumCalls: () => number }).__gumCalls())).toBe(0);
  await expect(page.getByTestId("kid-record")).toHaveAttribute("data-phase", "idle");
  await expect(page.getByTestId("kid-record-status")).toBeVisible();
  await expect(page.getByTestId("kid-skip")).toHaveCount(0);
  await page.getByTestId("kid-record").click();
  await expect(page.getByTestId("kid-summary")).toBeVisible();
});

test("dwa komunikaty błędu audio nie odcinają akcji ćwiczenia mowy na niskim ekranie", async ({ page }) => {
  // 480 px celowo: progu trybu very-short (<=479) nie osiąga, a dwa długie
  // komunikaty (instrukcja + nagranie zadania) zjadają wtedy budżet pionowy
  // ramy — akcje mają pozostać w pełni osiągalne przewijaniem (CodeRabbit).
  await page.setViewportSize({ width: 360, height: 480 });
  const fixture = pictureVocabularyFixture();
  const source = fixture.tasks[0];
  if (!source || source.prompt.kind !== "picture_exposure") throw new Error("picture exposure fixture missing");
  const taskId = "10000000-0000-4000-8000-000000000016";
  const audioAssetId = "10000000-0000-4000-8000-000000000014";
  const attempt = fixture.attempts?.[0];
  if (!attempt) throw new Error("skip attempt fixture missing");
  fixture.session.microphoneEnabled = false;
  fixture.tasks = [{
    ...source,
    taskId,
    exerciseType: "speech",
    prompt: { kind: "picture_speech", audioAssetId, visual: source.prompt.visual },
  }, null];
  fixture.attempts = [{ ...attempt, taskId, modality: "skip" }];
  fixture.disclosure = { taskId, stepId: "audio-disclosure-step", kind: "audio", reveal: null, audioAssetId };
  await installKidUiFixture(page, fixture);
  await page.route(`**/api/v1/media/${audioAssetId}`, (route) => route.fulfill({ status: 500, body: "" }));
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").first().click();
  await expect(page.getByTestId("kid-exercise")).toHaveAttribute("data-prompt-kind", "picture_speech");

  // nagranie zadania pada na serwerze
  await page.getByTestId("kid-play").click();
  await expect(page.getByTestId("kid-task-audio-error")).toBeVisible();
  // instrukcja głosowa: katalog ui-audio niegotowy → guidanceError
  await page.getByTestId("kid-guidance-play").click();
  await expect(page.getByTestId("kid-guidance-error")).toBeVisible();

  // Dwa komunikaty zjadają ~połowę ekranu, więc materiał się kurczy. Rama
  // ćwiczenia ma być wtedy przewijalna dla gestu (overflow-y: auto), a nie
  // przycinać stopki akcji; programowy scroll sam w sobie przerzucałby także
  // overflow: hidden i nie dowodziłby osiągalności dla dziecka.
  const frameScrollable = await page.getByTestId("kid-exercise").evaluate((element) => getComputedStyle(element).overflowY);
  expect(frameScrollable).not.toBe("hidden");

  for (const testId of ["kid-play", "kid-technical-next"]) {
    const button = page.getByTestId(testId);
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    expect(box, testId).not.toBeNull();
    expect(box!.y + box!.height, `${testId} mieści się na ekranie`).toBeLessThanOrEqual(480);
    expect(box!.height, `${testId} zachowuje pełny cel dotykowy`).toBeGreaterThanOrEqual(48);
  }
});
