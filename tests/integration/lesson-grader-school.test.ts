import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  authorizeDisclosure,
  completePresentation,
  createChild,
  createServices,
  dictateLessonAnswer,
  endSession,
  FakeDictationSttProvider,
  fakeLessonSpeechDeps,
  FakeAnswerGrader,
  getLessonMockTestReport,
  lessonObjectiveProgress,
  nextTask,
  readAttempt,
  readLessonMockTestSummary,
  schema,
  startSession,
  submitAttempt,
} from "@learning/server/testing";
import { loadLessonPlanningSnapshot } from "../../packages/server/src/modules/learning/lessons/lesson-sessions";
import { messages, type TaskDto } from "@learning/contracts";
import { buildTestServices, testDatabase, truncateCoreTables } from "./helpers";
import { SCHOOL_OBJECTIVE_ID, seedSchoolDeck as seedSchoolDeckFixture, type SchoolDeckOptions } from "../fixtures/school-world";

/**
 * Etap 2: ocena dwuwymiarowa odpowiedzi otwartej szkoły na prawdziwej ścieżce
 * prób (fake grader): wiedza steruje wynikiem, precyzja ląduje w szczegółach
 * oceny i w raporcie rodzica; werdykt zapisuje się do cache `lesson_verdicts`
 * z wersją `fake-school-grader-v3` (prefiks klucza cache `wersja:hash`).
 */

const { db, pool } = testDatabase();

beforeEach(async () => {
  await truncateCoreTables();
  await pool.query(`truncate learning_app.child_objective_progress, learning_app.lesson_verdicts,
    learning_app.revision_assets, learning_app.media_assets, learning_app.item_revision_skills,
    learning_app.item_revisions, learning_app.skill_versions, learning_app.learning_items,
    learning_app.deck_versions, learning_app.decks cascade`);
});
afterAll(() => pool.end());

const OBJECTIVE_ID = SCHOOL_OBJECTIVE_ID;
const seedSchoolDeck = (childId: string, options?: SchoolDeckOptions) => seedSchoolDeckFixture(pool, childId, options);

type AnyServices = ReturnType<typeof createServices>;

/** Cisza WAV PCM 16 kHz mono w pamięci — dla fake STT liczy się tylko poprawny kontener. */
function wavBytes(seconds: number): Uint8Array {
  const dataBytes = Math.round(seconds * 16_000) * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string) => [...text].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)));
  ascii(0, "RIFF"); view.setUint32(4, 36 + dataBytes, true); ascii(8, "WAVE"); ascii(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true); view.setUint32(28, 32_000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  ascii(36, "data"); view.setUint32(40, dataBytes, true);
  return bytes;
}

function makeServices(grader?: FakeAnswerGrader): AnyServices {
  const { services: base, clock } = buildTestServices();
  return createServices({
    db: (base as unknown as { db: Parameters<typeof createServices>[0]["db"] }).db,
    clock,
    ...(grader ? { grader: { provider: grader, maxCallsPerSession: 20, timeoutMs: 8000 } } : {}),
  });
}

/**
 * Dochodzi do zadania otwartego, awansując poprawnie przez wcześniejsze etapy
 * (klucz z bazy, jak w lesson-grader.test). Plan sesji jest zamrażany na starcie,
 * więc nowy cel przechodzi etapy w kolejnych sesjach — helper startuje następne
 * sesje aż do wydania zadania otwartego.
 */
async function reachOpenTask(services: AnyServices, childId: string, deckId: string, microphoneEnabled = false): Promise<TaskDto> {
  // Zadanie otwarte (etap independent) plan wydaje jako należne sprawdzenie:
  // seedujemy postęp z przeszłym terminem powtórki.
  await pool.query(
    `insert into learning_app.child_objective_progress
       (child_id, subject_id, objective_id, topic_id, status, streak, next_review_at, projection_version)
     values ($1, 'school', $2, 'dynamic', 'needs_confirmation', 3, '2000-01-01T00:00:00Z', 'proj-1')
     on conflict do nothing`,
    [childId, OBJECTIVE_ID],
  );
  for (let s = 0; s < 5; s++) {
    const session = await startSession(services, { childId, deckId, microphoneEnabled });
    for (let i = 0; i < 40; i++) {
      const task = await nextTask(services, session.sessionId);
      if (task === null) break;
      if (task.exerciseType === "lesson_open_answer") return task;
      if (task.exerciseType === "lesson_card") {
        await completePresentation(services, { taskId: task.taskId });
        continue;
      }
      const rows = await pool.query<{ answerKey: Record<string, unknown> }>(
        `select answer_key as "answerKey" from learning_app.session_tasks where id = $1`,
        [task.taskId],
      );
      const key = rows.rows[0]!.answerKey;
      if (task.exerciseType === "lesson_choice") {
        await submitAttempt(services, { taskId: task.taskId, clientAttemptId: randomUUID(), modality: "choice", optionId: key.correctOptionId as string });
      } else {
        await submitAttempt(services, { taskId: task.taskId, clientAttemptId: randomUUID(), modality: "text", text: key.answer as string });
      }
    }
  }
  throw new Error("open task not reached");
}

describe("ocena szkolna dwuwymiarowa (integracja)", () => {
  it("parafraza ze wszystkimi elementami: wiedza correct, precyzja w details i raporcie; werdykt v3 w cache", async () => {
    const grader = new FakeAnswerGrader();
    const { services: base, clock } = buildTestServices();
    const services = createServices({
      db: (base as unknown as { db: Parameters<typeof createServices>[0]["db"] }).db,
      clock,
      grader: { provider: grader, maxCallsPerSession: 20, timeoutMs: 8000 },
    });
    const child = await createChild(services, { displayName: "Szkolny", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(child.id);

    const session = await startSession(services, { childId: child.id, deckId, microphoneEnabled: false, mode: "mock_test" });
    let openTask: TaskDto | null = null;
    for (let i = 0; i < 10 && !openTask; i++) {
      const task = await nextTask(services, session.sessionId);
      if (task === null) break;
      if (task.exerciseType === "lesson_open_answer") openTask = task;
      else if (task.exerciseType === "lesson_card") await completePresentation(services, { taskId: task.taskId });
      else await submitAttempt(services, { taskId: task.taskId, clientAttemptId: randomUUID(), modality: "skip" });
    }
    expect(openTask).not.toBeNull();

    // Parafraza (nie dokładny wzorzec): dopasowanie deterministyczne nie trafia,
    // więc ocenia fake grader po elementach wymaganych.
    const result = await submitAttempt(services, {
      taskId: openTask!.taskId,
      clientAttemptId: randomUUID(),
      modality: "text",
      text: "Roślina wytwarza cukry, bo wykorzystuje światło.",
    });
    // Kartkówka nie pokazuje feedbacku w trakcie — ocena jest w bazie i raporcie.
    expect(result.feedback).toBeNull();
    expect(grader.requests.some((r) => r.school !== undefined)).toBe(true);
    expect(grader.requests.find((r) => r.school)?.school?.requiredElements).toHaveLength(2);

    const verdicts = await pool.query<{ prompt_version: string; precision: string | null; verdict: string }>(
      "select split_part(prompt_version, ':', 1) as prompt_version, precision, verdict from learning_app.lesson_verdicts",
    );
    expect(verdicts.rows).toHaveLength(1);
    expect(verdicts.rows[0]!.prompt_version).toBe("fake-school-grader-v3");
    expect(verdicts.rows[0]!.precision).toBe("concise");
    expect(verdicts.rows[0]!.verdict).toBe("correct");

    const assessments = await pool.query<{ outcome: string; details: { knowledge?: string; precision?: string } }>(
      "select outcome, details from learning_app.assessments where child_id = $1 and details ? 'knowledge'",
      [child.id],
    );
    expect(assessments.rows).toHaveLength(1);
    expect(assessments.rows[0]!.outcome).toBe("correct");
    expect(assessments.rows[0]!.details.knowledge).toBe("correct");

    const progress = await lessonObjectiveProgress(services, deckId, child.id);
    expect(progress[0]!.school?.knowledge.correct).toBe(1);
    expect(progress[0]!.school?.precision.concise).toBe(1);
    expect(progress[0]!.school?.recentAnswers[0]?.text).toContain("wytwarza cukry");
  });

  it("zwykła sesja: odpowiedź częściowa NIE ujawnia wzorca — podpowiedź z szablonu, errorCategory w details (K2/W9)", async () => {
    const grader = new FakeAnswerGrader();
    const { services: base, clock } = buildTestServices();
    const services = createServices({
      db: (base as unknown as { db: Parameters<typeof createServices>[0]["db"] }).db,
      clock,
      grader: { provider: grader, maxCallsPerSession: 20, timeoutMs: 8000 },
    });
    const child = await createChild(services, { displayName: "Częściowy", avatarKey: "fox" });
    const { deckId } = await seedSchoolDeck(child.id);

    const openTask = await reachOpenTask(services, child.id, deckId);

    // Tylko element e1 (brak światła) → partial u fake gradera.
    const result = await submitAttempt(services, {
      taskId: openTask!.taskId,
      clientAttemptId: randomUUID(),
      modality: "text",
      text: "Roślina wytwarza cukry z wody.",
    });
    expect(result.feedback).not.toBeNull();
    expect(result.feedback!.kind).toBe("lesson_hint");
    // K2: feedback nie niesie odpowiedzi wzorcowej ani jej fragmentów.
    expect(result.feedback!.correctText).toBeUndefined();
    expect(result.feedback!.hintPl).toContain("Dobra część odpowiedzi");
    expect(result.feedback!.hintPl).not.toContain("dwutlenku");
    // Typowe błędy zatwierdzone przez rodzica dochodzą do modelu (prywatny klucz zadania).
    expect(grader.requests.at(-1)?.school?.commonErrors).toEqual(["Fotosynteza to oddychanie rośliny."]);
    // „Topic” to tytuł tematu, nie celu (ten sam wariant promptu dla wpisów cache).
    expect(grader.requests.at(-1)?.topicTitle).toBe("Rośliny");
    // Nic nie zostało ujawnione, więc odpowiedź celu nie jest oznaczona jako wyeksponowana.
    const exposed = await pool.query(`select count(*)::int as count from learning_app.event_exposures x
      join learning_app.learning_events e on e.id = x.event_id where e.task_id = $1 and e.kind = 'feedback_issued'`, [openTask!.taskId]);
    expect(exposed.rows[0]!.count).toBe(0);

    const assessments = await pool.query<{ outcome: string; details: { knowledge?: string; errorCategory?: string; missingElementIds?: string[] } }>(
      "select outcome, details from learning_app.assessments where child_id = $1 and details ? 'knowledge'",
      [child.id],
    );
    expect(assessments.rows).toHaveLength(1);
    expect(assessments.rows[0]!.outcome).toBe("incorrect");
    expect(assessments.rows[0]!.details.knowledge).toBe("partial");
    expect(assessments.rows[0]!.details.errorCategory).toBe("missing_element");
    expect(assessments.rows[0]!.details.missingElementIds).toEqual(["e2"]);
  });

  it("rozwlekła, lecz poprawna odpowiedź zalicza wiedzę (precyzja nie obniża wiedzy)", async () => {
    const services = makeServices(new FakeAnswerGrader());
    const child = await createChild(services, { displayName: "Rozwlekły", avatarKey: "cat" });
    const { deckId } = await seedSchoolDeck(child.id);
    const openTask = await reachOpenTask(services, child.id, deckId);

    // >200 znaków dygresji → fake daje precyzję verbose, ale oba elementy są trafione.
    const verboseAnswer =
      "Roślina wytwarza cukry, bo wykorzystuje światło. " +
      "W ogóle rośliny są bardzo ciekawe i rosną w ogrodzie mojej babci, a wczoraj padał deszcz " +
      "i widziałem tęczę, a potem grałem w piłkę z kolegami na podwórku aż do wieczora i było super.";
    const result = await submitAttempt(services, {
      taskId: openTask.taskId,
      clientAttemptId: randomUUID(),
      modality: "text",
      text: verboseAnswer,
    });
    expect(result.feedback!.kind).toBe("great");

    const assessments = await pool.query<{ outcome: string; details: { knowledge?: string; precision?: string } }>(
      "select outcome, details from learning_app.assessments where child_id = $1 and details ? 'knowledge'",
      [child.id],
    );
    expect(assessments.rows).toHaveLength(1);
    expect(assessments.rows[0]!.outcome).toBe("correct");
    expect(assessments.rows[0]!.details.knowledge).toBe("correct");
    expect(assessments.rows[0]!.details.precision).toBe("verbose");
  });

  it("forma one_sentence ogranicza precyzję tej próby, ale cache trzyma precyzję modelu", async () => {
    const services = makeServices(new FakeAnswerGrader());
    const child = await createChild(services, { displayName: "Dwuzdaniowy", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(child.id, { expectedForm: "one_sentence" });
    const openTask = await reachOpenTask(services, child.id, deckId);

    // Oba elementy trafione, krótko (fake: concise), ale w dwóch zdaniach.
    const result = await submitAttempt(services, {
      taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "text",
      text: "Roślina wytwarza cukry. Roślina wykorzystuje światło.",
    });
    expect(result.feedback!.kind).toBe("great");
    const assessment = await pool.query<{ details: { knowledge?: string; precision?: string; formOk?: boolean } }>(
      "select details from learning_app.assessments where child_id = $1 and details ? 'knowledge'", [child.id]);
    expect(assessment.rows[0]!.details).toMatchObject({ knowledge: "correct", precision: "verbose", formOk: false });
    // Inny zapis tej samej odpowiedzi (jedno zdanie) może trafić w ten sam wpis cache — nie może dziedziczyć klamry.
    const cached = await pool.query<{ precision: string }>("select precision from learning_app.lesson_verdicts");
    expect(cached.rows.map((row) => row.precision)).toEqual(["concise"]);
  });

  it("forma one_sentence ogranicza precyzję także przy dokładnym dopasowaniu wariantu", async () => {
    const services = makeServices(new FakeAnswerGrader());
    const child = await createChild(services, { displayName: "Dokładny", avatarKey: "owl" });
    const twoSentences = "Roślina wytwarza cukry. Roślina wykorzystuje światło.";
    const { deckId } = await seedSchoolDeck(child.id, { expectedForm: "one_sentence", openAcceptedAnswers: [twoSentences] });
    const openTask = await reachOpenTask(services, child.id, deckId);

    const result = await submitAttempt(services, {
      taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "text", text: twoSentences,
    });
    expect(result.feedback!.kind).toBe("great");
    const assessment = await pool.query<{ outcome: string; details: Record<string, unknown> }>(
      "select outcome, details from learning_app.assessments where child_id = $1 and details ? 'knowledge'", [child.id]);
    expect(assessment.rows[0]!.outcome).toBe("correct");
    expect(assessment.rows[0]!.details).toMatchObject({
      verdict: "exact", knowledge: "correct", precision: "verbose", formOk: false, expectedForm: "one_sentence",
    });
    // Dokładne dopasowanie nie woła modelu, więc nie ma wpisu cache.
    const verdicts = await pool.query<{ n: number }>("select count(*)::int as n from learning_app.lesson_verdicts");
    expect(verdicts.rows[0]!.n).toBe(0);
  });

  it("kategoria błędu w cache jest ta sama co w ocenie (incorrect bez błędnych stwierdzeń = incomplete)", async () => {
    const services = makeServices(new FakeAnswerGrader());
    const child = await createChild(services, { displayName: "Niepełny", avatarKey: "cat" });
    const { deckId } = await seedSchoolDeck(child.id);
    const openTask = await reachOpenTask(services, child.id, deckId);
    await submitAttempt(services, { taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "text", text: "Nie wiem, coś o liściach." });
    const assessment = await pool.query<{ details: { knowledge?: string; errorCategory?: string } }>(
      "select details from learning_app.assessments where child_id = $1 and details ? 'knowledge'", [child.id]);
    expect(assessment.rows[0]!.details).toMatchObject({ knowledge: "incorrect", errorCategory: "incomplete" });
    const cached = await pool.query<{ error_category: string }>("select error_category from learning_app.lesson_verdicts");
    expect(cached.rows.map((row) => row.error_category)).toEqual(["incomplete"]);
  });

  it("bez skonfigurowanego gradera odpowiedź otwarta jest nieoceniona, bez kary", async () => {
    const services = makeServices(undefined);
    const child = await createChild(services, { displayName: "BezGradera", avatarKey: "dog" });
    const { deckId } = await seedSchoolDeck(child.id);
    const openTask = await reachOpenTask(services, child.id, deckId);

    const result = await submitAttempt(services, {
      taskId: openTask.taskId,
      clientAttemptId: randomUUID(),
      modality: "text",
      text: "Roślina robi cukry ze światła i wody.",
    });
    expect(result.feedback!.kind).toBe("not_assessed");

    const assessments = await pool.query<{ outcome: string }>(
      "select outcome from learning_app.assessments where child_id = $1 and details->>'objectiveId' = $2",
      [child.id, OBJECTIVE_ID],
    );
    expect(assessments.rows.length).toBeGreaterThan(0);
    expect(assessments.rows.every((r) => r.outcome !== "incorrect")).toBe(true);
    const verdicts = await pool.query("select count(*)::int as n from learning_app.lesson_verdicts");
    expect((verdicts.rows[0] as { n: number }).n).toBe(0);
  });
});

describe("jedna poprawka odpowiedzi otwartej (integracja)", () => {
  const partialAnswer = "Roślina wytwarza cukry z wody.";
  const fullAnswer = "Roślina wytwarza cukry z wody, bo wykorzystuje światło.";
  const answer = (services: AnyServices, taskId: string, text: string) =>
    submitAttempt(services, { taskId, clientAttemptId: randomUUID(), modality: "text", text });

  async function openWithPartial(grader: FakeAnswerGrader = new FakeAnswerGrader()) {
    const services = makeServices(grader);
    const child = await createChild(services, { displayName: "Poprawia", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(child.id, { secondObjective: true });
    const openTask = await reachOpenTask(services, child.id, deckId);
    const first = await answer(services, openTask.taskId, partialAnswer);
    expect(first).toMatchObject({ taskState: "issued", feedback: { kind: "lesson_hint" } });
    return { services, child, deckId, openTask, first };
  }
  const taskAssessments = async (taskId: string) => (await pool.query<{ outcome: string; independent: boolean; details: Record<string, unknown> }>(
    `select a.outcome, a.independent, a.details from learning_app.assessments a
       join learning_app.attempts t on t.id = a.attempt_id where t.task_id = $1 order by t.attempt_number`, [taskId])).rows;

  const feedbackExposures = async (taskId: string) => (await pool.query<{ n: number }>(`select count(*)::int as n from learning_app.event_exposures x
    join learning_app.learning_events e on e.id = x.event_id where e.task_id = $1 and e.kind = 'feedback_issued' and e.sealed`, [taskId])).rows[0]!.n;

  it("bez wolnego wywołania gradera pierwszy błąd od razu kończy zadanie i pokazuje rozwiązanie", async () => {
    const { services: base, clock } = buildTestServices();
    const services = createServices({
      db: (base as unknown as { db: Parameters<typeof createServices>[0]["db"] }).db,
      clock,
      grader: { provider: new FakeAnswerGrader(), maxCallsPerSession: 1, timeoutMs: 8000 },
    });
    const child = await createChild(services, { displayName: "Bez zapasu", avatarKey: "cat" });
    const { deckId } = await seedSchoolDeck(child.id, { secondObjective: true });
    const openTask = await reachOpenTask(services, child.id, deckId);
    const only = await answer(services, openTask.taskId, partialAnswer);
    // zamknięte zadanie: bez prośby o poprawkę i bez powtórzenia odpowiedzi dziecka (stoi w polu)
    expect(only).toMatchObject({ taskState: "answered" });
    expect(only.feedback).toEqual({ kind: "lesson_hint", hintPl: messages.kid.lessonCompareAnswer, correctText: expect.stringMatching(/światł/i) });
    expect(await feedbackExposures(openTask.taskId)).toBe(1);
    expect(await taskAssessments(openTask.taskId)).toHaveLength(1);
  });

  /** Wysyła odpowiedź i zatrzymuje jej ocenę, aż test wywoła `release`. */
  async function answerHeld(services: AnyServices, grader: FakeAnswerGrader, taskId: string, text: string) {
    const calls = grader.callCount;
    const grade = grader.grade.bind(grader);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    grader.grade = async (...args) => { const verdict = grade(...args); await gate; return verdict; };
    const answering = answer(services, taskId, text);
    await expect.poll(() => grader.callCount, { timeout: 10_000 }).toBe(calls + 1);
    return { answering, release };
  }

  it("odświeżenie w trakcie oceny pierwszej odpowiedzi oddaje tę próbę i jej tekst, a poprawka zostaje", async () => {
    const grader = new FakeAnswerGrader();
    const services = makeServices(grader);
    const child = await createChild(services, { displayName: "Odświeża", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(child.id, { secondObjective: true });
    const openTask = await reachOpenTask(services, child.id, deckId);
    const { answering, release } = await answerHeld(services, grader, openTask.taskId, partialAnswer);

    const resumed = (await nextTask(services, openTask.sessionId))!;
    expect(resumed).toEqual({ ...openTask, pendingAttemptId: expect.any(String), pendingAnswer: { text: partialAnswer } });
    expect(await readAttempt(services, resumed.pendingAttemptId!)).toMatchObject({ state: "processing", feedback: null });
    release();
    await answering;
    expect(await readAttempt(services, resumed.pendingAttemptId!)).toMatchObject({ state: "completed", taskState: "issued", feedback: { kind: "lesson_hint" } });
    expect(await answer(services, openTask.taskId, fullAnswer)).toMatchObject({ taskState: "answered", feedback: { kind: "great" } });
    expect(await taskAssessments(openTask.taskId)).toMatchObject([{ outcome: "incorrect", independent: true }, { outcome: "correct", independent: false }]);
  });

  it("odświeżenie w trakcie oceny poprawki oddaje podpowiedź i próbę, której wynik dziecko zobaczy", async () => {
    const grader = new FakeAnswerGrader();
    const { services, openTask, first } = await openWithPartial(grader);
    const { answering, release } = await answerHeld(services, grader, openTask.taskId, fullAnswer);

    const resumed = (await nextTask(services, openTask.sessionId))!;
    expect(resumed).toEqual({ ...openTask, pendingAttemptId: expect.any(String), pendingAnswer: { text: fullAnswer },
      correction: { hintPl: first.feedback!.hintPl, answer: partialAnswer, text: fullAnswer } });
    release();
    await answering;
    expect(await readAttempt(services, resumed.pendingAttemptId!)).toMatchObject({ state: "completed", taskState: "answered", feedback: { kind: "great" } });
    expect(await taskAssessments(openTask.taskId)).toHaveLength(2);
  });

  it("poprawka jest wspomagana, zamyka zadanie i nie zmienia pierwszego wyniku w raportach", async () => {
    const { services, child, deckId, openTask, first } = await openWithPartial();
    const before = await lessonObjectiveProgress(services, deckId, child.id);
    expect(before[0]!.school!.knowledge).toMatchObject({ partial: 1 });

    // wznowienie pokazuje to samo zadanie z podpowiedzią i tekstem dziecka, nie nowe i bez rozwiązania
    const resumed = (await nextTask(services, openTask.sessionId))!;
    expect(resumed).toEqual({ ...openTask, correction: { hintPl: first.feedback!.hintPl, answer: partialAnswer, text: partialAnswer } });
    expect(await feedbackExposures(openTask.taskId)).toBe(0);
    const second = await answer(services, openTask.taskId, fullAnswer);
    expect(second).toMatchObject({ taskState: "answered", feedback: { kind: "great" } });
    await expect(answer(services, openTask.taskId, fullAnswer)).rejects.toMatchObject({ code: "conflict" });

    // plan dalszej sesji widzi pierwszy wynik, nie poprawkę
    const row = (await db.select().from(schema.learningSessions)).find((session) => session.id === openTask.sessionId)!;
    const snapshot = await db.transaction((tx) => loadLessonPlanningSnapshot(services, tx, row, new Date()));
    expect(snapshot!.sessionHistory.find((task) => task.exerciseType === "lesson_open_answer")!.outcome).toBe("incorrect");

    const rows = await taskAssessments(openTask.taskId);
    expect(rows.map((row) => [row.outcome, row.independent])).toEqual([["incorrect", expect.any(Boolean)], ["correct", false]]);
    expect(rows[0]!.details.correctionOf).toBeUndefined();
    expect(rows[1]!.details.correctionOf).toEqual({ attemptId: first.attemptId });

    const after = await lessonObjectiveProgress(services, deckId, child.id);
    expect(after[0]!.school).toEqual(before[0]!.school);
    expect(after[0]!.status).toBe(before[0]!.status);

    const summary = await endSession(services, openTask.sessionId);
    const objective = summary.objectives!.find((row) => row.objectiveId === OBJECTIVE_ID)!;
    const practiced = await pool.query<{ n: number }>(`select count(distinct t.task_id)::int as n from learning_app.assessments a
      join learning_app.attempts t on t.id = a.attempt_id join learning_app.session_tasks s on s.id = t.task_id
      where s.session_id = $1 and a.outcome <> 'unassessed' and a.details->>'objectiveId' = $2`, [openTask.sessionId, OBJECTIVE_ID]);
    expect(objective.practiced).toBe(practiced.rows[0]!.n);

    // trudność z pierwszej odpowiedzi nadal prowadzi wsparcie w następnej sesji
    const next = await startSession(services, { childId: child.id, deckId, microphoneEnabled: false });
    const context = (await pool.query<{ context: { supportObjectives: string[] } }>("select context from learning_app.learning_sessions where id = $1", [next.sessionId])).rows[0]!.context;
    expect(context.supportObjectives).toContain(OBJECTIVE_ID);
  });

  it("jest tylko jedna: druga niepełna odpowiedź zamyka zadanie, a błąd liczy się raz", async () => {
    const { services, child, deckId, openTask } = await openWithPartial();
    const second = await answer(services, openTask.taskId, "Roślina wytwarza cukry z wody i ziemi.");
    // Koniec zadania po błędzie: podpowiedź i rozwiązanie, z ekspozycją zapisaną przed odpowiedzią.
    // zamknięte zadanie: bez prośby o poprawkę i bez powtórzenia odpowiedzi dziecka (stoi w polu)
    expect(second).toMatchObject({ taskState: "answered" });
    expect(second.feedback).toEqual({ kind: "lesson_hint", hintPl: messages.kid.lessonCompareAnswer, correctText: expect.stringMatching(/światł/i) });
    expect(await feedbackExposures(openTask.taskId)).toBe(1);
    const [objective] = await lessonObjectiveProgress(services, deckId, child.id);
    expect(objective!.school!.knowledge).toMatchObject({ partial: 1 });
    expect(objective!.topErrors.reduce((sum, row) => sum + row.count, 0)).toBe(1);
  });

  it("„Dalej” bez poprawki zostawia zadanie jako odpowiedziane, a trudność na następną sesję", async () => {
    const { services, child, deckId, openTask } = await openWithPartial();
    const skipped = await submitAttempt(services, { taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "skip" });
    expect(skipped).toMatchObject({ taskState: "answered", feedback: null });
    expect(await taskAssessments(openTask.taskId)).toHaveLength(1);
    await endSession(services, openTask.sessionId);
    const next = await startSession(services, { childId: child.id, deckId, microphoneEnabled: false });
    const context = (await pool.query<{ context: { supportObjectives: string[] } }>("select context from learning_app.learning_sessions where id = $1", [next.sessionId])).rows[0]!.context;
    expect(context.supportObjectives).toContain(OBJECTIVE_ID);
  });

  it("„Nie pamiętam” zamiast poprawki kończy zadanie i nie dokłada drugiego błędu", async () => {
    const { services, child, deckId, openTask } = await openWithPartial();
    const revealed = await submitAttempt(services, { taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "dont_remember" });
    expect(revealed).toMatchObject({ taskState: "answered", feedback: { kind: "incorrect", correctText: expect.stringMatching(/światł/i) } });
    expect(await feedbackExposures(openTask.taskId)).toBe(1);
    const rows = await taskAssessments(openTask.taskId);
    expect(rows[1]!.details.correctionOf).toBeDefined();
    const [objective] = await lessonObjectiveProgress(services, deckId, child.id);
    expect(objective!.school!.knowledge).toMatchObject({ partial: 1 });
  });

  it("nieoceniona technicznie poprawka nie zużywa jedynej poprawki", async () => {
    const grader = new FakeAnswerGrader();
    const broken = "Roślina wytwarza cukry i coś jeszcze.";
    grader.onAnswer(broken, { raw: { nonsense: true } } as never);
    const { services, openTask } = await openWithPartial(grader);
    expect(await answer(services, openTask.taskId, broken)).toMatchObject({ taskState: "issued", feedback: { kind: "not_assessed" } });
    expect(await answer(services, openTask.taskId, fullAnswer)).toMatchObject({ taskState: "answered", feedback: { kind: "great" } });
  });
});

describe("trener precyzji: „Skróć odpowiedź” (integracja)", () => {
  // Oba elementy trafione, ale z dygresją >200 znaków: fake daje precyzję verbose
  // i zbędne zdania bez słów elementów wymaganych.
  const verboseAnswer =
    "Roślina wytwarza cukry, bo wykorzystuje światło. " +
    "W ogóle rośliny są bardzo ciekawe i rosną w ogrodzie mojej babci, a wczoraj padał deszcz. " +
    "Potem grałem w piłkę z kolegami na podwórku aż do wieczora i było super, naprawdę bardzo fajnie.";
  const shortened = "Roślina wytwarza cukry, bo wykorzystuje światło.";

  async function answerVerbosely(services: AnyServices, childId: string, deckId: string) {
    const openTask = await reachOpenTask(services, childId, deckId);
    const result = await submitAttempt(services, { taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "text", text: verboseAnswer });
    return { openTask, result };
  }

  it("proponuje skrócenie, wydaje zadanie następcze poza budżetem i zapisuje poprawkę jako wspomaganą", async () => {
    const services = makeServices(new FakeAnswerGrader());
    const child = await createChild(services, { displayName: "Gaduła", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(child.id, { secondObjective: true });
    const { openTask, result } = await answerVerbosely(services, child.id, deckId);
    expect(result.feedback).toMatchObject({ kind: "lesson_precision_hint" });
    expect(result.taskState).toBe("answered");

    const followUp = await nextTask(services, openTask.sessionId);
    expect(followUp).not.toBeNull();
    expect(followUp!.exerciseType).toBe("lesson_open_answer");
    // Poprawka pokazuje licznik oryginału: obietnica „Jeszcze N” nie przesuwa się o zadanie.
    expect(followUp!.remainingAssessed).toBe(openTask.remainingAssessed);
    expect(followUp!.prompt).toMatchObject({ kind: "lesson_shorten", prompt: "Co to jest fotosynteza?", originalAnswer: verboseAnswer });
    const prompt = followUp!.prompt as { answerSegments: { text: string; state: string }[] };
    expect(prompt.answerSegments.some((segment) => segment.state === "pill")).toBe(true);
    expect(JSON.stringify(followUp!.prompt)).not.toContain("przy udziale");
    // „Skróć odpowiedź” nie oferuje „Nie pamiętam”: podpowiedź ujawniłaby wzorcową odpowiedź.
    await expect(authorizeDisclosure(services, { taskId: followUp!.taskId, kind: "hint" })).rejects.toMatchObject({ code: "conflict" });

    const revision = await submitAttempt(services, { taskId: followUp!.taskId, clientAttemptId: randomUUID(), modality: "text", text: shortened });
    expect(revision.feedback!.kind).toBe("great");
    const rows = await pool.query<{ outcome: string; independent: boolean; confirmation_eligible: boolean; details: Record<string, unknown> }>(
      `select a.outcome, a.independent, a.confirmation_eligible, a.details from learning_app.assessments a
         join learning_app.attempts t on t.id = a.attempt_id where t.task_id = $1`, [followUp!.taskId]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ outcome: "correct", independent: false, confirmation_eligible: false });
    expect(rows.rows[0]!.details).toMatchObject({ lostElementIds: [], shorter: true, revisionOf: { taskId: openTask.taskId } });

    // Po poprawce plan sesji toczy się dalej; zadanie następcze nie zjadło budżetu.
    const after = await nextTask(services, openTask.sessionId);
    expect(after).not.toBeNull();
    expect(after!.remainingAssessed).toBe(openTask.remainingAssessed - 1);

    // Raport rodzica: para oryginał → poprawka osobno; poprawka nie zawyża liczników wiedzy.
    const report = (await lessonObjectiveProgress(services, deckId, child.id)).find((row) => row.objectiveId === OBJECTIVE_ID)!;
    expect(report.school?.shortening).toEqual({
      offered: 1, attempted: 1, successful: 1,
      recent: [{ original: verboseAnswer, revision: shortened, lostElements: [], successful: true }],
    });
    expect(report.school?.knowledge.correct).toBe(1);
    expect(report.school?.recentAnswers.map((answer) => answer.text)).not.toContain(shortened);

    // Podsumowanie sesji dla dziecka: oryginał i poprawka to jedno ćwiczenie celu.
    const summary = await endSession(services, openTask.sessionId);
    expect(summary.objectives?.find((objective) => objective.objectiveId === OBJECTIVE_ID)).toMatchObject({ practiced: 1, correct: 1 });
  });

  it("poprawkę można podyktować: mikrofon w zadaniu następczym i zapis dyktowania przy próbie (Etap 3)", async () => {
    const { services: base, clock } = buildTestServices();
    const services = createServices({
      db: (base as unknown as { db: Parameters<typeof createServices>[0]["db"] }).db,
      clock,
      grader: { provider: new FakeAnswerGrader(), maxCallsPerSession: 20, timeoutMs: 8000 },
      lessonSpeech: fakeLessonSpeechDeps(new FakeDictationSttProvider({ status: "ok", text: shortened, confidence: 0.96 })),
    });
    const child = await createChild(services, { displayName: "Mówca", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(child.id, { secondObjective: true });
    const openTask = await reachOpenTask(services, child.id, deckId, true);
    await submitAttempt(services, { taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "text", text: verboseAnswer });

    const followUp = (await nextTask(services, openTask.sessionId))!;
    expect(followUp.prompt).toMatchObject({ kind: "lesson_shorten", speechInput: { maxSeconds: 45 } });
    expect(await dictateLessonAnswer(services, { taskId: followUp.taskId }, {
      bytes: wavBytes(3), mimeType: "audio/wav", locale: "pl-PL",
    })).toEqual({ status: "heard", text: shortened });

    const revision = await submitAttempt(services, { taskId: followUp.taskId, clientAttemptId: randomUUID(), modality: "text", text: shortened, inputMethod: "speech" });
    expect(revision.feedback!.kind).toBe("great");
    const answer = await pool.query<{ answer: Record<string, unknown> }>("select answer from learning_app.attempts where task_id = $1", [followUp.taskId]);
    expect(answer.rows[0]!.answer).toEqual({ text: shortened, inputMethod: "speech", edited: false });
  });

  it("wykrywa utratę elementu wymaganego w poprawce, bez treści elementu w feedbacku", async () => {
    const services = makeServices(new FakeAnswerGrader());
    const child = await createChild(services, { displayName: "Skracacz", avatarKey: "cat" });
    const { deckId } = await seedSchoolDeck(child.id, { secondObjective: true });
    const { openTask } = await answerVerbosely(services, child.id, deckId);
    const progressOf = async () => (await pool.query<{ status: string; streak: number }>(
      "select status, streak from learning_app.child_objective_progress where child_id = $1 and objective_id = $2", [child.id, OBJECTIVE_ID])).rows[0];
    const beforeRevision = await progressOf();
    const followUp = (await nextTask(services, openTask.sessionId))!;
    const revision = await submitAttempt(services, { taskId: followUp.taskId, clientAttemptId: randomUUID(), modality: "text", text: "Roślina wytwarza cukry." });
    // Sama podpowiedź: obie wersje dziecka zostają widoczne w widoku skracania, bez wzorca i elementów (AC-20, AC-21).
    expect(revision.feedback).toEqual({ kind: "lesson_hint", hintPl: "Zgubiła się ważna informacja. Porównaj obie odpowiedzi wyżej." });
    expect(JSON.stringify(revision.feedback)).not.toContain("światło");
    const rows = await pool.query<{ outcome: string; independent: boolean; details: { lostElementIds?: string[] } }>(
      `select a.outcome, a.independent, a.details from learning_app.assessments a
         join learning_app.attempts t on t.id = a.attempt_id where t.task_id = $1`, [followUp.taskId]);
    expect(rows.rows[0]).toMatchObject({ outcome: "incorrect", independent: false });
    expect(rows.rows[0]!.details.lostElementIds).toEqual(["e2"]);
    // Poprawka jest wspomagana: nie zmienia serii ani statusu celu.
    expect(await progressOf()).toEqual(beforeRevision);
    // Rodzic widzi utracony element; poprawka nie jest błędem wiedzy w raporcie.
    const report = (await lessonObjectiveProgress(services, deckId, child.id)).find((row) => row.objectiveId === OBJECTIVE_ID)!;
    expect(report.school?.shortening?.recent[0]).toMatchObject({ lostElements: ["roślina wykorzystuje światło"], successful: false });
    expect(report.school?.knowledge).toMatchObject({ partial: 0, incorrect: 0 });
    expect(report.topErrors).toEqual([]);
  });

  it("sama naruszona forma jednego zdania nie wydaje kroku skracania (AC-17)", async () => {
    const services = makeServices(new FakeAnswerGrader());
    const child = await createChild(services, { displayName: "Dwa zdania", avatarKey: "fox" });
    const { deckId } = await seedSchoolDeck(child.id, { expectedForm: "one_sentence", secondObjective: true });
    const openTask = await reachOpenTask(services, child.id, deckId);
    const result = await submitAttempt(services, { taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "text", text: "Roślina wytwarza cukry. Roślina wykorzystuje światło." });
    expect(result.feedback!.kind).toBe("great");
    const details = await pool.query<{ details: { precision?: string; formOk?: boolean } }>(
      "select n.details from learning_app.assessments n join learning_app.attempts a on a.id = n.attempt_id where a.task_id = $1", [openTask.taskId]);
    expect(details.rows[0]!.details).toMatchObject({ precision: "verbose", formOk: false });
    const rows = await pool.query("select count(*)::int as n from learning_app.session_tasks where session_id = $1 and context ? 'followUpOf'", [openTask.sessionId]);
    expect((rows.rows[0] as { n: number }).n).toBe(0);
  });

  it("werdykt z cache dla innego zapisu tej samej odpowiedzi: fragmentów nie ma w tekście, więc bez kroku skracania (AC-18)", async () => {
    const grader = new FakeAnswerGrader();
    const services = makeServices(grader);
    const first = await createChild(services, { displayName: "Pierwszy", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(first.id, { secondObjective: true });
    const { result } = await answerVerbosely(services, first.id, deckId);
    expect(result.feedback).toMatchObject({ kind: "lesson_precision_hint" });

    // Drugie dziecko na tej samej talii: ten sam klucz cache (interpunkcja nie wchodzi do klucza),
    // ale bez przecinków zapisane fragmenty nie są już dosłownymi podciągami odpowiedzi.
    const second = await createChild(services, { displayName: "Drugi", avatarKey: "cat" });
    await pool.query(
      "insert into learning_app.assignments (id, child_id, deck_id, test_date, test_goals) values ($1, $2, $3, CURRENT_DATE + 7, ARRAY['lesson'])",
      [randomUUID(), second.id, deckId]);
    const openTask = await reachOpenTask(services, second.id, deckId);
    const calls = grader.callCount;
    const again = await submitAttempt(services, { taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "text", text: verboseAnswer.replaceAll(",", "") });
    expect(grader.callCount).toBe(calls);
    expect(again.feedback!.kind).toBe("great");
    const rows = await pool.query("select count(*)::int as n from learning_app.session_tasks where session_id = $1 and context ? 'followUpOf'", [openTask.sessionId]);
    expect((rows.rows[0] as { n: number }).n).toBe(0);
  });

  it("poprawka identyczna z oryginałem nie jest oceniana i czeka na krótszą wersję", async () => {
    const grader = new FakeAnswerGrader();
    const services = makeServices(grader);
    const child = await createChild(services, { displayName: "Uparty", avatarKey: "dog" });
    const { deckId } = await seedSchoolDeck(child.id, { secondObjective: true });
    const { openTask } = await answerVerbosely(services, child.id, deckId);
    const followUp = (await nextTask(services, openTask.sessionId))!;
    const callsBefore = grader.callCount;
    const same = await submitAttempt(services, { taskId: followUp.taskId, clientAttemptId: randomUUID(), modality: "text", text: `  ${verboseAnswer.toUpperCase()} ` });
    expect(same.feedback).toMatchObject({ kind: "lesson_hint" });
    expect(same.taskState).toBe("issued");
    expect(grader.callCount).toBe(callsBefore);
    // „Nie pamiętam” przy własnej odpowiedzi na ekranie jest odrzucane (bez ujawnienia wzorca).
    await expect(submitAttempt(services, { taskId: followUp.taskId, clientAttemptId: randomUUID(), modality: "dont_remember" }))
      .rejects.toMatchObject({ code: "validation" });
    const skipped = await submitAttempt(services, { taskId: followUp.taskId, clientAttemptId: randomUUID(), modality: "skip" });
    expect(skipped.taskState).toBe("skipped");
    // „Dalej” bez skracania: sesja wraca do kolejnego zadania planu z niezmienionym budżetem.
    const next = await nextTask(services, openTask.sessionId);
    expect(next).not.toBeNull();
    expect(next!.taskId).not.toBe(followUp.taskId);
    expect(next!.remainingAssessed).toBe(openTask.remainingAssessed - 1);
    // Raport: poprawka bez zmian nie jest próbą skrócenia.
    const report = (await lessonObjectiveProgress(services, deckId, child.id)).find((row) => row.objectiveId === OBJECTIVE_ID)!;
    expect(report.school?.shortening).toEqual({ offered: 1, attempted: 0, successful: 0, recent: [] });
  });

  it("zwięzła poprawna odpowiedź nie dostaje zadania następczego", async () => {
    const services = makeServices(new FakeAnswerGrader());
    const child = await createChild(services, { displayName: "Zwięzły", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(child.id);
    const openTask = await reachOpenTask(services, child.id, deckId);
    const result = await submitAttempt(services, { taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "text", text: shortened });
    expect(result.feedback!.kind).toBe("great");
    const rows = await pool.query("select count(*)::int as n from learning_app.session_tasks where context ? 'followUpOf'");
    expect((rows.rows[0] as { n: number }).n).toBe(0);
  });
});

describe("trener precyzji: „Najpierw słowa kluczowe” (integracja)", () => {
  /** Pierwsza, niepełna odpowiedź → w następnej sesji zadanie z wyborem pojęć. */
  async function reachKeywords() {
    const grader = new FakeAnswerGrader();
    const partialAnswer = "Roślina coś robi ze słońcem.";
    grader.onAnswer(partialAnswer, {
      raw: {
        knowledge: "partial", precision: "concise", matchedElementIds: ["e2"], missingElementIds: ["e1"],
        incorrectStatements: [], redundantFragments: [], note: "brak cukrów",
      },
    });
    const services = makeServices(grader);
    const child = await createChild(services, { displayName: "Pojęcia", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(child.id, { precisionTrainer: true, secondObjective: true });
    const openTask = await reachOpenTask(services, child.id, deckId);
    expect(openTask.prompt).toMatchObject({ prompt: "Co to jest fotosynteza?" });
    await submitAttempt(services, { taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "text", text: partialAnswer });
    // udana poprawka nie zasłania trudności z pierwszej odpowiedzi
    expect(await submitAttempt(services, { taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "text",
      text: "Roślina wytwarza cukry, bo wykorzystuje światło." })).toMatchObject({ taskState: "answered", feedback: { kind: "great" } });
    await endSession(services, openTask.sessionId);

    const session = await startSession(services, { childId: child.id, deckId, microphoneEnabled: false });
    let keywordsTask: TaskDto | null = null;
    for (let i = 0; i < 40 && keywordsTask === null; i++) {
      const task = await nextTask(services, session.sessionId);
      if (task === null) break;
      if (task.exerciseType === "lesson_keywords") { keywordsTask = task; break; }
      if (task.exerciseType === "lesson_card") { await completePresentation(services, { taskId: task.taskId }); continue; }
      await submitAttempt(services, { taskId: task.taskId, clientAttemptId: randomUUID(), modality: "skip" });
    }
    expect(keywordsTask).not.toBeNull();
    expect(keywordsTask!.prompt).toMatchObject({ kind: "lesson_keywords", prompt: "Co to jest fotosynteza?", minSelected: 2, maxSelected: 2 });
    expect(JSON.stringify(keywordsTask!.prompt)).not.toContain("keyOptionIds");
    return { services, session, keywordsTask: keywordsTask! };
  }

  it("błędny wybór pojęć: wynik każdego wybranego i pominięte pojęcie kluczowe", async () => {
    const { services, keywordsTask } = await reachKeywords();
    const options = (keywordsTask.prompt as { options: { id: string }[] }).options.map((option) => option.id);
    const key = (await pool.query<{ answerKey: { correctOptionIds: string[] } }>(
      `select answer_key as "answerKey" from learning_app.session_tasks where id = $1`, [keywordsTask.taskId])).rows[0]!.answerKey;
    const [first, missed] = key.correctOptionIds;
    const distractor = options.find((id) => !key.correctOptionIds.includes(id))!;
    const result = await submitAttempt(services, { taskId: keywordsTask.taskId, clientAttemptId: randomUUID(), modality: "selection", itemIds: [distractor, first!] });
    expect(result).toMatchObject({ taskState: "answered", feedback: { kind: "incorrect" } });
    expect(result.itemResults).toHaveLength(3);
    expect(result.itemResults).toEqual(expect.arrayContaining([
      { itemId: distractor, correct: false }, { itemId: first, correct: true }, { itemId: missed, correct: true },
    ]));
  });

  it("po niepełnej odpowiedzi kolejna sesja wydaje wybór pojęć, a potem wspomaganą odpowiedź tej rodziny", async () => {
    const { services, session, keywordsTask } = await reachKeywords();
    const key = (await pool.query<{ answerKey: { correctOptionIds: string[] } }>(
      `select answer_key as "answerKey" from learning_app.session_tasks where id = $1`, [keywordsTask.taskId])).rows[0]!.answerKey;
    const chosen = await submitAttempt(services, { taskId: keywordsTask.taskId, clientAttemptId: randomUUID(), modality: "selection", itemIds: key.correctOptionIds });
    expect(chosen.feedback!.kind).toBe("great");

    const paired = (await nextTask(services, session.sessionId))!;
    expect(paired.exerciseType).toBe("lesson_open_answer");
    expect(paired.prompt).toMatchObject({ prompt: "Co to jest fotosynteza?" });
    await submitAttempt(services, { taskId: paired.taskId, clientAttemptId: randomUUID(), modality: "text", text: "Roślina wytwarza cukry, wykorzystuje światło." });
    const rows = await pool.query<{ task_id: string; independent: boolean; outcome: string }>(
      `select t.task_id, a.independent, a.outcome from learning_app.assessments a
         join learning_app.attempts t on t.id = a.attempt_id where t.task_id = any($1::uuid[])`,
      [[keywordsTask.taskId, paired.taskId]]);
    expect(rows.rows.find((row) => row.task_id === keywordsTask.taskId)?.independent).toBe(false);
    expect(rows.rows.find((row) => row.task_id === paired.taskId)?.independent).toBe(false);
    expect(rows.rows.find((row) => row.task_id === paired.taskId)?.outcome).toBe("correct");
  });
});

describe("kartkówka szkolna z wymiarem precyzji (Etap 5, integracja)", () => {
  const verbose =
    "Roślina wytwarza cukry, bo wykorzystuje światło. " +
    "W ogóle rośliny są bardzo ciekawe i rosną w ogrodzie mojej babci, a wczoraj padał deszcz. " +
    "Potem grałem w piłkę z kolegami na podwórku aż do wieczora i było super, naprawdę bardzo fajnie.";
  const partial = "Roślina potrzebuje wody.";

  it("raport rodzica liczy wiedzę i precyzję, omówienie dziecka daje wskazówki i listę do powtórki", async () => {
    const grader = new FakeAnswerGrader();
    grader.onAnswer(partial, {
      raw: {
        knowledge: "partial", precision: "concise", matchedElementIds: ["p1"], missingElementIds: ["p2"],
        incorrectStatements: [], redundantFragments: [], note: "brak światła",
      },
    });
    const services = makeServices(grader);
    const child = await createChild(services, { displayName: "Kartkówka", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(child.id, { precisionTrainer: true });
    const session = await startSession(services, { childId: child.id, deckId, microphoneEnabled: false, mode: "mock_test" });
    const openPrompts: string[] = [];
    for (let i = 0; i < 20; i++) {
      const task = await nextTask(services, session.sessionId);
      if (task === null) break;
      expect(task.exerciseType).not.toBe("lesson_keywords");
      if (task.exerciseType === "lesson_card") { await completePresentation(services, { taskId: task.taskId }); continue; }
      if (task.exerciseType !== "lesson_open_answer") {
        await submitAttempt(services, { taskId: task.taskId, clientAttemptId: randomUUID(), modality: "skip" });
        continue;
      }
      const prompt = (task.prompt as { prompt: string }).prompt;
      openPrompts.push(prompt);
      const text = prompt === "Co to jest fotosynteza?" ? verbose : partial;
      const result = await submitAttempt(services, { taskId: task.taskId, clientAttemptId: randomUUID(), modality: "text", text });
      expect(result.feedback).toBeNull();
    }
    expect(openPrompts.sort()).toEqual(["Co to jest fotosynteza?", "Czego roślina potrzebuje do fotosyntezy?"]);
    // Kartkówka nie proponuje skracania.
    const followUps = await pool.query("select count(*)::int as n from learning_app.session_tasks where context ? 'followUpOf'");
    expect((followUps.rows[0] as { n: number }).n).toBe(0);

    const report = await getLessonMockTestReport(services, session.sessionId);
    const objective = report.objectives.find((row) => row.objectiveId === OBJECTIVE_ID)!;
    expect(objective.school).toEqual({
      knowledge: { correct: 1, partial: 1, incorrect: 0 },
      precision: { concise: 1, verbose: 1, unfocused: 0 },
      formViolations: 0,
      missingElements: [{ text: "roślina potrzebuje światła", count: 1 }],
    });

    const summary = await readLessonMockTestSummary(services, session.sessionId);
    const hints = Object.fromEntries(summary.solutions.filter((s) => s.exerciseType === "lesson_open_answer").map((s) => [s.prompt, s.hintPl]));
    expect(hints).toEqual({
      "Co to jest fotosynteza?": "Dobrze! Następnym razem spróbuj krócej.",
      "Czego roślina potrzebuje do fotosyntezy?": "Zabrakło ważnej informacji. Porównaj z poprawną odpowiedzią.",
    });
    expect(summary.reviewObjectives).toEqual([{ objectiveId: OBJECTIVE_ID, titlePl: "Fotosynteza" }]);
    // Wskazówka nie ujawnia treści brakującego elementu.
    expect(JSON.stringify(summary)).not.toContain("roślina potrzebuje światła");
  });

  it("odpowiedź z drobną literówką liczy się w wiedzy szkolnej raportu jak dokładne dopasowanie", async () => {
    const services = makeServices(new FakeAnswerGrader());
    const child = await createChild(services, { displayName: "Literówka", avatarKey: "cat" });
    const { deckId } = await seedSchoolDeck(child.id);
    const session = await startSession(services, { childId: child.id, deckId, microphoneEnabled: false, mode: "mock_test" });
    for (let i = 0; i < 20; i++) {
      const task = await nextTask(services, session.sessionId);
      if (task === null) break;
      if (task.exerciseType === "lesson_card") { await completePresentation(services, { taskId: task.taskId }); continue; }
      if (task.exerciseType === "lesson_open_answer") {
        // „światla” zamiast „światła” — literówka poza elementem sprawdzanym.
        await submitAttempt(services, { taskId: task.taskId, clientAttemptId: randomUUID(), modality: "text", text: "Roślina z wody i dwutlenku węgla, przy udziale światla, wytwarza cukry." });
        continue;
      }
      await submitAttempt(services, { taskId: task.taskId, clientAttemptId: randomUUID(), modality: "skip" });
    }
    const details = (await pool.query<{ details: Record<string, unknown> }>(
      "select a.details from learning_app.assessments a where a.child_id = $1 and a.details->>'verdict' = 'minor_typo'", [child.id])).rows;
    expect(details).toHaveLength(1);
    expect(details[0]!.details).toMatchObject({ knowledge: "correct", precision: "concise", missingElementIds: [] });
    const report = await getLessonMockTestReport(services, session.sessionId);
    const objective = report.objectives.find((row) => row.objectiveId === OBJECTIVE_ID)!;
    expect(objective.correct).toBe(1);
    expect(objective.school?.knowledge).toEqual({ correct: 1, partial: 0, incorrect: 0 });
  });
});

describe("wadliwy fragment werdyktu nie odbiera oceny wiedzy (CAP-3, integracja)", () => {
  function servicesWith(grader: FakeAnswerGrader) {
    const { services: base, clock } = buildTestServices();
    const services = createServices({
      db: (base as unknown as { db: Parameters<typeof createServices>[0]["db"] }).db,
      clock,
      grader: { provider: grader, maxCallsPerSession: 20, timeoutMs: 8000 },
    });
    return { services, clock };
  }

  it("częściowa odpowiedź ze zmyślonym fragmentem zbędnym jest oceniona, a powtórka trafia w cache (AC-11, AC-33)", async () => {
    const answer = "Roślina wytwarza cukry.";
    const grader = new FakeAnswerGrader().onAnswer(answer, {
      raw: {
        knowledge: "partial", precision: "verbose",
        matchedElementIds: ["e1"], missingElementIds: ["e2"],
        incorrectStatements: [], redundantFragments: ["tego nie ma w odpowiedzi"], offTopicFragments: [],
        confusedConcepts: [], note: "",
      },
    });
    const { services, clock } = servicesWith(grader);
    const child = await createChild(services, { displayName: "Fragment", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(child.id);

    const first = await reachOpenTask(services, child.id, deckId);
    const result = await submitAttempt(services, { taskId: first.taskId, clientAttemptId: randomUUID(), modality: "text", text: answer });
    expect(result.feedback).toMatchObject({ kind: "lesson_hint" });
    const cache = await pool.query<{ verdict: string; redundant_fragments: unknown }>("select verdict, redundant_fragments from learning_app.lesson_verdicts");
    expect(cache.rows).toEqual([{ verdict: "almost", redundant_fragments: [] }]);

    const calls = grader.callCount;
    await endSession(services, first.sessionId);
    clock.advanceHours(48);
    const again = await reachOpenTask(services, child.id, deckId);
    expect(again.prompt).toEqual(first.prompt);
    const repeated = await submitAttempt(services, { taskId: again.taskId, clientAttemptId: randomUUID(), modality: "text", text: answer });
    expect(repeated.feedback).toMatchObject({ kind: "lesson_hint" });
    expect(grader.callCount).toBe(calls);
  });

  it("poprawna rozwlekła odpowiedź, której wszystkie fragmenty odpadły: „Świetnie!” bez kroku skracania (AC-14)", async () => {
    const answer = "Roślina wytwarza cukry, bo wykorzystuje światło, a w ogóle rośliny są bardzo ciekawe";
    const grader = new FakeAnswerGrader().onAnswer(answer, {
      raw: {
        knowledge: "correct", precision: "verbose",
        matchedElementIds: ["e1", "e2"], missingElementIds: [],
        incorrectStatements: [], redundantFragments: ["rośliny są super ciekawe"], offTopicFragments: ["babcia ma ogród"],
        confusedConcepts: [], note: "",
      },
    });
    const { services } = servicesWith(grader);
    const child = await createChild(services, { displayName: "Bez zaznaczeń", avatarKey: "cat" });
    // drugi cel: poza fazą „Jeszcze 3 i koniec!”, więc z ocalałym fragmentem skracanie byłoby zaproponowane
    const { deckId } = await seedSchoolDeck(child.id, { secondObjective: true });
    const openTask = await reachOpenTask(services, child.id, deckId);
    const result = await submitAttempt(services, { taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "text", text: answer });
    expect(result.feedback!.kind).toBe("great");
    const rows = await pool.query("select count(*)::int as n from learning_app.session_tasks where context ? 'followUpOf'");
    expect((rows.rows[0] as { n: number }).n).toBe(0);
  });
});

describe("werdykt v3: pomylone pojęcia i fragmenty nie na temat (Etap 6, integracja)", () => {
  const confusedAnswer = "Oddychanie to proces, w którym roślina wytwarza cukry przy świetle.";
  const confusedVerdict = {
    raw: {
      knowledge: "partial", precision: "concise",
      matchedElementIds: ["e1", "e2"], missingElementIds: [],
      incorrectStatements: ["Oddychanie to proces"], redundantFragments: [], offTopicFragments: [],
      confusedConcepts: [{ said: "Oddychanie", meant: "fotosynteza" }],
      note: "Pomyliło oddychanie z fotosyntezą.",
    },
  };

  it("pomylenie pojęć: kategoria confused_concept, para w cache i ocenie, raport „Myli pojęcia”, a potem pytanie porównawcze", async () => {
    const grader = new FakeAnswerGrader().onAnswer(confusedAnswer, confusedVerdict);
    const { services: base, clock } = buildTestServices();
    const services = createServices({
      db: (base as unknown as { db: Parameters<typeof createServices>[0]["db"] }).db,
      clock,
      grader: { provider: grader, maxCallsPerSession: 20, timeoutMs: 8000 },
    });
    const child = await createChild(services, { displayName: "Pomyłka", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(child.id, { comparison: true });

    const first = await reachOpenTask(services, child.id, deckId);
    expect(first.prompt).toMatchObject({ prompt: "Co to jest fotosynteza?" });
    const result = await submitAttempt(services, { taskId: first.taskId, clientAttemptId: randomUUID(), modality: "text", text: confusedAnswer });
    expect(result.feedback).toMatchObject({ kind: "lesson_hint" });
    // para pojęć jest wyłącznie dla rodzica i selektora — nie w feedbacku dziecka
    expect(JSON.stringify(result.feedback)).not.toContain("fotosynteza");

    const cache = await pool.query<{ confused_concepts: unknown; error_category: string | null }>("select confused_concepts, error_category from learning_app.lesson_verdicts");
    expect(cache.rows[0]).toEqual({ confused_concepts: [{ said: "Oddychanie", meant: "fotosynteza" }], error_category: "confused_concept" });
    const assessment = await pool.query<{ details: Record<string, unknown> }>(
      "select n.details from learning_app.assessments n join learning_app.attempts a on a.id = n.attempt_id where a.task_id = $1", [first.taskId]);
    expect(assessment.rows[0]!.details).toMatchObject({ errorCategory: "confused_concept", confusedConcepts: [{ said: "Oddychanie", meant: "fotosynteza" }] });

    const report = (await lessonObjectiveProgress(services, deckId, child.id)).find((row) => row.objectiveId === OBJECTIVE_ID)!;
    expect(report.school?.topConfusions).toEqual([{ said: "Oddychanie", meant: "fotosynteza", count: 1 }]);

    // Następna sesja: przy wyborze odpowiedzi otwartej celu wygrywa pytanie porównawcze,
    // choć w puli przed nim jest niewidziane pytanie innej rodziny.
    await endSession(services, first.sessionId);
    clock.advanceHours(48);
    const next = await reachOpenTask(services, child.id, deckId);
    expect(next.prompt).toMatchObject({ prompt: "Czym różni się fotosynteza od oddychania rośliny?" });
  });

  it("raport kartkówki pokazuje pomylone pojęcia zagadnienia", async () => {
    const grader = new FakeAnswerGrader().onAnswer(confusedAnswer, confusedVerdict);
    const services = makeServices(grader);
    const child = await createChild(services, { displayName: "Kartkówka v3", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(child.id);
    const session = await startSession(services, { childId: child.id, deckId, microphoneEnabled: false, mode: "mock_test" });
    for (let i = 0; i < 20; i++) {
      const task = await nextTask(services, session.sessionId);
      if (task === null) break;
      if (task.exerciseType === "lesson_card") { await completePresentation(services, { taskId: task.taskId }); continue; }
      const text = task.exerciseType === "lesson_open_answer" ? confusedAnswer : null;
      await submitAttempt(services, text === null
        ? { taskId: task.taskId, clientAttemptId: randomUUID(), modality: "skip" }
        : { taskId: task.taskId, clientAttemptId: randomUUID(), modality: "text", text });
    }
    await endSession(services, session.sessionId);
    const report = await getLessonMockTestReport(services, session.sessionId);
    const objective = report.objectives.find((row) => row.objectiveId === OBJECTIVE_ID)!;
    expect(objective.school?.confusions).toEqual([{ said: "Oddychanie", meant: "fotosynteza", count: 1 }]);
  });

  it("„Skróć odpowiedź” zaznacza treść nie na temat osobno i dobiera do niej podpowiedź; raport liczy kategorie", async () => {
    const services = makeServices(new FakeAnswerGrader());
    const child = await createChild(services, { displayName: "Dygresja", avatarKey: "cat" });
    const { deckId } = await seedSchoolDeck(child.id, { secondObjective: true });
    const openTask = await reachOpenTask(services, child.id, deckId);
    const verboseAnswer =
      "Roślina wytwarza cukry, bo wykorzystuje światło. " +
      "W ogóle rośliny są bardzo ciekawe i rosną w ogrodzie mojej babci, a wczoraj padał deszcz. " +
      "Potem grałem w piłkę z kolegami na podwórku aż do wieczora i było super, naprawdę bardzo fajnie.";
    const result = await submitAttempt(services, { taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "text", text: verboseAnswer });
    expect(result.feedback).toEqual({ kind: "lesson_precision_hint", hintPl: "Wiesz to! Usuń to, co nie odpowiada na pytanie." });

    const followUp = (await nextTask(services, openTask.sessionId))!;
    const segments = (followUp.prompt as { answerSegments: { text: string; state: string }[] }).answerSegments;
    expect(segments.find((segment) => segment.state === "pill")?.text).toContain("rośliny są bardzo ciekawe");
    expect(segments.find((segment) => segment.state === "offtopic")?.text).toContain("grałem w piłkę");

    const cache = await pool.query<{ off_topic_fragments: string[]; redundant_fragments: string[] }>("select off_topic_fragments, redundant_fragments from learning_app.lesson_verdicts");
    expect(cache.rows[0]!.off_topic_fragments).toHaveLength(1);
    expect(cache.rows[0]!.redundant_fragments).toHaveLength(1);
    const report = (await lessonObjectiveProgress(services, deckId, child.id)).find((row) => row.objectiveId === OBJECTIVE_ID)!;
    expect(report.school?.fragmentKinds).toEqual({ redundant: 1, offTopic: 1 });
  });
});

describe("niepoprawiona mowa ma własny wariant promptu i własny wpis cache (CAP-2, integracja)", () => {
  it("ta sama treść z klawiatury i podyktowana nie dzieli werdyktu; mowa poprawiona ręcznie idzie jak klawiatura (AC-07, AC-09, AC-32)", async () => {
    const answer = "Roślina robi cukier.";
    // Werdykt częściowy: zadanie otwarte wraca w kolejnych sesjach.
    const partial = {
      raw: {
        knowledge: "partial", precision: "concise", matchedElementIds: ["e1"], missingElementIds: ["e2"],
        incorrectStatements: [], redundantFragments: [], offTopicFragments: [], confusedConcepts: [], note: "",
      },
    };
    const grader = new FakeAnswerGrader().onDefault(partial);
    let heard = answer;
    const { services: base, clock } = buildTestServices();
    const services = createServices({
      db: (base as unknown as { db: Parameters<typeof createServices>[0]["db"] }).db,
      clock,
      grader: { provider: grader, maxCallsPerSession: 20, timeoutMs: 8000 },
      lessonSpeech: fakeLessonSpeechDeps({ name: "fake-dictation", transcribe: async () => ({ status: "ok", text: heard, confidence: 0.96 }) }),
    });
    const child = await createChild(services, { displayName: "Dwa wpisy", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(child.id);
    const nextOpenTask = async (previous?: TaskDto) => {
      if (previous) {
        await endSession(services, previous.sessionId);
        clock.advanceHours(48);
      }
      return reachOpenTask(services, child.id, deckId, true);
    };
    const dictateAndSubmit = async (task: TaskDto, text: string) => {
      await dictateLessonAnswer(services, { taskId: task.taskId }, { bytes: wavBytes(3), mimeType: "audio/wav", locale: "pl-PL" });
      return submitAttempt(services, { taskId: task.taskId, clientAttemptId: randomUUID(), modality: "text", text, inputMethod: "speech" });
    };

    // 1) klawiatura; rodzic uznaje potem ten werdykt za błędny
    const typed = await nextOpenTask();
    expect((await submitAttempt(services, { taskId: typed.taskId, clientAttemptId: randomUUID(), modality: "text", text: answer })).feedback!.kind).toBe("lesson_hint");
    expect(grader.callCount).toBe(1);
    await pool.query("update learning_app.lesson_verdicts set parent_decision = 'overridden_incorrect', parent_decided_at = now()");

    // 2) ta sama treść podyktowana i niepoprawiona: nie czyta wiersza klawiatury ani jego decyzji
    const spoken = await nextOpenTask(typed);
    expect((await dictateAndSubmit(spoken, answer)).feedback!.kind).toBe("lesson_hint");
    expect(grader.callCount).toBe(2);
    expect(grader.requests[0]!.school!.spoken).toBeUndefined();
    expect(grader.requests[1]!.school!.spoken).toBe(true);
    const rows = await pool.query<{ item_revision_id: string; prompt_version: string }>(
      "select item_revision_id, split_part(prompt_version, ':', 1) as prompt_version from learning_app.lesson_verdicts order by 2",
    );
    expect(rows.rows.map((row) => row.prompt_version)).toEqual(["fake-school-grader-v3", "fake-school-grader-v3-speech"]);
    expect(rows.rows[0]!.item_revision_id).toBe(rows.rows[1]!.item_revision_id);
    const stored = await pool.query<{ answer: Record<string, unknown> }>("select answer from learning_app.attempts where task_id = $1", [spoken.taskId]);
    expect(stored.rows[0]!.answer).toEqual({ text: answer, inputMethod: "speech", edited: false });

    // 3) ponowne dyktowanie tej samej treści trafia w wiersz mówiony
    const spokenAgain = await nextOpenTask(spoken);
    expect((await dictateAndSubmit(spokenAgain, answer)).feedback!.kind).toBe("lesson_hint");
    expect(grader.callCount).toBe(2);

    // 4) mowa poprawiona ręcznie: żądanie i wpis cache jak z klawiatury
    const editedText = "Roślina robi cukier z wody.";
    const edited = await nextOpenTask(spokenAgain);
    await dictateAndSubmit(edited, editedText);
    expect(grader.callCount).toBe(3);
    expect(grader.requests[2]!.school!.spoken).toBeUndefined();
    const versionsOf = async (text: string) => (await pool.query<{ prompt_version: string }>(
      "select split_part(prompt_version, ':', 1) as prompt_version from learning_app.lesson_verdicts where normalized_answer = $1 order by 1", [text],
    )).rows.map((row) => row.prompt_version);
    expect(await versionsOf("roślina robi cukier z wody")).toEqual(["fake-school-grader-v3"]);

    // 5) odwrotny kierunek: treść, która ma tylko wiersz mówiony, wpisana z klawiatury nie trafia w niego
    heard = "Roślina robi cukier z powietrza.";
    const spokenFirst = await nextOpenTask(edited);
    await dictateAndSubmit(spokenFirst, heard);
    expect(grader.callCount).toBe(4);
    expect(await versionsOf("roślina robi cukier z powietrza")).toEqual(["fake-school-grader-v3-speech"]);
    const typedAfter = await nextOpenTask(spokenFirst);
    await submitAttempt(services, { taskId: typedAfter.taskId, clientAttemptId: randomUUID(), modality: "text", text: heard });
    expect(grader.callCount).toBe(5);
    expect(await versionsOf("roślina robi cukier z powietrza")).toEqual(["fake-school-grader-v3", "fake-school-grader-v3-speech"]);
  });

  it("poprawka w kroku skracania podyktowanej odpowiedzi jest oceniana wariantem mowy, choć wpisana z klawiatury", async () => {
    const verbose = "Roślina wytwarza cukry, bo wykorzystuje światło. A wczoraj grałem w piłkę.";
    const shorter = "Roślina wytwarza cukry, bo wykorzystuje światło.";
    const verdict = (precision: string, offTopicFragments: string[]) => ({
      raw: {
        knowledge: "correct", precision, matchedElementIds: ["e1", "e2"], missingElementIds: [],
        incorrectStatements: [], redundantFragments: [], offTopicFragments, confusedConcepts: [], note: "",
      },
    });
    const grader = new FakeAnswerGrader()
      .onAnswer(verbose, verdict("verbose", ["A wczoraj grałem w piłkę."]))
      .onAnswer(shorter, verdict("concise", []));
    const { services: base, clock } = buildTestServices();
    const services = createServices({
      db: (base as unknown as { db: Parameters<typeof createServices>[0]["db"] }).db,
      clock,
      grader: { provider: grader, maxCallsPerSession: 20, timeoutMs: 8000 },
      lessonSpeech: fakeLessonSpeechDeps(new FakeDictationSttProvider({ status: "ok", text: verbose, confidence: 0.96 })),
    });
    const child = await createChild(services, { displayName: "Skracanie mowy", avatarKey: "owl" });
    const { deckId } = await seedSchoolDeck(child.id, { expectedForm: "one_sentence", secondObjective: true });
    const openTask = await reachOpenTask(services, child.id, deckId, true);
    await dictateLessonAnswer(services, { taskId: openTask.taskId }, { bytes: wavBytes(3), mimeType: "audio/wav", locale: "pl-PL" });
    await submitAttempt(services, { taskId: openTask.taskId, clientAttemptId: randomUUID(), modality: "text", text: verbose, inputMethod: "speech" });

    const followUp = (await nextTask(services, openTask.sessionId))!;
    expect(followUp.prompt).toMatchObject({ kind: "lesson_shorten" });
    const revision = await submitAttempt(services, { taskId: followUp.taskId, clientAttemptId: randomUUID(), modality: "text", text: shorter });
    expect(revision.feedback!.kind).toBe("great");
    expect(grader.requests.map((request) => request.school!.spoken)).toEqual([true, true]);
    // Sposób wprowadzenia poprawki zostaje zapisany zgodnie z prawdą: klawiatura.
    const stored = await pool.query<{ answer: Record<string, unknown> }>("select answer from learning_app.attempts where task_id = $1", [followUp.taskId]);
    expect(stored.rows[0]!.answer).toEqual({ text: shorter });
  });
});
