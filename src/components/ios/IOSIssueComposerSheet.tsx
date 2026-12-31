import { cleanup, signal, Text, View, type InputRef } from "nsh";
import { Input as BaseInput } from "nsh/base";
import type {
  GitLabDuplicateMatch,
  GitLabRemoteIssueSnapshot,
} from "dayfold-native";
import {
  openExistingDuplicateIssue,
  previewGitLabIssueUrlCommand,
  snapshotToLinkInput,
  type ParsedGitLabError,
} from "../../gitlab";
import {
  activeCycle,
  currentObjectId,
  currentPage,
  currentWorkScope,
  cycleById,
  cycles,
  deleteIssueCommand,
  issueById,
  issueComposer,
  labels,
  priorityLabel,
  projectById,
  projects,
  saveIssueCommand,
  setIssueComposerOpen,
  STATUS_ORDER,
  statusLabel,
  t,
} from "../../store";
import {
  animateLayout,
  confirmAction,
  Icon,
  PriorityBars,
  ProjectDot,
  StatusGlyph,
} from "../../ui";
import { GitLabUrlPreviewPanel } from "../GitLabIssueContent";
import { notifyHaptic, selectionHaptic } from "../../ui/platform";
import {
  IOSGroupedRow,
  IOSGroupedSection,
  IOSInsetSeparator,
  IOSModalSheet,
  IOSPickerSheet,
  showIOSActionSheet,
} from "../../ui/ios";

function IOSIssueComposerContent(props: {
  onBindActions: (actions: {
    submit: () => void;
    isDirty: () => boolean;
    isSubmitting: () => boolean;
  }) => void;
}) {
  const state = issueComposer();
  const existing = state.editingId ? issueById(state.editingId) : undefined;
  const prefill = !existing ? state.prefill ?? null : null;

  const initialProjectId =
    existing?.projectId ??
    (prefill?.projectId && projectById(prefill.projectId)
      ? prefill.projectId
      : currentPage() === "project" && currentObjectId()
        ? currentObjectId()!
        : projects()[0]?.id ?? "");

  const initialCycleId =
    existing !== undefined
      ? existing.cycleId ?? "__backlog__"
      : currentPage() === "cycle" && currentObjectId()
        ? currentObjectId()!
        : currentWorkScope() === "backlog"
          ? "__backlog__"
          : activeCycle()?.id ?? "__backlog__";

  const initialTitle = existing?.title ?? prefill?.title ?? "";
  const initialDesc = existing?.description ?? prefill?.description ?? "";

  const projectId = signal<string>(initialProjectId);
  const title = signal<string>(initialTitle);
  const description = signal<string>(initialDesc);
  const status = signal<string>(existing?.status ?? state.defaultStatus ?? "todo");
  const priority = signal<number>(existing?.priority ?? 2);
  const cycleId = signal<string>(initialCycleId);
  const selectedLabelIds = signal<string[]>([
    ...(existing?.labelIds ?? prefill?.labelIds ?? []),
  ]);
  const error = signal<string | null>(null);
  const submitting = signal<boolean>(false);

  const projectPickerOpen = signal<boolean>(false);
  const cyclePickerOpen = signal<boolean>(false);

  // Optional Import from GitLab step (new issue only)
  const gitlabImportOpen = signal<boolean>(false);
  const gitlabUrl = signal<string>("");
  const gitlabFetching = signal<boolean>(false);
  const gitlabPreview = signal<GitLabRemoteIssueSnapshot | null>(null);
  const gitlabDuplicate = signal<GitLabDuplicateMatch | null>(null);
  const gitlabError = signal<ParsedGitLabError | null>(null);
  let gitlabFetchSeq = 0;

  cleanup(() => {
    gitlabFetchSeq += 1;
  });

  const handleFetchGitLab = async () => {
    const seq = ++gitlabFetchSeq;
    gitlabFetching.set(true);
    gitlabError.set(null);
    gitlabDuplicate.set(null);
    const res = await previewGitLabIssueUrlCommand(gitlabUrl());
    if (seq !== gitlabFetchSeq) return;
    gitlabFetching.set(false);
    gitlabPreview.set(res.snapshot);
    gitlabDuplicate.set(res.duplicate);
    gitlabError.set(res.error);
    if (res.snapshot && !res.duplicate) {
      title.set(res.snapshot.remoteTitle);
      error.set(null);
      notifyHaptic("success");
    } else if (res.error) {
      notifyHaptic("error");
    }
  };

  let descRef: InputRef | undefined;

  const selectedProject = () => projectById(projectId());
  const selectedCycle = () =>
    cycleId() === "__backlog__" ? undefined : cycleById(cycleId());

  const isDirty = () =>
    title() !== initialTitle || description() !== initialDesc;

  const submit = () => {
    if (submitting()) return;
    const trimmed = title().trim();
    if (!trimmed) {
      error.set(t("issueComposer.titleRequired"));
      notifyHaptic("error");
      return;
    }
    if (!projectId()) {
      error.set(t("issueComposer.projectRequired"));
      notifyHaptic("error");
      return;
    }
    submitting.set(true);
    try {
      const snap = !existing ? gitlabPreview() : null;
      if (snap && gitlabDuplicate()) {
        submitting.set(false);
        return;
      }
      saveIssueCommand(
        {
          id: existing?.id ?? null,
          title: trimmed,
          description: description(),
          projectId: projectId(),
          cycleId: cycleId() === "__backlog__" ? null : cycleId(),
          status: status(),
          priority: priority(),
          labelIds: selectedLabelIds(),
        },
        snap ? snapshotToLinkInput(snap) : null,
      );
      notifyHaptic("success");
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
      notifyHaptic("error");
    } finally {
      submitting.set(false);
    }
  };

  props.onBindActions({
    submit,
    isDirty,
    isSubmitting: () => submitting(),
  });

  const pickStatus = async () => {
    const chosen = await showIOSActionSheet({
      title: t("issue.propStatus"),
      cancelLabel: t("common.cancel"),
      items: STATUS_ORDER.map((s) => ({
        id: s,
        label: status() === s ? `${statusLabel(s)} ✓` : statusLabel(s),
      })),
    });
    if (chosen) {
      selectionHaptic();
      status.set(chosen);
    }
  };

  const pickPriority = async () => {
    const chosen = await showIOSActionSheet({
      title: t("issue.propPriority"),
      cancelLabel: t("common.cancel"),
      items: [3, 2, 1].map((p) => ({
        id: String(p),
        label: priority() === p ? `${priorityLabel(p)} ✓` : priorityLabel(p),
      })),
    });
    if (chosen) {
      selectionHaptic();
      priority.set(Number(chosen) || 2);
    }
  };

  const pickLabel = async () => {
    if (labels().length === 0) return;
    const chosen = await showIOSActionSheet({
      title: t("issue.propLabels"),
      cancelLabel: t("common.cancel"),
      items: labels().map((l) => ({
        id: l.id,
        label: selectedLabelIds().includes(l.id) ? `${l.name} ✓` : l.name,
      })),
    });
    if (chosen) {
      selectionHaptic();
      selectedLabelIds.update((prev) =>
        prev.includes(chosen)
          ? prev.filter((id) => id !== chosen)
          : [...prev, chosen],
      );
    }
  };

  const selectedLabelsText = () => {
    const names = selectedLabelIds()
      .map((id) => labels().find((l) => l.id === id)?.name)
      .filter((n): n is string => Boolean(n));
    return names.length > 0 ? names.join(", ") : t("issue.labelsEmpty");
  };

  const handleDelete = async () => {
    if (!existing) return;
    const ok = await confirmAction({
      title: t("issue.deleteConfirmTitle", { id: existing.identifier }),
      description: t("issue.deleteConfirmDesc"),
      confirmLabel: t("issueComposer.delete"),
      cancelLabel: t("common.cancel"),
      destructive: true,
    });
    if (ok) {
      notifyHaptic("warning");
      deleteIssueCommand(existing.id);
    }
  };

  return (
    <View class="gap-5">
      {/* Optional Import from GitLab step (new issue only) */}
      <If when={!existing}>
        <IOSGroupedSection elevated>
          <IOSGroupedRow
            label={
              gitlabImportOpen()
                ? t("gitlab.cancelImport")
                : t("gitlab.importFromGitLab")
            }
            labelTone="action"
            value={
              gitlabPreview() ? `#${gitlabPreview()!.iid}` : undefined
            }
            leading={<Icon name="git-branch" size="sm" tone="action" />}
            separator={gitlabImportOpen()}
            testID="composer-import-gitlab-btn"
            onPress={() => {
              selectionHaptic();
              animateLayout();
              gitlabImportOpen.update((v) => !v);
            }}
          />
          <If when={gitlabImportOpen()}>
            <View class="p-3.5">
              <GitLabUrlPreviewPanel
                url={gitlabUrl()}
                onUrlChange={(val) => {
                  gitlabUrl.set(val);
                  gitlabError.set(null);
                }}
                fetching={gitlabFetching()}
                preview={gitlabPreview()}
                duplicate={gitlabDuplicate()}
                error={gitlabError()}
                onFetch={() => {
                  void handleFetchGitLab();
                }}
                onOpenDuplicate={(dupIssueId) => {
                  setIssueComposerOpen(false);
                  openExistingDuplicateIssue(dupIssueId);
                }}
              />
            </View>
          </If>
        </IOSGroupedSection>
      </If>

      {/* Section 1: Title & Description grouped writing surface */}
      <IOSGroupedSection elevated>
        <View class="px-4 py-3">
          <BaseInput
            value={title()}
            onChange={({ value }) => {
              title.set(value);
              if (value.trim()) error.set(null);
            }}
            onSubmit={() => descRef?.focus()}
            autoFocus={!existing}
            maxLength={120}
            returnKeyType="next"
            placeholder={t("issueComposer.titlePlaceholder")}
            accessibilityLabel={t("issueComposer.titlePlaceholder")}
            testID="issue-title-input"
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
              descRef = r;
            }}
            value={description()}
            onChange={({ value }) => description.set(value)}
            multiline
            placeholder={t("issueComposer.descPlaceholder")}
            accessibilityLabel={t("issueComposer.descPlaceholder")}
            testID="issue-desc-input"
            class="min-h-[88px] w-full bg-transparent p-0 text-[16px] leading-[22px] text-ios-label placeholder:text-ios-label-tertiary"
          />
        </View>
      </IOSGroupedSection>

      {/* Section 2: Inset Grouped Properties (Project, Status, Priority, Cycle) */}
      <IOSGroupedSection elevated>
        <IOSGroupedRow
          label={t("issue.propProject")}
          value={selectedProject()?.name ?? t("ios.selectProject")}
          leading={
            selectedProject() ? (
              <ProjectDot
                colorHex={selectedProject()!.colorHex}
                colorIndex={selectedProject()!.colorIndex}
                size="sm"
              />
            ) : undefined
          }
          chevron
          separator
          onPress={() => projectPickerOpen.set(true)}
        />

        <IOSGroupedRow
          label={t("issue.propStatus")}
          value={statusLabel(status())}
          leading={<StatusGlyph status={status()} size="sm" />}
          chevron
          separator
          onPress={() => {
            void pickStatus();
          }}
        />

        <IOSGroupedRow
          label={t("issue.propPriority")}
          value={priorityLabel(priority())}
          leading={
            <PriorityBars
              priority={priority()}
              label={priorityLabel(priority())}
            />
          }
          chevron
          separator
          onPress={() => {
            void pickPriority();
          }}
        />

        <IOSGroupedRow
          label={t("issue.propCycle")}
          value={selectedCycle()?.name ?? t("work.scopeBacklog")}
          leading={<Icon name="repeat-2" size="sm" tone="muted" />}
          chevron
          separator
          onPress={() => cyclePickerOpen.set(true)}
        />

        <IOSGroupedRow
          label={t("issue.propLabels")}
          value={selectedLabelsText()}
          leading={<Icon name="tag" size="sm" tone="muted" />}
          chevron
          onPress={() => {
            void pickLabel();
          }}
        />
      </IOSGroupedSection>

      {/* Destructive Delete Row when editing */}
      <If when={existing !== undefined}>
        <IOSGroupedSection elevated>
          <IOSGroupedRow
            label={t("issueComposer.delete")}
            labelTone="destructive"
            leading={<Icon name="trash" size="sm" tone="destructive" />}
            onPress={() => {
              void handleDelete();
            }}
          />
        </IOSGroupedSection>
      </If>

      {/* Pickers */}
      <IOSPickerSheet
        open={projectPickerOpen()}
        onOpenChange={projectPickerOpen.set}
        title={t("ios.selectProject")}
        cancelLabel={t("common.cancel")}
        value={projectId()}
        options={projects().map((p) => ({
          value: p.id,
          title: p.name,
          subtitle: p.code,
          leading: (
            <ProjectDot
              colorHex={p.colorHex}
              colorIndex={p.colorIndex}
              size="sm"
            />
          ),
        }))}
        onSelect={(val) => projectId.set(val)}
      />

      <IOSPickerSheet
        open={cyclePickerOpen()}
        onOpenChange={cyclePickerOpen.set}
        title={t("ios.selectCycle")}
        cancelLabel={t("common.cancel")}
        value={cycleId()}
        options={[
          { value: "__backlog__", title: t("work.scopeBacklog") },
          ...cycles().map((c) => ({
            value: c.id,
            title: c.name,
            subtitle: `${c.startDate} – ${c.endDate}`,
          })),
        ]}
        onSelect={(val) => cycleId.set(val)}
      />
    </View>
  );
}

/** Native iOS pageSheet / formSheet for creating or editing an Issue. */
export function IOSIssueComposerSheet() {
  const open = () => issueComposer().open;
  const existing = () =>
    issueComposer().editingId ? issueById(issueComposer().editingId) : undefined;

  const actionsRef = signal<{
    submit: () => void;
    isDirty: () => boolean;
    isSubmitting: () => boolean;
  } | null>(null);

  return (
    <IOSModalSheet
      open={open()}
      onOpenChange={(next) => {
        if (!next) actionsRef.set(null);
        setIssueComposerOpen(next);
      }}
      title={
        existing()
          ? t("issueComposer.editTitle", { id: existing()!.identifier })
          : t("issueComposer.newTitle")
      }
      cancelLabel={t("common.cancel")}
      primaryLabel={existing() ? t("ios.save") : t("ios.create")}
      primaryDisabled={actionsRef()?.isSubmitting() ?? false}
      primaryTestID="issue-submit-btn"
      onPrimary={() => actionsRef()?.submit()}
      isDirty={open() ? (actionsRef()?.isDirty() ?? false) : false}
      discardTitle={t("ios.discardTitle")}
      discardLabel={t("ios.discardBtn")}
      keepEditingLabel={t("ios.keepEditing")}
      detents={["large"]}
      testID="issue-composer-dialog"
    >
      <If when={open()}>
        <IOSIssueComposerContent onBindActions={(actions) => actionsRef.set(actions)} />
      </If>
    </IOSModalSheet>
  );
}
