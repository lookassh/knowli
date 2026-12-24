// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, renderKid, screen } from "../test/render-kid";
import { EndSessionConfirm } from "./EndSessionConfirm";

afterEach(cleanup);

function renderConfirm(overrides: Partial<Parameters<typeof EndSessionConfirm>[0]> = {}) {
  const props = { open: true, mockTest: false, busy: false, onContinue: vi.fn(), onEnd: vi.fn(), ...overrides };
  return { props, ...renderKid(<EndSessionConfirm {...props} />) };
}

describe("EndSessionConfirm", () => {
  it("renders nothing while closed", () => {
    renderConfirm({ open: false });
    expect(screen.queryByTestId("kid-end-confirm")).toBeNull();
  });

  it("asks before ending, with continuing as the focused main action", () => {
    renderConfirm();
    const dialog = screen.getByRole("alertdialog", { name: "Kończymy na dziś?" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.textContent).toContain("Twoje odpowiedzi są już zapisane.");
    const continueButton = screen.getByTestId("kid-end-continue");
    expect(continueButton.textContent).toBe("Ćwiczę dalej");
    expect(continueButton.getAttribute("data-variant")).toBe("filled");
    expect(document.activeElement).toBe(continueButton);
    const end = screen.getByTestId("kid-end-confirm-end");
    expect(end.textContent).toBe("Zakończ");
    expect(end.getAttribute("data-variant")).toBe("outlined");
  });

  it("tells a mock test that unanswered tasks stay unchecked", () => {
    renderConfirm({ mockTest: true });
    expect(screen.getByRole("alertdialog").textContent).toContain("Reszty zadań nie sprawdzimy.");
    expect(screen.getByRole("alertdialog").textContent).not.toContain("zapisane");
    // Kartkówka sprawdza, a nie ćwiczy.
    expect(screen.getByTestId("kid-end-continue").textContent).toBe("Piszę dalej");
  });

  it.each([
    { name: "w nauce", mockTest: false, fromList: false, title: "Kończymy na dziś?" },
    { name: "z listy zestawów", mockTest: false, fromList: true, title: "Kończymy ten zestaw?" },
    { name: "w kartkówce", mockTest: true, fromList: false, title: "Kończymy kartkówkę?" },
    { name: "kartkówka z listy", mockTest: true, fromList: true, title: "Kończymy kartkówkę?" },
  ])("pyta o to, co się naprawdę kończy: $name", ({ mockTest, fromList, title }) => {
    renderConfirm({ mockTest, fromList });
    expect(screen.getByRole("alertdialog", { name: title })).toBeTruthy();
  });

  it("ends only from the end button, which waits while the session is busy", () => {
    const { props, rerender } = renderConfirm({ busy: true });
    const end = screen.getByTestId("kid-end-confirm-end") as HTMLButtonElement;
    expect(end.disabled).toBe(true);
    rerender(<EndSessionConfirm {...props} busy={false} />);
    fireEvent.click(screen.getByTestId("kid-end-confirm-end"));
    expect(props.onEnd).toHaveBeenCalledTimes(1);
    expect(props.onContinue).not.toHaveBeenCalled();
  });

  it("continues on the button, Escape and a tap on the scrim, but not on the sheet itself", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { props } = renderConfirm();
      // The second tap of a double tap on ✕ lands on the fresh scrim.
      fireEvent.click(screen.getByTestId("kid-end-confirm-scrim"));
      expect(props.onContinue).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(500); });
      fireEvent.click(screen.getByTestId("kid-end-confirm"));
      expect(props.onContinue).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId("kid-end-confirm-scrim"));
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      fireEvent.click(screen.getByTestId("kid-end-continue"));
      expect(props.onContinue).toHaveBeenCalledTimes(3);
      expect(props.onEnd).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps Tab focus inside the sheet", () => {
    renderConfirm();
    const continueButton = screen.getByTestId("kid-end-continue");
    const end = screen.getByTestId("kid-end-confirm-end");
    end.focus();
    fireEvent.keyDown(end, { key: "Tab" });
    expect(document.activeElement).toBe(continueButton);
    fireEvent.keyDown(continueButton, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(end);
  });

  it("keeps the exercise's window shortcuts from acting under the open sheet", () => {
    const windowKeys = vi.fn();
    window.addEventListener("keydown", windowKeys);
    try {
      const { props, rerender } = renderConfirm();
      fireEvent.keyDown(document.activeElement!, { key: "1" });
      fireEvent.keyDown(document.activeElement!, { key: " " });
      expect(windowKeys).not.toHaveBeenCalled();
      rerender(<EndSessionConfirm {...props} open={false} />);
      fireEvent.keyDown(document.body, { key: "1" });
      expect(windowKeys).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", windowKeys);
    }
  });
});
