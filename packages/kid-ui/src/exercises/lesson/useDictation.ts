import { useEffect } from "react";
import { useAnswerDraft } from "../answer-draft";
import type { ExerciseProps } from "../types";

interface DictatedText {
  text: string;
  inputMethod: "keyboard" | "speech";
  /** Ostatni wynik dyktowania wstawiony do pola; dopiero nowszy zastępuje tekst. */
  dictationSeq: number | null;
}

/**
 * Pole odpowiedzi zasilane dyktowaniem (design szkoły §5.3): rozpoznany tekst
 * wchodzi do pola raz na wynik (`seq`), a dziecko może go poprawić przed
 * „Sprawdź”. Sposób wprowadzenia to „speech”, dopóki pole nie zostanie
 * wyczyszczone; czy tekst poprawiono, rozstrzyga serwer. Po dwóch nieudanych
 * dyktowaniach z rzędu fokus wraca do pola — pisanie jest zawsze dostępne.
 * Numer wyniku i sposób wprowadzenia należą do szkicu, więc po utracie sieci
 * to samo dyktowanie nie zastępuje poprawionego tekstu. Zadanie wznowione
 * w trakcie poprawki albo oceny zaczyna od tekstu z serwera (`resumed`).
 */
export function useDictationField(
  dictation: ExerciseProps["dictation"],
  initialText: string,
  focusField: () => void,
  resumed?: { text?: string; inputMethod?: "speech" | undefined } | null,
): { text: string; inputMethod: DictatedText["inputMethod"]; changeText: (text: string) => void; reset: () => void } {
  const [draft, setDraft] = useAnswerDraft<DictatedText>({ text: resumed?.text ?? initialText, inputMethod: resumed?.inputMethod ?? "keyboard", dictationSeq: null },
    ({ text }) => text.trim() !== "" && text !== initialText);

  useEffect(() => {
    if (!dictation || draft.dictationSeq === dictation.seq) return;
    const heard = dictation.status === "heard" ? dictation.text : undefined;
    setDraft((current) => ({
      ...current,
      ...(heard ? { text: heard, inputMethod: "speech" as const } : {}),
      dictationSeq: dictation.seq,
    }));
    if (!heard && dictation.failures >= 2) focusField();
  }, [dictation, draft.dictationSeq, setDraft, focusField]);

  return {
    text: draft.text,
    inputMethod: draft.inputMethod,
    changeText: (text) => setDraft((current) => ({ ...current, text, ...(text.trim() === "" ? { inputMethod: "keyboard" as const } : {}) })),
    reset: () => setDraft((current) => ({ ...current, text: initialText, inputMethod: "keyboard" })),
  };
}
