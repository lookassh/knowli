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
    /** Faza jak w kontrolerze: mikrofon włącza się chwilę po starcie (`opened`). */
    function Live({ calls, tapToRecord, mode = "hold" }: { calls: string[]; tapToRecord: boolean; mode?: "hold" | "toggle" }) {
      const [phase, setPhase] = useState<"idle" | "starting" | "recording" | "stopping">("idle");
      return <>
        <SpeechRecordButton phase={phase} ready disabled={false} level={null} mode={mode} tapToRecord={tapToRecord} onPrepare={() => calls.push("prepare")}
          onStart={() => { calls.push("start"); setPhase("starting"); }} onHandsFree={() => calls.push("hands-free")}
          onStop={() => { calls.push("stop"); setPhase("stopping"); }} onCancel={() => { calls.push("cancel"); setPhase("idle"); }} />
        <i data-testid="opened" onClick={() => setPhase("recording")} />
      </>;
    }
    function live(tapToRecord = true, mode?: "toggle") {
      const calls: string[] = [];
      renderKid(<Live calls={calls} tapToRecord={tapToRecord} {...(mode ? { mode } : {})} />);
      const button = screen.getByTestId("kid-record");
      const down = (pointerId = 3) => fireEvent.pointerDown(button, { pointerId, pointerType: "touch", button: 0 });
      const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);
      const up = (pointerId = 3) => {
        fireEvent.pointerUp(button, { pointerId, pointerType: "touch" });
        fireEvent.lostPointerCapture(button, { pointerId, pointerType: "touch" });
        fireEvent.click(button, { detail: 1 });
      };
      const touch = (ms: number) => { down(); wait(ms); up(); };
      return { calls, button, down, up, wait, touch, opened: () => fireEvent.click(screen.getByTestId("opened")),
        heard: () => calls.filter((call) => call !== "hands-free") };
    }
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      // jsdom nie ma PointerEvent, więc bez tego każdy palec miałby ten sam (pusty) numer.
      vi.stubGlobal("PointerEvent", class extends MouseEvent {
        readonly pointerId: number;
        readonly pointerType: string;
        constructor(type: string, init: PointerEventInit = {}) {
          super(type, init);
          this.pointerId = init.pointerId ?? 0;
          this.pointerType = init.pointerType ?? "";
        }
      });
    });
    afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

    it("krótkie dotknięcie zostawia nagrywanie, napis mówi, jak skończyć, a następne dotknięcie kończy", () => {
      const { calls, touch, opened, heard } = live();
      touch(200);
      opened();
      // Kontroler wie, że nikt nie trzyma przycisku, więc może skończyć po ciszy.
      expect(calls).toEqual(["start", "hands-free"]);
      expect(screen.getByTestId("kid-record-status").textContent).toBe("Dotknij, gdy skończysz.");
      vi.setSystemTime(Date.now() + 1_000);
      touch(200);
      expect(heard()).toEqual(["start", "stop"]);
    });

    it.each([["mikrofon już włączony", true], ["mikrofon się jeszcze włącza", false]] as const)("podwójne dotknięcie to jedno: %s", (_name, open) => {
      const { touch, opened, wait, heard } = live();
      touch(100);
      if (open) opened();
      wait(100);
      touch(100);
      expect(heard()).toEqual(["start"]);
      if (!open) opened();
      wait(1_000);
      touch(100);
      expect(heard()).toEqual(["start", "stop"]);
    });

    it("dłuższe przytrzymanie puszczone, zanim włączy się mikrofon, zostawia nagrywanie", () => {
      const { calls, touch, opened, heard, wait } = live();
      touch(900);
      expect(calls).toEqual(["start", "hands-free"]);
      opened();
      wait(1_000);
      touch(100);
      expect(heard()).toEqual(["start", "stop"]);
    });

    it("drugi palec nie zabiera przytrzymania pierwszemu", () => {
      const { calls, down, up, wait, opened } = live();
      down(3);
      opened();
      wait(100);
      down(4);
      up(4);
      expect(calls).toEqual(["start"]);
      expect(screen.getByTestId("kid-record-status").textContent).toBe("Puść, gdy skończysz.");
      wait(900);
      up(3);
      expect(calls).toEqual(["start", "stop"]);
    });

    it("dotyk zabrany przez system nie ucisza nagrania", () => {
      const { calls, button, down, opened } = live();
      down();
      opened();
      fireEvent.pointerCancel(button, { pointerId: 3, pointerType: "touch" });
      fireEvent.lostPointerCapture(button, { pointerId: 3, pointerType: "touch" });
      expect(calls).toEqual(["start", "hands-free"]);
    });

    it("przytrzymanie kończy się puszczeniem, jak dotąd", () => {
      const { calls, down, up, wait, opened } = live();
      down();
      opened();
      wait(900);
      up();
      expect(calls).toEqual(["start", "stop"]);
    });

    it("dziecko, które czyta, ma samo przytrzymanie", () => {
      const { calls, down, up, wait, opened } = live(false);
      down();
      opened();
      wait(200);
      up();
      expect(calls).toEqual(["start", "stop"]);
    });

    it("tryb dotykania: drugie z dwóch szybkich dotknięć nie kończy nagrania, późniejsze kończy; dziecko, które czyta, kończy od razu", () => {
      for (const [tapToRecord, afterDouble, afterLater] of [[true, ["start"], ["start", "stop"]], [false, ["start", "stop"], ["start", "stop"]]] as const) {
        const { button, opened, wait, heard } = live(tapToRecord, "toggle");
        fireEvent.click(button, { detail: 1 });
        opened();
        wait(200);
        fireEvent.click(button, { detail: 2 });
        expect(heard()).toEqual(afterDouble);
        wait(1_000);
        fireEvent.click(button, { detail: 1 });
        expect(heard()).toEqual(afterLater);
        cleanup();
      }
    });

    it("tryb dotykania też nie wymaga trzymania; dziecko, które czyta, kończy samo", () => {
      for (const [tapToRecord, expected] of [[true, ["start", "hands-free"]], [false, ["start"]]] as const) {
        const { calls, button } = live(tapToRecord, "toggle");
        fireEvent.click(button, { detail: 1 });
        expect(calls).toEqual(expected);
        cleanup();
      }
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
