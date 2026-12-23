"use client";

import type { ReactElement, ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import { kidScreenEnter, kidScreenExit, kidScreenExitTarget, kidScreenInitial, kidScreenTransition } from "./kid-motion";
import { PresencePane } from "./PresencePane";

/** Animated switch between flow screens (profile, decks, summaries).
 * The learning screen keeps its own TaskTransition. Only a first "loading"
 * skips its entrance: it is the server's HTML, which would stay invisible until
 * the scripts run. Not the others: this tree remounts after the session screen,
 * and suppressing that render would also skip the summary celebration. */
export function ScreenTransition({ screenId, guardKey, children }: {
  screenId: string;
  /** State that swaps the actions of the same screen: see `PresencePane`. */
  guardKey?: string;
  children: ReactNode;
}): ReactElement {
  return (
    <AnimatePresence mode="wait" initial={screenId !== "loading"}>
      <PresencePane key={screenId} testId="kid-screen-transition" from={kidScreenInitial} to={kidScreenEnter} away={kidScreenExitTarget} enter={kidScreenTransition} exit={kidScreenExit} {...(guardKey === undefined ? {} : { guardKey })}>
        {children}
      </PresencePane>
    </AnimatePresence>
  );
}
