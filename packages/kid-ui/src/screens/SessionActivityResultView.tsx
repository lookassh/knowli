import { useState } from "react";
import type { SessionActivityResultDto } from "@learning/contracts";
import { messages } from "@learning/contracts";
import { format } from "../format";
import { Chip } from "../components/Chip";

/** Mały wynik punktowy po sesji: „Punkty: +N” albo jawny brak oceny; zero punktów nie potrzebuje komunikatu. */
export function SessionActivityResultView({ activity }: { activity: SessionActivityResultDto | null }) {
  const [startedPending] = useState(activity?.status === "already_started");
  if (activity === null) return null;
  if (activity.status === "evaluated" && activity.pointsAwarded === 0) {
    // Miejsce po „jeszcze liczone” zostaje, żeby przyciski nie podskoczyły pod palcem.
    return startedPending
      ? <Chip className="kid-summary-reward" data-testid="kid-summary-reward" style={{ visibility: "hidden" }}>{messages.kid.rewardAlreadyStarted}</Chip>
      : null;
  }
  return <Chip tone={activity.status === "evaluated" ? "warm" : "neutral"} icon={activity.status === "evaluated" ? "sparkles" : undefined} className="kid-summary-reward" data-testid="kid-summary-reward" role="status" aria-live="polite">
    {activity.status === "evaluated"
      ? format(messages.kid.rewardSession, { points: activity.pointsAwarded })
      : activity.status === "already_started"
        ? messages.kid.rewardAlreadyStarted
        : messages.kid.rewardError}
  </Chip>;
}
