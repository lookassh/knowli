import { describe, expect, it } from "vitest";
import {
  kidBurstSizes,
  kidCelebrationTransition,
  kidCorrectPulse,
  kidCorrectPulseTransition,
  kidDockAnimate,
  kidDockInitial,
  kidScreenEnter,
  kidScreenExitTarget,
  kidScreenInitial,
  kidSoundRingAnimate,
  kidSpringBouncy,
  kidSpringGentle,
  kidSpringSnappy,
  kidTapScale,
  kidTaskEnter,
  kidTaskExit,
  kidTaskExitTarget,
  kidTaskInitial,
  kidTaskTransition,
  kidListenFailWobble,
  kidListenFailWobbleTransition,
  kidMarkPulse,
  kidDockExit,
  kidFadeAnimate,
  kidFadeInitial,
  kidFadeTransition,
  kidEntranceAnimate,
  kidEntranceInitial,
  kidLoadingDotAnimate,
  kidLoadingDotTransition,
  kidOutcomeIconAnimate,
  kidOutcomeIconInitial,
  kidProgressFillTransition,
  kidStaggerDelay,
  kidStaggerMaxIndex,
  kidStaggerSeconds,
} from "./kid-motion";

const ANIMATED_VALUES = [
  kidEntranceInitial,
  kidEntranceAnimate,
  kidCorrectPulse,
  kidOutcomeIconInitial,
  kidOutcomeIconAnimate,
  kidDockExit,
  kidLoadingDotAnimate,
  kidListenFailWobble,
  kidTaskInitial,
  kidTaskEnter,
  kidTaskExitTarget,
  kidScreenInitial,
  kidScreenEnter,
  kidScreenExitTarget,
  kidDockInitial,
  kidDockAnimate,
  kidSoundRingAnimate,
  kidFadeInitial,
  kidFadeAnimate,
];

function dampingRatio(spring: { stiffness?: number; damping?: number }): number {
  return spring.damping! / (2 * Math.sqrt(spring.stiffness!));
}

describe("kid motion tokens", () => {
  it("animates only transform and opacity, never layout geometry", () => {
    for (const value of ANIMATED_VALUES) {
      for (const key of Object.keys(value)) {
        expect(["opacity", "scale", "x", "y", "rotate"]).toContain(key);
      }
    }
  });

  it("lets every spring overshoot a little, rewards the most", () => {
    for (const spring of [kidSpringSnappy, kidSpringGentle]) {
      expect(dampingRatio(spring)).toBeGreaterThan(0.45);
      expect(dampingRatio(spring)).toBeLessThan(0.65);
    }
    expect(dampingRatio(kidSpringBouncy)).toBeLessThan(dampingRatio(kidSpringGentle));
  });

  it("squeezes every tapped control by the same small amount", () => {
    expect(kidTapScale).toBe(0.97);
  });

  it("switches tasks and shows marks and titles by opacity alone", () => {
    expect([kidTaskInitial, kidTaskEnter, kidTaskExitTarget]).toEqual([{ opacity: 0 }, { opacity: 1 }, { opacity: 0 }]);
    expect(kidTaskTransition).toEqual({ duration: 0.18, ease: "easeOut" });
    expect(kidTaskExit).toEqual({ duration: 0.12, ease: "easeIn" });
    expect([kidFadeInitial, kidFadeAnimate]).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(kidFadeTransition).toEqual({ duration: 0.18, ease: "easeOut" });
  });

  it("pulses a correct answer once and returns it to its size", () => {
    expect(kidCorrectPulse).toEqual({ scale: [0.96, 1.04, 1] });
    expect(kidCorrectPulseTransition).toEqual({ duration: 0.42, ease: "easeOut", times: [0, 0.5, 1] });
    // On a mark the same pulse, while the mark fades in like every other one.
    expect(kidMarkPulse).toEqual({ opacity: 1, scale: [0.96, 1.04, 1],
      transition: { duration: 0.42, ease: "easeOut", times: [0, 0.5, 1], opacity: { duration: 0.18, ease: "easeOut" } } });
  });

  it("moves the progress line without a bounce", () => {
    expect(kidProgressFillTransition).toEqual({ duration: 0.3, ease: "easeOut" });
  });

  it("keeps the answer burst smaller than the summary burst", () => {
    expect(kidBurstSizes.sm.count).toBeLessThan(kidBurstSizes.lg.count);
    expect(kidBurstSizes.sm.distance).toBeLessThan(kidBurstSizes.lg.distance);
  });

  it("caps stagger delays so long lists never lag behind the child", () => {
    expect(kidStaggerDelay(0)).toBe(0);
    expect(kidStaggerDelay(2)).toBe(2 * kidStaggerSeconds);
    expect(kidStaggerDelay(100)).toBe(kidStaggerMaxIndex * kidStaggerSeconds);
    expect(kidStaggerDelay(-3)).toBe(0);
  });

  it("sequences loading dots and celebration particles deterministically", () => {
    expect(kidLoadingDotTransition(0).delay).toBe(0);
    expect(kidLoadingDotTransition(2).delay).toBeCloseTo(0.3);
    expect(kidLoadingDotTransition(1).repeat).toBe(Infinity);
    expect(kidCelebrationTransition(0).delay).toBeCloseTo(0.15);
    expect(kidCelebrationTransition(3).delay).toBeCloseTo(0.24);
  });

  it("wobbles a failed listen icon once and returns it to rest", () => {
    expect(kidListenFailWobble).toEqual({ rotate: [0, -16, 12, -6, 0] });
    expect(kidListenFailWobbleTransition).toEqual({ duration: 0.55, ease: "easeOut", times: [0, 0.35, 0.6, 0.8, 1] });
  });
});
