/**
 * Cloud multi-device sync transport supporting Supabase (PostgREST) and Custom REST APIs.
 * Local SQLite remains the offline-first source of truth; sync pulls remote payloads,
 * merges them atomically via LWW (`updated_at`, `sync_version`), and pushes the converged state.
 */

export type CloudSyncProvider = "off" | "supabase" | "custom";

export interface CloudSyncConfig {
  provider: CloudSyncProvider;
  /** Supabase Project URL (`https://xxxx.supabase.co`) or Custom REST endpoint URL. */
  endpoint: string;
  /** Supabase anon/service key or Custom API Bearer token. */
  apiKey: string;
  /** Isolated workspace identifier shared across the user's devices. */
  workspaceId: string;
  /** Supabase table name (defaults to `dayfold_sync_workspaces`). */
  supabaseTable: string;
  /** Automatically push local changes and pull on wake/startup. */
  autoSync: boolean;
}

export const BUILTIN_CLOUD_SYNC_CONFIG: CloudSyncConfig = {
  provider: "supabase",
  endpoint: "https://uczqsciilmygjsootvai.supabase.co",
  apiKey: "sb_publishable_VuOWh55g81vG4yqmIZmB3g_3SRt46Bv",
  workspaceId: "default",
  supabaseTable: "dayfold_sync_workspaces",
  autoSync: true,
};

export const DEFAULT_CLOUD_SYNC_CONFIG: CloudSyncConfig = {
  ...BUILTIN_CLOUD_SYNC_CONFIG,
};

export function isCloudSyncConfigured(cfg: CloudSyncConfig): boolean {
  if (cfg.provider === "off") return false;
  if (!cfg.endpoint.trim()) return false;
  if (!cfg.workspaceId.trim()) return false;
  if (cfg.provider === "supabase" && !cfg.apiKey.trim()) return false;
  return true;
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function buildSupabaseUrl(cfg: CloudSyncConfig): string {
  const tableName = cfg.supabaseTable.trim() || "dayfold_sync_workspaces";
  let base = normalizeBaseUrl(cfg.endpoint);
  // Tolerate users pasting `https://xxx.supabase.co/rest/v1` or `.../rest/v1/<table>` directly.
  const restIdx = base.indexOf("/rest/v1");
  if (restIdx !== -1) {
    base = base.slice(0, restIdx);
  }
  const table = encodeURIComponent(tableName);
  return `${base}/rest/v1/${table}`;
}

function buildCustomUrl(cfg: CloudSyncConfig): string {
  const base = normalizeBaseUrl(cfg.endpoint);
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}workspaceId=${encodeURIComponent(cfg.workspaceId.trim())}`;
}

function buildHeaders(cfg: CloudSyncConfig, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...extra,
  };
  const key = cfg.apiKey.trim();
  if (cfg.provider === "supabase") {
    if (key) {
      headers.apikey = key;
      headers.Authorization = `Bearer ${key}`;
    }
  } else if (cfg.provider === "custom") {
    if (key) {
      headers.Authorization = `Bearer ${key}`;
    }
    headers["X-Dayfold-Workspace"] = cfg.workspaceId.trim();
  }
  return headers;
}

async function readErrorBody(res: Response): Promise<string> {
  try {
    const text = (await res.text()).trim();
    return text ? `${res.status} ${text.slice(0, 180)}` : `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

export interface RemoteSyncDocument {
  payloadJson: string | null;
  revision: number;
  updatedAt: string | null;
}

/** Pulls the remote workspace snapshot JSON from Supabase or Custom REST API. */
export async function pullRemoteSyncDocument(
  cfg: CloudSyncConfig,
): Promise<RemoteSyncDocument> {
  if (!isCloudSyncConfigured(cfg)) {
    throw new Error("Cloud sync is not configured.");
  }

  if (cfg.provider === "supabase") {
    const url = `${buildSupabaseUrl(cfg)}?workspace_id=eq.${encodeURIComponent(
      cfg.workspaceId.trim(),
    )}&select=payload,updated_at,revision&limit=1`;
    const res = await fetch(url, {
      method: "GET",
      headers: buildHeaders(cfg),
    });
    if (!res.ok) {
      throw new Error(await readErrorBody(res));
    }
    const rows = (await res.json()) as Array<{
      payload?: unknown;
      updated_at?: string;
      revision?: number;
    }>;
    const first = Array.isArray(rows) ? rows[0] : undefined;
    if (!first || !first.payload) {
      return { payloadJson: null, revision: 0, updatedAt: null };
    }
    const payloadJson =
      typeof first.payload === "string"
        ? first.payload
        : JSON.stringify(first.payload);
    return {
      payloadJson,
      revision: Number(first.revision ?? 0) || 0,
      updatedAt: first.updated_at ?? null,
    };
  }

  // Custom REST API
  const url = buildCustomUrl(cfg);
  const res = await fetch(url, {
    method: "GET",
    headers: buildHeaders(cfg),
  });
  if (res.status === 404) {
    return { payloadJson: null, revision: 0, updatedAt: null };
  }
  if (!res.ok) {
    throw new Error(await readErrorBody(res));
  }
  const body = (await res.json()) as {
    payload?: unknown;
    updatedAt?: string;
    revision?: number;
    schemaVersion?: number;
  };
  const rawPayload =
    body && typeof body === "object" && "payload" in body
      ? body.payload
      : body && typeof body === "object" && "schemaVersion" in body
        ? body
        : null;
  if (!rawPayload) {
    return { payloadJson: null, revision: 0, updatedAt: null };
  }
  return {
    payloadJson:
      typeof rawPayload === "string" ? rawPayload : JSON.stringify(rawPayload),
    revision: Number(body.revision ?? 0) || 0,
    updatedAt: body.updatedAt ?? null,
  };
}

/** Pushes the converged local sync payload JSON to Supabase or Custom REST API. */
export async function pushRemoteSyncDocument(
  cfg: CloudSyncConfig,
  payloadJson: string,
  nextRevision: number,
): Promise<{ updatedAt: string; revision: number }> {
  if (!isCloudSyncConfigured(cfg)) {
    throw new Error("Cloud sync is not configured.");
  }
  const parsedPayload = JSON.parse(payloadJson) as Record<string, unknown>;
  const updatedAt = new Date().toISOString();

  if (cfg.provider === "supabase") {
    const url = `${buildSupabaseUrl(cfg)}?on_conflict=workspace_id`;
    const res = await fetch(url, {
      method: "POST",
      headers: buildHeaders(cfg, {
        Prefer: "resolution=merge-duplicates,return=minimal",
      }),
      body: JSON.stringify([
        {
          workspace_id: cfg.workspaceId.trim(),
          payload: parsedPayload,
          updated_at: updatedAt,
          revision: nextRevision,
        },
      ]),
    });
    if (!res.ok) {
      throw new Error(await readErrorBody(res));
    }
    return { updatedAt, revision: nextRevision };
  }

  // Custom REST API
  const url = buildCustomUrl(cfg);
  const res = await fetch(url, {
    method: "PUT",
    headers: buildHeaders(cfg),
    body: JSON.stringify({
      workspaceId: cfg.workspaceId.trim(),
      updatedAt,
      revision: nextRevision,
      payload: parsedPayload,
    }),
  });
  if (!res.ok) {
    throw new Error(await readErrorBody(res));
  }
  return { updatedAt, revision: nextRevision };
}

/** Verifies connectivity and credentials against the configured Supabase or Custom API server. */
export async function testCloudSyncConnection(
  cfg: CloudSyncConfig,
): Promise<{ ok: boolean; hasRemoteData: boolean; revision: number }> {
  const doc = await pullRemoteSyncDocument(cfg);
  return {
    ok: true,
    hasRemoteData: Boolean(doc.payloadJson),
    revision: doc.revision,
  };
}
