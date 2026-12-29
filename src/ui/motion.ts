import { LayoutAnimation, reduceMotion } from "nsh";

/** Shared motion duration tokens in milliseconds, aligned with `DESIGN.md`. */
export const motionDuration = {
  instant: 120,
  fast: 150,
  base: 210,
  slow: 280,
} as const;

/** Shared button tactile feedback: hover wash + 0.97 press scale, reduced-motion safe. */
export const controlPressMotion =
  "transition-all duration-150 ease-out active:scale-[0.97] disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100";

/** Square icon button tactile feedback: hover wash + 0.95 press scale. */
export const iconPressMotion =
  "transition-all duration-150 ease-out active:scale-[0.95] disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100";

/** Row and surface color transition (no scale shift on list rows). */
export const colorMotion =
  "transition-colors duration-150 ease-out motion-reduce:transition-none";

/** Shared floating popup surface for Select, Menu, and Popover. */
export const popupSurface =
  "rounded-(--radius-lg) border border-border bg-popover shadow-lg transition-all duration-150 ease-out motion-reduce:transition-none";

/** Anchored popup entrance frame. */
export const popupStarting =
  "opacity-0 scale-95 -translate-y-1 motion-reduce:scale-100 motion-reduce:translate-y-0";

/** Anchored popup exit frame. */
export const popupEnding =
  "opacity-0 scale-95 -translate-y-1 motion-reduce:scale-100 motion-reduce:translate-y-0";

/** High-contrast keyboard focus-visible ring sitting outside the control border. */
export const focusRing =
  "focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1";

/** Schedules a smooth native layout animation for user-initiated structural changes (panes, groups). */
export function animateLayout() {
  if (!reduceMotion()) {
    LayoutAnimation.configureNext(LayoutAnimation.create(motionDuration.base));
  }
}
