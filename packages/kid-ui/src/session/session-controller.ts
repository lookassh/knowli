import {
  messages,
  type Assignment,
  type MockTestSummaryDto,
  type LessonMockTestSummaryDto,
  type AttemptDto,
  type DictationDto,
  type FeedbackDto,
  type KidDeckDto,
  type KidProfileDto,
  type KidValidationReason,
  type UiAudioAnyKey,
  type RecordingModeDto,
  type SessionActivityResultDto,
  type SessionActivityReport,
  type SessionDto,
  type SessionSummaryDto,
  type TaskDto,
} from "@learning/contracts";
import { format } from "../format";
import type { KidApi } from "../api/KidApi";
import { isNetworkError, KidApiError, KidTimeoutError } from "../api/client";
import { LevelMonitorUnavailableError, SLOW_PLAYBACK_RATE, type AudioPlaybackOptions, type MicrophonePermission, type PlatformMedia, type RecorderOptions, type SpeechRecorder } from "../media/platform";
import { createSpeechVad, VAD_SILENCE_LEVEL_THRESHOLD, type SpeechVad } from "../media/vad";
import { micChoiceKey, MIC_DENIED_KEY, type LocalPreferences } from "../storage";
import { randomUUID } from "./uuid";
import { createGuidanceAudio } from "./guidance-audio";
import { lessonAllDone } from "./lesson-all-done";
import { feedbackGuidanceKey, taskGuidanceKey } from "./guidance-keys";
import { SessionActivityReporter, type ActivityClock } from "./activity-report";
import { createMemoryActivityDraftStore, type PendingActivityResult, type SessionActivityDraftStore } from "./activity-draft-store";

/**
 * Sterownik przepływu nauki (plan zadania 9): czysta maszyna stanu nad
 * Kid API, bez Reacta — komponenty subskrybują snapshoty przez hook.
 *
 * Zasady wynikające ze SPEC/architektury, pilnowane tutaj:
 * - autoryzacja serwerowa PRZED odtworzeniem wzorca i podpowiedzią, także
 *   z cache (arch §9.2) — znaczenie odsłuchu zależy od typu zadania (§13.2);
 * - utrata sieci ukrywa wzorce, blokuje odsłuchy i oceniane próby; sukces
 *   pochodzi wyłącznie z odpowiedzi serwera, nigdy lokalnie;
 * - retry po awarii sieci używa tego samego clientAttemptId (A20);
 * - odmowa mikrofonu przełącza na tryb bez nagrywania i jest zapamiętywana;
 * - po obiecanej liczbie zadań nie dokładamy nowych (banner „Jeszcze N”);
 * - opuszczenie widoku zatrzymuje nagrywanie i odtwarzanie (RF5).
 */

/**
 * Ostatni wynik dyktowania odpowiedzi lekcji (design szkoły §5.3): tekst do
 * pola albo powód jego braku. `seq` rośnie z każdym wynikiem, aby widok
 * wstawił tekst tylko raz; `failures` liczy nieudane dyktowania z rzędu.
 */
export interface DictationState {
  taskId: string;
  seq: number;
  status: DictationDto["status"];
  text?: string;
  failures: number;
}

/** Tempo odczytu zdania w feedbacku lekcji: autoodczyt i „Posłuchaj zdania” = normal, żółw = slow. */
export type SentenceRate = "normal" | "slow";

/**
 * Nagranie odtwarzane z doku lekcji: zdanie w jednym z temp albo wyjaśnienie
 * ćwiczenia (spec 2026-11-01-lesson-error-explanation §6). Wspólny przebieg,
 * strażniki i błąd ręcznego odsłuchu.
 */
export type FeedbackRecording = SentenceRate | "explanation";

/** Sposób wprowadzenia odpowiedzi tekstowej zgłaszany serwerowi. */
export type TextInputMethod = "keyboard" | "speech";

export interface LearningScreen {
  answerSaved?: boolean;
  /** Neutral client-side selection while the server decides the outcome. */
  pendingChoiceId?: string | null;
  /** A transition request is pending; keep the current task visible and stable. */
  transitioning?: boolean;
  kind: "learning";
  session: SessionDto;
  task: TaskDto | null;
  /** Wybór ponawiany po pokazanym rozwiązaniu: ekran układa odpowiedzi tego zadania na nowo (`retryOptionOrder`), wydane `task` się nie zmienia. */
  reorderedTaskId?: string;
  /**
   * Feedback po próbie; retry=true, gdy zadanie ma drugie podejście.
   * `chosenOptionId` różni próbę wyboru od pozostałych i zasila
   * podświetlenie opcji w siatce odpowiedzi (design 2026-10-09).
   * `sentencePlaying` — tempo odczytu zdania, które faktycznie gra (od startu
   * odtwarzacza do końca/przerwania); `explanationPlaying` — to samo dla nagrania
   * wyjaśnienia ćwiczenia; `sentenceAudioError` — ostatni nieudany RĘCZNY odsłuch
   * zdania albo wyjaśnienia (`rate: "explanation"`), `seq` rośnie z każdym błędem
   * (klucz animacji). Autoodczyt nigdy nie ustawia błędu; znika przy udanym starcie
   * dowolnego z tych nagrań albo z feedbackiem.
   */
  feedback: {
    dto: FeedbackDto | null;
    retry: boolean;
    attemptId: string;
    modality: AttemptDto["modality"];
    chosenOptionId?: string;
    /** Wynik elementów dziecka (pary, grupy, pojęcia, luki) policzony przez serwer. */
    itemResults?: AttemptDto["itemResults"];
    answerFormatHint?: AttemptDto["answerFormatHint"];
    audioError?: boolean;
    sentencePlaying?: SentenceRate | null;
    explanationPlaying?: boolean;
    sentenceAudioError?: { rate: FeedbackRecording; seq: number } | null;
  } | null;
  /** Ujawniona podpowiedź czekająca na potwierdzenie dziecka. */
  reveal: { target: string; visual?: import("@learning/contracts").MeaningVisual; audioAssetId?: string } | null;
  offline: boolean;
  /** Przy `offline`: sieć jest, ale serwer nie zdążył odpowiedzieć. */
  timedOut?: boolean;
  /** Przy `offline`: co powtórzy powrót sieci. Bez kroku w drodze czeka najwyżej szkic. */
  waitingFor?: "answer" | "step" | null;
  busy: boolean;
  micDenied: boolean;
  microphoneReady: boolean;
  /** Zgoda na mikrofon już jest: pierwsze dotknięcie przycisku od razu nagrywa. Sam mikrofon jest jeszcze zamknięty. */
  microphoneGranted?: boolean;
  recordingPhase: "idle" | "preparing" | "starting" | "recording" | "stopping";
  inputLevel: number | null;
  recordingNotice: string | null;
  technicalRecordingIssue?: boolean;
  recordingMode: RecordingModeDto;
  recording: boolean;
  /** Automatyczną próbę można porzucić, aby odsłuchać wzorzec lub pominąć. */
  automaticRecording?: boolean;
  /** Odpowiedź ustna w drodze/oceniana przez serwer. */
  processing: boolean;
  /** Na wynik czeka się już długo (`SLOW_*_MS`): dziecko może iść dalej bez niego. */
  slowResult?: boolean;
  /** Odpowiedź pisemna sprawdza się dłużej niż `CHECKING_NOTICE_MS`: krótsze sprawdzanie nie miga komunikatem. */
  checkingAnswer?: boolean;
  /** Na co czeka ekran przy `busy`: wynik odpowiedzi albo następne zadanie po „Dalej” ze sprawdzania. Oba można przerwać „Końcem”. */
  awaiting?: "result" | "next" | null;
  /** Błąd aplikacji (nie sieci) z przyciskiem ponowienia. */
  error: string | null;
  guidanceError?: boolean;
  taskAudioError?: "blocked" | "failed" | null;
  /**
   * Bodziec zadania „Posłuchaj i wybierz” (słówka, obrazki i lekcja): `pending` — czeka na pierwszy
   * odsłuch, `blocked` — zagra dopiero po dotknięciu głośnika, `unavailable` — nagranie niedostępne
   * (dziecko może iść dalej), `open` — odsłuchano, opcje aktywne. Brak = zadanie bez bodźca.
   */
  listenStimulus?: { taskId: string; state: "pending" | "blocked" | "unavailable" | "open"; playing: boolean } | null;
  /** „Posłuchaj pytania” nie odtworzyło nagrania (komunikat w pasku statusu, nie w wierszu instrukcji). */
  questionAudioError?: boolean;
  /**
   * Historyjka (`lesson_story`), której nagranie gra właśnie samo (autoodtwarzanie po
   * zamontowaniu panelu) — przycisk odsłuchu pokazuje wtedy pierścień; null = nic nie gra.
   */
  storyAudioPlaying?: string | null;
  /** Dyktowanie odpowiedzi lekcji; brak = zadanie bez dyktowania. */
  dictation?: DictationState | null;
}

export type KidScreen =
  | { kind: "mockTestReady"; session: SessionDto }
  | { kind: "mockTestSummary"; childId: string; summary: MockTestSummaryDto; timedOut?: boolean; detailsLoading?: boolean; detailsError?: boolean }
  | { kind: "lessonMockTestSummary"; childId: string; summary: LessonMockTestSummaryDto; timedOut?: boolean; detailsLoading?: boolean; detailsError?: boolean }
  | { kind: "sessionConflict"; active: KidDeckDto; childId: string }
  | { kind: "loading" }
  /**
   * `offline`: brak sieci poza zadaniem. `retry()` powtarza nieudany krok, wyjście podaje `initErrorExit()`.
   * `retryAndExit`: dziecko nie przeczyta powodu, więc po nieudanym starcie ma obie drogi: jeszcze raz i wyjście.
   */
  | { kind: "initError"; message: string; offline: boolean; retryAndExit?: boolean }
  | { kind: "profile"; profiles: KidProfileDto[] }
  | {
      kind: "deck";
      profiles: KidProfileDto[];
      childId: string;
      decks: KidDeckDto[];
      microphone: boolean;
      micDenied: boolean;
    }
  | LearningScreen
  /** `finished`: dziecko doszło do ostatniego zadania; ręczny, wcześniejszy i nieznany koniec to `false`.
   * `allDone`: z lekcji ocenione jest każde zadanie planu; czytają to napis, głos i głośnik. */
  | { kind: "summary"; childId: string; profiles: KidProfileDto[]; summary: SessionSummaryDto; finished: boolean; allDone?: boolean; timeLimitReached?: boolean };

/** Czym skończyła się sesja: domkniętym zadaniem, zadaniem bez odpowiedzi (zamknięta gdzie indziej) czy przyciskiem „Koniec”. */
type SessionEnd = "task_done" | "task_open" | "manual";

export interface LearningSessionDeps {
  api: KidApi;
  media: PlatformMedia;
  storage: LocalPreferences;
  /** Profile requested by the host route; ignored if it is no longer available. */
  initialChildId?: string;
  /** Odstęp odpytywania o wynik oceny mowy (testy skracają). */
  pollIntervalMs?: number;
  /**
   * Magazyn roboczej kopii raportu aktywności (localStorage w przeglądarce).
   * Domyślnie pamięciowy — host produkcyjny przekazuje `createBrowserActivityDraftStore()`.
   */
  activityDrafts?: SessionActivityDraftStore;
  /** Podmienialny zegar pomiaru aktywności (testy kontrolują czas). */
  activityClock?: ActivityClock;
}

/** Payload odpowiedzi bez kluczy transportowych — audio ma osobną ścieżkę. */
type AnswerPayload =
  | { modality: "choice"; optionId: string }
  | { modality: "text"; text: string; inputMethod?: TextInputMethod }
  | { modality: "sequence"; itemIds: string[] }
  | { modality: "selection"; itemIds: string[] }
  | { modality: "assignment"; assignments: Assignment[] }
  | { modality: "dont_remember" }
  | { modality: "skip" };

const POLL_INTERVAL_MS = 1_000;
const POLL_DEADLINE_MS = 90_000;
/** Od wysłania nagrania, wliczając samo żądanie, które klient API trzyma do 30 s. */
const SLOW_RECORDING_MS = 8_000;
/** Dłużej niż limit modelu oceniającego (8 s): inaczej „Dalej” mignęłoby tuż przed „nieocenione”, które można powtórzyć. */
const SLOW_ANSWER_MS = 12_000;
const CHECKING_NOTICE_MS = 500;
/** Wybór, układanie i kartkówka: wynik przychodzi zwykle od razu, więc napis pojawia się dopiero przy wolnym serwerze. */
const CHOICE_NOTICE_MS = 2_000;
/** Najdłuższe czekanie na coś, bez czego można ruszyć (zaległy raport, katalog instrukcji): dłuższe wyglądałoby dla dziecka jak awaria. */
const DELIVERY_WAIT_MS = 5_000;
const REMAINING_BANNER_FROM = 3;
/** Automatyczne nagranie dziecka, które nie czyta: po tylu ms ciszy raz powtarzamy polecenie. */
const SILENCE_PROMPT_MS = 5_000;
/** Limit nagrania po powtórzonym poleceniu: razem z ciszą przed nim nie więcej niż 15 s. */
const AFTER_SILENCE_PROMPT_MS = 9_500;
/** „Posłuchaj i wybierz”: bez startu odtwarzania po tym czasie od żądania autoryzacji — „Pomiń”. */
const LISTEN_NO_START_MS = 6_000;
/** Zapas odblokowania opcji, gdy `ended` nie nadejdzie: długość nagrania + 1 s albo 8 s. */
const LISTEN_UNLOCK_MARGIN_MS = 1_000;
const LISTEN_UNLOCK_FALLBACK_MS = 8_000;

type ListenStimulus = NonNullable<LearningScreen["listenStimulus"]>;

export function messageForError(error: unknown): string {
  if (error instanceof KidTimeoutError) return messages.kid.requestTimedOut;
  if (isNetworkError(error)) return messages.kid.offlineMessage;
  if (error instanceof KidApiError) {
    const byReason: Partial<Record<KidValidationReason, string>> = messages.errors;
    if (error.reason && byReason[error.reason]) return byReason[error.reason]!;
    return messages.errors[error.code] ?? messages.errors.internal!;
  }
  return messages.errors.internal!;
}

/** Zadanie, w którym nagranie jest pytaniem: bez odsłuchu wybór byłby zgadywaniem. */
function isListenTask(task: TaskDto | null | undefined): boolean {
  const kind = task?.prompt.kind;
  return kind === "listening" || kind === "picture_listening" || kind === "lesson_listen_choice";
}

/** Serwer odrzucił koniec zlecony, zanim dziecko wznowiło sesję: sesja trwa dalej. */
function isSessionResumed(error: unknown): boolean {
  return error instanceof KidApiError && error.reason === "session_resumed";
}

function microphoneMissing(error: unknown): boolean {
  return (error as { name?: unknown } | null)?.name === "NotFoundError";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function audioAssetOf(task: TaskDto): string | null {
  if (task.prompt.kind === "exposure" || task.prompt.kind === "listening" || task.prompt.kind === "speech" ||
    task.prompt.kind === "picture_exposure" || task.prompt.kind === "picture_listening" || task.prompt.kind === "picture_speech") {
    return task.prompt.audioAssetId;
  }
  // Audio lekcji jest opcjonalne (przedmiot z TTS) i oferowane WYŁĄCZNIE w
  // ćwiczeniach tekstowych — odsłuch zdania wzorcowego przed odpowiedzią jest
  // dozwolonym wsparciem (wym. 4.6). Typy zamknięte nie niosą pola audioAssetId.
  if (
    task.prompt.kind === "lesson_gap" ||
    task.prompt.kind === "lesson_error_fix" ||
    task.prompt.kind === "lesson_transform" ||
    task.prompt.kind === "lesson_open_answer"
  ) {
    return task.prompt.audioAssetId ?? null;
  }
  return null;
}

/** Gotowe nagranie „Posłuchaj pytania” zadania lekcji, jeśli serwer je dołączył. */
export function questionAudioOf(task: TaskDto): string | null {
  const prompt = task.prompt;
  return "questionAudioAssetId" in prompt && typeof prompt.questionAudioAssetId === "string" ? prompt.questionAudioAssetId : null;
}

/** Zadanie modułu lekcji (`lesson_*`) — tylko ono dostaje odczyt zdania w feedbacku. */
export function isLessonTask(task: TaskDto | null | undefined): boolean {
  return task !== null && task !== undefined && task.exerciseType.startsWith("lesson_");
}

/** Komunikaty mikrofonu o odpowiedzi jeszcze niewysłanej (mów, sprawdź zapis, napisz); gasną po jej wysłaniu. */
const ANSWER_NOTICES: readonly string[] = [messages.kid.dictationInterrupted, messages.kid.dictationHeard, messages.kid.dictationNotHeard,
  messages.kid.dictationTooLong, messages.kid.dictationUnavailable, ...Object.values(messages.kid.recordingMicReady)];
const AUDIO_DISCLOSURE_EXERCISES = new Set(["recall", "spelling", "letter_completion", "speech", "picture_speech", "lesson_gap", "lesson_error_fix", "lesson_transform", "lesson_open_answer"]);

/**
 * Identyfikatory obrazów zadania do ogrzania cache przy prefetchu: pola
 * `imageAssetId` występują jako wizualizacja promptu, opcje obrazkowe
 * i ilustracja karty — zbieramy je rekurencyjnie z publicznego promptu,
 * bez znajomości poszczególnych rodzajów ćwiczeń.
 */
export function imageAssetIdsOf(task: TaskDto): string[] {
  const found = new Set<string>();
  const visit = (value: unknown, depth: number): void => {
    if (depth > 6 || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, depth + 1);
      return;
    }
    for (const [key, entry] of Object.entries(value)) {
      if (key === "imageAssetId" && typeof entry === "string") found.add(entry);
      else visit(entry, depth + 1);
    }
  };
  visit(task.prompt, 0);
  return [...found];
}

export class LearningSessionController {
  readonly #api: KidApi;
  readonly #media: PlatformMedia;
  readonly #storage: LocalPreferences;
  readonly #pollIntervalMs: number;
  readonly #initialChildId: string | undefined;
  readonly #activityDrafts: SessionActivityDraftStore;
  readonly #activityClock: ActivityClock;
  /** O ile zegar serwera wyprzedza zegar urządzenia; `null` = serwer go nie podaje. */
  #serverClockOffsetMs: number | null = null;
  /** Najpóźniejsza chwila podana przez serwer; koniec nie bywa wcześniejszy, nawet gdy zegar urządzenia się cofnie. */
  #lastServerTimeMs = 0;
  /** Chwila końca zamrożona razem z raportem: ponowienia nie udają nowej prośby. */
  #endRequestedAt: string | undefined;
  /** Termin twardego limitu kartkówki na zegarze klienta; null = sesja bez limitu albo starszy serwer. */
  #deadlineMs: number | null = null;

  #screen: KidScreen = { kind: "loading" };
  #listeners = new Set<() => void>();
  #profiles: KidProfileDto[] = [];
  #childId: string | null = null;
  #micDenied = false;
  /** Rodzaj zestawu aktywnej kartkówki — decyduje o kształcie omówienia
   * (lekcja = per cel, słówka = per umiejętność). SessionDto nie niesie
   * rodzaju, więc zapamiętujemy go z karty zestawu, z której wystartowano. */
  #mockDeckKind: "vocabulary" | "lesson" = "vocabulary";
  #recordingMode: RecordingModeDto = "hold";
  #recorder: SpeechRecorder | null = null;
  /** Maszyna VAD aktywnej auto-próby; null poza trybem auto (quick 261021-lsw). */
  #vad: SpeechVad | null = null;
  /** True wyłącznie od auto-startu do zatrzymania auto-próby. */
  #autoCaptureActive = false;
  /** Trwa ponowienie po samym powrocie sieci: dziecko niczego nie dotknęło, więc ta sama awaria nie odzywa się drugi raz. */
  #reconnecting = false;
  #autoBeepCancellation: AbortController | null = null;
  /** Nowe przygotowanie unieważnia stare; sam blur nie odrzuca ręcznej zgody. */
  #microphonePreparationGeneration = 0;
  /** Sygnał „teraz mów" grany w startRecording przez hook onMicrophoneReady. */
  #autoStartBeep: (() => Promise<void>) | null = null;
  /** Zadanie, na którym auto-start już padł — raz na wyświetlenie zadania (SPEC §16). */
  #autoCaptureTaskId: string | null = null;
  /** Polecenie gra, a po nim automat sam zacznie nagrywać. */
  #autoCapturePending = false;
  /** Zadanie, na którym głośnik przerwał polecenie albo automat: po odsłuchu nagrywanie wraca samo. */
  #autoCaptureOwedTaskId: string | null = null;
  /** Zadanie, na którym automat już raz wrócił po głośniku. */
  #autoCaptureReturnedTaskId: string | null = null;
  /** Zadanie, na którym cisza już raz powtórzyła polecenie. */
  #silencePromptedTaskId: string | null = null;
  /** Historyjka, której nagranie już raz próbowało zagrać samo (zatrzask na `taskId`). */
  #storyAutoPlayTaskId: string | null = null;
  /** Generacja odtwarzania, która ustawiła `storyAudioPlaying`; null = nic nie gra. */
  #storyPlayingGeneration: number | null = null;
  /** Sesja z otwartym potwierdzeniem „Koniec”: auto-start czeka na zamknięcie panelu. */
  #endConfirmSessionId: string | null = null;
  /** Otwarcie potwierdzenia „Koniec” unieważnia auto-start w toku, także po zamknięciu panelu. */
  #autoCaptureGeneration = 0;
  /** Ostatnia operacja do ponowienia po powrocie sieci/błędzie aplikacji. */
  #resume: { run: () => Promise<void>; keepsTaskVisible: boolean; waitingFor: "answer" | "step" | null } | null = null;
  /** Nieudany krok poza sesją; `byTap` = ponawia dziecko, nie sam powrót sieci. */
  #initFailure: { step: "profiles" | "decks" | "start" | "end"; retry: (byTap: boolean) => Promise<void> } | null = null;
  /** Numer ostatniego wczytania zadania: spóźnione, które zastąpiło ponowienie, nie rusza ekranu. */
  #loadGeneration = 0;
  /** Próby z pokazanym wynikiem: ta sama odpowiedź wracająca drugą drogą (wysyłka, ponowienie, odpytywanie) nie rusza już ekranu. */
  readonly #shownAttemptIds = new Set<string>();
  /** Zadanie, na którego wynik dziecko nie czekało („Dalej”): spóźniony wynik nie rusza ekranu. */
  #abandonedTaskId: string | null = null;
  #slowResultTimer: ReturnType<typeof setTimeout> | undefined;
  #checkingTimer: ReturnType<typeof setTimeout> | undefined;
  /** Zadanie, które po podpowiedzi czeka na poprawkę („Dalej” idzie wtedy prosto do następnego). */
  #correctableTaskId: string | null = null;
  /** Wybrana opcja próby w toku; do podświetlenia w feedbacku (design 2026-10-09). */
  #pendingChoice: string | null = null;
  /**
   * Następne zadanie pobrane w tle przy feedbacku zakończonej próby: klik
   * „Dalej” pokazuje je bez czekania na sieć i pobranie obrazów. Ważne tylko
   * dla epoki i sesji, dla których je pobrano; błąd pobrania jest odrzucany
   * po cichu, a `continueLearning` wraca wtedy do zwykłego pobrania.
   */
  #nextTaskPrefetch: { epoch: number; sessionId: string; promise: Promise<TaskDto | null> } | null = null;
  /** Wycofuje operacje zdążające po zmianie ekranu/teardown. */
  #epoch = 0;
  #profileRequestSequence = 0;
  #profileRefreshPromise: Promise<boolean> | null = null;
  #recordingGeneration = 0;
  #recordingStartedAt = 0;
  #dictationSeq = 0;
  /** Odliczanie ostatnich sekund nagrania dyktowania; null poza nim. */
  #countdownHandle: ReturnType<typeof setInterval> | null = null;
  #playbackGeneration = 0;
  /**
   * Stopery bodźca „Posłuchaj i wybierz” (brak startu 6 s, zapas odblokowania) —
   * należą do jednej generacji odtwarzania; każde #stopPlayback je kasuje.
   */
  #listenTimers: ReturnType<typeof setTimeout>[] = [];
  /** Generacja odtwarzania, która ustawiła `listenStimulus.playing`; null = nic nie gra. */
  #listenPlayingGeneration: number | null = null;
  /**
   * Numer ostatniego przebiegu odczytu zdania. Licznik jest niezależny od
   * `#playbackGeneration`, bo `#stopPlayback` podbija tę generację przy każdym
   * innym odtwarzaniu; numer przebiegu odróżnia od siebie kolejne odczyty
   * zdania (np. przełączenie tempa w trakcie).
   */
  #sentenceRun = 0;
  /** Rośnie z każdym błędem ręcznego odsłuchu zdania (`sentenceAudioError.seq`). */
  #sentenceErrorSeq = 0;
  /** null = katalog nagrań niewczytany albo niegotowy. */
  #guidance: ReturnType<typeof createGuidanceAudio> | null = null;
  /** Karta w tle: głos nie odzywa się sam. */
  #hidden = false;
  /** Nagranie „spróbuj jeszcze raz” pobraliśmy już zawczasu (raz na uruchomienie aplikacji). */
  #retryVoicePreloaded = false;
  /** Polecenia, które w tej sesji już zagrały same. */
  readonly #instructed = new Set<UiAudioAnyKey>();
  /** Wczytanie zadania, które już się odezwało (StrictMode montuje panel dwa razy). */
  #presentedLoad: number | null = null;
  /** Powód zmiany zadania, którego dziecko nie przeczyta: gra przed następnym zadaniem. */
  #pendingNotice: UiAudioAnyKey | null = null;
  /** Lokalny pomiar aktywności bieżącej sesji; powstaje przy pierwszym zadaniu. */
  #activity: SessionActivityReporter | null = null;
  #activitySessionId: string | null = null;
  /**
   * Raport zamrożony RAZ na sesję (retry końca wysyła ten sam obiekt —
   * identyczny fingerprint zwraca zapisany wynik zamiast konfliktu).
   * undefined = jeszcze nie zamrożony; null = brak raportu (sesja bez zadań).
   */
  #frozenActivityReport: SessionActivityReport | null | undefined = undefined;
  /** Trwające wysyłki zaległych raportów, po jednym łańcuchu na dziecko. */
  readonly #pendingDeliveries = new Map<string, Promise<void>>();
  /** Wynik oceny aktywności ostatnio zakończonej sesji (punkty/błąd). */
  #lastActivityResult: SessionActivityResultDto | null = null;
  #lastActivitySessionId: string | null = null;
  #lastActivityChildId: string | null = null;
  #activityResultTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #activityResultPolling = new Map<string, number>();
  #activityResultRetryAttempts = new Map<string, number>();
  #disposed = false;
  /** Numer ostatniego wywołania `#playCountedAudio` i przebiegu, którego odsłuch jest otwarty w raporcie. */
  #countedPlaybackSeq = 0;
  #openCountedPlayback: number | null = null;

  constructor(deps: LearningSessionDeps) {
    this.#api = deps.api;
    this.#media = deps.media;
    this.#storage = deps.storage;
    this.#pollIntervalMs = deps.pollIntervalMs ?? POLL_INTERVAL_MS;
    this.#initialChildId = deps.initialChildId;
    this.#activityDrafts = deps.activityDrafts ?? createMemoryActivityDraftStore();
    this.#activityClock = deps.activityClock ?? { now: () => Date.now() };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  getScreen = (): KidScreen => this.#screen;

  #emit(): void {
    for (const listener of this.#listeners) listener();
  }

  #learning(): LearningScreen | null {
    return this.#screen.kind === "learning" ? this.#screen : null;
  }

  #setLearning(patch: Partial<LearningScreen>): void {
    if (this.#screen.kind !== "learning") return;
    const recordingPhase = patch.recordingPhase ?? (patch.recording === undefined
      ? this.#screen.recordingPhase
      : patch.recording ? "recording" : "idle");
    this.#screen = {
      ...this.#screen,
      ...patch,
      recordingPhase,
      recording: recordingPhase === "recording",
      automaticRecording: this.#autoCaptureActive && (recordingPhase === "starting" || recordingPhase === "recording"),
    };
    this.#emit();
  }

  #setResume(run: () => Promise<void>, keepsTaskVisible = false, waitingFor: "answer" | "step" | null = "step"): void {
    this.#resume = { run, keepsTaskVisible, waitingFor };
  }

  /** `checkingMs`: po jakim czasie pokazać „Sprawdzam odpowiedź…”; `delayMs` = null, gdy „Dalej” nie może jeszcze zastąpić odpowiedzi. */
  #watchSlowResult(taskId: string, delayMs: number | null, checkingMs?: number): void {
    this.#clearSlowResult();
    const notice = (patch: Pick<LearningScreen, "slowResult" | "checkingAnswer">, afterMs: number) => setTimeout(() => {
      const screen = this.#learning();
      if (screen?.task?.taskId === taskId && screen.busy && !screen.offline && this.#abandonedTaskId !== taskId) this.#setLearning(patch);
    }, afterMs);
    if (delayMs !== null) this.#slowResultTimer = notice({ slowResult: true }, delayMs);
    if (checkingMs !== undefined) this.#checkingTimer = notice({ checkingAnswer: true }, checkingMs);
  }

  #clearSlowResult(): void {
    clearTimeout(this.#slowResultTimer);
    clearTimeout(this.#checkingTimer);
    const screen = this.#learning();
    if (screen?.slowResult || screen?.checkingAnswer) this.#setLearning({ slowResult: false, checkingAnswer: false });
  }

  /** Dziecko nie czeka na wynik: ekran przestaje sprawdzać, a serwer zamknie próbę przy „Dalej”. */
  #abandonResult(): void {
    const screen = this.#learning();
    if (!screen?.task || !(screen.processing || screen.slowResult)) return;
    this.#abandonedTaskId = screen.task.taskId;
    this.#clearSlowResult();
    this.#setLearning({ processing: false, busy: false });
  }

  #stopPlayback(): void {
    this.#playbackGeneration += 1;
    // Przerwane odtwarzanie bodźca nie odblokowuje opcji i nie zostawia pierścienia dźwięku.
    this.#clearListenTimers();
    this.#releaseListenPlaying(this.#listenPlayingGeneration);
    // Autoodtwarzanie historyjki przerwane przez „Dalej” albo inne odtwarzanie gasi pierścień.
    this.#releaseStoryPlaying(this.#storyPlayingGeneration);
    if (this.#guidance) this.#guidance.stop();
    else this.#media.player.stop();
    // Wskaźnik odczytu zdania gaśnie synchronicznie przy każdym innym
    // odtwarzaniu, „Dalej”, nowym zadaniu, pauzie i offline — bez czekania na
    // rozstrzygnięcie play(). Błąd ręcznego odsłuchu zostaje (design §4.1 pkt 3, 5).
    // Po teardown widok już odszedł — bez emisji stanu do słuchaczy.
    const feedback = this.#learning()?.feedback;
    if (!this.#disposed && feedback && ((feedback.sentencePlaying ?? null) !== null || feedback.explanationPlaying === true)) {
      this.#setLearning({ feedback: { ...feedback, sentencePlaying: null, explanationPlaying: false } });
    }
  }

  #clearListenTimers(): void {
    for (const timer of this.#listenTimers) clearTimeout(timer);
    this.#listenTimers = [];
  }

  /**
   * Zmienia stan bodźca bieżącego zadania „Posłuchaj i wybierz” (tworzy go jako
   * `pending`, gdy brak). `open` raz osiągnięty zostaje do końca zadania.
   */
  #patchListenStimulus(taskId: string, patch: Partial<Omit<ListenStimulus, "taskId">>): void {
    const screen = this.#learning();
    if (!screen || screen.task?.taskId !== taskId || !isListenTask(screen.task)) return;
    const current: ListenStimulus = screen.listenStimulus?.taskId === taskId
      ? screen.listenStimulus
      : { taskId, state: "pending", playing: false };
    const next: ListenStimulus = {
      taskId,
      state: current.state === "open" ? "open" : patch.state ?? current.state,
      playing: patch.playing ?? current.playing,
    };
    if (screen.listenStimulus?.taskId === taskId && next.state === current.state && next.playing === current.playing) return;
    this.#setLearning({ listenStimulus: next });
  }

  /** Gasi `playing`, jeśli ustawiła je ta generacja odtwarzania (nowsza zostaje nietknięta). */
  #releaseListenPlaying(generation: number | null): void {
    if (generation === null || this.#listenPlayingGeneration !== generation) return;
    this.#listenPlayingGeneration = null;
    const stimulus = this.#learning()?.listenStimulus;
    if (stimulus?.playing) this.#setLearning({ listenStimulus: { ...stimulus, playing: false } });
  }

  /** Gasi `storyAudioPlaying`, jeśli ustawiła je ta generacja odtwarzania (nowsza zostaje nietknięta). */
  #releaseStoryPlaying(generation: number | null): void {
    if (generation === null || this.#storyPlayingGeneration !== generation) return;
    this.#storyPlayingGeneration = null;
    // Po teardown widok już odszedł — bez emisji stanu do słuchaczy.
    if (!this.#disposed && (this.#learning()?.storyAudioPlaying ?? null) !== null) this.#setLearning({ storyAudioPlaying: null });
  }

  /** Start odtwarzania bodźca lub odczytu zdania zadania „Posłuchaj i wybierz” zapala pierścień. */
  #markListenPlaying(generation: number, taskId: string): void {
    if (generation !== this.#playbackGeneration) return;
    const task = this.#learning()?.task;
    if (task?.taskId !== taskId || !isListenTask(task)) return;
    this.#listenPlayingGeneration = generation;
    this.#patchListenStimulus(taskId, { playing: true });
  }

  /**
   * Odtwarza plik audio rejestrując rzeczywisty odsłuch w lokalnym raporcie.
   * `options.onStarted` (z długością w ms, gdy znana) wołany w tym samym start-callbacku odtwarzacza co pomiar
   * aktywności; `options.rate` trafia do odtwarzacza (brak = tempo 1, bez opcji).
   */
  async #playCountedAudio(url: string, assetId: string, options: { rate?: number; onStarted?: (durationMs: number | null) => void } = {}): Promise<void> {
    const playback = ++this.#countedPlaybackSeq;
    const onStarted = (durationMs: number | null): void => {
      this.#openCountedPlayback = playback;
      this.#activity?.playbackStarted(assetId, durationMs);
      options.onStarted?.(durationMs);
    };
    try {
      if (options.rate === undefined) await this.#media.player.play(url, onStarted);
      else await this.#media.player.play(url, onStarted, { rate: options.rate });
    } finally {
      // Odrzucenie po uruchomieniu start-callbacku też domyka odsłuch —
      // wiszący playback tłumiłby domknięcie bezczynności. Tylko własny:
      // raport dopasowuje koniec po samym `assetId`, więc przerwany przebieg
      // tego samego nagrania (np. zmiana tempa) nie może zamknąć nowego,
      // który zdążył już wystartować.
      if (this.#openCountedPlayback === playback) {
        this.#openCountedPlayback = null;
        this.#activity?.playbackEnded(assetId);
      }
    }
  }

  async #loadGuidance(): Promise<void> {
    try {
      const catalog = await this.#api.readUiAudio();
      this.#guidance = catalog.ready ? createGuidanceAudio(catalog, this.#media.player, (id) => this.#api.mediaUrl(id)) : null;
      this.#preloadRetryVoice();
    } catch {
      // Zostaje poprzedni katalog: spóźniona porażka nie może skasować nowszego.
    }
  }

  /** Bez sieci nagrania nie ma skąd wziąć, więc dziecku, które nie czyta, pobieramy je zawczasu. */
  #preloadRetryVoice(): void {
    const url = this.#guidance?.url("retry") ?? null;
    if (this.#retryVoicePreloaded || url === null || !this.#voiceLed()) return;
    this.#retryVoicePreloaded = true;
    void this.#media.preloadAudio?.(url).catch(() => undefined);
  }

  /** Czy jest nagranie komunikatu; bez niego ekran nie pokazuje głośnika. */
  hasGuidance(key: UiAudioAnyKey): boolean {
    return this.#guidance?.has(key) === true;
  }

  /** Dziecko nie czyta, więc ekran sam mówi, co robić. */
  #voiceLed(childId = this.#childId): boolean {
    const screen = this.#learning();
    if (screen) return screen.session.canRead === false && screen.session.mode !== "mock_test";
    return this.#profiles.find((profile) => profile.childId === childId)?.canRead === false;
  }

  /**
   * Cichy głos dla dziecka, które nie czyta: brak nagrania, zablokowany autoplay i błąd pliku nie są
   * błędem nauki. `false` znaczy, że coś go przerwało i dalszy ciąg (wzorzec, nagrywanie) nie może ruszyć.
   */
  async #speak(key: UiAudioAnyKey, onStarted?: () => void, options?: AudioPlaybackOptions): Promise<boolean> {
    if (this.#disposed || this.#hidden) return false;
    const generation = this.#beginPlayback();
    const epoch = this.#epoch;
    const current = () => !this.#disposed && generation === this.#playbackGeneration && epoch === this.#epoch;
    const guidance = this.#guidance;
    if (!guidance) {
      // Nieudany odczyt katalogu nadrabiamy w tle: następny ekran już się odezwie.
      if (!options?.cachedOnly) void this.#loadGuidance();
      return current();
    }
    if (!guidance.has(key)) return current();
    const noStart = setTimeout(() => { if (current()) guidance.stop(); }, LISTEN_NO_START_MS);
    try {
      await guidance.play(key, () => {
        clearTimeout(noStart);
        if (current()) onStarted?.();
      }, options);
    } catch {
      // Zostaje przycisk.
    } finally {
      clearTimeout(noStart);
    }
    return current();
  }

  #announce(key: UiAudioAnyKey): void {
    if (this.#voiceLed()) void this.#speak(key);
  }

  /** Nagranie się nie udało: sam napis nic nie mówi dziecku, które nie czyta. */
  #announceRecordingRetry(): void {
    if (this.#endConfirmSessionId === null && !this.#reconnecting && this.#learning()?.offline === false) this.#announce("retry");
  }

  /** Karta braku sieci: „spróbuj jeszcze raz” tylko z pamięci przeglądarki, bo pobrać nie ma skąd. */
  #announceOffline(): void {
    if (this.#endConfirmSessionId === null && !this.#reconnecting && this.#voiceLed()) void this.#speak("retry", undefined, { cachedOnly: true });
  }

  /** Pytanie o koniec na głos, to samo co na ekranie: samo po otwarciu i z przycisku. */
  async speakEndQuestion(): Promise<void> {
    if (this.#voiceLed()) await this.#speak(this.#learning() ? "end_question" : "end_set_question");
  }

  /**
   * Zadanie odzywa się samo po zamontowaniu panelu (`LearnScreen.handlePaneMount`), raz na wczytanie:
   * polecenie (pierwsze zadanie danego typu w sesji), wzorzec, na końcu auto-nagrywanie, więc mikrofon
   * nie nagra polecenia. Tylko dla dziecka, które nie czyta; pozostałym wzorzec gra `#loadNext`.
   */
  async presentTask(taskId: string, { capture = true }: { capture?: boolean } = {}): Promise<void> {
    const screen = this.#learning();
    const task = screen?.task;
    if (this.#disposed || this.#hidden || !screen || task?.taskId !== taskId || !this.#voiceLed() ||
        this.#presentedLoad === this.#loadGeneration) return;
    if (this.#endConfirmSessionId !== null) {
      void this.#listenResume(taskId)();
      return;
    }
    if (screen.offline || screen.busy || screen.feedback !== null || screen.recordingPhase !== "idle") return;
    this.#presentedLoad = this.#loadGeneration;
    const notice = this.#pendingNotice;
    this.#pendingNotice = null;
    const instruction = taskGuidanceKey(task);
    this.#autoCapturePending = capture && this.#autoCaptureAllowed(screen);
    const heard = (notice === null || await this.#speak(notice)) &&
      (instruction === null || this.#instructed.has(instruction) || await this.#speak(instruction, () => this.#instructed.add(instruction)));
    this.#autoCapturePending = false;
    if (!heard) return;
    if (task.exerciseType === "exposure") await this.playTaskAudio({ auto: true });
    else if (isListenTask(task)) await this.playListenStimulus({ auto: true });
    else if (capture) await this.autoCaptureSpeech();
  }

  /** Wynik mówi sam za siebie, a po ostatniej pomyłce gra ujawnione słowo, jeśli jest nagranie. */
  async #speakResult(): Promise<void> {
    const screen = this.#learning();
    const task = screen?.task;
    const feedback = screen?.feedback;
    if (!screen || !task || !feedback) return;
    const key = feedbackGuidanceKey(feedback, task.exerciseType, screen.session.canRead !== false);
    if (await this.#speak(key)) await this.#playResultWord(key);
  }

  /** Głośnik w panelu wyniku powtarza całość: komunikat i, jeśli po nim gra, słowo. */
  async playResultGuidance(key: UiAudioAnyKey): Promise<void> {
    if (await this.#playGuidanceKey(key)) await this.#playResultWord(key);
  }

  async #playResultWord(key: UiAudioAnyKey): Promise<void> {
    const screen = this.#learning();
    const task = screen?.task;
    const feedback = screen?.feedback;
    if (!task || !feedback) return;
    // „Prawie!” w mówieniu też każe posłuchać, więc wzorzec gra także przed drugą próbą.
    const almostSpoken = key === "retry" && feedback.modality === "audio" && feedback.dto?.kind === "almost";
    if (key !== "incorrect" && key !== "dont_remember" && !almostSpoken) return;
    if (feedback.dto?.correctAudioAssetId !== undefined) await this.playCorrectOptionAudio();
    else if (isListenTask(task)) await this.#playWord(audioAssetOf(task));
    else await this.playFeedbackAudio({ auto: true });
  }

  /** Cichy odsłuch słowa przy wyniku i po „Nie pamiętam”; awaria pliku nie psuje feedbacku. */
  async #playWord(assetId: string | null | undefined): Promise<void> {
    if (!assetId) return;
    this.#beginPlayback();
    await this.#playCountedAudio(this.#api.mediaUrl(assetId), assetId).catch(() => undefined);
  }

  async playGuidance(key: UiAudioAnyKey): Promise<void> {
    await this.#playGuidanceKey(key);
  }

  /** `true`: nagranie doszło do końca i nic go nie przerwało. */
  async #playGuidanceKey(key: UiAudioAnyKey): Promise<boolean> {
    this.#yieldAutoCapture();
    const screen = this.#learning();
    if (screen && (screen.offline || screen.busy || screen.processing || screen.recordingPhase !== "idle")) return false;
    this.#stopPlayback();
    // Przerwany pierwszy odsłuch zadania: wyróżniony głośnik zamiast cichej blokady opcji.
    this.#interruptListenStimulus();
    const playbackGeneration = this.#playbackGeneration;
    const epoch = this.#epoch;
    try {
      if (!this.hasGuidance(key)) await this.#loadGuidance();
      if (playbackGeneration !== this.#playbackGeneration || epoch !== this.#epoch) return false;
      if (!this.#guidance?.has(key)) throw new Error("UI audio unavailable");
      await this.#guidance.play(key);
      if (playbackGeneration !== this.#playbackGeneration || epoch !== this.#epoch) return false;
      this.#setLearning({ guidanceError: false });
      this.#returnToAutoCapture();
      return true;
    } catch (error) {
      if (playbackGeneration !== this.#playbackGeneration || epoch !== this.#epoch) return false;
      this.#setLearning({ guidanceError: true });
      throw error;
    }
  }

  stopGuidance(): void {
    this.#guidance?.stop();
  }

  #beginPlayback(): number {
    this.#stopPlayback();
    return this.#playbackGeneration;
  }

  /**
   * Start/wznowienie lokalnego pomiaru aktywności sesji. Przy odświeżeniu
   * wznawiamy zapisaną kopię roboczą; przerwa od ostatniego zapisu do powrotu
   * jest oznaczana jako brak obserwacji (design §4). Brak/awaria magazynu nie
   * blokuje nauki — raport odnotuje niepełność.
   */
  #beginActivityMeasurement(sessionId: string): void {
    if (this.#activitySessionId === sessionId) return;
    this.#activity = null;
    this.#activitySessionId = sessionId;
    this.#lastActivityResult = null;
    this.#lastActivitySessionId = null;
    this.#lastActivityChildId = null;
    this.#frozenActivityReport = undefined;
    const draft = this.#activityDrafts.load(sessionId);
    if (draft && "state" in draft) {
      this.#activity = SessionActivityReporter.resume(this.#activityClock, draft.state);
      return;
    }
    this.#activity = new SessionActivityReporter(this.#activityClock);
  }

  /**
   * Serwer prowadzi tę sesję dalej, więc raport z nieudanego końca nie został przyjęty.
   * Bez tego pomiar stanąłby na nim, a ponowne otwarcie aplikacji zakończyłoby nim wznowioną sesję.
   */
  #discardFinalReport(sessionId: string): void {
    if (this.#activitySessionId === sessionId) this.#frozenActivityReport = undefined;
    const draft = this.#activityDrafts.load(sessionId);
    if (!draft || !("state" in draft) || draft.finalPayload === undefined) return;
    const { finalPayload: _rejected, endRequestedAt: _asked, ...measured } = draft;
    this.#activityDrafts.save(measured);
  }

  #syncServerClock(serverTime: string | undefined): void {
    if (serverTime === undefined) return;
    // Każda próbka jest zaniżona o czas odpowiedzi, więc najbliższa prawdy jest największa.
    const serverMs = Date.parse(serverTime);
    this.#serverClockOffsetMs = Math.max(this.#serverClockOffsetMs ?? -Infinity, serverMs - this.#activityClock.now());
    this.#lastServerTimeMs = Math.max(this.#lastServerTimeMs, serverMs);
  }

  /** Bieżąca chwila w czasie serwera; `undefined`, gdy serwer nie podaje swojego zegara. */
  #serverNow(): string | undefined {
    if (this.#serverClockOffsetMs === null) return undefined;
    return new Date(Math.max(this.#activityClock.now() + this.#serverClockOffsetMs, this.#lastServerTimeMs)).toISOString();
  }

  /** Koniec bez raportu. Sesja wznowiona w międzyczasie na innej karcie trwa dalej i to nie jest awaria. */
  async #endWithoutReport(sessionId: string): Promise<void> {
    await this.#api.endSession(sessionId, undefined, this.#serverNow()).catch((error: unknown) => {
      if (!isSessionResumed(error)) throw error;
    });
  }

  async #listDecks(childId: string, options?: { microphoneEnabled?: boolean }): Promise<KidDeckDto[]> {
    const decks = await this.#api.listDecks(childId, options);
    this.#syncServerClock(decks.find((deck) => deck.activeSession)?.activeSession?.serverTime);
    return decks;
  }

  #saveActivityDraft(): void {
    const activity = this.#activity;
    const sessionId = this.#activitySessionId;
    if (!activity || sessionId === null || !activity.started) return;
    const existing = this.#activityDrafts.load(sessionId);
    // Po ACK serwera szkic nie może nadpisać znacznika odzyskiwania wyniku
    // podczas blur/teardown.
    if (existing && "version" in existing) return;
    const saved = this.#activityDrafts.save({
      sessionId,
      savedAtMs: this.#activityClock.now(),
      state: activity.state,
      childId: this.#learning()?.session.childId ?? existing?.childId,
      ...(existing && "state" in existing && existing.finalPayload !== undefined ? {
        finalPayload: existing.finalPayload,
        ...(existing.endRequestedAt === undefined ? {} : { endRequestedAt: existing.endRequestedAt }),
      } : {}),
    });
    if (!saved) activity.markStorageUnavailable();
  }

  #rememberPendingActivityResult(sessionId: string, childId: string): void {
    const pending: PendingActivityResult = { version: 1, sessionId, childId, savedAtMs: this.#activityClock.now() };
    this.#activityDrafts.savePendingResult(pending);
    // Bieżące polling działa także bez localStorage; zapis decyduje tylko o
    // możliwości wznowienia go po przeładowaniu aplikacji.
    this.#scheduleActivityResultPoll(pending);
  }

  #resumePendingActivityResults(): void {
    for (const pending of this.#activityDrafts.listPendingResults()) this.#scheduleActivityResultPoll(pending);
  }

  #scheduleActivityResultPoll(pending: PendingActivityResult): void {
    if (this.#disposed || !this.#api.readSessionActivityResult
      || this.#activityResultTimers.has(pending.sessionId)
      || this.#activityResultPolling.get(pending.sessionId) === this.#epoch) return;
    const attempt = this.#activityResultRetryAttempts.get(pending.sessionId) ?? 0;
    const delay = Math.min(this.#pollIntervalMs * 2 ** attempt, 30_000);
    const timer = setTimeout(() => {
      this.#activityResultTimers.delete(pending.sessionId);
      void this.#pollActivityResult(pending);
    }, delay);
    this.#activityResultTimers.set(pending.sessionId, timer);
  }

  async #pollActivityResult(pending: PendingActivityResult): Promise<void> {
    const epoch = this.#epoch;
    if (this.#disposed || this.#activityResultPolling.get(pending.sessionId) === epoch) return;
    const readActivityResult = this.#api.readSessionActivityResult;
    if (!readActivityResult) return;
    this.#activityResultPolling.set(pending.sessionId, epoch);
    let retry = false;
    let backoffRetry = false;
    try {
      const result = await readActivityResult.call(this.#api, pending.sessionId);
      if (this.#disposed || epoch !== this.#epoch) return;
      if (result.status === "already_started") {
        // To normalny stan oczekiwania na ocenę, nie błąd. Zachowaj krótki,
        // stały interwał, by szybko pokazać wynik po zakończeniu modelu.
        this.#activityResultRetryAttempts.delete(pending.sessionId);
        retry = true;
        return;
      }
      const visibleSummary = this.#screen.kind === "summary"
        && this.#screen.childId === pending.childId && this.#screen.summary.sessionId === pending.sessionId;
      const visibleQuizSummary = (this.#screen.kind === "mockTestSummary" || this.#screen.kind === "lessonMockTestSummary")
        && this.#screen.childId === pending.childId && this.#screen.summary.sessionId === pending.sessionId;
      if (visibleSummary || visibleQuizSummary) {
        this.#lastActivityResult = result;
        this.#lastActivitySessionId = pending.sessionId;
        this.#lastActivityChildId = pending.childId;
        if (this.#screen.kind === "summary") this.#screen = { ...this.#screen, summary: { ...this.#screen.summary, activity: result } };
        this.#emit();
      }
      // listProfiles odświeża wszystkie profile, lecz owner wyniku pozostaje
      // przypięty do znacznika; nigdy nie wiążemy go z aktualnym wyborem UI.
      // Zachowujemy marker i ponawiamy GET terminalnego wyniku, jeśli nie udało
      // się odświeżyć salda właściwego dziecka.
      if (result.status === "evaluated" && this.#profiles.some(profile => profile.childId === pending.childId)) {
        if (!await this.refreshProfiles()) {
          retry = !this.#disposed && epoch === this.#epoch;
          backoffRetry = retry;
          return;
        }
      }
      this.#activityDrafts.remove(pending.sessionId);
      this.#activityResultRetryAttempts.delete(pending.sessionId);
    } catch (error) {
      if (this.#disposed || epoch !== this.#epoch) return;
      // Tylko jawne błędy domenowe są trwałe. Odpowiedź HTML z proxy 502/503
      // i niepoprawne JSON klient mapuje na `internal`; takie błędy są chwilowe.
      if (error instanceof KidApiError && !error.retryable && error.code !== "internal") {
        this.#activityDrafts.remove(pending.sessionId);
        this.#activityResultRetryAttempts.delete(pending.sessionId);
        return;
      }
      // Błędy transportu i serwera ponawiamy z backoffem, zachowując źródło prawdy.
      retry = !this.#disposed;
      backoffRetry = retry;
    } finally {
      if (this.#activityResultPolling.get(pending.sessionId) === epoch) {
        this.#activityResultPolling.delete(pending.sessionId);
      }
      if (retry) {
        if (backoffRetry) {
          this.#activityResultRetryAttempts.set(pending.sessionId, (this.#activityResultRetryAttempts.get(pending.sessionId) ?? 0) + 1);
        }
        this.#scheduleActivityResultPoll(pending);
      }
    }
  }

  /** Ostatni wynik oceny aktywności (punkty/błąd) dla ekranów podsumowania. */
  getActivityResult(): SessionActivityResultDto | null {
    const screenOwner = this.#screen.kind === "summary"
      ? { sessionId: this.#screen.summary.sessionId, childId: this.#screen.childId }
      : this.#screen.kind === "mockTestSummary" || this.#screen.kind === "lessonMockTestSummary"
        ? { sessionId: this.#screen.summary.sessionId, childId: this.#screen.childId }
        : null;
    return screenOwner?.sessionId === this.#lastActivitySessionId && screenOwner.childId === this.#lastActivityChildId
      ? this.#lastActivityResult : null;
  }

  async start(resumeMock = true): Promise<void> {
    // React StrictMode może ponownie uruchomić efekt z tym samym kontrolerem. Tylko wtedy znika też
    // tło ustawione przez teardown: ponowienie po powrocie sieci w ukrytej karcie ma zostać ciche.
    if (this.#disposed) this.#hidden = false;
    this.#disposed = false;
    const epoch = this.#epoch;
    let late = false;
    const guidance = this.#loadGuidance().then(() => {
      // Ekran listy pyta o nagranie przy rysowaniu, więc o spóźnionym trzeba mu powiedzieć.
      if (!late || this.#disposed || this.#screen.kind !== "deck") return;
      this.#screen = { ...this.#screen };
      this.#emit();
    });
    try {
      const profiles = await this.#api.listProfiles();
      if (this.#disposed || epoch !== this.#epoch) return;
      this.#profiles = profiles;
      this.#resumePendingActivityResults();
      await Promise.race([guidance, sleep(DELIVERY_WAIT_MS)]);
      late = true;
      if (this.#disposed || epoch !== this.#epoch) return;
      if (this.#initialChildId !== undefined) {
        const requestedProfile = this.#profiles.find((profile) => profile.childId === this.#initialChildId);
        if (requestedProfile) {
          await this.#openDeckScreen(requestedProfile.childId);
          if (this.#disposed || epoch !== this.#epoch) return;
          await this.#deliverPendingActivity(requestedProfile.childId, epoch);
          if (this.#disposed || epoch !== this.#epoch) return;
          if (resumeMock) await this.#resumeMockFromDecks();
          return;
        }
        // A stale or mistyped profile URL falls back to the available profiles.
        this.#screen = { kind: "profile", profiles: this.#profiles };
      } else {
        this.#screen = { kind: "profile", profiles: this.#profiles };
      }
    } catch (error) {
      if (this.#disposed || epoch !== this.#epoch) return;
      this.#showInitError(error, "profiles", (byTap) => this.start(byTap));
    }
    this.#emit();
  }

  #showInitError(error: unknown, step: "profiles" | "decks" | "start" | "end", retry: (byTap: boolean) => Promise<void>): void {
    const offline = isNetworkError(error);
    const retryAndExit = this.#voiceLed();
    this.#initFailure = { step, retry };
    // Brak nagrań poleceń ma własny tekst w zadaniu („albo zakończ”); tu nie ma czego zakończyć.
    const message = error instanceof KidApiError && error.reason === "picture_guidance_unavailable" ? messages.errors.internal! : messageForError(error);
    this.#screen = { kind: "initError", message, offline,
      ...(retryAndExit ? { retryAndExit } : {}) };
    // Bez katalogu cisza: jego brak mógł być częścią tej samej awarii.
    if (retryAndExit && this.#guidance && !this.#reconnecting) void this.#speak("retry", undefined, offline ? { cachedOnly: true } : undefined);
  }

  async selectProfile(childId: string): Promise<void> {
    await this.#showDecks(childId);
    await this.#resumeMockFromDecks();
  }

  async #showDecks(childId: string): Promise<void> {
    this.#epoch += 1;
    const epoch = this.#epoch;
    this.#teardownRecording();
    this.#stopPlayback();
    this.#screen = { kind: "loading" };
    this.#emit();
    await this.#openDeckScreen(childId);
    await this.#deliverPendingActivity(childId, epoch);
  }

  /** One delivery at a time per child, so the same report is not sent twice in parallel. */
  #deliverPendingActivity(childId: string, epoch: number): Promise<void> {
    const delivery = (this.#pendingDeliveries.get(childId) ?? Promise.resolve()).then(() => this.#sendPendingActivity(childId, epoch));
    this.#pendingDeliveries.set(childId, delivery.catch(() => undefined));
    return delivery;
  }

  /** Redelivers an exact final report left by a closed tab; no new evaluation is made. */
  async #sendPendingActivity(childId: string, epoch: number): Promise<void> {
    const pendingDrafts = this.#activityDrafts.listForChild(childId);
    let acknowledged = false;
    const acknowledgedSessionIds = new Set<string>();
    for (const { sessionId } of pendingDrafts) {
      // Read again: the child may have resumed this session while an earlier report was being sent.
      const draft = this.#activityDrafts.load(sessionId);
      if (!draft || !("state" in draft) || !draft.finalPayload) continue;
      try {
        const summary = await this.#api.endSession(draft.sessionId, draft.finalPayload, draft.endRequestedAt);
        acknowledged = true;
        acknowledgedSessionIds.add(draft.sessionId);
        if (summary.activity?.status === "already_started") {
          this.#rememberPendingActivityResult(draft.sessionId, childId);
          continue;
        }
        if (epoch === this.#epoch && this.#childId === childId) this.#lastActivityResult = summary.activity ?? null;
        this.#activityDrafts.remove(draft.sessionId);
      } catch (error) {
        // Keep the exact payload for a later profile selection/network retry, unless the child has resumed
        // the session since: that end is void. A newer end asked for in the meantime stays.
        if (!isSessionResumed(error)) continue;
        const current = this.#activityDrafts.load(sessionId);
        if (current && "state" in current && current.endRequestedAt === draft.endRequestedAt) this.#discardFinalReport(sessionId);
      }
    }
    // The first deck snapshot may still advertise a mock test whose /end ACK
    // was lost. Refresh only after a successful redelivery, and never let this
    // asynchronous result overwrite a later profile/view selection.
    if (acknowledged && epoch === this.#epoch && this.#screen.kind === "deck" && this.#screen.childId === childId) {
      try {
        const decks = await this.#listDecks(childId, { microphoneEnabled: this.#screen.microphone });
        if (epoch === this.#epoch && this.#screen.kind === "deck" && this.#screen.childId === childId) {
          this.#screen = { ...this.#screen, decks };
          this.#emit();
        }
      } catch {
        // Do not auto-resume a mock session known to have ended using the stale
        // pre-recovery deck snapshot if refreshing that snapshot failed.
        if (epoch === this.#epoch && this.#screen.kind === "deck" && this.#screen.childId === childId) {
          this.#screen = { ...this.#screen, decks: this.#screen.decks.map((deck) =>
            deck.activeSession && acknowledgedSessionIds.has(deck.activeSession.sessionId)
              ? { ...deck, activeSession: null } : deck) };
          this.#emit();
        }
      }
    }
    void this.refreshProfiles();
  }

  async #openDeckScreen(childId: string): Promise<void> {
    const epoch = this.#epoch;
    try {
      // Przed żądaniem: po nieudanej liście nic nie może wrócić do poprzedniego dziecka.
      this.#childId = childId;
      this.#preloadRetryVoice();
      this.#micDenied = this.#storage.read(MIC_DENIED_KEY) === "1";
      const microphone = this.#microphoneChosen(childId);
      const decks = await this.#listDecks(childId, { microphoneEnabled: microphone });
      if (epoch !== this.#epoch) return;
      this.#recordingMode = this.#profiles.find((profile) => profile.childId === childId)?.recordingMode ?? "hold";
      this.#screen = {
        kind: "deck",
        profiles: this.#profiles,
        childId,
        decks,
        microphone,
        micDenied: this.#micDenied,
      };
    } catch (error) {
      if (epoch !== this.#epoch) return;
      this.#showInitError(error, "decks", (byTap) => byTap ? this.selectProfile(childId) : this.#showDecks(childId));
    }
    if (epoch !== this.#epoch) return;
    this.#emit();
    if (this.#screen.kind === "deck" && this.#screen.childId === childId) {
      this.#announce(this.#screen.decks.length === 0 ? "ask_parent_deck" : "deck_select");
      void this.refreshProfiles().then(() => {
        if (epoch !== this.#epoch || this.#screen.kind !== "deck" || this.#screen.childId !== childId) return;
        this.#recordingMode = this.#profiles.find((profile) => profile.childId === childId)?.recordingMode ?? "hold";
      });
    }
  }

  async #resumeMockFromDecks(): Promise<void> {
    if (this.#screen.kind !== "deck") return;
    const activeMock = this.#screen.decks.find(d => d.activeSession?.mode === "mock_test");
    if (activeMock) await this.startMockTest(activeMock.deckId);
  }

  /** Zapamiętany wybór dziecka; odmowa przeglądarki i brak mikrofonu dotyczą urządzenia i wygrywają (SPEC §14). */
  #microphoneChosen(childId: string): boolean {
    return !this.#micDenied && this.#storage.read(micChoiceKey(childId)) === "1";
  }

  #setMicDenied(denied: boolean): void {
    this.#micDenied = denied;
    if (denied) this.#storage.write(MIC_DENIED_KEY, "1");
    else this.#storage.remove(MIC_DENIED_KEY);
  }

  async setMicrophone(on: boolean): Promise<void> {
    if (this.#screen.kind !== "deck") return;
    const choiceKey = micChoiceKey(this.#screen.childId);
    if (on) {
      this.#storage.write(choiceKey, "1");
      // Jawne włączenie czyści odmowę: przełącznik pozwala wrócić do nagrywania (SPEC §14).
      this.#setMicDenied(false);
    } else {
      this.#storage.remove(choiceKey);
    }
    this.#screen = { ...this.#screen, microphone: on, micDenied: this.#micDenied };
    this.#emit();
    const epoch = ++this.#epoch;
    try {
      const decks = await this.#listDecks(this.#screen.childId, { microphoneEnabled: on });
      if (epoch !== this.#epoch || this.#screen.kind !== "deck") return;
      this.#screen = { ...this.#screen, decks };
      this.#emit();
    } catch {
      // A temporary refresh failure does not discard the explicit local choice.
    }
  }

  /**
   * Powrót na stronę: lista mogła przeczekać okno wznowienia. Karty zmieniają się tylko razem
   * z zaczętą sesją, żeby zwykły powrót nie przesuwał ich pod palcem.
   */
  async refreshDecks(): Promise<void> {
    if (this.#screen.kind !== "deck") return;
    const epoch = this.#epoch;
    const activeIds = (decks: KidDeckDto[]) => decks.flatMap((deck) => deck.activeSession?.sessionId ?? []).join();
    try {
      const decks = await this.#listDecks(this.#screen.childId, { microphoneEnabled: this.#screen.microphone });
      if (epoch !== this.#epoch || this.#screen.kind !== "deck" || activeIds(decks) === activeIds(this.#screen.decks)) return;
      this.#screen = { ...this.#screen, decks };
      this.#emit();
    } catch {
      // Bez sieci zostaje ostatnia znana lista.
    }
  }

  async startMockTest(deckId: string): Promise<void> {
    await this.startLearning(deckId, "mock_test");
  }

  /** Bez wznawiania kartkówki: z ekranu błędu wracałoby się w ten sam błąd. */
  async backToDecks(): Promise<void> {
    if (this.#childId !== null) await this.#showDecks(this.#childId);
  }

  /** Dokąd wychodzi się z ekranu błędu; `null` = nie ma dokąd (przycisku brak, „Wstecz” opuszcza aplikację). */
  initErrorExit(): "decks" | "profiles" | null {
    const step = this.#initFailure?.step;
    if (step === "start" || step === "end") return "decks";
    return step === "decks" && this.hasManyProfiles() ? "profiles" : null;
  }

  async startLearning(deckId: string, mode: "training" | "mock_test" = "training"): Promise<void> {
    if (this.#screen.kind !== "deck") return;
    this.#stopPlayback();
    const deckScreen = this.#screen;
    const startingEpoch = this.#epoch;
    const microphone = mode !== "mock_test" && deckScreen.microphone && this.#storage.read(MIC_DENIED_KEY) !== "1";
    if (microphone) {
      this.#screen = { kind: "loading" };
      this.#emit();
      await this.refreshProfiles();
      if (startingEpoch !== this.#epoch || this.#screen.kind !== "loading") return;
      this.#screen = { ...deckScreen, profiles: this.#profiles };
      this.#emit();
    }
    if (startingEpoch !== this.#epoch || this.#screen.kind !== "deck") return;
    const { childId } = deckScreen;
    this.#recordingMode = this.#profiles.find((profile) => profile.childId === childId)?.recordingMode ?? "hold";
    const selectedDeck = deckScreen.decks.find((deck) => deck.deckId === deckId);
    if (selectedDeck?.resumeOnly && selectedDeck.activeSession?.mode === "mock_test") mode = "mock_test";
    if (mode === "mock_test") {
      this.#mockDeckKind = deckScreen.decks.find(d => d.deckId === deckId)?.kind === "lesson" ? "lesson" : "vocabulary";
    }
    this.#epoch += 1;
    const epoch = this.#epoch;
    this.#screen = { kind: "loading" };
    this.#emit();
    // nowa sesja nie dziedziczy wyboru z poprzedniej (np. przerwanego awarią)
    this.#pendingChoice = null;
    this.#instructed.clear();
    this.#pendingNotice = null;
    // Zaległy raport kończy swoją sesję na serwerze, więc zwykle zdąży przed wznowieniem.
    // Po limicie start rusza mimo to: koniec sprzed wznowienia serwer wtedy odrzuca (`requestedAt`).
    await Promise.race([this.#pendingDeliveries.get(childId), sleep(DELIVERY_WAIT_MS)]);
    if (epoch !== this.#epoch) return;
    const requestedAtMs = this.#activityClock.now();
    try {
      const session = await this.#api.startSession({ childId, deckId, microphoneEnabled: mode === "mock_test" ? false : microphone, mode, supportsPictureVocabulary: true, supportsPictureRecognition: true });
      this.#syncServerClock(session.serverTime);
      if (epoch !== this.#epoch) return;
      this.#beginActivityMeasurement(session.sessionId);
      this.#discardFinalReport(session.sessionId);
      // Od wysłania żądania, żeby termin klienta nie wypadał później niż termin serwera.
      this.#deadlineMs = session.timeRemainingSeconds === undefined ? null : requestedAtMs + session.timeRemainingSeconds * 1000;
      if (session.mode === "mock_test" && (!session.resumed || session.tasksIssued === 0)) {
        this.#screen = { kind: "mockTestReady", session }; this.#emit(); return;
      }
      // Sesję z mikrofonem mogło zacząć inne urządzenie albo dziecko przed jego wyłączeniem: przełącznik wygrywa.
      // Ekran pokazuje wtedy „Nagrywanie wyłączone”, bo mikrofon działa; odmowa i brak urządzenia to osobny stan.
      const switchedOff = session.resumed && session.microphoneEnabled && !microphone && !this.#micDenied;
      this.#screen = {
        kind: "learning",
        session: switchedOff ? { ...session, microphoneEnabled: false } : session,
        task: null,
        feedback: null,
        reveal: null,
        offline: false,
        busy: true,
        micDenied: this.#micDenied,
        recordingMode: this.#recordingMode,
        microphoneReady: false,
        recordingPhase: "idle",
        inputLevel: null,
        recordingNotice: null, technicalRecordingIssue: false,
        recording: false,
        processing: false,
        error: null,
        guidanceError: false,
      };
      this.#emit();
      if (session.resumed && session.microphoneEnabled && (this.#micDenied || switchedOff) && !session.canRead && session.vocabularyFormat === "picture") {
        await this.#disableSessionMicrophone(session, true);
        return;
      }
      await this.#loadNext(epoch, session.sessionId);
    } catch (error) {
      if (epoch !== this.#epoch) return;
      let failure = error;
      if (error instanceof KidApiError && error.code === "conflict") {
        try {
          const decks = await this.#listDecks(childId, { microphoneEnabled: deckScreen.microphone });
          if (epoch !== this.#epoch) return;
          const active = decks.find(d => d.activeSession);
          if (active) { this.#screen = { kind: "sessionConflict", active, childId }; this.#emit(); return; }
        } catch (listError) {
          if (epoch !== this.#epoch) return;
          failure = listError;
        }
      }
      this.#showInitError(failure, "start", () => {
        this.#screen = { ...deckScreen, profiles: this.#profiles };
        return this.startLearning(deckId, mode);
      });
      this.#emit();
    }
  }

  async beginMockTest(): Promise<void> {
    if (this.#screen.kind !== "mockTestReady") return;
    const session = this.#screen.session;
    this.#screen = { kind: "learning", session, task: null, feedback: null, reveal: null, offline: false, busy: true,
      micDenied: false, microphoneReady: false, recordingPhase: "idle", inputLevel: null, recordingNotice: null, technicalRecordingIssue: false,
      recordingMode: this.#recordingMode,
      recording: false, processing: false, error: null, guidanceError: false };
    this.#emit(); await this.#loadNext(this.#epoch, session.sessionId);
  }

  async cancelMockTest(): Promise<void> {
    if (this.#screen.kind !== "mockTestReady") return;
    const { sessionId, childId } = this.#screen.session;
    await this.#endWithoutReport(sessionId);
    await this.#openDeckScreen(childId);
    await this.#resumeMockFromDecks();
  }

  async resumeConflictingSession(): Promise<void> {
    if (this.#screen.kind !== "sessionConflict") return;
    const { childId, active } = this.#screen;
    this.#screen = { kind: "deck", childId, profiles: this.#profiles, decks: [active], microphone: this.#microphoneChosen(childId), micDenied: this.#micDenied };
    if (active.activeSession!.mode === "daily_round") {
      await this.#endWithoutReport(active.activeSession!.sessionId);
      await this.startLearning(active.deckId, "training");
      return;
    }
    await this.startLearning(active.deckId, active.activeSession!.mode);
  }

  async closeConflictingSession(): Promise<void> {
    if (this.#screen.kind !== "sessionConflict") return;
    const { childId, active } = this.#screen;
    const { sessionId } = active.activeSession!;
    this.#beginActivityMeasurement(sessionId);
    if (await this.#endWithReport(this.#epoch, sessionId, childId)) await this.#showDecks(childId);
  }

  /** Koniec zaczętej sesji z listy zestawów: ten sam raport i podsumowanie co po ✕ w trakcie nauki. */
  async endActiveSession(deck: KidDeckDto): Promise<void> {
    const active = deck.activeSession;
    if (this.#screen.kind !== "deck" || !active) return;
    const deckScreen = this.#screen;
    const { childId } = deckScreen;
    const epoch = ++this.#epoch;
    this.#stopPlayback();
    this.#screen = { kind: "loading" };
    this.#emit();
    this.#beginActivityMeasurement(active.sessionId);
    try {
      const summary = await this.#endWithReport(epoch, active.sessionId, childId);
      if (summary === null) return;
      if (active.mode !== "training") {
        await this.#openDeckScreen(childId);
        return;
      }
      this.#screen = { kind: "summary", childId, profiles: this.#profiles, summary, finished: false };
      this.#emit();
      this.#announce("summary");
      void this.refreshProfiles();
    } catch (error) {
      if (epoch !== this.#epoch) return;
      this.#showInitError(error, "end", () => {
        this.#screen = deckScreen;
        return this.endActiveSession(deck);
      });
      this.#emit();
    }
  }

  /**
   * Prefetch następnego zadania przy feedbacku ZAKOŃCZONEJ próby (nie retry,
   * nie kartkówka — ta nie pokazuje feedbacku): serwer wydaje zadanie
   * i pieczętuje ekspozycje tak samo jak przy zwykłym pobraniu, a klient
   * trzyma je w pamięci do kliknięcia „Dalej”. Obrazy zadania ogrzewamy
   * od razu, żeby nie pobierały się dopiero po przejściu. Zadanie nie jest
   * pokazywane ani mierzone jako wyświetlone przed kliknięciem.
   */
  #prefetchNextTask(epoch: number, sessionId: string): void {
    if (this.#nextTaskPrefetch?.epoch === epoch && this.#nextTaskPrefetch.sessionId === sessionId) return;
    const promise = this.#api.nextTask(sessionId);
    this.#nextTaskPrefetch = { epoch, sessionId, promise };
    void promise.then((task) => {
      if (task === null || this.#nextTaskPrefetch?.promise !== promise) return;
      for (const assetId of imageAssetIdsOf(task)) {
        void this.#media.preloadImage?.(this.#api.mediaUrl(assetId)).catch(() => undefined);
      }
    }, () => undefined);
  }

  /** Pobiera wynik prefetchu dla bieżącej epoki/sesji albo zgłasza jego brak. */
  async #takePrefetchedTask(epoch: number, sessionId: string): Promise<{ hit: true; task: TaskDto | null } | { hit: false }> {
    const prefetch = this.#nextTaskPrefetch;
    if (!prefetch || prefetch.epoch !== epoch || prefetch.sessionId !== sessionId) return { hit: false };
    this.#nextTaskPrefetch = null;
    try {
      return { hit: true, task: await prefetch.promise };
    } catch {
      // Prefetch nie zmienia semantyki błędu: zwykłe pobranie w #loadNext
      // ponawia żądanie i przechodzi normalną obsługę awarii/sieci.
      return { hit: false };
    }
  }

  /** Limit czasu kartkówki minął: odrzucenie (409) znaczy teraz sesję zamkniętą po czasie, więc prowadzi do omówienia. */
  #timeIsUp(): boolean {
    return this.#deadlineMs !== null && this.#activityClock.now() >= this.#deadlineMs;
  }

  async #loadNext(epoch: number, sessionId: string, end: SessionEnd = "task_done"): Promise<void> {
    const generation = ++this.#loadGeneration;
    // Odświeżenie otwartego zadania („task_open”) niczego dziecku nie zabiera: jego szkic zostaje.
    this.#setResume(() => this.#loadNext(epoch, sessionId, end), false, end === "task_open" ? null : "step");
    void this.#readMicrophonePermission();
    try {
      const prefetched = await this.#takePrefetchedTask(epoch, sessionId);
      const task = prefetched.hit ? prefetched.task : await this.#api.nextTask(sessionId);
      if (epoch !== this.#epoch || generation !== this.#loadGeneration || this.#screen.kind !== "learning") return;
      if (task === null) {
        await this.#finishSession(epoch, end);
        return;
      }
      this.#discardFinalReport(sessionId);
      // Ponowienie dotyczy odtąd zadania, na które dziecko jeszcze nie odpowiedziało.
      this.#setResume(() => this.#loadNext(epoch, sessionId, "task_open"));
      // odsłuch poprzedniego zadania nie przenosi się do następnego
      this.#stopPlayback();
      // nowo wyświetlone zadanie dopuszcza auto-start; stan auto-próby
      // poprzedniej karty nie przetrwa przejścia (SPEC §16)
      this.#resetAutoCapture();
      this.#autoCaptureTaskId = null;
      this.#autoCaptureOwedTaskId = null;
      this.#autoCaptureReturnedTaskId = null;
      this.#abandonedTaskId = null;
      if (task.correction) this.#correctableTaskId = task.taskId;
      // Powrót z tła albo sieci wczytuje to samo zadanie: wynik dyktowania, także nieudanego, ma dotrwać do dziecka.
      const sameTask = this.#screen.task?.taskId === task.taskId;
      const keptNotice = sameTask && this.#dictationLimitMs(this.#screen) !== null
        ? this.#screen.recordingNotice : null;
      this.#screen = {
        ...this.#screen,
        task,
        feedback: null,
        reveal: null,
        busy: false,
        transitioning: false,
        pendingChoiceId: null,
        offline: false,
        processing: false,
        slowResult: false,
        checkingAnswer: false,
        awaiting: null,
        recordingPhase: "idle",
        inputLevel: null,
        recordingNotice: keptNotice, technicalRecordingIssue: false,
        error: null,
        taskAudioError: null,
        questionAudioError: false,
        storyAudioPlaying: null,
        // „Posłuchaj i wybierz”: opcje czekają na pierwszy odsłuch nowego zadania; raz otwarte przetrwają powrót z tła.
        listenStimulus: isListenTask(task)
          ? { taskId: task.taskId, state: sameTask && this.#screen.listenStimulus?.state === "open" ? "open" : "pending", playing: false } : null,
      };
      this.#emit();
      // Pierwsze otrzymane zadanie uruchamia lokalny pomiar (design §2) — także
      // wznowione z pendingAttemptId (ocena w trakcie po odświeżeniu), żeby czas
      // tego zadania był mierzony, a jego próba trafiła do właściwego zadania.
      this.#activity?.taskShown(task.taskId, task.exerciseType);
      this.#saveActivityDraft();
      if (task.pendingAttemptId) {
        this.#activity?.pause("technical_wait");
        this.#saveActivityDraft();
        this.#setLearning({ processing: true, busy: true, awaiting: "result" });
        const typed = task.pendingAnswer !== undefined;
        this.#watchSlowResult(task.taskId, typed ? SLOW_ANSWER_MS : SLOW_RECORDING_MS, typed ? CHECKING_NOTICE_MS : undefined);
        await this.#pollAttempt(task.pendingAttemptId, epoch, Date.now() + POLL_DEADLINE_MS, task.taskId);
        return;
      }
      // prezentacja od razu odtwarza wzorcową wymowę, a pytanie słuchowe
      // stanowi treść zadania (SPEC §12.1, §12.2); ograniczenia urządzenia
      // łapiemy cicho — pozostaje widoczny przycisk odsłuchu
      // Pod otwartym „Koniec” nic nie gra samo: po powrocie do nauki zostaje przycisk odsłuchu.
      const quiet = this.#endConfirmSessionId !== null;
      const voiceLed = this.#voiceLed();
      if (voiceLed) {
        // Nowe zadanie odezwie się po zamontowaniu panelu; to samo (powrót z tła) nie montuje go od nowa.
        if (sameTask) void this.presentTask(task.taskId, { capture: false });
      } else if (task.exerciseType === "exposure") {
        if (!quiet) void this.playTaskAudio().catch(() => undefined);
      } else if (isListenTask(task) && !(task.prompt.kind === "lesson_listen_choice" && this.#screen.session.mode === "mock_test")) {
        // „Posłuchaj i wybierz”: nagranie jest treścią zadania — gramy je raz od razu (także zadanie
        // z prefetchu; nie przy pendingAttemptId).
        if (quiet) void this.#listenResume(task.taskId)();
        else void this.playListenStimulus({ auto: true }).catch(() => undefined);
      }
      if (task.prompt.kind === "lesson_listen_choice" && this.#screen.session.mode !== "mock_test") {
        // Po powrocie z offline (`markOffline` → `retry`) zadanie zostaje — bez ponownego
        // pobrania i autoodtwarzania (spec §8); nieotwarty bodziec przechodzi w `blocked`.
        this.#setResume(this.#listenResume(task.taskId), true);
      }
    } catch (error) {
      if (epoch !== this.#epoch || generation !== this.#loadGeneration || this.#screen.kind !== "learning") return;
      this.#handleFailure(error);
    }
  }

  /**
   * Kończy sesję na serwerze razem z raportem aktywności z tego urządzenia
   * i zapamiętuje jego wynik. `null`: dziecko jest już na innym ekranie.
   */
  async #endWithReport(epoch: number, sessionId: string, childId: string): Promise<SessionSummaryDto | null> {
    // Zamrożenie raportu PRZED zakończeniem, dokładnie raz na sesję: retry
    // transportowe ponawia żądanie z tym SAMYM obiektem (identyczny fingerprint),
    // więc serwer zwraca zapisany wynik zamiast konfliktu (macierz „Retry transportu").
    if (this.#frozenActivityReport === undefined) {
      this.#frozenActivityReport = this.#activity !== null && this.#activity.started ? this.#activity.freeze() : null;
      this.#endRequestedAt = this.#serverNow();
      if (this.#frozenActivityReport) {
        const state = this.#activity!.state;
        if (!this.#activityDrafts.save({
          sessionId,
          childId,
          savedAtMs: this.#activityClock.now(),
          state,
          finalPayload: this.#frozenActivityReport,
          ...(this.#endRequestedAt === undefined ? {} : { endRequestedAt: this.#endRequestedAt }),
        })) this.#activity!.markStorageUnavailable();
      }
    }
    const report = this.#frozenActivityReport ?? undefined;
    const requestedAt = this.#endRequestedAt;
    const summary = await this.#api.endSession(sessionId, report, requestedAt).catch((error: unknown) => {
      // Dziecko wznowiło już tę sesję na innej karcie: ten koniec jest nieważny.
      if (isSessionResumed(error)) return null;
      // Sesję zakończyło już inne urządzenie z własnym raportem: bez raportu serwer oddaje zapisany wynik.
      if (report === undefined || !(error instanceof KidApiError) || error.code !== "conflict") throw error;
      return this.#api.endSession(sessionId, undefined, requestedAt);
    });
    if (epoch !== this.#epoch) return null;
    if (summary === null) {
      this.#discardFinalReport(sessionId);
      await this.#showDecks(childId);
      return null;
    }
    this.#lastActivityResult = summary.activity ?? null;
    this.#lastActivitySessionId = sessionId;
    this.#lastActivityChildId = childId;
    // Po zaakceptowaniu raportu nie zachowujemy już payloadu aktywności.
    // Pending zawiera tylko identyfikator sesji i właściciela wyniku.
    if (report !== undefined && summary.activity?.status === "already_started") {
      this.#rememberPendingActivityResult(sessionId, childId);
    } else if (report !== undefined) {
      this.#activityDrafts.remove(sessionId);
    }
    return summary;
  }

  async #finishSession(epoch: number, end: SessionEnd): Promise<void> {
    if (this.#screen.kind !== "learning") return;
    const { sessionId, childId, mode } = this.#screen.session;
    const lastTask = this.#screen.task;
    const timedOut = end !== "manual" && this.#timeIsUp();
    this.#setResume(() => this.#finishSession(epoch, end));
    try {
      const summary = await this.#endWithReport(epoch, sessionId, childId);
      if (summary === null || this.#screen.kind !== "learning") return;
      if (mode !== "mock_test") {
        this.#teardownRecording();
        this.#stopPlayback();
        const finished = end === "task_done" && summary.state === "completed" &&
          lastTask !== null && (lastTask.remainingScreens ?? lastTask.remainingAssessed) <= 1;
        // Serwer mógł zapisać limit już przy pobraniu z wyprzedzeniem, zanim dziecko samo zakończyło.
        const timeLimitReached = end !== "manual" && summary.timeLimitReached === true;
        const allDone = lessonAllDone(summary, finished, this.#screen.session.taskBudget);
        this.#screen = { kind: "summary", childId, profiles: this.#profiles, summary, finished, allDone, timeLimitReached };
        // Sesja mogła się skończyć pod otwartym pytaniem: zamykany panel nie może uciszyć podsumowania.
        this.#endConfirmSessionId = null;
        this.#emit();
        this.#announce(allDone ? "summary_all_done" : "summary");
        void this.refreshProfiles();
        return;
      }
      void this.refreshProfiles();
      if (mode === "mock_test" && this.#mockDeckKind === "lesson") {
        this.#teardownRecording();
        this.#stopPlayback();
        const pendingSummary: LessonMockTestSummaryDto = {
          sessionId, deckId: this.#screen.session.deckId, state: summary.state, complete: summary.state === "completed",
          taskBudget: this.#screen.session.taskBudget, answeredCount: summary.assessedTasksIssued, solutions: [],
        };
        this.#screen = { kind: "lessonMockTestSummary", childId, summary: pendingSummary, timedOut, detailsLoading: true, detailsError: false };
        this.#emit();
        void this.retryMockTestSummaryDetails();
        return;
      }
      this.#teardownRecording();
      this.#stopPlayback();
      const pendingSummary: MockTestSummaryDto = {
        sessionId, deckId: this.#screen.session.deckId, state: summary.state, complete: summary.state === "completed",
        taskBudget: this.#screen.session.taskBudget, answeredCount: summary.assessedTasksIssued, solutions: [],
      };
      this.#screen = { kind: "mockTestSummary", childId, summary: pendingSummary, timedOut, detailsLoading: true, detailsError: false };
      this.#emit();
      void this.retryMockTestSummaryDetails();
    } catch (error) {
      if (epoch !== this.#epoch || this.#screen.kind !== "learning") return;
      this.#handleFailure(error);
    }
  }

  /** Ponawia pobranie szczegółów kartkówki bez opuszczania podsumowania. */
  async retryMockTestSummaryDetails(): Promise<void> {
    const initial = this.#screen;
    if (initial.kind !== "mockTestSummary" && initial.kind !== "lessonMockTestSummary") return;
    const epoch = this.#epoch;
    const { sessionId } = initial.summary;
    this.#screen = { ...initial, detailsLoading: true, detailsError: false };
    this.#emit();
    try {
      if (initial.kind === "mockTestSummary") {
        const summary = await this.#api.readMockTestSummary(sessionId);
        if (this.#disposed || epoch !== this.#epoch || this.#screen.kind !== "mockTestSummary"
          || this.#screen.summary.sessionId !== sessionId || this.#screen.childId !== initial.childId) return;
        this.#screen = { ...this.#screen, summary, detailsLoading: false, detailsError: false };
      } else {
        const summary = await this.#api.readLessonMockTestSummary(sessionId);
        if (this.#disposed || epoch !== this.#epoch || this.#screen.kind !== "lessonMockTestSummary"
          || this.#screen.summary.sessionId !== sessionId || this.#screen.childId !== initial.childId) return;
        this.#screen = { ...this.#screen, summary, detailsLoading: false, detailsError: false };
      }
    } catch {
      if (this.#disposed || epoch !== this.#epoch || this.#screen.kind !== initial.kind
        || this.#screen.summary.sessionId !== sessionId || this.#screen.childId !== initial.childId) return;
      this.#screen = { ...this.#screen, detailsLoading: false, detailsError: true };
    }
    this.#emit();
  }

  /** Dalej po feedbacku albo ponowne podejście, gdy zadanie na to pozwala. */
  async continueLearning(): Promise<void> {
    const screen = this.#learning();
    if (!screen || screen.busy) return;
    this.#stopPlayback();
    if (screen.feedback?.retry) {
      const { chosenOptionId, dto } = screen.feedback;
      const solutionSeen = chosenOptionId !== undefined && dto?.correctText !== undefined;
      // Komunikat mikrofonu dotyczył poprzedniej odpowiedzi, nie poprawki.
      this.#setLearning({ feedback: null, recordingNotice: null, ...(solutionSeen && screen.task ? { reorderedTaskId: screen.task.taskId } : {}) });
      // W zadaniu ze słuchania słowo jest pytaniem: druga próba zaczyna się od niego, tą samą drogą co głośnik.
      void this.playListenStimulus({ auto: true });
      return;
    }
    this.#activity?.pause("technical_wait");
    this.#saveActivityDraft();
    this.#setLearning({ busy: true, transitioning: true, pendingChoiceId: null });
    await this.#loadNext(this.#epoch, screen.session.sessionId);
  }

  async endNow(): Promise<void> {
    const screen = this.#learning();
    if (!screen || (screen.busy && !screen.awaiting)) return;
    // Odpowiedź albo następne zadanie w drodze nie ruszają już kończonego ekranu.
    this.#epoch += 1;
    this.#clearSlowResult();
    this.#teardownRecording();
    this.#stopPlayback();
    this.#setLearning({ busy: true, transitioning: true, processing: false, awaiting: null });
    await this.#finishSession(this.#epoch, "manual");
  }

  /**
   * Otwarcie potwierdzenia „Koniec”: trwające nagranie przepada bez wysłania,
   * odtwarzanie milknie. Wysyłane już nagranie („stopping”) kończy się zwykłym
   * trybem, a mikrofon nie startuje ponownie sam po powrocie do zadania.
   * Do `releaseEndConfirm` auto-start jest wstrzymany: także ten, który czeka
   * na odczyt uprawnienia, bo po każdym oczekiwaniu ponownie pyta
   * `#autoCaptureAllowed`, a osobna generacja auto-startu unieważnia go także
   * wtedy, gdy panel zamknięto przed końcem oczekiwania. Generacja nagrania
   * zostaje, żeby nie unieważnić obsługi błędu wysłanej już próby.
   */
  holdForEndConfirm(): void {
    const screen = this.#learning();
    if (!screen) return;
    this.#endConfirmSessionId = screen.session.sessionId;
    this.#autoCaptureOwedTaskId = null;
    this.#autoCaptureGeneration += 1;
    if (screen.recordingPhase === "preparing" || screen.recordingPhase === "starting" || screen.recordingPhase === "recording") {
      this.cancelRecording();
    }
    this.#stopPlayback();
    this.#interruptListenStimulus();
    void this.speakEndQuestion();
  }

  /** Zamknięcie potwierdzenia „Koniec”: ucisza pytanie i znosi blokadę auto-startu, niczego nie uruchamia. */
  releaseEndConfirm(): void {
    if (this.#endConfirmSessionId === null) return;
    this.#endConfirmSessionId = null;
    this.stopGuidance();
  }

  async completePresentation(): Promise<void> {
    const screen = this.#learning();
    if (!screen?.task || screen.busy || (screen.task.exerciseType !== "exposure" && screen.task.exerciseType !== "lesson_card" && screen.task.exerciseType !== "lesson_story")) return;
    const epoch = this.#epoch;
    const sessionId = screen.session.sessionId;
    const taskId = screen.task.taskId;
    // „Dalej” kończy odsłuch karty i historyjki (także autoodtwarzanie) przed przejściem (design szkoły §12.4).
    this.#stopPlayback();
    this.#setLearning({ busy: true, transitioning: true, questionAudioError: false });
    this.#activity?.recordInteraction();
    this.#activity?.pause("technical_wait");
    const complete = async (): Promise<void> => {
      await this.#api.completePresentation(taskId);
      if (this.#resume?.run !== complete) return;
      await this.#loadNext(epoch, sessionId);
    };
    this.#setResume(complete);
    try {
      await complete();
    } catch (error) {
      if (epoch !== this.#epoch || this.#screen.kind !== "learning" || this.#resume?.run !== complete) return;
      this.#handleFailure(error);
    }
  }

  async answerChoice(optionId: string): Promise<void> {
    // „Posłuchaj i wybierz”: bez odsłuchu odpowiedź byłaby zgadywaniem — opcje czekają na `open`.
    const screen = this.#learning();
    if (screen?.task && isListenTask(screen.task) &&
        (screen.listenStimulus?.taskId !== screen.task.taskId || screen.listenStimulus.state !== "open")) return;
    await this.#submitAnswer({ modality: "choice", optionId });
  }

  /**
   * Odpowiedź tekstowa; `speech` = tekst pochodzi z dyktowania w tym zadaniu
   * (serwer sprawdza, że dyktowanie było, i sam liczy, czy tekst poprawiono).
   */
  async answerText(text: string, inputMethod: TextInputMethod = "keyboard"): Promise<void> {
    await this.#submitAnswer({ modality: "text", text: text.trim(), ...(inputMethod === "speech" ? { inputMethod } : {}) });
  }

  /** Odpowiedź `sequence` (ułożone klocki `lesson_order`). */
  async answerSequence(itemIds: string[]): Promise<void> {
    await this.#submitAnswer({ modality: "sequence", itemIds });
  }

  /** Odpowiedź `selection` (zaznaczone pojęcia `lesson_keywords`; zbiór bez kolejności). */
  async answerSelection(itemIds: string[]): Promise<void> {
    await this.#submitAnswer({ modality: "selection", itemIds: [...new Set(itemIds)] });
  }

  /** Przypisania „Połącz w pary” / „Pogrupuj”; kompletność i poprawność sprawdza serwer. */
  async answerAssignment(assignments: Assignment[]): Promise<void> {
    await this.#submitAnswer({ modality: "assignment", assignments: assignments.map((entry) => ({ itemId: entry.itemId, targetId: entry.targetId })) });
  }

  /** „Nie pamiętam — pokaż”: ujawnienie z zapisem ekspozycji przed treścią (SPEC §15.1). */
  async notRemember(): Promise<void> {
    const screen = this.#learning();
    if (!screen?.task || screen.busy || screen.offline) return;
    // Przy poprawce („Pokaż odpowiedź”) i przy wyborze słowa do obrazka wynik sam niesie rozwiązanie:
    // bez karty podpowiedzi przed nim.
    if (screen.session.mode === "mock_test" || this.#correctableTaskId === screen.task.taskId || screen.task.prompt.kind === "picture_recognition") { await this.#submitAnswer({ modality: "dont_remember" }); return; }
    const epoch = this.#epoch;
    const taskId = screen.task.taskId;
    const task = screen.task;
    // Podpowiedź po „Nie pamiętam” nie może grać razem z nagraniem pytania.
    this.#stopPlayback();
    this.#setLearning({ taskAudioError: null, questionAudioError: false });
    this.#setLearning({ busy: true });
    const disclose = async (): Promise<void> => {
      const disclosure = await this.#api.authorizeDisclosure(taskId, "hint");
      // Ujawnienie, które zastąpiło ponowienie, nie może pokazać słowa na następnym zadaniu.
      if (epoch !== this.#epoch || this.#learning() === null || this.#resume?.run !== disclose) return;
      this.#setLearning({ reveal: { target: disclosure.reveal?.target ?? "", ...(task.prompt.kind === "picture_recall" ? { visual: task.prompt.visual, ...(disclosure.audioAssetId ? { audioAssetId: disclosure.audioAssetId } : {}) } : {}) }, busy: false, transitioning: false });
      // Serwer zapisał ujawnienie, zanim odesłał słowo, więc pierwszy odsłuch nie prosi o drugą zgodę.
      if (this.#voiceLed() && !this.#hidden && this.#endConfirmSessionId === null) void this.#playWord(disclosure.audioAssetId);
    };
    this.#setResume(disclose);
    try {
      await disclose();
    } catch (error) {
      if (epoch !== this.#epoch || this.#screen.kind !== "learning" || this.#resume?.run !== disclose) return;
      this.#handleFailure(error);
    }
  }

  /** Potwierdzenie ujawnionego słowa wysyła zadeklarowaną trudność. */
  async confirmReveal(): Promise<void> {
    await this.#submitAnswer({ modality: "dont_remember" });
  }

  async playRevealAudio(): Promise<void> {
    const screen = this.#learning();
    const reveal = screen?.reveal;
    const task = screen?.task;
    if (!screen || !task || !reveal?.audioAssetId || screen.offline || screen.busy) return;
    const generation = this.#beginPlayback();
    const epoch = this.#epoch;
    try {
      const authorization = await this.#api.authorizeDisclosure(task.taskId, "audio");
      const current = this.#learning();
      if (generation !== this.#playbackGeneration || epoch !== this.#epoch || current?.task?.taskId !== task.taskId || !authorization.audioAssetId) return;
      await this.#playCountedAudio(this.#api.mediaUrl(authorization.audioAssetId), authorization.audioAssetId);
    } catch {
      if (generation === this.#playbackGeneration && epoch === this.#epoch) this.#handleFailure(new Error("Audio playback failed"));
    }
  }

  async skip(): Promise<void> {
    if (this.#autoCaptureActive) this.cancelRecording();
    if (this.#learning()?.offline !== true) this.#abandonResult();
    await this.#submitAnswer({ modality: "skip" });
  }

  async #submitAnswer(input: AnswerPayload): Promise<void> {
    const screen = this.#learning();
    if (!screen?.task || screen.busy || screen.offline) return;
    const epoch = this.#epoch;
    const taskId = screen.task.taskId;
    // Komunikat o audio zadania gaśnie przy odpowiedzi tylko w „Posłuchaj i wybierz” (nie wisi nad
    // feedbackiem pominięcia); w pozostałych typach zostaje, żeby układ był stabilny do werdyktu.
    const clearTaskAudioError = isListenTask(screen.task);
    this.#setLearning({ busy: true, transitioning: true, questionAudioError: false,
      awaiting: input.modality === "skip" || this.#abandonedTaskId === taskId ? "next" : "result",
      ...(clearTaskAudioError ? { taskAudioError: null } : {}),
      // Początek tekstu: po dwóch nieudanych dyktowaniach dochodzi „Napisz odpowiedź w polu.”
      ...(ANSWER_NOTICES.some((notice) => screen.recordingNotice?.startsWith(notice)) ? { recordingNotice: null } : {}),
      pendingChoiceId: input.modality === "choice" ? input.optionId : null });
    this.#activity?.recordInteraction();
    this.#activity?.pause("technical_wait");
    this.#stopPlayback();
    this.#pendingChoice = input.modality === "choice" ? input.optionId : null;
    const clientAttemptId = randomUUID();
    const send = async (): Promise<void> => {
      // Kartkówka liczy czas dopiero od potwierdzenia serwera: „Dalej” mogłoby wyprzedzić
      // odpowiedź, której zapis jeszcze trwa, i ją zastąpić.
      const training = screen.session.mode !== "mock_test";
      if (input.modality !== "skip") this.#watchSlowResult(taskId, training ? SLOW_ANSWER_MS : null,
        input.modality === "dont_remember" ? undefined : input.modality === "text" && training ? CHECKING_NOTICE_MS : CHOICE_NOTICE_MS);
      const attempt = await this.#api.submitAnswer({ ...input, taskId, clientAttemptId });
      await this.#applyAttempt(attempt, epoch, taskId);
    };
    this.#setResume(send, false, input.modality === "skip" || input.modality === "dont_remember" ? "step" : "answer");
    try {
      await send();
    } catch (error) {
      // Spóźniona awaria wysyłki, którą zastąpiło ponowienie, nie zasłania następnego zadania.
      if (epoch !== this.#epoch || this.#screen.kind !== "learning" || this.#resume?.run !== send) return;
      if (this.#skipOvertaken(error)) {
        await this.#loadNext(epoch, screen.session.sessionId);
        return;
      }
      if (screen.session.mode === "mock_test" && error instanceof KidApiError && error.code === "conflict") {
        if (this.#timeIsUp()) { await this.#loadNext(epoch, screen.session.sessionId); return; }
        this.#setResume(() => this.#loadNext(epoch, screen.session.sessionId));
      }
      this.#handleFailure(error);
    }
  }

  /** „Dalej” ze sprawdzania dotarło już po wyniku: zadanie jest zamknięte, więc idziemy do następnego. */
  #skipOvertaken(error: unknown): boolean {
    return error instanceof KidApiError && error.code === "conflict" && this.#abandonedTaskId !== null &&
      this.#abandonedTaskId === this.#learning()?.task?.taskId;
  }

  async #applyAttempt(attempt: AttemptDto, epoch: number, expectedTaskId: string): Promise<void> {
    if (epoch !== this.#epoch || this.#screen.kind !== "learning" || this.#screen.task?.taskId !== expectedTaskId ||
        this.#shownAttemptIds.has(attempt.attemptId) ||
        (this.#abandonedTaskId === expectedTaskId && attempt.modality !== "skip")) return;
    // Próba przyjęta przez serwer: łączymy raport z faktyczną odpowiedzią.
    this.#activity?.attemptSubmitted(attempt.attemptId);
    if (attempt.state === "processing") {
      this.#setLearning({ processing: true, busy: true });
      if (this.#screen.session.mode === "mock_test") this.#watchSlowResult(expectedTaskId, SLOW_ANSWER_MS);
      await this.#pollAttempt(attempt.attemptId, epoch, Date.now() + POLL_DEADLINE_MS, expectedTaskId);
      return;
    }
    await this.#showResult(attempt, epoch);
  }

  async #pollAttempt(attemptId: string, epoch: number, deadline: number, expectedTaskId?: string): Promise<void> {
    const taskId = expectedTaskId ?? (this.#learning()?.task?.taskId ?? "");
    // Wynik mógł przyjść inną drogą: odpytywanie nie zmienia wtedy ekranu ani ponowienia następnego kroku.
    const stale = (): boolean =>
      epoch !== this.#epoch || this.#learning()?.task?.taskId !== taskId || this.#shownAttemptIds.has(attemptId) || this.#abandonedTaskId === taskId;
    this.#setResume(() => {
      this.#watchSlowResult(taskId, this.#learning()?.session.mode === "mock_test" ? SLOW_ANSWER_MS : SLOW_RECORDING_MS);
      return this.#pollAttempt(attemptId, epoch, deadline, taskId);
    }, false, "answer");
    try {
      const attempt = await this.#api.readAttempt(attemptId);
      this.#reconnecting = false;
      if (stale()) return;
      if (attempt.state === "processing" && Date.now() < deadline) {
        await sleep(this.#pollIntervalMs);
        if (stale()) return;
        await this.#pollAttempt(attemptId, epoch, deadline, taskId);
        return;
      }
      await this.#showResult(attempt, epoch);
    } catch (error) {
      if (stale()) return;
      this.#handleFailure(error);
    }
  }

  async #showResult(attempt: AttemptDto, epoch: number): Promise<void> {
    if (epoch !== this.#epoch || this.#screen.kind !== "learning") return;
    // Wciąż oceniana po limicie czasu może jeszcze przynieść wynik.
    if (attempt.state !== "processing") this.#shownAttemptIds.add(attempt.attemptId);
    this.#resume = null;
    this.#clearSlowResult();
    const chosenOptionId = this.#pendingChoice;
    this.#pendingChoice = null;
    if (this.#screen.session.mode === "mock_test") {
      this.#setLearning({ feedback: null, reveal: null, processing: false, busy: true, answerSaved: true });
      await this.#loadNext(epoch, this.#screen.session.sessionId); return;
    }
    // Pominięcie nie ma własnego wyniku do pokazania: dziecko już zdecydowało, że idzie dalej.
    if (attempt.modality === "skip" && attempt.taskState !== "issued") {
      this.#setLearning({ processing: false, busy: true });
      await this.#loadNext(epoch, this.#screen.session.sessionId);
      return;
    }
    // „Rozumiem” potwierdziło już pokazany wzorzec. Po zapisaniu trudności
    // przechodzimy do wsparcia, bez drugiego feedbacku na zamkniętym formularzu.
    // Wyjątek: lekcja z nagraniem zdania — pokazujemy wynik z odczytem
    // i „Posłuchaj zdania” do kliknięcia „Dalej” (design odczytu zdania §1, §7);
    // tak samo lekcja z wyjaśnieniem ćwiczenia (`hintPl`), żeby dziecko je przeczytało.
    const sentenceReadback = attempt.feedback?.correctAudioAssetId !== undefined && isLessonTask(this.#screen.task);
    const lessonExplanation = attempt.feedback?.hintPl !== undefined && isLessonTask(this.#screen.task);
    if (attempt.modality === "dont_remember" && this.#screen.reveal !== null && attempt.taskState !== "issued" && !sentenceReadback && !lessonExplanation) {
      // Zachowaj wzorzec do atomowej podmiany zadania w #loadNext:
      // usunięcie reveal wcześniej odsłoniłoby poprzedni formularz na czas sieci.
      this.#setLearning({ feedback: null, processing: false, busy: true });
      await this.#loadNext(epoch, this.#screen.session.sessionId);
      return;
    }
    if (attempt.taskState === "issued" && attempt.feedback?.kind === "lesson_hint") this.#correctableTaskId = attempt.taskId;
    this.#screen = {
      ...this.#screen,
      busy: false,
      transitioning: false,
      awaiting: null,
      pendingChoiceId: null,
      processing: false,
      // feedback zastępuje panel ujawnienia podpowiedzi
      reveal: null,
      feedback: {
        dto: attempt.feedback,
        retry: attempt.taskState === "issued",
        attemptId: attempt.attemptId,
        modality: attempt.modality,
        ...(chosenOptionId !== null ? { chosenOptionId } : {}),
        ...(attempt.itemResults ? { itemResults: attempt.itemResults } : {}),
        ...(attempt.answerFormatHint ? { answerFormatHint: attempt.answerFormatHint } : {}),
      },
    };
    // Drugie podejście tego samego zadania: pomiar trwa dalej bez zmiany zadania.
    this.#emit();
    // Wynik na ekranie kończy oczekiwanie techniczne: czytanie i namysł to praca.
    this.#activity?.resultShown();
    this.#saveActivityDraft();
    // Zakończona próba: następne zadanie i jego obrazy pobieramy już teraz,
    // w czasie oglądania feedbacku — klik „Dalej” nie czeka na sieć (przy
    // retry zadanie zostaje to samo, więc nie ma czego pobierać).
    // Wyjątek: feedback mowy z odsłuchem wzorca — serwer autoryzuje go tylko
    // dla najnowszego zadania sesji, więc wydanie następnego przed kliknięciem
    // „Posłuchaj” kończyłoby się konfliktem i błędem audio na karcie wyniku.
    if (attempt.taskState !== "issued" && attempt.feedback?.referenceAudioAvailable !== true) {
      this.#prefetchNextTask(epoch, this.#screen.session.sessionId);
    }
    // Lekcja: feedback z rozwiązaniem niesie nagranie pełnego zdania — gramy je
    // raz od razu (design odczytu zdania §7). Zablokowane autoodtwarzanie i błąd
    // pliku są ciche; zostaje przycisk „Posłuchaj zdania” w doku.
    if (this.#endConfirmSessionId !== null) return;
    if (this.#voiceLed()) void this.#speakResult();
    else if (sentenceReadback) {
      void this.#playSentence("normal", { manual: false });
    }
  }

  /**
   * Odczyt pełnego zdania w feedbacku lekcji (automatycznie po wyniku i ręcznie
   * z doku). Identyfikator przyszedł z oceną, a serwer zapieczętował ujawnienie
   * (`audio_issued`) przed odpowiedzią HTTP — odtwarzamy plik bezpośrednio.
   * `picture_recognition` ma własny, ręczny odsłuch słowa (`playCorrectOptionAudio`).
   */
  async playSentenceAudio(rate: SentenceRate = "normal"): Promise<void> {
    await this.#playSentence(rate, { manual: true });
  }

  /**
   * Jeden przebieg odczytu zdania (design kontynuacji odczytu §4.1). Wskaźnik
   * i błąd zapisujemy tylko, gdy przebieg jest nadal ostatni, niezakończony,
   * nieprzerwany przez `#stopPlayback` i dotyczy tego samego wyniku (`attemptId`)
   * — spóźniony start lub koniec nie dotknie nowego odczytu ani następnego
   * zadania. Każdy zapis robi spread z BIEŻĄCEGO feedbacku w chwili zapisu.
   * Strażnik sprawdza oprócz `#sentenceRun` także `#playbackGeneration` i epokę:
   * każde zatrzymanie podbija generację, więc spóźnione `onStarted` po przerwaniu
   * przez „?” albo odsłuch pytania (ten sam wynik, ten sam numer przebiegu) nie
   * zapali zgaszonego już wskaźnika — nie upraszczaj go do samego numeru przebiegu.
   * Autoodczyt (`manual: false`) nigdy nie ustawia błędu: zablokowane
   * autoodtwarzanie jest ciche, zostaje przycisk w doku.
   */
  async #playSentence(rate: SentenceRate, { manual }: { manual: boolean }): Promise<void> {
    await this.#playFeedbackRecording(rate, { manual });
  }

  /**
   * Wspólny przebieg nagrań doku lekcji (zdanie w obu tempach i wyjaśnienie): ten
   * sam numer przebiegu, generacja, epoka i `attemptId` (patrz `#playSentence`).
   * Start dowolnego nagrania gasi błąd poprzedniego ręcznego odsłuchu.
   */
  async #playFeedbackRecording(recording: FeedbackRecording, { manual }: { manual: boolean }): Promise<void> {
    const screen = this.#learning();
    const feedback = screen?.feedback;
    const assetId = recording === "explanation" ? feedback?.dto?.explanationAudioAssetId : feedback?.dto?.correctAudioAssetId;
    if (this.#disposed || !screen || !isLessonTask(screen.task) || feedback === null || feedback === undefined ||
        assetId === undefined || screen.offline || screen.busy || screen.recordingPhase !== "idle") return;
    const run = ++this.#sentenceRun;
    const attemptId = feedback.attemptId;
    const epoch = this.#epoch;
    const taskId = screen.task!.taskId;
    // Poprzednie odtwarzanie (np. pytanie, odczyt w innym tempie) ustępuje;
    // „Dalej”, nowe zadanie i każde inne odtwarzanie przerywają odczyt przez #stopPlayback.
    const playbackGeneration = this.#beginPlayback();
    let finished = false;
    const currentFeedback = (): NonNullable<LearningScreen["feedback"]> | null => {
      if (finished || run !== this.#sentenceRun || playbackGeneration !== this.#playbackGeneration || epoch !== this.#epoch) return null;
      const now = this.#learning()?.feedback;
      return now && now.attemptId === attemptId ? now : null;
    };
    let failed = false;
    try {
      await this.#playCountedAudio(this.#api.mediaUrl(assetId), assetId, {
        ...(recording === "slow" ? { rate: SLOW_PLAYBACK_RATE } : {}),
        onStarted: () => {
          // „Posłuchaj i wybierz”: odczyt gra z przycisku w poleceniu — pierścień dźwięku na czas odczytu.
          this.#markListenPlaying(playbackGeneration, taskId);
          const now = currentFeedback();
          if (!now) return;
          const playing = recording === "explanation"
            ? { sentencePlaying: null, explanationPlaying: true }
            : { sentencePlaying: recording, explanationPlaying: false };
          this.#setLearning({ feedback: { ...now, ...playing, sentenceAudioError: null } });
        },
      });
    } catch {
      // Błąd sieci traktujemy jak każdy inny błąd odsłuchu: bez trybu offline —
      // utratę połączenia wykrywają inne ścieżki kontrolera (§4.1 pkt 5).
      failed = true;
    }
    this.#releaseListenPlaying(playbackGeneration);
    const now = currentFeedback();
    finished = true;
    if (!now) return;
    if (failed && manual) {
      this.#setLearning({ feedback: {
        ...now, sentencePlaying: null, explanationPlaying: false, sentenceAudioError: { rate: recording, seq: ++this.#sentenceErrorSeq },
      } });
    } else if ((now.sentencePlaying ?? null) !== null || now.explanationPlaying === true) {
      this.#setLearning({ feedback: { ...now, sentencePlaying: null, explanationPlaying: false } });
    }
  }

  /**
   * „Posłuchaj wyjaśnienia” w doku lekcji — wyłącznie ręcznie, bez
   * autoodtwarzania. Serwer zapieczętował ujawnienie (`audio_issued`) przy
   * ocenie, więc odtwarzamy plik bezpośrednio; odczyt zdania i każde inne
   * odtwarzanie ustępują (#beginPlayback), a „Dalej” przerywa wyjaśnienie.
   * Wskaźnik (`explanationPlaying`), ponowne dotknięcie i błąd ręcznego odsłuchu
   * działają jak przy „Posłuchaj zdania” (wspólny `#playFeedbackRecording`).
   */
  async playExplanationAudio(): Promise<void> {
    await this.#playFeedbackRecording("explanation", { manual: true });
  }

  /** Odtwarza wzorzec wskazany przez serwer dla nadal widocznej karty wyniku. */
  async playFeedbackAudio({ auto = false }: { auto?: boolean } = {}): Promise<void> {
    const screen = this.#learning();
    const feedback = screen?.feedback;
    if (!screen || !screen.task || !feedback?.dto?.referenceAudioAvailable || screen.offline ||
        screen.recordingPhase !== "idle" || screen.processing || screen.busy) return;
    const epoch = this.#epoch;
    const taskId = screen.task.taskId;
    const attemptId = feedback.attemptId;
    const playbackGeneration = this.#beginPlayback();
    // Spread z bieżącego feedbacku: #beginPlayback mógł właśnie zgasić wskaźnik odczytu zdania.
    this.#setLearning({ feedback: { ...(this.#learning()?.feedback ?? feedback), audioError: false } });
    try {
      const authorization = await this.#api.authorizeFeedbackAudio(attemptId);
      const current = this.#learning();
      if (playbackGeneration !== this.#playbackGeneration || epoch !== this.#epoch || !current ||
          current.offline || current.recordingPhase !== "idle" || current.processing ||
          current.task?.taskId !== taskId || current.feedback?.attemptId !== attemptId) return;
      if (authorization.attemptId !== attemptId || authorization.taskId !== taskId) return;
      await this.#playCountedAudio(this.#api.mediaUrl(authorization.audioAssetId), authorization.audioAssetId);
      const afterPlay = this.#learning();
      if (playbackGeneration !== this.#playbackGeneration || epoch !== this.#epoch || !afterPlay ||
          afterPlay.task?.taskId !== taskId || afterPlay.feedback?.attemptId !== attemptId) return;
    } catch {
      const current = this.#learning();
      if (!auto && playbackGeneration === this.#playbackGeneration && epoch === this.#epoch && current?.task?.taskId === taskId && current.feedback?.attemptId === attemptId) {
        this.#setLearning({ feedback: { ...current.feedback, audioError: true } });
      }
    }
  }

  /**
   * Odsłuch poprawnego słowa w feedbacku `picture_recognition`: identyfikator
   * wysłał serwer razem z oceną (z pieczęcią audio_issued przed HTTP), więc
   * odtwarzamy plik bezpośrednio, bez ponownej autoryzacji ujawnienia.
   */
  async playCorrectOptionAudio(): Promise<void> {
    const screen = this.#learning();
    const feedback = screen?.feedback;
    const assetId = feedback?.dto?.correctAudioAssetId;
    const taskId = screen?.task?.taskId;
    if (!screen || !screen.task || taskId === undefined || feedback === null || feedback === undefined ||
        assetId === undefined || screen.offline || screen.busy) return;
    const epoch = this.#epoch;
    const playbackGeneration = this.#beginPlayback();
    const feedbackAttemptId = feedback.attemptId;
    try {
      await this.#playCountedAudio(this.#api.mediaUrl(assetId), assetId);
      const current = this.#learning();
      if (playbackGeneration !== this.#playbackGeneration || epoch !== this.#epoch ||
          current?.task?.taskId !== taskId || current.feedback?.attemptId !== feedbackAttemptId) return;
    } catch {
      // Odsłuch jest dodatkiem wzmacniającym skojarzenie: awaria pliku nie
      // psuje feedbacku ani przebiegu — przycisk po prostu nic nie odtwarza.
    }
  }

  /**
   * Odtworzenie audio zadania — znaczenie zależy od typu ćwiczenia (SPEC §13.2):
   * pytanie słuchowe i prezentacja są częścią zadania; wzorzec w recall/
   * pisowni/ćwiczeniu wymowy wymaga zgody serwera PRZED odtworzeniem, także
   * gdy plik jest już w cache przeglądarki (arch §9.2).
   */
  async playTaskAudio({ auto = false }: { auto?: boolean } = {}): Promise<void> {
    this.#yieldAutoCapture();
    const screen = this.#learning();
    if (!screen?.task || screen.offline || screen.recordingPhase !== "idle" || screen.processing) return;
    if (isListenTask(screen.task)) {
      await this.playListenStimulus();
      return;
    }
    const task = screen.task;
    this.#setLearning({ taskAudioError: null });
    const playbackGeneration = this.#beginPlayback();
    const epoch = this.#epoch;
    let assetId = audioAssetOf(task);
    if (task.prompt.kind === "picture_recall") {
      try {
        const authorization = await this.#api.authorizeDisclosure(task.taskId, "audio");
        const current = this.#learning();
        if (playbackGeneration !== this.#playbackGeneration || epoch !== this.#epoch || !current || current.offline || current.recordingPhase !== "idle" || current.processing || current.task?.taskId !== task.taskId) return;
        assetId = authorization.audioAssetId ?? null;
      } catch (error) {
        const current = this.#learning();
        if (playbackGeneration === this.#playbackGeneration && epoch === this.#epoch &&
            current?.session.sessionId === screen.session.sessionId && current.task?.taskId === task.taskId) {
          this.#setResume(() => this.playTaskAudio(), true);
          this.#handleFailure(error);
        }
        return;
      }
    }
    if (!assetId) return;
    if (task.prompt.kind !== "picture_recall" && AUDIO_DISCLOSURE_EXERCISES.has(task.exerciseType)) {
      try {
        await this.#api.authorizeDisclosure(task.taskId, "audio");
      } catch (error) {
        const current = this.#learning();
        if (playbackGeneration === this.#playbackGeneration && epoch === this.#epoch && current?.session.sessionId === screen.session.sessionId && current.task?.taskId === task.taskId) {
          this.#setResume(() => this.playTaskAudio(), true);
          this.#handleFailure(error);
        }
        return;
      }
      const current = this.#learning();
      if (playbackGeneration !== this.#playbackGeneration || epoch !== this.#epoch || !current || current.offline || current.recordingPhase !== "idle" || current.processing || current.session.sessionId !== screen.session.sessionId || current.task?.taskId !== task.taskId) return;
    }
    try {
      await this.#playCountedAudio(this.#api.mediaUrl(assetId), assetId);
      const current = this.#learning();
      if (playbackGeneration !== this.#playbackGeneration || epoch !== this.#epoch || !current || current.offline || current.recordingPhase !== "idle" || current.task?.taskId !== task.taskId) return;
      this.#returnToAutoCapture();
    } catch (error) {
      // Rozróżniamy blokadę autoplay od uszkodzonego/niedostępnego pliku.
      const current = this.#learning();
      if (playbackGeneration !== this.#playbackGeneration || epoch !== this.#epoch || current?.task?.taskId !== task.taskId) return;
      if (isNetworkError(error)) {
        this.#handleFailure(error);
      } else {
        const blocked = (error as { name?: unknown } | null)?.name === "NotAllowedError";
        // Zablokowany głos dziecka, które nie czyta, jest cichy: komunikatu nie przeczyta, a głośnik działa.
        if (!blocked || !auto) this.#setLearning({ taskAudioError: blocked ? "blocked" : "failed" });
      }
    }
  }

  /**
   * Przerwany bodziec „Posłuchaj i wybierz” (potwierdzenie końca, tło, utrata fokusu):
   * `#stopPlayback` kasuje stoper braku startu, a nieotwarty bodziec zostałby w cichym
   * `pending` z zablokowanymi opcjami, a bodziec już `blocked` — bez licznika „Pomiń”.
   * Przechodzi więc ścieżką wznowienia z offline: `blocked` (status i wyróżniony głośnik),
   * a po 6 s „Pomiń”. Bodziec otwarty i zadanie z wynikiem zostają bez zmian.
   */
  #interruptListenStimulus(): void {
    const screen = this.#learning();
    const stimulus = screen?.listenStimulus;
    if (!screen?.task || screen.offline || screen.feedback !== null || stimulus?.taskId !== screen.task.taskId ||
        (stimulus.state !== "pending" && stimulus.state !== "blocked")) return;
    void this.#listenResume(stimulus.taskId)();
  }

  /**
   * Wznowienie zadania słuchowego po powrocie z offline: bez autoodtwarzania. Bodziec, który
   * nie był otwarty (`pending` albo już `blocked`), przechodzi w `blocked` — status i wyróżniony głośnik. W lekcji po
   * 6 s bez naciśnięcia w `unavailable` („Pomiń”), jak przy zablokowanym autoodtwarzaniu; w słówkach
   * czeka na dotknięcie, bo nic się jeszcze nie zepsuło.
   */
  #listenResume(taskId: string): () => Promise<void> {
    return async () => {
      const stimulus = this.#learning()?.listenStimulus;
      if (stimulus?.taskId !== taskId || (stimulus.state !== "pending" && stimulus.state !== "blocked")) return;
      // Także już zablokowany bodziec: #stopPlayback skasował jego licznik, więc uzbrajamy go od nowa.
      this.#patchListenStimulus(taskId, { state: "blocked", playing: false });
      if (this.#learning()?.task?.prompt.kind !== "lesson_listen_choice") return;
      const epoch = this.#epoch;
      this.#listenTimers.push(setTimeout(() => {
        const current = this.#learning();
        if (epoch !== this.#epoch || !current || current.offline || current.feedback !== null ||
            current.listenStimulus?.taskId !== taskId || current.listenStimulus.state !== "blocked") return;
        this.#patchListenStimulus(taskId, { state: "unavailable" });
      }, LISTEN_NO_START_MS));
    };
  }

  /**
   * Bodziec „Posłuchaj i wybierz” (`lesson_listen_choice`, spec §8): autoryzacja
   * nagrania (`audio_issued` przed wydaniem id), potem odtworzenie. Opcje otwiera
   * (`open`) dopiero koniec odtwarzania przy niezmienionej generacji — przerwanie
   * rozstrzyga `play()` tak samo jak koniec, więc go nie odblokowuje — albo zapas
   * `durationMs + 1 s` (8 s bez długości) od startu. Bez startu po 6 s od żądania
   * autoryzacji: `unavailable` („Pomiń”, przycisk nadal działa). `NotAllowedError`:
   * `blocked` przy autoodtwarzaniu (status, po 6 s „Pomiń”), `unavailable`
   * z komunikatem przy ręcznym naciśnięciu. Odmowa autoryzacji i błąd pliku:
   * `unavailable` — cicho przy autoodtwarzaniu, z komunikatem przy ręcznym naciśnięciu. Błąd sieci: zwykła
   * ścieżka offline, a ponowienie niczego samo nie odtwarza. Po odpowiedzi nic nie
   * robi — odczyt zdania z feedbacku gra `playSentenceAudio`.
   *
   * Słówka i obrazki (`listening`, `picture_listening`) mają nagranie wprost w zadaniu, więc zgodę bierze
   * tylko kartkówka. Zablokowane czekają na dotknięcie, a nieudane od razu pokazują komunikat i „Dalej”.
   */
  async playListenStimulus(options: { auto?: boolean } = {}): Promise<void> {
    const auto = options.auto === true;
    const screen = this.#learning();
    const task = screen?.task;
    if (!screen || !task || !isListenTask(task) || screen.feedback !== null ||
        screen.offline || screen.busy || screen.processing || screen.recordingPhase !== "idle") return;
    const lesson = task.prompt.kind === "lesson_listen_choice";
    const taskId = task.taskId;
    const epoch = this.#epoch;
    const generation = this.#beginPlayback();
    const previous = this.#learning()?.listenStimulus;
    // Nowa próba gasi status blokady; `unavailable` zostaje („Pomiń”) do udanego odsłuchu.
    this.#setLearning({
      taskAudioError: null,
      listenStimulus: {
        taskId,
        state: previous?.taskId === taskId && previous.state !== "blocked" ? previous.state : "pending",
        playing: false,
      },
    });
    const stale = (): boolean => {
      const current = this.#learning();
      return generation !== this.#playbackGeneration || epoch !== this.#epoch || !current ||
        current.task?.taskId !== taskId || current.feedback !== null || current.offline;
    };
    this.#listenTimers.push(setTimeout(() => {
      if (!stale()) this.#patchListenStimulus(taskId, { state: "unavailable" });
    }, LISTEN_NO_START_MS));
    const fail = (error: unknown): void => {
      if (isNetworkError(error)) {
        this.#clearListenTimers();
        // Ponowienie po powrocie sieci zostawia zadanie i przycisk — bez autoodtwarzania.
        this.#setResume(this.#listenResume(taskId), true);
        this.#handleFailure(error);
        return;
      }
      const blocked = (error as { name?: unknown } | null)?.name === "NotAllowedError";
      if (blocked && auto) {
        // Zablokowane autoodtwarzanie: status i wyróżniony głośnik. Licznik 6 s biegnie dalej,
        // więc bez naciśnięcia pojawia się „Pomiń”. Gdy licznik już wygasł (spóźniona autoryzacja),
        // „Pomiń” zostaje — powrót do `blocked` nie miałby już licznika.
        if (!lesson) this.#clearListenTimers();
        const expired = this.#learning()?.listenStimulus?.state === "unavailable";
        this.#patchListenStimulus(taskId, { state: expired ? "unavailable" : "blocked", playing: false });
        return;
      }
      // Ręczne naciśnięcie zablokowane albo błąd: „Pomiń” od razu, a przy ręcznym widoczny komunikat.
      this.#clearListenTimers();
      this.#patchListenStimulus(taskId, { state: "unavailable", playing: false });
      if (!auto || !lesson) this.#setLearning({ taskAudioError: blocked ? "blocked" : "failed" });
    };
    let assetId = audioAssetOf(task);
    const mockTest = screen.session.mode === "mock_test";
    if (lesson || mockTest) {
      try {
        const authorization = await this.#api.authorizeDisclosure(taskId, "audio");
        if (stale()) return;
        if (lesson) assetId = authorization.audioAssetId ?? null;
      } catch (error) {
        if (stale()) return;
        if (mockTest && error instanceof KidApiError && error.code === "conflict") {
          if (this.#timeIsUp()) { await this.#loadNext(epoch, screen.session.sessionId); return; }
          this.#setResume(() => this.#loadNext(epoch, screen.session.sessionId));
          this.#handleFailure(error);
          return;
        }
        fail(error);
        return;
      }
    }
    if (!assetId) {
      fail(new Error("Listen stimulus unavailable"));
      return;
    }
    try {
      await this.#playCountedAudio(this.#api.mediaUrl(assetId), assetId, { onStarted: (durationMs) => {
        if (stale()) return;
        this.#clearListenTimers();
        this.#markListenPlaying(generation, taskId);
        const unlockMs = durationMs !== null && durationMs > 0 ? durationMs + LISTEN_UNLOCK_MARGIN_MS : LISTEN_UNLOCK_FALLBACK_MS;
        this.#listenTimers.push(setTimeout(() => {
          if (!stale()) this.#patchListenStimulus(taskId, { state: "open", playing: false });
        }, unlockMs));
      } });
    } catch (error) {
      this.#releaseListenPlaying(generation);
      if (!stale()) fail(error);
      return;
    }
    this.#releaseListenPlaying(generation);
    if (stale()) return;
    this.#clearListenTimers();
    this.#patchListenStimulus(taskId, { state: "open", playing: false });
    if (task.exerciseType === "listening") {
      // liczba odsłuchów pytania jest zapisywana jako obserwacja (§13.2);
      // tylko odtworzone nagranie — zablokowany autoplay nie jest odsłuchem
      void this.#api
        .recordObservation({ taskId, clientEventId: randomUUID(), kind: "audio_played" })
        .catch(() => undefined);
    }
  }

  /**
   * Odsłuch zdania przykładowego prezentacji (SPEC §22): plik przygotowany
   * z zestawem, treść zdania jest już widoczna na karcie, więc odtworzenie
   * nie wymaga zgody serwera ani nie ujawnia niczego nowego.
   */
  async playExampleAudio(): Promise<void> {
    const screen = this.#learning();
    if (!screen?.task || screen.offline || screen.recordingPhase !== "idle" || screen.processing) return;
    if (screen.task.prompt.kind !== "exposure") return;
    const assetId = screen.task.prompt.exampleAudioAssetId;
    if (assetId === null) return;
    const epoch = this.#epoch;
    const taskId = screen.task.taskId;
    const playbackGeneration = this.#beginPlayback();
    try {
      await this.#playCountedAudio(this.#api.mediaUrl(assetId), assetId);
      const current = this.#learning();
      if (playbackGeneration !== this.#playbackGeneration || epoch !== this.#epoch || !current || current.offline || current.recordingPhase !== "idle" || current.task?.taskId !== taskId) return;
    } catch (error) {
      if (isNetworkError(error)) {
        this.#handleFailure(error);
      }
    }
  }

  /**
   * „Posłuchaj pytania” (design szkoły §11): nagranie polecenia i pytania,
   * które dziecko już widzi — bez zgody serwera, zdarzenia i ekspozycji.
   * Błąd odtwarzania ustawia `questionAudioError` (komunikat w pasku statusu
   * z przewijaniem ramy); awaria sieci idzie zwykłą ścieżką offline.
   */
  async playQuestionAudio(): Promise<void> {
    if (this.#autoCaptureActive) this.cancelRecording();
    const screen = this.#learning();
    if (!screen?.task || screen.offline || screen.busy || screen.recordingPhase !== "idle" || screen.processing) return;
    const assetId = questionAudioOf(screen.task);
    if (assetId === null) return;
    const epoch = this.#epoch;
    const taskId = screen.task.taskId;
    const playbackGeneration = this.#beginPlayback();
    this.#setLearning({ questionAudioError: false });
    try {
      await this.#playCountedAudio(this.#api.mediaUrl(assetId), assetId);
    } catch (error) {
      const current = this.#learning();
      if (playbackGeneration !== this.#playbackGeneration || epoch !== this.#epoch || current?.task?.taskId !== taskId) return;
      if (isNetworkError(error)) {
        this.#handleFailure(error);
        return;
      }
      this.#setLearning({ questionAudioError: true });
    }
  }

  /**
   * Autoodtwarzanie historyjki (`lesson_story`): nagranie lektora gra samo raz po
   * zamontowaniu panelu zadania (`LearnScreen.handlePaneMount`), raz na `taskId`,
   * tylko dla bieżącego zadania z nagraniem i poza `offline`/`busy`/nagrywaniem.
   * Na czas odtwarzania ekran ma `storyAudioPlaying` (pierścień przycisku); gasi go
   * koniec albo błąd tego przebiegu (ta sama kontrola generacji co odczyt zdania)
   * i każde `#stopPlayback` („Dalej”, ręczny odsłuch, nowe zadanie). Każdy błąd —
   * zablokowany autoplay, plik, sieć — jest cichy: bez `questionAudioError`
   * i bez trybu offline; zostaje przycisk „Posłuchaj historyjki”. Przy otwartym
   * potwierdzeniu „Koniec” nic nie gra i zatrzask się nie ustawia (jak auto-start
   * nagrywania), więc kolejne zamontowanie panelu po powrocie nadal odtworzy.
   */
  async autoPlayStoryAudio(taskId: string): Promise<void> {
    const screen = this.#learning();
    const task = screen?.task;
    if (this.#disposed || !screen || !task || task.taskId !== taskId || task.prompt.kind !== "lesson_story") return;
    if (this.#endConfirmSessionId !== null) return;
    if (this.#storyAutoPlayTaskId === taskId) return;
    const assetId = questionAudioOf(task);
    if (assetId === null || screen.offline || screen.busy || screen.processing || screen.recordingPhase !== "idle") return;
    this.#storyAutoPlayTaskId = taskId;
    const epoch = this.#epoch;
    const playbackGeneration = this.#beginPlayback();
    try {
      await this.#playCountedAudio(this.#api.mediaUrl(assetId), assetId, {
        onStarted: () => {
          if (this.#disposed || playbackGeneration !== this.#playbackGeneration || epoch !== this.#epoch ||
              this.#learning()?.task?.taskId !== taskId) return;
          this.#storyPlayingGeneration = playbackGeneration;
          this.#setLearning({ storyAudioPlaying: taskId });
        },
      });
    } catch {
      // Cicho: zablokowane autoodtwarzanie i błąd pliku lub sieci nie są błędem nauki.
    }
    this.#releaseStoryPlaying(playbackGeneration);
  }

  /** Samo pytanie o stan zgody: bez okienka i bez włączania mikrofonu. */
  async #readMicrophonePermission(): Promise<void> {
    const screen = this.#learning();
    if (!screen?.session.microphoneEnabled) return;
    const microphoneGranted = await this.#media.getMicrophonePermission().catch(() => "unknown") === "granted";
    const current = this.#learning();
    if (this.#disposed || current?.session.sessionId !== screen.session.sessionId || (current.microphoneGranted ?? false) === microphoneGranted) return;
    this.#setLearning({ microphoneGranted });
  }

  async prepareMicrophone(options: { automatic?: boolean } = {}): Promise<void> {
    const screen = this.#learning();
    if (!screen?.task || screen.offline || screen.busy || screen.recordingPhase !== "idle" || screen.microphoneReady) return;
    this.#stopPlayback();
    const epoch = this.#epoch;
    const generation = this.#recordingGeneration;
    const preparation = ++this.#microphonePreparationGeneration;
    const taskId = screen.task.taskId;
    const isCurrent = () => preparation === this.#microphonePreparationGeneration &&
      epoch === this.#epoch && this.#learning()?.task?.taskId === taskId &&
      (!options.automatic || generation === this.#recordingGeneration);
    this.#setLearning({ recordingPhase: "preparing", recordingNotice: null, technicalRecordingIssue: false, inputLevel: null });
    try {
      await this.#media.prepareMicrophone();
      if (!isCurrent()) return;
      this.#setMicDenied(false);
      this.#setLearning({ microphoneReady: true, recordingPhase: "idle", micDenied: false, technicalRecordingIssue: false,
        // Gest dziecka tylko włączył mikrofon; dyktowanie zawsze działa na dotknięcie.
        recordingNotice: options.automatic ? null
          : messages.kid.recordingMicReady[this.#dictationLimitMs(screen) !== null ? "toggle" : screen.recordingMode],
      });
      // Dotknięcie tylko włączyło mikrofon: dziecko, które nie czyta, słyszy, że ma dotknąć jeszcze raz.
      if (!options.automatic && this.#dictationLimitMs(screen) === null) this.#announceRecordingRetry();
    } catch (error) {
      if (!isCurrent()) return;
      const denied = (error as { name?: unknown } | null)?.name === "NotAllowedError" ||
        (error as { name?: unknown } | null)?.name === "PermissionDeniedError";
      const disableForPicture = !options.automatic && !screen.session.canRead && screen.session.vocabularyFormat === "picture";
      if (denied || microphoneMissing(error)) this.#setMicDenied(true);
      if (denied || disableForPicture) await this.#disableSessionMicrophone(screen.session);
      const current = this.#learning();
      if (preparation !== this.#microphonePreparationGeneration || epoch !== this.#epoch || !current || current.session.sessionId !== screen.session.sessionId) return;
      const taskUnchanged = current.task?.taskId === screen.task.taskId;
      this.#setLearning({
        recordingPhase: "idle",
        microphoneReady: false,
        micDenied: denied,
        recordingNotice: taskUnchanged ? denied ? messages.kid.micDenied : messages.kid.recordingUnavailable : null,
        technicalRecordingIssue: taskUnchanged,
      });
      if (taskUnchanged && !denied && current.session.microphoneEnabled && this.#dictationLimitMs(screen) === null) this.#announceRecordingRetry();
    }
  }

  /**
   * Automatyczna próba mowy (quick 261021-lsw): na świeżo wyświetlonym zadaniu
   * speech/picture_speech nagrywanie startuje samo, bez naciskania przycisku.
   * Sygnałem „teraz mów" jest bip startu grany wewnątrz startu rejestratora
   * (onMicrophoneReady) — po udanym getUserMedia i PRZED przechwytywaniem, więc
   * szybka reakcja dziecka nie wyprzedza gotowości rejestratora (D-04), a bip
   * nie trafia do nagrania. Auto-stop prowadzi VAD na poziomach mikrofonu
   * (mowa + ~1,2 s ciszy); cisza bez mowy nie tworzy próby (SPEC §15) — limit
   * anuluje nagrywanie i zostawia przycisk jako fallback. Po „Nagraj jeszcze
   * raz" mikrofon nie startuje sam — auto-start wyłącznie na nowym zadaniu
   * (SPEC §16); zadania pisemne (WrittenView) i kartkówka pozostają ręczne (D-02).
   *
   * WR-02 (decyzja właściciela 2026-10-21): automat woła getUserMedia wyłącznie
   * przy już nadanym uprawnieniu mikrofonu (lub gdy mikrofon był już używany w
   * tej sesji — wtedy nowy prompt nie jest możliwy). Pierwsze nadanie zgody
   * dzieje się świadomym naciśnięciem przycisku nagrywania; po nadaniu zgody
   * kolejne zadanie mowy wystartuje samo (zapytanie o stan zwróci "granted").
   */
  async autoCaptureSpeech(): Promise<void> {
    const screen = this.#learning();
    if (!screen?.task) return;
    if (!this.#autoCaptureAllowed(screen)) return;
    if (this.#autoCaptureTaskId === screen.task.taskId) return;
    const epoch = this.#epoch;
    const generation = this.#recordingGeneration;
    const autoGeneration = this.#autoCaptureGeneration;
    const taskId = screen.task.taskId;
    if (!screen.microphoneReady) {
      // wyłącznie zapytanie o STAN uprawnienia (bez promptu, bez getUserMedia);
      // awaria API rozstrzyga się bezpiecznie jako brak zgody
      let permission: MicrophonePermission;
      try {
        permission = await this.#media.getMicrophonePermission();
      } catch {
        permission = "unknown";
      }
      const probed = this.#learning();
      if (generation !== this.#recordingGeneration || autoGeneration !== this.#autoCaptureGeneration || !probed || epoch !== this.#epoch || probed.task?.taskId !== taskId) return;
      // Odczyt uprawnienia mógł czekać na ręczne włączenie mikrofonu.
      // Takie przygotowanie pozostawia start pod kontrolą przycisku.
      if (probed.microphoneReady || !this.#autoCaptureAllowed(probed)) return;
      if (permission !== "granted") {
        // cichy skip auto dla tego zadania: bez sondy getUserMedia i bez
        // zapamiętania micDenied — odmowa/prompt należą wyłącznie do ścieżki
        // ręcznej (przycisk); nic nie blokuje kolejnych zadań po nadaniu zgody
        return;
      }
      // zgoda już nadana — sonda nie wywoła promptu; ewentualna odmowa na poziomie
      // urządzenia zostaje przy istniejącej ścieżce micDenied, bez pętli ponowień
      await this.prepareMicrophone({ automatic: true });
      const current = this.#learning();
      if (generation !== this.#recordingGeneration || autoGeneration !== this.#autoCaptureGeneration || !current || epoch !== this.#epoch || current.task?.taskId !== taskId) return;
      if (!current.microphoneReady || !this.#autoCaptureAllowed(current)) return;
    }
    this.#autoCaptureTaskId = taskId;
    this.#autoCaptureActive = true;
    this.#vad = createSpeechVad();
    const beepCancellation = new AbortController();
    this.#autoBeepCancellation = beepCancellation;
    this.#autoStartBeep = () => this.#media.playBeep("start", beepCancellation.signal).catch(() => undefined);
    await this.startRecording();
    // Własność stanu auto (PR #109 runda 3): ogon sprawdza fazę tylko wtedy,
    // gdy ta próba wciąż jest właścicielem — późny start POPRZEDNIEGO zadania
    // (wiszące getUserMedia rozwiązane po przejściu dalej) nie może skasować
    // VAD/bipu nowego zadania: bez VAD onLimitReached uznałby auto za wyłączone
    // i stopRecording wysłał ciszę jako próbę (SPEC §15). Latch
    // #autoCaptureTaskId przeżywa resety — jego cyklem życia zarządza
    // wyświetlanie zadań, nie #resetAutoCapture.
    if (this.#autoCaptureTaskId !== taskId) return;
    const current = this.#learning();
    if (!current || current.recordingPhase !== "recording") {
      // start nie doszedł do skutku (błąd urządzenia, anulowanie) — przywracamy
      // czysty stan; ponowna próba należy do przycisku, nie do automatyki
      this.#resetAutoCapture();
    }
  }

  /** Głośnik przerywa polecenie albo automat i zapamiętuje, że nagrywanie ma po nim wrócić, raz na zadanie. */
  #yieldAutoCapture(): void {
    const taskId = this.#learning()?.task?.taskId ?? null;
    if ((this.#autoCapturePending || this.#autoCaptureActive) && this.#autoCaptureReturnedTaskId !== taskId) this.#autoCaptureOwedTaskId = taskId;
    if (this.#autoCaptureActive) this.cancelRecording();
  }

  #returnToAutoCapture(): void {
    const taskId = this.#learning()?.task?.taskId;
    if (taskId === undefined || this.#autoCaptureOwedTaskId !== taskId) return;
    this.#autoCaptureOwedTaskId = null;
    this.#autoCaptureReturnedTaskId = taskId;
    this.#autoCaptureTaskId = null;
    void this.autoCaptureSpeech();
  }

  /** Dziecko, które nie czyta, milczy w automatycznym nagraniu: polecenie, które raz mu powtórzymy, albo `null`. */
  #silencePrompt(level: number): UiAudioAnyKey | null {
    const screen = this.#learning();
    if (!this.#autoCaptureActive || this.#vad?.speechDetected !== false || level >= VAD_SILENCE_LEVEL_THRESHOLD ||
        screen?.recordingPhase !== "recording" || Date.now() - this.#recordingStartedAt < SILENCE_PROMPT_MS ||
        this.#silencePromptedTaskId === screen.task?.taskId || !this.#voiceLed()) return null;
    const key = taskGuidanceKey(screen.task);
    return key !== null && this.hasGuidance(key) ? key : null;
  }

  /** Mikrofon jest zamknięty, dopóki gra polecenie, żeby nie nagrać głośnika. */
  async #repeatInstruction(key: UiAudioAnyKey): Promise<void> {
    const taskId = this.#learning()!.task!.taskId;
    this.#silencePromptedTaskId = taskId;
    this.cancelRecording();
    this.#autoCapturePending = true;
    const heard = await this.#speak(key);
    this.#autoCapturePending = false;
    if (!heard || this.#learning()?.task?.taskId !== taskId) return;
    this.#autoCaptureTaskId = null;
    await this.autoCaptureSpeech();
  }

  #autoCaptureAllowed(screen: LearningScreen): boolean {
    if (screen.task?.prompt.kind !== "speech" && screen.task?.prompt.kind !== "picture_speech") return false;
    if (screen.session.mode === "mock_test" || !screen.session.microphoneEnabled || screen.micDenied) return false;
    if (this.#endConfirmSessionId === screen.session.sessionId) return false;
    if (screen.offline || screen.busy || screen.processing) return false;
    if (screen.feedback !== null || screen.reveal !== null) return false;
    if (screen.recordingPhase !== "idle" || this.#recorder !== null) return false;
    return true;
  }

  #resetAutoCapture(): void {
    this.#autoBeepCancellation?.abort();
    this.#autoBeepCancellation = null;
    this.#vad = null;
    this.#autoCaptureActive = false;
    this.#autoStartBeep = null;
  }

  async startRecording(): Promise<void> {
    const screen = this.#learning();
    if (!screen?.task || screen.offline || screen.busy || screen.processing || this.#recorder !== null || screen.recordingPhase !== "idle") return;
    if (!screen.microphoneReady && !screen.microphoneGranted) {
      await this.prepareMicrophone();
      return;
    }
    this.#stopPlayback();
    // Ślad po dotknięciu, którego start się nie udał, nie skraca nagrania trzymanego teraz przyciskiem.
    if (!this.#autoCaptureActive) this.#vad = null;
    this.#autoCaptureOwedTaskId = null;
    const epoch = this.#epoch;
    const taskId = screen.task.taskId;
    const generation = ++this.#recordingGeneration;
    const dictationLimitMs = this.#dictationLimitMs(screen);
    const deviceLost = () => {
      if (generation !== this.#recordingGeneration) return;
      this.#recordingGeneration += 1;
      this.#recorder = null;
      this.#stopCountdown();
      // pełny reset stanu auto (PR #109, P2 #3): zgubny #autoStartBeep i #vad
      // nie mogą przetrwać do ręcznej próby po awarii urządzenia (jak WR-01)
      this.#resetAutoCapture();
      this.#setLearning({ recordingPhase: "idle", microphoneReady: false, inputLevel: null, recordingNotice: messages.kid.recordingUnavailable, technicalRecordingIssue: true });
      if (dictationLimitMs === null) this.#announceRecordingRetry();
    };
    const options: RecorderOptions = {
      // dyktowanie lekcji ma własny limit nagrania (speechInput.maxSeconds)
      ...(dictationLimitMs !== null ? { maxDurationMs: dictationLimitMs } : {}),
      ...(this.#autoCaptureActive && this.#silencePromptedTaskId === taskId ? { maxDurationMs: AFTER_SILENCE_PROMPT_MS } : {}),
      // auto-próba: bip startu gra wewnątrz BrowserRecorder.start — PO udanym
      // getUserMedia i PRZED MediaRecorder.start; ścieżka ręczna (pole null)
      // nie przekazuje hooka i nie gra bipu (D-04). Auto wymaga też sprawnego
      // monitora poziomów (PR #109, P1 #2): bez poziomów VAD słyszy ciszę i
      // limit anuluje dobrą wypowiedź — start odrzuca
      // LevelMonitorUnavailableError zanim zagra bip i zacznie przechwytywanie;
      // ręczna próba działa bez analizatora (monitor best-effort).
      ...(this.#autoStartBeep !== null ? { onMicrophoneReady: this.#autoStartBeep, requireLevelMonitor: true } : {}),
      onLevel: (level) => {
        if (generation !== this.#recordingGeneration || !Number.isFinite(level)) return;
        this.#setLearning({ inputLevel: Math.max(0, Math.min(1, level)) });
        // VAD zamyka auto-próbę po wykryciu mowy i ~1,2 s ciszy; guard
        // generacji w stopRecording chroni przed podwójnym zatrzymaniem
        const action = this.#vad?.sample(level);
        if (action === "auto_stop") void this.stopRecording();
        const prompt = this.#silencePrompt(level);
        if (prompt !== null) void this.#repeatInstruction(prompt);
      },
      onLimitReached: () => {
        if (generation !== this.#recordingGeneration) return;
        // cisza bez wykrytej mowy nie tworzy próby (SPEC §15) — limit w trybie
        // auto anuluje nagrywanie z komunikatem i zostawia przycisk; realna
        // wypowiedź (także ręczna) idzie normalną ścieżką stopRecording
        if (this.#autoCaptureActive && this.#vad?.speechDetected === false) {
          this.cancelRecording(messages.kid.autoCaptureNoSpeech[screen.recordingMode], true);
          this.#announceRecordingRetry();
        } else {
          void this.stopRecording();
        }
      },
      onError: deviceLost,
      onStreamEnded: () => {
        if (generation !== this.#recordingGeneration) return;
        // Dyktowanie zapisuje to, co dziecko zdążyło powiedzieć; ucięte słówko
        // wyszłoby jako błąd wiedzy, więc tam zostaje ponowienie.
        if (dictationLimitMs !== null) {
          void this.stopRecording();
          return;
        }
        recorder.cancel();
        deviceLost();
      },
    };
    const recorder = this.#media.createRecorder(options);
    this.#recorder = recorder;
    this.#setLearning({ recordingPhase: "starting", recordingNotice: null, technicalRecordingIssue: false, inputLevel: null });
    try {
      await recorder.start();
      const current = this.#learning();
      if (generation !== this.#recordingGeneration || epoch !== this.#epoch || !current || current.task?.taskId !== taskId) {
        return;
      }
      this.#recordingStartedAt = Date.now();
      if (this.#micDenied) this.#setMicDenied(false);
      this.#setLearning({ recordingPhase: "recording", microphoneReady: true, micDenied: false });
      if (dictationLimitMs !== null) this.#startCountdown(dictationLimitMs, generation);
    } catch (error) {
      if (generation !== this.#recordingGeneration || epoch !== this.#epoch) return;
      this.#recorder = null;
      // Niedostępny monitor poziomów (PR #109, P1 #2 + runda 4): czysta przerwa
      // PRÓBY AUTOMATYCZNEJ, obsługana PRZED wspólnym torem odmowy — w sesjach
      // obrazkowych nieczytającego disableForPicture wyłączyłoby mikrofon
      // CAŁEJ sesji serwerowo i dziecko straciłoby przycisk mimo komunikatu
      // „Nagraj przyciskiem.” Bez próby, bez micDenied, bez wyłączenia sesji;
      // ręczne nagrywanie działa bez analizatora.
      if (error instanceof LevelMonitorUnavailableError) {
        const aborted = this.#learning();
        if (epoch !== this.#epoch || !aborted || aborted.session.sessionId !== screen.session.sessionId) return;
        const abortedTaskUnchanged = aborted.task?.taskId === taskId;
        if (generation !== this.#recordingGeneration && abortedTaskUnchanged) return;
        this.#setLearning({
          recordingPhase: "idle",
          microphoneReady: false,
          inputLevel: null,
          micDenied: false,
          recordingNotice: abortedTaskUnchanged ? messages.kid.autoCaptureListenUnavailable : null,
          technicalRecordingIssue: abortedTaskUnchanged,
        });
        if (abortedTaskUnchanged) this.#announceRecordingRetry();
        return;
      }
      const denied = (error as { name?: unknown } | null)?.name === "NotAllowedError" ||
        (error as { name?: unknown } | null)?.name === "PermissionDeniedError";
      const disableForPicture = !screen.session.canRead && screen.session.vocabularyFormat === "picture";
      if (denied || microphoneMissing(error)) this.#setMicDenied(true);
      if (denied || disableForPicture) await this.#disableSessionMicrophone(screen.session);
      const current = this.#learning();
      if (epoch !== this.#epoch || !current || current.session.sessionId !== screen.session.sessionId) return;
      const taskUnchanged = current.task?.taskId === taskId;
      if (generation !== this.#recordingGeneration && taskUnchanged) return;
      this.#setLearning({
        recordingPhase: "idle",
        microphoneReady: false,
        inputLevel: null,
        micDenied: denied,
        recordingNotice: taskUnchanged ? denied ? messages.kid.micDenied : messages.kid.recordingUnavailable : null,
        technicalRecordingIssue: taskUnchanged,
      });
      // Odmowa i wyłączony mikrofon mają własny komunikat przed następnym zadaniem.
      if (taskUnchanged && !denied && current.session.microphoneEnabled && dictationLimitMs === null) this.#announceRecordingRetry();
    }
  }

  /**
   * Nagranie, którego nikt nie trzyma, kończy się po słowie i ciszy jak automatyczne. Dziecko, które nie czyta,
   * nie wie, że ma dotknąć drugi raz. Bez pomiaru głośności nic się nie zmienia: kończy dotknięcie albo limit.
   */
  finishRecordingOnSilence(): void {
    if (this.#voiceLed() && this.#recorder !== null) this.#vad ??= createSpeechVad();
  }

  async stopRecording(): Promise<void> {
    const screen = this.#learning();
    const recorder = this.#recorder;
    if (!screen?.task || !recorder) return;
    if (screen.recordingPhase === "starting") {
      this.cancelRecording(messages.kid.recordingStartCancelled);
      if (this.#dictationLimitMs(screen) === null) this.#announceRecordingRetry();
      return;
    }
    if (screen.recordingPhase !== "recording") return;
    // Każdy sposób zakończenia automatycznej próby musi respektować VAD,
    // także przycisk i klawiatura: sama cisza nigdy nie jest próbą dziecka.
    if (this.#autoCaptureActive && !this.#vad?.speechDetected) {
      this.cancelRecording(messages.kid.autoCaptureNoSpeech[screen.recordingMode], true);
      this.#announceRecordingRetry();
      return;
    }
    const epoch = this.#epoch;
    const taskId = screen.task.taskId;
    const generation = ++this.#recordingGeneration;
    const dictation = this.#dictationLimitMs(screen) !== null;
    this.#stopCountdown();
    // auto-próba konsumowana na początku zatrzymania — dotyczy także ręcznego
    // domknięcia auto-nagrania (toggle), nie dotyczy czysto ręcznych nagrań.
    // Pełny reset stanu auto (vad, bip startu): ręczna próba po udanej auto
    // („Nagraj jeszcze raz") nie może grać bipu startu ani wołać hooka (D-04).
    // Bezpieczne — #recordingGeneration już awansował, więc spóźnione poziomy
    // starego rejestratora nie widzą wyzerowanego VAD.
    const autoCapture = this.#autoCaptureActive;
    this.#resetAutoCapture();
    let sent: (() => Promise<void>) | null = null;
    // Dyktowanie: komunikat rozpoznawania od razu, żeby nie zostało stare odliczanie.
    this.#setLearning({ recordingPhase: "stopping", inputLevel: null, ...(dictation ? { recordingNotice: messages.kid.dictationRecognizing } : {}) });
    if (Date.now() - this.#recordingStartedAt < 300) {
      this.#recorder = null;
      recorder.cancel();
      this.#setLearning({ recordingPhase: "idle", recordingNotice: dictation ? messages.kid.dictationNotHeard : messages.kid.recordingTooShort[screen.recordingMode], technicalRecordingIssue: false });
      if (!dictation) this.#announceRecordingRetry();
      return;
    }
    try {
      const audio = await recorder.stop();
      const current = this.#learning();
      if (generation !== this.#recordingGeneration || epoch !== this.#epoch || !current || current.task?.taskId !== taskId) {
        audio.bytes.fill(0);
        return;
      }
      if (dictation) {
        this.#recorder = null;
        await this.#dictate(taskId, audio, epoch);
        return;
      }
      // bip końca PO zebraniu bajtów nagrania i przed wysyłką — sygnał „koniec"
      // dla dziecka, nigdy w nagraniu i nigdy blokada submitSpeech
      if (autoCapture) void this.#media.playBeep("end").catch(() => undefined);
      this.#recorder = null;
      this.#setLearning({ recordingPhase: "idle", recordingNotice: null, technicalRecordingIssue: false, processing: true, busy: true, awaiting: "result" });
      const clientAttemptId = randomUUID();
      this.#activity?.recordInteraction();
      this.#activity?.pause("technical_wait");
      const send = async (): Promise<void> => {
        this.#watchSlowResult(taskId, SLOW_RECORDING_MS);
        this.#pendingChoice = null;
        const attempt = await this.#api.submitSpeech(taskId, clientAttemptId, audio);
        await this.#applyAttempt(attempt, epoch, taskId);
      };
      this.#setResume(send, false, "answer");
      sent = send;
      await send();
    } catch (error) {
      if (epoch !== this.#epoch || this.#learning()?.task?.taskId !== taskId) return;
      // Po wysłaniu nagrania jego przerwanie (np. blur) nie może ukryć awarii: ekran czekałby bez końca.
      // Spóźniona awaria wysyłki, którą zastąpiło ponowienie, nie dotyka nowego stanu ani nowego nagrania.
      if (sent !== null ? this.#resume?.run !== sent : generation !== this.#recordingGeneration) return;
      if (sent === null) this.#recorder = null;
      if (dictation) {
        // nieudane zebranie nagrania (np. konwersja) to brak tekstu, nie błąd sesji
        this.#setLearning({ recordingPhase: "idle", inputLevel: null, recordingNotice: messages.kid.dictationUnavailable, technicalRecordingIssue: true });
        return;
      }
      this.#setLearning({ recordingPhase: "idle", inputLevel: null });
      this.#handleFailure(error);
    }
  }

  /**
   * Dyktowanie (design szkoły §5.3): nagranie idzie do serwera wyłącznie po
   * tekst do pola — bez próby, oceny i ponowienia. Bajty są zerowane po
   * wysłaniu; awaria sieci lub serwera kończy się komunikatem, nigdy lokalnym
   * sukcesem ani zapamiętanym nagraniem.
   */
  async #dictate(taskId: string, audio: { bytes: Uint8Array; mimeType: string }, epoch: number): Promise<void> {
    this.#setLearning({ recordingPhase: "stopping", recordingNotice: messages.kid.dictationRecognizing, technicalRecordingIssue: false, inputLevel: null });
    this.#activity?.recordInteraction();
    const generation = this.#recordingGeneration;
    let result: DictationDto;
    try {
      result = this.#api.dictate ? await this.#api.dictate(taskId, audio) : { status: "unavailable" };
    } catch {
      result = { status: "unavailable" };
    } finally {
      audio.bytes.fill(0);
    }
    const current = this.#learning();
    if (epoch !== this.#epoch || !current || current.task?.taskId !== taskId) return;
    // Przerwane w trakcie rozpoznawania (utrata fokusu, sieci): wynik nie wchodzi do pola ani licznika.
    if (generation !== this.#recordingGeneration) return;
    const previousFailures = current.dictation?.taskId === taskId ? current.dictation.failures : 0;
    const failures = result.status === "heard" ? 0 : previousFailures + 1;
    const base = result.status === "heard" ? messages.kid.dictationHeard
      : result.status === "too_long" ? messages.kid.dictationTooLong
        : result.status === "unavailable" ? messages.kid.dictationUnavailable : messages.kid.dictationNotHeard;
    // po dwóch nieudanych dyktowaniach z rzędu wskazujemy pisanie (pole zostaje aktywne)
    const notice = failures >= 2 && result.status !== "unavailable" ? `${base} ${messages.kid.dictationTypeInstead}` : base;
    this.#setLearning({
      recordingPhase: "idle",
      recordingNotice: notice,
      technicalRecordingIssue: result.status === "unavailable",
      dictation: { taskId, seq: ++this.#dictationSeq, status: result.status, ...(result.status === "heard" ? { text: result.text } : {}), failures },
    });
  }

  /** Limit nagrania dyktowania bieżącego zadania (ms) albo null, gdy to nie dyktowanie. */
  #dictationLimitMs(screen: LearningScreen): number | null {
    const prompt = screen.task?.prompt;
    if (!prompt || (prompt.kind !== "lesson_open_answer" && prompt.kind !== "lesson_shorten")) return null;
    // Brak `dictate` w hoście nie przełącza na próbę mowy: `#dictate` zwróci wtedy „unavailable”.
    if (!prompt.speechInput || screen.session.mode === "mock_test") return null;
    return prompt.speechInput.maxSeconds * 1000;
  }

  #startCountdown(limitMs: number, generation: number): void {
    this.#stopCountdown();
    const startedAt = this.#recordingStartedAt;
    this.#countdownHandle = globalThis.setInterval(() => {
      if (generation !== this.#recordingGeneration || this.#learning()?.recordingPhase !== "recording") {
        this.#stopCountdown();
        return;
      }
      const left = Math.ceil((limitMs - (Date.now() - startedAt)) / 1000);
      if (left > 0 && left <= 10) this.#setLearning({ recordingNotice: format(messages.kid.dictationCountdown, { seconds: left }) });
    }, 1000);
  }

  #stopCountdown(): void {
    if (this.#countdownHandle !== null) globalThis.clearInterval(this.#countdownHandle);
    this.#countdownHandle = null;
  }

  /**
   * Utrata fokusu, ukrycie karty albo brak sieci. Anuluje jak `cancelRecording()`,
   * ale przerwane dyktowanie zostawia komunikat (nie jest nieudanym dyktowaniem).
   * Faza `starting` zostaje cicha: sama prośba o zgodę na mikrofon potrafi wywołać `blur`.
   * Drugie zdarzenie z pary (ukrycie + blur) nie kasuje ustawionego komunikatu.
   * Skończona wypowiedź (`stopping`) czeka na zapis mimo utraty fokusu; bez sieci
   * zapis i tak nie dojdzie, więc jego wynik odrzuca `#dictate` (zmieniona generacja).
   */
  interruptRecording({ offline = false }: { offline?: boolean } = {}): void {
    const screen = this.#learning();
    const dictating = screen !== null && this.#dictationLimitMs(screen) !== null;
    if (dictating && screen.recordingPhase === "stopping" && !offline) return;
    const lost = dictating && (screen.recordingPhase === "recording" || screen.recordingPhase === "stopping");
    const kept = screen?.recordingNotice === messages.kid.dictationInterrupted;
    this.cancelRecording(lost || kept ? messages.kid.dictationInterrupted : null);
  }

  cancelRecording(notice: string | null = null, technicalIssue = false): void {
    this.#stopCountdown();
    this.#recordingGeneration += 1;
    const recorder = this.#recorder;
    this.#recorder = null;
    this.#resetAutoCapture();
    recorder?.cancel();
    this.#setLearning({ recordingPhase: "idle", inputLevel: null, recordingNotice: notice, technicalRecordingIssue: technicalIssue });
  }

  async #disableSessionMicrophone(session: SessionDto, continueAfterDisable = false): Promise<void> {
    if (session.canRead || session.vocabularyFormat !== "picture") return;
    try {
      const updated = await this.#api.disableMicrophone(session.sessionId);
      const current = this.#learning();
      if (current?.session.sessionId !== session.sessionId) return;
      const closedVoiceTask = current.task?.prompt.kind === "picture_recall" || current.task?.prompt.kind === "picture_speech";
      // Ekran już bez mikrofonu: dziecko samo go wyłączyło, więc „Nie ma mikrofonu” byłoby nieprawdą.
      if (current.session.microphoneEnabled) this.#pendingNotice = "mic_unavailable";
      this.#setLearning({ session: updated, error: null });
      if (closedVoiceTask || continueAfterDisable) await this.#loadNext(this.#epoch, session.sessionId);
    } catch {
      const current = this.#learning();
      if (current?.session.sessionId !== session.sessionId) return;
      this.#setResume(() => this.#disableSessionMicrophone(session, continueAfterDisable));
      this.#setLearning({ error: messages.errors.picture_microphone_disable_failed, busy: false });
    }
  }

  /** Powrót z tła: idempotentne odświeżenie bieżącego kroku (plan zadania 9). */
  async refreshStep(): Promise<void> {
    const screen = this.#learning();
    if (!screen || screen.busy || screen.feedback !== null || screen.processing || screen.offline) return;
    // Zapis skończonej wypowiedzi jest w drodze: odświeżenie skasowałoby jego fazę i komunikat.
    if (screen.recordingPhase === "stopping") return;
    this.#setLearning({ busy: true });
    await this.#loadNext(this.#epoch, screen.session.sessionId, "task_open");
  }

  markOffline(): void {
    const screen = this.#learning();
    if (screen === null) return;
    this.#activity?.pause("offline");
    if (screen.offline) {
      this.#setLearning({ timedOut: false });
      return;
    }
    this.#stopPlayback();
    this.#setLearning({ offline: true, timedOut: false, waitingFor: this.#stepInFlight(screen) });
    this.#announceOffline();
  }

  #stepInFlight(screen: LearningScreen): "answer" | "step" | null {
    return screen.busy ? this.#resume?.waitingFor ?? null : null;
  }

  /**
   * Powrót sieci bez dotknięcia: sesji, której start się nie udał, nie zaczyna sam (głos i zegar ruszyłyby
   * bez dziecka), tylko wraca na listę. Jeśli serwer zdążył ją zacząć, czeka tam z „Wznów naukę”.
   * Startu odrzuconego przez serwer sieć nie naprawi: jego komunikat zostaje.
   */
  async reconnect(): Promise<void> {
    const failedStart = this.#screen.kind === "initError" && this.#initFailure?.step === "start" ? this.#screen : null;
    if (failedStart?.offline === false) return;
    this.#reconnecting = true;
    try {
      await (failedStart ? this.backToDecks() : this.retry(false));
    } finally {
      this.#reconnecting = false;
    }
  }

  /** Ponowienie po powrocie sieci albo po błędzie aplikacji. */
  async retry(byTap = true): Promise<void> {
    if (byTap) this.#reconnecting = false;
    if (this.#screen.kind === "initError" && this.#initFailure) {
      const { retry } = this.#initFailure;
      this.#initFailure = null;
      this.#screen = { kind: "loading" };
      this.#emit();
      await retry(byTap);
      return;
    }
    const screen = this.#learning();
    if (screen === null) return;
    this.#setLearning({ offline: false, error: null,
      ...(this.#resume && !this.#resume.keepsTaskVisible ? { busy: true, transitioning: true } : {}) });
    if (this.#resume) {
      const resume = this.#resume;
      try {
        await resume.run();
      } catch (error) {
        // Jak przy wysyłce: awaria ponowienia, które coś już zastąpiło, nie dotyczy nowego stanu.
        if (this.#resume !== resume) return;
        const current = this.#learning();
        if (current && this.#skipOvertaken(error)) {
          await this.#loadNext(this.#epoch, current.session.sessionId);
          return;
        }
        if (current?.session.mode === "mock_test" && error instanceof KidApiError && error.code === "conflict") {
          await this.#loadNext(this.#epoch, current.session.sessionId);
          return;
        }
        this.#handleFailure(error);
      }
      return;
    }
    await this.refreshStep();
  }

  /** „Poćwicz ten zestaw” po kartkówce: od razu trening tego samego zestawu. */
  async learnAgain(): Promise<void> {
    if ((this.#screen.kind !== "mockTestSummary" && this.#screen.kind !== "lessonMockTestSummary") || this.#childId === null) return;
    const { deckId } = this.#screen.summary;
    const childId = this.#childId;
    await this.selectProfile(childId);
    // Lista jest widoczna już w trakcie wysyłki zaległego raportu: dziecko mogło zmienić profil.
    const screen = this.getScreen();
    if (screen.kind === "deck" && screen.childId === childId) await this.startLearning(deckId);
  }

  async switchProfile(): Promise<void> {
    this.#epoch += 1;
    this.#teardownRecording();
    this.#stopPlayback();
    this.#screen = { kind: "profile", profiles: this.#profiles };
    this.#emit();
    await this.refreshProfiles();
  }

  hasManyProfiles(): boolean {
    return this.#profiles.length > 1;
  }

  avatarKeyOf(childId: string): string | undefined {
    return this.#profiles.find((profile) => profile.childId === childId)?.avatarKey;
  }

  /** Refresh reward balances and parent-managed profile settings without discarding a usable screen. */
  async refreshProfiles(): Promise<boolean> {
    const epoch = this.#epoch;
    const requestSequence = ++this.#profileRequestSequence;
    const refresh = (async (): Promise<boolean> => {
    try {
      const profiles = await this.#api.listProfiles();
      if (epoch !== this.#epoch || requestSequence !== this.#profileRequestSequence) return false;
      const previousByChild = new Map(this.#profiles.map(profile => [profile.childId, profile]));
      this.#profiles = profiles.map(profile => {
        if (!profile.todayActivityUnavailable) return profile;
        const previous = previousByChild.get(profile.childId);
        return previous?.todayActivitySeconds !== undefined && !previous.todayActivityUnavailable
          ? { ...profile, todayActivitySeconds: previous.todayActivitySeconds, todayActivityUnavailable: false }
          : profile;
      });
      if (this.#screen.kind === "profile" || this.#screen.kind === "deck" || this.#screen.kind === "summary") {
        this.#screen = { ...this.#screen, profiles: this.#profiles };
        this.#emit();
      }
      return true;
    } catch { /* Keep the last confirmed balances during a temporary network failure. */ return false; }
    })();
    this.#profileRefreshPromise = refresh;
    const succeeded = await refresh;
    if (epoch === this.#epoch && requestSequence !== this.#profileRequestSequence) {
      return await this.#profileRefreshPromise ?? succeeded;
    }
    return succeeded;
  }

  /**
   * Czy banner „Jeszcze N i koniec!” („… i historyjka!”) jest widoczny dla bieżącego
   * zadania. Poza kartkówką tylko dla 1–3: zadania historyjki mają
   * `remainingAssessed = 0`, a „Jeszcze 0” nie ma sensu.
   */
  remainingFor(task: TaskDto | null): number | null {
    if (this.#screen.kind === "learning" && this.#screen.session.mode === "mock_test") return task?.remainingAssessed ?? null;
    // Ekrany do końca (#392): ekspozycja i karta nie zużywają budżetu, ale są ekranem.
    const remaining = task === null ? 0 : task.remainingScreens ?? task.remainingAssessed;
    return remaining >= 1 && remaining <= REMAINING_BANNER_FROM ? remaining : null;
  }

  async reviewMockTest(sessionId: string): Promise<void> {
    if (this.#childId === null) return;
    const epoch = this.#epoch;
    const childId = this.#childId;
    const summary = await this.#api.readMockTestSummary(sessionId);
    if (epoch !== this.#epoch) return;
    this.#screen = { kind: "mockTestSummary", childId, summary }; this.#emit();
  }

  async playMockTestSolution(taskId: string, onStarted?: () => void): Promise<void> {
    if (this.#screen.kind !== "mockTestSummary") return;
    const epoch = this.#epoch;
    const summary = await this.#api.readMockTestSummary(this.#screen.summary.sessionId);
    if (epoch !== this.#epoch) return;
    const solution = summary.solutions.find(s => s.taskId === taskId);
    if (solution?.audioAssetId) await this.#media.player.play(this.#api.mediaUrl(solution.audioAssetId), onStarted);
  }

  /** URL niezmiennej treści medialnej (audio, ilustracja) przez klienta API. */
  mediaUrl(assetId: string): string {
    return this.#api.mediaUrl(assetId);
  }

  #handleFailure(error: unknown): void {
    if (this.#screen.kind !== "learning") return;
    this.#clearSlowResult();
    // Tę samą awarię zgłasza też przeglądarka (`offline`): druga droga nie urywa głosu i nie zaczyna go od nowa.
    const first = isNetworkError(error) && !this.#screen.offline;
    if (isNetworkError(error)) {
      if (first) this.#stopPlayback();
      this.#screen = { ...this.#screen, offline: true, timedOut: error instanceof KidTimeoutError,
        ...(first ? { waitingFor: this.#stepInFlight(this.#screen) } : {}), busy: false, transitioning: false };
    } else {
      this.#screen = { ...this.#screen, error: messageForError(error), busy: false, transitioning: false };
    }
    this.#emit();
    if (first) this.#announceOffline();
    else if (!isNetworkError(error)) this.#announceRecordingRetry();
  }

  /** Opuszczenie widoku: zatrzymuje strumień mikrofonu i odtwarzanie (RF5). */
  teardown(): void {
    this.pauseActivity("background");
    this.#disposed = true;
    clearTimeout(this.#slowResultTimer);
    clearTimeout(this.#checkingTimer);
    for (const timer of this.#activityResultTimers.values()) clearTimeout(timer);
    this.#activityResultTimers.clear();
    this.#activityResultRetryAttempts.clear();
    this.#epoch += 1;
    this.#teardownRecording();
    this.#stopPlayback();
    this.stopGuidance();
  }

  /**
   * Pauza lokalnego pomiaru (tło/blur/offline). Bez sieciowych heartbeatów —
   * raport idzie wyłącznie na koniec sesji (spec client-reward-time).
   */
  pauseActivity(reason: "background" | "blur" | "offline" = "background"): void {
    this.#autoCaptureOwedTaskId = null;
    if (reason === "background") this.#hidden = true;
    // Karta braku sieci już mówi: zdarzenie `offline` po nieudanej wysyłce jej nie ucisza.
    if (reason !== "offline" || this.#learning()?.offline !== true) this.#stopPlayback();
    // Offline wznawia bodziec po „Spróbuj ponownie” (#listenResume).
    if (reason !== "offline") this.#interruptListenStimulus();
    this.#activity?.pause(reason);
    this.#saveActivityDraft();
  }

  /** Powrót do widoku: sam fakt widoczności NIE wznawia pomiaru — dopiero działanie. */
  resumeActivity(): void {
    this.#hidden = false;
    // Celowo bez wznowienia: wznowienie wymaga interakcji albo odsłuchu.
  }

  /**
   * Interakcja z właściwego pola/działania ćwiczenia. Ruch myszy i kliknięcia
   * w puste miejsce nie podtrzymują pracy — wywołują to wyłącznie widoki ćwiczeń.
   */
  recordInteraction(): void {
    this.#activity?.recordInteraction();
  }

  /** Edycja pola/układanie odpowiedzi: liczba zmian bez treści wpisów. */
  recordEdit(): void {
    this.#activity?.recordEdit();
  }

  #teardownRecording(): void {
    this.#stopCountdown();
    this.#recordingGeneration += 1;
    const recorder = this.#recorder;
    this.#recorder = null;
    this.#resetAutoCapture();
    recorder?.cancel();
    if (this.#screen.kind === "learning") {
      this.#screen = { ...this.#screen, recording: false, automaticRecording: false, recordingPhase: "idle", inputLevel: null };
    }
  }
}
