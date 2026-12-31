import {
  Scroll,
  signal,
  Text,
  View,
  type ContextMenuEvent,
  type KeyEvent,
} from "nsh";
import {
  isAvailable as hasDesktopMenu,
  Menu as DesktopMenu,
  type MenuItem as DesktopMenuItem,
} from "nsh/desktop";
import type { IssueRecord } from "dayfold-native";
import {
  BOARD_STATUS_ORDER,
  currentLabelFilter,
  currentObjectId,
  currentPage,
  currentPriorityFilter,
  currentWorkScope,
  cycleById,
  formatHours,
  formatIssueCreatedAt,
  isBoardMode,
  isGroupCollapsed,
  labelById,
  labels,
  labelsForIssue,
  moveIssueCommand,
  nudgeIssueOrder,
  openIssueDetail,
  openNewIssueModal,
  openNewLogModal,
  priorityLabel,
  projectById,
  setLabelFilter,
  setPriorityFilter,
  setWorkScope,
  shiftIssueStatus,
  STATUS_ORDER,
  statusLabel,
  t,
  toggleBoardMode,
  toggleStatusGroup,
  totalMinutesForIssue,
  visibleIssues,
  type WorkScope,
} from "../store";
import {
  BoardColumnSurface,
  Button,
  colorMotion,
  DragCardSurface,
  DragPreviewCard,
  DropdownItem,
  DropdownMenu,
  DropdownSeparator,
  DropInsertionLine,
  EmptyColumnDropZone,
  EmptyState,
  Icon,
  IconButton,
  InteractiveRow,
  isMobileUI,
  LabelChip,
  PriorityBars,
  ProjectDot,
  SegmentedControl,
  StatusGlyph,
  type DropEdge,
} from "../ui";
import { MobileDailyBrief } from "../components/DailyRail";

interface IssueDragPayload {
  kind: "issue";
  issueId: string;
}

type DropTargetState =
  | {
      kind: "card";
      status: string;
      issueId: string;
      edge: "before" | "after";
      draggingId: string;
    }
  | {
      kind: "column";
      status: string;
      edge: "top" | "end";
      draggingId: string;
    };

function parseIssueDrag(value: unknown): IssueDragPayload | null {
  if (
    value &&
    typeof value === "object" &&
    (value as { kind?: unknown }).kind === "issue" &&
    typeof (value as { issueId?: unknown }).issueId === "string"
  ) {
    return value as IssueDragPayload;
  }
  return null;
}

function sameDropTarget(
  a: DropTargetState | null,
  b: DropTargetState | null,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "card" && b.kind === "card") {
    return (
      a.status === b.status &&
      a.issueId === b.issueId &&
      a.edge === b.edge &&
      a.draggingId === b.draggingId
    );
  }
  if (a.kind === "column" && b.kind === "column") {
    return (
      a.status === b.status &&
      a.edge === b.edge &&
      a.draggingId === b.draggingId
    );
  }
  return false;
}

/** Shared desktop context menu for moving, reordering, or opening a task card/row. */
function openIssueContextMenu(issue: IssueRecord, e: ContextMenuEvent) {
  if (!hasDesktopMenu) return;
  const siblings = visibleIssues().filter((i) => i.status === issue.status);
  const idx = siblings.findIndex((i) => i.id === issue.id);
  const canMoveUp = idx > 0;
  const canMoveDown = idx >= 0 && idx < siblings.length - 1;

  const menuItems: DesktopMenuItem[] = [
    {
      label: t("work.openDetail"),
      onSelect: () => openIssueDetail(issue.id),
    },
    {
      label: t("daily.logProgress"),
      onSelect: () => openNewLogModal(issue.id),
    },
    { type: "separator" },
    ...STATUS_ORDER.map((status) => ({
      label: t("work.moveToStatus", { status: statusLabel(status) }),
      checked: issue.status === status,
      disabled: issue.status === status,
      onSelect: () => {
        moveIssueCommand(issue.id, status, {
          anchorIssueId: null,
          placeBefore: true,
        });
      },
    })),
    { type: "separator" },
    {
      label: t("work.moveUp"),
      disabled: !canMoveUp,
      onSelect: () => {
        nudgeIssueOrder(issue.id, "up");
      },
    },
    {
      label: t("work.moveDown"),
      disabled: !canMoveDown,
      onSelect: () => {
        nudgeIssueOrder(issue.id, "down");
      },
    },
  ];
  void DesktopMenu.popup(menuItems, e.pagePosition);
}

/** Keyboard fallback for reordering and moving tasks when a card/row is focused (`Alt+Arrows`). */
function handleIssueMoveKeyDown(issue: IssueRecord, e: KeyEvent) {
  if (!e.modifiers.alt || e.modifiers.platform || e.modifiers.control) return;
  if (e.key === "ArrowUp") {
    nudgeIssueOrder(issue.id, "up");
  } else if (e.key === "ArrowDown") {
    nudgeIssueOrder(issue.id, "down");
  } else if (e.key === "ArrowLeft") {
    shiftIssueStatus(issue.id, "prev");
  } else if (e.key === "ArrowRight") {
    shiftIssueStatus(issue.id, "next");
  }
}

/** Screen-reader custom actions mirroring drag-and-drop moves and reorders. */
function buildIssueA11yActions(issue: IssueRecord) {
  return [
    ...STATUS_ORDER.filter((s) => s !== issue.status).map((s) => ({
      name: `move:${s}`,
      label: t("work.moveToStatus", { status: statusLabel(s) }),
    })),
    { name: "order:up", label: t("work.moveUp") },
    { name: "order:down", label: t("work.moveDown") },
  ];
}

function handleIssueA11yAction(issue: IssueRecord, actionName: string) {
  if (actionName.startsWith("move:")) {
    const targetStatus = actionName.slice("move:".length);
    moveIssueCommand(issue.id, targetStatus, {
      anchorIssueId: null,
      placeBefore: true,
    });
  } else if (actionName === "order:up") {
    nudgeIssueOrder(issue.id, "up");
  } else if (actionName === "order:down") {
    nudgeIssueOrder(issue.id, "down");
  }
}

/** Compact floating card preview following the pointer natively during a drag. */
function IssueDragPreview(props: { issue: IssueRecord }) {
  const proj = () => projectById(props.issue.projectId);
  return (
    <DragPreviewCard testID={`drag-preview-${props.issue.identifier}`}>
      <View class="flex-row items-start gap-2">
        <View class="pt-1">
          <PriorityBars
            priority={props.issue.priority}
            label={priorityLabel(props.issue.priority)}
          />
        </View>
        <Text class="flex-1 line-clamp-2 text-sm leading-5 font-medium text-popover-foreground">
          {props.issue.title}
        </Text>
      </View>
      <View class="flex-row items-center gap-1.5 min-w-0">
        <Text class="font-mono text-xs text-muted-foreground">
          {props.issue.identifier}
        </Text>
        <If when={proj()}>
          {(p) => (
            <View class="flex-row items-center gap-1 min-w-0">
              <ProjectDot colorHex={p().colorHex} colorIndex={p().colorIndex} size="xs" />
              <Text class="truncate text-xs text-muted-foreground">{p().name}</Text>
            </View>
          )}
        </If>
      </View>
    </DragPreviewCard>
  );
}

function IssueListRow(props: {
  issue: IssueRecord;
  dropEdge: DropEdge;
  onCardDragOver: (
    issue: IssueRecord,
    e: { value: unknown; y: number; height: number },
  ) => void;
  onCardDragLeave: (issueId: string) => void;
  onCardDrop: (
    issue: IssueRecord,
    e: { value: unknown; y: number; height: number },
  ) => void;
}) {
  const proj = () => projectById(props.issue.projectId);
  const loggedMinutes = () => totalMinutesForIssue(props.issue.id);
  const issueLabels = () => labelsForIssue(props.issue);
  const isDone = () => props.issue.status === "done";

  return (
    <View
      testID={`issue-row-item-${props.issue.identifier}`}
      dragValue={{ kind: "issue", issueId: props.issue.id }}
      dragPreview={<IssueDragPreview issue={props.issue} />}
      onDragOver={(e) => props.onCardDragOver(props.issue, e)}
      onDragLeave={() => props.onCardDragLeave(props.issue.id)}
      onDrop={(e) => props.onCardDrop(props.issue, e)}
      onContextMenu={(e) => openIssueContextMenu(props.issue, e)}
      onKeyDown={(e) => handleIssueMoveKeyDown(props.issue, e)}
      class={`relative flex-row items-center border-b border-border-subtle pr-4 ${colorMotion} data-dragging:opacity-40`}
    >
      <If when={props.dropEdge === "before"}>
        <DropInsertionLine
          position="top"
          testID={`drop-indicator-${props.issue.identifier}-before`}
        />
      </If>

      <InteractiveRow
        accessibilityLabel={`${props.issue.identifier} ${props.issue.title}`}
        accessibilityHint={t("work.dragHint")}
        accessibilityActions={buildIssueA11yActions(props.issue)}
        onAccessibilityAction={(e) =>
          handleIssueA11yAction(props.issue, e.actionName)
        }
        testID={`issue-row-${props.issue.identifier}`}
        onPress={() => openIssueDetail(props.issue.id)}
        class={`flex-1 gap-3.5 py-2.5 ${isMobileUI() ? "pl-4 pr-2 min-h-16" : "pl-6 pr-3 min-h-14"}`}
      >
        <PriorityBars
          priority={props.issue.priority}
          label={priorityLabel(props.issue.priority)}
        />
        <View class="flex-1 min-w-0 gap-1">
          <Text
            class={`truncate ${isMobileUI() ? "text-base" : "text-sm"} leading-5 font-medium ${
              isDone() ? "text-text-secondary" : "text-foreground"
            }`}
          >
            {props.issue.title}
          </Text>
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="font-mono text-xs text-muted-foreground">
              {props.issue.identifier}
            </Text>
            <If when={proj()}>
              {(p) => (
                <View class="flex-row items-center gap-1.5 min-w-0">
                  <ProjectDot colorHex={p().colorHex} colorIndex={p().colorIndex} size="xs" />
                  <Text class="truncate text-xs text-muted-foreground">{p().name}</Text>
                </View>
              )}
            </If>
            <Each of={issueLabels()} key={(l) => l.id}>
              {(lbl) => (
                <LabelChip
                  name={lbl().name}
                  colorIndex={lbl().colorIndex}
                  compact
                />
              )}
            </Each>
          </View>
        </View>
      </InteractiveRow>

      <Button
        variant="ghost"
        size="xs"
        icon={loggedMinutes() > 0 ? "clock-3" : "clock-plus"}
        label={loggedMinutes() > 0 ? formatHours(loggedMinutes()) : undefined}
        accessibilityLabel={t("work.quickLogAria", {
          id: props.issue.identifier,
          hours: formatHours(loggedMinutes()),
        })}
        testID={`quick-log-${props.issue.identifier}`}
        onPress={() => openNewLogModal(props.issue.id)}
      />

      <If when={props.dropEdge === "after"}>
        <DropInsertionLine
          position="bottom"
          testID={`drop-indicator-${props.issue.identifier}-after`}
        />
      </If>
    </View>
  );
}

function IssueBoardCard(props: {
  issue: IssueRecord;
  dropEdge: DropEdge;
  onCardDragOver: (
    issue: IssueRecord,
    e: { value: unknown; y: number; height: number },
  ) => void;
  onCardDragLeave: (issueId: string) => void;
  onCardDrop: (
    issue: IssueRecord,
    e: { value: unknown; y: number; height: number },
  ) => void;
}) {
  const proj = () => projectById(props.issue.projectId);
  const loggedMinutes = () => totalMinutesForIssue(props.issue.id);
  const issueLabels = () => labelsForIssue(props.issue);
  const createdLabel = () => formatIssueCreatedAt(props.issue.createdAt);

  return (
    <DragCardSurface
      testID={`board-card-${props.issue.identifier}`}
      indicatorTestID={
        props.dropEdge
          ? `drop-indicator-${props.issue.identifier}-${props.dropEdge}`
          : undefined
      }
      dragValue={{ kind: "issue", issueId: props.issue.id }}
      dragPreview={<IssueDragPreview issue={props.issue} />}
      dropEdge={props.dropEdge}
      onDragOver={(e) => props.onCardDragOver(props.issue, e)}
      onDragLeave={() => props.onCardDragLeave(props.issue.id)}
      onDrop={(e) => props.onCardDrop(props.issue, e)}
      onContextMenu={(e) => openIssueContextMenu(props.issue, e)}
      onKeyDown={(e) => handleIssueMoveKeyDown(props.issue, e)}
    >
      <InteractiveRow
        accessibilityLabel={`${props.issue.identifier} ${props.issue.title}`}
        accessibilityHint={t("work.dragHint")}
        accessibilityActions={buildIssueA11yActions(props.issue)}
        onAccessibilityAction={(e) =>
          handleIssueA11yAction(props.issue, e.actionName)
        }
        onPress={() => openIssueDetail(props.issue.id)}
        class="flex-col items-stretch gap-2.5 rounded-t-(--radius) p-3"
      >
        <View class="flex-row items-start gap-2">
          <View class="pt-1">
            <PriorityBars
              priority={props.issue.priority}
              label={priorityLabel(props.issue.priority)}
            />
          </View>
          <Text class="flex-1 text-sm leading-5 font-medium text-foreground">
            {props.issue.title}
          </Text>
        </View>

        <View class="flex-row items-center justify-between gap-2">
          <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
            <Text class="font-mono text-xs text-muted-foreground">
              {props.issue.identifier}
            </Text>
            <If when={proj()}>
              {(p) => (
                <View class="flex-row items-center gap-1 min-w-0">
                  <ProjectDot colorHex={p().colorHex} colorIndex={p().colorIndex} size="xs" />
                  <Text class="truncate text-xs text-muted-foreground">{p().name}</Text>
                </View>
              )}
            </If>
          </View>
        </View>

        <If when={issueLabels().length > 0}>
          <View class="flex-row flex-wrap items-center gap-1">
            <Each of={issueLabels()} key={(l) => l.id}>
              {(lbl) => (
                <LabelChip
                  name={lbl().name}
                  colorIndex={lbl().colorIndex}
                  compact
                />
              )}
            </Each>
          </View>
        </If>
      </InteractiveRow>

      <View class="flex-row items-center justify-between border-t border-border-subtle px-2 py-1">
        <Text
          testID={`board-card-created-${props.issue.identifier}`}
          class="pl-1 text-xs text-muted-foreground tabular-nums"
        >
          {createdLabel()}
        </Text>
        <Button
          variant="ghost"
          size="xs"
          icon={loggedMinutes() > 0 ? "clock-3" : "clock-plus"}
          label={loggedMinutes() > 0 ? formatHours(loggedMinutes()) : t("work.logShort")}
          accessibilityLabel={t("work.quickLogAria", {
            id: props.issue.identifier,
            hours: formatHours(loggedMinutes()),
          })}
          onPress={() => openNewLogModal(props.issue.id)}
        />
      </View>
    </DragCardSurface>
  );
}

/** Subheader banner when viewing a single Project or Cycle's issues. */
function ScopeContextBanner() {
  const page = () => currentPage();
  const proj = () => (page() === "project" ? projectById(currentObjectId()) : undefined);
  const cyc = () => (page() === "cycle" ? cycleById(currentObjectId()) : undefined);

  return (
    <>
      <If when={proj()}>
        {(p) => (
          <View class="flex-row items-center gap-2.5 px-6 pt-5 pb-1">
            <ProjectDot colorHex={p().colorHex} colorIndex={p().colorIndex} size="lg" />
            <Text class="font-mono text-xs text-muted-foreground">
              {p().defaultResourceCode || t("work.noDefaultResource")}
            </Text>
          </View>
        )}
      </If>

      <If when={cyc()}>
        {(c) => (
          <View class="flex-row items-center gap-3 px-6 pt-5 pb-1">
            <View class="size-9 items-center justify-center rounded-(--radius) bg-primary-light">
              <Icon name="calendar-range" size="lg" tone="action" />
            </View>
            <Text class="text-sm font-medium text-foreground tabular-nums">
              {`${c().startDate} – ${c().endDate}`}
            </Text>
          </View>
        )}
      </If>
    </>
  );
}

/** Main Issues Workbench (`我的工作`, single `项目`, and single `迭代` views). */
export function WorkView() {
  const items = () => visibleIssues();
  const showBoard = () => !isMobileUI() && isBoardMode();
  const dropTarget = signal<DropTargetState | null>(null);

  const setDropTarget = (next: DropTargetState | null) => {
    if (!sameDropTarget(dropTarget(), next)) {
      dropTarget.set(next);
    }
  };

  const handleCardDragOver = (
    targetIssue: IssueRecord,
    e: { value: unknown; y: number; height: number },
  ) => {
    const payload = parseIssueDrag(e.value);
    if (!payload) return;
    if (payload.issueId === targetIssue.id) {
      setDropTarget(null);
      return;
    }
    const edge: "before" | "after" = e.y < e.height / 2 ? "before" : "after";
    setDropTarget({
      kind: "card",
      status: targetIssue.status,
      issueId: targetIssue.id,
      edge,
      draggingId: payload.issueId,
    });
  };

  const handleCardDragLeave = (issueId: string) => {
    const cur = dropTarget();
    if (cur?.kind === "card" && cur.issueId === issueId) {
      dropTarget.set(null);
    }
  };

  const handleCardDrop = (
    targetIssue: IssueRecord,
    e: { value: unknown; y: number; height: number },
  ) => {
    const payload = parseIssueDrag(e.value);
    dropTarget.set(null);
    if (!payload || payload.issueId === targetIssue.id) return;
    moveIssueCommand(payload.issueId, targetIssue.status, {
      anchorIssueId: targetIssue.id,
      placeBefore: e.y < e.height / 2,
    });
  };

  const handleColumnDragOver = (
    status: string,
    e: { value: unknown; y: number; height: number },
  ) => {
    const payload = parseIssueDrag(e.value);
    if (!payload) return;
    setDropTarget({
      kind: "column",
      status,
      edge: e.y < 44 ? "top" : "end",
      draggingId: payload.issueId,
    });
  };

  const handleColumnDragLeave = (status: string) => {
    const cur = dropTarget();
    if (cur?.kind === "column" && cur.status === status) {
      dropTarget.set(null);
    }
  };

  const handleColumnDrop = (
    status: string,
    e: { value: unknown; y: number; height: number },
  ) => {
    const payload = parseIssueDrag(e.value);
    dropTarget.set(null);
    if (!payload) return;
    moveIssueCommand(payload.issueId, status, {
      anchorIssueId: null,
      placeBefore: e.y < 44,
    });
  };

  const edgeForCard = (issueId: string): DropEdge => {
    const cur = dropTarget();
    if (cur?.kind === "card" && cur.issueId === issueId && cur.draggingId !== issueId) {
      return cur.edge;
    }
    return null;
  };

  const isColumnActive = (status: string): boolean => {
    const cur = dropTarget();
    if (!cur || cur.status !== status) return false;
    if (cur.kind === "card" && cur.issueId === cur.draggingId) return false;
    return true;
  };

  const showColumnEndLine = (status: string, count: number): boolean => {
    const cur = dropTarget();
    return (
      count > 0 &&
      cur?.kind === "column" &&
      cur.status === status &&
      cur.edge === "end"
    );
  };

  const showColumnTopLine = (status: string, count: number): boolean => {
    const cur = dropTarget();
    return (
      count > 0 &&
      cur?.kind === "column" &&
      cur.status === status &&
      cur.edge === "top"
    );
  };

  return (
    <Scroll class="flex-1" contentClass="pb-8">
      <If when={isMobileUI() && currentPage() === "work"}>
        <MobileDailyBrief />
      </If>

      <ScopeContextBanner />

      {/* Scope tabs & priority/view controls */}
      <View
        class={`min-h-15 flex-row flex-wrap items-center justify-between gap-2 ${
          isMobileUI() ? "px-4 py-2.5" : "px-6 py-3.5"
        }`}
      >
        <If
          when={currentPage() === "work"}
          else={
            <View class="flex-row items-center gap-2">
              <Text class="text-sm font-semibold text-foreground">
                {t("work.tasksCount")}
              </Text>
              <Text class="text-xs text-muted-foreground tabular-nums">
                {String(items().length)}
              </Text>
            </View>
          }
        >
          <SegmentedControl
            accessibilityLabel={t("work.scopeAria")}
            value={currentWorkScope()}
            onChange={(val) => setWorkScope(val as WorkScope)}
            options={[
              { value: "current", label: t("work.scopeCurrent") },
              { value: "all", label: t("work.scopeAll") },
              { value: "backlog", label: t("work.scopeBacklog") },
            ]}
          />
        </If>

        <View class="flex-row items-center gap-1.5">
          <DropdownMenu
            trigger={
              <Button
                variant="ghost"
                size="sm"
                icon="list-filter"
                selected={currentPriorityFilter() > 0 || Boolean(currentLabelFilter())}
                label={(() => {
                  const parts: string[] = [];
                  if (currentPriorityFilter() > 0) {
                    parts.push(priorityLabel(currentPriorityFilter()));
                  }
                  const activeLbl = labelById(currentLabelFilter());
                  if (activeLbl) {
                    parts.push(activeLbl.name);
                  }
                  if (parts.length > 0) return parts.join(" · ");
                  return isMobileUI() ? undefined : t("work.filter");
                })()}
                accessibilityLabel={t("work.filterAria")}
              />
            }
          >
            <DropdownItem
              label={t("priority.all")}
              checked={currentPriorityFilter() === 0}
              onSelect={() => setPriorityFilter(0)}
            />
            <DropdownItem
              label={t("priority.3")}
              checked={currentPriorityFilter() === 3}
              onSelect={() => setPriorityFilter(3)}
            />
            <DropdownItem
              label={t("priority.2")}
              checked={currentPriorityFilter() === 2}
              onSelect={() => setPriorityFilter(2)}
            />
            <DropdownItem
              label={t("priority.1")}
              checked={currentPriorityFilter() === 1}
              onSelect={() => setPriorityFilter(1)}
            />
            <If when={labels().length > 0}>
              <>
                <DropdownSeparator />
                <DropdownItem
                  label={t("label.all")}
                  checked={!currentLabelFilter()}
                  onSelect={() => setLabelFilter("")}
                />
                <Each of={labels()} key={(l) => l.id}>
                  {(lbl) => (
                    <DropdownItem
                      label={lbl().name}
                      checked={currentLabelFilter() === lbl().id}
                      onSelect={() =>
                        setLabelFilter(
                          currentLabelFilter() === lbl().id ? "" : lbl().id,
                        )
                      }
                    />
                  )}
                </Each>
              </>
            </If>
          </DropdownMenu>

          <If when={!isMobileUI()}>
            <IconButton
              icon={isBoardMode() ? "list" : "columns-3"}
              size="sm"
              selected={isBoardMode()}
              accessibilityLabel={
                isBoardMode() ? t("work.switchList") : t("work.switchBoard")
              }
              tooltip={
                isBoardMode() ? t("work.switchList") : t("work.switchBoard")
              }
              onPress={toggleBoardMode}
            />
          </If>
        </View>
      </View>

      {/* Empty state or grouped list / 3-column Kanban board */}
      <If
        when={items().length > 0}
        else={
          <EmptyState
            icon="list-todo"
            title={t("work.emptyTitle")}
            action={
              currentPriorityFilter() > 0 || Boolean(currentLabelFilter()) ? (
                <Button
                  variant="outline"
                  size="sm"
                  label={t("work.clearFilter")}
                  onPress={() => {
                    setPriorityFilter(0);
                    setLabelFilter("");
                  }}
                />
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  icon="plus"
                  label={t("work.newIssueEllipsis")}
                  onPress={() => openNewIssueModal("todo")}
                />
              )
            }
          />
        }
      >
        <If
          when={showBoard()}
          else={
            <View class="gap-3">
              <Each of={[...STATUS_ORDER]} key={(s) => s}>
                {(statusKey) => {
                  const groupRows = () =>
                    items().filter((i) => i.status === statusKey());
                  const collapsed = () => isGroupCollapsed(statusKey());
                  const headerDropActive = () => {
                    const cur = dropTarget();
                    return cur?.kind === "column" && cur.status === statusKey();
                  };
                  return (
                    <If when={groupRows().length > 0}>
                      <View>
                        <View
                          testID={`list-group-header-${statusKey()}`}
                          onDragOver={(e) => {
                            const payload = parseIssueDrag(e.value);
                            if (!payload) return;
                            setDropTarget({
                              kind: "column",
                              status: statusKey(),
                              edge: "top",
                              draggingId: payload.issueId,
                            });
                          }}
                          onDragLeave={() => handleColumnDragLeave(statusKey())}
                          onDrop={(e) => {
                            const payload = parseIssueDrag(e.value);
                            dropTarget.set(null);
                            if (!payload) return;
                            moveIssueCommand(payload.issueId, statusKey(), {
                              anchorIssueId: null,
                              placeBefore: true,
                            });
                          }}
                          class={`min-h-9 flex-row items-center justify-between ${colorMotion} ${
                            headerDropActive()
                              ? "bg-primary-light"
                              : "bg-surface-subtle"
                          } ${isMobileUI() ? "px-4" : "px-6"}`}
                        >
                          <Button
                            variant="ghost"
                            size="xs"
                            icon={collapsed() ? "chevron-right" : "chevron-down"}
                            accessibilityLabel={statusLabel(statusKey())}
                            onPress={() => toggleStatusGroup(statusKey())}
                          >
                            <View class="flex-row items-center gap-2">
                              <StatusGlyph status={statusKey()} size="sm" />
                              <Text class="text-xs font-semibold text-foreground">
                                {statusLabel(statusKey())}
                              </Text>
                              <Text class="text-xs text-muted-foreground tabular-nums">
                                {String(groupRows().length)}
                              </Text>
                            </View>
                          </Button>

                          <IconButton
                            icon="plus"
                            size="xs"
                            accessibilityLabel={t("work.newInStatus", {
                              status: statusLabel(statusKey()),
                            })}
                            tooltip={t("work.newInStatus", {
                              status: statusLabel(statusKey()),
                            })}
                            onPress={() => openNewIssueModal(statusKey())}
                          />
                        </View>

                        <If when={!collapsed()}>
                          <View>
                            <Each of={groupRows()} key={(row) => row.id}>
                              {(issue) => (
                                <IssueListRow
                                  issue={issue()}
                                  dropEdge={edgeForCard(issue().id)}
                                  onCardDragOver={handleCardDragOver}
                                  onCardDragLeave={handleCardDragLeave}
                                  onCardDrop={handleCardDrop}
                                />
                              )}
                            </Each>
                          </View>
                        </If>
                      </View>
                    </If>
                  );
                }}
              </Each>
            </View>
          }
        >
          {/* 3-Column Desktop Kanban Board: Todo -> In progress -> Done */}
          <View class="flex-row items-stretch gap-1 px-5">
            <Each of={[...BOARD_STATUS_ORDER]} key={(s) => s}>
              {(statusKey) => {
                const groupRows = () =>
                  items().filter((i) => i.status === statusKey());
                const activeDrop = () => isColumnActive(statusKey());
                return (
                  <BoardColumnSurface
                    testID={`board-column-${statusKey()}`}
                    activeDrop={activeDrop()}
                    onDragOver={(e) => handleColumnDragOver(statusKey(), e)}
                    onDragLeave={() => handleColumnDragLeave(statusKey())}
                    onDrop={(e) => handleColumnDrop(statusKey(), e)}
                  >
                    <View
                      testID={`board-column-header-${statusKey()}`}
                      class="min-h-9 flex-row items-center justify-between rounded-(--radius) bg-surface-subtle px-3"
                    >
                      <View class="flex-row items-center gap-2">
                        <StatusGlyph status={statusKey()} size="sm" />
                        <Text class="text-xs font-semibold text-foreground">
                          {statusLabel(statusKey())}
                        </Text>
                        <Text class="text-xs text-muted-foreground tabular-nums">
                          {String(groupRows().length)}
                        </Text>
                      </View>
                    </View>

                    <If
                      when={groupRows().length > 0}
                      else={
                        <EmptyColumnDropZone
                          label={t("work.emptyColumn")}
                          activeLabel={t("work.dropToColumn", {
                            status: statusLabel(statusKey()),
                          })}
                          activeDrop={activeDrop()}
                        />
                      }
                    >
                      <View class="gap-2">
                        <If when={showColumnTopLine(statusKey(), groupRows().length)}>
                          <DropInsertionLine
                            position="inline"
                            testID={`drop-indicator-col-${statusKey()}-top`}
                          />
                        </If>
                        <Each of={groupRows()} key={(row) => row.id}>
                          {(issue) => (
                            <IssueBoardCard
                              issue={issue()}
                              dropEdge={edgeForCard(issue().id)}
                              onCardDragOver={handleCardDragOver}
                              onCardDragLeave={handleCardDragLeave}
                              onCardDrop={handleCardDrop}
                            />
                          )}
                        </Each>
                        <If when={showColumnEndLine(statusKey(), groupRows().length)}>
                          <DropInsertionLine
                            position="inline"
                            testID={`drop-indicator-col-${statusKey()}-end`}
                          />
                        </If>
                      </View>
                    </If>

                    <Button
                      variant="ghost"
                      size="sm"
                      icon="plus"
                      accessibilityLabel={t("work.newInStatus", {
                        status: statusLabel(statusKey()),
                      })}
                      tooltip={t("work.newInStatus", {
                        status: statusLabel(statusKey()),
                      })}
                      testID={`board-column-add-${statusKey()}`}
                      class="w-full justify-center"
                      onPress={() => openNewIssueModal(statusKey())}
                    />
                  </BoardColumnSurface>
                );
              }}
            </Each>
          </View>
        </If>
      </If>
    </Scroll>
  );
}
