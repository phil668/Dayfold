import { platform, Text, View } from "nsh";
import { isAvailable as hasDesktopChrome, titleBar } from "nsh/desktop";
import { openGitLabLinkModal } from "../gitlab";
import {
  activeTemplate,
  closeIssueDetail,
  currentIssueId,
  currentNavSection,
  currentObjectId,
  currentPage,
  cycleById,
  deleteIssueCommand,
  gitlabLinkSummaryForIssue,
  isRailOpen,
  isSidebarOpen,
  issueById,
  navigateTo,
  openAppearanceModal,
  openCommandPalette,
  openCycleModal,
  openEditIssueModal,
  openNewIdeaModal,
  openNewIssueModal,
  openPreviewModal,
  openProjectModal,
  openTemplateModal,
  projectById,
  t,
  toggleRail,
  toggleSidebar,
} from "../store";
import {
  Button,
  confirmAction,
  DropdownItem,
  DropdownMenu,
  DropdownSeparator,
  IconButton,
  isMobileUI,
} from "../ui";
import type { MessageKey } from "../i18n";

const PAGE_TITLE_KEYS: Record<
  "work" | "ideas" | "projects" | "cycles" | "month",
  MessageKey
> = {
  work: "nav.work",
  ideas: "nav.ideas",
  projects: "nav.projects",
  cycles: "nav.cycles",
  month: "nav.month",
};

/** Adaptive main pane header (doubles as draggable window header on desktop). */
export function TopBar() {
  const issue = () => issueById(currentIssueId());
  const page = () => currentPage();

  const leadingInset = () => {
    if (isMobileUI() || isSidebarOpen()) return 16;
    if (hasDesktopChrome && platform.os === "macos") {
      const left = titleBar().left;
      return left > 0 ? Math.max(left + 10, 80) : 80;
    }
    return 16;
  };

  const headingText = () => {
    const curIssue = issue();
    if (curIssue) return curIssue.identifier;
    if (page() === "project") {
      return projectById(currentObjectId())?.name ?? t("nav.projects");
    }
    if (page() === "cycle") {
      return cycleById(currentObjectId())?.name ?? t("nav.cycles");
    }
    return t(PAGE_TITLE_KEYS[currentNavSection()]);
  };

  const handleBack = () => {
    if (issue()) {
      closeIssueDetail();
    } else {
      navigateTo(currentNavSection());
    }
  };

  const hasBack = () =>
    Boolean(issue()) || page() === "project" || page() === "cycle";

  const handleDeleteCurrentIssue = async () => {
    const cur = issue();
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

  return (
    <View
      desktop={!isMobileUI() ? { windowDrag: true } : undefined}
      class={`min-h-14 flex-row items-center gap-2 border-b border-border-line bg-background pr-4 ${
        isMobileUI() ? "pt-[env(safe-area-inset-top)]" : ""
      }`}
      style={{ paddingLeft: leadingInset() }}
    >
      {/* Expand sidebar button when collapsed on desktop */}
      <If when={!isMobileUI() && !isSidebarOpen()}>
        <IconButton
          icon="panel-left"
          size="sm"
          accessibilityLabel={t("nav.expandSidebar")}
          tooltip={t("nav.expandSidebar")}
          inTitleBar
          onPress={toggleSidebar}
        />
      </If>

      {/* Back navigation button */}
      <If when={hasBack()}>
        <IconButton
          icon="chevron-left"
          size="sm"
          tone={isMobileUI() ? "action" : "muted"}
          accessibilityLabel={t("nav.back")}
          inTitleBar
          onPress={handleBack}
        />
      </If>

      {/* Title */}
      <Text
        role="header"
        class={`flex-1 truncate ${
          issue()
            ? "font-mono text-sm font-medium text-text-secondary"
            : isMobileUI() && !hasBack()
              ? "text-xl font-semibold text-foreground"
              : "text-base font-semibold text-foreground"
        }`}
      >
        {headingText()}
      </Text>

      {/* Context actions */}
      <View class="flex-row items-center gap-2">
        <If when={isMobileUI() && !issue()}>
          <IconButton
            icon="search"
            size="sm"
            accessibilityLabel={t("nav.searchAria")}
            onPress={openCommandPalette}
          />
          <IconButton
            icon="settings"
            size="sm"
            accessibilityLabel={t("nav.settings")}
            testID="topbar-open-prefs"
            onPress={openAppearanceModal}
          />
        </If>

        <If when={issue()}>
          {(cur) => (
            <View class="flex-row items-center gap-1">
              <IconButton
                icon="pencil"
                size="sm"
                accessibilityLabel={t("issue.edit")}
                tooltip={t("issue.edit")}
                inTitleBar
                onPress={() => openEditIssueModal(cur().id)}
              />
              <DropdownMenu
                trigger={
                  <IconButton
                    icon="ellipsis"
                    size="sm"
                    accessibilityLabel={t("issue.moreActions")}
                    testID="detail-more-menu"
                    inTitleBar
                  />
                }
              >
                <DropdownItem
                  label={t("issue.editMenu")}
                  icon="pencil"
                  onSelect={() => openEditIssueModal(cur().id)}
                />
                <DropdownItem
                  label={
                    gitlabLinkSummaryForIssue(cur().id)
                      ? t("gitlab.replaceLinkAction")
                      : t("gitlab.linkExistingAction")
                  }
                  icon="git-branch"
                  onSelect={() => openGitLabLinkModal(cur().id)}
                />
                <DropdownSeparator />
                <DropdownItem
                  label={t("issue.deleteMenu")}
                  icon="trash"
                  destructive
                  onSelect={handleDeleteCurrentIssue}
                />
              </DropdownMenu>
            </View>
          )}
        </If>

        <If when={!issue() && page() === "project" && currentObjectId()}>
          <IconButton
            icon="pencil"
            size="sm"
            accessibilityLabel={t("projects.edit")}
            tooltip={t("projects.edit")}
            inTitleBar
            onPress={() => openProjectModal(currentObjectId())}
          />
        </If>

        <If when={!issue() && page() === "cycle" && currentObjectId()}>
          <IconButton
            icon="pencil"
            size="sm"
            accessibilityLabel={t("cycles.edit")}
            tooltip={t("cycles.edit")}
            inTitleBar
            onPress={() => openCycleModal(currentObjectId())}
          />
        </If>

        <If when={!issue() && page() === "month"}>
          <Button
            variant="ghost"
            size="sm"
            icon="upload"
            label={
              activeTemplate()
                ? isMobileUI()
                  ? activeTemplate()!.staffId
                  : t("nav.templateStaff", { staff: activeTemplate()!.staffId })
                : t("month.importTemplateBtn")
            }
            accessibilityLabel={t("nav.manageStorageAria")}
            inTitleBar
            onPress={openTemplateModal}
          />
          <IconButton
            icon="download"
            size="sm"
            accessibilityLabel={t("month.previewExportBtn")}
            tooltip={t("month.previewExportBtn")}
            testID="topbar-preview-export"
            inTitleBar
            onPress={openPreviewModal}
          />
        </If>

        <If when={!issue() && page() === "ideas"}>
          <If
            when={isMobileUI()}
            else={
              <Button
                variant="outline"
                size="sm"
                icon="plus"
                label={t("ideas.new")}
                accessibilityLabel={t("ideas.new")}
                testID="topbar-new-idea"
                inTitleBar
                onPress={openNewIdeaModal}
              />
            }
          >
            <IconButton
              icon="plus"
              tone="action"
              accessibilityLabel={t("ideas.new")}
              testID="topbar-new-idea"
              onPress={openNewIdeaModal}
            />
          </If>
        </If>

        <If when={!issue() && page() === "projects"}>
          <Button
            variant="outline"
            size="sm"
            icon="plus"
            label={isMobileUI() ? undefined : t("projects.new")}
            accessibilityLabel={t("projects.new")}
            inTitleBar
            onPress={() => openProjectModal(null)}
          />
        </If>

        <If when={!issue() && page() === "cycles"}>
          <Button
            variant="outline"
            size="sm"
            icon="plus"
            label={isMobileUI() ? undefined : t("cycles.new")}
            accessibilityLabel={t("cycles.new")}
            inTitleBar
            onPress={() => openCycleModal(null)}
          />
        </If>

        <If
          when={
            !issue() &&
            (page() === "work" || page() === "project" || page() === "cycle")
          }
        >
          <If
            when={isMobileUI()}
            else={
              <Button
                variant="outline"
                size="sm"
                icon="plus"
                label={t("work.newIssue")}
                accessibilityLabel={t("work.newIssue")}
                testID="topbar-new-issue"
                inTitleBar
                onPress={() => openNewIssueModal("todo")}
              />
            }
          >
            <IconButton
              icon="plus"
              tone="action"
              accessibilityLabel={t("work.newIssue")}
              testID="topbar-new-issue"
              onPress={() => openNewIssueModal("todo")}
            />
          </If>
        </If>

        {/* Expand Daily Hours rail button when collapsed on desktop */}
        <If when={!isMobileUI() && page() !== "month" && !isRailOpen()}>
          <IconButton
            icon="panel-right"
            size="sm"
            accessibilityLabel={t("nav.expandRail")}
            tooltip={t("nav.expandRail")}
            inTitleBar
            onPress={toggleRail}
          />
        </If>
      </View>
    </View>
  );
}
