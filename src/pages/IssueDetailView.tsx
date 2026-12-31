import { Scroll, signal, Text, View } from "nsh";
import { GitLabIssueContent } from "../components/GitLabIssueContent";
import {
  currentIssueId,
  cycleById,
  formatDayHeading,
  formatHours,
  gitlabLinkSummaryForIssue,
  issueById,
  labels,
  labelsForIssue,
  logsForIssue,
  navigateTo,
  openEditIssueModal,
  openEditLogModal,
  openNewLogModal,
  priorityLabel,
  projectById,
  saveLabelCommand,
  splitSummaryText,
  statusLabel,
  t,
  toggleIssueLabelQuick,
  totalMinutesForIssue,
  updateIssueStatusQuick,
} from "../store";
import {
  Button,
  DropdownItem,
  DropdownMenu,
  DropdownSeparator,
  EmptyState,
  Icon,
  Input,
  InteractiveRow,
  isMobileUI,
  LabelChip,
  PriorityBars,
  ProjectDot,
  Select,
  StatusGlyph,
} from "../ui";

/** Issue detail view combining Linear properties with unified progress & work-log history. */
export function IssueDetailView() {
  const issue = () => issueById(currentIssueId());
  const addingLabel = signal<boolean>(false);
  const newLabelName = signal<string>("");

  const commitNewLabel = (issueId: string) => {
    const trimmed = newLabelName().trim();
    if (!trimmed) {
      addingLabel.set(false);
      return;
    }
    const saved = saveLabelCommand(trimmed);
    if (saved) {
      const cur = issueById(issueId);
      if (cur && !cur.labelIds.includes(saved.id)) {
        toggleIssueLabelQuick(issueId, saved.id);
      }
      newLabelName.set("");
      addingLabel.set(false);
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
          <Scroll
            class="flex-1"
            contentClass={`${isMobileUI() ? "px-4 pt-4 pb-8" : "px-6 pt-7 pb-10"} gap-6`}
          >
            {/* Issue title & local notes (clearly separated from GitLab original when linked) */}
            <View class="gap-3">
              <Text class="select-text text-2xl leading-8 font-semibold text-foreground">
                {cur().title}
              </Text>
              <If when={cur().description.trim().length > 0}>
                <View class="gap-1">
                  <If when={Boolean(gitlabLinkSummaryForIssue(cur().id))}>
                    <Text class="text-xs font-medium text-muted-foreground">
                      {t("gitlab.localNotesSection")}
                    </Text>
                  </If>
                  <Text class="select-text text-sm leading-6 text-text-secondary">
                    {cur().description}
                  </Text>
                </View>
              </If>
            </View>

            {/* Linked GitLab Issue original snapshot (read-only Markdown + media) */}
            <If when={Boolean(gitlabLinkSummaryForIssue(cur().id))}>
              <GitLabIssueContent issueId={cur().id} variant="desktop" />
            </If>

            {/* Properties table */}
            <View class="gap-2.5 border-y border-border-line py-5">
              <View class="flex-row items-center gap-6">
                <Text class="w-16 text-xs text-muted-foreground">
                  {t("issue.propStatus")}
                </Text>
                <Select
                  variant="inline"
                  accessibilityLabel={t("issue.propStatus")}
                  value={cur().status}
                  onChange={(next) => updateIssueStatusQuick(cur().id, next)}
                  leading={<StatusGlyph status={cur().status} size="sm" />}
                  items={[
                    { value: "todo", title: statusLabel("todo") },
                    { value: "in_progress", title: statusLabel("in_progress") },
                    { value: "done", title: statusLabel("done") },
                  ]}
                />
              </View>

              <If when={proj()}>
                {(p) => (
                  <View class="flex-row items-center gap-6">
                    <Text class="w-16 text-xs text-muted-foreground">
                      {t("issue.propProject")}
                    </Text>
                    <Button
                      variant="ghost"
                      size="xs"
                      accessibilityLabel={p().name}
                      onPress={() => navigateTo("project", p().id)}
                    >
                      <View class="flex-row items-center gap-2">
                        <ProjectDot
                          colorHex={p().colorHex}
                          colorIndex={p().colorIndex}
                          size="sm"
                        />
                        <Text class="text-sm text-foreground">{p().name}</Text>
                      </View>
                    </Button>
                  </View>
                )}
              </If>

              <View class="flex-row items-center gap-6">
                <Text class="w-16 text-xs text-muted-foreground">
                  {t("issue.propCycle")}
                </Text>
                <Button
                  variant="ghost"
                  size="xs"
                  icon="repeat-2"
                  label={cyc()?.name ?? t("work.scopeBacklog")}
                  accessibilityLabel={t("issue.propCycle")}
                  onPress={() => openEditIssueModal(cur().id)}
                />
              </View>

              <View class="flex-row items-center gap-6">
                <Text class="w-16 text-xs text-muted-foreground">
                  {t("issue.propPriority")}
                </Text>
                <Button
                  variant="ghost"
                  size="xs"
                  accessibilityLabel={t("issue.propPriority")}
                  onPress={() => openEditIssueModal(cur().id)}
                >
                  <View class="flex-row items-center gap-2">
                    <PriorityBars
                      priority={cur().priority}
                      label={priorityLabel(cur().priority)}
                    />
                    <Text class="text-sm text-foreground">
                      {priorityLabel(cur().priority)}
                    </Text>
                  </View>
                </Button>
              </View>

              <View class="flex-row items-center gap-6">
                <Text class="w-16 text-xs text-muted-foreground">
                  {t("issue.propLabels")}
                </Text>
                <View class="flex-1 flex-row flex-wrap items-center gap-1.5">
                  <Each of={labelsForIssue(cur())} key={(l) => l.id}>
                    {(lbl) => (
                      <LabelChip
                        name={lbl().name}
                        colorIndex={lbl().colorIndex}
                        onRemove={() => toggleIssueLabelQuick(cur().id, lbl().id)}
                      />
                    )}
                  </Each>
                  <DropdownMenu
                    trigger={
                      <Button
                        variant="ghost"
                        size="xs"
                        icon="tag"
                        label={
                          labelsForIssue(cur()).length > 0
                            ? t("issue.addLabel")
                            : t("issue.labelsEmpty")
                        }
                        accessibilityLabel={t("issue.propLabels")}
                        testID="detail-labels-menu"
                      />
                    }
                  >
                    <Each of={labels()} key={(l) => l.id}>
                      {(lbl) => (
                        <DropdownItem
                          label={lbl().name}
                          checked={cur().labelIds.includes(lbl().id)}
                          onSelect={() => toggleIssueLabelQuick(cur().id, lbl().id)}
                        />
                      )}
                    </Each>
                    <DropdownSeparator />
                    <DropdownItem
                      label={t("issue.newLabelAction")}
                      onSelect={() => {
                        newLabelName.set("");
                        addingLabel.set(true);
                      }}
                    />
                  </DropdownMenu>
                  <If when={addingLabel()}>
                    <View class="flex-row items-center gap-1.5">
                      <Input
                        autoFocus
                        size="sm"
                        class="w-36"
                        placeholder={t("issue.newLabelPlaceholder")}
                        accessibilityLabel={t("issue.newLabelPlaceholder")}
                        value={newLabelName()}
                        testID="detail-new-label-input"
                        onChange={(val) => newLabelName.set(val)}
                        onSubmit={() => commitNewLabel(cur().id)}
                      />
                      <Button
                        variant="outline"
                        size="xs"
                        label={t("issue.createLabel")}
                        testID="detail-create-label-btn"
                        onPress={() => commitNewLabel(cur().id)}
                      />
                      <Button
                        variant="ghost"
                        size="xs"
                        label={t("common.cancel")}
                        onPress={() => {
                          newLabelName.set("");
                          addingLabel.set(false);
                        }}
                      />
                    </View>
                  </If>
                </View>
              </View>
            </View>

            {/* Progress & Work Logs */}
            <View class="gap-2">
              <View class="flex-row items-center justify-between">
                <View class="flex-row items-baseline gap-2">
                  <Text class="text-base font-semibold text-foreground">
                    {t("issue.progressTitle")}
                  </Text>
                  <Text class="text-xs text-muted-foreground tabular-nums">
                    {t("issue.totalHours", { hours: formatHours(totalMins()) })}
                  </Text>
                </View>

                <Button
                  variant="primary"
                  size="sm"
                  icon="plus"
                  label={t("daily.logProgress")}
                  testID="detail-log-progress"
                  onPress={() => openNewLogModal(cur().id)}
                />
              </View>

              <If
                when={history().length > 0}
                else={
                  <EmptyState
                    icon="notebook-pen"
                    title={t("issue.emptyLogsTitle")}
                  />
                }
              >
                <View>
                  <Each of={history()} key={(l) => l.id}>
                    {(entry) => {
                      const needsSplit = () => entry().durationMinutes > 240;
                      const isLeave = () => entry().workType.includes("休假");
                      return (
                        <InteractiveRow
                          accessibilityLabel={entry().activity}
                          onPress={() => openEditLogModal(entry().id)}
                          class="items-start gap-3 border-b border-border-line py-4 px-2 rounded-(--radius)"
                        >
                          <View class="flex-1 min-w-0 gap-1">
                            <Text class="text-xs text-muted-foreground">
                              {`${formatDayHeading(entry().workDate)} · ${entry().workType}${
                                entry().resourceCode ? ` · ${entry().resourceCode}` : ""
                              }`}
                            </Text>
                            <Text class="text-sm leading-5 font-semibold text-foreground">
                              {entry().activity}
                            </Text>
                            <Text
                              class={`text-sm leading-5 ${
                                entry().deliverable.trim() || isLeave()
                                  ? "text-text-secondary"
                                  : "text-warning"
                              }`}
                            >
                              {entry().deliverable.trim() ||
                                (isLeave()
                                  ? t("issue.leaveRecord")
                                  : t("issue.missingDeliverable"))}
                            </Text>
                          </View>

                          <View class="items-end gap-1">
                            <Text class="text-sm font-medium text-text-secondary tabular-nums">
                              {formatHours(entry().durationMinutes)}
                            </Text>
                            <If when={needsSplit()}>
                              <Text class="text-xs text-action tabular-nums">
                                {t("issue.splitAs", {
                                  parts: splitSummaryText(
                                    entry().durationMinutes,
                                    isLeave(),
                                  ),
                                })}
                              </Text>
                            </If>
                          </View>

                          <Icon name="pencil" size="xs" tone="muted" />
                        </InteractiveRow>
                      );
                    }}
                  </Each>
                </View>
              </If>
            </View>
          </Scroll>
        );
      }}
    </If>
  );
}
