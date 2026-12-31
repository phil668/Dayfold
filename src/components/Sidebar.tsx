import { platform, Scroll, signal, Text, View, type ContextMenuEvent } from "nsh";
import {
  isAvailable as hasDesktopChrome,
  Menu as DesktopMenu,
  titleBar,
  type MenuItem as DesktopMenuItem,
} from "nsh/desktop";
import type { ProjectRecord } from "dayfold-native";
import {
  activeCycle,
  activeIdeasCount,
  currentNavSection,
  currentObjectId,
  currentPage,
  deleteProjectCommand,
  formatShortDate,
  issues,
  monthPreview,
  navigateTo,
  openAppearanceModal,
  openCommandPalette,
  openProjectModal,
  openShortcutsModal,
  projects,
  renameProjectCommand,
  reorderProjectCommand,
  t,
  togglePinProjectCommand,
  toggleSidebar,
} from "../store";
import {
  Badge,
  colorMotion,
  confirmAction,
  DropInsertionLine,
  Icon,
  IconButton,
  Input,
  InteractiveRow,
  ProgressMeter,
  ProjectDot,
  type IconName,
} from "../ui";
import type { MessageKey } from "../i18n";

const NAV_ITEMS: Array<{
  key: "work" | "ideas" | "projects" | "cycles" | "month";
  labelKey: MessageKey;
  icon: IconName;
}> = [
  { key: "work", labelKey: "nav.work", icon: "list-todo" },
  { key: "ideas", labelKey: "nav.ideas", icon: "lightbulb" },
  { key: "projects", labelKey: "nav.projects", icon: "layers" },
  { key: "cycles", labelKey: "nav.cycles", icon: "repeat-2" },
  { key: "month", labelKey: "nav.month", icon: "calendar-clock" },
];

interface ProjectDragPayload {
  kind: "project";
  projectId: string;
}

interface ProjectDropTarget {
  projectId: string;
  edge: "before" | "after";
  draggingId: string;
}

function parseProjectDrag(value: unknown): ProjectDragPayload | null {
  if (
    value &&
    typeof value === "object" &&
    (value as { kind?: unknown }).kind === "project" &&
    typeof (value as { projectId?: unknown }).projectId === "string"
  ) {
    return value as ProjectDragPayload;
  }
  return null;
}

function SidebarProjectDragPreview(props: { project: ProjectRecord }) {
  return (
    <View
      testID={`drag-preview-project-${props.project.code}`}
      class="w-48 flex-row items-center gap-2 rounded-(--radius) border border-primary/50 bg-popover px-3 py-2 shadow-xl"
    >
      <ProjectDot
        colorHex={props.project.colorHex}
        colorIndex={props.project.colorIndex}
        size="sm"
      />
      <Text class="flex-1 truncate text-sm font-medium text-popover-foreground">
        {props.project.name}
      </Text>
    </View>
  );
}

/** Desktop left navigation sidebar with integrated hidden-title-bar drag strip. */
export function Sidebar() {
  const dropTarget = signal<ProjectDropTarget | null>(null);
  const renamingProjectId = signal<string | null>(null);
  const renameDraft = signal<string>("");

  const trafficLeft = () => {
    if (!hasDesktopChrome || platform.os !== "macos") return 16;
    const left = titleBar().left;
    return left > 0 ? Math.max(left + 8, 76) : 76;
  };

  const pendingReviewCount = () => monthPreview().blockingLogCount;

  const cycleStats = () => {
    const cur = activeCycle();
    if (!cur) return null;
    const cycleIssues = issues().filter((i) => i.cycleId === cur.id);
    const doneCount = cycleIssues.filter((i) => i.status === "done").length;
    const total = cycleIssues.length;
    return {
      cycle: cur,
      doneCount,
      total,
      ratio: doneCount / Math.max(1, total),
    };
  };

  const startInlineRename = (proj: ProjectRecord) => {
    renamingProjectId.set(proj.id);
    renameDraft.set(proj.name);
  };

  const cancelInlineRename = () => {
    renamingProjectId.set(null);
    renameDraft.set("");
  };

  const commitInlineRename = () => {
    const id = renamingProjectId();
    if (!id) return;
    const nextName = renameDraft().trim();
    renamingProjectId.set(null);
    const current = projects().find((p) => p.id === id);
    if (nextName && current && nextName !== current.name) {
      renameProjectCommand(id, nextName);
    }
  };

  const handleDeleteProject = async (proj: ProjectRecord) => {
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
    if (ok) {
      deleteProjectCommand(proj.id);
    }
  };

  const openProjectContextMenu = (proj: ProjectRecord, e: ContextMenuEvent) => {
    if (!hasDesktopChrome) return;
    const menuItems: DesktopMenuItem[] = [
      {
        label: t("projects.rename"),
        onSelect: () => startInlineRename(proj),
      },
      {
        label: proj.isPinned ? t("projects.unpin") : t("projects.pin"),
        checked: proj.isPinned,
        onSelect: () => togglePinProjectCommand(proj.id),
      },
      { type: "separator" },
      {
        label: t("projects.deleteMenu"),
        disabled: projects().length <= 1,
        onSelect: () => {
          void handleDeleteProject(proj);
        },
      },
    ];
    void DesktopMenu.popup(menuItems, e.pagePosition);
  };

  const handleProjectDragOver = (
    target: ProjectRecord,
    e: { value: unknown; y: number; height: number },
  ) => {
    const payload = parseProjectDrag(e.value);
    if (!payload) return;
    if (payload.projectId === target.id) {
      dropTarget.set(null);
      return;
    }
    const edge: "before" | "after" = e.y < e.height / 2 ? "before" : "after";
    const prev = dropTarget();
    if (
      prev &&
      prev.projectId === target.id &&
      prev.edge === edge &&
      prev.draggingId === payload.projectId
    ) {
      return;
    }
    dropTarget.set({
      projectId: target.id,
      edge,
      draggingId: payload.projectId,
    });
  };

  const handleProjectDragLeave = (projectId: string) => {
    if (dropTarget()?.projectId === projectId) {
      dropTarget.set(null);
    }
  };

  const handleProjectDrop = (
    target: ProjectRecord,
    e: { value: unknown; y: number; height: number },
  ) => {
    const payload = parseProjectDrag(e.value);
    dropTarget.set(null);
    if (!payload || payload.projectId === target.id) return;
    reorderProjectCommand(payload.projectId, {
      anchorProjectId: target.id,
      placeBefore: e.y < e.height / 2,
    });
  };

  return (
    <View testID="desktop-sidebar" class="flex-1 min-w-0 bg-sidebar">
      {/* macOS hidden title bar top strip (collapse button only) */}
      <View
        desktop={{ windowDrag: true }}
        class="h-12 flex-row items-center justify-end pr-3"
        style={{ paddingLeft: trafficLeft() }}
      >
        <IconButton
          icon="panel-left"
          size="sm"
          accessibilityLabel={t("nav.collapseSidebar")}
          tooltip={t("nav.collapseSidebar")}
          inTitleBar
          onPress={toggleSidebar}
        />
      </View>

      <Scroll class="flex-1" contentClass="px-3 pb-3 gap-4">
        {/* Brand + Search */}
        <View class="gap-2.5">
          <View class="h-9 flex-row items-center gap-2.5 px-2">
            <Icon name="dayfold-mark" size="lg" tone="primary" />
            <Text class="text-lg leading-6 font-semibold text-sidebar-foreground">
              Dayfold
            </Text>
          </View>

          <InteractiveRow
            accessibilityLabel={t("nav.searchAria")}
            testID="sidebar-search-btn"
            onPress={openCommandPalette}
            class="min-h-8.5 rounded-(--radius) border border-border-subtle bg-surface-subtle px-2.5 py-1.5 gap-2"
          >
            <Icon name="search" size="sm" tone="muted" />
            <Text class="flex-1 text-xs text-muted-foreground">
              {t("nav.search")}
            </Text>
          </InteractiveRow>
        </View>

        {/* Primary workspace destinations */}
        <View class="gap-0.5">
          <Each of={NAV_ITEMS} key={(it) => it.key}>
            {(item) => {
              const selected = () => currentNavSection() === item().key;
              const badgeCount = () => {
                if (item().key === "month") return pendingReviewCount();
                if (item().key === "ideas") return activeIdeasCount();
                return 0;
              };
              const badgeTone = () =>
                item().key === "month" ? "warning" : "neutral";
              return (
                <InteractiveRow
                  accessibilityLabel={t(item().labelKey)}
                  selected={selected()}
                  testID={`nav-${item().key}`}
                  onPress={() => navigateTo(item().key)}
                  class="min-h-9 rounded-(--radius) px-3 gap-3"
                >
                  <Icon
                    name={item().icon}
                    size="md"
                    tone={selected() ? "action" : "muted"}
                  />
                  <Text
                    class={`flex-1 truncate text-sm leading-5 ${
                      selected()
                        ? "font-medium text-sidebar-foreground"
                        : "text-text-secondary"
                    }`}
                  >
                    {t(item().labelKey)}
                  </Text>
                  <If when={badgeCount() > 0}>
                    <Badge label={String(badgeCount())} tone={badgeTone()} />
                  </If>
                </InteractiveRow>
              );
            }}
          </Each>
        </View>

        {/* Projects (draggable + right-click context menu: rename, pin, delete) */}
        <View class="gap-1">
          <View class="flex-row items-center justify-between pl-3 pr-1">
            <Text class="text-xs leading-4 text-muted-foreground">
              {t("nav.myProjects")}
            </Text>
            <IconButton
              icon="plus"
              size="xs"
              accessibilityLabel={t("projects.new")}
              tooltip={t("projects.new")}
              onPress={() => openProjectModal(null)}
            />
          </View>
          <Each of={projects()} key={(p) => p.id}>
            {(proj) => {
              const selected = () =>
                currentPage() === "project" && currentObjectId() === proj().id;
              const isRenaming = () => renamingProjectId() === proj().id;
              const edge = () => {
                const cur = dropTarget();
                if (
                  cur &&
                  cur.projectId === proj().id &&
                  cur.draggingId !== proj().id
                ) {
                  return cur.edge;
                }
                return null;
              };

              return (
                <View
                  testID={`sidebar-project-item-${proj().code}`}
                  dragValue={
                    isRenaming()
                      ? undefined
                      : { kind: "project", projectId: proj().id }
                  }
                  dragPreview={<SidebarProjectDragPreview project={proj()} />}
                  onDragOver={(e) => handleProjectDragOver(proj(), e)}
                  onDragLeave={() => handleProjectDragLeave(proj().id)}
                  onDrop={(e) => handleProjectDrop(proj(), e)}
                  onContextMenu={(e) => openProjectContextMenu(proj(), e)}
                  class={`relative ${colorMotion} data-dragging:opacity-40`}
                >
                  <If when={edge() === "before"}>
                    <DropInsertionLine
                      position="top"
                      testID={`project-drop-${proj().code}-before`}
                    />
                  </If>

                  <If
                    when={isRenaming()}
                    else={
                      <InteractiveRow
                        accessibilityLabel={proj().name}
                        accessibilityActions={[
                          { name: "rename", label: t("projects.rename") },
                          {
                            name: "pin",
                            label: proj().isPinned
                              ? t("projects.unpin")
                              : t("projects.pin"),
                          },
                          ...(projects().length > 1
                            ? [{ name: "delete", label: t("projects.deleteMenu") }]
                            : []),
                        ]}
                        onAccessibilityAction={(e) => {
                          if (e.actionName === "rename") {
                            startInlineRename(proj());
                          } else if (e.actionName === "pin") {
                            togglePinProjectCommand(proj().id);
                          } else if (e.actionName === "delete") {
                            void handleDeleteProject(proj());
                          }
                        }}
                        selected={selected()}
                        testID={`sidebar-project-${proj().code}`}
                        onPress={() => navigateTo("project", proj().id)}
                        class="min-h-8.5 rounded-(--radius) px-3 gap-2.5"
                      >
                        <ProjectDot
                          colorHex={proj().colorHex}
                          colorIndex={proj().colorIndex}
                          size="sm"
                        />
                        <Text
                          class={`flex-1 truncate text-sm leading-5 ${
                            selected()
                              ? "font-medium text-sidebar-foreground"
                              : "text-text-secondary"
                          }`}
                        >
                          {proj().name}
                        </Text>
                        <If when={proj().isPinned}>
                          <View
                            testID={`sidebar-project-pinned-${proj().code}`}
                            class="shrink-0"
                          >
                            <Icon name="pin" size="xs" tone="tertiary" />
                          </View>
                        </If>
                      </InteractiveRow>
                    }
                  >
                    <View class="min-h-8.5 flex-row items-center gap-2 rounded-(--radius) bg-surface-selected px-2 py-0.5">
                      <ProjectDot
                        colorHex={proj().colorHex}
                        colorIndex={proj().colorIndex}
                        size="sm"
                      />
                      <View class="flex-1 min-w-0">
                        <Input
                          size="sm"
                          autoFocus
                          selectTextOnFocus
                          accessibilityLabel={t("projects.rename")}
                          value={renameDraft()}
                          maxLength={60}
                          testID="sidebar-project-rename-input"
                          onChange={(val) => renameDraft.set(val)}
                          onSubmit={commitInlineRename}
                          onBlur={commitInlineRename}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              cancelInlineRename();
                            }
                          }}
                        />
                      </View>
                    </View>
                  </If>

                  <If when={edge() === "after"}>
                    <DropInsertionLine
                      position="bottom"
                      testID={`project-drop-${proj().code}-after`}
                    />
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
      </Scroll>

      {/* Active Cycle Progress Card */}
      <If when={cycleStats()}>
        {(stats) => (
          <View class="px-3 pb-3">
            <InteractiveRow
              accessibilityLabel={`${t("nav.currentCycle")} ${stats().cycle.name}`}
              onPress={() => navigateTo("cycle", stats().cycle.id)}
              class="flex-col items-stretch gap-2 rounded-(--radius-lg) border border-border-subtle bg-surface-subtle p-3"
            >
              <View class="w-full flex-row items-center justify-between">
                <Text class="text-xs font-semibold text-foreground">
                  {stats().cycle.name}
                </Text>
                <Text class="text-xs text-muted-foreground tabular-nums">
                  {`${stats().doneCount} / ${stats().total}`}
                </Text>
              </View>
              <ProgressMeter ratio={stats().ratio} />
              <Text class="text-xs text-muted-foreground">
                {`${formatShortDate(stats().cycle.startDate)} – ${formatShortDate(
                  stats().cycle.endDate,
                )} · ${t("nav.currentCycle")}`}
              </Text>
            </InteractiveRow>
          </View>
        )}
      </If>

      {/* Settings & Shortcuts footer */}
      <View class="min-h-12 flex-row items-center gap-1 border-t border-sidebar-border px-3">
        <IconButton
          icon="settings"
          size="sm"
          accessibilityLabel={t("nav.settings")}
          tooltip={t("nav.settings")}
          testID="sidebar-open-prefs"
          onPress={openAppearanceModal}
        />
        <IconButton
          icon="command"
          size="sm"
          accessibilityLabel={t("shortcuts.title")}
          tooltip={t("shortcuts.title")}
          testID="sidebar-open-shortcuts"
          onPress={openShortcutsModal}
        />
      </View>
    </View>
  );
}
