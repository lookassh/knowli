import type { InputHTMLAttributes, ReactElement, Ref } from "react";
import { useNoKeyboardSuggestions } from "./keyboard-suggestions";

export interface LetterFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  ref?: Ref<HTMLInputElement>;
}

/** Single-letter gap input used by letter-completion exercises. */
export function LetterField({ type = "text", ref, ...props }: LetterFieldProps): ReactElement {
  const inputRef = useNoKeyboardSuggestions(ref);
  return <input {...props} ref={inputRef} type={type} />;
}
