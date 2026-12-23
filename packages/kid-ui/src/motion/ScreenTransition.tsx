"use client";

import type { ReactElement, ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import { kidScreenEnter, kidScreenExit, kidScreenExitTarget, kidScreenInitial, kidScreenTransition } from "./kid-motion";
import { PresencePane } from "./PresencePane";

/** Animated switch between flow screens (profile, decks, summaries).
 * The learning screen keeps its own TaskTransition. No initial={false}: it
 * would stop every animation inside the first screen, from the loading dots to
 * the summary celebration (this tree remounts after the session screen). */
export function ScreenTransition({ screenId, still = false, guardKey, children }: {
  screenId: string;
  /** Starts at rest: the server's HTML would stay invisible until the scripts run. */
  still?: boolean;
  /** State that swaps the actions of the same screen: see `PresencePane`. */
  guardKey?: string;
  children: ReactNode;
}): ReactElement {
  return (
    <AnimatePresence mode="wait">
      <PresencePane key={screenId} testId="kid-screen-transition" from={still ? kidScreenEnter : kidScreenInitial} to={kidScreenEnter} away={kidScreenExitTarget} enter={kidScreenTransition} exit={kidScreenExit} {...(guardKey === undefined ? {} : { guardKey })}>
        {children}
      </PresencePane>
    </AnimatePresence>
  );
}
