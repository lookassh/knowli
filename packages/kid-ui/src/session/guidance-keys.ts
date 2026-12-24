import type { TaskDto, UiAudioAnyKey, UiAudioKey } from "@learning/contracts";
import { describeSpeechFeedback } from "../screens/speech-feedback-view";
import type { LearningScreen } from "./session-controller";

/** Nagranie polecenia zadania obrazkowego; pozostałe zadania dziecko czyta samo. */
export function taskGuidanceKey(task: Pick<TaskDto, "prompt"> | null): UiAudioAnyKey | null {
  switch (task?.prompt.kind) {
    case "picture_exposure": return "exposure";
    case "picture_listening": return "listening";
    case "picture_speech": return "speech";
    case "picture_recall": return "recall_question";
    case "picture_recognition": return "recognition";
    default: return null;
  }
}

type ShownFeedback = NonNullable<LearningScreen["feedback"]>;

/**
 * Nagranie komunikatu do pokazanego wyniku: to, które gra samo dziecku nieczytającemu.
 * Zamiast „prawie” słyszy ono, co dalej: jeszcze jedna próba albo posłuchanie słowa.
 */
export function feedbackGuidanceKey(feedback: ShownFeedback, exerciseType: string, canRead: boolean): UiAudioKey {
  if (feedback.modality === "dont_remember") return "dont_remember";
  const kind = feedback.dto?.kind;
  if (kind === undefined || kind === "not_assessed") return "unevaluated";
  // Dobre słowo z wymową do poćwiczenia ekran pokazuje jako ćwiczenie, więc głos go nie chwali.
  const practice = feedback.modality === "audio" && describeSpeechFeedback(feedback.dto, exerciseType).tone === "practice";
  if (!practice && (kind === "great" || kind === "capitalization_hint" || kind === "content_matched" || kind === "lesson_precision_hint")) return "correct";
  if (canRead && kind === "almost") return "partial";
  return feedback.retry ? "retry" : "incorrect";
}

/**
 * Głośnik w panelu wyniku; `null` = bez głośnika. Dziecku nieczytającemu powtarza głos, a czytającemu
 * mówi to, co stoi na ekranie: gdy żadne nagranie nie znaczy tego samego, głośnika nie ma.
 */
export function resultSpeakerKey(feedback: ShownFeedback, task: Pick<TaskDto, "exerciseType" | "prompt">, canRead: boolean, afterSolution = false): UiAudioKey | null {
  // Wynik wymowy ma już głośnik „Posłuchaj, jak to brzmi”: drugi obok mylił dzieci.
  if (feedback.modality === "audio" && feedback.dto?.referenceAudioAvailable) return null;
  const key = feedbackGuidanceKey(feedback, task.exerciseType, canRead);
  if (!canRead) return key;
  // Ekran mówi, jak zapisać wynik rachunku, a takiego nagrania nie ma.
  if (feedback.answerFormatHint !== undefined) return null;
  if (key === "dont_remember" || (key === "correct" && afterSolution)) return null;
  // „Posłuchaj jeszcze raz.” ma sens tylko wtedy, gdy zaraz gra słowo albo zdanie (`#playResultWord`).
  const wordFollows = feedback.dto?.correctAudioAssetId !== undefined || feedback.dto?.referenceAudioAvailable === true
    || task.prompt.kind === "listening" || task.prompt.kind === "picture_listening" || task.prompt.kind === "lesson_listen_choice";
  return key === "incorrect" && !wordFollows ? null : key;
}
