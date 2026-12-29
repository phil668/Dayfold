import { Scroll, Text, View } from "nsh";
import {
  buildMonthCalendarWeeks,
  getMondayFirstWeekdayHeaders,
  type CnCalendarDayInfo,
} from "../cnCalendar";
import {
  activeLocale,
  activeTemplate,
  currentMonth,
  currentMonthDay,
  dismissTemplateNotice,
  formatDayHeading,
  formatHours,
  formatMonthHeading,
  formatShortDate,
  formatWeekday,
  isLeaveWorkLog,
  isProblemOnly,
  isTemplateAdvisoryDismissed,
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
} from "../store";
import {
  Badge,
  Button,
  CalendarDayCell,
  CalendarPadCell,
  Callout,
  EmptyState,
  Icon,
  IconButton,
  InteractiveRow,
  isMobileUI,
  ProgressMeter,
} from "../ui";

interface EnrichedCalendarDay {
  info: CnCalendarDayInfo;
  minutes: number;
  hasProblem: boolean;
  isToday: boolean;
  isElapsed: boolean;
  isMissing: boolean;
  isUnderTarget: boolean;
}

/**
 * Monthly Timesheet Review with:
 * - Left: Compact Monday-first 7-column calendar with China statutory holidays & makeup workdays.
 * - Right: Monthly hours vs. standard workday benchmark and clickable incomplete/missing workday chips.
 */
export function MonthTimesheetView() {
  const preview = () => monthPreview();
  const monthLogs = () => logsInMonth(currentMonth());
  const weekdayHeaders = () => getMondayFirstWeekdayHeaders(activeLocale());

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

    const enrichedByIso = new Map<string, EnrichedCalendarDay>();
    const requiredWorkdays: EnrichedCalendarDay[] = [];
    const elapsedWorkdays: EnrichedCalendarDay[] = [];
    const incompleteWorkdays: EnrichedCalendarDay[] = [];

    for (const info of days) {
      const stats = byDate.get(info.iso) ?? { minutes: 0, hasProblem: false };
      const isToday = info.iso === today;
      const isElapsed = info.iso <= today;
      const isMissing = info.isRequiredWorkday && isElapsed && stats.minutes === 0;
      const isUnderTarget =
        info.isRequiredWorkday && isElapsed && stats.minutes > 0 && stats.minutes < 480;

      const entry: EnrichedCalendarDay = {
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

    const gridCells = weeks.flatMap((week, wIdx) =>
      week.map((cell, cIdx) => ({
        key: cell.key,
        rowIndex: wIdx,
        colIndex: cIdx,
        entry: cell.day ? enrichedByIso.get(cell.day.iso) ?? null : null,
      })),
    );

    return {
      gridCells,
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

  const buildDayTooltip = (entry: EnrichedCalendarDay): string => {
    const { info, minutes, isMissing } = entry;
    const base = `${formatDayHeading(info.iso)} · ${formatWeekday(info.iso)}`;
    const kindPart =
      info.kind === "holiday" && info.holidayName
        ? ` · ${info.holidayName}`
        : info.kind === "makeup"
          ? ` · ${t("month.dayTooltipMakeup")}`
          : info.kind === "weekend"
            ? ` · ${t("month.dayTooltipWeekend")}`
            : "";
    const hoursPart =
      minutes > 0
        ? ` · ${formatHours(minutes)}`
        : isMissing
          ? ` · ${t("month.dayTooltipMissing")}`
          : "";
    return `${base}${kindPart}${hoursPart}`;
  };

  const isViewingCurrentMonth = () => currentMonth() === todayDate().slice(0, 7);

  return (
    <Scroll class="flex-1" contentClass="pb-10">
      {/* Top summary: Template strip + Month controls + 7-Column Calendar & Benchmark Card */}
      <View
        class={`gap-4 border-b border-border-line ${
          isMobileUI() ? "px-4 pt-3 pb-4" : "px-6 pt-5 pb-5"
        }`}
      >
        {/* Active PM Template Status Strip */}
        <If
          when={activeTemplate()}
          else={
            <If when={!isTemplateNoticeDismissed()}>
              <Callout
                tone="info"
                icon="file-spreadsheet"
                title={t("month.noTemplateTitle")}
                actionLabel={t("month.importTemplateBtn")}
                onAction={openTemplateModal}
                onDismiss={dismissTemplateNotice}
                dismissLabel={t("common.close")}
                dismissTestID="dismiss-template-banner"
              />
            </If>
          }
        >
          {(tpl) => {
            const visibleAdvisories = () =>
              tpl().advisories.filter(
                (msg) => !isTemplateAdvisoryDismissed(tpl().id, msg),
              );
            return (
              <View class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-border-line bg-surface-subtle px-3.5 py-2.5">
                <View class="flex-row flex-wrap items-center gap-2 min-w-0 flex-1">
                  <Icon name="file-check" size="md" tone="success" />
                  <Text class="truncate text-xs font-semibold text-foreground">
                    {tpl().fileName}
                  </Text>
                  <Badge
                    label={`${tpl().staffId}${tpl().staffName ? ` · ${tpl().staffName}` : ""}`}
                    tone="action"
                  />
                  <Text class="text-xs text-muted-foreground">
                    {t("month.templateCounts", {
                      allocs: tpl().allocations.length,
                      catalog: tpl().catalogProjects.length,
                    })}
                  </Text>
                  <If when={visibleAdvisories().length > 0}>
                    <Badge
                      label={t("month.templateAdvisories", {
                        count: visibleAdvisories().length,
                      })}
                      tone="warning"
                    />
                  </If>
                </View>
                <Button
                  variant="ghost"
                  size="xs"
                  icon="sliders-horizontal"
                  label={t("month.templateMappingBtn")}
                  onPress={openTemplateModal}
                />
              </View>
            );
          }}
        </If>

        {/* Month header + export readiness status */}
        <View class="flex-row items-center justify-between gap-2">
          <View class="flex-row items-center gap-1 -ml-1.5">
            <IconButton
              icon="chevron-left"
              size="sm"
              accessibilityLabel={t("month.prevMonth")}
              testID="month-prev-btn"
              onPress={() => stepActiveMonth(-1)}
            />
            <Text class="text-base font-semibold text-foreground">
              {formatMonthHeading(currentMonth())}
            </Text>
            <IconButton
              icon="chevron-right"
              size="sm"
              accessibilityLabel={t("month.nextMonth")}
              testID="month-next-btn"
              onPress={() => stepActiveMonth(1)}
            />
            <If when={!isViewingCurrentMonth()}>
              <Button
                variant="ghost"
                size="xs"
                label={t("month.todayBtn")}
                onPress={jumpToTodayMonth}
              />
            </If>
          </View>

          <If
            when={preview().blockingLogCount > 0}
            else={
              <View class="flex-row items-center gap-1.5">
                <Icon name="circle-check" size="md" tone="success" />
                <Text class="text-sm font-medium text-success">
                  {preview().logCount > 0
                    ? preview().canExport
                      ? t("month.readyToExport")
                      : t("month.fieldsComplete")
                    : t("month.noRecords")}
                </Text>
              </View>
            }
          >
            <Button
              variant="warning"
              size="sm"
              icon="circle-alert"
              selected={isProblemOnly()}
              label={t("month.pendingReview", {
                count: preview().blockingLogCount,
              })}
              testID="month-toggle-problems"
              onPress={toggleProblemOnly}
            />
          </If>
        </View>

        {/* Left: Compact 7-Column Calendar (Mon-Sun, CN Holidays) | Right: Benchmark & Missing Check */}
        <View class={isMobileUI() ? "gap-3.5" : "flex-row items-stretch gap-5"}>
          {/* Left: Single 7-Column CSS Grid (Headers + All Cells share identical 1fr column tracks) */}
          <View
            testID="month-calendar-grid"
            class="flex-1 min-w-0 overflow-hidden rounded-(--radius-lg) border border-border-line bg-card"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
            }}
          >
            {/* Monday-first weekday headers */}
            <Each of={weekdayHeaders()} key={(_, idx) => idx}>
              {(label, idx) => (
                <View
                  class={`items-center border-b border-border-line bg-panel py-2 ${
                    idx() > 0 ? "border-l border-border-subtle" : ""
                  }`}
                >
                  <Text
                    class={`text-xs font-medium ${
                      idx() >= 5 ? "text-text-tertiary" : "text-muted-foreground"
                    }`}
                  >
                    {label()}
                  </Text>
                </View>
              )}
            </Each>

            {/* All 35 / 42 day & padding cells in the same 7-column grid */}
            <Each of={calendarData().gridCells} key={(cell) => cell.key}>
              {(cell) => (
                <If
                  when={cell().entry}
                  else={
                    <CalendarPadCell
                      colIndex={cell().colIndex}
                      rowIndex={cell().rowIndex}
                    />
                  }
                >
                  {(entry) => (
                    <CalendarDayCell
                      dayNum={entry().info.dayNum}
                      kind={entry().info.kind}
                      shortTag={entry().info.shortTag}
                      hoursText={
                        entry().minutes > 0 ? formatHours(entry().minutes) : ""
                      }
                      fillRatio={entry().minutes / 480}
                      isToday={entry().isToday}
                      selected={currentMonthDay() === entry().info.iso}
                      hasProblem={entry().hasProblem}
                      isMissing={entry().isMissing}
                      isUnderTarget={entry().isUnderTarget}
                      colIndex={cell().colIndex}
                      rowIndex={cell().rowIndex}
                      tooltipText={buildDayTooltip(entry())}
                      testID={`calendar-day-${entry().info.iso}`}
                      onPress={() => toggleMonthDayFilter(entry().info.iso)}
                    />
                  )}
                </If>
              )}
            </Each>
          </View>

          {/* Right: Monthly Standard Benchmark & Missing-Workday Check Card */}
          <View
            testID="month-benchmark-card"
            class={`${
              isMobileUI() ? "w-full" : "w-72 shrink-0"
            } justify-between gap-4 rounded-(--radius-lg) border border-border-line bg-surface-subtle p-4`}
          >
            {/* Primary hours vs monthly workday benchmark */}
            <View class="gap-3">
              <View class="gap-2">
                <View class="flex-row items-baseline gap-1.5">
                  <Text class="text-2xl leading-8 font-semibold text-foreground tabular-nums">
                    {formatHours(preview().totalMinutes)}
                  </Text>
                  <Text class="text-sm text-muted-foreground tabular-nums">
                    {`/ ${formatHours(calendarData().targetMinutes)}`}
                  </Text>
                </View>

                <ProgressMeter
                  ratio={
                    preview().totalMinutes /
                    Math.max(1, calendarData().targetMinutes)
                  }
                  warning={preview().blockingLogCount > 0}
                />
              </View>

              {/* 3-stat compact row */}
              <View class="flex-row items-center justify-between border-y border-border-subtle py-2.5">
                <View class="gap-0.5">
                  <Text class="text-xs text-muted-foreground">
                    {t("month.workdaysLabel")}
                  </Text>
                  <Text class="text-sm font-semibold text-foreground tabular-nums">
                    {`${calendarData().loggedWorkdayCount} / ${calendarData().totalRequiredWorkdays}`}
                  </Text>
                </View>
                <View class="gap-0.5">
                  <Text class="text-xs text-muted-foreground">
                    {t("month.logsLabel")}
                  </Text>
                  <Text class="text-sm font-semibold text-foreground tabular-nums">
                    {String(preview().logCount)}
                  </Text>
                </View>
                <View class="items-end gap-0.5">
                  <Text class="text-xs text-muted-foreground">
                    {t("month.rowsLabel")}
                  </Text>
                  <Text class="text-sm font-semibold text-foreground tabular-nums">
                    {String(preview().exportRowCount)}
                  </Text>
                </View>
              </View>

              <If when={preview().existingSheetRows > 0}>
                <Text class="text-xs text-action tabular-nums">
                  {t("month.existingRowsNote", {
                    existing: preview().existingSheetRows,
                    start: preview().startExcelRow,
                  })}
                </Text>
              </If>

              {/* Elapsed incomplete / missing workdays triage */}
              <If when={calendarData().elapsedWorkdayCount > 0}>
                <If
                  when={calendarData().incompleteWorkdays.length > 0}
                  else={
                    <View class="flex-row items-center gap-1.5">
                      <Icon name="circle-check" size="sm" tone="success" />
                      <Text class="text-xs font-medium text-success">
                        {t("month.allWorkdaysCovered", {
                          count: calendarData().elapsedWorkdayCount,
                        })}
                      </Text>
                    </View>
                  }
                >
                  <View class="gap-2">
                    <View class="flex-row items-center gap-1.5">
                      <Icon name="circle-alert" size="xs" tone="warning" />
                      <Text class="text-xs font-medium text-warning">
                        {t("month.incompleteWorkdays", {
                          count: calendarData().incompleteWorkdays.length,
                        })}
                      </Text>
                    </View>

                    <View class="flex-row flex-wrap gap-1.5">
                      <Each
                        of={calendarData().incompleteWorkdays.slice(0, 6)}
                        key={(d) => d.info.iso}
                      >
                        {(item) => (
                          <Button
                            variant="outline"
                            size="xs"
                            label={`${formatShortDate(item().info.iso)} · ${formatHours(
                              item().minutes,
                            )}`}
                            testID={`missing-day-chip-${item().info.iso}`}
                            onPress={() => {
                              if (item().minutes === 0) {
                                openNewLogModal(null, item().info.iso);
                              } else {
                                toggleMonthDayFilter(item().info.iso);
                              }
                            }}
                          />
                        )}
                      </Each>
                    </View>
                  </View>
                </If>
              </If>
            </View>

            {/* Quiet micro-legend for China holidays / makeup / under 8h */}
            <View class="flex-row flex-wrap items-center gap-3 border-t border-border-subtle pt-2.5">
              <View class="flex-row items-center gap-1">
                <View class="size-2 rounded-(--radius-full) bg-success" />
                <Text class="text-xs text-muted-foreground">
                  {t("month.legendHoliday")}
                </Text>
              </View>
              <View class="flex-row items-center gap-1">
                <View class="size-2 rounded-(--radius-full) bg-warning" />
                <Text class="text-xs text-muted-foreground">
                  {t("month.legendMakeup")}
                </Text>
              </View>
              <View class="flex-row items-center gap-1">
                <View class="size-2 rounded-(--radius-full) bg-chart-bar" />
                <Text class="text-xs text-muted-foreground">8 h</Text>
              </View>
            </View>
          </View>
        </View>
      </View>

      {/* Records Section Header */}
      <View
        class={`flex-row flex-wrap items-center gap-2 ${
          isMobileUI() ? "px-4 py-3" : "px-6 py-3.5"
        }`}
      >
        <Text class="text-sm font-semibold text-foreground">
          {isProblemOnly() ? t("month.pendingListTitle") : t("month.recordsListTitle")}
        </Text>
        <If when={currentMonthDay()}>
          {(day) => (
            <Button
              variant="secondary"
              size="xs"
              trailingIcon="close"
              label={`${formatDayHeading(day())} · ${formatWeekday(day())}`}
              onPress={() => toggleMonthDayFilter(null)}
            />
          )}
        </If>
        <View class="flex-1" />
        <If when={isProblemOnly()}>
          <Button
            variant="ghost"
            size="xs"
            label={t("month.viewAll")}
            onPress={toggleProblemOnly}
          />
        </If>
        <Button
          variant="ghost"
          size="xs"
          icon="plus"
          label={t("daily.logProgress")}
          onPress={() => openNewLogModal(null, currentMonthDay())}
        />
      </View>

      {/* Table Header on Desktop */}
      <If when={!isMobileUI() && filteredLogs().length > 0}>
        <View class="flex-row items-center gap-3 border-y border-border-line bg-panel px-6 py-2">
          <Text class="w-20 text-xs text-muted-foreground">
            {t("month.colDate")}
          </Text>
          <Text class="flex-1 text-xs text-muted-foreground">
            {t("month.colTaskActivity")}
          </Text>
          <Text class="w-40 text-xs text-muted-foreground">
            {t("month.colSysResType")}
          </Text>
          <Text class="flex-1 text-xs text-muted-foreground">
            {t("month.colDeliverableStatus")}
          </Text>
          <Text class="w-28 text-right text-xs text-muted-foreground">
            {t("month.colHours")}
          </Text>
          <View class="w-4" />
        </View>
      </If>

      {/* Records List */}
      <If
        when={filteredLogs().length > 0}
        else={
          <EmptyState
            icon="calendar-days"
            title={t("month.emptyTitle")}
            action={
              currentMonthDay() ? (
                <Button
                  variant="outline"
                  size="sm"
                  label={t("month.viewFullMonth")}
                  onPress={() => toggleMonthDayFilter(null)}
                />
              ) : undefined
            }
          />
        }
      >
        <View>
          <Each of={filteredLogs()} key={(l) => l.id}>
            {(entry) => {
              const validation = () => logValidationById(entry().id);
              const blocking = () => validation()?.blockingErrors ?? [];
              const advisories = () => validation()?.advisoryWarnings ?? [];
              const isSplit = () => entry().durationMinutes > 240;
              const isLeave = () => isLeaveWorkLog(entry());
              const displayIdent = () =>
                isLeave() ? t("logComposer.leaveItem") : entry().issueIdentifier;

              return (
                <InteractiveRow
                  accessibilityLabel={`${entry().issueIdentifier} ${entry().workDate}`}
                  testID={`month-log-${entry().id}`}
                  onPress={() => openEditLogModal(entry().id)}
                  class={`border-b border-border-subtle ${
                    isMobileUI()
                      ? "flex-col items-stretch gap-1.5 px-4 py-3.5"
                      : "items-center gap-3 px-6 py-3.5"
                  }`}
                >
                  <If
                    when={!isMobileUI()}
                    else={
                      <>
                        <View class="flex-row items-center justify-between">
                          <View class="flex-row items-center gap-2">
                            <Text class="text-xs text-muted-foreground tabular-nums">
                              {`${formatShortDate(entry().workDate)} ${formatWeekday(
                                entry().workDate,
                              )}`}
                            </Text>
                            <Text class="font-mono text-xs text-muted-foreground">
                              {displayIdent()}
                            </Text>
                          </View>
                          <View class="items-end">
                            <Text class="text-sm font-semibold text-foreground tabular-nums">
                              {formatHours(entry().durationMinutes)}
                            </Text>
                            <If when={isSplit()}>
                              <Text class="text-xs text-action tabular-nums">
                                {splitSummaryText(entry().durationMinutes, isLeave())}
                              </Text>
                            </If>
                          </View>
                        </View>
                        <Text class="text-sm leading-5 font-medium text-foreground">
                          {entry().activity}
                        </Text>
                        <If
                          when={blocking().length > 0}
                          else={
                            <Text class="text-xs leading-4 text-text-secondary">
                              {entry().deliverable || t("issue.leaveRecord")}
                            </Text>
                          }
                        >
                          <View class="flex-row items-center gap-1">
                            <Icon name="circle-alert" size="xs" tone="warning" />
                            <Text class="text-xs text-warning">
                              {tBackend(blocking()[0] ?? "")}
                            </Text>
                          </View>
                        </If>
                        <Text class="text-xs text-muted-foreground">
                          {`${isLeave() ? "—" : entry().resourceCode || t("month.noResource")} · ${entry().workType}`}
                        </Text>
                      </>
                    }
                  >
                    {/* Desktop 6-column row with weekday next to date */}
                    <View class="w-20 gap-0.5">
                      <Text class="text-sm text-foreground tabular-nums">
                        {formatShortDate(entry().workDate)}
                      </Text>
                      <Text class="text-xs text-muted-foreground">
                        {formatWeekday(entry().workDate)}
                      </Text>
                    </View>

                    <View class="flex-1 min-w-0 gap-0.5">
                      <Text class="font-mono text-xs text-muted-foreground">
                        {displayIdent()}
                      </Text>
                      <Text class="text-sm leading-5 text-foreground">
                        {entry().activity}
                      </Text>
                    </View>

                    <View class="w-40 min-w-0 gap-0.5">
                      <Text class="truncate font-mono text-xs font-medium text-foreground">
                        {isLeave() ? "—" : entry().resourceCode || t("month.noResource")}
                      </Text>
                      <Text class="truncate text-xs text-muted-foreground">
                        {entry().workType}
                      </Text>
                    </View>

                    <View class="flex-1 min-w-0 gap-0.5">
                      <If
                        when={blocking().length > 0}
                        else={
                          <Text class="text-sm leading-5 text-text-secondary">
                            {entry().deliverable || t("issue.leaveRecord")}
                          </Text>
                        }
                      >
                        <View class="flex-row items-center gap-1.5">
                          <Icon name="circle-alert" size="sm" tone="warning" />
                          <Text class="text-sm font-medium text-warning">
                            {tBackend(blocking()[0] ?? "")}
                          </Text>
                        </View>
                      </If>
                      <If when={blocking().length === 0 && advisories().length > 0}>
                        <Text class="text-xs text-warning">
                          {tBackend(advisories()[0] ?? "")}
                        </Text>
                      </If>
                    </View>

                    <View class="w-28 items-end gap-0.5">
                      <Text class="text-sm font-medium text-foreground tabular-nums">
                        {formatHours(entry().durationMinutes)}
                      </Text>
                      <If when={isSplit()}>
                        <Text class="text-xs font-medium text-action tabular-nums">
                          {splitSummaryText(entry().durationMinutes, isLeave())}
                        </Text>
                      </If>
                    </View>

                    <Icon name="pencil" size="xs" tone="muted" />
                  </If>
                </InteractiveRow>
              );
            }}
          </Each>
        </View>
      </If>
    </Scroll>
  );
}
