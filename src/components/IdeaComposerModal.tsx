import { Image, keymap, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import type {
  IdeaChecklistItem,
  IdeaImageAttachment,
  IdeaRecord,
} from "dayfold-native";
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
  saveLabelCommand,
  setIdeaComposerOpen,
  t,
} from "../store";
import {
  Button,
  Checkbox,
  colorMotion,
  ComposerInput,
  confirmAction,
  Dialog,
  focusRing,
  Icon,
  IconButton,
  Input,
  ProjectDot,
  resolveLabelColor,
  Select,
} from "../ui";

const NO_PROJECT_VALUE = "__none__";

export interface IdeaEditorPanelProps {
  /** Existing idea when editing; omit for quick capture. */
  existing?: IdeaRecord;
  /** `"inline"` renders inside the Ideas page top capture card; `"modal"` renders inside Dialog. */
  mode: "inline" | "modal";
  /** Prefix for testIDs to avoid collisions between inline & modal editors. */
  testIDPrefix?: string;
}

/**
 * Shared rich Idea editor supporting optional title, multi-line body,
 * interactive checklist items, image attachments, project, and labels.
 */
export function IdeaEditorPanel(props: IdeaEditorPanelProps) {
  const existing = props.existing;
  const prefix = props.testIDPrefix ?? (props.mode === "inline" ? "idea-inline" : "idea-modal");

  const title = signal<string>(existing?.title ?? "");
  const content = signal<string>(existing?.content ?? "");
  const projectId = signal<string>(existing?.projectId ?? NO_PROJECT_VALUE);
  const selectedLabelIds = signal<string[]>([...(existing?.labelIds ?? [])]);
  const checklist = signal<IdeaChecklistItem[]>(
    (existing?.checklist ?? []).map((item) => ({ ...item })),
  );
  const images = signal<IdeaImageAttachment[]>(
    (existing?.images ?? []).map((img) => ({ ...img })),
  );

  const showChecklistEditor = signal<boolean>((existing?.checklist?.length ?? 0) > 0);
  const newCheckText = signal<string>("");
  const addingLabel = signal<boolean>(false);
  const newLabelName = signal<string>("");
  const pickingImages = signal<boolean>(false);
  const error = signal<string | null>(null);

  const selectedProject = () =>
    projectId() === NO_PROJECT_VALUE ? undefined : projectById(projectId());

  const hasContent = () =>
    Boolean(
      title().trim() ||
        content().trim() ||
        checklist().some((c) => c.text.trim().length > 0) ||
        newCheckText().trim() ||
        images().length > 0,
    );

  const toggleLabel = (id: string) => {
    selectedLabelIds.update((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const commitNewLabel = () => {
    const trimmed = newLabelName().trim();
    if (!trimmed) {
      addingLabel.set(false);
      return;
    }
    const saved = saveLabelCommand(trimmed);
    if (saved) {
      selectedLabelIds.update((prev) =>
        prev.includes(saved.id) ? prev : [...prev, saved.id],
      );
      newLabelName.set("");
      addingLabel.set(false);
    }
  };

  const appendChecklistItem = () => {
    const trimmed = newCheckText().trim();
    if (!trimmed) return;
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
  };

  const toggleChecklistDraft = (id: string, checked: boolean) => {
    checklist.update((prev) =>
      prev.map((item) => (item.id === id ? { ...item, checked } : item)),
    );
  };

  const removeChecklistDraft = (id: string) => {
    checklist.update((prev) => prev.filter((item) => item.id !== id));
  };

  const handlePickImages = async () => {
    if (pickingImages()) return;
    pickingImages.set(true);
    try {
      const added = await pickIdeaImages(images().length);
      if (added.length > 0) {
        images.update((prev) => [...prev, ...added].slice(0, MAX_IDEA_IMAGES));
        error.set(null);
      }
    } finally {
      pickingImages.set(false);
    }
  };

  const removeImageDraft = (id: string) => {
    images.update((prev) => prev.filter((img) => img.id !== id));
  };

  const resetInlineDraft = () => {
    title.set("");
    content.set("");
    checklist.set([]);
    images.set([]);
    newCheckText.set("");
    showChecklistEditor.set(false);
    addingLabel.set(false);
    newLabelName.set("");
    error.set(null);
  };

  const submit = () => {
    // Include any pending checklist input line the user typed without pressing Enter.
    const pendingCheck = newCheckText().trim();
    const finalChecklist: IdeaChecklistItem[] = pendingCheck
      ? [
          ...checklist(),
          {
            id: `chk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            text: pendingCheck,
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
      return;
    }

    try {
      saveIdeaCommand(
        {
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
        },
        { closeModal: props.mode === "modal" },
      );
      if (props.mode === "inline") {
        resetInlineDraft();
      }
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
    }
  };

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
      deleteIdeaCommand(existing.id);
    }
  };

  if (props.mode === "modal") {
    keymap.bind("mod+enter", submit, { when: "always" });
  }

  return (
    <View class="gap-3">
      {/* Title + Body writing area */}
      <View class="gap-1.5">
        <ComposerInput
          roleStyle={props.mode === "modal" ? "title" : "activity"}
          autoFocus={props.mode === "modal"}
          accessibilityLabel={t("ideas.titlePlaceholder")}
          placeholder={t("ideas.titlePlaceholder")}
          value={title()}
          maxLength={140}
          testID={`${prefix}-title-input`}
          onChange={(val) => {
            title.set(val);
            error.set(null);
          }}
        />
        <ComposerInput
          roleStyle="body"
          multiline
          accessibilityLabel={t("ideas.contentPlaceholder")}
          placeholder={t("ideas.contentPlaceholder")}
          value={content()}
          maxLength={4000}
          testID={`${prefix}-content-input`}
          onChange={(val) => {
            content.set(val);
            error.set(null);
          }}
        />
      </View>

      {/* Checklist section */}
      <If when={showChecklistEditor() || checklist().length > 0}>
        <View
          testID={`${prefix}-checklist-section`}
          class="gap-1.5 rounded-(--radius) border border-border-subtle bg-surface-subtle p-2.5"
        >
          <Each of={checklist()} key={(it) => it.id}>
            {(item) => (
              <View class="flex-row items-center justify-between gap-2">
                <Checkbox
                  checked={item().checked}
                  label={item().text}
                  class="flex-1"
                  onChange={(checked) => toggleChecklistDraft(item().id, checked)}
                />
                <IconButton
                  icon="close"
                  size="xs"
                  accessibilityLabel={t("ideas.checklistRemove")}
                  onPress={() => removeChecklistDraft(item().id)}
                />
              </View>
            )}
          </Each>

          <View class="flex-row items-center gap-1.5 pt-0.5">
            <View class="flex-1 min-w-0">
              <Input
                size="sm"
                accessibilityLabel={t("ideas.addChecklistItem")}
                placeholder={t("ideas.checklistPlaceholder")}
                value={newCheckText()}
                maxLength={200}
                testID={`${prefix}-checklist-input`}
                onChange={(val) => {
                  newCheckText.set(val);
                  error.set(null);
                }}
                onSubmit={appendChecklistItem}
              />
            </View>
            <Button
              variant="secondary"
              size="xs"
              icon="plus"
              label={t("ideas.addChecklistItem")}
              testID={`${prefix}-checklist-add-btn`}
              disabled={!newCheckText().trim()}
              onPress={appendChecklistItem}
            />
          </View>
        </View>
      </If>

      {/* Attached images strip */}
      <If when={images().length > 0}>
        <View
          testID={`${prefix}-images-strip`}
          class="flex-row flex-wrap items-center gap-2"
        >
          <Each of={images()} key={(img) => img.id}>
            {(img) => (
              <View class="relative h-18 w-22 overflow-hidden rounded-(--radius-sm) border border-border-line bg-surface-subtle">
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
                <View class="absolute right-1 top-1 rounded-(--radius-full) bg-popover/90">
                  <IconButton
                    icon="close"
                    size="xs"
                    accessibilityLabel={t("ideas.removeImage")}
                    testID={`${prefix}-remove-img-${img().id}`}
                    onPress={() => removeImageDraft(img().id)}
                  />
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>

      {/* Validation error */}
      <If when={error()}>
        <Text class="text-xs leading-4 text-destructive">{error()!}</Text>
      </If>

      {/* Labels row (optional quick toggles) */}
      <If when={labels().length > 0 || addingLabel()}>
        <View class="flex-row flex-wrap items-center gap-1.5">
          <Each of={labels()} key={(l) => l.id}>
            {(lbl) => {
              const active = () => selectedLabelIds().includes(lbl().id);
              return (
                <BaseButton
                  accessibilityLabel={lbl().name}
                  accessibilityState={{ selected: active() }}
                  testID={`${prefix}-label-${lbl().name}`}
                  onPress={() => toggleLabel(lbl().id)}
                  class={`flex-row items-center gap-1 rounded-(--radius-full) border px-2 py-0.5 ${
                    active()
                      ? "border-ring bg-surface-selected"
                      : "border-border-subtle bg-surface-subtle hover:bg-surface-hover"
                  } ${colorMotion} ${focusRing}`}
                >
                  <View
                    class="size-1.5 rounded-(--radius-full)"
                    style={{
                      backgroundColor: resolveLabelColor(lbl().colorIndex),
                    }}
                  />
                  <Text
                    class={`text-xs leading-4 ${
                      active()
                        ? "font-medium text-foreground"
                        : "text-text-secondary"
                    }`}
                  >
                    {lbl().name}
                  </Text>
                </BaseButton>
              );
            }}
          </Each>

          <If
            when={addingLabel()}
            else={
              <Button
                variant="ghost"
                size="xs"
                icon="plus"
                accessibilityLabel={t("issue.addLabel")}
                onPress={() => addingLabel.set(true)}
              />
            }
          >
            <View class="flex-row items-center gap-1">
              <View class="w-28">
                <Input
                  size="sm"
                  autoFocus
                  accessibilityLabel={t("issue.newLabelPlaceholder")}
                  placeholder={t("issue.newLabelPlaceholder")}
                  value={newLabelName()}
                  maxLength={24}
                  onChange={newLabelName.set}
                  onSubmit={commitNewLabel}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      addingLabel.set(false);
                      newLabelName.set("");
                    }
                  }}
                />
              </View>
              <Button
                variant="secondary"
                size="xs"
                label={t("issue.createLabel")}
                onPress={commitNewLabel}
              />
            </View>
          </If>
        </View>
      </If>

      {/* Bottom metadata & actions toolbar */}
      <View class="flex-row flex-wrap items-center justify-between gap-2 border-t border-border-line pt-3">
        <View class="flex-row flex-wrap items-center gap-1.5">
          <Select
            variant="pill"
            accessibilityLabel={t("issue.propProject")}
            value={projectId()}
            onChange={projectId.set}
            leading={
              selectedProject() ? (
                <ProjectDot
                  colorHex={selectedProject()!.colorHex}
                  colorIndex={selectedProject()!.colorIndex}
                  size="xs"
                />
              ) : (
                <Icon name="folder" size="xs" tone="muted" />
              )
            }
            items={[
              { value: NO_PROJECT_VALUE, title: t("ideas.noProject") },
              ...projects().map((p) => ({ value: p.id, title: p.name })),
            ]}
          />

          <IconButton
            icon="list-checks"
            size="sm"
            selected={showChecklistEditor() || checklist().length > 0}
            accessibilityLabel={t("ideas.addChecklistItem")}
            tooltip={t("ideas.addChecklistItem")}
            testID={`${prefix}-toggle-checklist`}
            onPress={() => showChecklistEditor.update((v) => !v)}
          />

          <IconButton
            icon="image-plus"
            size="sm"
            disabled={pickingImages() || images().length >= MAX_IDEA_IMAGES}
            accessibilityLabel={t("ideas.addImages")}
            tooltip={t("ideas.addImages")}
            testID={`${prefix}-pick-images`}
            onPress={() => {
              void handlePickImages();
            }}
          />

          <If when={existing}>
            {(cur) => (
              <View class="flex-row items-center gap-1">
                <If when={cur().status !== "converted"}>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="arrow-up-right"
                    label={t("ideas.convertToIssue")}
                    testID={`${prefix}-convert-btn`}
                    onPress={() => openConvertIdeaToIssueModal(cur().id)}
                  />
                </If>
                <Button
                  variant="ghost"
                  size="sm"
                  icon="trash"
                  label={t("issueComposer.delete")}
                  onPress={() => {
                    void handleDelete();
                  }}
                />
              </View>
            )}
          </If>
        </View>

        <View class="flex-row items-center gap-2">
          <If when={props.mode === "modal"}>
            <Button
              variant="outline"
              size="sm"
              label={t("common.cancel")}
              onPress={() => setIdeaComposerOpen(false)}
            />
          </If>
          <Button
            variant="primary"
            size="sm"
            label={existing ? t("ideas.saveChanges") : t("ideas.saveBtn")}
            disabled={!hasContent()}
            testID={`${prefix}-submit-btn`}
            onPress={submit}
          />
        </View>
      </View>
    </View>
  );
}

/** Quick-Capture & Edit Idea Dialog (triggered by `N`, macOS Tray, or card edit). */
export function IdeaComposerModal() {
  const state = () => ideaComposer();
  const existing = () => (state().editingId ? ideaById(state().editingId) : undefined);

  return (
    <Dialog
      open={state().open}
      onOpenChange={setIdeaComposerOpen}
      title={existing() ? t("ideas.editTitle") : t("ideas.quickCaptureTitle")}
      size="lg"
      testID="idea-composer-dialog"
      autoFocus={false}
    >
      <If when={state().open}>
        <IdeaEditorPanel
          mode="modal"
          existing={existing()}
          testIDPrefix="idea-modal"
        />
      </If>
    </Dialog>
  );
}

/** Full-size image attachment preview dialog. */
export function IdeaImagePreviewModal() {
  const img = () => previewIdeaImage();

  return (
    <Dialog
      open={Boolean(img())}
      onOpenChange={(open) => {
        if (!open) openIdeaImagePreview(null);
      }}
      title={img()?.name || t("ideas.imagePreviewTitle")}
      size="lg"
      testID="idea-image-preview-dialog"
    >
      <If when={img()}>
        {(current) => (
          <View class="items-center justify-center overflow-hidden rounded-(--radius) bg-surface-subtle">
            <Image
              src={current().dataUrl}
              style={{ width: "100%", height: 420, objectFit: "contain" }}
            />
          </View>
        )}
      </If>
    </Dialog>
  );
}
