import { z } from "zod";

export const UiAudioKeySchema = z.enum([
  "profile_select",
  "deck_select",
  "exposure",
  "listening",
  "speech",
  "recall",
  "correct",
  "partial",
  "incorrect",
  "unevaluated",
  "skip",
  "dont_remember",
  "end",
  "retry",
  "mic_unavailable",
  "audio_unavailable",
  "summary",
]);
export type UiAudioKey = z.infer<typeof UiAudioKeySchema>;

/** Nagrania dodane po pierwszym wdrożeniu: ich brak nie odbiera głosu ani nie blokuje startu nauki. */
export const UiAudioExtraKeySchema = z.enum(["recognition", "end_question", "ask_parent_deck", "recall_question", "end_set_question", "summary_all_done"]);
export type UiAudioExtraKey = z.infer<typeof UiAudioExtraKeySchema>;
/** Każdy klucz, który klient może zagrać, a worker nagrać. */
export const UiAudioAnyKeySchema = z.enum([...UiAudioKeySchema.options, ...UiAudioExtraKeySchema.options]);
export type UiAudioAnyKey = z.infer<typeof UiAudioAnyKeySchema>;

export const UiAudioCatalogDtoSchema = z.object({
  ready: z.boolean(),
  assets: z.partialRecord(UiAudioKeySchema, z.uuid()),
  // Osobno od `assets`, bo tamten schemat odrzuca nieznany klucz i otwarta karta sprzed wdrożenia
  // straciłaby cały głos. Zwykły napis jako klucz: ta karta przetrwa tak samo następny dodany klucz.
  extraAssets: z.record(z.string(), z.uuid()).optional(),
});
export type UiAudioCatalogDto = z.infer<typeof UiAudioCatalogDtoSchema>;
