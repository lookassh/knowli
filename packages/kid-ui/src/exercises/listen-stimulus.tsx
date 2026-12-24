import type { ReactElement } from "react";
import { messages } from "@learning/contracts";
import { ActionButton } from "../components/ActionButton";
import { KidIcon } from "../components/KidIcon";
import { TechnicalNextButton } from "./TechnicalNextButton";
import type { ExerciseProps } from "./types";

/** Status zawsze zamontowany (żywy region istnieje przed treścią); pusty nie zabiera wysokości. */
export function ListenStatus({ listenStimulus }: Pick<ExerciseProps, "listenStimulus">): ReactElement {
  return (
    <p className="kid-hint kid-listen-status" role="status" data-testid="kid-listen-status">
      {listenStimulus?.state === "blocked" ? messages.kid.listenStimulusBlocked : ""}
    </p>
  );
}

/** Nieudane nagranie słówka: jeszcze raz (`actions`) albo przejście dalej bez oceny (`next`, SPEC §36). */
export function listenRetryActions({ busy, listenStimulus, handlers }: Pick<ExerciseProps, "busy" | "listenStimulus" | "handlers">) {
  if (listenStimulus?.state !== "unavailable") return { actions: null, next: null };
  return {
    actions: (
      <ActionButton data-testid="kid-listen-retry" disabled={busy} onClick={handlers.onPlay}>
        <KidIcon name="volume" />
        {messages.kid.listenAgain}
      </ActionButton>
    ),
    next: <TechnicalNextButton secondary disabled={busy} onSkip={handlers.onSkip} />,
  };
}
