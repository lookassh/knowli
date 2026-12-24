import type { TargetAndTransition, Transition } from "motion/react";

/** Motion tokens for Kid UI: the only place with motion numbers.
 * Only transform and opacity are ever animated (geometry stays stable).
 * Damping ratio = damping / (2 * sqrt(stiffness)); below ~0.6 a spring
 * visibly overshoots. */

/** Every tapped control: a small squeeze, never a jump. */
export const kidTapScale = 0.97;
export const kidCoverHoverScale = 1.05;

/** Taps and presses: fast, a small overshoot on release (ratio ~0.54). */
export const kidSpringSnappy: Transition = { type: "spring", stiffness: 520, damping: 24 };
/** Entrances: settles with a soft overshoot (ratio ~0.55). */
export const kidSpringGentle: Transition = { type: "spring", stiffness: 300, damping: 19 };
/** Rewards (quiz score stars): a clear bounce (ratio ~0.38). */
export const kidSpringBouncy: Transition = { type: "spring", stiffness: 420, damping: 15.5 };

/** Task switch: the finished task fades out, the next one fades in; nothing slides. */
export const kidTaskInitial = { opacity: 0 } as const;
export const kidTaskEnter = { opacity: 1 } as const;
export const kidTaskExitTarget = { opacity: 0 } as const;
export const kidTaskTransition: Transition = { duration: 0.18, ease: "easeOut" };
export const kidTaskExit: Transition = { duration: 0.12, ease: "easeIn" };

export const kidStaggerSeconds = 0.06;
export const kidStaggerMaxIndex = 6;

/** Stagger delay for list entrances; capped so long lists never lag. */
export function kidStaggerDelay(index: number): number {
  return Math.min(Math.max(index, 0), kidStaggerMaxIndex) * kidStaggerSeconds;
}

export const kidEntranceInitial = { opacity: 0, y: 18, scale: 0.94 } as const;
export const kidEntranceAnimate = { opacity: 1, y: 0, scale: 1 } as const;

/** Correct answer: one calm pulse. */
export const kidCorrectPulse = { scale: [0.96, 1.04, 1] };
export const kidCorrectPulseTransition: Transition = { duration: 0.42, ease: "easeOut", times: [0, 0.5, 1] };

/** Quiz score stars land with a small turn. */
export const kidOutcomeIconInitial = { opacity: 0, scale: 0.3, rotate: -30 } as const;
export const kidOutcomeIconAnimate = { opacity: 1, scale: 1, rotate: 0 } as const;

/** Failed manual listen (ListenButton `failKey`): the icon, already on screen, shakes its "no" once and returns to rest. */
export const kidListenFailWobble = { rotate: [0, -16, 12, -6, 0] };
export const kidListenFailWobbleTransition: Transition = { duration: 0.55, ease: "easeOut", times: [0, 0.35, 0.6, 0.8, 1] };

/** Session progress line follows the count and never passes its value. */
export const kidProgressFillTransition: Transition = { duration: 0.3, ease: "easeOut" };

/** Flow-screen switch (profile -> decks -> summary); the session screen keeps TaskTransition. */
export const kidScreenInitial = { opacity: 0, y: 20, scale: 0.98 } as const;
export const kidScreenEnter = { opacity: 1, y: 0, scale: 1 } as const;
export const kidScreenExitTarget = { opacity: 0, y: -12, scale: 0.98 } as const;
export const kidScreenTransition: Transition = { type: "spring", stiffness: 320, damping: 28 };
export const kidScreenExit: Transition = { duration: 0.16, ease: "easeIn" };

/** Loading dots bounce in sequence while the first screen loads. */
export const kidLoadingDotAnimate = { opacity: [0.25, 1, 0.25], y: [0, -6, 0] };
export function kidLoadingDotTransition(index: number): Transition {
  return { duration: 0.9, ease: "easeInOut", repeat: Infinity, delay: index * 0.15 };
}

/** End-session confirmation: the scrim fades, the bottom sheet slides up. */
export const kidSheetInitial = { opacity: 0, y: 64 } as const;
export const kidSheetAnimate = { opacity: 1, y: 0 } as const;
export const kidSheetExit = { opacity: 0, y: 64 } as const;
export const kidSheetTransition: Transition = { type: "spring", stiffness: 380, damping: 34 };
export const kidSheetExitTransition: Transition = { duration: 0.16, ease: "easeIn" };
export const kidScrimTransition: Transition = { duration: 0.16, ease: "easeOut" };

/** Audio playing: a soft ring grows out of the button and fades. */
export const kidSoundRingAnimate = { scale: [1, 1.45], opacity: [0.55, 0] };
export const kidSoundRingTransition: Transition = { duration: 1.1, ease: "easeOut", repeat: Infinity };

/** Celebration burst around the summary title: particles fly out once and fade. */
export function kidCelebrationTransition(index: number): Transition {
  return { duration: 0.9, ease: "easeOut", delay: 0.15 + index * 0.03 };
}
export const kidBurst = { count: 16, distance: 64, spread: 22, particle: 10 } as const;

/** Summary stars: each lands with a bounce, one after another. */
export const kidStarStaggerSeconds = 0.16;

/** Result marks, titles, pair lines and the result panel appear by fading in; no geometry is animated. */
export const kidFadeInitial = { opacity: 0 } as const;
export const kidFadeAnimate = { opacity: 1 } as const;
export const kidFadeTransition: Transition = { duration: 0.18, ease: "easeOut" };

/** The mark of a right answer the child chose: it fades in like every mark and pulses once. */
export const kidMarkPulse: TargetAndTransition = { ...kidFadeAnimate, ...kidCorrectPulse, transition: { ...kidCorrectPulseTransition, opacity: kidFadeTransition } };
