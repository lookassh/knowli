import { describe, expect, it } from "vitest";
import { AttemptDtoSchema, FeedbackDtoSchema } from "./kid";

const diff = {
  given: [{ text: "We", state: "plain" }, { text: "nd", state: "pill" }, { text: "esday", state: "plain" }],
  expected: [{ text: "We", state: "plain" }, { text: "dn", state: "pill" }, { text: "esday", state: "plain" }],
};

describe("FeedbackDto — spelling_hint i spellingDiff (issue #9)", () => {
  it("przyjmuje spelling_hint z segmentami diffu", () => {
    const parsed = FeedbackDtoSchema.safeParse({ kind: "spelling_hint", correctText: "Wednesday", spellingDiff: diff });
    expect(parsed.success).toBe(true);
  });

  it("przyjmuje spelling_hint z opcjonalną wskazówką kapitalizacyjną", () => {
    const parsed = FeedbackDtoSchema.safeParse({
      kind: "spelling_hint",
      correctText: "Wednesday",
      spellingDiff: { ...diff, capitalizationHint: true },
    });
    expect(parsed.success).toBe(true);
  });

  it("odrzuca spelling_hint bez spellingDiff", () => {
    const parsed = FeedbackDtoSchema.safeParse({ kind: "spelling_hint", correctText: "Wednesday" });
    expect(parsed.success).toBe(false);
  });

  it("odrzuca spellingDiff przy innych rodzajach feedbacku", () => {
    for (const kind of ["great", "incorrect", "almost", "capitalization_hint", "not_assessed", "content_matched"] as const) {
      const parsed = FeedbackDtoSchema.safeParse({ kind, correctText: "Wednesday", spellingDiff: diff });
      expect(parsed.success).toBe(false);
    }
  });

  it("odrzuca puste segmenty i nieznane stany", () => {
    expect(FeedbackDtoSchema.safeParse({
      kind: "spelling_hint",
      correctText: "Wednesday",
      spellingDiff: { ...diff, given: [{ text: "", state: "plain" }] },
    }).success).toBe(false);
    expect(FeedbackDtoSchema.safeParse({
      kind: "spelling_hint",
      correctText: "Wednesday",
      spellingDiff: { ...diff, expected: [{ text: "x", state: "bold" }] },
    }).success).toBe(false);
  });

  it("odrzuca spelling_hint, gdy segmenty expected nie składają się na correctText", () => {
    const parsed = FeedbackDtoSchema.safeParse({
      kind: "spelling_hint",
      correctText: "Wednesday",
      spellingDiff: { ...diff, expected: [{ text: "Thursday", state: "plain" }] },
    });
    expect(parsed.success).toBe(false);
  });
});

describe("segmenty odpowiedzi lekcji — kategoria „nie na temat” (Etap 6 szkoły)", () => {
  it("feedback lekcji przyjmuje segmenty offtopic, diff pisowni słówek — nie", () => {
    const answerSegments = [{ text: "Linia na mapie.", state: "pill" }, { text: " Grałem w piłkę.", state: "offtopic" }];
    expect(FeedbackDtoSchema.safeParse({ kind: "lesson_hint", hintPl: "Usuń to, co nie odpowiada na pytanie.", answerSegments }).success).toBe(true);
    const spellingDiff = { ...diff, given: [{ text: "Wendsday", state: "offtopic" }] };
    expect(FeedbackDtoSchema.safeParse({ kind: "spelling_hint", correctText: "Wednesday", spellingDiff }).success).toBe(false);
  });
});

describe("poprawna odpowiedź lekcji z zaznaczonymi literami (correctSegments)", () => {
  const answerSegments = [{ text: "h", state: "plain" }, { text: "a", state: "pill" }, { text: "useboat", state: "plain" }];
  const correctSegments = [{ text: "h", state: "plain" }, { text: "o", state: "pill" }, { text: "useboat", state: "plain" }];

  it("przyjmuje correctSegments składające się na correctText przy lesson_almost i lesson_hint", () => {
    expect(FeedbackDtoSchema.safeParse({ kind: "lesson_almost", correctText: "houseboat", answerSegments, correctSegments }).success).toBe(true);
    expect(FeedbackDtoSchema.safeParse({ kind: "lesson_hint", hintPl: "Sprawdź litery w tym słowie.", correctText: "houseboat", answerSegments, correctSegments }).success).toBe(true);
  });

  it("odrzuca correctSegments, które nie składają się na correctText albo bez correctText", () => {
    expect(FeedbackDtoSchema.safeParse({ kind: "lesson_almost", correctText: "house boat", correctSegments }).success).toBe(false);
    expect(FeedbackDtoSchema.safeParse({ kind: "lesson_almost", correctSegments }).success).toBe(false);
  });

  it("odrzuca correctSegments przy innych rodzajach i segmenty „nie na temat”", () => {
    expect(FeedbackDtoSchema.safeParse({ kind: "incorrect", correctText: "houseboat", correctSegments }).success).toBe(false);
    const offTopic = [{ text: "houseboat", state: "offtopic" }];
    expect(FeedbackDtoSchema.safeParse({ kind: "lesson_almost", correctText: "houseboat", correctSegments: offTopic }).success).toBe(false);
  });
});

describe("wyjaśnienie ćwiczenia lekcji w feedbacku (spec 2026-11-01 §4.5)", () => {
  const AUDIO = "33333333-3333-4333-8333-333333333333";
  const hintPl = "Po he, she, it dodajemy -s.";

  it("incorrect przyjmuje hintPl z nagraniem wyjaśnienia i bez niego", () => {
    expect(FeedbackDtoSchema.safeParse({ kind: "incorrect", correctText: "plays", hintPl }).success).toBe(true);
    expect(FeedbackDtoSchema.safeParse({ kind: "incorrect", correctText: "plays", hintPl, explanationAudioAssetId: AUDIO }).success).toBe(true);
    expect(FeedbackDtoSchema.safeParse({ kind: "lesson_hint", correctText: "plays", hintPl, explanationAudioAssetId: AUDIO }).success).toBe(true);
  });

  it("incorrect bez hintPl renderuje się jak dotąd (słówka)", () => {
    expect(FeedbackDtoSchema.safeParse({ kind: "incorrect", correctText: "plays" }).success).toBe(true);
  });

  it("odrzuca nagranie wyjaśnienia bez hintPl, przy innych rodzajach i przy not_assessed", () => {
    expect(FeedbackDtoSchema.safeParse({ kind: "incorrect", correctText: "plays", explanationAudioAssetId: AUDIO }).success).toBe(false);
    expect(FeedbackDtoSchema.safeParse({ kind: "great", explanationAudioAssetId: AUDIO }).success).toBe(false);
    expect(FeedbackDtoSchema.safeParse({ kind: "lesson_precision_hint", hintPl, explanationAudioAssetId: AUDIO }).success).toBe(false);
    expect(FeedbackDtoSchema.safeParse({ kind: "not_assessed", explanationAudioAssetId: AUDIO }).success).toBe(false);
    expect(FeedbackDtoSchema.safeParse({ kind: "incorrect", correctText: "plays", hintPl, explanationAudioAssetId: "nie-uuid" }).success).toBe(false);
  });

  it("hintPl nadal zabronione przy great; not_assessed może powiedzieć, jak zapisać odpowiedź; lesson_hint bez hintPl nadal błąd", () => {
    expect(FeedbackDtoSchema.safeParse({ kind: "great", hintPl }).success).toBe(false);
    expect(FeedbackDtoSchema.safeParse({ kind: "not_assessed", hintPl }).success).toBe(true);
    expect(FeedbackDtoSchema.safeParse({ kind: "lesson_almost", correctText: "plays", hintPl }).success).toBe(false);
    expect(FeedbackDtoSchema.safeParse({ kind: "lesson_hint", correctText: "plays" }).success).toBe(false);
  });
});

describe("wynik elementów odpowiedzi (itemResults)", () => {
  const attempt = {
    attemptId: "10000000-0000-4000-8000-000000000001", taskId: "10000000-0000-4000-8000-000000000002", state: "completed",
    modality: "assignment", feedback: { kind: "incorrect", correctText: "I → am" }, taskState: "answered", stepId: "s1",
    receivedAt: "2026-12-23T10:00:00.000Z", completedAt: "2026-12-23T10:00:00.000Z",
  };
  const itemResults = [{ itemId: "10000000-0000-4000-8000-000000000003", correct: false, correctTargetId: "10000000-0000-4000-8000-000000000004" }];

  it("nowy klient czyta pole, a odpowiedź bez niego nadal jest poprawna", () => {
    expect(AttemptDtoSchema.parse({ ...attempt, itemResults }).itemResults).toEqual(itemResults);
    expect(AttemptDtoSchema.parse(attempt).itemResults).toBeUndefined();
  });

  it("starszy klient (schemat bez pola) przyjmuje odpowiedź i pomija nieznane pole", () => {
    expect(AttemptDtoSchema.omit({ itemResults: true }).parse({ ...attempt, itemResults })).toEqual(attempt);
  });
});
