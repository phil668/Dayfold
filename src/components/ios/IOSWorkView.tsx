import { Scroll, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import {
  currentPriorityFilter,
  currentWorkScope,
  isGroupCollapsed,
  issuesForScope,
  openNewIssueModal,
  priorityLabel,
  setPriorityFilter,
  setWorkScope,
  STATUS_ORDER,
  statusLabel,
  t,
  toggleStatusGroup,
  type WorkScope,
} from "../../store";
import { colorMotion, EmptyState, Icon } from "../../ui";
import { selectionHaptic } from "../../ui/platform";
import { IOSGroupedSection, IOSSegmentedControl } from "../../ui/ios";
import { IOSDailySummaryCard } from "./IOSDailySummary";
import { IOSIssueRow } from "./IOSIssueRow";

/**
 * Native iOS Work Home content:
 * - Today's Hours quiet summary card
 * - Native-style segmented scope control (Active Cycle / All Tasks / Backlog)
 * - Active priority filter chip when a filter is applied
 * - Apple Reminders / Things 3 style collapsible inset-grouped task sections
 */
export function IOSWorkView() {
  const items = () =>
    issuesForScope({
      scope: currentWorkScope(),
      priority: currentPriorityFilter(),
    });

  return (
    <Scroll
      class="flex-1 bg-ios-grouped-bg"
      contentClass="pt-2 pb-28 gap-5"
    >
      {/* 1. Core Summary: Today's Hours */}
      <IOSDailySummaryCard />

      {/* 2. Task Scope Switcher + Active Priority Filter Chip */}
      <View class="gap-2.5 px-4">
        <IOSSegmentedControl
          accessibilityLabel={t("work.scopeAria")}
          cancelLabel={t("common.cancel")}
          testID="ios-work-scope-control"
          value={currentWorkScope()}
          onChange={(val) => setWorkScope(val as WorkScope)}
          options={[
            { value: "current", label: t("work.scopeCurrent") },
            { value: "all", label: t("work.scopeAll") },
            { value: "backlog", label: t("work.scopeBacklog") },
          ]}
        />

        <If when={currentPriorityFilter() > 0}>
          <View class="flex-row items-center">
            <BaseButton
              accessibilityLabel={t("work.clearFilter")}
              onPress={() => {
                selectionHaptic();
                setPriorityFilter(0);
              }}
              class={`min-h-[34px] flex-row items-center gap-1.5 rounded-(--radius-full) bg-primary-light px-3 active:opacity-75 ${colorMotion}`}
            >
              <Icon name="list-filter" size="xs" tone="action" />
              <Text class="text-[13px] font-medium text-action">
                {priorityLabel(currentPriorityFilter())}
              </Text>
              <Icon name="close" size="xs" tone="action" />
            </BaseButton>
          </View>
        </If>
      </View>

      {/* 3. Grouped Tasks or Empty State */}
      <If
        when={items().length > 0}
        else={
          <EmptyState
            icon="list-todo"
            title={t("work.emptyTitle")}
            action={
              <BaseButton
                accessibilityLabel={
                  currentPriorityFilter() > 0
                    ? t("work.clearFilter")
                    : t("work.newIssue")
                }
                onPress={() => {
                  if (currentPriorityFilter() > 0) setPriorityFilter(0);
                  else openNewIssueModal("todo");
                }}
                class="min-h-[44px] flex-row items-center justify-center gap-1.5 rounded-(--radius-full) bg-primary-light px-5 active:opacity-75"
              >
                <Text class="text-[15px] font-semibold text-action">
                  {currentPriorityFilter() > 0
                    ? t("work.clearFilter")
                    : t("work.newIssue")}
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
                    {/* Quiet Apple Reminders-style collapsible section header (no gray bar, no repeated '+') */}
                    <BaseButton
                      accessibilityLabel={`${statusLabel(statusKey())} ${groupRows().length}`}
                      testID={`ios-group-header-${statusKey()}`}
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
                        <Text class="text-[15px] leading-[20px] font-normal text-ios-label-tertiary tabular-nums">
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
                              hoursScope="today"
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
