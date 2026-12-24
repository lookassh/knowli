"use client";

import { useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { m, useIsPresent, useReducedMotion, type TargetAndTransition, type Transition } from "motion/react";
import { useTapGuard } from "./useTapGuard";

/** One animated pane inside an AnimatePresence switch. The exiting pane is
 * inert, so its controls cannot act on the incoming one, and the entering one
 * ignores taps for a moment (`useTapGuard`). Only transform and
 * opacity move, so layout geometry is untouched. onMount fires only when
 * this pane is actually mounted (after the previous pane animated out in
 * "wait" mode), never earlier from a parent effect. */
export function PresencePane({ testId, from, to, away, enter, exit, onMount, guardKey = "", fill = false, children }: {
  testId: string;
  /** Start, rest and leave poses (transform + opacity only). */
  from: TargetAndTransition;
  to: TargetAndTransition;
  away: TargetAndTransition;
  enter: Transition;
  exit: Transition;
  onMount?: () => void;
  /** State inside the pane that swaps its actions; a change starts the tap guard again. */
  guardKey?: string;
  fill?: boolean;
  children: ReactNode;
}): ReactElement {
  const isPresent = useIsPresent();
  const guarded = useTapGuard(guardKey);
  const reduceMotion = useReducedMotion();
  const mountRef = useRef(onMount);
  mountRef.current = onMount;
  useEffect(() => {
    mountRef.current?.();
  }, []);
  return (
    <m.div
      data-testid={testId}
      data-tap-guard={guarded || undefined}
      inert={!isPresent}
      aria-hidden={!isPresent}
      initial={from}
      animate={to}
      exit={{ ...away, transition: reduceMotion ? { duration: 0 } : exit }}
      transition={reduceMotion ? { duration: 0 } : enter}
      style={{ minHeight: 0, pointerEvents: isPresent ? "auto" : "none", ...(fill ? { height: "100%" } : {}) }}
    >
      {children}
    </m.div>
  );
}
