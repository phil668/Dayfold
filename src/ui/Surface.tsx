import { Text, View, type JSX } from "nsh";
import { Button as BaseButton, Tooltip as BaseTooltip } from "nsh/base";
import { Icon, resolveLabelColor, resolveProjectColor, type IconName, type IconTone } from "./Icon";
import { colorMotion, focusRing } from "./motion";
import { isMobileUI } from "./platform";

export type BadgeTone = "neutral" | "action" | "success" | "warning" | "danger";

/** Compact semantic status or count badge. */
export function Badge(props: { label: string; tone?: BadgeTone; mono?: boolean }) {
  const tone = () => props.tone ?? "neutral";
  const surface = () => {
    switch (tone()) {
      case "action":
        return "bg-primary-light";
      case "success":
        return "bg-success-light";
      case "warning":
        return "bg-warning-light";
      case "danger":
        return "bg-destructive-light";
      case "neutral":
        return "bg-surface-subtle";
    }
  };
  const textTone = () => {
    switch (tone()) {
      case "action":
        return "text-action";
      case "success":
        return "text-success";
      case "warning":
        return "text-warning";
      case "danger":
        return "text-destructive";
      case "neutral":
        return "text-muted-foreground";
    }
  };

  return (
    <View class={`self-start rounded-(--radius-micro) px-1.5 py-0.5 ${surface()}`}>
      <Text
        class={`text-xs leading-4 font-medium ${props.mono ? "font-mono" : ""} ${textTone()} tabular-nums`}
      >
        {props.label}
      </Text>
    </View>
  );
}

/** Compact Linear-style issue label pill (`Bug`, `Feature`, or custom) with colored dot. */
export function LabelChip(props: {
  name: string;
  colorIndex: number;
  compact?: boolean;
  onRemove?: () => void;
  testID?: string;
}) {
  const dotColor = () => resolveLabelColor(props.colorIndex);
  return (
    <View
      testID={props.testID}
      class={`self-start flex-row items-center gap-1 rounded-(--radius-full) border border-border-subtle bg-surface-subtle ${
        props.compact ? "px-1.5 py-0.5" : "px-2 py-0.5"
      }`}
    >
      <View
        class="size-1.5 rounded-(--radius-full) shrink-0"
        style={{ backgroundColor: dotColor() }}
      />
      <Text class="text-xs leading-4 font-medium text-text-secondary">
        {props.name}
      </Text>
      <If when={props.onRemove !== undefined}>
        <BaseButton
          accessibilityLabel={`Remove ${props.name}`}
          onPress={props.onRemove}
          class={`ml-0.5 size-4 items-center justify-center rounded-(--radius-full) hover:bg-surface-hover ${colorMotion}`}
        >
          <Icon name="close" size="xs" tone="muted" />
        </BaseButton>
      </If>
    </View>
  );
}

/** Keyboard shortcut badge (`⌘ K`, `C`, `L`). */
export function Kbd(props: { keys: string }) {
  return (
    <View class="rounded-(--radius-micro) border border-border bg-surface-subtle px-1.5 py-0.5">
      <Text class="font-mono text-xs leading-4 text-muted-foreground">{props.keys}</Text>
    </View>
  );
}

/** 1pt horizontal hairline separator. */
export function Separator(props: { class?: string }) {
  return <View class={`h-px w-full bg-border-line ${props.class ?? ""}`} />;
}

/** Linear progress meter (`0..=100%`). */
export function ProgressMeter(props: { ratio: number; warning?: boolean }) {
  const pct = () => Math.max(0, Math.min(100, Math.round(props.ratio * 100)));
  return (
    <View class="h-1 w-full overflow-hidden rounded-(--radius-full) bg-meter-empty">
      <View
        class={`h-full rounded-(--radius-full) ${
          props.warning ? "bg-warning" : "bg-chart-bar"
        }`}
        style={{ width: `${pct()}%` }}
      />
    </View>
  );
}

export interface DailyTickSegment {
  /** Resolved fill color, or `null` for remaining unlogged capacity. */
  color: string | null;
  /** Project name + hours tooltip summary. */
  label: string;
}

/**
 * 32-tick daily actual-hours bar stacked by project color (matching `Dayfold.html` + hover tooltip).
 */
export function DailyTicksBar(props: {
  segments: Array<{
    colorIndex: number;
    colorHex?: string;
    minutes: number;
    projectName: string;
  }>;
  totalMinutes: number;
  compact?: boolean;
  remainingLabel?: string;
  accessibilityLabel?: string;
}) {
  const ticks = (): DailyTickSegment[] => {
    const scale = Math.max(props.totalMinutes, 480);
    const step = scale / 32;
    let cursor = 0;
    const spans = props.segments.map((s) => {
      cursor += s.minutes;
      const hrs = Number((s.minutes / 60).toFixed(2));
      return {
        end: cursor,
        color: resolveProjectColor(s.colorHex, s.colorIndex),
        label: `${s.projectName} · ${hrs} h`,
      };
    });
    return Array.from({ length: 32 }, (_, idx) => {
      const mid = idx * step + step * 0.5;
      const hit = spans.find((sp) => sp.end >= mid);
      return hit
        ? { color: hit.color, label: hit.label }
        : { color: null, label: props.remainingLabel ?? "剩余可记录工时" };
    });
  };

  return (
    <View
      accessibilityLabel={
        props.accessibilityLabel ??
        `当日已记录 ${Number((props.totalMinutes / 60).toFixed(2))} 小时`
      }
      class={`w-full flex-row items-stretch gap-1 ${props.compact ? "h-6" : "h-8"}`}
    >
      <Each of={ticks()} key={(_, i) => i}>
        {(seg) => (
          <View
            tooltip={
              !isMobileUI() && seg().color !== null ? (
                <BaseTooltip
                  placement="top"
                  offset={6}
                  class="rounded-(--radius-sm) bg-tooltip px-2 py-1 shadow-md"
                >
                  <Text class="text-xs text-tooltip-foreground">{seg().label}</Text>
                </BaseTooltip>
              ) : undefined
            }
            class={`flex-1 rounded-xs ${seg().color === null ? "bg-meter-empty" : ""}`}
            style={seg().color !== null ? { backgroundColor: seg().color! } : undefined}
          />
        )}
      </Each>
    </View>
  );
}

/** Pressable full-width list or table row built on `nsh/base` `Button` (preserves keyboard focus & Enter/Space). */
export function InteractiveRow(props: {
  accessibilityLabel: string;
  accessibilityHint?: string;
  accessibilityActions?: { name: string; label?: string }[];
  onAccessibilityAction?: (e: { actionName: string }) => void;
  selected?: boolean;
  disabled?: boolean;
  testID?: string;
  class?: string;
  onPress: () => void;
  children: JSX.Element;
}) {
  return (
    <BaseButton
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      accessibilityActions={props.accessibilityActions}
      onAccessibilityAction={props.onAccessibilityAction}
      testID={props.testID}
      onPress={props.onPress}
      class={`w-full flex-row items-center justify-start ${
        props.selected
          ? "bg-surface-selected"
          : "bg-transparent hover:bg-surface-hover active:bg-surface-active"
      } ${colorMotion} ${focusRing} ${props.class ?? ""}`}
    >
      {props.children}
    </BaseButton>
  );
}

/** Semantic callout banner for split hints, template advisories, and export blockers. */
export function Callout(props: {
  tone?: "info" | "warning" | "danger" | "success";
  icon?: IconName;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  dismissLabel?: string;
  dismissTestID?: string;
}) {
  const tone = () => props.tone ?? "info";
  const surface = () => {
    switch (tone()) {
      case "warning":
        return "bg-warning-light border-warning/30";
      case "danger":
        return "bg-destructive-light border-destructive/30";
      case "success":
        return "bg-success-light border-success/30";
      case "info":
        return "bg-surface-subtle border-border-line";
    }
  };
  const iconTone = (): IconTone => {
    switch (tone()) {
      case "warning":
        return "warning";
      case "danger":
        return "destructive";
      case "success":
        return "success";
      case "info":
        return "action";
    }
  };
  const defaultIcon = (): IconName => {
    switch (tone()) {
      case "warning":
        return "triangle-alert";
      case "danger":
        return "circle-alert";
      case "success":
        return "circle-check";
      case "info":
        return "info";
    }
  };

  return (
    <View class={`flex-row items-center gap-3 rounded-(--radius) border p-3 ${surface()}`}>
      <Icon name={props.icon ?? defaultIcon()} size="md" tone={iconTone()} />
      <View class="flex-1 gap-0.5">
        <Text
          class={`text-sm leading-5 font-medium ${
            tone() === "warning"
              ? "text-warning"
              : tone() === "danger"
                ? "text-destructive"
                : "text-foreground"
          }`}
        >
          {props.title}
        </Text>
        <If when={props.description !== undefined}>
          <Text class="text-xs leading-4 text-text-secondary">{props.description}</Text>
        </If>
      </View>
      <If when={props.actionLabel !== undefined && props.onAction !== undefined}>
        <BaseButton
          accessibilityLabel={props.actionLabel}
          onPress={props.onAction}
          class={`flex-row items-center gap-1 rounded-(--radius-sm) px-2.5 py-1.5 hover:bg-surface-hover ${colorMotion} ${focusRing}`}
        >
          <Text class="text-xs font-medium text-action">{props.actionLabel}</Text>
          <Icon name="chevron-right" size="xs" tone="action" />
        </BaseButton>
      </If>
      <If when={props.onDismiss !== undefined}>
        <BaseButton
          accessibilityLabel={props.dismissLabel ?? "Close"}
          testID={props.dismissTestID}
          onPress={props.onDismiss}
          class={`size-7 items-center justify-center rounded-(--radius-sm) hover:bg-surface-hover active:bg-surface-active ${colorMotion} ${focusRing}`}
        >
          <Icon name="close" size="xs" tone="muted" />
        </BaseButton>
      </If>
    </View>
  );
}

/** Centered empty state with icon, explanation, and optional primary recovery action. */
export function EmptyState(props: {
  icon: IconName;
  title: string;
  description?: string;
  action?: JSX.Element;
}) {
  return (
    <View class="items-center justify-center gap-3 px-6 py-12">
      <Icon name={props.icon} size="xl" tone="muted" />
      <View class="items-center gap-1 max-w-80">
        <Text class="text-center text-sm leading-5 font-medium text-text-secondary">
          {props.title}
        </Text>
        <If when={props.description !== undefined}>
          <Text class="text-center text-xs leading-5 text-muted-foreground">
            {props.description}
          </Text>
        </If>
      </View>
      {props.action}
    </View>
  );
}
