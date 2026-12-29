import {
  appInfo,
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
import { Icon, toast } from "../../ui";
import { notifyHaptic, selectionHaptic } from "../../ui/platform";
import { IOSGroupedRow, IOSGroupedSection, IOSSwitch } from "../../ui/ios";
import type { AppearanceMode, LanguagePreference } from "../../i18n";

export interface IOSSettingsViewProps {
  onOpenSubpage: (section: "appearance" | "language") => void;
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

      {/* 4. Timesheet Template & Resource Mapping */}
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

/** Pushed subpage inside iOS Settings for Appearance Mode or Language selection. */
export function IOSSettingsSubpage(props: {
  section: "appearance" | "language";
}) {
  return (
    <Scroll class="flex-1 bg-ios-grouped-bg" contentClass="pt-4 pb-12 gap-6">
      <If
        when={props.section === "appearance"}
        else={
          <IOSGroupedSection
            footer={t("prefs.languageFootnote")}
          >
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
    </Scroll>
  );
}
