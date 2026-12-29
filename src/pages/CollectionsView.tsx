import { Scroll, Text, View } from "nsh";
import {
  activeCycle,
  currentPage,
  cycles,
  formatShortDate,
  issues,
  navigateTo,
  openCycleModal,
  openProjectModal,
  projects,
  t,
} from "../store";
import {
  Badge,
  Button,
  EmptyState,
  Icon,
  InteractiveRow,
  isMobileUI,
  ProgressMeter,
  ProjectDot,
} from "../ui";

/** Projects (`项目`) and Iteration Cycles (`迭代`) collection pages. */
export function CollectionsView() {
  const isProjectsPage = () => currentPage() === "projects";

  return (
    <Scroll class="flex-1" contentClass="py-2 pb-8">
      <If
        when={isProjectsPage()}
        else={
          <If
            when={cycles().length > 0}
            else={
              <EmptyState
                icon="repeat-2"
                title={t("cycles.emptyTitle")}
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    icon="plus"
                    label={t("cycles.newEllipsis")}
                    onPress={() => openCycleModal(null)}
                  />
                }
              />
            }
          >
            <Each of={cycles()} key={(c) => c.id}>
              {(cyc) => {
                const cycleIssues = () =>
                  issues().filter((i) => i.cycleId === cyc().id);
                const doneCount = () =>
                  cycleIssues().filter((i) => i.status === "done").length;
                const isCurrent = () => activeCycle()?.id === cyc().id;

                return (
                  <InteractiveRow
                    accessibilityLabel={cyc().name}
                    onPress={() => navigateTo("cycle", cyc().id)}
                    class={`gap-4 border-b border-border-line py-4 ${
                      isMobileUI() ? "px-4" : "px-6"
                    }`}
                  >
                    <View class="size-9 items-center justify-center rounded-(--radius) bg-surface-subtle">
                      <Icon
                        name="repeat-2"
                        size="lg"
                        tone={isCurrent() ? "action" : "muted"}
                      />
                    </View>

                    <View class="flex-1 min-w-0 gap-1">
                      <View class="flex-row items-center gap-2">
                        <Text class="truncate text-sm font-semibold text-foreground">
                          {cyc().name}
                        </Text>
                        <If when={isCurrent()}>
                          <Badge label={t("cycles.currentBadge")} tone="action" />
                        </If>
                      </View>
                      <Text class="text-xs text-muted-foreground">
                        {`${formatShortDate(cyc().startDate)} – ${formatShortDate(
                          cyc().endDate,
                        )}`}
                      </Text>
                    </View>

                    <View class="w-24 items-end gap-2">
                      <Text class="text-xs text-muted-foreground tabular-nums">
                        {t("collection.doneRatio", {
                          done: doneCount(),
                          total: cycleIssues().length,
                        })}
                      </Text>
                      <ProgressMeter
                        ratio={doneCount() / Math.max(1, cycleIssues().length)}
                      />
                    </View>

                    <Icon name="chevron-right" size="md" tone="muted" />
                  </InteractiveRow>
                );
              }}
            </Each>
          </If>
        }
      >
        <If
          when={projects().length > 0}
          else={
            <EmptyState
              icon="layers"
              title={t("projects.emptyTitle")}
              action={
                <Button
                  variant="outline"
                  size="sm"
                  icon="plus"
                  label={t("projects.newEllipsis")}
                  onPress={() => openProjectModal(null)}
                />
              }
            />
          }
        >
          <Each of={projects()} key={(p) => p.id}>
            {(proj) => {
              const projIssues = () =>
                issues().filter((i) => i.projectId === proj().id);
              const doneCount = () =>
                projIssues().filter((i) => i.status === "done").length;

              return (
                <InteractiveRow
                  accessibilityLabel={proj().name}
                  onPress={() => navigateTo("project", proj().id)}
                  class={`gap-4 border-b border-border-line py-4 ${
                    isMobileUI() ? "px-4" : "px-6"
                  }`}
                >
                  <ProjectDot
                    colorHex={proj().colorHex}
                    colorIndex={proj().colorIndex}
                    size="lg"
                  />

                  <View class="flex-1 min-w-0 gap-1">
                    <View class="flex-row items-center gap-2">
                      <Text class="truncate text-sm font-semibold text-foreground">
                        {proj().name}
                      </Text>
                      <Badge label={proj().code} mono />
                    </View>
                    <Text class="truncate font-mono text-xs text-muted-foreground">
                      {proj().defaultResourceCode || t("work.noDefaultResource")}
                    </Text>
                  </View>

                  <View class="w-24 items-end gap-2">
                    <Text class="text-xs text-muted-foreground tabular-nums">
                      {t("collection.doneRatio", {
                        done: doneCount(),
                        total: projIssues().length,
                      })}
                    </Text>
                    <ProgressMeter
                      ratio={doneCount() / Math.max(1, projIssues().length)}
                    />
                  </View>

                  <Icon name="chevron-right" size="md" tone="muted" />
                </InteractiveRow>
              );
            }}
          </Each>
        </If>
      </If>
    </Scroll>
  );
}
