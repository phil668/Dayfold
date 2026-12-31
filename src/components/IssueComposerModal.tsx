import { cleanup, keymap, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import type {
  GitLabDuplicateMatch,
  GitLabRemoteIssueSnapshot,
} from "dayfold-native";
import {
  openExistingDuplicateIssue,
  previewGitLabIssueUrlCommand,
  snapshotToLinkInput,
  type ParsedGitLabError,
} from "../gitlab";
import {
  activeCycle,
  currentObjectId,
  currentPage,
  currentWorkScope,
  cycles,
  deleteIssueCommand,
  issueById,
  issueComposer,
  labels,
  priorityLabel,
  projectById,
  projects,
  saveIssueCommand,
  saveLabelCommand,
  setIssueComposerOpen,
  statusLabel,
  t,
} from "../store";
import {
  animateLayout,
  Button,
  colorMotion,
  ComposerInput,
  confirmAction,
  Dialog,
  focusRing,
  Icon,
  IconButton,
  Input,
  PriorityBars,
  ProjectDot,
  resolveLabelColor,
  Select,
  StatusGlyph,
} from "../ui";
import { GitLabUrlPreviewPanel } from "./GitLabIssueContent";

function IssueComposerBody() {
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

  const projectId = signal<string>(initialProjectId);
  const title = signal<string>(existing?.title ?? prefill?.title ?? "");
  const description = signal<string>(existing?.description ?? prefill?.description ?? "");
  const status = signal<string>(existing?.status ?? state.defaultStatus ?? "todo");
  const priority = signal<string>(String(existing?.priority ?? 2));
  const cycleId = signal<string>(initialCycleId);
  const selectedLabelIds = signal<string[]>([
    ...(existing?.labelIds ?? prefill?.labelIds ?? []),
  ]);
  const addingLabel = signal<boolean>(false);
  const newLabelName = signal<string>("");
  const error = signal<string | null>(null);

  // Optional "Import from GitLab" draft state (for new issues only)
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
      // Prefill local title with raw GitLab title (user can freely rename; local notes remain separate).
      if (!title().trim() || title() === gitlabPreview()?.remoteTitle) {
        title.set(res.snapshot.remoteTitle);
        error.set(null);
      } else {
        title.set(res.snapshot.remoteTitle);
        error.set(null);
      }
    }
  };

  const selectedProject = () => projectById(projectId());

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

  const submit = () => {
    const trimmed = title().trim();
    if (!trimmed) {
      error.set(t("issueComposer.titleRequired"));
      return;
    }
    if (!projectId()) {
      error.set(t("issueComposer.projectRequired"));
      return;
    }
    try {
      const snap = !existing ? gitlabPreview() : null;
      if (snap && gitlabDuplicate()) {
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
          priority: Number(priority()) || 2,
          labelIds: selectedLabelIds(),
        },
        snap ? snapshotToLinkInput(snap) : null,
      );
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
    }
  };

  keymap.bind("mod+enter", submit, { when: "always" });

  const handleDelete = async () => {
    if (!existing) return;
    const ok = await confirmAction({
      title: t("issue.deleteConfirmTitle", { id: existing.identifier }),
      description: t("issue.deleteConfirmDesc"),
      confirmLabel: t("issueComposer.delete"),
      cancelLabel: t("common.cancel"),
      destructive: true,
    });
    if (ok) deleteIssueCommand(existing.id);
  };

  return (
    <View class="gap-4">
      {/* Compact Linear Header: Project selector > New/Edit Issue + Close */}
      <View class="flex-row items-center gap-2">
        <Select
          variant="inline"
          accessibilityLabel={t("issue.propProject")}
          value={projectId()}
          onChange={(val) => projectId.set(val)}
          showChevron
          leading={
            selectedProject() ? (
              <ProjectDot
                colorHex={selectedProject()!.colorHex}
                colorIndex={selectedProject()!.colorIndex}
                size="sm"
              />
            ) : undefined
          }
          items={projects().map((p) => ({ value: p.id, title: p.name }))}
        />
        <Icon name="chevron-right" size="xs" tone="muted" />
        <Text class="flex-1 text-xs text-muted-foreground">
          {existing
            ? t("issueComposer.editTitle", { id: existing.identifier })
            : t("issueComposer.newTitle")}
        </Text>
        <If when={!existing}>
          <Button
            variant={gitlabImportOpen() ? "secondary" : "ghost"}
            size="xs"
            icon="git-branch"
            label={
              gitlabImportOpen()
                ? t("gitlab.cancelImport")
                : t("gitlab.importFromGitLab")
            }
            testID="composer-import-gitlab-btn"
            onPress={() => {
              animateLayout();
              gitlabImportOpen.update((v) => !v);
            }}
          />
        </If>
        <IconButton
          icon="close"
          size="sm"
          accessibilityLabel={t("common.close")}
          onPress={() => setIssueComposerOpen(false)}
        />
      </View>

      {/* Optional Import from GitLab panel */}
      <If when={!existing && gitlabImportOpen()}>
        <View class="rounded-(--radius) border border-border-line bg-surface-subtle p-3">
          <GitLabUrlPreviewPanel
            compact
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

      {/* Borderless Title & Description Writing Canvas */}
      <View class="gap-2 py-1">
        <ComposerInput
          roleStyle="title"
          autoFocus
          accessibilityLabel={t("issueComposer.titlePlaceholder")}
          placeholder={t("issueComposer.titlePlaceholder")}
          value={title()}
          invalid={Boolean(error())}
          maxLength={120}
          testID="issue-title-input"
          onChange={(val) => {
            title.set(val);
            if (val.trim()) error.set(null);
          }}
          onSubmit={submit}
        />
        <If when={error()}>
          <Text class="text-xs text-destructive">{error()}</Text>
        </If>
        <ComposerInput
          roleStyle="body"
          multiline
          accessibilityLabel={t("issueComposer.descPlaceholder")}
          placeholder={t("issueComposer.descPlaceholder")}
          value={description()}
          testID="issue-desc-input"
          onChange={(val) => description.set(val)}
        />
      </View>

      {/* Labels multi-select strip (default Bug / Feature + inline quick-create) */}
      <View class="flex-row flex-wrap items-center gap-1.5">
        <View class="flex-row items-center gap-1 pr-1">
          <Icon name="tag" size="xs" tone="muted" />
          <Text class="text-xs text-muted-foreground">{t("issue.propLabels")}</Text>
        </View>
        <Each of={labels()} key={(l) => l.id}>
          {(lbl) => {
            const active = () => selectedLabelIds().includes(lbl().id);
            const dot = () => resolveLabelColor(lbl().colorIndex);
            return (
              <BaseButton
                accessibilityLabel={lbl().name}
                testID={`composer-label-${lbl().name}`}
                onPress={() => toggleLabel(lbl().id)}
                class={`min-h-7 flex-row items-center gap-1.5 rounded-(--radius-full) border px-2.5 py-0.5 ${
                  active()
                    ? "border-ring bg-surface-selected"
                    : "border-border-subtle bg-surface-subtle hover:bg-surface-hover"
                } ${colorMotion} ${focusRing}`}
              >
                <View
                  class="size-2 rounded-(--radius-full)"
                  style={{ backgroundColor: dot() }}
                />
                <Text
                  class={`text-xs leading-4 ${
                    active() ? "font-semibold text-foreground" : "text-text-secondary"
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
              label={t("issue.addLabel")}
              testID="composer-add-label-btn"
              onPress={() => addingLabel.set(true)}
            />
          }
        >
          <View class="flex-row items-center gap-1">
            <Input
              autoFocus
              size="sm"
              class="w-32"
              placeholder={t("issue.newLabelPlaceholder")}
              accessibilityLabel={t("issue.newLabelPlaceholder")}
              value={newLabelName()}
              testID="composer-new-label-input"
              onChange={(val) => newLabelName.set(val)}
              onSubmit={commitNewLabel}
            />
            <Button
              variant="outline"
              size="xs"
              label={t("issue.createLabel")}
              testID="composer-create-label-btn"
              onPress={commitNewLabel}
            />
          </View>
        </If>
      </View>

      {/* Compact Pill Options + Primary Commit */}
      <View class="flex-row flex-wrap items-center justify-between gap-3 border-t border-border-line pt-3.5">
        <View class="flex-row flex-wrap items-center gap-1.5">
          <Select
            variant="pill"
            accessibilityLabel={t("issue.propStatus")}
            value={status()}
            onChange={(val) => status.set(val)}
            leading={<StatusGlyph status={status()} size="xs" />}
            items={[
              { value: "todo", title: statusLabel("todo") },
              { value: "in_progress", title: statusLabel("in_progress") },
              { value: "done", title: statusLabel("done") },
            ]}
          />

          <Select
            variant="pill"
            accessibilityLabel={t("issue.propPriority")}
            value={priority()}
            onChange={(val) => priority.set(val)}
            leading={
              <PriorityBars
                priority={Number(priority())}
                label={priorityLabel(Number(priority()))}
              />
            }
            items={[
              { value: "3", title: priorityLabel(3) },
              { value: "2", title: priorityLabel(2) },
              { value: "1", title: priorityLabel(1) },
            ]}
          />

          <Select
            variant="pill"
            accessibilityLabel={t("issue.propCycle")}
            value={cycleId()}
            onChange={(val) => cycleId.set(val)}
            leading={<Icon name="repeat-2" size="xs" tone="muted" />}
            items={[
              { value: "__backlog__", title: t("work.scopeBacklog") },
              ...cycles().map((c) => ({ value: c.id, title: c.name })),
            ]}
          />
        </View>

        <View class="flex-row items-center gap-2 ml-auto">
          <If when={existing !== undefined}>
            <Button
              variant="danger"
              size="sm"
              icon="trash"
              label={t("issueComposer.delete")}
              onPress={handleDelete}
            />
          </If>
          <Button
            variant="primary"
            size="sm"
            label={
              existing
                ? t("issueComposer.saveChanges")
                : t("issueComposer.create")
            }
            disabled={Boolean(!existing && gitlabDuplicate())}
            testID="issue-submit-btn"
            onPress={submit}
          />
        </View>
      </View>
    </View>
  );
}

/** Lightweight Linear-inspired Issue creation & editing composer (`C`). */
export function IssueComposerModal() {
  const open = () => issueComposer().open;
  const isEdit = () => Boolean(issueComposer().editingId);

  return (
    <Dialog
      open={open()}
      onOpenChange={setIssueComposerOpen}
      title={isEdit() ? t("issue.edit") : t("issueComposer.newTitle")}
      size="lg"
      customHeader
      autoFocus={false}
      testID="issue-composer-dialog"
    >
      <If when={open()}>
        <IssueComposerBody />
      </If>
    </Dialog>
  );
}
