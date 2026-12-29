import { Text, View } from "nsh";
import { Button as BaseButton, Tooltip as BaseTooltip } from "nsh/base";
import { colorMotion, focusRing } from "./motion";
import { isMobileUI } from "./platform";

export type CalendarCellTone = "workday" | "weekend" | "holiday" | "makeup";

export interface CalendarDayCellProps {
  /** Day of month (`1..=31`). */
  dayNum: number;
  /** Scheduling kind under China calendar. */
  kind: CalendarCellTone;
  /** Optional compact tag (`"休"`, `"国庆"`, `"班"`, `"Off"`, `"Work"`). */
  shortTag?: string;
  /** Formatted logged hours label (e.g. `"8 h"`, `"5.5 h"`), or empty when 0. */
  hoursText: string;
  /** Ratio `0..=1` against 8h daily target. */
  fillRatio: number;
  /** True when this cell is today's date. */
  isToday: boolean;
  /** True when currently selected as the active day filter. */
  selected: boolean;
  /** True when any log on this day has a blocking review error. */
  hasProblem: boolean;
  /** True when an elapsed required workday has 0 logged hours. */
  isMissing: boolean;
  /** True when an elapsed required workday has `0 < hours < 8`. */
  isUnderTarget: boolean;
  /** Column index `0..=6` (controls hairline borders). */
  colIndex: number;
  /** Row index `0..=5` (controls top hairline border). */
  rowIndex: number;
  /** Full accessible name & desktop tooltip line. */
  tooltipText: string;
  /** Stable test identifier (`calendar-day-YYYY-MM-DD`). */
  testID?: string;
  /** Click handler (toggles day filter). */
  onPress: () => void;
}

/**
 * Interactive single day cell inside the Monthly Timesheet 7-column calendar grid,
 * built on `nsh/base` `Button` + `Tooltip` with full keyboard focus & reduced-motion support.
 */
export function CalendarDayCell(props: CalendarDayCellProps) {
  const isQuietDay = () => props.kind === "weekend" || props.kind === "holiday";
  const fillPct = () => Math.max(0, Math.min(100, Math.round(props.fillRatio * 100)));

  const cellBg = () => {
    if (props.selected) return "bg-surface-selected";
    if (props.isMissing) return "bg-warning-light/45 hover:bg-warning-light/75 active:bg-surface-active";
    if (isQuietDay()) return "bg-surface-subtle/55 hover:bg-surface-hover active:bg-surface-active";
    return "bg-card hover:bg-surface-hover active:bg-surface-active";
  };

  const tagTone = () => {
    if (props.kind === "makeup") return "text-warning";
    if (props.kind === "holiday") return "text-success";
    return "text-text-tertiary";
  };

  const barFillClass = () => {
    if (props.hasProblem || props.isUnderTarget) return "bg-warning";
    return "bg-chart-bar";
  };

  return (
    <BaseButton
      accessibilityLabel={props.tooltipText}
      testID={props.testID}
      onPress={props.onPress}
      tooltip={
        !isMobileUI() ? (
          <BaseTooltip
            placement="top"
            offset={6}
            class="rounded-(--radius-sm) bg-tooltip px-2.5 py-1 shadow-md"
          >
            <Text class="text-xs text-tooltip-foreground">{props.tooltipText}</Text>
          </BaseTooltip>
        ) : undefined
      }
      class={`w-full flex-col items-stretch justify-between ${
        isMobileUI() ? "h-13 px-1.5 py-1.5" : "h-15 px-2 py-1.5"
      } ${props.rowIndex > 0 ? "border-t border-border-subtle" : ""} ${
        props.colIndex > 0 ? "border-l border-border-subtle" : ""
      } ${props.selected ? "border-ring" : ""} ${cellBg()} ${colorMotion} ${focusRing}`}
    >
      {/* Top row: Day number + Holiday/Makeup tag or problem dot */}
      <View class="w-full flex-row items-center justify-between gap-1">
        <View
          class={
            props.isToday
              ? "rounded-(--radius-micro) bg-primary px-1"
              : ""
          }
        >
          <Text
            class={`text-xs leading-4 tabular-nums ${
              props.isToday
                ? "font-semibold text-primary-foreground"
                : props.selected
                  ? "font-semibold text-foreground"
                  : isQuietDay()
                    ? "text-text-tertiary"
                    : "font-medium text-foreground"
            }`}
          >
            {String(props.dayNum)}
          </Text>
        </View>

        <View class="flex-row items-center gap-1 min-w-0">
          <If when={props.shortTag !== undefined}>
            <Text class={`truncate text-xs leading-4 font-medium ${tagTone()}`}>
              {props.shortTag}
            </Text>
          </If>
          <If when={props.hasProblem}>
            <View class="size-1.5 shrink-0 rounded-(--radius-full) bg-warning" />
          </If>
        </View>
      </View>

      {/* Bottom row: Hours readout + 3px progress bar */}
      <View class="w-full gap-1">
        <If
          when={props.hoursText.length > 0}
          else={
            <If when={props.isMissing}>
              <Text class="text-xs leading-4 text-warning tabular-nums">0 h</Text>
            </If>
          }
        >
          <Text
            class={`text-xs leading-4 tabular-nums ${
              props.hasProblem
                ? "font-medium text-warning"
                : props.isUnderTarget
                  ? "text-text-secondary"
                  : "font-medium text-text-secondary"
            }`}
          >
            {props.hoursText}
          </Text>
        </If>

        <View
          class={`h-1 w-full overflow-hidden rounded-(--radius-full) ${
            props.isMissing
              ? "bg-warning/25"
              : props.hoursText.length > 0
                ? "bg-meter-empty"
                : "bg-transparent"
          }`}
        >
          <If when={fillPct() > 0}>
            <View
              class={`h-full rounded-(--radius-full) ${barFillClass()}`}
              style={{ width: `${fillPct()}%` }}
            />
          </If>
        </View>
      </View>
    </BaseButton>
  );
}

/** Empty leading/trailing padding cell outside the current month. */
export function CalendarPadCell(props: { colIndex: number; rowIndex: number }) {
  return (
    <View
      class={`w-full ${isMobileUI() ? "h-13" : "h-15"} bg-surface-subtle/30 ${
        props.rowIndex > 0 ? "border-t border-border-subtle" : ""
      } ${props.colIndex > 0 ? "border-l border-border-subtle" : ""}`}
    />
  );
}
