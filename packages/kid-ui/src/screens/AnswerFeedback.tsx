import { useEffect, useRef, type ReactElement } from "react";
import { messages, type AttemptDto, type FeedbackDto, type TaskDto } from "@learning/contracts";
import { format } from "../format";
import { isIncompleteWord, joinedText } from "./spelling-diff-view";
import { lessonFeedbackView } from "./lesson-feedback-view";
import { missedTerms, mostlyRight, movedBlocks, solutionLocale, solutionRows, type SolutionPart, type SolutionRow } from "./lesson-solution";
import { KidIcon } from "../components/KidIcon";
import { useFeedbackCooldown } from "./useFeedbackCooldown";
import { useMoreBelow } from "./useMoreBelow";
import { ActionButton } from "../components/ActionButton";
import { LessonAnswerComparison, SpellingPill } from "../components/AnswerSegments";
import { m } from "motion/react";
import { kidFeedbackTitleAnimate, kidFeedbackTitleInitial, kidFeedbackTitleTransition } from "../motion/kid-motion";

export interface AnswerFeedbackProps {
  dto: FeedbackDto | null;
  retry: boolean;
  busy: boolean;
  onNext: () => void;
  /** Odpowiedź otwarta albo rachunek z jedną poprawką: „Popraw odpowiedź” i „Pokaż odpowiedź”. */
  correction?: boolean;
  /** Neutralne przejście przy komunikacie technicznym lekcji (`not_assessed`); przy poprawce pokazuje rozwiązanie. */
  onSkip?: () => void;
}

/** Od tylu znaków poprawna odpowiedź to już tekst do czytania, nie hasło: mniejszy krój. */
const LONG_ANSWER = 60;

function feedbackText(feedback: FeedbackDto | null, closed: boolean): string {
  const dto = feedback ?? { kind: "not_assessed" as const };
  switch (dto.kind) {
    case "great": return messages.kid.feedbackGreat;
    case "almost": return messages.kid.feedbackAlmost;
    case "capitalization_hint": return format(messages.kid.feedbackCapitalization, { word: dto.correctText ?? "" });
    case "incorrect": return format(messages.kid.feedbackIncorrect, { word: dto.correctText ?? "" });
    case "spelling_hint":
      if (dto.spellingDiff && isIncompleteWord(dto.spellingDiff.given, dto.spellingDiff.expected)) {
        return messages.kid.feedbackSpellingMissingLetters;
      }
      if (dto.spellingDiff?.capitalizationHint) {
        return format(messages.kid.feedbackSpellingCapitalization, { word: dto.correctText ?? "" });
      }
      return messages.kid.feedbackSpelling;
    case "content_matched": return messages.kid.feedbackContentMatched;
    case "not_assessed": return messages.kid.feedbackNotAssessed;
    // Lekcje: tytuł bez odwołania do odsłuchu (lekcje są tekstowe).
    case "lesson_almost": return messages.kid.lessonAlmostTitle;
    case "lesson_hint": return closed && dto.correctText !== undefined ? messages.kid.lessonSolutionTitle : messages.kid.lessonHintTitle;
    // Trener precyzji: odpowiedź poprawna — pochwała, a zachęta do skrócenia
    // jest osobnym wierszem (`hintPl`), nie korektą.
    case "lesson_precision_hint": return messages.kid.feedbackGreat;
  }
}

/** Wynik serwera dla wyboru/pisma; tekst i ton nie są wyliczane z odpowiedzi klienta. */
export function feedbackTone(feedback: FeedbackDto | null): string {
  const dto = feedback ?? { kind: "not_assessed" as const };
  switch (dto.kind) {
    case "great":
    case "capitalization_hint": return "kid-feedback--correct";
    case "almost":
    case "incorrect":
    case "spelling_hint": return "kid-feedback--retry";
    case "content_matched":
    case "not_assessed": return "";
    case "lesson_almost": return "kid-feedback--retry";
    case "lesson_hint": return "kid-feedback--retry";
    case "lesson_precision_hint": return "kid-feedback--correct";
  }
}

/** Rozwiązanie w wierszach: element dziecka i to, co do niego pasuje, albo sam poprawny tekst. */
function SolutionRows({ rows }: { rows: readonly SolutionRow[] }): ReactElement {
  const part = ({ text, lang, fix }: SolutionPart, index: number) =>
    <span key={index} lang={lang} {...(fix ? { className: "kid-solution__fix", "data-testid": "kid-solution-fix" } : {})}>{text}</span>;
  return (
    <ul className="kid-solution" id="kid-feedback-solution" data-testid="kid-solution">
      {rows.map((row) => (
        <li key={row.id} className="kid-solution__row" data-testid="kid-solution-row">
          {row.from && <>{part(row.from, 0)}<span className="kid-visually-hidden">: </span><KidIcon name="arrow-right" /></>}
          <span>{row.to.map((text, index) => part(text, index))}</span>
        </li>
      ))}
    </ul>
  );
}

export function AnswerFeedbackContent({ dto, busy, closed = false, prompt, itemResults, givenIds, answerFormatHint, practiceLater = false, afterSolution = false, asked = false }: Pick<AnswerFeedbackProps, "dto" | "busy"> & {
  /** Zadanie bez kolejnej próby: rozwiązanie nie nazywa się wtedy wskazówką. */
  closed?: boolean;
  prompt?: TaskDto["prompt"];
  itemResults?: AttemptDto["itemResults"];
  /** Odpowiedź dziecka: klocki w jego kolejności (`lesson_order`) albo wybrane pojęcia (`lesson_keywords`). */
  givenIds?: readonly string[] | undefined;
  /** Nieczytelny wynik rachunku: zamiast „Nie udało się ocenić” tytuł mówi, jak go zapisać. */
  answerFormatHint?: AttemptDto["answerFormatHint"];
  /** Słówka po ostatniej nieudanej próbie: „Jeszcze to poćwiczymy.” */
  practiceLater?: boolean;
  /** Wcześniejsza próba pokazała już rozwiązanie: spokojne „Dobrze!” zamiast „Świetnie!”. */
  afterSolution?: boolean;
  /** Rozwiązanie na życzenie („Nie pamiętam”, „Pokaż odpowiedź”): to nie pomyłka. */
  asked?: boolean;
}): ReactElement {
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Moving focus off a written field dismisses the mobile keyboard without scrolling the page.
    titleRef.current?.focus({ preventScroll: true });
  }, [dto]);

  const contentRef = useMoreBelow([dto]);

  const feedback = dto ?? { kind: "not_assessed" as const };
  const lesson = lessonFeedbackView(dto);
  const hint = lesson !== null && lesson.hint !== null && (
    <p className="kid-lesson-feedback__hint" data-testid="kid-lesson-feedback-hint">{lesson.hint}</p>
  );
  // Rozwiązanie stoi przed podpowiedzią: w niskim panelu długa podpowiedź spychała je pod krawędź.
  const solutionFirst = lesson !== null && lesson.correctText !== null;
  const title = answerFormatHint ?? (afterSolution && feedback.kind === "great" ? messages.kid.feedbackGood : feedbackText(dto, closed));
  const moved = prompt ? movedBlocks(prompt, givenIds, feedback.correctText)?.solution ?? null : null;
  const missed = prompt ? missedTerms(prompt, itemResults, givenIds) : null;
  const rows = !prompt ? null
    : moved && feedback.kind === "incorrect" ? [{ id: "order", to: moved.map(({ text, state }) => ({ text, lang: solutionLocale(prompt), fix: state === "pill" })) }]
      : missed ?? solutionRows(prompt, itemResults);
  const almost = prompt !== undefined && rows !== null && feedback.kind === "incorrect" && mostlyRight(prompt, itemResults);
  const answerLabel = missed ? messages.kid.lessonKeywordsMissed : closed ? messages.kid.feedbackCorrectAnswer : messages.kid.feedbackCorrectAnswerRetry;
  const solutionLang = prompt && solutionLocale(prompt);
  // Zamknięty błąd pisowni nie prosi o poprawkę, której nie da się już wpisać.
  const laterAsTitle = practiceLater && feedback.kind === "spelling_hint";
  return (
    <section
      className={["kid-answer-feedback", feedbackTone(dto)].filter(Boolean).join(" ")}
      data-testid="kid-feedback"
      role="status"
      aria-live="polite"
      aria-labelledby="kid-feedback-title"
      aria-busy={busy}
    >
      <div ref={contentRef} className="kid-feedback-content">
        <m.h2 className="kid-feedback-text" id="kid-feedback-title" aria-describedby={rows !== null ? "kid-feedback-solution" : undefined} ref={titleRef} tabIndex={-1} initial={kidFeedbackTitleInitial} animate={kidFeedbackTitleAnimate} transition={kidFeedbackTitleTransition}>
          {feedback.kind === "incorrect" && feedback.correctText ? (
            <>
              {almost ? messages.kid.lessonAlmostTitle : <span className="kid-feedback-answer-label">{closed && !asked && <span className="kid-visually-hidden">{messages.kid.feedbackNotRight} </span>}{answerLabel}</span>}
              {" "}
              {rows === null && <strong className="kid-feedback-answer" data-long={feedback.correctText.length > LONG_ANSWER || undefined} data-testid="kid-feedback-correct-answer" lang={solutionLang}>{feedback.correctText}</strong>}
            </>
          ) : laterAsTitle ? messages.kid.feedbackPracticeLater : title}
        </m.h2>
        {almost && <p className="kid-feedback-answer-label">{messages.kid.feedbackCorrectAnswer}</p>}
        {rows !== null && <SolutionRows rows={rows} />}
        {practiceLater && !laterAsTitle && <p className="kid-feedback-later">{messages.kid.feedbackPracticeLater}</p>}
        {feedback.heardText && (
          <p className="kid-heard-text" data-testid="kid-heard-text">
            {format(messages.kid.feedbackHeard, { word: feedback.heardText })}
          </p>
        )}
        {feedback.fragments && feedback.fragments.length > 0 && (
          <p className="kid-fragments" data-testid="kid-fragments">
            {feedback.fragments.map((fragment, index) => (
              <span
                key={index}
                className={`kid-fragment kid-fragment--${fragment.verdict}`}
                data-testid="kid-fragment"
              >
                {fragment.text}
              </span>
            ))}
          </p>
        )}
        {feedback.spellingDiff && (() => {
          const incomplete = isIncompleteWord(feedback.spellingDiff.given, feedback.spellingDiff.expected);
          return (
            <div className="kid-spelling-diff" data-testid="kid-spelling-diff">
              <p className="kid-visually-hidden">
                {incomplete
                  ? format(messages.kid.spellingMissingAria, {
                      expected: joinedText(feedback.spellingDiff.expected),
                    })
                  : format(messages.kid.spellingDiffAria, {
                      given: joinedText(feedback.spellingDiff.given),
                      expected: joinedText(feedback.spellingDiff.expected),
                    })}
              </p>
              {!incomplete && (
                <div className="kid-spelling-row" data-testid="kid-spelling-given">
                  <span className="kid-spelling-row-label">{messages.kid.spellingYourAnswer}</span>
                  <span lang={solutionLang} style={{ display: "contents" }}>
                    {feedback.spellingDiff.given.map((segment, index) => (
                      <SpellingPill key={index} segment={segment} index={index} variant="given" animation="shake" />
                    ))}
                  </span>
                </div>
              )}
              <div className="kid-spelling-row" data-testid="kid-spelling-expected">
                {!incomplete && <span className="kid-spelling-row-label">{messages.kid.spellingCorrect}</span>}
                <span lang={solutionLang} style={{ display: "contents" }}>
                  {feedback.spellingDiff.expected.map((segment, index) => (
                    <SpellingPill key={index} segment={segment} index={index} variant="expected" animation="pop" />
                  ))}
                </span>
              </div>
            </div>
          );
        })()}
        {/* Feedback lekcji: odpowiedź dziecka i poprawna odpowiedź z zaznaczonymi
            literami, a pod nimi podpowiedź; bez rozwiązania podpowiedź stoi pierwsza. Kolor nie jest jedynym
            nośnikiem — każdy wiersz ma etykietę tekstową. */}
        {lesson !== null && (lesson.answerSegments !== null || lesson.correctText !== null || lesson.hint !== null) && (
          <div className="kid-lesson-feedback" data-testid="kid-lesson-feedback">
            {!solutionFirst && hint}
            <LessonAnswerComparison
              answerSegments={lesson.answerSegments}
              correctText={lesson.correctText}
              correctSegments={moved ?? lesson.correctSegments}
              lang={solutionLang}
              titled={title === messages.kid.lessonSolutionTitle}
            />
            {solutionFirst && hint}
          </div>
        )}
      </div>
    </section>
  );
}

export function AnswerFeedbackActions({ dto, retry, correction = false, busy, onNext }: Partial<Pick<AnswerFeedbackProps, "dto" | "correction">> & Pick<AnswerFeedbackProps, "retry" | "busy" | "onNext">): ReactElement {
  const { buttonRef, onKeyDown } = useFeedbackCooldown<HTMLButtonElement>(onNext, [dto, retry]);
  return (
    <ActionButton
      ref={buttonRef}
      onKeyDown={onKeyDown}
      type="button"
      className="kid-primary"
      data-testid="kid-next"
      idleNudge
      disabled={busy}
      onClick={onNext}
    >
      {retry && <KidIcon name="retry" />}
      {correction ? messages.kid.lessonCorrectAction : retry ? messages.kid.feedbackRetry : messages.kid.feedbackNext}
      {!retry && <KidIcon name="arrow-right" />}
    </ActionButton>
  );
}

export function AnswerFeedbackSecondaryActions({ dto, retry, correction = false, busy, onSkip }: AnswerFeedbackProps): ReactElement | null {
  const lesson = lessonFeedbackView(dto);
  if ((lesson?.technical !== true && !correction) || !retry || onSkip === undefined) return null;
  return (
    <ActionButton priority="secondary" fullWidth={false} size="sm" type="button" className="kid-flow-secondary" data-testid="kid-technical-next" disabled={busy} onClick={onSkip}>
      {correction ? messages.kid.lessonShowAnswer : messages.kid.feedbackNext}
      {!correction && <KidIcon name="arrow-right" />}
    </ActionButton>
  );
}

/** Zachowuje samodzielny wariant karty dla klientów spoza ekranu sesji. */
export function AnswerFeedback(props: AnswerFeedbackProps): ReactElement {
  return (
    <div className="kid-answer-feedback-layout">
      <AnswerFeedbackContent dto={props.dto} busy={props.busy} closed={!props.retry} />
      <div className="kid-feedback-actions">
        <AnswerFeedbackActions dto={props.dto} retry={props.retry} busy={props.busy} onNext={props.onNext} />
        <AnswerFeedbackSecondaryActions {...props} />
      </div>
    </div>
  );
}
