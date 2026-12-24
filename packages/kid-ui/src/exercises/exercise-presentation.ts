import { messages, type TaskDto } from "@learning/contracts";

export interface ExercisePresentation {
  instruction: string;
}

/** Zadania z polem do pisania. Rozmiary ekranu zależą od typu, nie od obecności pola, bo ekran rozwiązania go nie ma. */
export const WRITTEN_PROMPTS: ReadonlySet<TaskDto["prompt"]["kind"]> = new Set<TaskDto["prompt"]["kind"]>([
  "recall", "spelling", "letter_completion", "lesson_gap", "lesson_error_fix", "lesson_transform", "lesson_open_answer", "lesson_calculation", "lesson_shorten",
]);

export function getExercisePresentation(task: TaskDto): ExercisePresentation {
  switch (task.prompt.kind) {
    case "exposure":
      return { instruction: messages.kid.instructionExposure };
    case "picture_exposure":
      return { instruction: messages.kid.instructionExposure };
    case "listening":
      return { instruction: messages.kid.instructionListening };
    case "picture_listening":
      return { instruction: messages.kid.instructionListening };
    case "picture_recall":
      return { instruction: messages.kid.instructionRecall };
    case "picture_recognition":
      return { instruction: messages.kid.instructionPictureRecognition };
    case "reading":
      return { instruction: messages.kid.instructionReading };
    case "reverse_recognition":
      return { instruction: messages.kid.instructionReverseRecognition };
    case "recall":
      return { instruction: messages.kid.instructionRecall };
    case "spelling":
      return { instruction: messages.kid.instructionSpelling };
    case "letter_completion":
      return { instruction: messages.kid.instructionLetterCompletion };
    case "speech":
      return { instruction: messages.kid.instructionSpeech };
    case "picture_speech":
      return { instruction: messages.kid.instructionSpeech };
    // Lekcje (design „Typy ćwiczeń i etapy” — polecenie z payloadu/katalogu).
    // Polecenie zdania bierze się z `instructionPl` promptu; tu dajemy sensowny
    // domyślny tekst per typ.
    case "lesson_card":
      return { instruction: messages.kid.lessonCardInstruction };
    case "lesson_story":
      return {
        instruction: task.prompt.questionAudioAssetId ? messages.kid.lessonStoryInstructionListen : messages.kid.lessonStoryInstruction,
      };
    case "lesson_story_question":
      return { instruction: task.prompt.question };
    case "lesson_notice":
    case "lesson_choice":
      return { instruction: task.prompt.instructionPl };
    case "lesson_listen_choice":
      return { instruction: messages.kid.lessonListenChoiceInstruction };
    case "lesson_order":
      return { instruction: task.prompt.instructionPl };
    case "lesson_match":
    case "lesson_group":
      return { instruction: task.prompt.instructionPl };
    case "lesson_cloze":
      return { instruction: task.prompt.instructionPl };
    case "lesson_short_answer":
      return { instruction: task.prompt.question };
    case "lesson_gap":
      return { instruction: task.prompt.instructionPl };
    case "lesson_error_fix":
      return { instruction: task.prompt.instructionPl };
    case "lesson_transform":
      return { instruction: task.prompt.instructionPl };
    case "lesson_open_answer":
      return { instruction: task.prompt.instructionPl };
    case "lesson_calculation":
      return { instruction: task.prompt.instructionPl };
    case "lesson_keywords":
      return { instruction: task.prompt.instructionPl };
    case "lesson_shorten":
      return { instruction: task.prompt.instructionPl };
  }
}
