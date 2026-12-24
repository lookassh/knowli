import { describe, expect, it } from "vitest";
import { messages, type TaskDto, type TaskPrompt } from "@learning/contracts";
import { answerWaits, frameGuidance, paneMountEffect, questionAudioPresentation, solutionShown } from "./learn-screen-state";

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const options = [{ id: id(10), text: "Sam" }, { id: id(11), text: "Mama" }, { id: id(12), text: "Nikt" }];
const story = { sentences: ["Sam has a red bike."] };

function task(n: number, prompt: TaskPrompt, remainingAssessed = 3): TaskDto {
  return { taskId: id(n), sessionId: id(1), ordinal: n, exerciseType: prompt.kind as TaskDto["exerciseType"], direction: null, state: "issued", prompt, remainingAssessed };
}
const storyQuestion = (n: number) => task(n, { kind: "lesson_story_question", question: "Kto ma rower?", options, story, questionAudioAssetId: id(50) }, 0);
const storyTask = (n: number) => task(n, { kind: "lesson_story", story, questionAudioAssetId: id(50) }, 0);
const card = (n: number) => task(n, { kind: "lesson_card", card: { title: "Reguła", body: "Dodaj -s", examples: [] }, questionAudioAssetId: id(51) } as TaskPrompt);
const shortAnswer = (n: number) => task(n, { kind: "lesson_short_answer", question: "Does he play?", options: options.slice(0, 2), questionAudioAssetId: id(52) } as TaskPrompt);

describe("learn screen state", () => {
  it("an answer waits offline only until its result is known", () => {
    const sent = { waitingFor: "answer" as const, feedbackShown: false, revealShown: false, drafted: false };
    expect(answerWaits(sent)).toBe(true);
    // Wynik zdążył przyjść, zanim wróciła sieć.
    expect(answerWaits({ ...sent, feedbackShown: true })).toBe(false);
    const drafted = { ...sent, waitingFor: null, drafted: true };
    expect(answerWaits(drafted)).toBe(true);
    expect(answerWaits({ ...drafted, drafted: false })).toBe(false);
    expect(answerWaits({ ...drafted, waitingFor: "step" })).toBe(false);
    expect(answerWaits({ ...drafted, revealShown: true })).toBe(false);
  });

  it("knows when a wrong answer already showed the solution", () => {
    const word = { exerciseType: "recall" } as const;
    expect(solutionShown(word, { kind: "incorrect", correctText: "rabbit" })).toBe(true);
    expect(solutionShown(word, { kind: "incorrect", speech: { recognition: "different", pronunciation: "not_applicable", referenceText: "rabbit" } })).toBe(true);
    expect(solutionShown({ exerciseType: "lesson_open_answer" }, { kind: "lesson_hint", hintPl: "Dodaj resztę." })).toBe(false);
    expect(solutionShown(word, null)).toBe(false);
    // Ćwiczenie wymowy pokazuje słowo od początku, więc udana powtórka to prawdziwy sukces.
    expect(solutionShown({ exerciseType: "speech" }, { kind: "almost", correctText: "rabbit" })).toBe(false);
  });

  it("feedback hides the story listen button", () => {
    const listen = "story-listen";
    expect(frameGuidance({ guidanceInDock: true, instruction: null, question: listen })).toBeNull();
    expect(frameGuidance({ guidanceInDock: false, instruction: null, question: listen })).toBe(listen);
  });

  it("instruction guidance wins over the question audio outside the dock", () => {
    expect(frameGuidance({ guidanceInDock: false, instruction: "guidance", question: "question" })).toBe("guidance");
    expect(frameGuidance({ guidanceInDock: true, instruction: "guidance", question: "question" })).toBeNull();
    expect(frameGuidance({ guidanceInDock: false, instruction: null, question: null })).toBeNull();
  });

  it("keeps the place of the instruction guidance under the result", () => {
    expect(frameGuidance({ guidanceInDock: true, instruction: "guidance", question: null, slot: "slot" })).toBe("slot");
    expect(frameGuidance({ guidanceInDock: false, instruction: "guidance", question: null, slot: "slot" })).toBe("guidance");
  });

  it("pane mount autoplays only the current lesson story", () => {
    expect(paneMountEffect(storyTask(4), id(4))).toBe("play_story");
    expect(paneMountEffect(storyTask(4), id(3))).toBeNull();
    expect(paneMountEffect(storyQuestion(5), id(5))).toBeNull();
    expect(paneMountEffect(card(6), id(6))).toBeNull();
    expect(paneMountEffect(task(7, { kind: "speech", visualType: "none", text: "cat", audioAssetId: null, imageAssetId: null }), id(7))).toBe("capture_speech");
    expect(paneMountEffect(null, id(7))).toBeNull();
  });

  it("controlled playing is passed only for story tasks", () => {
    expect(questionAudioPresentation(storyTask(4), id(4)).playing).toBe(true);
    expect(questionAudioPresentation(storyTask(4), id(9)).playing).toBe(false);
    expect(questionAudioPresentation(storyQuestion(5), id(5)).playing).toBe(true);
    expect(questionAudioPresentation(storyQuestion(5), null).playing).toBe(false);
    expect(questionAudioPresentation(storyQuestion(5), undefined).playing).toBe(false);
    expect("playing" in questionAudioPresentation(card(6), id(6))).toBe(false);
    expect("playing" in questionAudioPresentation(shortAnswer(7), id(7))).toBe(false);
  });

  it("story tasks use the story listen label and error texts", () => {
    for (const storyKind of [storyTask(4), storyQuestion(5)]) {
      expect(questionAudioPresentation(storyKind, null)).toMatchObject({
        label: messages.kid.listenLessonStory,
        errorText: messages.kid.storyAudioUnavailable,
        retryText: messages.kid.storyAudioRetry,
      });
    }
    expect(questionAudioPresentation(card(6), null)).toMatchObject({
      label: messages.kid.listenLessonCard,
      errorText: messages.kid.cardAudioUnavailable,
      retryText: messages.kid.cardAudioRetry,
    });
    expect(questionAudioPresentation(shortAnswer(7), null)).toMatchObject({
      label: messages.kid.listenLessonQuestion,
      errorText: messages.kid.questionAudioUnavailable,
      retryText: messages.kid.questionAudioRetry,
    });
  });
});
