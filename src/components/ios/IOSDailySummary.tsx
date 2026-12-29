import { Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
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
} from "../../store";
import {
  colorMotion,
  DailyTicksBar,
  Icon,
  ProjectDot,
  resolveProjectColor,
} from "../../ui";
import { isLargeTextScale, selectionHaptic } from "../../ui/platform";
import { IOSGroupedRow, IOSGroupedSection, IOSModalSheet } from "../../ui/ios";

function useIOSDailyData() {
  const dayLogs = () => logsOnDate(currentDate());
  const totalMinutes = () =>
    dayLogs().reduce((sum, item) => sum + item.durationMinutes, 0);

  const segments = () =>
    dayLogs()
      .slice()
      .reverse()
      .map((item) => {
        if (isLeaveWorkLog(item)) {
          return {
            colorIndex: 2,
            colorHex: undefined as string | undefined,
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

  const projectBreakdown = () => {
    const map = new Map<
      string,
      { name: string; colorHex?: string; colorIndex: number; minutes: number }
    >();
    for (const seg of segments()) {
      const key = `${seg.projectName}::${seg.colorHex ?? seg.colorIndex}`;
      const prev = map.get(key);
      if (prev) {
        prev.minutes += seg.minutes;
      } else {
        map.set(key, {
          name: seg.projectName,
          colorHex: seg.colorHex,
          colorIndex: seg.colorIndex,
          minutes: seg.minutes,
        });
      }
    }
    return Array.from(map.values());
  };

  const gapText = () => {
    const total = totalMinutes();
    if (total > 480) return t("daily.over", { hours: formatHours(total - 480) });
    if (total === 480) return t("daily.full");
    return t("daily.remaining", { hours: formatHours(480 - total) });
  };

  return { dayLogs, totalMinutes, segments, projectBreakdown, gapText };
}

/**
 * Quiet, scannable Today's Hours summary card for iOS Work Home.
 * Preserves Dayfold's project-color progress bar while keeping the 32-tick breakdown
 * inside the native Daily Detail sheet.
 */
export function IOSDailySummaryCard() {
  const { totalMinutes, segments, gapText } = useIOSDailyData();
  const isToday = () => currentDate() === todayDate();
  const scaleDenom = () => Math.max(totalMinutes(), 480);

  const gapToneClass = () => {
    const total = totalMinutes();
    if (total > 480) return "text-warning";
    if (total === 480) return "text-success";
    return "text-ios-label-secondary";
  };

  return (
    <View class="mx-4">
      <View
        class="overflow-hidden rounded-(--radius-ios-group) bg-ios-grouped-surface"
        style={{ borderCurve: "continuous" }}
      >
        <View class="gap-3 p-4">
          {/* Top row: Today label + Quick Log pill (stacks cleanly on Accessibility Large Text) */}
          <View
            class={
              isLargeTextScale()
                ? "flex-col items-stretch gap-2.5"
                : "flex-row items-center justify-between gap-3"
            }
          >
            <BaseButton
              accessibilityLabel={t("daily.viewDetailAria")}
              testID="ios-daily-summary-trigger"
              onPress={() => setMobileDailySheetOpen(true)}
              class={`min-h-[44px] flex-1 flex-row items-center justify-between gap-2 rounded-(--radius) -my-1.5 -ml-1.5 px-1.5 active:bg-ios-row-active ${colorMotion}`}
            >
              <View class="gap-0.5 flex-1 min-w-0">
                <View class="flex-row items-center gap-1">
                  <Text class="text-[13px] leading-[18px] font-medium text-ios-label-secondary">
                    {isToday()
                      ? t("daily.todayTitle")
                      : t("daily.dateHours", {
                          date: formatDayHeading(currentDate()),
                        })}
                  </Text>
                  <Icon name="chevron-right" size="xs" tone="tertiary" />
                </View>

                <View class="flex-row flex-wrap items-baseline gap-1.5">
                  <Text class="text-[28px] leading-[34px] font-bold text-ios-label tabular-nums">
                    {formatHoursNumber(totalMinutes())}
                  </Text>
                  <Text class="text-[15px] leading-[20px] text-ios-label-secondary tabular-nums">
                    {t("ios.hoursOfGoal")}
                  </Text>
                </View>
              </View>
            </BaseButton>

            <BaseButton
              accessibilityLabel={t("daily.logProgress")}
              testID="ios-home-log-btn"
              onPress={() => {
                selectionHaptic();
                openNewLogModal(null);
              }}
              class={`min-h-[44px] flex-row items-center justify-center gap-1.5 rounded-(--radius-full) bg-primary-light px-4 active:opacity-75 ${
                isLargeTextScale() ? "w-full" : "shrink-0"
              } ${colorMotion}`}
            >
              <Icon name="plus" size="sm" tone="action" />
              <Text class="text-[15px] leading-[20px] font-semibold text-action">
                {t("ios.logHoursShort")}
              </Text>
            </BaseButton>
          </View>

          {/* Sleek continuous project-colored progress bar */}
          <View class="gap-1.5">
            <View
              accessibilityLabel={t("daily.loggedAria", {
                hours: Number((totalMinutes() / 60).toFixed(2)),
              })}
              class="h-[7px] w-full flex-row overflow-hidden rounded-(--radius-full) bg-ios-fill"
            >
              <Each of={segments()} key={(_, idx) => idx}>
                {(seg) => {
                  const pct = () =>
                    Math.max(
                      1,
                      Math.round((seg().minutes / scaleDenom()) * 1000) / 10,
                    );
                  return (
                    <View
                      class="h-full"
                      style={{
                        width: `${pct()}%`,
                        backgroundColor: resolveProjectColor(
                          seg().colorHex,
                          seg().colorIndex,
                        ),
                      }}
                    />
                  );
                }}
              </Each>
            </View>

            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-[13px] leading-[18px] text-ios-label-tertiary tabular-nums">
                {`${formatDayHeading(currentDate())} · ${formatWeekday(currentDate())}`}
              </Text>
              <Text
                class={`text-[13px] leading-[18px] font-medium tabular-nums ${gapToneClass()}`}
              >
                {gapText()}
              </Text>
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

/** Native iOS pageSheet presenting the full Daily Hours 32-tick breakdown, project distribution, and day timeline. */
export function IOSDailyDetailSheet() {
  const { dayLogs, totalMinutes, segments, projectBreakdown, gapText } =
    useIOSDailyData();
  const isToday = () => currentDate() === todayDate();

  return (
    <IOSModalSheet
      open={isMobileDailySheetOpen()}
      onOpenChange={setMobileDailySheetOpen}
      title={isToday() ? t("daily.todayTitle") : t("daily.dayTitle")}
      cancelLabel={t("common.done")}
      primaryLabel={t("ios.logHoursShort")}
      onPrimary={() => {
        setMobileDailySheetOpen(false);
        openNewLogModal(null);
      }}
      detents={["large"]}
      testID="ios-daily-detail-sheet"
    >
      {/* Date switcher + 32-tick bar card */}
      <IOSGroupedSection elevated>
        <View class="gap-4 p-4">
          <View class="flex-row items-center justify-between gap-2">
            <BaseButton
              accessibilityLabel={t("daily.prevDay")}
              onPress={() => {
                selectionHaptic();
                stepActiveDate(-1);
              }}
              class="size-[44px] items-center justify-center rounded-(--radius-full) active:bg-ios-row-active"
            >
              <Icon name="chevron-left" size="md" tone="action" />
            </BaseButton>

            <Text class="text-[17px] leading-[22px] font-semibold text-ios-label">
              {`${formatDayHeading(currentDate())} · ${formatWeekday(currentDate())}`}
            </Text>

            <BaseButton
              accessibilityLabel={t("daily.nextDay")}
              onPress={() => {
                selectionHaptic();
                stepActiveDate(1);
              }}
              class="size-[44px] items-center justify-center rounded-(--radius-full) active:bg-ios-row-active"
            >
              <Icon name="chevron-right" size="md" tone="action" />
            </BaseButton>
          </View>

          <View class="flex-row items-baseline justify-between gap-2">
            <View class="flex-row items-baseline gap-1.5">
              <Text class="text-[32px] leading-[38px] font-bold text-ios-label tabular-nums">
                {formatHoursNumber(totalMinutes())}
              </Text>
              <Text class="text-[16px] text-ios-label-secondary tabular-nums">
                {t("ios.hoursOfGoal")}
              </Text>
            </View>
            <Text
              class={`text-[14px] font-medium tabular-nums ${
                totalMinutes() > 480
                  ? "text-warning"
                  : totalMinutes() === 480
                    ? "text-success"
                    : "text-ios-label-secondary"
              }`}
            >
              {gapText()}
            </Text>
          </View>

          <DailyTicksBar
            segments={segments()}
            totalMinutes={totalMinutes()}
            remainingLabel={t("daily.remainingTick")}
            accessibilityLabel={t("daily.loggedAria", {
              hours: Number((totalMinutes() / 60).toFixed(2)),
            })}
          />

          {/* Project color breakdown pills */}
          <If when={projectBreakdown().length > 0}>
            <View class="flex-row flex-wrap items-center gap-x-4 gap-y-1.5 pt-1">
              <Each of={projectBreakdown()} key={(p) => p.name}>
                {(item) => (
                  <View class="flex-row items-center gap-1.5">
                    <ProjectDot
                      colorHex={item().colorHex}
                      colorIndex={item().colorIndex}
                      size="sm"
                    />
                    <Text class="text-[13px] text-ios-label-secondary">
                      {item().name}
                    </Text>
                    <Text class="text-[13px] font-medium text-ios-label tabular-nums">
                      {formatHours(item().minutes)}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          </If>
        </View>
      </IOSGroupedSection>

      {/* Day's work logs */}
      <IOSGroupedSection
        header={`${t("daily.recordsTitle")} · ${t("daily.recordsCount", { count: dayLogs().length })}`}
        elevated
      >
        <If
          when={dayLogs().length > 0}
          else={
            <View class="items-center justify-center gap-1.5 px-6 py-8">
              <Text class="text-[15px] font-medium text-ios-label-secondary">
                {t("daily.emptyTitle")}
              </Text>
            </View>
          }
        >
          <View>
            <Each of={dayLogs()} key={(l) => l.id}>
              {(entry, idx) => {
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
                  <IOSGroupedRow
                    label={entry().activity}
                    subtitle={`${
                      isLeave() ? t("logComposer.leaveItem") : entry().issueIdentifier
                    } · ${entry().workType.split(" ")[0] ?? entry().workType}`}
                    value={formatHours(entry().durationMinutes)}
                    valueTone={hasWarning() ? "warning" : "default"}
                    leading={
                      isLeave() ? (
                        <Icon name="calendar-days" size="sm" tone="warning" />
                      ) : (
                        <ProjectDot
                          colorHex={proj()?.colorHex}
                          colorIndex={proj()?.colorIndex ?? 0}
                          size="md"
                        />
                      )
                    }
                    chevron
                    separator={idx() < dayLogs().length - 1}
                    onPress={() => openEditLogModal(entry().id)}
                  />
                );
              }}
            </Each>
          </View>
        </If>
      </IOSGroupedSection>

      {/* Jump to Monthly Timesheet */}
      <IOSGroupedSection elevated>
        <IOSGroupedRow
          label={t("daily.reviewMonthlyTimesheet")}
          labelTone="action"
          leading={<Icon name="calendar-check" size="md" tone="action" />}
          chevron
          onPress={() => {
            setMobileDailySheetOpen(false);
            navigateTo("month");
          }}
        />
      </IOSGroupedSection>
    </IOSModalSheet>
  );
}
