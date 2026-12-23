import type { TaskPrompt } from "@learning/contracts";

/** Język słów, których uczy słówko: z zadania, a przy starszym serwerze i w zadaniach z obrazkiem `en-GB`. */
export function wordLocale(prompt: TaskPrompt): string {
  return ("contentLocale" in prompt ? prompt.contentLocale : undefined) ?? "en-GB";
}
