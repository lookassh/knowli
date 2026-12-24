import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messages, UiAudioExtraKeySchema, UiAudioKeySchema } from "@learning/contracts";
import { createKidApiClient, KidApiError, KidTimeoutError } from "../api/client";
import type {
  AttemptDto,
  DisclosureDto,
  FeedbackDto,
  KidDeckDto,
  KidProfileDto,
  LessonMockTestSummaryDto,
  PresentationCompletionDto,
  SessionDto,
  SessionSummaryDto,
  MockTestSummaryDto,
  TaskDto,
} from "@learning/contracts";
import type { KidApi } from "../api/KidApi";
import type { AudioPlaybackOptions, AudioPlayer, MicrophonePermission, PlatformMedia, RecorderOptions, SpeechRecorder } from "../media/platform";
import { LevelMonitorUnavailableError } from "../media/platform";
import { createMemoryPreferences, micChoiceKey, MIC_DENIED_KEY, type LocalPreferences } from "../storage";
import { createMemoryActivityDraftStore } from "./activity-draft-store";
import { LearningSessionController, messageForError, type LearningScreen } from "./session-controller";
import { format } from "../format";

/**
 * Testy jednostkowe sterownika przepływu (RF5 i kontrakt e2e zadania 9):
 * logika bez Reacta, na pełnych fake-ach API i mediów.
 */

const PROFILE_A: KidProfileDto = { childId: "11111111-1111-1111-1111-111111111111", displayName: "Ola", avatarKey: "fox", recordingMode: "hold" };
const PROFILE_B: KidProfileDto = { childId: "22222222-2222-2222-2222-222222222222", displayName: "Ewa", avatarKey: "bear", recordingMode: "toggle" };

function sessionDto(childId: string, sessionId: string, microphoneEnabled: boolean): SessionDto {
  return {
    mode: "training",
    sessionId,
    childId,
    deckId: "33333333-3333-3333-3333-333333333333",
    deckVersionId: "44444444-4444-4444-4444-444444444444",
    policyId: "learning-v1",
    microphoneEnabled,
    canRead: true,
    vocabularyFormat: "standard",
    state: "active",
    taskBudget: 12,
    tasksIssued: 0,
    assessedTasksIssued: 0,
    startedAt: "2026-10-07T16:00:00.000Z",
    resumed: false,
  };
}

/** Jak serwer: zadanie obrazkowe ma typ ćwiczenia bez przedrostka; tylko wybór słowa do obrazka ma własny. */
const PICTURE_EXERCISES: Partial<Record<TaskDto["prompt"]["kind"], TaskDto["exerciseType"]>> = {
  picture_exposure: "exposure", picture_listening: "listening", picture_recall: "recall", picture_speech: "speech",
};

function taskDto(taskId: string, prompt: TaskDto["prompt"], remaining = 5): TaskDto {
  return {
    taskId,
    sessionId: "55555555-5555-5555-5555-555555555555",
    ordinal: 0,
    exerciseType: PICTURE_EXERCISES[prompt.kind] ?? prompt.kind as TaskDto["exerciseType"],
    direction: null,
    state: "issued",
    prompt,
    remainingAssessed: remaining,
  };
}

function attemptDto(overrides: Partial<AttemptDto> = {}): AttemptDto {
  return {
    // Jak na serwerze: każda próba ma własny identyfikator.
    attemptId: crypto.randomUUID(),
    taskId: "77777777-7777-7777-7777-777777777777",
    state: "completed",
    modality: "text",
    feedback: { kind: "great" },
    taskState: "completed",
    stepId: "step",
    receivedAt: "2026-10-07T16:00:01.000Z",
    completedAt: "2026-10-07T16:00:01.000Z",
    ...overrides,
  };
}

function makeRecorder(opts: { failStartWith?: unknown; startGate?: Promise<void>; sharedLog?: string[] } = {}): SpeechRecorder & {
  cancelled: number;
  stopped: number;
  started: number;
  fail(): void;
  setFailureHandler(callback?: () => void): void;
  hitLimit(): void;
  setLimitHandler(callback?: () => void): void;
  setLevelHandler(callback?: (level: number) => void): void;
  setMicrophoneReadyHandler(callback?: () => Promise<void> | void): void;
  pushLevel(level: number): void;
} {
  const state = { cancelled: 0, stopped: 0, started: 0 };
  let onError: (() => void) | undefined;
  let onLimit: (() => void) | undefined;
  let onLevel: ((level: number) => void) | undefined;
  let onMicrophoneReady: (() => Promise<void> | void) | undefined;
  return {
    fail() { onError?.(); },
    setFailureHandler(callback) { onError = callback; },
    hitLimit() { onLimit?.(); },
    setLimitHandler(callback) { onLimit = callback; },
    setLevelHandler(callback) { onLevel = callback; },
    setMicrophoneReadyHandler(callback) { onMicrophoneReady = callback; },
    pushLevel(level: number) { onLevel?.(level); },
    get cancelled() {
      return state.cancelled;
    },
    get stopped() {
      return state.stopped;
    },
    get started() {
      return state.started;
    },
    get active() {
      return false;
    },
    async start() {
      // awaria startu przerywa PRZED hookiem „teraz mów” i PRZED rozpoczęciem
      // przechwytywania (PR #109, P1 #2) — licznik started rośnie tylko przy
      // udanym starcie; awaria jest jednorazowa, kolejna próba działa
      if (opts.failStartWith !== undefined) {
        const failure = opts.failStartWith;
        opts.failStartWith = undefined;
        throw failure;
      }
      state.started += 1;
      await opts.startGate;
      // symetrycznie do BrowserRecorder: sygnał „teraz mów” awaitujemy PRZED
      // rozpoczęciem przechwytywania (quick 261021-lsw)
      await onMicrophoneReady?.();
      opts.sharedLog?.push("capture");
    },
    async stop() {
      state.stopped += 1;
      return { bytes: new Uint8Array([1, 2, 3]), mimeType: "audio/webm" };
    },
    cancel() {
      state.cancelled += 1;
    },
  };
}

function makeMedia(recorder: ReturnType<typeof makeRecorder>, playGate?: Promise<void>, onStopPlayback?: () => void, failPlaybackBeforeStart = false, playbackDurationMs: number | null = null, sharedLog?: string[], microphonePermission: MicrophonePermission = "granted"): PlatformMedia & { playUrls: string[]; playOptions: (AudioPlaybackOptions | undefined)[]; rejectNextPlays: number; deferStart: boolean; pendingStarts: ((durationMs: number | null) => void)[]; stops: number; failPlayback: boolean; beeps: string[]; preloadedImages: string[]; lastRecorderOptions?: RecorderOptions; permissionQueries: number; setMicrophonePermission(next: MicrophonePermission): void } {
  // Każde wywołanie play() czeka na bramkę albo na stop() — jak `#settle` adaptera.
  const interruptions = new Set<() => void>();
  const media = {
    playUrls: [] as string[],
    playOptions: [] as (AudioPlaybackOptions | undefined)[],
    /** Tyle kolejnych wywołań play() rzuci błąd przed `onStarted`. */
    rejectNextPlays: 0,
    /** Start (`onStarted`) odkładany do `pendingStarts` — test woła go sam, także spóźniony. */
    deferStart: false,
    pendingStarts: [] as ((durationMs: number | null) => void)[],
    stops: 0,
    failPlayback: failPlaybackBeforeStart,
    beeps: [] as string[],
    preloadedImages: [] as string[],
    async preloadImage(url: string) {
      media.preloadedImages.push(url);
    },
    lastRecorderOptions: undefined as RecorderOptions | undefined,
    permissionQueries: 0,
    setMicrophonePermission(next: MicrophonePermission) {
      microphonePermission = next;
    },
    async prepareMicrophone() {
      sharedLog?.push("prepareMicrophone");
    },
    async getMicrophonePermission() {
      media.permissionQueries += 1;
      sharedLog?.push(`permission:${microphonePermission}`);
      return microphonePermission;
    },
    async playBeep(kind: "start" | "end") {
      media.beeps.push(kind);
      sharedLog?.push(`beep:${kind}`);
    },
    createRecorder: (options?: RecorderOptions) => {
      recorder.setFailureHandler(options?.onError);
      recorder.setLimitHandler(options?.onLimitReached);
      recorder.setLevelHandler(options?.onLevel);
      recorder.setMicrophoneReadyHandler(options?.onMicrophoneReady);
      media.lastRecorderOptions = options;
      return recorder;
    },
    player: {
      async play(url: string, onStarted?: (durationMs: number | null) => void, options?: AudioPlaybackOptions) {
        media.playUrls.push(url);
        media.playOptions.push(options);
        if (media.failPlayback) throw new Error("autoplay blocked");
        if (media.rejectNextPlays > 0) {
          media.rejectNextPlays -= 1;
          throw new Error("autoplay blocked");
        }
        let interrupt!: () => void;
        const interrupted = new Promise<void>((resolve) => { interrupt = resolve; });
        interruptions.add(interrupt);
        if (media.deferStart) {
          if (onStarted) media.pendingStarts.push(onStarted);
        } else {
          onStarted?.(playbackDurationMs);
        }
        try {
          await Promise.race([playGate, interrupted]);
        } finally {
          interruptions.delete(interrupt);
        }
      },
      stop() {
        media.stops += 1;
        for (const interrupt of interruptions) interrupt();
        interruptions.clear();
        if (media.playUrls.length > 0) onStopPlayback?.();
      },
    } satisfies AudioPlayer,
  };
  return media;
}

interface ApiState {
  submitError?: unknown;
  profiles: KidProfileDto[];
  listProfilesFailureCount?: number;
  listProfilesGate?: Promise<void>;
  decks: KidDeckDto[];
  tasks: TaskDto[];
  attempts: AttemptDto[];
  disclosures: { taskId: string; kind: string }[];
  presentations: string[];
  endedSessions: string[];
  disabledSessions: string[];
  startedSessions: { childId: string; microphoneEnabled: boolean; supportsPictureVocabulary: boolean }[];
  listDeckRequests?: { childId: string; microphoneEnabled?: boolean }[];
  listDeckResponses?: KidDeckDto[][];
  listDecksError?: unknown;
  startSessionResponse?: Partial<SessionDto>;
  submissions: { taskId: string; clientAttemptId: string; modality: string }[];
  speechSubmissions: { taskId: string; clientAttemptId: string }[];
  observations: string[];
  /** Gdy ustawione, submitAnswer rzuca TypeError (brak sieci). */
  networkDown: boolean;
  disclosureGate?: Promise<void>;
  readAttemptGate?: Promise<void>;
  endSessionGate?: Promise<void>;
  mockSummaryGate?: Promise<void>;
  lessonMockSummaryGate?: Promise<void>;
  mockSummaryError?: unknown;
  mockSolutions?: MockTestSummaryDto["solutions"];
  lessonMockSummaryError?: unknown;
  disclosureError?: unknown;
  feedbackAudioGate?: Promise<void>;
  feedbackAudioError?: unknown;
  feedbackAudioAssetId?: string;
  feedbackAudioCalls: string[];
  /** Zamrożone raporty aktywności dostarczone przy końcu sesji. */
  endReports: import("@learning/contracts").SessionActivityReport[];
  endSessionError?: unknown;
  /** Stan z /end; serwer zamyka przerwaną kartkówkę jako `ended`. Domyślnie `completed`. */
  endState?: SessionSummaryDto["state"];
  endActivityResult?: import("@learning/contracts").SessionActivityResultDto;
  activityResults: Array<import("@learning/contracts").SessionActivityResultDto | Error>;
  activityResultCalls: string[];
  uiAudioReady?: boolean;
  uiAudioReadFailureCount?: number;
  uiAudioReadCalls?: number;
  lessonMockSummary?: LessonMockTestSummaryDto;
  disableError?: unknown;
  disableGate?: Promise<void>;
  startSessionIds?: string[];
  nextTaskCalls?: number;
  nextTaskGate?: Promise<void>;
}

function makeApi(state: ApiState): KidApi {
  return {
    async readUiAudio() {
      state.uiAudioReadCalls = (state.uiAudioReadCalls ?? 0) + 1;
      if ((state.uiAudioReadFailureCount ?? 0) > 0) {
        state.uiAudioReadFailureCount = state.uiAudioReadFailureCount! - 1;
        throw new TypeError("fetch failed");
      }
      return state.uiAudioReady ? { ready: true, assets: { recall: "asset-guidance" } } : { ready: false, assets: {} };
    },
    async listProfiles() {
      await state.listProfilesGate;
      if ((state.listProfilesFailureCount ?? 0) > 0) {
        state.listProfilesFailureCount = state.listProfilesFailureCount! - 1;
        throw new TypeError("fetch failed");
      }
      if (state.networkDown) throw new TypeError("fetch failed");
      return state.profiles;
    },
    async listDecks(childId, options) {
      state.listDeckRequests?.push({ childId, microphoneEnabled: options?.microphoneEnabled });
      if (state.listDecksError !== undefined) throw state.listDecksError;
      return state.listDeckResponses?.shift() ?? state.decks;
    },
    async startSession(input) {
      state.startedSessions.push({ childId: input.childId, microphoneEnabled: input.microphoneEnabled, supportsPictureVocabulary: input.supportsPictureVocabulary === true });
      const profile = state.profiles.find((item) => item.childId === input.childId);
      const deck = state.decks.find((item) => item.deckId === input.deckId);
      const sessionId = state.startSessionIds?.shift() ?? "55555555-5555-5555-5555-555555555555";
      return { ...sessionDto(input.childId, sessionId, input.microphoneEnabled), canRead: profile?.canRead ?? true, vocabularyFormat: deck?.vocabularyFormat ?? "standard", mode: input.mode ?? "training", ...state.startSessionResponse };
    },
    async nextTask() {
      state.nextTaskCalls = (state.nextTaskCalls ?? 0) + 1;
      await state.nextTaskGate;
      return state.tasks.shift() ?? null;
    },
    async submitAnswer(input) {
      if (state.submitError) throw state.submitError;
      if (state.networkDown) throw new TypeError("fetch failed");
      state.submissions.push({ taskId: input.taskId, clientAttemptId: input.clientAttemptId, modality: input.modality });
      return state.attempts.length > 0 ? (state.attempts.shift()!) : attemptDto({ taskId: input.taskId, modality: input.modality });
    },
    async submitSpeech(taskId, clientAttemptId) {
      state.speechSubmissions.push({ taskId, clientAttemptId });
      return state.attempts.length > 0 ? (state.attempts.shift()!) : attemptDto({ taskId, modality: "audio" });
    },
    async readAttempt(attemptId) {
      await state.readAttemptGate;
      return state.attempts.length > 0 ? (state.attempts.shift()!) : attemptDto({ attemptId });
    },
    async authorizeDisclosure(taskId, kind): Promise<DisclosureDto> {
      state.disclosures.push({ taskId, kind });
      if (state.disclosureError !== undefined) throw state.disclosureError;
      await state.disclosureGate;
      return { taskId, stepId: "d1", kind, reveal: kind === "hint" ? { target: "Thursday" } : null, audioAssetId: "88888888-8888-4888-8888-888888888888" };
    },
    async authorizeFeedbackAudio(attemptId) {
      state.feedbackAudioCalls.push(attemptId);
      await state.feedbackAudioGate;
      if (state.feedbackAudioError !== undefined) throw state.feedbackAudioError;
      return { attemptId, taskId: "77777777-7777-7777-7777-777777777777", stepId: "f-audio", audioAssetId: state.feedbackAudioAssetId ?? "reference-audio" };
    },
    async completePresentation(taskId): Promise<PresentationCompletionDto> {
      state.presentations.push(taskId);
      return { taskId, state: "completed", completedAt: "2026-10-07T16:00:02.000Z" };
    },
    async recordObservation(input) {
      state.observations.push(input.kind);
      return undefined;
    },
    async endSession(sessionId, activityReport): Promise<SessionSummaryDto> {
      await state.endSessionGate;
      if (state.endSessionError !== undefined) throw state.endSessionError;
      state.endedSessions.push(sessionId);
      if (activityReport !== undefined) state.endReports.push(activityReport);
      return { sessionId, state: state.endState ?? "completed", tasksIssued: 3, assessedTasksIssued: 2, endedAt: "2026-10-07T16:05:00.000Z",
        independentSuccesses: { recall: 0, spelling: 0 }, practiceItems: [],
        ...(state.endActivityResult === undefined ? {} : { activity: state.endActivityResult }) };
    },
    async disableMicrophone(sessionId) {
      state.disabledSessions.push(sessionId);
      await state.disableGate;
      if (state.disableError !== undefined) throw state.disableError;
      return { ...sessionDto(PROFILE_A.childId, sessionId, false), canRead: false, vocabularyFormat: "picture" };
    },
    async readMockTestSummary(sessionId) {
      await state.mockSummaryGate;
      if (state.mockSummaryError !== undefined) throw state.mockSummaryError;
      if (state.networkDown) throw new TypeError("fetch failed");
      return { sessionId, deckId: DECK.deckId, state: "completed", complete: true, taskBudget: 2, answeredCount: 2, solutions: state.mockSolutions ?? [] };
    },
    async readLessonMockTestSummary(sessionId) {
      await state.lessonMockSummaryGate;
      if (state.lessonMockSummaryError !== undefined) throw state.lessonMockSummaryError;
      if (state.networkDown) throw new TypeError("fetch failed");
      return state.lessonMockSummary ?? { sessionId, deckId: LESSON_DECK.deckId, state: "completed", complete: true, taskBudget: 2, answeredCount: 2, solutions: [] };
    },
    async readSessionActivityResult(sessionId) {
      state.activityResultCalls.push(sessionId);
      const result = state.activityResults.shift() ?? state.endActivityResult ?? { status: "already_started", pointsAwarded: 0, errorCode: null };
      if (result instanceof Error) throw result;
      return result;
    },
    mediaUrl(assetId) {
      return `https://media.test/${assetId}`;
    },
  };
}

const DECK: KidDeckDto = {
  mockTestAvailable: true,
  activeSession: null,
  deckId: "33333333-3333-3333-3333-333333333333",
  title: "Dni tygodnia",
  itemCount: 7,
  independentlyRecalledCount: 0,
  testDate: null,
  recommended: true,
};

const LESSON_DECK: KidDeckDto = {
  mockTestAvailable: true,
  activeSession: null,
  deckId: "66666666-6666-6666-6666-666666666666",
  title: "Czas Present Simple",
  itemCount: 0,
  independentlyRecalledCount: 0,
  testDate: null,
  recommended: true,
  kind: "lesson",
  subjectTitle: "Angielski",
};

function makeHarness(
  state: ApiState,
  options: { api?: KidApi; failStartWith?: unknown; startGate?: Promise<void>; initialChildId?: string; playGate?: Promise<void>; onStopPlayback?: () => void; failPlaybackBeforeStart?: boolean; playbackDurationMs?: number | null; storage?: LocalPreferences; activityClock?: import("./activity-report").ActivityClock; activityDrafts?: ReturnType<typeof createMemoryActivityDraftStore>; sharedLog?: string[]; microphonePermission?: MicrophonePermission } = {},
) {
  const recorder = makeRecorder(options);
  const media = makeMedia(recorder, options.playGate, options.onStopPlayback, options.failPlaybackBeforeStart, options.playbackDurationMs, options.sharedLog, options.microphonePermission ?? "granted");
  const storage = options.storage ?? createMemoryPreferences();
  const api = options.api ?? makeApi(state);
  const activityDrafts = options.activityDrafts ?? createMemoryActivityDraftStore();
  const controller = new LearningSessionController({
    api,
    media,
    storage,
    activityDrafts,
    ...(options.initialChildId === undefined ? {} : { initialChildId: options.initialChildId }),
    ...(options.activityClock === undefined ? {} : { activityClock: options.activityClock }),
    pollIntervalMs: 1,
  });
  return { controller, recorder, media, storage, state, api, activityDrafts };
}

async function startAtTask(state: ApiState, task: TaskDto, recorderOpts?: { failStartWith?: unknown; startGate?: Promise<void>; playGate?: Promise<void>; onStopPlayback?: () => void; failPlaybackBeforeStart?: boolean; playbackDurationMs?: number | null; storage?: LocalPreferences; microphone?: boolean; activityDrafts?: ReturnType<typeof createMemoryActivityDraftStore>; activityClock?: import("./activity-report").ActivityClock; sharedLog?: string[]; microphonePermission?: MicrophonePermission }) {
  state.tasks = [task];
  const harness = makeHarness(state, recorderOpts);
  await harness.controller.start();
  await harness.controller.selectProfile(state.profiles[0]!.childId);
  if (recorderOpts?.microphone !== false) harness.controller.setMicrophone(true);
  await harness.controller.startLearning(DECK.deckId);
  return harness;
}

describe("LearningSessionController", () => {
  it("nie pozwala, by start sprzed teardown nadpisał nowszy wybór profilu", async () => {
    let releaseFirst!: () => void;
    const state = baseState();
    state.listProfilesGate = new Promise<void>(resolve => { releaseFirst = resolve; });
    const harness = makeHarness(state);
    const firstStart = harness.controller.start();
    await Promise.resolve();

    harness.controller.teardown();
    state.listProfilesGate = undefined;
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_B.childId);
    releaseFirst();
    await firstStart;

    expect(harness.controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_B.childId });
    harness.controller.teardown();
  });

  it("starts learning without waiting for a background profile refresh when microphone is off", async () => {
    const state = baseState();
    let release!: () => void;
    const harness = makeHarness(state);
    await harness.controller.start();
    state.listProfilesGate = new Promise<void>(resolve => { release = resolve; });
    await harness.controller.selectProfile(PROFILE_A.childId);
    const starting = harness.controller.startLearning(DECK.deckId);
    await Promise.resolve();
    await Promise.resolve();
    expect(state.startedSessions).toEqual([{ childId: PROFILE_A.childId, microphoneEnabled: false, supportsPictureVocabulary: true }]);
    release();
    await starting;
    harness.controller.teardown();
  });

  it("zachowuje zgodność ze starszym hostem KidApi bez endpointu wyniku asynchronicznego", async () => {
    const state = baseState();
    state.tasks = [taskDto("legacy-host", { kind: "recall", prompt: "czwartek" })];
    state.endActivityResult = { status: "already_started", pointsAwarded: 0, errorCode: null };
    const { readSessionActivityResult: _readResult, ...legacyApi } = makeApi(state);
    const harness = makeHarness(state, { api: legacyApi });

    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    await harness.controller.startLearning(DECK.deckId);
    await harness.controller.endNow();

    expect(harness.controller.getScreen()).toMatchObject({ kind: "summary", summary: { activity: { status: "already_started" } } });
    expect(state.activityResultCalls).toEqual([]);
    harness.controller.teardown();
  });

  it("applies the newest same-epoch profile response and uses its recording mode", async () => {
    const state = baseState();
    const harness = makeHarness(state);
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    await new Promise(resolve => setTimeout(resolve, 0));
    let resolveOlder!: (profiles: KidProfileDto[]) => void;
    let resolveNewer!: (profiles: KidProfileDto[]) => void;
    const older = new Promise<KidProfileDto[]>(resolve => { resolveOlder = resolve; });
    const newerProfiles = [{ ...PROFILE_A, displayName: "Ola aktualna", recordingMode: "toggle" as const }, PROFILE_B];
    const newer = new Promise<KidProfileDto[]>(resolve => { resolveNewer = resolve; });
    vi.spyOn(harness.api, "listProfiles")
      .mockImplementationOnce(() => older)
      .mockImplementationOnce(() => newer)
      .mockResolvedValue(newerProfiles);
    const olderRefresh = harness.controller.refreshProfiles();
    const newerRefresh = harness.controller.refreshProfiles();
    resolveNewer(newerProfiles);
    await newerRefresh;
    resolveOlder([PROFILE_A, PROFILE_B]);
    await olderRefresh;
    expect(harness.controller.getScreen()).toMatchObject({ kind: "deck" });
    expect((harness.controller.getScreen() as Extract<ReturnType<typeof harness.controller.getScreen>, { kind: "deck" }>).profiles[0])
      .toMatchObject({ displayName: "Ola aktualna", recordingMode: "toggle" });
    state.tasks = [taskDto("fresh-mode", { kind: "recall", prompt: "Thursday" })];
    harness.controller.setMicrophone(true);
    await harness.controller.startLearning(DECK.deckId);
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", recordingMode: "toggle" });
    harness.controller.teardown();
  });

  it("keeps the last confirmed daily activity when its refresh is unavailable", async () => {
    const confirmed = { ...PROFILE_A, todayActivitySeconds: 25 * 60 };
    const state = baseState();
    state.profiles = [confirmed, PROFILE_B];
    const harness = makeHarness(state);
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    await new Promise(resolve => setTimeout(resolve, 0));

    state.profiles = [{ ...PROFILE_A, todayActivityUnavailable: true }, PROFILE_B];
    await harness.controller.refreshProfiles();

    const screen = harness.controller.getScreen();
    expect(screen.kind).toBe("deck");
    if (screen.kind !== "deck") throw new Error("Expected deck screen");
    expect(screen.profiles[0]).toMatchObject({
      childId: PROFILE_A.childId,
      todayActivitySeconds: 25 * 60,
      todayActivityUnavailable: false,
    });
    harness.controller.teardown();
  });

  it.each(["answer", "presentation"])("locks %s while the server accepts the step", async (operation) => {
    const task = taskDto("telemetry-gate", operation === "answer" ? { kind: "recall", prompt: "czwartek" } : { kind: "exposure", source: "czwartek", target: "Thursday", audioAssetId: "audio", example: null, exampleAudioAssetId: null, imageAssetId: null, visualType: "none" });
    const harness = await startAtTask(baseState(), task);
    await new Promise((resolve) => setTimeout(resolve, 0));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    if (operation === "answer") {
      vi.spyOn(harness.api, "submitAnswer").mockImplementation(async (input) => { await gate; return makeApi(harness.state).submitAnswer(input); });
    } else {
      vi.spyOn(harness.api, "completePresentation").mockImplementation(async (taskId) => { await gate; return makeApi(harness.state).completePresentation(taskId); });
    }
    const act = () => operation === "answer" ? harness.controller.answerText("Thursday") : harness.controller.completePresentation();
    const first = act();
    const second = act();
    expect(harness.controller.getScreen()).toMatchObject({ busy: true, transitioning: true });
    release();
    await Promise.all([first, second]);
    expect(operation === "answer" ? harness.state.submissions : harness.state.presentations).toHaveLength(1);
    harness.controller.teardown();
  });

  it("shows neutral choice and transition state before grading responds", async () => {
    const chosen = "88888888-8888-8888-8888-888888888888";
    const task = taskDto("instant-neutral-choice", {
      kind: "listening", options: [{ id: chosen, text: "czwartek" }],
      audioAssetId: "99999999-9999-4999-8999-999999999999",
    });
    const harness = await startAtTask(baseState(), task);
    await new Promise((resolve) => setTimeout(resolve, 0));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(harness.api, "submitAnswer").mockImplementation(async (input) => { await gate; return makeApi(harness.state).submitAnswer(input); });

    const answer = harness.controller.answerChoice(chosen);
    expect(harness.controller.getScreen()).toMatchObject({
      kind: "learning", busy: true, transitioning: true, pendingChoiceId: chosen,
    });
    expect(harness.state.submissions).toHaveLength(0);

    release();
    await answer;
    expect(harness.controller.getScreen()).toMatchObject({ transitioning: false, pendingChoiceId: null });
    harness.controller.teardown();
  });

  it("refreshes profile rewards after a session and when returning to profiles", async () => {
    const harness = await startAtTask(baseState(), taskDto("profile-refresh", { kind: "recall", prompt: "czwartek" }));
    const updated = { ...PROFILE_A, displayName: "Ola po sesji" };
    harness.state.profiles = [updated];
    await harness.controller.endNow();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "summary", profiles: [updated] });
    harness.state.profiles = [{ ...updated, displayName: "Ola po powrocie" }];
    await harness.controller.switchProfile();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "profile", profiles: [{ displayName: "Ola po powrocie" }] });
    harness.controller.teardown();
  });

  it("wybiera polskie komunikaty dla znanych przyczyn walidacji obrazkowej", () => {
    expect(messageForError(new KidApiError("validation", false, "picture_client_update_required"))).toContain("Zaktualizuj aplikację");
    expect(messageForError(new KidApiError("validation", false, "vocabulary_requires_reading"))).toContain("wymaga umiejętności czytania");
    expect(messageForError(new KidApiError("validation", false, "non_reader_mock_test_unavailable"))).toContain("Kartkówka nie jest dostępna");
    expect(messageForError(new KidApiError("validation", false, "picture_guidance_unavailable"))).toContain("Nie słychać polecenia");
    expect(messageForError(new KidApiError("validation", false, "picture_audio_unavailable"))).toContain("Nie słychać nagrania");
    expect(messageForError(new KidApiError("validation", false))).toBe(messages.errors.validation);
  });
  it("autoryzuje wzorzec z bieżącego wyniku przed odtworzeniem", async () => {
    const state = baseState();
    const task = taskDto("77777777-7777-7777-7777-777777777777", { kind: "recall", prompt: "czwartek" });
    state.attempts = [attemptDto({ taskId: task.taskId, attemptId: "66666666-6666-6666-6666-666666666666", modality: "audio", feedback: { kind: "almost", referenceAudioAvailable: true } })];
    const harness = await startAtTask(state, task);
    await harness.controller.answerText("Thursday");
    await harness.controller.playFeedbackAudio();
    expect(state.feedbackAudioCalls).toEqual(["66666666-6666-6666-6666-666666666666"]);
    expect(harness.media.playUrls).toEqual(["https://media.test/reference-audio"]);
  });

  it("wysyła zaznaczone pojęcia kluczowe jako odpowiedź selection bez duplikatów", async () => {
    const keywords = taskDto("keywords-task", { kind: "lesson_keywords", instructionPl: "Wybierz.", prompt: "Na czym polega fotosynteza?",
      options: ["a", "b", "c", "d"].map((letter) => ({ id: `opt-${letter}`, text: letter })), minSelected: 2, maxSelected: 3 });
    const harness = await startAtTask(baseState(), keywords);
    const submit = vi.spyOn(harness.api, "submitAnswer");
    await harness.controller.answerSelection(["opt-c", "opt-a", "opt-c"]);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![0]).toMatchObject({ taskId: "keywords-task", modality: "selection", itemIds: ["opt-c", "opt-a"] });
    expect(harness.state.submissions.at(-1)).toMatchObject({ modality: "selection" });
    harness.controller.teardown();
  });

  it("deklaruje wsparcie zestawów obrazkowych i odtwarza słuchanie od razu i na prośbę", async () => {
    const listening = taskDto("picture-listening", { kind: "picture_listening", audioAssetId: "asset-listening", options: [
      { id: "option-1", labelPl: "czerwony", visual: { kind: "color", color: "#ff0000" } },
      { id: "option-2", labelPl: "niebieski", visual: { kind: "color", color: "#0000ff" } },
    ] });
    const harness = await startAtTask(baseState(), listening);
    expect(harness.state.startedSessions[0]).toMatchObject({ supportsPictureVocabulary: true });
    expect(harness.media.playUrls).toEqual(["https://media.test/asset-listening"]);
    await harness.controller.playTaskAudio();
    expect(harness.media.playUrls).toEqual(["https://media.test/asset-listening", "https://media.test/asset-listening"]);
  });

  it("nie odtwarza instrukcji podczas uruchamiania ani nagrywania mikrofonu", async () => {
    const state = baseState();
    state.uiAudioReady = true;
    const speech = taskDto("picture-speech-guidance", {
      kind: "picture_speech", audioAssetId: "asset-pattern", visual: { kind: "color", color: "#ff0000" },
    });
    let release!: () => void;
    const startGate = new Promise<void>((resolve) => { release = resolve; });
    const harness = await startAtTask(state, speech, { startGate });
    harness.media.playUrls.length = 0;
    await harness.controller.prepareMicrophone();
    const recording = harness.controller.startRecording();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "starting" });
    await harness.controller.playGuidance("recall");
    expect(harness.media.playUrls).toEqual([]);
    release();
    await recording;
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
    await harness.controller.playGuidance("recall");
    expect(harness.media.playUrls).toEqual([]);
    harness.controller.teardown();
  });

  it("wiszący katalog instrukcji nie zatrzymuje profili, a spóźniony działa od razu", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      const harness = makeHarness(state, { initialChildId: PROFILE_A.childId });
      let arrive!: (catalog: Awaited<ReturnType<KidApi["readUiAudio"]>>) => void;
      const read = vi.spyOn(harness.api, "readUiAudio").mockReturnValueOnce(new Promise((resolve) => { arrive = resolve; }));
      void harness.controller.start();
      expect(read, "razem z profilami, nie po nich").toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(harness.controller.getScreen().kind).toBe("loading");
      await vi.advanceTimersByTimeAsync(1);
      const shown = harness.controller.getScreen();
      expect(shown.kind).toBe("deck");

      arrive({ ready: true, assets: {}, extraAssets: { ask_parent_deck: "asset-guidance" } });
      await vi.advanceTimersByTimeAsync(0);
      // Ekran dowiaduje się o nagraniu: pusta lista pokazuje wtedy głośnik.
      expect(harness.controller.getScreen()).not.toBe(shown);
      expect(harness.controller.getScreen()).toEqual(shown);
      await harness.controller.playGuidance("ask_parent_deck");
      expect(harness.media.playUrls).toEqual(["https://media.test/asset-guidance"]);
      expect(read).toHaveBeenCalledTimes(1);
      harness.controller.teardown();
    } finally { vi.useRealTimers(); }
  });

  it("szybki katalog instrukcji jest gotowy razem z profilami, bez czekania", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      state.uiAudioReady = true;
      const harness = makeHarness(state);
      void harness.controller.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.controller.getScreen().kind).toBe("profile");
      expect(harness.controller.hasGuidance("recall")).toBe(true);
      expect(state.uiAudioReadCalls).toBe(1);
      harness.controller.teardown();
    } finally { vi.useRealTimers(); }
  });

  it("spóźniona porażka pierwszego odczytu nie kasuje katalogu pobranego po dotknięciu", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      state.uiAudioReady = true;
      const harness = makeHarness(state);
      let fail!: (error: Error) => void;
      vi.spyOn(harness.api, "readUiAudio").mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
      void harness.controller.start();
      await vi.advanceTimersByTimeAsync(5_000);
      await harness.controller.playGuidance("recall");
      fail(new TypeError("fetch failed"));
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.controller.hasGuidance("recall")).toBe(true);
      harness.controller.teardown();
    } finally { vi.useRealTimers(); }
  });

  it("w zadaniu przekroczony czas żądania pokazuje ponowienie bez „Nie ma internetu”", async () => {
    const state = baseState();
    const harness = await startAtTask(state, taskDto("timeout-in-task", { kind: "recall", prompt: "czwartek" }));
    state.submitError = new KidTimeoutError();
    await harness.controller.answerText("Thursday");
    expect(harness.controller.getScreen()).toMatchObject({ offline: true, timedOut: true });
    harness.controller.markOffline();
    expect(harness.controller.getScreen()).toMatchObject({ offline: true, timedOut: false });
    harness.controller.teardown();
  });

  it("ponawia pobranie katalogu instrukcji po błędzie i pustym katalogu", async () => {
    const state = baseState();
    state.uiAudioReadFailureCount = 1;
    const recall = taskDto("guidance-retry", { kind: "recall", prompt: "czwartek" });
    const harness = await startAtTask(state, recall);
    expect(state.uiAudioReadCalls).toBe(1);

    await expect(harness.controller.playGuidance("recall")).rejects.toThrow("UI audio unavailable");
    expect(state.uiAudioReadCalls).toBe(2);
    state.uiAudioReady = true;
    await harness.controller.playGuidance("recall");

    expect(state.uiAudioReadCalls).toBe(3);
    expect(harness.media.playUrls).toEqual(["https://media.test/asset-guidance"]);
  });

  it("odświeża niegotowy katalog instrukcji przy ponownej próbie", async () => {
    const state = baseState();
    const recall = taskDto("guidance-catalog-not-ready", { kind: "recall", prompt: "czwartek" });
    const harness = await startAtTask(state, recall);
    expect(state.uiAudioReadCalls).toBe(1);

    state.uiAudioReady = true;
    await harness.controller.playGuidance("recall");

    expect(state.uiAudioReadCalls).toBe(2);
    expect(harness.media.playUrls).toEqual(["https://media.test/asset-guidance"]);
  });

  it("udostępnia ponowienie i zakończenie, gdy odtwarzacz nie dekoduje audio zadania", async () => {
    const speech = taskDto("picture-speech-audio-error", {
      kind: "picture_speech", audioAssetId: "asset-pattern", visual: { kind: "color", color: "#ff0000" },
    });
    const harness = await startAtTask(baseState(), speech);
    harness.media.player.play = async () => { throw new Error("decode failed"); };
    await harness.controller.playTaskAudio();
    expect(harness.controller.getScreen()).toMatchObject({ taskAudioError: "failed" });
  });

  it("komunikat o audio zadania obrazkowego zostaje po wysłaniu odpowiedzi (stabilny układ do werdyktu)", async () => {
    const state = baseState();
    const speech = taskDto("picture-speech-audio-error-keep", {
      kind: "picture_speech", audioAssetId: "asset-pattern", visual: { kind: "color", color: "#ff0000" },
    });
    state.attempts = [attemptDto({ taskId: speech.taskId, modality: "skip", taskState: "answered", feedback: { kind: "not_assessed" } })];
    const harness = await startAtTask(state, speech);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(harness.api, "submitAnswer").mockImplementation(async (input) => { await gate; return makeApi(harness.state).submitAnswer(input); });
    harness.media.player.play = async () => { throw new Error("decode failed"); };
    await harness.controller.playTaskAudio();
    expect(harness.controller.getScreen()).toMatchObject({ taskAudioError: "failed" });
    const pending = harness.controller.skip();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.controller.getScreen()).toMatchObject({ busy: true, taskAudioError: "failed" });
    release();
    await pending;
  });

  it("nie odtwarza autoryzacji, która wróciła już po zmianie karty", async () => {
    const state = baseState();
    const first = taskDto("77777777-7777-7777-7777-777777777777", { kind: "recall", prompt: "czwartek" });
    const second = taskDto("88888888-8888-8888-8888-888888888888", { kind: "recall", prompt: "wtorek" });
    state.tasks = [second];
    state.attempts = [attemptDto({ taskId: first.taskId, attemptId: "66666666-6666-6666-6666-666666666666", modality: "audio", feedback: { kind: "almost", referenceAudioAvailable: true } })];
    let release!: () => void;
    state.feedbackAudioGate = new Promise<void>((resolve) => { release = resolve; });
    const harness = await startAtTask(state, first);
    // następne zadanie istnieje już przy feedbacku — kontroler pobiera je w tle
    state.tasks = [second];
    await harness.controller.answerText("Thursday");
    const pending = harness.controller.playFeedbackAudio();
    await new Promise((resolve) => setTimeout(resolve, 0));
    state.tasks = [second];
    await harness.controller.continueLearning();
    release();
    await pending;
    expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: second.taskId }, feedback: null });
    expect(harness.media.playUrls).toEqual([]);
  });

  it("zatrzymuje aktywne odtwarzanie natychmiast po przejściu z retry", async () => {
    const state = baseState();
    const task = taskDto("77777777-7777-7777-7777-777777777777", { kind: "recall", prompt: "czwartek" });
    state.attempts = [attemptDto({ taskId: task.taskId, modality: "audio", taskState: "issued", feedback: { kind: "almost", referenceAudioAvailable: true } })];
    let release!: () => void;
    const playGate = new Promise<void>((resolve) => { release = resolve; });
    const harness = await startAtTask(state, task, { playGate });
    await harness.controller.answerText("Thursday");
    const playing = harness.controller.playFeedbackAudio();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const stopsBeforeRetry = harness.media.stops;
    const continuing = harness.controller.continueLearning();
    expect(harness.media.stops).toBeGreaterThan(stopsBeforeRetry);
    await continuing;
    release();
    await playing;
  });

  it("zatrzymuje odsłuch zanim serwer zakończy sesję", async () => {
    const state = baseState();
    const task = taskDto("77777777-7777-7777-7777-777777777777", { kind: "listening", options: [], audioAssetId: "question-audio" });
    let releasePlay!: () => void;
    const playGate = new Promise<void>((resolve) => { releasePlay = resolve; });
    const harness = await startAtTask(state, task, { playGate });
    await new Promise((resolve) => setTimeout(resolve, 0));
    let releaseEnd!: () => void;
    state.endSessionGate = new Promise<void>((resolve) => { releaseEnd = resolve; });
    const stopsBeforeEnd = harness.media.stops;
    const ending = harness.controller.endNow();
    expect(harness.media.stops).toBeGreaterThan(stopsBeforeEnd);
    releaseEnd();
    releasePlay();
    await ending;
  });

  it("przenosi długość odtwarzacza do raportu aktywności", async () => {
    const state = baseState();
    const task = taskDto("duration-forwarding", { kind: "exposure", source: "kot", target: "cat", example: null, audioAssetId: "question-audio", exampleAudioAssetId: null, imageAssetId: null, visualType: "none" });
    let now = 0;
    let finishPlayback!: () => void;
    const playGate = new Promise<void>((resolve) => { finishPlayback = resolve; });
    const harness = await startAtTask(state, task, { playbackDurationMs: 2_000, playGate, activityClock: { now: () => now } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    now = 2_000;
    finishPlayback();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await harness.controller.endNow();
    expect(state.endReports[0]?.tasks[0]?.playbacks).toEqual([
      expect.objectContaining({ assetId: "question-audio", toMs: 2_000 }),
    ]);
  });

  it("anuluje mikrofon przed oczekiwaniem na zakończenie sesji i nie wysyła próby po limicie", async () => {
    const state = baseState();
    const task = taskDto("speech", { kind: "speech", text: "apple", visualType: "none", imageAssetId: null, audioAssetId: null });
    const harness = await startAtTask(state, task);
    await harness.controller.prepareMicrophone();
    await harness.controller.startRecording();
    let releaseEnd!: () => void;
    state.endSessionGate = new Promise<void>((resolve) => { releaseEnd = resolve; });
    const ending = harness.controller.endNow();
    expect(harness.recorder.cancelled).toBe(1);
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", busy: true });
    harness.recorder.hitLimit();
    releaseEnd();
    await ending;
    expect(state.speechSubmissions).toHaveLength(0);
  });

  it("unieważnia spóźniony start mikrofonu, gdy dziecko kończy sesję", async () => {
    const state = baseState();
    const task = taskDto("speech", { kind: "speech", text: "apple", visualType: "none", imageAssetId: null, audioAssetId: null });
    let releaseStart!: () => void;
    const startGate = new Promise<void>((resolve) => { releaseStart = resolve; });
    const harness = await startAtTask(state, task, { startGate });
    await harness.controller.prepareMicrophone();
    const starting = harness.controller.startRecording();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "starting" });

    let releaseEnd!: () => void;
    state.endSessionGate = new Promise<void>((resolve) => { releaseEnd = resolve; });
    const ending = harness.controller.endNow();
    expect(harness.recorder.cancelled).toBe(1);
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", busy: true });
    releaseStart();
    await starting;
    harness.recorder.hitLimit();
    releaseEnd();
    await ending;
    expect(state.speechSubmissions).toHaveLength(0);
  });

  it("nie uruchamia opóźnionego audio zadania po anulowaniu nagrania", async () => {
    const state = baseState();
    let release!: () => void;
    state.disclosureGate = new Promise<void>((resolve) => { release = resolve; });
    const task = taskDto("77777777-7777-7777-7777-777777777777", { kind: "speech", text: "Thursday", visualType: "none", imageAssetId: null, audioAssetId: "task-audio" });
    const harness = await startAtTask(state, task);
    await harness.controller.prepareMicrophone();
    const pendingAudio = harness.controller.playTaskAudio();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const starting = harness.controller.startRecording();
    harness.controller.cancelRecording();
    await starting;
    release();
    await pendingAudio;
    expect(harness.media.playUrls).toEqual([]);
  });

  it("asynchroniczna awaria rejestratora wraca do idle bez wysyłania próby", async () => {
    const task = taskDto("speech", { kind: "speech", text: "apple", visualType: "none", imageAssetId: null, audioAssetId: null });
    const harness = await startAtTask(baseState(), task);
    await harness.controller.prepareMicrophone();
    await harness.controller.startRecording();
    harness.recorder.fail();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", recording: false, recordingNotice: expect.any(String) });
    expect(harness.state.speechSubmissions).toHaveLength(0);
  });

  it("potwierdzenie „Koniec” przerywa nagranie bez wysyłania i wycisza odtwarzanie, nie kończąc sesji", async () => {
    const state = baseState();
    const task = taskDto("speech", { kind: "speech", text: "apple", visualType: "none", imageAssetId: null, audioAssetId: null });
    const harness = await startAtTask(state, task);
    await harness.controller.prepareMicrophone();
    await harness.controller.startRecording();
    const stopsBefore = harness.media.stops;

    harness.controller.holdForEndConfirm();

    expect(harness.recorder.cancelled).toBe(1);
    expect(harness.media.stops).toBeGreaterThan(stopsBefore);
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", recordingPhase: "idle", busy: false, task: { taskId: task.taskId } });
    harness.recorder.hitLimit();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state.speechSubmissions).toHaveLength(0);
    expect(state.endedSessions).toHaveLength(0);
    expect(harness.recorder.started).toBe(1);
  });

  it.each(["exposure", "listening"] as const)("zadanie %s wczytane pod otwartym „Koniec” nie gra samo; po powrocie gra na żądanie", async (kind) => {
    const state = baseState();
    const next = kind === "exposure"
      ? taskDto("quiet", { kind: "exposure", source: "kot", target: "cat", example: null, exampleAudioAssetId: null, audioAssetId: "quiet-audio", visualType: "none", imageAssetId: null })
      : taskDto("quiet", { kind: "listening", audioAssetId: "quiet-audio", options: [{ id: "a", text: "kot" }, { id: "b", text: "pies" }] });
    state.attempts = [attemptDto({ taskState: "answered", feedback: { kind: "great" } })];
    const harness = await startAtTask(state, taskDto("first", { kind: "speech", text: "cat", visualType: "none", imageAssetId: null, audioAssetId: null }));
    state.tasks = [next];
    await harness.controller.skip();
    const loading = harness.controller.continueLearning();
    harness.controller.holdForEndConfirm();
    await loading;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "quiet" }, busy: false });
    expect(harness.media.playUrls).toEqual([]);
    harness.controller.releaseEndConfirm();
    await harness.controller.playTaskAudio();
    expect(harness.media.playUrls).toHaveLength(1);
    harness.controller.teardown();
  });

  it("potwierdzenie „Koniec” bez nagrania tylko wycisza odtwarzanie", async () => {
    const state = baseState();
    const task = taskDto("speech", { kind: "speech", text: "apple", visualType: "none", imageAssetId: null, audioAssetId: null });
    const harness = await startAtTask(state, task);
    const stopsBefore = harness.media.stops;

    harness.controller.holdForEndConfirm();

    expect(harness.recorder.cancelled).toBe(0);
    expect(harness.media.stops).toBeGreaterThan(stopsBefore);
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", recordingPhase: "idle", busy: false });
    expect(state.endedSessions).toHaveLength(0);
  });

  it("starts mock test only after confirming server budget and advances without correctness feedback", async () => {
    const state = baseState();
    const first = taskDto("mock-1", { kind: "recall", prompt: "poniedziałek" }), second = { ...taskDto("mock-2", { kind: "recall", prompt: "wtorek" }), ordinal: 1 };
    state.tasks = [first, second];
    state.attempts = [attemptDto({ taskId: first.taskId, feedback: null, taskState: "answered" })];
    const { controller } = makeHarness(state);
    await controller.start(); await controller.selectProfile(PROFILE_A.childId); controller.setMicrophone(false);
    await controller.startMockTest(DECK.deckId);
    expect(controller.getScreen()).toMatchObject({ kind: "mockTestReady", session: { mode: "mock_test", taskBudget: 12 } });
    await controller.beginMockTest();
    expect(controller.getScreen()).toMatchObject({ kind: "learning", task: { taskId: first.taskId } });
    await controller.answerText("wrong");
    expect(controller.getScreen()).toMatchObject({ kind: "learning", task: { taskId: second.taskId }, feedback: null, processing: false });
    await controller.endNow();
    expect(controller.getScreen()).toMatchObject({ kind: "mockTestSummary", summary: { answeredCount: 2 } });
  });

  it("mock offline retry keeps identity and does not pretend to complete an answer", async () => {
    const state = baseState(); state.tasks = [taskDto("mock-1", { kind: "recall", prompt: "poniedziałek" })];
    const { controller } = makeHarness(state);
    await controller.start(); await controller.selectProfile(PROFILE_A.childId); await controller.startMockTest(DECK.deckId); await controller.beginMockTest();
    state.networkDown = true;
    await controller.answerText("Monday");
    expect(controller.getScreen()).toMatchObject({ kind: "learning", offline: true, feedback: null });
    state.networkDown = false; state.attempts = [attemptDto({ feedback: null, taskState: "answered" })];
    await controller.retry();
    expect(controller.getScreen()).toMatchObject({ kind: "mockTestSummary" });
  });
  it("odsłuch w omówieniu kartkówki zgłasza start nagrania, zanim się ono skończy", async () => {
    const state = baseState(); state.tasks = [taskDto("mock-1", { kind: "recall", prompt: "poniedziałek" })];
    state.mockSolutions = [{ taskId: "mock-1", source: "poniedziałek", target: "Monday", audioAssetId: "monday", results: [] }];
    const { controller, media } = makeHarness(state);
    await controller.start(); await controller.selectProfile(PROFILE_A.childId); await controller.startMockTest(DECK.deckId); await controller.beginMockTest();
    await controller.endNow();
    media.deferStart = true;
    const onStarted = vi.fn();
    const played = controller.playMockTestSolution("mock-1", onStarted);
    await vi.waitFor(() => expect(media.pendingStarts).toHaveLength(1));
    expect(onStarted).not.toHaveBeenCalled();
    media.pendingStarts.shift()!(1_000);
    expect(onStarted).toHaveBeenCalledOnce();
    await played;
  });
  it("mock notRemember submits difficulty without opening a hint", async () => {
    const state = baseState(); state.tasks = [taskDto("mock-1", { kind: "recall", prompt: "poniedziałek" }), taskDto("mock-2", { kind: "recall", prompt: "wtorek" })];
    state.attempts = [attemptDto({ feedback: null, taskState: "answered" })];
    const { controller } = makeHarness(state); await controller.start(); await controller.selectProfile(PROFILE_A.childId);
    await controller.startMockTest(DECK.deckId); await controller.beginMockTest(); await controller.notRemember();
    expect(controller.getScreen()).toMatchObject({ kind: "learning", task: { taskId: "mock-2" }, reveal: null });
  });
  describe("„Wybierz zestaw” z podsumowania", () => {
    async function atSummary() {
      const state = baseState();
      const harness = await startAtTask(state, taskDto("t1", { kind: "recall", prompt: "czwartek" }));
      await harness.controller.endNow();
      expect(harness.controller.getScreen()).toMatchObject({ kind: "summary" });
      return { ...harness, state };
    }

    it("od razu pokazuje wczytywanie, zanim przyjdzie lista", async () => {
      const { controller } = await atSummary();
      const opening = controller.backToDecks();
      expect(controller.getScreen()).toEqual({ kind: "loading" });
      await opening;
      expect(controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_A.childId });
      controller.teardown();
    });

    it("z ekranu błędu prowadzi do listy, zamiast znów wznawiać kartkówkę, której serwer nie otwiera", async () => {
      const state = baseState();
      state.decks = [{ ...DECK, activeSession: { sessionId: "88888888-8888-4888-8888-888888888888", mode: "mock_test" } }];
      const { controller, api } = makeHarness(state);
      const startSession = vi.spyOn(api, "startSession").mockRejectedValue(new KidApiError("internal", true));
      await controller.start();
      await controller.selectProfile(PROFILE_A.childId);
      expect(controller.getScreen()).toMatchObject({ kind: "initError", offline: false });
      expect(startSession).toHaveBeenCalledTimes(1);
      const opening = controller.backToDecks();
      expect(controller.getScreen()).toEqual({ kind: "loading" });
      await opening;
      expect(controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_A.childId });
      expect(startSession).toHaveBeenCalledTimes(1);
      controller.teardown();
    });

    it("dostarcza zaległy raport aktywności", async () => {
      const state = baseState();
      const drafts = createMemoryActivityDraftStore();
      const { controller } = makeHarness(state, { activityDrafts: drafts });
      await controller.start();
      await controller.selectProfile(PROFILE_A.childId);
      const sessionId = "88888888-8888-4888-8888-888888888888";
      const finalPayload = { version: 1 as const, elapsedMs: 1, activeMs: 0, compacted: false, tasks: [] };
      drafts.save({ sessionId, childId: PROFILE_A.childId, savedAtMs: Date.now(), state: {
        version: 1, startedAtMs: 0, lastActivityAtMs: 0, lastEventAtMs: 0, activeStartMs: null, openPlayback: null,
        pendingPause: null, currentTaskId: null, compacted: false, incomplete: undefined, tasks: [],
      }, finalPayload });
      await controller.backToDecks();
      expect(state.endedSessions).toEqual([sessionId]);
      expect(state.endReports).toEqual([finalPayload]);
      expect(drafts.load(sessionId)).toBeNull();
      controller.teardown();
    });

    it("nieudana lista daje wyjście: ponowienie bez sieci i powrót po błędzie serwera", async () => {
      const { controller, state } = await atSummary();
      state.listDecksError = new TypeError("fetch failed");
      await controller.backToDecks();
      expect(controller.getScreen()).toMatchObject({ kind: "initError", offline: true });
      state.listDecksError = new KidApiError("internal", true);
      await controller.retry();
      expect(controller.getScreen()).toMatchObject({ kind: "initError", offline: false });
      state.listDecksError = undefined;
      await controller.backToDecks();
      expect(controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_A.childId });
      controller.teardown();
    });
  });

  describe("koniec sesji: ukończona czy przerwana", () => {
    const recallTask = (remaining: number, remainingScreens?: number): TaskDto =>
      ({ ...taskDto("t1", { kind: "recall", prompt: "czwartek" }, remaining), ...(remainingScreens === undefined ? {} : { remainingScreens }) });

    it.each([
      { name: "ostatnie zadanie", task: recallTask(1), finished: true },
      { name: "ostatni ekran planu, choć budżet liczy więcej", task: recallTask(5, 1), finished: true },
      { name: "ostatnie oceniane, ale są jeszcze ekrany", task: recallTask(1, 3), finished: false },
      { name: "limit czasu przed końcem", task: recallTask(6), finished: false },
    ])("$name → finished=$finished", async ({ task, finished }) => {
      const harness = await startAtTask(baseState(), task);
      await harness.controller.answerText("Thursday");
      await harness.controller.continueLearning();
      expect(harness.controller.getScreen()).toMatchObject({ kind: "summary", finished });
    });

    it("ręczny koniec na ostatnim zadaniu nie jest ukończeniem, także po ponowieniu /end", async () => {
      const state = baseState();
      const harness = await startAtTask(state, recallTask(1));
      state.endSessionError = new TypeError("fetch failed");
      await harness.controller.endNow();
      expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", offline: true });
      state.endSessionError = undefined;
      await harness.controller.retry();
      expect(harness.controller.getScreen()).toMatchObject({ kind: "summary", finished: false });
    });

    it("limit czasu jest powodem końca, chyba że dziecko samo zakończyło", async () => {
      const summaryAfter = async (act: (harness: Awaited<ReturnType<typeof startAtTask>>) => Promise<void>, timeLimitReached?: true) => {
        const harness = await startAtTask(baseState(), recallTask(6));
        const end = harness.api.endSession.bind(harness.api);
        vi.spyOn(harness.api, "endSession").mockImplementation(async (...args) => ({ ...(await end(...args)), ...(timeLimitReached ? { timeLimitReached } : {}) }));
        await harness.controller.answerText("Thursday");
        await act(harness);
        const screen = harness.controller.getScreen();
        if (screen.kind !== "summary") throw new Error(screen.kind);
        return screen;
      };
      expect((await summaryAfter((h) => h.controller.continueLearning(), true)).timeLimitReached).toBe(true);
      // Następne zadanie pobiera się już przy wyniku, więc serwer mógł zapisać limit przed ręcznym końcem.
      expect((await summaryAfter((h) => h.controller.endNow(), true)).timeLimitReached).toBeFalsy();
      expect((await summaryAfter((h) => h.controller.continueLearning())).timeLimitReached).toBeFalsy();
    });

    it("sesja zamknięta gdzie indziej, zanim dziecko zrobiło ostatnie zadanie, nie jest ukończeniem", async () => {
      const harness = await startAtTask(baseState(), recallTask(1));
      await harness.controller.refreshStep();
      expect(harness.controller.getScreen()).toMatchObject({ kind: "summary", finished: false });
    });

    it("ponowienie po utracie sieci na zadaniu bez odpowiedzi nie jest ukończeniem", async () => {
      const harness = await startAtTask(baseState(), recallTask(1));
      harness.controller.markOffline();
      await harness.controller.retry();
      expect(harness.controller.getScreen()).toMatchObject({ kind: "summary", finished: false });
    });

    it("koniec od razu po starcie (np. po przeładowaniu) i sesja wygasła są nieznane → bez świętowania", async () => {
      const state = baseState();
      state.tasks = [];
      const harness = makeHarness(state);
      await harness.controller.start(); await harness.controller.selectProfile(PROFILE_A.childId);
      await harness.controller.startLearning(DECK.deckId);
      expect(harness.controller.getScreen()).toMatchObject({ kind: "summary", finished: false });

      const expired = await startAtTask(baseState(), recallTask(1));
      const end = expired.api.endSession.bind(expired.api);
      vi.spyOn(expired.api, "endSession").mockImplementation(async (id, report) => ({ ...(await end(id, report)), state: "ended" }));
      await expired.controller.answerText("Thursday");
      await expired.controller.continueLearning();
      expect(expired.controller.getScreen()).toMatchObject({ kind: "summary", finished: false });
    });
  });

  describe.each([{ label: "słówek", deck: DECK, kind: "mockTestSummary" }, { label: "lekcji", deck: LESSON_DECK, kind: "lessonMockTestSummary" }])("czas kartkówki $label", ({ deck, kind }) => {
    async function startMock(timeRemainingSeconds?: number, tasks = [taskDto("mock-1", { kind: "recall", prompt: "poniedziałek" })]) {
      const state = baseState();
      state.decks = [DECK, LESSON_DECK];
      state.tasks = [...tasks];
      if (tasks.length === 0) state.mockSummaryGate = state.lessonMockSummaryGate = new Promise<void>(() => undefined);
      state.startSessionResponse = { mode: "mock_test", ...(timeRemainingSeconds === undefined ? {} : { timeRemainingSeconds }) };
      const clock = { ms: 1_000_000, now() { return this.ms; } };
      const harness = makeHarness(state, { activityClock: clock });
      await harness.controller.start(); await harness.controller.selectProfile(PROFILE_A.childId);
      await harness.controller.startMockTest(deck.deckId); await harness.controller.beginMockTest();
      const errors: unknown[] = [];
      harness.controller.subscribe(() => {
        const screen = harness.controller.getScreen();
        if (screen.kind === "learning" && (screen.error || screen.offline)) errors.push(screen.error);
      });
      return { ...harness, clock, errors };
    }

    it("odpowiedź w drodze, gdy sesję zamknięto po czasie (409), prowadzi prosto do omówienia, bez ekranu błędu", async () => {
      const { controller, state, clock, errors } = await startMock(600);
      clock.ms += 600_500;
      state.submitError = new KidApiError("conflict", false);
      await controller.answerText("Monday");
      expect(controller.getScreen()).toMatchObject({ kind, timedOut: true });
      expect(errors).toEqual([]);
    });

    it("odsłuch, gdy sesję zamknięto po czasie (409), też prowadzi prosto do omówienia", async () => {
      const { controller, state, clock, errors } = await startMock(600);
      state.tasks = [taskDto("mock-2", { kind: "listening", options: [], audioAssetId: "audio-1" })];
      state.attempts = [attemptDto({ taskId: "mock-1", feedback: null, taskState: "answered" })];
      await controller.answerText("Monday");
      clock.ms += 600_500;
      state.disclosureError = new KidApiError("conflict", false);
      await controller.playTaskAudio();
      expect(controller.getScreen()).toMatchObject({ kind, timedOut: true });
      expect(errors).toEqual([]);
    });

    it("serwer kończy po czasie zamiast następnego zadania", async () => {
      const { controller, state, clock } = await startMock(600);
      clock.ms += 610_000;
      state.attempts = [attemptDto({ taskId: "mock-1", feedback: null, taskState: "answered" })];
      await controller.answerText("Monday");
      expect(controller.getScreen()).toMatchObject({ kind, timedOut: true });
    });

    it.each([
      { name: "przerwana ręcznie", endState: "ended" as const, resumed: false, complete: false },
      { name: "ukończona, choć po wznowieniu nie ma już zadania", endState: "completed" as const, resumed: true, complete: true },
    ])("pierwsza klatka omówienia, przed szczegółami: $name", async ({ endState, resumed, complete }) => {
      const { controller, state } = await startMock(600, resumed ? [] : undefined);
      if (!resumed) {
        state.endState = endState;
        state.mockSummaryGate = state.lessonMockSummaryGate = new Promise<void>(() => undefined);
        await controller.endNow();
      }
      expect(controller.getScreen()).toMatchObject({ kind, detailsLoading: true, summary: { state: endState, complete } });
      controller.teardown();
    });

    it("ręczne przerwanie, koniec przed czasem i starszy serwer nie mówią o czasie", async () => {
      const manual = await startMock(600);
      manual.clock.ms += 610_000;
      await manual.controller.endNow();
      expect(manual.controller.getScreen()).toMatchObject({ kind, timedOut: false });

      for (const remaining of [600, undefined]) {
        const other = await startMock(remaining);
        other.clock.ms += remaining === undefined ? 610_000 : 60_000;
        other.state.attempts = [attemptDto({ taskId: "mock-1", feedback: null, taskState: "answered" })];
        await other.controller.answerText("Monday");
        expect(other.controller.getScreen()).toMatchObject({ kind, timedOut: false });
      }
    });
  });

  it("conflicting answer from another browser refreshes the task instead of resending stale knowledge", async () => {
    const state = baseState(); state.tasks = [taskDto("mock-1", { kind: "recall", prompt: "poniedziałek" }), taskDto("mock-2", { kind: "recall", prompt: "wtorek" })];
    const { controller } = makeHarness(state); await controller.start(); await controller.selectProfile(PROFILE_A.childId);
    await controller.startMockTest(DECK.deckId); await controller.beginMockTest();
    state.submitError = new KidApiError("conflict", false);
    await controller.answerText("Monday"); await controller.retry();
    expect(controller.getScreen()).toMatchObject({ kind: "learning", task: { taskId: "mock-2" }, error: null, feedback: null });
  });
  it("does not play audio after authorization resolves for a task that has already advanced", async () => {
    const optionId = "88888888-8888-8888-8888-888888888888";
    const first = taskDto("mock-1", { kind: "listening", options: [{ id: optionId, text: "poniedziałek" }], audioAssetId: "old-audio" });
    const second = taskDto("mock-2", { kind: "recall", prompt: "wtorek" });
    const state = baseState(); state.tasks = [first, second];
    state.attempts = [attemptDto({ taskId: first.taskId, modality: "choice", feedback: null, taskState: "answered" })];
    let release!: () => void;
    state.disclosureGate = new Promise<void>(resolve => { release = resolve; });
    const { controller, media } = makeHarness(state);
    await controller.start(); await controller.selectProfile(PROFILE_A.childId);
    await controller.startMockTest(DECK.deckId); await controller.beginMockTest();
    expect(state.disclosures).toContainEqual({ taskId: first.taskId, kind: "audio" });

    // Opcje czekają na odsłuch, więc zadanie zamyka „Dalej”.
    await controller.skip();
    expect(controller.getScreen()).toMatchObject({ kind: "learning", task: { taskId: second.taskId } });
    release();
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(media.playUrls).not.toContain("https://media.test/old-audio");
  });
  it("does not acknowledge listening audio when playback is stopped for microphone recording", async () => {
    const listening = taskDto("t1", { kind: "listening", options: [], audioAssetId: "asset-1" });
    const state = baseState();
    let releasePlayback!: () => void;
    const playGate = new Promise<void>(resolve => { releasePlayback = resolve; });
    const harness = await startAtTask(state, listening, { playGate, onStopPlayback: releasePlayback });

    const stopsBeforePreparation = harness.media.stops;
    await harness.controller.prepareMicrophone();
    expect(harness.media.stops).toBe(stopsBeforePreparation + 1);
    await harness.controller.startRecording();
    await Promise.resolve();

    expect(state.observations).not.toContain("audio_played");
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
    harness.controller.cancelRecording();
  });
  it("shows offline state when mock audio disclosure authorization fails and waits for a tap after retry", async () => {
    const state = baseState();
    state.tasks = [taskDto("mock-1", { kind: "listening", options: [{ id: "option-1", text: "poniedziałek" }], audioAssetId: "audio-1" })];
    state.disclosureError = new TypeError("fetch failed");
    const { controller, media } = makeHarness(state);
    await controller.start(); await controller.selectProfile(PROFILE_A.childId);
    await controller.startMockTest(DECK.deckId); await controller.beginMockTest();
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(controller.getScreen()).toMatchObject({ kind: "learning", offline: true, error: null, busy: false });
    expect(media.playUrls).toEqual([]);
    await controller.answerChoice("option-1");
    expect(state.submissions).toEqual([]);

    state.disclosureError = undefined;
    await controller.retry();
    expect(media.playUrls).toEqual([]);
    expect(controller.getScreen()).toMatchObject({ kind: "learning", offline: false, listenStimulus: { state: "blocked" } });
    await controller.playTaskAudio();
    expect(media.playUrls).toEqual(["https://media.test/audio-1"]);
  });
  it("refreshes a closed mock listening slot after disclosure authorization conflicts", async () => {
    const state = baseState();
    state.tasks = [
      taskDto("mock-1", { kind: "listening", options: [], audioAssetId: "audio-1" }),
      taskDto("mock-2", { kind: "recall", prompt: "wtorek" }),
    ];
    state.disclosureError = new KidApiError("conflict", false);
    const { controller } = makeHarness(state);
    await controller.start(); await controller.selectProfile(PROFILE_A.childId);
    await controller.startMockTest(DECK.deckId); await controller.beginMockTest();
    await new Promise(resolve => setTimeout(resolve, 0));
    const failedScreen = controller.getScreen();
    expect(failedScreen).toMatchObject({ kind: "learning", task: { taskId: "mock-1" } });
    expect(failedScreen.kind === "learning" && failedScreen.error).toBeTruthy();

    state.disclosureError = undefined;
    await controller.retry();
    expect(controller.getScreen()).toMatchObject({ kind: "learning", task: { taskId: "mock-2" }, error: null });
  });
  it("refreshes the task when a transport retry discovers that the mock slot already closed", async () => {
    const state = baseState(); state.tasks = [taskDto("mock-1", { kind: "recall", prompt: "poniedziałek" }), taskDto("mock-2", { kind: "recall", prompt: "wtorek" })];
    const { controller } = makeHarness(state); await controller.start(); await controller.selectProfile(PROFILE_A.childId);
    await controller.startMockTest(DECK.deckId); await controller.beginMockTest();
    state.networkDown = true;
    await controller.answerText("Monday");
    expect(controller.getScreen()).toMatchObject({ kind: "learning", offline: true, task: { taskId: "mock-1" } });

    state.networkDown = false; state.submitError = new KidApiError("conflict", false);
    await expect(controller.retry()).resolves.toBeUndefined();

    expect(controller.getScreen()).toMatchObject({ kind: "learning", task: { taskId: "mock-2" }, offline: false, error: null });
  });
  it("mediaUrl deleguje do klienta API — wspólne źródło URL obrazka i audio", () => {
    const harness = makeHarness(baseState());
    expect(harness.controller.mediaUrl("asset-1")).toBe("https://media.test/asset-1");
  });

  it("kartkówka lekcji kończy się omówieniem per cel (lessonMockTestSummary), nie słówkowym", async () => {
    const state = baseState();
    state.decks = [DECK, LESSON_DECK];
    state.tasks = [taskDto("mock-1", { kind: "recall", prompt: "I ___ (go) to school." })];
    state.attempts = [attemptDto({ taskId: "mock-1", feedback: null, taskState: "answered" })];
    state.lessonMockSummary = {
      sessionId: "55555555-5555-5555-5555-555555555555",
      deckId: LESSON_DECK.deckId,
      state: "completed",
      complete: true,
      taskBudget: 1,
      answeredCount: 1,
      solutions: [{ taskId: "mock-1", objectiveId: "obj-present-simple", titlePl: "Present Simple", exerciseType: "lesson_short_answer", prompt: "I ___ (go) to school.", childAnswer: "go", correctAnswer: "go", outcome: "correct" }],
    };
    const { controller } = makeHarness(state);
    await controller.start(); await controller.selectProfile(PROFILE_A.childId); controller.setMicrophone(false);
    await controller.startMockTest(LESSON_DECK.deckId);
    await controller.beginMockTest();
    await controller.answerText("go");
    // kompletność bierzemy z complete=true (stan completed po Fix round 1)
    await vi.waitFor(() => expect(controller.getScreen()).toMatchObject({ kind: "lessonMockTestSummary", summary: { complete: true, deckId: LESSON_DECK.deckId, solutions: [{ objectiveId: "obj-present-simple", outcome: "correct" }] } }));
  });

  it("kartkówka słówek nadal kończy się słówkowym omówieniem (bez regresji)", async () => {
    const state = baseState();
    state.tasks = [taskDto("mock-1", { kind: "recall", prompt: "poniedziałek" })];
    state.attempts = [attemptDto({ taskId: "mock-1", feedback: null, taskState: "answered" })];
    const { controller } = makeHarness(state);
    await controller.start(); await controller.selectProfile(PROFILE_A.childId); controller.setMicrophone(false);
    await controller.startMockTest(DECK.deckId);
    await controller.beginMockTest();
    await controller.answerText("Monday");
    expect(controller.getScreen()).toMatchObject({ kind: "mockTestSummary" });
  });

  it.each([
    { label: "słówek", deck: DECK, screen: "mockTestSummary", gate: "mockSummaryGate" as const },
    { label: "lekcji", deck: LESSON_DECK, screen: "lessonMockTestSummary", gate: "lessonMockSummaryGate" as const },
  ])("pokazuje pending podsumowanie kartkówki $label przed odczytem szczegółów", async ({ deck, screen, gate }) => {
    const state = baseState();
    state.decks = [DECK, LESSON_DECK];
    state.tasks = [taskDto("mock-pending", { kind: "recall", prompt: "poniedziałek" })];
    state.endActivityResult = { status: "already_started", pointsAwarded: 0, errorCode: null };
    let release!: () => void;
    state[gate] = new Promise<void>(resolve => { release = resolve; });
    const { controller } = makeHarness(state);
    await controller.start(); await controller.selectProfile(PROFILE_A.childId);
    await controller.startMockTest(deck.deckId); await controller.beginMockTest();

    const ending = controller.endNow();
    // Szczegóły czekają na bramkę, więc ekran, który się pojawi, to ten sprzed ich odczytu.
    await vi.waitFor(() => expect(controller.getScreen()).toMatchObject({ kind: screen, detailsLoading: true }));
    expect(controller.getActivityResult()).toMatchObject({ status: "already_started" });

    release();
    await ending;
    await vi.waitFor(() => expect(controller.getScreen()).toMatchObject({ kind: screen, summary: { answeredCount: 2 } }));
    controller.teardown();
  });

  it.each([
    { label: "słówek", deck: DECK, screen: "mockTestSummary", error: "mockSummaryError" as const },
    { label: "lekcji", deck: LESSON_DECK, screen: "lessonMockTestSummary", error: "lessonMockSummaryError" as const },
  ])("nie cofa pending podsumowania kartkówki $label po błędzie GET szczegółów", async ({ deck, screen, error }) => {
    const state = baseState();
    state.decks = [DECK, LESSON_DECK];
    state.tasks = [taskDto("mock-details-error", { kind: "recall", prompt: "poniedziałek" })];
    state.endActivityResult = { status: "already_started", pointsAwarded: 0, errorCode: null };
    state[error] = new TypeError("fetch failed");
    const { controller } = makeHarness(state);
    await controller.start(); await controller.selectProfile(PROFILE_A.childId);
    await controller.startMockTest(deck.deckId); await controller.beginMockTest();

    await controller.endNow();
    await Promise.resolve(); await Promise.resolve();

    expect(controller.getScreen()).toMatchObject({ kind: screen, childId: PROFILE_A.childId, detailsError: true, summary: { sessionId: "55555555-5555-5555-5555-555555555555" } });
    expect(controller.getActivityResult()).toMatchObject({ status: "already_started" });
    delete state[error];
    await controller.retryMockTestSummaryDetails();
    expect(controller.getScreen()).toMatchObject({ kind: screen, detailsLoading: false, detailsError: false });
    controller.teardown();
  });

  it.each([
    { label: "słówek", deck: DECK },
    { label: "lekcji", deck: LESSON_DECK },
  ])("polling aktualizuje wynik kartkówki $label na evaluated albo error", async ({ deck }) => {
    vi.useFakeTimers();
    try {
      for (const result of [
        { status: "evaluated" as const, pointsAwarded: 3, errorCode: null },
        { status: "error" as const, pointsAwarded: 0, errorCode: "review_failed" },
      ]) {
        const state = baseState();
        state.decks = [DECK, LESSON_DECK];
        state.tasks = [taskDto("mock-terminal", { kind: "recall", prompt: "poniedziałek" })];
        state.endActivityResult = { status: "already_started", pointsAwarded: 0, errorCode: null };
        state.activityResults = [result];
        const { controller } = makeHarness(state);
        await controller.start(); await controller.selectProfile(PROFILE_A.childId);
        await controller.startMockTest(deck.deckId); await controller.beginMockTest();
        await controller.endNow();
        expect(controller.getScreen()).toMatchObject({ kind: deck.kind === "lesson" ? "lessonMockTestSummary" : "mockTestSummary", childId: PROFILE_A.childId });

        await vi.advanceTimersByTimeAsync(2);

        expect(controller.getActivityResult()).toEqual(result);
        controller.teardown();
      }
    } finally { vi.useRealTimers(); }
  });

  it.each([
    { label: "słówek", deck: DECK },
    { label: "lekcji", deck: LESSON_DECK },
  ])("wynik kartkówki $label po zmianie profilu nie trafia do aktywnego dziecka", async ({ deck }) => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      state.decks = [DECK, LESSON_DECK];
      state.tasks = [taskDto("mock-owner", { kind: "recall", prompt: "poniedziałek" })];
      state.endActivityResult = { status: "already_started", pointsAwarded: 0, errorCode: null };
      state.activityResults = [{ status: "evaluated", pointsAwarded: 5, errorCode: null }];
      const { controller } = makeHarness(state);
      await controller.start(); await controller.selectProfile(PROFILE_A.childId);
      await controller.startMockTest(deck.deckId); await controller.beginMockTest();
      await controller.endNow();
      await controller.switchProfile(); await controller.selectProfile(PROFILE_B.childId);
      state.profiles = [{ ...PROFILE_A, rewardPoints: 5 }, PROFILE_B];

      await vi.advanceTimersByTimeAsync(2);

      expect(state.activityResultCalls).toEqual(["55555555-5555-5555-5555-555555555555"]);
      const screen = controller.getScreen();
      expect(screen).toMatchObject({ kind: "deck", childId: PROFILE_B.childId });
      expect(screen.kind === "deck" && screen.profiles.find(profile => profile.childId === PROFILE_A.childId)?.rewardPoints).toBe(5);
      expect(controller.getActivityResult()).toBeNull();
      controller.teardown();
    } finally { vi.useRealTimers(); }
  });

  it("pojedynczy profil bez initialChildId zatrzymuje się na ekranie wyboru profilu", async () => {
    const harness = makeHarness({ ...baseState(), profiles: [PROFILE_A] });
    await harness.controller.start();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "profile", profiles: [PROFILE_A] });
  });

  it("link z profilem otwiera wskazane dziecko bez ekranu wyboru", async () => {
    const harness = makeHarness(baseState(), { initialChildId: PROFILE_B.childId });

    await harness.controller.start();

    expect(harness.controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_B.childId });
  });

  it("nieaktualny link z profilem pokazuje dostępne profile", async () => {
    const harness = makeHarness(
      { ...baseState(), profiles: [PROFILE_A] },
      { initialChildId: "99999999-9999-9999-9999-999999999999" },
    );

    await harness.controller.start();

    expect(harness.controller.getScreen()).toMatchObject({ kind: "profile", profiles: [PROFILE_A] });
  });

  it("dwa profile wymagają wyboru i prowadzą osobne sesje", async () => {
    const state = baseState();
    const harness = makeHarness(state);
    await harness.controller.start();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "profile" });

    await harness.controller.selectProfile(PROFILE_A.childId);
    state.tasks = [taskDto("t1", { kind: "listening", options: [], audioAssetId: "a1" })];
    await harness.controller.startLearning(DECK.deckId);
    expect(harness.state.startedSessions[0]).toMatchObject({ childId: PROFILE_A.childId, microphoneEnabled: false });

    await harness.controller.switchProfile();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "profile" });
    await harness.controller.selectProfile(PROFILE_B.childId);
    state.tasks = [taskDto("t2", { kind: "recall", prompt: "czwartek" })];
    await harness.controller.startLearning(DECK.deckId);
    expect(harness.state.startedSessions[1]).toMatchObject({ childId: PROFILE_B.childId, microphoneEnabled: false });
  });

  it("domyślnie wyłącza mikrofon przed startem zestawu", async () => {
    const state = baseState();
    state.listDeckRequests = [];
    const harness = makeHarness(state);
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);

    expect(harness.controller.getScreen()).toMatchObject({ kind: "deck", microphone: false });
    expect(state.listDeckRequests).toContainEqual({ childId: PROFILE_A.childId, microphoneEnabled: false });
    await harness.controller.startLearning(DECK.deckId);
    expect(harness.state.startedSessions[0]).toMatchObject({ microphoneEnabled: false });
  });

  describe("wybór mikrofonu pamiętany osobno dla każdego dziecka (2026-12-24)", () => {
    const recall = () => taskDto("t1", { kind: "recall", prompt: "czwartek" });
    async function open(state: ApiState, storage: LocalPreferences, childId = PROFILE_A.childId, sharedLog: string[] = []) {
      const harness = makeHarness(state, { storage, sharedLog });
      await harness.controller.start();
      await harness.controller.selectProfile(childId);
      return harness;
    }
    const lastRequest = (state: ApiState) => state.listDeckRequests!.at(-1);

    it("włączony wraca po sesji, po zmianie profilu i po ponownym otwarciu, a lista jest pobrana z tą samą wartością", async () => {
      const state = { ...baseState(), listDeckRequests: [] };
      const storage = createMemoryPreferences();
      const log: string[] = [];
      const { controller } = await open(state, storage, PROFILE_A.childId, log);
      await controller.setMicrophone(true);

      state.tasks = [recall()];
      await controller.startLearning(DECK.deckId);
      await controller.endNow();
      await controller.backToDecks();
      expect(controller.getScreen()).toMatchObject({ kind: "deck", microphone: true, micDenied: false });
      expect(lastRequest(state)).toEqual({ childId: PROFILE_A.childId, microphoneEnabled: true });

      await controller.switchProfile();
      await controller.selectProfile(PROFILE_A.childId);
      expect(controller.getScreen()).toMatchObject({ kind: "deck", microphone: true });

      log.length = 0;
      const reopened = await open(state, storage, PROFILE_A.childId, log);
      expect(reopened.controller.getScreen()).toMatchObject({ kind: "deck", microphone: true });
      expect(lastRequest(state)).toEqual({ childId: PROFILE_A.childId, microphoneEnabled: true });
      // Samo wejście na listę nie rusza mikrofonu ani zgody.
      expect(log).toEqual([]);
      state.tasks = [recall()];
      await reopened.controller.startLearning(DECK.deckId);
      expect(state.startedSessions.at(-1)).toMatchObject({ microphoneEnabled: true });
    });

    it("wyłączenie u jednego dziecka zostaje u niego i nie rusza drugiego", async () => {
      const state = { ...baseState(), listDeckRequests: [] };
      const { controller } = await open(state, createMemoryPreferences());
      await controller.setMicrophone(true);
      await controller.selectProfile(PROFILE_B.childId);
      expect(controller.getScreen()).toMatchObject({ kind: "deck", microphone: false, micDenied: false });
      expect(lastRequest(state)).toEqual({ childId: PROFILE_B.childId, microphoneEnabled: false });

      await controller.setMicrophone(true);
      await controller.setMicrophone(false);
      expect(controller.getScreen()).toMatchObject({ microphone: false, micDenied: false });
      await controller.selectProfile(PROFILE_A.childId);
      expect(controller.getScreen()).toMatchObject({ kind: "deck", microphone: true, micDenied: false });
      await controller.selectProfile(PROFILE_B.childId);
      expect(controller.getScreen()).toMatchObject({ kind: "deck", microphone: false, micDenied: false });
    });

    it("odmowa przeglądarki wygrywa z wyborem u każdego dziecka, a jawne włączenie ją czyści", async () => {
      const state = { ...baseState(), listDeckRequests: [] };
      const storage = createMemoryPreferences();
      const { controller, media } = await open(state, storage);
      await controller.setMicrophone(true);
      state.tasks = [recall()];
      await controller.startLearning(DECK.deckId);
      media.prepareMicrophone = async () => { throw new DOMException("Permission denied", "NotAllowedError"); };
      await controller.prepareMicrophone();
      await controller.endNow();

      await controller.backToDecks();
      expect(controller.getScreen()).toMatchObject({ kind: "deck", microphone: false, micDenied: true });
      expect(lastRequest(state)).toEqual({ childId: PROFILE_A.childId, microphoneEnabled: false });
      await controller.selectProfile(PROFILE_B.childId);
      expect(controller.getScreen()).toMatchObject({ kind: "deck", microphone: false, micDenied: true });

      await controller.setMicrophone(true);
      expect(controller.getScreen()).toMatchObject({ microphone: true, micDenied: false });
      await controller.selectProfile(PROFILE_A.childId);
      expect(controller.getScreen()).toMatchObject({ kind: "deck", microphone: true, micDenied: false });
    });

    it("udane nagranie po braku mikrofonu przywraca wybór dziecka", async () => {
      const state = baseState();
      state.tasks = [recall()];
      const { controller, media } = await open(state, createMemoryPreferences());
      await controller.setMicrophone(true);
      await controller.startLearning(DECK.deckId);
      const prepare = media.prepareMicrophone;
      media.prepareMicrophone = async () => { throw new DOMException("Requested device not found", "NotFoundError"); };
      await controller.prepareMicrophone({ automatic: true });
      media.prepareMicrophone = prepare;
      // Zgoda już jest, więc dotknięcie nagrywa od razu, bez osobnego przygotowania.
      await controller.startRecording();
      expect(controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
      controller.cancelRecording();
      await controller.endNow();
      await controller.backToDecks();
      expect(controller.getScreen()).toMatchObject({ kind: "deck", microphone: true, micDenied: false });
    });

    it.each(["0", "true", "", "{"])("nieznana wartość w magazynie (%j) to wyłączony mikrofon", async (value) => {
      const storage = createMemoryPreferences();
      storage.write(micChoiceKey(PROFILE_A.childId), value);
      const { controller } = await open(baseState(), storage);
      expect(controller.getScreen()).toMatchObject({ kind: "deck", microphone: false, micDenied: false });
    });

    it("bez działającego magazynu wybór obowiązuje do powrotu na listę", async () => {
      const state = baseState();
      const { controller } = await open(state, { read: () => null, write: () => undefined, remove: () => undefined });
      await controller.setMicrophone(true);
      state.tasks = [recall()];
      await controller.startLearning(DECK.deckId);
      expect(state.startedSessions.at(-1)).toMatchObject({ microphoneEnabled: true });
      await controller.endNow();
      await controller.backToDecks();
      expect(controller.getScreen()).toMatchObject({ kind: "deck", microphone: false });
    });

    it("odświeżenie po dostarczeniu zaległego raportu pyta o listę z wartością przełącznika", async () => {
      const state = { ...baseState(), listDeckRequests: [] };
      const storage = createMemoryPreferences();
      storage.write(micChoiceKey(PROFILE_A.childId), "1");
      const drafts = createMemoryActivityDraftStore();
      drafts.save({ sessionId: "88888888-8888-4888-8888-888888888888", childId: PROFILE_A.childId, savedAtMs: Date.now(), state: {
        version: 1, startedAtMs: 0, lastActivityAtMs: 0, lastEventAtMs: 0, activeStartMs: null, openPlayback: null,
        pendingPause: null, currentTaskId: null, compacted: false, incomplete: undefined, tasks: [],
      }, finalPayload: { version: 1, elapsedMs: 1, activeMs: 0, compacted: false, tasks: [] } });
      const { controller } = makeHarness(state, { storage, activityDrafts: drafts });
      await controller.start();
      await controller.selectProfile(PROFILE_A.childId);
      expect(state.listDeckRequests).toEqual([1, 2].map(() => ({ childId: PROFILE_A.childId, microphoneEnabled: true })));
      controller.teardown();
    });

    it.each([true, false])("wznowienie sesji z ekranu konfliktu trzyma się wyboru dziecka (włączony: %s)", async (on) => {
      const state = { ...baseState(), listDeckRequests: [] };
      const { controller, api } = await open(state, createMemoryPreferences());
      await controller.setMicrophone(on);
      vi.spyOn(api, "startSession").mockRejectedValueOnce(new KidApiError("conflict", false));
      state.decks = [{ ...DECK, activeSession: { sessionId: "88888888-8888-4888-8888-888888888888", mode: "training" } }];
      await controller.startLearning(DECK.deckId);
      expect(controller.getScreen()).toMatchObject({ kind: "sessionConflict" });
      expect(lastRequest(state)).toEqual({ childId: PROFILE_A.childId, microphoneEnabled: on });
      state.tasks = [recall()];
      await controller.resumeConflictingSession();
      expect(state.startedSessions.at(-1)).toMatchObject({ microphoneEnabled: on });
    });

    it("sesja zaczęta z mikrofonem i wznowiona po jego wyłączeniu nie nagrywa i nie udaje awarii", async () => {
      const state = baseState();
      const { controller } = await open(state, createMemoryPreferences());
      await controller.setMicrophone(true);
      await controller.setMicrophone(false);
      state.startSessionResponse = { microphoneEnabled: true, resumed: true };
      state.tasks = [recall()];
      await controller.startLearning(DECK.deckId);
      expect(controller.getScreen()).toMatchObject({ kind: "learning", session: { microphoneEnabled: false }, micDenied: false, recordingNotice: null });
      // Zestaw standardowy: serwer nie wyłącza mikrofonu sesji, blokada jest na ekranie.
      expect(state.disabledSessions).toEqual([]);
    });

    it("kartkówka zostaje bez mikrofonu", async () => {
      const state = baseState();
      const { controller } = await open(state, createMemoryPreferences());
      await controller.setMicrophone(true);
      await controller.startMockTest(DECK.deckId);
      expect(state.startedSessions.at(-1)).toMatchObject({ microphoneEnabled: false });
    });
  });

  it("pokazuje błąd po nieudanym pobraniu zestawów zamiast pozostawiać ekran loading", async () => {
    const state = baseState();
    state.listDecksError = new TypeError("fetch failed");
    const harness = makeHarness(state);
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    expect(harness.controller.getScreen()).toMatchObject({ kind: "initError" });
  });

  describe("brak internetu poza zadaniem", () => {
    const OFFLINE = { kind: "initError", message: messages.kid.offlineMessage, offline: true };

    it("start aplikacji: komunikat o internecie, a ponowienie wczytuje profile", async () => {
      const state = baseState();
      state.listProfilesFailureCount = 2;
      const harness = makeHarness(state);
      await harness.controller.start();
      expect(harness.controller.getScreen()).toEqual(OFFLINE);
      await harness.controller.retry();
      expect(harness.controller.getScreen()).toEqual(OFFLINE);
      await harness.controller.retry();
      expect(harness.controller.getScreen()).toMatchObject({ kind: "profile" });
      harness.controller.teardown();
    });

    it("wybór profilu: ponowienie otwiera zestawy wybranego dziecka, nie poprzedniego", async () => {
      const state = baseState();
      const harness = makeHarness(state);
      await harness.controller.start();
      await harness.controller.selectProfile(PROFILE_A.childId);
      await harness.controller.switchProfile();
      state.listDecksError = new TypeError("fetch failed");
      await harness.controller.selectProfile(PROFILE_B.childId);
      expect(harness.controller.getScreen()).toEqual(OFFLINE);
      state.listDecksError = undefined;
      await harness.controller.retry();
      expect(harness.controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_B.childId });
      harness.controller.teardown();
    });

    it("po nieudanym wyborze profilu nic nie otwiera zestawów poprzedniego dziecka", async () => {
      const state = baseState();
      const harness = makeHarness(state);
      const { controller } = harness;
      await controller.start();
      await controller.selectProfile(PROFILE_A.childId);
      await controller.switchProfile();
      state.listDecksError = new TypeError("fetch failed");
      await controller.selectProfile(PROFILE_B.childId);
      state.listDeckRequests = [];
      await controller.retry();
      await controller.reconnect();
      await controller.backToDecks();
      expect(state.listDeckRequests.map((request) => request.childId)).toEqual([PROFILE_B.childId, PROFILE_B.childId, PROFILE_B.childId]);
      state.listDecksError = undefined;
      await controller.backToDecks();
      expect(controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_B.childId });
      controller.teardown();
    });

    it("wyjście z ekranu błędu: do listy po nieudanym starcie, do profili po nieudanej liście", async () => {
      for (const profiles of [[PROFILE_A], [PROFILE_A, PROFILE_B]]) {
        const state = baseState();
        state.profiles = profiles;
        state.listProfilesFailureCount = 1;
        const { controller, api } = makeHarness(state);
        await controller.start();
        expect(controller.initErrorExit()).toBeNull();
        await controller.retry();
        await controller.selectProfile(PROFILE_A.childId);
        vi.spyOn(api, "startSession").mockRejectedValueOnce(new TypeError("fetch failed"));
        await controller.startLearning(DECK.deckId);
        expect(controller.initErrorExit()).toBe("decks");
        state.listDecksError = new TypeError("fetch failed");
        await controller.backToDecks();
        expect(controller.initErrorExit()).toBe(profiles.length > 1 ? "profiles" : null);
        controller.teardown();
      }
    });

    it.each(["training", "mock_test"] as const)("powrót sieci po nieudanym starcie (%s) wraca na listę i niczego nie zaczyna ani nie wznawia", async (mode) => {
      const state = baseState();
      const { controller, api } = makeHarness(state);
      await controller.start();
      await controller.selectProfile(PROFILE_A.childId);
      const startSession = vi.spyOn(api, "startSession").mockRejectedValueOnce(new TypeError("fetch failed"));
      await controller.startLearning(DECK.deckId, mode);
      expect(controller.getScreen()).toEqual(OFFLINE);
      // Serwer zdążył zacząć sesję, zginęła tylko odpowiedź.
      const activeSession = { sessionId: "88888888-8888-4888-8888-888888888888", mode };
      state.decks = [{ ...DECK, activeSession }];
      await controller.reconnect();
      expect(startSession).toHaveBeenCalledTimes(1);
      expect(controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_A.childId, decks: [{ deckId: DECK.deckId, activeSession }] });
      controller.teardown();
    });

    it("powrót sieci nie zdejmuje komunikatu, gdy start odrzucił serwer", async () => {
      const state = baseState();
      const { controller, api } = makeHarness(state);
      await controller.start();
      await controller.selectProfile(PROFILE_A.childId);
      const startSession = vi.spyOn(api, "startSession").mockRejectedValueOnce(new KidApiError("internal", false));
      await controller.startLearning(DECK.deckId);
      const rejected = controller.getScreen();
      expect(rejected).toEqual({ kind: "initError", message: messages.errors.internal, offline: false });
      state.listDeckRequests = [];
      await controller.reconnect();
      expect(controller.getScreen()).toBe(rejected);
      expect(state.listDeckRequests).toEqual([]);
      expect(startSession).toHaveBeenCalledTimes(1);
      controller.teardown();
    });

    it("przekroczony czas żądania nie udaje braku internetu, a ponowienie i wyjście zostają", async () => {
      const { controller, api } = makeHarness(baseState());
      vi.spyOn(api, "listProfiles").mockRejectedValueOnce(new KidTimeoutError());
      await controller.start();
      expect(controller.getScreen()).toEqual({ kind: "initError", message: messages.kid.requestTimedOut, offline: true });
      await controller.retry();
      expect(controller.getScreen().kind).toBe("profile");
      controller.teardown();
    });

    it("powrót sieci razem z dotknięciem „Spróbuj ponownie” daje jedną akcję, tę pierwszą", async () => {
      for (const first of ["online", "tap"] as const) {
        const state = baseState();
        const { controller, api } = makeHarness(state);
        await controller.start();
        await controller.selectProfile(PROFILE_A.childId);
        const startSession = vi.spyOn(api, "startSession").mockRejectedValueOnce(new TypeError("fetch failed"));
        await controller.startLearning(DECK.deckId);
        state.listDeckRequests = [];
        await Promise.all(first === "online" ? [controller.reconnect(), controller.retry()] : [controller.retry(), controller.reconnect()]);
        // Ta sesja nie ma zadań, więc zaczęta nauka dochodzi od razu do podsumowania.
        expect(controller.getScreen().kind, first).toBe(first === "online" ? "deck" : "summary");
        expect(startSession, first).toHaveBeenCalledTimes(first === "online" ? 1 : 2);
        expect(state.listDeckRequests, first).toHaveLength(first === "online" ? 1 : 0);
        controller.teardown();
      }
    });

    it.each(["profile", "lista"])("powrót sieci wczytuje listę (przerwane: %s), ale nie wznawia sam kartkówki", async (failed) => {
      const state = baseState();
      state.decks = [{ ...DECK, activeSession: { sessionId: "88888888-8888-4888-8888-888888888888", mode: "mock_test" } }];
      if (failed === "profile") state.listProfilesFailureCount = 1;
      else state.listDecksError = new TypeError("fetch failed");
      const { controller, api } = makeHarness(state, { initialChildId: PROFILE_A.childId });
      const startSession = vi.spyOn(api, "startSession");
      await controller.start();
      expect(controller.getScreen()).toEqual(OFFLINE);
      state.listDecksError = undefined;
      await controller.reconnect();
      expect(controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_A.childId });
      expect(startSession).not.toHaveBeenCalled();
      controller.teardown();
    });

    it("start kartkówki: ponowienie startuje ten sam zestaw w tym samym trybie", async () => {
      const state = baseState();
      const harness = makeHarness(state);
      await harness.controller.start();
      await harness.controller.selectProfile(PROFILE_A.childId);
      const startSession = vi.spyOn(harness.api, "startSession").mockRejectedValueOnce(new TypeError("fetch failed"));
      await harness.controller.startMockTest(DECK.deckId);
      expect(harness.controller.getScreen()).toEqual(OFFLINE);
      await harness.controller.retry();
      expect(startSession).toHaveBeenCalledTimes(2);
      expect(startSession.mock.calls[1]).toEqual(startSession.mock.calls[0]);
      expect(harness.controller.getScreen()).toMatchObject({ kind: "mockTestReady" });
      harness.controller.teardown();
    });

    it("sieć znika przy sprawdzaniu otwartej sesji: komunikat zamiast wiecznego wczytywania", async () => {
      const state = baseState();
      const harness = makeHarness(state);
      await harness.controller.start();
      await harness.controller.selectProfile(PROFILE_A.childId);
      vi.spyOn(harness.api, "startSession").mockRejectedValueOnce(new KidApiError("conflict", false));
      state.listDecksError = new TypeError("fetch failed");
      await harness.controller.startLearning(DECK.deckId);
      expect(harness.controller.getScreen()).toEqual(OFFLINE);
      harness.controller.teardown();
    });

    it("błąd serwera zostaje błędem aplikacji", async () => {
      const state = baseState();
      state.listDecksError = new KidApiError("internal", true);
      const harness = makeHarness(state);
      await harness.controller.start();
      await harness.controller.selectProfile(PROFILE_A.childId);
      expect(harness.controller.getScreen()).toEqual({ kind: "initError", message: messages.errors.internal, offline: false });
      harness.controller.teardown();
    });
  });

  it("pokazuje zestawy przed zakończeniem odświeżenia profili i ignoruje jego wynik po zmianie profilu", async () => {
    const state = baseState();
    const harness = makeHarness(state);
    await harness.controller.start();
    let releaseProfiles!: () => void;
    state.listProfilesGate = new Promise<void>((resolve) => { releaseProfiles = resolve; });

    await harness.controller.selectProfile(PROFILE_A.childId);
    expect(harness.controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_A.childId });

    await harness.controller.selectProfile(PROFILE_B.childId);
    expect(harness.controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_B.childId });
    releaseProfiles();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_B.childId });
    harness.controller.teardown();
  });

  it("zachowuje zapamiętaną odmowę mikrofonu po wznowieniu sesji z mikrofonem włączonym po stronie serwera", async () => {
    const state = baseState();
    state.startSessionResponse = { microphoneEnabled: true, resumed: true };
    state.tasks = [taskDto("resumed-recall", { kind: "recall", prompt: "czwartek" })];
    const storage = createMemoryPreferences();
    storage.write(MIC_DENIED_KEY, "1");
    const harness = makeHarness(state, { storage });
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);

    await harness.controller.startLearning(DECK.deckId);

    expect(harness.controller.getScreen()).toMatchObject({
      kind: "learning",
      session: { microphoneEnabled: true, resumed: true },
      micDenied: true,
    });
  });

  it("wyłącza mikrofon po stronie serwera przy wznowieniu picture sesji nieczytającego profilu z zapisaną odmową", async () => {
    const state = baseState();
    state.profiles = [{ ...PROFILE_A, canRead: false }];
    state.decks = [{ ...DECK, vocabularyFormat: "picture" }];
    state.startSessionResponse = { microphoneEnabled: true, resumed: true, canRead: false, vocabularyFormat: "picture" };
    const recall = taskDto("resumed-picture-recall", { kind: "picture_recall", visual: { kind: "number", count: 2 } });
    state.tasks = [recall];
    state.disableError = new TypeError("fetch failed");
    const storage = createMemoryPreferences();
    storage.write(MIC_DENIED_KEY, "1");
    const harness = makeHarness(state, { storage });
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);

    await harness.controller.startLearning(DECK.deckId);

    expect(state.startedSessions.at(-1)).toMatchObject({ microphoneEnabled: false });
    expect(state.disabledSessions).toEqual(["55555555-5555-5555-5555-555555555555"]);
    expect(harness.controller.getScreen()).toMatchObject({
      kind: "learning",
      session: { microphoneEnabled: true },
      task: null,
      micDenied: true,
      error: messages.errors.picture_microphone_disable_failed,
    });

    state.disableError = undefined;
    await harness.controller.retry();

    expect(state.disabledSessions).toEqual([
      "55555555-5555-5555-5555-555555555555",
      "55555555-5555-5555-5555-555555555555",
    ]);
    expect(harness.controller.getScreen()).toMatchObject({
      kind: "learning",
      session: { microphoneEnabled: false },
      task: { taskId: recall.taskId },
      micDenied: true,
      error: null,
    });
  });

  it("exposure zamyka prezentację bez próby; koniec zadań kończy sesję", async () => {
    const exposure = taskDto("t1", { kind: "exposure", source: "czwartek", target: "Thursday", example: null, audioAssetId: null, exampleAudioAssetId: null, imageAssetId: null, visualType: "none" });
    const state = baseState();
    const harness = await startAtTask(state, exposure);
    // brak audioAssetId → bez autoodtwarzania i bez próby
    await harness.controller.completePresentation();
    expect(state.presentations).toEqual(["t1"]);
    expect(state.submissions).toHaveLength(0);
    expect(harness.controller.getScreen()).toMatchObject({ kind: "summary" });
    expect(state.endedSessions).toHaveLength(1);
  });

  it("awaria sieci nie dopisuje sukcesu; retry używa tego samego clientAttemptId", async () => {
    const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
    const state = baseState();
    const harness = await startAtTask(state, recall);
    state.networkDown = true;
    await harness.controller.answerText("Thursday");
    const screen = harness.controller.getScreen();
    expect(screen).toMatchObject({ kind: "learning", offline: true, feedback: null });
    expect(state.submissions).toHaveLength(0);

    state.networkDown = false;
    await harness.controller.retry();
    expect(state.submissions).toHaveLength(1);
    expect(harness.controller.getScreen()).toMatchObject({
      kind: "learning",
      offline: false,
      feedback: { dto: { kind: "great" }, retry: false },
    });
  });

  it("spóźniona awaria submitu sesji A nie zmienia raportu ani ekranu sesji B", async () => {
    const taskA = taskDto("stale-session-a", { kind: "recall", prompt: "kot" });
    const taskB = taskDto("current-session-b", { kind: "recall", prompt: "pies" });
    const state = baseState();
    state.tasks = [taskA, taskB];
    state.startSessionIds = ["55555555-5555-5555-5555-555555555555", "77777777-7777-4777-8777-777777777777"];
    const harness = makeHarness(state);
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    await harness.controller.startLearning(DECK.deckId);
    let failSubmit!: (error: Error) => void;
    const waiting = new Promise<void>((_resolve, reject) => { failSubmit = reject; });
    vi.spyOn(harness.api, "submitAnswer").mockImplementation(async () => { await waiting; throw new TypeError("fetch failed"); });
    const staleAnswer = harness.controller.answerText("cat");
    await harness.controller.selectProfile(PROFILE_B.childId);
    await harness.controller.startLearning(DECK.deckId);
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", session: { sessionId: "77777777-7777-4777-8777-777777777777" }, task: { taskId: taskB.taskId }, offline: false });
    failSubmit(new TypeError("late network failure"));
    await staleAnswer;
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", task: { taskId: taskB.taskId }, offline: false, feedback: null });
    const currentDraft = harness.activityDrafts.load("77777777-7777-4777-8777-777777777777");
    expect(currentDraft && "state" in currentDraft && currentDraft.state.tasks.map((task) => task.taskId)).toEqual([taskB.taskId]);
    harness.controller.teardown();
  });

  it("spóźniony sukces submitu A po retry i starcie B nie trafia do raportu B", async () => {
    const taskA = taskDto("stale-success-a", { kind: "recall", prompt: "kot" });
    const taskB = taskDto("current-success-b", { kind: "recall", prompt: "pies" });
    const state = baseState();
    state.tasks = [taskA, taskB];
    state.startSessionIds = ["55555555-5555-5555-5555-555555555555", "77777777-7777-4777-8777-777777777777"];
    const harness = makeHarness(state);
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    await harness.controller.startLearning(DECK.deckId);
    let finishSubmit!: (attempt: AttemptDto) => void;
    const waiting = new Promise<AttemptDto>((resolve) => { finishSubmit = resolve; });
    vi.spyOn(harness.api, "submitAnswer").mockImplementation(async () => waiting);
    const staleAnswer = harness.controller.answerText("cat");
    await harness.controller.selectProfile(PROFILE_B.childId);
    await harness.controller.startLearning(DECK.deckId);
    finishSubmit(attemptDto({ attemptId: "66666666-6666-4666-8666-666666666661", taskId: taskA.taskId }));
    await staleAnswer;
    await harness.controller.endNow();
    const reportB = state.endReports.find((report) => report.tasks.some((task) => task.taskId === taskB.taskId));
    expect(reportB?.tasks.find((task) => task.taskId === taskB.taskId)?.submittedAttempts).not.toContain("66666666-6666-4666-8666-666666666661");
    harness.controller.teardown();
  });

  it("odmowa mikrofonu przełącza na tryb bez nagrywania i jest zapamiętywana", async () => {
    const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
    const state = baseState();
    const harness = await startAtTask(state, recall, {
      failStartWith: new DOMException("Permission dismissed", "NotAllowedError"),
    });
    await harness.controller.prepareMicrophone();

    await harness.controller.startRecording();
    let screen = harness.controller.getScreen();
    expect(screen).toMatchObject({ kind: "learning", micDenied: true, recording: false });
    expect(harness.storage.read(MIC_DENIED_KEY)).toBe("1");

    // sesja dalej działa pisemnie
    await harness.controller.answerText("Thursday");
    expect(state.submissions[0]).toMatchObject({ modality: "text" });

    // kolejna sesja startuje bez mikrofonu
    await harness.controller.endNow();
    state.tasks = [recall];
    await harness.controller.backToDecks();
    await harness.controller.startLearning(DECK.deckId);
    expect(state.startedSessions.at(-1)).toMatchObject({ microphoneEnabled: false });
    screen = harness.controller.getScreen();
    expect(screen).toMatchObject({ kind: "learning" });
  });

  it("ignoruje spóźnioną odmowę z poprzedniej sesji po przygotowaniu mikrofonu w nowej", async () => {
    const oldVoiceTask = taskDto("old-picture-voice", { kind: "picture_recall", visual: { kind: "number", count: 2 } });
    const newVoiceTask = taskDto("new-picture-voice", { kind: "picture_recall", visual: { kind: "number", count: 2 } });
    const state = baseState();
    state.profiles = [{ ...PROFILE_A, canRead: false }];
    state.decks = [{ ...DECK, vocabularyFormat: "picture" }];
    state.tasks = [oldVoiceTask, newVoiceTask];
    state.startSessionIds = ["55555555-5555-5555-5555-555555555555", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"];
    let releaseDisable!: () => void;
    state.disableGate = new Promise<void>((resolve) => { releaseDisable = resolve; });
    const harness = await startAtTask(state, oldVoiceTask);
    harness.media.prepareMicrophone = async () => { throw new DOMException("Permission dismissed", "NotAllowedError"); };

    const oldPreparation = harness.controller.prepareMicrophone();
    await expect.poll(() => state.disabledSessions).toEqual(["55555555-5555-5555-5555-555555555555"]);
    await harness.controller.endNow();
    state.tasks = [newVoiceTask];
    await harness.controller.backToDecks();
    await harness.controller.setMicrophone(true);
    await harness.controller.startLearning(DECK.deckId);
    harness.media.prepareMicrophone = async () => undefined;
    await harness.controller.prepareMicrophone();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", microphoneReady: true, micDenied: false });

    releaseDisable();
    await oldPreparation;
    expect(harness.controller.getScreen()).toMatchObject({
      kind: "learning",
      session: { sessionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", microphoneEnabled: true },
      task: { taskId: newVoiceTask.taskId },
      microphoneReady: true,
      micDenied: false,
    });
  });

  it("ignoruje spóźnioną odmowę recorder.start po przygotowaniu mikrofonu w nowej sesji", async () => {
    const oldVoiceTask = taskDto("old-recorder-voice", { kind: "picture_recall", visual: { kind: "number", count: 2 } });
    const newVoiceTask = taskDto("new-recorder-voice", { kind: "picture_recall", visual: { kind: "number", count: 2 } });
    const state = baseState();
    state.profiles = [{ ...PROFILE_A, canRead: false }];
    state.decks = [{ ...DECK, vocabularyFormat: "picture" }];
    state.tasks = [oldVoiceTask, newVoiceTask];
    state.startSessionIds = ["55555555-5555-5555-5555-555555555555", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
    let releaseDisable!: () => void;
    state.disableGate = new Promise<void>((resolve) => { releaseDisable = resolve; });
    const harness = await startAtTask(state, oldVoiceTask, {
      failStartWith: new DOMException("Permission dismissed", "NotAllowedError"),
    });
    await harness.controller.prepareMicrophone();

    const oldStart = harness.controller.startRecording();
    await expect.poll(() => state.disabledSessions).toEqual(["55555555-5555-5555-5555-555555555555"]);
    await harness.controller.endNow();
    state.tasks = [newVoiceTask];
    await harness.controller.backToDecks();
    await harness.controller.setMicrophone(true);
    await harness.controller.startLearning(DECK.deckId);
    await harness.controller.prepareMicrophone();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", microphoneReady: true, micDenied: false });

    releaseDisable();
    await oldStart;
    expect(harness.controller.getScreen()).toMatchObject({
      kind: "learning",
      session: { sessionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", microphoneEnabled: true },
      task: { taskId: newVoiceTask.taskId },
      microphoneReady: true,
      micDenied: false,
    });
  });

  it("chwilowa awaria mikrofonu wyłącza nagrywanie tylko do końca sesji", async () => {
    const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
    const state = baseState();
    const harness = await startAtTask(state, recall, {
      failStartWith: new DOMException("Could not start audio source", "NotReadableError"),
    });
    await harness.controller.prepareMicrophone();

    await harness.controller.startRecording();
    expect(harness.controller.getScreen()).toMatchObject({
      kind: "learning",
      micDenied: false,
      recording: false,
    });
    expect(harness.storage.read(MIC_DENIED_KEY)).toBeNull();

    // sesja dalej działa pisemnie, a następna ma mikrofon, bo wybór dziecka zostaje
    await harness.controller.answerText("Thursday");
    await harness.controller.endNow();
    state.tasks = [recall];
    await harness.controller.backToDecks();
    await harness.controller.startLearning(DECK.deckId);
    expect(state.startedSessions.at(-1)).toMatchObject({ microphoneEnabled: true });
  });

  it("włączenie mikrofonu na ekranie zestawów czyści zapamiętaną odmowę", async () => {
    const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
    const state = baseState();
    const harness = await startAtTask(state, recall, {
      failStartWith: new DOMException("Permission dismissed", "NotAllowedError"),
    });
    await harness.controller.prepareMicrophone();

    await harness.controller.startRecording();
    expect(harness.storage.read(MIC_DENIED_KEY)).toBe("1");

    await harness.controller.answerText("Thursday");
    await harness.controller.endNow();
    state.tasks = [recall];
    await harness.controller.backToDecks();
    let screen = harness.controller.getScreen();
    expect(screen).toMatchObject({ kind: "deck", microphone: false, micDenied: true });

    await harness.controller.setMicrophone(true);
    screen = harness.controller.getScreen();
    expect(screen).toMatchObject({ kind: "deck", microphone: true, micDenied: false });
    expect(harness.storage.read(MIC_DENIED_KEY)).toBeNull();

    await harness.controller.startLearning(DECK.deckId);
    expect(state.startedSessions.at(-1)).toMatchObject({ microphoneEnabled: true });
  });

  it("odmowa mikrofonu wyłącza go dla sesji obrazkowej i pomija zamkniętą kartę", async () => {
    const state = baseState();
    state.profiles = [{ ...PROFILE_A, canRead: false }];
    state.decks = [{ ...DECK, vocabularyFormat: "picture" }];
    const task = taskDto("picture-voice", { kind: "picture_recall", visual: { kind: "number", count: 2 } });
    const next = taskDto("picture-listening", { kind: "picture_listening", audioAssetId: "audio-listening", options: [
      { id: "one", labelPl: "jeden", visual: { kind: "number", count: 1 } },
      { id: "two", labelPl: "dwa", visual: { kind: "number", count: 2 } },
    ] });
    state.tasks = [task, next];
    const harness = makeHarness(state, { failStartWith: new DOMException("Permission denied", "NotAllowedError") });
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    await harness.controller.startLearning(DECK.deckId);
    await harness.controller.startRecording();
    await harness.controller.startRecording();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", session: { sessionId: "55555555-5555-5555-5555-555555555555", microphoneEnabled: false }, task: { taskId: next.taskId }, micDenied: true });
    expect(state.disabledSessions).toEqual(["55555555-5555-5555-5555-555555555555"]);
    expect(state.endedSessions).toHaveLength(0);
    expect(state.speechSubmissions).toHaveLength(0);
  });

  it("brak urządzenia wyłącza mikrofon w profilu bez czytania i wraca do zadań obrazkowych", async () => {
    const state = baseState();
    state.profiles = [{ ...PROFILE_A, canRead: false }];
    state.decks = [{ ...DECK, vocabularyFormat: "picture" }];
    const task = taskDto("picture-recall-no-device", { kind: "picture_recall", visual: { kind: "number", count: 2 } });
    const next = taskDto("picture-listening-no-device", { kind: "picture_listening", audioAssetId: "audio-listening", options: [
      { id: "one", labelPl: "jeden", visual: { kind: "number", count: 1 } },
      { id: "two", labelPl: "dwa", visual: { kind: "number", count: 2 } },
    ] });
    state.tasks = [task, next];
    const harness = makeHarness(state, { failStartWith: new DOMException("Requested device not found", "NotFoundError") });
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    await harness.controller.startLearning(DECK.deckId);
    await harness.controller.prepareMicrophone();
    await harness.controller.startRecording();

    expect(state.disabledSessions).toEqual(["55555555-5555-5555-5555-555555555555"]);
    expect(harness.controller.getScreen()).toMatchObject({
      kind: "learning", session: { microphoneEnabled: false }, task: { taskId: next.taskId }, micDenied: false,
    });
    expect(state.speechSubmissions).toHaveLength(0);
    // Mikrofonu nie ma w urządzeniu: przełącznik zostaje wyłączony mimo wyboru dziecka.
    harness.storage.write(micChoiceKey(PROFILE_A.childId), "1");
    await harness.controller.backToDecks();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "deck", microphone: false, micDenied: true });
  });

  it("po awarii disable-microphone pozwala ponowić zmianę i dopiero wtedy przechodzi dalej", async () => {
    const state = baseState();
    state.profiles = [{ ...PROFILE_A, canRead: false }];
    state.decks = [{ ...DECK, vocabularyFormat: "picture" }];
    const task = taskDto("picture-voice", { kind: "picture_recall", visual: { kind: "number", count: 2 } });
    const next = taskDto("picture-listening", { kind: "picture_listening", audioAssetId: "audio-listening", options: [
      { id: "one", labelPl: "jeden", visual: { kind: "number", count: 1 } },
      { id: "two", labelPl: "dwa", visual: { kind: "number", count: 2 } },
    ] });
    state.tasks = [task, next];
    state.disableError = new TypeError("fetch failed");
    const harness = makeHarness(state, { failStartWith: new DOMException("Permission denied", "NotAllowedError") });
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    await harness.controller.startLearning(DECK.deckId);
    await harness.controller.startRecording();
    await harness.controller.startRecording();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", task: { taskId: task.taskId }, error: messages.errors.picture_microphone_disable_failed });

    state.disableError = undefined;
    await harness.controller.retry();
    expect(harness.controller.getScreen()).toMatchObject({
      kind: "learning",
      session: { microphoneEnabled: false },
      task: { taskId: next.taskId },
      error: null,
    });
  });

  it("ręczne wyłączenie mikrofonu na ekranie zestawów jest zapamiętywane", async () => {
    const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
    const state = baseState();
    const harness = await startAtTask(state, recall);
    await harness.controller.answerText("Thursday");
    await harness.controller.endNow();

    await harness.controller.backToDecks();
    await harness.controller.setMicrophone(false);
    // Wybór dziecka to nie odmowa przeglądarki.
    expect(harness.storage.read(MIC_DENIED_KEY)).toBeNull();
    await harness.controller.backToDecks();
    expect(harness.controller.getScreen()).toMatchObject({
      kind: "deck",
      microphone: false,
      micDenied: false,
    });

    state.tasks = [recall];
    await harness.controller.startLearning(DECK.deckId);
    expect(state.startedSessions.at(-1)).toMatchObject({ microphoneEnabled: false });
  });

  it("opuszczenie widoku anuluje nagrywanie i zatrzymuje odtwarzanie", async () => {
    const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
    const harness = await startAtTask(baseState(), recall);
    await harness.controller.prepareMicrophone();

    await harness.controller.startRecording();
    expect(harness.controller.getScreen()).toMatchObject({ recording: true });
    harness.controller.teardown();
    expect(harness.recorder.cancelled).toBe(1);
    expect(harness.media.stops).toBeGreaterThanOrEqual(1);
    expect(harness.controller.getScreen()).toMatchObject({ recording: false });
  });

  it("odpowiedź ustna przechodzi przez polling aż do wyniku", async () => {
    vi.useFakeTimers();
    try {
      const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
      const state = baseState();
      state.attempts = [
        attemptDto({ state: "processing", feedback: null, taskState: "issued", modality: "audio", attemptId: "proc-1" }),
        attemptDto({ modality: "audio", feedback: { kind: "not_assessed" }, taskState: "issued" }),
      ];
      const harness = await startAtTask(state, recall);
      await harness.controller.prepareMicrophone();

      await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(301);
      await harness.controller.stopRecording();
      expect(state.speechSubmissions).toHaveLength(1);
      const screen = harness.controller.getScreen() as { kind: string; feedback?: unknown };
      expect(screen.kind).toBe("learning");
      expect(screen).toMatchObject({ feedback: { dto: { kind: "not_assessed" } } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("wysyła jeden zamrożony raport aktywności przy końcu sesji i usuwa kopię roboczą", async () => {
    const state = baseState();
    const task = taskDto("report-task", { kind: "recall", prompt: "czwartek" });
    state.attempts = [attemptDto({ taskId: task.taskId, attemptId: "66666666-6666-6666-6666-666666666666" })];
    state.endActivityResult = { status: "evaluated", pointsAwarded: 3, errorCode: null };
    const harness = await startAtTask(state, task);
    await harness.controller.answerText("Thursday");
    await new Promise((resolve) => setTimeout(resolve, 0));
    // kopia robocza istnieje w trakcie sesji...
    expect(harness.activityDrafts.load("55555555-5555-5555-5555-555555555555")).not.toBeNull();
    await harness.controller.endNow();
    const report = harness.state.endReports[0]!;
    expect(harness.state.endReports).toHaveLength(1);
    expect(report.version).toBe(1);
    expect(report.tasks.map((entry) => entry.taskId)).toContain(task.taskId);
    expect(report.tasks[0]!.submittedAttempts).toContain("66666666-6666-6666-6666-666666666666");
    // ...i znika po potwierdzonym zapisie
    expect(harness.activityDrafts.load("55555555-5555-5555-5555-555555555555")).toBeNull();
    expect(harness.controller.getActivityResult()).toMatchObject({ status: "evaluated", pointsAwarded: 3 });
    harness.controller.teardown();
  });

  it("zachowuje kopię roboczą, gdy żądanie końca sesji straci sieć", async () => {
    const state = baseState();
    const harness = await startAtTask(state, taskDto("report-keep", { kind: "recall", prompt: "czwartek" }));
    state.endSessionError = new TypeError("fetch failed");
    await harness.controller.endNow();
    // Awaria sieci ukrywa treść i pozwala ponowić — raport nie został dostarczony.
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", offline: true });
    expect(harness.state.endReports).toHaveLength(0);
    expect(harness.activityDrafts.load("55555555-5555-5555-5555-555555555555")).not.toBeNull();
    state.endSessionError = undefined;
    await harness.controller.retry();
    expect(harness.state.endReports).toHaveLength(1);
    expect(harness.activityDrafts.load("55555555-5555-5555-5555-555555555555")).toBeNull();
    harness.controller.teardown();
  });

  it("odzyskuje finalny raport przez nową instancję kontrolera po utracie odpowiedzi", async () => {
    const state = baseState();
    const drafts = createMemoryActivityDraftStore();
    const first = await startAtTask(state, taskDto("final-recovery", { kind: "recall", prompt: "czwartek" }), { activityDrafts: drafts });
    state.endSessionError = new TypeError("fetch failed");
    await first.controller.endNow();
    const saved = drafts.listForChild(PROFILE_A.childId)[0]!;
    expect(saved.finalPayload).toBeDefined();
    const exactPayload = saved.finalPayload;
    first.controller.teardown();

    state.endSessionError = undefined;
    const restored = makeHarness(state, { activityDrafts: drafts, initialChildId: PROFILE_A.childId });
    await restored.controller.start();
    expect(state.endReports).toHaveLength(1);
    expect(state.endReports[0]).toEqual(exactPayload);
    expect(drafts.load("55555555-5555-5555-5555-555555555555")).toBeNull();
    restored.controller.teardown();
  });

  describe("kończenie zaczętej sesji poza ekranem nauki", () => {
    const SESSION = "55555555-5555-5555-5555-555555555555";
    const OTHER_DECK = { ...DECK, deckId: "44444444-4444-4444-8444-444444444444", title: "Pory roku" };
    const started = (mode: "training" | "mock_test" | "daily_round" = "training"): KidDeckDto => ({ ...DECK, resumeOnly: false, activeSession: { sessionId: SESSION, mode } });
    /** Karta zamknięta w trakcie nauki: na urządzeniu zostaje kopia robocza pomiaru, na serwerze aktywna sesja. */
    async function interrupted(state: ApiState) {
      const drafts = createMemoryActivityDraftStore();
      const first = await startAtTask(state, taskDto("left", { kind: "recall", prompt: "czwartek" }), { activityDrafts: drafts });
      await first.controller.answerText("Thursday");
      first.controller.teardown();
      expect(drafts.load(SESSION)).not.toBeNull();
      state.decks = [started(), OTHER_DECK];
      const harness = makeHarness(state, { activityDrafts: drafts });
      await harness.controller.start();
      await harness.controller.selectProfile(PROFILE_A.childId);
      return { ...harness, drafts };
    }

    it("z listy oddaje raport aktywności i pokazuje podsumowanie z punktami, jak ✕", async () => {
      const state = baseState();
      const { controller, drafts } = await interrupted(state);
      state.endActivityResult = { status: "evaluated", pointsAwarded: 3, errorCode: null };
      const ending = controller.endActiveSession(started());
      expect(controller.getScreen()).toEqual({ kind: "loading" });
      await ending;
      expect(state.endedSessions).toEqual([SESSION]);
      expect(state.endReports).toHaveLength(1);
      expect(state.endReports[0]!.tasks[0]!.submittedAttempts).toHaveLength(1);
      expect(drafts.load(SESSION)).toBeNull();
      expect(controller.getScreen()).toMatchObject({ kind: "summary", childId: PROFILE_A.childId, finished: false,
        summary: { sessionId: SESSION, activity: { pointsAwarded: 3 } } });
      expect(controller.getActivityResult()).toMatchObject({ pointsAwarded: 3 });
      controller.teardown();
    });

    it("bez pomiaru na tym urządzeniu kończy bez raportu", async () => {
      const state = baseState();
      state.decks = [started()];
      const { controller } = makeHarness(state);
      await controller.start();
      await controller.selectProfile(PROFILE_A.childId);
      await controller.endActiveSession(started());
      expect(state.endedSessions).toEqual([SESSION]);
      expect(state.endReports).toEqual([]);
      expect(controller.getScreen()).toMatchObject({ kind: "summary", finished: false });
      controller.teardown();
    });

    it("bez sieci mówi o tym i ponawia ten sam koniec z tym samym raportem", async () => {
      const state = baseState();
      const { controller, api } = await interrupted(state);
      const end = vi.spyOn(api, "endSession");
      state.endSessionError = new TypeError("fetch failed");
      await controller.endActiveSession(started());
      expect(controller.getScreen()).toMatchObject({ kind: "initError", offline: true });
      state.endSessionError = undefined;
      await controller.retry();
      expect(controller.getScreen()).toMatchObject({ kind: "summary" });
      expect(end).toHaveBeenCalledTimes(2);
      expect(end.mock.calls[1]).toEqual(end.mock.calls[0]);
      controller.teardown();
    });

    it("sesja zakończona już na innym urządzeniu pokazuje jej zapisane podsumowanie, nie błąd", async () => {
      const state = baseState();
      const { controller, api, drafts } = await interrupted(state);
      // Serwer ma już raport z tamtego urządzenia i odrzuca inny; bez raportu oddaje zapisany wynik.
      const stored = await api.endSession(SESSION);
      vi.spyOn(api, "endSession").mockImplementation(async (_id, report) => {
        if (report !== undefined) throw new KidApiError("conflict", false);
        return { ...stored, activity: { status: "evaluated", pointsAwarded: 5, errorCode: null } };
      });
      await controller.endActiveSession(started());
      expect(controller.getScreen()).toMatchObject({ kind: "summary", summary: { activity: { pointsAwarded: 5 } } });
      expect(drafts.load(SESSION)).toBeNull();
      controller.teardown();
    });

    it.each(["mock_test", "daily_round"] as const)("%s z listy nieczytającego wraca na listę, jak dotąd", async (mode) => {
      const state = baseState();
      state.decks = [{ ...started(mode), resumeOnly: true }];
      const { controller, api } = makeHarness(state);
      vi.spyOn(api, "startSession").mockRejectedValue(new KidApiError("internal", true));
      await controller.start();
      await controller.selectProfile(PROFILE_A.childId);
      await controller.backToDecks();
      expect(controller.getScreen()).toMatchObject({ kind: "deck" });
      const ending = controller.endActiveSession(started(mode));
      state.decks = [DECK];
      await ending;
      expect(state.endedSessions).toEqual([SESSION]);
      expect(controller.getScreen()).toMatchObject({ kind: "deck", decks: [DECK] });
      controller.teardown();
    });

    it("z ekranu konfliktu oddaje raport i wraca na listę bez zaczętego zestawu", async () => {
      const state = baseState();
      const { controller, api, drafts } = await interrupted(state);
      vi.spyOn(api, "startSession").mockRejectedValueOnce(new KidApiError("conflict", false));
      await controller.startLearning(OTHER_DECK.deckId);
      expect(controller.getScreen()).toMatchObject({ kind: "sessionConflict", active: { title: DECK.title } });
      const closing = controller.closeConflictingSession();
      state.decks = [DECK, OTHER_DECK];
      await closing;
      expect(state.endReports).toHaveLength(1);
      expect(drafts.load(SESSION)).toBeNull();
      expect(controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_A.childId, decks: [DECK, OTHER_DECK] });
      controller.teardown();
    });

    describe("nieudany koniec, a potem dalsza nauka", () => {
      const LATER = "77777777-7777-4777-8777-777777777777";
      const later = () => [{ ...taskDto("later", { kind: "recall" as const, prompt: "piątek" }), taskId: LATER }];
      const attemptsIn = (state: ApiState) => state.endReports.map((report) => report.tasks.map((task) => [task.taskId, task.submittedAttempts.length]));
      /** Koniec odrzucony przez sieć; sesja na serwerze trwa dalej. */
      async function failedEnd(harness: ReturnType<typeof makeHarness>, from: "konflikt" | "lista") {
        const { controller, api, state } = harness;
        state.endSessionError = new TypeError("fetch failed");
        if (from === "konflikt") {
          vi.spyOn(api, "startSession").mockRejectedValueOnce(new KidApiError("conflict", false));
          await controller.startLearning(OTHER_DECK.deckId);
          await expect(controller.closeConflictingSession()).rejects.toThrow("fetch failed");
        } else {
          await controller.endActiveSession(started());
          await controller.backToDecks();
        }
        state.endSessionError = undefined;
        state.startSessionResponse = { resumed: true };
        state.tasks = later();
        await (from === "konflikt" ? controller.resumeConflictingSession() : controller.startLearning(DECK.deckId));
        expect(controller.getScreen()).toMatchObject({ kind: "learning", task: { taskId: LATER } });
      }

      it.each(["konflikt", "lista"] as const)("%s: raport obejmuje też to, co było po wznowieniu", async (from) => {
        const state = baseState();
        const harness = await interrupted(state);
        await failedEnd(harness, from);
        await harness.controller.answerText("Friday");
        await harness.controller.endNow();
        expect(attemptsIn(state)).toEqual([[["left", 1], [LATER, 1]]]);
        harness.controller.teardown();
      });

      it.each(["konflikt", "lista"] as const)("%s: bez pomiaru na tym urządzeniu raport obejmuje naukę po wznowieniu", async (from) => {
        const state = baseState();
        state.decks = [started(), OTHER_DECK];
        const harness = makeHarness(state);
        await harness.controller.start();
        await harness.controller.selectProfile(PROFILE_A.childId);
        await failedEnd(harness, from);
        await harness.controller.answerText("Friday");
        await harness.controller.endNow();
        expect(attemptsIn(state)).toEqual([[[LATER, 1]]]);
        harness.controller.teardown();
      });

      it("po ponownym otwarciu aplikacji stary raport nie kończy wznowionej sesji", async () => {
        const state = baseState();
        const harness = await interrupted(state);
        await failedEnd(harness, "konflikt");
        harness.controller.teardown();
        const reopened = makeHarness(state, { activityDrafts: harness.drafts });
        await reopened.controller.start();
        await reopened.controller.selectProfile(PROFILE_A.childId);
        expect(state.endedSessions).toEqual([]);
        state.tasks = later();
        await reopened.controller.startLearning(DECK.deckId);
        await reopened.controller.endNow();
        expect(attemptsIn(state)).toEqual([[["left", 1], [LATER, 0]]]);
        reopened.controller.teardown();
      });

      describe("zaległy raport wysyłany w tle, gdy lista jest już widoczna", () => {
        const NEXT = "99999999-9999-4999-8999-999999999999";
        /** Nieudany koniec z listy i powrót na nią: ponowna wysyłka raportu wisi do `release`. */
        async function resending() {
          const state = baseState();
          const harness = await interrupted(state);
          const { controller, api } = harness;
          state.endSessionError = new TypeError("fetch failed");
          await controller.endActiveSession(started());
          state.endSessionError = undefined;
          let release!: () => void;
          state.endSessionGate = new Promise((resolve) => { release = resolve; });
          // Jak serwer: zakończona sesja nie wraca, trwająca jest wznawiana.
          const start = api.startSession.bind(api);
          const starts = vi.spyOn(api, "startSession").mockImplementation(async (input) => {
            const ended = state.endedSessions.includes(SESSION);
            return { ...await start(input), sessionId: ended ? NEXT : SESSION, resumed: !ended };
          });
          void controller.backToDecks();
          await vi.waitFor(() => expect(controller.getScreen()).toMatchObject({ kind: "deck" }));
          state.tasks = later();
          return { ...harness, state, starts, release };
        }

        it.each(["training", "mock_test"] as const)("%s: start czeka i daje jedną nową sesję, a oba raporty są pełne", async (mode) => {
          const { controller, state, starts, release } = await resending();
          const starting = controller.startLearning(DECK.deckId, mode);
          await new Promise((resolve) => setTimeout(resolve, 5));
          expect(controller.getScreen()).toEqual({ kind: "loading" });
          expect(starts).not.toHaveBeenCalled();
          release();
          await starting;
          if (mode === "mock_test") await controller.beginMockTest();
          expect(controller.getScreen()).toMatchObject({ kind: "learning", session: { sessionId: NEXT }, task: { taskId: LATER } });
          await controller.answerText("Friday");
          await controller.endNow();
          expect(starts).toHaveBeenCalledTimes(1);
          expect(state.endedSessions).toEqual([SESSION, NEXT]);
          expect(attemptsIn(state)).toEqual([[["left", 1]], [[LATER, 1]]]);
          controller.teardown();
        });

        it("nieudana wysyłka nie blokuje startu: sesja trwa dalej z jednym pełnym raportem", async () => {
          const { controller, state, release } = await resending();
          const starting = controller.startLearning(DECK.deckId);
          state.endSessionError = new TypeError("fetch failed");
          release();
          await starting;
          state.endSessionError = undefined;
          expect(controller.getScreen()).toMatchObject({ kind: "learning", session: { sessionId: SESSION } });
          await controller.answerText("Friday");
          await controller.endNow();
          expect(state.endedSessions).toEqual([SESSION]);
          expect(attemptsIn(state)).toEqual([[["left", 1], [LATER, 1]]]);
          controller.teardown();
        });

        it("„Poćwicz ten zestaw” nie zaczyna nauki na koncie rodzeństwa wybranego w trakcie wysyłki", async () => {
          const { controller, starts, release } = await resending();
          await controller.reviewMockTest(SESSION);
          expect(controller.getScreen().kind).toBe("mockTestSummary");
          const practising = controller.learnAgain();
          await vi.waitFor(() => expect(controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_A.childId }));
          await controller.selectProfile(PROFILE_B.childId);
          release();
          await practising;
          expect(starts).not.toHaveBeenCalled();
          expect(controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_B.childId });
          controller.teardown();
        });

        it("wisząca wysyłka wstrzymuje start najwyżej 5 s", async () => {
          const { controller, starts } = await resending();
          vi.useFakeTimers();
          try {
            const starting = controller.startLearning(DECK.deckId);
            await vi.advanceTimersByTimeAsync(4_999);
            expect(starts).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1);
            expect(starts).toHaveBeenCalledTimes(1);
            await starting;
            expect(controller.getScreen()).toMatchObject({ kind: "learning", session: { sessionId: SESSION } });
            controller.teardown();
          } finally {
            vi.useRealTimers();
          }
        });

        it("raport czekający w kolejce nie kończy sesji, którą dziecko zdążyło wznowić", async () => {
          const state = baseState();
          const { controller, drafts } = await interrupted(state);
          const measured = drafts.load(SESSION)!;
          if (!("state" in measured)) throw new Error("brak kopii roboczej");
          const finalPayload = { version: 1 as const, elapsedMs: 1, activeMs: 0, compacted: false, tasks: [] };
          drafts.remove(SESSION);
          for (const sessionId of [NEXT, SESSION]) drafts.save({ ...measured, sessionId, finalPayload });
          let release!: () => void;
          state.endSessionGate = new Promise((resolve) => { release = resolve; });
          const opening = controller.backToDecks();
          await vi.waitFor(() => expect(controller.getScreen()).toMatchObject({ kind: "deck" }));
          state.tasks = later();
          vi.useFakeTimers();
          try {
            const starting = controller.startLearning(DECK.deckId);
            await vi.advanceTimersByTimeAsync(5_000);
            await starting;
          } finally {
            vi.useRealTimers();
          }
          expect(controller.getScreen()).toMatchObject({ kind: "learning", session: { sessionId: SESSION } });
          release();
          await opening;
          expect(state.endedSessions).toEqual([NEXT]);
          controller.teardown();
        });

        it("błąd samej wysyłki nie blokuje późniejszych startów", async () => {
          const state = baseState();
          const { controller, drafts } = await interrupted(state);
          vi.spyOn(drafts, "listForChild").mockImplementationOnce(() => { throw new Error("storage"); });
          await expect(controller.backToDecks()).rejects.toThrow("storage");
          state.tasks = later();
          await controller.startLearning(DECK.deckId);
          expect(controller.getScreen()).toMatchObject({ kind: "learning" });
          controller.teardown();
        });

        it("po przejściu przez inny profil start czeka też na wcześniejszą wysyłkę, a raport idzie raz", async () => {
          const { controller, state, starts, release } = await resending();
          await controller.selectProfile(PROFILE_B.childId);
          void controller.selectProfile(PROFILE_A.childId);
          await vi.waitFor(() => expect(controller.getScreen()).toMatchObject({ kind: "deck", childId: PROFILE_A.childId }));
          const starting = controller.startLearning(DECK.deckId);
          await new Promise((resolve) => setTimeout(resolve, 5));
          expect(starts).not.toHaveBeenCalled();
          release();
          await starting;
          expect(state.endedSessions).toEqual([SESSION]);
          expect(controller.getScreen()).toMatchObject({ kind: "learning", session: { sessionId: NEXT } });
          controller.teardown();
        });
      });

      it("stary raport znika już ze startem sesji, zanim uda się pobrać zadanie", async () => {
        const state = baseState();
        const harness = await interrupted(state);
        state.endSessionError = new TypeError("fetch failed");
        await harness.controller.endActiveSession(started());
        await harness.controller.backToDecks();
        expect(harness.drafts.load(SESSION)).toHaveProperty("finalPayload");
        vi.spyOn(harness.api, "nextTask").mockRejectedValue(new TypeError("fetch failed"));
        await harness.controller.startLearning(DECK.deckId);
        expect(harness.drafts.load(SESSION)).toHaveProperty("state");
        expect(harness.drafts.load(SESSION)).not.toHaveProperty("finalPayload");
        harness.controller.teardown();
      });

      it("✕ odrzucone przez serwer, a potem powrót do zadania: raport obejmuje dalszą naukę", async () => {
        const state = baseState();
        const { controller } = await startAtTask(state, taskDto("left", { kind: "recall", prompt: "czwartek" }));
        state.endSessionError = new KidApiError("internal", true);
        await controller.endNow();
        expect(controller.getScreen()).toMatchObject({ kind: "learning", error: expect.any(String) });
        state.endSessionError = undefined;
        state.tasks = later();
        // „Ćwiczę dalej” i powrót z tła: aplikacja pobiera bieżące zadanie na nowo.
        await controller.refreshStep();
        await controller.answerText("Friday");
        await controller.endNow();
        expect(attemptsIn(state)).toEqual([[["left", 0], [LATER, 1]]]);
        controller.teardown();
      });

      it("✕ bez sieci: „Spróbuj ponownie” wysyła ten sam raport", async () => {
        const state = baseState();
        const { controller, api } = await startAtTask(state, taskDto("left", { kind: "recall", prompt: "czwartek" }));
        const end = vi.spyOn(api, "endSession");
        state.endSessionError = new TypeError("fetch failed");
        await controller.endNow();
        state.endSessionError = undefined;
        await controller.retry();
        expect(end).toHaveBeenCalledTimes(2);
        expect(end.mock.calls[1]).toEqual(end.mock.calls[0]);
        expect(controller.getScreen()).toMatchObject({ kind: "summary" });
        controller.teardown();
      });
    });

    describe("chwila końca w czasie serwera", () => {
      const at = (seconds: number) => new Date(Date.parse("2026-10-07T16:00:00.000Z") + seconds * 1_000).toISOString();
      const staleEnd = () => new KidApiError("conflict", false, "session_resumed");
      /** Zegar tabletu jest przestawiony o lata; liczy się tylko różnica względem serwera. */
      async function learning(state: ApiState) {
        let now = 1_000_000;
        state.startSessionResponse = { serverTime: at(0) };
        const drafts = createMemoryActivityDraftStore(() => now);
        const clock = { now: () => now };
        const harness = await startAtTask(state, taskDto("left", { kind: "recall", prompt: "czwartek" }), { activityClock: clock, activityDrafts: drafts });
        const end = vi.spyOn(harness.api, "endSession");
        return { ...harness, drafts, clock, end, advance: (seconds: number) => { now += seconds * 1_000; } };
      }
      const timesOf = (end: { mock: { calls: unknown[][] } }) => end.mock.calls.map((call) => call[2]);

      it("ponowienie i wysyłka po ponownym otwarciu aplikacji niosą chwilę pierwszej prośby", async () => {
        const state = baseState();
        const { controller, drafts, clock, end, advance } = await learning(state);
        advance(30);
        state.endSessionError = new TypeError("fetch failed");
        await controller.endNow();
        advance(20);
        await controller.retry();
        expect(timesOf(end)).toEqual([at(30), at(30)]);
        // zapis pomiaru przy zamykaniu karty nie gubi tej chwili
        controller.teardown();
        const reopened = makeHarness(state, { activityDrafts: drafts, activityClock: clock });
        const resent = vi.spyOn(reopened.api, "endSession");
        state.endSessionError = undefined;
        await reopened.controller.start();
        await reopened.controller.selectProfile(PROFILE_A.childId);
        expect(timesOf(resent)).toEqual([at(30)]);
        expect(state.endedSessions).toEqual([SESSION]);
        reopened.controller.teardown();
      });

      it("starszy serwer bez zegara dostaje koniec bez chwili", async () => {
        const state = baseState();
        const { controller, api } = await startAtTask(state, taskDto("left", { kind: "recall", prompt: "czwartek" }));
        const end = vi.spyOn(api, "endSession");
        await controller.endNow();
        expect(timesOf(end)).toEqual([undefined]);
        controller.teardown();
      });

      it("koniec starszy niż wznowienie na innej karcie wraca na listę, nie kończy sesji i nie zostawia raportu", async () => {
        const state = baseState();
        const { controller, drafts, end, advance } = await learning(state);
        state.decks = [{ ...started(), activeSession: { sessionId: SESSION, mode: "training", serverTime: at(100) } }];
        state.endSessionError = staleEnd();
        await controller.endNow();
        // bez ponowienia „bez raportu”, które zamknęłoby wznowioną sesję
        expect(end).toHaveBeenCalledTimes(1);
        expect(controller.getScreen()).toMatchObject({ kind: "deck", decks: [{ activeSession: { sessionId: SESSION } }] });
        expect(drafts.load(SESSION)).not.toHaveProperty("finalPayload");

        // Koniec z listy to nowa prośba, z nową chwilą.
        state.endSessionError = undefined;
        advance(5);
        await controller.endActiveSession(state.decks[0]!);
        expect(timesOf(end)).toEqual([at(0), at(105)]);
        expect(controller.getScreen()).toMatchObject({ kind: "summary", finished: false });
        controller.teardown();
      });

      it("spóźniona lista sprzed wznowienia nie cofa chwili końca", async () => {
        const state = baseState();
        const { controller, api, end, advance } = await learning(state);
        await controller.backToDecks();
        // Lista odczytana przez serwer w 4. sekundzie dochodzi dopiero po wznowieniu z 6. sekundy.
        let deliver!: (decks: KidDeckDto[]) => void;
        const list = vi.spyOn(api, "listDecks").mockReturnValueOnce(new Promise<KidDeckDto[]>((resolve) => { deliver = resolve; }));
        const refresh = controller.refreshDecks();
        advance(6);
        state.startSessionResponse = { serverTime: at(6), resumed: true };
        state.tasks = [taskDto("next", { kind: "recall", prompt: "piątek" })];
        await controller.startLearning(DECK.deckId);
        advance(1);
        deliver([{ ...started(), activeSession: { sessionId: SESSION, mode: "training", serverTime: at(4) } }]);
        await refresh;
        expect(list).toHaveBeenCalled();
        await controller.endNow();
        expect(timesOf(end).at(-1)).toBe(at(7));
        controller.teardown();
      });

      it("cofnięty zegar tabletu nie unieważnia końca po wznowieniu", async () => {
        const { controller, end, advance } = await learning(baseState());
        advance(-300);
        advance(180);
        await controller.endNow();
        // nie wcześniej niż ostatnia chwila, którą podał serwer
        expect(timesOf(end)).toEqual([at(0)]);
        controller.teardown();
      });

      it.each([
        { name: "rezygnacja z kartkówki", mode: "mock_test" as const },
        { name: "koniec dawnej rundy dnia", mode: "daily_round" as const },
      ])("$name też niesie chwilę, a wznowienie na innej karcie nie jest awarią", async ({ mode }) => {
        const state = baseState();
        const { api, controller } = makeHarness(state, { activityClock: { now: () => 1_000_000 } });
        const end = vi.spyOn(api, "endSession").mockRejectedValueOnce(staleEnd());
        await controller.start();
        await controller.selectProfile(PROFILE_A.childId);
        if (mode === "mock_test") {
          state.startSessionResponse = { serverTime: at(0) };
          await controller.startMockTest(DECK.deckId);
          await controller.cancelMockTest();
          expect(controller.getScreen()).toMatchObject({ kind: "deck" });
        } else {
          state.decks = [{ ...started(mode), activeSession: { sessionId: SESSION, mode, serverTime: at(0) } }];
          vi.spyOn(api, "startSession").mockRejectedValueOnce(new KidApiError("conflict", false));
          await controller.startLearning(OTHER_DECK.deckId);
          state.tasks = [taskDto("next", { kind: "recall", prompt: "piątek" })];
          await controller.resumeConflictingSession();
          expect(controller.getScreen()).toMatchObject({ kind: "learning" });
        }
        expect(end.mock.calls).toEqual([[SESSION, undefined, at(0)]]);
        controller.teardown();
      });

      it("odrzucona wysyłka w tle nie wraca przy następnym wejściu na listę", async () => {
        const state = baseState();
        const { controller, drafts, end } = await learning(state);
        state.endSessionError = new TypeError("fetch failed");
        await controller.endNow();
        state.endSessionError = staleEnd();
        await controller.backToDecks();
        expect(end).toHaveBeenCalledTimes(2);
        expect(drafts.load(SESSION)).toHaveProperty("state");
        expect(drafts.load(SESSION)).not.toHaveProperty("finalPayload");
        expect(drafts.load(SESSION)).not.toHaveProperty("endRequestedAt");
        await controller.selectProfile(PROFILE_A.childId);
        expect(end).toHaveBeenCalledTimes(2);
        controller.teardown();
      });
    });

    describe("lista otwarta dłużej niż okno wznowienia", () => {
      it("po powrocie na stronę przestaje oferować wznowienie, a bez zmiany sesji nie rusza kart", async () => {
        const state = baseState();
        state.decks = [started(), OTHER_DECK];
        const { controller } = makeHarness(state);
        await controller.start();
        await controller.selectProfile(PROFILE_A.childId);
        const before = controller.getScreen() as { decks: KidDeckDto[] };
        state.decks = [OTHER_DECK, started()];
        await controller.refreshDecks();
        expect((controller.getScreen() as { decks: KidDeckDto[] }).decks).toBe(before.decks);
        state.decks = [DECK, OTHER_DECK];
        await controller.refreshDecks();
        expect(controller.getScreen()).toMatchObject({ kind: "deck", decks: [DECK, OTHER_DECK] });
        state.listDecksError = new TypeError("fetch failed");
        await controller.refreshDecks();
        expect(controller.getScreen()).toMatchObject({ kind: "deck", decks: [DECK, OTHER_DECK] });
        controller.teardown();
      });

      it("spóźniona odpowiedź nie cofa rozpoczętej nauki", async () => {
        const state = baseState();
        state.decks = [started()];
        const { controller, api } = makeHarness(state);
        await controller.start();
        await controller.selectProfile(PROFILE_A.childId);
        let release!: (decks: KidDeckDto[]) => void;
        vi.spyOn(api, "listDecks").mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
        const refreshing = controller.refreshDecks();
        state.tasks = [taskDto("next", { kind: "recall", prompt: "piątek" })];
        await controller.startLearning(DECK.deckId);
        release([DECK]);
        await refreshing;
        expect(controller.getScreen()).toMatchObject({ kind: "learning" });
        controller.teardown();
      });
    });

    it("nieudany koniec z ekranu konfliktu zostawia dziecko na nim z komunikatem", async () => {
      const state = baseState();
      const { controller, api } = await interrupted(state);
      vi.spyOn(api, "startSession").mockRejectedValueOnce(new KidApiError("conflict", false));
      await controller.startLearning(OTHER_DECK.deckId);
      state.endSessionError = new TypeError("fetch failed");
      await expect(controller.closeConflictingSession()).rejects.toThrow("fetch failed");
      expect(controller.getScreen()).toMatchObject({ kind: "sessionConflict" });
      controller.teardown();
    });
  });

  it("odświeża deck po odzyskaniu ACK, zanim wznowi kartkówkę z pierwszego snapshotu", async () => {
    const state = baseState();
    const oldSessionId = "88888888-8888-4888-8888-888888888888";
    const activeDeck = { ...DECK, activeSession: { sessionId: oldSessionId, mode: "mock_test" as const } };
    const drafts = createMemoryActivityDraftStore();
    drafts.save({ sessionId: oldSessionId, childId: PROFILE_A.childId, savedAtMs: Date.now(), state: {
      version: 1, startedAtMs: 0, lastActivityAtMs: 0, lastEventAtMs: 0, activeStartMs: null, openPlayback: null,
      pendingPause: null, currentTaskId: null, compacted: false, incomplete: undefined, tasks: [],
    }, finalPayload: { version: 1, elapsedMs: 1, activeMs: 0, compacted: false, tasks: [] } });
    state.listDeckRequests = [];
    state.listDeckResponses = [[activeDeck], [DECK]];
    state.endActivityResult = { status: "evaluated", pointsAwarded: 1, errorCode: null };
    const harness = makeHarness(state, { activityDrafts: drafts });
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    expect(state.listDeckRequests).toHaveLength(2);
    expect(state.startedSessions).toHaveLength(0);
    expect(drafts.load(oldSessionId)).toBeNull();
    harness.controller.teardown();
  });

  it("zamienia zaakceptowany draft already_started na minimalny znacznik pending", async () => {
    const state = baseState();
    const sessionId = "88888888-8888-4888-8888-888888888888";
    const drafts = createMemoryActivityDraftStore();
    drafts.save({ sessionId, childId: PROFILE_A.childId, savedAtMs: Date.now(), state: {
      version: 1, startedAtMs: 0, lastActivityAtMs: 0, lastEventAtMs: 0, activeStartMs: null, openPlayback: null,
      pendingPause: null, currentTaskId: null, compacted: false, incomplete: undefined, tasks: [],
    }, finalPayload: { version: 1, elapsedMs: 1, activeMs: 0, compacted: false, tasks: [] } });
    state.listDeckResponses = [[DECK], [DECK], [DECK]];
    state.endActivityResult = { status: "already_started", pointsAwarded: 0, errorCode: null };
    const harness = makeHarness(state, { activityDrafts: drafts });
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    expect(drafts.load(sessionId)).toMatchObject({ version: 1, sessionId, childId: PROFILE_A.childId });
    harness.controller.teardown();
    expect(drafts.load(sessionId)).toMatchObject({ version: 1, sessionId, childId: PROFILE_A.childId });
  });

  it("prowadzi bieżący polling, gdy zapis znacznika w localStorage się nie powiedzie", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      state.endActivityResult = { status: "already_started", pointsAwarded: 0, errorCode: null };
      state.activityResults = [{ status: "evaluated", pointsAwarded: 4, errorCode: null }];
      const drafts = createMemoryActivityDraftStore();
      vi.spyOn(drafts, "savePendingResult").mockReturnValue(false);
      const harness = await startAtTask(state, taskDto("pending-storage-failure", { kind: "recall", prompt: "czwartek" }), { activityDrafts: drafts });

      await harness.controller.endNow();
      await vi.advanceTimersByTimeAsync(2);

      expect(state.activityResultCalls).toEqual(["55555555-5555-5555-5555-555555555555"]);
      expect(harness.controller.getActivityResult()).toMatchObject({ status: "evaluated", pointsAwarded: 4 });
    } finally { vi.useRealTimers(); }
  });

  it("wznawia polling oczekującego wyniku po ponownym uruchomieniu tego samego kontrolera", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      const drafts = createMemoryActivityDraftStore();
      drafts.savePendingResult({ version: 1, sessionId: "pending-remount", childId: PROFILE_A.childId, savedAtMs: Date.now() });
      state.activityResults = [{ status: "evaluated", pointsAwarded: 2, errorCode: null }];
      const { controller } = makeHarness(state, { activityDrafts: drafts });

      await controller.start();
      controller.teardown();
      await controller.start();
      await vi.advanceTimersByTimeAsync(2);

      expect(state.activityResultCalls).toEqual(["pending-remount"]);
      expect(drafts.load("pending-remount")).toBeNull();
      controller.teardown();
    } finally { vi.useRealTimers(); }
  });

  it("zachowuje znacznik do skutecznego odświeżenia punktów profilu", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      state.endActivityResult = { status: "already_started", pointsAwarded: 0, errorCode: null };
      state.activityResults = Array.from({ length: 10 }, () => ({ status: "evaluated" as const, pointsAwarded: 4, errorCode: null }));
      const harness = await startAtTask(state, taskDto("pending-profile-refresh", { kind: "recall", prompt: "czwartek" }));
      await harness.controller.endNow();
      state.networkDown = true;
      await vi.advanceTimersByTimeAsync(2);
      expect(harness.activityDrafts.load("55555555-5555-5555-5555-555555555555")).toMatchObject({ version: 1 });

      state.profiles = [{ ...PROFILE_A, rewardPoints: 4 }, PROFILE_B];
      state.networkDown = false;
      await vi.advanceTimersByTimeAsync(10);

      expect(state.activityResultCalls.length).toBeGreaterThanOrEqual(2);
      expect(harness.activityDrafts.load("55555555-5555-5555-5555-555555555555")).toBeNull();
      expect(harness.controller.getScreen()).toMatchObject({ kind: "summary", profiles: expect.arrayContaining([expect.objectContaining({ childId: PROFILE_A.childId, rewardPoints: 4 })]) });
    } finally { vi.useRealTimers(); }
  });

  it("pokazuje pending od razu, a polling przeżywa zmianę profilu i odświeża właściciela sesji", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      state.endActivityResult = { status: "already_started", pointsAwarded: 0, errorCode: null };
      state.activityResults = [new TypeError("fetch failed"), { status: "evaluated", pointsAwarded: 4, errorCode: null }];
      const harness = await startAtTask(state, taskDto("pending-result", { kind: "recall", prompt: "czwartek" }));

      await harness.controller.endNow();
      expect(harness.controller.getScreen()).toMatchObject({ kind: "summary", summary: { activity: { status: "already_started" } } });
      expect(harness.activityDrafts.load("55555555-5555-5555-5555-555555555555")).toEqual({
        version: 1, sessionId: "55555555-5555-5555-5555-555555555555", childId: PROFILE_A.childId, savedAtMs: expect.any(Number),
      });

      await harness.controller.switchProfile();
      await harness.controller.selectProfile(PROFILE_B.childId);
      state.profiles = [{ ...PROFILE_A, rewardPoints: 4 }, PROFILE_B];
      await vi.advanceTimersByTimeAsync(2);
      await vi.advanceTimersByTimeAsync(2);

      expect(state.activityResultCalls).toEqual(["55555555-5555-5555-5555-555555555555", "55555555-5555-5555-5555-555555555555"]);
      expect(harness.activityDrafts.load("55555555-5555-5555-5555-555555555555")).toBeNull();
    const screen = harness.controller.getScreen();
    expect(screen).toMatchObject({ kind: "deck", childId: PROFILE_B.childId });
    expect(screen.kind === "deck" && screen.profiles.find(profile => profile.childId === PROFILE_A.childId)?.rewardPoints).toBe(4);
    } finally { vi.useRealTimers(); }
  });

  it("resumes a persisted pending result after reload without sending the report again", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      const drafts = createMemoryActivityDraftStore();
      drafts.savePendingResult({ version: 1, sessionId: "pending-reload", childId: PROFILE_A.childId, savedAtMs: Date.now() });
      state.activityResults = [{ status: "error", pointsAwarded: 0, errorCode: "review_failed" }];
      const restored = makeHarness(state, { activityDrafts: drafts, initialChildId: PROFILE_B.childId });

      await restored.controller.start();
      await vi.advanceTimersByTimeAsync(2);

      expect(state.activityResultCalls).toEqual(["pending-reload"]);
      expect(state.endReports).toEqual([]);
      expect(drafts.load("pending-reload")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("usuwa trwały znacznik po nieponawialnym błędzie API wyniku", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      const drafts = createMemoryActivityDraftStore();
      drafts.savePendingResult({ version: 1, sessionId: "pending-deleted-session", childId: PROFILE_A.childId, savedAtMs: Date.now() });
      state.activityResults = [new KidApiError("not_found", false)];
      const { controller } = makeHarness(state, { activityDrafts: drafts });

      await controller.start();
      await vi.advanceTimersByTimeAsync(2);
      await vi.advanceTimersByTimeAsync(10);

      expect(state.activityResultCalls).toEqual(["pending-deleted-session"]);
      expect(drafts.load("pending-deleted-session")).toBeNull();
      controller.teardown();
    } finally { vi.useRealTimers(); }
  });

  it("zachowuje znacznik po błędach internal i ponawia odczyt z rosnącym odstępem", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      const drafts = createMemoryActivityDraftStore();
      drafts.savePendingResult({ version: 1, sessionId: "pending-transient-error", childId: PROFILE_A.childId, savedAtMs: Date.now() });
      state.activityResults = [
        new TypeError("fetch failed"),
        new KidApiError("internal", false),
        { status: "evaluated", pointsAwarded: 2, errorCode: null },
      ];
      const harness = makeHarness(state, { activityDrafts: drafts });
      await harness.controller.start();

      await vi.advanceTimersByTimeAsync(1);
      expect(state.activityResultCalls).toHaveLength(1);
      expect(drafts.load("pending-transient-error")).not.toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(state.activityResultCalls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(state.activityResultCalls).toHaveLength(2);
      expect(drafts.load("pending-transient-error")).not.toBeNull();
      await vi.advanceTimersByTimeAsync(3);
      expect(state.activityResultCalls).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);

      expect(state.activityResultCalls).toHaveLength(3);
      expect(drafts.load("pending-transient-error")).toBeNull();
      harness.controller.teardown();
    } finally { vi.useRealTimers(); }
  });

  it("sprawdza already_started ze stałym interwałem, bez opóźniania końcowego wyniku", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      const drafts = createMemoryActivityDraftStore();
      drafts.savePendingResult({ version: 1, sessionId: "pending-long-review", childId: PROFILE_A.childId, savedAtMs: Date.now() });
      state.activityResults = [
        { status: "already_started", pointsAwarded: 0, errorCode: null },
        { status: "already_started", pointsAwarded: 0, errorCode: null },
        { status: "evaluated", pointsAwarded: 3, errorCode: null },
      ];
      const harness = makeHarness(state, { activityDrafts: drafts });
      await harness.controller.start();

      await vi.advanceTimersByTimeAsync(1);
      expect(state.activityResultCalls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(state.activityResultCalls).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);

      expect(state.activityResultCalls).toHaveLength(3);
      expect(drafts.load("pending-long-review")).toBeNull();
      harness.controller.teardown();
    } finally { vi.useRealTimers(); }
  });

  it("zeruje backoff po teardown, aby ponowne uruchomienie wznowiło szybki polling", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      const drafts = createMemoryActivityDraftStore();
      drafts.savePendingResult({ version: 1, sessionId: "pending-remount-backoff", childId: PROFILE_A.childId, savedAtMs: Date.now() });
      state.activityResults = [new TypeError("fetch failed"), { status: "evaluated", pointsAwarded: 1, errorCode: null }];
      const harness = makeHarness(state, { activityDrafts: drafts });
      await harness.controller.start();
      await vi.advanceTimersByTimeAsync(1);
      expect(state.activityResultCalls).toHaveLength(1);

      harness.controller.teardown();
      await harness.controller.start();
      await vi.advanceTimersByTimeAsync(1);

      expect(state.activityResultCalls).toHaveLength(2);
      expect(drafts.load("pending-remount-backoff")).toBeNull();
      harness.controller.teardown();
    } finally { vi.useRealTimers(); }
  });

  it("wznawia polling po teardown, nawet gdy odczyt poprzedniej generacji nadal trwa", async () => {
    vi.useFakeTimers();
    let finishOldRead!: (value: import("@learning/contracts").SessionActivityResultDto) => void;
    try {
      const state = baseState();
      const drafts = createMemoryActivityDraftStore();
      drafts.savePendingResult({ version: 1, sessionId: "pending-inflight-remount", childId: PROFILE_A.childId, savedAtMs: Date.now() });
      const baseApi = makeApi(state);
      const api: KidApi = {
        ...baseApi,
        async readSessionActivityResult(sessionId) {
          state.activityResultCalls.push(sessionId);
          if (state.activityResultCalls.length === 1) return new Promise((resolve) => { finishOldRead = resolve; });
          return { status: "evaluated", pointsAwarded: 2, errorCode: null };
        },
      };
      const harness = makeHarness(state, { api, activityDrafts: drafts });
      await harness.controller.start();
      await vi.advanceTimersByTimeAsync(1);
      expect(state.activityResultCalls).toHaveLength(1);

      harness.controller.teardown();
      await harness.controller.start();
      await vi.advanceTimersByTimeAsync(1);
      expect(state.activityResultCalls).toHaveLength(2);

      finishOldRead({ status: "already_started", pointsAwarded: 0, errorCode: null });
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1);
      expect(state.activityResultCalls).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(drafts.load("pending-inflight-remount")).toBeNull();
      harness.controller.teardown();
    } finally { vi.useRealTimers(); }
  });

  it("nie dołącza raportu, gdy sesja zakończyła się przed pierwszym zadaniem", async () => {
    const state = baseState();
    state.tasks = [];
    const harness = makeHarness(state);
    await harness.controller.start();
    await harness.controller.selectProfile(state.profiles[0]!.childId);
    await harness.controller.startLearning(DECK.deckId);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.controller.getScreen()).toMatchObject({ kind: "summary" });
    expect(harness.state.endReports).toHaveLength(0);
    expect(harness.controller.getActivityResult()).toBeNull();
    harness.controller.teardown();
  });

  it("release przed 300 ms nie wysyła odpowiedzi i pokazuje neutralną wskazówkę", async () => {
    const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
    const harness = await startAtTask(baseState(), recall);
    await harness.controller.prepareMicrophone();
    expect(harness.controller.getScreen()).toMatchObject({ microphoneReady: true, recordingPhase: "idle" });
    await harness.controller.startRecording();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording", recording: true });
    await harness.controller.stopRecording();
    expect(harness.state.speechSubmissions).toHaveLength(0);
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", recordingNotice: expect.any(String) });
    expect(harness.recorder.cancelled).toBe(1);
  });

  it.each([
    ["hold", "Mikrofon działa. Przytrzymaj i powiedz.", "Za krótko. Przytrzymaj i powiedz całe słowo."],
    ["toggle", "Mikrofon działa. Dotknij i powiedz.", "Za krótko. Dotknij i powiedz całe słowo."],
  ] as const)("pierwsze użycie mikrofonu mówi, co dalej w trybie %s", async (recordingMode, ready, tooShort) => {
    const state = baseState();
    state.profiles = [{ ...PROFILE_A, recordingMode }];
    const harness = await startAtTask(state, taskDto("t1", { kind: "recall", prompt: "czwartek" }));
    await harness.controller.prepareMicrophone();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", recordingNotice: ready });
    await harness.controller.startRecording();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording", recordingNotice: null });
    await harness.controller.stopRecording();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", recordingNotice: tooShort });
  });

  it("„Mikrofon działa” gaśnie po wysłaniu pisemnej odpowiedzi", async () => {
    const harness = await startAtTask(baseState(), taskDto("t1", { kind: "recall", prompt: "czwartek" }));
    await harness.controller.prepareMicrophone();
    expect(harness.controller.getScreen()).toMatchObject({ recordingNotice: "Mikrofon działa. Przytrzymaj i powiedz." });
    const sent = harness.controller.answerText("Thursday");
    expect(harness.controller.getScreen()).toMatchObject({ busy: true, recordingNotice: null });
    await sent;
  });

  it("dyktowanie po włączeniu mikrofonu każe dotknąć, także przy profilu „przytrzymaj”", async () => {
    const harness = await startAtTask(baseState(), taskDto("t1", { kind: "lesson_open_answer", instructionPl: "Odpowiedz.", prompt: "Dlaczego?", speechInput: { maxSeconds: 30 } }));
    await harness.controller.prepareMicrophone();
    expect(harness.controller.getScreen()).toMatchObject({ recordingNotice: "Mikrofon działa. Dotknij i powiedz." });
  });

  it("anuluje intent startu, gdy rejestrator odpowie po puszczeniu", async () => {
    let releaseStart!: () => void;
    const startGate = new Promise<void>((resolve) => { releaseStart = resolve; });
    const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
    const harness = await startAtTask(baseState(), recall, { startGate });
    await harness.controller.prepareMicrophone();
    const starting = harness.controller.startRecording();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "starting" });
    harness.controller.cancelRecording();
    releaseStart();
    await starting;
    expect(harness.recorder.cancelled).toBe(1);
    expect(harness.state.speechSubmissions).toHaveLength(0);
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", recording: false });
  });

  it("po 300 ms stop wysyła dokładnie jedną odpowiedź ustną", async () => {
    vi.useFakeTimers();
    try {
      const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
      const harness = await startAtTask(baseState(), recall);
      await harness.controller.prepareMicrophone();

    await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(300);
      await harness.controller.stopRecording();
      expect(harness.state.speechSubmissions).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses each selected profile mode and ignores the legacy local preference", async () => {
    const staleStorage = createMemoryPreferences({ "umiem.recordingMode": "toggle" });
    const state = baseState();
    state.tasks = [taskDto("hold", { kind: "speech", text: "apple", visualType: "none", imageAssetId: null, audioAssetId: null })];
    const harness = makeHarness(state, { initialChildId: PROFILE_A.childId, storage: staleStorage });

    await harness.controller.start();
    await harness.controller.startLearning(DECK.deckId);
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", session: { childId: PROFILE_A.childId }, recordingMode: "hold" });

    await harness.controller.backToDecks();
    await harness.controller.selectProfile(PROFILE_B.childId);
    state.tasks = [taskDto("toggle", { kind: "speech", text: "apple", visualType: "none", imageAssetId: null, audioAssetId: null })];
    await harness.controller.startLearning(DECK.deckId);
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", session: { childId: PROFILE_B.childId }, recordingMode: "toggle" });
    expect(staleStorage.read("umiem.recordingMode")).toBe("toggle");
  });

  it("„Nie pamiętam” ujawnia słowo po zgody serwera i wysyła trudność", async () => {
    const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
    const state = baseState();
    const harness = await startAtTask(state, recall);
    await harness.controller.notRemember();
    expect(state.disclosures).toEqual([{ taskId: "t1", kind: "hint" }]);
    expect(harness.controller.getScreen()).toMatchObject({ reveal: { target: "Thursday" } });
    state.tasks = [taskDto("support", { kind: "exposure", source: "czwartek", target: "Thursday", example: null, exampleAudioAssetId: null, audioAssetId: null, visualType: "none", imageAssetId: null })];
    state.attempts = [attemptDto({ taskId: "t1", modality: "dont_remember", taskState: "answered", feedback: { kind: "incorrect", correctText: "Thursday" } })];
    await harness.controller.confirmReveal();
    expect(state.submissions[0]).toMatchObject({ modality: "dont_remember" });
    expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "support" }, reveal: null, feedback: null, busy: false });
  });

  it("zachowuje ujawnione słowo podczas pobierania następnego zadania", async () => {
    const state = baseState();
    const harness = await startAtTask(state, taskDto("t1", { kind: "recall", prompt: "czwartek" }));
    await harness.controller.notRemember();
    let releaseNext!: () => void;
    state.nextTaskGate = new Promise<void>((resolve) => { releaseNext = resolve; });
    state.tasks = [taskDto("next", { kind: "recall", prompt: "piątek" })];
    state.attempts = [attemptDto({ taskId: "t1", modality: "dont_remember", taskState: "answered" })];
    const confirming = harness.controller.confirmReveal();
    await vi.waitFor(() => expect(state.nextTaskCalls).toBe(2));
    expect(harness.controller.getScreen()).toMatchObject({ reveal: { target: "Thursday" }, busy: true, feedback: null });
    releaseNext();
    await confirming;
    expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "next" }, reveal: null, busy: false });
  });

  it("ponawia zapis trudności po utracie sieci i przechodzi bez powtórnego feedbacku", async () => {
    const state = baseState();
    const harness = await startAtTask(state, taskDto("t1", { kind: "recall", prompt: "czwartek" }));
    await harness.controller.notRemember();
    state.networkDown = true;
    await harness.controller.confirmReveal();
    expect(harness.controller.getScreen()).toMatchObject({ offline: true });
    state.networkDown = false;
    state.tasks = [taskDto("retry-recall", { kind: "recall", prompt: "czwartek" })];
    state.attempts = [attemptDto({ taskId: "t1", modality: "dont_remember", taskState: "answered" })];
    await harness.controller.retry();
    expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "retry-recall" }, reveal: null, feedback: null, busy: false, offline: false });
    await harness.controller.answerText("Thursday");
    expect(state.submissions).toMatchObject([{ taskId: "t1", modality: "dont_remember" }, { taskId: "retry-recall", modality: "text" }]);
  });

  it("po błędzie i ponowieniu podpowiedzi usuwa stan przejścia po ujawnieniu", async () => {
    const state = baseState();
    state.disclosureError = new TypeError("fetch failed");
    const harness = await startAtTask(state, taskDto("hint-retry", { kind: "recall", prompt: "czwartek" }));
    await harness.controller.notRemember();
    state.disclosureError = undefined;
    await harness.controller.retry();
    expect(harness.controller.getScreen()).toMatchObject({
      kind: "learning", reveal: { target: "Thursday" }, busy: false, transitioning: false,
    });
  });

  it("ujawnia wizualizację dla obrazkowego przypomnienia i przed dźwiękiem ponownie autoryzuje ekspozycję", async () => {
    const recall = taskDto("picture-recall", { kind: "picture_recall", visual: { kind: "color", color: "#ff0000" } });
    const harness = await startAtTask(baseState(), recall);
    await harness.controller.notRemember();
    expect(harness.controller.getScreen()).toMatchObject({ reveal: { visual: { kind: "color", color: "#ff0000" }, audioAssetId: expect.any(String) } });
    await harness.controller.playRevealAudio();
    expect(harness.state.disclosures.map((d) => d.kind)).toEqual(["hint", "audio"]);
    expect(harness.media.playUrls).toEqual(["https://media.test/88888888-8888-4888-8888-888888888888"]);
  });

  it("liczy czytanie wyniku jako aktywność, a przejście do następnego zadania jako oczekiwanie", async () => {
    const harness = await startAtTask(baseState(), taskDto("t1", { kind: "recall", prompt: "czwartek" }));
    const draft = () => {
      const saved = harness.activityDrafts.load("55555555-5555-5555-5555-555555555555");
      return saved && "state" in saved ? saved.state : null;
    };
    await harness.controller.answerText("Thursday");
    expect(harness.controller.getScreen()).toMatchObject({ feedback: { retry: false } });
    expect(draft()).toMatchObject({ pendingPause: null, activeStartMs: expect.any(Number) });
    let releaseNext!: () => void;
    harness.state.nextTaskGate = new Promise<void>((resolve) => { releaseNext = resolve; });
    const continuing = harness.controller.continueLearning();
    expect(draft()).toMatchObject({ pendingPause: { kind: "technical_wait" }, activeStartMs: null });
    releaseNext();
    await continuing;
  });

  it("po przeładowaniu poluje na oczekującą próbę zamiast pozwolić nagrać drugi raz", async () => {
    const pendingTask = { ...taskDto("pending-task", { kind: "picture_recall", visual: { kind: "number", count: 3 } }), pendingAttemptId: "66666666-6666-4666-8666-666666666666" };
    const state = baseState();
    state.tasks = [pendingTask];
    state.attempts = [attemptDto({ taskId: pendingTask.taskId, attemptId: pendingTask.pendingAttemptId, modality: "audio" })];
    let releaseAttempt!: () => void;
    state.readAttemptGate = new Promise<void>((resolve) => { releaseAttempt = resolve; });
    const harness = makeHarness(state);
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    const starting = harness.controller.startLearning(DECK.deckId);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", processing: true, busy: true });
    const pendingDraft = harness.activityDrafts.load("55555555-5555-5555-5555-555555555555");
    expect(pendingDraft && "state" in pendingDraft && pendingDraft.state.pendingPause?.kind).toBe("technical_wait");
    releaseAttempt();
    await starting;
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", feedback: { attemptId: pendingTask.pendingAttemptId }, busy: false, processing: false });
    const shownDraft = harness.activityDrafts.load("55555555-5555-5555-5555-555555555555");
    expect(shownDraft && "state" in shownDraft && shownDraft.state.pendingPause).toBeNull();
    expect(state.speechSubmissions).toHaveLength(0);
    expect(state.submissions).toHaveLength(0);
  });

  it("pytanie słuchowe odtwarza się samo po wyświetleniu (SPEC §12.2)", async () => {
    const listening = taskDto("t1", { kind: "listening", options: [], audioAssetId: "asset-q" });
    const listenHarness = await startAtTask(baseState(), listening);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(listenHarness.media.playUrls).toEqual(["https://media.test/asset-q"]);

    // zadanie tekstowe nie ma audio — nic nie gra samo z siebie
    const reading = taskDto("t2", { kind: "reading", text: "Thursday", options: [] });
    const readHarness = await startAtTask(baseState(), reading);
    expect(readHarness.media.playUrls).toEqual([]);
  });

  it("przycisk przykładu odtwarza audio zdania bez zgody serwera (SPEC §22)", async () => {
    const exposure = taskDto("t1", {
      kind: "exposure",
      source: "czereśnia",
      target: "cherry",
      example: "Cherries are perfect for making pie.",
      audioAssetId: "asset-word",
      exampleAudioAssetId: "asset-example",
      imageAssetId: null,
      visualType: "none",
    });
    const harness = await startAtTask(baseState(), exposure);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await harness.controller.playExampleAudio();
    // prezentacja sama odtwarza słowo; przycisk dokładuje zdanie przykładowe
    expect(harness.media.playUrls).toEqual(["https://media.test/asset-word", "https://media.test/asset-example"]);
    expect(harness.state.disclosures).toHaveLength(0);
  });

  it("wzorzec w recall wymaga zgody serwera; pytanie słuchowe nie", async () => {
    const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
    const recallHarness = await startAtTask(baseState(), recall);
    await recallHarness.controller.playTaskAudio();
    // recall nie ma audioAssetId w prompcie — brak odtworzenia i zgody
    expect(recallHarness.state.disclosures).toHaveLength(0);

    const listening = taskDto("t2", { kind: "listening", options: [], audioAssetId: "asset-1" });
    const listenHarness = await startAtTask(baseState(), listening);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // pytanie słuchowe odtwarza się już samo po wyświetleniu (SPEC §12.2)
    expect(listenHarness.media.playUrls).toEqual(["https://media.test/asset-1"]);
    await listenHarness.controller.playTaskAudio();
    expect(listenHarness.state.disclosures).toHaveLength(0);

    const speech = taskDto("t3", { kind: "speech", text: "Thursday", audioAssetId: "asset-2", imageAssetId: null, visualType: "none" });
    const speechHarness = await startAtTask(baseState(), speech);
    await speechHarness.controller.playTaskAudio();
    expect(speechHarness.state.disclosures).toEqual([{ taskId: "t3", kind: "audio" }]);
    expect(speechHarness.media.playUrls).toEqual(["https://media.test/asset-2"]);
  });

  it("pokazuje błąd sieci przy autoryzacji wzorca picture Recall i ponawia playback", async () => {
    const state = baseState();
    const recall = taskDto("picture-audio-offline", { kind: "picture_recall", visual: { kind: "color", color: "#ff0000" } });
    state.disclosureError = new TypeError("fetch failed");
    const harness = await startAtTask(state, recall);

    await harness.controller.playTaskAudio();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", offline: true, error: null });
    expect(harness.media.playUrls).toEqual([]);

    state.disclosureError = new KidApiError("conflict", false);
    await harness.controller.retry();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", busy: false, transitioning: false });

    state.disclosureError = undefined;
    await harness.controller.retry();
    expect(state.disclosures).toHaveLength(3);
    expect(harness.media.playUrls).toHaveLength(1);
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", offline: false, busy: false, transitioning: false });

    state.disclosureError = new TypeError("fetch failed");
    harness.controller.markOffline();
    await harness.controller.retry();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", offline: true, busy: false, transitioning: false });
    state.disclosureError = undefined;
    await harness.controller.retry();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", offline: false, busy: false, transitioning: false });
  });

  it("autoryzuje odsłuch picture Recall tylko raz", async () => {
    const state = baseState();
    const recall = { ...taskDto("picture-recall-audio", { kind: "picture_recall", visual: { kind: "color", color: "#ff0000" } }), exerciseType: "recall" as const };
    const harness = await startAtTask(state, recall);

    await harness.controller.playTaskAudio();

    expect(state.disclosures).toEqual([{ taskId: recall.taskId, kind: "audio" }]);
    expect(harness.media.playUrls).toHaveLength(1);
  });

  it("odsłuch lekcji tekstowej wymaga zgody serwera PRZED odtworzeniem (wsparcie wym. 4.6)", async () => {
    const gap = taskDto("tg", { kind: "lesson_gap", instructionPl: "Uzupełnij", stemWithGap: "He ___ (go).", audioAssetId: "asset-gap" });
    const gapHarness = await startAtTask(baseState(), gap);
    // lekcja tekstowa NIE odtwarza się sama — dopiero „Posłuchaj”
    expect(gapHarness.media.playUrls).toEqual([]);
    await gapHarness.controller.playTaskAudio();
    expect(gapHarness.state.disclosures).toEqual([{ taskId: "tg", kind: "audio" }]);
    expect(gapHarness.media.playUrls).toEqual(["https://media.test/asset-gap"]);

    // Typ zamknięty bez audioAssetId: żadnego odtworzenia ani zgody.
    const choice = taskDto("tc", { kind: "lesson_choice", instructionPl: "Wybierz", stem: "He ___.", options: [{ id: "o1", text: "goes" }] });
    const choiceHarness = await startAtTask(baseState(), choice);
    await choiceHarness.controller.playTaskAudio();
    expect(choiceHarness.state.disclosures).toHaveLength(0);
    expect(choiceHarness.media.playUrls).toEqual([]);
  });

  it("„Posłuchaj pytania” odtwarza nagranie bez zgody serwera i nie gra samo (design szkoły §11.3)", async () => {
    const choice = taskDto("tq", { kind: "lesson_choice", instructionPl: "Wybierz", stem: "Ile nóg ma pająk?", options: [{ id: "o1", text: "osiem" }], questionAudioAssetId: "asset-question" });
    const harness = await startAtTask(baseState(), choice);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.media.playUrls).toEqual([]);
    await harness.controller.playQuestionAudio();
    expect(harness.media.playUrls).toEqual(["https://media.test/asset-question"]);
    expect(harness.state.disclosures).toHaveLength(0);
    // „Posłuchaj” odpowiedzi nie dotyczy nagrania pytania
    await harness.controller.playTaskAudio();
    expect(harness.media.playUrls).toEqual(["https://media.test/asset-question"]);
  });

  it("błąd odtwarzania pytania trafia do stanu ekranu, a nowa próba go czyści", async () => {
    const choice = taskDto("tq", { kind: "lesson_choice", instructionPl: "Wybierz", stem: "Ile nóg ma pająk?", options: [{ id: "o1", text: "osiem" }], questionAudioAssetId: "asset-question" });
    const harness = await startAtTask(baseState(), choice, { failPlaybackBeforeStart: true });
    await harness.controller.playQuestionAudio();
    expect(harness.controller.getScreen()).toMatchObject({ questionAudioError: true, offline: false });
    harness.media.failPlayback = false;
    await harness.controller.playQuestionAudio();
    expect(harness.controller.getScreen()).toMatchObject({ questionAudioError: false });
    expect(harness.media.playUrls).toEqual(["https://media.test/asset-question", "https://media.test/asset-question"]);
  });

  it("komunikat błędu odsłuchu pytania znika po wysłaniu odpowiedzi", async () => {
    const choice = taskDto("tq", { kind: "lesson_choice", instructionPl: "Wybierz", stem: "Ile nóg ma pająk?", options: [{ id: "o1", text: "osiem" }], questionAudioAssetId: "asset-question" });
    const state = baseState();
    const harness = await startAtTask(state, choice, { failPlaybackBeforeStart: true });
    await harness.controller.playQuestionAudio();
    expect(harness.controller.getScreen()).toMatchObject({ questionAudioError: true });
    state.attempts = [attemptDto({ taskId: "tq", modality: "choice", taskState: "issued", feedback: { kind: "incorrect", correctText: "osiem" } })];
    await harness.controller.answerChoice("o1");
    expect(harness.controller.getScreen()).toMatchObject({ questionAudioError: false });
  });

  it("„Posłuchaj karty” odtwarza nagranie karty bez zgody serwera, a „Dalej” je zatrzymuje (design szkoły §12.4)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const card = taskDto("tcard", { kind: "lesson_card", card: { title: "Pająki", body: "Pająk ma osiem nóg.", examples: [] }, questionAudioAssetId: "asset-card" });
    const harness = await startAtTask(baseState(), card, { playGate: gate });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.media.playUrls).toEqual([]);
    const playing = harness.controller.playQuestionAudio();
    expect(harness.media.playUrls).toEqual(["https://media.test/asset-card"]);
    expect(harness.state.disclosures).toHaveLength(0);
    // Zatrzymanie musi nastąpić przed `complete-presentation` — wstrzymane API
    // wyklucza późniejsze zatrzymanie przy ładowaniu następnego zadania.
    let releaseCompletion!: () => void;
    const completionGate = new Promise<void>((resolve) => { releaseCompletion = resolve; });
    const completion = vi.spyOn(harness.api, "completePresentation").mockImplementation(async (taskId) => {
      await completionGate;
      return makeApi(harness.state).completePresentation(taskId);
    });
    const stopsBefore = harness.media.stops;
    const advancing = harness.controller.completePresentation();
    expect(completion).toHaveBeenCalledOnce();
    expect(harness.media.stops).toBeGreaterThan(stopsBefore);
    releaseCompletion();
    await advancing;
    release();
    await playing;
  });

  it("„Nie pamiętam” zatrzymuje trwający odsłuch pytania", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const gap = taskDto("tq", { kind: "lesson_gap", instructionPl: "Uzupełnij", stemWithGap: "Pająk ma ___ nóg.", questionAudioAssetId: "asset-question" });
    const harness = await startAtTask(baseState(), gap, { playGate: gate });
    const playing = harness.controller.playQuestionAudio();
    const stopsBefore = harness.media.stops;
    await harness.controller.notRemember();
    expect(harness.media.stops).toBeGreaterThan(stopsBefore);
    release();
    await playing;
  });

  it("feedback wyboru pamięta wybraną opcję także przez awarię sieci i retry", async () => {
    const chosen = "88888888-8888-8888-8888-888888888888";
    const listening = taskDto("t1", {
      kind: "listening",
      options: [{ id: chosen, text: "czwartek" }],
      audioAssetId: "99999999-9999-9999-9999-999999999999",
    });
    const state = baseState();
    const harness = await startAtTask(state, listening);
    await harness.controller.playTaskAudio();

    state.networkDown = true;
    await harness.controller.answerChoice(chosen);
    expect(harness.controller.getScreen()).toMatchObject({ offline: true, feedback: null });

    state.networkDown = false;
    state.attempts = [attemptDto({
      modality: "choice",
      feedback: { kind: "incorrect", correctText: "czwartek" },
      taskState: "issued",
    })];
    await harness.controller.retry();
    expect(harness.controller.getScreen()).toMatchObject({
      feedback: { dto: { kind: "incorrect" }, retry: true, chosenOptionId: chosen },
    });

    // druga próba zaczyna bez podświetlenia; poprawny wybór znów je zapamiętuje
    await harness.controller.continueLearning();
    expect(harness.controller.getScreen()).toMatchObject({ feedback: null });
    state.attempts = [attemptDto({ modality: "choice", feedback: { kind: "great" }, taskState: "completed" })];
    await harness.controller.answerChoice(chosen);
    expect(harness.controller.getScreen()).toMatchObject({
      feedback: { dto: { kind: "great" }, retry: false, chosenOptionId: chosen },
    });
  });

  describe("druga próba wyboru zmienia kolejność odpowiedzi (2026-12-24)", () => {
    const learning = (harness: Awaited<ReturnType<typeof startAtTask>>) => harness.controller.getScreen() as LearningScreen;
    const options = [{ id: "88888888-8888-8888-8888-888888888881", text: "kot" }, { id: "88888888-8888-8888-8888-888888888882", text: "pies" }];
    const reading = () => ({ ...taskDto("t1", { kind: "reading", text: "dog", options }), exerciseType: "reading" as const });
    const answered = async (feedback: FeedbackDto) => {
      const state = baseState();
      state.attempts = [attemptDto({ modality: "choice", feedback, taskState: "issued" })];
      const harness = await startAtTask(state, reading());
      await harness.controller.answerChoice(options[0]!.id);
      return { state, harness };
    };

    it("dopiero po „Spróbuj jeszcze raz”, bez zmiany wydanego zadania, i tak zostaje po drugiej odpowiedzi", async () => {
      const { state, harness } = await answered({ kind: "incorrect", correctText: "pies" });
      expect(learning(harness).reorderedTaskId).toBeUndefined();
      await harness.controller.continueLearning();
      expect(learning(harness)).toMatchObject({ reorderedTaskId: "t1", feedback: null });
      expect(learning(harness).task).toEqual(reading());
      state.attempts = [attemptDto({ modality: "choice", feedback: { kind: "great" }, taskState: "answered" })];
      await harness.controller.answerChoice(options[1]!.id);
      expect(learning(harness)).toMatchObject({ reorderedTaskId: "t1", feedback: { retry: false } });
    });

    it("utrata sieci w drugiej próbie nie cofa kolejności", async () => {
      const { state, harness } = await answered({ kind: "incorrect", correctText: "pies" });
      await harness.controller.continueLearning();
      state.networkDown = true;
      await harness.controller.answerChoice(options[1]!.id);
      expect(learning(harness)).toMatchObject({ offline: true, reorderedTaskId: "t1" });
      state.networkDown = false;
      state.attempts = [attemptDto({ modality: "choice", feedback: { kind: "great" }, taskState: "answered" })];
      await harness.controller.retry();
      expect(learning(harness)).toMatchObject({ offline: false, reorderedTaskId: "t1", feedback: { dto: { kind: "great" } } });
    });

    it.each([["nieoceniona odpowiedź", { kind: "not_assessed" }], ["błąd bez pokazanego rozwiązania", { kind: "incorrect" }]] as const)("%s nie zmienia kolejności", async (_name, feedback) => {
      const { harness } = await answered(feedback);
      expect(learning(harness).feedback?.retry).toBe(true);
      await harness.controller.continueLearning();
      expect(learning(harness).feedback).toBeNull();
      expect(learning(harness).reorderedTaskId).toBeUndefined();
    });
  });

  it("feedback próby innej niż wybór nie niesie wybranej opcji", async () => {
    const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
    const harness = await startAtTask(baseState(), recall);
    await harness.controller.answerText("Thursday");
    const screen = harness.controller.getScreen() as {
      feedback: { dto: FeedbackDto | null; retry: boolean; chosenOptionId?: string } | null;
    };
    expect(screen.feedback?.dto).toMatchObject({ kind: "great" });
    expect(screen.feedback?.chosenOptionId).toBeUndefined();
  });

  it("próba wymowy w nowej sesji nie dziedziczy wybranej opcji po awarii", async () => {
    const chosen = "88888888-8888-8888-8888-888888888888";
    const listening = taskDto("t1", {
      kind: "listening",
      options: [{ id: chosen, text: "czwartek" }],
      audioAssetId: "99999999-9999-9999-9999-999999999999",
    });
    const state = baseState();
    const harness = await startAtTask(state, listening);
    await harness.controller.playTaskAudio();

    // wybór rozbija się o brak sieci; „Koniec" domyka sesję z wiszącym wyborem
    state.networkDown = true;
    await harness.controller.answerChoice(chosen);
    expect(harness.controller.getScreen()).toMatchObject({ offline: true });
    state.networkDown = false;
    await harness.controller.endNow();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "summary" });

    // nowa sesja zaczyna od odpowiedzi ustnej — feedback wymowy pełny,
    // bez dziedziczenia chosenOptionId (pasek wyboru nie zjada heardText)
    state.tasks = [taskDto("t2", { kind: "recall", prompt: "czwartek" })];
    state.attempts = [attemptDto({ modality: "audio", feedback: { kind: "not_assessed" }, taskState: "issued" })];
    await harness.controller.backToDecks();
    await harness.controller.startLearning(DECK.deckId);
    await harness.controller.prepareMicrophone();
    vi.useFakeTimers();
    try {
      await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(301);
      await harness.controller.stopRecording();
      const screen = harness.controller.getScreen() as {
        feedback: { dto: FeedbackDto | null; chosenOptionId?: string } | null;
      };
      expect(screen.feedback?.dto).toMatchObject({ kind: "not_assessed" });
      expect(screen.feedback?.chosenOptionId).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("druga próba po błędzie zostaje na zadaniu, a koniec nie dokładuje zadań", async () => {
    const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
    const state = baseState();
    state.attempts = [attemptDto({ feedback: { kind: "incorrect", correctText: "Thursday" }, taskState: "issued" })];
    const harness = await startAtTask(state, recall);
    await harness.controller.answerText("Tusday");
    expect(harness.controller.getScreen()).toMatchObject({ feedback: { retry: true } });
    await harness.controller.continueLearning();
    const afterRetry = harness.controller.getScreen();
    expect(afterRetry).toMatchObject({ kind: "learning", feedback: null, task: { taskId: "t1" } });

    // koniec: endSession raz, bez kolejnych zadań
    state.tasks = [];
    state.attempts = [];
    await harness.controller.answerText("Thursday");
    await harness.controller.continueLearning();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "summary" });
    expect(state.endedSessions).toHaveLength(1);
  });

  it("po zakończonej próbie pobiera następne zadanie i jego obrazy w tle, jeszcze przy feedbacku", async () => {
    const optionA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const optionB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const first = taskDto("t1", {
      kind: "picture_listening",
      audioAssetId: "99999999-9999-9999-9999-999999999999",
      options: [
        { id: optionA, labelPl: "kot", visual: { kind: "image", imageAssetId: "11111111-1111-4111-8111-111111111111" } },
        { id: optionB, labelPl: "pies", visual: { kind: "image", imageAssetId: "22222222-2222-4222-8222-222222222222" } },
      ],
    });
    const second = taskDto("t2", {
      kind: "picture_recognition",
      visual: { kind: "image", imageAssetId: "33333333-3333-4333-8333-333333333333" },
      source: "kot",
      options: [{ id: optionA, text: "cat" }, { id: optionB, text: "dog" }],
    });
    const state = baseState();
    const harness = await startAtTask(state, first);
    await harness.controller.playTaskAudio();
    state.tasks = [second];
    state.attempts = [attemptDto({ modality: "choice", feedback: { kind: "great" }, taskState: "answered" })];
    const callsBefore = state.nextTaskCalls ?? 0;

    await harness.controller.answerChoice(optionA);
    expect(harness.controller.getScreen()).toMatchObject({ feedback: { dto: { kind: "great" }, retry: false } });
    // prefetch dzieje się przy widocznym feedbacku, bez kliknięcia „Dalej”
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state.nextTaskCalls).toBe(callsBefore + 1);
    expect(harness.media.preloadedImages).toEqual(["https://media.test/33333333-3333-4333-8333-333333333333"]);

    // „Dalej” używa pobranego zadania — bez drugiego żądania do serwera
    await harness.controller.continueLearning();
    expect(state.nextTaskCalls).toBe(callsBefore + 1);
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", feedback: null, task: { taskId: "t2" } });
  });

  it("nie pobiera następnego zadania przy feedbacku mowy z odsłuchem wzorca", async () => {
    // #showResult rozstrzyga o prefetachu po samym feedbacku próby; próba
    // z referenceAudioAvailable musi zostać najnowszym zadaniem sesji, bo
    // serwer tylko dla niego autoryzuje odsłuch wzorca (feedback-audio).
    const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
    const state = baseState();
    state.attempts = [attemptDto({ modality: "audio", taskState: "answered", feedback: { kind: "great", referenceAudioAvailable: true } })];
    const harness = await startAtTask(state, recall);
    const callsBefore = state.nextTaskCalls ?? 0;
    await harness.controller.answerText("Thursday");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.controller.getScreen()).toMatchObject({ feedback: { dto: { kind: "great" }, retry: false } });
    expect(state.nextTaskCalls).toBe(callsBefore);
  });

  it("nie pobiera następnego zadania, gdy próba ma drugie podejście", async () => {
    const recall = taskDto("t1", { kind: "recall", prompt: "czwartek" });
    const state = baseState();
    state.attempts = [attemptDto({ feedback: { kind: "incorrect", correctText: "Thursday" }, taskState: "issued" })];
    const harness = await startAtTask(state, recall);
    const callsBefore = state.nextTaskCalls ?? 0;
    await harness.controller.answerText("Tusday");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.controller.getScreen()).toMatchObject({ feedback: { retry: true } });
    expect(state.nextTaskCalls).toBe(callsBefore);
  });
});

describe("LearningSessionController — automatyczna próba mowy z VAD (quick 261021-lsw)", () => {
  const speechTask = () => taskDto("auto-speech", { kind: "speech", text: "apple", visualType: "none", imageAssetId: null, audioAssetId: null });

  it.each([false, true])("ręczna zgoda po blur zachowuje wynik (odmowa: %s)", async (denied) => {
    const harness = await startAtTask(baseState(), speechTask());
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    harness.media.prepareMicrophone = async () => {
      await gate;
      if (denied) throw new DOMException("Permission denied", "NotAllowedError");
    };
    const preparation = harness.controller.prepareMicrophone();
    harness.controller.cancelRecording();
    release();
    await preparation;
    expect(harness.controller.getScreen()).toMatchObject({ microphoneReady: !denied, micDenied: denied, recordingPhase: "idle" });
    expect(harness.recorder.started).toBe(0);
    harness.controller.teardown();
  });

  it("awaria automatycznej sondy urządzenia nie wyłącza sesji obrazkowej ani nie pomija zadania", async () => {
    const state = baseState();
    state.profiles = [{ ...PROFILE_A, canRead: false }];
    state.decks = [{ ...DECK, vocabularyFormat: "picture" }];
    const task = taskDto("auto-device-error", { kind: "picture_speech", audioAssetId: "pattern", visual: { kind: "color", color: "#ff0000" } });
    const harness = await startAtTask(state, task);
    harness.media.prepareMicrophone = async () => { throw new DOMException("Device missing", "NotFoundError"); };
    await harness.controller.autoCaptureSpeech();
    expect(state.disabledSessions).toEqual([]);
    expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: task.taskId }, session: { microphoneEnabled: true }, recordingPhase: "idle", micDenied: false });
    expect(state.speechSubmissions).toHaveLength(0);
    harness.controller.teardown();
  });

  it.each([false, true])("spóźnione ręczne przygotowanie nie zmienia nowszego nagrania (błąd: %s)", async (fail) => {
    const harness = await startAtTask(baseState(), speechTask());
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    harness.media.prepareMicrophone = async () => {
      await gate;
      if (fail) throw new DOMException("Permission denied", "NotAllowedError");
    };
    const oldPreparation = harness.controller.prepareMicrophone();
    harness.controller.cancelRecording();
    harness.media.prepareMicrophone = async () => undefined;
    await harness.controller.prepareMicrophone();
    await harness.controller.startRecording();
    release();
    await oldPreparation;
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording", microphoneReady: true, micDenied: false });
    expect(harness.state.disabledSessions).toEqual([]);
    expect(harness.storage.read(MIC_DENIED_KEY)).toBeNull();
    harness.controller.cancelRecording();
  });

  it("spóźniony odczyt uprawnienia nie uruchamia autostartu po ręcznym włączeniu mikrofonu", async () => {
    const harness = await startAtTask(baseState(), speechTask());
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    harness.media.getMicrophonePermission = async () => { await gate; return "granted"; };
    const autoCapture = harness.controller.autoCaptureSpeech();
    await harness.controller.prepareMicrophone();
    release();
    await autoCapture;
    expect(harness.recorder.started).toBe(0);
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", microphoneReady: true });
    harness.controller.teardown();
  });

  it("potwierdzenie „Koniec” unieważnia autostart czekający na odczyt uprawnienia", async () => {
    const harness = await startAtTask(baseState(), speechTask());
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    harness.media.getMicrophonePermission = async () => { await gate; return "granted"; };
    const autoCapture = harness.controller.autoCaptureSpeech();
    harness.controller.holdForEndConfirm();
    release();
    await autoCapture;
    expect(harness.recorder.started).toBe(0);
    expect(harness.media.beeps).toEqual([]);
    harness.controller.releaseEndConfirm();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.recorder.started).toBe(0);
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle" });
    harness.controller.teardown();
  });

  it("autostart czekający na uprawnienie nie rusza po otwarciu i zamknięciu panelu „Koniec”", async () => {
    const harness = await startAtTask(baseState(), speechTask());
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    harness.media.getMicrophonePermission = async () => { await gate; return "granted"; };
    const autoCapture = harness.controller.autoCaptureSpeech();
    harness.controller.holdForEndConfirm();
    harness.controller.releaseEndConfirm();
    release();
    await autoCapture;
    expect(harness.recorder.started).toBe(0);
    expect(harness.media.beeps).toEqual([]);
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle" });
    harness.controller.teardown();
  });

  it("potwierdzenie „Koniec” blokuje autostart do zamknięcia panelu", async () => {
    const harness = await startAtTask(baseState(), speechTask());
    harness.controller.holdForEndConfirm();
    await harness.controller.autoCaptureSpeech();
    expect(harness.recorder.started).toBe(0);
    harness.controller.releaseEndConfirm();
    await harness.controller.autoCaptureSpeech();
    expect(harness.recorder.started).toBe(1);
    harness.controller.teardown();
  });

  it("ręczne zakończenie cichego autostartu nie wysyła próby", async () => {
    const harness = await startAtTask(baseState(), speechTask());
    await harness.controller.autoCaptureSpeech();
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 500);
    try {
      await harness.controller.stopRecording();
      expect(harness.state.speechSubmissions).toHaveLength(0);
      expect(harness.recorder.cancelled).toBe(1);
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle" });
    } finally { clock.mockRestore(); harness.controller.teardown(); }
  });

  it("anulowanie startu przekazuje anulowanie do oczekującego bipa", async () => {
    const harness = await startAtTask(baseState(), speechTask());
    let entered!: () => void;
    let release!: () => void;
    let signal: AbortSignal | undefined;
    const reached = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    harness.media.playBeep = async (_kind, cancellation) => { signal = cancellation; entered(); await gate; };
    const capture = harness.controller.autoCaptureSpeech();
    await reached;
    harness.controller.cancelRecording();
    expect(signal?.aborted).toBe(true);
    release();
    await capture;
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle" });
    expect(harness.state.speechSubmissions).toHaveLength(0);
    harness.controller.teardown();
  });

  it.each(["pattern", "guidance", "skip"])("%s przerywa autostart bez wysyłki audio i wykonuje żądaną akcję", async (action) => {
    const state = baseState();
    state.uiAudioReady = true;
    const task = taskDto("auto-interrupted", { kind: "speech", text: "apple", visualType: "none", imageAssetId: null, audioAssetId: "pattern" });
    const harness = await startAtTask(state, task);
    harness.media.playUrls.length = 0;
    await harness.controller.autoCaptureSpeech();
    if (action === "pattern") await harness.controller.playTaskAudio();
    else if (action === "guidance") await harness.controller.playGuidance("recall");
    else await harness.controller.skip();
    expect(harness.recorder.cancelled).toBeGreaterThan(0);
    expect(state.speechSubmissions).toHaveLength(0);
    if (action === "skip") expect(state.submissions).toContainEqual(expect.objectContaining({ modality: "skip" }));
    else expect(harness.media.playUrls).toHaveLength(1);
    harness.controller.teardown();
  });

  it("auto-próba: bip startu po gotowości mikrofonu i przed rozpoczęciem przechwytywania (D-04)", async () => {
    const log: string[] = [];
    const harness = await startAtTask(baseState(), speechTask(), { sharedLog: log });
    log.length = 0;
    await harness.controller.prepareMicrophone();
    await harness.controller.autoCaptureSpeech();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
    // kolejność: prepareMicrophone → playBeep("start") → marker przechwytywania
    expect(log).toEqual(["prepareMicrophone", "beep:start", "capture"]);
    harness.controller.teardown();
  });

  it("K1: utrata fokusu w trakcie sprawdzania i awaria wysyłki nie zostawiają dziecka na wiecznym czekaniu", async () => {
    vi.useFakeTimers();
    try {
      const harness = await startAtTask(baseState(), speechTask());
      await harness.controller.prepareMicrophone();
      await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(400);
      let failSubmit!: (error: Error) => void;
      vi.spyOn(harness.api, "submitSpeech").mockImplementation(() => new Promise((_, reject) => { failSubmit = reject; }));
      const stopping = harness.controller.stopRecording();
      await vi.advanceTimersByTimeAsync(0);
      harness.controller.interruptRecording();
      failSubmit(new TypeError("fetch failed"));
      await stopping;
      expect(harness.controller.getScreen()).toMatchObject({ busy: false, offline: true });
    } finally {
      vi.useRealTimers();
    }
  });

  describe("długie sprawdzanie", () => {
    const next = () => taskDto("next-task", { kind: "speech", text: "pear", visualType: "none", imageAssetId: null, audioAssetId: null });
    const learning = (harness: Awaited<ReturnType<typeof startAtTask>>) => harness.controller.getScreen() as LearningScreen;

    /** Nagranie wysłane przed chwilą; test decyduje, kiedy i czym odpowie serwer. */
    async function sentRecording(state = baseState()) {
      const task = speechTask();
      const harness = await startAtTask(state, task);
      state.tasks = [next()];
      await harness.controller.prepareMicrophone();
      await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(400);
      let answer!: (attempt: AttemptDto) => void;
      let fail!: (error: unknown) => void;
      const submitSpeech = vi.spyOn(harness.api, "submitSpeech").mockImplementation(() => new Promise((resolve, reject) => { answer = resolve; fail = reject; }));
      const stopping = harness.controller.stopRecording();
      await vi.advanceTimersByTimeAsync(0);
      return { harness, state, task, stopping, submitSpeech, answer: (attempt: AttemptDto) => answer(attempt), fail: (error: unknown) => fail(error) };
    }
    const heard = (taskId: string) => attemptDto({ taskId, modality: "audio", taskState: "answered", feedback: { kind: "great" } });

    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it("po 8 sekundach od wysłania nagrania, wliczając sam POST, można iść dalej", async () => {
      const { harness, task, stopping, answer } = await sentRecording();
      await vi.advanceTimersByTimeAsync(7_999);
      expect(learning(harness)).toMatchObject({ processing: true });
      expect(learning(harness).slowResult).not.toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(learning(harness)).toMatchObject({ processing: true, slowResult: true });

      answer(heard(task.taskId));
      await stopping;
      expect(learning(harness)).toMatchObject({ processing: false, slowResult: false, feedback: { dto: { kind: "great" } } });
    });

    it("wynik przed upływem 8 sekund nie pokazuje komunikatu także później", async () => {
      const { harness, task, stopping, answer } = await sentRecording();
      await vi.advanceTimersByTimeAsync(5_000);
      answer(heard(task.taskId));
      await stopping;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(learning(harness).slowResult).not.toBe(true);
    });

    it("„Dalej” pomija zadanie od razu, a spóźniony wynik nie rusza następnego", async () => {
      const { harness, state, task, stopping, answer } = await sentRecording();
      await vi.advanceTimersByTimeAsync(8_000);
      await harness.controller.skip();
      expect(state.submissions).toMatchObject([{ taskId: task.taskId, modality: "skip" }]);
      // Bez karty „pominięto”: dziecko już zdecydowało, że idzie dalej.
      expect(learning(harness)).toMatchObject({ task: { taskId: "next-task" }, feedback: null, processing: false, slowResult: false, busy: false });

      answer(heard(task.taskId));
      await stopping;
      expect(learning(harness)).toMatchObject({ task: { taskId: "next-task" }, feedback: null, busy: false });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(learning(harness).slowResult).not.toBe(true);
    });

    it.each(["wynik", "awaria sieci"] as const)("spóźnione: %s w trakcie zapisu pominięcia niczego nie pokazuje", async (late) => {
      const { harness, task, stopping, answer, fail } = await sentRecording();
      await vi.advanceTimersByTimeAsync(8_000);
      let finishSkip!: (attempt: AttemptDto) => void;
      vi.spyOn(harness.api, "submitAnswer").mockImplementation(() => new Promise((resolve) => { finishSkip = resolve; }));
      const skipping = harness.controller.skip();
      if (late === "wynik") answer(heard(task.taskId));
      else fail(new TypeError("fetch failed"));
      await stopping;
      expect(learning(harness)).toMatchObject({ task: { taskId: task.taskId }, feedback: null, offline: false, error: null, busy: true });
      finishSkip(attemptDto({ taskId: task.taskId, modality: "skip", taskState: "skipped", feedback: { kind: "not_assessed" } }));
      await skipping;
      expect(learning(harness)).toMatchObject({ task: { taskId: "next-task" }, feedback: null });
    });

    it("wynik zapisany tuż przed „Dalej” (409) prowadzi do następnego zadania, nie do błędu", async () => {
      const { harness, state } = await sentRecording();
      await vi.advanceTimersByTimeAsync(8_000);
      state.submitError = new KidApiError("conflict", false);
      await harness.controller.skip();
      expect(learning(harness)).toMatchObject({ task: { taskId: "next-task" }, error: null, busy: false });
    });

    it("brak sieci przy „Dalej” ponawia to samo pominięcie", async () => {
      const { harness, state, task } = await sentRecording();
      await vi.advanceTimersByTimeAsync(8_000);
      const submitAnswer = vi.spyOn(harness.api, "submitAnswer").mockRejectedValueOnce(new TypeError("fetch failed"));
      await harness.controller.skip();
      expect(learning(harness)).toMatchObject({ offline: true, processing: false });
      await harness.controller.retry();
      expect(submitAnswer).toHaveBeenCalledTimes(2);
      expect(submitAnswer.mock.calls[1]![0]).toEqual(submitAnswer.mock.calls[0]![0]);
      expect(state.submissions).toMatchObject([{ taskId: task.taskId, modality: "skip" }]);
      expect(learning(harness)).toMatchObject({ task: { taskId: "next-task" }, offline: false });
    });

    it("ponowienie wysyłki liczy 8 sekund od nowa", async () => {
      const { harness, stopping, submitSpeech, fail } = await sentRecording();
      await vi.advanceTimersByTimeAsync(9_000);
      fail(new TypeError("fetch failed"));
      await stopping;
      expect(learning(harness)).toMatchObject({ offline: true, slowResult: false });
      void harness.controller.retry();
      await vi.advanceTimersByTimeAsync(7_999);
      expect(submitSpeech).toHaveBeenCalledTimes(2);
      expect(learning(harness).slowResult).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(learning(harness)).toMatchObject({ slowResult: true, offline: false });
    });

    it("po odświeżeniu strony trwające sprawdzanie też pozwala iść dalej, a odpytywanie milknie", async () => {
      const state = baseState();
      const pending = { ...speechTask(), pendingAttemptId: "aaaaaaaa-0000-4000-8000-000000000001" };
      const processing = attemptDto({ attemptId: pending.pendingAttemptId, taskId: pending.taskId, state: "processing", taskState: "issued", feedback: null });
      state.tasks = [pending, next()];
      const harness = makeHarness(state);
      const readAttempt = vi.spyOn(harness.api, "readAttempt").mockResolvedValue(processing);
      await harness.controller.start();
      await harness.controller.selectProfile(PROFILE_A.childId);
      harness.controller.setMicrophone(true);
      void harness.controller.startLearning(DECK.deckId);
      await vi.advanceTimersByTimeAsync(8_000);
      expect(learning(harness)).toMatchObject({ processing: true, slowResult: true });
      await harness.controller.skip();
      expect(learning(harness)).toMatchObject({ task: { taskId: "next-task" } });
      const reads = readAttempt.mock.calls.length;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(readAttempt).toHaveBeenCalledTimes(reads);
    });

    /** Odpowiedź pisemna wysłana przed chwilą, serwer milczy. */
    async function sentAnswer(mode: "training" | "mock_test" = "training") {
      const state = baseState();
      const task = taskDto("open", { kind: "lesson_open_answer", questionPl: "Dlaczego?" } as unknown as TaskDto["prompt"]);
      if (mode === "mock_test") state.startSessionResponse = { mode };
      const harness = await startAtTask(state, task);
      if (mode === "mock_test") await harness.controller.beginMockTest();
      state.tasks = [next()];
      let answer!: (attempt: AttemptDto) => void;
      vi.spyOn(harness.api, "submitAnswer").mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
      const submitting = harness.controller.answerText("bo tak");
      return { harness, state, task, submitting, answer: (attempt: AttemptDto) => answer(attempt) };
    }

    it("odpowiedź pisemna czeka 12 sekund, żeby „Dalej” nie wyprzedziło limitu modelu oceniającego (8 s)", async () => {
      const { harness } = await sentAnswer();
      await vi.advanceTimersByTimeAsync(11_999);
      expect(learning(harness).slowResult).not.toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(learning(harness)).toMatchObject({ slowResult: true });
      await harness.controller.skip();
      expect(learning(harness)).toMatchObject({ task: { taskId: "next-task" } });
    });

    it.each(["training", "mock_test"] as const)("„Koniec” działa od razu po wysłaniu odpowiedzi pisemnej (%s); późny wynik nie rusza ekranu", async (mode) => {
      const { harness, state, task, submitting, answer } = await sentAnswer(mode);
      expect(learning(harness)).toMatchObject({ busy: true, awaiting: "result" });
      let finishEnd!: () => void;
      state.endSessionGate = new Promise((resolve) => { finishEnd = resolve; });
      const ending = harness.controller.endNow();
      const nextTasks = state.nextTaskCalls;
      answer(attemptDto({ taskId: task.taskId, taskState: "answered" }));
      await submitting;
      expect(state.nextTaskCalls).toBe(nextTasks);
      expect(learning(harness)).toMatchObject({ busy: true, awaiting: null, feedback: null });
      finishEnd();
      await ending;
      expect(state.endedSessions).toHaveLength(1);
      expect(harness.controller.getScreen().kind).not.toBe("learning");
    });

    it("„Dalej” na słabej sieci: ekran mówi, że wczytuje, a „Koniec” działa do pokazania następnego zadania", async () => {
      const { harness, state, task } = await sentRecording();
      await vi.advanceTimersByTimeAsync(8_000);
      let finishSkip!: (attempt: AttemptDto) => void;
      let finishNext!: () => void;
      vi.spyOn(harness.api, "submitAnswer").mockImplementation(() => new Promise((resolve) => { finishSkip = resolve; }));
      state.nextTaskGate = new Promise((resolve) => { finishNext = resolve; });
      const skipping = harness.controller.skip();
      expect(learning(harness)).toMatchObject({ busy: true, awaiting: "next", slowResult: false, processing: false });
      finishSkip(attemptDto({ taskId: task.taskId, modality: "skip", taskState: "skipped", feedback: { kind: "not_assessed" } }));
      await vi.advanceTimersByTimeAsync(0);
      expect(learning(harness)).toMatchObject({ busy: true, awaiting: "next" });
      finishNext();
      await skipping;
      expect(learning(harness)).toMatchObject({ task: { taskId: "next-task" }, busy: false, awaiting: null });
    });

    it("„Koniec” w trakcie zapisu „Dalej”: późne pominięcie nie wczytuje następnego zadania", async () => {
      const { harness, state, task } = await sentRecording();
      await vi.advanceTimersByTimeAsync(8_000);
      let finishSkip!: (attempt: AttemptDto) => void;
      let finishEnd!: () => void;
      vi.spyOn(harness.api, "submitAnswer").mockImplementation(() => new Promise((resolve) => { finishSkip = resolve; }));
      state.endSessionGate = new Promise((resolve) => { finishEnd = resolve; });
      const skipping = harness.controller.skip();
      const ending = harness.controller.endNow();
      const nextTasks = state.nextTaskCalls;
      finishSkip(attemptDto({ taskId: task.taskId, modality: "skip", taskState: "skipped", feedback: { kind: "not_assessed" } }));
      await skipping;
      expect(state.nextTaskCalls).toBe(nextTasks);
      finishEnd();
      await ending;
      expect(harness.controller.getScreen().kind).toBe("summary");
    });

    it("„Dalej” bez wysłanej odpowiedzi też mówi, że wczytuje następne zadanie, a nie że sprawdza", async () => {
      const harness = await startAtTask(baseState(), speechTask());
      vi.spyOn(harness.api, "submitAnswer").mockImplementationOnce(() => new Promise(() => undefined));
      void harness.controller.skip();
      expect(learning(harness)).toMatchObject({ busy: true, awaiting: "next" });
    });

    it("„Koniec” działa w trakcie sprawdzania; spóźniony wynik nie zasłania podsumowania", async () => {
      const { harness, state, task, stopping, answer } = await sentRecording();
      let finishEnd!: () => void;
      state.endSessionGate = new Promise((resolve) => { finishEnd = resolve; });
      const ending = harness.controller.endNow();
      answer(heard(task.taskId));
      await stopping;
      expect(learning(harness)).toMatchObject({ feedback: null, busy: true });
      finishEnd();
      await ending;
      expect(state.endedSessions).toHaveLength(1);
      expect(harness.controller.getScreen().kind).toBe("summary");
    });

    it("kartkówka: „Dalej” dopiero, gdy serwer potwierdził odpowiedź; 409 prowadzi do następnego zadania", async () => {
      const state = baseState();
      state.startSessionResponse = { mode: "mock_test" };
      const task = taskDto("open", { kind: "lesson_open_answer", questionPl: "Dlaczego?" } as unknown as TaskDto["prompt"]);
      const harness = await startAtTask(state, task);
      await harness.controller.beginMockTest();
      state.tasks = [next()];
      const processing = attemptDto({ taskId: task.taskId, state: "processing", taskState: "issued", feedback: null });
      let confirm!: (attempt: AttemptDto) => void;
      vi.spyOn(harness.api, "submitAnswer")
        .mockImplementationOnce(() => new Promise((resolve) => { confirm = resolve; }))
        .mockRejectedValueOnce(new KidApiError("conflict", false));
      vi.spyOn(harness.api, "readAttempt").mockResolvedValue(processing);
      void harness.controller.answerText("bo tak");
      await vi.advanceTimersByTimeAsync(15_000);
      expect(learning(harness).slowResult).not.toBe(true);
      confirm(processing);
      await vi.advanceTimersByTimeAsync(12_000);
      expect(learning(harness).slowResult).toBe(true);
      await harness.controller.skip();
      expect(learning(harness)).toMatchObject({ task: { taskId: "next-task" }, error: null, busy: false });
    });

    it("to samo zadanie wydane ponownie po „Dalej” znowu przyjmuje odpowiedź", async () => {
      const { harness, state, task } = await sentRecording();
      await vi.advanceTimersByTimeAsync(8_000);
      state.submitError = new KidApiError("conflict", false);
      state.tasks = [task];
      await harness.controller.skip();
      state.submitError = undefined;
      await harness.controller.answerText("apple");
      expect(learning(harness)).toMatchObject({ busy: false, feedback: { dto: { kind: "great" } } });
    });

    it("„Koniec” działa też, gdy sieć zniknęła w trakcie sprawdzania", async () => {
      const { harness, state } = await sentRecording();
      harness.controller.markOffline();
      await harness.controller.endNow();
      expect(state.endedSessions).toHaveLength(1);
      expect(harness.controller.getScreen().kind).toBe("summary");
    });

    it("wynik przy otwartym pytaniu o koniec nie zaczyna sam czytać zdania", async () => {
      const state = baseState();
      const task = taskDto("open", { kind: "lesson_open_answer", questionPl: "Dlaczego?" } as unknown as TaskDto["prompt"]);
      const harness = await startAtTask(state, { ...task, exerciseType: "lesson_open_answer" });
      let answer!: (attempt: AttemptDto) => void;
      vi.spyOn(harness.api, "submitAnswer").mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
      const submitting = harness.controller.answerText("bo tak");
      harness.controller.holdForEndConfirm();
      const played = harness.media.playUrls.length;
      answer(attemptDto({ taskId: task.taskId, taskState: "answered", feedback: { kind: "great", correctAudioAssetId: "88888888-8888-4888-8888-888888888888" } }));
      await submitting;
      expect(harness.media.playUrls).toHaveLength(played);
    });
  });

  it("spóźniona awaria wysyłki zastąpionej ponowieniem nie przerywa nowego nagrania", async () => {
    vi.useFakeTimers();
    try {
      const task = speechTask();
      const harness = await startAtTask(baseState(), task);
      await harness.controller.prepareMicrophone();
      await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(400);
      let failFirst!: (error: Error) => void;
      vi.spyOn(harness.api, "submitSpeech")
        .mockImplementationOnce(() => new Promise((_, reject) => { failFirst = reject; }))
        .mockResolvedValueOnce(attemptDto({ taskId: task.taskId, modality: "audio", taskState: "issued", feedback: { kind: "almost" } }));
      const stopping = harness.controller.stopRecording();
      await vi.advanceTimersByTimeAsync(0);
      harness.controller.markOffline();
      await harness.controller.retry();
      await harness.controller.continueLearning();
      await harness.controller.startRecording();
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
      failFirst(new TypeError("timeout"));
      await stopping;
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording", offline: false });
      harness.controller.teardown();
    } finally {
      vi.useRealTimers();
    }
  });

  it("spóźniona awaria zastąpionej wysyłki tekstu nie zasłania następnego zadania", async () => {
    const state = baseState();
    const first = { ...speechTask(), taskId: "late-1" };
    const second = { ...speechTask(), taskId: "late-2" };
    const harness = await startAtTask(state, first);
    state.tasks.push(second);
    let failFirst!: (error: Error) => void;
    vi.spyOn(harness.api, "submitAnswer")
      .mockImplementationOnce(() => new Promise((_, reject) => { failFirst = reject; }))
      .mockResolvedValueOnce(attemptDto({ taskId: first.taskId, taskState: "answered" }));
    const sending = harness.controller.answerText("cat");
    harness.controller.markOffline();
    await harness.controller.retry();
    await harness.controller.continueLearning();
    expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "late-2" }, offline: false });
    failFirst(new TypeError("timeout"));
    await sending;
    expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "late-2" }, offline: false, error: null });
  });

  it("odpytywanie starej próby nie blokuje następnego zadania po zerwaniu sieci", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      const first = { ...speechTask(), taskId: "poll-1" };
      const harness = await startAtTask(state, first);
      state.tasks.push({ ...speechTask(), taskId: "poll-2" }, { ...speechTask(), taskId: "poll-2" });
      let finishFirst!: (attempt: AttemptDto) => void;
      const processing = attemptDto({ attemptId: "polled", taskId: first.taskId, state: "processing", taskState: "issued", feedback: null });
      vi.spyOn(harness.api, "submitAnswer")
        .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
        .mockResolvedValueOnce(processing);
      vi.spyOn(harness.api, "readAttempt").mockResolvedValue(processing);
      const sending = harness.controller.answerText("cat");
      harness.controller.markOffline();
      const polling = harness.controller.retry();
      await vi.advanceTimersByTimeAsync(0);
      finishFirst(attemptDto({ attemptId: "polled", taskId: first.taskId, taskState: "answered" }));
      await sending;
      await harness.controller.continueLearning();
      expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "poll-2" }, busy: false });
      await vi.advanceTimersByTimeAsync(5_000);
      await polling;
      harness.controller.markOffline();
      await harness.controller.retry();
      expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "poll-2" }, busy: false, offline: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it("kartkówka: odpytywanie obudzone w trakcie pobierania zadania nie blokuje następnego", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      const first = { ...speechTask(), taskId: "window-1" };
      const second = { ...speechTask(), taskId: "window-2" };
      state.tasks = [first];
      const harness = makeHarness(state);
      await harness.controller.start();
      await harness.controller.selectProfile(state.profiles[0]!.childId);
      const start = harness.api.startSession.bind(harness.api);
      vi.spyOn(harness.api, "startSession").mockImplementation(async (input) =>
        ({ ...(await start(input)), mode: "mock_test", resumed: false, tasksIssued: 0 }) as never);
      await harness.controller.startMockTest(DECK.deckId);
      await harness.controller.beginMockTest();
      let finishFirst!: (attempt: AttemptDto) => void;
      let giveNext!: (task: TaskDto) => void;
      const processing = attemptDto({ attemptId: "polled", taskId: first.taskId, state: "processing", taskState: "issued", feedback: null });
      vi.spyOn(harness.api, "submitAnswer")
        .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
        .mockResolvedValueOnce(processing);
      vi.spyOn(harness.api, "readAttempt").mockResolvedValue(processing);
      vi.spyOn(harness.api, "nextTask")
        .mockImplementationOnce(() => new Promise((resolve) => { giveNext = resolve; }))
        .mockResolvedValue(second);
      const sending = harness.controller.answerText("cat");
      harness.controller.markOffline();
      const polling = harness.controller.retry();
      await vi.advanceTimersByTimeAsync(0);
      finishFirst(attemptDto({ attemptId: "polled", taskId: first.taskId, taskState: "answered", feedback: null }));
      await vi.advanceTimersByTimeAsync(5_000);
      giveNext(second);
      await sending;
      await vi.advanceTimersByTimeAsync(5_000);
      await polling;
      harness.controller.markOffline();
      await harness.controller.retry();
      expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "window-2" }, busy: false, offline: false });
    } finally {
      vi.useRealTimers();
    }
  });

  // Poprawka to druga próba tego samego zadania, więc sam `taskId` nie odróżnia starej odpowiedzi.
  it.each(["odczyt", "wysyłka", "awaria ponowienia"] as const)("spóźniony wynik pierwszej próby (%s) nie nadpisuje wyniku poprawki", async (late) => {
    const state = baseState();
    const task = taskDto("late-correction", { kind: "lesson_open_answer", instructionPl: "Odpowiedz", prompt: "Dlaczego?" } as never);
    const harness = await startAtTask(state, task);
    const firstAttempt = { attemptId: "a1", taskId: task.taskId, modality: "text" as const, taskState: "issued" as const };
    const hint = attemptDto({ ...firstAttempt, feedback: { kind: "lesson_hint", hintPl: "Dodaj powód." } as never });
    const processing = attemptDto({ ...firstAttempt, state: "processing", feedback: null });
    let finishFirst!: (attempt: AttemptDto) => void;
    let finishRetry!: (attempt: AttemptDto) => void;
    let failRetry!: (error: Error) => void;
    let finishRead: (attempt: AttemptDto) => void = () => undefined;
    vi.spyOn(harness.api, "submitAnswer")
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve, reject) => { finishRetry = resolve; failRetry = reject; }))
      .mockResolvedValueOnce(attemptDto({ attemptId: "a2", taskId: task.taskId, modality: "text", taskState: "answered", feedback: { kind: "correct" } as never }));
    vi.spyOn(harness.api, "readAttempt").mockImplementation(() => new Promise((resolve) => { finishRead = resolve; }));
    const sending = harness.controller.answerText("Bo tak");
    harness.controller.markOffline();
    const retrying = harness.controller.retry();
    if (late === "odczyt") { finishRetry(processing); await vi.waitFor(() => expect(harness.api.readAttempt).toHaveBeenCalled()); }
    if (late === "wysyłka") finishRetry(hint); else finishFirst(hint);
    await (late === "wysyłka" ? retrying : sending);
    await harness.controller.continueLearning();
    await harness.controller.answerText("Bo miał za mało wojska");
    expect(harness.controller.getScreen()).toMatchObject({ feedback: { retry: false, attemptId: "a2" } });
    if (late === "odczyt") finishRead(hint);
    else if (late === "wysyłka") finishFirst(hint);
    else failRetry(new TypeError("Failed to fetch"));
    await Promise.all([sending, retrying]);
    expect(harness.controller.getScreen()).toMatchObject({ feedback: { retry: false, attemptId: "a2" }, busy: false, offline: false, error: null });
  });

  // Pierwsza operacja wisi, sieć mruga, ponowienie przechodzi dalej, a pierwsza kończy się dopiero teraz.
  it.each([
    ["nextTask", "sukces"], ["nextTask", "awaria"],
    ["completePresentation", "sukces"], ["completePresentation", "awaria"],
    ["authorizeDisclosure", "sukces"], ["authorizeDisclosure", "awaria"],
  ] as const)("spóźniona pierwsza operacja %s (%s) nie rusza następnego zadania", async (operation, outcome) => {
    const state = baseState();
    const task = operation === "completePresentation"
      ? taskDto("slow-1", { kind: "exposure", source: "kot", target: "cat", example: null, audioAssetId: null, exampleAudioAssetId: null, imageAssetId: null, visualType: "none" })
      : { ...speechTask(), taskId: "slow-1" };
    const harness = await startAtTask(state, task);
    const next = { ...speechTask(), taskId: "slow-2" };
    const nextTask = vi.spyOn(harness.api, "nextTask").mockResolvedValue(next);
    if (operation === "nextTask") {
      nextTask.mockRejectedValueOnce(new TypeError("Failed to fetch")); // pobranie w tle się nie udało
      await harness.controller.answerText("cat");
    }
    let settle!: () => void;
    const value = operation === "nextTask" ? next : operation === "authorizeDisclosure" ? { reveal: { target: "stare słowo" } } : undefined;
    vi.spyOn(harness.api, operation).mockImplementationOnce(() => new Promise((resolve, reject) => {
      settle = () => outcome === "sukces" ? resolve(value as never) : reject(new TypeError("Failed to fetch"));
    }) as never);
    const first = operation === "nextTask" ? harness.controller.continueLearning()
      : operation === "completePresentation" ? harness.controller.completePresentation() : harness.controller.notRemember();
    await vi.waitFor(() => expect(settle).toBeTypeOf("function"));
    harness.controller.markOffline();
    await harness.controller.retry();
    if (operation === "authorizeDisclosure") await harness.controller.confirmReveal();
    if ((harness.controller.getScreen() as { task?: TaskDto }).task?.taskId === "slow-1") await harness.controller.continueLearning();
    expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "slow-2" }, busy: false });
    await harness.controller.answerText("dog");
    const before = harness.controller.getScreen();
    expect(before).toMatchObject({ task: { taskId: "slow-2" }, feedback: { retry: false }, reveal: null, offline: false });
    settle();
    await first;
    expect(harness.controller.getScreen()).toEqual(before);
  });

  it("K2: urwany mikrofon przy słówku kończy nagrywanie komunikatem, bez próby", async () => {
    const harness = await startAtTask(baseState(), speechTask());
    await harness.controller.prepareMicrophone();
    await harness.controller.startRecording();
    harness.media.lastRecorderOptions!.onStreamEnded!();
    expect(harness.controller.getScreen()).toMatchObject({
      recordingPhase: "idle", microphoneReady: false, recordingNotice: messages.kid.recordingUnavailable, technicalRecordingIssue: true,
    });
    expect(harness.state.speechSubmissions).toEqual([]);
    expect(harness.recorder.cancelled).toBe(1);
  });

  it("odrzucenie bipu startu nie blokuje nagrywania (bip opcjonalny, nagrywanie obowiązkowe)", async () => {
    const harness = await startAtTask(baseState(), speechTask());
    await harness.controller.prepareMicrophone();
    harness.media.playBeep = async () => {
      throw new Error("autoplay blocked");
    };
    await harness.controller.autoCaptureSpeech();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
    expect(harness.recorder.started).toBe(1);
    harness.controller.teardown();
  });

  it("ręczne startRecording nie przekazuje hooka i nie gra bipu startu", async () => {
    const log: string[] = [];
    const harness = await startAtTask(baseState(), speechTask(), { sharedLog: log });
    await harness.controller.prepareMicrophone();
    await harness.controller.startRecording();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
    expect(harness.media.lastRecorderOptions?.onMicrophoneReady).toBeUndefined();
    expect(harness.media.beeps).toEqual([]);
    harness.controller.cancelRecording();
  });

  it("auto-stop po mowie i ~1,2 s ciszy: jedno stopRecording, jedna próba audio, bip końca (D-03)", async () => {
    vi.useFakeTimers();
    try {
      const task = speechTask();
      const harness = await startAtTask(baseState(), task);
      await harness.controller.prepareMicrophone();
      await harness.controller.autoCaptureSpeech();
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
      await vi.advanceTimersByTimeAsync(300);
      let releaseSubmit!: () => void;
      const submitGate = new Promise<void>((resolve) => { releaseSubmit = resolve; });
      vi.spyOn(harness.api, "submitSpeech").mockImplementation(async (taskId, clientAttemptId, audio) => {
        await submitGate;
        return makeApi(harness.state).submitSpeech(taskId, clientAttemptId, audio);
      });
      // mowa 2 próbki (bez martwej strefy — PR #109 P1 #1), cisza 12
      for (let index = 0; index < 3; index += 1) harness.recorder.pushLevel(1);
      for (let index = 0; index < 2; index += 1) harness.recorder.pushLevel(0.2);
      for (let index = 0; index < 12; index += 1) harness.recorder.pushLevel(0);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.recorder.stopped).toBe(1);
      expect(harness.recorder.cancelled).toBe(0);
      // bip końca po zebraniu bajtów, przed wysyłką (nie blokuje submitSpeech)
      expect(harness.media.beeps).toEqual(["start", "end"]);
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", processing: true, busy: true });
      releaseSubmit();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.state.speechSubmissions).toHaveLength(1);
      expect(harness.state.speechSubmissions[0]).toMatchObject({ taskId: task.taskId });
      expect(harness.controller.getScreen()).toMatchObject({ feedback: { modality: "audio" } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("cisza bez mowy: limit 15 s anuluje nagrywanie z komunikatem i bez próby (SPEC §15)", async () => {
    const harness = await startAtTask(baseState(), speechTask());
    await harness.controller.prepareMicrophone();
    await harness.controller.autoCaptureSpeech();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
    harness.recorder.hitLimit();
    expect(harness.recorder.cancelled).toBe(1);
    expect(harness.recorder.stopped).toBe(0);
    expect(harness.state.speechSubmissions).toHaveLength(0);
    expect(harness.controller.getScreen()).toMatchObject({
      recordingPhase: "idle",
      recordingNotice: "Nie słychać słowa. Przytrzymaj i powiedz jeszcze raz.",
    });
  });

  it("limit po usłyszanej mowie prowadzi do stopRecording — realna mowa nie zostaje porzucona", async () => {
    vi.useFakeTimers();
    try {
      const harness = await startAtTask(baseState(), speechTask());
      await harness.controller.prepareMicrophone();
      await harness.controller.autoCaptureSpeech();
      await vi.advanceTimersByTimeAsync(400);
      // 5 próbek mowy → speechDetected (sustain 2); bez ciszy limit domyka nagranie
      for (let index = 0; index < 5; index += 1) harness.recorder.pushLevel(0.3);
      harness.recorder.hitLimit();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.recorder.stopped).toBe(1);
      expect(harness.recorder.cancelled).toBe(0);
      expect(harness.state.speechSubmissions).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("odmowa mikrofonu w trybie auto: ścieżka micDenied, zero próby, brak pętli ponowień", async () => {
    const harness = await startAtTask(baseState(), speechTask());
    harness.media.prepareMicrophone = async () => {
      throw new DOMException("Permission dismissed", "NotAllowedError");
    };
    await harness.controller.autoCaptureSpeech();
    expect(harness.controller.getScreen()).toMatchObject({ micDenied: true, recordingPhase: "idle", recording: false });
    expect(harness.recorder.started).toBe(0);
    expect(harness.state.speechSubmissions).toHaveLength(0);
    expect(harness.storage.read(MIC_DENIED_KEY)).toBe("1");
    // ponowne wywołanie nie odpala kolejnej próby — tylko przycisk
    await harness.controller.autoCaptureSpeech();
    expect(harness.recorder.started).toBe(0);
  });

  it("teardown w trakcie auto-nagrywania anuluje bez próby; drugie autoCaptureSpeech to no-op (RF5)", async () => {
    const harness = await startAtTask(baseState(), speechTask());
    await harness.controller.prepareMicrophone();
    await harness.controller.autoCaptureSpeech();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
    await harness.controller.autoCaptureSpeech();
    expect(harness.recorder.started).toBe(1);
    harness.controller.teardown();
    expect(harness.recorder.cancelled).toBe(1);
    expect(harness.state.speechSubmissions).toHaveLength(0);
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle" });
  });

  it("autoCaptureSpeech nic nie robi dla zadania pisemnego i w kartkówce (D-02)", async () => {
    const written = await startAtTask(baseState(), taskDto("written", { kind: "recall", prompt: "czwartek" }));
    await written.controller.autoCaptureSpeech();
    expect(written.recorder.started).toBe(0);
    expect(written.media.beeps).toEqual([]);

    const state = baseState();
    state.tasks = [speechTask()];
    const mockHarness = makeHarness(state);
    await mockHarness.controller.start();
    await mockHarness.controller.selectProfile(PROFILE_A.childId);
    await mockHarness.controller.startMockTest(DECK.deckId);
    await mockHarness.controller.beginMockTest();
    expect(mockHarness.controller.getScreen()).toMatchObject({ kind: "learning" });
    await mockHarness.controller.autoCaptureSpeech();
    expect(mockHarness.recorder.started).toBe(0);
    expect(mockHarness.media.beeps).toEqual([]);
  });

  it("po powrocie do ćwiczenia z retry (Nagraj jeszcze raz) autoCaptureSpeech nie startuje samo (SPEC §16)", async () => {
    vi.useFakeTimers();
    try {
      const task = speechTask();
      const state = baseState();
      state.attempts = [attemptDto({ taskId: task.taskId, modality: "audio", feedback: { kind: "almost" }, taskState: "issued" })];
      const harness = await startAtTask(state, task);
      await harness.controller.prepareMicrophone();
      await harness.controller.autoCaptureSpeech();
      await vi.advanceTimersByTimeAsync(300);
      for (let index = 0; index < 3; index += 1) harness.recorder.pushLevel(1);
      for (let index = 0; index < 2; index += 1) harness.recorder.pushLevel(0.2);
      for (let index = 0; index < 12; index += 1) harness.recorder.pushLevel(0);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.state.speechSubmissions).toHaveLength(1);
      expect(harness.controller.getScreen()).toMatchObject({ feedback: { retry: true } });
      // retry tego samego zadania: feedback znika, ale mikrofon nie startuje sam
      await harness.controller.continueLearning();
      expect(harness.controller.getScreen()).toMatchObject({ feedback: null, task: { taskId: task.taskId } });
      await harness.controller.autoCaptureSpeech();
      expect(harness.recorder.started).toBe(1);
      expect(harness.state.speechSubmissions).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ręczne nagrywanie po cichu auto-anulowania działa i nie gra bipów", async () => {
    vi.useFakeTimers();
    try {
      const harness = await startAtTask(baseState(), speechTask());
      await harness.controller.prepareMicrophone();
      await harness.controller.autoCaptureSpeech();
      harness.recorder.hitLimit();
      expect(harness.controller.getScreen()).toMatchObject({ recordingNotice: "Nie słychać słowa. Przytrzymaj i powiedz jeszcze raz.", technicalRecordingIssue: true });
      // przycisk pozostaje fallbackiem: ręczna próba po auto-anulowaniu
      await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(301);
      await harness.controller.stopRecording();
      expect(harness.state.speechSubmissions).toHaveLength(1);
      expect(harness.media.beeps).toEqual(["start"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("po udanej auto-próbie ręczne „Nagraj jeszcze raz” nie gra bipu startu (reset stanu auto, D-04)", async () => {
    vi.useFakeTimers();
    try {
      const task = speechTask();
      const state = baseState();
      state.attempts = [attemptDto({ taskId: task.taskId, modality: "audio", feedback: { kind: "almost" }, taskState: "issued" })];
      const harness = await startAtTask(state, task);
      await harness.controller.prepareMicrophone();
      await harness.controller.autoCaptureSpeech();
      await vi.advanceTimersByTimeAsync(300);
      // pełny cykl auto: mowa + cisza → auto-stop → jedyna próba audio
      for (let index = 0; index < 3; index += 1) harness.recorder.pushLevel(1);
      for (let index = 0; index < 2; index += 1) harness.recorder.pushLevel(0.2);
      for (let index = 0; index < 12; index += 1) harness.recorder.pushLevel(0);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.state.speechSubmissions).toHaveLength(1);
      expect(harness.controller.getScreen()).toMatchObject({ feedback: { retry: true } });
      await harness.controller.continueLearning();
      expect(harness.controller.getScreen()).toMatchObject({ feedback: null, task: { taskId: task.taskId } });

      // ręczna próba na tym samym kontrolerze: bez hooka onMicrophoneReady
      // i bez kolejnego bipu startu — stan auto-próby skonsumował stopRecording
      await harness.controller.startRecording();
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
      expect(harness.recorder.started).toBe(2);
      expect(harness.media.lastRecorderOptions?.onMicrophoneReady).toBeUndefined();
      expect(harness.media.beeps).toEqual(["start", "end"]);
      harness.controller.cancelRecording();
      expect(harness.state.speechSubmissions).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("WR-02: uprawnienie „prompt” pomija auto-start — bez sondy i bez getUserMedia; micDenied nie zostaje zapamiętane", async () => {
    const log: string[] = [];
    const harness = await startAtTask(baseState(), speechTask(), { sharedLog: log, microphonePermission: "prompt" });
    harness.media.permissionQueries = 0;
    log.length = 0;
    await harness.controller.autoCaptureSpeech();
    expect(harness.media.permissionQueries).toBe(1);
    // cichy skip: żadnej sondy prepareMicrophone ani startu rejestratora
    expect(log).toEqual(["permission:prompt"]);
    expect(harness.recorder.started).toBe(0);
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", micDenied: false, feedback: null });
    expect(harness.state.speechSubmissions).toHaveLength(0);
    // świadome naciśnięcie przycisku pozostaje pełną ścieżką: przygotowanie…
    await harness.controller.startRecording();
    expect(harness.controller.getScreen()).toMatchObject({ microphoneReady: true, recordingPhase: "idle" });
    // …a kolejne wciśnięcie rozpoczyna nagrywanie ręczne
    await harness.controller.startRecording();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
    expect(harness.recorder.started).toBe(1);
    harness.controller.cancelRecording();
  });

  describe("pierwsze dotknięcie przycisku nagrywania", () => {
    it.each([["czyta", { ...PROFILE_A, recordingMode: "hold" as const }], ["czyta, tryb dotknięcia", { ...PROFILE_A, recordingMode: "toggle" as const }], ["nie czyta", { ...PROFILE_A, canRead: false }]] as const)("zgoda już jest: od razu nagrywa, a przed dotknięciem mikrofon jest zamknięty (%s)", async (_name, profile) => {
      const log: string[] = [];
      const state = baseState();
      state.profiles = [profile];
      const harness = await startAtTask(state, speechTask(), { sharedLog: log });
      const phases = new Set<string>();
      harness.controller.subscribe(() => phases.add((harness.controller.getScreen() as LearningScreen).recordingPhase));
      expect(harness.controller.getScreen()).toMatchObject({ microphoneGranted: true, microphoneReady: false, recordingPhase: "idle" });
      expect(log.filter((entry) => !entry.startsWith("permission"))).toEqual([]);
      await harness.controller.startRecording();
      expect([...phases]).toEqual(["starting", "recording"]);
      expect(log).not.toContain("prepareMicrophone");
      harness.controller.teardown();
    });

    it.each(["prompt", "unknown", "denied"] as const)("zgoda „%s”: dotknięcie najpierw włącza mikrofon", async (microphonePermission) => {
      const harness = await startAtTask(baseState(), speechTask(), { microphonePermission });
      await harness.controller.startRecording();
      expect(harness.recorder.started).toBe(0);
      expect(harness.controller.getScreen()).toMatchObject({ microphoneReady: true, recordingPhase: "idle" });
      harness.controller.teardown();
    });

    it("błąd Permissions API: dotknięcie najpierw włącza mikrofon", async () => {
      const state = baseState();
      state.tasks = [speechTask()];
      const harness = makeHarness(state);
      harness.media.getMicrophonePermission = async () => { throw new Error("no api"); };
      await harness.controller.start();
      await harness.controller.selectProfile(state.profiles[0]!.childId);
      await harness.controller.setMicrophone(true);
      await harness.controller.startLearning(DECK.deckId);
      await harness.controller.startRecording();
      expect(harness.recorder.started).toBe(0);
      expect(harness.controller.getScreen()).toMatchObject({ microphoneReady: true });
      harness.controller.teardown();
    });

    it("po awarii mikrofonu następne dotknięcie też od razu nagrywa", async () => {
      const harness = await startAtTask(baseState(), speechTask());
      await harness.controller.startRecording();
      harness.recorder.fail();
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", microphoneReady: false });
      await harness.controller.startRecording();
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
      harness.controller.teardown();
    });

    it("sesja bez mikrofonu nie pyta o uprawnienie", async () => {
      const harness = await startAtTask(baseState(), speechTask(), { microphone: false });
      expect(harness.media.permissionQueries).toBe(0);
      harness.controller.teardown();
    });
  });

  it("WR-02: uprawnienie „denied” również pomija auto-start bez zapamiętania odmowy", async () => {
    const harness = await startAtTask(baseState(), speechTask(), { microphonePermission: "denied" });
    await harness.controller.autoCaptureSpeech();
    expect(harness.recorder.started).toBe(0);
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", micDenied: false });
  });

  it("WR-02: nieznany stan uprawnień („unknown”) pomija auto-start — bezpieczne domyślnie", async () => {
    const harness = await startAtTask(baseState(), speechTask(), { microphonePermission: "unknown" });
    await harness.controller.autoCaptureSpeech();
    expect(harness.recorder.started).toBe(0);
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle" });
  });

  it("WR-02: uprawnienie „granted” — auto-start przebiega jak dotychczas", async () => {
    const log: string[] = [];
    const harness = await startAtTask(baseState(), speechTask(), { sharedLog: log, microphonePermission: "granted" });
    log.length = 0;
    await harness.controller.autoCaptureSpeech();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
    expect(log).toEqual(["permission:granted", "prepareMicrophone", "beep:start", "capture"]);
    harness.controller.teardown();
  });

  it.each(["permission", "preparation"])("anulowanie podczas %s blokuje oczekujący auto-start", async (stage) => {
    const harness = await startAtTask(baseState(), speechTask());
    let release!: () => void;
    let entered!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const reached = new Promise<void>((resolve) => { entered = resolve; });
    if (stage === "permission") {
      harness.media.getMicrophonePermission = async () => { entered(); await pending; return "granted"; };
    } else {
      harness.media.prepareMicrophone = async () => { entered(); await pending; };
    }
    const capture = harness.controller.autoCaptureSpeech();
    await reached;
    harness.controller.cancelRecording();
    release();
    await capture;
    expect(harness.recorder.started).toBe(0);
    expect(harness.media.beeps).toEqual([]);
    expect(harness.state.speechSubmissions).toHaveLength(0);
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", microphoneReady: false });
    harness.controller.teardown();
  });

  it("WR-02: mikrofon już gotowy w sesji — auto-start bez pytania o uprawnienie", async () => {
    const log: string[] = [];
    const harness = await startAtTask(baseState(), speechTask(), { sharedLog: log });
    await harness.controller.prepareMicrophone();
    harness.media.permissionQueries = 0;
    log.length = 0;
    await harness.controller.autoCaptureSpeech();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
    expect(harness.media.permissionQueries).toBe(0);
    expect(log).toEqual(["beep:start", "capture"]);
    harness.controller.teardown();
  });

  it("PR #109 P1 #2: niedostępny monitor poziomów przerywa auto-próbę bez bipu, próby i odmowy — przycisk działa", async () => {
    const log: string[] = [];
    const harness = await startAtTask(baseState(), speechTask(), {
      sharedLog: log,
      failStartWith: new LevelMonitorUnavailableError(),
    });
    log.length = 0;
    await harness.controller.autoCaptureSpeech();
    // czysta przerwa: żadnego bipu startu, żadnego przechwytywania, zero prób
    expect(log).toEqual(["permission:granted", "prepareMicrophone"]);
    expect(harness.recorder.started).toBe(0);
    expect(harness.media.beeps).toEqual([]);
    expect(harness.state.speechSubmissions).toHaveLength(0);
    // dziecko widzi komunikat i niezmienioną ścieżkę ręczną (bez micDenied)
    expect(harness.controller.getScreen()).toMatchObject({
      recordingPhase: "idle",
      micDenied: false,
      recordingNotice: messages.kid.autoCaptureListenUnavailable,
    });
    // świadomy przycisk: przygotowanie i nagrywanie działają bez analizatora
    await harness.controller.startRecording();
    await harness.controller.startRecording();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
    expect(harness.recorder.started).toBe(1);
    expect(harness.media.lastRecorderOptions?.onMicrophoneReady).toBeUndefined();
    expect(harness.media.beeps).toEqual([]);
    harness.controller.cancelRecording();
  });

  it("PR #109 runda 4: monitor niedostępny w obrazkowej sesji nieczytającego nie wyłącza mikrofonu sesji", async () => {
    // główny przypadek picture_speech: nieczytający + zestaw obrazkowy; awaria
    // monitora (autoplay/interrupted) musi zostać przy auto-próbie — wspólne
    // disableForPicture wyłączyłoby mikrofon CAŁEJ sesji i dziecko straciło
    // przycisk mimo komunikatu „Nagraj przyciskiem.”
    const state = baseState();
    state.profiles = [{ ...PROFILE_A, canRead: false }];
    state.decks = [{ ...DECK, vocabularyFormat: "picture" }];
    const spoken = taskDto("r4-picture-speech", {
      kind: "picture_speech",
      audioAssetId: "asset-pattern",
      visual: { kind: "color", color: "#ff0000" },
    });
    const harness = await startAtTask(state, spoken, {
      failStartWith: new LevelMonitorUnavailableError(),
    });
    await harness.controller.autoCaptureSpeech();
    // czysta przerwa auto: bez próby, bez odmowy i BEZ wyłączenia mikrofonu sesji
    expect(harness.recorder.started).toBe(0);
    expect(harness.state.speechSubmissions).toHaveLength(0);
    expect(harness.state.disabledSessions).toEqual([]);
    expect(harness.controller.getScreen()).toMatchObject({
      kind: "learning",
      recordingPhase: "idle",
      micDenied: false,
      recordingNotice: messages.kid.autoCaptureListenUnavailable,
    });
    // przycisk pozostaje: mikrofon sesji wciąż włączony, ręczna próba działa
    expect(harness.controller.getScreen()).toMatchObject({
      session: { microphoneEnabled: true, canRead: false, vocabularyFormat: "picture" },
    });
    await harness.controller.startRecording();
    await harness.controller.startRecording();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
    harness.controller.cancelRecording();
  });

  it("PR #109 P2 #3: awaria urządzenia w auto-próbie zeruje stan auto — ręczne „Nagraj jeszcze raz” bez bipu startu", async () => {
    const harness = await startAtTask(baseState(), speechTask());
    await harness.controller.autoCaptureSpeech();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
    expect(harness.media.beeps).toEqual(["start"]);
    // awaria urządzenia w trakcie auto-nagrania (onError, nie próba dziecka)
    harness.recorder.fail();
    expect(harness.controller.getScreen()).toMatchObject({
      recordingPhase: "idle",
      recordingNotice: messages.kid.recordingUnavailable,
    });
    // ręczna próba na tym samym kontrolerze: bez hooka i bez kolejnego bipu
    await harness.controller.startRecording();
    await harness.controller.startRecording();
    expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
    expect(harness.media.lastRecorderOptions?.onMicrophoneReady).toBeUndefined();
    expect(harness.media.beeps).toEqual(["start"]);
    harness.controller.cancelRecording();
  });

  it("runda 3: późny start auto zadania A nie kasuje VAD zadania B — mowa daje dokładnie jedną próbę", async () => {
    vi.useFakeTimers();
    try {
      const taskA = speechTask();
      const taskB = taskDto("auto-speech-b", { kind: "speech", text: "bee", visualType: "none", imageAssetId: null, audioAssetId: null });
      let releaseA!: () => void;
      let releaseB!: () => void;
      const gateA = new Promise<void>((resolve) => { releaseA = resolve; });
      const gateB = new Promise<void>((resolve) => { releaseB = resolve; });
      const recorderOpts: { startGate?: Promise<void> } = { startGate: gateA };
      const state = baseState();
      const harness = await startAtTask(state, taskA, recorderOpts);
      const phaseOf = (): string => {
        const screen = harness.controller.getScreen();
        return screen.kind === "learning" ? screen.recordingPhase : "inny-ekran";
      };
      const taskIdOf = (): string | null => {
        const screen = harness.controller.getScreen();
        return screen.kind === "learning" ? (screen.task?.taskId ?? null) : null;
      };
      // A: auto-start wisi na bramce getUserMedia (faza starting)
      const autoA = harness.controller.autoCaptureSpeech();
      for (let index = 0; index < 10 && phaseOf() !== "starting"; index += 1) {
        await vi.advanceTimersByTimeAsync(0);
      }
      expect(phaseOf()).toBe("starting");
      // użytkownik przerywa A i przechodzi do następnego zadania
      harness.controller.cancelRecording();
      expect(phaseOf()).toBe("idle");
      recorderOpts.startGate = gateB;
      state.tasks.push(taskB);
      await harness.controller.skip();
      expect(taskIdOf()).toBe(taskB.taskId);
      // B: własna auto-próba wisi w starting (start B na drugiej bramce)
      const autoB = harness.controller.autoCaptureSpeech();
      for (let index = 0; index < 10 && phaseOf() !== "starting"; index += 1) {
        await vi.advanceTimersByTimeAsync(0);
      }
      expect(phaseOf()).toBe("starting");
      // późne rozwiązanie bramki A: ogon A nie może wyzerować stanu auto B
      releaseA();
      await autoA;
      releaseB();
      await autoB;
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording", task: { taskId: taskB.taskId } });
      // pełna wypowiedź B: mowa + ~1,2 s ciszy → auto-stop z JEDNĄ próbą audio
      await vi.advanceTimersByTimeAsync(300);
      harness.recorder.pushLevel(0.3);
      harness.recorder.pushLevel(0.3);
      for (let index = 0; index < 12; index += 1) harness.recorder.pushLevel(0);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.recorder.stopped).toBe(1);
      expect(harness.state.speechSubmissions).toHaveLength(1);
      expect(harness.state.speechSubmissions[0]).toMatchObject({ taskId: taskB.taskId });
    } finally {
      vi.useRealTimers();
    }
  });

  it("runda 3: późny start auto zadania A nie kasuje VAD zadania B — cisza nie tworzy próby (SPEC §15)", async () => {
    vi.useFakeTimers();
    try {
      const taskA = speechTask();
      const taskB = taskDto("auto-speech-b", { kind: "speech", text: "bee", visualType: "none", imageAssetId: null, audioAssetId: null });
      let releaseA!: () => void;
      let releaseB!: () => void;
      const gateA = new Promise<void>((resolve) => { releaseA = resolve; });
      const gateB = new Promise<void>((resolve) => { releaseB = resolve; });
      const recorderOpts: { startGate?: Promise<void> } = { startGate: gateA };
      const state = baseState();
      const harness = await startAtTask(state, taskA, recorderOpts);
      const phaseOf = (): string => {
        const screen = harness.controller.getScreen();
        return screen.kind === "learning" ? screen.recordingPhase : "inny-ekran";
      };
      const taskIdOf = (): string | null => {
        const screen = harness.controller.getScreen();
        return screen.kind === "learning" ? (screen.task?.taskId ?? null) : null;
      };
      const autoA = harness.controller.autoCaptureSpeech();
      for (let index = 0; index < 10 && phaseOf() !== "starting"; index += 1) {
        await vi.advanceTimersByTimeAsync(0);
      }
      expect(phaseOf()).toBe("starting");
      harness.controller.cancelRecording();
      recorderOpts.startGate = gateB;
      state.tasks.push(taskB);
      await harness.controller.skip();
      const autoB = harness.controller.autoCaptureSpeech();
      for (let index = 0; index < 10 && phaseOf() !== "starting"; index += 1) {
        await vi.advanceTimersByTimeAsync(0);
      }
      expect(phaseOf()).toBe("starting");
      releaseA();
      await autoA;
      releaseB();
      await autoB;
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "recording" });
      // cisza przez cały limit: bez VAD ogon wysłałby milczenie jako próbę
      await vi.advanceTimersByTimeAsync(300);
      harness.recorder.hitLimit();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.state.speechSubmissions).toHaveLength(0);
      expect(harness.controller.getScreen()).toMatchObject({
        recordingPhase: "idle",
        recordingNotice: "Nie słychać słowa. Przytrzymaj i powiedz jeszcze raz.",
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

function baseState(): ApiState {
  return {
    profiles: [PROFILE_A, PROFILE_B],
    decks: [DECK],
    tasks: [],
    attempts: [],
    disclosures: [],
    presentations: [],
    endedSessions: [],
    disabledSessions: [],
    startedSessions: [],
    submissions: [],
    speechSubmissions: [],
    observations: [],
    feedbackAudioCalls: [],
    endReports: [],
    activityResults: [],
    activityResultCalls: [],
    networkDown: false,
  };
}

describe("LearningSessionController — dyktowanie odpowiedzi lekcji (Etap 3 szkoły)", () => {
  const openAnswer = (taskId = "dict-1", speechInput: { maxSeconds: number } | null = { maxSeconds: 45 }) => taskDto(taskId, {
    kind: "lesson_open_answer", instructionPl: "Odpowiedz.", prompt: "Co to jest poziomica?", promptLocale: "pl-PL",
    ...(speechInput ? { speechInput } : {}),
  });

  async function dictationHarness(results: Array<import("@learning/contracts").DictationDto | Error>, task = openAnswer()) {
    const state = baseState();
    state.tasks = [task];
    const calls: { taskId: string; bytes: Uint8Array }[] = [];
    const answers: unknown[] = [];
    const base = makeApi(state);
    const api: KidApi = {
      ...base,
      async dictate(taskId, audio) {
        calls.push({ taskId, bytes: audio.bytes });
        const next = results.shift() ?? { status: "unavailable" };
        if (next instanceof Error) throw next;
        return next;
      },
      async submitAnswer(input) {
        answers.push(input);
        return base.submitAnswer(input);
      },
    };
    const harness = makeHarness(state, { api });
    await harness.controller.start();
    await harness.controller.selectProfile(state.profiles[0]!.childId);
    harness.controller.setMicrophone(true);
    await harness.controller.startLearning(DECK.deckId);
    await harness.controller.prepareMicrophone();
    return { ...harness, calls, answers };
  }

  async function record(harness: Awaited<ReturnType<typeof dictationHarness>>): Promise<void> {
    await harness.controller.startRecording();
    await vi.advanceTimersByTimeAsync(400);
    await harness.controller.stopRecording();
  }

  it("rozpoznany tekst trafia do stanu ekranu bez próby; bajty są zerowane, limit nagrania to 45 s", async () => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([{ status: "heard", text: "Poziomica to linia na mapie." }]);
      await record(harness);
      expect(harness.media.lastRecorderOptions?.maxDurationMs).toBe(45_000);
      expect(harness.calls).toHaveLength(1);
      expect([...harness.calls[0]!.bytes]).toEqual([0, 0, 0]);
      expect(harness.state.speechSubmissions).toEqual([]);
      expect(harness.state.submissions).toEqual([]);
      expect(harness.controller.getScreen()).toMatchObject({
        recordingPhase: "idle",
        busy: false,
        feedback: null,
        recordingNotice: messages.kid.dictationHeard,
        dictation: { taskId: "dict-1", status: "heard", text: "Poziomica to linia na mapie.", failures: 0 },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("niepewne i nieudane dyktowania liczą się z rzędu i po dwóch wskazują pisanie", async () => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([{ status: "uncertain" }, { status: "no_speech" }, { status: "too_long" }]);
      await record(harness);
      expect(harness.controller.getScreen()).toMatchObject({ recordingNotice: messages.kid.dictationNotHeard, dictation: { status: "uncertain", failures: 1 } });
      expect((harness.controller.getScreen() as { dictation?: { text?: string } }).dictation?.text).toBeUndefined();
      await record(harness);
      expect(harness.controller.getScreen()).toMatchObject({
        recordingNotice: `${messages.kid.dictationNotHeard} ${messages.kid.dictationTypeInstead}`,
        dictation: { status: "no_speech", failures: 2 },
      });
      await record(harness);
      expect(harness.controller.getScreen()).toMatchObject({ dictation: { status: "too_long", failures: 3 } });
      expect(harness.state.submissions).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("utrata sieci kończy się komunikatem, bez lokalnego sukcesu i bez zapamiętanego nagrania", async () => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([new TypeError("fetch failed")]);
      await record(harness);
      expect([...harness.calls[0]!.bytes]).toEqual([0, 0, 0]);
      expect(harness.controller.getScreen()).toMatchObject({
        recordingPhase: "idle",
        feedback: null,
        recordingNotice: messages.kid.dictationUnavailable,
        dictation: { status: "unavailable" },
      });
      expect(harness.state.submissions).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("przerwane dyktowanie zostawia komunikat, zwalnia rejestrator i nie liczy się jako nieudane (AC-29)", async () => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([{ status: "no_speech" }]);
      await record(harness);
      const before = (harness.controller.getScreen() as { dictation?: unknown }).dictation;
      expect(before).toMatchObject({ failures: 1 });
      await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(400);
      const cancelled = harness.recorder.cancelled;
      harness.controller.interruptRecording();
      expect(harness.recorder.cancelled).toBe(cancelled + 1);
      expect(harness.controller.getScreen()).toMatchObject({
        recordingPhase: "idle", recordingNotice: messages.kid.dictationInterrupted, technicalRecordingIssue: false, dictation: before,
      });
      expect(harness.calls).toHaveLength(1);
      // drugie zdarzenie z pary (ukrycie karty + blur) nie kasuje komunikatu
      harness.controller.interruptRecording();
      expect(harness.controller.getScreen()).toMatchObject({ recordingNotice: messages.kid.dictationInterrupted });
    } finally {
      vi.useRealTimers();
    }
  });

  it("komunikat o przerwanym dyktowaniu przeżywa powrót z tła i powrót sieci (AC-29)", async () => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([]);
      harness.state.tasks.push(openAnswer(), openAnswer());
      await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(400);
      harness.controller.interruptRecording();
      await harness.controller.refreshStep();
      expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "dict-1" }, recordingNotice: messages.kid.dictationInterrupted });
      harness.controller.markOffline();
      await harness.controller.retry();
      expect(harness.controller.getScreen()).toMatchObject({ offline: false, task: { taskId: "dict-1" }, recordingNotice: messages.kid.dictationInterrupted });
    } finally {
      vi.useRealTimers();
    }
  });

  it("K2: urwany mikrofon w dyktowaniu oddaje do zapisu to, co dziecko zdążyło powiedzieć", async () => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([{ status: "heard", text: "Poziomica to linia." }]);
      await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(400);
      harness.media.lastRecorderOptions!.onStreamEnded!();
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", dictation: { status: "heard", text: "Poziomica to linia." } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("O6: utrata fokusu i powrót z tła podczas rozpoznawania nie wyrzucają skończonej wypowiedzi", async () => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([]);
      let respond!: (result: { status: "heard"; text: string }) => void;
      vi.spyOn(harness.api, "dictate").mockImplementation(() => new Promise((resolve) => { respond = resolve; }));
      await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(400);
      const stopping = harness.controller.stopRecording();
      await vi.advanceTimersByTimeAsync(0);
      harness.controller.interruptRecording();
      await harness.controller.refreshStep();
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "stopping", recordingNotice: messages.kid.dictationRecognizing });
      respond({ status: "heard", text: "Poziomica." });
      await stopping;
      expect(harness.controller.getScreen()).toMatchObject({
        recordingPhase: "idle", busy: false, recordingNotice: messages.kid.dictationHeard, dictation: { status: "heard", text: "Poziomica." },
      });
      harness.state.tasks.push(openAnswer());
      await harness.controller.refreshStep();
      expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "dict-1" }, busy: false, recordingNotice: messages.kid.dictationHeard });
    } finally {
      vi.useRealTimers();
    }
  });

  it("nieudane rozpoznanie, które przyszło w tle, dziecko widzi po powrocie", async () => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([{ status: "uncertain" }]);
      await record(harness);
      const notice = (harness.controller.getScreen() as { recordingNotice: string | null }).recordingNotice;
      expect(notice).toBeTruthy();
      harness.state.tasks.push(openAnswer());
      await harness.controller.refreshStep();
      expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "dict-1" }, recordingNotice: notice });
    } finally {
      vi.useRealTimers();
    }
  });

  it("„Dalej” zamiast poprawki przechodzi do następnego zadania, a „Popraw” gasi stary komunikat mikrofonu", async () => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([{ status: "heard", text: "Poziomica." }]);
      await record(harness);
      harness.state.attempts = [
        attemptDto({ taskId: "dict-1", taskState: "issued", feedback: { kind: "lesson_hint", hintPl: "Dodaj brakującą część." } }),
        attemptDto({ taskId: "dict-1", modality: "skip", taskState: "answered", feedback: null }),
      ];
      await harness.controller.answerText("Poziomica.", "speech");
      expect(harness.controller.getScreen()).toMatchObject({ feedback: { retry: true } });
      await harness.controller.continueLearning();
      expect(harness.controller.getScreen()).toMatchObject({ feedback: null, recordingNotice: null });

      const declining = await dictationHarness([]);
      declining.state.attempts = [
        attemptDto({ taskId: "dict-1", taskState: "issued", feedback: { kind: "lesson_hint", hintPl: "Dodaj brakującą część." } }),
        // poprawka, której nie udało się ocenić, też nie dokłada fałszywego panelu
        attemptDto({ taskId: "dict-1", taskState: "issued", feedback: { kind: "not_assessed" } }),
        attemptDto({ taskId: "dict-1", modality: "skip", taskState: "answered", feedback: null }),
      ];
      declining.state.tasks.push({ ...openAnswer(), taskId: "dict-2" });
      await declining.controller.answerText("Poziomica.");
      await declining.controller.continueLearning();
      await declining.controller.answerText("Poziomica łączy punkty.");
      expect(declining.controller.getScreen()).toMatchObject({ feedback: { dto: { kind: "not_assessed" } } });
      await declining.controller.skip();
      expect(declining.controller.getScreen()).toMatchObject({ task: { taskId: "dict-2" }, feedback: null, busy: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it("po odświeżeniu w trakcie oceny czeka na wynik tej samej odpowiedzi i zostawia dziecku poprawkę", async () => {
    vi.useFakeTimers();
    try {
      const attemptId = "66666666-6666-4666-8666-666666666666";
      const state = baseState();
      state.tasks = [{ ...openAnswer(), pendingAttemptId: attemptId, pendingAnswer: { text: "Poziomica." } }];
      const processing = attemptDto({ attemptId, taskId: "dict-1", state: "processing", taskState: "issued", feedback: null });
      state.attempts = [processing, { ...processing, state: "completed", feedback: { kind: "lesson_hint", hintPl: "Dodaj brakującą część." } }];
      let release!: () => void;
      state.readAttemptGate = new Promise<void>((resolve) => { release = resolve; });
      const harness = makeHarness(state);
      await harness.controller.start();
      await harness.controller.selectProfile(PROFILE_A.childId);
      const starting = harness.controller.startLearning(DECK.deckId);
      await vi.advanceTimersByTimeAsync(600);
      expect(harness.controller.getScreen()).toMatchObject({ busy: true, processing: true, checkingAnswer: true, feedback: null });
      release();
      await vi.advanceTimersByTimeAsync(5_000);
      await starting;
      expect(harness.controller.getScreen()).toMatchObject({ busy: false, feedback: { attemptId, retry: true, dto: { kind: "lesson_hint" } } });
      expect(state.submissions).toEqual([]);
      harness.controller.teardown();
    } finally {
      vi.useRealTimers();
    }
  });

  it("zadanie wznowione w trakcie poprawki: „Pokaż odpowiedź” od razu pokazuje rozwiązanie", async () => {
    const harness = await dictationHarness([], { ...openAnswer(), correction: { hintPl: "Dodaj brakującą część.", answer: "Poziomica.", text: "Poziomica." } });
    harness.state.attempts = [attemptDto({ taskId: "dict-1", modality: "dont_remember", taskState: "answered", feedback: { kind: "incorrect", correctText: "Linia na mapie." } })];
    await harness.controller.notRemember();
    expect(harness.state.disclosures).toEqual([]);
    expect(harness.answers).toEqual([expect.objectContaining({ modality: "dont_remember" })]);
    expect(harness.controller.getScreen()).toMatchObject({ reveal: null, feedback: { dto: { correctText: "Linia na mapie." } } });
  });

  it.each(["training", "mock_test"] as const)("wolny serwer po wyborze kafelka (%s): „Sprawdzam odpowiedź” dopiero po 2 s i znika z wynikiem", async (mode) => {
    vi.useFakeTimers();
    try {
      const checking = (harness: { controller: LearningSessionController }) => (harness.controller.getScreen() as LearningScreen).checkingAnswer === true;
      for (const [kind, expected] of [["choice", true], ["skip", false], ["dont_remember", false]] as const) {
        const state = baseState();
        state.tasks = [taskDto("slow", { kind: "reading", text: "hamster", options: [{ id: "o1", text: "chomik" }, { id: "o2", text: "królik" }] })];
        const harness = makeHarness(state);
        await harness.controller.start();
        await harness.controller.selectProfile(PROFILE_A.childId);
        if (mode === "training") await harness.controller.startLearning(DECK.deckId);
        else { await harness.controller.startMockTest(DECK.deckId); await harness.controller.beginMockTest(); }
        let answer!: (attempt: AttemptDto) => void;
        vi.spyOn(harness.api, "submitAnswer").mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
        const sending = kind === "choice" ? harness.controller.answerChoice("o1") : kind === "skip" ? harness.controller.skip() : harness.controller.confirmReveal();
        await vi.advanceTimersByTimeAsync(1_999);
        expect(checking(harness), kind).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(checking(harness), kind).toBe(expected);
        answer(attemptDto({ taskId: "slow", modality: kind, taskState: "answered", feedback: { kind: "great" } }));
        await sending;
        await vi.advanceTimersByTimeAsync(3_000);
        const shown = harness.controller.getScreen();
        expect(shown.kind === "learning" && shown.checkingAnswer === true, kind).toBe(false);
        harness.controller.teardown();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("„Pokaż odpowiedź” przy poprawce pokazuje rozwiązanie od razu, bez karty podpowiedzi, także po utracie sieci", async () => {
    const hint = attemptDto({ taskId: "dict-1", taskState: "issued", feedback: { kind: "lesson_hint", hintPl: "Dodaj brakującą część." } });
    const shown = attemptDto({ taskId: "dict-1", modality: "dont_remember", taskState: "answered", feedback: { kind: "incorrect", correctText: "Linia na mapie." } });
    for (const from of ["result", "editing"] as const) {
      const harness = await dictationHarness([]);
      harness.state.attempts = [hint, shown];
      await harness.controller.answerText("Poziomica.");
      if (from === "editing") await harness.controller.continueLearning();
      harness.state.networkDown = true;
      await harness.controller.notRemember();
      expect(harness.controller.getScreen(), from).toMatchObject({ offline: true });
      harness.state.networkDown = false;
      await harness.controller.retry();
      expect(harness.state.disclosures, from).toEqual([]);
      const sent = harness.answers as { modality: string; clientAttemptId: string }[];
      expect(sent.map((answer) => answer.modality), from).toEqual(["text", "dont_remember", "dont_remember"]);
      expect(sent[2]!.clientAttemptId, from).toBe(sent[1]!.clientAttemptId);
      expect(harness.controller.getScreen(), from).toMatchObject({
        reveal: null, busy: false, offline: false, feedback: { retry: false, modality: "dont_remember", dto: { kind: "incorrect", correctText: "Linia na mapie." } },
      });
    }
  });

  it("odpowiedź pisemna: „Sprawdzam odpowiedź” dopiero po pół sekundy; nie przy wyborze ani „Pokaż odpowiedź”", async () => {
    vi.useFakeTimers();
    try {
      const checking = (harness: { controller: LearningSessionController }) => (harness.controller.getScreen() as LearningScreen).checkingAnswer === true;
      for (const [kind, expected] of [["text", true], ["choice", false], ["dont_remember", false]] as const) {
        const harness = await dictationHarness([]);
        let answer!: (attempt: AttemptDto) => void;
        vi.spyOn(harness.api, "submitAnswer").mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
        const sending = kind === "text" ? harness.controller.answerText("Poziomica.") : kind === "choice" ? harness.controller.answerChoice("o1") : harness.controller.confirmReveal();
        await vi.advanceTimersByTimeAsync(499);
        expect(checking(harness), kind).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(checking(harness), kind).toBe(expected);
        answer(attemptDto({ taskId: "dict-1", taskState: "answered", feedback: { kind: "great" } }));
        await sending;
        expect(checking(harness), kind).toBe(false);
        // szybki wynik nie zostawia zegara, który odezwałby się pod wynikiem
        await vi.advanceTimersByTimeAsync(2_000);
        expect(checking(harness), kind).toBe(false);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("przerwanie w fazie startu mikrofonu jest ciche, a brak sieci w fazie kończenia zostawia komunikat i odrzuca nagranie", async () => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([{ status: "heard", text: "Poziomica." }]);
      const starting = harness.controller.startRecording();
      harness.controller.interruptRecording();
      await starting;
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", recordingNotice: null });

      await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(400);
      const stopping = harness.controller.stopRecording();
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "stopping", recordingNotice: messages.kid.dictationRecognizing });
      harness.controller.interruptRecording({ offline: true });
      await stopping;
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", recordingNotice: messages.kid.dictationInterrupted });
      expect((harness.controller.getScreen() as { dictation?: unknown }).dictation ?? null).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("wysłanie odpowiedzi gasi komunikat o przerwanym dyktowaniu", async () => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([]);
      await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(400);
      harness.controller.interruptRecording();
      await harness.controller.answerText("Poziomica to linia na mapie.");
      expect((harness.controller.getScreen() as { recordingNotice: string | null }).recordingNotice).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["zapisany tekst", [{ status: "heard" as const, text: "Poziomica to linia." }], messages.kid.dictationHeard],
    ["nic nie słychać", [{ status: "no_speech" as const }], messages.kid.dictationNotHeard],
    ["za długo", [{ status: "too_long" as const }], messages.kid.dictationTooLong],
    ["brak rozpoznawania", [{ status: "unavailable" as const }], messages.kid.dictationUnavailable],
    ["dwa razy nic", [{ status: "no_speech" as const }, { status: "no_speech" as const }], `${messages.kid.dictationNotHeard} ${messages.kid.dictationTypeInstead}`],
  ])("wysłanie odpowiedzi gasi komunikat po dyktowaniu: %s", async (_name, results, notice) => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([...results]);
      for (const _ of results) await record(harness);
      expect(harness.controller.getScreen()).toMatchObject({ recordingNotice: notice });
      await harness.controller.answerText("Poziomica to linia na mapie.");
      expect(harness.controller.getScreen()).toMatchObject({ recordingNotice: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it("przerwanie bez trwającego dyktowania czyści jak dotąd: bezczynny mikrofon i inne zadania bez komunikatu", async () => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([{ status: "no_speech" }]);
      await record(harness);
      harness.controller.interruptRecording();
      expect((harness.controller.getScreen() as { recordingNotice: string | null }).recordingNotice).toBeNull();
      const plain = await dictationHarness([], openAnswer("plain-1", null));
      await plain.controller.startRecording();
      await vi.advanceTimersByTimeAsync(400);
      plain.controller.interruptRecording();
      expect(plain.controller.getScreen()).toMatchObject({ recordingPhase: "idle", recordingNotice: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it("odlicza ostatnie 10 sekund i zatrzymuje odliczanie po anulowaniu", async () => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([]);
      await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(34_000);
      // przed ostatnimi 10 sekundami bez odliczania
      expect((harness.controller.getScreen() as { recordingNotice: string | null }).recordingNotice).toBeNull();
      await vi.advanceTimersByTimeAsync(1_000);
      expect((harness.controller.getScreen() as { recordingNotice: string | null }).recordingNotice).toBe(format(messages.kid.dictationCountdown, { seconds: 10 }));
      harness.controller.cancelRecording();
      expect(harness.recorder.cancelled).toBe(1);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(harness.controller.getScreen()).toMatchObject({ recordingPhase: "idle", recordingNotice: null });
      expect(harness.calls).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("odpowiedź z dyktowania zgłasza sposób wprowadzenia, klawiatura go pomija", async () => {
    const harness = await dictationHarness([]);
    await harness.controller.answerText("  Linia na mapie. ", "speech");
    expect(harness.answers[0]).toMatchObject({ modality: "text", text: "Linia na mapie.", inputMethod: "speech" });
    const keyboard = await dictationHarness([]);
    await keyboard.controller.answerText("Linia");
    expect(keyboard.answers[0]).not.toHaveProperty("inputMethod");
  });

  it("host bez `dictate` nie wysyła nagrania lekcji jako próby ustnej — dziecko dostaje „nie udało się”", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      state.tasks = [openAnswer()];
      const { dictate: _omitted, ...api } = makeApi(state);
      const harness = makeHarness(state, { api: api as KidApi });
      await harness.controller.start();
      await harness.controller.selectProfile(state.profiles[0]!.childId);
      harness.controller.setMicrophone(true);
      await harness.controller.startLearning(DECK.deckId);
      await harness.controller.prepareMicrophone();
      await harness.controller.startRecording();
      await vi.advanceTimersByTimeAsync(400);
      await harness.controller.stopRecording();
      expect(state.speechSubmissions).toEqual([]);
      expect(harness.controller.getScreen()).toMatchObject({
        recordingPhase: "idle",
        recordingNotice: messages.kid.dictationUnavailable,
        dictation: { taskId: "dict-1", status: "unavailable" },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("bez speechInput nagranie idzie zwykłą ścieżką próby ustnej, nie do dyktowania", async () => {
    vi.useFakeTimers();
    try {
      const harness = await dictationHarness([], openAnswer("plain-1", null));
      await record(harness);
      expect(harness.calls).toEqual([]);
      expect(harness.media.lastRecorderOptions?.maxDurationMs).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("LearningSessionController — odczyt zdania po odpowiedzi w lekcji", () => {
  const SENTENCE = "abababab-abab-4bab-8bab-abababababab";
  const SENTENCE_URL = `https://media.test/${SENTENCE}`;
  const gap = () => taskDto("tg", { kind: "lesson_gap", instructionPl: "Uzupełnij", stemWithGap: "He ___ (go).", audioAssetId: "asset-gap" });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("odtwarza nagranie zdania raz, bez akcji dziecka, po zakończonej odpowiedzi", async () => {
    const state = baseState();
    state.attempts = [attemptDto({ taskId: "tg", taskState: "answered", feedback: { kind: "great", correctAudioAssetId: SENTENCE } })];
    const harness = await startAtTask(state, gap());
    await harness.controller.answerText("goes");
    await tick();
    expect(harness.media.playUrls).toEqual([SENTENCE_URL]);
    // bez autoryzacji — ujawnienie zapieczętował serwer przy ocenie
    expect(state.disclosures).toHaveLength(0);
    expect(state.feedbackAudioCalls).toHaveLength(0);
  });

  it("feedback bez nagrania zdania nic nie odtwarza", async () => {
    const state = baseState();
    state.attempts = [attemptDto({ taskId: "tg", taskState: "answered", feedback: { kind: "great" } })];
    const harness = await startAtTask(state, gap());
    await harness.controller.answerText("goes");
    await tick();
    expect(harness.media.playUrls).toEqual([]);
  });

  it("zablokowane autoodtwarzanie (NotAllowedError) nie pokazuje błędu", async () => {
    const state = baseState();
    state.attempts = [attemptDto({ taskId: "tg", taskState: "answered", feedback: { kind: "incorrect", correctText: "He goes.", correctAudioAssetId: SENTENCE } })];
    const harness = await startAtTask(state, gap());
    const play = vi.spyOn(harness.media.player, "play").mockRejectedValue(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
    await harness.controller.answerText("go");
    await tick();
    expect(play).toHaveBeenCalledWith(SENTENCE_URL, expect.any(Function));
    const screen = harness.controller.getScreen() as { feedback: { audioError?: boolean } | null; error: unknown; taskAudioError?: unknown };
    expect(screen.feedback).not.toBeNull();
    expect(screen.feedback?.audioError).not.toBe(true);
    expect(screen.error).toBeNull();
    expect(screen.taskAudioError ?? null).toBeNull();
  });

  it("„Posłuchaj zdania” odtwarza nagranie ponownie", async () => {
    const state = baseState();
    state.attempts = [attemptDto({ taskId: "tg", taskState: "answered", feedback: { kind: "great", correctAudioAssetId: SENTENCE } })];
    const harness = await startAtTask(state, gap());
    await harness.controller.answerText("goes");
    await tick();
    await harness.controller.playSentenceAudio();
    expect(harness.media.playUrls).toEqual([SENTENCE_URL, SENTENCE_URL]);
  });

  // stop() fake'a rozstrzyga play() od razu, więc koniec odczytu ściga się tu z #loadNext
  // (release() niczego już nie kończy); spóźniony start po „Dalej” pokrywa
  // „Dalej gasi i nie przenosi stanu” w bloku „odczyt zdania: stan, wolne tempo, błąd”.
  it("„Dalej” w trakcie odczytu zatrzymuje go, a koniec przerwanego odczytu nie zmienia nowego zadania", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const state = baseState();
    state.attempts = [attemptDto({ taskId: "tg", taskState: "answered", feedback: { kind: "great", correctAudioAssetId: SENTENCE } })];
    const harness = await startAtTask(state, gap(), { playGate: gate });
    state.tasks = [taskDto("tn", { kind: "lesson_gap", instructionPl: "Uzupełnij", stemWithGap: "She ___ (read).", audioAssetId: "asset-next" })];
    await harness.controller.answerText("goes");
    await tick();
    expect(harness.media.playUrls).toEqual([SENTENCE_URL]);
    const stopsBefore = harness.media.stops;
    await harness.controller.continueLearning();
    expect(harness.media.stops).toBeGreaterThan(stopsBefore);
    const next = harness.controller.getScreen();
    expect(next).toMatchObject({ kind: "learning", task: { taskId: "tn" }, feedback: null });
    release();
    await tick();
    expect(harness.controller.getScreen()).toBe(next);
    expect(harness.media.playUrls).toEqual([SENTENCE_URL]);
  });

  it("„Nie pamiętam” w lekcji z nagraniem zdania pokazuje wynik z odczytem i czeka na „Dalej”", async () => {
    const state = baseState();
    state.attempts = [attemptDto({ taskId: "tg", modality: "dont_remember", taskState: "answered", feedback: { kind: "incorrect", correctText: "He goes.", correctAudioAssetId: SENTENCE } })];
    const harness = await startAtTask(state, gap());
    state.tasks = [taskDto("tn", { kind: "lesson_gap", instructionPl: "Uzupełnij", stemWithGap: "She ___ (read).", audioAssetId: "asset-next" })];
    await harness.controller.notRemember();
    expect(harness.controller.getScreen()).toMatchObject({ reveal: { target: "Thursday" } });
    await harness.controller.confirmReveal();
    await tick();
    expect(harness.controller.getScreen()).toMatchObject({
      task: { taskId: "tg" }, reveal: null, busy: false,
      feedback: { modality: "dont_remember", retry: false, dto: { kind: "incorrect", correctAudioAssetId: SENTENCE } },
    });
    expect(harness.media.playUrls).toEqual([SENTENCE_URL]);
    await harness.controller.continueLearning();
    expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "tn" }, feedback: null });
  });

  it("„Nie pamiętam” w lekcji bez nagrania zdania przechodzi dalej jak dotąd", async () => {
    const state = baseState();
    state.attempts = [attemptDto({ taskId: "tg", modality: "dont_remember", taskState: "answered", feedback: { kind: "incorrect", correctText: "He goes." } })];
    const harness = await startAtTask(state, gap());
    state.tasks = [taskDto("tn", { kind: "lesson_gap", instructionPl: "Uzupełnij", stemWithGap: "She ___ (read).", audioAssetId: "asset-next" })];
    await harness.controller.notRemember();
    await harness.controller.confirmReveal();
    await tick();
    expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "tn" }, feedback: null, reveal: null });
    expect(harness.media.playUrls).toEqual([]);
  });

  describe("wyjaśnienie ćwiczenia po błędzie", () => {
    const EXPLANATION = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
    const EXPLANATION_URL = `https://media.test/${EXPLANATION}`;
    const HINT = "Po he dodajemy -s do czasownika.";

    it("nie odtwarza wyjaśnienia samo, a nagranie zdania gra raz", async () => {
      const state = baseState();
      state.attempts = [attemptDto({ taskId: "tg", taskState: "answered", feedback: { kind: "incorrect", correctText: "He goes.", hintPl: HINT, correctAudioAssetId: SENTENCE, explanationAudioAssetId: EXPLANATION } })];
      const harness = await startAtTask(state, gap());
      await harness.controller.answerText("go");
      await tick();
      expect(harness.media.playUrls).toEqual([SENTENCE_URL]);
    });

    it("„Posłuchaj wyjaśnienia” odtwarza mediaUrl nagrania i przerywa odczyt zdania", async () => {
      const gate = new Promise<void>(() => undefined);
      const state = baseState();
      state.attempts = [attemptDto({ taskId: "tg", taskState: "answered", feedback: { kind: "incorrect", correctText: "He goes.", hintPl: HINT, correctAudioAssetId: SENTENCE, explanationAudioAssetId: EXPLANATION } })];
      const harness = await startAtTask(state, gap(), { playGate: gate });
      await harness.controller.answerText("go");
      await tick();
      expect(harness.media.playUrls).toEqual([SENTENCE_URL]);
      const stopsBefore = harness.media.stops;
      void harness.controller.playExplanationAudio();
      await tick();
      expect(harness.media.stops).toBeGreaterThan(stopsBefore);
      expect(harness.media.playUrls).toEqual([SENTENCE_URL, EXPLANATION_URL]);
      // bez autoryzacji — ujawnienie zapieczętował serwer przy ocenie
      expect(state.disclosures).toHaveLength(0);
      expect(state.feedbackAudioCalls).toHaveLength(0);
    });

    it("bez nagrania wyjaśnienia nic nie odtwarza", async () => {
      const state = baseState();
      state.attempts = [attemptDto({ taskId: "tg", taskState: "answered", feedback: { kind: "incorrect", correctText: "He goes.", hintPl: HINT } })];
      const harness = await startAtTask(state, gap());
      await harness.controller.answerText("go");
      await tick();
      await harness.controller.playExplanationAudio();
      expect(harness.media.playUrls).toEqual([]);
    });

    it("„Dalej” w trakcie wyjaśnienia zatrzymuje je, a spóźnione zakończenie nie zmienia nowego zadania", async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const state = baseState();
      state.attempts = [attemptDto({ taskId: "tg", taskState: "answered", feedback: { kind: "incorrect", correctText: "He goes.", hintPl: HINT, explanationAudioAssetId: EXPLANATION } })];
      const harness = await startAtTask(state, gap(), { playGate: gate });
      state.tasks = [taskDto("tn", { kind: "lesson_gap", instructionPl: "Uzupełnij", stemWithGap: "She ___ (read).", audioAssetId: "asset-next" })];
      await harness.controller.answerText("go");
      await tick();
      void harness.controller.playExplanationAudio();
      await tick();
      expect(harness.media.playUrls).toEqual([EXPLANATION_URL]);
      const stopsBefore = harness.media.stops;
      await harness.controller.continueLearning();
      expect(harness.media.stops).toBeGreaterThan(stopsBefore);
      const next = harness.controller.getScreen();
      expect(next).toMatchObject({ kind: "learning", task: { taskId: "tn" }, feedback: null });
      release();
      await tick();
      expect(harness.controller.getScreen()).toBe(next);
    });

    type ExplanationFeedback = { attemptId: string; sentencePlaying?: string | null; explanationPlaying?: boolean; sentenceAudioError?: { rate: string; seq: number } | null; audioError?: boolean };
    const feedbackOf = (harness: { controller: { getScreen(): unknown } }) =>
      (harness.controller.getScreen() as { feedback: ExplanationFeedback | null }).feedback;
    const answeredWithBoth = async (opts: { playGate?: Promise<void> } = {}) => {
      const state = baseState();
      state.attempts = [attemptDto({ taskId: "tg", taskState: "answered", feedback: { kind: "incorrect", correctText: "He goes.", hintPl: HINT, correctAudioAssetId: SENTENCE, explanationAudioAssetId: EXPLANATION } })];
      const harness = await startAtTask(state, gap(), opts);
      state.tasks = [taskDto("tn", { kind: "lesson_gap", instructionPl: "Uzupełnij", stemWithGap: "She ___ (read).", audioAssetId: "asset-next" })];
      await harness.controller.answerText("go");
      await tick();
      return harness;
    };

    it("ręczny błąd wyjaśnienia: ten sam komunikat co przy zdaniu, z rosnącym seq", async () => {
      const harness = await answeredWithBoth();
      const play = vi.spyOn(harness.media.player, "play").mockRejectedValue(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
      await harness.controller.playExplanationAudio();
      expect(play).toHaveBeenCalledWith(EXPLANATION_URL, expect.any(Function));
      expect(feedbackOf(harness)?.sentenceAudioError).toEqual({ rate: "explanation", seq: 1 });
      expect(feedbackOf(harness)?.explanationPlaying).toBe(false);
      await harness.controller.playExplanationAudio();
      expect(feedbackOf(harness)?.sentenceAudioError).toEqual({ rate: "explanation", seq: 2 });
      const screen = harness.controller.getScreen() as { feedback: { audioError?: boolean } | null; error: unknown };
      expect(screen.feedback?.audioError).not.toBe(true);
      expect(screen.error).toBeNull();
    });

    it("wskaźnik wyjaśnienia od startu do końca, bez wskaźnika zdania", async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const harness = await answeredWithBoth({ playGate: gate });
      expect(feedbackOf(harness)?.sentencePlaying).toBe("normal");
      void harness.controller.playExplanationAudio();
      await tick();
      expect(feedbackOf(harness)).toMatchObject({ explanationPlaying: true, sentencePlaying: null });
      release();
      await tick();
      expect(feedbackOf(harness)?.explanationPlaying).toBe(false);
      expect(feedbackOf(harness)?.sentenceAudioError ?? null).toBeNull();
    });

    it("ponowne dotknięcie w trakcie zaczyna wyjaśnienie od nowa, a spóźnione zakończenie nie gasi nowego przebiegu", async () => {
      const gate = new Promise<void>(() => undefined);
      const harness = await answeredWithBoth({ playGate: gate });
      void harness.controller.playExplanationAudio();
      await tick();
      const stopsBefore = harness.media.stops;
      void harness.controller.playExplanationAudio();
      await tick();
      expect(harness.media.stops).toBeGreaterThan(stopsBefore);
      expect(harness.media.playUrls).toEqual([SENTENCE_URL, EXPLANATION_URL, EXPLANATION_URL]);
      expect(feedbackOf(harness)?.explanationPlaying).toBe(true);
    });

    it("zdanie przerywa wyjaśnienie i gasi jego wskaźnik", async () => {
      const gate = new Promise<void>(() => undefined);
      const harness = await answeredWithBoth({ playGate: gate });
      void harness.controller.playExplanationAudio();
      await tick();
      expect(feedbackOf(harness)?.explanationPlaying).toBe(true);
      void harness.controller.playSentenceAudio("slow");
      await tick();
      expect(feedbackOf(harness)).toMatchObject({ explanationPlaying: false, sentencePlaying: "slow" });
    });

    it("odsłuch zdania zatrzymuje grające wyjaśnienie, a spóźnione zakończenie wyjaśnienia nie gasi zdania", async () => {
      let releaseExplanation!: () => void;
      const harness = await answeredWithBoth({ playGate: new Promise<void>(() => undefined) });
      // Wyjaśnienie kończy się dopiero na żądanie testu (spóźnione zakończenie po stop()),
      // zdanie gra dalej przez bramkę harnessu.
      const play = harness.media.player.play.bind(harness.media.player);
      vi.spyOn(harness.media.player, "play").mockImplementation((url, onStarted, options) => {
        if (url !== EXPLANATION_URL) return play(url, onStarted, options);
        void play(url, onStarted, options);
        return new Promise<void>((resolve) => { releaseExplanation = resolve; });
      });
      void harness.controller.playExplanationAudio();
      await tick();
      expect(feedbackOf(harness)?.explanationPlaying).toBe(true);
      const stopsBefore = harness.media.stops;
      void harness.controller.playSentenceAudio("slow");
      await tick();
      expect(harness.media.stops).toBeGreaterThan(stopsBefore);
      expect(harness.media.playUrls).toEqual([SENTENCE_URL, EXPLANATION_URL, SENTENCE_URL]);
      expect(harness.media.playOptions.at(-1)).toEqual({ rate: 0.75 });
      releaseExplanation();
      await tick();
      expect(feedbackOf(harness)).toMatchObject({ explanationPlaying: false, sentencePlaying: "slow" });
      expect(feedbackOf(harness)?.sentenceAudioError ?? null).toBeNull();
    });

    it("udany start wyjaśnienia gasi nieaktualny błąd zdania", async () => {
      const harness = await answeredWithBoth({ playGate: new Promise<void>(() => undefined) });
      harness.media.rejectNextPlays = 1;
      await harness.controller.playSentenceAudio("normal");
      expect(feedbackOf(harness)?.sentenceAudioError).toEqual({ rate: "normal", seq: 1 });
      harness.media.deferStart = true;
      void harness.controller.playExplanationAudio();
      await tick();
      // jeszcze przed startem odtwarzacza błąd zostaje (jak przy zdaniu)
      expect(feedbackOf(harness)?.sentenceAudioError).toEqual({ rate: "normal", seq: 1 });
      harness.media.pendingStarts.at(-1)!(null);
      expect(feedbackOf(harness)?.sentenceAudioError ?? null).toBeNull();
      expect(feedbackOf(harness)?.explanationPlaying).toBe(true);
    });

    it("„Nie pamiętam” z wyjaśnieniem bez nagrania zdania zostaje na wyniku do „Dalej”", async () => {
      const state = baseState();
      state.attempts = [attemptDto({ taskId: "tg", modality: "dont_remember", taskState: "answered", feedback: { kind: "incorrect", correctText: "He goes.", hintPl: HINT } })];
      const harness = await startAtTask(state, gap());
      state.tasks = [taskDto("tn", { kind: "lesson_gap", instructionPl: "Uzupełnij", stemWithGap: "She ___ (read).", audioAssetId: "asset-next" })];
      await harness.controller.notRemember();
      await harness.controller.confirmReveal();
      await tick();
      expect(harness.controller.getScreen()).toMatchObject({
        task: { taskId: "tg" }, reveal: null, busy: false,
        feedback: { modality: "dont_remember", retry: false, dto: { kind: "incorrect", hintPl: HINT } },
      });
      expect(harness.media.playUrls).toEqual([]);
      await harness.controller.continueLearning();
      expect(harness.controller.getScreen()).toMatchObject({ task: { taskId: "tn" }, feedback: null });
    });
  });

  it("picture_recognition nie odtwarza poprawnego słowa samo (odsłuch zostaje ręczny)", async () => {
    const option = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const recognition = taskDto("tr", {
      kind: "picture_recognition",
      visual: { kind: "image", imageAssetId: "33333333-3333-4333-8333-333333333333" },
      source: "kot",
      options: [{ id: option, text: "cat" }],
    });
    const state = baseState();
    state.attempts = [attemptDto({ taskId: "tr", modality: "choice", taskState: "answered", feedback: { kind: "great", correctAudioAssetId: SENTENCE } })];
    const harness = await startAtTask(state, recognition);
    await harness.controller.answerChoice(option);
    await tick();
    expect(harness.media.playUrls).toEqual([]);
    // ręczna powtórka zdania nie dotyczy słownictwa
    await harness.controller.playSentenceAudio();
    expect(harness.media.playUrls).toEqual([]);
  });

  describe("odczyt zdania: stan, wolne tempo, błąd", () => {
    type SentenceFeedback = { attemptId: string; sentencePlaying?: "normal" | "slow" | null; sentenceAudioError?: { rate: "normal" | "slow"; seq: number } | null };
    const feedbackOf = (harness: { controller: { getScreen(): unknown } }) =>
      (harness.controller.getScreen() as { feedback: SentenceFeedback | null }).feedback;
    const playing = (harness: { controller: { getScreen(): unknown } }) => feedbackOf(harness)?.sentencePlaying ?? null;
    const failure = (harness: { controller: { getScreen(): unknown } }) => feedbackOf(harness)?.sentenceAudioError ?? null;
    const gated = () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      return { gate, release };
    };
    const answered = async (opts: { playGate?: Promise<void>; playbackDurationMs?: number | null; activityClock?: import("./activity-report").ActivityClock } = {}, before?: (harness: Awaited<ReturnType<typeof startAtTask>>) => void) => {
      const state = baseState();
      state.attempts = [attemptDto({ taskId: "tg", taskState: "answered", feedback: { kind: "great", correctAudioAssetId: SENTENCE } })];
      const harness = await startAtTask(state, gap(), opts);
      state.tasks = [taskDto("tn", { kind: "lesson_gap", instructionPl: "Uzupełnij", stemWithGap: "She ___ (read).", audioAssetId: "asset-next" })];
      before?.(harness);
      await harness.controller.answerText("goes");
      await tick();
      return harness;
    };

    it("wskaźnik od startu do końca", async () => {
      const { gate, release } = gated();
      const harness = await answered({ playGate: gate });
      expect(playing(harness)).toBe("normal");
      expect(harness.media.playOptions).toEqual([undefined]);
      release();
      await tick();
      expect(playing(harness)).toBeNull();
      expect(failure(harness)).toBeNull();
    });

    it("zablokowany autoodczyt nie zapala wskaźnika i nie ustawia błędu", async () => {
      // Subskrypcja przed odpowiedzią: widzimy każdą emisję ekranu wyniku,
      // także tę między kliknięciem a odrzuceniem play().
      const seen: { playing: unknown; failure: unknown }[] = [];
      const harness = await answered({}, (h) => {
        h.media.rejectNextPlays = 1;
        h.controller.subscribe(() => {
          if (feedbackOf(h) !== null) seen.push({ playing: playing(h), failure: failure(h) });
        });
      });
      await tick();
      expect(harness.media.playUrls).toEqual([SENTENCE_URL]);
      expect(playing(harness)).toBeNull();
      expect(failure(harness)).toBeNull();
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every((entry) => entry.playing === null && entry.failure === null)).toBe(true);
    });

    it("po teardown odczyt zdania nie woła odtwarzacza", async () => {
      const { gate, release } = gated();
      const harness = await answered({ playGate: gate });
      const urls = harness.media.playUrls.length;
      harness.controller.teardown();
      await harness.controller.playSentenceAudio("slow");
      expect(harness.media.playUrls).toHaveLength(urls);
      release();
    });

    it("przełączenie tempa nie ucina nowego odsłuchu w raporcie aktywności", async () => {
      // Nowy przebieg startuje (onStarted) przed `finally` przerwanego — koniec
      // starego odsłuchu tego samego nagrania nie może zamknąć nowego.
      let now = 0;
      const { gate, release } = gated();
      const state = baseState();
      state.attempts = [attemptDto({ taskId: "tg", taskState: "answered", feedback: { kind: "great", correctAudioAssetId: SENTENCE } })];
      const harness = await startAtTask(state, gap(), { playGate: gate, playbackDurationMs: 3_000, activityClock: { now: () => now } });
      await harness.controller.answerText("goes");
      await tick();
      expect(playing(harness)).toBe("normal");
      void harness.controller.playSentenceAudio("slow");
      await tick();
      now = 2_000;
      release();
      await tick();
      await harness.controller.endNow();
      const playbacks = state.endReports[0]?.tasks.flatMap((task) => task.playbacks) ?? [];
      expect(playbacks).toEqual([expect.objectContaining({ assetId: SENTENCE, toMs: 2_000 })]);
    });

    it("wolno: rate 0.75 i wskaźnik slow", async () => {
      const { gate, release } = gated();
      const harness = await answered({ playGate: gate });
      void harness.controller.playSentenceAudio("slow");
      await tick();
      expect(harness.media.playOptions.at(-1)).toEqual({ rate: 0.75 });
      expect(playing(harness)).toBe("slow");
      release();
      await tick();
      expect(playing(harness)).toBeNull();
    });

    it("przełączenie tempa w trakcie", async () => {
      const { gate, release } = gated();
      const harness = await answered({ playGate: gate });
      expect(playing(harness)).toBe("normal");
      void harness.controller.playSentenceAudio("slow");
      expect(playing(harness)).toBe("slow");
      // spóźnione zakończenie pierwszego przebiegu (przerwanego przez stop) nie gasi wolnego
      await tick();
      expect(playing(harness)).toBe("slow");
      release();
      await tick();
      expect(playing(harness)).toBeNull();
    });

    it("przerwanie przez komunikat gasi synchronicznie", async () => {
      const { gate } = gated();
      const harness = await answered({ playGate: gate });
      expect(playing(harness)).toBe("normal");
      const guidance = harness.controller.playGuidance("recall");
      expect(playing(harness)).toBeNull();
      await guidance.catch(() => undefined);
      await tick();
      expect(playing(harness)).toBeNull();
    });

    it("teardown w trakcie odczytu gasi wskaźnik, a potem nic nie emituje", async () => {
      const { gate } = gated();
      const harness = await answered({ playGate: gate });
      expect(playing(harness)).toBe("normal");
      harness.controller.teardown();
      expect(playing(harness)).toBeNull();
      let emissions = 0;
      harness.controller.subscribe(() => { emissions += 1; });
      harness.controller.pauseActivity("blur");
      await tick();
      expect(emissions).toBe(0);
    });

    it("Dalej gasi i nie przenosi stanu", async () => {
      const { gate } = gated();
      const harness = await answered({ playGate: gate });
      harness.media.deferStart = true;
      void harness.controller.playSentenceAudio("slow");
      await tick();
      expect(harness.media.pendingStarts).toHaveLength(1);
      harness.media.pendingStarts[0]!(null);
      expect(playing(harness)).toBe("slow");
      await harness.controller.continueLearning();
      const next = harness.controller.getScreen();
      expect(next).toMatchObject({ kind: "learning", task: { taskId: "tn" }, feedback: null });
      // spóźnione zdarzenie startu poprzedniego przebiegu niczego nie ustawia
      harness.media.pendingStarts[0]!(null);
      await tick();
      expect(harness.controller.getScreen()).toBe(next);
    });

    it("spóźniony start po przerwaniu nie zapala wskaźnika na tym samym wyniku", async () => {
      const { gate } = gated();
      const harness = await answered({ playGate: gate });
      harness.media.deferStart = true;
      void harness.controller.playSentenceAudio("slow");
      await tick();
      const guidance = harness.controller.playGuidance("recall");
      await guidance.catch(() => undefined);
      harness.media.pendingStarts[0]!(null);
      await tick();
      expect(playing(harness)).toBeNull();
    });

    it("ręczny błąd: tempo i rosnący seq", async () => {
      const harness = await answered();
      harness.media.rejectNextPlays = 2;
      await harness.controller.playSentenceAudio("slow");
      expect(failure(harness)).toEqual({ rate: "slow", seq: 1 });
      expect(playing(harness)).toBeNull();
      await harness.controller.playSentenceAudio("slow");
      expect(failure(harness)).toEqual({ rate: "slow", seq: 2 });
    });

    it("błąd znika przy udanym starcie, nie przy próbie", async () => {
      const { gate, release } = gated();
      const harness = await answered({ playGate: gate });
      harness.media.rejectNextPlays = 1;
      await harness.controller.playSentenceAudio("slow");
      expect(failure(harness)).toEqual({ rate: "slow", seq: 1 });
      harness.media.deferStart = true;
      void harness.controller.playSentenceAudio("normal");
      await tick();
      expect(failure(harness)).toEqual({ rate: "slow", seq: 1 });
      harness.media.pendingStarts.at(-1)!(null);
      expect(failure(harness)).toBeNull();
      expect(playing(harness)).toBe("normal");
      release();
      await tick();
      expect(playing(harness)).toBeNull();
    });

    it("inne odtwarzanie na tym samym wyniku nie przywraca zgaszonego wskaźnika", async () => {
      const { gate } = gated();
      const state = baseState();
      state.attempts = [attemptDto({ taskId: "tg", taskState: "answered", feedback: { kind: "great", correctAudioAssetId: SENTENCE, referenceAudioAvailable: true } })];
      const harness = await startAtTask(state, gap(), { playGate: gate });
      await harness.controller.answerText("goes");
      await tick();
      expect(playing(harness)).toBe("normal");
      harness.media.deferStart = true;
      void harness.controller.playFeedbackAudio();
      expect(playing(harness)).toBeNull();
      await tick();
      expect(playing(harness)).toBeNull();
    });

    it("komunikat „?” nie zmienia błędu", async () => {
      const harness = await answered();
      harness.media.rejectNextPlays = 1;
      await harness.controller.playSentenceAudio("normal");
      expect(failure(harness)).toEqual({ rate: "normal", seq: 1 });
      await harness.controller.playGuidance("recall").catch(() => undefined);
      expect(failure(harness)).toEqual({ rate: "normal", seq: 1 });
    });
  });
});

describe("LearningSessionController — „Posłuchaj i wybierz” (lesson_listen_choice)", () => {
  // Fake API autoryzuje każde ujawnienie tym samym nagraniem.
  const STIMULUS_URL = "https://media.test/88888888-8888-4888-8888-888888888888";
  const SENTENCE = "abababab-abab-4bab-8bab-abababababab";
  const SENTENCE_URL = `https://media.test/${SENTENCE}`;
  const listen = (taskId = "tl") => taskDto(taskId, {
    kind: "lesson_listen_choice", stem: "He ___ football.", contentLocale: "en-GB",
    options: [{ id: "o1", text: "plays" }, { id: "o2", text: "play" }],
  });
  const choice = (taskId = "tc") => taskDto(taskId, { kind: "lesson_choice", instructionPl: "Wybierz", stem: "He ___.", options: [{ id: "o1", text: "goes" }] });
  const flush = () => vi.advanceTimersByTimeAsync(0);
  type Play = { url: string; onStarted?: (durationMs: number | null) => void; resolve: () => void; reject: (error: unknown) => void };

  /** Kontroler z odtwarzaczem, którego start, koniec i błąd steruje test. */
  async function startListen(state: ApiState, task: TaskDto, mode: "training" | "mock_test" = "training") {
    state.tasks = [task];
    const harness = makeHarness(state);
    const plays: Play[] = [];
    vi.spyOn(harness.media.player, "play").mockImplementation((url, onStarted) => new Promise<void>((resolve, reject) => {
      harness.media.playUrls.push(url);
      plays.push({ url, ...(onStarted ? { onStarted } : {}), resolve, reject });
    }));
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    if (mode === "mock_test") {
      await harness.controller.startMockTest(DECK.deckId);
      await harness.controller.beginMockTest();
    } else {
      await harness.controller.startLearning(DECK.deckId);
    }
    await flush();
    return { ...harness, plays };
  }

  const screenOf = (harness: { controller: LearningSessionController }) => harness.controller.getScreen() as LearningScreen;
  const stimulusOf = (harness: { controller: LearningSessionController }) => screenOf(harness).listenStimulus;

  it("po wyświetleniu autoryzuje raz i odtwarza zdanie; opcje otwiera dopiero koniec odsłuchu", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      const harness = await startListen(state, listen());
      expect(state.disclosures).toEqual([{ taskId: "tl", kind: "audio" }]);
      expect(harness.plays.map((play) => play.url)).toEqual([STIMULUS_URL]);
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "pending", playing: false });
      harness.plays[0]!.onStarted?.(3_000);
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "pending", playing: true });
      harness.plays[0]!.resolve();
      await flush();
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "open", playing: false });
      expect(screenOf(harness)).toMatchObject({ error: null, offline: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it("powtórka w połowie nie odblokowuje opcji — dopiero koniec drugiego odsłuchu", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      const harness = await startListen(state, listen());
      harness.plays[0]!.onStarted?.(3_000);
      void harness.controller.playTaskAudio();
      await flush();
      expect(state.disclosures).toHaveLength(2);
      expect(harness.plays).toHaveLength(2);
      // przerwane odtwarzanie rozstrzyga się jak koniec — nie może otworzyć opcji
      harness.plays[0]!.resolve();
      await flush();
      expect(stimulusOf(harness)?.state).toBe("pending");
      // zapas pierwszego odsłuchu (3000 + 1000 ms) nie działa po przerwaniu
      await vi.advanceTimersByTimeAsync(4_500);
      expect(stimulusOf(harness)?.state).toBe("pending");
      harness.plays[1]!.onStarted?.(3_000);
      expect(stimulusOf(harness)).toMatchObject({ state: "pending", playing: true });
      harness.plays[1]!.resolve();
      await flush();
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "open", playing: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it("bez zdarzenia końca otwiera opcje po długości nagrania + 1 s", async () => {
    vi.useFakeTimers();
    try {
      const harness = await startListen(baseState(), listen());
      harness.plays[0]!.onStarted?.(3_000);
      await vi.advanceTimersByTimeAsync(3_999);
      expect(stimulusOf(harness)?.state).toBe("pending");
      await vi.advanceTimersByTimeAsync(1);
      expect(stimulusOf(harness)?.state).toBe("open");
    } finally {
      vi.useRealTimers();
    }
  });

  it("bez znanej długości nagrania zapas wynosi 8 s", async () => {
    vi.useFakeTimers();
    try {
      const harness = await startListen(baseState(), listen());
      harness.plays[0]!.onStarted?.(null);
      await vi.advanceTimersByTimeAsync(7_999);
      expect(stimulusOf(harness)?.state).toBe("pending");
      await vi.advanceTimersByTimeAsync(1);
      expect(stimulusOf(harness)?.state).toBe("open");
    } finally {
      vi.useRealTimers();
    }
  });

  it("autoryzacja wisząca 6 s daje „unavailable” (Pomiń), a przycisk nadal działa", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      let release!: () => void;
      state.disclosureGate = new Promise<void>((resolve) => { release = resolve; });
      const harness = await startListen(state, listen());
      await vi.advanceTimersByTimeAsync(5_999);
      expect(stimulusOf(harness)?.state).toBe("pending");
      await vi.advanceTimersByTimeAsync(1);
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "unavailable", playing: false });
      expect(screenOf(harness)).toMatchObject({ error: null, offline: false });
      expect(screenOf(harness).taskAudioError ?? null).toBeNull();
      // ręczna powtórka: nowa autoryzacja; spóźniona pierwsza nic nie odtwarza
      void harness.controller.playListenStimulus();
      await flush();
      expect(state.disclosures).toHaveLength(2);
      release();
      await flush();
      expect(harness.plays).toHaveLength(1);
      harness.plays[0]!.onStarted?.(2_000);
      harness.plays[0]!.resolve();
      await flush();
      expect(stimulusOf(harness)?.state).toBe("open");
    } finally {
      vi.useRealTimers();
    }
  });

  it("spóźniona autoryzacja po „Pomiń”: zablokowane autoodtwarzanie nie cofa do „blocked”, udane otwiera opcje", async () => {
    for (const outcome of ["blocked", "played"] as const) {
      vi.useFakeTimers();
      try {
        const state = baseState();
        let release!: () => void;
        state.disclosureGate = new Promise<void>((resolve) => { release = resolve; });
        const harness = await startListen(state, listen());
        await vi.advanceTimersByTimeAsync(6_000);
        expect(stimulusOf(harness)?.state, outcome).toBe("unavailable");
        release();
        await flush();
        expect(harness.plays, outcome).toHaveLength(1);
        if (outcome === "blocked") {
          harness.plays[0]!.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
          await flush();
          // „Pomiń” zostaje — licznik już wygasł, więc powrót do „blocked” nie miałby wyjścia.
          expect(stimulusOf(harness), outcome).toEqual({ taskId: "tl", state: "unavailable", playing: false });
          await vi.advanceTimersByTimeAsync(10_000);
          expect(stimulusOf(harness)?.state, outcome).toBe("unavailable");
        } else {
          harness.plays[0]!.onStarted?.(2_000);
          harness.plays[0]!.resolve();
          await flush();
          expect(stimulusOf(harness)?.state, outcome).toBe("open");
        }
      } finally {
        vi.useRealTimers();
      }
    }
  });

  it("NotAllowedError daje „blocked”; ręczne naciśnięcie odtwarza i otwiera opcje", async () => {
    vi.useFakeTimers();
    try {
      const harness = await startListen(baseState(), listen());
      harness.plays[0]!.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
      await flush();
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "blocked", playing: false });
      expect(screenOf(harness).taskAudioError ?? null).toBeNull();
      expect(screenOf(harness).error).toBeNull();
      void harness.controller.playTaskAudio();
      await flush();
      expect(stimulusOf(harness)?.state).toBe("pending");
      harness.plays[1]!.onStarted?.(2_000);
      harness.plays[1]!.resolve();
      await flush();
      expect(stimulusOf(harness)?.state).toBe("open");
    } finally {
      vi.useRealTimers();
    }
  });

  it("„blocked” bez naciśnięcia: po 6 s od żądania „unavailable” (Pomiń), przycisk nadal działa", async () => {
    vi.useFakeTimers();
    try {
      const harness = await startListen(baseState(), listen());
      harness.plays[0]!.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
      await flush();
      await vi.advanceTimersByTimeAsync(5_900);
      expect(stimulusOf(harness)?.state).toBe("blocked");
      await vi.advanceTimersByTimeAsync(100);
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "unavailable", playing: false });
      expect(screenOf(harness).taskAudioError ?? null).toBeNull();
      void harness.controller.playListenStimulus();
      await flush();
      harness.plays[1]!.onStarted?.(2_000);
      harness.plays[1]!.resolve();
      await flush();
      expect(stimulusOf(harness)?.state).toBe("open");
    } finally {
      vi.useRealTimers();
    }
  });

  it("ręczne naciśnięcie zablokowane przez przeglądarkę: „unavailable” (Pomiń) i widoczny komunikat, bez pętli „blocked”", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      const harness = await startListen(state, listen());
      harness.plays[0]!.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
      await flush();
      expect(stimulusOf(harness)?.state).toBe("blocked");
      void harness.controller.playListenStimulus();
      await flush();
      harness.plays[1]!.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
      await flush();
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "unavailable", playing: false });
      expect(screenOf(harness)).toMatchObject({ error: null, offline: false, taskAudioError: "blocked" });
      // „Pomiń” wysyła pominięcie i gasi komunikat o nagraniu (feedback nie niesie starego błędu).
      state.attempts = [attemptDto({ taskId: "tl", modality: "skip", taskState: "answered", feedback: { kind: "not_assessed" } })];
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      vi.spyOn(harness.api, "submitAnswer").mockImplementation(async (input) => { await gate; return makeApi(harness.state).submitAnswer(input); });
      const pending = harness.controller.skip();
      await flush();
      // komunikat gaśnie już przy wysłaniu (tylko w „Posłuchaj i wybierz”), przed werdyktem
      expect(screenOf(harness)).toMatchObject({ busy: true });
      expect(screenOf(harness).taskAudioError ?? null).toBeNull();
      release();
      await pending;
      await flush();
      expect(state.submissions).toMatchObject([{ taskId: "tl", modality: "skip" }]);
      expect(screenOf(harness).taskAudioError ?? null).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("odmowa autoryzacji (409) przy autoodtwarzaniu: „unavailable” bez ekranu błędu; ręczna — widoczny komunikat", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      state.disclosureError = new KidApiError("conflict", false);
      const harness = await startListen(state, listen());
      expect(harness.plays).toEqual([]);
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "unavailable", playing: false });
      expect(screenOf(harness)).toMatchObject({ error: null, offline: false, busy: false });
      expect(screenOf(harness).taskAudioError ?? null).toBeNull();
      await harness.controller.playTaskAudio();
      await flush();
      expect(stimulusOf(harness)?.state).toBe("unavailable");
      expect(screenOf(harness)).toMatchObject({ error: null, taskAudioError: "failed" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("błąd pliku przy autoodtwarzaniu jest cichy, ręczny daje komunikat", async () => {
    vi.useFakeTimers();
    try {
      const harness = await startListen(baseState(), listen());
      harness.plays[0]!.reject(new Error("decode failed"));
      await flush();
      expect(stimulusOf(harness)?.state).toBe("unavailable");
      expect(screenOf(harness).taskAudioError ?? null).toBeNull();
      void harness.controller.playListenStimulus();
      await flush();
      harness.plays[1]!.reject(new Error("decode failed"));
      await flush();
      expect(stimulusOf(harness)?.state).toBe("unavailable");
      expect(screenOf(harness).taskAudioError).toBe("failed");
    } finally {
      vi.useRealTimers();
    }
  });

  it("błąd sieci idzie ścieżką offline; ponowienie nie autoodtwarza i zostawia zadanie", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      state.disclosureError = new TypeError("fetch failed");
      const harness = await startListen(state, listen());
      expect(screenOf(harness)).toMatchObject({ offline: true, task: { taskId: "tl" } });
      expect(stimulusOf(harness)?.state).toBe("pending");
      state.disclosureError = undefined;
      const nextTaskCalls = state.nextTaskCalls;
      await harness.controller.retry();
      await flush();
      expect(screenOf(harness)).toMatchObject({ offline: false, busy: false, task: { taskId: "tl" } });
      expect(state.disclosures).toHaveLength(1);
      expect(state.nextTaskCalls).toBe(nextTaskCalls);
      expect(harness.plays).toEqual([]);
      // Bez odsłuchu po powrocie: status i wyróżniony głośnik zamiast cichego „pending”.
      expect(stimulusOf(harness)?.state).toBe("blocked");
    } finally {
      vi.useRealTimers();
    }
  });

  it("po powrocie z offline (markOffline → retry) bez ponownego autoodtwarzania; stan bodźca zostaje", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      const harness = await startListen(state, listen());
      const nextTaskCalls = state.nextTaskCalls;
      // offline w trakcie autoodtwarzania: przerwane odtwarzanie nie otwiera opcji
      harness.plays[0]!.onStarted?.(3_000);
      harness.controller.markOffline();
      harness.plays[0]!.resolve();
      await harness.controller.retry();
      await flush();
      expect(screenOf(harness)).toMatchObject({ offline: false, busy: false, task: { taskId: "tl" } });
      // Bodziec nieotwarty: „blocked” (status + wyróżniony głośnik), po 6 s „Pomiń”.
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "blocked", playing: false });
      await vi.advanceTimersByTimeAsync(5_900);
      expect(stimulusOf(harness)?.state).toBe("blocked");
      await vi.advanceTimersByTimeAsync(100);
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "unavailable", playing: false });
      expect(state.disclosures).toHaveLength(1);
      expect(state.nextTaskCalls).toBe(nextTaskCalls);
      expect(harness.plays).toHaveLength(1);
      // ręczne odsłuchanie otwiera opcje; kolejne offline → retry ich nie resetuje
      void harness.controller.playListenStimulus();
      await flush();
      harness.plays[1]!.onStarted?.(2_000);
      harness.plays[1]!.resolve();
      await flush();
      expect(stimulusOf(harness)?.state).toBe("open");
      harness.controller.markOffline();
      await harness.controller.retry();
      await flush();
      expect(screenOf(harness)).toMatchObject({ offline: false, task: { taskId: "tl" } });
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "open", playing: false });
      expect(state.disclosures).toHaveLength(2);
      expect(state.nextTaskCalls).toBe(nextTaskCalls);
      expect(harness.plays).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("przerwany odsłuch (potwierdzenie końca, tło, blur) przechodzi w „blocked”, a po 6 s w „Pomiń”", async () => {
    for (const interrupt of ["endConfirm", "background", "blur"] as const) {
      vi.useFakeTimers();
      try {
        const harness = await startListen(baseState(), listen());
        harness.plays[0]!.onStarted?.(3_000);
        if (interrupt === "endConfirm") harness.controller.holdForEndConfirm();
        else harness.controller.pauseActivity(interrupt);
        harness.plays[0]!.resolve();
        await flush();
        // Przerwanie nie otwiera opcji i nie zostawia cichego „pending” bez wyjścia.
        expect(stimulusOf(harness), interrupt).toEqual({ taskId: "tl", state: "blocked", playing: false });
        if (interrupt === "endConfirm") harness.controller.releaseEndConfirm();
        await vi.advanceTimersByTimeAsync(5_900);
        expect(stimulusOf(harness)?.state, interrupt).toBe("blocked");
        await vi.advanceTimersByTimeAsync(100);
        expect(stimulusOf(harness)?.state, interrupt).toBe("unavailable");
        expect(harness.plays, interrupt).toHaveLength(1);
      } finally {
        vi.useRealTimers();
      }
    }
  });

  it("kolejne przerwanie bodźca już zablokowanego uzbraja „Pomiń” od nowa", async () => {
    for (const second of ["blur", "endConfirm", "offlineRetry"] as const) {
      vi.useFakeTimers();
      try {
        const harness = await startListen(baseState(), listen());
        // zablokowane autoodtwarzanie → „blocked” z licznikiem 6 s
        harness.plays[0]!.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
        await flush();
        expect(stimulusOf(harness)?.state, second).toBe("blocked");
        await vi.advanceTimersByTimeAsync(3_000);
        if (second === "blur") harness.controller.pauseActivity("blur");
        else if (second === "endConfirm") {
          harness.controller.holdForEndConfirm();
          harness.controller.releaseEndConfirm();
        } else {
          harness.controller.markOffline();
          await harness.controller.retry();
        }
        await flush();
        expect(stimulusOf(harness)?.state, second).toBe("blocked");
        // licznik liczy od przerwania, nie zostaje skasowany
        await vi.advanceTimersByTimeAsync(5_900);
        expect(stimulusOf(harness)?.state, second).toBe("blocked");
        await vi.advanceTimersByTimeAsync(100);
        expect(stimulusOf(harness)?.state, second).toBe("unavailable");
      } finally {
        vi.useRealTimers();
      }
    }
  });

  it("przerwanie nie rusza bodźca otwartego ani pauzy offline", async () => {
    vi.useFakeTimers();
    try {
      const harness = await startListen(baseState(), listen());
      // pauza offline ma własne wznowienie (#listenResume po „Spróbuj ponownie”)
      harness.controller.pauseActivity("offline");
      await flush();
      expect(stimulusOf(harness)?.state).toBe("pending");
      void harness.controller.playListenStimulus();
      await flush();
      harness.plays[1]!.onStarted?.(2_000);
      harness.plays[1]!.resolve();
      await flush();
      expect(stimulusOf(harness)?.state).toBe("open");
      harness.controller.holdForEndConfirm();
      harness.controller.pauseActivity("blur");
      await flush();
      expect(stimulusOf(harness)?.state).toBe("open");
    } finally {
      vi.useRealTimers();
    }
  });

  it("zadanie listen z prefetchu po „Dalej” dostaje dokładnie jedną autoryzację", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      state.attempts = [attemptDto({ taskId: "tl", modality: "choice", taskState: "answered", feedback: { kind: "great" } })];
      const harness = await startListen(state, listen("tl"));
      harness.plays[0]!.onStarted?.(2_000);
      harness.plays[0]!.resolve();
      await flush();
      state.tasks = [listen("tl2")];
      await harness.controller.answerChoice("o1");
      await flush();
      // następne zadanie pobrane w tle przy feedbacku — jeszcze bez autoryzacji
      expect(state.tasks).toEqual([]);
      expect(state.disclosures).toEqual([{ taskId: "tl", kind: "audio" }]);
      const nextTaskCalls = state.nextTaskCalls;
      await harness.controller.continueLearning();
      await flush();
      expect(state.nextTaskCalls).toBe(nextTaskCalls);
      expect(screenOf(harness)).toMatchObject({ task: { taskId: "tl2" }, listenStimulus: { taskId: "tl2", state: "pending", playing: false } });
      expect(state.disclosures).toEqual([{ taskId: "tl", kind: "audio" }, { taskId: "tl2", kind: "audio" }]);
      expect(harness.plays).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("zadanie wczytane pod otwartym „Koniec” nie gra samo, a po powrocie da się je posłuchać i pominąć", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      state.attempts = [attemptDto({ taskId: "tl", modality: "choice", taskState: "answered", feedback: { kind: "great" } })];
      const harness = await startListen(state, listen("tl"));
      harness.plays[0]!.onStarted?.(2_000);
      harness.plays[0]!.resolve();
      await flush();
      state.tasks = [listen("tl2")];
      await harness.controller.answerChoice("o1");
      await flush();
      const loading = harness.controller.continueLearning();
      harness.controller.holdForEndConfirm();
      await loading;
      await flush();
      expect(screenOf(harness)).toMatchObject({ task: { taskId: "tl2" }, listenStimulus: { taskId: "tl2", state: "blocked", playing: false } });
      expect(state.disclosures).toHaveLength(1);
      expect(harness.plays).toHaveLength(1);
      harness.controller.releaseEndConfirm();
      await vi.advanceTimersByTimeAsync(6_000);
      expect(stimulusOf(harness)?.state).toBe("unavailable");
      void harness.controller.playListenStimulus();
      await flush();
      harness.plays[1]!.onStarted?.(2_000);
      harness.plays[1]!.resolve();
      await flush();
      expect(stimulusOf(harness)?.state).toBe("open");
    } finally {
      vi.useRealTimers();
    }
  });

  it("w trakcie autoryzacji nie da się odpowiedzieć, a spóźniona autoryzacja po zmianie zadania nic nie odtwarza", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      let release!: () => void;
      state.disclosureGate = new Promise<void>((resolve) => { release = resolve; });
      const harness = await startListen(state, listen());
      expect(stimulusOf(harness)?.state).toBe("pending");
      await harness.controller.answerChoice("o1");
      expect(state.submissions).toEqual([]);
      state.tasks = [choice()];
      await harness.controller.skip();
      expect(state.submissions).toMatchObject([{ taskId: "tl", modality: "skip" }]);
      expect(screenOf(harness)).toMatchObject({ task: { taskId: "tc" }, listenStimulus: null });
      release();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(harness.plays).toEqual([]);
      expect(state.disclosures).toHaveLength(1);
      expect(screenOf(harness)).toMatchObject({ task: { taskId: "tc" }, listenStimulus: null, error: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it("zmiana zadania gasi odtwarzanie i stopery poprzedniego — nowe zadanie czeka na własny odsłuch", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      const harness = await startListen(state, listen("tl"));
      harness.plays[0]!.onStarted?.(3_000);
      state.tasks = [listen("tl2")];
      await harness.controller.skip();
      await flush();
      expect(screenOf(harness)).toMatchObject({ task: { taskId: "tl2" }, listenStimulus: { taskId: "tl2", state: "pending" } });
      expect(state.disclosures).toEqual([{ taskId: "tl", kind: "audio" }, { taskId: "tl2", kind: "audio" }]);
      // stoper zapasu poprzedniego zadania (4000 ms) nie otwiera nowego
      harness.plays[0]!.resolve();
      await vi.advanceTimersByTimeAsync(4_500);
      expect(stimulusOf(harness)).toMatchObject({ taskId: "tl2", state: "pending" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("stan „open” zostaje po nieocenionej próbie; odczyt zdania po odpowiedzi pokazuje odtwarzanie", async () => {
    vi.useFakeTimers();
    try {
      const state = baseState();
      state.attempts = [
        attemptDto({ taskId: "tl", modality: "choice", taskState: "issued", feedback: { kind: "not_assessed" } }),
        attemptDto({ taskId: "tl", modality: "choice", taskState: "answered", feedback: { kind: "great", correctAudioAssetId: SENTENCE } }),
      ];
      const harness = await startListen(state, listen());
      harness.plays[0]!.onStarted?.(2_000);
      harness.plays[0]!.resolve();
      await flush();
      await harness.controller.answerChoice("o1");
      await harness.controller.continueLearning();
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "open", playing: false });
      await harness.controller.answerChoice("o1");
      await flush();
      expect(state.submissions).toHaveLength(2);
      // automatyczny odczyt zdania z feedbacku (bez nowej autoryzacji bodźca); drugą zgodę wziął odsłuch
      // przy drugiej próbie, który szybka odpowiedź uprzedziła
      expect(harness.plays.map((play) => play.url)).toEqual([STIMULUS_URL, SENTENCE_URL]);
      expect(state.disclosures).toHaveLength(2);
      harness.plays[1]!.onStarted?.(2_000);
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "open", playing: true });
      harness.plays[1]!.resolve();
      await flush();
      expect(stimulusOf(harness)).toEqual({ taskId: "tl", state: "open", playing: false });
      // po odpowiedzi przycisk bodźca nie autoryzuje ponownie
      await harness.controller.playListenStimulus();
      expect(state.disclosures).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("bez autoodtwarzania w kartkówce, przy pendingAttemptId i w zwykłym wyborze", async () => {
    vi.useFakeTimers();
    try {
      const mock = baseState();
      const mockHarness = await startListen(mock, listen(), "mock_test");
      expect(screenOf(mockHarness)).toMatchObject({ task: { taskId: "tl" }, session: { mode: "mock_test" } });
      expect(mock.disclosures).toEqual([]);
      expect(mockHarness.plays).toEqual([]);

      const pending = baseState();
      const harness = await startListen(pending, { ...listen(), pendingAttemptId: "99999999-9999-4999-8999-999999999999" });
      expect(pending.disclosures).toEqual([]);
      expect(harness.plays).toEqual([]);

      const plain = baseState();
      const choiceHarness = await startListen(plain, choice());
      expect(screenOf(choiceHarness)).toMatchObject({ task: { taskId: "tc" } });
      expect(stimulusOf(choiceHarness) ?? null).toBeNull();
      expect(plain.disclosures).toEqual([]);
      expect(choiceHarness.plays).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("LearningSessionController — historyjka lekcji (lesson_story)", () => {
  const storyPrompt = (questionAudioAssetId?: string): TaskDto["prompt"] => ({
    kind: "lesson_story",
    story: { sentences: ["Sam has a red bike.", "He rides it to school."] },
    contentLocale: "en-GB",
    ...(questionAudioAssetId === undefined ? {} : { questionAudioAssetId }),
  });
  const storyTask = (taskId = "ts", questionAudioAssetId: string | null = "asset-story") =>
    taskDto(taskId, storyPrompt(questionAudioAssetId ?? undefined), 0);

  it("autoplays the story once after the pane mounts and stays silent on failure", async () => {
    const harness = await startAtTask(baseState(), storyTask());
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Nic nie gra przed zamontowaniem panelu.
    expect(harness.media.playUrls).toEqual([]);
    // Obce zadanie: bez odtworzenia.
    await harness.controller.autoPlayStoryAudio("other");
    expect(harness.media.playUrls).toEqual([]);
    // Zablokowane autoodtwarzanie: cicho, bez komunikatu i bez błędu ekranu.
    harness.media.rejectNextPlays = 1;
    await harness.controller.autoPlayStoryAudio("ts");
    await harness.controller.autoPlayStoryAudio("ts");
    expect(harness.media.playUrls).toEqual(["https://media.test/asset-story"]);
    expect(harness.controller.getScreen()).toMatchObject({ kind: "learning", error: null, offline: false, busy: false, storyAudioPlaying: null });
    expect((harness.controller.getScreen() as LearningScreen).questionAudioError ?? false).toBe(false);
    expect(harness.state.disclosures).toHaveLength(0);

    // Błąd sieci przy pliku też jest cichy: bez trybu offline.
    const network = await startAtTask(baseState(), storyTask());
    vi.spyOn(network.media.player, "play").mockRejectedValueOnce(new TypeError("fetch failed"));
    await network.controller.autoPlayStoryAudio("ts");
    expect(network.controller.getScreen()).toMatchObject({ kind: "learning", error: null, offline: false, storyAudioPlaying: null });
    expect((network.controller.getScreen() as LearningScreen).questionAudioError ?? false).toBe(false);

    // Bez nagrania nic nie gra; inny typ zadania też nie.
    const silent = await startAtTask(baseState(), storyTask("ts", null));
    await silent.controller.autoPlayStoryAudio("ts");
    expect(silent.media.playUrls).toEqual([]);
    const card = await startAtTask(baseState(), taskDto("tc", { kind: "lesson_card", card: { title: "Reguła", body: "Dodaj -s", examples: [] }, questionAudioAssetId: "asset-card" }));
    await card.controller.autoPlayStoryAudio("tc");
    expect(card.media.playUrls).toEqual([]);
  });

  it("autoplay waits while the end confirmation is open and does not latch", async () => {
    const harness = await startAtTask(baseState(), storyTask());
    harness.controller.holdForEndConfirm();
    await harness.controller.autoPlayStoryAudio("ts");
    expect(harness.media.playUrls).toEqual([]);
    expect(harness.controller.getScreen()).toMatchObject({ storyAudioPlaying: null });
    // Po zamknięciu potwierdzenia kolejne zamontowanie panelu nadal odtwarza — raz.
    harness.controller.releaseEndConfirm();
    await harness.controller.autoPlayStoryAudio("ts");
    await harness.controller.autoPlayStoryAudio("ts");
    expect(harness.media.playUrls).toEqual(["https://media.test/asset-story"]);
  });

  it("story playback state is set while autoplay runs and cleared after it", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const harness = await startAtTask(baseState(), storyTask(), { playGate: gate });
    expect((harness.controller.getScreen() as LearningScreen).storyAudioPlaying ?? null).toBeNull();
    const playing = harness.controller.autoPlayStoryAudio("ts");
    expect(harness.controller.getScreen()).toMatchObject({ storyAudioPlaying: "ts" });
    release();
    await playing;
    expect(harness.controller.getScreen()).toMatchObject({ storyAudioPlaying: null });
    // Zatrzask: kolejne zamontowanie tego samego zadania już nie gra.
    await harness.controller.autoPlayStoryAudio("ts");
    expect(harness.media.playUrls).toEqual(["https://media.test/asset-story"]);
  });

  it("a manual listen during autoplay takes over and clears the story playback state", async () => {
    const harness = await startAtTask(baseState(), storyTask(), { playGate: new Promise<void>(() => {}) });
    const auto = harness.controller.autoPlayStoryAudio("ts");
    expect(harness.controller.getScreen()).toMatchObject({ storyAudioPlaying: "ts" });
    void harness.controller.playQuestionAudio();
    expect(harness.controller.getScreen()).toMatchObject({ storyAudioPlaying: null });
    await auto;
    // Spóźniony koniec przerwanego autoodtwarzania nie rusza stanu nowego odsłuchu.
    expect(harness.controller.getScreen()).toMatchObject({ storyAudioPlaying: null, questionAudioError: false });
    expect(harness.media.playUrls).toEqual(["https://media.test/asset-story", "https://media.test/asset-story"]);
  });

  it("next stops story playback", async () => {
    const harness = await startAtTask(baseState(), storyTask(), { playGate: new Promise<void>(() => {}) });
    const playing = harness.controller.autoPlayStoryAudio("ts");
    expect(harness.controller.getScreen()).toMatchObject({ storyAudioPlaying: "ts" });
    let releaseCompletion!: () => void;
    const completionGate = new Promise<void>((resolve) => { releaseCompletion = resolve; });
    const completion = vi.spyOn(harness.api, "completePresentation").mockImplementation(async (taskId) => {
      await completionGate;
      return makeApi(harness.state).completePresentation(taskId);
    });
    const stopsBefore = harness.media.stops;
    const advancing = harness.controller.completePresentation();
    expect(harness.media.stops).toBeGreaterThan(stopsBefore);
    expect(harness.controller.getScreen()).toMatchObject({ storyAudioPlaying: null });
    expect(completion).toHaveBeenCalledWith("ts");
    releaseCompletion();
    await advancing;
    await playing;
    expect(harness.state.presentations).toEqual(["ts"]);
  });

  it("completePresentation accepts lesson_story", async () => {
    const harness = await startAtTask(baseState(), storyTask("ts", null));
    await harness.controller.completePresentation();
    expect(harness.state.presentations).toEqual(["ts"]);
  });

  it("remainingFor hides the banner at zero and shows 1–3", async () => {
    const harness = await startAtTask(baseState(), storyTask());
    const choice = (remaining: number) => taskDto("tq", { kind: "lesson_choice", instructionPl: "Wybierz", stem: "He ___.", options: [{ id: "o1", text: "goes" }] }, remaining);
    expect(harness.controller.remainingFor(choice(0))).toBeNull();
    expect(harness.controller.remainingFor(storyTask())).toBeNull();
    expect(harness.controller.remainingFor(choice(1))).toBe(1);
    expect(harness.controller.remainingFor(choice(2))).toBe(2);
    expect(harness.controller.remainingFor(choice(3))).toBe(3);
    expect(harness.controller.remainingFor(choice(4))).toBeNull();
    expect(harness.controller.remainingFor(null)).toBeNull();
  });

  it("remainingFor counts remaining screens when the server knows them (#392)", async () => {
    const harness = await startAtTask(baseState(), storyTask());
    const exposure = { ...taskDto("te", { kind: "lesson_choice", instructionPl: "Wybierz", stem: "He ___.", options: [{ id: "o1", text: "goes" }] }, 2), remainingScreens: 4 };
    expect(harness.controller.remainingFor(exposure)).toBeNull();
    expect(harness.controller.remainingFor({ ...exposure, remainingScreens: 3 })).toBe(3);
    expect(harness.controller.remainingFor({ ...exposure, remainingAssessed: 5, remainingScreens: 1 })).toBe(1);
  });
});

describe("LearningSessionController — głos dla dziecka, które jeszcze nie czyta", () => {
  const flush = () => vi.advanceTimersByTimeAsync(0);
  const NON_READER: KidProfileDto = { ...PROFILE_A, canRead: false };
  const PICTURE_DECK: KidDeckDto = { ...DECK, vocabularyFormat: "picture" };
  const WORD = "99999999-9999-4999-8999-999999999999";
  const red = { kind: "color" as const, color: "#ff0000" };
  const exposure = (taskId: string) => taskDto(taskId, { kind: "picture_exposure", visual: red, audioAssetId: "model" });
  const listening = (taskId: string) => taskDto(taskId, { kind: "picture_listening", audioAssetId: "model", options: [{ id: "o1", labelPl: "czerwony", visual: red }, { id: "o2", labelPl: "drugi", visual: red }] });
  const recognition = (taskId: string) => taskDto(taskId, { kind: "picture_recognition", visual: red, source: "czerwony", options: [{ id: "o1", text: "red" }, { id: "o2", text: "blue" }] });
  const speech = (taskId: string) => taskDto(taskId, { kind: "picture_speech", visual: red, audioAssetId: "model" });
  const recall = (taskId: string) => taskDto(taskId, { kind: "picture_recall", visual: red });
  const blockedError = () => Object.assign(new Error("blocked"), { name: "NotAllowedError" });
  type Play = { name: string; settled: boolean; start: () => void; resolve: () => void; reject: (error: unknown) => void };

  /** Kontroler z odtwarzaczem sterowanym przez test; `stop()` kończy odtwarzanie tak samo jak koniec pliku. */
  function voiceHarness(state: ApiState, options: Parameters<typeof makeHarness>[1] = {}, missing: string[] = []) {
    const harness = makeHarness(state, options);
    const asset = (key: string) => [key, `voice:${key}`] as const;
    const known = (keys: readonly string[]) => Object.fromEntries(keys.filter((key) => !missing.includes(key)).map(asset));
    vi.spyOn(harness.api, "readUiAudio").mockResolvedValue({
      ready: true, assets: known(UiAudioKeySchema.options), extraAssets: known(UiAudioExtraKeySchema.options),
    });
    const plays: Play[] = [];
    vi.spyOn(harness.media.player, "play").mockImplementation((url, onStarted) => new Promise<void>((resolve, reject) => {
      const play: Play = {
        name: url.slice("https://media.test/".length), settled: false, start: () => onStarted?.(1_000),
        resolve: () => { play.settled = true; resolve(); }, reject: (error) => { play.settled = true; reject(error); },
      };
      plays.push(play);
    }));
    vi.spyOn(harness.media.player, "stop").mockImplementation(() => { for (const play of plays) if (!play.settled) play.resolve(); });
    const names = () => plays.map((play) => play.name);
    const last = () => plays.at(-1)!;
    const finish = async () => { last().start(); last().resolve(); await flush(); };
    const screen = () => harness.controller.getScreen() as LearningScreen;
    return { ...harness, plays, names, last, finish, screen };
  }

  async function atTask(tasks: TaskDto[], { state = baseState(), reader = false, mic = false, missing = [], taskBudget, ...options }: { state?: ApiState; reader?: boolean; mic?: boolean; missing?: string[]; taskBudget?: number } & Parameters<typeof makeHarness>[1] = {}) {
    state.profiles = [reader ? PROFILE_A : NON_READER];
    state.decks = [PICTURE_DECK];
    state.tasks = tasks;
    const harness = voiceHarness(state, options, missing);
    if (taskBudget !== undefined) {
      const start = harness.api.startSession.bind(harness.api);
      vi.spyOn(harness.api, "startSession").mockImplementation(async (...args) => ({ ...(await start(...args)), taskBudget }));
    }
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    if (mic) await harness.controller.setMicrophone(true);
    await harness.controller.startLearning(DECK.deckId);
    await flush();
    harness.plays.length = 0;
    return harness;
  }

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("polecenie gra samo tylko przy pierwszym zadaniu danego typu, a po nim wzorzec", async () => {
    const state = baseState();
    const harness = await atTask([exposure("t1"), exposure("t2"), listening("t3")], { state });
    // Bez zamontowanego panelu nic nie gra: głos nie może wyprzedzić obrazka.
    expect(harness.names()).toEqual([]);
    void harness.controller.presentTask("t1");
    void harness.controller.presentTask("t1");
    await flush();
    expect(harness.names()).toEqual(["voice:exposure"]);
    await harness.finish();
    expect(harness.names()).toEqual(["voice:exposure", "model"]);
    await harness.finish();
    await harness.controller.completePresentation();
    harness.plays.length = 0;
    void harness.controller.presentTask("t2");
    await flush();
    expect(harness.names()).toEqual(["model"]);
    await harness.controller.completePresentation();
    harness.plays.length = 0;
    void harness.controller.presentTask("t3");
    await flush();
    await harness.finish();
    expect(harness.names()).toEqual(["voice:listening", "model"]);
  });

  it("w następnej sesji polecenie gra od nowa", async () => {
    const harness = await atTask([exposure("t1")]);
    void harness.controller.presentTask("t1");
    await flush();
    await harness.finish();
    await harness.controller.endNow();
    await harness.controller.backToDecks();
    harness.state.tasks = [exposure("t9")];
    await harness.controller.startLearning(DECK.deckId);
    harness.plays.length = 0;
    void harness.controller.presentTask("t9");
    await flush();
    expect(harness.names()).toEqual(["voice:exposure"]);
  });

  it("lista zestawów i podsumowanie odzywają się raz po wejściu, wybór profilu wcale", async () => {
    const state = baseState();
    state.profiles = [NON_READER, PROFILE_B];
    state.decks = [PICTURE_DECK];
    state.tasks = [recognition("t1")];
    const harness = voiceHarness(state);
    await harness.controller.start();
    await flush();
    expect(harness.names()).toEqual([]);
    await harness.controller.selectProfile(PROFILE_A.childId);
    await flush();
    await harness.controller.setMicrophone(true);
    await harness.controller.refreshProfiles();
    await flush();
    expect(harness.names()).toEqual(["voice:deck_select"]);
    await harness.controller.startLearning(DECK.deckId);
    expect(harness.plays.every((play) => play.settled)).toBe(true);
    harness.plays.length = 0;
    await harness.controller.endNow();
    await harness.controller.refreshProfiles();
    await flush();
    expect(harness.controller.getScreen().kind).toBe("summary");
    expect(harness.names()).toEqual(["voice:summary"]);
  });

  it("pusta lista prosi o zestaw głosem; bez nagrania milczy bez błędu", async () => {
    for (const missing of [[], ["ask_parent_deck"]]) {
      const state = baseState();
      state.profiles = [NON_READER];
      state.decks = [];
      const harness = voiceHarness(state, {}, missing);
      await harness.controller.start();
      await harness.controller.selectProfile(PROFILE_A.childId);
      await flush();
      expect(harness.names()).toEqual(missing.length === 0 ? ["voice:ask_parent_deck"] : []);
      expect(harness.controller.hasGuidance("ask_parent_deck")).toBe(missing.length === 0);
    }
  });

  it("dziecko, które czyta, nie słyszy nic nowego", async () => {
    const state = baseState();
    state.profiles = [PROFILE_A];
    state.decks = [PICTURE_DECK];
    state.tasks = [recognition("t1"), listening("t2")];
    state.attempts = [attemptDto({ taskId: "t1", modality: "choice", feedback: { kind: "incorrect", correctText: "red", correctAudioAssetId: WORD } })];
    const harness = voiceHarness(state);
    await harness.controller.start();
    await harness.controller.selectProfile(PROFILE_A.childId);
    await harness.controller.startLearning(DECK.deckId);
    harness.controller.holdForEndConfirm();
    harness.controller.releaseEndConfirm();
    await harness.controller.answerChoice("o2");
    await harness.controller.continueLearning();
    await flush();
    expect(harness.screen().task?.taskId).toBe("t2");
    await harness.controller.endNow();
    await flush();
    expect(harness.controller.getScreen().kind).toBe("summary");
    // Samo słowo do usłyszenia, jak dotąd.
    expect(harness.names()).toEqual(["model"]);
  });

  it("nagrywanie startuje dopiero po poleceniu, a przerwane polecenie nie włącza mikrofonu", async () => {
    const harness = await atTask([speech("t1")], { mic: true });
    void harness.controller.presentTask("t1");
    await flush();
    expect(harness.names()).toEqual(["voice:speech"]);
    expect(harness.recorder.started).toBe(0);
    await harness.finish();
    expect(harness.recorder.started).toBe(1);

    const stopped = await atTask([speech("t1")], { mic: true });
    void stopped.controller.presentTask("t1");
    await flush();
    stopped.controller.holdForEndConfirm();
    await flush();
    stopped.controller.releaseEndConfirm();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stopped.recorder.started).toBe(0);
  });

  describe("głośnik i cisza przy automatycznym nagrywaniu", () => {
    const phase = (harness: Awaited<ReturnType<typeof atTask>>) => harness.screen().recordingPhase;
    /** Dziecko nieczytające dochodzi do nagrywania po poleceniu, czytające od razu. */
    async function listeningForWord(reader = false) {
      const harness = await atTask([speech("t1"), recognition("t2")], { mic: true, reader });
      if (reader) await harness.controller.autoCaptureSpeech();
      else {
        void harness.controller.presentTask("t1");
        await flush();
        await harness.finish();
      }
      expect(phase(harness)).toBe("recording");
      harness.plays.length = 0;
      return harness;
    }
    /** Próbki ciszy co 100 ms, jak z mikrofonu. */
    async function silence(harness: Awaited<ReturnType<typeof atTask>>, ms: number, level = 0) {
      for (let passed = 0; passed < ms; passed += 100) {
        await vi.advanceTimersByTimeAsync(100);
        harness.recorder.pushLevel(level);
      }
      await flush();
    }

    it.each([["czyta", true], ["nie czyta", false]] as const)("słowo w trakcie nagrywania: automat wraca po nim raz (%s)", async (_name, reader) => {
      const harness = await listeningForWord(reader);
      void harness.controller.playTaskAudio();
      await flush();
      expect(harness.names()).toEqual(["model"]);
      expect(harness.recorder.cancelled).toBe(1);
      expect(phase(harness)).toBe("idle");
      await harness.finish();
      expect(phase(harness)).toBe("recording");
      expect(harness.recorder.started).toBe(2);
      void harness.controller.playTaskAudio();
      await flush();
      await harness.finish();
      expect(phase(harness)).toBe("idle");
      expect(harness.recorder.started).toBe(2);
    });

    it.each(["słowo", "polecenie"] as const)("%s w trakcie polecenia: automat rusza po nim, także po dwóch dotknięciach", async (speaker) => {
      const harness = await atTask([speech("t1")], { mic: true });
      void harness.controller.presentTask("t1");
      await flush();
      const tap = () => void (speaker === "słowo" ? harness.controller.playTaskAudio() : harness.controller.playGuidance("speech"));
      tap();
      await flush();
      tap();
      await flush();
      expect(harness.recorder.started).toBe(0);
      await harness.finish();
      expect(phase(harness)).toBe("recording");
      expect(harness.recorder.started).toBe(1);
    });

    it.each(["end", "background", "record"] as const)("%s po dotknięciu głośnika: automat już nie wraca", async (action) => {
      const harness = await listeningForWord();
      void harness.controller.playTaskAudio();
      await flush();
      if (action === "end") { harness.controller.holdForEndConfirm(); harness.controller.releaseEndConfirm(); }
      if (action === "background") { harness.controller.pauseActivity("background"); harness.controller.resumeActivity(); }
      if (action === "record") { await harness.controller.startRecording(); harness.controller.cancelRecording(); }
      await flush();
      const started = harness.recorder.started;
      void harness.controller.playTaskAudio();
      await flush();
      await harness.finish();
      expect(harness.recorder.started).toBe(started);
      expect(phase(harness)).toBe("idle");
    });

    it("po 5 s ciszy polecenie gra raz przy zamkniętym mikrofonie, a na odpowiedź zostaje reszta limitu", async () => {
      const harness = await listeningForWord();
      expect(harness.media.lastRecorderOptions?.maxDurationMs).toBeUndefined();
      await silence(harness, 4_900);
      expect(harness.names()).toEqual([]);
      await silence(harness, 200);
      expect(harness.names()).toEqual(["voice:speech"]);
      expect(harness.recorder.cancelled).toBe(1);
      expect(harness.screen()).toMatchObject({ recordingPhase: "idle", recordingNotice: null });
      await harness.finish();
      expect(phase(harness)).toBe("recording");
      expect(harness.media.lastRecorderOptions?.maxDurationMs).toBe(9_500);
      await silence(harness, 9_000);
      expect(harness.names()).toEqual(["voice:speech"]);
      harness.recorder.hitLimit();
      await flush();
      expect(harness.names()).toEqual(["voice:speech", "voice:retry"]);
      expect(harness.state.speechSubmissions).toHaveLength(0);
    });

    it("dziecko, które mówi albo zaczyna mówić, nie słyszy polecenia", async () => {
      const spoken = await listeningForWord();
      await silence(spoken, 1_000);
      await silence(spoken, 300, 0.4);
      await silence(spoken, 1_000);
      await silence(spoken, 5_000, 0.06);
      expect(spoken.names()).toEqual([]);
      const starting = await listeningForWord();
      await silence(starting, 4_900);
      await silence(starting, 300, 0.4);
      expect(starting.names()).toEqual([]);
      expect(starting.recorder.cancelled).toBe(0);
    });

    it("po powtórzonym poleceniu słowo zapisuje się jak zwykle", async () => {
      const harness = await listeningForWord();
      await silence(harness, 5_000);
      await harness.finish();
      await silence(harness, 400, 0.4);
      await silence(harness, 1_300);
      expect(harness.state.speechSubmissions).toHaveLength(1);
    });

    it.each(["reader", "hands", "end", "missing"] as const)("cisza niczego nie powtarza albo nie wznawia: %s", async (reason) => {
      if (reason === "reader") {
        const harness = await listeningForWord(true);
        await silence(harness, 8_000);
        expect(harness.names()).toEqual([]);
        expect(phase(harness)).toBe("recording");
      } else if (reason === "hands") {
        const harness = await atTask([recall("t1")], { mic: true });
        await harness.controller.startRecording();
        harness.controller.finishRecordingOnSilence();
        harness.plays.length = 0;
        await silence(harness, 8_000);
        expect(harness.names()).toEqual([]);
        expect(phase(harness)).toBe("recording");
      } else if (reason === "end") {
        const harness = await listeningForWord();
        await silence(harness, 5_000);
        harness.controller.holdForEndConfirm();
        harness.controller.releaseEndConfirm();
        await flush();
        expect(harness.recorder.started).toBe(1);
      } else {
        const harness = await atTask([speech("t1")], { mic: true, missing: ["speech"] });
        void harness.controller.presentTask("t1");
        await flush();
        await silence(harness, 8_000);
        expect(harness.names()).toEqual([]);
        expect(phase(harness)).toBe("recording");
      }
    });
  });

  it.each(["answer", "guidance", "background", "leave", "end"] as const)("%s w trakcie polecenia ucisza głos i nic po nim nie gra", async (action) => {
    const harness = await atTask([recognition("t1")]);
    void harness.controller.presentTask("t1");
    await flush();
    expect(harness.names()).toEqual(["voice:recognition"]);
    const instruction = harness.last();
    if (action === "answer") void harness.controller.answerChoice("o1");
    if (action === "guidance") void harness.controller.playGuidance("recognition");
    if (action === "background") harness.controller.pauseActivity("background");
    if (action === "leave") harness.controller.teardown();
    if (action === "end") void harness.controller.endNow();
    expect(instruction.settled).toBe(true);
    await flush();
    expect(harness.names().slice(1)).toEqual({ answer: ["voice:correct"], guidance: ["voice:recognition"], background: [], leave: [], end: ["voice:summary"] }[action]);
  });

  it("powrót z tła gra sam wzorzec, bez powtarzania usłyszanego polecenia", async () => {
    const harness = await atTask([listening("t1")]);
    void harness.controller.presentTask("t1");
    await flush();
    harness.last().start();
    harness.controller.pauseActivity("background");
    await flush();
    expect(harness.names()).toEqual(["voice:listening"]);
    harness.state.tasks = [listening("t1")];
    harness.controller.resumeActivity();
    await harness.controller.refreshStep();
    await flush();
    expect(harness.names()).toEqual(["voice:listening", "model"]);
  });

  it("zadanie wczytane w tle milczy do powrotu", async () => {
    const harness = await atTask([exposure("t1")]);
    harness.controller.pauseActivity("background");
    void harness.controller.presentTask("t1");
    await flush();
    expect(harness.names()).toEqual([]);
  });

  it("zablokowany autoplay jest cichy, a nieodtworzone polecenie wraca przy następnym zadaniu", async () => {
    const harness = await atTask([exposure("t1"), exposure("t2")]);
    void harness.controller.presentTask("t1");
    await flush();
    harness.last().reject(blockedError());
    await flush();
    harness.last().reject(blockedError());
    await flush();
    expect(harness.names()).toEqual(["voice:exposure", "model"]);
    expect(harness.screen()).toMatchObject({ error: null, guidanceError: false, taskAudioError: null, offline: false });
    await harness.controller.completePresentation();
    harness.plays.length = 0;
    void harness.controller.presentTask("t2");
    await flush();
    expect(harness.names()).toEqual(["voice:exposure"]);
  });

  it("polecenie, które nie rusza przez 6 s, ustępuje wzorcowi", async () => {
    const harness = await atTask([exposure("t1")]);
    void harness.controller.presentTask("t1");
    await vi.advanceTimersByTimeAsync(5_999);
    expect(harness.names()).toEqual(["voice:exposure"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.names()).toEqual(["voice:exposure", "model"]);
  });

  it.each([
    { name: "dobra odpowiedź", feedback: { kind: "great" }, taskState: "completed", said: ["voice:correct"] },
    { name: "pomyłka z drugą próbą", feedback: { kind: "incorrect", correctText: "red" }, taskState: "issued", said: ["voice:retry"] },
    { name: "pomyłka po ostatniej próbie", feedback: { kind: "incorrect", correctText: "red", correctAudioAssetId: WORD }, taskState: "answered", said: ["voice:incorrect", WORD] },
    { name: "pomyłka bez nagrania słowa", feedback: { kind: "incorrect", correctText: "red" }, taskState: "answered", said: ["voice:incorrect"] },
    { name: "wynik nieoceniony", feedback: { kind: "not_assessed" }, taskState: "answered", said: ["voice:unevaluated"] },
  ] as const)("wynik mówi sam: $name", async ({ feedback, taskState, said }) => {
    const state = baseState();
    state.attempts = [attemptDto({ taskId: "t1", modality: "choice", feedback, taskState })];
    const harness = await atTask([recognition("t1")], { state });
    await harness.controller.answerChoice("o2");
    await flush();
    await harness.finish();
    if (harness.plays.some((play) => !play.settled)) await harness.finish();
    expect(harness.names()).toEqual(said);
  });

  it("po ostatniej pomyłce w słuchaniu gra słowo z zadania, a „Dalej” je ucina", async () => {
    const state = baseState();
    state.attempts = [attemptDto({ taskId: "t1", modality: "choice", feedback: { kind: "incorrect", correctText: "czerwony" }, taskState: "answered" })];
    const harness = await atTask([listening("t1"), recognition("t2")], { state });
    void harness.controller.presentTask("t1");
    await flush();
    await harness.finish();
    await harness.finish();
    harness.plays.length = 0;
    await harness.controller.answerChoice("o2");
    await flush();
    await harness.finish();
    expect(harness.names()).toEqual(["voice:incorrect", "model"]);
    void harness.controller.continueLearning();
    expect(harness.last().settled).toBe(true);
  });

  it("głośnik w panelu powtarza całość: po ostatniej pomyłce komunikat i słowo, a „Dalej” to ucina", async () => {
    const state = baseState();
    state.attempts = [attemptDto({ taskId: "t1", modality: "choice", feedback: { kind: "incorrect", correctText: "czerwony" }, taskState: "answered" })];
    const harness = await atTask([listening("t1"), recognition("t2")], { state });
    void harness.controller.presentTask("t1");
    await flush();
    await harness.finish();
    await harness.finish();
    await harness.controller.answerChoice("o2");
    await flush();
    await harness.finish();
    await harness.finish();
    harness.plays.length = 0;
    void harness.controller.playResultGuidance("incorrect");
    await flush();
    await harness.finish();
    expect(harness.names()).toEqual(["voice:incorrect", "model"]);
    await harness.finish();
    // Inny komunikat nie dokłada słowa, a przerwany nie ma dalszego ciągu.
    harness.plays.length = 0;
    void harness.controller.playResultGuidance("retry");
    await flush();
    await harness.finish();
    void harness.controller.playResultGuidance("incorrect");
    await flush();
    void harness.controller.continueLearning();
    await flush();
    expect(harness.names().slice(0, 2)).toEqual(["voice:retry", "voice:incorrect"]);
    expect(harness.names()).not.toContain("model");
  });

  it.each([
    { name: "dobre słowo, wymowa do poćwiczenia", speechResult: { recognition: "matched", pronunciation: "practice" }, kind: "content_matched", said: ["voice:incorrect", "reference-audio"] },
    { name: "prawie, z drugą próbą", speechResult: { recognition: "matched", pronunciation: "practice" }, kind: "almost", taskState: "issued", said: ["voice:retry", "reference-audio"] },
    { name: "prawie, bez drugiej próby", speechResult: { recognition: "matched", pronunciation: "practice" }, kind: "almost", said: ["voice:incorrect", "reference-audio"] },
    { name: "inne słowo, z drugą próbą", speechResult: { recognition: "different", pronunciation: "not_applicable" }, kind: "incorrect", taskState: "issued", said: ["voice:retry"] },
    { name: "dobre słowo", speechResult: { recognition: "matched", pronunciation: "good" }, kind: "great", said: ["voice:correct"] },
    { name: "nic nie słychać", speechResult: { recognition: "no_speech", pronunciation: "not_applicable" }, kind: "not_assessed", said: ["voice:unevaluated"] },
  ] as const)("wynik mowy zgadza się z ekranem: $name", async ({ speechResult, kind, said, ...result }) => {
    const task = recall("77777777-7777-7777-7777-777777777777");
    const state = baseState();
    state.attempts = [attemptDto({ taskId: task.taskId, modality: "audio", taskState: "answered", ...result, feedback: { kind, speech: speechResult, referenceAudioAvailable: true } })];
    const harness = await atTask([task], { state });
    await harness.controller.skip();
    await flush();
    await harness.finish();
    if (harness.plays.some((play) => !play.settled)) await harness.finish();
    expect(harness.names()).toEqual(said);
  });

  it("wzorzec po „prawie” nie wchodzi w następne nagranie", async () => {
    const task = recall("77777777-7777-7777-7777-777777777777");
    const state = baseState();
    state.attempts = [attemptDto({ taskId: task.taskId, modality: "audio", taskState: "issued", feedback: { kind: "almost", speech: { recognition: "matched", pronunciation: "practice" }, referenceAudioAvailable: true } })];
    let release!: () => void;
    state.feedbackAudioGate = new Promise<void>((resolve) => { release = resolve; });
    const harness = await atTask([task], { state, mic: true });
    await harness.controller.skip();
    await flush();
    await harness.finish();
    expect(state.feedbackAudioCalls).toHaveLength(1);
    await harness.controller.continueLearning();
    await harness.controller.startRecording();
    release();
    await flush();
    expect(harness.screen().recordingPhase).toBe("recording");
    expect(harness.names()).toEqual(["voice:retry"]);
  });

  it("wynik pod otwartym pytaniem o koniec milczy", async () => {
    const harness = await atTask([recognition("t1")]);
    const answering = harness.controller.answerChoice("o1");
    harness.controller.holdForEndConfirm();
    await answering;
    await flush();
    expect(harness.names()).toEqual(["voice:end_question"]);
  });

  it("„Nie pamiętam” przy obrazku idzie bez podpowiedzi, a słowo gra dopiero po zapisanym wyniku", async () => {
    const state = baseState();
    state.attempts = [attemptDto({ taskId: "t1", modality: "dont_remember", taskState: "answered", feedback: { kind: "incorrect", correctText: "red", correctAudioAssetId: WORD } })];
    const harness = await atTask([recognition("t1")], { state });
    await harness.controller.notRemember();
    await flush();
    expect(state.disclosures).toEqual([]);
    expect(state.submissions).toMatchObject([{ taskId: "t1", modality: "dont_remember" }]);
    expect(harness.screen()).toMatchObject({ reveal: null, feedback: { modality: "dont_remember", dto: { correctText: "red" } } });
    await harness.finish();
    expect(harness.names()).toEqual(["voice:dont_remember", WORD]);
  });

  it("„Nie pamiętam” przy przypominaniu: ujawnione słowo gra samo, czytającemu dziecku dopiero po dotknięciu", async () => {
    for (const reader of [false, true]) {
      const harness = await atTask([recall("t1")], { reader });
      await harness.controller.notRemember();
      await flush();
      const { audioAssetId } = harness.screen().reveal!;
      expect(audioAssetId).toBeTruthy();
      expect(harness.names()).toEqual(reader ? [] : [audioAssetId]);
      // Jedna zgoda: podpowiedź zapisała już ujawnienie słowa.
      expect(harness.state.disclosures).toEqual([{ taskId: "t1", kind: "hint" }]);
      expect(harness.screen()).toMatchObject({ busy: false, offline: false, error: null });
    }
  });

  it.each(["end", "background"] as const)("ujawnione słowo milczy: %s", async (action) => {
    const harness = await atTask([recall("t1")]);
    const revealing = harness.controller.notRemember();
    if (action === "end") harness.controller.holdForEndConfirm();
    else harness.controller.pauseActivity("background");
    await revealing;
    await flush();
    expect(harness.screen().reveal).not.toBeNull();
    expect(harness.names()).toEqual(action === "end" ? ["voice:end_question"] : []);
  });

  it("pytanie o koniec odzywa się także podczas sprawdzania i milknie po zamknięciu", async () => {
    const harness = await atTask([recognition("t1")]);
    vi.spyOn(harness.api, "submitAnswer").mockImplementation(() => new Promise(() => {}));
    void harness.controller.answerChoice("o1");
    harness.controller.holdForEndConfirm();
    await flush();
    expect(harness.names()).toEqual(["voice:end_question"]);
    harness.controller.releaseEndConfirm();
    expect(harness.last().settled).toBe(true);
    await flush();
    expect(harness.names()).toHaveLength(1);
  });

  it("na liście zestawów pytanie brzmi jak na ekranie; bez jego nagrania zostaje cisza, nie inne zdanie", async () => {
    for (const missing of [[], ["end_set_question"]]) {
      const state = baseState();
      state.profiles = [NON_READER];
      state.decks = [PICTURE_DECK];
      const harness = voiceHarness(state, {}, missing);
      await harness.controller.start();
      await harness.controller.selectProfile(PROFILE_A.childId);
      await flush();
      harness.plays.length = 0;
      void harness.controller.speakEndQuestion();
      await flush();
      expect(harness.names()).toEqual(missing.length === 0 ? ["voice:end_set_question"] : []);
    }
  });

  it.each([
    { missing: [] as string[], played: "voice:recall_question" },
    { missing: ["recall_question"], played: "voice:recall" },
  ])("pytanie o angielskie słowo gra $played, gdy brakuje: $missing", async ({ missing, played }) => {
    const harness = await atTask([recall("t1")], { missing });
    void harness.controller.presentTask("t1");
    await flush();
    expect(harness.names()).toEqual([played]);
    await harness.finish();
    // Przycisk „?” gra to samo co głos.
    void harness.controller.playGuidance("recall_question");
    await flush();
    expect(harness.names()).toEqual([played, played]);
  });

  const storyQuestion = () => taskDto("t1", { kind: "lesson_story_question", story: { sentences: ["Tom has a cat."] },
    question: "Who has a cat?", options: [{ id: "o1", text: "Tom" }, { id: "o2", text: "Ann" }, { id: "o3", text: "Sam" }] }, 0);
  // Plan lekcji ma 6 ocenianych zadań; historyjka i „Skróć odpowiedź” są poza nim.
  it.each([
    { name: "pełna lekcja", practiced: [4, 2], issued: 6, allDone: true, played: "voice:summary_all_done" },
    { name: "pełna lekcja z historyjką", story: true, practiced: [6], issued: 6, allDone: true, played: "voice:summary_all_done" },
    { name: "pełna lekcja ze „Skróć odpowiedź”", practiced: [6], issued: 7, allDone: true, played: "voice:summary_all_done" },
    { name: "zanim powstanie nagranie", practiced: [6], issued: 6, missing: ["summary_all_done"], allDone: true, played: "voice:summary" },
    { name: "historyjka po limicie czasu", story: true, practiced: [1], issued: 1, allDone: false, played: "voice:summary" },
    { name: "pominięte zadanie", practiced: [5], issued: 6, allDone: false, played: "voice:summary" },
    { name: "żadnej oceny", practiced: [], issued: 6, allDone: false, played: "voice:summary" },
    { name: "ręczny koniec", practiced: [6], issued: 6, manual: true, allDone: false, played: "voice:summary" },
  ])("podsumowanie lekcji mówi prawdę: $name", async ({ story, practiced, issued, missing, manual, allDone, played }) => {
    const state = baseState();
    const task = story ? storyQuestion() : { ...recognition("t1"), remainingAssessed: 1 };
    const harness = await atTask([task], { state, missing, taskBudget: 6 });
    const end = harness.api.endSession.bind(harness.api);
    vi.spyOn(harness.api, "endSession").mockImplementation(async (...args) => ({
      ...(await end(...args)), assessedTasksIssued: issued,
      objectives: practiced.map((n, i) => ({ objectiveId: `o${i}`, titlePl: "Skala mapy", practiced: n, correct: 0 })),
    }));
    await harness.controller.answerChoice("o1");
    await flush();
    harness.plays.length = 0;
    await (manual ? harness.controller.endNow() : harness.controller.continueLearning());
    await flush();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "summary", finished: !manual, allDone });
    expect(harness.names()).toEqual([played]);
  });

  it("bez nowych nagrań nauka idzie dalej bez głośnika i bez błędu", async () => {
    const harness = await atTask([recognition("t1")], { missing: ["recognition", "end_question", "ask_parent_deck"] });
    void harness.controller.presentTask("t1");
    harness.controller.holdForEndConfirm();
    await flush();
    expect(harness.names()).toEqual([]);
    expect(harness.controller.hasGuidance("recognition")).toBe(false);
    expect(harness.controller.hasGuidance("listening")).toBe(true);
    expect(harness.screen()).toMatchObject({ guidanceError: false, error: null });
  });

  it("odmowa mikrofonu mówi, co się stało, zanim odezwie się następne zadanie", async () => {
    const harness = await atTask([recall("t1"), listening("t2")], { mic: true, failStartWith: new DOMException("Permission denied", "NotAllowedError") });
    await harness.controller.startRecording();
    harness.plays.length = 0;
    expect(harness.screen().task?.taskId).toBe("t2");
    void harness.controller.presentTask("t2");
    await flush();
    await harness.finish();
    await harness.finish();
    expect(harness.names()).toEqual(["voice:mic_unavailable", "voice:listening", "model"]);
  });

  it.each([
    ["wyłączony przełącznik mówi od razu następne zadanie, bez słowa o awarii", null, ["voice:listening", "model"]],
    ["zapamiętana odmowa nadal mówi, co się stało", "1", ["voice:mic_unavailable", "voice:listening", "model"]],
  ] as const)("sesja obrazkowa wznowiona bez mikrofonu: %s", async (_name, denied, names) => {
    const state = baseState();
    state.startSessionResponse = { microphoneEnabled: true, resumed: true };
    const harness = await atTask([listening("t1")], { state, storage: createMemoryPreferences(denied ? { [MIC_DENIED_KEY]: denied } : {}) });
    expect(state.disabledSessions).toEqual(["55555555-5555-5555-5555-555555555555"]);
    expect(harness.screen()).toMatchObject({ session: { microphoneEnabled: false }, micDenied: denied === "1", recordingNotice: null, error: null, task: { taskId: "t1" } });
    void harness.controller.presentTask("t1");
    await flush();
    for (let left = names.length; left > 1; left -= 1) await harness.finish();
    expect(harness.names()).toEqual([...names]);
  });

  describe("nieudane nagranie", () => {
    /** Trzy sposoby, w jakie nagranie kończy się samym napisem. */
    const problems = {
      cisza: async (harness: Awaited<ReturnType<typeof atTask>>) => { harness.media.lastRecorderOptions!.onLimitReached!(); },
      "zbyt krótkie": async (harness: Awaited<ReturnType<typeof atTask>>) => { await harness.controller.stopRecording(); },
      "awaria urządzenia": async (harness: Awaited<ReturnType<typeof atTask>>) => { harness.recorder.fail(); },
    };
    /** Cisza dotyczy tylko nagrania, które ruszyło samo; pozostałe zaczyna dziecko. */
    async function recording(problem: keyof typeof problems, reader = false) {
      const harness = await atTask([speech("t1")], { mic: true, reader });
      await harness.controller.prepareMicrophone();
      if (problem === "cisza") await harness.controller.autoCaptureSpeech();
      else await harness.controller.startRecording();
      expect(harness.screen().recordingPhase).toBe("recording");
      harness.plays.length = 0;
      return harness;
    }

    it.each(Object.keys(problems) as (keyof typeof problems)[])("%s: dziecko raz słyszy, żeby spróbować jeszcze raz, już po nagraniu", async (problem) => {
      const harness = await recording(problem);
      const phases: string[] = [];
      const play = harness.media.player.play;
      harness.media.player.play = (...args) => { phases.push(harness.screen().recordingPhase); return play(...args); };
      await problems[problem](harness);
      await flush();
      expect(harness.names()).toEqual(["voice:retry"]);
      expect(phases).toEqual(["idle"]);
      expect(harness.screen().recordingNotice).not.toBeNull();
      // Nowe nagranie ucisza głos, więc mikrofon go nie słyszy.
      if (!harness.screen().microphoneReady) await harness.controller.prepareMicrophone();
      await harness.controller.startRecording();
      expect(harness.plays.every((entry) => entry.settled)).toBe(true);
    });

    it.each(Object.keys(problems) as (keyof typeof problems)[])("%s: dziecko, które czyta, ma sam napis", async (problem) => {
      const harness = await recording(problem, true);
      await problems[problem](harness);
      await flush();
      expect(harness.names()).toEqual([]);
      expect(harness.screen().recordingNotice).not.toBeNull();
    });

    it.each([[false, ["voice:retry"]], [true, []]] as const)("mikrofonu nie dało się włączyć (czyta: %s)", async (reader, heard) => {
      const harness = await atTask([taskDto("t1", { kind: "speech", text: "red", visualType: "none", imageAssetId: null, audioAssetId: null })], { mic: true, reader });
      harness.media.prepareMicrophone = async () => { throw new Error("busy"); };
      await harness.controller.prepareMicrophone({ automatic: true });
      await flush();
      expect(harness.names()).toEqual(heard);
      expect(harness.screen().recordingNotice).not.toBeNull();
    });

    it.each([
      { name: "dziecko, które nie czyta, dotknęło", reader: false, automatic: false, heard: ["voice:retry"] },
      { name: "dziecko, które czyta", reader: true, automatic: false, heard: [] },
      { name: "automat, który zaraz nagrywa", reader: false, automatic: true, heard: [] },
    ])("mikrofon gotowy: $name", async ({ reader, automatic, heard }) => {
      const harness = await atTask([speech("t1")], { mic: true, reader });
      await harness.controller.prepareMicrophone({ automatic });
      await flush();
      expect(harness.screen().microphoneReady).toBe(true);
      expect(harness.names()).toEqual(heard);
      // Nagranie zaczęte od razu ucisza zachętę.
      await harness.controller.startRecording();
      expect(harness.plays.every((entry) => entry.settled)).toBe(true);
    });

    it("nagrania nie dało się zapisać: karta błędu też się odzywa", async () => {
      const harness = await recording("awaria urządzenia");
      harness.recorder.stop = async () => { throw new Error("encode failed"); };
      await vi.advanceTimersByTimeAsync(1_000);
      await harness.controller.stopRecording();
      await flush();
      expect(harness.screen().error).not.toBeNull();
      expect(harness.names()).toEqual(["voice:retry"]);
    });

    it("puszczenie przycisku, zanim mikrofon się włączy, nie kończy się samym napisem", async () => {
      const harness = await atTask([speech("t1")], { mic: true, startGate: new Promise(() => undefined) });
      await harness.controller.prepareMicrophone();
      harness.plays.length = 0;
      void harness.controller.startRecording();
      expect(harness.screen().recordingPhase).toBe("starting");
      await harness.controller.stopRecording();
      await flush();
      expect(harness.names()).toEqual(["voice:retry"]);
    });

    describe("nagranie zaczęte dotknięciem", () => {
      const say = (harness: Awaited<ReturnType<typeof atTask>>, level: number, samples: number) => { for (let index = 0; index < samples; index += 1) harness.recorder.pushLevel(level); };
      async function tapped(handsFree = true, reader = false) {
        const harness = await recording("awaria urządzenia", reader);
        if (handsFree) harness.controller.finishRecordingOnSilence();
        await vi.advanceTimersByTimeAsync(1_000);
        return harness;
      }

      it("kończy się samo po słowie i ciszy", async () => {
        const harness = await tapped();
        say(harness, 0.4, 3);
        say(harness, 0, 11);
        expect(harness.screen().recordingPhase).toBe("recording");
        say(harness, 0, 1);
        await flush();
        expect(harness.recorder.stopped).toBe(1);
        expect(harness.state.speechSubmissions).toHaveLength(1);
      });

      it.each([["przytrzymane", false, false], ["dziecko czyta", true, true]] as const)("cisza go nie kończy: %s", async (_name, handsFree, reader) => {
        const harness = await tapped(handsFree, reader);
        say(harness, 0.4, 3);
        say(harness, 0, 30);
        await flush();
        expect(harness.recorder.stopped).toBe(0);
      });

      it("nieudany start po dotknięciu nie skraca następnego, przytrzymanego nagrania", async () => {
        let fail!: () => void;
        const gate = new Promise<void>((_resolve, reject) => { fail = () => reject(new Error("busy")); });
        const state = baseState();
        const harness = await atTask([speech("t1")], { state, mic: true });
        await harness.controller.prepareMicrophone();
        const start = harness.recorder.start;
        harness.recorder.start = () => gate;
        // Wyłączenie mikrofonu sesji się nie udaje, więc dziecko może spróbować ponownie.
        vi.spyOn(harness.api, "disableMicrophone").mockRejectedValue(new Error("down"));
        const starting = harness.controller.startRecording();
        harness.controller.finishRecordingOnSilence();
        fail();
        await starting;
        harness.recorder.start = start;
        await harness.controller.prepareMicrophone();
        await harness.controller.startRecording();
        expect(harness.screen().recordingPhase).toBe("recording");
        await vi.advanceTimersByTimeAsync(1_000);
        say(harness, 0.4, 3);
        say(harness, 0, 30);
        await flush();
        expect(harness.recorder.stopped).toBe(0);
      });

      it("gdy głośności nie da się zmierzyć, następne dotknięcie wysyła nagranie jak dotąd", async () => {
        const harness = await tapped();
        await harness.controller.stopRecording();
        await flush();
        expect(harness.state.speechSubmissions).toHaveLength(1);
      });
    });

    it("pod otwartym pytaniem o koniec głos nie wchodzi w słowo", async () => {
      const harness = await recording("awaria urządzenia");
      harness.controller.holdForEndConfirm();
      await problems["awaria urządzenia"](harness);
      await flush();
      expect(harness.names()).toEqual(["voice:end_question"]);
    });
  });

  describe("brak sieci w trakcie zadania", () => {
    const outage = {
      "nieudana wysyłka": async (harness: Awaited<ReturnType<typeof atTask>>) => { harness.state.networkDown = true; await harness.controller.answerChoice("o1"); },
      "zdarzenie przeglądarki": async (harness: Awaited<ReturnType<typeof atTask>>) => { harness.controller.pauseActivity("offline"); harness.controller.markOffline(); },
    };

    it.each(Object.keys(outage) as (keyof typeof outage)[])("%s: dziecko słyszy „spróbuj jeszcze raz” z pamięci, bez pobierania", async (kind) => {
      const harness = await atTask([recognition("t1")]);
      await outage[kind](harness);
      await flush();
      expect(harness.screen().offline).toBe(true);
      expect(harness.names()).toEqual(["voice:retry"]);
      expect(vi.mocked(harness.media.player.play).mock.calls.at(-1)![2]).toEqual({ cachedOnly: true });
    });

    it("jedna awaria zgłoszona dwiema drogami odzywa się raz i nie urywa w pół słowa", async () => {
      const [send, browser] = Object.values(outage);
      for (const order of [[send, browser], [browser, send]] as const) {
        const harness = await atTask([recognition("t1")]);
        const sending = order[0] === browser ? (() => {
          // Wysyłka już trwa, gdy przeglądarka zgłasza brak sieci; dopiero potem pada.
          let fail!: () => void;
          vi.spyOn(harness.api, "submitAnswer").mockImplementation(() => new Promise((_resolve, reject) => { fail = () => reject(new TypeError("fetch failed")); }));
          const pending = harness.controller.answerChoice("o1");
          return { pending, fail: () => fail() };
        })() : null;
        await order[0](harness);
        await flush();
        harness.last().start();
        if (sending) { sending.fail(); await sending.pending; } else await browser(harness);
        await flush();
        expect(harness.names()).toEqual(["voice:retry"]);
        expect(harness.last().settled).toBe(false);
      }
    });

    it("sieć wraca i znika bez dziecka: cisza; po dotknięciu ta sama awaria znów się odzywa", async () => {
      const harness = await atTask([recognition("t1")]);
      await outage["nieudana wysyłka"](harness);
      await flush();
      await harness.controller.reconnect();
      await flush();
      expect(harness.screen().offline).toBe(true);
      expect(harness.names()).toEqual(["voice:retry"]);
      await harness.controller.retry();
      await flush();
      expect(harness.names()).toEqual(["voice:retry", "voice:retry"]);
    });

    it("nowa awaria po udanym powrocie sieci znów się odzywa", async () => {
      const harness = await atTask([recognition("t1")]);
      await outage["zdarzenie przeglądarki"](harness);
      harness.state.tasks = [recognition("t1")];
      await harness.controller.reconnect();
      await flush();
      expect(harness.screen().offline).toBe(false);
      await outage["zdarzenie przeglądarki"](harness);
      await flush();
      expect(harness.names().filter((name) => name === "voice:retry")).toHaveLength(2);
    });

    it("karta innego błędu też prosi, żeby spróbować jeszcze raz", async () => {
      const harness = await atTask([recognition("t1")]);
      harness.state.submitError = new KidApiError("internal", false);
      await harness.controller.answerChoice("o1");
      await flush();
      expect(harness.screen()).toMatchObject({ offline: false, error: expect.any(String) });
      expect(harness.names()).toEqual(["voice:retry"]);
    });

    it("po powrocie sieci zadanie i odpowiedź idą dalej jak dotąd", async () => {
      const harness = await atTask([recognition("t1")]);
      await outage["nieudana wysyłka"](harness);
      harness.state.networkDown = false;
      await harness.controller.retry();
      await flush();
      expect(harness.state.submissions).toMatchObject([{ taskId: "t1", modality: "choice" }]);
      expect(harness.names()).toEqual(["voice:retry", "voice:correct"]);
      expect(harness.screen()).toMatchObject({ offline: false, feedback: { dto: { kind: "great" } } });
    });

    it.each(["dziecko czyta", "pytanie o koniec", "brak katalogu nagrań"] as const)("milczy: %s", async (reason) => {
      const harness = await atTask([recognition("t1")], { reader: reason === "dziecko czyta", missing: reason === "brak katalogu nagrań" ? ["retry"] : [] });
      if (reason === "pytanie o koniec") harness.controller.holdForEndConfirm();
      const before = harness.names();
      const reads = vi.mocked(harness.api.readUiAudio).mock.calls.length;
      await outage["zdarzenie przeglądarki"](harness);
      await flush();
      expect(harness.names().slice(before.length).filter((name) => name === "voice:retry")).toEqual([]);
      expect(harness.api.readUiAudio).toHaveBeenCalledTimes(reads);
    });
  });

  it.each([
    { name: "mówienie bez mikrofonu", task: speech("t1"), next: exposure("t2") },
    { name: "awaria techniczna w lekcji", task: taskDto("t1", { kind: "lesson_choice", instructionPl: "Wybierz", stem: "He ___.", options: [{ id: "o1", text: "goes" }] }), next: exposure("t2") },
  ])("„Dalej” idzie od razu do następnego zadania, bez panelu wyniku: $name", async ({ task, next }) => {
    const state = baseState();
    const harness = await atTask([task, next], { state });
    state.attempts = [attemptDto({ taskId: "t1", modality: "skip", taskState: "answered", feedback: { kind: "not_assessed" } })];
    const shown: unknown[] = [];
    harness.controller.subscribe(() => shown.push(harness.screen().feedback));
    await harness.controller.skip();
    await flush();
    expect(harness.screen()).toMatchObject({ task: { taskId: "t2" }, feedback: null, busy: false });
    expect(shown.every((feedback) => feedback === null)).toBe(true);
    expect(state.submissions).toMatchObject([{ taskId: "t1", modality: "skip" }]);
  });

  it("błąd startu: dziecko bez czytania może ponowić i wyjść, czytające ma jedną drogę jak dotąd", async () => {
    for (const reader of [false, true]) {
      const state = baseState();
      state.profiles = [reader ? PROFILE_A : NON_READER];
      state.decks = [PICTURE_DECK];
      state.tasks = [recognition("t1")];
      const harness = voiceHarness(state);
      await harness.controller.start();
      await harness.controller.selectProfile(PROFILE_A.childId);
      const start = vi.spyOn(harness.api, "startSession").mockRejectedValueOnce(new KidApiError("validation", false, "picture_guidance_unavailable"));
      harness.plays.length = 0;
      await harness.controller.startLearning(DECK.deckId);
      await flush();
      const failed = harness.controller.getScreen() as { kind: string; retryAndExit?: boolean };
      expect(failed.kind).toBe("initError");
      expect(failed.retryAndExit === true).toBe(!reader);
      expect(harness.names()).toEqual(reader ? [] : ["voice:retry"]);
      if (reader) continue;
      await harness.controller.retry();
      expect(start).toHaveBeenCalledTimes(2);
      expect(harness.screen().task?.taskId).toBe("t1");
    }
  });

  it.each([["nie czyta", false], ["czyta", true]] as const)("„spróbuj jeszcze raz” czeka w pamięci, zanim zniknie sieć: jedno pobranie na uruchomienie (%s)", async (_name, reader) => {
    const state = baseState();
    state.profiles = [reader ? PROFILE_A : NON_READER, PROFILE_B];
    state.decks = [PICTURE_DECK];
    state.tasks = [recognition("t1")];
    const harness = voiceHarness(state);
    const preloadAudio = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    harness.media.preloadAudio = preloadAudio;
    await harness.controller.start();
    await flush();
    expect(preloadAudio).not.toHaveBeenCalled();
    await harness.controller.selectProfile(PROFILE_A.childId);
    await harness.controller.switchProfile();
    await harness.controller.selectProfile(PROFILE_A.childId);
    await harness.controller.startLearning(DECK.deckId);
    await flush();
    expect(preloadAudio.mock.calls).toEqual(reader ? [] : [["https://media.test/voice:retry"]]);
    expect(harness.screen()).toMatchObject({ kind: "learning", error: null, offline: false });
  });

  it("spóźniony katalog nagrań też pobiera „spróbuj jeszcze raz” zawczasu", async () => {
    const state = baseState();
    state.profiles = [NON_READER];
    state.decks = [PICTURE_DECK];
    const harness = voiceHarness(state);
    const preloadAudio = vi.fn(async () => undefined);
    harness.media.preloadAudio = preloadAudio;
    const catalog = await harness.api.readUiAudio();
    let release!: () => void;
    vi.spyOn(harness.api, "readUiAudio").mockImplementation(() => new Promise((resolve) => { release = () => resolve(catalog); }));
    const starting = harness.controller.start();
    await vi.advanceTimersByTimeAsync(5_000);
    await starting;
    await harness.controller.selectProfile(PROFILE_A.childId);
    expect(preloadAudio).not.toHaveBeenCalled();
    release();
    await flush();
    expect(preloadAudio).toHaveBeenCalledTimes(1);
  });

  it.each(["lista zestawów", "początek nauki"] as const)("brak sieci poza zadaniem (%s): głos tylko z pamięci, a sam powrót sieci go nie powtarza", async (step) => {
    const state = baseState();
    state.profiles = [NON_READER];
    state.decks = [PICTURE_DECK];
    const harness = voiceHarness(state);
    await harness.controller.start();
    if (step === "początek nauki") {
      await harness.controller.selectProfile(PROFILE_A.childId);
      vi.spyOn(harness.api, "startSession").mockRejectedValue(new TypeError("Failed to fetch"));
      await flush();
      harness.plays.length = 0;
      await harness.controller.startLearning(DECK.deckId);
    }
    vi.spyOn(harness.api, "listDecks").mockRejectedValue(new TypeError("Failed to fetch"));
    if (step === "lista zestawów") await harness.controller.selectProfile(PROFILE_A.childId);
    await flush();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "initError", offline: true });
    expect(harness.names()).toEqual(["voice:retry"]);
    expect(vi.mocked(harness.media.player.play).mock.calls.at(-1)![2]).toEqual({ cachedOnly: true });
    await harness.controller.reconnect();
    await flush();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "initError", offline: true });
    expect(harness.names()).toEqual(["voice:retry"]);
    await harness.controller.retry();
    await flush();
    expect(harness.names()).toEqual(["voice:retry", "voice:retry"]);
  });

  it("błąd startu bez wczytanego katalogu głosu milczy", async () => {
    const state = baseState();
    state.profiles = [NON_READER];
    const harness = voiceHarness(state);
    const catalog = vi.spyOn(harness.api, "readUiAudio").mockRejectedValue(new TypeError("Failed to fetch"));
    await harness.controller.start();
    vi.spyOn(harness.api, "listDecks").mockRejectedValue(new KidApiError("internal", true));
    await harness.controller.selectProfile(PROFILE_A.childId);
    await flush();
    expect(harness.controller.getScreen()).toMatchObject({ kind: "initError", retryAndExit: true });
    expect(harness.names()).toEqual([]);
    expect(catalog).toHaveBeenCalledTimes(1);
  });

  it("sieć wracająca do karty w tle wczytuje listę po cichu", async () => {
    for (const background of [true, false]) {
      const state = baseState();
      state.profiles = [NON_READER];
      state.decks = [PICTURE_DECK];
      const harness = voiceHarness(state, { initialChildId: PROFILE_A.childId });
      vi.spyOn(harness.api, "listProfiles").mockRejectedValueOnce(new TypeError("Failed to fetch"));
      await harness.controller.start();
      expect(harness.controller.getScreen()).toMatchObject({ kind: "initError", offline: true });
      if (background) harness.controller.pauseActivity("background");
      await harness.controller.retry();
      await flush();
      expect(harness.controller.getScreen().kind).toBe("deck");
      expect(harness.names()).toEqual(background ? [] : ["voice:deck_select"]);
    }
  });

  it("ten sam kontroler uruchomiony ponownie po odmontowaniu odzyskuje głos", async () => {
    const state = baseState();
    state.profiles = [NON_READER];
    state.decks = [PICTURE_DECK];
    const harness = voiceHarness(state, { initialChildId: PROFILE_A.childId });
    void harness.controller.start();
    harness.controller.teardown();
    await harness.controller.start();
    await flush();
    expect(harness.names()).toEqual(["voice:deck_select"]);
  });

  describe("„Posłuchaj i wybierz” w słówkach", () => {
    const stimulus = (harness: Awaited<ReturnType<typeof atTask>>) => harness.screen().listenStimulus;
    const written = (taskId: string) => taskDto(taskId, { kind: "listening", audioAssetId: "model", options: [{ id: "o1", text: "kot" }, { id: "o2", text: "pies" }] });

    /** Jak `atTask`, ale nagranie wczytanego zadania zostaje na liście odtworzeń. */
    async function readerAt(task: TaskDto, state = baseState()) {
      state.profiles = [PROFILE_A];
      state.tasks = [task];
      const harness = voiceHarness(state);
      await harness.controller.start();
      await harness.controller.selectProfile(PROFILE_A.childId);
      await harness.controller.startLearning(DECK.deckId);
      await flush();
      return harness;
    }

    it("opcje czekają na pierwszy pełny odsłuch, bez ujawnienia na serwerze", async () => {
      const harness = await readerAt(written("t1"));
      expect(harness.names()).toEqual(["model"]);
      expect(stimulus(harness)?.state).toBe("pending");
      await harness.controller.answerChoice("o1");
      expect(harness.state.submissions).toEqual([]);
      await harness.finish();
      expect(stimulus(harness)?.state).toBe("open");
      expect(harness.state.disclosures).toEqual([]);
      expect(harness.state.observations).toEqual(["audio_played"]);
      await harness.controller.answerChoice("o1");
      expect(harness.state.submissions).toHaveLength(1);
    });

    it("nieudane nagranie daje ponowienie i przejście dalej; udany odsłuch otwiera opcje", async () => {
      const harness = await readerAt(written("t1"));
      harness.last().reject(new Error("decode failed"));
      await flush();
      expect(stimulus(harness)?.state).toBe("unavailable");
      expect(harness.screen().taskAudioError).toBe("failed");
      void harness.controller.playTaskAudio();
      await flush();
      await harness.finish();
      expect(stimulus(harness)?.state).toBe("open");
      expect(harness.screen().taskAudioError ?? null).toBeNull();
    });

    it("nagranie, którego nigdy nie da się wczytać, nie zatrzymuje dziecka: „Dalej” to pominięcie", async () => {
      const harness = await readerAt(written("t1"));
      await vi.advanceTimersByTimeAsync(6_000);
      expect(stimulus(harness)?.state).toBe("unavailable");
      await harness.controller.skip();
      expect(harness.state.submissions).toMatchObject([{ taskId: "t1", modality: "skip" }]);
    });

    it("zablokowany autoplay czeka na dotknięcie głośnika, bez błędu i bez „Dalej”", async () => {
      const harness = await readerAt(written("t1"));
      harness.last().reject(blockedError());
      await flush();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(stimulus(harness)?.state).toBe("blocked");
      expect(harness.screen().taskAudioError ?? null).toBeNull();
    });

    it.each(["end", "background"] as const)("sieć wracająca w ciszy (%s) nie odtwarza słowa, tylko wskazuje głośnik", async (action) => {
      for (const task of [written("t1"), listening("t1")]) {
        const harness = await readerAt(task);
        harness.last().reject(new TypeError("Failed to fetch"));
        await flush();
        expect(harness.screen().offline).toBe(true);
        if (action === "end") harness.controller.holdForEndConfirm();
        else harness.controller.pauseActivity("background");
        void harness.controller.retry();
        await flush();
        expect(harness.names()).toEqual(["model"]);
        expect(harness.screen()).toMatchObject({ offline: false, busy: false, listenStimulus: { state: "blocked" } });
      }
    });

    it("obrazki grają słowo od razu także dziecku, które czyta", async () => {
      const harness = await readerAt(listening("t1"));
      expect(harness.names()).toEqual(["model"]);
      expect(stimulus(harness)?.state).toBe("pending");
      await harness.finish();
      expect(stimulus(harness)?.state).toBe("open");
    });

    it.each([
      { name: "słówka, dziecko czyta", canRead: true, task: written("t1"), word: "model", disclosures: 0 },
      { name: "obrazki, dziecko nie czyta", canRead: false, task: listening("t1"), word: "model", disclosures: 0 },
      { name: "lekcja, z zapisem ujawnienia jak przy każdym odsłuchu", canRead: true, task: taskDto("t1", { kind: "lesson_listen_choice", stem: "He ___.", options: [{ id: "o1", text: "goes" }, { id: "o2", text: "go" }] }), word: null, disclosures: 1 },
    ])("po „Spróbuj jeszcze raz” słowo gra ponownie samo, przy otwartych opcjach ($name)", async ({ canRead, task, word, disclosures }) => {
      const state = baseState();
      state.profiles = [{ ...PROFILE_A, canRead }];
      state.tasks = [task];
      state.attempts = [attemptDto({ taskId: "t1", modality: "choice", taskState: "issued", feedback: { kind: "incorrect" } })];
      const harness = voiceHarness(state);
      await harness.controller.start();
      await harness.controller.selectProfile(PROFILE_A.childId);
      await harness.controller.startLearning(DECK.deckId);
      if (!canRead) void harness.controller.presentTask("t1");
      await flush();
      if (!canRead) await harness.finish();
      await harness.finish();
      expect(stimulus(harness)?.state).toBe("open");
      await harness.controller.answerChoice("o2");
      await flush();
      expect(harness.screen().feedback?.retry).toBe(true);
      const issued = state.disclosures.length;
      const played = harness.names();
      await harness.controller.continueLearning();
      await flush();
      const again = harness.names().slice(played.length);
      expect(again).toEqual([word ?? played.at(-1)]);
      expect(state.disclosures.length - issued).toBe(disclosures);
      expect(stimulus(harness)?.state).toBe("open");
      await harness.controller.answerChoice("o1");
      expect(state.submissions).toHaveLength(2);
      expect(harness.plays[played.length]!.settled).toBe(true);
    });

    it("po „Spróbuj jeszcze raz” w zadaniu bez słuchania nic nie gra", async () => {
      const state = baseState();
      state.attempts = [attemptDto({ taskId: "t1", modality: "choice", taskState: "issued", feedback: { kind: "incorrect" } })];
      const harness = await atTask([recognition("t1")], { state, reader: true });
      await harness.controller.answerChoice("o2");
      await harness.controller.continueLearning();
      await flush();
      expect(harness.screen().feedback).toBeNull();
      expect(harness.names()).toEqual([]);
    });

    it("nieudane powtórzenie i powrót z tła nie zamykają otwartych opcji", async () => {
      const harness = await readerAt(written("t1"));
      await harness.finish();
      void harness.controller.playTaskAudio();
      await flush();
      harness.last().reject(new Error("decode failed"));
      await flush();
      expect(stimulus(harness)?.state).toBe("open");
      harness.state.tasks = [written("t1")];
      harness.controller.pauseActivity("background");
      harness.controller.resumeActivity();
      await harness.controller.refreshStep();
      expect(stimulus(harness)?.state).toBe("open");
    });
  });
});
