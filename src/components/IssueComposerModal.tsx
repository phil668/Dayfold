import { keymap, signal, Text, View } from "nsh";
import {
  activeCycle,
  currentObjectId,
  currentPage,
  currentWorkScope,
  cycles,
  deleteIssueCommand,
  issueById,
  issueComposer,
  priorityLabel,
  projectById,
  projects,
  saveIssueCommand,
  setIssueComposerOpen,
  statusLabel,
  t,
} from "../store";
import {
  Button,
  ComposerInput,
  confirmAction,
  Dialog,
  Icon,
  IconButton,
  PriorityBars,
  ProjectDot,
  Select,
  StatusGlyph,
} from "../ui";

function IssueComposerBody() {
  const state = issueComposer();
  const existing = state.editingId ? issueById(state.editingId) : undefined;

  const initialProjectId =
    existing?.projectId ??
    (currentPage() === "project" && currentObjectId()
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
  const title = signal<string>(existing?.title ?? "");
  const description = signal<string>(existing?.description ?? "");
  const status = signal<string>(existing?.status ?? state.defaultStatus ?? "todo");
  const priority = signal<string>(String(existing?.priority ?? 2));
  const cycleId = signal<string>(initialCycleId);
  const error = signal<string | null>(null);

  const selectedProject = () => projectById(projectId());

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
      saveIssueCommand({
        id: existing?.id ?? null,
        title: trimmed,
        description: description(),
        projectId: projectId(),
        cycleId: cycleId() === "__backlog__" ? null : cycleId(),
        status: status(),
        priority: Number(priority()) || 2,
        labelIds: existing?.labelIds ?? null,
      });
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
        <IconButton
          icon="close"
          size="sm"
          accessibilityLabel={t("common.close")}
          onPress={() => setIssueComposerOpen(false)}
        />
      </View>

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
              { value: "in_progress", title: statusLabel("in_progress") },
              { value: "todo", title: statusLabel("todo") },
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
