import { fontScale, horizontalSizeClass, platform, signal, windowSize } from "nsh";
import {
  Haptics,
  isAvailable as isMobileNative,
  type HapticImpact,
  type HapticNotification,
} from "nsh/mobile";
import type { MenuPresentation } from "nsh/base";

/** Active layout and density idiom for Dayfold. */
export type PlatformMode = "desktop" | "mobile";

/** Window width below which desktop windows adapt to compact mobile layout. */
export const COMPACT_BREAKPOINT = 760;

/** Width threshold for regular iPad multi-column layout fallback when size class is unavailable. */
export const TABLET_REGULAR_MIN_WIDTH = 700;

const previewMode = signal<PlatformMode | null>(null);

/** True when running natively on iOS / iPadOS / Mac Catalyst (never depends on window width). */
export function isIOS(): boolean {
  return platform.os === "ios";
}

/** True when running on a native mobile OS (iOS or Android). */
export function isNativeMobile(): boolean {
  return platform.os === "ios" || platform.os === "android";
}

/** True when running on a native phone idiom (regardless of portrait/landscape width). */
export function isPhoneDevice(): boolean {
  return isNativeMobile() && platform.idiom === "phone";
}

/** True when running on a native tablet idiom (iPad or Mac Catalyst). */
export function isTabletDevice(): boolean {
  return isNativeMobile() && (platform.idiom === "pad" || platform.catalyst);
}

/** True when touch is the primary input model. */
export function isTouchPrimary(): boolean {
  return isNativeMobile() || !platform.desktop;
}

/** True when the platform supplies native UINavigationController / system NavStack & TabBar chrome. */
export function supportsNativeNavigation(): boolean {
  return isNativeMobile();
}

/** True when running on Apple iOS 26+ with native Liquid Glass materials. */
export function supportsLiquidGlass(): boolean {
  if (platform.os !== "ios") return false;
  const ver = parseFloat(platform.version);
  return Number.isFinite(ver) && ver >= 26;
}

/**
 * True when the current viewport is horizontally compact (reactive).
 * On native iOS/Android follows UIKit's `horizontalSizeClass()`;
 * on desktop/web follows `windowSize().width < COMPACT_BREAKPOINT`.
 */
export function isCompactLayout(): boolean {
  if (isPhoneDevice()) return true;
  if (isNativeMobile()) {
    return horizontalSizeClass() === "compact";
  }
  const w = windowSize().width;
  if (w > 0) return w < COMPACT_BREAKPOINT;
  return !platform.desktop;
}

/**
 * True when running on a native tablet (iPad / Catalyst) with regular horizontal room
 * suitable for a native Split View (reactive).
 */
export function isTabletLayout(): boolean {
  if (!isTabletDevice()) return false;
  if (horizontalSizeClass() === "regular") return true;
  const w = windowSize().width;
  return w >= TABLET_REGULAR_MIN_WIDTH;
}

/** True when Dynamic Type / system text scale is in the accessibility large range (reactive). */
export function isLargeTextScale(): boolean {
  return fontScale() >= 1.35;
}

/** Whether the viewport is natively mobile or narrower than `COMPACT_BREAKPOINT` (reactive). */
export function isCompactViewport(): boolean {
  if (isNativeMobile()) return true;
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

/** Active UI platform mode (reactive). Native iOS never falls back to macOS desktop mode. */
export function uiPlatform(): PlatformMode {
  if (isNativeMobile()) return "mobile";
  return previewMode() ?? (isCompactViewport() ? "mobile" : "desktop");
}

/** True when touch-sized mobile layout and sheets are active (reactive). */
export function isMobileUI(): boolean {
  return uiPlatform() === "mobile";
}

/** True when desktop pointer three-pane layout is active (reactive). */
export function isDesktopUI(): boolean {
  return uiPlatform() === "desktop";
}

/** Resolves `nsh/base` popup presentation (`"popover"` on desktop, `"sheet"` on mobile). */
export function adaptivePresentation(explicit?: MenuPresentation): MenuPresentation {
  if (explicit && explicit !== "auto") return explicit;
  return isMobileUI() ? "sheet" : "popover";
}

/** Subtle selection haptic on native iOS/Android (segments, switches, quick duration pills). */
export function selectionHaptic() {
  if (isMobileNative) {
    Haptics.selection();
  }
}

/** Subtle impact haptic on native iOS/Android (task completion, meaningful toggles). */
export function impactHaptic(style: HapticImpact = "light") {
  if (isMobileNative) {
    Haptics.impact(style);
  }
}

/** Semantic notification haptic on native iOS/Android (save success, export done, validation error). */
export function notifyHaptic(kind: HapticNotification = "success") {
  if (isMobileNative) {
    Haptics.notification(kind);
  }
}
