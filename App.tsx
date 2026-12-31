import {
  cleanup,
  createMotion,
  effect,
  keymap,
  mount,
  Notifications,
  reduceMotion,
  UrlScheme,
  View,
  wakeCount,
} from "nsh";
import {
  Application,
  GlobalShortcut,
  isAvailable as hasDesktopMenu,
  Menu as DesktopMenu,
  Tray,
  Window,
} from "nsh/desktop";
import trayIcon from "./assets/tray-icon.svg";
import { AppearanceModal } from "./src/components/AppearanceModal";
import { DailyRail, MobileDailySheet } from "./src/components/DailyRail";
import {
  GitLabImagePreviewModal,
  GitLabLinkModal,
} from "./src/components/GitLabIssueContent";
import { cleanupIncompleteGitLabMedia } from "./src/gitlab";
import {
  IdeaComposerModal,
  IdeaImagePreviewModal,
} from "./src/components/IdeaComposerModal";
import { IOSAppShell } from "./src/components/ios/IOSAppShell";
import { IssueComposerModal } from "./src/components/IssueComposerModal";
import { LogComposerModal } from "./src/components/LogComposerModal";
import { PreviewExportModal } from "./src/components/PreviewExportModal";
import {
  CycleModal,
  ProjectModal,
  ShortcutsModal,
} from "./src/components/ProjectCycleModals";
import { Sidebar } from "./src/components/Sidebar";
import { TemplateInspectorModal } from "./src/components/TemplateInspectorModal";
import { TopBar } from "./src/components/TopBar";
import { CollectionsView } from "./src/pages/CollectionsView";
import { IdeasView } from "./src/pages/IdeasView";
import { IssueDetailView } from "./src/pages/IssueDetailView";
import { MonthTimesheetView } from "./src/pages/MonthTimesheetView";
import { WorkView } from "./src/pages/WorkView";
import {
  activeIdeasCount,
  activeLocale,
  currentAppearance,
  currentCloudSyncConfig,
  currentCloudSyncState,
  currentGlobalShortcut,
  currentIssueId,
  currentLanguage,
  currentNavSection,
  currentPage,
  currentPageMotion,
  currentRailWidth,
  currentSidebarWidth,
  formatHours,
  formatHoursNumber,
  ideas,
  isBoardMode,
  isCloudSyncConfigured,
  isCommandPaletteOpen,
  isDailyReminderEnabled,
  isIsolatedTestEnv,
  isRailOpen,
  isSidebarOpen,
  issues,
  logsOnDate,
  MAIN_MIN_WIDTH,
  monthPreview,
  navigateTo,
  openAppearanceModal,
  openCommandPalette,
  openCycleModal,
  openEditIdeaModal,
  openIssueDetail,
  openNewIdeaModal,
  openNewIssueModal,
  openNewLogModal,
  openPreviewModal,
  openProjectModal,
  openShortcutsModal,
  openTemplateModal,
  pickAndImportTemplate,
  projectById,
  projects,
  RAIL_MAX_WIDTH,
  RAIL_MIN_WIDTH,
  runDailyHoursReminderCheck,
  setAppearanceCommand,
  setCommandPaletteOpen,
  setLanguageCommand,
  setRailWidth,
  setSidebarWidth,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  syncCloudNowCommand,
  t,
  todayDate,
  toggleBoardMode,
  toggleRail,
  toggleSidebar,
} from "./src/store";
import {
  CommandPalette,
  isIOS,
  isMobileUI,
  MobileBottomTabs,
  motionDuration,
  ResizablePanel,
  ResizablePanelGroup,
  ToastViewport,
  type CommandItem,
} from "./src/ui";

function MainWorkspaceContent() {
  const motion = createMotion();

  effect(() => {
    const { kind } = currentPageMotion();
    if (reduceMotion()) return;
    if (kind === "enter") {
      void motion.play(
        { keyframes: { opacity: [0, 1], translateX: [8, 0] } },
        { duration: motionDuration.base },
      );
    } else if (kind === "back") {
      void motion.play(
        { keyframes: { opacity: [0, 1], translateX: [-8, 0] } },
        { duration: motionDuration.base },
      );
    } else {
      void motion.play("fadeIn", { duration: motionDuration.fast });
    }
  });

  return (
    <View class="flex-1 min-h-0 min-w-0" style={motion.style}>
      <If
        when={currentIssueId() !== null}
        else={
          <If
            when={currentPage() === "month"}
            else={
              <If
                when={currentPage() === "ideas"}
                else={
                  <If
                    when={
                      currentPage() === "projects" || currentPage() === "cycles"
                    }
                    else={<WorkView />}
                  >
                    <CollectionsView />
                  </If>
                }
              >
                <IdeasView />
              </If>
            }
          >
            <MonthTimesheetView />
          </If>
        }
      >
        <IssueDetailView />
      </If>
    </View>
  );
}

export function DayfoldApp() {
  // Single-key Linear shortcuts (disabled while typing inside text inputs) + Cmd+K palette.
  keymap.bind("c", () => openNewIssueModal("todo"), { when: "notEditing" });
  keymap.bind("n", () => openNewIdeaModal(), { when: "notEditing" });
  keymap.bind("l", () => openNewLogModal(null), { when: "notEditing" });
  keymap.bind("t", () => navigateTo("month"), { when: "notEditing" });
  keymap.bind("mod+k", openCommandPalette);
  if (!hasDesktopMenu) {
    keymap.bind("mod+,", openAppearanceModal);
  }

  // macOS Dock reopen, Global Desktop Quick-Log Hotkey & native Application Menu bar.
  if (hasDesktopMenu) {
    Application.on("reopen", () => {
      Window.get("main")?.focus();
    });

    // Global desktop shortcut (e.g. Shift+Cmd+L): summon Dayfold from any app & open Log Progress.
    effect(() => {
      const shortcut = currentGlobalShortcut();
      if (shortcut === "off") return;
      void GlobalShortcut.register(shortcut, () => {
        const win = Window.get("main");
        win?.show();
        win?.focus();
        openNewLogModal(null);
      }).catch(() => {});
      return () => {
        GlobalShortcut.unregister(shortcut);
      };
    });

    // macOS / Desktop Menu Bar Tray: clean Dayfold icon + quick menu.
    // Never call `Tray.set(null)` inside an `effect` cleanup — destroying and recreating
    // `NSStatusItem` on every reactive update causes the menu bar icon to flash and shift layout.
    const updateTray = () => {
      const todayMinutes = logsOnDate(todayDate()).reduce(
        (sum, item) => sum + item.durationMinutes,
        0,
      );
      const syncing = currentCloudSyncState() === "syncing";
      const quickShortcut = currentGlobalShortcut();

      const bringToFront = () => {
        const win = Window.get("main");
        win?.show();
        win?.focus();
      };

      Tray.set({
        icon: trayIcon,
        tooltip: t("tray.tooltip", { logged: formatHours(todayMinutes) }),
        onMenuOpen: updateTray,
        menu: [
          {
            label: t("tray.todayStatus", { logged: formatHours(todayMinutes) }),
            disabled: true,
          },
          { type: "separator" },
          {
            label: t("menu.newLog"),
            shortcut: quickShortcut !== "off" ? quickShortcut : undefined,
            onSelect: () => {
              bringToFront();
              openNewLogModal(null);
            },
          },
          {
            label: t("menu.newIssue"),
            onSelect: () => {
              bringToFront();
              openNewIssueModal("todo");
            },
          },
          {
            label: t("ideas.trayQuickIdea"),
            onSelect: () => {
              bringToFront();
              openNewIdeaModal();
            },
          },
          {
            label: t("tray.openDayfold"),
            onSelect: bringToFront,
          },
          {
            label: t("tray.openTimesheet"),
            onSelect: () => {
              bringToFront();
              navigateTo("month");
            },
          },
          { type: "separator" },
          {
            label: syncing ? t("tray.syncing") : t("tray.syncNow"),
            disabled: syncing,
            onSelect: () => {
              void syncCloudNowCommand();
            },
          },
          { type: "separator" },
          {
            label: t("menu.quit"),
            onSelect: () => Application.quit(),
          },
        ],
      });
    };

    let lastTrayKey = "";
    effect(() => {
      const key = `${activeLocale()}|${currentGlobalShortcut()}`;
      if (key === lastTrayKey) return;
      lastTrayKey = key;
      updateTray();
    });

    cleanup(() => {
      Tray.set(null);
    });

    effect(() => {
      // Read reactive locale, appearance, language, and workspace layout signals upfront.
      activeLocale();
      const appearance = currentAppearance();
      const language = currentLanguage();
      const side = isSidebarOpen();
      const rail = isRailOpen();
      const board = isBoardMode();
      const nav = currentNavSection();

      DesktopMenu.setApplicationMenu([
        {
          label: "Dayfold",
          submenu: [
            { role: "about", label: t("menu.about") },
            { type: "separator" },
            {
              label: t("prefs.menuOpenDialog"),
              shortcut: "mod+,",
              onSelect: openAppearanceModal,
            },
            {
              label: t("menu.templateStorage"),
              shortcut: "mod+shift+,",
              onSelect: openTemplateModal,
            },
            { type: "separator" },
            { role: "hide", label: t("menu.hide") },
            { role: "hideOthers", label: t("menu.hideOthers") },
            { role: "showAll", label: t("menu.showAll") },
            { type: "separator" },
            { role: "quit", label: t("menu.quit") },
          ],
        },
        {
          label: t("menu.file"),
          submenu: [
            {
              label: t("menu.newIssue"),
              shortcut: "mod+n",
              onSelect: () => openNewIssueModal("todo"),
            },
            {
              label: t("ideas.menuNewIdea"),
              shortcut: "mod+shift+n",
              onSelect: () => openNewIdeaModal(),
            },
            {
              label: t("menu.newLog"),
              shortcut: "mod+shift+l",
              onSelect: () => openNewLogModal(null),
            },
            {
              label: t("menu.newProject"),
              onSelect: () => openProjectModal(null),
            },
            {
              label: t("menu.newCycle"),
              onSelect: () => openCycleModal(null),
            },
            { type: "separator" },
            {
              label: t("menu.importTemplate"),
              shortcut: "mod+o",
              onSelect: () => {
                void pickAndImportTemplate();
              },
            },
            {
              label: t("menu.previewExport"),
              shortcut: "mod+e",
              onSelect: () => {
                navigateTo("month");
                openPreviewModal();
              },
            },
          ],
        },
        {
          label: t("menu.edit"),
          submenu: [
            { role: "undo", label: t("menu.undo") },
            { role: "redo", label: t("menu.redo") },
            { type: "separator" },
            { role: "cut", label: t("menu.cut") },
            { role: "copy", label: t("menu.copy") },
            { role: "paste", label: t("menu.paste") },
            { role: "selectAll", label: t("menu.selectAll") },
          ],
        },
        {
          label: t("menu.view"),
          submenu: [
            {
              label: t("nav.work"),
              shortcut: "mod+1",
              checked: nav === "work",
              onSelect: () => navigateTo("work"),
            },
            {
              label: t("nav.ideas"),
              shortcut: "mod+2",
              checked: nav === "ideas",
              onSelect: () => navigateTo("ideas"),
            },
            {
              label: t("nav.projects"),
              shortcut: "mod+3",
              checked: nav === "projects",
              onSelect: () => navigateTo("projects"),
            },
            {
              label: t("nav.cycles"),
              shortcut: "mod+4",
              checked: nav === "cycles",
              onSelect: () => navigateTo("cycles"),
            },
            {
              label: t("nav.month"),
              shortcut: "mod+5",
              checked: nav === "month",
              onSelect: () => navigateTo("month"),
            },
            { type: "separator" },
            {
              label: t("menu.search"),
              onSelect: openCommandPalette,
            },
            { type: "separator" },
            {
              label: side ? t("menu.hideSidebar") : t("menu.showSidebar"),
              shortcut: "mod+b",
              onSelect: toggleSidebar,
            },
            {
              label: rail ? t("menu.hideRail") : t("menu.showRail"),
              disabled: nav === "month",
              onSelect: toggleRail,
            },
            {
              label: board ? t("menu.toList") : t("menu.toBoard"),
              disabled: nav !== "work",
              onSelect: toggleBoardMode,
            },
            { type: "separator" },
            {
              label: t("prefs.menuAppearance"),
              submenu: [
                {
                  label: t("prefs.appearanceSystem"),
                  checked: appearance === "system",
                  onSelect: () => setAppearanceCommand("system"),
                },
                {
                  label: t("prefs.appearanceLight"),
                  checked: appearance === "light",
                  onSelect: () => setAppearanceCommand("light"),
                },
                {
                  label: t("prefs.appearanceDark"),
                  checked: appearance === "dark",
                  onSelect: () => setAppearanceCommand("dark"),
                },
              ],
            },
            {
              label: t("prefs.menuLanguage"),
              submenu: [
                {
                  label: t("prefs.languageSystem"),
                  checked: language === "system",
                  onSelect: () => setLanguageCommand("system"),
                },
                {
                  label: t("prefs.languageZhCN"),
                  checked: language === "zh-CN",
                  onSelect: () => setLanguageCommand("zh-CN"),
                },
                {
                  label: t("prefs.languageZhTW"),
                  checked: language === "zh-TW",
                  onSelect: () => setLanguageCommand("zh-TW"),
                },
                {
                  label: t("prefs.languageEn"),
                  checked: language === "en",
                  onSelect: () => setLanguageCommand("en"),
                },
              ],
            },
          ],
        },
        {
          label: t("menu.window"),
          submenu: [
            { role: "minimize", label: t("menu.minimize") },
            { role: "zoom", label: t("menu.zoom") },
            { type: "separator" },
            { role: "close", label: t("menu.closeWindow") },
          ],
        },
        {
          label: t("menu.help"),
          submenu: [
            {
              label: t("menu.shortcuts"),
              onSelect: openShortcutsModal,
            },
          ],
        },
      ]);
    });
  }

  // Daily 18:00 workday incomplete-hours reminder & notification click handler.
  effect(() => {
    let stopListening: (() => void) | null = null;
    try {
      stopListening = Notifications.on("press", (press) => {
        if (hasDesktopMenu) {
          const win = Window.get("main");
          win?.show();
          win?.focus();
        }
        if (press.id.startsWith("dayfold-daily-reminder:")) {
          const dateIso = press.id.slice("dayfold-daily-reminder:".length);
          openNewLogModal(null, dateIso || null);
        }
      });
    } catch {
      // Ignore on runtimes without notification listener support.
    }
    return () => {
      stopListening?.();
    };
  });

  // Automatically clear Dock/icon badge once today's logged hours reach 8h.
  effect(() => {
    const mins = logsOnDate(todayDate()).reduce(
      (sum, item) => sum + item.durationMinutes,
      0,
    );
    if (mins >= 480) {
      try {
        Notifications.setBadge(0);
      } catch {
        // Ignore on unsupported platforms.
      }
    }
  });

  // Schedule exact 18:00 reminder check + periodic heartbeat + wake-from-sleep check.
  effect(() => {
    const enabled = isDailyReminderEnabled();
    wakeCount();
    if (!enabled || isIsolatedTestEnv()) return;

    const triggerCheck = () => {
      void runDailyHoursReminderCheck(new Date(), {
        onAttention: () => {
          if (hasDesktopMenu) {
            const win = Window.get("main");
            if (win && !win.state()?.focused) {
              win.requestAttention();
            }
          }
        },
      });
    };

    // On iOS, do not prompt OS notification permission on first launch; wait until
    // the user explicitly enables or requests notifications in Settings.
    if (!isIOS()) {
      void Notifications.permission()
        .then((perm) => {
          if (perm === "default") return Notifications.requestPermission();
        })
        .catch(() => {});
    }

    // Check immediately (handles launching or waking after 18:00)
    triggerCheck();

    // Schedule exact wakeup at 18:00:01 local time if currently before 18:00
    const now = new Date();
    const target = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      18,
      0,
      1,
      0,
    );
    let exactTimer: ReturnType<typeof setTimeout> | null = null;
    if (target.getTime() > now.getTime()) {
      exactTimer = setTimeout(triggerCheck, target.getTime() - now.getTime());
    }
    const interval = setInterval(triggerCheck, 60_000);

    return () => {
      if (exactTimer !== null) clearTimeout(exactTimer);
      clearInterval(interval);
    };
  });

  // Handle deep links from iOS Home Screen Widget (`dayfold://log`, `dayfold://timesheet`, `dayfold://new-issue`).
  effect(() => {
    let stopUrl: (() => void) | null = null;
    const handleDeepLink = (rawUrl: string) => {
      if (!rawUrl.startsWith("dayfold://")) return;
      const target = rawUrl.slice("dayfold://".length).split("?")[0]?.replace(/^\/+|\/+$/g, "");
      if (target === "log") {
        openNewLogModal(null);
      } else if (target === "idea") {
        openNewIdeaModal();
      } else if (target === "timesheet") {
        navigateTo("month");
      } else if (target === "new-issue") {
        openNewIssueModal("todo");
      } else if (target === "settings") {
        openAppearanceModal();
      }
    };
    try {
      const initial = UrlScheme.url();
      if (initial) queueMicrotask(() => handleDeepLink(initial));
      stopUrl = UrlScheme.on("open", ({ url }) => handleDeepLink(url));
    } catch {
      // Ignore on runtimes without URL scheme support.
    }
    return () => {
      stopUrl?.();
    };
  });

  // Periodic & wake-from-sleep background cloud sync when enabled.
  effect(() => {
    const cfg = currentCloudSyncConfig();
    wakeCount();
    cleanupIncompleteGitLabMedia();
    if (
      isIsolatedTestEnv() ||
      !cfg.autoSync ||
      !isCloudSyncConfigured(cfg)
    ) {
      return;
    }

    const initTimer = setTimeout(() => {
      void syncCloudNowCommand({ silent: true });
    }, 1500);
    const interval = setInterval(() => {
      void syncCloudNowCommand({ silent: true });
    }, 300_000);

    return () => {
      clearTimeout(initTimer);
      clearInterval(interval);
    };
  });

  const commandItems = (): CommandItem[] => {
    const actionsGroup = t("cmd.groupActions");
    const prefsGroup = t("cmd.groupAppearance");
    const ideasGroup = t("ideas.cmdGroup");
    const issuesGroup = t("cmd.groupIssues");
    const projectsGroup = t("cmd.groupProjects");

    const quickActions: CommandItem[] = [
      {
        id: "cmd:new-issue",
        label: t("cmd.newIssue"),
        group: actionsGroup,
        keywords: ["new", "issue", "create", "任务", "新增"],
      },
      {
        id: "cmd:new-idea",
        label: t("ideas.cmdNewIdea"),
        group: actionsGroup,
        keywords: ["idea", "spark", "note", "灵感", "靈感", "想法", "速记"],
      },
      {
        id: "cmd:new-log",
        label: t("cmd.newLog"),
        group: actionsGroup,
        keywords: ["log", "hours", "time", "工时", "进展", "工時"],
      },
      {
        id: "cmd:go-month",
        label: t("cmd.goMonth"),
        group: actionsGroup,
        keywords: ["timesheet", "excel", "xlsm", "月报", "工时表", "工時表"],
      },
      {
        id: "cmd:template",
        label: t("cmd.template"),
        group: actionsGroup,
        keywords: ["template", "import", "xlsm", "sqlite", "模板", "範本"],
      },
      {
        id: "cmd:preview-export",
        label: t("cmd.previewExport"),
        group: actionsGroup,
        keywords: ["export", "preview", "导出", "匯出"],
      },
    ];

    const preferenceActions: CommandItem[] = [
      {
        id: "cmd:open-prefs",
        label: t("cmd.openPrefs"),
        group: prefsGroup,
        keywords: ["appearance", "language", "theme", "settings", "外观", "语言", "外觀", "語言"],
      },
      {
        id: "cmd:app:system",
        label: t("cmd.setAppearance", { mode: t("prefs.appearanceSystem") }),
        group: prefsGroup,
        keywords: ["appearance", "theme", "system", "外观", "跟随系统"],
      },
      {
        id: "cmd:app:light",
        label: t("cmd.setAppearance", { mode: t("prefs.appearanceLight") }),
        group: prefsGroup,
        keywords: ["appearance", "theme", "light", "浅色", "淺色"],
      },
      {
        id: "cmd:app:dark",
        label: t("cmd.setAppearance", { mode: t("prefs.appearanceDark") }),
        group: prefsGroup,
        keywords: ["appearance", "theme", "dark", "深色"],
      },
      {
        id: "cmd:lang:system",
        label: t("cmd.setLanguage", { lang: t("prefs.languageSystem") }),
        group: prefsGroup,
        keywords: ["language", "locale", "system", "语言", "跟随系统"],
      },
      {
        id: "cmd:lang:zh-CN",
        label: t("cmd.setLanguage", { lang: t("prefs.languageZhCN") }),
        group: prefsGroup,
        keywords: ["language", "locale", "chinese", "zh-cn", "简体中文"],
      },
      {
        id: "cmd:lang:zh-TW",
        label: t("cmd.setLanguage", { lang: t("prefs.languageZhTW") }),
        group: prefsGroup,
        keywords: ["language", "locale", "traditional", "zh-tw", "繁體中文"],
      },
      {
        id: "cmd:lang:en",
        label: t("cmd.setLanguage", { lang: t("prefs.languageEn") }),
        group: prefsGroup,
        keywords: ["language", "locale", "english", "en"],
      },
    ];

    const issueItems: CommandItem[] = issues().map((it) => {
      const pName = projectById(it.projectId)?.name ?? "";
      return {
        id: `issue:${it.id}`,
        label: `${it.identifier}  ${it.title}${pName ? ` · ${pName}` : ""}`,
        group: issuesGroup,
        keywords: [it.identifier, it.title, pName],
      };
    });

    const ideaItems: CommandItem[] = ideas().map((it) => {
      const pName = projectById(it.projectId)?.name ?? "";
      const summary =
        it.title.trim() ||
        it.content.split("\n")[0]?.trim() ||
        t("ideas.title");
      return {
        id: `idea:${it.id}`,
        label: `${summary}${pName ? ` · ${pName}` : ""}`,
        group: ideasGroup,
        keywords: [it.title, it.content, pName],
      };
    });

    const projectItems: CommandItem[] = projects().map((p) => ({
      id: `project:${p.id}`,
      label: `${p.name} (${p.code})${p.defaultResourceCode ? ` · ${p.defaultResourceCode}` : ""}`,
      group: projectsGroup,
      keywords: [p.name, p.code, p.defaultResourceCode],
    }));

    return [
      ...quickActions,
      ...preferenceActions,
      ...ideaItems,
      ...issueItems,
      ...projectItems,
    ];
  };

  const handleCommandSelect = (id: string) => {
    if (id === "cmd:new-issue") openNewIssueModal("todo");
    else if (id === "cmd:new-idea") openNewIdeaModal();
    else if (id === "cmd:new-log") openNewLogModal(null);
    else if (id === "cmd:go-month") navigateTo("month");
    else if (id === "cmd:template") openTemplateModal();
    else if (id === "cmd:preview-export") {
      navigateTo("month");
      openPreviewModal();
    } else if (id === "cmd:open-prefs") openAppearanceModal();
    else if (id === "cmd:app:system") setAppearanceCommand("system");
    else if (id === "cmd:app:light") setAppearanceCommand("light");
    else if (id === "cmd:app:dark") setAppearanceCommand("dark");
    else if (id === "cmd:lang:system") setLanguageCommand("system");
    else if (id === "cmd:lang:zh-CN") setLanguageCommand("zh-CN");
    else if (id === "cmd:lang:zh-TW") setLanguageCommand("zh-TW");
    else if (id === "cmd:lang:en") setLanguageCommand("en");
    else if (id.startsWith("idea:")) {
      navigateTo("ideas");
      openEditIdeaModal(id.slice("idea:".length));
    } else if (id.startsWith("issue:")) openIssueDetail(id.slice("issue:".length));
    else if (id.startsWith("project:")) navigateTo("project", id.slice("project:".length));
  };

  const showDesktopRail = () =>
    !isMobileUI() && isRailOpen() && currentPage() !== "month";

  if (isIOS()) {
    return <IOSAppShell />;
  }

  return (
    <View class="flex-1 bg-background">
      <If
        when={!isMobileUI()}
        else={
          <View class="flex-1 min-h-0">
            {/* Single-column Workbench (Mobile / Compact Window) */}
            <View class="flex-1 min-w-0 min-h-0 bg-background">
              <TopBar />
              <MainWorkspaceContent />
            </View>

            {/* Bottom Navigation Tabs (Mobile / Compact Window) */}
            <MobileBottomTabs
              activeKey={currentNavSection()}
              onSelect={(key) =>
                navigateTo(
                  key as "work" | "ideas" | "projects" | "cycles" | "month",
                )
              }
              items={[
                { key: "work", label: t("nav.workMobile"), icon: "list-todo" },
                {
                  key: "ideas",
                  label: t("nav.ideas"),
                  icon: "lightbulb",
                  badgeCount: activeIdeasCount(),
                },
                { key: "projects", label: t("nav.projects"), icon: "layers" },
                { key: "cycles", label: t("nav.cycles"), icon: "repeat-2" },
                {
                  key: "month",
                  label: t("nav.month"),
                  icon: "calendar-clock",
                  badgeCount: monthPreview().blockingLogCount,
                },
              ]}
            />
          </View>
        }
      >
        {/* Resizable Three-Pane Workbench (Desktop) */}
        <ResizablePanelGroup
          axis="horizontal"
          testID="workbench-resizable-group"
          handleAccessibilityLabel={t("layout.resizePanelsAria")}
          class="flex-1 min-h-0"
        >
          {/* Left Navigation Sidebar */}
          <ResizablePanel
            testID="sidebar-resizable-panel"
            size={currentSidebarWidth()}
            minSize={SIDEBAR_MIN_WIDTH}
            maxSize={SIDEBAR_MAX_WIDTH}
            visible={isSidebarOpen()}
            onResize={({ size }) => setSidebarWidth(size)}
          >
            <Sidebar />
          </ResizablePanel>

          {/* Center Main Workbench */}
          <ResizablePanel
            testID="main-resizable-panel"
            minSize={MAIN_MIN_WIDTH}
            class="bg-background"
          >
            <View class="flex-1 min-w-0 min-h-0 bg-background">
              <TopBar />
              <MainWorkspaceContent />
            </View>
          </ResizablePanel>

          {/* Right Today's Actual Hours Rail */}
          <ResizablePanel
            testID="rail-resizable-panel"
            size={currentRailWidth()}
            minSize={RAIL_MIN_WIDTH}
            maxSize={RAIL_MAX_WIDTH}
            visible={showDesktopRail()}
            onResize={({ size }) => setRailWidth(size)}
          >
            <DailyRail />
          </ResizablePanel>
        </ResizablePanelGroup>
      </If>

      {/* Modals, Composers & Notifications */}
      <AppearanceModal />
      <IssueComposerModal />
      <GitLabLinkModal />
      <GitLabImagePreviewModal />
      <IdeaComposerModal />
      <IdeaImagePreviewModal />
      <LogComposerModal />
      <PreviewExportModal />
      <TemplateInspectorModal />
      <ProjectModal />
      <CycleModal />
      <ShortcutsModal />
      <MobileDailySheet />
      <CommandPalette
        open={isCommandPaletteOpen()}
        onOpenChange={setCommandPaletteOpen}
        accessibilityLabel={t("nav.searchAria")}
        placeholder={t("cmd.placeholder")}
        emptyLabel={t("cmd.empty")}
        items={commandItems()}
        onSelect={handleCommandSelect}
      />
      <ToastViewport />
    </View>
  );
}

mount(() => (
  <Window
    id="main"
    title="Dayfold"
    defaultSize={{ width: 1320, height: 860 }}
    minSize={{ width: 360, height: 560 }}
    restoreBounds
    titleBar={{
      style: "hidden",
      height: 48,
      controlsOffset: { x: 18, y: 17 },
    }}
  >
    <DayfoldApp />
  </Window>
));
