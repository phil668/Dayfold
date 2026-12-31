import { Image, Scroll, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import type { IdeaRecord } from "dayfold-native";
import {
  currentIdeaScope,
  formatIssueCreatedAt,
  ideas,
  issueById,
  labelsForIdea,
  openConvertIdeaToIssueModal,
  openEditIdeaModal,
  openIdeaImagePreview,
  openIssueDetail,
  openNewIdeaModal,
  projectById,
  setIdeaScope,
  t,
  todayDate,
  toggleIdeaChecklistCommand,
  visibleIdeas,
  type IdeaScope,
} from "../../store";
import { colorMotion, EmptyState, Icon, LabelChip, ProjectDot } from "../../ui";
import { impactHaptic, selectionHaptic } from "../../ui/platform";
import {
  IOSGroupedSection,
  IOSInsetSeparator,
  IOSSegmentedControl,
} from "../../ui/ios";

function IOSIdeaRow(props: { idea: IdeaRecord; separator?: boolean }) {
  const proj = () => projectById(props.idea.projectId);
  const ideaLabels = () => labelsForIdea(props.idea);
  const linkedIssue = () => issueById(props.idea.linkedIssueId);
  const doneChecks = () =>
    props.idea.checklist.filter((it) => it.checked).length;
  const totalChecks = () => props.idea.checklist.length;

  return (
    <View testID={`ios-idea-row-${props.idea.id}`}>
      <View class="gap-2.5 px-4 py-3.5">
        {/* Tap title/body to open Edit & Actions sheet */}
        <BaseButton
          accessibilityLabel={
            props.idea.title || props.idea.content || t("ideas.edit")
          }
          onPress={() => openEditIdeaModal(props.idea.id)}
          class={`w-full items-start gap-1 active:opacity-70 ${colorMotion}`}
        >
          <If when={props.idea.title.trim().length > 0 || props.idea.isPinned}>
            <View class="flex-row items-center gap-1.5">
              <If when={props.idea.isPinned}>
                <Icon name="pin" size="xs" tone="action" />
              </If>
              <If when={props.idea.title.trim().length > 0}>
                <Text class="flex-1 text-[16px] leading-[22px] font-semibold text-ios-label">
                  {props.idea.title}
                </Text>
              </If>
            </View>
          </If>

          <If when={props.idea.content.trim().length > 0}>
            <Text
              class={`text-[15px] leading-[21px] ${
                props.idea.title.trim().length > 0
                  ? "text-ios-label-secondary"
                  : "text-ios-label"
              }`}
            >
              {props.idea.content}
            </Text>
          </If>
        </BaseButton>

        {/* Inline touch-friendly checklist toggles */}
        <If when={totalChecks() > 0}>
          <View class="gap-1 pt-0.5">
            <Text class="text-[12px] text-ios-label-tertiary tabular-nums">
              {t("ideas.checklistProgress", {
                done: doneChecks(),
                total: totalChecks(),
              })}
            </Text>
            <Each of={props.idea.checklist} key={(it) => it.id}>
              {(item) => (
                <BaseButton
                  accessibilityLabel={item().text}
                  onPress={() => {
                    impactHaptic("light");
                    toggleIdeaChecklistCommand(props.idea.id, item().id);
                  }}
                  class="min-h-[36px] flex-row items-center gap-2.5 active:opacity-65"
                >
                  <Icon
                    name={item().checked ? "circle-check" : "circle"}
                    size="sm"
                    tone={item().checked ? "success" : "muted"}
                  />
                  <Text
                    class={`flex-1 text-[15px] leading-[20px] ${
                      item().checked
                        ? "text-ios-label-tertiary"
                        : "text-ios-label"
                    }`}
                  >
                    {item().text}
                  </Text>
                </BaseButton>
              )}
            </Each>
          </View>
        </If>

        {/* Image attachments strip */}
        <If when={props.idea.images.length > 0}>
          <View class="flex-row flex-wrap gap-2 pt-0.5">
            <Each of={props.idea.images} key={(img) => img.id}>
              {(img) => (
                <BaseButton
                  accessibilityLabel={img().name || t("ideas.imagePreviewTitle")}
                  onPress={() => openIdeaImagePreview(img())}
                  class="h-18 w-24 overflow-hidden rounded-(--radius) border border-ios-separator"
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

        {/* Metadata & quick convert / linked issue row */}
        <View class="flex-row flex-wrap items-center justify-between gap-2 pt-1">
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="text-[12px] text-ios-label-tertiary tabular-nums">
              {formatIssueCreatedAt(props.idea.createdAt)}
            </Text>
            <If when={proj()}>
              {(p) => (
                <View class="flex-row items-center gap-1">
                  <ProjectDot
                    colorHex={p().colorHex}
                    colorIndex={p().colorIndex}
                    size="xs"
                  />
                  <Text class="text-[12px] text-ios-label-secondary">
                    {p().name}
                  </Text>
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

          <If
            when={linkedIssue()}
            else={
              <If when={props.idea.status !== "converted"}>
                <BaseButton
                  accessibilityLabel={t("ideas.convertToIssue")}
                  onPress={() => {
                    selectionHaptic();
                    openConvertIdeaToIssueModal(props.idea.id);
                  }}
                  class="min-h-[32px] flex-row items-center gap-1 rounded-(--radius-full) bg-primary-light px-2.5 active:opacity-75"
                >
                  <Icon name="arrow-up-right" size="xs" tone="action" />
                  <Text class="text-[12px] font-medium text-action">
                    {t("ideas.convertToIssue")}
                  </Text>
                </BaseButton>
              </If>
            }
          >
            {(iss) => (
              <BaseButton
                accessibilityLabel={t("ideas.openLinkedIssue", {
                  id: iss().identifier,
                })}
                onPress={() => openIssueDetail(iss().id)}
                class="min-h-[32px] flex-row items-center gap-1 rounded-(--radius-full) bg-ios-fill px-2.5 active:opacity-75"
              >
                <Icon name="arrow-up-right" size="xs" tone="action" />
                <Text class="font-mono text-[12px] font-medium text-action">
                  {iss().identifier}
                </Text>
              </BaseButton>
            )}
          </If>
        </View>
      </View>

      <If when={props.separator}>
        <IOSInsetSeparator insetLeft={16} />
      </If>
    </View>
  );
}

/** Native iOS Ideas / Sparks Tab View. */
export function IOSIdeasView() {
  const scope = () => currentIdeaScope();
  const filtered = () => visibleIdeas();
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

  return (
    <Scroll class="flex-1 bg-ios-grouped-bg" contentClass="pt-2 pb-28 gap-5">
      {/* Scope Switcher */}
      <View class="px-4">
        <IOSSegmentedControl
          accessibilityLabel={t("ideas.scopeAria")}
          cancelLabel={t("common.cancel")}
          testID="ios-ideas-scope-control"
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
      </View>

      {/* Grouped Ideas or Empty State */}
      <If
        when={filtered().length > 0}
        else={
          <EmptyState
            icon="lightbulb"
            title={
              scope() === "converted"
                ? t("ideas.emptyConvertedTitle")
                : scope() === "archived"
                  ? t("ideas.emptyArchivedTitle")
                  : t("ideas.emptyActiveTitle")
            }
            description={
              scope() === "converted"
                ? t("ideas.emptyConvertedDesc")
                : scope() === "archived"
                  ? t("ideas.emptyArchivedDesc")
                  : t("ideas.emptyActiveDesc")
            }
            action={
              scope() === "active" ? (
                <BaseButton
                  accessibilityLabel={t("ideas.new")}
                  testID="ios-ideas-empty-new-btn"
                  onPress={openNewIdeaModal}
                  class="min-h-[44px] flex-row items-center justify-center gap-1.5 rounded-(--radius-full) bg-primary-light px-5 active:opacity-75"
                >
                  <Text class="text-[15px] font-semibold text-action">
                    {t("ideas.new")}
                  </Text>
                </BaseButton>
              ) : undefined
            }
          />
        }
      >
        <View class="gap-5">
          <If when={pinnedItems().length > 0}>
            <IOSGroupedSection header={t("ideas.pinnedSection")}>
              <Each of={pinnedItems()} key={(it) => it.id}>
                {(idea, idx) => (
                  <IOSIdeaRow
                    idea={idea()}
                    separator={idx() < pinnedItems().length - 1}
                  />
                )}
              </Each>
            </IOSGroupedSection>
          </If>

          <If when={todayItems().length > 0}>
            <IOSGroupedSection header={t("ideas.todaySection")}>
              <Each of={todayItems()} key={(it) => it.id}>
                {(idea, idx) => (
                  <IOSIdeaRow
                    idea={idea()}
                    separator={idx() < todayItems().length - 1}
                  />
                )}
              </Each>
            </IOSGroupedSection>
          </If>

          <If when={earlierItems().length > 0}>
            <IOSGroupedSection header={t("ideas.earlierSection")}>
              <Each of={earlierItems()} key={(it) => it.id}>
                {(idea, idx) => (
                  <IOSIdeaRow
                    idea={idea()}
                    separator={idx() < earlierItems().length - 1}
                  />
                )}
              </Each>
            </IOSGroupedSection>
          </If>
        </View>
      </If>
    </Scroll>
  );
}
