import {
  cleanup,
  colorScheme,
  Scroll,
  signal,
  Text,
  token,
  View,
  windowSize,
  type HeaderItem,
} from "nsh";
import {
  createNavStack,
  NavPage,
  NavStack,
  SplitView,
  type ColumnVisibility,
  type NavStackState,
} from "nsh/base";
import {
  copyGitLabLinkCommand,
  openGitLabLinkModal,
  openSafeExternalUrl,
  refreshGitLabIssueCommand,
  unlinkGitLabIssueCommand,
} from "../../gitlab";
import {
  activeCycle,
  activeIdeasCount,
  currentPriorityFilter,
  cycleById,
  deleteIssueCommand,
  gitlabLinkSummaryForIssue,
  issues,
  LEAVE_WORK_ITEM_ID,
  monthPreview,
  openCommandPalette,
  openCycleModal,
  openEditIssueModal,
  openNewIdeaModal,
  openNewIssueModal,
  openNewLogModal,
  openPreviewModal,
  openProjectModal,
  openTemplateModal,
  priorityLabel,
  projectById,
  projects,
  registerIOSNavBridge,
  setPriorityFilter,
  STATUS_ORDER,
  statusLabel,
  t,
  updateIssueStatusQuick,
  issueById,
} from "../../store";
import {
  Badge,
  confirmAction,
  Icon,
  MobileBottomTabs,
  ProjectDot,
  ToastViewport,
} from "../../ui";
import { impactHaptic, isTabletLayout, selectionHaptic } from "../../ui/platform";
import { IOSGroupedRow, IOSGroupedSection, IOS_SYMBOLS } from "../../ui/ios";
import {
  GitLabImagePreviewModal,
  GitLabLinkModal,
} from "../GitLabIssueContent";
import { IOSCollectionDetailView, IOSCyclesView, IOSProjectsView } from "./IOSCollectionsView";
import { IOSDailyDetailSheet } from "./IOSDailySummary";
import {
  IOSIdeaComposerSheet,
  IOSIdeaImagePreviewSheet,
} from "./IOSIdeaComposerSheet";
import { IOSIdeasView } from "./IOSIdeasView";
import { IOSIssueComposerSheet } from "./IOSIssueComposerSheet";
import { IOSIssueDetailView } from "./IOSIssueDetailView";
import { IOSLogComposerSheet } from "./IOSLogComposerSheet";
import { IOSMonthTimesheetView } from "./IOSMonthTimesheetView";
import { IOSCycleSheet, IOSProjectSheet } from "./IOSProjectCycleSheets";
import { IOSSearchSheet } from "./IOSSearchSheet";
import { IOSSettingsSubpage, IOSSettingsView } from "./IOSSettingsView";
import { IOSPreviewExportSheet, IOSTemplateInspectorSheet } from "./IOSTimesheetSheets";
import { IOSWorkView } from "./IOSWorkView";

export type IOSTabKey = "work" | "ideas" | "projects" | "cycles" | "month";

export type IOSRoute =
  | { kind: "work" }
  | { kind: "ideas" }
  | { kind: "projects" }
  | { kind: "cycles" }
  | { kind: "month" }
  | { kind: "issue"; issueId: string }
  | { kind: "project"; projectId: string }
  | { kind: "cycle"; cycleId: string }
  | { kind: "settings" }
  | { kind: "settingsSub"; section: "appearance" | "language" | "gitlab" };

// Persistent module-level native navigation stacks:
// Each iPhone tab mounts lazily on first visit (so UIKit computes exact Large Title safe-area insets)
// and stays mounted thereafter to preserve its push stack, scroll position, and filters.
const activeTab = signal<IOSTabKey>("work");
const mountedTabs = signal<Record<IOSTabKey, boolean>>({
  work: true,
  ideas: false,
  projects: false,
  cycles: false,
  month: false,
});
const workNav = createNavStack<IOSRoute>([{ kind: "work" }]);
const ideasNav = createNavStack<IOSRoute>([{ kind: "ideas" }]);
const projectsNav = createNavStack<IOSRoute>([{ kind: "projects" }]);
const cyclesNav = createNavStack<IOSRoute>([{ kind: "cycles" }]);
const monthNav = createNavStack<IOSRoute>([{ kind: "month" }]);

function activateIOSTab(tab: IOSTabKey) {
  if (!mountedTabs()[tab]) {
    mountedTabs.update((prev) => ({ ...prev, [tab]: true }));
  }
  activeTab.set(tab);
}

// Dedicated iPad SplitView stacks (Sidebar + Detail)
const padSidebarNav = createNavStack<{ kind: "sidebar" }>([{ kind: "sidebar" }]);
const padDetailNav = createNavStack<IOSRoute>([{ kind: "work" }]);
const padColumnVisibility = signal<ColumnVisibility>("detailOnly");

function isWideLandscapeIPad(): boolean {
  const { width, height } = windowSize();
  return width > height && width >= 1024;
}

function dismissPortraitSidebarIfNeeded() {
  if (!isWideLandscapeIPad()) {
    padColumnVisibility.set("detailOnly");
  }
}

function stackForTab(tab: IOSTabKey): NavStackState<IOSRoute> {
  if (tab === "ideas") return ideasNav;
  if (tab === "projects") return projectsNav;
  if (tab === "cycles") return cyclesNav;
  if (tab === "month") return monthNav;
  return workNav;
}

function currentActiveStack(): NavStackState<IOSRoute> {
  if (isTabletLayout()) return padDetailNav;
  return stackForTab(activeTab());
}

/**
 * Renders any `IOSRoute` wrapped in a real UIKit `NavPage` (`UINavigationController`)
 * with native Large Title / Inline Title, native `headerRightItems` + `UIMenu`,
 * edge swipe-back (`popOnSwipe`), and proper dark/light status bar foreground.
 */
function renderIOSRoute(route: IOSRoute, nav: NavStackState<IOSRoute>) {
  const statusBarForeground = () =>
    colorScheme() === "dark" ? "light" : "dark";
  const headerTint = () => token("action") as string;

  const pushSettings = () => {
    const top = nav.routes().at(-1);
    if (top?.kind === "settings") return;
    nav.push({ kind: "settings" });
  };

  if (route.kind === "work") {
    const rightItems = (): HeaderItem[] => [
      {
        key: "work-more",
        symbol: IOS_SYMBOLS.more,
        label: t("ios.more"),
        menu: [
          {
            label: t("work.filter"),
            inline: true,
            submenu: [
              {
                label: t("priority.all"),
                checked: currentPriorityFilter() === 0,
                onSelect: () => {
                  selectionHaptic();
                  setPriorityFilter(0);
                },
              },
              {
                label: t("priority.3"),
                checked: currentPriorityFilter() === 3,
                onSelect: () => {
                  selectionHaptic();
                  setPriorityFilter(3);
                },
              },
              {
                label: t("priority.2"),
                checked: currentPriorityFilter() === 2,
                onSelect: () => {
                  selectionHaptic();
                  setPriorityFilter(2);
                },
              },
              {
                label: t("priority.1"),
                checked: currentPriorityFilter() === 1,
                onSelect: () => {
                  selectionHaptic();
                  setPriorityFilter(1);
                },
              },
            ],
          },
          { type: "separator" },
          {
            label: t("ios.logLeave"),
            symbol: IOS_SYMBOLS.calendarPlus,
            onSelect: () => openNewLogModal(LEAVE_WORK_ITEM_ID),
          },
          {
            label: t("nav.settings"),
            symbol: IOS_SYMBOLS.settings,
            onSelect: pushSettings,
          },
        ],
      },
      {
        key: "work-new-issue",
        symbol: IOS_SYMBOLS.add,
        label: t("work.newIssue"),
        onPress: () => openNewIssueModal("todo"),
      },
      {
        key: "work-search",
        symbol: IOS_SYMBOLS.search,
        label: t("ios.search"),
        onPress: openCommandPalette,
      },
    ];

    return (
      <NavPage
        title={t("nav.work")}
        headerLargeTitle
        headerShadowVisible={false}
        headerStyle={{ tintColor: headerTint() }}
        statusBar={{ foreground: statusBarForeground() }}
        ios={{ headerRightItems: rightItems() }}
      >
        <IOSWorkView />
      </NavPage>
    );
  }

  if (route.kind === "ideas") {
    const rightItems = (): HeaderItem[] => [
      {
        key: "ideas-new",
        symbol: IOS_SYMBOLS.add,
        label: t("ideas.new"),
        onPress: openNewIdeaModal,
      },
    ];

    return (
      <NavPage
        title={t("nav.ideas")}
        headerLargeTitle
        headerShadowVisible={false}
        headerStyle={{ tintColor: headerTint() }}
        statusBar={{ foreground: statusBarForeground() }}
        ios={{ headerRightItems: rightItems() }}
      >
        <IOSIdeasView />
      </NavPage>
    );
  }

  if (route.kind === "projects") {
    const rightItems = (): HeaderItem[] => [
      {
        key: "projects-new",
        symbol: IOS_SYMBOLS.add,
        label: t("projects.new"),
        onPress: () => openProjectModal(null),
      },
    ];

    return (
      <NavPage
        title={t("nav.projects")}
        headerLargeTitle
        headerShadowVisible={false}
        headerStyle={{ tintColor: headerTint() }}
        statusBar={{ foreground: statusBarForeground() }}
        ios={{ headerRightItems: rightItems() }}
      >
        <IOSProjectsView />
      </NavPage>
    );
  }

  if (route.kind === "cycles") {
    const rightItems = (): HeaderItem[] => [
      {
        key: "cycles-new",
        symbol: IOS_SYMBOLS.add,
        label: t("cycles.new"),
        onPress: () => openCycleModal(null),
      },
    ];

    return (
      <NavPage
        title={t("nav.cycles")}
        headerLargeTitle
        headerShadowVisible={false}
        headerStyle={{ tintColor: headerTint() }}
        statusBar={{ foreground: statusBarForeground() }}
        ios={{ headerRightItems: rightItems() }}
      >
        <IOSCyclesView />
      </NavPage>
    );
  }

  if (route.kind === "month") {
    const rightItems = (): HeaderItem[] => [
      {
        key: "month-more",
        symbol: IOS_SYMBOLS.more,
        label: t("ios.more"),
        menu: [
          {
            label: t("ios.settingsTemplateManage"),
            symbol: IOS_SYMBOLS.spreadsheet,
            onSelect: openTemplateModal,
          },
          { type: "separator" },
          {
            label: t("nav.settings"),
            symbol: IOS_SYMBOLS.settings,
            onSelect: pushSettings,
          },
        ],
      },
      {
        key: "month-export",
        symbol: IOS_SYMBOLS.export,
        label: t("ios.export"),
        onPress: openPreviewModal,
      },
    ];

    return (
      <NavPage
        title={t("nav.month")}
        headerLargeTitle
        headerShadowVisible={false}
        headerStyle={{ tintColor: headerTint() }}
        statusBar={{ foreground: statusBarForeground() }}
        ios={{ headerRightItems: rightItems() }}
      >
        <IOSMonthTimesheetView />
      </NavPage>
    );
  }

  if (route.kind === "issue") {
    const curIssue = () => issueById(route.issueId);

    const handleDelete = async () => {
      const cur = curIssue();
      if (!cur) return;
      const ok = await confirmAction({
        title: t("issue.deleteConfirmTitle", { id: cur.identifier }),
        description: t("issue.deleteConfirmDesc"),
        confirmLabel: t("issue.deleteConfirmBtn"),
        cancelLabel: t("common.cancel"),
        destructive: true,
      });
      if (ok) deleteIssueCommand(cur.id);
    };

    const handleUnlinkGitLab = async (issueId: string, iid: number) => {
      const ok = await confirmAction({
        title: t("gitlab.unlinkConfirmTitle", { iid }),
        description: t("gitlab.unlinkConfirmDesc"),
        confirmLabel: t("gitlab.unlinkBtn"),
        cancelLabel: t("common.cancel"),
        destructive: true,
      });
      if (ok) {
        unlinkGitLabIssueCommand(issueId);
      }
    };

    const rightItems = (): HeaderItem[] => {
      const cur = curIssue();
      if (!cur) return [];
      const linked = gitlabLinkSummaryForIssue(cur.id);
      return [
        {
          key: "issue-more",
          symbol: IOS_SYMBOLS.more,
          label: t("issue.moreActions"),
          menu: [
            {
              label: t("ios.logHoursShort"),
              symbol: IOS_SYMBOLS.clockPlus,
              onSelect: () => openNewLogModal(cur.id),
            },
            {
              label: t("issue.edit"),
              symbol: IOS_SYMBOLS.edit,
              onSelect: () => openEditIssueModal(cur.id),
            },
            {
              label: linked
                ? t("gitlab.replaceLinkAction")
                : t("gitlab.linkExistingAction"),
              symbol: IOS_SYMBOLS.link,
              onSelect: () => openGitLabLinkModal(cur.id),
            },
            ...(linked
              ? [
                  {
                    label: t("gitlab.refreshBtn"),
                    symbol: IOS_SYMBOLS.sync,
                    onSelect: () => {
                      void refreshGitLabIssueCommand(cur.id);
                    },
                  },
                  {
                    label: t("gitlab.copyLink"),
                    symbol: IOS_SYMBOLS.copy,
                    onSelect: () => {
                      void copyGitLabLinkCommand(linked.webUrl);
                    },
                  },
                  {
                    label: t("gitlab.openInGitLab"),
                    symbol: IOS_SYMBOLS.safari,
                    onSelect: () => {
                      void openSafeExternalUrl(linked.webUrl);
                    },
                  },
                  {
                    label: t("gitlab.unlinkBtn"),
                    symbol: IOS_SYMBOLS.unlink,
                    destructive: true,
                    onSelect: () => {
                      void handleUnlinkGitLab(cur.id, linked.iid);
                    },
                  },
                ]
              : []),
            {
              label: t("issue.propStatus"),
              inline: true,
              submenu: STATUS_ORDER.map((s) => ({
                label: statusLabel(s),
                checked: cur.status === s,
                onSelect: () => {
                  impactHaptic("light");
                  updateIssueStatusQuick(cur.id, s);
                },
              })),
            },
            { type: "separator" },
            {
              label: t("issue.deleteConfirmBtn"),
              symbol: IOS_SYMBOLS.trash,
              destructive: true,
              onSelect: () => {
                void handleDelete();
              },
            },
          ],
        },
        {
          key: "issue-edit",
          symbol: IOS_SYMBOLS.edit,
          label: t("issue.edit"),
          onPress: () => openEditIssueModal(cur.id),
        },
      ];
    };

    return (
      <NavPage
        title={curIssue()?.identifier ?? ""}
        headerLargeTitle={false}
        headerShadowVisible={false}
        popOnSwipe
        hidesBottomBarWhenPushed={false}
        headerStyle={{ tintColor: headerTint() }}
        statusBar={{ foreground: statusBarForeground() }}
        ios={{ headerRightItems: rightItems() }}
      >
        <IOSIssueDetailView issueId={route.issueId} />
      </NavPage>
    );
  }

  if (route.kind === "project") {
    const curProj = () => projectById(route.projectId);
    const rightItems = (): HeaderItem[] => [
      {
        key: "proj-new-issue",
        symbol: IOS_SYMBOLS.add,
        label: t("work.newIssue"),
        onPress: () => openNewIssueModal("todo"),
      },
      {
        key: "proj-edit",
        symbol: IOS_SYMBOLS.edit,
        label: t("projects.edit"),
        onPress: () => openProjectModal(route.projectId),
      },
    ];

    return (
      <NavPage
        title={curProj()?.name ?? t("nav.projects")}
        headerLargeTitle={false}
        headerShadowVisible={false}
        popOnSwipe
        headerStyle={{ tintColor: headerTint() }}
        statusBar={{ foreground: statusBarForeground() }}
        ios={{ headerRightItems: rightItems() }}
      >
        <IOSCollectionDetailView kind="project" id={route.projectId} />
      </NavPage>
    );
  }

  if (route.kind === "cycle") {
    const curCyc = () => cycleById(route.cycleId);
    const rightItems = (): HeaderItem[] => [
      {
        key: "cyc-new-issue",
        symbol: IOS_SYMBOLS.add,
        label: t("work.newIssue"),
        onPress: () => openNewIssueModal("todo"),
      },
      {
        key: "cyc-edit",
        symbol: IOS_SYMBOLS.edit,
        label: t("cycles.edit"),
        onPress: () => openCycleModal(route.cycleId),
      },
    ];

    return (
      <NavPage
        title={curCyc()?.name ?? t("nav.cycles")}
        headerLargeTitle={false}
        headerShadowVisible={false}
        popOnSwipe
        headerStyle={{ tintColor: headerTint() }}
        statusBar={{ foreground: statusBarForeground() }}
        ios={{ headerRightItems: rightItems() }}
      >
        <IOSCollectionDetailView kind="cycle" id={route.cycleId} />
      </NavPage>
    );
  }

  if (route.kind === "settings") {
    return (
      <NavPage
        title={t("nav.settings")}
        headerLargeTitle={false}
        headerShadowVisible={false}
        popOnSwipe
        headerStyle={{ tintColor: headerTint() }}
        statusBar={{ foreground: statusBarForeground() }}
      >
        <IOSSettingsView
          onOpenSubpage={(section) =>
            nav.push({ kind: "settingsSub", section })
          }
        />
      </NavPage>
    );
  }

  return (
    <NavPage
      title={
        route.section === "appearance"
          ? t("ios.settingsAppearanceMode")
          : route.section === "language"
            ? t("ios.settingsLanguage")
            : t("gitlab.section")
      }
      headerLargeTitle={false}
      headerShadowVisible={false}
      popOnSwipe
      headerStyle={{ tintColor: headerTint() }}
      statusBar={{ foreground: statusBarForeground() }}
    >
      <IOSSettingsSubpage section={route.section} />
    </NavPage>
  );
}

/** Touch-friendly native iPad Sidebar inside `SplitView` (no macOS traffic lights or drag chrome). */
function IPadSidebarView() {
  const curTab = () => activeTab();
  const pendingCount = () => monthPreview().blockingLogCount;
  const curCycle = () => activeCycle();

  const selectDestination = (tab: IOSTabKey) => {
    selectionHaptic();
    activeTab.set(tab);
    padDetailNav.setRoutes([{ kind: tab }]);
    dismissPortraitSidebarIfNeeded();
  };

  const openProjectInDetail = (projectId: string) => {
    selectionHaptic();
    activeTab.set("projects");
    padDetailNav.setRoutes([{ kind: "projects" }, { kind: "project", projectId }]);
    dismissPortraitSidebarIfNeeded();
  };

  return (
    <Scroll class="flex-1 bg-ios-grouped-bg" contentClass="pt-2 pb-8 gap-5">
      {/* Top-level destinations */}
      <IOSGroupedSection>
        <IOSGroupedRow
          label={t("nav.work")}
          leading={<Icon name="list-todo" size="md" tone={curTab() === "work" ? "action" : "muted"} />}
          checked={curTab() === "work"}
          separator
          onPress={() => selectDestination("work")}
        />
        <IOSGroupedRow
          label={t("nav.ideas")}
          leading={<Icon name="lightbulb" size="md" tone={curTab() === "ideas" ? "action" : "muted"} />}
          trailing={
            activeIdeasCount() > 0 ? (
              <Badge label={String(activeIdeasCount())} tone="neutral" />
            ) : undefined
          }
          checked={curTab() === "ideas" && activeIdeasCount() === 0}
          separator
          onPress={() => selectDestination("ideas")}
        />
        <IOSGroupedRow
          label={t("nav.projects")}
          leading={<Icon name="layers" size="md" tone={curTab() === "projects" ? "action" : "muted"} />}
          checked={curTab() === "projects"}
          separator
          onPress={() => selectDestination("projects")}
        />
        <IOSGroupedRow
          label={t("nav.cycles")}
          leading={<Icon name="repeat-2" size="md" tone={curTab() === "cycles" ? "action" : "muted"} />}
          checked={curTab() === "cycles"}
          separator
          onPress={() => selectDestination("cycles")}
        />
        <IOSGroupedRow
          label={t("nav.month")}
          leading={<Icon name="calendar-clock" size="md" tone={curTab() === "month" ? "action" : "muted"} />}
          trailing={
            pendingCount() > 0 ? (
              <Badge label={String(pendingCount())} tone="warning" />
            ) : undefined
          }
          checked={curTab() === "month" && pendingCount() === 0}
          onPress={() => selectDestination("month")}
        />
      </IOSGroupedSection>

      {/* Projects quick-access */}
      <If when={projects().length > 0}>
        <IOSGroupedSection header={t("nav.myProjects")}>
          <Each of={projects()} key={(p) => p.id}>
            {(proj, idx) => (
              <IOSGroupedRow
                label={proj().name}
                leading={
                  <ProjectDot
                    colorHex={proj().colorHex}
                    colorIndex={proj().colorIndex}
                    size="sm"
                  />
                }
                chevron
                separator={idx() < projects().length - 1}
                onPress={() => openProjectInDetail(proj().id)}
              />
            )}
          </Each>
        </IOSGroupedSection>
      </If>

      {/* Active Cycle summary */}
      <If when={curCycle()}>
        {(c) => {
          const cycIssues = () =>
            issues().filter((i) => i.cycleId === c().id);
          const done = () =>
            cycIssues().filter((i) => i.status === "done").length;
          return (
            <IOSGroupedSection header={t("nav.currentCycle")}>
              <IOSGroupedRow
                label={c().name}
                subtitle={`${c().startDate} – ${c().endDate}`}
                value={`${done()}/${cycIssues().length}`}
                chevron
                onPress={() => {
                  activeTab.set("cycles");
                  padDetailNav.setRoutes([
                    { kind: "cycles" },
                    { kind: "cycle", cycleId: c().id },
                  ]);
                  dismissPortraitSidebarIfNeeded();
                }}
              />
            </IOSGroupedSection>
          );
        }}
      </If>

      {/* Quick Tools */}
      <IOSGroupedSection>
        <IOSGroupedRow
          label={t("ios.search")}
          leading={<Icon name="search" size="md" tone="muted" />}
          separator
          onPress={openCommandPalette}
        />
        <IOSGroupedRow
          label={t("nav.settings")}
          leading={<Icon name="settings" size="md" tone="muted" />}
          chevron
          onPress={() => {
            padDetailNav.push({ kind: "settings" });
            dismissPortraitSidebarIfNeeded();
          }}
        />
      </IOSGroupedSection>
    </Scroll>
  );
}

/**
 * Top-level Native iOS / iPadOS Application Shell:
 * - iPhone / Compact width: Native `TabBar` (SF Symbols, Liquid Glass on iOS 26+) + 4 independently mounted `NavStack`s
 *   preserving every tab's stack, scroll offset, and filter state.
 * - iPad Regular width: Native `SplitView` (`UISplitViewController`) with touch-sized sidebar & detail `NavStack`.
 * - Hosts all native `pageSheet` / `formSheet` composers, search, export preview, and template inspector.
 */
export function IOSAppShell() {
  padColumnVisibility.set(isWideLandscapeIPad() ? "all" : "detailOnly");

  // Register native navigation bridge so store commands & deep links drive NavStacks seamlessly.
  registerIOSNavBridge({
    pushIssue: (issueId) => {
      currentActiveStack().push({ kind: "issue", issueId });
    },
    pushProject: (projectId) => {
      currentActiveStack().push({ kind: "project", projectId });
    },
    pushCycle: (cycleId) => {
      currentActiveStack().push({ kind: "cycle", cycleId });
    },
    selectTab: (tab) => {
      activateIOSTab(tab);
      if (isTabletLayout()) {
        padDetailNav.setRoutes([{ kind: tab }]);
      }
    },
    openSettings: () => {
      const nav = currentActiveStack();
      if (nav.routes().at(-1)?.kind !== "settings") {
        nav.push({ kind: "settings" });
      }
    },
    openSearch: () => {
      openCommandPalette();
    },
    onIssueDeleted: (issueId) => {
      for (const st of [workNav, ideasNav, projectsNav, cyclesNav, monthNav, padDetailNav]) {
        const filtered = st
          .routes()
          .filter((r) => !(r.kind === "issue" && r.issueId === issueId));
        if (filtered.length !== st.routes().length && filtered.length > 0) {
          st.setRoutes(filtered);
        }
      }
    },
    onProjectDeleted: (projectId) => {
      for (const st of [workNav, ideasNav, projectsNav, cyclesNav, monthNav, padDetailNav]) {
        const filtered = st
          .routes()
          .filter((r) => !(r.kind === "project" && r.projectId === projectId));
        if (filtered.length !== st.routes().length && filtered.length > 0) {
          st.setRoutes(filtered);
        }
      }
    },
  });

  cleanup(() => {
    registerIOSNavBridge(null);
  });

  const handleTabSelect = (key: string) => {
    const picked = key as IOSTabKey;
    if (picked === activeTab()) {
      // Classic iOS TabBar behavior: tapping the active tab pops its stack to root
      const nav = stackForTab(picked);
      if (nav.routes().length > 1) {
        nav.popToRoot();
      }
      return;
    }
    selectionHaptic();
    activateIOSTab(picked);
  };

  return (
    <View class="flex-1 bg-ios-grouped-bg">
      <If
        when={!isTabletLayout()}
        else={
          /* iPad Regular-Width Native UISplitViewController */
          <SplitView
            class="flex-1"
            columnVisibility={padColumnVisibility()}
            onColumnVisibilityChange={({ columnVisibility }) => {
              padColumnVisibility.set(columnVisibility);
            }}
            sidebarWidth={{ min: 260, ideal: 300, max: 360 }}
            sidebar={
              <NavStack state={padSidebarNav} class="flex-1">
                {() => (
                  <NavPage
                    title="Dayfold"
                    headerLargeTitle
                    headerShadowVisible={false}
                    statusBar={{
                      foreground: colorScheme() === "dark" ? "light" : "dark",
                    }}
                  >
                    <IPadSidebarView />
                  </NavPage>
                )}
              </NavStack>
            }
            detail={
              <NavStack state={padDetailNav} class="flex-1">
                {(route) => renderIOSRoute(route, padDetailNav)}
              </NavStack>
            }
          />
        }
      >
        {/* iPhone / Compact Width: 4 Independently Preserved NavStacks (mounted lazily on first visit) + Native Liquid Glass TabBar */}
        <View class="flex-1 min-h-0">
          <View class="flex-1 min-h-0 relative">
            <View
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                zIndex: activeTab() === "work" ? 2 : 1,
                visibility: activeTab() === "work" ? "visible" : "hidden",
                pointerEvents: activeTab() === "work" ? "auto" : "none",
              }}
            >
              <NavStack state={workNav} testID="ios-nav-work" class="flex-1">
                {(route) => renderIOSRoute(route, workNav)}
              </NavStack>
            </View>

            <If when={mountedTabs().ideas}>
              <View
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  zIndex: activeTab() === "ideas" ? 2 : 1,
                  visibility: activeTab() === "ideas" ? "visible" : "hidden",
                  pointerEvents: activeTab() === "ideas" ? "auto" : "none",
                }}
              >
                <NavStack state={ideasNav} testID="ios-nav-ideas" class="flex-1">
                  {(route) => renderIOSRoute(route, ideasNav)}
                </NavStack>
              </View>
            </If>

            <If when={mountedTabs().projects}>
              <View
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  zIndex: activeTab() === "projects" ? 2 : 1,
                  visibility: activeTab() === "projects" ? "visible" : "hidden",
                  pointerEvents: activeTab() === "projects" ? "auto" : "none",
                }}
              >
                <NavStack state={projectsNav} testID="ios-nav-projects" class="flex-1">
                  {(route) => renderIOSRoute(route, projectsNav)}
                </NavStack>
              </View>
            </If>

            <If when={mountedTabs().cycles}>
              <View
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  zIndex: activeTab() === "cycles" ? 2 : 1,
                  visibility: activeTab() === "cycles" ? "visible" : "hidden",
                  pointerEvents: activeTab() === "cycles" ? "auto" : "none",
                }}
              >
                <NavStack state={cyclesNav} testID="ios-nav-cycles" class="flex-1">
                  {(route) => renderIOSRoute(route, cyclesNav)}
                </NavStack>
              </View>
            </If>

            <If when={mountedTabs().month}>
              <View
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  zIndex: activeTab() === "month" ? 2 : 1,
                  visibility: activeTab() === "month" ? "visible" : "hidden",
                  pointerEvents: activeTab() === "month" ? "auto" : "none",
                }}
              >
                <NavStack state={monthNav} testID="ios-nav-month" class="flex-1">
                  {(route) => renderIOSRoute(route, monthNav)}
                </NavStack>
              </View>
            </If>
          </View>

          <MobileBottomTabs
            activeKey={activeTab()}
            onSelect={handleTabSelect}
            items={[
              {
                key: "work",
                label: t("nav.workMobile"),
                icon: "list-todo",
                symbol: IOS_SYMBOLS.tabWork,
              },
              {
                key: "ideas",
                label: t("nav.ideas"),
                icon: "lightbulb",
                symbol: IOS_SYMBOLS.tabIdeas,
                selectedSymbol: IOS_SYMBOLS.tabIdeasSelected,
              },
              {
                key: "projects",
                label: t("nav.projects"),
                icon: "layers",
                symbol: IOS_SYMBOLS.tabProjects,
                selectedSymbol: IOS_SYMBOLS.tabProjectsSelected,
              },
              {
                key: "cycles",
                label: t("nav.cycles"),
                icon: "repeat-2",
                symbol: IOS_SYMBOLS.tabCycles,
              },
              {
                key: "month",
                label: t("nav.month"),
                icon: "calendar-clock",
                symbol: IOS_SYMBOLS.tabMonth,
                badgeCount: monthPreview().blockingLogCount,
              },
            ]}
          />
        </View>
      </If>

      {/* Native iOS Modal Sheets (pageSheet on iPhone, formSheet on iPad) */}
      <IOSLogComposerSheet />
      <IOSIssueComposerSheet />
      <GitLabLinkModal />
      <GitLabImagePreviewModal />
      <IOSIdeaComposerSheet />
      <IOSIdeaImagePreviewSheet />
      <IOSProjectSheet />
      <IOSCycleSheet />
      <IOSDailyDetailSheet />
      <IOSSearchSheet />
      <IOSPreviewExportSheet />
      <IOSTemplateInspectorSheet />
      <ToastViewport />
    </View>
  );
}
