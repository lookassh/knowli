// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState, type ComponentProps } from "react";
import { cleanup, fireEvent, renderKid, screen } from "../test/render-kid";
import { MicDeniedNotice, SpeechRecordButton } from "./SpeechRecordButton";

afterEach(cleanup);

function renderControl(overrides: Partial<ComponentProps<typeof SpeechRecordButton>> = {}) {
  const handlers = { onPrepare: vi.fn(), onStart: vi.fn(), onStop: vi.fn(), onCancel: vi.fn() };
  renderKid(<SpeechRecordButton phase="idle" ready={true} disabled={false} level={null} mode="hold" {...handlers} {...overrides} />);
  return handlers;
}

describe("SpeechRecordButton", () => {
  it("starts and stops a hold gesture on pointer down and up", () => {
    const handlers = renderControl();
    const button = screen.getByTestId("kid-record");
    fireEvent.pointerDown(button, { pointerId: 7, pointerType: "touch", button: 0 });
    expect(handlers.onStart).toHaveBeenCalledOnce();
    fireEvent.pointerUp(button, { pointerId: 7, pointerType: "touch" });
    expect(handlers.onStop).toHaveBeenCalledOnce();
    expect(handlers.onCancel).not.toHaveBeenCalled();
    expect(button.tagName).toBe("BUTTON");
  });

  it("cancels a cancelled hold gesture without stopping it", () => {
    const handlers = renderControl();
    const button = screen.getByTestId("kid-record");
    fireEvent.pointerDown(button, { pointerId: 9, pointerType: "touch", button: 0 });
    fireEvent.pointerCancel(button, { pointerId: 9, pointerType: "touch" });
    expect(handlers.onStart).toHaveBeenCalledOnce();
    expect(handlers.onCancel).toHaveBeenCalledOnce();
    expect(handlers.onStop).not.toHaveBeenCalled();
  });

  it("uses click to toggle start and stop only in toggle mode", () => {
    const handlers = renderControl({ mode: "toggle" });
    const button = screen.getByTestId("kid-record");
    fireEvent.click(button);
    expect(handlers.onStart).toHaveBeenCalledOnce();
    cleanup();
    renderKid(<SpeechRecordButton phase="recording" ready={true} disabled={false} level={null} mode="toggle" {...handlers} />);
    fireEvent.click(screen.getByTestId("kid-record"));
    expect(handlers.onStop).toHaveBeenCalledOnce();
  });

  describe("hold mode without a pointer or a key (switch, screen reader)", () => {
    /** The phase follows the callbacks, as in the session controller. */
    function Live({ calls }: { calls: string[] }) {
      const [phase, setPhase] = useState<"idle" | "recording" | "stopping">("idle");
      return <SpeechRecordButton phase={phase} ready disabled={false} level={null} mode="hold" onPrepare={() => calls.push("prepare")}
        onStart={() => { calls.push("start"); setPhase("recording"); }} onStop={() => { calls.push("stop"); setPhase("stopping"); }} onCancel={() => calls.push("cancel")} />;
    }
    const live = () => {
      const calls: string[] = [];
      renderKid(<Live calls={calls} />);
      return { calls, button: screen.getByTestId("kid-record") };
    };

    it("starts with one click, says how to finish and stops with the next", () => {
      const { calls, button } = live();
      fireEvent.click(button, { detail: 0 });
      expect(calls).toEqual(["start"]);
      expect(screen.getByTestId("kid-record-status").textContent).toBe("Dotknij, gdy skończysz.");
      fireEvent.click(button, { detail: 0 });
      expect(calls).toEqual(["start", "stop"]);
    });

    it("asks for the microphone first when it is not ready", () => {
      const handlers = renderControl({ ready: false });
      fireEvent.click(screen.getByTestId("kid-record"), { detail: 0 });
      expect(handlers.onPrepare).toHaveBeenCalledOnce();
      expect(handlers.onStart).not.toHaveBeenCalled();
    });

    it("the click after a real press or a quick tap changes nothing", () => {
      const { calls, button } = live();
      fireEvent.pointerDown(button, { pointerId: 3, pointerType: "touch", button: 0 });
      expect(screen.getByTestId("kid-record-status").textContent).toBe("Puść, gdy skończysz.");
      fireEvent.pointerUp(button, { pointerId: 3, pointerType: "touch" });
      fireEvent.click(button, { detail: 1 });
      expect(calls).toEqual(["start", "stop"]);
    });

    it.each(["Enter", " "])("key %j keeps hold-to-speak: its own click is suppressed", (key) => {
      const { calls, button } = live();
      // `false` = default prevented, so the browser sends no click of its own.
      expect(fireEvent.keyDown(button, { key })).toBe(false);
      expect(fireEvent.keyUp(button, { key })).toBe(false);
      expect(calls).toEqual(["start", "stop"]);
    });
  });

  describe("tryb „przytrzymaj” u dziecka, które nie czyta", () => {
    function Live({ calls, tapToRecord }: { calls: string[]; tapToRecord: boolean }) {
      const [phase, setPhase] = useState<"idle" | "recording" | "stopping">("idle");
      return <SpeechRecordButton phase={phase} ready disabled={false} level={null} mode="hold" tapToRecord={tapToRecord} onPrepare={() => calls.push("prepare")}
        onStart={() => { calls.push("start"); setPhase("recording"); }} onStop={() => { calls.push("stop"); setPhase("stopping"); }} onCancel={() => calls.push("cancel")} />;
    }
    function press(heldMs: number, tapToRecord = true) {
      const calls: string[] = [];
      renderKid(<Live calls={calls} tapToRecord={tapToRecord} />);
      const button = screen.getByTestId("kid-record");
      const touch = (ms: number) => {
        fireEvent.pointerDown(button, { pointerId: 3, pointerType: "touch", button: 0 });
        vi.setSystemTime(Date.now() + ms);
        fireEvent.pointerUp(button, { pointerId: 3, pointerType: "touch" });
        fireEvent.lostPointerCapture(button, { pointerId: 3, pointerType: "touch" });
        fireEvent.click(button, { detail: 1 });
      };
      touch(heldMs);
      return { calls, touch };
    }
    beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
    afterEach(() => { vi.useRealTimers(); });

    it("krótkie dotknięcie zostawia nagrywanie, napis mówi, jak skończyć, a następne dotknięcie kończy", () => {
      const { calls, touch } = press(200);
      expect(calls).toEqual(["start"]);
      expect(screen.getByTestId("kid-record-status").textContent).toBe("Dotknij, gdy skończysz.");
      touch(200);
      expect(calls).toEqual(["start", "stop"]);
    });

    it("przytrzymanie kończy się puszczeniem, jak dotąd", () => {
      expect(press(900).calls).toEqual(["start", "stop"]);
    });

    it("dziecko, które czyta, ma samo przytrzymanie", () => {
      expect(press(200, false).calls).toEqual(["start", "stop"]);
    });
  });

  it.each([
    { disabled: true },
    { phase: "preparing" as const },
    { phase: "starting" as const, mode: "toggle" as const },
    { phase: "stopping" as const },
  ])("does not start when blocked: %o", (overrides) => {
    const handlers = renderControl(overrides);
    fireEvent.pointerDown(screen.getByTestId("kid-record"), { pointerId: 1, pointerType: "touch", button: 0 });
    fireEvent.click(screen.getByTestId("kid-record"));
    expect(handlers.onStart).not.toHaveBeenCalled();
  });

  describe("dyktowanie odpowiedzi (CAP-7)", () => {
    const button = () => screen.getByTestId("kid-record").textContent;
    const status = () => screen.queryByTestId("kid-record-status")?.textContent ?? null;
    const forbidden = /nagraj|przytrzymaj|słowo/i;

    it.each([
      ["gotowy, bezczynny", { phase: "idle", ready: true }, "Powiedz odpowiedź", null],
      ["przed zgodą na mikrofon", { phase: "idle", ready: false }, "Włącz mikrofon", null],
      ["zgoda w toku", { phase: "preparing", ready: false }, "Powiedz odpowiedź", "Włączam mikrofon…"],
      ["start", { phase: "starting", ready: true }, "Powiedz odpowiedź", "Włączam mikrofon…"],
      ["nagrywanie", { phase: "recording", ready: true }, "Dotknij, gdy skończysz", "Słucham — mów teraz"],
      ["kończenie", { phase: "stopping", ready: true }, "Powiedz odpowiedź", "Zapisuję twoją odpowiedź…"],
    ] as const)("%s: teksty mówią o odpowiedzi, bez „Nagraj”, „przytrzymaj” i „słowo” (AC-23, AC-24)", (_name, props, label, line) => {
      renderControl({ mode: "toggle", dictation: true, ...props });
      expect(button()).toBe(label);
      expect(status()).toBe(line);
      expect(screen.getByTestId("kid-record-controls").textContent).not.toMatch(forbidden);
    });

    it.each([
      ["hold, gotowy", { mode: "hold", phase: "idle", ready: true }, "Przytrzymaj i powiedz", null],
      ["toggle, gotowy", { mode: "toggle", phase: "idle", ready: true }, "Nagraj", null],
      ["hold, przed zgodą", { mode: "hold", phase: "idle", ready: false }, "Włącz mikrofon", "Przytrzymaj, żeby włączyć mikrofon."],
      ["hold, zgoda w toku", { mode: "hold", phase: "preparing", ready: false }, "Przytrzymaj i powiedz", "Włączam mikrofon…"],
      ["toggle, przed zgodą", { mode: "toggle", phase: "idle", ready: false }, "Włącz mikrofon", "Dotknij, żeby włączyć mikrofon."],
      ["toggle, zgoda w toku", { mode: "toggle", phase: "preparing", ready: false }, "Nagraj", "Włączam mikrofon…"],
      ["toggle, nagrywanie", { mode: "toggle", phase: "recording", ready: true }, "Słucham — mów teraz", "Dotknij, gdy skończysz."],
      ["hold, nagrywanie bez przytrzymania (start automatyczny)", { mode: "hold", phase: "recording", ready: true }, "Słucham — mów teraz", "Dotknij, gdy skończysz."],
      ["toggle, kończenie", { mode: "toggle", phase: "stopping", ready: true }, "Nagraj", "Kończę nagrywanie…"],
    ] as const)("ćwiczenie słówek — %s (AC-25)", (_name, props, label, line) => {
      renderControl(props);
      expect(button()).toBe(label);
      expect(status()).toBe(line);
    });
  });

  it("the lost-microphone notice is a live region before it has anything to say", () => {
    const view = renderKid(<MicDeniedNotice notice={null} />);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");
    view.rerender(<MicDeniedNotice notice="Mikrofon nie działa." />);
    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toBe("Mikrofon nie działa.");
  });

  it("keeps an accessible name for the microphone control", () => {
    renderControl();
    expect(screen.getByRole("button", { name: /powiedz/i })).toBeTruthy();
  });
});
