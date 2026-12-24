import type { UiAudioAnyKey, UiAudioCatalogDto, UiAudioKey } from "@learning/contracts";
import type { AudioPlaybackOptions, AudioPlayer } from "../media/platform";

/** Serializuje krótkie, stałe instrukcje interfejsu; stop unieważnia też kolejkę. */
export function createGuidanceAudio(
  catalog: UiAudioCatalogDto,
  player: AudioPlayer,
  mediaUrl: (assetId: string) => string,
): { has(key: UiAudioAnyKey): boolean; url(key: UiAudioAnyKey): string | null; play(key: UiAudioAnyKey, onStarted?: () => void, options?: AudioPlaybackOptions): Promise<void>; stop(): void } {
  let generation = 0;
  let queue: Promise<void> = Promise.resolve();
  const assetOf = (key: UiAudioAnyKey): string | undefined => {
    if (!catalog.ready) return undefined;
    // Zanim worker nagra nowe zdanie, gra dotychczasowe: „Co to za słowo?” i zwykłe pożegnanie.
    return catalog.assets[key as UiAudioKey] ?? catalog.extraAssets?.[key]
      ?? (key === "recall_question" ? catalog.assets.recall : key === "summary_all_done" ? catalog.assets.summary : undefined);
  };
  return {
    has: (key) => assetOf(key) !== undefined,
    url: (key) => {
      const assetId = assetOf(key);
      return assetId === undefined ? null : mediaUrl(assetId);
    },
    play(key, onStarted, options) {
      const ticket = generation;
      const assetId = assetOf(key);
      if (!assetId) return Promise.reject(new Error("UI audio unavailable"));
      const playback = queue.then(async () => {
        if (ticket !== generation) return;
        await player.play(mediaUrl(assetId), onStarted, options);
      });
      queue = playback.catch(() => undefined);
      return playback;
    },
    stop() {
      generation += 1;
      queue = Promise.resolve();
      player.stop();
    },
  };
}
