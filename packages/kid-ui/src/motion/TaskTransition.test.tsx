// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TaskTransition } from "./TaskTransition";

afterEach(cleanup);

describe("TaskTransition", () => {
  it("reports pane mounts in order, once per task", async () => {
    const onPaneMount = vi.fn();
    const view = (taskId: string) => (
      <TaskTransition taskId={taskId} onPaneMount={onPaneMount}>
        <p>{taskId}</p>
      </TaskTransition>
    );
    const { rerender } = render(view("task-a"));
    expect(onPaneMount.mock.calls).toEqual([["task-a"]]);

    rerender(view("task-b"));
    await waitFor(() => expect(screen.getByText("task-b")).toBeTruthy());
    expect(onPaneMount.mock.calls).toEqual([["task-a"], ["task-b"]]);
    expect(screen.getByTestId("kid-task-transition").hasAttribute("inert")).toBe(false);
  });

  it("guards against taps for 500 ms after a task or its state appears, without losing the focus", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const view = (guardKey: string) => (
        <TaskTransition taskId="task-a" guardKey={guardKey}><button type="button">Dalej</button></TaskTransition>
      );
      const { rerender } = render(view("task"));
      const pane = screen.getByTestId("kid-task-transition");
      const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
      expect(pane.dataset.tapGuard).toBe("true");
      wait(499);
      expect(pane.dataset.tapGuard).toBe("true");
      // `false`: the default action (moving the focus) was prevented.
      expect(fireEvent.mouseDown(pane)).toBe(false);
      expect(fireEvent.mouseDown(screen.getByRole("button"))).toBe(true);
      wait(1);
      expect(pane.dataset.tapGuard).toBeUndefined();
      expect(fireEvent.mouseDown(pane)).toBe(true);

      rerender(view("result"));
      expect(pane.dataset.tapGuard).toBe("true");
      wait(200);
      // Back to an earlier state before the guard ended: a full new wait.
      rerender(view("task"));
      wait(499);
      expect(pane.dataset.tapGuard).toBe("true");
      wait(1);
      expect(pane.dataset.tapGuard).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
