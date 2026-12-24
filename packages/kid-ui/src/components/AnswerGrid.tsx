import type { CSSProperties, ReactNode, RefObject } from "react";
import { messages } from "@learning/contracts";
import { format } from "../format";
import type { OptionOutcome } from "../exercises/option-outcome";
import { lineFit } from "../exercises/text-fit";
import classes from "./answer-controls.module.css";
import { m, useReducedMotion } from "motion/react";
import { KidIcon } from "./KidIcon";
import { kidCorrectPulse, kidCorrectPulseTransition, kidFadeAnimate, kidFadeInitial, kidFadeTransition, kidMarkPulse, kidSpringSnappy, kidTapScale } from "../motion/kid-motion";

export interface AnswerGridOption {
  id: string;
  label: string;
  content: ReactNode;
}

/**
 * Multi-select mode (e.g. key concepts before an open answer): a tap toggles
 * a tile instead of answering, `selectedIds` marks the chosen tiles
 * (`aria-pressed` plus a check mark, never colour alone) and once
 * `maxSelected` tiles are chosen the remaining ones are disabled. The owner
 * keeps the selection and submits it with its own action.
 */
export interface AnswerGridSelection {
  selectedIds: ReadonlySet<string>;
  maxSelected: number;
}

export interface AnswerGridProps {
  options: readonly AnswerGridOption[];
  outcomes: ReadonlyMap<string, OptionOutcome>;
  disabled: boolean;
  onChoose: (optionId: string) => void;
  optionRefs?: RefObject<Array<HTMLButtonElement | null>>;
  visualOnly?: boolean;
  className?: string;
  labelClassName?: string;
  afterOption?: (option: AnswerGridOption) => ReactNode;
  itemClassName?: (option: AnswerGridOption) => string | undefined;
  listTestId?: string;
  choiceList?: boolean;
  compactChoiceGrid?: boolean;
  /** Four short text options: 2×2 on phones in portrait and on tablets instead of a single column (see `isShortChoiceSet`). */
  shortChoiceGrid?: boolean;
  optionLang?: string;
  /** Toggle tiles instead of answering on tap; see `AnswerGridSelection`. */
  selection?: AnswerGridSelection;
  /** Accessible name of the option list. */
  listLabel?: string;
  /** `false`: poprawną opcję pokazano, dziecko jej nie wybrało. */
  celebrate?: boolean;
}

export function AnswerGrid({
  options,
  outcomes,
  disabled,
  onChoose,
  optionRefs,
  visualOnly = false,
  className,
  labelClassName,
  afterOption,
  itemClassName,
  listTestId,
  choiceList = false,
  compactChoiceGrid = false,
  shortChoiceGrid = false,
  optionLang,
  selection,
  listLabel,
  celebrate = true,
}: AnswerGridProps) {
  const reduceMotion = useReducedMotion();
  // After a wrong choice the server's correct option is also lit green to
  // show the answer; that reveal must never look like praise, so only a
  // tile the child chose correctly (no wrong outcome anywhere) pulses. In
  // multi-select the pulse belongs to the result panel.
  const shownOutcomes = [...outcomes.values()];
  const choseCorrectly = celebrate && selection === undefined && !shownOutcomes.includes("wrong");
  // A picture may be the very colour or number the child learns, so it never fades.
  const dimUnmarked = !visualOnly && selection === undefined && shownOutcomes.includes("correct");
  const selectionFull = selection !== undefined && selection.selectedIds.size >= selection.maxSelected;
  return (
    <ul
      // Motion woła `ref` przycisku tylko przy montowaniu, więc po zmianie kolejności strzałki szłyby po starej: bierzemy ją z listy.
      ref={(list) => {
        if (optionRefs) optionRefs.current = list ? [...list.querySelectorAll<HTMLButtonElement>("[data-testid='kid-option']")] : [];
      }}
      className={[classes.grid, choiceList ? classes.choiceList : undefined, compactChoiceGrid ? classes.compactChoiceGrid : undefined, shortChoiceGrid ? classes.shortChoiceGrid : undefined, className].filter(Boolean).join(" ")} data-visual-only={visualOnly || undefined} data-testid={listTestId}
      data-selection={selection ? "multiple" : undefined} aria-label={listLabel}
      style={visualOnly ? { "--visual-choice-count": options.length, "--visual-choice-rows": Math.ceil(options.length / 2) } as CSSProperties : lineFit(...options.map((option) => option.label))}>
      {options.map((option) => {
        const outcome = outcomes.get(option.id);
        const pulses = outcome === "correct" && choseCorrectly;
        const accessibleName = outcome === "correct"
          ? format(messages.kid.pictureChoiceCorrect, { answer: option.label })
          : outcome === "wrong"
            ? format(messages.kid.pictureChoiceWrong, { answer: option.label })
            : option.label;
        const selected = selection?.selectedIds.has(option.id) ?? false;
        // Multi-select: a tile outside a full selection cannot be added; a
        // chosen tile always stays enabled so the child can take it back.
        const optionDisabled = disabled || (selectionFull && !selected);
        return (
          <li className={[classes.item, itemClassName?.(option)].filter(Boolean).join(" ")} key={option.id}>
            <m.button
              type="button"
              className={[classes.option, outcome ? `kid-option--${outcome}` : undefined].filter(Boolean).join(" ")}
              data-testid="kid-option"
              data-option-id={option.id}
              data-outcome={outcome}
              data-pulse={(pulses && visualOnly) || undefined}
              data-dimmed={(dimUnmarked && outcome === undefined) || undefined}
              lang={optionLang}
              aria-label={accessibleName}
              aria-pressed={selection ? selected : outcome === "pending" ? true : undefined}
              data-selected={selection && outcome === undefined ? selected : undefined}
              // Wybrany kafelek czeka na wynik z fokusem: `disabled` zrzuciłoby go na `body`.
              disabled={optionDisabled && outcome !== "pending"}
              aria-disabled={optionDisabled || undefined}
              whileTap={optionDisabled ? undefined : { scale: kidTapScale }}
              animate={pulses && visualOnly ? { ...kidCorrectPulse, transition: kidCorrectPulseTransition } : undefined}
              transition={kidSpringSnappy}
              onClick={() => {
                if (!optionDisabled) onChoose(option.id);
              }}
            >
              {selection && outcome === undefined && (
                <span className={classes.selectMark} data-selected={selected} data-testid="kid-option-select-mark" aria-hidden="true">
                  {selected && (
                    <m.span className={classes.selectMarkIcon} initial={reduceMotion ? false : kidFadeInitial} animate={kidFadeAnimate} transition={kidFadeTransition}>
                      <KidIcon name="check" />
                    </m.span>
                  )}
                </span>
              )}
              {visualOnly ? (
                <span className={[classes.visualOnly, labelClassName].filter(Boolean).join(" ")} data-testid="kid-option-label" aria-hidden="true">{option.label}</span>
              ) : (
                <span className={classes.label}>{option.label}</span>
              )}
              {option.content !== null && option.content !== undefined && (
                <span className={classes.content} data-testid="kid-option-content">{option.content}</span>
              )}
              {outcome === "correct" && <m.span className={`${classes.outcome} kid-picture-outcome`} aria-hidden="true" data-outcome={outcome} data-testid="kid-outcome-correct" data-pulse={(pulses && !visualOnly) || undefined} initial={reduceMotion ? false : kidFadeInitial} animate={pulses && !visualOnly ? kidMarkPulse : kidFadeAnimate} transition={kidFadeTransition}><KidIcon name="check" /></m.span>}
              {outcome === "wrong" && <m.span className={`${classes.outcome} kid-picture-outcome`} aria-hidden="true" data-outcome={outcome} data-testid="kid-outcome-wrong" initial={reduceMotion ? false : kidFadeInitial} animate={kidFadeAnimate} transition={kidFadeTransition}><KidIcon name="close" /></m.span>}
            </m.button>
          {afterOption?.(option)}
          </li>
        );
      })}
    </ul>
  );
}
