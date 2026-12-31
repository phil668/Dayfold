import { Image, signal, Text, View, type InputRef } from "nsh";
import { AlertDialog, Button as BaseButton, Input as BaseInput } from "nsh/base";
import type { IdeaChecklistItem, IdeaImageAttachment } from "dayfold-native";
import {
  deleteIdeaCommand,
  ideaById,
  ideaComposer,
  labels,
  MAX_IDEA_IMAGES,
  openConvertIdeaToIssueModal,
  openIdeaImagePreview,
  pickIdeaImages,
  previewIdeaImage,
  projectById,
  projects,
  saveIdeaCommand,
  setIdeaComposerOpen,
  setIdeaStatusCommand,
  t,
  togglePinIdeaCommand,
} from "../../store";
import { colorMotion, confirmAction, Icon, ProjectDot } from "../../ui";
import { impactHaptic, notifyHaptic, selectionHaptic } from "../../ui/platform";
import {
  IOSGroupedRow,
  IOSGroupedSection,
  IOSInsetSeparator,
  IOSModalSheet,
  IOSPickerSheet,
} from "../../ui/ios";

const NO_PROJECT_VALUE = "__none__";

function IOSIdeaComposerBody(props: {
  onBindSubmit: (fn: () => void) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const state = ideaComposer();
  const existing = state.editingId ? ideaById(state.editingId) : undefined;

  const initialTitle = existing?.title ?? "";
  const initialContent = existing?.content ?? "";
  const title = signal<string>(initialTitle);
  const content = signal<string>(initialContent);
  const projectId = signal<string>(existing?.projectId ?? NO_PROJECT_VALUE);
  const selectedLabelIds = signal<string[]>([...(existing?.labelIds ?? [])]);
  const checklist = signal<IdeaChecklistItem[]>(
    (existing?.checklist ?? []).map((it) => ({ ...it })),
  );
  const images = signal<IdeaImageAttachment[]>(
    (existing?.images ?? []).map((img) => ({ ...img })),
  );
  const newCheckText = signal<string>("");
  const projectPickerOpen = signal<boolean>(false);
  const pickingImages = signal<boolean>(false);
  const error = signal<string | null>(null);

  let contentRef: InputRef | undefined;

  const markDirty = () => {
    const dirty =
      title() !== initialTitle ||
      content() !== initialContent ||
      checklist().length !== (existing?.checklist.length ?? 0) ||
      images().length !== (existing?.images.length ?? 0) ||
      newCheckText().trim().length > 0;
    props.onDirtyChange(dirty);
  };

  const selectedProject = () =>
    projectId() === NO_PROJECT_VALUE ? undefined : projectById(projectId());

  const appendChecklistItem = () => {
    const trimmed = newCheckText().trim();
    if (!trimmed) return;
    selectionHaptic();
    checklist.update((prev) => [
      ...prev,
      {
        id: `chk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        text: trimmed,
        checked: false,
      },
    ]);
    newCheckText.set("");
    error.set(null);
    markDirty();
  };

  const toggleChecklistDraft = (id: string) => {
    impactHaptic("light");
    checklist.update((prev) =>
      prev.map((it) => (it.id === id ? { ...it, checked: !it.checked } : it)),
    );
    props.onDirtyChange(true);
  };

  const removeChecklistDraft = (id: string) => {
    selectionHaptic();
    checklist.update((prev) => prev.filter((it) => it.id !== id));
    markDirty();
  };

  const handlePickImages = async () => {
    if (pickingImages()) return;
    pickingImages.set(true);
    try {
      const added = await pickIdeaImages(images().length);
      if (added.length > 0) {
        selectionHaptic();
        images.update((prev) => [...prev, ...added].slice(0, MAX_IDEA_IMAGES));
        error.set(null);
        markDirty();
      }
    } finally {
      pickingImages.set(false);
    }
  };

  const pickLabelsActionSheet = async () => {
    const allLabels = labels();
    if (allLabels.length === 0) return;
    const { action } = await AlertDialog.show({
      title: t("issue.propLabels"),
      presentation: "actionSheet",
      actions: [
        ...allLabels.map((l) => ({
          id: l.id,
          label: `${selectedLabelIds().includes(l.id) ? "✓ " : ""}${l.name}`,
        })),
        { id: "cancel", label: t("common.cancel"), role: "cancel" as const },
      ],
    });
    if (action && action !== "cancel") {
      selectionHaptic();
      selectedLabelIds.update((prev) =>
        prev.includes(action)
          ? prev.filter((id) => id !== action)
          : [...prev, action],
      );
      props.onDirtyChange(true);
    }
  };

  const selectedLabelsText = () => {
    const names = selectedLabelIds()
      .map((id) => labels().find((l) => l.id === id)?.name)
      .filter((n): n is string => Boolean(n));
    return names.length > 0 ? names.join(", ") : t("issue.labelsEmpty");
  };

  const submit = () => {
    const pending = newCheckText().trim();
    const finalChecklist: IdeaChecklistItem[] = pending
      ? [
          ...checklist(),
          {
            id: `chk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            text: pending,
            checked: false,
          },
        ]
      : checklist();

    if (
      !title().trim() &&
      !content().trim() &&
      finalChecklist.length === 0 &&
      images().length === 0
    ) {
      error.set(t("ideas.emptyRequired"));
      notifyHaptic("error");
      return;
    }

    try {
      saveIdeaCommand({
        id: existing?.id ?? null,
        title: title().trim(),
        content: content().trim(),
        projectId: projectId() === NO_PROJECT_VALUE ? null : projectId(),
        labelIds: selectedLabelIds(),
        checklist: finalChecklist,
        images: images(),
        status: existing?.status ?? "active",
        isPinned: existing?.isPinned ?? false,
        linkedIssueId: existing?.linkedIssueId ?? null,
      });
      notifyHaptic("success");
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
      notifyHaptic("error");
    }
  };

  props.onBindSubmit(submit);

  const handleDelete = async () => {
    if (!existing) return;
    const ok = await confirmAction({
      title: t("ideas.deleteConfirmTitle"),
      description: t("ideas.deleteConfirmDesc"),
      confirmLabel: t("ideas.deleteConfirmBtn"),
      cancelLabel: t("common.cancel"),
      destructive: true,
    });
    if (ok) {
      notifyHaptic("warning");
      deleteIdeaCommand(existing.id);
    }
  };

  return (
    <View class="gap-5">
      {/* Section 1: Title & Multi-line Body */}
      <IOSGroupedSection elevated>
        <View class="px-4 py-3">
          <BaseInput
            value={title()}
            onChange={({ value }) => {
              title.set(value);
              error.set(null);
              markDirty();
            }}
            onSubmit={() => contentRef?.focus()}
            autoFocus={!existing}
            maxLength={140}
            returnKeyType="next"
            placeholder={t("ideas.titlePlaceholder")}
            accessibilityLabel={t("ideas.titlePlaceholder")}
            testID="ios-idea-title-input"
            class="min-h-[36px] w-full bg-transparent p-0 text-[18px] leading-[24px] font-semibold text-ios-label placeholder:text-ios-label-tertiary"
          />
          <If when={error() !== null}>
            <Text class="pt-1.5 text-[13px] leading-[18px] text-destructive">
              {error()}
            </Text>
          </If>
        </View>

        <IOSInsetSeparator insetLeft={16} />

        <View class="px-4 py-3">
          <BaseInput
            ref={(r) => {
              contentRef = r;
            }}
            value={content()}
            onChange={({ value }) => {
              content.set(value);
              error.set(null);
              markDirty();
            }}
            multiline
            maxLength={4000}
            placeholder={t("ideas.contentPlaceholder")}
            accessibilityLabel={t("ideas.contentPlaceholder")}
            testID="ios-idea-content-input"
            class="min-h-[96px] w-full bg-transparent p-0 text-[16px] leading-[22px] text-ios-label placeholder:text-ios-label-tertiary"
          />
        </View>
      </IOSGroupedSection>

      {/* Section 2: Checklist */}
      <IOSGroupedSection elevated header={t("ideas.addChecklistItem")}>
        <Each of={checklist()} key={(it) => it.id}>
          {(item) => (
            <View>
              <View class="min-h-[48px] flex-row items-center gap-3 px-4 py-2">
                <BaseButton
                  accessibilityLabel={item().text}
                  onPress={() => toggleChecklistDraft(item().id)}
                  class="flex-1 flex-row items-center gap-3 min-h-[44px]"
                >
                  <Icon
                    name={item().checked ? "circle-check" : "circle"}
                    size="md"
                    tone={item().checked ? "success" : "muted"}
                  />
                  <Text
                    class={`flex-1 text-[16px] leading-[22px] ${
                      item().checked
                        ? "text-ios-label-tertiary"
                        : "text-ios-label"
                    }`}
                  >
                    {item().text}
                  </Text>
                </BaseButton>
                <BaseButton
                  accessibilityLabel={t("ideas.checklistRemove")}
                  onPress={() => removeChecklistDraft(item().id)}
                  class="size-11 items-center justify-center active:opacity-60"
                >
                  <Icon name="close" size="sm" tone="muted" />
                </BaseButton>
              </View>
              <IOSInsetSeparator insetLeft={48} />
            </View>
          )}
        </Each>

        <View class="min-h-[48px] flex-row items-center gap-2 px-4 py-1.5">
          <BaseInput
            value={newCheckText()}
            onChange={({ value }) => {
              newCheckText.set(value);
              markDirty();
            }}
            onSubmit={appendChecklistItem}
            returnKeyType="done"
            placeholder={t("ideas.checklistPlaceholder")}
            accessibilityLabel={t("ideas.addChecklistItem")}
            testID="ios-idea-checklist-input"
            class="flex-1 min-h-[40px] bg-transparent p-0 text-[16px] leading-[22px] text-ios-label placeholder:text-ios-label-tertiary"
          />
          <BaseButton
            disabled={!newCheckText().trim()}
            accessibilityLabel={t("ideas.addChecklistItem")}
            testID="ios-idea-checklist-add-btn"
            onPress={appendChecklistItem}
            class="min-h-[36px] items-center justify-center rounded-(--radius-full) bg-primary-light px-3 disabled:opacity-35 active:opacity-75"
          >
            <Text class="text-[14px] font-semibold text-action">
              {t("issue.createLabel")}
            </Text>
          </BaseButton>
        </View>
      </IOSGroupedSection>

      {/* Section 3: Images */}
      <IOSGroupedSection elevated header={t("ideas.addImages")}>
        <If when={images().length > 0}>
          <View class="flex-row flex-wrap gap-2.5 px-4 pt-3 pb-2">
            <Each of={images()} key={(img) => img.id}>
              {(img) => (
                <View class="relative h-20 w-24 overflow-hidden rounded-(--radius) border border-ios-separator bg-ios-grouped-bg">
                  <BaseButton
                    accessibilityLabel={img().name || t("ideas.imagePreviewTitle")}
                    onPress={() => openIdeaImagePreview(img())}
                    class="h-full w-full"
                  >
                    <Image
                      src={img().dataUrl}
                      style={{ width: "100%", height: "100%", objectFit: "cover" }}
                    />
                  </BaseButton>
                  <BaseButton
                    accessibilityLabel={t("ideas.removeImage")}
                    onPress={() => {
                      selectionHaptic();
                      images.update((prev) =>
                        prev.filter((it) => it.id !== img().id),
                      );
                      markDirty();
                    }}
                    class="absolute right-1 top-1 size-6 items-center justify-center rounded-(--radius-full) bg-popover/90"
                  >
                    <Icon name="close" size="xs" tone="foreground" />
                  </BaseButton>
                </View>
              )}
            </Each>
          </View>
          <IOSInsetSeparator insetLeft={16} />
        </If>

        <IOSGroupedRow
          label={t("ideas.addImages")}
          value={`${images().length}/${MAX_IDEA_IMAGES}`}
          leading={<Icon name="image-plus" size="md" tone="action" />}
          disabled={pickingImages() || images().length >= MAX_IDEA_IMAGES}
          testID="ios-idea-pick-images-btn"
          onPress={() => {
            void handlePickImages();
          }}
        />
      </IOSGroupedSection>

      {/* Section 4: Optional Project & Labels */}
      <IOSGroupedSection elevated>
        <IOSGroupedRow
          label={t("issue.propProject")}
          value={selectedProject()?.name ?? t("ideas.noProject")}
          leading={
            selectedProject() ? (
              <ProjectDot
                colorHex={selectedProject()!.colorHex}
                colorIndex={selectedProject()!.colorIndex}
                size="sm"
              />
            ) : (
              <Icon name="folder" size="sm" tone="muted" />
            )
          }
          chevron
          separator={labels().length > 0}
          onPress={() => projectPickerOpen.set(true)}
        />
        <If when={labels().length > 0}>
          <IOSGroupedRow
            label={t("issue.propLabels")}
            value={selectedLabelsText()}
            leading={<Icon name="tag" size="sm" tone="muted" />}
            chevron
            onPress={() => {
              void pickLabelsActionSheet();
            }}
          />
        </If>
      </IOSGroupedSection>

      {/* Section 5: Existing Idea Actions (Convert to Issue, Pin, Archive, Delete) */}
      <If when={existing}>
        {(cur) => (
          <View class="gap-5">
            <IOSGroupedSection elevated>
              <If when={cur().status !== "converted"}>
                <IOSGroupedRow
                  label={t("ideas.convertToIssue")}
                  leading={<Icon name="arrow-up-right" size="md" tone="action" />}
                  chevron
                  separator
                  testID="ios-idea-convert-btn"
                  onPress={() => {
                    selectionHaptic();
                    openConvertIdeaToIssueModal(cur().id);
                  }}
                />
              </If>
              <IOSGroupedRow
                label={cur().isPinned ? t("ideas.unpin") : t("ideas.pin")}
                leading={
                  <Icon
                    name={cur().isPinned ? "pin-off" : "pin"}
                    size="md"
                    tone="muted"
                  />
                }
                separator
                onPress={() => {
                  selectionHaptic();
                  togglePinIdeaCommand(cur().id);
                }}
              />
              <IOSGroupedRow
                label={
                  cur().status === "archived"
                    ? t("ideas.restore")
                    : t("ideas.archive")
                }
                leading={
                  <Icon
                    name={
                      cur().status === "archived"
                        ? "archive-restore"
                        : "archive"
                    }
                    size="md"
                    tone="muted"
                  />
                }
                onPress={() => {
                  selectionHaptic();
                  setIdeaStatusCommand(
                    cur().id,
                    cur().status === "archived" ? "active" : "archived",
                  );
                  setIdeaComposerOpen(false);
                }}
              />
            </IOSGroupedSection>

            <IOSGroupedSection elevated>
              <BaseButton
                accessibilityLabel={t("ideas.deleteConfirmBtn")}
                onPress={() => {
                  void handleDelete();
                }}
                class={`min-h-[48px] w-full items-center justify-center active:bg-ios-row-active ${colorMotion}`}
              >
                <Text class="text-[17px] leading-[22px] text-destructive">
                  {t("ideas.deleteConfirmBtn")}
                </Text>
              </BaseButton>
            </IOSGroupedSection>
          </View>
        )}
      </If>

      {/* Project Picker Sheet */}
      <IOSPickerSheet
        open={projectPickerOpen()}
        onOpenChange={projectPickerOpen.set}
        title={t("ios.selectProject")}
        cancelLabel={t("common.cancel")}
        value={projectId()}
        onSelect={(val) => {
          projectId.set(val);
          props.onDirtyChange(true);
        }}
        options={[
          { value: NO_PROJECT_VALUE, title: t("ideas.noProject") },
          ...projects().map((p) => ({
            value: p.id,
            title: p.name,
            subtitle: p.code,
          })),
        ]}
      />
    </View>
  );
}

/** Native iOS Modal Sheet for capturing or editing an Idea. */
export function IOSIdeaComposerSheet() {
  const state = () => ideaComposer();
  const isEdit = () => Boolean(state().editingId);
  const dirty = signal<boolean>(false);
  let submitFn: (() => void) | null = null;

  return (
    <IOSModalSheet
      open={state().open}
      onOpenChange={(open) => {
        if (!open) {
          dirty.set(false);
          setIdeaComposerOpen(false);
        }
      }}
      title={isEdit() ? t("ideas.editTitle") : t("ideas.quickCaptureTitle")}
      cancelLabel={t("common.cancel")}
      primaryLabel={isEdit() ? t("ios.save") : t("ideas.saveBtn")}
      primaryTestID="ios-idea-submit-btn"
      onPrimary={() => submitFn?.()}
      isDirty={dirty()}
      discardTitle={t("ios.discardTitle")}
      discardLabel={t("ios.discardBtn")}
      keepEditingLabel={t("ios.keepEditing")}
      testID="ios-idea-composer-sheet"
    >
      <If when={state().open}>
        <IOSIdeaComposerBody
          onBindSubmit={(fn) => {
            submitFn = fn;
          }}
          onDirtyChange={(val) => dirty.set(val)}
        />
      </If>
    </IOSModalSheet>
  );
}

/** Native iOS Image Preview Sheet. */
export function IOSIdeaImagePreviewSheet() {
  const img = () => previewIdeaImage();
  return (
    <IOSModalSheet
      open={Boolean(img())}
      onOpenChange={(open) => {
        if (!open) openIdeaImagePreview(null);
      }}
      title={img()?.name || t("ideas.imagePreviewTitle")}
      cancelLabel={t("common.close")}
      testID="ios-idea-image-preview-sheet"
    >
      <If when={img()}>
        {(current) => (
          <View class="px-4">
            <View class="overflow-hidden rounded-(--radius-ios-group) bg-ios-grouped-surface">
              <Image
                src={current().dataUrl}
                style={{ width: "100%", height: 420, objectFit: "contain" }}
              />
            </View>
          </View>
        )}
      </If>
    </IOSModalSheet>
  );
}
