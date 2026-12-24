import { describe, expect, it } from "vitest";
import { messages, UiAudioExtraKeySchema, UiAudioKeySchema } from "@learning/contracts";
import { isUiAudioAssetMetadata, UI_AUDIO_EXTRA_TEXTS, UI_AUDIO_STYLES, UI_AUDIO_TEXTS } from "./ui-audio-catalog";

describe("katalog stałych wskazówek audio", () => {
  it("ma polski, niepersonalizowany tekst dla każdego z 17 kluczy", () => {
    expect(Object.keys(UI_AUDIO_TEXTS)).toHaveLength(17);
    expect(Object.keys(UI_AUDIO_TEXTS).sort()).toEqual([...UiAudioKeySchema.options].sort());
    expect(UI_AUDIO_TEXTS).toEqual(messages.uiAudio);
    for (const text of Object.values(UI_AUDIO_TEXTS)) {
      expect(text).toBeTruthy();
      expect(text).not.toMatch(/\b(?:Ala|Szymek|Krzyś)\b/);
    }
  });

  it("przypisuje styl wypowiedzi każdemu z kluczy", () => {
    expect(Object.keys(UI_AUDIO_STYLES).sort()).toEqual([...UiAudioKeySchema.options, ...UiAudioExtraKeySchema.options].sort());
    expect(UI_AUDIO_STYLES.correct).toBe("ui_praise");
    expect(UI_AUDIO_STYLES.summary).toBe("ui_closing");
  });

  it("dodatkowe nagrania mówią to samo, co widać na ekranie, i są rozpoznawane jak pozostałe", () => {
    expect(UI_AUDIO_EXTRA_TEXTS).toEqual({
      recognition: "Które słowo pasuje do obrazka?",
      end_question: "Kończymy na dziś?",
      ask_parent_deck: "Poproś rodzica o zestaw do nauki.",
      recall_question: "Jak jest po angielsku?",
      end_set_question: "Kończymy ten zestaw?",
      summary_all_done: "Wszystkie zadania zrobione!",
    });
    expect(isUiAudioAssetMetadata({
      purpose: "kid_ui_guidance", uiAudioKey: "end_question", text: UI_AUDIO_EXTRA_TEXTS.end_question,
      locale: "pl-PL", voice: "alloy", format: "mp3",
    })).toBe(true);
  });

  it("rozpoznaje tylko metadane UI z kluczem i stałym polskim TTS", () => {
    expect(isUiAudioAssetMetadata({
      purpose: "kid_ui_guidance", uiAudioKey: "summary", text: UI_AUDIO_TEXTS.summary,
      locale: "pl-PL", voice: "alloy", format: "mp3",
    })).toBe(true);
    expect(isUiAudioAssetMetadata({
      purpose: "kid_ui_guidance", uiAudioKey: "summary", text: UI_AUDIO_TEXTS.summary,
      locale: "pl-PL", voice: "Kore", format: "wav", instructions: "Mów po polsku.",
    })).toBe(true);
    expect(isUiAudioAssetMetadata({
      purpose: "kid_ui_guidance", uiAudioKey: "summary", text: UI_AUDIO_TEXTS.summary,
      locale: "pl-PL", voice: "Kore", format: "ogg",
    })).toBe(false);
    expect(isUiAudioAssetMetadata({
      purpose: "kid_ui_guidance", uiAudioKey: "summary", text: UI_AUDIO_TEXTS.summary,
      locale: "pl-PL", voice: "Kore", format: "wav", instructions: 7,
    })).toBe(false);
    expect(isUiAudioAssetMetadata({ purpose: "kid_ui_guidance", uiAudioKey: "unknown" })).toBe(false);
    expect(isUiAudioAssetMetadata({ purpose: "lesson", uiAudioKey: "summary" })).toBe(false);
  });
});
