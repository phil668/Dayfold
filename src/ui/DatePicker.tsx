import { signal, Text, View, type ViewRef } from "nsh";
import {
  DatePicker as BaseDatePicker,
  type CalendarEntry,
  type DateMatcher,
  type MenuPresentation,
} from "nsh/base";
import { Icon } from "./Icon";
import {
  colorMotion,
  focusRing,
  popupEnding,
  popupStarting,
  popupSurface,
} from "./motion";
import { adaptivePresentation, isMobileUI } from "./platform";

export type DatePickerLocale = "en" | "zh-CN" | "zh-TW";

export interface DatePickerProps {
  /** Controlled ISO date string (`"YYYY-MM-DD"`). */
  value: string | null;
  /** Change handler reporting the newly picked ISO date (`"YYYY-MM-DD"`). */
  onChange: (value: string) => void;
  /** Accessible name for screen readers and tests. */
  accessibilityLabel: string;
  /** Placeholder shown when `value` is empty. */
  placeholder?: string;
  /** Interface locale for month and weekday labels. */
  locale?: DatePickerLocale;
  /** Optional matcher disabling specific dates (e.g. `{ before: startDate }`). */
  disabledMatcher?: DateMatcher | null;
  /** Invalid state flag. */
  invalid?: boolean;
  /** Disables interaction. */
  disabled?: boolean;
  /** Overlay mode override. */
  presentation?: MenuPresentation;
  /** Associated error/help line ref. */
  accessibilityDescribedBy?: ViewRef | null;
  /** Stable test identifier. */
  testID?: string;
  /** Layout classes from caller. */
  class?: string;
}

const WEEKDAYS_EN = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const WEEKDAYS_ZH_CN = ["日", "一", "二", "三", "四", "五", "六"];
const WEEKDAYS_ZH_TW = ["日", "一", "二", "三", "四", "五", "六"];

const MONTHS_EN = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function formatMonthItem(month: number, loc: DatePickerLocale): string {
  if (loc === "en") return MONTHS_EN[month - 1] ?? String(month);
  return `${month}月`;
}

function formatWeekdayItem(dayOfWeek: number, loc: DatePickerLocale): string {
  if (loc === "en") return WEEKDAYS_EN[dayOfWeek] ?? "";
  if (loc === "zh-TW") return WEEKDAYS_ZH_TW[dayOfWeek] ?? "";
  return WEEKDAYS_ZH_CN[dayOfWeek] ?? "";
}

/**
 * Styled ISO single-date picker wrapping `nsh/base` `DatePicker`.
 * Renders as a popover on desktop and a bottom sheet on mobile.
 */
export function DatePicker(props: DatePickerProps) {
  const open = signal(false);
  const loc = (): DatePickerLocale => props.locale ?? "en";
  const presentation = () => adaptivePresentation(props.presentation);

  const renderCalendarItem = (entry: CalendarEntry) => {
    switch (entry.kind) {
      case "previous":
        return <Icon name="chevron-left" size="xs" tone="muted" />;
      case "next":
        return <Icon name="chevron-right" size="xs" tone="muted" />;
      case "monthToggle":
        return (
          <Text class="px-1.5 text-sm font-semibold text-foreground">
            {formatMonthItem(entry.month, loc())}
          </Text>
        );
      case "yearToggle":
        return (
          <Text class="px-1.5 text-sm font-semibold text-foreground tabular-nums">
            {String(entry.year)}
          </Text>
        );
      case "weekday":
        return (
          <Text class="text-xs font-medium text-muted-foreground">
            {formatWeekdayItem(entry.value, loc())}
          </Text>
        );
      case "month":
        return (
          <Text class="px-2 py-1 text-xs font-medium text-foreground group-selected:font-semibold group-selected:text-primary-foreground">
            {formatMonthItem(entry.month, loc())}
          </Text>
        );
      case "year":
        return (
          <Text class="px-2 py-1 text-xs font-medium text-foreground tabular-nums group-selected:font-semibold group-selected:text-primary-foreground">
            {String(entry.year)}
          </Text>
        );
      case "day":
        return (
          <Text class="text-xs tabular-nums text-foreground group-data-outside:text-text-tertiary group-selected:font-semibold group-selected:text-primary-foreground">
            {String(entry.value)}
          </Text>
        );
    }
  };

  return (
    <BaseDatePicker
      value={props.value || null}
      defaultMonth={props.value || undefined}
      dateFormat="%Y-%m-%d"
      firstDayOfWeek={1}
      disabled={props.disabled}
      disabledMatcher={props.disabledMatcher ?? null}
      presentation={presentation()}
      open={open()}
      onOpenChange={(e) => open.set(e.open)}
      onChange={(e) => {
        if (typeof e.value === "string" && e.value.length >= 10) {
          props.onChange(e.value.slice(0, 10));
        }
      }}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityDescribedBy={props.accessibilityDescribedBy ?? undefined}
      testID={props.testID}
      offset={4}
      class={`w-full min-w-0 flex-row items-center ${props.class ?? ""}`}
      trigger={
        <View
          class={`w-full flex-1 min-w-0 overflow-hidden flex-row items-center justify-between gap-2 rounded-(--radius) border bg-field ${
            isMobileUI() ? "min-h-11 px-3.5" : "min-h-9 px-2.5"
          } ${
            props.invalid
              ? "border-destructive"
              : open()
                ? "border-ring"
                : "border-input hover:border-muted-foreground"
          } ${colorMotion} ${focusRing}`}
        >
          <View class="flex-1 min-w-0 flex-row items-center gap-2">
            <View class="shrink-0">
              <Icon
                name="calendar-days"
                size="sm"
                tone={props.disabled ? "disabled" : "muted"}
              />
            </View>
            <Text
              class={`flex-1 min-w-0 truncate tabular-nums ${
                isMobileUI() ? "text-base" : "text-sm"
              } ${
                props.disabled
                  ? "text-text-disabled"
                  : props.value
                    ? "text-foreground"
                    : "text-text-tertiary"
              }`}
            >
              {props.value || props.placeholder || "YYYY-MM-DD"}
            </Text>
          </View>
          <View class="shrink-0">
            <Icon
              name={open() ? "chevron-up" : "chevron-down"}
              size="xs"
              tone={props.disabled ? "disabled" : "muted"}
            />
          </View>
        </View>
      }
      popupClass={
        presentation() === "sheet"
          ? "w-full rounded-t-(--radius-xl) border-t border-border bg-popover px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+16px)] shadow-xl"
          : `p-3 ${popupSurface}`
      }
      popupStartingClass={popupStarting}
      popupEndingClass={popupEnding}
      backdropClass={presentation() === "sheet" ? "bg-scrim" : "bg-transparent"}
      calendarClass="gap-2"
      headerClass="flex-row items-center justify-between gap-1 pb-1"
      bodyClass="gap-1"
      monthClass="gap-1"
      rowClass="flex-row items-center justify-between gap-0.5"
      itemClass={`group min-w-8 min-h-8 items-center justify-center rounded-(--radius-sm) px-1 text-xs tabular-nums text-foreground hover:bg-surface-hover active:bg-surface-active selected:bg-primary selected:text-primary-foreground data-today:border data-today:border-primary/60 data-outside:text-text-tertiary disabled:opacity-35 ${colorMotion} ${focusRing}`}
      renderItem={renderCalendarItem}
    />
  );
}
