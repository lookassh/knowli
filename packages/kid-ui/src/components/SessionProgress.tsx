import type { ReactElement } from "react";
import { m } from "motion/react";
import { messages } from "@learning/contracts";
import { format } from "../format";
import { kidProgressFillTransition } from "../motion/kid-motion";
import classes from "./SessionProgress.module.css";

/** Session progress in the header: one thin line filled up to the finished
 * tasks, plus the "Jeszcze N" text once the end is near. The line is
 * decorative (aria-hidden); the text is the accessible live region. */
export function SessionProgress({ remaining, total = 0, done = 0, closingStory = false }: {
  /** Label count, or null when the label is not shown yet. */
  remaining: number | null;
  /** Assessed tasks in the session, 0 while still unknown. */
  total?: number;
  /** Assessed tasks already finished. */
  done?: number;
  /** The session ends with a lesson story: the label says "i historyjka!" instead of "i koniec!". */
  closingStory?: boolean;
}): ReactElement {
  const filled = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  return (
    <span className={`${classes.root} kid-session-progress`}>
      <span className={classes.bar} data-testid="kid-progress-bar" aria-hidden="true">
        <m.span
          className={classes.fill}
          data-testid="kid-progress-fill"
          initial={false}
          animate={{ scaleX: filled }}
          transition={kidProgressFillTransition}
        />
      </span>
      {remaining !== null && (
        <span className={`${classes.label} kid-remaining`} data-testid="kid-remaining" role="status" aria-live="polite">
          {format(closingStory ? messages.kid.remainingStory : messages.kid.remaining, { n: remaining })}
        </span>
      )}
    </span>
  );
}
