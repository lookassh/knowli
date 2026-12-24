import { expect, test, type Locator, type Page } from "@playwright/test";
import type { AttemptDto, KidDeckDto, SessionSummaryDto, TaskDto } from "@learning/contracts";
import { kidTokenColor } from "./helpers/contrast";
import { recallFixture, taskFor } from "./helpers/kid-fixtures";
import { expectDockSettled } from "./helpers/kid-frame";
import { installKidUiFixture, silentWavBuffer, type KidUiFixture } from "./helpers/kid-ui-fixture";
import { lessonAudioFixture, openLessonTask } from "./helpers/lesson-audio";
import { pictureChoiceLayoutFixture } from "./helpers/picture-fixtures";

// Motion runs for real here (no reduced-motion emulation): the animated
// task switch, tap feedback and feedback dock must keep the flow usable.
test("animated task switch and feedback dock keep the session flow working", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = pictureChoiceLayoutFixture();
  // The listening task is the last one of the plan, so the session ends as finished and celebrates.
  await installKidUiFixture(page, { ...fixture, tasks: fixture.tasks.map((task, index) => task && index === 1 ? { ...task, remainingAssessed: 1 } : task) }, { reducedMotion: false });
  await page.route("**/api/v1/media/10000000-0000-4000-8000-000000000012", (route) =>
    route.fulfill({ status: 200, contentType: "audio/wav", body: silentWavBuffer() }));

  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  // Flow screens switch through ScreenTransition: measure the entering
  // deck pane specifically, not the exiting profile pane.
  await expect.poll(() => page.locator("[data-testid='kid-screen-transition']:has([data-testid='kid-deck-screen'])").evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity)), { intervals: [20, 50, 100] }).toBeLessThan(1);
  await page.getByTestId("kid-deck").first().click();
  await expect(page.getByTestId("kid-exercise")).toHaveAttribute("data-prompt-kind", "picture_exposure");

  // The switch itself (frame by frame) is covered by "task switch only fades"; the next task must land and work.
  await page.getByTestId("kid-done").click();
  await expect(page.getByTestId("kid-exercise")).toHaveAttribute("data-prompt-kind", "picture_listening");

  // The answer mark and the dock entrance must never give any scroller a
  // transient range: a scrollbar flashing for a few frames reads as a glitch.
  const answerSamples = page.evaluate(() => new Promise<string[]>((resolve) => {
    const hits = new Set<string>();
    // Keep sampling until the dock has been on screen for a full second,
    // so a slow answer cannot end the window before its entrance.
    const started = performance.now();
    let dockSeen: number | null = null;
    const frame = () => {
      if (dockSeen === null && document.querySelector("[data-testid='kid-feedback-dock']")) dockSeen = performance.now();
      for (const scroller of document.querySelectorAll<HTMLElement>("[data-testid='kid-exercise'], [data-testid='kid-material'], .kid-page--session")) {
        const style = getComputedStyle(scroller);
        if (/auto|scroll/.test(style.overflowY) && scroller.scrollHeight > scroller.clientHeight + 1) hits.add(`${scroller.dataset.testid ?? scroller.className} Y`);
        if (/auto|scroll/.test(style.overflowX) && scroller.scrollWidth > scroller.clientWidth + 1) hits.add(`${scroller.dataset.testid ?? scroller.className} X`);
      }
      const now = performance.now();
      if (dockSeen === null && now - started > 10_000) resolve(["dock never appeared"]);
      else if (dockSeen === null || now - dockSeen < 1000) requestAnimationFrame(frame);
      else resolve([...hits]);
    };
    requestAnimationFrame(frame);
  }));
  await page.getByTestId("kid-option").first().click();
  await expect(page.getByTestId("kid-feedback-dock")).toBeVisible();
  expect(await answerSamples, "no transient scroll range while the answer animates").toEqual([]);
  // The first tile of the fixture is the right answer: it reports its outcome (✓ mark) and pulses. The pulse itself is
  // sampled in "the right answer pulses once"; that a shown answer never pulses is covered by `answer-controls.test.tsx`.
  await expect(page.getByTestId("kid-outcome-correct")).toHaveCount(1);
  await expect(page.getByTestId("kid-outcome-wrong")).toHaveCount(0);
  await expect(page.getByTestId("kid-option").first()).toHaveAttribute("data-pulse", "true");
  // One of the two assessed tasks is done: the progress line in the header is half full.
  await expect(page.getByTestId("kid-progress-fill")).toHaveCSS("transform", "matrix(0.5, 0, 0, 1, 0, 0)");

  await page.getByTestId("kid-next").click();
  // The summary mounts a fresh ScreenTransition after the session screen;
  // its entrance (and the celebration burst) must still animate instead of
  // being suppressed as a first render.
  await expect.poll(() => page.getByTestId("kid-screen-transition").evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity)), { intervals: [20, 50, 100] }).toBeLessThan(1);
  await expect(page.getByTestId("kid-celebration")).toHaveCount(1);
  // The exiting pane is inert: a stray second activation must not advance again.
  await page.evaluate(() => { document.querySelector<HTMLElement>("[data-testid=kid-next]")?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  await expect(page.getByTestId("kid-summary-guidance")).toBeVisible();
});

// Full-width text options and the dock's scrolling feedback card: the answer
// animation must not give any scroller on the page a transient range (the
// tile pop and the heading entrance used to flash both scrollbars).
test("text choice answer animates without a transient scroll range anywhere", async ({ page }) => {
  await page.setViewportSize({ width: 812, height: 1262 });
  const ids = { childId: "20000000-0000-4000-8000-000000000001", deckId: "20000000-0000-4000-8000-000000000002",
    sessionId: "20000000-0000-4000-8000-000000000003", taskId: "20000000-0000-4000-8000-000000000004" };
  const options = ["zmniejszaniem skali", "powiększaniem szczegółowości", "podziałem na warstwy"]
    .map((text, index) => ({ id: `20000000-0000-4000-8000-00000000000${index + 7}`, text }));
  await installKidUiFixture(page, {
    profiles: [{ childId: ids.childId, displayName: "Szymon", avatarKey: "cat", recordingMode: "hold" }],
    decks: [{ deckId: ids.deckId, title: "Mapy", itemCount: 3, independentlyRecalledCount: 0, testDate: null,
      recommended: true, mockTestAvailable: false, activeSession: null }],
    session: { mode: "training", sessionId: ids.sessionId, childId: ids.childId, deckId: ids.deckId,
      deckVersionId: "20000000-0000-4000-8000-000000000005", policyId: "default", microphoneEnabled: false, state: "active",
      taskBudget: 1, tasksIssued: 1, assessedTasksIssued: 1, startedAt: "2026-10-11T10:00:00.000Z", resumed: false },
    tasks: [{ taskId: ids.taskId, sessionId: ids.sessionId, ordinal: 0, exerciseType: "reading", direction: "target_to_source",
      state: "issued", prompt: { kind: "reading", text: "Generalizacja mapy wiąże się ze:", options }, remainingAssessed: 1 }],
    attempts: [{ attemptId: "20000000-0000-4000-8000-000000000010", taskId: ids.taskId, state: "completed", modality: "choice",
      feedback: { kind: "incorrect", correctText: "zmniejszaniem skali" }, taskState: "completed", stepId: null,
      receivedAt: "2026-10-11T10:00:00.000Z", completedAt: "2026-10-11T10:00:01.000Z" }],
  }, { reducedMotion: false });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  await page.getByTestId("kid-deck").click();
  await expect(page.getByTestId("kid-option")).toHaveCount(3);

  const samples = page.evaluate(() => new Promise<string[]>((resolve) => {
    const hits = new Set<string>();
    const started = performance.now();
    let dockSeen: number | null = null;
    const frame = () => {
      if (dockSeen === null && document.querySelector("[data-testid='kid-feedback-dock']")) dockSeen = performance.now();
      for (const el of document.querySelectorAll<HTMLElement>("body *")) {
        const style = getComputedStyle(el);
        const name = el.dataset.testid ?? el.className;
        if (/auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1) hits.add(`${name} Y`);
        if (/auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1) hits.add(`${name} X`);
      }
      const now = performance.now();
      if (dockSeen === null && now - started > 10_000) resolve(["dock never appeared"]);
      else if (dockSeen === null || now - dockSeen < 1000) requestAnimationFrame(frame);
      else resolve([...hits]);
    };
    requestAnimationFrame(frame);
  }));
  await page.getByTestId("kid-option").nth(1).click();
  await expect(page.getByTestId("kid-feedback-correct-answer")).toHaveText("zmniejszaniem skali");
  expect(await samples, "no transient scroll range while the answer animates").toEqual([]);
});

/** Calm motion (spec `spec-spokojny-kid-ui`, visual-rules §3): a task appears by opacity alone and then stands still. */
test.describe("calm motion", () => {
  const uid = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const task = (n: number, kind: TaskDto["prompt"]["kind"]): TaskDto => ({ ...taskFor(kind), taskId: uid(n), remainingAssessed: 5 });
  const pictureListening: TaskDto = { ...task(9, "listening"), direction: null, prompt: { kind: "picture_listening", audioAssetId: uid(900),
    options: ["#ff0000", "#0000ff"].map((color, index) => ({ id: uid(100 + index), labelPl: `Kolor ${index + 1}`, visual: { kind: "color", color } })) } };
  const answered = (n: number, modality: AttemptDto["modality"], feedback: AttemptDto["feedback"]): AttemptDto => ({ attemptId: uid(200 + n), taskId: uid(n),
    state: "completed", modality, taskState: "answered", stepId: `s${n}`, receivedAt: "2026-12-24T10:00:01.000Z", completedAt: "2026-12-24T10:00:02.000Z", feedback });
  const mistake = (n: number) => answered(n, "choice", { kind: "incorrect", correctText: "kot" });

  type Shown = Partial<KidUiFixture> & { tasks: TaskDto[] };
  async function chooseDeck(page: Page, fixture: Shown, reducedMotion = false): Promise<void> {
    await page.setViewportSize({ width: 390, height: 844 });
    await installKidUiFixture(page, { ...recallFixture(), ...fixture }, { reducedMotion });
    await page.goto("/");
    await page.getByTestId("kid-profile").click();
  }
  async function start(page: Page, fixture: Shown, reducedMotion = false): Promise<void> {
    await chooseDeck(page, fixture, reducedMotion);
    await page.getByTestId("kid-deck").click();
  }

  /** Opens `tasks` as the second and later tasks of the session: the first one does not fade in (`TaskTransition`). */
  async function open(page: Page, { tasks, attempts = [], ...fixture }: Shown, reducedMotion = false): Promise<void> {
    await start(page, { tasks: [task(1, "reading"), ...tasks], attempts: [mistake(1), ...attempts], ...fixture }, reducedMotion);
    await page.getByTestId("kid-option").nth(1).click();
    await page.getByTestId("kid-next").click();
    await expect(page.locator("main[data-task-id]")).toHaveAttribute("data-task-id", tasks[0]!.taskId);
    // The first task leaves together with its marks; only then does the next one mount.
    await expect(page.getByTestId("kid-outcome-wrong")).toHaveCount(0);
    await expect(page.getByTestId("kid-exercise")).toBeVisible();
    await expect(page.locator("[data-tap-guard]")).toHaveCount(0);
  }

  /** Computed transforms and opacities, one per animation frame for `windowMs`, of every element matching `selector` at that moment. */
  function sampleFrames(page: Page, selector: string, windowMs: number): Promise<{ transform: string; opacity: number }[]> {
    return page.evaluate(({ wanted, span }) => new Promise<{ transform: string; opacity: number }[]>((resolve, reject) => {
      const samples: { transform: string; opacity: number }[] = [];
      const started = performance.now();
      let seen: number | null = null;
      const frame = () => {
        const now = performance.now();
        for (const element of document.querySelectorAll(wanted)) {
          seen ??= now;
          const style = getComputedStyle(element);
          samples.push({ transform: style.transform, opacity: Number.parseFloat(style.opacity) });
        }
        if (seen === null && now - started > 10_000) reject(new Error(`${wanted} never appeared`));
        else if (seen === null || now - seen < span) requestAnimationFrame(frame);
        else resolve(samples);
      };
      requestAnimationFrame(frame);
    }), { wanted: selector, span: windowMs });
  }
  const moved = (samples: { transform: string }[]) => [...new Set(samples.map(({ transform }) => transform))]
    .filter((transform) => transform !== "none" && transform !== "matrix(1, 0, 0, 1, 0, 0)");

  test("task switch only fades", async ({ page }) => {
    await open(page, { tasks: [task(2, "reading"), task(3, "reading"), task(4, "letter_completion")], attempts: [mistake(2), mistake(3)] });
    for (const next of [uid(3), uid(4)]) {
      await page.getByTestId("kid-option").nth(1).click();
      await page.getByTestId("kid-next").click({ trial: true });
      // The exit lasts 120 ms, so everything is read in one frame loop. The panes must not move, nothing inside the
      // next task may enter on its own, and no scroller may get a horizontal range.
      const sampled = page.evaluate((nextId) => new Promise<{ maxShift: number; leaving: number[]; entering: number[]; movedInside: string[]; overflowFrames: number }>((resolve, reject) => {
        let maxShift = 0;
        let overflowFrames = 0;
        const leaving: number[] = [];
        const entering: number[] = [];
        const movedInside = new Set<string>();
        const started = performance.now();
        // The window counts from the first frame with the next task, however late the click comes.
        let seen: number | null = null;
        const frame = () => {
          const current = document.querySelector(`main[data-task-id="${nextId}"]`);
          for (const pane of document.querySelectorAll<HTMLElement>("[data-testid='kid-task-transition']")) {
            const style = getComputedStyle(pane);
            const matrix = new DOMMatrixReadOnly(style.transform);
            maxShift = Math.max(maxShift, Math.abs(matrix.m41), Math.abs(matrix.m42));
            if (pane.hasAttribute("inert")) leaving.push(Number.parseFloat(style.opacity));
            else if (current !== null) {
              seen ??= performance.now();
              entering.push(Number.parseFloat(style.opacity));
              for (const element of pane.querySelectorAll("*")) {
                const { transform } = getComputedStyle(element);
                if (transform !== "none" && transform !== "matrix(1, 0, 0, 1, 0, 0)") movedInside.add(`${element.className}: ${transform}`);
              }
            }
          }
          for (const scroller of document.querySelectorAll<HTMLElement>("[data-testid='kid-material'], .kid-page--session")) {
            if (scroller.scrollWidth > scroller.clientWidth + 1) overflowFrames += 1;
          }
          const now = performance.now();
          if (seen === null && now - started > 10_000) reject(new Error("the next task never appeared"));
          else if (seen === null || now - seen < 900) requestAnimationFrame(frame);
          else resolve({ maxShift, leaving, entering, movedInside: [...movedInside], overflowFrames });
        };
        requestAnimationFrame(frame);
      }), next);
      await page.getByTestId("kid-next").click();
      const { maxShift, leaving, entering, movedInside, overflowFrames } = await sampled;
      await expect(page.locator("main[data-task-id]")).toHaveAttribute("data-task-id", next);
      expect(maxShift, "the panes stay in place").toBe(0);
      expect(movedInside, "nothing inside the next task moves").toEqual([]);
      expect(Math.min(...leaving), "the inert pane fades out").toBeLessThan(1);
      expect(Math.min(...entering), "the next pane fades in").toBeLessThan(1);
      expect(entering.at(-1), "the next pane ends opaque").toBe(1);
      expect(overflowFrames, "no horizontal scroll range during the switch").toBe(0);
    }
  });

  test("the progress line grows without a bounce", async ({ page }) => {
    await open(page, { tasks: [task(2, "reading"), { ...task(3, "reading"), remainingAssessed: 2 }], attempts: [mistake(2)] });
    await page.getByTestId("kid-option").nth(1).click();
    await page.getByTestId("kid-next").click({ trial: true });
    const sampled = sampleFrames(page, "[data-testid='kid-progress-fill']", 2000);
    await page.getByTestId("kid-next").click();
    const widths = (await sampled).map(({ transform }) => transform === "none" ? 1 : Number.parseFloat(transform.slice("matrix(".length)));
    // Three of the five tasks are done.
    await expect(page.getByTestId("kid-progress-fill")).toHaveCSS("transform", "matrix(0.6, 0, 0, 1, 0, 0)");
    expect(widths.some((width) => width > 0 && width < 0.6), "the line grows frame by frame").toBe(true);
    expect(Math.max(...widths), "the line never passes its value").toBeLessThanOrEqual(0.6);
  });

  const recall = task(5, "recall");
  for (const { name, fixture, prepare } of [
    { name: "a result with „Dalej”", fixture: { tasks: [task(2, "reading")], attempts: [mistake(2)] },
      prepare: async (page: Page) => { await page.getByTestId("kid-option").nth(1).click(); await expect(page.getByTestId("kid-next")).toBeEnabled(); } },
    { name: "a revealed answer with „Rozumiem”", fixture: { tasks: [recall], disclosure: { taskId: recall.taskId, stepId: "hint", kind: "hint" as const, reveal: { target: "cat" } } },
      prepare: async (page: Page) => { await page.getByTestId("kid-not-remember").click(); await expect(page.getByTestId("kid-reveal")).toBeVisible(); } },
    { name: "reading", fixture: { tasks: [task(2, "reading")] }, prepare: async (page: Page) => { await expect(page.getByTestId("kid-option")).toHaveCount(3); } },
    { name: "listening to pictures after the recording", fixture: { tasks: [pictureListening] },
      prepare: async (page: Page) => { await expect(page.getByTestId("kid-option").first()).toBeEnabled(); await expect(page.getByTestId("kid-sound-ring")).toHaveCount(0); } },
    { name: "recall", fixture: { tasks: [recall] }, prepare: async (page: Page) => { await expect(page.getByTestId("kid-input")).toBeVisible(); } },
  ]) {
    test(`nothing moves while the screen waits: ${name}`, async ({ page }) => {
      await open(page, fixture);
      await prepare(page);
      const changes = await page.evaluate(async () => {
        const pause = () => new Promise((resolve) => { setTimeout(resolve, 100); });
        const look = () => new Map([...document.querySelectorAll(".kid-learning *")].map((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          const { transform, opacity } = getComputedStyle(element);
          return [element, JSON.stringify({ x, y, width, height, transform, opacity })] as const;
        }));
        const differences = (was: Map<Element, string>, now: Map<Element, string>) => [...new Set([...was.keys(), ...now.keys()])]
          .filter((element) => was.get(element) !== now.get(element))
          .map((element) => `${element.getAttribute("data-testid") ?? element.getAttribute("class")}: ${was.get(element)} -> ${now.get(element)}`);
        // The entrance ends first: three equal looks in a row.
        let rest = look();
        for (let equal = 0, tries = 0; equal < 3; tries += 1) {
          if (tries > 50) throw new Error("the screen never came to rest");
          await pause();
          const next = look();
          equal = differences(rest, next).length === 0 ? equal + 1 : 0;
          rest = next;
        }
        const seen = new Set<string>();
        for (const until = performance.now() + 10_000; performance.now() < until;) {
          await pause();
          for (const difference of differences(rest, look())) seen.add(difference);
        }
        return [...seen].slice(0, 5);
      });
      expect(changes).toEqual([]);
    });
  }

  test("a typed letter stays still", async ({ page }) => {
    await open(page, { tasks: [task(4, "letter_completion")] });
    const letter = page.getByTestId("kid-letter-input");
    await expect(letter).toBeFocused();
    const sampled = sampleFrames(page, "[data-testid='kid-letter-input']", 900);
    await page.keyboard.type("a");
    const samples = await sampled;
    await expect(letter).toHaveValue("a");
    await expect(letter).toBeFocused();
    expect(moved(samples), "the field keeps its size").toEqual([]);
    expect(Math.min(...samples.map(({ opacity }) => opacity)), "the field does not blink").toBe(1);
  });

  for (const reducedMotion of [false, true]) {
    test(`the result marks and the title ${reducedMotion ? "appear at once under reduced motion" : "only fade in"}`, async ({ page }) => {
      await open(page, { tasks: [task(2, "reading")], attempts: [mistake(2)] }, reducedMotion);
      const [marks, title, shown] = ["[data-testid^='kid-outcome-']", "#kid-feedback-title", "[data-testid='kid-option'][data-outcome='correct']"]
        .map((selector) => sampleFrames(page, selector, 900));
      await page.getByTestId("kid-option").nth(1).click();
      for (const [what, sampled] of [["marks", marks!], ["title", title!]] as const) {
        const samples = await sampled;
        expect(moved(samples), `${what} keep their size and angle`).toEqual([]);
        if (reducedMotion) expect(Math.min(...samples.map(({ opacity }) => opacity)), what).toBe(1);
        else expect(Math.min(...samples.map(({ opacity }) => opacity)), what).toBeLessThan(1);
        expect(samples.at(-1)!.opacity, what).toBe(1);
      }
      expect(moved(await shown!), "the shown answer stays in place").toEqual([]);
    });
  }

  const sentence: TaskDto = { ...task(6, "reading"), exerciseType: "lesson_choice", direction: null, prompt: { kind: "lesson_choice", instructionPl: "Wybierz formę.",
    stem: "He ___ football.", options: ["plays", "play", "playing"].map((text, index) => ({ id: uid(110 + index), text })) } };
  const great = (n: number) => answered(n, "choice", { kind: "great", correctAudioAssetId: uid(901) });
  async function goOffline(page: Page): Promise<void> {
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(page.getByTestId("kid-offline")).toBeVisible();
    await expect(page.getByTestId("kid-exercise")).toHaveCount(0);
  }
  /** Plays the sentence again, which renders the screen anew. */
  async function replaySentence(page: Page): Promise<void> {
    const replayed = page.evaluate(() => new Promise<void>((resolve) => {
      const { play } = HTMLMediaElement.prototype;
      HTMLMediaElement.prototype.play = function replay() { resolve(); return play.call(this); };
    }));
    await page.getByTestId("kid-sentence-audio").click();
    await replayed;
  }
  const goOnline = (page: Page) => page.evaluate(() => { window.dispatchEvent(new Event("online")); });
  const scales = (samples: { transform: string }[]) => samples.map(({ transform }) => transform === "none" ? 1 : Number.parseFloat(transform.slice("matrix(".length)));
  function expectOnePulse(pulse: number[]): void {
    const peak = pulse.indexOf(Math.max(...pulse));
    expect(pulse[peak], JSON.stringify(pulse)).toBeGreaterThan(1.01);
    expect(pulse[peak]).toBeLessThan(1.05);
    expect(pulse.slice(peak + 1).every((scale, index) => scale <= pulse[peak + index]! + 0.001), `after the peak it only settles: ${JSON.stringify(pulse)}`).toBe(true);
    expect(pulse.at(-1)).toBe(1);
  }
  for (const { place, begin } of [{ place: "first", begin: start }, { place: "second", begin: open }]) {
    for (const { name, shown, pulsing } of [
      { name: "a sentence, on its mark", shown: sentence, pulsing: "kid-outcome-correct" },
      { name: "a picture, as a whole", shown: pictureListening, pulsing: "kid-option" },
    ]) {
      test(`the right answer pulses once: ${name}, ${place} task`, async ({ page }) => {
        await begin(page, { tasks: [shown], attempts: [great(shown === sentence ? 6 : 9)] });
        const right = page.getByTestId("kid-option").first();
        await expect(right).toBeEnabled();
        await expect(page.locator("[data-tap-guard]")).toHaveCount(0);
        const sampled = sampleFrames(page, "[data-pulse='true']", 1200);
        await right.click();
        expectOnePulse(scales(await sampled));
        await expect(page.locator("[data-pulse]")).toHaveCount(1);
        await expect(page.locator("[data-pulse]")).toHaveAttribute("data-testid", pulsing);

        // Hearing the sentence again renders the screen anew: the answer rests.
        if (shown === sentence) {
          const again = sampleFrames(page, "[data-pulse='true']", 900);
          await replaySentence(page);
          expect(moved(await again), "a replay starts no second pulse").toEqual([]);
        }

        // The card of a lost connection takes the result off the screen; it comes back at rest.
        await goOffline(page);
        const back = sampleFrames(page, "[data-testid='kid-option'], [data-testid='kid-outcome-correct']", 900);
        await goOnline(page);
        expect(moved(await back), "the returned result does not pulse again").toEqual([]);
        await expect(page.getByTestId("kid-outcome-correct")).toHaveCount(1);
      });
    }
  }

  test("the next right answer pulses also after a lost connection", async ({ page }) => {
    await open(page, { tasks: [task(2, "reading"), task(3, "reading")], attempts: [2, 3].map((n) => answered(n, "choice", { kind: "great" })) });
    await page.getByTestId("kid-option").first().click();
    await expect(page.locator("[data-pulse]")).toHaveCount(1);
    await goOffline(page);
    await goOnline(page);
    await page.getByTestId("kid-next").click();
    await expect(page.locator("main[data-task-id]")).toHaveAttribute("data-task-id", uid(3));
    await expect(page.getByTestId("kid-outcome-correct")).toHaveCount(0);
    const sampled = sampleFrames(page, "[data-pulse='true']", 600);
    await page.getByTestId("kid-option").first().click();
    expect(Math.max(...scales(await sampled))).toBeGreaterThan(1.01);
  });

  const gap: TaskDto = { ...task(7, "recall"), exerciseType: "lesson_gap", direction: null,
    prompt: { kind: "lesson_gap", instructionPl: "Uzupełnij lukę", stemWithGap: "He ___ to school.", hint: "(go)" } };
  test("a written answer pulses once, on the badge of the panel", async ({ page }) => {
    await open(page, { tasks: [gap], attempts: [answered(7, "text", { kind: "great", correctAudioAssetId: uid(901) })] });
    await page.getByTestId("kid-lesson-gap-input").fill("goes");
    const sampled = sampleFrames(page, "[data-pulse='true']", 1200);
    await page.getByTestId("kid-lesson-check").click();
    expectOnePulse(scales(await sampled));
    await expect(page.locator("[data-pulse]")).toHaveCount(1);
    await expect(page.locator("[data-pulse]")).toHaveAttribute("data-testid", "kid-feedback-tone-icon");

    const again = sampleFrames(page, "[data-pulse='true']", 900);
    await replaySentence(page);
    expect(moved(await again), "a replay starts no second pulse").toEqual([]);

    await goOffline(page);
    const back = sampleFrames(page, "[data-testid='kid-feedback-tone-icon']", 900);
    await goOnline(page);
    expect(moved(await back), "the returned result does not pulse again").toEqual([]);
    await expect(page.locator("[data-pulse]")).toHaveCount(0);
  });

  test("the result panel only fades, in and out", async ({ page }) => {
    await open(page, { tasks: [recall], attempts: [{ ...answered(5, "text", { kind: "almost" }), taskState: "issued" }] });
    await page.getByTestId("kid-input").fill("ca");
    const entering = sampleFrames(page, "[data-testid='kid-feedback-dock']", 900);
    await page.getByTestId("kid-submit").click();
    const shown = await entering;
    expect(moved(shown), "the panel keeps its size and place").toEqual([]);
    expect(Math.min(...shown.map(({ opacity }) => opacity)), "the panel fades in").toBeLessThan(1);
    expect(shown.at(-1)!.opacity).toBe(1);

    const leaving = sampleFrames(page, "[data-testid='kid-feedback-dock']", 900);
    await page.getByTestId("kid-next").click();
    const gone = await leaving;
    await expect(page.getByTestId("kid-feedback-dock")).toHaveCount(0);
    expect(moved(gone), "the leaving panel keeps its size and place").toEqual([]);
    expect(Math.min(...gone.map(({ opacity }) => opacity)), "the panel fades out").toBeLessThan(1);
  });

  test("a held answer and a held action shrink to 0.97", async ({ page }) => {
    await start(page, { tasks: [task(2, "reading"), task(3, "reading")], attempts: [mistake(2)] });
    for (const testId of ["kid-option", "kid-next"]) {
      const button = page.getByTestId(testId).first();
      await expect(button).toBeEnabled();
      await expect(page.locator("[data-tap-guard]")).toHaveCount(0);
      await button.hover();
      const held = sampleFrames(page, `[data-testid='${testId}']:active`, 900);
      await page.mouse.down();
      expect(scales(await held).at(-1), testId).toBeCloseTo(0.97, 3);
      await page.mouse.up();
    }
  });

  test("the first task of a session does not fade in", async ({ page }) => {
    await chooseDeck(page, { tasks: [task(1, "reading")] });
    await expect(page.getByTestId("kid-deck")).toBeEnabled();
    const sampled = sampleFrames(page, "[data-testid='kid-task-transition']", 400);
    await page.getByTestId("kid-deck").click();
    expect([...new Set((await sampled).map(({ opacity }) => opacity))]).toEqual([1]);
  });

  test("under reduced motion the marks, the title and the badge are fully visible in their first frame", async ({ page }) => {
    await open(page, { tasks: [task(2, "reading"), task(3, "reading"), recall],
      attempts: [mistake(2), answered(3, "choice", { kind: "great" }), answered(5, "text", { kind: "great" })] }, true);
    const choose = (index: number) => () => page.getByTestId("kid-option").nth(index).click();
    const write = async () => { await page.getByTestId("kid-input").fill("cat"); await page.getByTestId("kid-submit").click(); };
    for (const { answer, shown, pulsing } of [
      { answer: choose(1), shown: ["kid-feedback-title", "kid-feedback-tone-icon", "kid-outcome-correct", "kid-outcome-wrong"], pulsing: [] },
      { answer: choose(0), shown: ["kid-feedback-title", "kid-feedback-tone-icon", "kid-outcome-correct"], pulsing: ["kid-outcome-correct"] },
      { answer: write, shown: ["kid-feedback-title", "kid-feedback-tone-icon"], pulsing: ["kid-feedback-tone-icon"] },
    ]) {
      await expect(page.getByTestId("kid-feedback-dock")).toHaveCount(0);
      const first = page.evaluate(() => new Promise<{ name: string; opacity: number; scale: string }[]>((resolve) => {
        const frame = () => {
          const parts = [...document.querySelectorAll<HTMLElement>("[data-testid^='kid-outcome-'], [data-testid='kid-feedback-tone-icon'], #kid-feedback-title")];
          if (parts.length === 0) { requestAnimationFrame(frame); return; }
          resolve(parts.map((part) => {
            let opacity = 1;
            for (let element: Element | null = part; element !== null; element = element.parentElement) opacity *= Number(getComputedStyle(element).opacity);
            return { name: part.dataset.testid ?? part.id, opacity, scale: getComputedStyle(part).transform };
          }));
        };
        requestAnimationFrame(frame);
      }));
      await answer();
      const parts = await first;
      expect(parts.map(({ name }) => name).sort()).toEqual(shown);
      for (const { name, opacity, scale } of parts) expect({ opacity, scale }, name).toEqual({ opacity: 1, scale: "none" });
      // The attribute stays under reduced motion; Motion leaves out the movement.
      expect(await page.locator("[data-pulse]").evaluateAll((elements) => elements.map((element) => element.getAttribute("data-testid")))).toEqual(pulsing);
      if (answer !== write) await page.getByTestId("kid-next").click();
    }
  });

  test("spelling differences stay still", async ({ page }) => {
    await open(page, { tasks: [recall], attempts: [answered(5, "text", { kind: "spelling_hint", correctText: "cat", spellingDiff: {
      given: [{ text: "c", state: "plain" }, { text: "o", state: "pill" }, { text: "t", state: "plain" }],
      expected: [{ text: "c", state: "plain" }, { text: "a", state: "pill" }, { text: "t", state: "plain" }] } })] });
    await page.getByTestId("kid-input").fill("cot");
    const sampled = sampleFrames(page, "[data-testid='kid-spelling-pill']", 1000);
    await page.getByTestId("kid-submit").click();
    expect([...new Set((await sampled).map(({ transform }) => transform))], "no frame moves a letter").toEqual(["none"]);
    const pills = page.getByTestId("kid-spelling-pill");
    await expect(pills).toHaveText(["o", "a"]);
    await expect(pills.first()).toHaveCSS("background-color", await kidTokenColor(page, "--md-sys-color-primary-container"));
    await expect(pills.last()).toHaveCSS("background-color", await kidTokenColor(page, "--kid-color-success-container"));
  });
});

/**
 * Computed transforms of the turtle icon with the given fail key, one per animation frame for `windowMs` after the
 * icon appears. Start it before the click: the wobble begins at rest and moves within the next frames.
 */
function sampleFailedIcon(page: Page, failKey: number, windowMs: number): Promise<string[]> {
  return page.evaluate(({ key, span }) => new Promise<string[]>((resolve, reject) => {
    const selector = `[data-testid='kid-sentence-audio-slow'] [data-fail-key='${key}']`;
    const started = performance.now();
    let seen: number | null = null;
    const transforms: string[] = [];
    const frame = () => {
      const icon = document.querySelector<HTMLElement>(selector);
      const now = performance.now();
      if (icon !== null) {
        seen ??= now;
        transforms.push(getComputedStyle(icon).transform);
      }
      if (seen === null && now - started > 10_000) reject(new Error(`${selector} never appeared`));
      else if (seen === null || now - seen < span) requestAnimationFrame(frame);
      else resolve(transforms);
    };
    requestAnimationFrame(frame);
  }), { key: failKey, span: windowMs });
}

// A failed manual replay (spec 2026-11-01-sentence-readback-followups §4.4) wobbles the icon of the button that failed,
// not the button: `kidListenFailWobble` rotates the icon wrapper once per fail key. Under reduced motion it stays still.
test("a failed sentence replay wobbles the turtle icon", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException("blocked", "NotAllowedError"));
  });
  const ids = { childId: "20000000-0000-4000-8000-000000000101", deckId: "20000000-0000-4000-8000-000000000102",
    sessionId: "20000000-0000-4000-8000-000000000103", deckVersionId: "20000000-0000-4000-8000-000000000104" };
  const task: TaskDto = {
    taskId: "20000000-0000-4000-8000-000000000111", sessionId: ids.sessionId, ordinal: 1, exerciseType: "lesson_gap",
    direction: null, state: "issued", remainingAssessed: 2,
    prompt: { kind: "lesson_gap", instructionPl: "Uzupełnij lukę", stemWithGap: "He ___ to school.", hint: "(go)" },
  };
  await installKidUiFixture(page, {
    ...lessonAudioFixture(ids, [task]),
    attempts: [{ attemptId: "20000000-0000-4000-8000-000000000131", taskId: task.taskId, state: "completed", modality: "text",
      taskState: "answered", stepId: "s1", receivedAt: "2026-10-31T10:00:01.000Z", completedAt: "2026-10-31T10:00:01.000Z",
      feedback: { kind: "great", correctAudioAssetId: "20000000-0000-4000-8000-000000000121" } }],
  }, { reducedMotion: false });
  await openLessonTask(page, "kid-lesson-gap");
  await page.getByTestId("kid-lesson-gap-input").fill("goes");
  await page.getByTestId("kid-lesson-check").click();
  const slow = page.getByTestId("kid-sentence-audio-slow");
  await expect(slow).toBeVisible();
  // The blocked autoplay wobbles nothing.
  await expect(page.locator("[data-audio-failed]")).toHaveCount(0);

  const moving = sampleFailedIcon(page, 1, 200);
  await slow.click();
  const transforms = await moving;
  await expect(slow).toHaveAttribute("data-audio-failed", "1");
  expect(transforms.some((transform) => transform !== "none"), `icon transforms within 200 ms: ${JSON.stringify(transforms)}`).toBe(true);

  // Reduced motion: the next failure (a new key, a fresh icon) does not move for the whole wobble length (550 ms).
  await page.emulateMedia({ reducedMotion: "reduce" });
  const still = sampleFailedIcon(page, 2, 700);
  await slow.click();
  const stillTransforms = await still;
  await expect(slow).toHaveAttribute("data-audio-failed", "2");
  expect(stillTransforms.length).toBeGreaterThan(0);
  expect(stillTransforms.every((transform) => transform === "none"), `icon transforms under reduced motion: ${JSON.stringify(stillTransforms)}`).toBe(true);
});

// A child often taps twice. The second tap lands on whatever has just replaced the tapped control, so it must
// neither answer the next task nor skip a screen (`useTapGuard`, 500 ms). Raw touches, not `locator.tap()`:
// a locator waits for the guard to end, a finger does not.
test.describe("a double tap acts once", () => {
  test.use({ isMobile: true, hasTouch: true });
  const uid = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const options = ["chomik", "królik", "papuga"].map((text, index) => ({ id: uid(100 + index), text }));
  const base = { sessionId: uid(3), ordinal: 1, state: "issued", remainingAssessed: 5 } as const;
  const reading = (n: number): TaskDto => ({ ...base, taskId: uid(n), exerciseType: "reading", direction: "target_to_source",
    prompt: { kind: "reading", text: "hamster", options } });
  const exposure = (n: number): TaskDto => ({ ...base, taskId: uid(n), exerciseType: "exposure", direction: null,
    prompt: { kind: "exposure", source: "królik", target: "rabbit", example: "The rabbit is eating a carrot.",
      audioAssetId: uid(900), exampleAudioAssetId: null, imageAssetId: null, visualType: "none" } });
  const recall: TaskDto = { ...base, taskId: uid(10), exerciseType: "recall", direction: "source_to_target",
    prompt: { kind: "recall", prompt: "królik" } };
  const wrong = (n: number, taskState: "answered" | "issued" = "answered"): AttemptDto => ({ attemptId: uid(200 + n), taskId: uid(n),
    state: "completed", modality: "choice", taskState, stepId: "s1", receivedAt: "2026-12-23T10:00:01.000Z",
    completedAt: "2026-12-23T10:00:02.000Z", feedback: { kind: "incorrect", correctText: "chomik" } });

  const summary: SessionSummaryDto = { sessionId: uid(3), state: "completed", tasksIssued: 1, assessedTasksIssued: 1,
    endedAt: "2026-12-23T10:05:00.000Z", independentSuccesses: { recall: 0, spelling: 0 }, practiceItems: [] };

  /** Opens the profile screen; `sent` lists the task ids of every answer and closed presentation. */
  async function boot(page: Page, fixture: Partial<KidUiFixture>): Promise<string[]> {
    const sent: string[] = [];
    page.on("request", (request) => {
      const taskId = /\/tasks\/([^/]+)\/(?:attempts|complete-presentation)$/.exec(new URL(request.url()).pathname)?.[1];
      if (request.method() === "POST" && taskId !== undefined) sent.push(taskId);
    });
    await installKidUiFixture(page, {
      profiles: ["Ola", "Jan", "Ewa", "Iga"].map((displayName, index) => ({ childId: uid(index === 0 ? 1 : 30 + index), displayName,
        avatarKey: "fox", recordingMode: "hold" })),
      decks: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ deckId: uid(20 + n), title: `Zwierzęta ${n}`, itemCount: 12, independentlyRecalledCount: 5, testDate: null,
        recommended: false, mockTestAvailable: false, activeSession: null })),
      session: { mode: "training", sessionId: uid(3), childId: uid(1), deckId: uid(21), deckVersionId: uid(5), policyId: "default",
        microphoneEnabled: false, state: "active", taskBudget: 8, tasksIssued: 1, assessedTasksIssued: 1,
        startedAt: "2026-12-23T10:00:00.000Z", resumed: false },
      tasks: [], uiAudio: { ready: true, assets: {} }, ...fixture,
    }, { reducedMotion: false });
    await page.goto("/");
    return sent;
  }
  async function enter(page: Page): Promise<void> {
    await page.getByTestId("kid-profile").first().tap();
    await page.getByTestId("kid-deck").first().tap();
    await expect(page.getByTestId("kid-exercise")).toBeVisible();
  }
  /** Two raw touches of the same point (the middle of `target` by default); the final wait lets a wrongly accepted second one take effect. */
  async function doubleTap(page: Page, target: Locator, gap: number, position?: { x?: number; y?: number }): Promise<{ x: number; y: number }> {
    await target.tap({ trial: true });
    const box = (await target.boundingBox())!;
    const point = [box.x + (position?.x ?? box.width / 2), box.y + (position?.y ?? box.height / 2)] as const;
    await page.touchscreen.tap(...point);
    await page.waitForTimeout(gap);
    await page.touchscreen.tap(...point);
    await page.waitForTimeout(900);
    return { x: point[0], y: point[1] };
  }
  const currentTask = (page: Page) => page.locator("main[data-task-id]");

  // `profile`: a spot on a profile card where the deck list then shows a start button.
  for (const { viewport, profile } of [
    { viewport: { width: 844, height: 390 }, profile: { index: 3, position: { x: 222, y: 27 } } },
    { viewport: { width: 390, height: 844 }, profile: { index: 1, position: { x: 137, y: 161 } } },
  ]) {
    for (const gap of [180, 350]) {
      test.describe(`${viewport.width}x${viewport.height}, ${gap} ms apart`, () => {
        test.use({ viewport });

        test("„Dalej” does not answer the next task", async ({ page }) => {
          const sent = await boot(page, { tasks: [reading(4), reading(6), reading(7)], attempts: [wrong(4), wrong(6)] });
          await enter(page);
          await page.getByTestId("kid-option").nth(1).tap();
          await doubleTap(page, page.getByTestId("kid-next"), gap);
          await expect(currentTask(page)).toHaveAttribute("data-task-id", uid(6));
          expect(sent).toEqual([uid(4)]);
          // The first deliberate touch of the new task still answers it.
          await page.getByTestId("kid-option").nth(1).tap();
          await expect(page.getByTestId("kid-feedback-dock")).toBeVisible();
          expect(sent).toEqual([uid(4), uid(6)]);
        });

        test("an answer option does not skip its own result", async ({ page }) => {
          const sent = await boot(page, { tasks: [reading(4), reading(6)], attempts: [wrong(4), wrong(6)] });
          await enter(page);
          await doubleTap(page, page.getByTestId("kid-option").nth(2), gap);
          await expect(currentTask(page)).toHaveAttribute("data-task-id", uid(4));
          await expect(page.getByTestId("kid-feedback-dock")).toBeVisible();
          expect(sent).toEqual([uid(4)]);
        });

        test("„Rozumiem” does not skip the next new word", async ({ page }) => {
          const sent = await boot(page, { tasks: [exposure(4), exposure(6), reading(7)],
            presentation: { taskId: uid(4), state: "completed", completedAt: "2026-12-23T10:00:02.000Z" } });
          await enter(page);
          await doubleTap(page, page.getByTestId("kid-done"), gap);
          await expect(currentTask(page)).toHaveAttribute("data-task-id", uid(6));
          expect(sent).toEqual([uid(4)]);
        });

        // The same guard behind the other actions: the longer gap alone is enough.
        if (gap < 350) return;

        test("„Spróbuj jeszcze raz” does not answer the reopened task", async ({ page }) => {
          const sent = await boot(page, { tasks: [reading(4), reading(6)], attempts: [wrong(4, "issued"), wrong(4)] });
          await enter(page);
          await page.getByTestId("kid-option").nth(1).tap();
          await doubleTap(page, page.getByTestId("kid-next"), gap);
          await expect(page.getByTestId("kid-feedback-dock")).toHaveCount(0);
          await expect(currentTask(page)).toHaveAttribute("data-task-id", uid(4));
          // The focus left with the result panel: it returns to the instruction, not to the page itself.
          await expect(page.getByTestId("kid-instruction-text")).toBeFocused();
          expect(sent).toEqual([uid(4)]);
        });

        // Upright, nothing takes the place of this button; on its side „Pokaż odpowiedź” reaches under its lower edge.
        if (viewport.width > viewport.height) test("„Popraw odpowiedź” opens the correction and does not press „Pokaż odpowiedź” in its place", async ({ page }) => {
          const calculation: TaskDto = { ...base, taskId: uid(11), exerciseType: "lesson_calculation", direction: null,
            prompt: { kind: "lesson_calculation", instructionPl: "Oblicz i wpisz wynik.", prompt: "Ile to jest 12 · 5?" } };
          const sent = await boot(page, { tasks: [calculation, reading(6)], attempts: [
            { ...wrong(11, "issued"), modality: "text", feedback: { kind: "lesson_hint", hintPl: "Sprawdź mnożenie." } }, wrong(11)] });
          await enter(page);
          await page.getByTestId("kid-lesson-input").fill("50");
          await page.getByTestId("kid-lesson-check").tap();
          await expectDockSettled(page);
          const point = await doubleTap(page, page.getByTestId("kid-next"), gap, { x: 412, y: 50 });
          const solution = (await page.getByTestId("kid-not-remember").boundingBox())!;
          expect(point.x > solution.x && point.x < solution.x + solution.width && point.y > solution.y, "the finger is over „Pokaż odpowiedź”").toBe(true);
          await expect(page.getByTestId("kid-correction-hint")).toHaveText("Wskazówka: Sprawdź mnożenie.");
          await expect(page.getByTestId("kid-lesson-input")).toHaveValue("50");
          expect(sent).toEqual([uid(11)]);
        });

        test("„Nie pamiętam” keeps the revealed word and the focus on its action", async ({ page }) => {
          const sent = await boot(page, { tasks: [recall, reading(6)], disclosure: { taskId: uid(10), stepId: "hint", kind: "hint", reveal: { target: "rabbit" } } });
          await enter(page);
          const point = await doubleTap(page, page.getByTestId("kid-not-remember"), gap);
          await expect(page.getByTestId("kid-reveal")).toBeVisible();
          const confirm = (await page.getByTestId("kid-next").boundingBox())!;
          if (viewport.height > viewport.width) expect(point.x > confirm.x && point.x < confirm.x + confirm.width && point.y > confirm.y && point.y < confirm.y + confirm.height, "the finger is over „Rozumiem”").toBe(true);
          expect(sent, "the second tap confirmed nothing").toEqual([]);
          await expect(page.getByTestId("kid-next")).toBeFocused();
        });

        test("„Koniec” keeps its question open and „Ćwiczę dalej” does not act on the task below", async ({ page }) => {
          const sent = await boot(page, { tasks: [exposure(4), exposure(6)],
            presentation: { taskId: uid(4), state: "completed", completedAt: "2026-12-23T10:00:02.000Z" } });
          await enter(page);
          await doubleTap(page, page.getByTestId("kid-end"), gap);
          await expect(page.getByTestId("kid-end-confirm")).toBeVisible();
          // The second tap must not go through the modal to the header and take the focus there.
          await expect(page.getByTestId("kid-end-continue")).toBeFocused();
          await doubleTap(page, page.getByTestId("kid-end-continue"), gap);
          await expect(page.getByTestId("kid-end-confirm")).toHaveCount(0);
          expect(sent).toEqual([]);
        });

        test("the last „Dalej” keeps the summary on screen", async ({ page }) => {
          // One profile and a long list: „Wybierz zestaw” sticks to the bottom, right where „Dalej” was.
          await boot(page, { tasks: [reading(4)], attempts: [wrong(4)], profiles: [{ childId: uid(1), displayName: "Ola", avatarKey: "fox", recordingMode: "hold" }],
            summary: { ...summary, practiceItems: Array.from({ length: 12 }, (_, index) => ({ itemId: uid(300 + index), target: "rabbit", skills: ["recall"] })) } });
          await enter(page);
          let deckReads = 0;
          page.on("request", (request) => { if (request.url().includes("/kid/decks")) deckReads += 1; });
          await page.getByTestId("kid-option").nth(1).tap();
          const tap = await doubleTap(page, page.getByTestId("kid-next"), gap);
          await expect(page.getByTestId("kid-summary")).toBeVisible();
          const again = (await page.getByTestId("kid-choose-deck").boundingBox())!;
          expect(tap.x > again.x && tap.x < again.x + again.width && tap.y > again.y && tap.y < again.y + again.height, "„Wybierz zestaw” is under the finger").toBe(true);
          expect(deckReads, "the deck list did not open from the summary").toBe(0);
          await page.getByTestId("kid-choose-deck").tap();
          await expect.poll(() => deckReads, { message: "a deliberate tap opens it" }).toBe(1);
        });

        test("„Zakończ naukę” on the deck list keeps its question open, and „Zakończ” keeps the summary on screen", async ({ page }) => {
          const card = { itemCount: 12, independentlyRecalledCount: 5, testDate: null, recommended: true, mockTestAvailable: true };
          const decks: KidDeckDto[] = [
            { ...card, deckId: uid(21), title: "Zwierzęta 1", activeSession: { sessionId: uid(3), mode: "training" } },
            { ...card, deckId: uid(22), title: "Zwierzęta 2", activeSession: null },
          ];
          await boot(page, { decks, tasks: [reading(4)], summary });
          let ends = 0;
          let sessions = 0;
          page.on("request", (request) => {
            if (request.method() !== "POST") return;
            if (request.url().endsWith("/end")) ends += 1;
            if (request.url().endsWith("/kid/sessions")) sessions += 1;
          });
          await page.getByTestId("kid-profile").first().tap();
          await doubleTap(page, page.getByTestId("kid-end-active-session"), gap);
          await expect(page.getByTestId("kid-end-confirm")).toBeVisible();
          expect([ends, sessions]).toEqual([0, 0]);
          let deckReads = 0;
          page.on("request", (request) => { if (request.url().includes("/kid/decks")) deckReads += 1; });
          await doubleTap(page, page.getByTestId("kid-end-confirm-end"), gap);
          await expect(page.getByTestId("kid-summary")).toBeVisible();
          expect([ends, sessions, deckReads]).toEqual([1, 0, 0]);
        });

        test("a row starts one session and does not answer its first task", async ({ page }) => {
          const sent = await boot(page, { tasks: [reading(4), reading(6)], attempts: [wrong(4)] });
          let sessions = 0;
          page.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith("/kid/sessions")) sessions += 1; });
          await page.getByTestId("kid-profile").first().tap();
          await doubleTap(page, page.getByTestId("kid-deck-title").nth(1), gap);
          await expect(currentTask(page)).toHaveAttribute("data-task-id", uid(4));
          expect(sessions).toBe(1);
          expect(sent).toEqual([]);
        });

        test("a profile does not start a deck", async ({ page }) => {
          await boot(page, { tasks: [reading(4)] });
          await doubleTap(page, page.getByTestId("kid-profile").nth(profile.index), gap, profile.position);
          await expect(page.getByTestId("kid-deck-screen")).toBeVisible();
          await expect(currentTask(page)).toHaveCount(0);
        });
      });
    }
  }
});
