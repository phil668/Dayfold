import { Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import {
  buildMonthCalendarWeeks,
  getMondayFirstWeekdayHeaders,
  type CnCalendarDayInfo,
} from "../../cnCalendar";
import {
  activeLocale,
  activeTemplate,
  currentMonth,
  currentMonthDay,
  dismissTemplateNotice,
  formatDayHeading,
  formatHours,
  formatHoursNumber,
  formatMonthHeading,
  formatShortDate,
  formatWeekday,
  isLeaveWorkLog,
  isProblemOnly,
  isTemplateNoticeDismissed,
  jumpToTodayMonth,
  logsInMonth,
  logValidationById,
  monthPreview,
  openEditLogModal,
  openNewLogModal,
  openTemplateModal,
  splitSummaryText,
  stepActiveMonth,
  t,
  tBackend,
  todayDate,
  toggleMonthDayFilter,
  toggleProblemOnly,
} from "../../store";
import { colorMotion, Icon, ProgressMeter } from "../../ui";
import { isLargeTextScale, selectionHaptic } from "../../ui/platform";
import {
  IOSGroupedRow,
  IOSGroupedSection,
  IOSInsetSeparator,
  IOSSegmentedControl,
} from "../../ui/ios";

interface IOSEnrichedDay {
  info: CnCalendarDayInfo;
  minutes: number;
  hasProblem: boolean;
  isToday: boolean;
  isElapsed: boolean;
  isMissing: boolean;
  isUnderTarget: boolean;
}

/**
 * Native iOS Monthly Timesheet screen:
 * 1. Clean month header (`2026 年 12 月` + `‹` `›`)
 * 2. Monthly hours summary card (`165.5 / 184 小时`, progress bar, pending review row, incomplete day chips)
 * 3. Quiet, border-free iOS Calendar (normal 8h days stay calm; missing / under-target / problem days stand out)
 *    with automatic Day List mode option under Accessibility Large Text
 * 4. Selected day / filtered work logs in an Inset Grouped list
 */
export function IOSMonthTimesheetView() {
  const displayMode = signal<"grid" | "list">("grid");
  const preview = () => monthPreview();
  const monthLogs = () => logsInMonth(currentMonth());
  const weekdayHeaders = () => getMondayFirstWeekdayHeaders(activeLocale());
  const isViewingCurrentMonth = () =>
    currentMonth() === todayDate().slice(0, 7);

  const calendarData = () => {
    const ym = currentMonth();
    const today = todayDate();
    const { weeks, days } = buildMonthCalendarWeeks(ym, activeLocale());

    const byDate = new Map<string, { minutes: number; hasProblem: boolean }>();
    for (const log of monthLogs()) {
      const prev = byDate.get(log.workDate) ?? { minutes: 0, hasProblem: false };
      const v = logValidationById(log.id);
      const bad = Boolean(v && v.blockingErrors.length > 0);
      byDate.set(log.workDate, {
        minutes: prev.minutes + log.durationMinutes,
        hasProblem: prev.hasProblem || bad,
      });
    }

    const enrichedByIso = new Map<string, IOSEnrichedDay>();
    const requiredWorkdays: IOSEnrichedDay[] = [];
    const elapsedWorkdays: IOSEnrichedDay[] = [];
    const incompleteWorkdays: IOSEnrichedDay[] = [];

    for (const info of days) {
      const stats = byDate.get(info.iso) ?? { minutes: 0, hasProblem: false };
      const isToday = info.iso === today;
      const isElapsed = info.iso <= today;
      const isMissing = info.isRequiredWorkday && isElapsed && stats.minutes === 0;
      const isUnderTarget =
        info.isRequiredWorkday &&
        isElapsed &&
        stats.minutes > 0 &&
        stats.minutes < 480;

      const entry: IOSEnrichedDay = {
        info,
        minutes: stats.minutes,
        hasProblem: stats.hasProblem,
        isToday,
        isElapsed,
        isMissing,
        isUnderTarget,
      };
      enrichedByIso.set(info.iso, entry);

      if (info.isRequiredWorkday) {
        requiredWorkdays.push(entry);
        if (isElapsed) {
          elapsedWorkdays.push(entry);
          if (stats.minutes < 480) {
            incompleteWorkdays.push(entry);
          }
        }
      }
    }

    const loggedWorkdayCount = requiredWorkdays.filter((d) => d.minutes > 0).length;
    const totalRequiredWorkdays = requiredWorkdays.length;
    const targetMinutes = totalRequiredWorkdays * 480;

    return {
      weeks,
      days: days.map((d) => enrichedByIso.get(d.iso)!),
      enrichedByIso,
      loggedWorkdayCount,
      totalRequiredWorkdays,
      elapsedWorkdayCount: elapsedWorkdays.length,
      targetMinutes,
      incompleteWorkdays,
    };
  };

  const filteredLogs = () => {
    const selDay = currentMonthDay();
    const onlyProb = isProblemOnly();
    return monthLogs().filter((l) => {
      if (selDay && l.workDate !== selDay) return false;
      if (onlyProb) {
        const v = logValidationById(l.id);
        return Boolean(v && v.blockingErrors.length > 0);
      }
      return true;
    });
  };

  const recordsHeading = () => {
    if (isProblemOnly()) return t("month.pendingListTitle");
    const day = currentMonthDay();
    if (day) return `${formatDayHeading(day)} · ${formatWeekday(day)}`;
    return t("month.recordsListTitle");
  };

  const activeMode = () => (isLargeTextScale() ? displayMode() : "grid");
  const listModeDays = () =>
    calendarData().days.filter(
      (d) => d.minutes > 0 || d.isMissing || d.isToday || d.hasProblem,
    );

  return (
    <Scroll class="flex-1 bg-ios-grouped-bg" contentClass="pt-2 pb-28 gap-5">
      {/* 1. Month Navigation Header */}
      <View class="flex-row items-center justify-between gap-2 px-5">
        <View class="flex-row items-center gap-2 flex-1 min-w-0">
          <Text class="text-[20px] leading-[25px] font-bold text-ios-label tabular-nums">
            {formatMonthHeading(currentMonth())}
          </Text>
          <If when={!isViewingCurrentMonth()}>
            <BaseButton
              accessibilityLabel={t("month.todayBtn")}
              onPress={() => {
                selectionHaptic();
                jumpToTodayMonth();
              }}
              class="min-h-[30px] items-center justify-center rounded-(--radius-full) bg-primary-light px-2.5 active:opacity-75"
            >
              <Text class="text-[13px] font-semibold text-action">
                {t("month.todayBtn")}
              </Text>
            </BaseButton>
          </If>
        </View>

        <View class="flex-row items-center gap-1">
          <BaseButton
            accessibilityLabel={t("month.prevMonth")}
            testID="month-prev-btn"
            onPress={() => {
              selectionHaptic();
              stepActiveMonth(-1);
            }}
            class="size-[44px] items-center justify-center rounded-(--radius-full) active:bg-ios-row-active"
          >
            <Icon name="chevron-left" size="md" tone="action" />
          </BaseButton>
          <BaseButton
            accessibilityLabel={t("month.nextMonth")}
            testID="month-next-btn"
            onPress={() => {
              selectionHaptic();
              stepActiveMonth(1);
            }}
            class="size-[44px] items-center justify-center rounded-(--radius-full) active:bg-ios-row-active"
          >
            <Icon name="chevron-right" size="md" tone="action" />
          </BaseButton>
        </View>
      </View>

      {/* 2. Monthly Hours Summary + Pending Review / Missing Workdays */}
      <IOSGroupedSection testID="month-benchmark-card">
        <View class="gap-3.5 p-4">
          <View class="flex-row items-baseline justify-between gap-2">
            <View class="flex-row flex-wrap items-baseline gap-1.5">
              <Text class="text-[28px] leading-[34px] font-bold text-ios-label tabular-nums">
                {formatHoursNumber(preview().totalMinutes)}
              </Text>
              <Text class="text-[15px] leading-[20px] text-ios-label-secondary tabular-nums">
                {`/ ${formatHours(calendarData().targetMinutes)}`}
              </Text>
            </View>

            <If when={preview().blockingLogCount === 0 && preview().logCount > 0}>
              <View class="flex-row items-center gap-1">
                <Icon name="circle-check" size="sm" tone="success" />
                <Text class="text-[13px] font-medium text-success">
                  {preview().canExport
                    ? t("month.readyToExport")
                    : t("month.fieldsComplete")}
                </Text>
              </View>
            </If>
          </View>

          <ProgressMeter
            ratio={
              preview().totalMinutes / Math.max(1, calendarData().targetMinutes)
            }
            warning={preview().blockingLogCount > 0}
          />

          {/* Compact 3-stat line */}
          <View class="flex-row items-center justify-between pt-0.5">
            <Text class="text-[13px] text-ios-label-secondary tabular-nums">
              {`${t("month.workdaysLabel")} ${calendarData().loggedWorkdayCount} / ${calendarData().totalRequiredWorkdays}`}
            </Text>
            <Text class="text-[13px] text-ios-label-secondary tabular-nums">
              {`${t("month.logsLabel")} ${preview().logCount} · ${t("month.rowsLabel")} ${preview().exportRowCount}`}
            </Text>
          </View>

          {/* Incomplete / Missing Workdays quick chips */}
          <If when={calendarData().incompleteWorkdays.length > 0}>
            <View class="gap-2 border-t border-ios-separator pt-3">
              <View class="flex-row items-center gap-1.5">
                <Icon name="circle-alert" size="xs" tone="warning" />
                <Text class="text-[13px] font-medium text-warning">
                  {t("month.incompleteWorkdays", {
                    count: calendarData().incompleteWorkdays.length,
                  })}
                </Text>
              </View>
              <View class="flex-row flex-wrap gap-2">
                <Each
                  of={calendarData().incompleteWorkdays.slice(0, 6)}
                  key={(d) => d.info.iso}
                >
                  {(item) => (
                    <BaseButton
                      accessibilityLabel={`${formatShortDate(item().info.iso)} ${formatHours(item().minutes)}`}
                      testID={`missing-day-chip-${item().info.iso}`}
                      onPress={() => {
                        selectionHaptic();
                        if (item().minutes === 0) {
                          openNewLogModal(null, item().info.iso);
                        } else {
                          toggleMonthDayFilter(item().info.iso);
                        }
                      }}
                      class="min-h-[34px] items-center justify-center rounded-(--radius-full) bg-warning-light px-3 active:opacity-75"
                    >
                      <Text class="text-[13px] font-medium text-warning tabular-nums">
                        {`${formatShortDate(item().info.iso)} · ${formatHours(item().minutes)}`}
                      </Text>
                    </BaseButton>
                  )}
                </Each>
              </View>
            </View>
          </If>
        </View>

        {/* Pending Review Action Row */}
        <If when={preview().blockingLogCount > 0}>
          <IOSInsetSeparator insetLeft={16} />
          <IOSGroupedRow
            label={t("ios.pendingReviewDetail", {
              count: preview().blockingLogCount,
            })}
            value={isProblemOnly() ? t("month.viewAll") : t("ios.viewDetails")}
            valueTone="warning"
            leading={<Icon name="circle-alert" size="md" tone="warning" />}
            chevron
            testID="month-toggle-problems"
            onPress={() => {
              selectionHaptic();
              toggleProblemOnly();
            }}
          />
        </If>

        {/* Single quiet template import entry ONLY when no template is linked */}
        <If when={!activeTemplate() && !isTemplateNoticeDismissed()}>
          <IOSInsetSeparator insetLeft={16} />
          <IOSGroupedRow
            label={t("month.importTemplateBtn").replace("…", "")}
            labelTone="action"
            subtitle={t("month.noTemplateTitle")}
            leading={<Icon name="file-spreadsheet" size="md" tone="action" />}
            trailing={
              <BaseButton
                accessibilityLabel={t("common.close")}
                testID="dismiss-template-banner"
                onPress={dismissTemplateNotice}
                class="size-[36px] items-center justify-center rounded-(--radius-full) active:bg-ios-row-active"
              >
                <Icon name="close" size="xs" tone="tertiary" />
              </BaseButton>
            }
            onPress={openTemplateModal}
          />
        </If>
      </IOSGroupedSection>

      {/* Large-text view mode toggle (Calendar Grid vs By-Day List) */}
      <If when={isLargeTextScale()}>
        <View class="px-4">
          <IOSSegmentedControl
            accessibilityLabel={t("nav.month")}
            cancelLabel={t("common.cancel")}
            value={displayMode()}
            onChange={(v) => displayMode.set(v as "grid" | "list")}
            options={[
              { value: "grid", label: t("ios.calendarModeGrid") },
              { value: "list", label: t("ios.calendarModeList") },
            ]}
          />
        </View>
      </If>

      {/* 3. Refined Quiet iOS Calendar (or Large-Text Day List) */}
      <If
        when={activeMode() === "grid"}
        else={
          <IOSGroupedSection header={t("ios.calendarModeList")}>
            <Each of={listModeDays()} key={(d) => d.info.iso}>
              {(day, idx) => (
                <IOSGroupedRow
                  label={`${formatDayHeading(day().info.iso)} · ${formatWeekday(day().info.iso)}`}
                  subtitle={day().info.shortTag}
                  value={
                    day().minutes > 0
                      ? formatHours(day().minutes)
                      : day().isMissing
                        ? "0 h"
                        : "—"
                  }
                  valueTone={
                    day().hasProblem || day().isMissing || day().isUnderTarget
                      ? "warning"
                      : "default"
                  }
                  checked={currentMonthDay() === day().info.iso}
                  separator={idx() < listModeDays().length - 1}
                  onPress={() => {
                    selectionHaptic();
                    toggleMonthDayFilter(day().info.iso);
                  }}
                />
              )}
            </Each>
          </IOSGroupedSection>
        }
      >
        <IOSGroupedSection testID="month-calendar-grid">
          <View class="gap-1.5 px-2.5 py-3">
            {/* Weekday headers */}
            <View class="flex-row items-center pb-1">
              <Each of={weekdayHeaders()} key={(_, idx) => idx}>
                {(wd, idx) => (
                  <View class="flex-1 items-center">
                    <Text
                      class={`text-[12px] font-medium ${
                        idx() >= 5
                          ? "text-ios-label-tertiary"
                          : "text-ios-label-secondary"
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
              <Each of={calendarData().weeks} key={(_, wIdx) => wIdx}>
                {(week) => (
                  <View class="flex-row items-center">
                    <Each of={week()} key={(cell) => cell.key}>
                      {(cell) => (
                        <View class="flex-1 items-center">
                          <If
                            when={cell().day}
                            else={<View class="h-[52px] w-full" />}
                          >
                            {(dayInfo) => {
                              const entry = () =>
                                calendarData().enrichedByIso.get(dayInfo().iso)!;
                              const isSelected = () =>
                                currentMonthDay() === dayInfo().iso;
                              const isQuiet = () =>
                                dayInfo().kind === "weekend" ||
                                dayInfo().kind === "holiday";
                              const needsAttention = () =>
                                entry().hasProblem ||
                                entry().isMissing ||
                                entry().isUnderTarget;

                              return (
                                <BaseButton
                                  accessibilityLabel={`${formatDayHeading(dayInfo().iso)} ${
                                    entry().minutes > 0
                                      ? formatHours(entry().minutes)
                                      : ""
                                  }`}
                                  testID={`calendar-day-${dayInfo().iso}`}
                                  onPress={() => {
                                    selectionHaptic();
                                    toggleMonthDayFilter(dayInfo().iso);
                                  }}
                                  class={`h-[52px] w-full flex-col items-center justify-between rounded-[10px] py-1 ${
                                    isSelected()
                                      ? "bg-primary-light"
                                      : "bg-transparent active:bg-ios-row-active"
                                  } ${colorMotion}`}
                                  style={{ borderCurve: "continuous" }}
                                >
                                  {/* Day number circle */}
                                  <View
                                    class={`size-[26px] items-center justify-center rounded-(--radius-full) ${
                                      entry().isToday ? "bg-primary" : ""
                                    }`}
                                  >
                                    <Text
                                      class={`text-[14px] leading-[18px] tabular-nums ${
                                        entry().isToday
                                          ? "font-semibold text-primary-foreground"
                                          : isSelected()
                                            ? "font-semibold text-action"
                                            : isQuiet()
                                              ? "text-ios-label-tertiary"
                                              : "font-medium text-ios-label"
                                      }`}
                                    >
                                      {String(dayInfo().dayNum)}
                                    </Text>
                                  </View>

                                  {/* Bottom quiet hours or attention indicator */}
                                  <View class="flex-row items-center justify-center gap-0.5">
                                    <If when={needsAttention()}>
                                      <View class="size-[5px] rounded-(--radius-full) bg-warning" />
                                    </If>
                                    <If
                                      when={entry().minutes > 0}
                                      else={
                                        <If when={entry().isMissing}>
                                          <Text class="text-[10px] leading-[13px] font-medium text-warning tabular-nums">
                                            0h
                                          </Text>
                                        </If>
                                      }
                                    >
                                      <Text
                                        class={`text-[10px] leading-[13px] tabular-nums ${
                                          needsAttention()
                                            ? "font-semibold text-warning"
                                            : "text-ios-label-secondary"
                                        }`}
                                      >
                                        {`${formatHoursNumber(entry().minutes)}h`}
                                      </Text>
                                    </If>
                                    <If
                                      when={
                                        entry().minutes === 0 &&
                                        !entry().isMissing &&
                                        Boolean(dayInfo().shortTag)
                                      }
                                    >
                                      <Text
                                        class={`text-[10px] leading-[13px] font-medium ${
                                          dayInfo().kind === "holiday"
                                            ? "text-success"
                                            : "text-warning"
                                        }`}
                                      >
                                        {dayInfo().shortTag}
                                      </Text>
                                    </If>
                                  </View>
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
        </IOSGroupedSection>
      </If>

      {/* 4. Work Records for Selected Day / Problem Filter / Month */}
      <View class="gap-2">
        <View class="flex-row items-center justify-between gap-2 px-5">
          <View class="flex-row items-center gap-2 flex-1 min-w-0">
            <Text
              role="header"
              class="truncate text-[17px] leading-[22px] font-semibold text-ios-label"
            >
              {recordsHeading()}
            </Text>
            <If when={currentMonthDay() !== null || isProblemOnly()}>
              <BaseButton
                accessibilityLabel={t("month.viewAll")}
                onPress={() => {
                  selectionHaptic();
                  if (isProblemOnly()) toggleProblemOnly();
                  else toggleMonthDayFilter(null);
                }}
                class="min-h-[30px] items-center justify-center rounded-(--radius-full) bg-ios-fill px-2.5 active:opacity-70"
              >
                <Text class="text-[12px] font-medium text-ios-label-secondary">
                  {t("month.viewAll")}
                </Text>
              </BaseButton>
            </If>
          </View>

          <BaseButton
            accessibilityLabel={t("daily.logProgress")}
            onPress={() => {
              selectionHaptic();
              openNewLogModal(null, currentMonthDay());
            }}
            class="min-h-[40px] flex-row items-center gap-1 rounded-(--radius-full) bg-primary-light px-3 active:opacity-75"
          >
            <Icon name="plus" size="xs" tone="action" />
            <Text class="text-[14px] font-semibold text-action">
              {t("ios.logHoursShort")}
            </Text>
          </BaseButton>
        </View>

        <IOSGroupedSection>
          <If
            when={filteredLogs().length > 0}
            else={
              <View class="items-center justify-center gap-2 px-6 py-8">
                <Text class="text-[15px] text-ios-label-secondary">
                  {t("month.emptyTitle")}
                </Text>
              </View>
            }
          >
            <View>
              <Each of={filteredLogs()} key={(l) => l.id}>
                {(entry, idx) => {
                  const validation = () => logValidationById(entry().id);
                  const blocking = () => validation()?.blockingErrors ?? [];
                  const isSplit = () => entry().durationMinutes > 240;
                  const isLeave = () => isLeaveWorkLog(entry());
                  const displayIdent = () =>
                    isLeave() ? t("logComposer.leaveItem") : entry().issueIdentifier;

                  return (
                    <View>
                      <BaseButton
                        accessibilityLabel={`${displayIdent()} ${entry().activity}`}
                        testID={`month-log-${entry().id}`}
                        onPress={() => openEditLogModal(entry().id)}
                        class={`w-full items-stretch justify-start px-4 py-3.5 active:bg-ios-row-active ${colorMotion}`}
                      >
                        <View class="w-full gap-1.5">
                          <View class="flex-row items-baseline justify-between gap-2">
                            <View class="flex-row items-center gap-2 min-w-0 flex-1">
                              <Text class="text-[13px] text-ios-label-secondary tabular-nums">
                                {`${formatShortDate(entry().workDate)} ${formatWeekday(entry().workDate)}`}
                              </Text>
                              <Text class="font-mono text-[12px] text-ios-label-tertiary">
                                {displayIdent()}
                              </Text>
                            </View>
                            <View class="flex-row items-baseline gap-1.5 shrink-0">
                              <If when={isSplit()}>
                                <Text class="text-[12px] text-action tabular-nums">
                                  {splitSummaryText(
                                    entry().durationMinutes,
                                    isLeave(),
                                  )}
                                </Text>
                              </If>
                              <Text class="text-[15px] font-semibold text-ios-label tabular-nums">
                                {formatHours(entry().durationMinutes)}
                              </Text>
                            </View>
                          </View>

                          <Text class="text-[16px] leading-[22px] font-medium text-ios-label">
                            {entry().activity}
                          </Text>

                          <If
                            when={blocking().length > 0}
                            else={
                              <Text class="text-[14px] leading-[19px] text-ios-label-secondary">
                                {entry().deliverable || t("issue.leaveRecord")}
                              </Text>
                            }
                          >
                            <View class="flex-row items-center gap-1.5">
                              <Icon name="circle-alert" size="xs" tone="warning" />
                              <Text class="text-[13px] font-medium text-warning">
                                {tBackend(blocking()[0] ?? "")}
                              </Text>
                            </View>
                          </If>

                          <Text class="text-[12px] text-ios-label-tertiary">
                            {`${
                              isLeave()
                                ? "—"
                                : entry().resourceCode || t("month.noResource")
                            } · ${entry().workType}`}
                          </Text>
                        </View>
                      </BaseButton>
                      <If when={idx() < filteredLogs().length - 1}>
                        <IOSInsetSeparator insetLeft={16} />
                      </If>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
        </IOSGroupedSection>
      </View>
    </Scroll>
  );
}
