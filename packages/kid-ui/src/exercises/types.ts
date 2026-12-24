import type { ReactNode } from "react";
import type { Assignment, RecordingModeDto, TaskDto } from "@learning/contracts";
import type { OptionOutcome } from "./option-outcome";

export interface ExerciseHandlers {
  /** Content-free activity signal for an actual edit or block move. */
  onInteraction(): void;
  /** Edycja pola/układanie odpowiedzi: licznik zmian bez treści wpisów. */
  onEdit(): void;
  onPlay(): void;
  /** Odsłuch zdania przykładowego prezentacji (SPEC §22). */
  onPlayExample(): void;
  onAnswerChoice(optionId: string): void;
  /** `speech` = tekst pochodzi z dyktowania w tym zadaniu (domyślnie klawiatura). */
  onSubmitText(text: string, inputMethod?: "keyboard" | "speech"): void;
  /** Ułożona kolejność klocków (`lesson_order`) — odpowiedź `sequence`. */
  onAnswerSequence(itemIds: string[]): void;
  /** Zaznaczone pojęcia (`lesson_keywords`) — odpowiedź `selection`, kolejność bez znaczenia. */
  onAnswerSelection(itemIds: string[]): void;
  /** Przypisania (`lesson_match`, `lesson_group`, `lesson_cloze`) — odpowiedź `assignment`. */
  onAnswerAssignment(assignments: Assignment[]): void;
  onNotRemember(): void;
  onSkip(): void;
  /** „Rozumiem” — zamknięcie prezentacji przez complete-presentation. */
  onComplete(): void;
  onRecord(): void;
  onStopRecording(): void;
  onCancelRecording(): void;
  /** Dziecko, które nie czyta, puściło przycisk: nagranie może skończyć się samo po ciszy. */
  onHandsFreeRecording(): void;
  onPrepareRecording(): void;
}

export interface ExerciseProps {
  mockTest?: boolean;
  task: TaskDto;
  busy: boolean;
  recording: boolean;
  automaticRecording?: boolean;
  recordingPhase: "idle" | "preparing" | "starting" | "recording" | "stopping";
  microphoneReady: boolean;
  inputLevel: number | null;
  recordingNotice: string | null;
  /** Nagrywanie nie powiodło się technicznie lub nie wykryto mowy. */
  technicalRecordingIssue?: boolean;
  recordingMode: RecordingModeDto;
  /** Dziecko nie czyta: nagrywanie działa też na dotknięcie (`SpeechRecordButton`). */
  tapToRecord?: boolean | undefined;
  /** Mikrofon dostępny: sesja włączona i brak odmowy. */
  micAvailable: boolean;
  /** Mikrofon miał działać, ale przeglądarka go odmówiła. Trwa do końca sesji, inaczej niż `recordingNotice`. */
  micDenied: boolean;
  /** URL niezmiennej ilustracji karty (route media hosta). */
  mediaUrl: (assetId: string) => string;
  /** Podświetlenia opcji po próbie wyboru; puste poza feedbackiem. */
  optionOutcomes: ReadonlyMap<string, OptionOutcome>;
  /** `false`: rozwiązanie już pokazano („Nie pamiętam” albo wcześniejsza próba) albo wynik wrócił po przerwie w sieci, więc bez pulsu. */
  celebrate?: boolean;
  /**
   * Odsłuch poprawnego słowa w feedbacku `picture_recognition`: identyfikator
   * ujawniony serwerowo dopiero wraz z oceną (audio_issued przed HTTP).
   */
  feedbackAudio?: { assetId: string; onPlay: () => void } | null;
  /**
   * Stan bodźca „Posłuchaj i wybierz” z kontrolera sesji; brak (`null`) =
   * `pending` (opcje zablokowane — widok nie odblokowuje się sam).
   */
  listenStimulus?: { state: "pending" | "blocked" | "unavailable" | "open"; playing: boolean } | null;
  /**
   * Ostatni wynik dyktowania tego zadania (lekcje z `speechInput`): widok
   * wstawia `text` do pola raz na `seq`.
   */
  dictation?: { taskId: string; seq: number; status: string; text?: string; failures: number } | null;
  /** Panel wyniku w stopce ramy; bodziec i odpowiedzi pozostają w treści zadania. */
  dock?: ReactNode;
  /** Pokazany feedback jest techniczny („Nie udało się ocenić”): ponowienie nie czyści szkicu odpowiedzi. */
  keepDraftOnRetry?: boolean;
  /**
   * Jedna poprawka odpowiedzi otwartej albo rachunku: podpowiedź z oceny i oceniony tekst.
   * `text` i `inputMethod`: od czego zaczyna pole zadania wznowionego w trakcie poprawki.
   */
  correction?: { hint: string; answer: string; text?: string; inputMethod?: "speech" | undefined } | null;
  handlers: ExerciseHandlers;
}
