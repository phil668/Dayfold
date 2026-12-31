import { batch, Clipboard, openUrl, signal } from "nsh";
import {
  GitLabClient,
  type GitLabConfigState,
  type GitLabDuplicateMatch,
  type GitLabIssueLinkInput,
  type GitLabIssueLinkRecord,
  type GitLabMediaAttachment,
  type GitLabMediaCacheStats,
  type GitLabRemoteIssueSnapshot,
} from "dayfold-native";
import {
  formatLastSyncedLabel,
  getNativeStore,
  openAppearanceModal,
  openIssueDetail,
  refreshWorkspaceSnapshot,
  registerGitLabStoreHook,
  setIssueComposerOpen,
  storageDir,
  t,
} from "./store";
import { animateLayout, toast } from "./ui";

export interface ParsedGitLabError {
  code: string;
  httpStatus?: number | null;
  retryAfterSeconds?: number | null;
  message: string;
  needsSettings?: boolean;
}

export interface GitLabMediaRuntimeState {
  status: "idle" | "downloading" | "ready" | "error";
  fileUrl: string | null;
  localPath: string | null;
  mimeType: string | null;
  sizeBytes: number;
  pinnedOffline: boolean;
  error: ParsedGitLabError | null;
}

const EMPTY_CONFIG: GitLabConfigState = {
  instanceBaseUrl: "",
  username: "",
  displayName: "",
  connectedAt: "",
  hasToken: false,
};

const EMPTY_CACHE_STATS: GitLabMediaCacheStats = {
  cacheCount: 0,
  cacheBytes: 0,
  offlineCount: 0,
  offlineBytes: 0,
};

function readInitialConfig(): GitLabConfigState {
  try {
    return getNativeStore().getGitlabConfig();
  } catch {
    return { ...EMPTY_CONFIG };
  }
}

function readInitialCacheStats(): GitLabMediaCacheStats {
  try {
    return getNativeStore().gitlabMediaCacheStats();
  } catch {
    return { ...EMPTY_CACHE_STATS };
  }
}

const configState = signal<GitLabConfigState>(readInitialConfig());
const cacheStatsState = signal<GitLabMediaCacheStats>(readInitialCacheStats());
const loadedLinksByIssue = signal<Record<string, GitLabIssueLinkRecord | null>>({});
const refreshingByIssue = signal<Record<string, boolean>>({});
const refreshErrorByIssue = signal<Record<string, ParsedGitLabError | null>>({});
const mediaStateByKey = signal<Record<string, GitLabMediaRuntimeState>>({});
const mediaPreviewModal = signal<{
  title: string;
  fileUrl: string;
} | null>(null);

// Existing-task link modal / sheet state (shared between desktop and iOS)
const linkModalState = signal<{
  open: boolean;
  issueId: string | null;
}>({ open: false, issueId: null });

// In-flight request coalescing & stale-response sequence tracking
const inflightFetchMap = new Map<string, Promise<GitLabRemoteIssueSnapshot>>();
const inflightMediaMap = new Map<string, Promise<GitLabMediaRuntimeState>>();
let sessionRevision = 0;

/** Formats a byte count into a concise human-readable label (`12 KB`, `1.4 MB`). */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Formats an ISO timestamp into a concise local date/time label (`12/31 12:45`). */
export function formatGitLabTimestamp(iso: string | null | undefined): string {
  if (!iso) return "";
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const d = String(dt.getDate()).padStart(2, "0");
    const hh = String(dt.getHours()).padStart(2, "0");
    const mm = String(dt.getMinutes()).padStart(2, "0");
    return `${m}/${d} ${hh}:${mm}`;
  } catch {
    return iso;
  }
}

/** Parses structured `GITLAB_ERR:{...}` messages from Rust into localized user-facing errors. */
export function parseGitLabError(err: unknown): ParsedGitLabError {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const marker = "GITLAB_ERR:";
  const idx = raw.indexOf(marker);
  let code = "unknown";
  let httpStatus: number | null = null;
  let retryAfterSeconds: number | null = null;
  let detail = raw;

  if (idx !== -1) {
    try {
      const parsed = JSON.parse(raw.slice(idx + marker.length)) as {
        code?: string;
        httpStatus?: number | null;
        retryAfterSeconds?: number | null;
        detail?: string;
      };
      if (parsed.code) code = parsed.code;
      httpStatus = parsed.httpStatus ?? null;
      retryAfterSeconds = parsed.retryAfterSeconds ?? null;
      if (parsed.detail) detail = parsed.detail;
    } catch {
      // Fallback to raw sanitized message
    }
  }

  let message = detail;
  let needsSettings = false;

  switch (code) {
    case "unreachable":
      message = t("gitlab.errUnreachable");
      break;
    case "tls_error":
      message = t("gitlab.errTls");
      break;
    case "unauthorized":
      message = t("gitlab.errUnauthorized");
      needsSettings = true;
      break;
    case "forbidden":
      message = t("gitlab.errForbidden");
      needsSettings = true;
      break;
    case "not_found":
      message = t("gitlab.errNotFound");
      break;
    case "rate_limited":
      message = retryAfterSeconds
        ? t("gitlab.errRateLimited", { sec: retryAfterSeconds })
        : t("gitlab.errRateLimitedGeneric");
      break;
    case "server_error":
      message = t("gitlab.errServer");
      break;
    case "unexpected_html":
      message = t("gitlab.errHtml");
      break;
    case "redirect_blocked":
      message = t("gitlab.errRedirect");
      break;
    case "not_configured":
      message = t("gitlab.errNotConfigured");
      needsSettings = true;
      break;
    case "upload_unsupported":
    case "unsupported_media_type":
      message = t("gitlab.errUploadUnsupported");
      break;
    case "file_too_large":
      message = t("gitlab.errFileTooLarge");
      break;
    case "disk_full":
      message = t("gitlab.errDiskFull");
      break;
    default:
      break;
  }

  return {
    code,
    httpStatus,
    retryAfterSeconds,
    message,
    needsSettings,
  };
}

/** Converts a fetched remote snapshot into a DB link input payload (preserving raw strings verbatim). */
export function snapshotToLinkInput(
  snap: GitLabRemoteIssueSnapshot,
): GitLabIssueLinkInput {
  return {
    instanceBaseUrl: snap.instanceBaseUrl,
    projectId: snap.projectId,
    iid: snap.iid,
    projectPath: snap.projectPath,
    webUrl: snap.webUrl,
    remoteTitle: snap.remoteTitle,
    descriptionMd: snap.descriptionMd ?? null,
    remoteState: snap.remoteState,
    remoteUpdatedAt: snap.remoteUpdatedAt,
    remoteLabels: snap.remoteLabels,
    remoteAssignees: snap.remoteAssignees,
    fetchedAt: snap.fetchedAt,
  };
}

// --- Reactive getters ---

export const gitlabConfig = () => configState();
export const isGitLabConnected = () => {
  const cfg = configState();
  return Boolean(cfg.instanceBaseUrl && cfg.username && cfg.hasToken);
};
export const gitlabCacheStats = () => cacheStatsState();
export const gitlabLinkModal = () => linkModalState();
export const gitlabMediaPreview = () => mediaPreviewModal();
export const setGitLabMediaPreview = (
  next: { title: string; fileUrl: string } | null,
) => mediaPreviewModal.set(next);

export function gitlabLinkForIssue(issueId: string): GitLabIssueLinkRecord | null {
  return loadedLinksByIssue()[issueId] ?? null;
}

export function isRefreshingGitLabIssue(issueId: string): boolean {
  return Boolean(refreshingByIssue()[issueId]);
}

export function gitlabRefreshErrorForIssue(
  issueId: string,
): ParsedGitLabError | null {
  return refreshErrorByIssue()[issueId] ?? null;
}

export function gitlabMediaState(cacheKey: string): GitLabMediaRuntimeState {
  return (
    mediaStateByKey()[cacheKey] ?? {
      status: "idle",
      fileUrl: null,
      localPath: null,
      mimeType: null,
      sizeBytes: 0,
      pinnedOffline: false,
      error: null,
    }
  );
}

export function reloadGitLabConfig() {
  configState.set(readInitialConfig());
  cacheStatsState.set(readInitialCacheStats());
}

/** Loads (or reloads) the full GitLab Issue link record for `issueId` from local SQLite on demand. */
export function loadGitLabLinkForIssue(
  issueId: string,
): GitLabIssueLinkRecord | null {
  try {
    const rec = getNativeStore().getGitlabIssueLink(issueId);
    loadedLinksByIssue.update((prev) => ({ ...prev, [issueId]: rec ?? null }));
    return rec ?? null;
  } catch {
    return null;
  }
}

/** Resets in-memory GitLab reactive caches (e.g., after cloud sync or test DB reopen). */
export function refreshLoadedGitLabLinks(resetAll = false) {
  if (resetAll) {
    sessionRevision += 1;
    inflightFetchMap.clear();
    inflightMediaMap.clear();
    batch(() => {
      configState.set(readInitialConfig());
      cacheStatsState.set(readInitialCacheStats());
      loadedLinksByIssue.set({});
      refreshingByIssue.set({});
      refreshErrorByIssue.set({});
      mediaStateByKey.set({});
      linkModalState.set({ open: false, issueId: null });
      mediaPreviewModal.set(null);
    });
    return;
  }
  const trackedIds = Object.keys(loadedLinksByIssue());
  if (trackedIds.length === 0) return;
  const next: Record<string, GitLabIssueLinkRecord | null> = {};
  const store = getNativeStore();
  for (const id of trackedIds) {
    try {
      next[id] = store.getGitlabIssueLink(id) ?? null;
    } catch {
      next[id] = null;
    }
  }
  loadedLinksByIssue.set(next);
}

// Register lifecycle sync hook with `src/store.ts`
registerGitLabStoreHook((kind) => {
  if (kind === "reopened") {
    refreshLoadedGitLabLinks(true);
  } else {
    refreshLoadedGitLabLinks(false);
  }
});

// --- Connection & Cache Commands ---

export async function testGitLabConnectionCommand(
  instanceUrl: string,
  token: string,
): Promise<
  | { ok: true; username: string; displayName: string; instanceBaseUrl: string }
  | { ok: false; error: ParsedGitLabError }
> {
  try {
    const res = await GitLabClient.testConnection(instanceUrl, token);
    return {
      ok: true,
      username: res.username,
      displayName: res.displayName,
      instanceBaseUrl: res.instanceBaseUrl,
    };
  } catch (err) {
    return { ok: false, error: parseGitLabError(err) };
  }
}

export async function saveGitLabCredentialsCommand(
  instanceUrl: string,
  token: string,
): Promise<
  | { ok: true; config: GitLabConfigState }
  | { ok: false; error: ParsedGitLabError }
> {
  const prev = configState();
  try {
    const res = await GitLabClient.verifyAndSaveCredentials(
      instanceUrl,
      token,
      prev.instanceBaseUrl || null,
      prev.username || null,
    );
    const saved = getNativeStore().saveGitlabConfig(
      res.instanceBaseUrl,
      res.username,
      res.displayName,
    );
    sessionRevision += 1;
    inflightFetchMap.clear();
    configState.set(saved);
    toast.success(t("gitlab.savedToast", { user: saved.username }));
    return { ok: true, config: saved };
  } catch (err) {
    // Verification failed: previous working config remains untouched!
    return { ok: false, error: parseGitLabError(err) };
  }
}

export function disconnectGitLabCommand() {
  const prev = configState();
  try {
    sessionRevision += 1;
    inflightFetchMap.clear();
    inflightMediaMap.clear();
    if (prev.instanceBaseUrl && prev.username) {
      GitLabClient.disconnectCredentials(prev.instanceBaseUrl, prev.username);
    }
    const cleared = getNativeStore().clearGitlabConfig();
    batch(() => {
      configState.set(cleared);
      refreshingByIssue.set({});
      mediaStateByKey.update((prevMap) => {
        const nextMap: Record<string, GitLabMediaRuntimeState> = {};
        for (const [k, v] of Object.entries(prevMap)) {
          nextMap[k] =
            v.status === "downloading" ? { ...v, status: "idle" } : v;
        }
        return nextMap;
      });
    });
    toast.info(t("gitlab.disconnectedToast"));
  } catch (err) {
    toast.danger(parseGitLabError(err).message);
  }
}

export function clearGitLabMediaCacheCommand(includeOffline = false) {
  try {
    const stats = getNativeStore().clearGitlabMediaCache(includeOffline);
    batch(() => {
      cacheStatsState.set(stats);
      mediaStateByKey.update((prevMap) => {
        const nextMap: Record<string, GitLabMediaRuntimeState> = {};
        for (const [k, v] of Object.entries(prevMap)) {
          if (!includeOffline && v.pinnedOffline) {
            nextMap[k] = v;
          }
        }
        return nextMap;
      });
    });
    toast.info(t("gitlab.cacheClearedToast"));
  } catch (err) {
    toast.danger(parseGitLabError(err).message);
  }
}

export function cleanupIncompleteGitLabMedia() {
  try {
    GitLabClient.cleanupIncompleteMedia(storageDir());
  } catch {
    // Non-fatal cleanup
  }
}

// --- Preview, Duplicate Detection, Link, Refresh, Unlink ---

export interface GitLabPreviewResult {
  snapshot: GitLabRemoteIssueSnapshot | null;
  duplicate: GitLabDuplicateMatch | null;
  error: ParsedGitLabError | null;
}

/**
 * Validates and previews a pasted GitLab Issue URL (never creates any local task).
 * Checks known local links first, then fetches from the configured instance with request coalescing,
 * then checks duplicate `(instance_base_url, project_id, iid)`.
 */
export async function previewGitLabIssueUrlCommand(
  rawUrl: string,
): Promise<GitLabPreviewResult> {
  const cfg = configState();
  if (!cfg.instanceBaseUrl || !cfg.username || !cfg.hasToken) {
    return {
      snapshot: null,
      duplicate: null,
      error: {
        code: "not_configured",
        message: t("gitlab.errNotConfigured"),
        needsSettings: true,
      },
    };
  }

  let parsed;
  try {
    parsed = GitLabClient.parseIssueUrl(rawUrl, cfg.instanceBaseUrl);
  } catch (err) {
    return {
      snapshot: null,
      duplicate: null,
      error: {
        code: "invalid_url",
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }

  // Fast pre-network duplicate check against known canonical web URL
  try {
    const knownDup = getNativeStore().findGitlabDuplicateByUrl(
      parsed.canonicalWebUrl,
    );
    if (knownDup) {
      const existingLink = getNativeStore().getGitlabIssueLink(knownDup.issueId);
      const cachedSnap: GitLabRemoteIssueSnapshot | null = existingLink
        ? {
            instanceBaseUrl: existingLink.instanceBaseUrl,
            projectId: existingLink.projectId,
            iid: existingLink.iid,
            projectPath: existingLink.projectPath,
            webUrl: existingLink.webUrl,
            remoteTitle: existingLink.remoteTitle,
            descriptionMd: existingLink.descriptionMd ?? null,
            remoteState: existingLink.remoteState,
            remoteUpdatedAt: existingLink.remoteUpdatedAt,
            remoteLabels: existingLink.remoteLabels,
            remoteAssignees: existingLink.remoteAssignees,
            fetchedAt: existingLink.fetchedAt,
          }
        : null;
      return {
        snapshot: cachedSnap,
        duplicate: knownDup,
        error: null,
      };
    }
  } catch {
    // Continue to network fetch
  }

  const reqKey = `path:${cfg.instanceBaseUrl}:${parsed.projectPath}:${parsed.iid}`;
  const reqRev = sessionRevision;
  let promise = inflightFetchMap.get(reqKey);
  if (!promise) {
    promise = GitLabClient.fetchIssueByUrl(
      rawUrl,
      cfg.instanceBaseUrl,
      cfg.username,
    ).finally(() => {
      inflightFetchMap.delete(reqKey);
    });
    inflightFetchMap.set(reqKey, promise);
  }

  try {
    const remote = await promise;
    if (reqRev !== sessionRevision) {
      return { snapshot: null, duplicate: null, error: null };
    }
    const remoteDup = getNativeStore().findGitlabDuplicateByRemote(
      remote.instanceBaseUrl,
      remote.projectId,
      remote.iid,
    );
    return {
      snapshot: remote,
      duplicate: remoteDup ?? null,
      error: null,
    };
  } catch (err) {
    if (reqRev !== sessionRevision) {
      return { snapshot: null, duplicate: null, error: null };
    }
    return {
      snapshot: null,
      duplicate: null,
      error: parseGitLabError(err),
    };
  }
}

export function openGitLabLinkModal(issueId: string) {
  linkModalState.set({ open: true, issueId });
}

export function setGitLabLinkModalOpen(open: boolean) {
  if (!open) {
    linkModalState.set({ open: false, issueId: null });
  }
}

export function linkExistingIssueToGitLabCommand(
  issueId: string,
  snap: GitLabRemoteIssueSnapshot,
  replaceExisting = false,
): GitLabIssueLinkRecord | null {
  try {
    const saved = getNativeStore().linkExistingIssueToGitlab(
      issueId,
      snapshotToLinkInput(snap),
      replaceExisting,
    );
    animateLayout();
    batch(() => {
      loadedLinksByIssue.update((prev) => ({ ...prev, [issueId]: saved }));
      refreshErrorByIssue.update((prev) => ({ ...prev, [issueId]: null }));
      linkModalState.set({ open: false, issueId: null });
      refreshWorkspaceSnapshot();
    });
    toast.success(t("gitlab.linkedToast", { iid: saved.iid }));
    return saved;
  } catch (err) {
    toast.danger(parseGitLabError(err).message);
    return null;
  }
}

/** Manually refreshes a linked issue by stored numeric `project_id` + `iid`. Keeps cached content on error. */
export async function refreshGitLabIssueCommand(
  issueId: string,
): Promise<boolean> {
  const existing =
    loadedLinksByIssue()[issueId] ?? loadGitLabLinkForIssue(issueId);
  if (!existing) return false;

  const cfg = configState();
  if (!cfg.instanceBaseUrl || !cfg.username || !cfg.hasToken) {
    refreshErrorByIssue.update((prev) => ({
      ...prev,
      [issueId]: {
        code: "not_configured",
        message: t("gitlab.errNotConfigured"),
        needsSettings: true,
      },
    }));
    return false;
  }

  // Ensure the configured instance matches this link's instance before sending credentials.
  if (cfg.instanceBaseUrl !== existing.instanceBaseUrl) {
    refreshErrorByIssue.update((prev) => ({
      ...prev,
      [issueId]: {
        code: "not_configured",
        message: t("gitlab.errNotConfigured"),
        needsSettings: true,
      },
    }));
    return false;
  }

  const reqKey = `id:${existing.instanceBaseUrl}:${existing.projectId}:${existing.iid}`;
  const reqRev = sessionRevision;
  refreshingByIssue.update((prev) => ({ ...prev, [issueId]: true }));
  refreshErrorByIssue.update((prev) => ({ ...prev, [issueId]: null }));

  let promise = inflightFetchMap.get(reqKey);
  if (!promise) {
    promise = GitLabClient.refreshIssueById(
      existing.instanceBaseUrl,
      cfg.username,
      existing.projectId,
      existing.iid,
      existing.projectPath,
      existing.webUrl,
    ).finally(() => {
      inflightFetchMap.delete(reqKey);
    });
    inflightFetchMap.set(reqKey, promise);
  }

  try {
    const remote = await promise;
    // Discard late response if credentials changed or link was unlinked while in-flight.
    if (reqRev !== sessionRevision) return false;
    const stillLinked = getNativeStore().getGitlabIssueLink(issueId);
    if (!stillLinked || stillLinked.id !== existing.id) {
      return false;
    }

    const updated = getNativeStore().refreshGitlabIssueLink(
      issueId,
      snapshotToLinkInput(remote),
    );
    batch(() => {
      loadedLinksByIssue.update((prev) => ({ ...prev, [issueId]: updated }));
      refreshErrorByIssue.update((prev) => ({ ...prev, [issueId]: null }));
      refreshWorkspaceSnapshot();
    });
    toast.success(t("gitlab.refreshedToast", { iid: updated.iid }));
    return true;
  } catch (err) {
    if (reqRev !== sessionRevision) return false;
    const parsedErr = parseGitLabError(err);
    refreshErrorByIssue.update((prev) => ({ ...prev, [issueId]: parsedErr }));
    return false;
  } finally {
    refreshingByIssue.update((prev) => ({ ...prev, [issueId]: false }));
  }
}

export function unlinkGitLabIssueCommand(issueId: string): boolean {
  try {
    const ok = getNativeStore().unlinkGitlabIssue(issueId);
    if (ok) {
      animateLayout();
      batch(() => {
        loadedLinksByIssue.update((prev) => ({ ...prev, [issueId]: null }));
        refreshErrorByIssue.update((prev) => ({ ...prev, [issueId]: null }));
        cacheStatsState.set(readInitialCacheStats());
        refreshWorkspaceSnapshot();
      });
      toast.info(t("gitlab.unlinkedToast"));
    }
    return ok;
  } catch (err) {
    toast.danger(parseGitLabError(err).message);
    return false;
  }
}

// --- Media Cache Lookup, Download, Offline Save & Cancel ---

/** Hydrates reactive media state from local SQLite + disk without making any network call. */
export function hydrateGitLabMediaFromCache(
  cacheKey: string,
): GitLabMediaRuntimeState {
  const existing = mediaStateByKey()[cacheKey];
  if (existing && (existing.status === "ready" || existing.status === "downloading")) {
    return existing;
  }
  try {
    const cached = getNativeStore().getGitlabMediaCache(cacheKey);
    if (cached && cached.existsOnDisk && cached.fileUrl) {
      const ready: GitLabMediaRuntimeState = {
        status: "ready",
        fileUrl: cached.fileUrl,
        localPath: cached.localPath,
        mimeType: cached.mimeType,
        sizeBytes: cached.sizeBytes,
        pinnedOffline: cached.pinnedOffline,
        error: null,
      };
      mediaStateByKey.update((prev) => ({ ...prev, [cacheKey]: ready }));
      return ready;
    }
  } catch {
    // Missing or unreadable cache entry must never break Markdown display.
  }
  return gitlabMediaState(cacheKey);
}

/** Downloads a trusted GitLab project upload via GitLab 17.4+ API to local cache or offline storage. */
export async function downloadGitLabMediaCommand(
  link: GitLabIssueLinkRecord,
  attachment: GitLabMediaAttachment,
  options?: { pinOffline?: boolean },
): Promise<GitLabMediaRuntimeState> {
  const pinOffline = Boolean(options?.pinOffline);
  const key = attachment.cacheKey;

  if (
    !attachment.isTrustedUpload ||
    !attachment.uploadSecret ||
    !attachment.uploadFilename
  ) {
    const errState: GitLabMediaRuntimeState = {
      status: "error",
      fileUrl: null,
      localPath: null,
      mimeType: null,
      sizeBytes: 0,
      pinnedOffline: false,
      error: {
        code: "upload_unsupported",
        message: t("gitlab.errUploadUnsupported"),
      },
    };
    mediaStateByKey.update((prev) => ({ ...prev, [key]: errState }));
    return errState;
  }

  // Fast path: already cached locally on disk
  const local = hydrateGitLabMediaFromCache(key);
  if (local.status === "ready" && local.localPath) {
    if (pinOffline && !local.pinnedOffline) {
      return await saveGitLabMediaOfflineCommand(link, attachment);
    }
    return local;
  }

  const cfg = configState();
  if (
    !cfg.instanceBaseUrl ||
    !cfg.username ||
    !cfg.hasToken ||
    cfg.instanceBaseUrl !== link.instanceBaseUrl
  ) {
    const needCfgState: GitLabMediaRuntimeState = {
      status: "error",
      fileUrl: null,
      localPath: null,
      mimeType: null,
      sizeBytes: 0,
      pinnedOffline: false,
      error: {
        code: "not_configured",
        message: t("gitlab.mediaNeedWifi"),
        needsSettings: true,
      },
    };
    mediaStateByKey.update((prev) => ({ ...prev, [key]: needCfgState }));
    return needCfgState;
  }

  const inflight = inflightMediaMap.get(key);
  if (inflight) return inflight;

  const reqRev = sessionRevision;
  mediaStateByKey.update((prev) => ({
    ...prev,
    [key]: {
      status: "downloading",
      fileUrl: null,
      localPath: null,
      mimeType: null,
      sizeBytes: 0,
      pinnedOffline: pinOffline,
      error: null,
    },
  }));

  const work = (async (): Promise<GitLabMediaRuntimeState> => {
    try {
      const res = await GitLabClient.downloadMediaAttachment(
        storageDir(),
        link.instanceBaseUrl,
        cfg.username,
        link.projectId,
        attachment.uploadSecret!,
        attachment.uploadFilename!,
        attachment.kind,
        pinOffline,
      );
      if (reqRev !== sessionRevision) {
        return gitlabMediaState(key);
      }
      const saved = getNativeStore().upsertGitlabMediaCache(
        res.cacheKey,
        link.instanceBaseUrl,
        link.projectId,
        `${attachment.uploadSecret}/${attachment.uploadFilename}`,
        attachment.uploadFilename!,
        res.mimeType,
        res.sizeBytes,
        res.localPath,
        res.pinnedOffline,
      );
      const ready: GitLabMediaRuntimeState = {
        status: "ready",
        fileUrl: saved.fileUrl,
        localPath: saved.localPath,
        mimeType: saved.mimeType,
        sizeBytes: saved.sizeBytes,
        pinnedOffline: saved.pinnedOffline,
        error: null,
      };
      batch(() => {
        mediaStateByKey.update((prev) => ({ ...prev, [key]: ready }));
        cacheStatsState.set(readInitialCacheStats());
      });
      if (pinOffline) {
        toast.success(t("gitlab.mediaSavedOfflineToast"));
      }
      return ready;
    } catch (err) {
      const parsed = parseGitLabError(err);
      const nextState: GitLabMediaRuntimeState =
        parsed.code === "cancelled"
          ? {
              status: "idle",
              fileUrl: null,
              localPath: null,
              mimeType: null,
              sizeBytes: 0,
              pinnedOffline: false,
              error: null,
            }
          : {
              status: "error",
              fileUrl: null,
              localPath: null,
              mimeType: null,
              sizeBytes: 0,
              pinnedOffline: false,
              error: parsed,
            };
      mediaStateByKey.update((prev) => ({ ...prev, [key]: nextState }));
      return nextState;
    } finally {
      inflightMediaMap.delete(key);
    }
  })();

  inflightMediaMap.set(key, work);
  return work;
}

/** Promotes a cached media file into persistent offline storage (or downloads directly to offline storage). */
export async function saveGitLabMediaOfflineCommand(
  link: GitLabIssueLinkRecord,
  attachment: GitLabMediaAttachment,
): Promise<GitLabMediaRuntimeState> {
  const key = attachment.cacheKey;
  const current = hydrateGitLabMediaFromCache(key);
  if (current.status === "ready" && current.pinnedOffline) {
    return current;
  }
  if (current.status === "ready" && current.localPath && current.mimeType) {
    try {
      const promoted = await GitLabClient.promoteMediaOffline(
        storageDir(),
        current.localPath,
        key,
        current.mimeType,
      );
      const saved = getNativeStore().upsertGitlabMediaCache(
        promoted.cacheKey,
        link.instanceBaseUrl,
        link.projectId,
        `${attachment.uploadSecret ?? ""}/${attachment.uploadFilename ?? attachment.label}`,
        attachment.uploadFilename ?? attachment.label,
        promoted.mimeType,
        promoted.sizeBytes,
        promoted.localPath,
        true,
      );
      const ready: GitLabMediaRuntimeState = {
        status: "ready",
        fileUrl: saved.fileUrl,
        localPath: saved.localPath,
        mimeType: saved.mimeType,
        sizeBytes: saved.sizeBytes,
        pinnedOffline: true,
        error: null,
      };
      batch(() => {
        mediaStateByKey.update((prev) => ({ ...prev, [key]: ready }));
        cacheStatsState.set(readInitialCacheStats());
      });
      toast.success(t("gitlab.mediaSavedOfflineToast"));
      return ready;
    } catch (err) {
      const parsed = parseGitLabError(err);
      toast.danger(parsed.message);
      return current;
    }
  }
  return await downloadGitLabMediaCommand(link, attachment, { pinOffline: true });
}

export function cancelGitLabMediaDownloadCommand(cacheKey: string) {
  try {
    GitLabClient.cancelMediaDownload(cacheKey);
  } catch {
    // Ignore
  }
  mediaStateByKey.update((prev) => ({
    ...prev,
    [cacheKey]: {
      status: "idle",
      fileUrl: null,
      localPath: null,
      mimeType: null,
      sizeBytes: 0,
      pinnedOffline: false,
      error: null,
    },
  }));
}

export async function copyGitLabLinkCommand(url: string) {
  try {
    await Clipboard.writeText(url);
    toast.success(t("gitlab.copiedLinkToast"));
  } catch {
    // Ignore clipboard unavailability
  }
}

export async function openSafeExternalUrl(url: string) {
  const trimmed = url.trim();
  const low = trimmed.toLowerCase();
  if (
    !low.startsWith("https://") &&
    !low.startsWith("http://") &&
    !low.startsWith("mailto:")
  ) {
    toast.warning(t("gitlab.errUnsafeLink"));
    return;
  }
  try {
    await openUrl(trimmed);
  } catch (err) {
    toast.danger(err instanceof Error ? err.message : String(err));
  }
}

export function openExistingDuplicateIssue(issueId: string) {
  openIssueDetail(issueId);
}

export function openGitLabSettingsEntry() {
  setIssueComposerOpen(false);
  linkModalState.set({ open: false, issueId: null });
  openAppearanceModal();
}

export { formatLastSyncedLabel };
