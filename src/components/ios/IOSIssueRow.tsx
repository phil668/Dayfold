import { Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import type { IssueRecord } from "dayfold-native";
import {
  currentDate,
  deleteIssueCommand,
  formatHours,
  labelsForIssue,
  moveIssueCommand,
  nudgeIssueOrder,
  openEditIssueModal,
  openIssueDetail,
  openNewLogModal,
  projectById,
  STATUS_ORDER,
  statusLabel,
  t,
  todayMinutesForIssue,
  totalMinutesForIssue,
  updateIssueStatusQuick,
} from "../../store";
import {
  colorMotion,
  confirmAction,
  Icon,
  LabelChip,
  ProjectDot,
  StatusGlyph,
} from "../../ui";
import { impactHaptic, isLargeTextScale, selectionHaptic } from "../../ui/platform";
import { IOSInsetSeparator, showIOSActionSheet } from "../../ui/ios";

export interface IOSIssueRowProps {
  issue: IssueRecord;
  /** `"today"` on Work Home (matches Today's Hours summary); `"total"` on Project/Cycle detail. */
  hoursScope?: "today" | "total";
  /** Renders inset hairline below this row. */
  separator?: boolean;
  /** Optional custom press handler (defaults to `openIssueDetail`). */
  onPress?: () => void;
}

/**
 * Apple Reminders / Things 3 inspired iOS Task Row:
 * 1. Primary focus: Task Title (17pt Body/Medium, allows 2 lines)
 * 2. Leading 44pt interactive status control (with impact haptic)
 * 3. Quiet metadata line: Project color dot + Project Name · Identifier (+ subtle High priority mark)
 * 4. Trailing right-aligned hours (today's hours on Work Home so it matches the header) or quiet quick-log button
 * 5. Long-press native Action Sheet for quick status move, reorder, edit, and delete
 */
export function IOSIssueRow(props: IOSIssueRowProps) {
  const proj = () => projectById(props.issue.projectId);
  const isDone = () => props.issue.status === "done";
  const hoursScope = () => props.hoursScope ?? "today";
  const displayMinutes = () =>
    hoursScope() === "total"
      ? totalMinutesForIssue(props.issue.id)
      : todayMinutesForIssue(props.issue.id, currentDate());

  const toggleCompletion = () => {
    const nextStatus = isDone() ? "in_progress" : "done";
    impactHaptic("light");
    updateIssueStatusQuick(props.issue.id, nextStatus);
  };

  const openContextActions = async () => {
    selectionHaptic();
    const cur = props.issue;
    const items = [
      { id: "log", label: t("ios.logHoursShort") },
      { id: "edit", label: t("issue.edit") },
      ...STATUS_ORDER.filter((s) => s !== cur.status).map((s) => ({
        id: `status:${s}`,
        label: t("work.moveToStatus", { status: statusLabel(s) }),
      })),
      { id: "up", label: t("work.moveUp") },
      { id: "down", label: t("work.moveDown") },
      { id: "delete", label: t("issue.deleteConfirmBtn"), destructive: true },
    ];
    const picked = await showIOSActionSheet({
      title: `${cur.identifier} · ${cur.title}`,
      cancelLabel: t("common.cancel"),
      items,
    });
    if (!picked) return;
    if (picked === "log") {
      openNewLogModal(cur.id);
    } else if (picked === "edit") {
      openEditIssueModal(cur.id);
    } else if (picked.startsWith("status:")) {
      const nextStatus = picked.slice("status:".length);
      impactHaptic("light");
      moveIssueCommand(cur.id, nextStatus, {
        anchorIssueId: null,
        placeBefore: true,
      });
    } else if (picked === "up") {
      nudgeIssueOrder(cur.id, "up");
    } else if (picked === "down") {
      nudgeIssueOrder(cur.id, "down");
    } else if (picked === "delete") {
      const ok = await confirmAction({
        title: t("issue.deleteConfirmTitle", { id: cur.identifier }),
        description: t("issue.deleteConfirmDesc"),
        confirmLabel: t("issue.deleteConfirmBtn"),
        cancelLabel: t("common.cancel"),
        destructive: true,
      });
      if (ok) deleteIssueCommand(cur.id);
    }
  };

  return (
    <View
      class="w-full"
      testID={`ios-issue-row-${props.issue.identifier}`}
      onLongPress={() => {
        void openContextActions();
      }}
    >
      <View class="w-full flex-row items-center">
        {/* Leading 44x44pt status toggle button */}
        <BaseButton
          accessibilityLabel={t("ios.toggleDoneForTask", {
            title: props.issue.title,
          })}
          testID={`ios-toggle-status-${props.issue.identifier}`}
          onPress={toggleCompletion}
          class={`size-[44px] ml-1 shrink-0 items-center justify-center rounded-(--radius-full) active:bg-ios-row-active ${colorMotion}`}
        >
          <StatusGlyph status={props.issue.status} size="lg" />
        </BaseButton>

        {/* Main tappable row content -> Push Issue Detail */}
        <BaseButton
          accessibilityLabel={`${props.issue.identifier} ${props.issue.title}`}
          testID={`issue-row-${props.issue.identifier}`}
          onPress={() => {
            if (props.onPress) props.onPress();
            else openIssueDetail(props.issue.id);
          }}
          class={`flex-1 min-w-0 min-h-[60px] flex-row items-center gap-2 py-2.5 pr-2 active:bg-ios-row-active ${colorMotion}`}
        >
          <View class="flex-1 min-w-0 gap-1">
            <Text
              class={`line-clamp-2 text-[17px] leading-[22px] ${
                isDone()
                  ? "font-normal text-ios-label-secondary"
                  : "font-medium text-ios-label"
              }`}
            >
              {props.issue.title}
            </Text>

            {/* Quiet metadata row */}
            <View class="flex-row flex-wrap items-center gap-x-2 gap-y-0.5">
              <If when={proj()}>
                {(p) => (
                  <View class="flex-row items-center gap-1.5 min-w-0 max-w-full">
                    <ProjectDot
                      colorHex={p().colorHex}
                      colorIndex={p().colorIndex}
                      size="xs"
                    />
                    <Text class="truncate text-[13px] leading-[18px] text-ios-label-secondary">
                      {p().name}
                    </Text>
                  </View>
                )}
              </If>

              <Text class="font-mono text-[12px] leading-[16px] text-ios-label-tertiary">
                {props.issue.identifier}
              </Text>

              <If when={props.issue.priority >= 3 && !isDone()}>
                <View class="rounded-(--radius-micro) bg-warning-light px-1.5 py-0.5">
                  <Text class="text-[11px] leading-[14px] font-medium text-warning">
                    {t("priority.3")}
                  </Text>
                </View>
              </If>

              <Each of={labelsForIssue(props.issue)} key={(l) => l.id}>
                {(lbl) => (
                  <LabelChip
                    name={lbl().name}
                    colorIndex={lbl().colorIndex}
                    compact
                  />
                )}
              </Each>

              {/* Under Accessibility Large Text, display hours inline here so Title stays wide */}
              <If when={isLargeTextScale() && displayMinutes() > 0}>
                <Text class="text-[13px] leading-[18px] font-medium text-action tabular-nums">
                  {formatHours(displayMinutes())}
                </Text>
              </If>
            </View>
          </View>
        </BaseButton>

        {/* Trailing hours / quick-log button (>=44x44pt touch target) */}
        <If when={!isLargeTextScale()}>
          <BaseButton
            accessibilityLabel={t("ios.quickLogForTask", {
              title: props.issue.title,
            })}
            testID={`quick-log-${props.issue.identifier}`}
            onPress={() => {
              selectionHaptic();
              openNewLogModal(props.issue.id);
            }}
            class={`min-h-[44px] min-w-[44px] mr-1.5 shrink-0 flex-row items-center justify-end gap-1 rounded-(--radius) px-2.5 active:bg-ios-row-active ${colorMotion}`}
          >
            <If
              when={displayMinutes() > 0}
              else={<Icon name="clock-plus" size="md" tone="tertiary" />}
            >
              <Text class="text-[15px] leading-[20px] font-medium text-ios-label-secondary tabular-nums">
                {formatHours(displayMinutes())}
              </Text>
            </If>
          </BaseButton>
        </If>
      </View>

      <If when={props.separator}>
        <IOSInsetSeparator insetLeft={48} />
      </If>
    </View>
  );
}
