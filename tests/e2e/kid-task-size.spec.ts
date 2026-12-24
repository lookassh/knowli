import { expect, test, type Page } from "@playwright/test";
import type { AttemptDto, TaskDto } from "@learning/contracts";
import { installFakeMicrophone } from "./helpers/fake-microphone";
import { nextFrames } from "./helpers/kid-frame";
import { installKidUiFixture, type KidUiFixture } from "./helpers/kid-ui-fixture";

/**
 * Zwierzak przy poleceniu nie zabiera miejsca zadaniu (spec 2026-12-24-kid-task-companion-design §3): co przed zmianą
 * stało całe w oknie, stoi całe, a ekran nie przewija się wyraźnie dalej. API zaślepione w przeglądarce.
 */
const u = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [childId, deckId, sessionId] = [u(1), u(2), u(3)] as const;
const items = (from: number, ...texts: string[]) => texts.map((text, index) => ({ id: u(from + index), text }));
const image = { kind: "image" as const, imageAssetId: u(901) };
const audioAssetId = u(900);

/** Zadania jednej sesji: po błędnej odpowiedzi „Dalej” pokazuje następne, więc okno otwiera stronę raz na sesję. */
const READER: Record<string, TaskDto["prompt"]> = {
  reading: { kind: "reading", text: "hippopotamus", options: items(100, "królik", "chomik", "papuga", "żółw") },
  "reading, long answers": { kind: "reading", text: "computer room", options: items(100, "pracownia komputerowa", "sala gimnastyczna", "pokój nauczycielski", "biblioteka szkolna") },
  listening: { kind: "listening", audioAssetId, options: items(100, "pies", "kot", "rybka", "koń") },
  "the word for a picture": { kind: "picture_recognition", visual: image, source: "hipopotam", options: items(100, "hippopotamus", "crocodile", "rhinoceros", "giraffe") },
  recall: { kind: "recall", prompt: "pracownia komputerowa" },
  letters: { kind: "letter_completion", prompt: "hipopotam", fragment: "h_pp_pot_mus" },
  "lesson choice": { kind: "lesson_choice", instructionPl: "Wybierz poprawną formę czasownika w zdaniu.", stem: "My sister and her best friend ___ to the swimming pool every Saturday morning.", options: items(100, "go", "goes", "is going", "are go"), contentLocale: "en-GB" },
  "lesson listening": { kind: "lesson_listen_choice", stem: "She ___ milk every morning.", options: items(100, "drink", "drinks", "drinking"), contentLocale: "en-GB" },
  "lesson question": { kind: "lesson_short_answer", question: "Does your sister play football with her friends after school?", options: items(100, "Yes, she does.", "Yes, she do.", "Yes, she is.") },
  "story question": { kind: "lesson_story_question", question: "Dlaczego Kuba nie pojechał w sobotę rowerem do szkoły?", options: items(100, "Bo padał deszcz.", "Bo zepsuł mu się rower.", "Bo był chory."),
    story: { sentences: ["Kuba ma nowy rower.", "W piątek jechał do szkoły przez park.", "Koło wpadło w dziurę i pękła opona.", "W sobotę poszedł do szkoły pieszo."] } },
  notice: { kind: "lesson_notice", instructionPl: "Dotknij czasownika z końcówką -s.", segments: [items(100, "My", "sister", "plays", "football", "every", "day")] },
  sentence: { kind: "lesson_error_fix", instructionPl: "Popraw błąd w zdaniu.", statement: "My brother play football with his friends in the park every day." },
  order: { kind: "lesson_order", instructionPl: "Ułóż zdanie z podanych słów.", items: items(100, "swimming", "My", "sister", "goes", "with", "her", "friends", "every", "Saturday") },
  keywords: { kind: "lesson_keywords", instructionPl: "Wybierz pojęcia.", prompt: "Czym pająk różni się od owada?", options: items(100, "osiem nóg", "ogród", "czułki", "kolor"), minSelected: 2, maxSelected: 3 },
  gaps: { kind: "lesson_cloze", instructionPl: "Uzupełnij tekst. Wybierz słowo do każdej luki.", contentLocale: "pl-PL",
    segments: [{ text: "Pająk ma " }, { gapId: u(110) }, { text: " nóg, a owad ma ich " }, { gapId: u(111) }, { text: "." }], words: items(100, "sześć", "osiem", "dwie") },
  groups: { kind: "lesson_group", instructionPl: "Pogrupuj zwierzęta.", contentLocale: "pl-PL", groups: items(110, "owady", "pajęczaki", "ssaki"), items: items(100, "mucha", "krzyżak", "pszczoła", "kleszcz", "nietoperz", "jeż") },
  // Na telefonie bez zwierzaka: obok niego polecenie miałoby o wiersz więcej.
  "instruction of 95 characters": { kind: "lesson_choice", instructionPl: "Przeczytaj uważnie całe zdanie i wybierz tę formę czasownika, która pasuje do osoby i do czasu.", stem: "My sister ___ to the pool.", options: items(100, "go", "goes", "is going", "are go"), contentLocale: "en-GB" },
  // Ostatnie: bez odpowiedzi.
  pairs: { kind: "lesson_match", instructionPl: "Połącz w pary.", left: items(100, "dog", "cat", "fox", "owl"), right: items(110, "kot", "pies", "lis", "sowa") },
};
/** Dziecko, które nie czyta: obok polecenia stoi „?”, a przy słuchaniu także głośnik. */
const NON_READER: Record<string, TaskDto["prompt"]> = {
  "listening to pictures": { kind: "picture_listening", audioAssetId, options: ["#ffff00", "#ff00ff", "#00ffff", "#ff8800"].map((color, index) => ({ id: u(100 + index), labelPl: `Kolor ${index + 1}`, visual: { kind: "color", color } })) },
  "naming a picture": { kind: "picture_recognition", visual: image, source: "banan", options: items(100, "apple", "banana", "pear", "orange") },
  "new picture": { kind: "picture_exposure", visual: image, audioAssetId },
};
const MICROPHONE: Record<string, TaskDto["prompt"]> = {
  "saying a picture": { kind: "picture_recall", visual: image },
  speaking: { kind: "speech", text: "caterpillar", audioAssetId, imageAssetId: u(901), visualType: "image" },
};
const MOCK_TEST = { reading: READER.reading!, recall: READER.recall!, "lesson choice": READER["lesson choice"]! };

const exerciseType = (kind: TaskDto["prompt"]["kind"]) => ({ picture_listening: "listening", picture_exposure: "exposure", picture_recall: "recall" } as Partial<Record<string, TaskDto["exerciseType"]>>)[kind] ?? kind as TaskDto["exerciseType"];

async function open(page: Page, prompts: Record<string, TaskDto["prompt"]>, session: Partial<KidUiFixture["session"]> = {}): Promise<void> {
  const tasks = Object.values(prompts).map((prompt, index): TaskDto => ({ taskId: u(10 + index), sessionId, ordinal: index, exerciseType: exerciseType(prompt.kind), direction: null, state: "issued", prompt, remainingAssessed: 5 }));
  const attempts = tasks.map(({ taskId, prompt }, index): AttemptDto => ({
    attemptId: u(50 + index), taskId, state: "completed", modality: "options" in prompt && prompt.kind !== "lesson_keywords" ? "choice" : "text",
    feedback: session.mode === "mock_test" ? null : { kind: "incorrect", correctText: "options" in prompt && "text" in prompt.options[1]! ? prompt.options[1].text : "odpowiedź", ...(prompt.kind === "lesson_choice" ? { hintPl: "Przy dwóch osobach czasownik nie ma końcówki -s." } : {}) },
    taskState: "answered", stepId: `s${index}`, receivedAt: "2026-12-23T10:00:01.000Z", completedAt: "2026-12-23T10:00:02.000Z",
  }));
  const listenChoice = tasks.find(({ prompt }) => prompt.kind === "lesson_listen_choice");
  const canRead = session.canRead ?? true;
  await installKidUiFixture(page, {
    profiles: [{ childId, displayName: "Ola", avatarKey: "fox", recordingMode: "toggle", canRead }],
    decks: [{ deckId, title: "Zestaw", itemCount: 12, independentlyRecalledCount: 5, testDate: null, recommended: true, mockTestAvailable: session.mode === "mock_test", activeSession: null }],
    session: { mode: "training", sessionId, childId, deckId, deckVersionId: u(5), policyId: "default", microphoneEnabled: false, canRead, state: "active", taskBudget: 30, tasksIssued: 1, assessedTasksIssued: 1,
      startedAt: "2026-12-23T10:00:00.000Z", resumed: false, ...session },
    tasks, attempts, uiAudio: { ready: true, assets: {} },
    ...(listenChoice ? { disclosure: { taskId: listenChoice.taskId, stepId: "d1", kind: "audio" as const, reveal: null, audioAssetId } } : {}),
  });
  await page.goto("/");
  await page.getByTestId("kid-profile").click();
  if (session.mode === "mock_test") {
    await page.getByTestId("kid-mock-start").click();
    await page.getByTestId("kid-mock-confirm").click();
  } else await page.getByTestId("kid-deck").click();
}

/** Co jest całe w oknie i o ile px da się przewinąć ekran; `places` to miejsca odpowiedzi. Z `fromTop` od początku ekranu. */
async function measure(page: Page, fromTop = false) {
  await nextFrames(page);
  return page.evaluate((fromTop) => {
    const dock = document.querySelector("[data-testid='kid-feedback-dock']")?.getBoundingClientRect();
    const scrollers = [...document.querySelectorAll<HTMLElement>(".kid-page, .kid-exercise-frame, .kid-material")].filter((node) => getComputedStyle(node).overflowY !== "visible");
    if (fromTop) for (const node of [document.documentElement, ...scrollers]) node.scrollTop = 0;
    const parts = [...document.querySelectorAll<HTMLElement>(".kid-exercise-frame :is(button, input, textarea, .kid-word, .kid-source, .kid-lesson-stem, .kid-lesson-source, .kid-illustration, .kid-record-status)")]
      .filter((node) => node.closest("[data-testid='kid-instruction'], .kid-visually-hidden") === null && node.getBoundingClientRect().height > 1);
    const scrolled = window.scrollY + scrollers.reduce((sum, node) => sum + node.scrollTop, 0);
    const seen = new Map<string, number>();
    const cut: string[] = [], places: number[][] = [];
    for (const node of parts) {
      const type = (node.dataset.testid ?? node.className.split(" ")[0]!).replace("kid-", "");
      const nth = (seen.get(type) ?? 0) + 1;
      seen.set(type, nth);
      const rect = node.getBoundingClientRect();
      const inDock = node.closest("[data-testid='kid-feedback-dock']") !== null;
      const whole = rect.top >= -1 && rect.bottom <= innerHeight + 1 && rect.left >= -1 && rect.right <= innerWidth + 1
        && scrollers.every((box) => !box.contains(node) || (rect.top >= box.getBoundingClientRect().top - 1 && rect.bottom <= box.getBoundingClientRect().bottom + 1))
        && (inDock || dock === undefined || rect.bottom <= dock.top + 1 || rect.top >= dock.bottom - 1);
      if (!whole) cut.push(`${type} ${nth}`);
      if (!inDock && node.matches("[data-testid='kid-option'], [data-testid='kid-lesson-notice-word'], input, textarea")) places.push([rect.left, rect.top + scrolled, rect.width, rect.height].map(Math.round));
    }
    return { cut, places, scroll: Math.round(scrollers.reduce((sum, node) => sum + Math.max(0, node.scrollHeight - node.clientHeight), 0)) };
  }, fromTop);
}

/** Błędna (dowolna) odpowiedź na pokazane zadanie. */
async function answer(page: Page, prompt: TaskDto["prompt"]): Promise<void> {
  const clickAll = async (testId: string) => { for (let left = await page.getByTestId(testId).count(); left > 0; left -= 1) await page.getByTestId(testId).first().click(); };
  switch (prompt.kind) {
    case "lesson_notice": return page.getByTestId("kid-lesson-notice-word").first().click();
    case "lesson_order": await clickAll("kid-lesson-order-block"); break;
    case "lesson_cloze": for (const _ of [0, 1]) await page.getByTestId("kid-lesson-cloze-option").first().click(); break;
    case "lesson_keywords": for (const nth of [0, 1]) await page.getByTestId("kid-option").nth(nth).click(); break;
    case "lesson_group":
      for (const _ of prompt.items) {
        await page.getByTestId("kid-lesson-group-item").first().click();
        await page.getByTestId("kid-lesson-group-target").first().click();
      }
      break;
    default:
      if ("options" in prompt) return page.getByTestId("kid-option").first().click();
      for (const field of await page.getByRole("textbox").all()) await field.fill("a");
  }
  await page.locator("[data-testid='kid-submit'], [data-testid='kid-lesson-check']").click();
}

interface Baseline {
  /** O ile px da się przewinąć ekran: przed odpowiedzią i po błędzie. */
  scroll?: [number, number];
  /** Co nie jest całe w oknie: przed odpowiedzią i po błędzie. */
  cut?: string[];
  cutAfter?: string[];
  /** O ile px wynik przesuwa odpowiedzi. */
  moves?: number;
}

/** Zmierzone na 438fc742, przed zwierzakiem i dymkiem. Zadanie bez wpisu: wszystko całe, nic się nie przewija ani nie przesuwa. */
const BASELINE: Record<string, Record<string, Baseline>> = {
  "390x844": {
    sentence: { moves: 2 },
  },
  "390x664": {
    "reading, long answers": { scroll: [0, 25], cutAfter: ["option 4"] },
    "the word for a picture": { scroll: [0, 17], cutAfter: ["option 3", "option 4"] },
    "lesson choice": { scroll: [0, 102], cutAfter: ["option 3", "option 4"] },
    "story question": { scroll: [0, 84] },
    sentence: { moves: 2 },
    groups: { scroll: [0, 98], cutAfter: ["lesson-group-target 1", "lesson-group-member 1", "lesson-group-member 2", "lesson-group-member 3"] },
    "instruction of 95 characters": { scroll: [0, 51], cutAfter: ["option 4"] },
    "non-reader: listening to pictures": { moves: 35 },
    "non-reader: naming a picture": { scroll: [0, 17], cutAfter: ["option 3", "option 4"] },
    "microphone: saying a picture": { scroll: [35, 0], cut: ["record-status 1"] },
  },
  "360x640": {
    "reading, long answers": { scroll: [0, 45], cutAfter: ["option 4"] },
    "the word for a picture": { scroll: [0, 56], cutAfter: ["option 1", "option 2", "option 3", "option 4"] },
    "lesson choice": { scroll: [0, 126], cutAfter: ["option 3", "option 4"] },
    "lesson question": { scroll: [0, 152] },
    "story question": { scroll: [0, 136] },
    sentence: { moves: 2 },
    groups: { scroll: [12, 102], cut: ["lesson-group-item 4", "lesson-group-item 5", "lesson-group-item 6"], cutAfter: ["lesson-group-target 1", "lesson-group-member 1", "lesson-group-member 2", "lesson-group-member 3"] },
    "instruction of 95 characters": { scroll: [0, 75], cutAfter: ["option 3", "option 4"] },
    "non-reader: listening to pictures": { moves: 32 },
    "non-reader: naming a picture": { scroll: [0, 35], cutAfter: ["option 3", "option 4"] },
    "microphone: saying a picture": { scroll: [50, 0], cut: ["record-status 1"] },
  },
  "360x740": {
    "lesson choice": { scroll: [0, 34], cutAfter: ["option 4"] },
    "story question": { scroll: [0, 44] },
    sentence: { moves: 2 },
  },
  "320x640": {
    "reading, long answers": { scroll: [0, 57], cutAfter: ["option 4"] },
    "the word for a picture": { scroll: [10, 141], cut: ["option 4"], cutAfter: ["option 2", "option 3", "option 4"] },
    "lesson choice": { scroll: [0, 182], cutAfter: ["option 2", "option 3", "option 4"] },
    "lesson question": { scroll: [0, 150] },
    "story question": { scroll: [0, 179] },
    sentence: { moves: 2 },
    groups: { scroll: [76, 156], cut: ["lesson-group-item 3", "lesson-group-item 4", "lesson-group-item 5", "lesson-group-item 6"], cutAfter: ["lesson-group-target 1", "lesson-group-member 1", "lesson-group-member 2", "lesson-group-member 3", "lesson-group-member 4"] },
    "instruction of 95 characters": { scroll: [0, 117], cutAfter: ["option 3", "option 4"] },
    "non-reader: listening to pictures": { moves: 23 },
    "non-reader: naming a picture": { scroll: [0, 56], cutAfter: ["option 1", "option 2", "option 3", "option 4"] },
    "microphone: saying a picture": { scroll: [50, 0], cut: ["record-status 1"] },
  },
  "844x390": {
    reading: { scroll: [72, 230], cut: ["option 3", "option 4"], cutAfter: ["word 1", "option 1"], moves: 12 },
    "reading, long answers": { scroll: [72, 230], cut: ["option 3", "option 4"], cutAfter: ["word 1", "option 1"], moves: 12 },
    listening: { scroll: [4, 171], cutAfter: ["option 1"], moves: 4 },
    "the word for a picture": { scroll: [0, 15] },
    recall: { scroll: [0, 75] },
    letters: { scroll: [0, 75] },
    "lesson choice": { scroll: [86, 252], cut: ["option 3", "option 4"], cutAfter: ["lesson-stem 1", "option 1"], moves: 12 },
    "lesson listening": { scroll: [0, 128], moves: 12 },
    "lesson question": { scroll: [0, 110] },
    "story question": { scroll: [135, 270], cutAfter: ["option 1", "option 2"], moves: 4 },
    notice: { scroll: [0, 48] },
    sentence: { scroll: [0, 66], moves: 32 },
    order: { scroll: [62, 104], cut: ["lesson-check 1"] },
    keywords: { scroll: [35, 132], cut: ["lesson-check 1"] },
    gaps: { scroll: [5, 54], cut: ["lesson-check 1"] },
    groups: { scroll: [191, 361], cut: ["lesson-group-item 1", "lesson-group-item 2", "lesson-group-item 3", "lesson-group-item 4", "lesson-group-item 5", "lesson-group-item 6", "lesson-check 1"], cutAfter: ["lesson-group-target 1", "lesson-group-member 1", "lesson-group-member 2", "lesson-group-member 3", "lesson-group-member 4", "lesson-group-target 2"] },
    "instruction of 95 characters": { scroll: [51, 217], cut: ["option 4"], cutAfter: ["lesson-stem 1", "option 1"], moves: 12 },
    pairs: { scroll: [141, 0], cut: ["lesson-match-left 4", "lesson-match-right 4", "lesson-check 1"] },
    "non-reader: listening to pictures": { scroll: [0, 12], moves: 4 },
    "non-reader: naming a picture": { scroll: [0, 15] },
    "mock test: reading": { scroll: [92, 0], cut: ["option 3", "option 4"] },
    "mock test: lesson choice": { scroll: [106, 0], cut: ["option 3", "option 4"] },
    "microphone: speaking": { scroll: [64, 0] },
  },
  "740x360": {
    reading: { scroll: [102, 260], cut: ["option 3", "option 4"], cutAfter: ["word 1", "option 1"], moves: 12 },
    "reading, long answers": { scroll: [102, 260], cut: ["option 3", "option 4"], cutAfter: ["word 1", "option 1"], moves: 12 },
    listening: { scroll: [34, 201], cut: ["option 4"], cutAfter: ["option 1"], moves: 4 },
    "the word for a picture": { scroll: [0, 45] },
    recall: { scroll: [0, 105] },
    letters: { scroll: [0, 105] },
    "lesson choice": { scroll: [116, 282], cut: ["option 3", "option 4"], cutAfter: ["lesson-stem 1", "option 1"], moves: 12 },
    "lesson listening": { scroll: [23, 158], cut: ["option 3"], moves: 12 },
    "lesson question": { scroll: [0, 140] },
    "story question": { scroll: [165, 300], cutAfter: ["option 1", "option 2", "option 3"], moves: 4 },
    notice: { scroll: [0, 78] },
    sentence: { scroll: [30, 96], cut: ["lesson-check 1", "not-remember 1"], moves: 32 },
    order: { scroll: [92, 134], cut: ["lesson-order-block 7", "lesson-order-block 8", "lesson-order-block 9", "lesson-check 1"] },
    keywords: { scroll: [65, 162], cut: ["lesson-check 1"] },
    gaps: { scroll: [35, 84], cut: ["lesson-check 1"] },
    groups: { scroll: [221, 391], cut: ["lesson-group-item 1", "lesson-group-item 2", "lesson-group-item 3", "lesson-group-item 4", "lesson-group-item 5", "lesson-group-item 6", "lesson-check 1"], cutAfter: ["lesson-group-target 1", "lesson-group-member 1", "lesson-group-member 2", "lesson-group-member 3", "lesson-group-member 4", "lesson-group-member 5", "lesson-group-member 6", "lesson-group-target 2"] },
    "instruction of 95 characters": { scroll: [81, 247], cut: ["option 3", "option 4"], cutAfter: ["lesson-stem 1", "option 1"], moves: 12 },
    pairs: { scroll: [171, 0], cut: ["lesson-match-left 4", "lesson-match-right 4", "lesson-check 1"] },
    "non-reader: listening to pictures": { scroll: [0, 42], moves: 4 },
    "non-reader: naming a picture": { scroll: [0, 45] },
    "mock test: reading": { scroll: [122, 0], cut: ["option 3", "option 4"] },
    "mock test: recall": { scroll: [4, 0] },
    "mock test: lesson choice": { scroll: [136, 0], cut: ["option 2", "option 3", "option 4"] },
    "microphone: speaking": { scroll: [88, 0] },
  },
  "667x375": {
    reading: { scroll: [87, 245], cut: ["option 3", "option 4"], cutAfter: ["word 1", "option 1"], moves: 12 },
    "reading, long answers": { scroll: [87, 245], cut: ["option 3", "option 4"], cutAfter: ["word 1", "option 1"], moves: 12 },
    listening: { scroll: [19, 186], cut: ["option 4"], cutAfter: ["option 1"], moves: 4 },
    "the word for a picture": { scroll: [0, 30] },
    recall: { scroll: [0, 90] },
    letters: { scroll: [0, 90] },
    "lesson choice": { scroll: [101, 267], cut: ["option 3", "option 4"], cutAfter: ["lesson-stem 1", "option 1"], moves: 12 },
    "lesson listening": { scroll: [8, 143], moves: 12 },
    "lesson question": { scroll: [0, 125] },
    "story question": { scroll: [150, 285], cutAfter: ["option 1", "option 2", "option 3"], moves: 4 },
    notice: { scroll: [0, 63] },
    sentence: { scroll: [15, 81], cut: ["lesson-check 1", "not-remember 1"], moves: 32 },
    order: { scroll: [77, 119], cut: ["lesson-check 1"] },
    keywords: { scroll: [50, 147], cut: ["lesson-check 1"] },
    gaps: { scroll: [20, 69], cut: ["lesson-check 1"] },
    groups: { scroll: [206, 376], cut: ["lesson-group-item 1", "lesson-group-item 2", "lesson-group-item 3", "lesson-group-item 4", "lesson-group-item 5", "lesson-group-item 6", "lesson-check 1"], cutAfter: ["lesson-group-target 1", "lesson-group-member 1", "lesson-group-member 2", "lesson-group-member 3", "lesson-group-member 4", "lesson-group-member 5", "lesson-group-member 6", "lesson-group-target 2"] },
    "instruction of 95 characters": { scroll: [66, 232], cut: ["option 4"], cutAfter: ["lesson-stem 1", "option 1"], moves: 12 },
    pairs: { scroll: [156, 0], cut: ["lesson-match-left 4", "lesson-match-right 4", "lesson-check 1"] },
    "non-reader: listening to pictures": { scroll: [0, 27], moves: 4 },
    "non-reader: naming a picture": { scroll: [0, 30] },
    "mock test: reading": { scroll: [107, 0], cut: ["option 3", "option 4"] },
    "mock test: lesson choice": { scroll: [121, 0], cut: ["option 3", "option 4"] },
    "microphone: speaking": { scroll: [76, 0] },
  },
  "768x1024": {},
  "1024x768": {
    "non-reader: listening to pictures": { moves: 10 },
  },
  "1280x800": {
    reading: { moves: 23 },
    "reading, long answers": { moves: 23 },
    "lesson choice": { moves: 12 },
    "story question": { moves: 22 },
    "non-reader: listening to pictures": { moves: 10 },
  },
};

/** Co najmniej: rozmiar tekstu polecenia, słowa albo zdania i odpowiedzi oraz wysokość odpowiedzi, w px (spec §2). 0: nie ma takiego elementu. */
const SIZES: Record<string, Record<string, [instruction: number, word: number, answer: number, height: number]>> = {
  "390x664": { reading: [16, 40, 22, 56], "lesson listening": [16, 26, 22, 48] },
  "390x844": {
    reading: [19, 46, 22, 100], "reading, long answers": [19, 46, 22, 60], listening: [19, 0, 22, 100], "the word for a picture": [19, 0, 16, 60],
    recall: [19, 40, 26, 60], "lesson choice": [19, 24, 22, 60], "lesson listening": [19, 26, 22, 60], "lesson question": [19, 0, 22, 60], sentence: [19, 24, 22, 100],
    "microphone: speaking": [19, 46, 0, 0], "mock test: reading": [19, 46, 22, 100],
  },
  "768x1024": {
    reading: [24, 56, 28, 112], "reading, long answers": [24, 56, 28, 72], listening: [24, 0, 28, 112], "the word for a picture": [24, 0, 24, 72],
    recall: [24, 48, 28, 72], "lesson choice": [24, 28, 28, 72], "lesson listening": [24, 34, 28, 72], "lesson question": [24, 0, 28, 72], sentence: [24, 28, 24, 100],
    notice: [24, 0, 24, 56], order: [24, 0, 24, 56], gaps: [24, 0, 24, 48], groups: [24, 0, 24, 56], pairs: [24, 0, 22, 56], keywords: [24, 28, 24, 64],
    "microphone: speaking": [24, 56, 0, 0], "mock test: reading": [24, 56, 28, 112],
  },
  "1024x768": {
    reading: [24, 56, 28, 112], "reading, long answers": [24, 48, 24, 60], listening: [24, 0, 28, 112], "the word for a picture": [24, 0, 24, 64],
    recall: [24, 48, 28, 72], "lesson choice": [24, 28, 24, 56], "lesson listening": [24, 28, 24, 56], "lesson question": [24, 0, 24, 56], sentence: [24, 28, 24, 100],
    notice: [24, 0, 24, 56], order: [24, 0, 24, 56], gaps: [24, 0, 24, 48], groups: [24, 0, 20, 56], pairs: [24, 0, 22, 56], keywords: [24, 28, 24, 64],
    "microphone: speaking": [24, 48, 0, 0], "mock test: reading": [24, 56, 28, 112],
  },
};
const sizes = (page: Page) => page.evaluate(() => {
  const of = (selector: string) => document.querySelector<HTMLElement>(`.kid-exercise-frame ${selector}`);
  const font = (node: HTMLElement | null) => node === null ? 0 : Number.parseFloat(getComputedStyle(node).fontSize);
  const answer = of(".kid-material :is([data-testid='kid-option'], [data-testid='kid-lesson-notice-word'], .kid-lesson-block, input, textarea)");
  return [font(of("[data-testid='kid-instruction-text']")), font(of(":is(.kid-word, .kid-source, .kid-lesson-stem, .kid-lesson-source)")), font(answer), answer?.offsetHeight ?? 0];
});

for (const [size, baseline] of Object.entries(BASELINE)) test.describe(size, () => {
  const [width, height] = size.split("x").map(Number) as [number, number];
  const touch = width !== 1280;
  test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });

  test(`what was whole in the window stays whole (${size})`, async ({ page }) => {
    const walk = async (prefix: string, prompts: Record<string, TaskDto["prompt"]>, session: Partial<KidUiFixture["session"]> = {}) => {
      await open(page, prompts, session);
      for (const [index, [name, prompt]] of Object.entries(prompts).entries()) {
        await expect(page.locator(`main[data-task-id='${u(10 + index)}'] [data-prompt-kind='${prompt.kind}']`)).toBeVisible();
        if (prompt.kind.includes("listen")) await expect(page.getByTestId("kid-option").first()).toBeEnabled();
        if (index === 0) await page.evaluate(async () => { await document.fonts.ready; });
        const was = baseline[`${prefix}${name}`] ?? {};
        const check = (state: string, now: Awaited<ReturnType<typeof measure>>, scroll = 0, cut: string[] = []) => {
          expect.soft(now.cut.filter((part) => !cut.includes(part)), `${prefix}${name}, ${state}: no longer whole`).toEqual([]);
          expect.soft(now.scroll, `${prefix}${name}, ${state}: scrolls further`).toBeLessThanOrEqual(scroll + 8);
        };
        const before = await measure(page, true);
        check("question", before, was.scroll?.[0], was.cut);
        const least = SIZES[size]?.[`${prefix}${name}`];
        if (least) for (const [index, px] of (await sizes(page)).entries()) expect.soft(px, `${prefix}${name}: ${["instruction", "word", "answer", "answer height"][index]}`).toBeGreaterThanOrEqual(least[index]!);
        if (index === Object.keys(prompts).length - 1) return;
        await answer(page, prompt);
        if (session.mode === "mock_test") continue;
        await page.getByTestId("kid-feedback-dock").waitFor();
        const after = await measure(page);
        check("wrong answer", after, was.scroll?.[1], was.cutAfter);
        const shift = Math.max(0, ...after.places.flatMap((place, option) => place.map((edge, side) => Math.abs(edge - before.places[option]![side]!))));
        expect.soft(shift, `${prefix}${name}: the result moves the answers`).toBeLessThanOrEqual((was.moves ?? 0) + 1);
        await page.getByTestId("kid-next").click();
      }
    };
    await walk("", READER);
    await walk("non-reader: ", NON_READER, { canRead: false, vocabularyFormat: "picture" });
    await walk("mock test: ", MOCK_TEST, { mode: "mock_test" });
    await installFakeMicrophone(page, { permission: "prompt" });
    for (const [name, prompt] of Object.entries(MICROPHONE)) await walk("microphone: ", { [name]: prompt }, { microphoneEnabled: true });
  });
});
