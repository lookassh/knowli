"use client";

import type { ReactElement, ReactNode } from "react";
import { m } from "motion/react";
import { kidBurst, kidCelebrationTransition } from "../motion/kid-motion";
import classes from "./CelebrationBurst.module.css";

const PARTICLE_COLORS = ["var(--kid-color-success)", "var(--kid-color-warm)", "var(--md-sys-color-primary)", "var(--md-sys-color-error)", "var(--kid-color-warm)"] as const;

/** Deterministic burst offsets: no randomness, so tests and replays stay stable. */
function particleOffset(index: number): { x: number; y: number } {
  const { count, distance, spread } = kidBurst;
  const angle = (index / count) * Math.PI * 2 + 0.35;
  const reach = distance + (index % 3) * spread;
  return { x: Math.round(Math.cos(angle) * reach), y: Math.round(Math.sin(angle) * reach * 0.72) };
}

/** Particles flying out of the centre of the nearest positioned ancestor.
 * Decorative only (aria-hidden); animates transform and opacity only.
 * Every other particle is a star, so the burst reads as a reward. */
function BurstParticles(): ReactElement {
  const { count, particle } = kidBurst;
  return (
    <span className={classes.burst} aria-hidden="true" data-testid="kid-celebration">
      {Array.from({ length: count }, (_, index) => {
        const { x, y } = particleOffset(index);
        const star = index % 2 === 1;
        const color = PARTICLE_COLORS[index % PARTICLE_COLORS.length];
        return (
          <m.span
            key={index}
            className={star ? classes.star : classes.particle}
            style={star
              ? { color, fontSize: particle * 1.8, width: particle * 2, height: particle * 2, margin: -particle }
              : { backgroundColor: color, width: particle, height: particle, margin: -particle / 2 }}
            initial={{ opacity: 0, x: 0, y: 0, scale: 0.4, rotate: 0 }}
            animate={{ opacity: [0, 1, 0], x: [0, x, x], y: [0, y, y + 14], scale: [0.4, 1.1, 0.7], rotate: star ? [0, 90, 160] : 0 }}
            transition={kidCelebrationTransition(index)}
          >
            {star ? "★" : null}
          </m.span>
        );
      })}
    </span>
  );
}

/** One-shot burst around its children, only when `active`. */
export function CelebrationBurst({ active, children }: { active: boolean; children: ReactNode }): ReactElement {
  return (
    <span className={classes.wrap}>
      {children}
      {active && <BurstParticles />}
    </span>
  );
}
