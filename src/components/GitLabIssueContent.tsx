import { cleanup, effect, Image, Scroll, signal, Text, View } from "nsh";
import type {
  GitLabDuplicateMatch,
  GitLabIssueLinkRecord,
  GitLabRemoteIssueSnapshot,
} from "dayfold-native";
import {
  copyGitLabLinkCommand,
  formatGitLabTimestamp,
  gitlabLinkForIssue,
  gitlabLinkModal,
  gitlabMediaPreview,
  gitlabRefreshErrorForIssue,
  isGitLabConnected,
  isRefreshingGitLabIssue,
  linkExistingIssueToGitLabCommand,
  loadGitLabLinkForIssue,
  openExistingDuplicateIssue,
  openGitLabSettingsEntry,
  openSafeExternalUrl,
  previewGitLabIssueUrlCommand,
  refreshGitLabIssueCommand,
  setGitLabLinkModalOpen,
  setGitLabMediaPreview,
  unlinkGitLabIssueCommand,
  type ParsedGitLabError,
} from "../gitlab";
import { formatLastSyncedLabel, issueById, t } from "../store";
import { Badge, Button, confirmAction, Dialog, Icon, Input, isMobileUI } from "../ui";
import { MarkdownView } from "../ui/MarkdownView";
import { notifyHaptic } from "../ui/platform";

export interface GitLabIssueContentProps {
  /** Local Dayfold issue UUID. */
  issueId: string;
  /** Platform visual presentation (`desktop` or `ios`). */
  variant?: "desktop" | "ios";
}

/**
 * Shared read-only GitLab Issue source section displayed inside desktop `IssueDetailView`
 * and iOS `IOSIssueDetailView`. Keeps GitLab original title/body strictly separate from
 * local task notes and work logs.
 */
export function GitLabIssueContent(props: GitLabIssueContentProps) {
  const showRaw = signal<boolean>(false);
  const variant = () => props.variant ?? (isMobileUI() ? "ios" : "desktop");

  // Load full GitLab link snapshot (with description_md) on demand whenever issueId changes.
  effect(() => {
    const id = props.issueId;
    if (id) {
      queueMicrotask(() => {
        showRaw.set(false);
        loadGitLabLinkForIssue(id);
      });
    }
  });

  const link = () => gitlabLinkForIssue(props.issueId);
  const refreshing = () => isRefreshingGitLabIssue(props.issueId);
  const refreshError = () => gitlabRefreshErrorForIssue(props.issueId);

  const handleRefresh = async () => {
    const ok = await refreshGitLabIssueCommand(props.issueId);
    if (variant() === "ios") {
      notifyHaptic(ok ? "success" : "error");
    }
  };

  const handleUnlink = async (cur: GitLabIssueLinkRecord) => {
    const ok = await confirmAction({
      title: t("gitlab.unlinkConfirmTitle", { iid: cur.iid }),
      description: t("gitlab.unlinkConfirmDesc"),
      confirmLabel: t("gitlab.unlinkBtn"),
      cancelLabel: t("common.cancel"),
      destructive: true,
    });
    if (ok) {
      unlinkGitLabIssueCommand(cur.issueId);
    }
  };

  const cardClass = () =>
    variant() === "ios"
      ? "mx-4 overflow-hidden rounded-(--radius-ios-group) bg-ios-grouped-surface p-4 gap-3.5"
      : "overflow-hidden rounded-(--radius-lg) border border-border-line bg-surface-subtle p-4 gap-3.5";

  return (
    <If when={link()}>
      {(cur) => {
        const isClosed = () => cur().remoteState.toLowerCase() === "closed";
        const syncedLabel = () => formatLastSyncedLabel();

        return (
          <View testID="gitlab-issue-content" class={cardClass()}>
            {/* Source Header: GitLab badge, project path #iid, state pill, actions */}
            <View class="w-full min-w-0 gap-2.5">
              <If
                when={variant() === "ios"}
                else={
                  <View class="w-full min-w-0 flex-row flex-wrap items-center justify-between gap-2">
                    <View class="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
                      <View class="flex-row items-center gap-1.5">
                        <Icon name="git-branch" size="xs" tone="action" />
                        <Text class="text-xs font-semibold text-action">
                          {t("gitlab.sourceSection")}
                        </Text>
                      </View>
                      <Text
                        testID="gitlab-project-path"
                        class="select-text font-mono text-xs text-muted-foreground"
                      >
                        {`${cur().projectPath} #${cur().iid}`}
                      </Text>
                      <Badge
                        label={
                          isClosed()
                            ? t("gitlab.stateClosed")
                            : t("gitlab.stateOpened")
                        }
                        tone={isClosed() ? "neutral" : "success"}
                      />
                    </View>

                    {/* Desktop compact single-row actions */}
                    <View class="min-w-0 flex-row flex-wrap items-center gap-1">
                      <Button
                        variant="outline"
                        size="xs"
                        icon="refresh-cw"
                        label={
                          refreshing()
                            ? t("gitlab.refreshingBtn")
                            : t("gitlab.refreshBtn")
                        }
                        disabled={refreshing()}
                        testID="gitlab-refresh-btn"
                        onPress={() => {
                          void handleRefresh();
                        }}
                      />
                      <Button
                        variant="ghost"
                        size="xs"
                        icon={showRaw() ? "file-text" : "code"}
                        label={
                          showRaw()
                            ? t("gitlab.viewRendered")
                            : t("gitlab.viewRaw")
                        }
                        testID="gitlab-toggle-raw-btn"
                        onPress={() => showRaw.update((v) => !v)}
                      />
                      <Button
                        variant="ghost"
                        size="xs"
                        icon="copy"
                        label={t("gitlab.copyLink")}
                        testID="gitlab-copy-link-btn"
                        onPress={() => {
                          void copyGitLabLinkCommand(cur().webUrl);
                        }}
                      />
                      <Button
                        variant="ghost"
                        size="xs"
                        icon="external-link"
                        label={t("gitlab.openInGitLab")}
                        testID="gitlab-open-external-btn"
                        onPress={() => {
                          void openSafeExternalUrl(cur().webUrl);
                        }}
                      />
                      <Button
                        variant="ghost"
                        size="xs"
                        icon="unlink"
                        label={t("gitlab.unlinkBtn")}
                        testID="gitlab-unlink-btn"
                        onPress={() => {
                          void handleUnlink(cur());
                        }}
                      />
                    </View>
                  </View>
                }
              >
                {/* iOS compact-safe vertical header + 2x2 full-width action grid (never overflows 375/390pt) */}
                <View class="w-full min-w-0 gap-2">
                  <View class="w-full flex-row items-center justify-between gap-2">
                    <View class="flex-row items-center gap-1.5">
                      <Icon name="git-branch" size="xs" tone="action" />
                      <Text class="text-xs font-semibold text-action">
                        {t("gitlab.sourceSection")}
                      </Text>
                    </View>
                    <Badge
                      label={
                        isClosed()
                          ? t("gitlab.stateClosed")
                          : t("gitlab.stateOpened")
                      }
                      tone={isClosed() ? "neutral" : "success"}
                    />
                  </View>

                  <Text
                    testID="gitlab-project-path"
                    class="w-full select-text font-mono text-xs leading-4 text-muted-foreground"
                  >
                    {`${cur().projectPath} #${cur().iid}`}
                  </Text>

                  <View class="w-full gap-2 pt-0.5">
                    <View class="w-full flex-row items-center gap-2">
                      <Button
                        variant="outline"
                        size="xs"
                        icon="refresh-cw"
                        class="flex-1 min-w-0"
                        label={
                          refreshing()
                            ? t("gitlab.refreshingBtn")
                            : t("gitlab.refreshBtn")
                        }
                        disabled={refreshing()}
                        testID="gitlab-refresh-btn"
                        onPress={() => {
                          void handleRefresh();
                        }}
                      />
                      <Button
                        variant="secondary"
                        size="xs"
                        icon={showRaw() ? "file-text" : "code"}
                        class="flex-1 min-w-0"
                        label={
                          showRaw()
                            ? t("gitlab.viewRendered")
                            : t("gitlab.viewRaw")
                        }
                        testID="gitlab-toggle-raw-btn"
                        onPress={() => showRaw.update((v) => !v)}
                      />
                    </View>
                    <View class="w-full flex-row items-center gap-2">
                      <Button
                        variant="secondary"
                        size="xs"
                        icon="copy"
                        class="flex-1 min-w-0"
                        label={t("gitlab.copyLink")}
                        testID="gitlab-copy-link-btn"
                        onPress={() => {
                          void copyGitLabLinkCommand(cur().webUrl);
                        }}
                      />
                      <Button
                        variant="secondary"
                        size="xs"
                        icon="external-link"
                        class="flex-1 min-w-0"
                        label={t("gitlab.openInGitLab")}
                        testID="gitlab-open-external-btn"
                        onPress={() => {
                          void openSafeExternalUrl(cur().webUrl);
                        }}
                      />
                    </View>
                  </View>
                </View>
              </If>

              {/* Original GitLab title (selectable & wraps cleanly) */}
              <Text
                testID="gitlab-remote-title"
                class="w-full select-text text-base leading-6 font-semibold text-foreground"
              >
                {cur().remoteTitle}
              </Text>

              {/* Distinct timestamps: GitLab last fetched vs Dayfold Cloud Sync */}
              <View class="flex-row flex-wrap items-center gap-x-3 gap-y-1">
                <Text class="text-xs text-muted-foreground tabular-nums">
                  {t("gitlab.lastFetched", {
                    time: formatGitLabTimestamp(cur().fetchedAt),
                  })}
                </Text>
                <If when={Boolean(syncedLabel())}>
                  <Text class="text-xs text-text-tertiary tabular-nums">
                    {t("gitlab.lastSynced", { time: syncedLabel()! })}
                  </Text>
                </If>
              </View>

              {/* Optional remote labels / assignees (read-only metadata) */}
              <If
                when={
                  cur().remoteLabels.length > 0 ||
                  cur().remoteAssignees.length > 0
                }
              >
                <View class="flex-row flex-wrap items-center gap-1.5 pt-0.5">
                  <Each of={cur().remoteLabels} key={(lbl) => `gl-lbl-${lbl}`}>
                    {(lbl) => <Badge label={lbl()} tone="neutral" />}
                  </Each>
                  <Each
                    of={cur().remoteAssignees}
                    key={(a) => `gl-assignee-${a}`}
                  >
                    {(assignee) => (
                      <Badge label={`@${assignee()}`} tone="action" />
                    )}
                  </Each>
                </View>
              </If>
            </View>

            {/* Unconfigured device hint (read-only cached snapshot still readable!) */}
            <If when={!isGitLabConnected()}>
              <View
                class={`w-full gap-2 rounded-(--radius) border border-border-subtle bg-background px-3 py-2.5 ${
                  variant() === "ios"
                    ? ""
                    : "flex-row flex-wrap items-center justify-between"
                }`}
              >
                <Text
                  class={`${
                    variant() === "ios" ? "w-full" : "flex-1 min-w-0"
                  } text-xs leading-4 text-muted-foreground`}
                >
                  {t("gitlab.configureHint")}
                </Text>
                <Button
                  variant="outline"
                  size="xs"
                  fullWidth={variant() === "ios"}
                  label={t("gitlab.openSettingsBtn")}
                  testID="gitlab-hint-open-settings-btn"
                  onPress={openGitLabSettingsEntry}
                />
              </View>
            </If>

            {/* Non-blocking inline refresh error banner (keeps cached body intact) */}
            <If when={refreshError()}>
              {(err) => (
                <View
                  testID="gitlab-refresh-error"
                  class={`w-full gap-2 rounded-(--radius) border border-destructive bg-destructive-light px-3 py-2.5 ${
                    variant() === "ios"
                      ? ""
                      : "flex-row flex-wrap items-center justify-between"
                  }`}
                >
                  <View class="w-full min-w-0 flex-row items-start gap-2">
                    <Icon name="circle-alert" size="xs" tone="destructive" />
                    <Text class="flex-1 min-w-0 text-xs leading-4 text-destructive">
                      {err().message}
                    </Text>
                  </View>
                  <View class="flex-row flex-wrap items-center gap-1.5">
                    <If when={Boolean(err().needsSettings)}>
                      <Button
                        variant="outline"
                        size="xs"
                        label={t("gitlab.openSettingsBtn")}
                        testID="gitlab-error-open-settings-btn"
                        onPress={openGitLabSettingsEntry}
                      />
                    </If>
                    <Button
                      variant="ghost"
                      size="xs"
                      label={t("gitlab.mediaRetryBtn")}
                      onPress={() => {
                        void handleRefresh();
                      }}
                    />
                  </View>
                </View>
              )}
            </If>

            {/* Body: Rendered Markdown or Raw Source */}
            <View class="w-full min-w-0 border-t border-border-subtle pt-3">
              <If
                when={showRaw()}
                else={<MarkdownView link={cur()} variant={variant()} />}
              >
                <Scroll
                  horizontal
                  class="rounded-(--radius) border border-border-subtle bg-background"
                  contentClass="p-3"
                >
                  <Text
                    testID="gitlab-raw-markdown"
                    class="select-text font-mono text-xs leading-5 text-foreground"
                  >
                    {cur().descriptionMd ?? t("gitlab.emptyDescription")}
                  </Text>
                </Scroll>
              </If>
            </View>
          </View>
        );
      }}
    </If>
  );
}

/**
 * Shared reusable preview panel for pasting a GitLab Issue URL, fetching its read-only snapshot,
 * detecting duplicates ("Open existing task"), and previewing the original title & Markdown body.
 */
export function GitLabUrlPreviewPanel(props: {
  url: string;
  onUrlChange: (next: string) => void;
  fetching: boolean;
  preview: GitLabRemoteIssueSnapshot | null;
  duplicate: GitLabDuplicateMatch | null;
  error: ParsedGitLabError | null;
  onFetch: () => void;
  onOpenDuplicate?: (issueId: string) => void;
  compact?: boolean;
}) {
  return (
    <View class="w-full min-w-0 gap-3">
      <View class="w-full min-w-0 flex-row items-center gap-2">
        <View class="flex-1 min-w-0">
          <Input
            size={props.compact ? "sm" : "md"}
            value={props.url}
            onChange={props.onUrlChange}
            onSubmit={props.onFetch}
            keyboardType="url"
            returnKeyType="done"
            placeholder={t("gitlab.urlPlaceholder")}
            accessibilityLabel={t("gitlab.urlLabel")}
            testID="gitlab-url-input"
          />
        </View>
        <Button
          variant="secondary"
          size={props.compact ? "sm" : "md"}
          label={
            props.fetching ? t("gitlab.fetchingBtn") : t("gitlab.previewBtn")
          }
          disabled={props.fetching || !props.url.trim()}
          testID="gitlab-preview-btn"
          onPress={props.onFetch}
        />
      </View>

      {/* Error banner */}
      <If when={props.error}>
        {(err) => (
          <View
            testID="gitlab-preview-error"
            class={`w-full min-w-0 gap-2 rounded-(--radius) border border-destructive bg-destructive-light px-3 py-2 ${
              isMobileUI()
                ? ""
                : "flex-row flex-wrap items-center justify-between"
            }`}
          >
            <View class="w-full min-w-0 flex-1 flex-row items-start gap-2">
              <Icon name="circle-alert" size="xs" tone="destructive" />
              <Text class="flex-1 min-w-0 text-xs leading-4 text-destructive">
                {err().message}
              </Text>
            </View>
            <If when={Boolean(err().needsSettings)}>
              <Button
                variant="outline"
                size="xs"
                fullWidth={isMobileUI()}
                label={t("gitlab.openSettingsBtn")}
                testID="gitlab-preview-open-settings-btn"
                onPress={openGitLabSettingsEntry}
              />
            </If>
          </View>
        )}
      </If>

      {/* Duplicate banner */}
      <If when={props.duplicate}>
        {(dup) => (
          <View
            testID="gitlab-duplicate-banner"
            class={`w-full min-w-0 gap-2 rounded-(--radius) border border-warning bg-warning-light px-3 py-2.5 ${
              isMobileUI()
                ? ""
                : "flex-row flex-wrap items-center justify-between"
            }`}
          >
            <View class="w-full min-w-0 flex-1 gap-0.5">
              <Text class="text-xs font-semibold text-warning">
                {t("gitlab.duplicateTitle", { id: dup().issueIdentifier })}
              </Text>
              <Text class="truncate text-xs text-text-secondary">
                {dup().issueTitle}
              </Text>
            </View>
            <Button
              variant="outline"
              size="xs"
              fullWidth={isMobileUI()}
              icon="arrow-up-right"
              label={t("gitlab.openExistingTask")}
              testID="gitlab-open-existing-btn"
              onPress={() => {
                if (props.onOpenDuplicate) {
                  props.onOpenDuplicate(dup().issueId);
                } else {
                  openExistingDuplicateIssue(dup().issueId);
                }
              }}
            />
          </View>
        )}
      </If>

      {/* Remote preview summary */}
      <If when={props.preview}>
        {(snap) => (
          <View
            testID="gitlab-preview-card"
            class="w-full min-w-0 gap-2 overflow-hidden rounded-(--radius) border border-border-line bg-surface-subtle p-3"
          >
            <View class="w-full min-w-0 flex-row items-center justify-between gap-2">
              <View class="flex-1 min-w-0 flex-row items-center gap-1.5">
                <Icon name="git-branch" size="xs" tone="action" />
                <Text class="flex-1 min-w-0 truncate font-mono text-xs text-muted-foreground">
                  {`${snap().projectPath} #${snap().iid}`}
                </Text>
              </View>
              <Badge
                label={
                  snap().remoteState.toLowerCase() === "closed"
                    ? t("gitlab.stateClosed")
                    : t("gitlab.stateOpened")
                }
                tone={
                  snap().remoteState.toLowerCase() === "closed"
                    ? "neutral"
                    : "success"
                }
              />
            </View>
            <Text class="w-full select-text text-sm font-semibold text-foreground">
              {snap().remoteTitle}
            </Text>
            <If when={Boolean(snap().descriptionMd?.trim())}>
              <Text class="w-full line-clamp-4 text-xs leading-5 text-text-secondary">
                {snap().descriptionMd!}
              </Text>
            </If>
          </View>
        )}
      </If>
    </View>
  );
}

function GitLabLinkModalBody(props: {
  issueId: string;
  onBindConfirm: (fn: {
    confirm: () => Promise<void>;
    canConfirm: () => boolean;
  }) => void;
}) {
  const issue = () => issueById(props.issueId);
  loadGitLabLinkForIssue(props.issueId);
  const existingLink = () => gitlabLinkForIssue(props.issueId);

  const url = signal<string>("");
  const fetching = signal<boolean>(false);
  const preview = signal<GitLabRemoteIssueSnapshot | null>(null);
  const duplicate = signal<GitLabDuplicateMatch | null>(null);
  const error = signal<ParsedGitLabError | null>(null);
  let fetchSeq = 0;

  cleanup(() => {
    fetchSeq += 1;
  });

  const handleFetch = async () => {
    const seq = ++fetchSeq;
    fetching.set(true);
    error.set(null);
    duplicate.set(null);
    const res = await previewGitLabIssueUrlCommand(url());
    if (seq !== fetchSeq) return;
    fetching.set(false);
    preview.set(res.snapshot);
    duplicate.set(res.duplicate);
    error.set(res.error);
  };

  const handleConfirm = async () => {
    const curIssue = issue();
    const snap = preview();
    if (!curIssue || !snap) return;
    if (duplicate() && duplicate()!.issueId !== curIssue.id) {
      return;
    }
    const curLink = existingLink();
    let replace = false;
    if (
      curLink &&
      (curLink.instanceBaseUrl !== snap.instanceBaseUrl ||
        curLink.projectId !== snap.projectId ||
        curLink.iid !== snap.iid)
    ) {
      const ok = await confirmAction({
        title: t("gitlab.replaceLinkAction"),
        description: t("gitlab.replaceLinkConfirm"),
        confirmLabel: t("gitlab.confirmLinkBtn"),
        cancelLabel: t("common.cancel"),
      });
      if (!ok) return;
      replace = true;
    }
    linkExistingIssueToGitLabCommand(curIssue.id, snap, replace);
  };

  props.onBindConfirm({
    confirm: handleConfirm,
    canConfirm: () =>
      Boolean(preview()) &&
      !(duplicate() && duplicate()!.issueId !== issue()?.id),
  });

  return (
    <GitLabUrlPreviewPanel
      url={url()}
      onUrlChange={(val) => {
        url.set(val);
        error.set(null);
      }}
      fetching={fetching()}
      preview={preview()}
      duplicate={duplicate()}
      error={error()}
      onFetch={() => {
        void handleFetch();
      }}
      onOpenDuplicate={(dupIssueId) => {
        setGitLabLinkModalOpen(false);
        openExistingDuplicateIssue(dupIssueId);
      }}
    />
  );
}

/**
 * Modal / Sheet for linking an existing Dayfold task to a GitLab Issue (preserving local title & notes).
 */
export function GitLabLinkModal() {
  const modal = () => gitlabLinkModal();
  const existingLink = () =>
    modal().issueId ? gitlabLinkForIssue(modal().issueId!) : null;
  const actionsRef = signal<{
    confirm: () => Promise<void>;
    canConfirm: () => boolean;
  } | null>(null);

  return (
    <Dialog
      open={modal().open}
      onOpenChange={(next) => {
        if (!next) actionsRef.set(null);
        setGitLabLinkModalOpen(next);
      }}
      title={
        existingLink()
          ? t("gitlab.replaceLinkAction")
          : t("gitlab.linkModalTitle")
      }
      size="md"
      testID="gitlab-link-modal"
      footer={
        <View class="flex-row items-center justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            label={t("common.cancel")}
            onPress={() => setGitLabLinkModalOpen(false)}
          />
          <Button
            variant="primary"
            size="sm"
            label={t("gitlab.confirmLinkBtn")}
            disabled={!(actionsRef()?.canConfirm() ?? false)}
            testID="gitlab-confirm-link-btn"
            onPress={() => {
              void actionsRef()?.confirm();
            }}
          />
        </View>
      }
    >
      <If when={modal().open && Boolean(modal().issueId)}>
        <GitLabLinkModalBody
          issueId={modal().issueId!}
          onBindConfirm={(fn) => actionsRef.set(fn)}
        />
      </If>
    </Dialog>
  );
}

/** Fullscreen lightbox dialog for inspecting a cached GitLab image attachment. */
export function GitLabImagePreviewModal() {
  const cur = () => gitlabMediaPreview();
  return (
    <Dialog
      open={cur() !== null}
      onOpenChange={(open) => {
        if (!open) setGitLabMediaPreview(null);
      }}
      title={cur()?.title ?? t("gitlab.mediaImageAlt")}
      size="lg"
      testID="gitlab-image-preview-modal"
    >
      <If when={cur()}>
        {(item) => (
          <View class="items-center justify-center py-2">
            <Image
              src={item().fileUrl}
              accessibilityLabel={item().title}
              class="h-96 w-full rounded-(--radius) object-contain"
            />
          </View>
        )}
      </If>
    </Dialog>
  );
}
