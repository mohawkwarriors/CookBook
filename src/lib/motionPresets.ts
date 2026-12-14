/**
 * Shared Apple HIG & Material 3 Expressive motion primitives for CookBook.
 * Every curve is critically damped or lightly weighted for calm, purposeful 60fps polish.
 */

export const APPLE_EASE = [0.22, 1, 0.36, 1] as const;

/** Weighted critically damped spring (~500ms settle, zero bounce) for curtains, sheets & step slides */
export const APPLE_FLUID_SPRING = {
  type: "spring" as const,
  stiffness: 200,
  damping: 28,
  mass: 1.05,
};

/** Snappy yet weighted spring (~380ms settle) for shared-layout sliding pills & segmented controls */
export const APPLE_SEGMENT_SPRING = {
  type: "spring" as const,
  stiffness: 300,
  damping: 30,
  mass: 0.9,
};

/** Tactile micro-spring for checkmarks, reset icon entrance, and bookmark save pops */
export const APPLE_POP_SPRING = {
  type: "spring" as const,
  stiffness: 340,
  damping: 24,
};

/** Gentle spring for progress bars & directional step transitions */
export const APPLE_PROGRESS_SPRING = {
  type: "spring" as const,
  stiffness: 180,
  damping: 26,
  mass: 0.95,
};

export const REDUCED_MOTION_TRANSITION = {
  duration: 0.14,
} as const;
