import { useId } from "react";
import { messages } from "@learning/contracts";
import { ActionButton } from "../../components/ActionButton";
import { KidIcon } from "../../components/KidIcon";
import { useFeedbackCooldown } from "../../screens/useFeedbackCooldown";
import { ExerciseFrame } from "../ExerciseFrame";
import { ExerciseGuidanceProvider, useExerciseGuidance } from "../exercise-guidance";
import { longText } from "../text-fit";
import type { ExerciseProps } from "../types";

/** Dłuższa historyjka dużym tekstem nie mieściła się na tablecie poziomo. */
const LONG_STORY = 500;

/**
 * Historyjka na koniec sesji lekcji (`lesson_story`): tytuł, tekst zdań
 * w języku treści i zapowiedź pytań; „Dalej” zamyka prezentację przez
 * `complete-presentation` (nie jest oceniana, nie zużywa budżetu). Układ jak
 * karta lekcji: „Posłuchaj historyjki” w nagłówku za tytułem, ale kolumna
 * odsłuchu stoi zawsze — także pusta — żeby brak nagrania nie przesuwał tytułu.
 * Nagranie gra samo raz po zamontowaniu panelu (kontroler sesji).
 */
export function LessonStoryView({ task, busy, dock, handlers }: ExerciseProps) {
  const titleId = useId();
  const listen = useExerciseGuidance();
  const next = useFeedbackCooldown<HTMLButtonElement>(handlers.onComplete, [task.taskId], true);

  if (task.prompt.kind !== "lesson_story") return null;
  const { story, contentLocale } = task.prompt;
  return (
    <ExerciseGuidanceProvider value={null}>
    <ExerciseFrame
      dock={dock}
      task={task}
      content={(
        <article className="kid-lesson-story" {...longText(story.sentences.join(" "), LONG_STORY)} data-testid="kid-lesson-story" aria-labelledby={titleId}>
          <div className="kid-lesson-story__header" data-testid="kid-lesson-story-header">
            <h2 className="kid-lesson-story__title" id={titleId} data-testid="kid-lesson-story-title">{messages.kid.lessonStoryTitle}</h2>
            <div className="kid-lesson-story__listen" data-testid="kid-lesson-story-listen">{listen}</div>
          </div>
          <p className="kid-lesson-story__text" data-testid="kid-lesson-story-text" lang={contentLocale}>
            {story.sentences.join(" ")}
          </p>
          <p className="kid-lesson-story__lead" data-testid="kid-lesson-story-lead">{messages.kid.lessonStoryQuestionsNext}</p>
        </article>
      )}
      actions={(
        <ActionButton
          ref={next.buttonRef}
          type="button"
          className="kid-primary"
          data-testid="kid-lesson-next"
          disabled={busy}
          onKeyDown={next.onKeyDown}
          onClick={handlers.onComplete}
        >
          {messages.kid.lessonNext}
          <KidIcon name="arrow-right" />
        </ActionButton>
      )}
    />
    </ExerciseGuidanceProvider>
  );
}
