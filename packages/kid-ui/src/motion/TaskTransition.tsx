"use client";

import type { ReactElement, ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import { kidTaskEnter, kidTaskExit, kidTaskExitTarget, kidTaskInitial, kidTaskTransition } from "./kid-motion";
import { PresencePane } from "./PresencePane";

/** Animated switch between tasks: the next task slides in from the right,
 * the finished one leaves to the left; the session header stays still. */
export function TaskTransition({ taskId, guardKey, onPaneMount, children }: {
  taskId: string;
  /** Result, reveal or dialog state of the task: see `PresencePane`. */
  guardKey?: string;
  onPaneMount?: (taskId: string) => void;
  children: ReactNode;
}): ReactElement {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <PresencePane
        key={taskId}
        testId="kid-task-transition"
        from={kidTaskInitial}
        to={kidTaskEnter}
        away={kidTaskExitTarget}
        enter={kidTaskTransition}
        exit={kidTaskExit}
        fill
        {...(guardKey === undefined ? {} : { guardKey })}
        onMount={() => onPaneMount?.(taskId)}
      >
        {children}
      </PresencePane>
    </AnimatePresence>
  );
}
