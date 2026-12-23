import { messages } from "@learning/contracts";
import { ActionButton } from "../components/ActionButton";
import { KidIcon } from "../components/KidIcon";

/**
 * „Dalej” zadania mówionego: świadome pominięcie bez oceny (SPEC §15.3). Bez mikrofonu to główna akcja;
 * po awarii technicznej, gdy można nagrać jeszcze raz, stoi obok nagrywania jako `secondary`.
 */
export function TechnicalNextButton({ secondary = false, disabled, onSkip }: { secondary?: boolean; disabled: boolean; onSkip(): void }) {
  return (
    <ActionButton {...(secondary ? { priority: "secondary", fullWidth: false, size: "sm" } as const : {})}
      data-testid="kid-technical-next" disabled={disabled} onClick={onSkip}>
      {messages.kid.feedbackNext}
      <KidIcon name="arrow-right" />
    </ActionButton>
  );
}
