import { cleanup, platform, signal, Text, View } from "nsh";
import {
  clearGitLabMediaCacheCommand,
  disconnectGitLabCommand,
  formatByteSize,
  gitlabCacheStats,
  gitlabConfig,
  isGitLabConnected,
  reloadGitLabConfig,
  saveGitLabCredentialsCommand,
  testGitLabConnectionCommand,
  type ParsedGitLabError,
} from "../gitlab";
import {
  currentAppearance,
  currentCloudSyncState,
  currentGlobalShortcut,
  currentLanguage,
  currentLastSyncError,
  detectedSystemLocaleName,
  formatLastSyncedLabel,
  isAppearanceModalOpen,
  isDailyReminderEnabled,
  setAppearanceCommand,
  setAppearanceModalOpen,
  setDailyReminderEnabledCommand,
  setGlobalShortcutCommand,
  setLanguageCommand,
  syncCloudNowCommand,
  t,
  type GlobalShortcutChoice,
} from "../store";
import {
  animateLayout,
  Button,
  Checkbox,
  ChoiceCardGroup,
  confirmAction,
  Dialog,
  Field,
  Icon,
  Input,
  isMobileUI,
  Select,
} from "../ui";
import type { AppearanceMode, LanguagePreference } from "../i18n";

function MiniThemePreview(props: { mode: AppearanceMode }) {
  return (
    <If
      when={props.mode === "system"}
      else={
        <View
          class={`h-14 w-full overflow-hidden rounded-(--radius-sm) border border-border-line ${
            props.mode === "dark"
              ? "bg-swatch-dark-canvas"
              : "bg-swatch-light-canvas"
          }`}
        >
          <View class="flex-1 flex-row">
            <View
              class={`w-5 border-r border-border-subtle ${
                props.mode === "dark"
                  ? "bg-swatch-dark-sidebar"
                  : "bg-swatch-light-sidebar"
              }`}
            />
            <View class="flex-1 justify-center gap-1.5 px-2.5">
              <View class="h-1.5 w-10 rounded-(--radius-full) bg-primary" />
              <View
                class={`h-1.5 w-14 rounded-(--radius-full) ${
                  props.mode === "dark"
                    ? "bg-swatch-dark-bar"
                    : "bg-swatch-light-bar"
                }`}
              />
            </View>
          </View>
        </View>
      }
    >
      {/* Split System Light / Dark preview */}
      <View class="h-14 w-full flex-row overflow-hidden rounded-(--radius-sm) border border-border-line">
        <View class="flex-1 justify-center gap-1.5 bg-swatch-light-canvas px-2">
          <View class="h-1.5 w-7 rounded-(--radius-full) bg-primary" />
          <View class="h-1.5 w-9 rounded-(--radius-full) bg-swatch-light-bar" />
        </View>
        <View class="w-px bg-border-line" />
        <View class="flex-1 justify-center gap-1.5 bg-swatch-dark-canvas px-2">
          <View class="h-1.5 w-7 rounded-(--radius-full) bg-primary" />
          <View class="h-1.5 w-9 rounded-(--radius-full) bg-swatch-dark-bar" />
        </View>
      </View>
    </If>
  );
}

function GitLabDesktopSettingsSection() {
  reloadGitLabConfig();
  const initialCfg = gitlabConfig();
  const editingCreds = signal<boolean>(!isGitLabConnected());
  const instanceUrl = signal<string>(initialCfg.instanceBaseUrl);
  const token = signal<string>("");
  const testing = signal<boolean>(false);
  const saving = signal<boolean>(false);
  const feedback = signal<{ ok: boolean; text: string } | null>(null);
  const lastError = signal<ParsedGitLabError | null>(null);

  cleanup(() => {
    // Immediately clear sensitive token from TSX memory when dialog closes.
    token.set("");
  });

  const handleInstanceChange = (nextUrl: string) => {
    if (nextUrl.trim() !== instanceUrl().trim()) {
      // Never carry an entered token over to a different GitLab instance URL.
      token.set("");
    }
    instanceUrl.set(nextUrl);
    feedback.set(null);
    lastError.set(null);
  };

  const handleTest = async () => {
    testing.set(true);
    feedback.set(null);
    lastError.set(null);
    const res = await testGitLabConnectionCommand(instanceUrl(), token());
    testing.set(false);
    if (res.ok) {
      feedback.set({ ok: true, text: t("gitlab.testOk", { user: res.username }) });
    } else {
      lastError.set(res.error);
      feedback.set({ ok: false, text: res.error.message });
    }
  };

  const handleSave = async () => {
    saving.set(true);
    feedback.set(null);
    lastError.set(null);
    const rawToken = token();
    const res = await saveGitLabCredentialsCommand(instanceUrl(), rawToken);
    saving.set(false);
    if (res.ok) {
      token.set("");
      animateLayout();
      editingCreds.set(false);
      feedback.set(null);
    } else {
      lastError.set(res.error);
      feedback.set({ ok: false, text: res.error.message });
    }
  };

  const handleDisconnect = async () => {
    const ok = await confirmAction({
      title: t("gitlab.disconnectConfirmTitle"),
      description: t("gitlab.disconnectConfirmDesc"),
      confirmLabel: t("gitlab.disconnectBtn"),
      cancelLabel: t("common.cancel"),
      destructive: true,
    });
    if (ok) {
      token.set("");
      disconnectGitLabCommand();
      animateLayout();
      instanceUrl.set("");
      editingCreds.set(true);
      feedback.set(null);
      lastError.set(null);
    }
  };

  const stats = () => gitlabCacheStats();

  return (
    <View
      testID="gitlab-settings-section"
      class="gap-3 border-t border-border-line pt-4"
    >
      <View class="gap-0.5">
        <Text class="text-xs font-semibold text-text-secondary">
          {t("gitlab.section")}
        </Text>
        <Text class="text-xs text-muted-foreground">
          {t("gitlab.settingsSubtitle")}
        </Text>
      </View>

      <If
        when={isGitLabConnected() && !editingCreds()}
        else={
          <View class="gap-3 rounded-(--radius) border border-border-subtle bg-surface-subtle p-3">
            <Field label={t("gitlab.instanceUrlLabel")}>
              <Input
                size="sm"
                keyboardType="url"
                placeholder={t("gitlab.instanceUrlPlaceholder")}
                accessibilityLabel={t("gitlab.instanceUrlLabel")}
                value={instanceUrl()}
                testID="gitlab-instance-input"
                onChange={handleInstanceChange}
              />
            </Field>

            <Field label={t("gitlab.tokenLabel")}>
              <Input
                size="sm"
                masked
                placeholder={t("gitlab.tokenPlaceholder")}
                accessibilityLabel={t("gitlab.tokenLabel")}
                value={token()}
                testID="gitlab-token-input"
                onChange={(val) => {
                  token.set(val);
                  feedback.set(null);
                  lastError.set(null);
                }}
              />
            </Field>

            <If when={feedback()}>
              {(fb) => (
                <Text
                  testID="gitlab-settings-feedback"
                  class={`text-xs leading-4 ${
                    fb().ok ? "text-success" : "text-destructive"
                  }`}
                >
                  {fb().text}
                </Text>
              )}
            </If>

            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <If when={isGitLabConnected()}>
                <Button
                  variant="ghost"
                  size="xs"
                  label={t("common.cancel")}
                  onPress={() => {
                    token.set("");
                    instanceUrl.set(gitlabConfig().instanceBaseUrl);
                    editingCreds.set(false);
                    feedback.set(null);
                  }}
                />
              </If>
              <View class="ml-auto flex-row items-center gap-2">
                <Button
                  variant="outline"
                  size="xs"
                  label={
                    testing() ? t("gitlab.testingBtn") : t("gitlab.testBtn")
                  }
                  disabled={
                    testing() ||
                    saving() ||
                    !instanceUrl().trim() ||
                    !token().trim()
                  }
                  testID="gitlab-test-btn"
                  onPress={() => {
                    void handleTest();
                  }}
                />
                <Button
                  variant="primary"
                  size="xs"
                  label={saving() ? t("gitlab.savingBtn") : t("gitlab.saveBtn")}
                  disabled={
                    testing() ||
                    saving() ||
                    !instanceUrl().trim() ||
                    !token().trim()
                  }
                  testID="gitlab-save-btn"
                  onPress={() => {
                    void handleSave();
                  }}
                />
              </View>
            </View>
          </View>
        }
      >
        <View
          testID="gitlab-connected-card"
          class="gap-2.5 rounded-(--radius) border border-border-subtle bg-surface-subtle px-3 py-2.5"
        >
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-1 min-w-0 gap-0.5">
              <View class="flex-row items-center gap-1.5">
                <Icon name="git-branch" size="xs" tone="success" />
                <Text class="truncate text-xs font-semibold text-success">
                  {t("gitlab.statusConnected", {
                    user: gitlabConfig().username,
                  })}
                </Text>
              </View>
              <Text class="truncate font-mono text-xs text-muted-foreground">
                {gitlabConfig().instanceBaseUrl}
              </Text>
            </View>

            <View class="flex-row items-center gap-1.5">
              <Button
                variant="outline"
                size="xs"
                icon="key-round"
                label={t("gitlab.replaceCredsBtn")}
                testID="gitlab-replace-creds-btn"
                onPress={() => {
                  instanceUrl.set(gitlabConfig().instanceBaseUrl);
                  token.set("");
                  feedback.set(null);
                  editingCreds.set(true);
                }}
              />
              <Button
                variant="ghost"
                size="xs"
                label={t("gitlab.disconnectBtn")}
                testID="gitlab-disconnect-btn"
                onPress={() => {
                  void handleDisconnect();
                }}
              />
            </View>
          </View>
        </View>
      </If>

      {/* Local Media Cache Summary & Cleanup */}
      <View class="flex-row items-center justify-between gap-3 rounded-(--radius) border border-border-subtle bg-surface-subtle px-3 py-2">
        <View class="flex-1 min-w-0">
          <Text class="text-xs font-medium text-text-secondary">
            {t("gitlab.cacheSection")}
          </Text>
          <Text class="text-xs text-muted-foreground tabular-nums">
            {t("gitlab.cacheSummary", {
              cacheCount: stats().cacheCount,
              cacheSize: formatByteSize(stats().cacheBytes),
              offlineCount: stats().offlineCount,
              offlineSize: formatByteSize(stats().offlineBytes),
            })}
          </Text>
        </View>
        <Button
          variant="outline"
          size="xs"
          label={t("gitlab.clearCacheBtn")}
          testID="gitlab-clear-cache-btn"
          onPress={() => clearGitLabMediaCacheCommand(true)}
        />
      </View>
    </View>
  );
}

/**
 * Settings dialog: Appearance, Language, Desktop Shortcut, Daily Reminder, Cloud Sync, and GitLab.
 */
export function AppearanceModal() {
  return (
    <Dialog
      open={isAppearanceModalOpen()}
      onOpenChange={setAppearanceModalOpen}
      title={t("prefs.title")}
      size="md"
      testID="appearance-modal"
      footer={
        isMobileUI() ? undefined : (
          <Button
            variant="outline"
            size="sm"
            label={t("prefs.done")}
            testID="appearance-done-btn"
            onPress={() => setAppearanceModalOpen(false)}
          />
        )
      }
    >
      <If when={isAppearanceModalOpen()}>
        <View class="gap-5">
          {/* Appearance */}
          <View class="gap-2.5">
            <Text class="text-xs font-semibold text-text-secondary">
              {t("prefs.appearanceSection")}
            </Text>

            <ChoiceCardGroup
              accessibilityLabel={t("prefs.appearanceSection")}
              value={currentAppearance()}
              onChange={(val) => setAppearanceCommand(val as AppearanceMode)}
              options={[
                {
                  value: "system",
                  label: t("prefs.appearanceSystem"),
                  icon: "monitor",
                  preview: <MiniThemePreview mode="system" />,
                },
                {
                  value: "light",
                  label: t("prefs.appearanceLight"),
                  icon: "sun",
                  preview: <MiniThemePreview mode="light" />,
                },
                {
                  value: "dark",
                  label: t("prefs.appearanceDark"),
                  icon: "moon",
                  preview: <MiniThemePreview mode="dark" />,
                },
              ]}
            />
          </View>

          {/* Language */}
          <View class="gap-2">
            <Text class="text-xs font-semibold text-text-secondary">
              {t("prefs.languageSection")}
            </Text>

            <Select
              variant="field"
              accessibilityLabel={t("prefs.languageSection")}
              testID="language-select"
              value={currentLanguage()}
              leading={<Icon name="globe" size="sm" tone="muted" />}
              onChange={(val) => setLanguageCommand(val as LanguagePreference)}
              items={[
                {
                  value: "system",
                  title: `${t("prefs.languageSystem")} (${detectedSystemLocaleName()})`,
                },
                {
                  value: "en",
                  title: t("prefs.languageEn"),
                },
                {
                  value: "zh-CN",
                  title: t("prefs.languageZhCN"),
                },
                {
                  value: "zh-TW",
                  title: t("prefs.languageZhTW"),
                },
              ]}
            />
          </View>

          {/* Desktop Global Quick-Log Shortcut */}
          <If when={platform.desktop}>
            <View class="gap-2">
              <Text class="text-xs font-semibold text-text-secondary">
                {t("prefs.globalShortcutSection")}
              </Text>
              <Select
                variant="field"
                accessibilityLabel={t("prefs.globalShortcutSection")}
                testID="global-shortcut-select"
                value={currentGlobalShortcut()}
                leading={<Icon name="command" size="sm" tone="muted" />}
                onChange={(val) =>
                  setGlobalShortcutCommand(val as GlobalShortcutChoice)
                }
                items={[
                  {
                    value: "mod+shift+l",
                    title: platform.os === "macos" ? "⇧ ⌘ L" : "Ctrl + Shift + L",
                  },
                  {
                    value: "alt+space",
                    title: platform.os === "macos" ? "⌥ Space" : "Alt + Space",
                  },
                  {
                    value: "ctrl+alt+l",
                    title: platform.os === "macos" ? "⌃ ⌥ L" : "Ctrl + Alt + L",
                  },
                  {
                    value: "off",
                    title: t("prefs.globalShortcutOff"),
                  },
                ]}
              />
            </View>
          </If>

          {/* Daily 18:00 Workday Reminder */}
          <View class="gap-2">
            <Text class="text-xs font-semibold text-text-secondary">
              {t("prefs.dailyReminderSection")}
            </Text>
            <Checkbox
              checked={isDailyReminderEnabled()}
              label={t("prefs.dailyReminderToggle")}
              testID="daily-reminder-checkbox"
              onChange={setDailyReminderEnabledCommand}
            />
          </View>

          {/* Built-in Cloud Sync status & manual trigger */}
          <View class="gap-2 border-t border-border-line pt-4">
            <Text class="text-xs font-semibold text-text-secondary">
              {t("sync.section")}
            </Text>

            <View
              testID="cloud-sync-status-row"
              class="flex-row items-center justify-between gap-3 rounded-(--radius) border border-border-subtle bg-surface-subtle px-3 py-2.5"
            >
              <View class="flex-1 min-w-0 flex-row items-center gap-2">
                <Icon
                  name="cloud"
                  size="sm"
                  tone={
                    currentCloudSyncState() === "error"
                      ? "destructive"
                      : currentCloudSyncState() === "synced"
                        ? "success"
                        : "action"
                  }
                />
                <If
                  when={currentCloudSyncState() === "syncing"}
                  else={
                    <If
                      when={
                        currentCloudSyncState() === "synced" &&
                        Boolean(formatLastSyncedLabel())
                      }
                      else={
                        <If
                          when={
                            currentCloudSyncState() === "error" &&
                            Boolean(currentLastSyncError())
                          }
                          else={
                            <Text class="truncate text-xs text-text-secondary">
                              {t("sync.builtinReady")}
                            </Text>
                          }
                        >
                          <Text class="truncate text-xs text-destructive">
                            {t("sync.statusError", {
                              msg: currentLastSyncError() ?? "",
                            })}
                          </Text>
                        </If>
                      }
                    >
                      <Text class="truncate text-xs text-success tabular-nums">
                        {t("sync.statusSynced", {
                          time: formatLastSyncedLabel() ?? "",
                        })}
                      </Text>
                    </If>
                  }
                >
                  <Text class="truncate text-xs text-muted-foreground">
                    {t("sync.statusSyncing")}
                  </Text>
                </If>
              </View>

              <Button
                variant="outline"
                size="xs"
                icon="refresh-cw"
                label={t("sync.syncNowBtn")}
                disabled={currentCloudSyncState() === "syncing"}
                testID="cloud-sync-now-btn"
                onPress={() => {
                  void syncCloudNowCommand();
                }}
              />
            </View>
          </View>

          {/* Private GitLab Read-Only Integration */}
          <GitLabDesktopSettingsSection />
        </View>
      </If>
    </Dialog>
  );
}
