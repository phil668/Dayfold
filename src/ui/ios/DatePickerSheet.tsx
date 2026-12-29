import { signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import {
  buildMonthCalendarWeeks,
  getMondayFirstWeekdayHeaders,
} from "../../cnCalendar";
import {
  activeLocale,
  formatMonthHeading,
  shiftIsoDate,
  shiftIsoMonth,
  t,
  todayDate,
} from "../../store";
import { Icon } from "../Icon";
import { colorMotion } from "../motion";
import { selectionHaptic } from "../platform";
import { IOSModalSheet } from "./Sheet";

export interface IOSDatePickerSheetProps {
  /** Controlled open flag. */
  open: boolean;
  /** Syncs controlled open state. */
  onOpenChange: (open: boolean) => void;
  /** Sheet title. */
  title: string;
  /** Current ISO date `"YYYY-MM-DD"`. */
  value: string;
  /** Optional minimum ISO date `"YYYY-MM-DD"`. */
  minDate?: string | null;
  /** Selection callback. */
  onSelect: (isoDate: string) => void;
}

/**
 * Clean iOS pageSheet calendar date picker with Today / Yesterday shortcuts and 44pt day targets.
 */
export function IOSDatePickerSheet(props: IOSDatePickerSheetProps) {
  const viewingMonth = signal<string>((props.value || todayDate()).slice(0, 7));

  const syncMonth = () => {
    const base = props.value || todayDate();
    if (/^\d{4}-\d{2}-\d{2}$/.test(base)) {
      viewingMonth.set(base.slice(0, 7));
    }
  };

  const weekdayHeaders = () => getMondayFirstWeekdayHeaders(activeLocale());
  const weeks = () => buildMonthCalendarWeeks(viewingMonth(), activeLocale()).weeks;
  const today = () => todayDate();
  const yesterday = () => shiftIsoDate(todayDate(), -1);

  const pick = (iso: string) => {
    if (props.minDate && iso < props.minDate) return;
    selectionHaptic();
    props.onSelect(iso);
    props.onOpenChange(false);
  };

  return (
    <IOSModalSheet
      open={props.open}
      onOpenChange={(next) => {
        if (next) syncMonth();
        props.onOpenChange(next);
      }}
      title={props.title}
      cancelLabel={t("common.cancel")}
      detents={["medium", "large"]}
      defaultDetent="medium"
    >
      <View class="gap-4 px-4">
        {/* Quick shortcuts: Today / Yesterday */}
        <View class="flex-row items-center gap-2">
          <BaseButton
            accessibilityLabel={t("logComposer.today")}
            onPress={() => pick(today())}
            class={`flex-1 min-h-[44px] items-center justify-center rounded-(--radius-ios-group) ${
              props.value === today()
                ? "bg-primary"
                : "bg-ios-grouped-elevated active:bg-ios-row-active"
            } ${colorMotion}`}
            style={{ borderCurve: "continuous" }}
          >
            <Text
              class={`text-[15px] font-semibold ${
                props.value === today() ? "text-primary-foreground" : "text-action"
              }`}
            >
              {t("logComposer.today")}
            </Text>
          </BaseButton>

          <If when={!props.minDate || yesterday() >= props.minDate}>
            <BaseButton
              accessibilityLabel={t("daily.prevDay")}
              onPress={() => pick(yesterday())}
              class={`flex-1 min-h-[44px] items-center justify-center rounded-(--radius-ios-group) ${
                props.value === yesterday()
                  ? "bg-primary"
                  : "bg-ios-grouped-elevated active:bg-ios-row-active"
              } ${colorMotion}`}
              style={{ borderCurve: "continuous" }}
            >
              <Text
                class={`text-[15px] font-medium ${
                  props.value === yesterday()
                    ? "text-primary-foreground"
                    : "text-ios-label"
                }`}
              >
                {t("daily.prevDay")}
              </Text>
            </BaseButton>
          </If>
        </View>

        {/* Calendar Card */}
        <View
          class="gap-2 rounded-(--radius-ios-group) bg-ios-grouped-elevated p-3"
          style={{ borderCurve: "continuous" }}
        >
          {/* Month Header */}
          <View class="flex-row items-center justify-between px-1">
            <BaseButton
              accessibilityLabel={t("month.prevMonth")}
              onPress={() => viewingMonth.set(shiftIsoMonth(viewingMonth(), -1))}
              class="size-[44px] items-center justify-center rounded-(--radius-full) active:bg-ios-row-active"
            >
              <Icon name="chevron-left" size="md" tone="action" />
            </BaseButton>

            <Text class="text-[17px] font-semibold text-ios-label tabular-nums">
              {formatMonthHeading(viewingMonth())}
            </Text>

            <BaseButton
              accessibilityLabel={t("month.nextMonth")}
              onPress={() => viewingMonth.set(shiftIsoMonth(viewingMonth(), 1))}
              class="size-[44px] items-center justify-center rounded-(--radius-full) active:bg-ios-row-active"
            >
              <Icon name="chevron-right" size="md" tone="action" />
            </BaseButton>
          </View>

          {/* Weekday Row */}
          <View class="flex-row items-center">
            <Each of={weekdayHeaders()} key={(_, idx) => idx}>
              {(wd, idx) => (
                <View class="flex-1 items-center py-1">
                  <Text
                    class={`text-[12px] font-medium ${
                      idx() >= 5 ? "text-ios-label-tertiary" : "text-ios-label-secondary"
                    }`}
                  >
                    {wd()}
                  </Text>
                </View>
              )}
            </Each>
          </View>

          {/* Weeks */}
          <View class="gap-1">
            <Each of={weeks()} key={(_, wIdx) => wIdx}>
              {(week) => (
                <View class="flex-row items-center">
                  <Each of={week()} key={(c) => c.key}>
                    {(cell) => (
                      <View class="flex-1 items-center justify-center">
                        <If
                          when={cell().day}
                          else={<View class="h-[40px] w-full" />}
                        >
                          {(d) => {
                            const selected = () => props.value === d().iso;
                            const isTodayCell = () => d().iso === today();
                            const disabled = () =>
                              Boolean(props.minDate && d().iso < props.minDate);
                            return (
                              <BaseButton
                                disabled={disabled()}
                                accessibilityLabel={d().iso}
                                onPress={() => pick(d().iso)}
                                class={`size-[40px] items-center justify-center rounded-(--radius-full) ${
                                  selected()
                                    ? "bg-primary"
                                    : isTodayCell()
                                      ? "bg-primary-light"
                                      : "bg-transparent active:bg-ios-row-active"
                                } disabled:opacity-30 ${colorMotion}`}
                              >
                                <Text
                                  class={`text-[16px] tabular-nums ${
                                    selected()
                                      ? "font-semibold text-primary-foreground"
                                      : isTodayCell()
                                        ? "font-semibold text-action"
                                        : d().kind === "weekend" || d().kind === "holiday"
                                          ? "text-ios-label-secondary"
                                          : "text-ios-label"
                                  }`}
                                >
                                  {String(d().dayNum)}
                                </Text>
                              </BaseButton>
                            );
                          }}
                        </If>
                      </View>
                    )}
                  </Each>
                </View>
              )}
            </Each>
          </View>
        </View>
      </View>
    </IOSModalSheet>
  );
}
