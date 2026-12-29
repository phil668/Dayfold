import { keymap, signal, Text, View } from "nsh";
import {
  activeTemplate,
  currentDate,
  currentMonth,
  currentMonthDay,
  currentPage,
  deleteWorkLogCommand,
  formatHoursNumber,
  formatShortDate,
  isLeaveWorkLog,
  issueById,
  issues,
  LEAVE_WORK_ITEM_ID,
  logById,
  logComposer,
  logsForIssue,
  logValidationById,
  projectById,
  projects,
  saveWorkLogCommand,
  setLogComposerOpen,
  splitSummaryText,
  t,
  todayDate,
  visibleIssues,
  workTypes,
} from "../store";
import {
  Button,
  Checkbox,
  CollapsibleSection,
  CompactHoursInput,
  ComposerInput,
  confirmAction,
  Dialog,
  Field,
  Icon,
  IconButton,
  Input,
  isMobileUI,
  ProjectDot,
  QuickDurationGroup,
  Select,
} from "../ui";

const DURATION_PRESETS = [
  { minutes: 30, label: "0.5 h" },
  { minutes: 60, label: "1 h" },
  { minutes: 90, label: "1.5 h" },
  { minutes: 120, label: "2 h" },
  { minutes: 240, label: "4 h" },
];

function parseHoursToMinutes(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0.5 || num > 24) return null;
  if (Math.abs(Math.round(num * 100) - num * 100) > 1e-6) return null;
  return Math.round(num * 60);
}

function normalizeDeliverableFromActivity(text: string): string {
  return text.trim().replace(/\s*\n+\s*/g, "，");
}

function LogComposerBody() {
  const state = logComposer();
  const existing = state.editingLogId ? logById(state.editingLogId) : undefined;

  const fallbackIssue =
    (existing && !isLeaveWorkLog(existing) ? issueById(existing.issueId) : undefined) ??
    (state.defaultIssueId && state.defaultIssueId !== LEAVE_WORK_ITEM_ID
      ? issueById(state.defaultIssueId)
      : undefined) ??
    visibleIssues()[0] ??
    issues()[0];

  const initialWorkItemId =
    existing && isLeaveWorkLog(existing)
      ? LEAVE_WORK_ITEM_ID
      : state.defaultIssueId === LEAVE_WORK_ITEM_ID
        ? LEAVE_WORK_ITEM_ID
        : fallbackIssue?.id ?? LEAVE_WORK_ITEM_ID;

  const findLeaveWorkType = () =>
    workTypes().find((wt) => wt.includes("休假")) ?? "P351-休假";

  const defaultWorkDate = () => {
    if (existing) return existing.workDate;
    if (state.defaultDate) return state.defaultDate;
    if (currentPage() === "month") {
      if (currentMonthDay()) return currentMonthDay()!;
      return currentMonth() === todayDate().slice(0, 7)
        ? todayDate()
        : `${currentMonth()}-01`;
    }
    return currentDate();
  };

  function defaultsForIssue(targetIssueId: string) {
    if (targetIssueId === LEAVE_WORK_ITEM_ID) {
      return {
        workType: findLeaveWorkType(),
        resourceCode: "",
      };
    }
    const task = issueById(targetIssueId);
    const proj = projectById(task?.projectId);
    const prevLog = logsForIssue(targetIssueId).find(
      (l) =>
        l.projectId === task?.projectId &&
        Boolean(l.workType) &&
        !l.workType.includes("休假"),
    );
    const tpl = activeTemplate();
    const fallbackType =
      workTypes().find((wt) => !wt.includes("休假")) ?? workTypes()[0] ?? "系統開發";
    const defaultRes =
      proj?.defaultResourceCode ||
      tpl?.allocations[0]?.id ||
      "";
    return {
      workType: prevLog?.workType ?? fallbackType,
      resourceCode: defaultRes,
    };
  }

  const initialDefaults = existing
    ? {
        workType: existing.workType,
        resourceCode: existing.resourceCode,
      }
    : defaultsForIssue(initialWorkItemId);

  const existingValidation = existing ? logValidationById(existing.id) : undefined;
  const shouldAutoExpand = Boolean(
    existing &&
      !isLeaveWorkLog(existing) &&
      (!existing.deliverable.trim() ||
        (existingValidation && existingValidation.blockingErrors.length > 0)),
  );

  const issueId = signal<string>(initialWorkItemId);
  const activity = signal<string>(existing?.activity ?? "");
  const hoursInput = signal<string>(
    existing ? formatHoursNumber(existing.durationMinutes) : "",
  );
  const deliverable = signal<string>(existing?.deliverable ?? "");
  const followActivity = signal<boolean>(
    existing ? existing.followActivity : true,
  );
  const workDate = signal<string>(defaultWorkDate());
  const workType = signal<string>(initialDefaults.workType);
  const resourceCode = signal<string>(initialDefaults.resourceCode || "__empty__");
  const markDone = signal<boolean>(false);
  const advancedOpen = signal<boolean>(shouldAutoExpand);
  const error = signal<string | null>(null);

  const isLeaveSelected = () => issueId() === LEAVE_WORK_ITEM_ID;
  const selectedIssue = () =>
    isLeaveSelected() ? undefined : issueById(issueId());
  const selectedProject = () =>
    isLeaveSelected()
      ? undefined
      : projectById(
          existing && existing.issueId === issueId()
            ? existing.projectId
            : selectedIssue()?.projectId,
        );

  const parsedMinutes = () => parseHoursToMinutes(hoursInput());
  const isLeaveType = () => isLeaveSelected() || workType().includes("休假");

  const workItemOptions = () => [
    { value: LEAVE_WORK_ITEM_ID, title: t("logComposer.leaveItem") },
    ...issues().map((it) => ({
      value: it.id,
      title: `${it.identifier}  ${it.title}`,
    })),
  ];

  const resourceOptions = () => {
    const opts: Array<{ value: string; title: string }> = [
      {
        value: "__empty__",
        title: isLeaveType()
          ? t("logComposer.leaveEmptyOption")
          : t("logComposer.unassignedOption"),
      },
    ];
    const seen = new Set<string>(["__empty__"]);
    const tpl = activeTemplate();
    if (tpl) {
      for (const alloc of tpl.allocations) {
        if (!seen.has(alloc.id)) {
          seen.add(alloc.id);
          opts.push({
            value: alloc.id,
            title: `${alloc.id} · ${alloc.projectName}`,
          });
        }
      }
    }
    for (const p of projects()) {
      if (p.defaultResourceCode && !seen.has(p.defaultResourceCode)) {
        seen.add(p.defaultResourceCode);
        opts.push({
          value: p.defaultResourceCode,
          title: `${p.defaultResourceCode} · ${p.name}`,
        });
      }
    }
    const cur = resourceCode();
    if (cur && !seen.has(cur)) {
      opts.push({ value: cur, title: cur });
    }
    return opts;
  };

  const handleIssueChange = (nextId: string) => {
    issueId.set(nextId);
    const nextDefaults =
      existing && existing.issueId === nextId
        ? {
            workType: existing.workType,
            resourceCode: existing.resourceCode,
          }
        : defaultsForIssue(nextId);
    workType.set(nextDefaults.workType);
    resourceCode.set(nextDefaults.resourceCode || "__empty__");
    markDone.set(false);
  };

  const submit = () => {
    if (!issueId()) {
      error.set(t("logComposer.errIssue"));
      return;
    }
    const rawAct = activity().trim();
    const act =
      rawAct || (isLeaveType() ? t("logComposer.leaveDefaultActivity") : "");
    if (!act) {
      error.set(t("logComposer.errActivity"));
      return;
    }
    const mins = parsedMinutes();
    if (!mins) {
      error.set(t("logComposer.errHours"));
      return;
    }
    const dateVal = workDate().trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
      advancedOpen.set(true);
      error.set(t("logComposer.errDate"));
      return;
    }

    try {
      const finalDeliverable = isLeaveType()
        ? ""
        : followActivity()
          ? normalizeDeliverableFromActivity(act)
          : deliverable().trim();
      saveWorkLogCommand({
        id: existing?.id ?? null,
        issueId: issueId(),
        workDate: dateVal,
        durationMinutes: mins,
        activity: act,
        deliverable: finalDeliverable,
        followActivity: isLeaveType() ? false : followActivity(),
        workType: isLeaveSelected() ? findLeaveWorkType() : workType(),
        systemName: isLeaveType() ? "" : (existing?.systemName ?? ""),
        resourceCode:
          isLeaveType() || resourceCode() === "__empty__" ? "" : resourceCode(),
        markDone: existing || isLeaveSelected() ? null : markDone(),
      });
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
    }
  };

  keymap.bind("mod+enter", submit, { when: "always" });

  const handleDelete = async () => {
    if (!existing) return;
    const ok = await confirmAction({
      title: t("logComposer.deleteConfirmTitle"),
      description: t("logComposer.deleteConfirmDesc"),
      confirmLabel: t("logComposer.deleteRecord"),
      cancelLabel: t("common.cancel"),
      destructive: true,
    });
    if (ok) deleteWorkLogCommand(existing.id);
  };

  const dateBadgeText = () => {
    const d = workDate().trim();
    if (!d) return t("logComposer.pickDate");
    return d === todayDate() ? t("logComposer.today") : formatShortDate(d);
  };

  return (
    <View class="gap-4">
      {/* Header: Title > Interactive Work-Item Breadcrumb (Issues + Leave) + Close */}
      <View class="flex-row items-center gap-2 min-w-0">
        <Text class="shrink-0 text-sm font-semibold text-foreground">
          {existing ? t("logComposer.editTitle") : t("logComposer.newTitle")}
        </Text>
        <Icon name="chevron-right" size="xs" tone="muted" />
        <View class="flex-1 min-w-0">
          <Select
            variant="inline"
            searchable
            showChevron
            accessibilityLabel={t("logComposer.workItemAria")}
            testID="log-work-item-select"
            value={issueId()}
            onChange={handleIssueChange}
            leading={
              isLeaveSelected() ? (
                <Icon name="calendar-days" size="xs" tone="warning" />
              ) : selectedProject() ? (
                <ProjectDot
                  colorHex={selectedProject()!.colorHex}
                  colorIndex={selectedProject()!.colorIndex}
                  size="sm"
                />
              ) : undefined
            }
            items={workItemOptions()}
          />
        </View>
        <IconButton
          icon="close"
          size="sm"
          accessibilityLabel={t("common.close")}
          onPress={() => setLogComposerOpen(false)}
        />
      </View>

      {/* Primary Work Content Writing Field */}
      <ComposerInput
        roleStyle="activity"
        multiline
        autoFocus
        accessibilityLabel={
          isLeaveSelected()
            ? t("logComposer.leavePlaceholder")
            : t("logComposer.activityPlaceholder")
        }
        placeholder={
          isLeaveSelected()
            ? t("logComposer.leavePlaceholder")
            : t("logComposer.activityPlaceholder")
        }
        value={activity()}
        maxLength={180}
        testID="log-activity-input"
        onChange={(val) => {
          activity.set(val);
          error.set(null);
          if (followActivity() && !isLeaveType()) {
            deliverable.set(normalizeDeliverableFromActivity(val));
          }
        }}
      />

      {/* Hours input + preset duration chips */}
      <View class="flex-row flex-wrap items-center gap-3">
        <CompactHoursInput
          value={hoursInput()}
          unitLabel={t("logComposer.hoursUnit")}
          invalid={Boolean(error() && !parsedMinutes())}
          leading={<Icon name="clock-3" size="md" tone="muted" />}
          onChange={(val) => {
            hoursInput.set(val);
            error.set(null);
          }}
          onSubmit={submit}
        />

        <QuickDurationGroup
          presets={(() => {
            const base = isMobileUI()
              ? DURATION_PRESETS.filter((p) => p.minutes !== 90)
              : DURATION_PRESETS;
            return isLeaveSelected()
              ? [...base, { minutes: 480, label: "8 h" }]
              : base;
          })()}
          selectedMinutes={parsedMinutes()}
          onSelect={(mins) => {
            hoursInput.set(formatHoursNumber(mins));
            error.set(null);
          }}
        />
      </View>

      {/* Live >4h Excel Row Split Hint */}
      <If when={(parsedMinutes() ?? 0) > 240}>
        <View class="flex-row items-center gap-2 rounded-(--radius) bg-primary-light px-3 py-2">
          <Icon name="file-spreadsheet" size="sm" tone="action" />
          <Text class="text-xs font-medium text-action tabular-nums">
            {t("logComposer.splitHint", {
              parts: splitSummaryText(parsedMinutes() ?? 0, isLeaveType()),
            })}
          </Text>
        </View>
      </If>

      {/* Validation error message */}
      <If when={error()}>
        <Text class="text-xs text-destructive">{error()}</Text>
      </If>

      {/* Expandable Billing & Timesheet Details ("更多选项") + Save Footer */}
      <View class="gap-3 border-t border-border-line pt-3.5">
        <CollapsibleSection
          open={advancedOpen()}
          onOpenChange={advancedOpen.set}
          label={t("logComposer.moreOptions")}
          icon="sliders-horizontal"
          content={
            <View class="gap-3.5 pt-1 pb-2">
              <If when={!isLeaveType()}>
                <Field label={t("logComposer.deliverable")}>
                  <Input
                    accessibilityLabel={t("logComposer.deliverable")}
                    placeholder={t("logComposer.deliverablePlaceholder")}
                    value={deliverable()}
                    maxLength={180}
                    testID="log-deliverable-input"
                    onChange={(val) => {
                      deliverable.set(val);
                      followActivity.set(false);
                    }}
                  />
                </Field>
              </If>

              <View class={isMobileUI() ? "gap-3" : "flex-row gap-3"}>
                <Field label={t("logComposer.workDate")} class="flex-1">
                  <Input
                    accessibilityLabel={t("logComposer.workDate")}
                    placeholder="YYYY-MM-DD"
                    value={workDate()}
                    testID="log-date-input"
                    onChange={(val) => {
                      workDate.set(val);
                      error.set(null);
                    }}
                  />
                </Field>

                <Field label={t("logComposer.workType")} class="flex-1">
                  <Select
                    searchable
                    accessibilityLabel={t("logComposer.workType")}
                    value={workType()}
                    onChange={(val) => {
                      workType.set(val);
                      if (val.includes("休假")) {
                        resourceCode.set("__empty__");
                      }
                    }}
                    items={workTypes().map((wt) => ({ value: wt, title: wt }))}
                  />
                </Field>
              </View>

              <Field label={t("logComposer.resourceCode")}>
                <Select
                  accessibilityLabel={t("logComposer.resourceCode")}
                  value={resourceCode()}
                  disabled={isLeaveType()}
                  onChange={(val) => resourceCode.set(val)}
                  items={resourceOptions()}
                />
              </Field>

              <View class="flex-row items-center justify-between pt-1">
                <If
                  when={!existing && !isLeaveSelected() && selectedIssue()?.status !== "done"}
                  else={<View />}
                >
                  <Checkbox
                    checked={markDone()}
                    label={t("logComposer.markDone")}
                    onChange={markDone.set}
                  />
                </If>

                <If when={existing !== undefined}>
                  <Button
                    variant="danger"
                    size="xs"
                    icon="trash"
                    label={t("logComposer.deleteRecord")}
                    onPress={handleDelete}
                  />
                </If>
              </View>
            </View>
          }
        />

        <View class="flex-row items-center justify-between gap-3">
          <Text class="text-xs text-muted-foreground tabular-nums">
            {t("logComposer.dateLabel", { date: dateBadgeText() })}
          </Text>
          <Button
            variant="primary"
            size="sm"
            label={existing ? t("common.saveChanges") : t("logComposer.saveRecord")}
            testID="log-submit-btn"
            onPress={submit}
          />
        </View>
      </View>
    </View>
  );
}

/** Streamlined Progress & Actual Hours composer (`L`). */
export function LogComposerModal() {
  const open = () => logComposer().open;
  const isEdit = () => Boolean(logComposer().editingLogId);

  return (
    <Dialog
      open={open()}
      onOpenChange={setLogComposerOpen}
      title={isEdit() ? t("logComposer.editTitle") : t("logComposer.newTitle")}
      size="md"
      customHeader
      autoFocus={false}
      testID="log-composer-dialog"
    >
      <If when={open()}>
        <LogComposerBody />
      </If>
    </Dialog>
  );
}
