import { messages, UiAudioAnyKeySchema, type UiAudioAnyKey, type UiAudioExtraKey, type UiAudioKey } from "@learning/contracts";

import type { TtsRoleStyle } from "./tts-style";

export const UI_AUDIO_TEXTS = messages.uiAudio satisfies Record<UiAudioKey, string>;

/** Teksty wprost z ekranu: głos i napis nie mogą się rozjechać. */
export const UI_AUDIO_EXTRA_TEXTS = {
  recognition: messages.kid.instructionPictureRecognition,
  end_question: messages.kid.endConfirmTitle,
  ask_parent_deck: messages.kid.noDecksAskParent,
  recall_question: messages.kid.instructionRecall,
  end_set_question: messages.kid.endConfirmSetTitle,
  summary_all_done: messages.kid.summaryAllDone,
} satisfies Record<UiAudioExtraKey, string>;

export const UI_AUDIO_ALL_TEXTS: Record<UiAudioAnyKey, string> = { ...UI_AUDIO_TEXTS, ...UI_AUDIO_EXTRA_TEXTS };

/** Styl wypowiedzi komunikatu; klucz bez stylu nie przejdzie typecheck. Nie trafia do kontraktów ani metadanych zasobu. */
export const UI_AUDIO_STYLES = {
  correct: "ui_praise",
  partial: "ui_gentle",
  incorrect: "ui_gentle",
  unevaluated: "ui_gentle",
  skip: "ui_gentle",
  dont_remember: "ui_gentle",
  retry: "ui_gentle",
  mic_unavailable: "ui_gentle",
  audio_unavailable: "ui_gentle",
  profile_select: "ui_guidance",
  deck_select: "ui_guidance",
  exposure: "ui_guidance",
  listening: "ui_guidance",
  speech: "ui_guidance",
  recall: "ui_guidance",
  end: "ui_closing",
  summary: "ui_closing",
  recognition: "ui_guidance",
  end_question: "ui_closing",
  ask_parent_deck: "ui_guidance",
  recall_question: "ui_guidance",
  end_set_question: "ui_closing",
  summary_all_done: "ui_closing",
} satisfies Record<UiAudioAnyKey, TtsRoleStyle>;

export function isUiAudioAssetMetadata(value: unknown): value is {
  purpose: "kid_ui_guidance";
  uiAudioKey: UiAudioAnyKey;
  text: string;
  locale: "pl-PL";
  voice: string;
  format: "mp3" | "wav";
  instructions?: string;
} {
  if (typeof value !== "object" || value === null) return false;
  const metadata = value as Record<string, unknown>;
  const parsedKey = UiAudioAnyKeySchema.safeParse(metadata.uiAudioKey);
  return metadata.purpose === "kid_ui_guidance"
    && parsedKey.success
    && metadata.text === UI_AUDIO_ALL_TEXTS[parsedKey.data]
    && typeof metadata.text === "string"
    && metadata.locale === "pl-PL"
    && typeof metadata.voice === "string"
    && (metadata.format === "mp3" || metadata.format === "wav")
    && (metadata.instructions === undefined || typeof metadata.instructions === "string");
}
