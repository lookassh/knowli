// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KidDeckDto, TaskDto } from "@learning/contracts";
import { cleanup, fireEvent, renderKid, screen } from "../test/render-kid";
import { makeExerciseProps } from "../test/exercise-fixtures";
import { EndSessionConfirm } from "../components/EndSessionConfirm";
import { GuidanceButton } from "../components/GuidanceButton";
import { ListeningView } from "../exercises/ListeningView";
import { PictureListeningView } from "../exercises/PictureListeningView";
import { PictureRecallView } from "../exercises/PictureRecallView";
import { PictureRecognitionView } from "../exercises/PictureRecognitionView";
import { DeckScreen } from "./DeckScreen";

/** Dziecko, które nie czyta, rozpoznaje akcje po ikonie i głosie, więc napis nie może być jedyną wskazówką. */

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const red = { kind: "color" as const, color: "#ff0000" };
const task = (prompt: TaskDto["prompt"]): TaskDto => ({
  taskId: id(1), sessionId: id(2), ordinal: 0, exerciseType: prompt.kind as TaskDto["exerciseType"], direction: null, state: "issued", prompt, remainingAssessed: 1,
});
const icon = (testId: string) => screen.getByTestId(testId).querySelector("svg")?.getAttribute("data-icon");

afterEach(cleanup);

describe.each([
  ["słówka", ListeningView, task({ kind: "listening", audioAssetId: id(9), options: [{ id: id(3), text: "kot" }, { id: id(4), text: "pies" }] })],
  ["obrazki", PictureListeningView, task({ kind: "picture_listening", audioAssetId: id(9), options: [{ id: id(3), labelPl: "czerwony", visual: red }, { id: id(4), labelPl: "jeden", visual: { kind: "number", count: 1 } }] })],
] as const)("„Posłuchaj i wybierz”: %s", (_name, View, listening) => {
  it.each([null, "pending", "blocked", "unavailable"] as const)("przed odsłuchem (%s) opcje i cyfry nie działają, głośnik tak", (state) => {
    const props = makeExerciseProps(listening, { listenStimulus: state && { state, playing: false } });
    renderKid(<View {...props} />);
    for (const option of screen.getAllByTestId("kid-option")) expect(option.hasAttribute("disabled")).toBe(true);
    fireEvent.keyDown(window, { key: "1" });
    expect(props.handlers.onAnswerChoice).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("kid-play"));
    expect(props.handlers.onPlay).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("kid-play").getAttribute("data-attention")).toBe(state === "blocked" ? "true" : null);
    expect(screen.getByTestId("kid-listen-status").textContent).toBe(state === "blocked" ? "Dotknij głośnika, aby posłuchać." : "");
    expect(screen.queryByTestId("kid-listen-retry") !== null).toBe(state === "unavailable");
  });

  it("nieudane nagranie: ponowienie i „Dalej” z ikonami, każde robi swoje", () => {
    const props = makeExerciseProps(listening, { listenStimulus: { state: "unavailable", playing: false } });
    renderKid(<View {...props} />);
    expect(screen.getByTestId("kid-listen-retry").textContent).toBe("Posłuchaj jeszcze raz");
    expect(icon("kid-listen-retry")).toBe("volume");
    expect(screen.getByTestId("kid-technical-next").textContent).toBe("Dalej");
    expect(icon("kid-technical-next")).toBe("arrow-right");
    fireEvent.click(screen.getByTestId("kid-listen-retry"));
    expect(props.handlers.onPlay).toHaveBeenCalledTimes(1);
    expect(props.handlers.onSkip).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("kid-technical-next"));
    expect(props.handlers.onSkip).toHaveBeenCalledTimes(1);
  });
});

describe("„Nie pamiętam” przy obrazku", () => {
  const recognition = task({ kind: "picture_recognition", visual: red, source: "czerwony", options: [{ id: id(3), text: "red" }, { id: id(4), text: "blue" }] });

  it("ma własny znak, bo „?” czyta polecenie, i zgłasza trudność", () => {
    const props = makeExerciseProps(recognition);
    renderKid(<PictureRecognitionView {...props} />);
    expect(icon("kid-not-remember")).toBe("forgot");
    fireEvent.click(screen.getByTestId("kid-not-remember"));
    expect(props.handlers.onNotRemember).toHaveBeenCalledTimes(1);
    cleanup();
    renderKid(<PictureRecallView {...makeExerciseProps(task({ kind: "picture_recall", visual: red }))} />);
    expect(icon("kid-not-remember")).toBe("forgot");
  });

  it("polecenie powtarza obrysowany „?”, a nie drugi głośnik", () => {
    renderKid(<GuidanceButton audioKey="recognition" onPlay={vi.fn(async () => undefined)} testId="kid-guidance-play" placement="instruction" />);
    expect(icon("kid-guidance-play")).toBe("question");
    expect(screen.getByTestId("kid-guidance-play").getAttribute("aria-label")).toBe("Posłuchaj polecenia");
    // Obrys odróżnia go od wypełnionego głośnika słowa, które stoi obok i jest odpowiedzią.
    expect(screen.getByTestId("kid-guidance-play").getAttribute("data-variant")).toBe("outlined");
  });

  it("pokazane słowo da się odsłuchać, ale nie pulsuje jak trafienie", () => {
    const pulsing = () => [...document.querySelectorAll<HTMLElement>("[data-pulse]")].map((element) => element.dataset.testid);
    const shown = { optionOutcomes: new Map([[id(3), "correct" as const]]), feedbackAudio: { assetId: id(9), onPlay: vi.fn() } };
    renderKid(<PictureRecognitionView {...makeExerciseProps(recognition, { ...shown, celebrate: false })} />);
    expect(screen.getByTestId("kid-option-audio")).toBeTruthy();
    expect(pulsing()).toEqual([]);
    cleanup();
    renderKid(<PictureRecognitionView {...makeExerciseProps(recognition, shown)} />);
    expect(pulsing()).toEqual(["kid-outcome-correct"]);
  });
});

describe("pytanie o koniec i pusta lista", () => {
  const confirm = { open: true, mockTest: false, busy: false, onContinue: vi.fn(), onEnd: vi.fn() };

  it("obie odpowiedzi mają ikony, a głośnik jest tylko z nagraniem", () => {
    const onSpeak = vi.fn(async () => undefined);
    renderKid(<EndSessionConfirm {...confirm} onSpeak={onSpeak} />);
    expect(icon("kid-end-continue")).toBe("arrow-right");
    expect(icon("kid-end-confirm-end")).toBe("close");
    fireEvent.click(screen.getByTestId("kid-end-voice"));
    expect(onSpeak).toHaveBeenCalledTimes(1);
    cleanup();
    renderKid(<EndSessionConfirm {...confirm} />);
    expect(screen.queryByTestId("kid-end-voice")).toBeNull();
  });

  const deck: KidDeckDto = { deckId: id(10), title: "Kolory", itemCount: 7, independentlyRecalledCount: 0, testDate: null, recommended: true, mockTestAvailable: false, activeSession: { sessionId: id(11), mode: "training" } };
  const list = { childName: "Ola", microphone: false, micDenied: false, onToggleMicrophone: vi.fn(), onStart: vi.fn(), onEndActive: vi.fn(), onGuidance: vi.fn(async () => undefined) };

  it("„Zakończ naukę” pyta także głosem, a rezygnacja go ucisza", () => {
    const endVoice = { onPlay: vi.fn(async () => undefined), onStop: vi.fn() };
    renderKid(<DeckScreen {...list} decks={[deck]} endVoice={endVoice} />);
    expect(icon("kid-end-active-session")).toBe("close");
    expect(endVoice.onPlay).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("kid-end-active-session"));
    expect(endVoice.onPlay).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("kid-end-voice")).toBeTruthy();
    expect(screen.getByRole("alertdialog", { name: "Kończymy ten zestaw?" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(endVoice.onStop).toHaveBeenCalledTimes(1);
  });

  it("kartkówka z listy nie ma swojego nagrania, więc milczy zamiast pytać o zestaw", () => {
    const endVoice = { onPlay: vi.fn(async () => undefined), onStop: vi.fn() };
    renderKid(<DeckScreen {...list} decks={[{ ...deck, resumeOnly: true, activeSession: { sessionId: id(11), mode: "mock_test" } }]} endVoice={endVoice} />);
    fireEvent.click(screen.getByTestId("kid-end-active-session"));
    expect(screen.getByRole("alertdialog", { name: "Kończymy kartkówkę?" })).toBeTruthy();
    expect(endVoice.onPlay).not.toHaveBeenCalled();
    expect(screen.queryByTestId("kid-end-voice")).toBeNull();
  });

  it("pusta lista mówi, co zrobić; głośnik jest tylko z nagraniem", () => {
    const { rerender } = renderKid(<DeckScreen {...list} decks={[]} hasGuidance={() => true} />);
    expect(screen.getByTestId("kid-no-decks").textContent).toBe("Poproś rodzica o zestaw do nauki.");
    expect(icon("kid-no-decks")).toBe("book");
    fireEvent.click(screen.getByTestId("kid-deck-guidance"));
    expect(list.onGuidance).toHaveBeenLastCalledWith("ask_parent_deck");
    rerender(<DeckScreen {...list} decks={[]} hasGuidance={() => false} />);
    expect(screen.queryByTestId("kid-deck-guidance")).toBeNull();
    const first = () => document.querySelector(".kid-deck-screen__header-actions")!.firstElementChild!;
    expect(first().className).toBe("kid-guidance-slot");
    for (const decks of [[], [deck]]) {
      rerender(<DeckScreen {...list} decks={decks} hasGuidance={() => true} />);
      expect(first().getAttribute("data-testid"), "głośnik ma jedno miejsce na pustej i pełnej liście").toBe("kid-deck-guidance");
    }
  });
});
