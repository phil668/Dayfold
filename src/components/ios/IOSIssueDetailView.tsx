import { Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { GitLabIssueContent } from "../GitLabIssueContent";
import {
  cycleById,
  cycles,
  formatDayHeading,
  formatHours,
  gitlabLinkSummaryForIssue,
  issueById,
  labels,
  labelsForIssue,
  logsForIssue,
  navigateTo,
  openEditLogModal,
  openNewLogModal,
  priorityLabel,
  projectById,
  splitSummaryText,
  STATUS_ORDER,
  statusLabel,
  t,
  toggleIssueLabelQuick,
  totalMinutesForIssue,
  updateIssueCycleQuick,
  updateIssuePriorityQuick,
  updateIssueStatusQuick,
} from "../../store";
import {
  colorMotion,
  Icon,
  PriorityBars,
  ProjectDot,
  StatusGlyph,
} from "../../ui";
import { impactHaptic, selectionHaptic } from "../../ui/platform";
import {
  IOSGroupedRow,
  IOSGroupedSection,
  IOSInsetSeparator,
  IOSPickerSheet,
  showIOSActionSheet,
} from "../../ui/ios";

export interface IOSIssueDetailViewProps {
  issueId: string;
}

/**
 * Native iOS Issue Detail screen (pushed onto a native `NavStack`):
 * - Clean Title 2 heading + selectable description
 * - Inset Grouped Properties (Status / Project / Cycle / Priority editable via Action Sheet or Picker; Cumulative Hours read-only)
 * - Inset Grouped Work Logs timeline (tap row directly to edit; no repeated pencil icons)
 */
export function IOSIssueDetailView(props: IOSIssueDetailViewProps) {
  const cyclePickerOpen = signal(false);
  const issue = () => issueById(props.issueId);

  const pickStatus = async () => {
    const cur = issue();
    if (!cur) return;
    const chosen = await showIOSActionSheet({
      title: t("issue.propStatus"),
      cancelLabel: t("common.cancel"),
      items: STATUS_ORDER.map((s) => ({
        id: s,
        label: cur.status === s ? `${statusLabel(s)} ✓` : statusLabel(s),
      })),
    });
    if (chosen && chosen !== cur.status) {
      impactHaptic("light");
      updateIssueStatusQuick(cur.id, chosen);
    }
  };

  const pickPriority = async () => {
    const cur = issue();
    if (!cur) return;
    const chosen = await showIOSActionSheet({
      title: t("issue.propPriority"),
      cancelLabel: t("common.cancel"),
      items: [3, 2, 1].map((p) => ({
        id: String(p),
        label: cur.priority === p ? `${priorityLabel(p)} ✓` : priorityLabel(p),
      })),
    });
    if (chosen) {
      const next = Number(chosen);
      if (next && next !== cur.priority) {
        selectionHaptic();
        updateIssuePriorityQuick(cur.id, next);
      }
    }
  };

  const pickLabel = async () => {
    const cur = issue();
    if (!cur || labels().length === 0) return;
    const chosen = await showIOSActionSheet({
      title: t("issue.propLabels"),
      cancelLabel: t("common.cancel"),
      items: labels().map((l) => ({
        id: l.id,
        label: cur.labelIds.includes(l.id) ? `${l.name} ✓` : l.name,
      })),
    });
    if (chosen) {
      selectionHaptic();
      toggleIssueLabelQuick(cur.id, chosen);
    }
  };

  return (
    <If when={issue()}>
      {(cur) => {
        const proj = () => projectById(cur().projectId);
        const cyc = () => cycleById(cur().cycleId);
        const history = () => logsForIssue(cur().id);
        const totalMins = () => totalMinutesForIssue(cur().id);

        return (
          <View class="flex-1 bg-ios-grouped-bg">
            <Scroll
              class="flex-1 w-full"
              contentClass="w-full pt-4 pb-28 gap-6"
            >
              {/* Title & Local Notes */}
              <View class="w-full min-w-0 gap-2.5 px-5">
                <Text class="w-full select-text text-[22px] leading-[28px] font-bold text-ios-label">
                  {cur().title}
                </Text>
                <If when={cur().description.trim().length > 0}>
                  <View class="gap-1">
                    <If when={Boolean(gitlabLinkSummaryForIssue(cur().id))}>
                      <Text class="text-[12px] font-semibold text-ios-label-tertiary">
                        {t("gitlab.localNotesSection")}
                      </Text>
                    </If>
                    <Text class="select-text text-[16px] leading-[23px] text-ios-label-secondary">
                      {cur().description}
                    </Text>
                  </View>
                </If>
              </View>

              {/* Linked GitLab Issue original snapshot (read-only Markdown + media) */}
              <If when={Boolean(gitlabLinkSummaryForIssue(cur().id))}>
                <GitLabIssueContent issueId={cur().id} variant="ios" />
              </If>

              {/* Inset Grouped Properties */}
              <IOSGroupedSection>
                <IOSGroupedRow
                  label={t("issue.propStatus")}
                  value={statusLabel(cur().status)}
                  leading={<StatusGlyph status={cur().status} size="md" />}
                  chevron
                  separator
                  onPress={() => {
                    void pickStatus();
                  }}
                />

                <If when={proj()}>
                  {(p) => (
                    <IOSGroupedRow
                      label={t("issue.propProject")}
                      value={p().name}
                      leading={
                        <ProjectDot
                          colorHex={p().colorHex}
                          colorIndex={p().colorIndex}
                          size="md"
                        />
                      }
                      chevron
                      separator
                      onPress={() => navigateTo("project", p().id)}
                    />
                  )}
                </If>

                <IOSGroupedRow
                  label={t("issue.propCycle")}
                  value={cyc()?.name ?? t("work.scopeBacklog")}
                  leading={<Icon name="repeat-2" size="md" tone="muted" />}
                  chevron
                  separator
                  onPress={() => cyclePickerOpen.set(true)}
                />

                <IOSGroupedRow
                  label={t("issue.propPriority")}
                  value={priorityLabel(cur().priority)}
                  leading={
                    <PriorityBars
                      priority={cur().priority}
                      label={priorityLabel(cur().priority)}
                    />
                  }
                  chevron
                  separator
                  onPress={() => {
                    void pickPriority();
                  }}
                />

                <IOSGroupedRow
                  label={t("issue.propLabels")}
                  value={
                    labelsForIssue(cur()).length > 0
                      ? labelsForIssue(cur())
                          .map((l) => l.name)
                          .join(", ")
                      : t("issue.labelsEmpty")
                  }
                  leading={<Icon name="tag" size="md" tone="muted" />}
                  chevron
                  separator
                  onPress={() => {
                    void pickLabel();
                  }}
                />

                {/* Clearly read-only cumulative total hours row (no chevron, non-interactive) */}
                <IOSGroupedRow
                  label={t("ios.cumulativeHours")}
                  value={formatHours(totalMins())}
                  leading={<Icon name="clock-3" size="md" tone="muted" />}
                />
              </IOSGroupedSection>

              {/* Progress & Work Logs Timeline */}
              <View class="gap-2">
                <View class="flex-row items-center justify-between px-5">
                  <View class="flex-row items-baseline gap-2">
                    <Text
                      role="header"
                      class="text-[17px] leading-[22px] font-semibold text-ios-label"
                    >
                      {t("issue.progressTitle")}
                    </Text>
                    <Text class="text-[14px] text-ios-label-tertiary tabular-nums">
                      {String(history().length)}
                    </Text>
                  </View>

                  <BaseButton
                    accessibilityLabel={t("daily.logProgress")}
                    testID="detail-log-progress"
                    onPress={() => {
                      selectionHaptic();
                      openNewLogModal(cur().id);
                    }}
                    class={`min-h-[44px] flex-row items-center gap-1 rounded-(--radius-full) bg-primary-light px-3.5 active:opacity-75 ${colorMotion}`}
                  >
                    <Icon name="plus" size="sm" tone="action" />
                    <Text class="text-[15px] font-semibold text-action">
                      {t("ios.logHoursShort")}
                    </Text>
                  </BaseButton>
                </View>

                <IOSGroupedSection>
                  <If
                    when={history().length > 0}
                    else={
                      <View class="items-center justify-center gap-1.5 px-6 py-8">
                        <Text class="text-[15px] font-medium text-ios-label-secondary">
                          {t("issue.emptyLogsTitle")}
                        </Text>
                      </View>
                    }
                  >
                    <View>
                      <Each of={history()} key={(l) => l.id}>
                        {(entry, idx) => {
                          const needsSplit = () => entry().durationMinutes > 240;
                          const isLeave = () => entry().workType.includes("休假");
                          const metaParts = () =>
                            [
                              entry().workType,
                              entry().resourceCode,
                              entry().systemName,
                            ]
                              .filter((part) => Boolean(part && part.trim()))
                              .join(" · ");

                          return (
                            <View>
                              <BaseButton
                                accessibilityLabel={entry().activity}
                                onPress={() => openEditLogModal(entry().id)}
                                class={`w-full items-stretch justify-start px-4 py-3.5 active:bg-ios-row-active ${colorMotion}`}
                              >
                                <View class="w-full gap-1.5">
                                  {/* Row 1: Date & right-aligned duration */}
                                  <View class="flex-row items-baseline justify-between gap-2">
                                    <Text class="text-[13px] leading-[18px] font-medium text-ios-label-secondary tabular-nums">
                                      {formatDayHeading(entry().workDate)}
                                    </Text>
                                    <View class="flex-row items-baseline gap-1.5">
                                      <If when={needsSplit()}>
                                        <Text class="text-[12px] text-action tabular-nums">
                                          {t("issue.splitAs", {
                                            parts: splitSummaryText(
                                              entry().durationMinutes,
                                              isLeave(),
                                            ),
                                          })}
                                        </Text>
                                      </If>
                                      <Text class="text-[15px] leading-[20px] font-semibold text-ios-label tabular-nums">
                                        {formatHours(entry().durationMinutes)}
                                      </Text>
                                    </View>
                                  </View>

                                  {/* Row 2: Activity & Deliverable */}
                                  <Text class="text-[16px] leading-[22px] font-medium text-ios-label">
                                    {entry().activity}
                                  </Text>

                                  <If
                                    when={
                                      entry().deliverable.trim().length > 0 &&
                                      entry().deliverable.trim() !==
                                        entry().activity.trim()
                                    }
                                    else={
                                      <If when={!entry().deliverable.trim() && !isLeave()}>
                                        <Text class="text-[14px] leading-[20px] text-warning">
                                          {t("issue.missingDeliverable")}
                                        </Text>
                                      </If>
                                    }
                                  >
                                    <Text class="text-[14px] leading-[20px] text-ios-label-secondary">
                                      {entry().deliverable}
                                    </Text>
                                  </If>

                                  {/* Row 3: Quiet metadata */}
                                  <If when={metaParts().length > 0}>
                                    <Text class="text-[12px] leading-[16px] text-ios-label-tertiary">
                                      {metaParts()}
                                    </Text>
                                  </If>
                                </View>
                              </BaseButton>
                              <If when={idx() < history().length - 1}>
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

            {/* Native Cycle Picker Sheet */}
            <IOSPickerSheet
              open={cyclePickerOpen()}
              onOpenChange={cyclePickerOpen.set}
              title={t("ios.selectCycle")}
              cancelLabel={t("common.cancel")}
              value={cur().cycleId ?? "__backlog__"}
              options={[
                { value: "__backlog__", title: t("work.scopeBacklog") },
                ...cycles().map((c) => ({
                  value: c.id,
                  title: c.name,
                  subtitle: `${c.startDate} – ${c.endDate}`,
                })),
              ]}
              onSelect={(val) =>
                updateIssueCycleQuick(
                  cur().id,
                  val === "__backlog__" ? null : val,
                )
              }
            />
          </View>
        );
      }}
    </If>
  );
}
