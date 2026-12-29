import { platform, signal, windowSize } from "nsh";
import { Haptics, isAvailable as isMobileNative } from "nsh/mobile";
import type { MenuPresentation } from "nsh/base";

/** Active layout and density idiom for Dayfold. */
export type PlatformMode = "desktop" | "mobile";

/** Window width below which desktop windows adapt to compact mobile layout. */
export const COMPACT_BREAKPOINT = 760;

const previewMode = signal<PlatformMode | null>(null);

/** Whether the viewport is natively mobile or narrower than `COMPACT_BREAKPOINT` (reactive). */
export function isCompactViewport(): boolean {
  const w = windowSize().width;
  if (w > 0) return w < COMPACT_BREAKPOINT;
  return !platform.desktop;
}

/** Explicit preview override (`"desktop"`, `"mobile"`, or `null` for automatic). */
export function uiPlatformOverride(): PlatformMode | null {
  return previewMode();
}

/** Sets or clears the device preview mode. */
export function setUIPlatformOverride(next: PlatformMode | null) {
  previewMode.set(next);
}

/** Active UI platform mode (reactive). */
export function uiPlatform(): PlatformMode {
  return previewMode() ?? (isCompactViewport() ? "mobile" : "desktop");
}

/** True when touch-sized mobile layout and bottom sheets are active (reactive). */
export function isMobileUI(): boolean {
  return uiPlatform() === "mobile";
}

/** True when compact desktop pointer layout is active (reactive). */
export function isDesktopUI(): boolean {
  return uiPlatform() === "desktop";
}

/** Resolves `nsh/base` popup presentation (`"popover"` on desktop, `"sheet"` on mobile). */
export function adaptivePresentation(explicit?: MenuPresentation): MenuPresentation {
  if (explicit && explicit !== "auto") return explicit;
  return isMobileUI() ? "sheet" : "popover";
}

/** Subtle selection haptic on native iOS/Android; no-op on desktop. */
export function selectionHaptic() {
  if (isMobileNative) {
    Haptics.selection();
  }
}
