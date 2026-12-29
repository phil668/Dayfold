import { Scroll, Text, View } from "nsh";
import {
  currentDate,
  formatDayHeading,
  formatHours,
  formatHoursNumber,
  formatWeekday,
  isLeaveWorkLog,
  isMobileDailySheetOpen,
  logsOnDate,
  logValidationById,
  navigateTo,
  openEditLogModal,
  openNewLogModal,
  projectById,
  setMobileDailySheetOpen,
  stepActiveDate,
  t,
  todayDate,
  toggleRail,
} from "../store";
import {
  Button,
  DailyTicksBar,
  Dialog,
  EmptyState,
  Icon,
  IconButton,
  InteractiveRow,
  ProjectDot,
} from "../ui";

function useDailySummary() {
  const dayLogs = () => logsOnDate(currentDate());
  const totalMinutes = () =>
    dayLogs().reduce((sum, item) => sum + item.durationMinutes, 0);

  const tickSegments = () =>
    dayLogs()
      .slice()
      .reverse()
      .map((item) => {
        if (isLeaveWorkLog(item)) {
          return {
            colorIndex: 2,
            minutes: item.durationMinutes,
            projectName: t("logComposer.leaveItem"),
          };
        }
        const proj = projectById(item.projectId);
        return {
          colorIndex: proj?.colorIndex ?? 0,
          colorHex: proj?.colorHex,
          minutes: item.durationMinutes,
          projectName: proj?.name ?? t("daily.uncategorized"),
        };
      });

  const gapText = () => {
    const total = totalMinutes();
    if (total > 480) return t("daily.over", { hours: formatHours(total - 480) });
    if (total === 480) return t("daily.full");
    return t("daily.remaining", { hours: formatHours(480 - total) });
  };

  const axisMarks = () => {
    const maxHours = Math.max(totalMinutes(), 480) / 60;
    return [0, 1, 2, 3, 4].map((step) =>
      Number(((maxHours * step) / 4).toFixed(2)),
    );
  };

  return { dayLogs, totalMinutes, tickSegments, gapText, axisMarks };
}

/** Shared body of the Daily Actual Hours tracker (used in desktop right rail & mobile sheet). */
export function DailyHoursBody(props: { inSheet?: boolean }) {
  const { dayLogs, totalMinutes, tickSegments, gapText, axisMarks } =
    useDailySummary();

  return (
    <View class="gap-5">
      {/* Date selector & 8h quota total */}
      <View class="gap-3">
        <View class="flex-row items-center justify-between">
          <Text class="text-sm text-text-secondary">
            {`${formatDayHeading(currentDate())} · ${formatWeekday(currentDate())}`}
          </Text>
          <View class="flex-row items-center gap-1">
            <IconButton
              icon="chevron-left"
              size="xs"
              accessibilityLabel={t("daily.prevDay")}
              onPress={() => stepActiveDate(-1)}
            />
            <IconButton
              icon="chevron-right"
              size="xs"
              accessibilityLabel={t("daily.nextDay")}
              onPress={() => stepActiveDate(1)}
            />
          </View>
        </View>

        <View class="flex-row items-baseline justify-between">
          <View class="flex-row items-baseline gap-1">
            <Text class="text-3xl leading-9 font-semibold text-foreground tabular-nums">
              {formatHoursNumber(totalMinutes())}
            </Text>
            <Text class="text-base text-muted-foreground">/ 8 h</Text>
          </View>
          <Text
            class={`text-xs tabular-nums ${
              totalMinutes() > 480
                ? "text-warning"
                : totalMinutes() === 480
                  ? "text-success"
                  : "text-muted-foreground"
            }`}
          >
            {gapText()}
          </Text>
        </View>

        <DailyTicksBar
          segments={tickSegments()}
          totalMinutes={totalMinutes()}
          remainingLabel={t("daily.remainingTick")}
          accessibilityLabel={t("daily.loggedAria", {
            hours: Number((totalMinutes() / 60).toFixed(2)),
          })}
        />

        <View class="flex-row items-center justify-between">
          <Each of={axisMarks()} key={(_, idx) => idx}>
            {(mark) => (
              <Text class="text-xs text-muted-foreground tabular-nums">
                {String(mark())}
              </Text>
            )}
          </Each>
        </View>
      </View>

      {/* Primary Log Progress CTA */}
      <Button
        variant="primary"
        size="md"
        icon="plus"
        label={t("daily.logProgress")}
        fullWidth
        testID="rail-log-progress"
        onPress={() => openNewLogModal(null)}
      />

      {/* Timeline of the day's work logs */}
      <View class="gap-2 border-t border-border-line pt-4">
        <View class="flex-row items-center justify-between">
          <Text class="text-sm font-semibold text-foreground">
            {t("daily.recordsTitle")}
          </Text>
          <Text class="text-xs text-muted-foreground tabular-nums">
            {t("daily.recordsCount", { count: dayLogs().length })}
          </Text>
        </View>

        <If
          when={dayLogs().length > 0}
          else={
            <EmptyState
              icon="notebook-pen"
              title={t("daily.emptyTitle")}
            />
          }
        >
          <View class="gap-1">
            <Each of={dayLogs()} key={(l) => l.id}>
              {(entry) => {
                const isLeave = () => isLeaveWorkLog(entry());
                const proj = () => projectById(entry().projectId);
                const hasWarning = () => {
                  const v = logValidationById(entry().id);
                  return (
                    (!isLeave() && !entry().deliverable.trim()) ||
                    Boolean(v && v.blockingErrors.length > 0)
                  );
                };
                return (
                  <InteractiveRow
                    accessibilityLabel={`${
                      isLeave() ? t("logComposer.leaveItem") : entry().issueIdentifier
                    } ${entry().activity}`}
                    onPress={() => openEditLogModal(entry().id)}
                    class="items-start gap-2.5 rounded-(--radius) px-2 py-2.5"
                  >
                    <View class="mt-1">
                      <If
                        when={isLeave()}
                        else={
                          <View class="mt-0.5">
                            <ProjectDot
                              colorHex={proj()?.colorHex}
                              colorIndex={proj()?.colorIndex ?? 0}
                              size="md"
                            />
                          </View>
                        }
                      >
                        <Icon name="calendar-days" size="xs" tone="warning" />
                      </If>
                    </View>
                    <View class="flex-1 min-w-0 gap-1">
                      <Text class="text-sm leading-5 text-foreground">
                        {entry().activity}
                      </Text>
                      <View class="flex-row flex-wrap items-center gap-2">
                        <Text class="font-mono text-xs text-muted-foreground">
                          {isLeave() ? t("logComposer.leaveItem") : entry().issueIdentifier}
                        </Text>
                        <Text class="text-xs text-muted-foreground">
                          {entry().workType.split(" ")[0] ?? entry().workType}
                        </Text>
                        <If when={hasWarning()}>
                          <Icon name="circle-alert" size="xs" tone="warning" />
                        </If>
                      </View>
                    </View>
                    <Text class="text-sm text-text-secondary tabular-nums">
                      {formatHours(entry().durationMinutes)}
                    </Text>
                  </InteractiveRow>
                );
              }}
            </Each>
          </View>
        </If>
      </View>
    </View>
  );
}

/** Desktop right-hand column showing today's stacked project hours and work logs. */
export function DailyRail() {
  const isToday = () => currentDate() === todayDate();

  return (
    <View testID="desktop-daily-rail" class="flex-1 min-w-0 bg-rail">
      <View
        desktop={{ windowDrag: true }}
        class="min-h-14 flex-row items-center justify-between border-b border-border-line pl-6 pr-3"
      >
        <View class="flex-row items-center gap-2">
          <Icon name="clock-3" size="md" tone="muted" />
          <Text class="text-sm font-semibold text-foreground">
            {isToday() ? t("daily.todayTitle") : t("daily.dayTitle")}
          </Text>
        </View>
        <IconButton
          icon="panel-right"
          size="sm"
          accessibilityLabel={t("nav.collapseRail")}
          tooltip={t("nav.collapseRail")}
          inTitleBar
          onPress={toggleRail}
        />
      </View>

      <Scroll class="flex-1" contentClass="px-6 py-5">
        <DailyHoursBody />
      </Scroll>

      <View class="min-h-13 flex-row items-center border-t border-border-line px-4">
        <Button
          variant="ghost"
          size="sm"
          icon="calendar-check"
          trailingIcon="arrow-up-right"
          label={t("daily.reviewTimesheet")}
          alignStart
          fullWidth
          onPress={() => navigateTo("month")}
        />
      </View>
    </View>
  );
}

/** Compact top summary banner rendered on mobile (`我的工作` tab). */
export function MobileDailyBrief() {
  const { totalMinutes, tickSegments } = useDailySummary();
  const isToday = () => currentDate() === todayDate();

  return (
    <View class="gap-3 border-b border-border-line px-4 pt-2 pb-4">
      <View class="flex-row items-center justify-between gap-2">
        <InteractiveRow
          accessibilityLabel={t("daily.viewDetailAria")}
          onPress={() => setMobileDailySheetOpen(true)}
          class="w-auto flex-row items-center gap-2 rounded-(--radius) px-1 py-1"
        >
          <Text class="text-sm text-text-secondary">
            {isToday()
              ? t("daily.todayTitle")
              : t("daily.dateHours", { date: formatDayHeading(currentDate()) })}
          </Text>
          <Text class="text-lg font-semibold text-foreground tabular-nums">
            {formatHours(totalMinutes())}
          </Text>
          <Icon name="chevron-right" size="sm" tone="muted" />
        </InteractiveRow>

        <Button
          variant="primary"
          size="sm"
          icon="plus"
          label={t("daily.logProgress")}
          onPress={() => openNewLogModal(null)}
        />
      </View>

      <DailyTicksBar
        segments={tickSegments()}
        totalMinutes={totalMinutes()}
        remainingLabel={t("daily.remainingTick")}
        accessibilityLabel={t("daily.loggedAria", {
          hours: Number((totalMinutes() / 60).toFixed(2)),
        })}
        compact
      />
    </View>
  );
}

/** Mobile bottom sheet displaying the full Daily Hours timeline. */
export function MobileDailySheet() {
  return (
    <Dialog
      open={isMobileDailySheetOpen()}
      onOpenChange={setMobileDailySheetOpen}
      title={t("daily.dayTitle")}
      footer={
        <Button
          variant="outline"
          label={t("daily.reviewMonthlyTimesheet")}
          icon="calendar-check"
          fullWidth
          onPress={() => {
            setMobileDailySheetOpen(false);
            navigateTo("month");
          }}
        />
      }
    >
      <DailyHoursBody inSheet />
    </Dialog>
  );
}
