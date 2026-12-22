import { describe, expect, it } from "vitest";
import { analyzeSpeech, assessSpeechEvidence } from "./speech";
import { LEARNING_V1_POLICY } from "../../policies/learning-v1";
import type { Services } from "../../config";
import type { AnswerKey } from "../../domain/types";

/**
 * Katalog wypowiedzi dziecka dla odpowiedzi jednym słowem (docs/voice-test-cases.md).
 * Wejściem jest hipotetyczny zapis STT, wyjściem wynik przypominania. Naprawa, która
 * czyta coś poza tekstem i pewnością (np. `Lexical` z Azure dla E1–E3), musi dołożyć
 * to pole do fałszywego STT, inaczej test nie zauważy naprawy. `gap: true` = dziś wynik jest inny niż oczekiwany:
 * test biegnie jako `it.fails`, więc po naprawie przypadku trzeba zdjąć znacznik.
 */
type Outcome = "correct" | "incorrect" | "unevaluated" | "dont_remember";

interface SpeechCase {
  id: string;
  situation: string;
  target: string;
  heard: string;
  confidence?: number;
  accepted?: string[];
  expected: Outcome;
  gap?: true;
}

const CASES: SpeechCase[] = [
  // A. Wahanie i wypełniacze
  { id: "A1", situation: "„yyy” przed słowem, zapis angielski", target: "Thursday", heard: "Uh, Thursday.", expected: "correct", gap: true },
  { id: "A2", situation: "„yyy” przed słowem, zapis dosłowny", target: "Thursday", heard: "Yyy Thursday.", expected: "correct", gap: true },
  { id: "A3", situation: "wypełniacz po słowie", target: "Thursday", heard: "Thursday, um.", expected: "correct", gap: true },
  { id: "A4", situation: "samo „yyy” to brak odpowiedzi, nie błąd wiedzy", target: "Thursday", heard: "Uh.", expected: "unevaluated", gap: true },
  { id: "A5", situation: "samo „hmm”", target: "Thursday", heard: "Hmm.", expected: "unevaluated", gap: true },
  { id: "A6", situation: "wypełniacz i błędne słowo to nadal błąd", target: "Thursday", heard: "Uh, Tuesday.", expected: "incorrect" },

  // B. Zająknięcie, powtórzenie, poprawianie się
  { id: "B1", situation: "urwany początek", target: "Thursday", heard: "Thu- Thursday.", expected: "correct", gap: true },
  { id: "B2", situation: "zająknięcie na pierwszej głosce", target: "banana", heard: "B b banana.", expected: "correct", gap: true },
  { id: "B3", situation: "powtórzone słowo", target: "Thursday", heard: "Thursday, Thursday.", expected: "correct", gap: true },
  { id: "B4", situation: "poprawka na dobre słowo", target: "Thursday", heard: "Tuesday, no, Thursday.", expected: "correct", gap: true },
  { id: "B5", situation: "poprawka po polsku na dobre słowo", target: "Thursday", heard: "Tuesday, nie, Thursday.", expected: "correct", gap: true },
  { id: "B6", situation: "poprawka na dobre słowo bez „nie”", target: "Thursday", heard: "Tuesday Thursday.", expected: "correct", gap: true },
  { id: "B7", situation: "poprawka na złe słowo: liczy się wersja ostateczna", target: "Thursday", heard: "Thursday, no, Tuesday.", expected: "incorrect" },
  { id: "B8", situation: "zgadywanie bez decyzji nie zalicza", target: "Thursday", heard: "Tuesday or Thursday?", expected: "incorrect" },
  { id: "B9", situation: "powtórka urwanej frazy", target: "good morning", heard: "Good, good morning.", expected: "correct", gap: true },

  // C. Naturalne dopowiedzenia
  { id: "C1", situation: "krótkie zdanie z odpowiedzią", target: "Thursday", heard: "It's Thursday.", expected: "correct", gap: true },
  { id: "C2", situation: "przedimek przed rzeczownikiem", target: "apple", heard: "An apple.", expected: "correct", gap: true },
  { id: "C3", situation: "polskie dopowiedzenie", target: "apple", heard: "To jest apple.", expected: "correct", gap: true },
  { id: "C4", situation: "zaprzeczenie zawiera słowo, ale nie jest odpowiedzią", target: "Thursday", heard: "It's not Thursday.", expected: "incorrect" },

  // D. Wypowiedź, która nie jest próbą odpowiedzi
  { id: "D1", situation: "„nie wiem” na głos to „Nie pamiętam”", target: "Thursday", heard: "I don't know.", expected: "dont_remember", gap: true },
  { id: "D2", situation: "rozmowa z rodzicem w tle", target: "Thursday", heard: "Mummy, what is this?", expected: "unevaluated", gap: true },
  { id: "D3", situation: "śmieciowe rozpoznanie z niską pewnością", target: "Thursday", heard: "When do we?", confidence: 0.1, expected: "unevaluated" },

  // E. Poprawna mowa, inny zapis STT
  { id: "E1", situation: "liczba zapisana cyfrą", target: "seven", heard: "7.", expected: "correct", gap: true },
  { id: "E2", situation: "liczba złożona zapisana cyframi", target: "twenty-one", heard: "21.", expected: "correct", gap: true },
  { id: "E3", situation: "liczebnik porządkowy", target: "first", heard: "1st.", expected: "correct", gap: true },
  { id: "E4", situation: "słowo brzmiące tak samo", target: "son", heard: "Sun.", expected: "correct", gap: true },
  { id: "E5", situation: "czas przeszły brzmiący jak kolor", target: "read", heard: "Red.", expected: "correct", gap: true },
  { id: "E6", situation: "wyraz złożony z łącznikiem", target: "ice cream", heard: "Ice-cream.", expected: "correct" },
  { id: "E7", situation: "wyraz rozdzielony spacją", target: "goodbye", heard: "Good bye.", expected: "correct" },
  { id: "E8", situation: "sylabizowanie (docs/speech-spike.md; złączone daje „wednessday”)", target: "Wednesday", heard: "Wed Ness Day.", confidence: 0.36, expected: "correct", gap: true },
  { id: "E9", situation: "apostrof typograficzny w materiale", target: "don’t", heard: "Don't.", expected: "correct" },
  { id: "E10", situation: "forma ściągnięta i pełna", target: "I'm happy", heard: "I am happy.", expected: "correct", gap: true },
  { id: "E11", situation: "przecinek dostawiony w środku frazy", target: "yes please", heard: "Yes, please.", expected: "correct" },

  // F. Wymowa, nie wiedza: „th” polskiego dziecka zapisane pewnie jako inne słowo
  { id: "F1", situation: "„three” wypowiedziane jak „tree”", target: "three", heard: "Tree.", expected: "unevaluated", gap: true },
  { id: "F2", situation: "„think” wypowiedziane jak „sink”", target: "think", heard: "Sink.", expected: "unevaluated", gap: true },

  // G. Strażnicy: tolerancja nie może zaliczać innej odpowiedzi
  { id: "G1", situation: "inne słowo", target: "Thursday", heard: "Tuesday.", expected: "incorrect" },
  { id: "G2", situation: "słowo zawarte w innym słowie", target: "apple", heard: "Pineapple.", expected: "incorrect" },
  { id: "G3", situation: "część frazy", target: "good morning", heard: "Good.", expected: "incorrect" },
  { id: "G4", situation: "podobna liczba", target: "thirteen", heard: "30.", expected: "incorrect" },
  { id: "G6", situation: "apostrof rozróżnia słowa", target: "ill", heard: "I'll.", expected: "incorrect" },
  { id: "G7", situation: "apostrof rozróżnia słowa", target: "were", heard: "We're.", expected: "incorrect" },
  { id: "G8", situation: "przecinek dziesiętny to nie łącznik", target: "15", heard: "1,5.", expected: "incorrect" },
  { id: "G9", situation: "spacja nie skleja liczb", target: "300", heard: "3 00.", expected: "incorrect" },
  { id: "G5", situation: "zatwierdzony wariant", target: "sofa", accepted: ["couch"], heard: "Couch.", expected: "correct" },
];

async function recallOutcome(speechCase: SpeechCase): Promise<Outcome> {
  const services = {
    speech: {
      stt: {
        name: "fake-stt",
        transcribe: async () => ({ status: "ok", text: speechCase.heard, confidence: speechCase.confidence ?? 0.8 }),
      },
      pronunciation: {
        name: "fake-pron",
        assess: async () => ({ status: "ok", overallScore: 90, recognizedText: null }),
      },
    },
  } as unknown as Services;
  const key: AnswerKey = { exerciseType: "recall", target: speechCase.target, acceptedAnswers: speechCase.accepted ?? [] };
  const evidence = await analyzeSpeech(services, { bytes: new Uint8Array([1]), mimeType: "audio/wav", locale: "en-GB" }, key);
  const recall = assessSpeechEvidence(evidence, key, {
    receivedAt: "2026-12-22T16:00:00.000Z",
    policy: LEARNING_V1_POLICY,
    lastExposureAt: null,
    firstTry: true,
    assistance: [],
    previousSessionContactAt: null,
    timezone: "Europe/Warsaw",
  }).skills.recall!;
  return recall.reason === "dont_remember" ? "dont_remember" : recall.outcome;
}

describe("wypowiedzi dziecka — wynik przypominania", () => {
  for (const speechCase of CASES) {
    const run = speechCase.gap ? it.fails : it;
    run(`${speechCase.id}: ${speechCase.situation} — „${speechCase.heard}” → ${speechCase.expected}`, async () => {
      expect(await recallOutcome(speechCase)).toBe(speechCase.expected);
    });
  }
});
