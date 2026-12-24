"use client";

import { useState, type ReactElement, type ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import { kidTaskEnter, kidTaskExit, kidTaskExitTarget, kidTaskInitial, kidTaskTransition } from "./kid-motion";
import { PresencePane } from "./PresencePane";

/** Animated switch between tasks: the finished task fades out, then the next
 * one fades in; nothing slides and the session header stays still. The first
 * task starts at rest. No initial={false}: it would also stop the marks and
 * the pulse inside that task (as in `ScreenTransition`). */
export function TaskTransition({ taskId, guardKey, onPaneMount, children }: {
  taskId: string;
  /** Result, reveal or dialog state of the task: see `PresencePane`. */
  guardKey?: string;
  onPaneMount?: (taskId: string) => void;
  children: ReactNode;
}): ReactElement {
  const [firstTaskId] = useState(taskId);
  return (
    <AnimatePresence mode="wait">
      <PresencePane
        key={taskId}
        testId="kid-task-transition"
        from={taskId === firstTaskId ? kidTaskEnter : kidTaskInitial}
        to={kidTaskEnter}
        away={kidTaskExitTarget}
        enter={kidTaskTransition}
        exit={kidTaskExit}
        fill
        guardKey={guardKey}
        onMount={() => onPaneMount?.(taskId)}
      >
        {children}
      </PresencePane>
    </AnimatePresence>
  );
}
