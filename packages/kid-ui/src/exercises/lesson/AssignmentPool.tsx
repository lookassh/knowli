import { messages, type LessonItem } from "@learning/contracts";
import { ActionButton } from "../../components/ActionButton";
import { LessonBlockButton } from "../../components/LessonBlockButton";
import { ignoreHeldEnter, useTileFocus } from "./tile-focus";

/**
 * Pula elementów do przypisania — wspólna dla „Pogrupuj” i „Uzupełnij tekst”
 * (design szkoły §10.5, §13.5); „Sprawdź” poniżej także dla „Połącz w pary”.
 * Dotknięcie elementu przekazuje jego id; co jest aktywnym celem, wie widok.
 * `selectedId` podaje widok, w którym dotknięcie wybiera element (`null` = żaden).
 * `lang` oznacza język tekstu elementów — przekazuj go tylko, gdy cała pula jest
 * w jednym, znanym języku.
 */
export function AssignmentPool({ items, className, testId, optionTestId, label, disabled, lang, selectedId, labelOf, onPick }: {
  items: readonly LessonItem[];
  className: string;
  testId: string;
  optionTestId: string;
  label: string;
  disabled: boolean;
  lang?: string | undefined;
  selectedId?: string | null | undefined;
  labelOf: (item: LessonItem) => string;
  onPick: (itemId: string) => void;
}) {
  const passFocus = useTileFocus();
  return (
    <div className={className} data-testid={testId} role="list" aria-label={label}>
      {items.map((item) => (
        <div key={item.id} role="listitem" className="kid-lesson-assign__entry">
          <LessonBlockButton
            type="button"
            className={`kid-lesson-block${selectedId === item.id ? " kid-lesson-block--selected" : ""}`}
            data-testid={optionTestId}
            lang={lang}
            aria-pressed={selectedId === undefined ? undefined : selectedId === item.id}
            disabled={disabled}
            aria-label={labelOf(item)}
            onKeyDown={ignoreHeldEnter}
            onClick={(event) => {
              // Samo wybranie zostawia element w puli, więc i fokus na nim.
              if (selectedId === undefined) passFocus(event.currentTarget);
              onPick(item.id);
            }}
          >
            {item.text}
          </LessonBlockButton>
        </div>
      ))}
    </div>
  );
}

/** „Sprawdź” przypisań i układania zdania: aktywne dopiero przy komplecie. */
export function AssignmentCheckButton({ disabled, complete, onCheck }: { disabled: boolean; complete: boolean; onCheck: () => void }) {
  return (
    <ActionButton
      type="button"
      className="kid-primary"
      data-testid="kid-lesson-check"
      disabled={disabled || !complete}
      onKeyDown={ignoreHeldEnter}
      onClick={() => { if (complete && !disabled) onCheck(); }}
    >
      {messages.kid.lessonCheck}
    </ActionButton>
  );
}
