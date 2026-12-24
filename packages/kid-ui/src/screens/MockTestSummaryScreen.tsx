import { useState, type ReactNode } from "react";
import { messages, type MockTestSummaryDto, type SessionActivityResultDto, type SessionDto } from "@learning/contracts";
import { ActionButton } from "../components/ActionButton";
import { KidIcon } from "../components/KidIcon";
import { ScoreStars } from "../components/ScoreStars";
import { Chip } from "../components/Chip";
import { ListenButton } from "../components/ListenButton";
import { RowList, RowListItem } from "../components/RowList";
import { EmptyScene } from "../illustrations/EmptyScene";
import { KidScreen } from "../layout/KidScreen";
import { SessionActivityResultView } from "./SessionActivityResultView";
import { format, pluralForm } from "../format";
import { MockTestStatusChip, MockTestStatusTile } from "./MockTestStatusChip";
import { computeMockTestScore, mockTestResultBadgeClass, mockTestResultBadgeLabel, mockTestScoreTone, mockTestSolutionDetail, mockTestWordStatus, unfinishedScoreText, type MockTestScore, type MockTestWordStatus } from "./mock-test-score";
import { useAutoFocus } from "./useAutoFocus";
import { useSystemBack } from "../system-back";
import { messageForError } from "../session/session-controller";

export function MockTestReadyScreen({ session, onStart, onCancel }: { session: SessionDto; onStart: () => Promise<void>; onCancel: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const cancel = () => {
    if (leaving) return;
    setLeaving(true);
    void onCancel().catch((failure: unknown) => setError(messageForError(failure))).finally(() => setLeaving(false));
  };
  useSystemBack(leaving ? "hold" : cancel);
  const startRef = useAutoFocus<HTMLButtonElement>(true);
  // Liczba zadań jako duża cyfra w kafelku; podpis nad nią i odmieniona jednostka pod nią.
  const taskUnit = pluralForm(session.taskBudget, [messages.kid.mockTestTaskOne, messages.kid.mockTestTaskFew, messages.kid.mockTestTaskMany]);
  const minutes = session.timeRemainingSeconds ? Math.max(1, Math.round(session.timeRemainingSeconds / 60)) : null;

  return <KidScreen role="main" className="kid-screen kid-screen--mock-ready">
    <KidScreen.Header variant="band"><h1>{messages.kid.mockTest}</h1></KidScreen.Header>
    <KidScreen.Content>
      <div className="kid-stat kid-mock-budget" data-testid="kid-mock-budget">
        <span className="kid-stat__label">{messages.kid.mockTestBudgetLead}</span>{" "}
        <span className="kid-stat__value">{session.taskBudget}</span>{" "}
        <span className="kid-stat__label">{taskUnit}</span>
      </div>
      <p className="kid-mock-info" data-testid="kid-mock-info">{minutes !== null && `${format(minutes === 1 ? messages.kid.mockTestTimeOne : messages.kid.mockTestTimeMany, { n: minutes })} `}{messages.kid.mockTestInfo}</p>
      {error !== null && <p role="alert" className="kid-alert">{error}</p>}
    </KidScreen.Content>
    <KidScreen.Actions className="kid-mock-actions" secondary={<ActionButton priority="secondary" fullWidth={false} className="kid-end kid-flow-secondary" onClick={cancel}>{messages.kid.back}</ActionButton>}>
      <ActionButton ref={startRef} data-testid="kid-mock-confirm" disabled={leaving} onClick={() => void onStart().catch((failure: unknown) => setError(messageForError(failure)))}>{messages.kid.mockTestStart}</ActionButton>
    </KidScreen.Actions>
  </KidScreen>;
}

/** Wyjścia obok „Poćwicz ten zestaw”; zmiana profilu jest najsłabsza i tylko przy wielu profilach. */
export function MockTestExits({ onChooseDeck, onSwitchProfile }: { onChooseDeck: () => void; onSwitchProfile?: () => void }) {
  return <>
    <ActionButton priority="secondary" fullWidth={false} className="kid-flow-secondary" data-testid="kid-mock-choose-deck" onClick={onChooseDeck}><KidIcon name="book" />{messages.kid.chooseDeck}</ActionButton>
    {onSwitchProfile && <ActionButton variant="text" fullWidth={false} data-testid="kid-switch-profile" onClick={onSwitchProfile}>{messages.kid.switchProfile}</ActionButton>}
  </>;
}

/** Tytuł, powód przerwania i wynik słowami; gwiazdki tylko po całej kartkówce. */
export function MockTestHeader({ testId, summary, timedOut, activity, score, statuses, finishedText }: {
  testId: string; summary: { complete: boolean; taskBudget: number }; timedOut: boolean; activity: SessionActivityResultDto | null;
  score: MockTestScore; statuses: readonly MockTestWordStatus[]; finishedText: { one: string; many: string };
}) {
  const titleRef = useAutoFocus<HTMLHeadingElement>(true);
  return <KidScreen.Header variant="band" className="kid-mock-band">
    <h1 ref={titleRef} tabIndex={-1}>{summary.complete || timedOut ? messages.kid.mockTestFinished : messages.kid.mockTestInterrupted}</h1>
    {!summary.complete && <p className="kid-mock-band__note">{timedOut ? messages.kid.mockTestTimedOut : messages.kid.mockTestPartial}</p>}
    <SessionActivityResultView activity={activity} />
    {score.total > 0 && <div className="kid-mock-score" data-testid={testId} data-tone={summary.complete ? mockTestScoreTone(score) : "low"}>
      <p className="kid-mock-score__value">{!summary.complete ? unfinishedScoreText(statuses, summary.taskBudget) : format(score.total === 1 ? finishedText.one : finishedText.many, { correct: score.correct, total: score.total })}</p>
      {summary.complete && score.stars > 0 && <ScoreStars stars={score.stars} label={format(messages.kid.mockTestStarsLabel, { n: score.stars })} />}
    </div>}
  </KidScreen.Header>;
}

/** Wczytywanie szczegółów omówienia i ponowienie po błędzie. */
export function MockTestDetailsState({ testId, loading, error, onRetry }: { testId: string; loading: boolean; error: boolean; onRetry: () => void }) {
  return <>
    {loading && <p role="status" data-testid={`${testId}-loading`}>{messages.kid.loading}</p>}
    {error && <div role="alert" className="kid-details-error" data-testid={`${testId}-error`}><p>{messages.kid.mockTestDetailsError}</p><ActionButton priority="secondary" size="sm" fullWidth={false} style={{ minHeight: 48 }} onClick={onRetry}>{messages.kid.offlineRetry}</ActionButton></div>}
  </>;
}

export function MockTestSummaryScreen({ summary, timedOut = false, activity, detailsLoading, detailsError, onRetryDetails, onPlay, onPractice, onChooseDeck, onSwitchProfile }: {
  summary: MockTestSummaryDto; timedOut?: boolean; activity: SessionActivityResultDto | null; detailsLoading: boolean; detailsError: boolean; onRetryDetails: () => Promise<void>; onPlay: (taskId: string, onStarted: () => void) => Promise<void>; onPractice: () => Promise<void>; onChooseDeck: () => Promise<void>; onSwitchProfile?: () => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  // Stary komunikat znika dopiero po udanej akcji (odsłuch: gdy zacznie grać): wcześniej przesunąłby przyciski pod palcem.
  const run = (promise: Promise<void>) => void promise.then(() => setError(null), (failure: unknown) => setError(messageForError(failure)));
  return <KidScreen role="main" className="kid-screen kid-screen--mock-summary" data-testid="kid-mock-summary">
    <MockTestHeader testId="kid-mock-score" summary={summary} timedOut={timedOut} activity={activity} score={computeMockTestScore(summary.solutions)}
      statuses={summary.solutions.map(({ results }) => mockTestWordStatus(results))} finishedText={{ one: messages.kid.mockTestScoreWordOne, many: messages.kid.mockTestScoreWordMany }} />
    <KidScreen.Content>
      <h2 id="kid-mock-review-title">{messages.kid.mockTestReview}</h2>
      <MockTestDetailsState testId="kid-mock-details" loading={detailsLoading} error={detailsError} onRetry={() => run(onRetryDetails())} />
      <RowList aria-labelledby="kid-mock-review-title" className="kid-mock-list">{summary.solutions.map(solution => {
        const status = mockTestWordStatus(solution.results);
        const detail = mockTestSolutionDetail(solution.results);
        const skipped = detail.type === "label" && detail.label === "skipped";
        return <RowListItem
          key={solution.taskId}
          className={`kid-mock-row kid-mock-row--${status}`}
          data-testid="kid-mock-solution"
          data-status={status}
          leading={<MockTestStatusTile status={status} />}
          title={<span className="kid-mock-row__words">{solution.source} → <strong lang="en-GB">{solution.target}</strong></span>}
          below={<>
            {(solution.childAnswer !== undefined || solution.dontRemember) && <p className="kid-mock-row__detail kid-mock-row__detail--answers">
              <span className="kid-mock-answer kid-mock-answer--child">{solution.dontRemember ? messages.kid.mockTestDontRemember : `${messages.kid.mockTestYourAnswer}: ${solution.childAnswer}`}</span>
            </p>}
            <span className="kid-mock-row__badges">
              <MockTestStatusChip status={status} skipped={skipped} data-testid="kid-mock-status" />
              {detail.type === "perSkill" && solution.results.map(result => <Chip className={mockTestResultBadgeClass(result)} key={result.skill}>{mockTestResultBadgeLabel(result)}</Chip>)}
            </span>
          </>}
          trailing={solution.audioAssetId ? <ListenButton className="kid-mock-row__audio" aria-label={messages.kid.listen} onClick={() => run(onPlay(solution.taskId, () => setError(null)))} /> : undefined}
        />;
      })}</RowList>
    </KidScreen.Content>
    <KidScreen.Actions className="kid-mock-actions kid-sticky-actions" notice={error !== null && <p role="alert" className="kid-alert">{error}</p>} secondary={<MockTestExits onChooseDeck={() => run(onChooseDeck())} onSwitchProfile={onSwitchProfile && (() => run(onSwitchProfile()))} />}>
      <ActionButton data-testid="kid-mock-practice" onClick={() => run(onPractice())}>{messages.kid.mockTestPractice}</ActionButton>
    </KidScreen.Actions>
  </KidScreen>;
}

export function SessionConflictScreen({ title, mockTest, cover, onResume, onClose, onBack }: { title: string; mockTest: boolean; cover?: ReactNode; onResume: () => Promise<void>; onClose: () => Promise<void>; onBack: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    void action().catch((failure: unknown) => setError(messageForError(failure))).finally(() => setBusy(false));
  };
  useSystemBack(busy ? "hold" : () => run(onBack));
  // „Wróć do niego” samo nic nie znaczy: czytnik ekranu zaczyna od zdania z nazwą zestawu.
  const infoRef = useAutoFocus<HTMLParagraphElement>(true);
  return <KidScreen role="main" className="kid-screen kid-screen--conflict">
    <KidScreen.Content>
      {cover ? <div className="kid-conflict-cover">{cover}</div> : <EmptyScene className="kid-conflict-scene" />}
      <p ref={infoRef} tabIndex={-1} className="kid-conflict-info" data-testid="kid-conflict-info">
        {format(messages.kid.sessionConflict, { title })} {mockTest ? messages.kid.sessionConflictMockTest : messages.kid.endConfirmSaved}
      </p>
      {error !== null && <p role="alert" className="kid-alert">{error}</p>}
    </KidScreen.Content>
    <KidScreen.Actions className="kid-mock-actions" secondary={<ActionButton priority="secondary" fullWidth={false} className="kid-flow-secondary" data-testid="kid-conflict-close" disabled={busy} onClick={() => run(onClose)}><KidIcon name="close" />{messages.kid.sessionClose}</ActionButton>}>
      <ActionButton data-testid="kid-conflict-resume" disabled={busy} onClick={() => run(onResume)}>{messages.kid.sessionResume}<KidIcon name="arrow-right" /></ActionButton>
    </KidScreen.Actions>
  </KidScreen>;
}
