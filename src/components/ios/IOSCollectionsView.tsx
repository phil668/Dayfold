import { Scroll, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import type { CycleRecord, ProjectRecord } from "dayfold-native";
import {
  activeCycle,
  cycleById,
  cycles,
  deleteProjectCommand,
  formatShortDate,
  isGroupCollapsed,
  issues,
  issuesForScope,
  navigateTo,
  openCycleModal,
  openNewIssueModal,
  openProjectModal,
  projectById,
  projects,
  STATUS_ORDER,
  statusLabel,
  t,
  todayDate,
  togglePinProjectCommand,
  toggleStatusGroup,
} from "../../store";
import {
  confirmAction,
  EmptyState,
  Icon,
  ProgressMeter,
  ProjectDot,
} from "../../ui";
import { selectionHaptic } from "../../ui/platform";
import { IOSGroupedRow, IOSGroupedSection, showIOSActionSheet } from "../../ui/ios";
import { IOSIssueRow } from "./IOSIssueRow";

/** Native iOS Inset Grouped Projects List. */
export function IOSProjectsView() {
  const openProjectActions = async (proj: ProjectRecord) => {
    selectionHaptic();
    const items = [
      {
        id: "pin",
        label: proj.isPinned ? t("projects.unpin") : t("projects.pin"),
      },
      { id: "edit", label: t("projects.edit") },
      ...(projects().length > 1
        ? [{ id: "delete", label: t("common.delete"), destructive: true }]
        : []),
    ];
    const picked = await showIOSActionSheet({
      title: proj.name,
      cancelLabel: t("common.cancel"),
      items,
    });
    if (!picked) return;
    if (picked === "pin") {
      togglePinProjectCommand(proj.id);
    } else if (picked === "edit") {
      openProjectModal(proj.id);
    } else if (picked === "delete") {
      const count = issues().filter((i) => i.projectId === proj.id).length;
      const ok = await confirmAction({
        title: t("projectModal.deleteConfirmTitle", { name: proj.name }),
        description:
          count > 0
            ? t("projects.deleteWithIssuesDesc", { count })
            : t("projects.deleteEmptyDesc"),
        confirmLabel: t("projectModal.deleteConfirmBtn"),
        cancelLabel: t("common.cancel"),
        destructive: true,
      });
      if (ok) deleteProjectCommand(proj.id);
    }
  };

  return (
    <Scroll class="flex-1 bg-ios-grouped-bg" contentClass="pt-3 pb-28 gap-5">
      <If
        when={projects().length > 0}
        else={
          <EmptyState
            icon="layers"
            title={t("projects.emptyTitle")}
            description={t("projects.emptyDesc")}
            action={
              <BaseButton
                accessibilityLabel={t("projects.new")}
                onPress={() => openProjectModal(null)}
                class="min-h-[44px] items-center justify-center rounded-(--radius-full) bg-primary-light px-5 active:opacity-75"
              >
                <Text class="text-[15px] font-semibold text-action">
                  {t("projects.new")}
                </Text>
              </BaseButton>
            }
          />
        }
      >
        <IOSGroupedSection>
          <Each of={projects()} key={(p) => p.id}>
            {(proj, idx) => {
              const projIssues = () =>
                issues().filter((i) => i.projectId === proj().id);
              const doneCount = () =>
                projIssues().filter((i) => i.status === "done").length;
              const meta = () =>
                proj().defaultResourceCode
                  ? `${proj().code} · ${proj().defaultResourceCode}`
                  : proj().code;

              return (
                <IOSGroupedRow
                  label={proj().name}
                  subtitle={meta()}
                  leading={
                    <ProjectDot
                      colorHex={proj().colorHex}
                      colorIndex={proj().colorIndex}
                      size="lg"
                    />
                  }
                  trailing={
                    <View class="w-[72px] items-end gap-1.5">
                      <Text class="text-[13px] text-ios-label-secondary tabular-nums">
                        {`${doneCount()} / ${projIssues().length}`}
                      </Text>
                      <ProgressMeter
                        ratio={doneCount() / Math.max(1, projIssues().length)}
                      />
                    </View>
                  }
                  chevron
                  separator={idx() < projects().length - 1}
                  separatorInset={44}
                  onPress={() => navigateTo("project", proj().id)}
                  onLongPress={() => {
                    void openProjectActions(proj());
                  }}
                />
              );
            }}
          </Each>
        </IOSGroupedSection>
      </If>
    </Scroll>
  );
}

/** Native iOS Inset Grouped Cycles List (Current / Upcoming / Past). */
export function IOSCyclesView() {
  const today = () => todayDate();
  const curCycleId = () => activeCycle()?.id ?? null;

  const groupedCycles = () => {
    const all = cycles();
    const current: CycleRecord[] = [];
    const upcoming: CycleRecord[] = [];
    const past: CycleRecord[] = [];
    for (const c of all) {
      if (c.id === curCycleId()) {
        current.push(c);
      } else if (c.startDate > today()) {
        upcoming.push(c);
      } else {
        past.push(c);
      }
    }
    return { current, upcoming, past };
  };

  const renderCycleRow = (cyc: CycleRecord, isCurrent: boolean, hasSep: boolean) => {
    const cycleIssues = () => issues().filter((i) => i.cycleId === cyc.id);
    const doneCount = () =>
      cycleIssues().filter((i) => i.status === "done").length;

    return (
      <IOSGroupedRow
        label={cyc.name}
        subtitle={`${formatShortDate(cyc.startDate)} – ${formatShortDate(cyc.endDate)}`}
        leading={
          <View
            class={`size-[30px] items-center justify-center rounded-[8px] ${
              isCurrent ? "bg-primary-light" : "bg-ios-fill"
            }`}
            style={{ borderCurve: "continuous" }}
          >
            <Icon
              name="repeat-2"
              size="sm"
              tone={isCurrent ? "action" : "muted"}
            />
          </View>
        }
        trailing={
          <View class="w-[72px] items-end gap-1.5">
            <Text class="text-[13px] text-ios-label-secondary tabular-nums">
              {`${doneCount()} / ${cycleIssues().length}`}
            </Text>
            <ProgressMeter
              ratio={doneCount() / Math.max(1, cycleIssues().length)}
            />
          </View>
        }
        chevron
        separator={hasSep}
        separatorInset={58}
        onPress={() => navigateTo("cycle", cyc.id)}
      />
    );
  };

  return (
    <Scroll class="flex-1 bg-ios-grouped-bg" contentClass="pt-3 pb-28 gap-5">
      <If
        when={cycles().length > 0}
        else={
          <EmptyState
            icon="repeat-2"
            title={t("cycles.emptyTitle")}
            description={t("cycles.emptyDesc")}
            action={
              <BaseButton
                accessibilityLabel={t("cycles.new")}
                onPress={() => openCycleModal(null)}
                class="min-h-[44px] items-center justify-center rounded-(--radius-full) bg-primary-light px-5 active:opacity-75"
              >
                <Text class="text-[15px] font-semibold text-action">
                  {t("cycles.new")}
                </Text>
              </BaseButton>
            }
          />
        }
      >
        <View class="gap-5">
          <If when={groupedCycles().current.length > 0}>
            <IOSGroupedSection header={t("ios.cyclesCurrent")}>
              <Each of={groupedCycles().current} key={(c) => c.id}>
                {(c, idx) =>
                  renderCycleRow(
                    c(),
                    true,
                    idx() < groupedCycles().current.length - 1,
                  )
                }
              </Each>
            </IOSGroupedSection>
          </If>

          <If when={groupedCycles().upcoming.length > 0}>
            <IOSGroupedSection header={t("ios.cyclesUpcoming")}>
              <Each of={groupedCycles().upcoming} key={(c) => c.id}>
                {(c, idx) =>
                  renderCycleRow(
                    c(),
                    false,
                    idx() < groupedCycles().upcoming.length - 1,
                  )
                }
              </Each>
            </IOSGroupedSection>
          </If>

          <If when={groupedCycles().past.length > 0}>
            <IOSGroupedSection header={t("ios.cyclesPast")}>
              <Each of={groupedCycles().past} key={(c) => c.id}>
                {(c, idx) =>
                  renderCycleRow(
                    c(),
                    false,
                    idx() < groupedCycles().past.length - 1,
                  )
                }
              </Each>
            </IOSGroupedSection>
          </If>
        </View>
      </If>
    </Scroll>
  );
}

/** Pushed Detail Screen for a single Project or Cycle showing metadata + its scoped tasks. */
export function IOSCollectionDetailView(props: {
  kind: "project" | "cycle";
  id: string;
}) {
  const proj = () => (props.kind === "project" ? projectById(props.id) : undefined);
  const cyc = () => (props.kind === "cycle" ? cycleById(props.id) : undefined);

  const items = () =>
    issuesForScope({
      projectId: props.kind === "project" ? props.id : null,
      cycleId: props.kind === "cycle" ? props.id : null,
      priority: 0,
    });

  const doneCount = () => items().filter((i) => i.status === "done").length;

  return (
    <Scroll class="flex-1 bg-ios-grouped-bg" contentClass="pt-3 pb-28 gap-5">
      {/* Context Summary Card */}
      <IOSGroupedSection>
        <View class="gap-3 p-4">
          <If when={proj()}>
            {(p) => (
              <View class="flex-row items-center justify-between gap-3">
                <View class="flex-row items-center gap-2.5 flex-1 min-w-0">
                  <ProjectDot
                    colorHex={p().colorHex}
                    colorIndex={p().colorIndex}
                    size="lg"
                  />
                  <Text class="truncate font-mono text-[14px] text-ios-label-secondary">
                    {p().defaultResourceCode
                      ? `${p().code} · ${p().defaultResourceCode}`
                      : p().code}
                  </Text>
                </View>
                <Text class="text-[14px] font-medium text-ios-label-secondary tabular-nums">
                  {t("collection.doneRatio", {
                    done: doneCount(),
                    total: items().length,
                  })}
                </Text>
              </View>
            )}
          </If>

          <If when={cyc()}>
            {(c) => (
              <View class="flex-row items-center justify-between gap-3">
                <View class="flex-row items-center gap-2 flex-1 min-w-0">
                  <Icon name="calendar-range" size="md" tone="action" />
                  <Text class="text-[15px] font-medium text-ios-label tabular-nums">
                    {`${c().startDate} – ${c().endDate}`}
                  </Text>
                </View>
                <Text class="text-[14px] font-medium text-ios-label-secondary tabular-nums">
                  {t("collection.doneRatio", {
                    done: doneCount(),
                    total: items().length,
                  })}
                </Text>
              </View>
            )}
          </If>

          <ProgressMeter ratio={doneCount() / Math.max(1, items().length)} />
        </View>
      </IOSGroupedSection>

      {/* Scoped Task List */}
      <If
        when={items().length > 0}
        else={
          <EmptyState
            icon="list-todo"
            title={t("work.emptyTitle")}
            action={
              <BaseButton
                accessibilityLabel={t("work.newIssue")}
                onPress={() => openNewIssueModal("todo")}
                class="min-h-[44px] items-center justify-center rounded-(--radius-full) bg-primary-light px-5 active:opacity-75"
              >
                <Text class="text-[15px] font-semibold text-action">
                  {t("work.newIssue")}
                </Text>
              </BaseButton>
            }
          />
        }
      >
        <View class="gap-5">
          <Each of={[...STATUS_ORDER]} key={(s) => s}>
            {(statusKey) => {
              const groupRows = () =>
                items().filter((i) => i.status === statusKey());
              const collapsed = () => isGroupCollapsed(statusKey());

              return (
                <If when={groupRows().length > 0}>
                  <View class="gap-1.5">
                    <BaseButton
                      accessibilityLabel={`${statusLabel(statusKey())} ${groupRows().length}`}
                      onPress={() => {
                        selectionHaptic();
                        toggleStatusGroup(statusKey());
                      }}
                      class="mx-4 min-h-[36px] flex-row items-center justify-between px-1 active:opacity-60"
                    >
                      <View class="flex-row items-baseline gap-2">
                        <Text
                          role="header"
                          class="text-[15px] leading-[20px] font-semibold text-ios-label"
                        >
                          {statusLabel(statusKey())}
                        </Text>
                        <Text class="text-[15px] text-ios-label-tertiary tabular-nums">
                          {String(groupRows().length)}
                        </Text>
                      </View>
                      <Icon
                        name={collapsed() ? "chevron-right" : "chevron-down"}
                        size="sm"
                        tone="tertiary"
                      />
                    </BaseButton>

                    <If when={!collapsed()}>
                      <IOSGroupedSection>
                        <Each of={groupRows()} key={(row) => row.id}>
                          {(issue, idx) => (
                            <IOSIssueRow
                              issue={issue()}
                              hoursScope="total"
                              separator={idx() < groupRows().length - 1}
                            />
                          )}
                        </Each>
                      </IOSGroupedSection>
                    </If>
                  </View>
                </If>
              );
            }}
          </Each>
        </View>
      </If>
    </Scroll>
  );
}
