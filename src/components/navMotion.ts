import type { Transition } from 'motion/react';

/** Spring shared by the sliding active-tab pill in the sidebar and the mobile dock. */
export const NAV_PILL_SPRING: Transition = { type: 'spring', stiffness: 450, damping: 32 };

/**
 * A newly selected tab's icon hops and tilts before settling slightly raised; deselected icons
 * ease back. `initial: false` keeps the first render still. MotionConfig honours reduced motion.
 */
export function navIconMotion(active: boolean, restScale = 1.1) {
  return {
    initial: false as const,
    animate: active
      ? { scale: [1, 1.3, 0.92, restScale], rotate: [0, -12, 6, 0], y: [0, -3, 0, -1] }
      : { scale: 1, rotate: 0, y: 0 },
    transition: active
      ? { duration: 0.55, ease: 'easeOut' as const, times: [0, 0.35, 0.7, 1] }
      : { type: 'spring' as const, stiffness: 380, damping: 26 },
  };
}
