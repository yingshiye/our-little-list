import type { Transition, Variants } from 'motion/react';

export const duration = { fast: 0.15, base: 0.25, slow: 0.4 };
export const easeOut = [.16, 1, .3, 1] as const;
export const easeIn = [.55, 0, .85, .35] as const;
export const easeSpring = [.34, 1.56, .64, 1] as const;
export const spring = { type: 'spring', stiffness: 400, damping: 30 } as const;

export const enter: Transition = { duration: duration.base, ease: easeOut };
export const leave: Transition = { duration: duration.fast, ease: easeIn };
export const layout: Transition = { duration: duration.slow, ease: easeOut };
export const flip: Transition = { duration: duration.fast, ease: easeOut };
export const stagger = (index: number, limit = 8) => Math.min(index, limit - 1) * 0.04;

export const fadeIn = { opacity: 0 };
export const visible = { opacity: 1 };
export const fadeOut = { opacity: 0, transition: leave };
export const statusIn = { ...fadeIn, y: 4 };
export const pageIn = { ...fadeIn, y: 6 };
export const liftIn = { ...fadeIn, y: 8 };
export const settled = { ...visible, y: 0 };
export const numberIn = { ...fadeIn, y: '100%' };
export const numberOut = { ...fadeOut, y: '-100%' };
export const card: Variants = {
  initial: { ...liftIn, scale: .98 },
  visible: (delay: number) => ({ ...settled, scale: 1, transition: { ...enter, delay } }),
  exit: { ...fadeOut, scale: .98 },
};
export const row: Variants = {
  initial: fadeIn,
  visible: (delay: number) => ({ ...visible, transition: { ...enter, delay } }),
  exit: fadeOut,
};

export const feedbackLifetime = 3000;
