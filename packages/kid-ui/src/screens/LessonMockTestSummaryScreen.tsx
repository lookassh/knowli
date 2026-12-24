import { useState, type ReactNode } from "react";
import { messages, type LessonMockTestSummaryDto, type SessionActivityResultDto } from "@learning/contracts";
import { ActionButton } from "../components/ActionButton";
import { RowList, RowListItem } from "../components/RowList";
import { KidScreen } from "../layout/KidScreen";
import { MockTestDetailsState, MockTestExits, MockTestHeader } from "./MockTestSummaryScreen";
import { MockTestStatusChip, MockTestStatusTile } from "./MockTestStatusChip";
import { computeLessonMockScore, lessonMockOutcomeStatus } from "./lesson-mock-score";
import { messageForError } from "../session/session-controller";

/** Pary i grupy serwer rozdziela znakiem nowego wiersza; jeden wiersz zostaje przy etykiecie. */
function answerRows(answer: string): ReactNode {
  const rows = answer.split("\n");
  return rows.length === 1 ? answer : rows.map((row, index) => <span key={index} style={{ display: "block" }}>{row}</span>);
}

/**
 * Omówienie próbnej kartkówki lekcji dla dziecka po zamknięciu (requirements
 * 9.4, SPEC §19.1). Lista rozwiązanych slotów z odpowiedzią dziecka i poprawną
 * odpowiedzią oraz prostym wynikiem per zadanie, słowami i bez procentu jak
 * w słówkach. Bez kategorii błędów i werdyktu modelu — te widzi rodzic.
 * Przedmiot szkolny dokłada gotową wskazówkę precyzji przy odpowiedzi otwartej
 * i listę „Warto powtórzyć” (design §8.2–8.3).
 */
export function LessonMockTestSummaryScreen({ summary, timedOut = false, activity, detailsLoading, detailsError, onRetryDetails, onPractice, onChooseDeck, onSwitchProfile }: {
  summary: LessonMockTestSummaryDto;
  timedOut?: boolean;
  activity: SessionActivityResultDto | null;
  detailsLoading: boolean;
  detailsError: boolean;
  onRetryDetails: () => Promise<void>;
  onPractice: () => Promise<void>;
  onChooseDeck: () => Promise<void>;
  onSwitchProfile?: () => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  // Stary komunikat znika dopiero po udanej akcji: wcześniej przesunąłby przyciski pod palcem.
  const run = (promise: Promise<void>) => void promise.then(() => setError(null), (failure: unknown) => setError(messageForError(failure)));
  return <KidScreen role="main" className="kid-screen kid-screen--mock-summary" data-testid="kid-lesson-mock-summary">
    <MockTestHeader testId="kid-lesson-mock-score" summary={summary} timedOut={timedOut} activity={activity} score={computeLessonMockScore(summary.solutions)}
      statuses={summary.solutions.map(({ outcome }) => lessonMockOutcomeStatus(outcome))} finishedText={{ one: messages.kid.mockTestScoreQuestionOne, many: messages.kid.mockTestScoreQuestionMany }} />
    <KidScreen.Content>
      <h2 id="kid-lesson-mock-solutions-title">{messages.kid.mockTestReview}</h2>
      <MockTestDetailsState testId="kid-lesson-mock-details" loading={detailsLoading} error={detailsError} onRetry={() => run(onRetryDetails())} />
      <RowList aria-labelledby="kid-lesson-mock-solutions-title" className="kid-mock-list">{summary.solutions.map(solution => {
        const status = lessonMockOutcomeStatus(solution.outcome);
        return <RowListItem
          key={solution.taskId}
          className={`kid-mock-row kid-mock-row--${status}`}
          data-testid="kid-lesson-mock-solution"
          data-status={status}
          leading={<MockTestStatusTile status={status} />}
          title={<span className="kid-mock-row__words">{solution.prompt}</span>}
          below={<>
            <p className="kid-mock-row__detail kid-mock-row__detail--answers">
              <span className="kid-mock-answer kid-mock-answer--child">{messages.kid.mockTestYourAnswer}: {solution.childAnswer.trim() === "" ? messages.kid.mockTestNoAnswer : answerRows(solution.childAnswer)}</span>
              {solution.childAnswer.trim() !== solution.correctAnswer.trim() && <span className="kid-mock-answer kid-mock-answer--correct">{messages.kid.mockTestCorrectAnswer}: {answerRows(solution.correctAnswer)}</span>}
            </p>
            {solution.hintPl && <p className="kid-mock-row__hint" data-testid="kid-lesson-mock-hint">{solution.hintPl}</p>}
            <span className="kid-mock-row__badges">
              <MockTestStatusChip status={status} skipped={solution.outcome === "skipped"} data-testid="kid-lesson-mock-status" />
            </span>
          </>}
        />;
      })}</RowList>
      {summary.reviewObjectives && summary.reviewObjectives.length > 0 && <section className="kid-mock-review" data-testid="kid-lesson-mock-review" aria-labelledby="kid-lesson-mock-review-title">
        <h2 id="kid-lesson-mock-review-title">{messages.kid.mockTestReviewObjectives}</h2>
        <ul className="kid-mock-review__list">{summary.reviewObjectives.map((objective) => <li key={objective.objectiveId}>{objective.titlePl}</li>)}</ul>
      </section>}
    </KidScreen.Content>
    <KidScreen.Actions className="kid-mock-actions kid-sticky-actions" notice={error !== null && <p role="alert" className="kid-alert">{error}</p>} secondary={<MockTestExits onChooseDeck={() => run(onChooseDeck())} onSwitchProfile={onSwitchProfile && (() => run(onSwitchProfile()))} />}>
      <ActionButton data-testid="kid-lesson-mock-practice" onClick={() => run(onPractice())}>{messages.kid.mockTestPractice}</ActionButton>
    </KidScreen.Actions>
  </KidScreen>;
}
