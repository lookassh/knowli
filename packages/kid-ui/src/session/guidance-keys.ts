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

/**
 * Nagranie komunikatu do pokazanego wyniku: to samo, które gra samo, i to spod przycisku w panelu.
 * Dziecko, które nie czyta, zamiast „prawie” słyszy, co dalej: jeszcze jedna próba albo posłuchanie słowa.
 */
export function feedbackGuidanceKey(feedback: NonNullable<LearningScreen["feedback"]>, exerciseType: string, canRead: boolean): UiAudioKey {
  if (feedback.modality === "skip" || feedback.modality === "dont_remember") return feedback.modality;
  const kind = feedback.dto?.kind;
  if (kind === undefined || kind === "not_assessed") return "unevaluated";
  // Dobre słowo z wymową do poćwiczenia ekran pokazuje jako ćwiczenie, więc głos go nie chwali.
  const practice = feedback.modality === "audio" && describeSpeechFeedback(feedback.dto, exerciseType).tone === "practice";
  if (!practice && (kind === "great" || kind === "capitalization_hint" || kind === "content_matched" || kind === "lesson_precision_hint")) return "correct";
  if (!canRead) return feedback.retry ? "retry" : "incorrect";
  return kind === "incorrect" ? "incorrect" : "partial";
}
