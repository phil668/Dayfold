import {
  appInfo,
  cleanup,
  Clipboard,
  effect,
  Notifications,
  Scroll,
  signal,
  Text,
  View,
} from "nsh";
import { AppSettings } from "nsh/mobile";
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
} from "../../gitlab";
import {
  activeTemplate,
  currentAppearance,
  currentCloudSyncState,
  currentLanguage,
  currentLastSyncError,
  detectedSystemLocaleName,
  formatLastSyncedLabel,
  isDailyReminderEnabled,
  lastBackupDate,
  openTemplateModal,
  setAppearanceCommand,
  setDailyReminderEnabledCommand,
  setLanguageCommand,
  storageDir,
  syncCloudNowCommand,
  t,
} from "../../store";
import { animateLayout, confirmAction, Icon, Input, toast } from "../../ui";
import { notifyHaptic, selectionHaptic } from "../../ui/platform";
import {
  IOSGroupedRow,
  IOSGroupedSection,
  IOSInsetSeparator,
  IOSSwitch,
} from "../../ui/ios";
import type { AppearanceMode, LanguagePreference } from "../../i18n";

export interface IOSSettingsViewProps {
  onOpenSubpage: (section: "appearance" | "language" | "gitlab") => void;
}

/**
 * Apple Settings-inspired iOS Settings screen (pushed onto a native `NavStack`):
 * - Appearance & Language push subpages with trailing checkmarks
 * - Reminders use native iOS Switch & request notification permission only on explicit opt-in
 * - Handles granted / default / denied notification states with AppSettings deep-link
 * - Data & Sync, Timesheet Template Management, and About (version, backup, copyable data path)
 * - Omits desktop-only keyboard shortcut preferences
 */
export function IOSSettingsView(props: IOSSettingsViewProps) {
  const notifPerm = signal<"granted" | "denied" | "default">("default");
  const canOpenSettings = signal<boolean>(false);

  const refreshPermission = () => {
    void Notifications.permission()
      .then((p) => {
        if (p === "granted" || p === "denied" || p === "default") {
          notifPerm.set(p);
        }
      })
      .catch(() => {});
  };

  effect(() => {
    refreshPermission();
    void AppSettings.available()
      .then((ok) => canOpenSettings.set(ok))
      .catch(() => {});
  });

  const appearanceValueLabel = () => {
    const mode = currentAppearance();
    if (mode === "light") return t("prefs.appearanceLight");
    if (mode === "dark") return t("prefs.appearanceDark");
    return t("prefs.appearanceSystem");
  };

  const languageValueLabel = () => {
    const lang = currentLanguage();
    if (lang === "en") return t("prefs.languageEn");
    if (lang === "zh-CN") return t("prefs.languageZhCN");
    if (lang === "zh-TW") return t("prefs.languageZhTW");
    return `${t("prefs.languageSystem")} (${detectedSystemLocaleName()})`;
  };

  const notifStatusLabel = () => {
    const p = notifPerm();
    if (p === "granted") return t("ios.notifGranted");
    if (p === "denied") return t("ios.notifDenied");
    return t("ios.notifNotRequested");
  };

  const syncStatusLabel = () => {
    const st = currentCloudSyncState();
    if (st === "syncing") return t("sync.statusSyncing");
    if (st === "error") {
      return t("sync.statusError", { msg: currentLastSyncError() ?? "" });
    }
    return t("ios.settingsSyncAuto");
  };

  const handleToggleReminder = (next: boolean) => {
    setDailyReminderEnabledCommand(next);
    if (next) {
      void Notifications.permission()
        .then((p) => {
          if (p === "default") return Notifications.requestPermission();
          return p;
        })
        .then((res) => {
          if (res === "granted" || res === "denied" || res === "default") {
            notifPerm.set(res);
          }
        })
        .catch(() => {});
    }
  };

  const handleCopyPath = async () => {
    try {
      await Clipboard.writeText(storageDir());
      selectionHaptic();
      toast.success(t("ios.copiedPath"));
    } catch {
      // Ignore if clipboard unavailable
    }
  };

  const handleSyncNow = async () => {
    const ok = await syncCloudNowCommand();
    notifyHaptic(ok ? "success" : "error");
  };

  const appVersion = () => {
    try {
      return appInfo().version || "1.0.0";
    } catch {
      return "1.0.0";
    }
  };

  return (
    <Scroll class="flex-1 bg-ios-grouped-bg" contentClass="pt-4 pb-12 gap-6">
      {/* 1. Appearance & Language */}
      <IOSGroupedSection header={t("ios.settingsAppearance")}>
        <IOSGroupedRow
          label={t("ios.settingsAppearanceMode")}
          value={appearanceValueLabel()}
          leading={<Icon name="sun" size="md" tone="action" />}
          chevron
          separator
          testID="ios-settings-appearance-row"
          onPress={() => props.onOpenSubpage("appearance")}
        />
        <IOSGroupedRow
          label={t("ios.settingsLanguage")}
          value={languageValueLabel()}
          leading={<Icon name="globe" size="md" tone="action" />}
          chevron
          testID="ios-settings-language-row"
          onPress={() => props.onOpenSubpage("language")}
        />
      </IOSGroupedSection>

      {/* 2. Reminders & Notification Permission */}
      <IOSGroupedSection
        header={t("ios.settingsReminders")}
        footer={t("ios.settingsOffWorkFooter")}
      >
        <IOSGroupedRow
          label={t("ios.settingsOffWorkReminder")}
          leading={<Icon name="clock-3" size="md" tone="warning" />}
          trailing={
            <IOSSwitch
              checked={isDailyReminderEnabled()}
              accessibilityLabel={t("ios.settingsOffWorkReminder")}
              testID="daily-reminder-checkbox"
              onChange={handleToggleReminder}
            />
          }
          separator
        />
        <IOSGroupedRow
          label={t("ios.settingsNotifStatus")}
          value={notifStatusLabel()}
          valueTone={
            notifPerm() === "granted"
              ? "success"
              : notifPerm() === "denied"
                ? "warning"
                : "default"
          }
          chevron={notifPerm() !== "granted"}
          onPress={
            notifPerm() === "granted"
              ? undefined
              : () => {
                  if (notifPerm() === "denied" && canOpenSettings()) {
                    void AppSettings.open().catch(() => {});
                  } else {
                    void Notifications.requestPermission()
                      .then((res) => {
                        if (res === "granted" || res === "denied" || res === "default") {
                          notifPerm.set(res);
                        }
                      })
                      .catch(() => {});
                  }
                }
          }
        />
      </IOSGroupedSection>

      {/* 3. Data & Cloud Sync */}
      <IOSGroupedSection header={t("ios.settingsDataSync")} testID="cloud-sync-status-row">
        <IOSGroupedRow
          label={t("ios.settingsSyncStatus")}
          value={syncStatusLabel()}
          valueTone={
            currentCloudSyncState() === "error"
              ? "destructive"
              : currentCloudSyncState() === "synced"
                ? "success"
                : "default"
          }
          leading={<Icon name="cloud" size="md" tone="action" />}
          separator
        />
        <IOSGroupedRow
          label={t("ios.settingsLastSync")}
          value={formatLastSyncedLabel() ?? t("ios.settingsNotSyncedYet")}
          separator
        />
        <IOSGroupedRow
          label={
            currentCloudSyncState() === "syncing"
              ? t("sync.statusSyncing")
              : t("sync.syncNowBtn")
          }
          labelTone="action"
          disabled={currentCloudSyncState() === "syncing"}
          leading={<Icon name="refresh-cw" size="sm" tone="action" />}
          testID="cloud-sync-now-btn"
          onPress={() => {
            void handleSyncNow();
          }}
        />
      </IOSGroupedSection>

      {/* 4. GitLab Read-Only Integration */}
      <IOSGroupedSection
        header={t("gitlab.section")}
        footer={t("gitlab.settingsSubtitle")}
      >
        <IOSGroupedRow
          label={t("gitlab.section")}
          value={
            isGitLabConnected()
              ? `@${gitlabConfig().username}`
              : t("gitlab.statusDisconnected")
          }
          valueTone={isGitLabConnected() ? "success" : "default"}
          leading={<Icon name="git-branch" size="md" tone="action" />}
          chevron
          testID="ios-settings-gitlab-row"
          onPress={() => props.onOpenSubpage("gitlab")}
        />
      </IOSGroupedSection>

      {/* 5. Timesheet Template & Resource Mapping */}
      <IOSGroupedSection header={t("ios.settingsTimesheet")}>
        <IOSGroupedRow
          label={t("ios.settingsTemplateManage")}
          value={
            activeTemplate()
              ? activeTemplate()!.staffId
              : t("ios.settingsTemplateNone")
          }
          leading={<Icon name="file-spreadsheet" size="md" tone="success" />}
          chevron
          onPress={openTemplateModal}
        />
      </IOSGroupedSection>

      {/* 5. About & Local Data */}
      <IOSGroupedSection header={t("ios.settingsAbout")}>
        <IOSGroupedRow
          label={t("ios.settingsVersion")}
          value={appVersion()}
          separator
        />
        <IOSGroupedRow
          label={t("ios.settingsBackup")}
          value={lastBackupDate() ?? t("nav.localWorkspace")}
          separator
        />
        <IOSGroupedRow
          label={t("ios.settingsDataDir")}
          subtitle={storageDir()}
          chevron
          onPress={() => {
            void handleCopyPath();
          }}
        />
      </IOSGroupedSection>
    </Scroll>
  );
}

function IOSGitLabSettingsSubpage() {
  reloadGitLabConfig();
  const editingCreds = signal<boolean>(!isGitLabConnected());
  const instanceUrl = signal<string>(gitlabConfig().instanceBaseUrl);
  const token = signal<string>("");
  const testing = signal<boolean>(false);
  const saving = signal<boolean>(false);
  const feedback = signal<{ ok: boolean; text: string } | null>(null);

  cleanup(() => {
    // Never retain entered Personal Access Token after leaving settings subpage.
    token.set("");
  });

  const handleInstanceChange = (nextUrl: string) => {
    if (nextUrl.trim() !== instanceUrl().trim()) {
      token.set("");
    }
    instanceUrl.set(nextUrl);
    feedback.set(null);
  };

  const handleTest = async () => {
    testing.set(true);
    feedback.set(null);
    const res = await testGitLabConnectionCommand(instanceUrl(), token());
    testing.set(false);
    if (res.ok) {
      notifyHaptic("success");
      feedback.set({
        ok: true,
        text: t("gitlab.testOk", { user: res.username }),
      });
    } else {
      notifyHaptic("error");
      feedback.set({ ok: false, text: res.error.message });
    }
  };

  const handleSave = async () => {
    saving.set(true);
    feedback.set(null);
    const res = await saveGitLabCredentialsCommand(instanceUrl(), token());
    saving.set(false);
    if (res.ok) {
      token.set("");
      notifyHaptic("success");
      animateLayout();
      editingCreds.set(false);
      feedback.set(null);
    } else {
      notifyHaptic("error");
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
    }
  };

  const stats = () => gitlabCacheStats();

  return (
    <View testID="gitlab-settings-section" class="gap-6">
      <If
        when={isGitLabConnected() && !editingCreds()}
        else={
          <View class="gap-4">
            <IOSGroupedSection
              header={t("gitlab.section")}
              footer={t("gitlab.settingsSubtitle")}
            >
              <View class="px-4 py-3 gap-1.5">
                <Text class="text-[13px] font-medium text-ios-label-secondary">
                  {t("gitlab.instanceUrlLabel")}
                </Text>
                <Input
                  size="md"
                  keyboardType="url"
                  placeholder={t("gitlab.instanceUrlPlaceholder")}
                  accessibilityLabel={t("gitlab.instanceUrlLabel")}
                  value={instanceUrl()}
                  testID="gitlab-instance-input"
                  onChange={handleInstanceChange}
                />
              </View>
              <IOSInsetSeparator insetLeft={16} />
              <View class="px-4 py-3 gap-1.5">
                <Text class="text-[13px] font-medium text-ios-label-secondary">
                  {t("gitlab.tokenLabel")}
                </Text>
                <Input
                  size="md"
                  masked
                  placeholder={t("gitlab.tokenPlaceholder")}
                  accessibilityLabel={t("gitlab.tokenLabel")}
                  value={token()}
                  testID="gitlab-token-input"
                  onChange={(val) => {
                    token.set(val);
                    feedback.set(null);
                  }}
                />
              </View>
            </IOSGroupedSection>

            <If when={feedback()}>
              {(fb) => (
                <View class="px-5">
                  <Text
                    testID="gitlab-settings-feedback"
                    class={`text-[13px] leading-[18px] ${
                      fb().ok ? "text-success" : "text-destructive"
                    }`}
                  >
                    {fb().text}
                  </Text>
                </View>
              )}
            </If>

            <IOSGroupedSection>
              <IOSGroupedRow
                label={
                  testing() ? t("gitlab.testingBtn") : t("gitlab.testBtn")
                }
                labelTone="action"
                disabled={
                  testing() ||
                  saving() ||
                  !instanceUrl().trim() ||
                  !token().trim()
                }
                separator
                testID="gitlab-test-btn"
                onPress={() => {
                  void handleTest();
                }}
              />
              <IOSGroupedRow
                label={saving() ? t("gitlab.savingBtn") : t("gitlab.saveBtn")}
                labelTone="action"
                disabled={
                  testing() ||
                  saving() ||
                  !instanceUrl().trim() ||
                  !token().trim()
                }
                separator={isGitLabConnected()}
                testID="gitlab-save-btn"
                onPress={() => {
                  void handleSave();
                }}
              />
              <If when={isGitLabConnected()}>
                <IOSGroupedRow
                  label={t("common.cancel")}
                  onPress={() => {
                    token.set("");
                    instanceUrl.set(gitlabConfig().instanceBaseUrl);
                    editingCreds.set(false);
                    feedback.set(null);
                  }}
                />
              </If>
            </IOSGroupedSection>
          </View>
        }
      >
        <IOSGroupedSection
          header={t("gitlab.section")}
          testID="gitlab-connected-card"
        >
          <IOSGroupedRow
            label={t("gitlab.statusConnected", {
              user: gitlabConfig().username,
            })}
            subtitle={gitlabConfig().instanceBaseUrl}
            leading={<Icon name="git-branch" size="md" tone="success" />}
            separator
          />
          <IOSGroupedRow
            label={t("gitlab.replaceCredsBtn")}
            labelTone="action"
            leading={<Icon name="key-round" size="sm" tone="action" />}
            separator
            testID="gitlab-replace-creds-btn"
            onPress={() => {
              instanceUrl.set(gitlabConfig().instanceBaseUrl);
              token.set("");
              feedback.set(null);
              editingCreds.set(true);
            }}
          />
          <IOSGroupedRow
            label={t("gitlab.disconnectBtn")}
            labelTone="destructive"
            leading={<Icon name="unlink" size="sm" tone="destructive" />}
            testID="gitlab-disconnect-btn"
            onPress={() => {
              void handleDisconnect();
            }}
          />
        </IOSGroupedSection>
      </If>

      <IOSGroupedSection header={t("gitlab.cacheSection")}>
        <IOSGroupedRow
          label={t("gitlab.cacheSection")}
          subtitle={t("gitlab.cacheSummary", {
            cacheCount: stats().cacheCount,
            cacheSize: formatByteSize(stats().cacheBytes),
            offlineCount: stats().offlineCount,
            offlineSize: formatByteSize(stats().offlineBytes),
          })}
          separator
        />
        <IOSGroupedRow
          label={t("gitlab.clearCacheBtn")}
          labelTone="action"
          testID="gitlab-clear-cache-btn"
          onPress={() => {
            selectionHaptic();
            clearGitLabMediaCacheCommand(true);
          }}
        />
      </IOSGroupedSection>
    </View>
  );
}

/** Pushed subpage inside iOS Settings for Appearance Mode, Language, or GitLab configuration. */
export function IOSSettingsSubpage(props: {
  section: "appearance" | "language" | "gitlab";
}) {
  return (
    <Scroll class="flex-1 bg-ios-grouped-bg" contentClass="pt-4 pb-12 gap-6">
      <If
        when={props.section === "gitlab"}
        else={
          <If
            when={props.section === "appearance"}
            else={
              <IOSGroupedSection footer={t("prefs.languageFootnote")}>
                <IOSGroupedRow
                  label={`${t("prefs.languageSystem")} (${detectedSystemLocaleName()})`}
                  checked={currentLanguage() === "system"}
                  separator
                  onPress={() => {
                    selectionHaptic();
                    setLanguageCommand("system" as LanguagePreference);
                  }}
                />
                <IOSGroupedRow
                  label={t("prefs.languageEn")}
                  checked={currentLanguage() === "en"}
                  separator
                  onPress={() => {
                    selectionHaptic();
                    setLanguageCommand("en" as LanguagePreference);
                  }}
                />
                <IOSGroupedRow
                  label={t("prefs.languageZhCN")}
                  checked={currentLanguage() === "zh-CN"}
                  separator
                  onPress={() => {
                    selectionHaptic();
                    setLanguageCommand("zh-CN" as LanguagePreference);
                  }}
                />
                <IOSGroupedRow
                  label={t("prefs.languageZhTW")}
                  checked={currentLanguage() === "zh-TW"}
                  onPress={() => {
                    selectionHaptic();
                    setLanguageCommand("zh-TW" as LanguagePreference);
                  }}
                />
              </IOSGroupedSection>
            }
          >
            <IOSGroupedSection>
              <IOSGroupedRow
                label={t("prefs.appearanceSystem")}
                checked={currentAppearance() === "system"}
                separator
                onPress={() => {
                  selectionHaptic();
                  setAppearanceCommand("system" as AppearanceMode);
                }}
              />
              <IOSGroupedRow
                label={t("prefs.appearanceLight")}
                checked={currentAppearance() === "light"}
                separator
                onPress={() => {
                  selectionHaptic();
                  setAppearanceCommand("light" as AppearanceMode);
                }}
              />
              <IOSGroupedRow
                label={t("prefs.appearanceDark")}
                checked={currentAppearance() === "dark"}
                onPress={() => {
                  selectionHaptic();
                  setAppearanceCommand("dark" as AppearanceMode);
                }}
              />
            </IOSGroupedSection>
          </If>
        }
      >
        <IOSGitLabSettingsSubpage />
      </If>
    </Scroll>
  );
}
