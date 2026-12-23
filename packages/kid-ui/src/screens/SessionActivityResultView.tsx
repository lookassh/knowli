import type { SessionActivityResultDto } from "@learning/contracts";
import { messages } from "@learning/contracts";
import { format } from "../format";
import { Chip } from "../components/Chip";

/** Mały wynik punktowy po sesji: „Zdobyto N pkt” albo jawny brak oceny; zero punktów nie potrzebuje komunikatu. */
export function SessionActivityResultView({ activity }: { activity: SessionActivityResultDto | null }) {
  if (activity === null || (activity.status === "evaluated" && activity.pointsAwarded === 0)) return null;
  return <Chip icon={activity.status === "evaluated" ? "sparkles" : undefined} className="kid-summary-reward" data-testid="kid-summary-reward" role="status" aria-live="polite">
    {activity.status === "evaluated"
      ? format(messages.kid.rewardSession, { points: activity.pointsAwarded })
      : activity.status === "already_started"
        ? messages.kid.rewardAlreadyStarted
        : messages.kid.rewardError}
  </Chip>;
}
