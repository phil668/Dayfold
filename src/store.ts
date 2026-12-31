import { Buffer } from "buffer";
import {
  announce,
  batch,
  colorScheme,
  computed,
  Notifications,
  Picker,
  platform,
  setColorScheme,
  signal,
  Storage,
} from "nsh";
import { setLocale } from "nsh/i18n";
import { getCnDayInfo } from "./cnCalendar";
import {
  BUILTIN_CLOUD_SYNC_CONFIG,
  isCloudSyncConfigured,
  pullRemoteSyncDocument,
  pushRemoteSyncDocument,
  testCloudSyncConnection,
  type CloudSyncConfig,
  type CloudSyncProvider,
} from "./cloudSync";

export type { CloudSyncConfig, CloudSyncProvider };
export { isCloudSyncConfigured };
import {
  DayfoldFormat,
  DayfoldStore,
  type CycleInput,
  type CycleRecord,
  type ExportHistoryRecord,
  type GitLabIssueLinkInput,
  type GitLabIssueLinkSummary,
  type IdeaChecklistItem,
  type IdeaImageAttachment,
  type IdeaInput,
  type IdeaRecord,
  type IssueInput,
  type IssueRecord,
  type LabelRecord,
  type LogValidation,
  type MonthPreview,
  type ProjectInput,
  type ProjectRecord,
  type TemplateSummary,
  type WorkLogInput,
  type WorkLogRecord,
  type WorkspaceSnapshot,
} from "dayfold-native";
import {
  detectSystemLocale,
  localizeBackendMessage,
  translateInLocale,
  type AppearanceMode,
  type LanguagePreference,
  type MessageKey,
  type ResolvedLocale,
} from "./i18n";
import { animateLayout, isIOS, toast } from "./ui";

export type NavDestination =
  | "work"
  | "ideas"
  | "projects"
  | "project"
  | "cycles"
  | "cycle"
  | "month";
export type NavSection = "work" | "ideas" | "projects" | "cycles" | "month";
export type WorkScope = "current" | "all" | "backlog";
export type IdeaScope = "active" | "converted" | "archived";
export type PageMotionKind = "appear" | "enter" | "back";

export interface IssueComposerPrefill {
  title: string;
  description: string;
  projectId?: string | null;
  labelIds?: string[];
  sourceIdeaId?: string | null;
}

/** Sentinel `issueId` for standalone Leave (`请假` / `P351-休假`) work logs. */
export const LEAVE_WORK_ITEM_ID = "__leave__";

/** Default desktop global shortcut to bring Dayfold forward and open Log Progress. */
export const DEFAULT_GLOBAL_SHORTCUT = "mod+shift+l";

export type GlobalShortcutChoice = "mod+shift+l" | "alt+space" | "ctrl+alt+l" | "off";

const STORAGE_KEY_GLOBAL_SHORTCUT = "dayfold.globalShortcut";
const STORAGE_KEY_DAILY_REMINDER = "dayfold.dailyReminderEnabled";
const STORAGE_KEY_LAST_REMINDED = "dayfold.lastRemindedDate";
const STORAGE_KEY_CLOUD_SYNC = "dayfold.cloudSyncConfig";
const STORAGE_KEY_PANEL_SIZES = "dayfold.panelSizes";

export const SIDEBAR_DEFAULT_WIDTH = 224;
export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 360;
export const MAIN_MIN_WIDTH = 320;
export const RAIL_DEFAULT_WIDTH = 320;
export const RAIL_MIN_WIDTH = 260;
export const RAIL_MAX_WIDTH = 480;

function clampPanelWidth(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function isLeaveWorkLog(log: { issueId: string; workType: string }): boolean {
  return log.issueId === LEAVE_WORK_ITEM_ID || log.workType.includes("休假");
}

function writeStoredString(key: string, value: string): void {
  if (process.env.DAYFOLD_EPHEMERAL_TEST) return;
  void Storage.setItem(key, value).catch(() => {});
}

/** Sample `.xlsm` path provided by the user for quick one-click import on this Mac. */
export const SAMPLE_XLSM_PATH = "/Users/aa/i/sail-signature/Timesheet_V02766_Y2026_V3.0.xlsm";

function localTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function shiftIsoDate(iso: string, deltaDays: number): string {
  const dt = new Date(`${iso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

export function shiftIsoMonth(ym: string, deltaMonths: number): string {
  const dt = new Date(`${ym}-01T00:00:00Z`);
  dt.setUTCMonth(dt.getUTCMonth() + deltaMonths);
  return dt.toISOString().slice(0, 7);
}

export function daysInIsoMonth(ym: string): number {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

const EN_SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const EN_FULL_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function formatMonthHeading(ym: string): string {
  const y = ym.slice(0, 4);
  const m = Number(ym.slice(5, 7));
  if (activeLocale() === "en") {
    return `${EN_FULL_MONTHS[m - 1] ?? m} ${y}`;
  }
  return `${y} 年 ${m} 月`;
}

export function formatDayHeading(iso: string): string {
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  if (activeLocale() === "en") {
    return `${EN_SHORT_MONTHS[m - 1] ?? m} ${d}`;
  }
  return `${m} 月 ${d} 日`;
}

export function formatShortDate(iso: string): string {
  return `${iso.slice(5, 7)}/${iso.slice(8, 10)}`;
}

export function formatWeekday(iso: string): string {
  const loc = activeLocale();
  const names =
    loc === "en"
      ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
      : loc === "zh-TW"
        ? ["週日", "週一", "週二", "週三", "週四", "週五", "週六"]
        : ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const dt = new Date(`${iso}T12:00:00`);
  return names[dt.getDay()] ?? "";
}

export function formatHours(minutes: number): string {
  return DayfoldFormat.formatHours(Math.round(minutes));
}

export function formatHoursNumber(minutes: number): string {
  return DayfoldFormat.hoursNumber(Math.round(minutes));
}

export function splitMinutes(minutes: number, isLeave = false): number[] {
  return DayfoldFormat.splitMinutes(Math.round(minutes), isLeave);
}

export function splitSummaryText(minutes: number, isLeave = false): string {
  return splitMinutes(minutes, isLeave)
    .map((part) => formatHours(part))
    .join(" + ");
}

export const STATUS_ORDER = ["in_progress", "todo", "done"] as const;
export const BOARD_STATUS_ORDER = ["todo", "in_progress", "done"] as const;
export const STATUS_LABELS: Record<string, string> = {
  in_progress: "进行中",
  todo: "待处理",
  done: "已完成",
};

export const PRIORITY_LABELS: Record<number, string> = {
  3: "高优先级",
  2: "中优先级",
  1: "低优先级",
};

function applyPersistedPreferences(snap: WorkspaceSnapshot) {
  const app = (snap.appearance as AppearanceMode) || "system";
  const lang = (snap.language as LanguagePreference) || "en";
  setColorScheme(app);
  setLocale(lang === "system" ? null : lang);
}

// Initialize native Rust SQLite engine (isolated when DAYFOLD_DATA_DIR is set).
let nativeStore = new DayfoldStore(process.env.DAYFOLD_DATA_DIR ?? null);

const today = localTodayIso();
const workspace = signal<WorkspaceSnapshot>(nativeStore.snapshot());
applyPersistedPreferences(workspace());
const activePage = signal<NavDestination>("work");
const selectedObjectId = signal<string | null>(null);
const selectedIssueId = signal<string | null>(null);
const workScope = signal<WorkScope>("current");
const ideaScope = signal<IdeaScope>("active");
const ideaProjectFilter = signal<string>("");
const ideaLabelFilter = signal<string>("");
const priorityFilter = signal<number>(0);
const labelFilter = signal<string>("");
const boardMode = signal<boolean>(true);
const collapsedGroups = signal<Record<string, boolean>>({});
const sidebarOpen = signal<boolean>(true);
const railOpen = signal<boolean>(true);
const sidebarWidth = signal<number>(SIDEBAR_DEFAULT_WIDTH);
const railWidth = signal<number>(RAIL_DEFAULT_WIDTH);
const activeDate = signal<string>(today);
const activeMonth = signal<string>(today.slice(0, 7));
const selectedMonthDay = signal<string | null>(null);
const problemOnly = signal<boolean>(false);
const pageMotion = signal<PageMotionKind>("appear");
const pageRevision = signal<number>(1);
const latestExportRecord = signal<ExportHistoryRecord | null>(null);

// Modal & overlay states (kept separate and coordinated).
const issueComposerState = signal<{
  open: boolean;
  editingId: string | null;
  defaultStatus: string;
  prefill?: IssueComposerPrefill | null;
}>({ open: false, editingId: null, defaultStatus: "todo", prefill: null });

const ideaComposerState = signal<{
  open: boolean;
  editingId: string | null;
}>({ open: false, editingId: null });

const previewImageState = signal<IdeaImageAttachment | null>(null);

const logComposerState = signal<{
  open: boolean;
  editingLogId: string | null;
  defaultIssueId: string | null;
  defaultDate: string | null;
}>({ open: false, editingLogId: null, defaultIssueId: null, defaultDate: null });

const projectModalState = signal<{ open: boolean; editingId: string | null }>({
  open: false,
  editingId: null,
});

const cycleModalState = signal<{ open: boolean; editingId: string | null }>({
  open: false,
  editingId: null,
});

const previewModalOpen = signal<boolean>(false);
const templateModalOpen = signal<boolean>(false);
const commandPaletteOpen = signal<boolean>(false);
const shortcutsModalOpen = signal<boolean>(false);
const appearanceModalOpen = signal<boolean>(false);
const mobileDailySheetOpen = signal<boolean>(false);
const templateNoticeDismissed = signal<boolean>(false);
const dismissedTemplateAdvisories = signal<Record<string, boolean>>({});
const globalShortcut = signal<GlobalShortcutChoice>(DEFAULT_GLOBAL_SHORTCUT);
const dailyReminderEnabled = signal<boolean>(true);
const lastRemindedDate = signal<string | null>(null);
const cloudSyncConfig = signal<CloudSyncConfig>({ ...BUILTIN_CLOUD_SYNC_CONFIG });
const cloudSyncState = signal<"idle" | "syncing" | "synced" | "error">("idle");
const lastSyncedAt = signal<string | null>(null);
const lastSyncError = signal<string | null>(null);
let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight = false;
let syncPending = false;
let lastPushedCanonicalPayload: string | null = null;
let onGitLabStoreEvent: ((kind: "synced" | "reopened") => void) | null = null;

/** Internal accessor for sibling domain stores (`src/gitlab.ts`) sharing the single SQLite handle. */
export function getNativeStore(): DayfoldStore {
  return nativeStore;
}

/** Registers a callback notified when cloud sync merges or tests reopen the SQLite directory. */
export function registerGitLabStoreHook(
  fn: ((kind: "synced" | "reopened") => void) | null,
) {
  onGitLabStoreEvent = fn;
}

/** Refreshes the reactive workspace snapshot after a direct native DB mutation. */
export function refreshWorkspaceSnapshot(options?: { skipAutoSync?: boolean }) {
  refreshSnapshot(options);
}

if (!process.env.DAYFOLD_EPHEMERAL_TEST) {
  void Promise.all([
    Storage.getItem(STORAGE_KEY_GLOBAL_SHORTCUT),
    Storage.getItem(STORAGE_KEY_DAILY_REMINDER),
    Storage.getItem(STORAGE_KEY_LAST_REMINDED),
    Storage.getItem(STORAGE_KEY_CLOUD_SYNC),
    Storage.getItem(STORAGE_KEY_PANEL_SIZES),
  ])
    .then(([sc, rem, lastDate, rawSync, rawPanelSizes]) => {
      batch(() => {
        if (
          sc === "mod+shift+l" ||
          sc === "alt+space" ||
          sc === "ctrl+alt+l" ||
          sc === "off"
        ) {
          globalShortcut.set(sc);
        }
        if (rem === "false") dailyReminderEnabled.set(false);
        else if (rem === "true") dailyReminderEnabled.set(true);
        if (lastDate) lastRemindedDate.set(lastDate);
        if (rawSync) {
          try {
            const parsed = JSON.parse(rawSync) as Partial<CloudSyncConfig>;
            cloudSyncConfig.set({
              ...BUILTIN_CLOUD_SYNC_CONFIG,
              autoSync: parsed.autoSync !== false,
            });
          } catch {
            // Keep built-in Supabase config.
          }
        }
        if (rawPanelSizes) {
          try {
            const parsed = JSON.parse(rawPanelSizes) as {
              sidebarWidth?: unknown;
              railWidth?: unknown;
            };
            if (typeof parsed.sidebarWidth === "number") {
              sidebarWidth.set(
                clampPanelWidth(
                  parsed.sidebarWidth,
                  SIDEBAR_MIN_WIDTH,
                  SIDEBAR_MAX_WIDTH,
                ),
              );
            }
            if (typeof parsed.railWidth === "number") {
              railWidth.set(
                clampPanelWidth(
                  parsed.railWidth,
                  RAIL_MIN_WIDTH,
                  RAIL_MAX_WIDTH,
                ),
              );
            }
          } catch {
            // Keep default panel widths.
          }
        }
      });
    })
    .catch(() => {});
}

const monthPreviewMemo = computed<MonthPreview>(() => {
  // Depend on workspace() and activeMonth() so any CRUD or template change recomputes preview.
  workspace();
  return nativeStore.previewMonth(activeMonth());
});

const validationMapMemo = computed<Record<string, LogValidation>>(() => {
  const map: Record<string, LogValidation> = {};
  for (const v of monthPreviewMemo().validations) {
    map[v.logId] = v;
  }
  return map;
});

function scheduleAutoCloudSync() {
  if (isIsolatedTestEnv()) return;
  const cfg = cloudSyncConfig();
  if (!cfg.autoSync || !isCloudSyncConfigured(cfg)) return;
  if (syncInFlight) {
    syncPending = true;
    return;
  }
  if (autoSyncTimer !== null) {
    clearTimeout(autoSyncTimer);
  }
  autoSyncTimer = setTimeout(() => {
    autoSyncTimer = null;
    void syncCloudNowCommand({ silent: true });
  }, 2500);
}

function refreshSnapshot(options?: { skipAutoSync?: boolean }) {
  workspace.set(nativeStore.snapshot());
  if (!options?.skipAutoSync) {
    scheduleAutoCloudSync();
  }
}

function bumpMotion(kind: PageMotionKind) {
  pageMotion.set(kind);
  pageRevision.update((n) => n + 1);
}

/** Reopens the SQLite store in an isolated directory (used by automated tests). */
export function reopenStoreInDirectory(dir: string) {
  nativeStore = new DayfoldStore(dir);
  const snap = nativeStore.snapshot();
  applyPersistedPreferences(snap);
  batch(() => {
    workspace.set(snap);
    activePage.set("work");
    selectedObjectId.set(null);
    selectedIssueId.set(null);
    workScope.set("current");
    priorityFilter.set(0);
    selectedMonthDay.set(null);
    problemOnly.set(false);
    latestExportRecord.set(null);
    templateNoticeDismissed.set(false);
    dismissedTemplateAdvisories.set({});
    lastRemindedDate.set(null);
  });
  lastPushedCanonicalPayload = null;
  onGitLabStoreEvent?.("reopened");
}

// --- Appearance, Language & i18n ---

export const currentAppearance = (): AppearanceMode =>
  (workspace().appearance as AppearanceMode) || "system";

export const currentLanguage = (): LanguagePreference =>
  (workspace().language as LanguagePreference) || "en";

export const activeLocale = (): ResolvedLocale =>
  currentLanguage() === "system"
    ? detectSystemLocale()
    : (currentLanguage() as ResolvedLocale);

export const detectedSystemLocaleName = (): string => {
  const loc = detectSystemLocale();
  return loc === "en" ? "English" : loc === "zh-TW" ? "繁體中文" : "简体中文";
};

export function t(
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  return translateInLocale(activeLocale(), key, params);
}

export function tBackend(msg: string): string {
  return localizeBackendMessage(msg, activeLocale());
}

export function statusLabel(status: string): string {
  if (status === "in_progress") return t("status.in_progress");
  if (status === "done") return t("status.done");
  return t("status.todo");
}

export function priorityLabel(priority: number): string {
  if (priority >= 3) return t("priority.3");
  if (priority === 2) return t("priority.2");
  return t("priority.1");
}

// --- Public reactive getters ---

export const todayDate = () => today;
export const snapshot = () => workspace();
export const projects = () => workspace().projects;
export const cycles = () => workspace().cycles;
export const issues = () => workspace().issues;
export const labels = () => workspace().labels;
export const ideas = () => workspace().ideas;
export const activeIdeasCount = () =>
  ideas().filter((it) => it.status === "active").length;
export const currentIdeaScope = () => ideaScope();
export const currentIdeaProjectFilter = () => ideaProjectFilter();
export const currentIdeaLabelFilter = () => ideaLabelFilter();
export const currentLabelFilter = () => labelFilter();
export const logs = () => workspace().logs;
export const activeTemplate = () => workspace().activeTemplate ?? null;
export const allTemplates = () => workspace().templates;
export const exportHistory = () => workspace().exportHistory;
export const workTypes = () => workspace().workTypes;
export const systems = () => workspace().systems;
export const storageDir = () => workspace().storageDir;
export const lastBackupDate = () => workspace().lastBackupDate ?? null;
export const gitlabLinkSummaries = (): GitLabIssueLinkSummary[] =>
  workspace().gitlabLinks ?? [];
export const gitlabLinkSummaryForIssue = (
  issueId: string | null | undefined,
): GitLabIssueLinkSummary | null =>
  issueId
    ? gitlabLinkSummaries().find((l) => l.issueId === issueId) ?? null
    : null;

/** True when running under automated tests or inside an iOS Simulator (prevents auto-syncing to real cloud). */
export function isIsolatedTestEnv(): boolean {
  if (process.env.DAYFOLD_EPHEMERAL_TEST) return true;
  const dir = storageDir();
  if (
    dir.includes("/CoreSimulator/") ||
    dir.includes("/Caches/nsh/") ||
    dir.includes("dayfold_ephemeral_")
  ) {
    return true;
  }
  if (platform.os === "ios" && dir.startsWith("/Users/")) {
    return true;
  }
  return false;
}

export const currentPage = () => activePage();
export const currentNavSection = (): NavSection => {
  const p = activePage();
  if (p === "project") return "projects";
  if (p === "cycle") return "cycles";
  return p;
};
export const currentObjectId = () => selectedObjectId();
export const currentIssueId = () => selectedIssueId();
export const currentWorkScope = () => workScope();
export const currentPriorityFilter = () => priorityFilter();
export const isBoardMode = () => boardMode();
export const isGroupCollapsed = (status: string) => Boolean(collapsedGroups()[status]);
export const isSidebarOpen = () => sidebarOpen();
export const currentSidebarWidth = () => sidebarWidth();
export const currentRailWidth = () => railWidth();

function persistPanelSizes() {
  writeStoredString(
    STORAGE_KEY_PANEL_SIZES,
    JSON.stringify({
      sidebarWidth: sidebarWidth(),
      railWidth: railWidth(),
    }),
  );
}

export function setSidebarWidth(next: number) {
  const clamped = clampPanelWidth(next, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH);
  if (clamped === sidebarWidth()) return;
  sidebarWidth.set(clamped);
  persistPanelSizes();
}

export function setRailWidth(next: number) {
  const clamped = clampPanelWidth(next, RAIL_MIN_WIDTH, RAIL_MAX_WIDTH);
  if (clamped === railWidth()) return;
  railWidth.set(clamped);
  persistPanelSizes();
}
export const isTemplateNoticeDismissed = () => templateNoticeDismissed();
export function dismissTemplateNotice() {
  templateNoticeDismissed.set(true);
}
export const isTemplateAdvisoryDismissed = (
  templateId: string,
  message: string,
): boolean => Boolean(dismissedTemplateAdvisories()[`${templateId}::${message}`]);
export function dismissTemplateAdvisory(templateId: string, message: string) {
  dismissedTemplateAdvisories.update((prev) => ({
    ...prev,
    [`${templateId}::${message}`]: true,
  }));
}

export const currentGlobalShortcut = (): GlobalShortcutChoice => globalShortcut();
export function setGlobalShortcutCommand(next: GlobalShortcutChoice) {
  globalShortcut.set(next);
  writeStoredString(STORAGE_KEY_GLOBAL_SHORTCUT, next);
}

export const isDailyReminderEnabled = (): boolean => dailyReminderEnabled();
export function setDailyReminderEnabledCommand(enabled: boolean) {
  dailyReminderEnabled.set(enabled);
  writeStoredString(STORAGE_KEY_DAILY_REMINDER, enabled ? "true" : "false");
  if (enabled) {
    void Notifications.permission()
      .then((perm) => {
        if (perm === "default") return Notifications.requestPermission();
      })
      .catch(() => {});
  }
}

export const lastReminderNotifiedDate = (): string | null => lastRemindedDate();

// --- Multi-Device Cloud Sync (Supabase & Custom REST API) ---

export const currentCloudSyncConfig = (): CloudSyncConfig => cloudSyncConfig();
export const currentCloudSyncState = () => cloudSyncState();
export const currentLastSyncedAt = () => lastSyncedAt();
export const currentLastSyncError = () => lastSyncError();

export function updateCloudSyncConfigCommand(patch: Partial<CloudSyncConfig>) {
  const next: CloudSyncConfig = {
    ...BUILTIN_CLOUD_SYNC_CONFIG,
    autoSync: patch.autoSync ?? cloudSyncConfig().autoSync,
  };
  cloudSyncConfig.set(next);
  lastSyncError.set(null);
  writeStoredString(STORAGE_KEY_CLOUD_SYNC, JSON.stringify({ autoSync: next.autoSync }));
}

function formatSyncTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(11, 16);
  const hh = String(dt.getHours()).padStart(2, "0");
  const mm = String(dt.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function formatLastSyncedLabel(): string | null {
  const ts = lastSyncedAt();
  if (!ts) return null;
  return formatSyncTime(ts);
}

export async function testCloudSyncCommand(): Promise<boolean> {
  const cfg = cloudSyncConfig();
  if (!isCloudSyncConfigured(cfg)) {
    toast.warning(t("sync.notConfigured"));
    return false;
  }
  cloudSyncState.set("syncing");
  lastSyncError.set(null);
  try {
    const res = await testCloudSyncConnection(cfg);
    cloudSyncState.set("idle");
    toast.success(
      res.hasRemoteData
        ? t("sync.testOk", { rev: res.revision })
        : t("sync.testOkEmpty"),
    );
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    cloudSyncState.set("error");
    lastSyncError.set(msg);
    toast.danger(t("sync.statusError", { msg }));
    return false;
  }
}

function canonicalSyncFingerprint(payloadJson: string): string {
  try {
    const parsed = JSON.parse(payloadJson) as Record<string, unknown>;
    delete parsed.exportedAt;
    return JSON.stringify(parsed);
  } catch {
    return payloadJson;
  }
}

export async function syncCloudNowCommand(options?: {
  silent?: boolean;
}): Promise<boolean> {
  const cfg = cloudSyncConfig();
  if (!isCloudSyncConfigured(cfg)) {
    if (!options?.silent) {
      toast.warning(t("sync.notConfigured"));
    }
    return false;
  }
  if (syncInFlight) {
    syncPending = true;
    return false;
  }
  syncInFlight = true;
  syncPending = false;
  cloudSyncState.set("syncing");
  lastSyncError.set(null);
  try {
    const remote = await pullRemoteSyncDocument(cfg);
    let mergedCount = 0;
    let resolvedGitlabConflicts = 0;
    if (remote.payloadJson) {
      const report = nativeStore.mergeSyncPayloadJson(remote.payloadJson);
      mergedCount = report.totalApplied;
      resolvedGitlabConflicts = report.resolvedGitlabConflicts ?? 0;
      refreshSnapshot({ skipAutoSync: true });
      if (report.appliedGitlabLinks > 0 || resolvedGitlabConflicts > 0) {
        onGitLabStoreEvent?.("synced");
      }
    }
    const localPayload = nativeStore.exportSyncPayloadJson();
    const localFp = canonicalSyncFingerprint(localPayload);
    const remoteFp = remote.payloadJson
      ? canonicalSyncFingerprint(remote.payloadJson)
      : null;

    // Avoid redundant push loops when local and remote snapshots are already identical.
    if (
      remoteFp !== null &&
      localFp === remoteFp &&
      lastPushedCanonicalPayload === localFp
    ) {
      if (remote.updatedAt) lastSyncedAt.set(remote.updatedAt);
      cloudSyncState.set("synced");
      if (!options?.silent) {
        toast.success(t("sync.toastUpToDate"));
      }
      return true;
    }

    const pushed = await pushRemoteSyncDocument(
      cfg,
      localPayload,
      remote.revision + 1,
    );
    lastPushedCanonicalPayload = localFp;
    lastSyncedAt.set(pushed.updatedAt);
    cloudSyncState.set("synced");
    if (resolvedGitlabConflicts > 0) {
      toast.info(
        t("gitlab.conflictResolvedToast", { count: resolvedGitlabConflicts }),
      );
    } else if (!options?.silent) {
      toast.success(
        mergedCount > 0
          ? t("sync.toastDone", { count: mergedCount })
          : t("sync.toastUpToDate"),
      );
    }
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    cloudSyncState.set("error");
    lastSyncError.set(msg);
    if (!options?.silent) {
      toast.danger(t("sync.statusError", { msg }));
    }
    return false;
  } finally {
    syncInFlight = false;
    if (syncPending) {
      syncPending = false;
      scheduleAutoCloudSync();
    }
  }
}

export function resetDailyReminderForTesting() {
  lastRemindedDate.set(null);
}

export interface DailyReminderCheck {
  shouldNotify: boolean;
  dateIso: string;
  loggedMinutes: number;
  missingMinutes: number;
  isWorkday: boolean;
}

function isoDateFromDate(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Evaluates whether the 18:00 off-work reminder should fire for `now`:
 * - enabled in settings
 * - local time >= 18:00
 * - today is a required China workday (skips weekends & statutory holidays, includes makeup workdays)
 * - logged hours on that day are strictly below 8 h (480 min)
 * - has not already reminded on this date
 */
export function evaluateDailyReminder(now: Date = new Date()): DailyReminderCheck {
  const dateIso = isoDateFromDate(now);
  const info = getCnDayInfo(dateIso, activeLocale());
  const loggedMinutes = workspace()
    .logs.filter((l) => l.workDate === dateIso)
    .reduce((sum, l) => sum + l.durationMinutes, 0);
  const missingMinutes = Math.max(0, 480 - loggedMinutes);
  const afterSixPm = now.getHours() >= 18;
  const shouldNotify =
    dailyReminderEnabled() &&
    afterSixPm &&
    info.isRequiredWorkday &&
    missingMinutes > 0 &&
    lastRemindedDate() !== dateIso;

  return {
    shouldNotify,
    dateIso,
    loggedMinutes,
    missingMinutes,
    isWorkday: info.isRequiredWorkday,
  };
}

/** Runs the 18:00 daily hours reminder check and emits an OS notification (with toast fallback). */
export async function runDailyHoursReminderCheck(
  now: Date = new Date(),
  options?: { onAttention?: () => void; allowToastFallback?: boolean },
): Promise<boolean> {
  const check = evaluateDailyReminder(now);
  if (!check.shouldNotify) {
    if (check.missingMinutes === 0) {
      try {
        Notifications.setBadge(0);
      } catch {
        // Ignore on platforms without badge support.
      }
    }
    return false;
  }

  lastRemindedDate.set(check.dateIso);
  writeStoredString(STORAGE_KEY_LAST_REMINDED, check.dateIso);

  const title =
    check.loggedMinutes > 0
      ? t("reminder.notifTitle", { logged: formatHours(check.loggedMinutes) })
      : t("reminder.notifTitleZero");
  const body =
    check.loggedMinutes > 0
      ? t("reminder.notifBody", { missing: formatHours(check.missingMinutes) })
      : t("reminder.notifBodyZero");

  let deliveredOsNotification = false;
  try {
    let perm = await Notifications.permission();
    if (perm === "default" && !isIOS()) {
      perm = await Notifications.requestPermission();
    }
    if (perm === "granted") {
      deliveredOsNotification = await Notifications.show({
        id: `dayfold-daily-reminder:${check.dateIso}`,
        title,
        body,
      });
    }
    Notifications.setBadge(1);
  } catch {
    // Unsigned dev bundles or headless environments fall back gracefully below.
  }

  options?.onAttention?.();
  if (!deliveredOsNotification && options?.allowToastFallback !== false) {
    toast.warning(
      t("reminder.toastReminder", {
        missing: formatHours(check.missingMinutes),
      }),
    );
  }
  return true;
}
export const isRailOpen = () => railOpen();
export const currentDate = () => activeDate();
export const currentMonth = () => activeMonth();
export const currentMonthDay = () => selectedMonthDay();
export const isProblemOnly = () => problemOnly();
export const currentPageMotion = () => ({ kind: pageMotion(), rev: pageRevision() });
export const monthPreview = () => monthPreviewMemo();
export const logValidationById = (logId: string): LogValidation | undefined =>
  validationMapMemo()[logId];
export const lastExport = () => latestExportRecord();

export const issueComposer = () => issueComposerState();
export const logComposer = () => logComposerState();
export const ideaComposer = () => ideaComposerState();
export const previewIdeaImage = () => previewImageState();
export const projectModal = () => projectModalState();
export const cycleModal = () => cycleModalState();
export const isPreviewModalOpen = () => previewModalOpen();
export const isTemplateModalOpen = () => templateModalOpen();
export const isCommandPaletteOpen = () => commandPaletteOpen();
export const isShortcutsModalOpen = () => shortcutsModalOpen();
export const isAppearanceModalOpen = () => appearanceModalOpen();
export const isMobileDailySheetOpen = () => mobileDailySheetOpen();

export function projectById(id?: string | null): ProjectRecord | undefined {
  if (!id) return undefined;
  return projects().find((p) => p.id === id);
}

export function cycleById(id?: string | null): CycleRecord | undefined {
  if (!id) return undefined;
  return cycles().find((c) => c.id === id);
}

export function issueById(id?: string | null): IssueRecord | undefined {
  if (!id) return undefined;
  return issues().find((i) => i.id === id);
}

export function labelById(id?: string | null): LabelRecord | undefined {
  if (!id) return undefined;
  return labels().find((l) => l.id === id);
}

export function ideaById(id?: string | null): IdeaRecord | undefined {
  if (!id) return undefined;
  return ideas().find((it) => it.id === id);
}

export function labelsForIdea(idea?: IdeaRecord | null): LabelRecord[] {
  if (!idea || !idea.labelIds?.length) return [];
  const all = labels();
  return idea.labelIds
    .map((id) => all.find((l) => l.id === id))
    .filter((l): l is LabelRecord => Boolean(l));
}

export function visibleIdeas(): IdeaRecord[] {
  const scope = ideaScope();
  const projId = ideaProjectFilter();
  const lblId = ideaLabelFilter();
  let list = ideas().filter((it) => it.status === scope);
  if (projId) {
    list = list.filter((it) => it.projectId === projId);
  }
  if (lblId) {
    list = list.filter((it) => it.labelIds.includes(lblId));
  }
  return list;
}

export function labelsForIssue(issue?: IssueRecord | null): LabelRecord[] {
  if (!issue || !issue.labelIds?.length) return [];
  const all = labels();
  return issue.labelIds
    .map((id) => all.find((l) => l.id === id))
    .filter((l): l is LabelRecord => Boolean(l));
}

/** Formats an ISO-8601 issue `createdAt` timestamp concisely (`12/30 14:21`, or `2025/12/30` for other years). */
export function formatIssueCreatedAt(iso?: string | null): string {
  if (!iso) return "";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!m) return iso.slice(0, 10);
  const [, yyyy, mm, dd, hh, min] = m;
  const curYear = today.slice(0, 4);
  if (yyyy !== curYear) {
    return `${yyyy}/${mm}/${dd}`;
  }
  return hh && min ? `${mm}/${dd} ${hh}:${min}` : `${mm}/${dd}`;
}

export function logById(id?: string | null): WorkLogRecord | undefined {
  if (!id) return undefined;
  return logs().find((l) => l.id === id);
}

export function activeCycle(): CycleRecord | undefined {
  return (
    cycles().find((c) => c.startDate <= today && c.endDate >= today) ?? cycles()[0]
  );
}

export function logsOnDate(date: string): WorkLogRecord[] {
  return logs().filter((l) => l.workDate === date);
}

export function logsInMonth(month: string): WorkLogRecord[] {
  return logs().filter((l) => l.workDate.startsWith(month));
}

export function logsForIssue(issueId: string): WorkLogRecord[] {
  return logs().filter((l) => l.issueId === issueId);
}

export function totalMinutesForIssue(issueId: string): number {
  return logsForIssue(issueId).reduce((acc, l) => acc + l.durationMinutes, 0);
}

/** Minutes logged for `issueId` on a specific date (defaults to `currentDate()`, e.g. today). */
export function todayMinutesForIssue(
  issueId: string,
  dateIso: string = activeDate(),
): number {
  return logs()
    .filter((l) => l.issueId === issueId && l.workDate === dateIso)
    .reduce((acc, l) => acc + l.durationMinutes, 0);
}

/** Issues filtered by explicit scope/project/cycle without depending on global `activePage`. */
export function issuesForScope(options: {
  scope?: WorkScope;
  projectId?: string | null;
  cycleId?: string | null;
  priority?: number;
  labelId?: string;
}): IssueRecord[] {
  let list = issues();
  if (options.projectId) {
    list = list.filter((i) => i.projectId === options.projectId);
  } else if (options.cycleId) {
    list = list.filter((i) => i.cycleId === options.cycleId);
  } else {
    const scope = options.scope ?? workScope();
    const curCycle = activeCycle();
    if (scope === "current" && curCycle) {
      list = list.filter((i) => i.cycleId === curCycle.id);
    } else if (scope === "backlog") {
      list = list.filter((i) => !i.cycleId);
    }
  }
  const prio = options.priority ?? priorityFilter();
  if (prio > 0) {
    list = list.filter((i) => i.priority === prio);
  }
  const lid = options.labelId ?? labelFilter();
  if (lid) {
    list = list.filter((i) => i.labelIds.includes(lid));
  }
  return list;
}

export function visibleIssues(): IssueRecord[] {
  const page = activePage();
  const objId = selectedObjectId();
  const scope = workScope();
  const prio = priorityFilter();
  const lid = labelFilter();
  const curCycle = activeCycle();

  let list = issues();
  if (page === "project" && objId) {
    list = list.filter((i) => i.projectId === objId);
  } else if (page === "cycle" && objId) {
    list = list.filter((i) => i.cycleId === objId);
  } else if (page === "work") {
    if (scope === "current" && curCycle) {
      list = list.filter((i) => i.cycleId === curCycle.id);
    } else if (scope === "backlog") {
      list = list.filter((i) => !i.cycleId);
    }
  }
  if (prio > 0) {
    list = list.filter((i) => i.priority === prio);
  }
  if (lid) {
    list = list.filter((i) => i.labelIds.includes(lid));
  }
  return list;
}

// --- Navigation & layout commands ---

export function closeAllOverlays() {
  batch(() => {
    issueComposerState.set({
      open: false,
      editingId: null,
      defaultStatus: "todo",
      prefill: null,
    });
    ideaComposerState.set({ open: false, editingId: null });
    previewImageState.set(null);
    logComposerState.set({
      open: false,
      editingLogId: null,
      defaultIssueId: null,
      defaultDate: null,
    });
    projectModalState.set({ open: false, editingId: null });
    cycleModalState.set({ open: false, editingId: null });
    previewModalOpen.set(false);
    templateModalOpen.set(false);
    commandPaletteOpen.set(false);
    shortcutsModalOpen.set(false);
    appearanceModalOpen.set(false);
    mobileDailySheetOpen.set(false);
  });
}

/** Optional iOS native navigation bridge registered by `IOSAppShell`. */
export interface IOSNavBridge {
  pushIssue: (issueId: string) => void;
  pushProject: (projectId: string) => void;
  pushCycle: (cycleId: string) => void;
  selectTab: (tab: NavSection) => void;
  openSettings: () => void;
  openSearch: () => void;
  onIssueDeleted: (issueId: string) => void;
  onProjectDeleted: (projectId: string) => void;
}

let iosNavBridge: IOSNavBridge | null = null;

export function registerIOSNavBridge(bridge: IOSNavBridge | null) {
  iosNavBridge = bridge;
}

export function getIOSNavBridge(): IOSNavBridge | null {
  return iosNavBridge;
}

export function navigateTo(page: NavDestination, objectId: string | null = null) {
  if (iosNavBridge) {
    closeAllOverlays();
    if (page === "project" && objectId) {
      iosNavBridge.pushProject(objectId);
      return;
    }
    if (page === "cycle" && objectId) {
      iosNavBridge.pushCycle(objectId);
      return;
    }
    if (
      page === "work" ||
      page === "ideas" ||
      page === "projects" ||
      page === "cycles" ||
      page === "month"
    ) {
      iosNavBridge.selectTab(page);
      return;
    }
  }
  batch(() => {
    closeAllOverlays();
    activePage.set(page);
    selectedObjectId.set(objectId);
    selectedIssueId.set(null);
    priorityFilter.set(0);
    selectedMonthDay.set(null);
    problemOnly.set(false);
    collapsedGroups.set({});
    if (page === "work") workScope.set("current");
    if (page === "month") activeMonth.set(activeDate().slice(0, 7));
    bumpMotion(objectId ? "enter" : "appear");
  });
}

export function openIssueDetail(issueId: string) {
  if (iosNavBridge) {
    closeAllOverlays();
    iosNavBridge.pushIssue(issueId);
    return;
  }
  batch(() => {
    closeAllOverlays();
    selectedIssueId.set(issueId);
    bumpMotion("enter");
  });
}

export function closeIssueDetail() {
  batch(() => {
    selectedIssueId.set(null);
    bumpMotion("back");
  });
}

export function setWorkScope(next: WorkScope) {
  batch(() => {
    workScope.set(next);
    collapsedGroups.set({});
    bumpMotion("appear");
  });
}

export function setPriorityFilter(next: number) {
  priorityFilter.set(next);
}

export function setLabelFilter(next: string) {
  labelFilter.set(next);
}

export function setIdeaScope(next: IdeaScope) {
  ideaScope.set(next);
}

export function setIdeaProjectFilter(next: string) {
  ideaProjectFilter.set(next);
}

export function setIdeaLabelFilter(next: string) {
  ideaLabelFilter.set(next);
}

export function toggleBoardMode() {
  animateLayout();
  boardMode.update((v) => !v);
}

export function toggleStatusGroup(status: string) {
  animateLayout();
  collapsedGroups.update((prev) => ({ ...prev, [status]: !prev[status] }));
}

export function toggleSidebar() {
  animateLayout();
  sidebarOpen.update((v) => !v);
}

export function toggleRail() {
  animateLayout();
  railOpen.update((v) => !v);
}

export function stepActiveDate(deltaDays: number) {
  const next = shiftIsoDate(activeDate(), deltaDays);
  activeDate.set(next);
}

export function setActiveDate(iso: string) {
  activeDate.set(iso);
}

export function stepActiveMonth(deltaMonths: number) {
  const next = shiftIsoMonth(activeMonth(), deltaMonths);
  batch(() => {
    activeMonth.set(next);
    selectedMonthDay.set(null);
    problemOnly.set(false);
    latestExportRecord.set(null);
    bumpMotion("appear");
  });
}

export function jumpToTodayMonth() {
  const ym = today.slice(0, 7);
  if (activeMonth() === ym) return;
  batch(() => {
    activeMonth.set(ym);
    selectedMonthDay.set(null);
    problemOnly.set(false);
    latestExportRecord.set(null);
    bumpMotion("appear");
  });
}

export function toggleMonthDayFilter(dayIso: string | null) {
  batch(() => {
    selectedMonthDay.update((cur) => (dayIso && cur !== dayIso ? dayIso : null));
    problemOnly.set(false);
  });
}

export function toggleProblemOnly() {
  batch(() => {
    problemOnly.update((v) => !v);
    selectedMonthDay.set(null);
  });
}

export function setAppearanceCommand(mode: AppearanceMode) {
  setColorScheme(mode);
  try {
    nativeStore.setAppearance(mode);
    refreshSnapshot();
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function setLanguageCommand(lang: LanguagePreference) {
  setLocale(lang === "system" ? null : lang);
  try {
    nativeStore.setLanguage(lang);
    refreshSnapshot();
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function toggleAppearance() {
  const next: AppearanceMode = colorScheme() === "dark" ? "light" : "dark";
  setAppearanceCommand(next);
}

// --- Overlay openers ---

export function openNewIssueModal(defaultStatus = "todo") {
  issueComposerState.set({
    open: true,
    editingId: null,
    defaultStatus,
    prefill: null,
  });
}

export function openEditIssueModal(issueId: string) {
  const existing = issueById(issueId);
  issueComposerState.set({
    open: true,
    editingId: issueId,
    defaultStatus: existing?.status ?? "todo",
    prefill: null,
  });
}

export function openConvertIdeaToIssueModal(ideaId: string) {
  const idea = ideaById(ideaId);
  if (!idea) return;
  const firstLine = idea.content
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  const title = idea.title.trim() || firstLine || "";
  const bodyParts: string[] = [];
  if (idea.content.trim()) {
    bodyParts.push(idea.content.trim());
  }
  if (idea.checklist.length > 0) {
    const listMd = idea.checklist
      .map((item) => `- [${item.checked ? "x" : " "}] ${item.text}`)
      .join("\n");
    bodyParts.push(listMd);
  }
  batch(() => {
    ideaComposerState.set({ open: false, editingId: null });
    issueComposerState.set({
      open: true,
      editingId: null,
      defaultStatus: "todo",
      prefill: {
        title,
        description: bodyParts.join("\n\n"),
        projectId: idea.projectId ?? null,
        labelIds: [...idea.labelIds],
        sourceIdeaId: idea.id,
      },
    });
  });
}

export function setIssueComposerOpen(open: boolean) {
  if (!open) {
    issueComposerState.update((s) => ({ ...s, open: false, prefill: null }));
  }
}

export function openNewIdeaModal() {
  ideaComposerState.set({ open: true, editingId: null });
}

export function openEditIdeaModal(ideaId: string) {
  ideaComposerState.set({ open: true, editingId: ideaId });
}

export function setIdeaComposerOpen(open: boolean) {
  if (!open) {
    ideaComposerState.update((s) => ({ ...s, open: false }));
  }
}

export function openIdeaImagePreview(image: IdeaImageAttachment | null) {
  previewImageState.set(image);
}

export function openNewLogModal(
  defaultIssueId?: string | null,
  defaultDate?: string | null,
) {
  logComposerState.set({
    open: true,
    editingLogId: null,
    defaultIssueId: defaultIssueId ?? selectedIssueId() ?? null,
    defaultDate: defaultDate ?? null,
  });
}

export function openEditLogModal(logId: string) {
  batch(() => {
    previewModalOpen.set(false);
    mobileDailySheetOpen.set(false);
    logComposerState.set({
      open: true,
      editingLogId: logId,
      defaultIssueId: null,
      defaultDate: null,
    });
  });
}

export function setLogComposerOpen(open: boolean) {
  if (!open) {
    logComposerState.update((s) => ({ ...s, open: false }));
  }
}

export function openProjectModal(editingId: string | null = null) {
  projectModalState.set({ open: true, editingId });
}

export function setProjectModalOpen(open: boolean) {
  if (!open) projectModalState.update((s) => ({ ...s, open: false }));
}

export function openCycleModal(editingId: string | null = null) {
  cycleModalState.set({ open: true, editingId });
}

export function setCycleModalOpen(open: boolean) {
  if (!open) cycleModalState.update((s) => ({ ...s, open: false }));
}

export function openPreviewModal() {
  latestExportRecord.set(null);
  previewModalOpen.set(true);
}

export function setPreviewModalOpen(open: boolean) {
  previewModalOpen.set(open);
}

export function openTemplateModal() {
  previewModalOpen.set(false);
  templateModalOpen.set(true);
}

export function setTemplateModalOpen(open: boolean) {
  templateModalOpen.set(open);
}

export function openCommandPalette() {
  commandPaletteOpen.set(true);
}

export function setCommandPaletteOpen(open: boolean) {
  commandPaletteOpen.set(open);
}

export function openShortcutsModal() {
  shortcutsModalOpen.set(true);
}

export function setShortcutsModalOpen(open: boolean) {
  shortcutsModalOpen.set(open);
}

export function openAppearanceModal() {
  if (iosNavBridge) {
    iosNavBridge.openSettings();
    return;
  }
  appearanceModalOpen.set(true);
}

export function setAppearanceModalOpen(open: boolean) {
  appearanceModalOpen.set(open);
}

export function setMobileDailySheetOpen(open: boolean) {
  mobileDailySheetOpen.set(open);
}

// --- SQLite & XLSM mutations ---

export function saveIssueCommand(
  input: IssueInput,
  gitlabLink?: GitLabIssueLinkInput | null,
): IssueRecord {
  const isEdit = Boolean(input.id);
  const sourceIdeaId = !isEdit
    ? issueComposerState().prefill?.sourceIdeaId ?? null
    : null;
  const saved =
    !isEdit && gitlabLink
      ? nativeStore.createIssueWithGitlabLink(input, gitlabLink)
      : nativeStore.saveIssue(input);
  if (sourceIdeaId) {
    try {
      nativeStore.setIdeaStatus(sourceIdeaId, "converted", saved.id);
    } catch {
      // Ignore if the source idea was deleted concurrently.
    }
  }
  batch(() => {
    refreshSnapshot();
    priorityFilter.set(0);
    collapsedGroups.update((g) => ({ ...g, [saved.status]: false }));
    issueComposerState.set({
      open: false,
      editingId: null,
      defaultStatus: "todo",
      prefill: null,
    });
    if (!isEdit && !iosNavBridge) {
      selectedIssueId.set(saved.id);
      bumpMotion("enter");
    }
  });
  if (!isEdit && iosNavBridge) {
    iosNavBridge.pushIssue(saved.id);
  }
  toast.success(
    isEdit
      ? t("toast.issueUpdated")
      : sourceIdeaId
        ? t("ideas.toastConverted", { id: saved.identifier })
        : t("toast.issueCreated", { id: saved.identifier }),
  );
  return saved;
}

const MAX_IDEA_IMAGE_BYTES = 3 * 1024 * 1024;
export const MAX_IDEA_IMAGES = 6;

/** Picks local/system images using NSH `Picker.pickImages` and encodes them into compact data URLs. */
export async function pickIdeaImages(
  existingCount: number,
): Promise<IdeaImageAttachment[]> {
  const remaining = Math.max(0, MAX_IDEA_IMAGES - existingCount);
  if (remaining <= 0) {
    toast.warning(t("ideas.imageLimitReached"));
    return [];
  }
  try {
    const picked = await Picker.pickImages({
      multiple: remaining > 1,
      limit: remaining,
      maxDimension: 1280,
      quality: 0.78,
      format: "compatible",
    });
    if (!picked.length) return [];
    const results: IdeaImageAttachment[] = [];
    let skippedLarge = false;
    for (const item of picked) {
      if (results.length >= remaining) break;
      const file = item.file;
      if (file.size > MAX_IDEA_IMAGE_BYTES) {
        skippedLarge = true;
        continue;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength > MAX_IDEA_IMAGE_BYTES) {
        skippedLarge = true;
        continue;
      }
      const mime = file.type && file.type.startsWith("image/") ? file.type : "image/jpeg";
      const base64 = Buffer.from(bytes).toString("base64");
      results.push({
        id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name || "image.jpg",
        mimeType: mime,
        dataUrl: `data:${mime};base64,${base64}`,
      });
    }
    if (skippedLarge) {
      toast.warning(t("ideas.imageTooLarge"));
    }
    return results;
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
    return [];
  }
}

export function saveIdeaCommand(
  input: IdeaInput,
  options?: { closeModal?: boolean },
): IdeaRecord {
  const isEdit = Boolean(input.id);
  const saved = nativeStore.saveIdea(input);
  animateLayout();
  batch(() => {
    refreshSnapshot();
    if (options?.closeModal !== false) {
      ideaComposerState.set({ open: false, editingId: null });
    }
  });
  toast.success(isEdit ? t("ideas.toastUpdated") : t("ideas.toastCreated"));
  return saved;
}

export function toggleIdeaChecklistCommand(ideaId: string, itemId: string) {
  try {
    nativeStore.toggleIdeaChecklistItem(ideaId, itemId);
    refreshSnapshot();
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function togglePinIdeaCommand(ideaId: string) {
  const existing = ideaById(ideaId);
  if (!existing) return;
  try {
    const nextPinned = !existing.isPinned;
    nativeStore.setIdeaPinned(ideaId, nextPinned);
    animateLayout();
    refreshSnapshot();
    toast.success(nextPinned ? t("ideas.toastPinned") : t("ideas.toastUnpinned"));
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function setIdeaStatusCommand(
  ideaId: string,
  status: IdeaScope,
  linkedIssueId?: string | null,
) {
  try {
    nativeStore.setIdeaStatus(ideaId, status, linkedIssueId ?? null);
    animateLayout();
    refreshSnapshot();
    if (status === "archived") {
      toast.success(t("ideas.toastArchived"));
    } else if (status === "active") {
      toast.success(t("ideas.toastRestored"));
    }
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function deleteIdeaCommand(ideaId: string) {
  try {
    nativeStore.deleteIdea(ideaId);
    animateLayout();
    batch(() => {
      refreshSnapshot();
      if (ideaComposerState().editingId === ideaId) {
        ideaComposerState.set({ open: false, editingId: null });
      }
    });
    toast.success(t("ideas.toastDeleted"));
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function updateIssuePriorityQuick(issueId: string, priority: number) {
  const existing = issueById(issueId);
  if (!existing || existing.priority === priority) return;
  try {
    nativeStore.saveIssue({
      id: existing.id,
      title: existing.title,
      description: existing.description,
      projectId: existing.projectId,
      cycleId: existing.cycleId ?? null,
      status: existing.status,
      priority,
      labelIds: existing.labelIds,
    });
    refreshSnapshot();
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function updateIssueCycleQuick(issueId: string, cycleId: string | null) {
  const existing = issueById(issueId);
  if (!existing || (existing.cycleId ?? null) === cycleId) return;
  try {
    nativeStore.saveIssue({
      id: existing.id,
      title: existing.title,
      description: existing.description,
      projectId: existing.projectId,
      cycleId,
      status: existing.status,
      priority: existing.priority,
      labelIds: existing.labelIds,
    });
    refreshSnapshot();
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function updateIssueStatusQuick(issueId: string, status: string) {
  try {
    const saved = nativeStore.setIssueStatus(issueId, status);
    animateLayout();
    batch(() => {
      refreshSnapshot();
      collapsedGroups.update((g) => ({ ...g, [saved.status]: false }));
    });
    toast.success(
      t("toast.issueStatusSet", {
        id: saved.identifier,
        status: statusLabel(saved.status),
      }),
    );
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function moveIssueCommand(
  issueId: string,
  targetStatus: string,
  options?: { anchorIssueId?: string | null; placeBefore?: boolean },
): boolean {
  const before = issueById(issueId);
  if (!before) return false;
  const beforeOrder = issues()
    .filter((i) => i.status === targetStatus)
    .map((i) => i.id);

  try {
    const saved = nativeStore.moveIssue(
      issueId,
      targetStatus,
      options?.anchorIssueId ?? null,
      options?.placeBefore ?? false,
    );
    const nextSnap = nativeStore.snapshot();
    const afterOrder = nextSnap.issues
      .filter((i) => i.status === saved.status)
      .map((i) => i.id);

    const statusChanged = before.status !== saved.status;
    const orderChanged =
      beforeOrder.length !== afterOrder.length ||
      beforeOrder.some((id, idx) => afterOrder[idx] !== id);
    if (!statusChanged && !orderChanged) {
      return false;
    }

    animateLayout();
    batch(() => {
      workspace.set(nextSnap);
      collapsedGroups.update((g) => ({ ...g, [saved.status]: false }));
    });

    if (statusChanged) {
      announce(
        t("work.announceMoved", {
          id: saved.identifier,
          status: statusLabel(saved.status),
        }),
      );
      toast.success(
        t("toast.issueStatusSet", {
          id: saved.identifier,
          status: statusLabel(saved.status),
        }),
      );
    } else {
      announce(t("work.announceReordered", { id: saved.identifier }));
    }
    return true;
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
    return false;
  }
}

export function nudgeIssueOrder(issueId: string, direction: "up" | "down"): boolean {
  const issue = issueById(issueId);
  if (!issue) return false;
  const siblings = visibleIssues().filter((i) => i.status === issue.status);
  const idx = siblings.findIndex((i) => i.id === issueId);
  if (idx < 0) return false;
  if (direction === "up" && idx > 0) {
    return moveIssueCommand(issueId, issue.status, {
      anchorIssueId: siblings[idx - 1].id,
      placeBefore: true,
    });
  }
  if (direction === "down" && idx < siblings.length - 1) {
    return moveIssueCommand(issueId, issue.status, {
      anchorIssueId: siblings[idx + 1].id,
      placeBefore: false,
    });
  }
  return false;
}

export function saveLabelCommand(
  name: string,
  colorIndex?: number,
  id?: string | null,
): LabelRecord | null {
  try {
    const idx = colorIndex ?? (labels().length % 8);
    const saved = nativeStore.saveLabel(id ?? null, name, idx);
    refreshSnapshot();
    toast.success(t("toast.labelCreated", { name: saved.name }));
    return saved;
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
    return null;
  }
}

export function deleteLabelCommand(id: string): boolean {
  try {
    const target = labelById(id);
    const removed = nativeStore.deleteLabel(id);
    if (removed) {
      batch(() => {
        if (labelFilter() === id) labelFilter.set("");
        refreshSnapshot();
      });
      toast.info(t("toast.labelDeleted", { name: target?.name ?? "" }));
    }
    return removed;
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
    return false;
  }
}

export function toggleIssueLabelQuick(issueId: string, labelId: string) {
  const issue = issueById(issueId);
  if (!issue) return;
  const has = issue.labelIds.includes(labelId);
  const nextIds = has
    ? issue.labelIds.filter((id) => id !== labelId)
    : [...issue.labelIds, labelId];
  try {
    nativeStore.saveIssue({
      id: issue.id,
      title: issue.title,
      description: issue.description,
      projectId: issue.projectId,
      cycleId: issue.cycleId ?? null,
      status: issue.status,
      priority: issue.priority,
      labelIds: nextIds,
    });
    refreshSnapshot();
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function shiftIssueStatus(issueId: string, direction: "prev" | "next"): boolean {
  const issue = issueById(issueId);
  if (!issue) return false;
  const order = boardMode() ? BOARD_STATUS_ORDER : STATUS_ORDER;
  const idx = order.indexOf(issue.status as (typeof order)[number]);
  if (idx < 0) return false;
  const nextIdx = direction === "prev" ? idx - 1 : idx + 1;
  const nextStatus = order[nextIdx];
  if (!nextStatus) return false;
  return moveIssueCommand(issueId, nextStatus, {
    anchorIssueId: null,
    placeBefore: true,
  });
}

export function deleteIssueCommand(issueId: string) {
  try {
    const target = issueById(issueId);
    nativeStore.deleteIssue(issueId);
    batch(() => {
      refreshSnapshot();
      if (selectedIssueId() === issueId) {
        selectedIssueId.set(null);
        bumpMotion("back");
      }
      issueComposerState.set({ open: false, editingId: null, defaultStatus: "todo" });
    });
    iosNavBridge?.onIssueDeleted(issueId);
    toast.info(t("toast.issueDeleted", { id: target?.identifier ?? "" }));
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function saveWorkLogCommand(input: WorkLogInput): WorkLogRecord {
  const isEdit = Boolean(input.id);
  const saved = nativeStore.saveWorkLog(input);
  const parts = splitMinutes(saved.durationMinutes, saved.workType.includes("休假"));
  batch(() => {
    refreshSnapshot();
    activeDate.set(saved.workDate);
    activeMonth.set(saved.workDate.slice(0, 7));
    if (selectedMonthDay()) {
      selectedMonthDay.set(saved.workDate);
    }
    if (selectedIssueId()) {
      selectedIssueId.set(saved.issueId);
    }
    if (problemOnly() && monthPreviewMemo().blockingLogCount === 0) {
      problemOnly.set(false);
    }
    logComposerState.set({
      open: false,
      editingLogId: null,
      defaultIssueId: null,
      defaultDate: null,
    });
  });

  const val = logValidationById(saved.id);
  const suffix =
    val && val.blockingErrors.length > 0
      ? t("toast.logPendingSuffix")
      : parts.length > 1
        ? t("toast.logSplitSuffix", { rows: parts.length })
        : "";
  toast.success(
    t("toast.logSaved", {
      verb: isEdit ? t("toast.logUpdatedVerb") : t("toast.logCreatedVerb"),
      hours: formatHours(saved.durationMinutes),
      suffix,
    }),
  );
  return saved;
}

export function deleteWorkLogCommand(logId: string) {
  try {
    nativeStore.deleteWorkLog(logId);
    batch(() => {
      refreshSnapshot();
      logComposerState.set({
      open: false,
      editingLogId: null,
      defaultIssueId: null,
      defaultDate: null,
    });
    });
    toast.info(t("toast.logDeleted"));
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function saveProjectCommand(input: ProjectInput): ProjectRecord {
  const isEdit = Boolean(input.id);
  const saved = nativeStore.saveProject(input);
  batch(() => {
    refreshSnapshot();
    projectModalState.set({ open: false, editingId: null });
    if (!iosNavBridge) {
      activePage.set("project");
      selectedObjectId.set(saved.id);
      selectedIssueId.set(null);
      bumpMotion("enter");
    }
  });
  if (!isEdit && iosNavBridge) {
    iosNavBridge.pushProject(saved.id);
  }
  toast.success(
    isEdit
      ? t("toast.projectUpdated")
      : t("toast.projectCreated", { name: saved.name }),
  );
  return saved;
}

export function renameProjectCommand(projectId: string, name: string) {
  const trimmed = name.trim();
  if (!trimmed) return;
  try {
    const updated = nativeStore.renameProject(projectId, trimmed);
    refreshSnapshot();
    toast.success(t("projects.renamedToast", { name: updated.name }));
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function togglePinProjectCommand(projectId: string) {
  const target = projectById(projectId);
  if (!target) return;
  const nextPinned = !target.isPinned;
  try {
    animateLayout();
    nativeStore.setProjectPinned(projectId, nextPinned);
    refreshSnapshot();
    toast.success(
      nextPinned
        ? t("projects.pinnedToast", { name: target.name })
        : t("projects.unpinnedToast", { name: target.name }),
    );
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function reorderProjectCommand(
  projectId: string,
  options: { anchorProjectId: string | null; placeBefore: boolean },
) {
  try {
    animateLayout();
    nativeStore.reorderProject(
      projectId,
      options.anchorProjectId,
      options.placeBefore,
    );
    refreshSnapshot();
    announce(t("projects.reorderedToast"));
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function deleteProjectCommand(projectId: string) {
  try {
    nativeStore.deleteProject(projectId);
    batch(() => {
      refreshSnapshot();
      projectModalState.set({ open: false, editingId: null });
      if (!iosNavBridge && selectedObjectId() === projectId) {
        navigateTo("work");
      }
      const curIssue = selectedIssueId() ? issueById(selectedIssueId()) : undefined;
      if (selectedIssueId() && !curIssue) {
        selectedIssueId.set(null);
      }
    });
    iosNavBridge?.onProjectDeleted(projectId);
    toast.info(t("toast.projectDeleted"));
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function saveCycleCommand(input: CycleInput): CycleRecord {
  const isEdit = Boolean(input.id);
  const saved = nativeStore.saveCycle(input);
  batch(() => {
    refreshSnapshot();
    cycleModalState.set({ open: false, editingId: null });
    if (!iosNavBridge) {
      activePage.set("cycle");
      selectedObjectId.set(saved.id);
      selectedIssueId.set(null);
      bumpMotion("enter");
    }
  });
  if (!isEdit && iosNavBridge) {
    iosNavBridge.pushCycle(saved.id);
  }
  toast.success(
    isEdit
      ? t("toast.cycleUpdated")
      : t("toast.cycleCreated", { name: saved.name }),
  );
  return saved;
}

export async function pickAndImportTemplate(): Promise<TemplateSummary | null> {
  try {
    const picked = await Picker.pickFiles({
      multiple: false,
      filters: [{ name: "Excel (.xlsm)", extensions: ["xlsm"] }],
    });
    const first = picked[0];
    if (!first) return null;
    if (first.status === "tooLarge" || !first.file) {
      toast.danger(t("toast.fileTooLarge"));
      return null;
    }
    const buf = await first.file.arrayBuffer();
    const summary = nativeStore.importTemplateBytes(first.name, new Uint8Array(buf));
    refreshSnapshot();
    toast.success(
      t("toast.templateImported", {
        name: summary.fileName,
        staff: summary.staffId,
      }),
    );
    return summary;
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
    return null;
  }
}

export function importTemplateFromPath(path: string): TemplateSummary | null {
  try {
    const summary = nativeStore.importTemplatePath(path);
    refreshSnapshot();
    toast.success(
      t("toast.templateImported", {
        name: summary.fileName,
        staff: `${summary.staffId} ${summary.staffName}`.trim(),
      }),
    );
    return summary;
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
    return null;
  }
}

export function activateTemplateCommand(templateId: string) {
  try {
    const summary = nativeStore.activateTemplate(templateId);
    refreshSnapshot();
    toast.success(t("toast.templateActivated", { name: summary.fileName }));
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function mapProjectToResourceCommand(
  projectId: string,
  resourceCode: string,
  systemName: string,
  syncCurrentMonth: boolean,
) {
  try {
    const next = nativeStore.applyProjectMapping(
      projectId,
      resourceCode,
      systemName,
      syncCurrentMonth ? activeMonth() : null,
    );
    workspace.set(next);
    toast.success(
      syncCurrentMonth ? t("toast.mappingSynced") : t("toast.mappingSaved"),
    );
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function mapAllProjectsToResourceCommand(
  resourceCode: string,
  systemName: string,
  syncCurrentMonth: boolean,
) {
  try {
    const next = nativeStore.applyResourceToAllProjects(
      resourceCode,
      systemName || null,
      syncCurrentMonth ? activeMonth() : null,
    );
    workspace.set(next);
    toast.success(t("toast.mappedAll", { code: resourceCode }));
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function executeMonthExport(customOutputPath?: string | null): ExportHistoryRecord | null {
  try {
    const record = nativeStore.exportMonth(activeMonth(), customOutputPath ?? null);
    batch(() => {
      refreshSnapshot();
      latestExportRecord.set(record);
    });
    toast.success(t("toast.exported", { rows: record.rowCount }));
    return record;
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
    return null;
  }
}

export function revealPathInFinder(path: string) {
  try {
    nativeStore.revealInFinder(path);
  } catch (err) {
    toast.warning(err instanceof Error ? err.message : String(err));
  }
}

export function resetToDemoWorkspace() {
  try {
    const next = nativeStore.resetDemoData();
    applyPersistedPreferences(next);
    batch(() => {
      workspace.set(next);
      activePage.set("work");
      selectedObjectId.set(null);
      selectedIssueId.set(null);
      workScope.set("current");
      priorityFilter.set(0);
      selectedMonthDay.set(null);
      problemOnly.set(false);
      templateModalOpen.set(false);
      bumpMotion("appear");
    });
    toast.success(t("toast.demoRestored"));
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function clearWorkspaceToEmpty() {
  try {
    const next = nativeStore.clearWorkspaceData();
    applyPersistedPreferences(next);
    batch(() => {
      workspace.set(next);
      activePage.set("work");
      selectedObjectId.set(null);
      selectedIssueId.set(null);
      templateModalOpen.set(false);
      bumpMotion("appear");
    });
    toast.info(t("toast.workspaceCleared"));
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}
