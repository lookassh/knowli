import type { InputHTMLAttributes, ReactElement, Ref } from "react";
import { m, useReducedMotion } from "motion/react";
import { kidFadeAnimate, kidFadeInitial, kidFadeTransition } from "../motion/kid-motion";

export interface LetterFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size" | "onAnimationStart" | "onAnimationEnd" | "onDrag" | "onDragStart" | "onDragEnd"> {
  ref?: Ref<HTMLInputElement>;
}

/** Single-letter gap input used by letter-completion exercises.
 * A typed letter fades in once; clearing it or restoring a draft stays quiet. */
export function LetterField({ type = "text", ref, ...props }: LetterFieldProps): ReactElement {
  const reduceMotion = useReducedMotion();
  const filled = typeof props.value === "string" && props.value.length > 0;
  return (
    <m.input
      {...props}
      ref={ref}
      type={type}
      initial={false}
      animate={filled && !reduceMotion ? { opacity: [kidFadeInitial.opacity, kidFadeAnimate.opacity] } : kidFadeAnimate}
      transition={kidFadeTransition}
    />
  );
}
