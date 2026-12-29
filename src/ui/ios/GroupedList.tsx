import { Text, View, type JSX } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Icon } from "../Icon";
import { colorMotion } from "../motion";
import { isLargeTextScale } from "../platform";

/** Section heading above an inset-grouped card (Apple Settings / Reminders style). */
export function IOSSectionHeader(props: {
  title: string;
  trailing?: JSX.Element;
  class?: string;
}) {
  return (
    <View
      class={`flex-row items-center justify-between gap-2 px-5 pb-1.5 pt-1 ${props.class ?? ""}`}
    >
      <Text
        role="header"
        class="flex-1 text-[13px] leading-[18px] font-medium text-ios-label-secondary"
      >
        {props.title}
      </Text>
      {props.trailing}
    </View>
  );
}

/** Footnote caption below an inset-grouped card. */
export function IOSSectionFooter(props: { text: string; class?: string }) {
  return (
    <Text
      class={`px-5 pt-1.5 text-[13px] leading-[18px] text-ios-label-secondary ${props.class ?? ""}`}
    >
      {props.text}
    </Text>
  );
}

/** Inset hairline separator aligned to the leading text spine inside a grouped card. */
export function IOSInsetSeparator(props: { insetLeft?: number }) {
  return (
    <View
      class="h-[0.5px] bg-ios-separator"
      style={{ marginLeft: props.insetLeft ?? 16 }}
    />
  );
}

/**
 * Apple HIG Inset Grouped container (`secondarySystemGroupedBackground` on `systemGroupedBackground`,
 * `14pt` continuous corners, no heavy border or drop shadow).
 */
export function IOSGroupedSection(props: {
  header?: string;
  headerTrailing?: JSX.Element;
  footer?: string;
  elevated?: boolean;
  class?: string;
  testID?: string;
  children: JSX.Element;
}) {
  return (
    <View class={`w-full ${props.class ?? ""}`} testID={props.testID}>
      <If when={props.header !== undefined}>
        <IOSSectionHeader title={props.header!} trailing={props.headerTrailing} />
      </If>
      <View
        class={`mx-4 overflow-hidden rounded-(--radius-ios-group) ${
          props.elevated ? "bg-ios-grouped-elevated" : "bg-ios-grouped-surface"
        }`}
        style={{ borderCurve: "continuous" }}
      >
        {props.children}
      </View>
      <If when={props.footer !== undefined}>
        <IOSSectionFooter text={props.footer!} />
      </If>
    </View>
  );
}

export interface IOSGroupedRowProps {
  /** Primary row label (17pt iOS Body). */
  label: string;
  /** Optional secondary subtitle under label (13pt Footnote). */
  subtitle?: string;
  /** Optional trailing value text (17pt secondary label). */
  value?: string;
  /** Value visual tone (`default`, `action`, `warning`, `destructive`, `success`). */
  valueTone?: "default" | "action" | "warning" | "destructive" | "success";
  /** Row label tone (`default`, `action`, `destructive`). */
  labelTone?: "default" | "action" | "destructive";
  /** Optional leading element (icon, project dot, glyph). */
  leading?: JSX.Element;
  /** Optional custom trailing element (Switch, badge, progress). */
  trailing?: JSX.Element;
  /** Shows iOS disclosure chevron (`>`). */
  chevron?: boolean;
  /** Shows iOS trailing checkmark for selected single-choice rows. */
  checked?: boolean;
  /** Renders a subtle inset hairline separator below this row. */
  separator?: boolean;
  /** Leading inset for separator (default 16pt, or 48pt when row has leading icon). */
  separatorInset?: number;
  /** Disables press interaction. */
  disabled?: boolean;
  /** Accessible name override. */
  accessibilityLabel?: string;
  /** Stable test identifier. */
  testID?: string;
  /** Press handler; when omitted renders a static (read-only) row. */
  onPress?: () => void;
  /** Long press handler (e.g. context action sheet). */
  onLongPress?: () => void;
}

/**
 * Standard iOS Inset Grouped row (`min-h-11` / 44pt+, 17pt Body, Dynamic Type stacking).
 */
export function IOSGroupedRow(props: IOSGroupedRowProps) {
  const labelClass = () => {
    if (props.labelTone === "action") return "text-action font-normal";
    if (props.labelTone === "destructive") return "text-destructive font-normal";
    return "text-ios-label font-normal";
  };

  const valueClass = () => {
    switch (props.valueTone) {
      case "action":
        return "text-action";
      case "warning":
        return "text-warning";
      case "destructive":
        return "text-destructive";
      case "success":
        return "text-success";
      default:
        return "text-ios-label-secondary";
    }
  };

  const stackValue = () => isLargeTextScale() && Boolean(props.value);

  const rowContent = (
    <View class="w-full flex-row items-center gap-3 px-4 py-3 min-h-[44px]">
      <If when={props.leading !== undefined}>
        <View class="shrink-0 items-center justify-center">{props.leading}</View>
      </If>

      <View
        class={`flex-1 min-w-0 ${
          stackValue()
            ? "flex-col items-start gap-0.5"
            : "flex-row items-center justify-between gap-3"
        }`}
      >
        <View class={stackValue() ? "w-full gap-0.5" : "flex-1 min-w-0 gap-0.5"}>
          <Text
            class={`text-[17px] leading-[22px] ${labelClass()} ${
              props.disabled ? "opacity-40" : ""
            }`}
          >
            {props.label}
          </Text>
          <If when={props.subtitle !== undefined && props.subtitle.length > 0}>
            <Text class="text-[13px] leading-[18px] text-ios-label-secondary">
              {props.subtitle}
            </Text>
          </If>
        </View>

        <If when={props.value !== undefined && props.value.length > 0}>
          <Text
            class={`text-[16px] leading-[21px] tabular-nums ${valueClass()} ${
              stackValue() ? "" : "max-w-[56%] truncate text-right"
            }`}
          >
            {props.value}
          </Text>
        </If>
      </View>

      <If when={props.trailing !== undefined}>
        <View class="shrink-0">{props.trailing}</View>
      </If>

      <If when={props.checked}>
        <View class="shrink-0">
          <Icon name="check" size="md" tone="action" />
        </View>
      </If>

      <If when={props.chevron}>
        <View class="shrink-0 opacity-60">
          <Icon name="chevron-right" size="sm" tone="tertiary" />
        </View>
      </If>
    </View>
  );

  return (
    <View class="w-full" onLongPress={props.onLongPress}>
      <If
        when={props.onPress !== undefined}
        else={
          <View testID={props.testID} accessibilityLabel={props.accessibilityLabel ?? props.label}>
            {rowContent}
          </View>
        }
      >
        <BaseButton
          disabled={props.disabled}
          accessibilityLabel={props.accessibilityLabel ?? props.label}
          testID={props.testID}
          onPress={props.onPress}
          class={`w-full items-stretch justify-start bg-transparent active:bg-ios-row-active ${colorMotion}`}
        >
          {rowContent}
        </BaseButton>
      </If>

      <If when={props.separator}>
        <IOSInsetSeparator insetLeft={props.separatorInset ?? (props.leading ? 48 : 16)} />
      </If>
    </View>
  );
}
