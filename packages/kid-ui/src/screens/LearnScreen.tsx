import { useEffect, useMemo, useRef, useState } from "react";
import { messages, type TaskDto, type UiAudioAnyKey } from "@learning/contracts";
import { ExerciseView } from "../exercises/ExerciseView";
import { AnswerDraftProvider, type AnswerDraftSlot } from "../exercises/answer-draft";
import type { ExerciseHandlers } from "../exercises/types";
import { optionOutcomes, type OptionOutcome } from "../exercises/option-outcome";
import { retryOptionOrder } from "../exercises/choice-layout";
import { textFit, longText } from "../exercises/text-fit";
import { format } from "../format";
import { AnswerFeedbackActions, AnswerFeedbackContent, AnswerFeedbackSecondaryActions, feedbackTone } from "./AnswerFeedback";
import { ExerciseFeedbackDock, type FeedbackDockExplanation, type FeedbackDockSentenceAudio, type FeedbackDockTone } from "./ExerciseFeedbackDock";
import { ExerciseFrame } from "../exercises/ExerciseFrame";
import { ExerciseGuidanceProvider } from "../exercises/exercise-guidance";
import { KidIcon } from "../components/KidIcon";
import { ListenButton } from "../components/ListenButton";
import { GuidanceButton } from "../components/GuidanceButton";
import { QuestionAudioButton } from "../components/QuestionAudioButton";
import { MeaningVisualView } from "../visuals/MeaningVisualView";
import { SpeechFeedbackActions, SpeechFeedbackContent, SpeechFeedbackReferenceAction, SpeechFeedbackSecondaryActions } from "./SpeechFeedbackCard";
import { lessonFeedbackView } from "./lesson-feedback-view";
import { lessonQuestion, mostlyRight, movedBlocks, solutionLocale } from "./lesson-solution";
import { describeSpeechFeedback } from "./speech-feedback-view";
import { resultSpeakerKey, taskGuidanceKey } from "../session/guidance-keys";
import { isLessonTask, questionAudioOf, type FeedbackRecording, type LearningSessionController, type LearningScreen as LearningScreenState, type SentenceRate } from "../session/session-controller";
import { useFeedbackCooldown } from "./useFeedbackCooldown";
import { answerWaits, frameGuidance, paneMountEffect, questionAudioPresentation, solutionShown } from "./learn-screen-state";
import { SessionProgress } from "../components/SessionProgress";
import { advanceSessionProgress, initialSessionProgress, progressDone, resultOutcome } from "../components/session-progress-state";
import { TaskTransition } from "../motion/TaskTransition";
import { ActionButton } from "../components/ActionButton";
import { IconActionButton } from "../components/IconActionButton";
import { EndSessionConfirm } from "../components/EndSessionConfirm";
import { useSystemBack } from "../system-back";
import { useAutoFocus } from "./useAutoFocus";
import { useTaskFocus } from "./useTaskFocus";

/** Brak podświetleń poza feedbackem próby wyboru. */
const EMPTY_OUTCOMES: ReadonlyMap<string, OptionOutcome> = new Map();

/** Powiększony tekst w niskim oknie: strona bywa przewinięta do pola, więc komunikat z „Dalej” pojawiłby się nad ekranem. */
const showWhole = (notice: HTMLElement | null) => notice?.scrollIntoView?.({ block: "nearest" });

function RevealActions({ onConfirm, busy }: { onConfirm: () => void; busy: boolean }) {
  const { buttonRef, onKeyDown } = useFeedbackCooldown<HTMLButtonElement>(onConfirm, [], true);
  return (
    <ActionButton
      ref={buttonRef}
      onKeyDown={onKeyDown}
      type="button"
      className="kid-primary"
      data-testid="kid-next"
      disabled={busy}
      onClick={onConfirm}
    >
      <KidIcon name="check" />
      {messages.kid.understand}
    </ActionButton>
  );
}

/** Błąd ręcznego odsłuchu zdania (bez błędu wyjaśnienia — ten porusza przyciskiem wyjaśnienia). */
function sentenceRateError(error: { rate: FeedbackRecording; seq: number } | null): { rate: SentenceRate; seq: number } | null {
  return error === null || error.rate === "explanation" ? null : { rate: error.rate, seq: error.seq };
}

function answerDockTone(dto: Parameters<typeof feedbackTone>[0]): FeedbackDockTone {
  switch (dto?.kind) {
    case "great":
    case "capitalization_hint":
    case "lesson_precision_hint": return "correct";
    case "incorrect": return "incorrect";
    case "almost":
    case "spelling_hint":
    case "lesson_almost":
    case "lesson_hint": return "partial";
    case "not_assessed": return "technical";
    default: return "neutral";
  }
}

/**
 * Ekran nauki: jedno jasne zadanie na ekranie. Po utracie sieci treść
 * zadania znika (ukrycie wzorców), odsłuchy i oceniane próby są zablokowane,
 * a sukces może pochodzić wyłącznie z odpowiedzi serwera (plan zadania 9).
 * Wynik próby pokazuje wspólny dock w stopce ramy — bodziec i odpowiedzi
 * nie zmieniają miejsca po ocenie.
 */
export function LearnScreen({
  screen,
  controller,
}: {
  screen: LearningScreenState;
  controller: LearningSessionController;
}) {
  const { task, offline, busy } = screen;
  // Jedno miejsce dla wszystkich widoków wyboru: siatka, cyfry, strzałki i czytnik ekranu biorą kolejność z `options`.
  const reorderedTask = useMemo(() => task !== null && screen.reorderedTaskId === task.taskId && "options" in task.prompt
    ? { ...task, prompt: { ...task.prompt, options: retryOptionOrder<unknown>(task.prompt.options) } } as TaskDto
    : null, [task, screen.reorderedTaskId]);
  // Czekanie na wynik nie zamyka dziecka na ekranie: „Koniec” działa wtedy mimo `busy`.
  const endBlocked = busy && !screen.awaiting;
  // Szkic odpowiedzi jednego zadania. Nowe zadanie dostaje nowy obiekt, więc
  // wychodzący panel poprzedniego nie zapisze do niego swojej odpowiedzi.
  const draftRef = useRef<AnswerDraftSlot>({ taskId: null });
  if (draftRef.current.taskId !== (task?.taskId ?? null)) draftRef.current = { taskId: task?.taskId ?? null };
  // Wszystkie przyciski „Koniec” pytają przed zakończeniem sesji.
  const [endConfirmOpen, setEndConfirmOpen] = useState(false);
  const endButtonRef = useRef<HTMLButtonElement>(null);
  const openEndConfirm = () => {
    controller.holdForEndConfirm();
    setEndConfirmOpen(true);
  };
  const closeEndConfirm = () => {
    controller.releaseEndConfirm();
    setEndConfirmOpen(false);
    endButtonRef.current?.focus({ preventScroll: true });
  };
  useSystemBack(endConfirmOpen ? closeEndConfirm : endBlocked ? "hold" : openEndConfirm);
  // The panel closes before ending, so a failed /end shows its error and retry.
  const confirmEnd = () => {
    controller.releaseEndConfirm();
    setEndConfirmOpen(false);
    void controller.endNow();
  };
  // Leaving the session screen with the panel open must not keep auto-capture held.
  useEffect(() => () => controller.releaseEndConfirm(), [controller]);
  const remaining = controller.remainingFor(task);
  const feedback = screen.feedback;
  // Dziecko, które nie czyta: głos gra sam (`presentTask`), a przyciski mówią to samo.
  const canRead = screen.session.canRead !== false;
  // Błąd z drugą próbą pokazał już rozwiązanie: trafienie po nim to przepisanie, więc bez pulsu.
  const solutionShownRef = useRef<string | null>(null);
  if (task !== null && feedback?.retry && solutionShown(task, feedback.dto)) solutionShownRef.current = task.taskId;
  const afterSolution = task !== null && feedback !== null && !feedback.retry && solutionShownRef.current === task.taskId;
  // Karta braku sieci albo błędu zdejmuje zadanie z ekranu: wynik, który dziecko już widziało, wraca bez pulsu. Gdy znika z zadania (próba po limicie czasu), pamięć o nim też.
  const interrupted = offline || screen.error !== null;
  const seenResultRef = useRef({ attemptId: "", returned: false });
  if (feedback !== null) {
    if (seenResultRef.current.attemptId === feedback.attemptId) seenResultRef.current.returned ||= interrupted;
    else if (!interrupted) seenResultRef.current = { attemptId: feedback.attemptId, returned: false };
  } else seenResultRef.current = { attemptId: "", returned: false };
  const mayCelebrate = !afterSolution && !seenResultRef.current.returned;
  // Nagranie mówi „Świetnie!”, więc dziecko, które słucha zamiast czytać, widzi to samo.
  const calmTitle = afterSolution && canRead;
  const guidanceKey: UiAudioAnyKey | null = feedback !== null && task !== null ? resultSpeakerKey(feedback, task, canRead, afterSolution) : taskGuidanceKey(task);
  // Nagranie dodane po wdrożeniu może jeszcze nie istnieć: wtedy bez głośnika.
  const recorded = (key: UiAudioAnyKey | null) => key === "recognition" && !controller.hasGuidance(key) ? null : key;
  const instructionAudioKey = recorded(guidanceKey);
  // Odczyt pełnego zdania w doku lekcji (zwykłe tempo i żółw); obok niego
  // komunikat dostaje „?”, nie drugi głośnik — tak samo zawsze przy głośniku
  // polecenia „Posłuchaj i wybierz” (także po „Pomiń”, gdy feedback nie ma odczytu).
  // Stan odtwarzania i błędu trzyma kontroler, bo autoodczyt startuje bez kliknięcia.
  const sentenceReadback = feedback !== null && feedback.modality !== "audio" && isLessonTask(task) && feedback.dto?.correctAudioAssetId !== undefined;
  // „Posłuchaj i wybierz”: odczyt zdania odtwarza przycisk w poleceniu (bez drugiego głośnika w doku).
  const listenChoice = task?.prompt.kind === "lesson_listen_choice";
  const listenTask = screen.listenStimulus != null;
  const sentenceAudio: FeedbackDockSentenceAudio | null = sentenceReadback && !listenChoice && feedback !== null
    ? {
        playing: feedback.sentencePlaying ?? null,
        error: sentenceRateError(feedback.sentenceAudioError ?? null),
        // Te same warunki co strażnik kontrolera (`#playSentence`) i odsłuch pytania.
        disabled: busy || offline || screen.recordingPhase !== "idle",
        onPlay: (rate) => void controller.playSentenceAudio(rate),
      }
    : null;
  // Wyjaśnienie ćwiczenia po błędzie w lekcji: tekst przy `incorrect` z `hintPl`;
  // przy `lesson_hint` dok pokazuje go tylko z nagraniem (bez niego zostaje
  // w treści karty). Nagranie gra wyłącznie po kliknięciu.
  const explanationDto = feedback !== null && feedback.modality !== "audio" && isLessonTask(task) ? feedback.dto : null;
  // Odsłuch wyjaśnienia jak „Posłuchaj zdania”: wskaźnik, blokada i błąd ręcznego odsłuchu.
  const explanationError = feedback?.sentenceAudioError?.rate === "explanation" ? { seq: feedback.sentenceAudioError.seq } : null;
  const explanation: FeedbackDockExplanation | null = explanationDto?.hintPl !== undefined && (explanationDto.kind === "incorrect" || explanationDto.explanationAudioAssetId !== undefined)
    ? {
        text: explanationDto.hintPl,
        ...(explanationDto.explanationAudioAssetId !== undefined ? {
          onPlay: () => void controller.playExplanationAudio(),
          playing: feedback?.explanationPlaying === true,
          // Te same warunki co przyciski zdania i strażnik kontrolera.
          disabled: busy || offline || screen.recordingPhase !== "idle",
          error: explanationError,
        } : {}),
      }
    : null;
  const guidanceButton = instructionAudioKey
    ? <GuidanceButton audioKey={instructionAudioKey} onPlay={(key) => controller.playResultGuidance(key)} testId="kid-guidance-play" showError={false}
        {...(sentenceReadback || listenChoice || explanation?.onPlay !== undefined ? { icon: "question" as const } : {})} />
    : null;
  // W wierszu instrukcji obok odsłuchu słowa: obrysowany „?”, nie drugi głośnik.
  const instructionGuidanceButton = instructionAudioKey
    ? <GuidanceButton audioKey={instructionAudioKey} onPlay={(key) => controller.playGuidance(key)} testId="kid-guidance-play" showError={false} placement="instruction" />
    : null;
  // Komunikaty błędu z akcjami (audio zadania / instrukcji) rozpychają pasek
  // statusu i włączają przewijanie ramy ćwiczenia — styluje to styles.css.
  // „Posłuchaj pytania” (design szkoły §11.4) w tym samym miejscu co odsłuch polecenia;
  // karta nauki stawia go w nagłówku za tytułem jako „Posłuchaj karty” (§12.4),
  // historyjka jako „Posłuchaj historyjki” (pierścień także przy autoodtwarzaniu;
  // decyzje w `questionAudioPresentation`, learn-screen-state.ts).
  const questionAudio = task !== null ? questionAudioPresentation(task, screen.storyAudioPlaying) : null;
  const questionAudioButton = task !== null && questionAudio !== null && questionAudioOf(task) !== null
    ? <QuestionAudioButton key={task.taskId} onPlay={() => controller.playQuestionAudio()}
        label={questionAudio.label}
        {...(questionAudio.playing !== undefined ? { playing: questionAudio.playing } : {})}
        disabled={offline || busy || screen.processing || screen.recordingPhase !== "idle"} />
    : null;
  // Historyjka ma odsłuch w swoim nagłówku, a nie przy poleceniu.
  const guidanceSlot = recorded(taskGuidanceKey(task)) !== null ? <span className="kid-guidance-slot" />
    : questionAudioButton !== null && task?.prompt.kind !== "lesson_story_question" ? <span className="kid-guidance-slot" data-leading="true" /> : null;
  const questionAudioError = questionAudioButton !== null && screen.questionAudioError === true;
  const actionNotice = screen.taskAudioError != null || (screen.guidanceError && instructionAudioKey) || questionAudioError ? "true" : "false";
  const micWanted = screen.session.mode !== "mock_test" && screen.session.microphoneEnabled;
  const micAvailable = micWanted && !screen.micDenied;
  // Słowo do powtórzenia, którego nie słychać: przy mikrofonie „Dalej” jest dopiero po problemie z nagraniem.
  // Pozostałe zadania mają „Rozumiem”, „Nie pamiętam” albo pole odpowiedzi.
  const audioIsOnlyWay = (task?.prompt.kind === "picture_speech" || task?.prompt.kind === "speech") && micAvailable && screen.technicalRecordingIssue !== true;
  const microphoneReady = screen.microphoneReady || screen.microphoneGranted === true;
  const micState = screen.session.mode === "mock_test" ? "off"
    : !screen.session.microphoneEnabled ? "off"
      : screen.micDenied ? "unavailable"
        : screen.recordingNotice === messages.kid.recordingUnavailable ? "unavailable"
          : microphoneReady ? "ready" : "pending";
  const micLabel = micState === "unavailable" ? messages.kid.microphoneUnavailable
    : micState === "off" ? messages.kid.microphoneOff
      : micState === "ready" ? messages.kid.microphoneReady : messages.kid.microphonePending;
  const micHint = micState === "unavailable" ? messages.kid.microphoneUnavailableHint
    : micState === "off" ? messages.kid.microphoneOffHint
      : micState === "ready" ? messages.kid.microphoneReadyHint : messages.kid.microphonePendingHint;
  const hasFeedback = feedback !== null && !interrupted;
  const speechFeedback = hasFeedback && feedback.modality === "audio";
  // podświetlenia opcji żyją tylko przy feedbacku próby wyboru
  let outcomes =
    task !== null && screen.feedback?.chosenOptionId !== undefined
      ? optionOutcomes(
          screen.feedback.dto,
          screen.feedback.chosenOptionId,
          "options" in task.prompt ? task.prompt.options : [],
        )
      : EMPTY_OUTCOMES;
  const optionRevealed = feedback?.modality === "dont_remember" && task?.prompt.kind === "picture_recognition";
  if (optionRevealed && task?.prompt.kind === "picture_recognition") {
    const shown = task.prompt.options.find((option) => option.text === feedback?.dto?.correctText);
    if (shown) outcomes = new Map([[shown.id, "correct"]]);
  }
  if (feedback?.itemResults) {
    outcomes = new Map(feedback.itemResults.map((entry) => [entry.itemId, entry.correct ? "correct" : "wrong"]));
  }
  // Układanie nie ma `itemResults`: klocki do przestawienia wynikają z rozwiązania i kolejności dziecka.
  const givenRef = useRef<{ taskId: string; ids: readonly string[] } | null>(null);
  const givenIds = givenRef.current?.taskId === task?.taskId ? givenRef.current?.ids : undefined;
  if (task !== null && feedback !== null && answerDockTone(feedback.dto) !== "correct") {
    for (const id of movedBlocks(task.prompt, givenIds, feedback.dto?.correctText)?.ids ?? []) outcomes = new Map([...outcomes, [id, "wrong" as const]]);
  }
  if (screen.pendingChoiceId) {
    outcomes = new Map([...outcomes, [screen.pendingChoiceId, "pending" as const]]);
  }
  // Wysłany tekst: poprawka czeka, aż dziecko go zmieni.
  const submittedTextRef = useRef<{ taskId: string; text: string } | null>(null);
  const handlers: ExerciseHandlers = {
    onInteraction: () => controller.recordInteraction(),
    onEdit: () => controller.recordEdit(),
    onPlay: () => void controller.playTaskAudio(),
    onPlayExample: () => void controller.playExampleAudio(),
    onAnswerChoice: (optionId) => void controller.answerChoice(optionId),
    onSubmitText: (text, inputMethod) => {
      if (task) submittedTextRef.current = { taskId: task.taskId, text };
      void controller.answerText(text, inputMethod);
    },
    onAnswerSequence: (itemIds) => {
      if (task) givenRef.current = { taskId: task.taskId, ids: itemIds };
      void controller.answerSequence(itemIds);
    },
    onAnswerSelection: (itemIds) => {
      if (task) givenRef.current = { taskId: task.taskId, ids: itemIds };
      void controller.answerSelection(itemIds);
    },
    onAnswerAssignment: (assignments) => void controller.answerAssignment(assignments),
    onNotRemember: () => void controller.notRemember(),
    onSkip: () => void controller.skip(),
    onComplete: () => void controller.completePresentation(),
    onRecord: () => void controller.startRecording(),
    onStopRecording: () => void controller.stopRecording(),
    onCancelRecording: () => controller.cancelRecording(),
    onHandsFreeRecording: () => controller.finishRecordingOnSilence(),
    onPrepareRecording: () => void controller.prepareMicrophone(),
  };

  // Karta zastępuje zadanie razem z jego fokusem; otwarte pytanie o koniec zachowuje swój.
  const retryRef = useAutoFocus<HTMLButtonElement>(interrupted && !endConfirmOpen);
  const { taskRef, focusMountedTask } = useTaskFocus({ task, feedback, interrupted, busy });

  // Auto-nagrywanie mowy (quick 261021-lsw, D-01): na świeżo wyświetlonym
  // zadaniu speech/picture_speech nagrywanie startuje samo, bez naciskania
  // przycisku. Jedyny punkt wiringu auto-startu, wspólny dla SpeechView i
  // PictureSpeechView — logika żyje w kontrolerze sesji i media/vad.ts.
  // Wiring odpala się raz na zamontowanie panelu nowego zadania
  // i nigdy po „Nagraj jeszcze raz”
  // (SPEC §16). Podwójne wywołanie (np. StrictMode) jest bezpieczne —
  // synchroniczne ustawienie fazy preparing przez prepareMicrophone i latch
  // taskId w kontrolerze czynią drugie wywołanie no-opem.
  // Auto-start odpala TaskPane po zamontowaniu nowego panelu (patrz niżej),
  // nie efekt keyed taskId: przy AnimatePresence mode="wait" nowy panel
  // montuje się dopiero po wyjściu poprzedniego, a nagrywanie nie może
  // wystartować przed pokazaniem bodźca.
  // Historyjka: nagranie lektora gra samo raz po zamontowaniu panelu (kontroler
  // trzyma zatrzask na `taskId` i milczy przy zablokowanym autoodtwarzaniu).
  const handlePaneMount = (mountedTaskId: string) => {
    // Nowe zadanie: pole albo polecenie dostaje fokus, jeśli nikt go nie ma.
    focusMountedTask();
    if (!canRead) {
      void controller.presentTask(mountedTaskId);
      return;
    }
    const effect = paneMountEffect(task, mountedTaskId);
    if (effect === "capture_speech") {
      void controller.autoCaptureSpeech();
    } else if (effect === "play_story") {
      void controller.autoPlayStoryAudio(mountedTaskId);
    }
  };

  const speechFeedbackProps = feedback !== null && task !== null ? {
    dto: feedback.dto,
    retry: feedback.retry,
    busy: busy || screen.processing,
    audioAvailable: feedback.dto?.referenceAudioAvailable === true,
    audioError: feedback.audioError === true,
    exerciseType: task.exerciseType,
    lang: solutionLocale(task.prompt),
    onPlay: () => void controller.playFeedbackAudio(),
    onRetry: () => void controller.continueLearning(),
    onSkip: () => void controller.skip(),
    onNext: () => void controller.continueLearning(),
  } : null;

  const speechTone = speechFeedback && feedback !== null
    ? describeSpeechFeedback(feedback.dto, task?.exerciseType ?? "").tone
    : null;
  const speechDockTone: FeedbackDockTone = speechTone === "correct" ? "correct"
    : speechTone === "practice" ? "partial"
      : speechTone === "technical" ? "technical" : "neutral";

  // The tone of the result actually shown drives every reward, so a pulse
  // never contradicts the dock (e.g. pronunciation to practise).
  const shownTone: FeedbackDockTone | null = !hasFeedback || feedback === null ? null
    : speechFeedback ? speechDockTone
      // Rozwiązanie na życzenie („Pokaż odpowiedź”, „Nie pamiętam”) to nie pomyłka: bez czerwieni i krzyżyka.
      : feedback.modality === "dont_remember" ? "neutral"
        : feedback.dto?.kind === "incorrect" && task !== null && mostlyRight(task.prompt, feedback.itemResults) ? "partial" : answerDockTone(feedback.dto);
  // A right choice pulses in its grid; written and spoken answers pulse on the badge of the dock.
  const celebrateInDock = feedback !== null && mayCelebrate && shownTone !== null && feedback.chosenOptionId === undefined
    && resultOutcome(shownTone, feedback.modality) === "correct";

  // Decorative progress line; advancing is idempotent, so re-renders (and StrictMode) change nothing.
  const progressRef = useRef(initialSessionProgress);
  progressRef.current = advanceSessionProgress(progressRef.current, {
    sessionId: screen.session.sessionId,
    remainingAssessed: task?.remainingAssessed ?? null,
  });
  const progress = progressRef.current;

  // Jedna poprawka odpowiedzi otwartej albo rachunku: podpowiedź zostaje przy zadaniu także po
  // zniknięciu panelu wyniku, bo do niej dziecko poprawia swój tekst.
  const correction = hasFeedback && feedback !== null && feedback.retry && feedback.dto?.kind === "lesson_hint"
    && (task?.prompt.kind === "lesson_open_answer" || task?.prompt.kind === "lesson_calculation");
  const correctionRef = useRef<{ taskId: string; hint: string; answer: string; text?: string; inputMethod?: "speech" | undefined } | null>(null);
  if (task?.correction && correctionRef.current?.taskId !== task.taskId) {
    // Zadanie wznowione w trakcie poprawki (odświeżenie strony): stan zna serwer.
    const { hintPl, ...own } = task.correction;
    correctionRef.current = { taskId: task.taskId, hint: hintPl, ...own };
  }
  if (correction && feedback.dto?.hintPl !== undefined) {
    const submitted = submittedTextRef.current;
    correctionRef.current = { taskId: task.taskId, hint: feedback.dto.hintPl, answer: submitted?.taskId === task.taskId ? submitted.text : task.pendingAnswer?.text ?? "" };
  }

  // Także po poprawce, której nie udało się ocenić: błąd jest już policzony, więc zadanie nie kończy się bez rozwiązania.
  const correcting = task !== null && correctionRef.current?.taskId === task.taskId;

  // Odsłuch stoi w panelu wyniku, gdy ten jest widoczny; w pozostałych stanach
  // (zadanie, odsłonięcie wzorca) — obok tekstu instrukcji.
  const guidanceInDock = hasFeedback && feedback !== null && screen.reveal === null;

  const revealQuestion = task !== null ? lessonQuestion(task.prompt) : null;

  const dock = !hasFeedback || feedback === null ? undefined
    : speechFeedback && speechFeedbackProps !== null ? (
      <ExerciseFeedbackDock
        kind="speech"
        tone={speechDockTone}
        celebrate={celebrateInDock}
        guidance={guidanceButton}
        primary={<SpeechFeedbackActions {...speechFeedbackProps} />}
        secondary={speechFeedbackProps.audioAvailable || speechFeedbackProps.retry ? (
          <div className="kid-feedback-dock-secondary-actions">
            <SpeechFeedbackReferenceAction {...speechFeedbackProps} />
            <SpeechFeedbackSecondaryActions {...speechFeedbackProps} />
          </div>
        ) : undefined}
      >
        <SpeechFeedbackContent {...speechFeedbackProps} afterSolution={calmTitle} inDock />
      </ExerciseFeedbackDock>
    ) : (
      <ExerciseFeedbackDock
        compact={task?.prompt.kind === "picture_listening" || task?.prompt.kind === "picture_recognition"}
        tone={shownTone ?? "neutral"}
        celebrate={celebrateInDock}
        guidance={guidanceButton}
        sentenceAudio={sentenceAudio}
        explanation={explanation}
        primary={<AnswerFeedbackActions dto={feedback.dto} retry={feedback.retry} correction={correction} busy={busy}
          onNext={() => void controller.continueLearning()} />}
        secondary={(correction || lessonFeedbackView(feedback.dto)?.technical === true) && feedback.retry ? (
          <AnswerFeedbackSecondaryActions dto={feedback.dto} retry={feedback.retry} correction={correcting} busy={busy}
            onNext={() => void controller.continueLearning()} onSkip={() => void (correcting ? controller.notRemember() : controller.skip())} />
        ) : undefined}
      >
        <AnswerFeedbackContent dto={feedback.dto} busy={busy} closed={!feedback.retry} afterSolution={calmTitle}
          {...(task !== null ? { prompt: task.prompt } : {})} itemResults={feedback.itemResults} answerFormatHint={feedback.answerFormatHint}
          givenIds={givenIds} asked={feedback.modality === "dont_remember"}
          practiceLater={!feedback.retry && !isLessonTask(task) && (shownTone === "incorrect" || shownTone === "partial")} />
      </ExerciseFeedbackDock>
    );

  return (
    <main className="kid-screen kid-learning" data-task-id={task?.taskId ?? undefined} data-action-notice={actionNotice} data-slow-result={screen.slowResult && !offline ? "true" : undefined}>
      <header className="kid-header">
        <IconActionButton ref={endButtonRef} variant="text" data-testid="kid-end" aria-label={messages.kid.end} title={messages.kid.end} aria-haspopup="dialog" aria-expanded={endConfirmOpen} disabled={endBlocked} onClick={openEndConfirm}>
          <KidIcon name="close" />
        </IconActionButton>
        <SessionProgress remaining={remaining} total={progress.total} done={progressDone(progress.total, task?.remainingAssessed ?? null)} closingStory={task?.closingStory === true} />
        <details className="kid-microphone-status" data-microphone-state={micState}>
          <summary aria-label={micLabel} data-testid="kid-microphone-status">
            <KidIcon name={micState === "off" || micState === "unavailable" ? "microphone-off" : "microphone"} />
          </summary>
          <p className="kid-microphone-hint" data-testid={micState === "unavailable" ? "kid-mic-denied" : "kid-microphone-hint"}>
            {micHint}
          </p>
        </details>
      </header>
      <div className="kid-session-status" data-testid="kid-session-status" data-mode={screen.session.mode} role="status" aria-live="polite">
        {screen.session.mode === "mock_test" && <p className="kid-notice">{messages.kid.mockTestInfo}</p>}
        {/* Tylko gdy nic się nie dzieje: trzy komunikaty obok siebie nie mieszczą się w wierszu, a potwierdzenie dotyczy poprzedniej odpowiedzi. */}
        {screen.answerSaved && !busy && <p className="kid-notice">{messages.kid.answerSaved}</p>}
        {screen.slowResult && !offline ? (
          <div ref={showWhole} className="kid-notice kid-slow-result" data-testid="kid-slow-result">
            <p>{messages.kid.processingSlow}</p>
            <ActionButton fullWidth={false} size="sm" type="button" data-testid="kid-slow-next" onClick={() => void controller.skip()}>{messages.kid.feedbackNext}<KidIcon name="arrow-right" /></ActionButton>
          </div>
        ) : (screen.processing || screen.checkingAnswer) && (
          <p className="kid-notice" data-testid="kid-processing">
            {screen.checkingAnswer || task?.prompt.kind === "lesson_open_answer" || task?.prompt.kind === "lesson_shorten" ? messages.kid.processingAnswer : messages.kid.processing}
          </p>
        )}
        {busy && screen.awaiting === "next" && <p className="kid-notice" data-testid="kid-loading-next">{messages.kid.loading}</p>}
        {screen.guidanceError && instructionAudioKey && <div className="kid-notice" data-testid="kid-guidance-error"><p>{messages.errors.picture_guidance_unavailable}</p><ActionButton priority="secondary" fullWidth={false} size="sm" type="button" onClick={() => void controller.playGuidance(instructionAudioKey).catch(() => undefined)}>{messages.errors.picture_audio_retry}</ActionButton><ActionButton priority="secondary" fullWidth={false} size="sm" type="button" data-testid="kid-guidance-error-end" aria-haspopup="dialog" aria-expanded={endConfirmOpen} disabled={endBlocked} onClick={openEndConfirm}>{messages.kid.end}</ActionButton></div>}
        {questionAudioError && <div className="kid-notice" role="alert" data-testid="kid-question-audio-error"><p>{questionAudio?.errorText}</p><ActionButton priority="secondary" fullWidth={false} size="sm" type="button" data-testid="kid-question-audio-retry" onClick={() => void controller.playQuestionAudio()}>{questionAudio?.retryText}</ActionButton></div>}
        {/* „Posłuchaj i wybierz”: sam komunikat — ponowienie i przejście dalej są w zadaniu. */}
        {screen.taskAudioError && listenTask && <div className="kid-notice" role="alert" data-testid="kid-task-audio-error"><p>{messages.kid.listenStimulusFailed}</p></div>}
        {screen.taskAudioError && !listenTask && <div className="kid-notice" role="alert" data-testid="kid-task-audio-error"><p>{screen.taskAudioError === "blocked" ? messages.errors.picture_audio_blocked : audioIsOnlyWay ? messages.errors.picture_audio_unavailable : messages.kid.taskAudioFailed}</p><ActionButton priority="secondary" fullWidth={false} size="sm" type="button" data-testid="kid-task-audio-retry" onClick={() => void controller.playTaskAudio()}><KidIcon name="volume" />{messages.kid.listenAgain}</ActionButton>{audioIsOnlyWay && <ActionButton priority="secondary" fullWidth={false} size="sm" type="button" data-testid="kid-task-audio-end" aria-haspopup="dialog" aria-expanded={endConfirmOpen} disabled={endBlocked} onClick={openEndConfirm}>{messages.kid.end}</ActionButton>}</div>}
      </div>

      {offline ? (
        <section className="kid-card kid-offline" data-testid="kid-offline">
          <p role="alert">{screen.timedOut ? messages.kid.requestTimedOut : messages.kid.offlineMessage}{answerWaits({ waitingFor: screen.waitingFor ?? null, feedbackShown: feedback !== null, revealShown: screen.reveal !== null, drafted: draftRef.current.filled === true }) && <>{" "}<span>{messages.kid.offlineAnswerWaits}</span></>}</p>
          <ActionButton ref={retryRef} type="button" className="kid-primary" data-testid="kid-retry" onClick={() => void controller.retry()}>
            <KidIcon name="retry" />
            {messages.kid.offlineRetry}
          </ActionButton>
        </section>
      ) : screen.error !== null ? (
        <section className="kid-card kid-error" data-testid="kid-error">
          <p role="alert">{screen.error}</p>
          <ActionButton ref={retryRef} type="button" className="kid-primary" data-testid="kid-retry" onClick={() => void controller.retry()}>
            <KidIcon name="retry" />
            {messages.kid.offlineRetry}
          </ActionButton>
        </section>
      ) : (
        task !== null && (
          <div className="kid-task" ref={taskRef}>
            <TaskTransition taskId={task.taskId} guardKey={`${feedback?.attemptId ?? ""}|${screen.reveal !== null}|${endConfirmOpen}`} onPaneMount={handlePaneMount}>
            <AnswerDraftProvider slot={draftRef.current}>
            <ExerciseGuidanceProvider value={frameGuidance({ guidanceInDock, instruction: instructionGuidanceButton, question: questionAudioButton, slot: guidanceSlot })}>
            {screen.reveal !== null ? (
              <ExerciseFrame task={task} content={(
                <>
                {revealQuestion !== null && <p className="kid-lesson-source" {...longText(revealQuestion.text)} data-testid="kid-reveal-question" lang={revealQuestion.lang}>{revealQuestion.text}</p>}
                <section className="kid-card kid-reveal" data-lesson={isLessonTask(task) || undefined} data-testid="kid-reveal">
                  <p>{isLessonTask(task) ? messages.kid.lessonRevealTitle : messages.kid.revealTitle}</p>
                  {screen.reveal.visual && <MeaningVisualView visual={screen.reveal.visual} mediaUrl={(assetId) => controller.mediaUrl(assetId)} />}
                  <p className="kid-word" style={textFit(screen.reveal.target)} lang={solutionLocale(task.prompt)}>{screen.reveal.target}</p>
                  {screen.reveal.audioAssetId && <ListenButton size="lg" data-testid="kid-reveal-audio" onClick={() => void controller.playRevealAudio()} aria-label={messages.kid.listen} />}
                </section>
                </>
              )} actions={<RevealActions busy={busy} onConfirm={() => void controller.confirmReveal()} />} />
            ) : (
              <ExerciseView
                mockTest={screen.session.mode === "mock_test"}
                task={reorderedTask ?? task}
                busy={busy || screen.feedback !== null || screen.reveal !== null}
                recording={screen.recording}
                automaticRecording={screen.automaticRecording}
                recordingPhase={screen.recordingPhase}
                microphoneReady={microphoneReady}
                inputLevel={screen.inputLevel}
                recordingNotice={screen.recordingNotice}
                technicalRecordingIssue={screen.technicalRecordingIssue}
                recordingMode={screen.recordingMode}
                tapToRecord={!canRead}
                micAvailable={micAvailable}
                micDenied={micWanted && screen.micDenied}
                dictation={screen.dictation?.taskId === task.taskId ? screen.dictation : null}
                mediaUrl={(assetId) => controller.mediaUrl(assetId)}
                optionOutcomes={outcomes}
                celebrate={!optionRevealed && mayCelebrate}
                dock={screen.reveal === null ? dock : undefined}
                keepDraftOnRetry={hasFeedback && feedback !== null && (correction || feedback.dto === null || feedback.dto.kind === "not_assessed")}
                correction={correcting ? correctionRef.current : null}
                listenStimulus={screen.listenStimulus?.taskId === task.taskId ? screen.listenStimulus : null}
                feedbackAudio={hasFeedback && feedback !== null && listenChoice && feedback.dto?.correctAudioAssetId !== undefined
                  ? { assetId: feedback.dto.correctAudioAssetId, onPlay: () => void controller.playSentenceAudio() }
                  : hasFeedback && feedback !== null && (feedback.chosenOptionId !== undefined || optionRevealed) && feedback.dto?.correctAudioAssetId !== undefined
                    ? { assetId: feedback.dto.correctAudioAssetId, onPlay: () => void controller.playCorrectOptionAudio() }
                    : null}
                handlers={handlers}
              />
            )}
            </ExerciseGuidanceProvider>
            </AnswerDraftProvider>
            </TaskTransition>
          </div>
        )
      )}

      {task === null && !offline && screen.error === null && (
        <p className="kid-hint" data-testid="kid-loading-step">
          {messages.kid.loading}
        </p>
      )}

      <EndSessionConfirm
        open={endConfirmOpen}
        mockTest={screen.session.mode === "mock_test"}
        busy={endBlocked}
        onContinue={closeEndConfirm}
        onEnd={confirmEnd}
        {...(!canRead && screen.session.mode !== "mock_test" && controller.hasGuidance("end_question") ? { onSpeak: () => controller.speakEndQuestion() } : {})}
      />
    </main>
  );
}
