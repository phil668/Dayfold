import { signal, Text, View } from "nsh";
import { Button as BaseButton, Input as BaseInput } from "nsh/base";
import {
  activeTemplate,
  currentDate,
  currentMonth,
  currentMonthDay,
  currentPage,
  deleteWorkLogCommand,
  formatDayHeading,
  formatHoursNumber,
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
} from "../../store";
import {
  animateLayout,
  colorMotion,
  confirmAction,
  Icon,
  ProjectDot,
} from "../../ui";
import { notifyHaptic, selectionHaptic } from "../../ui/platform";
import {
  IOSDatePickerSheet,
  IOSGroupedRow,
  IOSGroupedSection,
  IOSInsetSeparator,
  IOSModalSheet,
  IOSPickerSheet,
  IOSSwitch,
  type IOSPickerOption,
} from "../../ui/ios";

const IOS_DURATION_PRESETS = [
  { minutes: 30, label: "0.5 h" },
  { minutes: 60, label: "1 h" },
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

function IOSLogComposerContent(props: {
  onBindActions: (actions: {
    submit: () => void;
    isDirty: () => boolean;
    isSubmitting: () => boolean;
  }) => void;
}) {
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
      return { workType: findLeaveWorkType(), resourceCode: "" };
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
    const defaultRes = proj?.defaultResourceCode || tpl?.allocations[0]?.id || "";
    return {
      workType: prevLog?.workType ?? fallbackType,
      resourceCode: defaultRes,
    };
  }

  const initialDefaults = existing
    ? { workType: existing.workType, resourceCode: existing.resourceCode }
    : defaultsForIssue(initialWorkItemId);

  const existingValidation = existing ? logValidationById(existing.id) : undefined;
  const shouldAutoExpand = Boolean(
    existing &&
      !isLeaveWorkLog(existing) &&
      (!existing.deliverable.trim() ||
        (existingValidation && existingValidation.blockingErrors.length > 0)),
  );

  const initialActivity = existing?.activity ?? "";
  const initialHours = existing ? formatHoursNumber(existing.durationMinutes) : "";

  const issueId = signal<string>(initialWorkItemId);
  const activity = signal<string>(initialActivity);
  const hoursInput = signal<string>(initialHours);
  const deliverable = signal<string>(existing?.deliverable ?? "");
  const followActivity = signal<boolean>(existing ? existing.followActivity : true);
  const workDate = signal<string>(defaultWorkDate());
  const workType = signal<string>(initialDefaults.workType);
  const resourceCode = signal<string>(initialDefaults.resourceCode || "__empty__");
  const markDone = signal<boolean>(false);
  const advancedOpen = signal<boolean>(shouldAutoExpand);
  const submitting = signal<boolean>(false);
  const activityError = signal<string | null>(null);
  const hoursError = signal<string | null>(null);
  const generalError = signal<string | null>(null);

  const taskPickerOpen = signal<boolean>(false);
  const datePickerOpen = signal<boolean>(false);
  const workTypePickerOpen = signal<boolean>(false);
  const resourcePickerOpen = signal<boolean>(false);

  const isLeaveSelected = () => issueId() === LEAVE_WORK_ITEM_ID;
  const selectedIssue = () => (isLeaveSelected() ? undefined : issueById(issueId()));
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

  const isDirty = () =>
    activity() !== initialActivity ||
    hoursInput() !== initialHours ||
    issueId() !== initialWorkItemId;

  const taskPickerOptions = (): IOSPickerOption[] => [
    {
      value: LEAVE_WORK_ITEM_ID,
      title: t("logComposer.leaveItem"),
      subtitle: t("logComposer.leaveDefaultActivity"),
      leading: <Icon name="calendar-days" size="sm" tone="warning" />,
    },
    ...issues().map((it) => {
      const p = projectById(it.projectId);
      return {
        value: it.id,
        title: it.title,
        subtitle: p ? `${it.identifier} · ${p.name}` : it.identifier,
        keywords: [it.identifier, it.title, p?.name ?? ""],
        leading: p ? (
          <ProjectDot colorHex={p.colorHex} colorIndex={p.colorIndex} size="sm" />
        ) : undefined,
      };
    }),
  ];

  const resourcePickerOptions = (): IOSPickerOption[] => {
    const opts: IOSPickerOption[] = [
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
            title: alloc.id,
            subtitle: alloc.projectName,
          });
        }
      }
    }
    for (const p of projects()) {
      if (p.defaultResourceCode && !seen.has(p.defaultResourceCode)) {
        seen.add(p.defaultResourceCode);
        opts.push({
          value: p.defaultResourceCode,
          title: p.defaultResourceCode,
          subtitle: p.name,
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
        ? { workType: existing.workType, resourceCode: existing.resourceCode }
        : defaultsForIssue(nextId);
    workType.set(nextDefaults.workType);
    resourceCode.set(nextDefaults.resourceCode || "__empty__");
    markDone.set(false);
    generalError.set(null);
  };

  const submit = () => {
    if (submitting()) return;
    activityError.set(null);
    hoursError.set(null);
    generalError.set(null);

    if (!issueId()) {
      generalError.set(t("logComposer.errIssue"));
      notifyHaptic("error");
      return;
    }
    const rawAct = activity().trim();
    const act = rawAct || (isLeaveType() ? t("logComposer.leaveDefaultActivity") : "");
    if (!act) {
      activityError.set(t("logComposer.errActivity"));
      notifyHaptic("error");
      return;
    }
    const mins = parsedMinutes();
    if (!mins) {
      hoursError.set(t("logComposer.errHours"));
      notifyHaptic("error");
      return;
    }
    const dateVal = workDate().trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
      generalError.set(t("logComposer.errDate"));
      notifyHaptic("error");
      return;
    }

    submitting.set(true);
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
      notifyHaptic("success");
    } catch (err) {
      generalError.set(err instanceof Error ? err.message : String(err));
      notifyHaptic("error");
    } finally {
      submitting.set(false);
    }
  };

  props.onBindActions({
    submit,
    isDirty,
    isSubmitting: () => submitting(),
  });

  const handleDelete = async () => {
    if (!existing) return;
    const ok = await confirmAction({
      title: t("logComposer.deleteConfirmTitle"),
      description: t("logComposer.deleteConfirmDesc"),
      confirmLabel: t("logComposer.deleteRecord"),
      cancelLabel: t("common.cancel"),
      destructive: true,
    });
    if (ok) {
      notifyHaptic("warning");
      deleteWorkLogCommand(existing.id);
    }
  };

  const taskDisplayValue = () => {
    if (isLeaveSelected()) return t("logComposer.leaveItem");
    const task = selectedIssue();
    return task ? task.title : t("ios.selectTask");
  };

  const taskDisplaySubtitle = () => {
    if (isLeaveSelected()) return undefined;
    const task = selectedIssue();
    const p = selectedProject();
    if (!task) return undefined;
    return p ? `${task.identifier} · ${p.name}` : task.identifier;
  };

  const dateDisplayValue = () => {
    const d = workDate().trim();
    if (!d) return t("logComposer.pickDate");
    return d === todayDate() ? t("logComposer.today") : formatDayHeading(d);
  };

  const durationPresets = () =>
    isLeaveSelected()
      ? [...IOS_DURATION_PRESETS, { minutes: 480, label: "8 h" }]
      : IOS_DURATION_PRESETS;

  const resourceDisplayLabel = () => {
    const val = resourceCode();
    if (!val || val === "__empty__") {
      return isLeaveType()
        ? t("logComposer.leaveEmptyOption")
        : t("logComposer.unassignedOption");
    }
    return val;
  };

  return (
    <View class="gap-5">
      {/* Section 1: Task (dedicated full-width row so long titles never truncate awkwardly) + Date */}
      <IOSGroupedSection elevated>
        <BaseButton
          accessibilityLabel={`${t("ios.task")} ${taskDisplayValue()}`}
          testID="log-work-item-select"
          onPress={() => taskPickerOpen.set(true)}
          class={`w-full items-stretch justify-start px-4 py-3 active:bg-ios-row-active ${colorMotion}`}
        >
          <View class="w-full flex-row items-center gap-3">
            <View class="flex-1 min-w-0 gap-1">
              <View class="flex-row items-center gap-2">
                <Text class="text-[13px] leading-[18px] font-medium text-ios-label-secondary">
                  {t("ios.task")}
                </Text>
                <If when={taskDisplaySubtitle() !== undefined}>
                  <Text class="truncate text-[13px] leading-[18px] text-ios-label-tertiary">
                    {taskDisplaySubtitle()}
                  </Text>
                </If>
              </View>
              <View class="flex-row items-center gap-2">
                <If
                  when={isLeaveSelected()}
                  else={
                    <If when={selectedProject()}>
                      {(p) => (
                        <ProjectDot
                          colorHex={p().colorHex}
                          colorIndex={p().colorIndex}
                          size="sm"
                        />
                      )}
                    </If>
                  }
                >
                  <Icon name="calendar-days" size="sm" tone="warning" />
                </If>
                <Text class="flex-1 line-clamp-2 text-[17px] leading-[22px] font-medium text-ios-label">
                  {taskDisplayValue()}
                </Text>
              </View>
            </View>
            <View class="shrink-0 opacity-60">
              <Icon name="chevron-right" size="sm" tone="tertiary" />
            </View>
          </View>
        </BaseButton>

        <IOSInsetSeparator insetLeft={16} />

        <IOSGroupedRow
          label={t("ios.date")}
          value={dateDisplayValue()}
          leading={<Icon name="calendar-days" size="sm" tone="action" />}
          chevron
          testID="log-date-row"
          onPress={() => datePickerOpen.set(true)}
        />
      </IOSGroupedSection>

      {/* Section 2: Work Content */}
      <IOSGroupedSection header={t("ios.workContent")} elevated>
        <View class="px-4 py-3">
          <BaseInput
            value={activity()}
            onChange={({ value }) => {
              activity.set(value);
              activityError.set(null);
              if (followActivity() && !isLeaveType()) {
                deliverable.set(normalizeDeliverableFromActivity(value));
              }
            }}
            multiline
            autoFocus={!existing}
            maxLength={180}
            placeholder={
              isLeaveSelected()
                ? t("logComposer.leavePlaceholder")
                : t("logComposer.activityPlaceholder")
            }
            accessibilityLabel={t("ios.workContent")}
            testID="log-activity-input"
            class="min-h-[88px] w-full bg-transparent p-0 text-[17px] leading-[23px] text-ios-label placeholder:text-ios-label-tertiary"
          />
          <If when={activityError() !== null}>
            <Text class="pt-1.5 text-[13px] leading-[18px] text-destructive">
              {activityError()}
            </Text>
          </If>
        </View>
      </IOSGroupedSection>

      {/* Section 3: Duration + One-hand Quick Presets */}
      <IOSGroupedSection elevated>
        <View class="gap-3.5 px-4 py-3.5">
          <View class="flex-row items-center justify-between gap-3">
            <Text class="text-[17px] leading-[22px] text-ios-label">
              {t("ios.duration")}
            </Text>
            <View class="flex-row items-center gap-1.5 rounded-[10px] bg-ios-fill px-3 min-h-[40px]">
              <BaseInput
                value={hoursInput()}
                onChange={({ value }) => {
                  hoursInput.set(value);
                  hoursError.set(null);
                }}
                onSubmit={submit}
                placeholder="0.0"
                keyboardType="decimal-pad"
                returnKeyType="done"
                accessibilityLabel={t("ios.duration")}
                testID="log-hours-input"
                class="w-16 bg-transparent p-0 text-right text-[18px] font-semibold text-ios-label tabular-nums placeholder:text-ios-label-tertiary"
              />
              <Text class="text-[15px] text-ios-label-secondary">
                {t("logComposer.hoursUnit")}
              </Text>
            </View>
          </View>

          {/* Equal-width one-handed quick duration chips */}
          <View class="flex-row items-center gap-2">
            <Each of={durationPresets()} key={(p) => p.minutes}>
              {(preset) => {
                const active = () => parsedMinutes() === preset().minutes;
                return (
                  <BaseButton
                    accessibilityLabel={preset().label}
                    onPress={() => {
                      selectionHaptic();
                      hoursInput.set(formatHoursNumber(preset().minutes));
                      hoursError.set(null);
                    }}
                    class={`flex-1 min-h-[44px] items-center justify-center rounded-[10px] ${
                      active()
                        ? "bg-primary"
                        : "bg-ios-fill active:bg-ios-fill-secondary"
                    } ${colorMotion}`}
                    style={{ borderCurve: "continuous" }}
                  >
                    <Text
                      class={`text-[15px] font-semibold tabular-nums ${
                        active() ? "text-primary-foreground" : "text-ios-label"
                      }`}
                    >
                      {preset().label}
                    </Text>
                  </BaseButton>
                );
              }}
            </Each>
          </View>

          <If when={hoursError() !== null}>
            <Text class="text-[13px] leading-[18px] text-destructive">
              {hoursError()}
            </Text>
          </If>

          {/* Live >4h Excel auto-split hint */}
          <If when={(parsedMinutes() ?? 0) > 240}>
            <View
              class="flex-row items-center gap-2 rounded-[10px] bg-primary-light px-3 py-2.5"
              style={{ borderCurve: "continuous" }}
            >
              <Icon name="file-spreadsheet" size="sm" tone="action" />
              <Text class="flex-1 text-[13px] leading-[18px] font-medium text-action tabular-nums">
                {t("logComposer.splitHint", {
                  parts: splitSummaryText(parsedMinutes() ?? 0, isLeaveType()),
                })}
              </Text>
            </View>
          </If>
        </View>
      </IOSGroupedSection>

      {/* General validation error */}
      <If when={generalError() !== null}>
        <Text class="px-5 text-[13px] leading-[18px] text-destructive">
          {generalError()}
        </Text>
      </If>

      {/* Section 4: Collapsible More Options (Deliverable, Work Type, Resource, Mark Done) */}
      <IOSGroupedSection elevated>
        <IOSGroupedRow
          label={t("logComposer.moreOptions")}
          leading={<Icon name="sliders-horizontal" size="sm" tone="muted" />}
          trailing={
            <Icon
              name={advancedOpen() ? "chevron-up" : "chevron-down"}
              size="sm"
              tone="tertiary"
            />
          }
          separator={advancedOpen()}
          testID="ios-log-more-options"
          onPress={() => {
            animateLayout();
            selectionHaptic();
            advancedOpen.update((v) => !v);
          }}
        />

        <If when={advancedOpen()}>
          <View>
            <If when={!isLeaveType()}>
              <View class="px-4 py-3 gap-1.5">
                <Text class="text-[13px] font-medium text-ios-label-secondary">
                  {t("logComposer.deliverable")}
                </Text>
                <BaseInput
                  value={deliverable()}
                  onChange={({ value }) => {
                    deliverable.set(value);
                    followActivity.set(false);
                  }}
                  maxLength={180}
                  placeholder={t("logComposer.deliverablePlaceholder")}
                  accessibilityLabel={t("logComposer.deliverable")}
                  testID="log-deliverable-input"
                  class="min-h-[36px] w-full bg-transparent p-0 text-[16px] leading-[22px] text-ios-label placeholder:text-ios-label-tertiary"
                />
              </View>
              <IOSInsetSeparator insetLeft={16} />
            </If>

            <IOSGroupedRow
              label={t("logComposer.workType")}
              value={workType()}
              chevron
              separator
              onPress={() => workTypePickerOpen.set(true)}
            />

            <IOSGroupedRow
              label={t("logComposer.resourceCode")}
              value={resourceDisplayLabel()}
              disabled={isLeaveType()}
              chevron={!isLeaveType()}
              separator={!existing && !isLeaveSelected() && selectedIssue()?.status !== "done"}
              onPress={isLeaveType() ? undefined : () => resourcePickerOpen.set(true)}
            />

            <If when={!existing && !isLeaveSelected() && selectedIssue()?.status !== "done"}>
              <IOSGroupedRow
                label={t("logComposer.markDone")}
                trailing={
                  <IOSSwitch
                    checked={markDone()}
                    accessibilityLabel={t("logComposer.markDone")}
                    onChange={markDone.set}
                  />
                }
              />
            </If>
          </View>
        </If>
      </IOSGroupedSection>

      {/* Section 5: Destructive Delete Row (when editing existing record) */}
      <If when={existing !== undefined}>
        <IOSGroupedSection elevated>
          <IOSGroupedRow
            label={t("logComposer.deleteRecord")}
            labelTone="destructive"
            leading={<Icon name="trash" size="sm" tone="destructive" />}
            onPress={() => {
              void handleDelete();
            }}
          />
        </IOSGroupedSection>
      </If>

      {/* Sub-pickers */}
      <IOSPickerSheet
        open={taskPickerOpen()}
        onOpenChange={taskPickerOpen.set}
        title={t("ios.selectTask")}
        cancelLabel={t("common.cancel")}
        value={issueId()}
        searchable
        searchPlaceholder={t("ios.searchPlaceholder")}
        emptyLabel={t("ios.noResults")}
        options={taskPickerOptions()}
        onSelect={handleIssueChange}
      />

      <IOSDatePickerSheet
        open={datePickerOpen()}
        onOpenChange={datePickerOpen.set}
        title={t("ios.selectDate")}
        value={workDate()}
        onSelect={(iso) => workDate.set(iso)}
      />

      <IOSPickerSheet
        open={workTypePickerOpen()}
        onOpenChange={workTypePickerOpen.set}
        title={t("ios.selectWorkType")}
        cancelLabel={t("common.cancel")}
        value={workType()}
        searchable
        options={workTypes().map((wt) => ({ value: wt, title: wt }))}
        onSelect={(val) => {
          workType.set(val);
          if (val.includes("休假")) {
            resourceCode.set("__empty__");
          }
        }}
      />

      <IOSPickerSheet
        open={resourcePickerOpen()}
        onOpenChange={resourcePickerOpen.set}
        title={t("ios.selectResource")}
        cancelLabel={t("common.cancel")}
        value={resourceCode()}
        searchable
        options={resourcePickerOptions()}
        onSelect={(val) => resourceCode.set(val)}
      />
    </View>
  );
}

/** Native iOS pageSheet / formSheet for logging or editing work progress & actual hours. */
export function IOSLogComposerSheet() {
  const open = () => logComposer().open;
  const isEdit = () => Boolean(logComposer().editingLogId);

  const actionsRef = signal<{
    submit: () => void;
    isDirty: () => boolean;
    isSubmitting: () => boolean;
  } | null>(null);

  return (
    <IOSModalSheet
      open={open()}
      onOpenChange={(next) => {
        if (!next) actionsRef.set(null);
        setLogComposerOpen(next);
      }}
      title={isEdit() ? t("logComposer.editTitle") : t("logComposer.newTitle")}
      cancelLabel={t("common.cancel")}
      primaryLabel={t("ios.save")}
      primaryDisabled={actionsRef()?.isSubmitting() ?? false}
      primaryTestID="log-submit-btn"
      onPrimary={() => actionsRef()?.submit()}
      isDirty={open() ? (actionsRef()?.isDirty() ?? false) : false}
      discardTitle={t("ios.discardTitle")}
      discardLabel={t("ios.discardBtn")}
      keepEditingLabel={t("ios.keepEditing")}
      detents={["large"]}
      testID="log-composer-dialog"
    >
      <If when={open()}>
        <IOSLogComposerContent onBindActions={(actions) => actionsRef.set(actions)} />
      </If>
    </IOSModalSheet>
  );
}
