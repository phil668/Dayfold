import { Text, View, type JSX } from "nsh";
import { Button as BaseButton, Tooltip as BaseTooltip } from "nsh/base";
import { Icon, type IconName, type IconSize, type IconTone } from "./Icon";
import { controlPressMotion, focusRing, iconPressMotion } from "./motion";
import { isMobileUI } from "./platform";

export type ButtonVariant =
  | "primary"
  | "outline"
  | "secondary"
  | "ghost"
  | "warning"
  | "danger";

export type ButtonSize = "xs" | "sm" | "md" | "lg";

export interface ButtonProps {
  /** Button label text. */
  label?: string;
  /** Visual role variant. */
  variant?: ButtonVariant;
  /** Size tier (`xs`, `sm`, `md` default, `lg`). */
  size?: ButtonSize;
  /** Optional leading Lucide icon. */
  icon?: IconName;
  /** Optional trailing Lucide icon. */
  trailingIcon?: IconName;
  /** Optional keyboard shortcut hint rendered on desktop (`"C"`, `"L"`, `"⌘↵"`). */
  shortcut?: string;
  /** Persistent selected or active-filter emphasis. */
  selected?: boolean;
  /** Disables activation and press feedback. */
  disabled?: boolean;
  /** Stretches across available width. */
  fullWidth?: boolean;
  /** Aligns contents to leading edge instead of center. */
  alignStart?: boolean;
  /** Explicit accessible name when needed. */
  accessibilityLabel?: string;
  /** Optional desktop tooltip explanation (pass string or `true` to use `accessibilityLabel`). */
  tooltip?: string | boolean;
  /** Marks button non-draggable inside a desktop hidden title bar. */
  inTitleBar?: boolean;
  /** Stable test identifier. */
  testID?: string;
  /** Layout classes from caller (flex, margin, width). */
  class?: string;
  /** Optional custom JSX content. */
  children?: JSX.Element;
  /** Activation handler. */
  onPress?: () => void;
}

const DESKTOP_SIZE: Record<ButtonSize, string> = {
  xs: "min-h-6 px-2 gap-1.5 rounded-(--radius-sm)",
  sm: "min-h-7 px-2.5 gap-1.5 rounded-(--radius)",
  md: "min-h-8 px-3 gap-2 rounded-(--radius)",
  lg: "min-h-9 px-3.5 gap-2 rounded-(--radius)",
};

const MOBILE_SIZE: Record<ButtonSize, string> = {
  xs: "min-h-11 px-3 gap-1.5 rounded-(--radius)",
  sm: "min-h-11 px-3 gap-2 rounded-(--radius)",
  md: "min-h-11 px-3.5 gap-2 rounded-(--radius-lg)",
  lg: "min-h-12 px-4 gap-2.5 rounded-(--radius-lg)",
};

const ICON_FOR_SIZE: Record<ButtonSize, IconSize> = {
  xs: "xs",
  sm: "sm",
  md: "md",
  lg: "md",
};

function variantSurface(variant: ButtonVariant, selected: boolean): string {
  if (selected && variant === "ghost") {
    return "bg-surface-selected";
  }
  switch (variant) {
    case "primary":
      return "bg-primary hover:bg-primary-hover active:bg-primary-active shadow-xs";
    case "outline":
      return selected
        ? "border border-ring bg-surface-selected"
        : "border border-border bg-control hover:bg-surface-hover active:bg-surface-active shadow-2xs";
    case "secondary":
      return selected
        ? "bg-surface-selected"
        : "bg-secondary hover:bg-surface-hover active:bg-surface-active";
    case "warning":
      return selected
        ? "border border-warning bg-warning-light"
        : "bg-warning-light hover:opacity-90 active:opacity-80";
    case "danger":
      return "border border-destructive/40 bg-destructive-light hover:opacity-90 active:opacity-80";
    case "ghost":
      return "bg-transparent hover:bg-surface-hover active:bg-surface-active";
  }
}

function variantTextClass(variant: ButtonVariant, selected: boolean): string {
  switch (variant) {
    case "primary":
      return "font-medium text-primary-foreground";
    case "warning":
      return "font-medium text-warning";
    case "danger":
      return "font-medium text-destructive";
    case "outline":
    case "secondary":
      return selected ? "font-medium text-action" : "font-medium text-foreground";
    case "ghost":
      return selected ? "font-medium text-foreground" : "text-text-secondary";
  }
}

function variantIconTone(variant: ButtonVariant, selected: boolean): IconTone {
  switch (variant) {
    case "primary":
      return "primary-foreground";
    case "warning":
      return "warning";
    case "danger":
      return "destructive";
    case "outline":
    case "secondary":
      return selected ? "action" : "secondary";
    case "ghost":
      return selected ? "action" : "muted";
  }
}

/** App-owned styled Button wrapping `nsh/base` `Button`. */
export function Button(props: ButtonProps) {
  const variant = () => props.variant ?? "outline";
  const size = () => props.size ?? "md";
  const selected = () => Boolean(props.selected);
  const sizeClass = () => (isMobileUI() ? MOBILE_SIZE : DESKTOP_SIZE)[size()];
  const textSize = () =>
    isMobileUI()
      ? "text-base leading-5"
      : size() === "xs"
        ? "text-xs leading-4"
        : "text-sm leading-5";

  const tooltipText = () =>
    typeof props.tooltip === "string"
      ? props.tooltip
      : props.tooltip === true
        ? props.accessibilityLabel ?? props.label ?? null
        : null;

  const tooltipNode = () => {
    const text = tooltipText();
    if (isMobileUI() || text === null) return undefined;
    return (
      <BaseTooltip
        placement="bottom"
        offset={6}
        startingClass="opacity-0 scale-95"
        endingClass="opacity-0 scale-95"
        class="rounded-(--radius-sm) bg-tooltip px-2.5 py-1 shadow-md transition-all duration-150 ease-out motion-reduce:transition-none"
      >
        <Text class="text-xs leading-4 text-tooltip-foreground">{text}</Text>
      </BaseTooltip>
    );
  };

  return (
    <BaseButton
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      testID={props.testID}
      onPress={props.onPress}
      tooltip={tooltipNode()}
      desktop={props.inTitleBar ? { windowDrag: false } : undefined}
      class={`flex-row items-center ${props.alignStart ? "justify-start" : "justify-center"} ${
        props.fullWidth ? "w-full" : ""
      } ${sizeClass()} ${variantSurface(variant(), selected())} disabled:opacity-40 ${controlPressMotion} ${focusRing} ${
        props.class ?? ""
      }`}
    >
      <If when={props.icon}>
        {(name) => (
          <Icon
            name={name()}
            size={ICON_FOR_SIZE[size()]}
            tone={props.disabled ? "disabled" : variantIconTone(variant(), selected())}
          />
        )}
      </If>
      <If when={props.label !== undefined}>
        <Text
          class={`${props.alignStart ? "flex-1" : ""} truncate ${textSize()} ${variantTextClass(
            variant(),
            selected(),
          )}`}
        >
          {props.label}
        </Text>
      </If>
      {props.children}
      <If when={!isMobileUI() && props.shortcut !== undefined}>
        <View
          class={`rounded-(--radius-micro) px-1.5 py-0.5 ${
            variant() === "primary"
              ? "bg-primary-foreground/20"
              : "border border-border bg-surface-subtle"
          }`}
        >
          <Text
            class={`font-mono text-xs leading-3.5 ${
              variant() === "primary" ? "text-primary-foreground" : "text-muted-foreground"
            }`}
          >
            {props.shortcut}
          </Text>
        </View>
      </If>
      <If when={props.trailingIcon}>
        {(name) => (
          <Icon
            name={name()}
            size={ICON_FOR_SIZE[size()]}
            tone={props.disabled ? "disabled" : "muted"}
          />
        )}
      </If>
    </BaseButton>
  );
}

export interface IconButtonProps {
  /** Lucide icon to display. */
  icon: IconName;
  /** Required accessible name (also shown in desktop tooltip when `tooltip` is set or true). */
  accessibilityLabel: string;
  /** Visual variant (`ghost` default, `outline`, `secondary`). */
  variant?: "ghost" | "outline" | "secondary";
  /** Square size tier (`xs` 24pt, `sm` 28pt, `md` 32pt; >=44pt on mobile). */
  size?: "xs" | "sm" | "md";
  /** Semantic icon tone override. */
  tone?: IconTone;
  /** Highlights selected/toggled state. */
  selected?: boolean;
  /** Disables interaction. */
  disabled?: boolean;
  /** Optional desktop tooltip explanation (pass string or `true` to use `accessibilityLabel`). */
  tooltip?: string | boolean;
  /** Marks control non-draggable inside a desktop hidden title bar. */
  inTitleBar?: boolean;
  /** Stable test identifier. */
  testID?: string;
  /** Layout classes from caller. */
  class?: string;
  /** Activation handler. */
  onPress?: () => void;
}

const ICON_BTN_DESKTOP: Record<"xs" | "sm" | "md", string> = {
  xs: "size-6 rounded-(--radius-sm)",
  sm: "size-7 rounded-(--radius)",
  md: "size-8 rounded-(--radius)",
};

/** Square icon-only control wrapping `nsh/base` `Button` (+ optional `Tooltip`). */
export function IconButton(props: IconButtonProps) {
  const size = () => props.size ?? "md";
  const variant = () => props.variant ?? "ghost";
  const selected = () => Boolean(props.selected);

  const boxSize = () => (isMobileUI() ? "size-11 rounded-(--radius)" : ICON_BTN_DESKTOP[size()]);
  const surface = () => {
    if (variant() === "outline") {
      return selected()
        ? "border border-ring bg-surface-selected"
        : "border border-border bg-control hover:bg-surface-hover active:bg-surface-active";
    }
    if (variant() === "secondary") {
      return selected()
        ? "bg-surface-selected"
        : "bg-secondary hover:bg-surface-hover active:bg-surface-active";
    }
    return selected()
      ? "bg-surface-selected"
      : "bg-transparent hover:bg-surface-hover active:bg-surface-active";
  };

  const tooltipText = () =>
    typeof props.tooltip === "string"
      ? props.tooltip
      : props.tooltip === true
        ? props.accessibilityLabel
        : null;

  const tooltipNode = () => {
    const text = tooltipText();
    if (isMobileUI() || text === null) return undefined;
    return (
      <BaseTooltip
        placement="bottom"
        offset={6}
        startingClass="opacity-0 scale-95"
        endingClass="opacity-0 scale-95"
        class="rounded-(--radius-sm) bg-tooltip px-2.5 py-1 shadow-md transition-all duration-150 ease-out motion-reduce:transition-none"
      >
        <Text class="text-xs leading-4 text-tooltip-foreground">{text}</Text>
      </BaseTooltip>
    );
  };

  return (
    <BaseButton
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      onPress={props.onPress}
      tooltip={tooltipNode()}
      desktop={props.inTitleBar ? { windowDrag: false } : undefined}
      class={`items-center justify-center ${boxSize()} ${surface()} disabled:opacity-40 ${iconPressMotion} ${focusRing} ${
        props.class ?? ""
      }`}
    >
      <Icon
        name={props.icon}
        size={isMobileUI() ? "lg" : size() === "xs" ? "xs" : "md"}
        tone={
          props.disabled
            ? "disabled"
            : props.tone ?? (selected() ? "action" : "muted")
        }
      />
    </BaseButton>
  );
}
