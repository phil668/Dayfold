import {
  Image,
  Scroll,
  Text,
  View,
  type ContextMenuEvent,
} from "nsh";
import { Button as BaseButton } from "nsh/base";
import {
  isAvailable as hasDesktopMenu,
  Menu as DesktopMenu,
  type MenuItem as DesktopMenuItem,
} from "nsh/desktop";
import type { IdeaRecord } from "dayfold-native";
import {
  currentIdeaLabelFilter,
  currentIdeaProjectFilter,
  currentIdeaScope,
  deleteIdeaCommand,
  formatIssueCreatedAt,
  ideas,
  issueById,
  labelById,
  labels,
  labelsForIdea,
  openConvertIdeaToIssueModal,
  openEditIdeaModal,
  openIdeaImagePreview,
  openIssueDetail,
  projectById,
  projects,
  setIdeaLabelFilter,
  setIdeaProjectFilter,
  setIdeaScope,
  setIdeaStatusCommand,
  t,
  todayDate,
  toggleIdeaChecklistCommand,
  togglePinIdeaCommand,
  visibleIdeas,
  type IdeaScope,
} from "../store";
import {
  Badge,
  Button,
  Checkbox,
  colorMotion,
  confirmAction,
  DropdownItem,
  DropdownMenu,
  DropdownSeparator,
  EmptyState,
  focusRing,
  Icon,
  IconButton,
  isMobileUI,
  LabelChip,
  ProjectDot,
  SegmentedControl,
} from "../ui";
import { IdeaEditorPanel } from "../components/IdeaComposerModal";

async function confirmDeleteIdea(ideaId: string) {
  const ok = await confirmAction({
    title: t("ideas.deleteConfirmTitle"),
    description: t("ideas.deleteConfirmDesc"),
    confirmLabel: t("ideas.deleteConfirmBtn"),
    cancelLabel: t("common.cancel"),
    destructive: true,
  });
  if (ok) {
    deleteIdeaCommand(ideaId);
  }
}

function openIdeaContextMenu(idea: IdeaRecord, e: ContextMenuEvent) {
  if (!hasDesktopMenu) return;
  const items: DesktopMenuItem[] = [
    {
      label: t("ideas.edit"),
      onSelect: () => openEditIdeaModal(idea.id),
    },
    ...(idea.status !== "converted"
      ? [
          {
            label: t("ideas.convertToIssue"),
            onSelect: () => openConvertIdeaToIssueModal(idea.id),
          },
        ]
      : []),
    {
      label: idea.isPinned ? t("ideas.unpin") : t("ideas.pin"),
      checked: idea.isPinned,
      onSelect: () => togglePinIdeaCommand(idea.id),
    },
    { type: "separator" },
    ...(idea.status === "archived"
      ? [
          {
            label: t("ideas.restore"),
            onSelect: () => setIdeaStatusCommand(idea.id, "active"),
          },
        ]
      : [
          {
            label: t("ideas.archive"),
            onSelect: () => setIdeaStatusCommand(idea.id, "archived"),
          },
        ]),
    { type: "separator" },
    {
      label: t("ideas.delete"),
      onSelect: () => {
        void confirmDeleteIdea(idea.id);
      },
    },
  ];
  void DesktopMenu.popup(items, e.pagePosition);
}

function IdeaCard(props: { idea: IdeaRecord }) {
  const proj = () => projectById(props.idea.projectId);
  const ideaLabels = () => labelsForIdea(props.idea);
  const linkedIssue = () => issueById(props.idea.linkedIssueId);
  const doneChecks = () =>
    props.idea.checklist.filter((item) => item.checked).length;
  const totalChecks = () => props.idea.checklist.length;
  const createdLabel = () => formatIssueCreatedAt(props.idea.createdAt);

  return (
    <View
      testID={`idea-card-${props.idea.id}`}
      onContextMenu={(e) => openIdeaContextMenu(props.idea, e)}
      class={`gap-3 rounded-(--radius) border border-border-line bg-card p-4 ${colorMotion}`}
    >
      {/* Top row: Title / Pin indicator + Actions */}
      <View class="flex-row items-start justify-between gap-3">
        <BaseButton
          accessibilityLabel={
            props.idea.title || props.idea.content || t("ideas.edit")
          }
          onPress={() => openEditIdeaModal(props.idea.id)}
          class={`flex-1 min-w-0 items-start gap-1.5 rounded-(--radius-sm) ${focusRing}`}
        >
          <If when={props.idea.title.trim().length > 0 || props.idea.isPinned}>
            <View class="flex-row items-center gap-1.5">
              <If when={props.idea.isPinned}>
                <Icon name="pin" size="xs" tone="action" />
              </If>
              <If when={props.idea.title.trim().length > 0}>
                <Text class="flex-1 text-sm leading-5 font-semibold text-foreground">
                  {props.idea.title}
                </Text>
              </If>
            </View>
          </If>

          <If when={props.idea.content.trim().length > 0}>
            <Text
              class={`text-sm leading-5 ${
                props.idea.title.trim().length > 0
                  ? "text-text-secondary"
                  : "text-foreground"
              }`}
            >
              {props.idea.content}
            </Text>
          </If>
        </BaseButton>

        <View class="flex-row items-center gap-1 shrink-0">
          <If when={props.idea.status !== "converted"}>
            <Button
              variant="ghost"
              size="xs"
              icon="arrow-up-right"
              label={isMobileUI() ? undefined : t("ideas.convertToIssue")}
              accessibilityLabel={t("ideas.convertToIssue")}
              tooltip={t("ideas.convertToIssue")}
              testID={`idea-convert-${props.idea.id}`}
              onPress={() => openConvertIdeaToIssueModal(props.idea.id)}
            />
          </If>

          <DropdownMenu
            trigger={
              <IconButton
                icon="ellipsis"
                size="xs"
                accessibilityLabel={t("ideas.moreActions")}
                testID={`idea-more-${props.idea.id}`}
              />
            }
          >
            <DropdownItem
              label={t("ideas.edit")}
              icon="pencil"
              onSelect={() => openEditIdeaModal(props.idea.id)}
            />
            <If when={props.idea.status !== "converted"}>
              <DropdownItem
                label={t("ideas.convertToIssue")}
                icon="arrow-up-right"
                onSelect={() => openConvertIdeaToIssueModal(props.idea.id)}
              />
            </If>
            <DropdownItem
              label={props.idea.isPinned ? t("ideas.unpin") : t("ideas.pin")}
              icon={props.idea.isPinned ? "pin-off" : "pin"}
              onSelect={() => togglePinIdeaCommand(props.idea.id)}
            />
            <DropdownSeparator />
            <If
              when={props.idea.status === "archived"}
              else={
                <DropdownItem
                  label={t("ideas.archive")}
                  icon="archive"
                  onSelect={() => setIdeaStatusCommand(props.idea.id, "archived")}
                />
              }
            >
              <DropdownItem
                label={t("ideas.restore")}
                icon="archive-restore"
                onSelect={() => setIdeaStatusCommand(props.idea.id, "active")}
              />
            </If>
            <DropdownSeparator />
            <DropdownItem
              label={t("ideas.delete")}
              icon="trash"
              destructive
              onSelect={() => {
                void confirmDeleteIdea(props.idea.id);
              }}
            />
          </DropdownMenu>
        </View>
      </View>

      {/* Interactive Checklist */}
      <If when={totalChecks() > 0}>
        <View class="gap-1 rounded-(--radius-sm) border border-border-subtle bg-surface-subtle px-3 py-2">
          <View class="flex-row items-center gap-1.5 pb-0.5">
            <Icon name="list-checks" size="xs" tone="muted" />
            <Text class="text-xs text-muted-foreground tabular-nums">
              {t("ideas.checklistProgress", {
                done: doneChecks(),
                total: totalChecks(),
              })}
            </Text>
          </View>
          <Each of={props.idea.checklist} key={(it) => it.id}>
            {(item) => (
              <Checkbox
                checked={item().checked}
                label={item().text}
                testID={`idea-check-${props.idea.id}-${item().id}`}
                onChange={() =>
                  toggleIdeaChecklistCommand(props.idea.id, item().id)
                }
              />
            )}
          </Each>
        </View>
      </If>

      {/* Attached Images */}
      <If when={props.idea.images.length > 0}>
        <View class="flex-row flex-wrap items-center gap-2">
          <Each of={props.idea.images} key={(img) => img.id}>
            {(img) => (
              <BaseButton
                accessibilityLabel={img().name || t("ideas.imagePreviewTitle")}
                testID={`idea-thumb-${props.idea.id}-${img().id}`}
                onPress={() => openIdeaImagePreview(img())}
                class={`h-20 w-28 overflow-hidden rounded-(--radius-sm) border border-border-subtle bg-surface-subtle hover:border-ring ${colorMotion} ${focusRing}`}
              >
                <Image
                  src={img().dataUrl}
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                />
              </BaseButton>
            )}
          </Each>
        </View>
      </If>

      {/* Footer metadata */}
      <View class="flex-row flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-2.5">
        <View class="flex-row flex-wrap items-center gap-2">
          <Text class="text-xs text-muted-foreground tabular-nums">
            {createdLabel()}
          </Text>
          <If when={proj()}>
            {(p) => (
              <View class="flex-row items-center gap-1">
                <ProjectDot
                  colorHex={p().colorHex}
                  colorIndex={p().colorIndex}
                  size="xs"
                />
                <Text class="text-xs text-muted-foreground">{p().name}</Text>
              </View>
            )}
          </If>
          <Each of={ideaLabels()} key={(l) => l.id}>
            {(lbl) => (
              <LabelChip
                name={lbl().name}
                colorIndex={lbl().colorIndex}
                compact
              />
            )}
          </Each>
        </View>

        <If when={linkedIssue()}>
          {(iss) => (
            <Button
              variant="secondary"
              size="xs"
              icon="arrow-up-right"
              label={iss().identifier}
              accessibilityLabel={t("ideas.openLinkedIssue", {
                id: iss().identifier,
              })}
              testID={`idea-linked-issue-${iss().identifier}`}
              onPress={() => openIssueDetail(iss().id)}
            />
          )}
        </If>
      </View>
    </View>
  );
}

/** Main Ideas / Sparks Workbench Page. */
export function IdeasView() {
  const scope = () => currentIdeaScope();
  const filtered = () => visibleIdeas();
  const hasFilters = () =>
    Boolean(currentIdeaProjectFilter() || currentIdeaLabelFilter());

  const activeCount = () =>
    ideas().filter((it) => it.status === "active").length;
  const convertedCount = () =>
    ideas().filter((it) => it.status === "converted").length;

  const pinnedItems = () => filtered().filter((it) => it.isPinned);
  const unpinnedItems = () => filtered().filter((it) => !it.isPinned);
  const todayIso = () => todayDate();
  const todayItems = () =>
    unpinnedItems().filter((it) => it.createdAt.slice(0, 10) === todayIso());
  const earlierItems = () =>
    unpinnedItems().filter((it) => it.createdAt.slice(0, 10) !== todayIso());

  const filterSummary = () => {
    const parts: string[] = [];
    const proj = projectById(currentIdeaProjectFilter());
    if (proj) parts.push(proj.name);
    const lbl = labelById(currentIdeaLabelFilter());
    if (lbl) parts.push(lbl.name);
    if (parts.length > 0) return parts.join(" · ");
    return isMobileUI() ? undefined : t("work.filter");
  };

  const emptyCopy = () => {
    if (hasFilters()) {
      return {
        title: t("ideas.emptyFilteredTitle"),
        desc: undefined,
      };
    }
    if (scope() === "converted") {
      return {
        title: t("ideas.emptyConvertedTitle"),
        desc: t("ideas.emptyConvertedDesc"),
      };
    }
    if (scope() === "archived") {
      return {
        title: t("ideas.emptyArchivedTitle"),
        desc: t("ideas.emptyArchivedDesc"),
      };
    }
    return {
      title: t("ideas.emptyActiveTitle"),
      desc: t("ideas.emptyActiveDesc"),
    };
  };

  return (
    <Scroll
      class="flex-1"
      contentClass={`${isMobileUI() ? "px-4 py-4" : "px-6 py-5"} pb-10 gap-5`}
    >
      {/* Inline Quick Capture Card */}
      <View
        testID="ideas-inline-capture"
        class="rounded-(--radius-lg) border border-border-line bg-card p-4"
      >
        <IdeaEditorPanel mode="inline" testIDPrefix="idea-inline" />
      </View>

      {/* Scope tabs + Project/Label Filter */}
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          accessibilityLabel={t("ideas.scopeAria")}
          value={scope()}
          onChange={(val) => setIdeaScope(val as IdeaScope)}
          options={[
            {
              value: "active",
              label:
                activeCount() > 0
                  ? `${t("ideas.scopeActive")} ${activeCount()}`
                  : t("ideas.scopeActive"),
            },
            {
              value: "converted",
              label:
                convertedCount() > 0
                  ? `${t("ideas.scopeConverted")} ${convertedCount()}`
                  : t("ideas.scopeConverted"),
            },
            { value: "archived", label: t("ideas.scopeArchived") },
          ]}
        />

        <DropdownMenu
          trigger={
            <Button
              variant="ghost"
              size="sm"
              icon="list-filter"
              selected={hasFilters()}
              label={filterSummary()}
              accessibilityLabel={t("ideas.filterAria")}
            />
          }
        >
          <DropdownItem
            label={t("ideas.filterProject")}
            checked={!currentIdeaProjectFilter()}
            onSelect={() => setIdeaProjectFilter("")}
          />
          <Each of={projects()} key={(p) => p.id}>
            {(proj) => (
              <DropdownItem
                label={proj().name}
                checked={currentIdeaProjectFilter() === proj().id}
                onSelect={() =>
                  setIdeaProjectFilter(
                    currentIdeaProjectFilter() === proj().id ? "" : proj().id,
                  )
                }
              />
            )}
          </Each>
          <If when={labels().length > 0}>
            <>
              <DropdownSeparator />
              <DropdownItem
                label={t("label.all")}
                checked={!currentIdeaLabelFilter()}
                onSelect={() => setIdeaLabelFilter("")}
              />
              <Each of={labels()} key={(l) => l.id}>
                {(lbl) => (
                  <DropdownItem
                    label={lbl().name}
                    checked={currentIdeaLabelFilter() === lbl().id}
                    onSelect={() =>
                      setIdeaLabelFilter(
                        currentIdeaLabelFilter() === lbl().id ? "" : lbl().id,
                      )
                    }
                  />
                )}
              </Each>
            </>
          </If>
        </DropdownMenu>
      </View>

      {/* Ideas Timeline */}
      <If
        when={filtered().length > 0}
        else={
          <EmptyState
            icon="lightbulb"
            title={emptyCopy().title}
            description={emptyCopy().desc}
            action={
              hasFilters() ? (
                <Button
                  variant="outline"
                  size="sm"
                  label={t("ideas.clearFilter")}
                  onPress={() => {
                    setIdeaProjectFilter("");
                    setIdeaLabelFilter("");
                  }}
                />
              ) : undefined
            }
          />
        }
      >
        <View class="gap-5">
          {/* Pinned section */}
          <If when={pinnedItems().length > 0}>
            <View class="gap-2.5">
              <View class="flex-row items-center gap-2">
                <Text
                  role="header"
                  class="text-xs font-semibold text-muted-foreground"
                >
                  {t("ideas.pinnedSection")}
                </Text>
                <Badge label={String(pinnedItems().length)} tone="neutral" />
              </View>
              <View class="gap-2.5">
                <Each of={pinnedItems()} key={(it) => it.id}>
                  {(idea) => <IdeaCard idea={idea()} />}
                </Each>
              </View>
            </View>
          </If>

          {/* Today section */}
          <If when={todayItems().length > 0}>
            <View class="gap-2.5">
              <View class="flex-row items-center gap-2">
                <Text
                  role="header"
                  class="text-xs font-semibold text-muted-foreground"
                >
                  {t("ideas.todaySection")}
                </Text>
                <Badge label={String(todayItems().length)} tone="neutral" />
              </View>
              <View class="gap-2.5">
                <Each of={todayItems()} key={(it) => it.id}>
                  {(idea) => <IdeaCard idea={idea()} />}
                </Each>
              </View>
            </View>
          </If>

          {/* Earlier section */}
          <If when={earlierItems().length > 0}>
            <View class="gap-2.5">
              <View class="flex-row items-center gap-2">
                <Text
                  role="header"
                  class="text-xs font-semibold text-muted-foreground"
                >
                  {t("ideas.earlierSection")}
                </Text>
                <Badge label={String(earlierItems().length)} tone="neutral" />
              </View>
              <View class="gap-2.5">
                <Each of={earlierItems()} key={(it) => it.id}>
                  {(idea) => <IdeaCard idea={idea()} />}
                </Each>
              </View>
            </View>
          </If>
        </View>
      </If>
    </Scroll>
  );
}
