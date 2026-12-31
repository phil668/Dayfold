//! SQLite storage engine, schema migrations, daily backups, and monthly timesheet orchestration.

use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::Local;
use rusqlite::{Connection, OptionalExtension, backup::Backup, params};
use uuid::Uuid;

use crate::gitlab::{keychain as gitlab_keychain, media as gitlab_media};
use crate::models::{
    CycleInput, CycleRecord, ExportHistoryRecord, ExportRowPreview, GitLabConfigState,
    GitLabDuplicateMatch, GitLabIssueLinkInput, GitLabIssueLinkRecord, GitLabIssueLinkSummary,
    GitLabMediaCacheRecord, GitLabMediaCacheStats, IdeaChecklistItem, IdeaImageAttachment,
    IdeaInput, IdeaRecord, IssueInput, IssueRecord, LabelRecord, LogValidation, MonthPreview,
    ProjectInput, ProjectRecord, SyncMergeReport, TemplateSummary, WorkLogInput, WorkLogRecord,
    WorkspaceSnapshot,
};
use crate::xlsm::{
    DEFAULT_WORK_TYPES, ParsedWorkbook, XlsmRowToWrite, load_workbook, minutes_to_hours_text,
    sha256_hex, split_minutes, write_month_rows,
};

const MIGRATION_V1: &str = r#"
CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    icon TEXT NOT NULL,
    color_index INTEGER NOT NULL DEFAULT 0,
    default_resource_code TEXT NOT NULL DEFAULT '',
    default_system TEXT NOT NULL DEFAULT '',
    budget_minutes INTEGER NOT NULL DEFAULT 4800,
    sort_order INTEGER NOT NULL DEFAULT 0,
    sync_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS cycles (
    id TEXT PRIMARY KEY,
    number INTEGER NOT NULL,
    name TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    sync_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS issues (
    id TEXT PRIMARY KEY,
    identifier TEXT NOT NULL,
    seq_num INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    project_id TEXT NOT NULL,
    cycle_id TEXT,
    status TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 2,
    sync_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS labels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color_index INTEGER NOT NULL DEFAULT 0,
    sync_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS issue_labels (
    issue_id TEXT NOT NULL,
    label_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (issue_id, label_id)
);

CREATE TABLE IF NOT EXISTS work_logs (
    id TEXT PRIMARY KEY,
    issue_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    work_date TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL,
    activity TEXT NOT NULL,
    deliverable TEXT NOT NULL DEFAULT '',
    follow_activity INTEGER NOT NULL DEFAULT 1,
    work_type TEXT NOT NULL,
    system_name TEXT NOT NULL DEFAULT '',
    resource_code TEXT NOT NULL DEFAULT '',
    sync_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS timesheet_templates (
    id TEXT PRIMARY KEY,
    file_name TEXT NOT NULL,
    stored_path TEXT NOT NULL,
    sha256 TEXT NOT NULL UNIQUE,
    is_active INTEGER NOT NULL DEFAULT 0,
    parsed_json TEXT NOT NULL,
    imported_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS timesheet_mappings (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL UNIQUE,
    template_id TEXT,
    resource_code TEXT NOT NULL DEFAULT '',
    system_name TEXT NOT NULL DEFAULT '',
    default_work_type TEXT NOT NULL DEFAULT '',
    sync_version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS export_history (
    id TEXT PRIMARY KEY,
    template_id TEXT NOT NULL,
    template_name TEXT NOT NULL,
    month TEXT NOT NULL,
    output_path TEXT NOT NULL,
    row_count INTEGER NOT NULL,
    total_minutes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_issues_project ON issues(project_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_issues_cycle ON issues(cycle_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_work_logs_date ON work_logs(work_date) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_work_logs_issue ON work_logs(issue_id) WHERE deleted_at IS NULL;
"#;

pub struct Database {
    conn: Connection,
    root_dir: PathBuf,
    last_backup_date: Option<String>,
}

fn now_iso() -> String {
    Local::now().to_rfc3339()
}

fn today_iso() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

fn resolve_default_root_dir() -> PathBuf {
    if std::env::var("DAYFOLD_EPHEMERAL_TEST").ok().as_deref() == Some("1") {
        return std::env::temp_dir().join(format!("dayfold_ephemeral_{}", Uuid::new_v4()));
    }
    #[cfg(target_os = "macos")]
    if let Some(home) = std::env::var_os("HOME") {
        return PathBuf::from(home).join("Library/Application Support/Dayfold");
    }
    nsh_core::data_dir().unwrap_or_else(|| std::env::temp_dir().join("Dayfold"))
}

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() {
        "template.xlsm".to_string()
    } else {
        cleaned
    }
}

fn derive_project_code(name: &str, fallback_num: usize) -> String {
    let ascii: String = name
        .chars()
        .filter(|c| c.is_ascii_alphabetic())
        .take(4)
        .collect::<String>()
        .to_ascii_uppercase();
    if ascii.len() >= 2 {
        ascii
    } else {
        format!("P{fallback_num}")
    }
}

impl Database {
    pub fn open(custom_dir: Option<String>) -> Result<Self, String> {
        let root_dir = match custom_dir.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(dir) => PathBuf::from(dir),
            None => resolve_default_root_dir(),
        };

        for sub in ["backups", "templates", "exports"] {
            fs::create_dir_all(root_dir.join(sub))
                .map_err(|e| format!("无法创建应用数据目录 ({sub})：{e}"))?;
        }

        let db_path = root_dir.join("dayfold.sqlite");
        let existed_before = db_path.exists();
        let conn = Connection::open(&db_path)
            .map_err(|e| format!("无法打开本地 SQLite 数据库：{e}"))?;

        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;")
            .map_err(|e| format!("无法配置 SQLite 参数：{e}"))?;

        let mut db = Self {
            conn,
            root_dir,
            last_backup_date: None,
        };
        db.run_migrations()?;

        if !db.is_initialized()? {
            db.seed_demo_data()?;
        }
        db.ensure_default_labels()?;

        if existed_before {
            db.ensure_daily_backup();
        } else {
            // Also snapshot initial backup on first creation so backups/ is ready immediately.
            db.ensure_daily_backup();
        }

        Ok(db)
    }

    fn run_migrations(&mut self) -> Result<(), String> {
        self.conn
            .execute_batch(MIGRATION_V1)
            .map_err(|e| format!("数据库迁移失败：{e}"))?;
        let applied: Option<i32> = self
            .conn
            .query_row(
                "SELECT version FROM schema_migrations WHERE version = 1",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("读取迁移记录失败：{e}"))?;
        if applied.is_none() {
            self.conn
                .execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?1)",
                    params![now_iso()],
                )
                .map_err(|e| format!("写入迁移记录失败：{e}"))?;
        }

        let applied_v2: Option<i32> = self
            .conn
            .query_row(
                "SELECT version FROM schema_migrations WHERE version = 2",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("读取迁移记录 V2 失败：{e}"))?;
        if applied_v2.is_none() {
            let has_sort_order = {
                let mut stmt = self
                    .conn
                    .prepare("PRAGMA table_info(issues)")
                    .map_err(|e| format!("检查任务表结构失败：{e}"))?;
                let cols = stmt
                    .query_map([], |r| r.get::<_, String>(1))
                    .map_err(|e| format!("读取任务表字段失败：{e}"))?;
                let mut found = false;
                for col in cols {
                    if col.map_err(|e| format!("解析任务表字段失败：{e}"))? == "sort_order" {
                        found = true;
                        break;
                    }
                }
                found
            };

            if !has_sort_order {
                self.conn
                    .execute(
                        "ALTER TABLE issues ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0",
                        [],
                    )
                    .map_err(|e| format!("添加任务排序字段失败：{e}"))?;
            }

            // Backfill sort_order per status while preserving existing visual order.
            let tx = self
                .conn
                .transaction()
                .map_err(|e| format!("开启任务排序迁移事务失败：{e}"))?;
            for status in ["in_progress", "todo", "done"] {
                let ids: Vec<String> = {
                    let mut stmt = tx
                        .prepare(
                            "SELECT id FROM issues
                             WHERE status = ?1 AND deleted_at IS NULL
                             ORDER BY updated_at DESC, seq_num DESC",
                        )
                        .map_err(|e| format!("查询待迁移任务顺序失败：{e}"))?;
                    let rows = stmt
                        .query_map(params![status], |r| r.get::<_, String>(0))
                        .map_err(|e| format!("读取待迁移任务顺序失败：{e}"))?;
                    rows.collect::<Result<Vec<_>, _>>()
                        .map_err(|e| format!("解析待迁移任务顺序失败：{e}"))?
                };
                for (idx, issue_id) in ids.iter().enumerate() {
                    let order = ((idx + 1) * 1000) as i32;
                    tx.execute(
                        "UPDATE issues SET sort_order = ?1 WHERE id = ?2",
                        params![order, issue_id],
                    )
                    .map_err(|e| format!("回填任务排序失败：{e}"))?;
                }
            }
            tx.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?1)",
                params![now_iso()],
            )
            .map_err(|e| format!("写入迁移记录 V2 失败：{e}"))?;
            tx.commit()
                .map_err(|e| format!("提交迁移 V2 失败：{e}"))?;
        }

        let applied_v3: Option<i32> = self
            .conn
            .query_row(
                "SELECT version FROM schema_migrations WHERE version = 3",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("读取迁移记录 V3 失败：{e}"))?;
        if applied_v3.is_none() {
            let has_color_hex = {
                let mut stmt = self
                    .conn
                    .prepare("PRAGMA table_info(projects)")
                    .map_err(|e| format!("检查项目表结构失败：{e}"))?;
                let cols = stmt
                    .query_map([], |r| r.get::<_, String>(1))
                    .map_err(|e| format!("读取项目表字段失败：{e}"))?;
                let mut found = false;
                for col in cols {
                    if col.map_err(|e| format!("解析项目表字段失败：{e}"))? == "color_hex" {
                        found = true;
                        break;
                    }
                }
                found
            };

            if !has_color_hex {
                self.conn
                    .execute(
                        "ALTER TABLE projects ADD COLUMN color_hex TEXT NOT NULL DEFAULT ''",
                        [],
                    )
                    .map_err(|e| format!("添加项目自定义颜色字段失败：{e}"))?;
            }

            self.conn
                .execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (3, ?1)",
                    params![now_iso()],
                )
                .map_err(|e| format!("写入迁移记录 V3 失败：{e}"))?;
        }

        let applied_v4: Option<i32> = self
            .conn
            .query_row(
                "SELECT version FROM schema_migrations WHERE version = 4",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("读取迁移记录 V4 失败：{e}"))?;
        if applied_v4.is_none() {
            let has_is_pinned = {
                let mut stmt = self
                    .conn
                    .prepare("PRAGMA table_info(projects)")
                    .map_err(|e| format!("检查项目表结构失败：{e}"))?;
                let cols = stmt
                    .query_map([], |r| r.get::<_, String>(1))
                    .map_err(|e| format!("读取项目表字段失败：{e}"))?;
                let mut found = false;
                for col in cols {
                    if col.map_err(|e| format!("解析项目表字段失败：{e}"))? == "is_pinned" {
                        found = true;
                        break;
                    }
                }
                found
            };

            if !has_is_pinned {
                self.conn
                    .execute(
                        "ALTER TABLE projects ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0",
                        [],
                    )
                    .map_err(|e| format!("添加项目置顶字段失败：{e}"))?;
            }

            let project_ids: Vec<String> = {
                let mut stmt = self
                    .conn
                    .prepare(
                        "SELECT id FROM projects WHERE deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC",
                    )
                    .map_err(|e| format!("查询待归一化排序的项目失败：{e}"))?;
                let rows = stmt
                    .query_map([], |r| r.get::<_, String>(0))
                    .map_err(|e| format!("读取项目排序失败：{e}"))?;
                rows.collect::<Result<Vec<_>, _>>()
                    .map_err(|e| format!("解析项目排序失败：{e}"))?
            };
            for (idx, pid) in project_ids.iter().enumerate() {
                let order = ((idx + 1) * 1000) as i32;
                self.conn
                    .execute(
                        "UPDATE projects SET sort_order = ?1 WHERE id = ?2",
                        params![order, pid],
                    )
                    .map_err(|e| format!("回填项目排序失败：{e}"))?;
            }

            self.conn
                .execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (4, ?1)",
                    params![now_iso()],
                )
                .map_err(|e| format!("写入迁移记录 V4 失败：{e}"))?;
        }

        let applied_v5: Option<i32> = self
            .conn
            .query_row(
                "SELECT version FROM schema_migrations WHERE version = 5",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("读取迁移记录 V5 失败：{e}"))?;
        if applied_v5.is_none() {
            let tx = self
                .conn
                .transaction()
                .map_err(|e| format!("开启去重迁移事务 V5 失败：{e}"))?;
            Self::deduplicate_seeded_copies_in_tx(&tx)?;
            tx.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (5, ?1)",
                params![now_iso()],
            )
            .map_err(|e| format!("写入迁移记录 V5 失败：{e}"))?;
            tx.commit()
                .map_err(|e| format!("提交去重迁移 V5 失败：{e}"))?;
        }

        let applied_v6: Option<i32> = self
            .conn
            .query_row(
                "SELECT version FROM schema_migrations WHERE version = 6",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("读取迁移记录 V6 失败：{e}"))?;
        if applied_v6.is_none() {
            let tx = self
                .conn
                .transaction()
                .map_err(|e| format!("开启灵感表迁移事务 V6 失败：{e}"))?;
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS ideas (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL DEFAULT '',
                    content TEXT NOT NULL DEFAULT '',
                    project_id TEXT,
                    label_ids_json TEXT NOT NULL DEFAULT '[]',
                    checklist_json TEXT NOT NULL DEFAULT '[]',
                    images_json TEXT NOT NULL DEFAULT '[]',
                    status TEXT NOT NULL DEFAULT 'active',
                    is_pinned INTEGER NOT NULL DEFAULT 0,
                    linked_issue_id TEXT,
                    sync_version INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    deleted_at TEXT
                );
                CREATE INDEX IF NOT EXISTS idx_ideas_status_updated
                    ON ideas(status, is_pinned DESC, updated_at DESC)
                    WHERE deleted_at IS NULL;",
            )
            .map_err(|e| format!("创建灵感表 V6 失败：{e}"))?;
            tx.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (6, ?1)",
                params![now_iso()],
            )
            .map_err(|e| format!("写入迁移记录 V6 失败：{e}"))?;
            tx.commit()
                .map_err(|e| format!("提交灵感表迁移 V6 失败：{e}"))?;
        }

        let applied_v7: Option<i32> = self
            .conn
            .query_row(
                "SELECT version FROM schema_migrations WHERE version = 7",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("读取迁移记录 V7 失败：{e}"))?;
        if applied_v7.is_none() {
            let tx = self
                .conn
                .transaction()
                .map_err(|e| format!("开启 GitLab 关联迁移事务 V7 失败：{e}"))?;
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS gitlab_issue_links (
                    id TEXT PRIMARY KEY,
                    issue_id TEXT NOT NULL,
                    instance_base_url TEXT NOT NULL,
                    project_id INTEGER NOT NULL,
                    iid INTEGER NOT NULL,
                    project_path TEXT NOT NULL,
                    web_url TEXT NOT NULL,
                    remote_title TEXT NOT NULL,
                    description_md TEXT,
                    remote_state TEXT NOT NULL DEFAULT 'opened',
                    remote_updated_at TEXT NOT NULL DEFAULT '',
                    remote_labels_json TEXT NOT NULL DEFAULT '[]',
                    remote_assignees_json TEXT NOT NULL DEFAULT '[]',
                    fetched_at TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    sync_version INTEGER NOT NULL DEFAULT 1,
                    deleted_at TEXT
                );
                CREATE UNIQUE INDEX IF NOT EXISTS idx_gitlab_links_active_issue
                    ON gitlab_issue_links(issue_id)
                    WHERE deleted_at IS NULL;
                CREATE UNIQUE INDEX IF NOT EXISTS idx_gitlab_links_active_remote
                    ON gitlab_issue_links(instance_base_url, project_id, iid)
                    WHERE deleted_at IS NULL;
                CREATE INDEX IF NOT EXISTS idx_gitlab_links_active_web_url
                    ON gitlab_issue_links(web_url)
                    WHERE deleted_at IS NULL;

                CREATE TABLE IF NOT EXISTS gitlab_media_cache (
                    cache_key TEXT PRIMARY KEY,
                    instance_base_url TEXT NOT NULL,
                    project_id INTEGER NOT NULL,
                    resource_path TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    mime_type TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    local_path TEXT NOT NULL,
                    pinned_offline INTEGER NOT NULL DEFAULT 0,
                    last_accessed_at TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_gitlab_media_cache_lru
                    ON gitlab_media_cache(pinned_offline, last_accessed_at ASC);",
            )
            .map_err(|e| format!("创建 GitLab 关联与媒体缓存表 V7 失败：{e}"))?;
            tx.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (7, ?1)",
                params![now_iso()],
            )
            .map_err(|e| format!("写入迁移记录 V7 失败：{e}"))?;
            tx.commit()
                .map_err(|e| format!("提交 GitLab 关联迁移 V7 失败：{e}"))?;
        }
        Ok(())
    }

    fn is_initialized(&self) -> Result<bool, String> {
        let v: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'initialized'",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("读取初始化状态失败：{e}"))?;
        Ok(v.is_some())
    }

    fn ensure_daily_backup(&mut self) {
        let today = today_iso();
        let backups_dir = self.root_dir.join("backups");
        let target = backups_dir.join(format!("dayfold-{today}.sqlite"));
        if !target.exists()
            && let Ok(mut dst) = Connection::open(&target)
            && let Ok(backup) = Backup::new(&self.conn, &mut dst)
            && backup.run_to_completion(128, Duration::from_millis(5), None).is_ok()
        {
            let _ = self.set_setting("last_backup_date", &today);
        }

        // Keep at most 14 most recent daily backup files.
        if let Ok(entries) = fs::read_dir(&backups_dir) {
            let mut files: Vec<PathBuf> = entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|n| n.starts_with("dayfold-") && n.ends_with(".sqlite"))
                })
                .collect();
            files.sort();
            if files.len() > 14 {
                let remove_count = files.len() - 14;
                for old in files.into_iter().take(remove_count) {
                    let _ = fs::remove_file(old);
                }
            }
        }

        self.last_backup_date = self.get_setting("last_backup_date").ok().flatten();
        if self.last_backup_date.is_none() && target.exists() {
            self.last_backup_date = Some(today);
        }
    }

    pub fn set_appearance(&mut self, mode: &str) -> Result<String, String> {
        let normalized = match mode.trim() {
            "light" => "light",
            "dark" => "dark",
            "system" => "system",
            _ => return Err("不支持的外观模式。".to_string()),
        };
        self.set_setting("appearance", normalized)?;
        Ok(normalized.to_string())
    }

    pub fn set_language(&mut self, lang: &str) -> Result<String, String> {
        let normalized = match lang.trim() {
            "zh-CN" => "zh-CN",
            "zh-TW" => "zh-TW",
            "en" => "en",
            "system" => "system",
            _ => return Err("不支持的语言选项。".to_string()),
        };
        self.set_setting("language", normalized)?;
        Ok(normalized.to_string())
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>, String> {
        self.conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![key],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("读取设置 {key} 失败：{e}"))
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        self.conn
            .execute(
                "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![key, value, now_iso()],
            )
            .map_err(|e| format!("保存设置 {key} 失败：{e}"))?;
        Ok(())
    }

    /// Resets domain tables (projects, cycles, issues, labels, work_logs) back to the rich sample dataset.
    /// Preserves imported `.xlsm` templates and export history.
    pub fn reset_demo_data(&mut self) -> Result<WorkspaceSnapshot, String> {
        self.clear_domain_tables()?;
        self.seed_demo_data()?;
        self.snapshot()
    }

    /// Soft-deletes all active issues, projects, cycles, labels, and work logs with fresh LWW
    /// tombstones (`deleted_at`, `updated_at`, `sync_version + 1`) so cleared records propagate
    /// cleanly across cloud sync and are never resurrected by stale remote snapshots.
    /// Re-seeds the built-in default labels (`Bug`, `Feature`).
    pub fn clear_workspace_data(&mut self) -> Result<WorkspaceSnapshot, String> {
        let now = now_iso();
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启清空工作区事务失败：{e}"))?;
        tx.execute_batch("DELETE FROM issue_labels; DELETE FROM timesheet_mappings;")
            .map_err(|e| format!("清理关联关系失败：{e}"))?;
        for table in [
            "gitlab_issue_links",
            "work_logs",
            "ideas",
            "issues",
            "cycles",
            "labels",
            "projects",
        ] {
            let sql = format!(
                "UPDATE {table}
                 SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1
                 WHERE deleted_at IS NULL"
            );
            tx.execute(&sql, params![now])
                .map_err(|e| format!("标记清空 {table} 失败：{e}"))?;
        }
        tx.commit()
            .map_err(|e| format!("提交清空工作区事务失败：{e}"))?;

        let _ = self.prune_unreferenced_media_cache();

        self.set_setting("initialized", "empty")?;
        self.set_setting("default_labels_seeded", "0")?;
        self.ensure_default_labels()?;
        self.snapshot()
    }

    /// Ensures the built-in default labels (`Bug`, `Feature`) exist on first launch or after clearing.
    pub fn ensure_default_labels(&mut self) -> Result<(), String> {
        let already: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'default_labels_seeded'",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("读取默认标签状态失败：{e}"))?;
        let active_count: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM labels WHERE deleted_at IS NULL",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if already.as_deref() == Some("1") && active_count > 0 {
            return Ok(());
        }

        let ts = now_iso();
        for (id, name, color) in [
            ("default-label-bug", "Bug", 6_i32),
            ("default-label-feature", "Feature", 0_i32),
        ] {
            let exists_by_name: bool = self
                .conn
                .query_row(
                    "SELECT COUNT(*) > 0 FROM labels WHERE LOWER(name) = LOWER(?1) AND deleted_at IS NULL",
                    params![name],
                    |r| r.get(0),
                )
                .unwrap_or(false);
            if !exists_by_name {
                self.conn
                    .execute(
                        "INSERT INTO labels (id, name, color_index, sync_version, created_at, updated_at, deleted_at)
                         VALUES (?1, ?2, ?3, 1, ?4, ?4, NULL)
                         ON CONFLICT(id) DO UPDATE SET name = excluded.name, color_index = excluded.color_index, deleted_at = NULL, updated_at = excluded.updated_at",
                        params![id, name, color, ts],
                    )
                    .map_err(|e| format!("初始化默认标签 {name} 失败：{e}"))?;
            }
        }
        self.set_setting("default_labels_seeded", "1")?;
        Ok(())
    }

    /// Creates or updates a reusable issue label.
    pub fn save_label(
        &mut self,
        id: Option<String>,
        name: String,
        color_index: i32,
    ) -> Result<LabelRecord, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("请填写标签名称。".to_string());
        }
        let color = color_index.clamp(0, 7);
        let now = now_iso();

        // Reuse existing active label if the same name already exists when creating.
        if id.as_deref().map(str::trim).filter(|s| !s.is_empty()).is_none() {
            let existing: Option<(String, String, i32)> = self
                .conn
                .query_row(
                    "SELECT id, name, color_index FROM labels WHERE LOWER(name) = LOWER(?1) AND deleted_at IS NULL LIMIT 1",
                    params![trimmed],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()
                .map_err(|e| format!("检查标签重名失败：{e}"))?;
            if let Some((eid, ename, ecolor)) = existing {
                return Ok(LabelRecord {
                    id: eid,
                    name: ename,
                    color_index: ecolor,
                });
            }
        }

        let target_id = if let Some(existing_id) = id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            self.conn
                .execute(
                    "UPDATE labels SET name = ?1, color_index = ?2, sync_version = sync_version + 1, updated_at = ?3 WHERE id = ?4 AND deleted_at IS NULL",
                    params![trimmed, color, now, existing_id],
                )
                .map_err(|e| format!("更新标签失败：{e}"))?;
            existing_id.to_string()
        } else {
            let new_id = Uuid::new_v4().to_string();
            self.conn
                .execute(
                    "INSERT INTO labels (id, name, color_index, sync_version, created_at, updated_at)
                     VALUES (?1, ?2, ?3, 1, ?4, ?4)",
                    params![new_id, trimmed, color, now],
                )
                .map_err(|e| format!("创建标签失败：{e}"))?;
            new_id
        };

        Ok(LabelRecord {
            id: target_id,
            name: trimmed.to_string(),
            color_index: color,
        })
    }

    /// Soft-deletes a label and detaches it from issues.
    pub fn delete_label(&mut self, id: &str) -> Result<bool, String> {
        let now = now_iso();
        let changed = self
            .conn
            .execute(
                "UPDATE labels SET deleted_at = ?1, sync_version = sync_version + 1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
                params![now, id],
            )
            .map_err(|e| format!("删除标签失败：{e}"))?;
        let _ = self
            .conn
            .execute("DELETE FROM issue_labels WHERE label_id = ?1", params![id]);
        Ok(changed > 0)
    }

    fn clear_domain_tables(&mut self) -> Result<(), String> {
        self.conn
            .execute_batch(
                "DELETE FROM gitlab_issue_links;
                 DELETE FROM issue_labels;
                 DELETE FROM labels;
                 DELETE FROM ideas;
                 DELETE FROM work_logs;
                 DELETE FROM issues;
                 DELETE FROM cycles;
                 DELETE FROM timesheet_mappings;
                 DELETE FROM projects;",
            )
            .map_err(|e| format!("清理工作区数据失败：{e}"))?;
        let _ = self.prune_unreferenced_media_cache();
        Ok(())
    }

    fn seed_demo_data(&mut self) -> Result<(), String> {
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启示例数据事务失败：{e}"))?;
        let ts = "2026-12-29T09:00:00+08:00";

        // If an active template already exists, bind the primary project to its first allocation!
        let active_alloc: Option<(String, String)> = tx
            .query_row(
                "SELECT parsed_json FROM timesheet_templates WHERE is_active = 1 LIMIT 1",
                [],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .ok()
            .flatten()
            .and_then(|j| serde_json::from_str::<ParsedWorkbook>(&j).ok())
            .and_then(|wb| {
                let res = wb.allocations.first().map(|a| a.id.clone())?;
                let sys = wb
                    .systems
                    .first()
                    .cloned()
                    .unwrap_or_else(|| "PayKit".to_string());
                Some((res, sys))
            });

        let p1_id = "demo-project-pay".to_string();
        let p2_id = "demo-project-acc".to_string();
        let p3_id = "demo-project-fin".to_string();

        let (r1, s1) = active_alloc
            .clone()
            .unwrap_or_else(|| ("DEMO-01".to_string(), "PayKit".to_string()));
        let r2 = active_alloc
            .as_ref()
            .map(|(r, _)| r.clone())
            .unwrap_or_else(|| "DEMO-02".to_string());
        let r3 = active_alloc
            .as_ref()
            .map(|(r, _)| r.clone())
            .unwrap_or_else(|| "DEMO-03".to_string());

        let projects = [
            (&p1_id, "PAY", "支付体验优化", "credit-card", 0, r1.as_str(), s1.as_str(), 57_600, 1000),
            (&p2_id, "ACC", "账户安全", "shield-check", 1, r2.as_str(), "Identity", 38_400, 2000),
            (&p3_id, "FIN", "商户对账", "receipt-text", 2, r3.as_str(), "Ledger", 38_400, 3000),
        ];

        for (id, code, name, icon, color, res, sys, budget, order) in projects {
            tx.execute(
                "INSERT INTO projects (id, code, name, icon, color_index, default_resource_code, default_system, budget_minutes, sort_order, sync_version, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, ?10, ?10)",
                params![id, code, name, icon, color, res, sys, budget, order, ts],
            )
            .map_err(|e| format!("初始化示例项目失败：{e}"))?;
        }

        let c24 = "demo-cycle-24".to_string();
        let c25 = "demo-cycle-25".to_string();
        let c26 = "demo-cycle-26".to_string();
        let c27 = "demo-cycle-27".to_string();
        for (id, num, name, start, end) in [
            (&c26, 26, "Cycle 26", "2026-12-21", "2027-01-03"),
            (&c27, 27, "Cycle 27", "2027-01-04", "2027-01-17"),
            (&c25, 25, "Cycle 25", "2026-12-07", "2026-12-20"),
            (&c24, 24, "Cycle 24", "2026-11-23", "2026-12-06"),
        ] {
            tx.execute(
                "INSERT INTO cycles (id, number, name, start_date, end_date, sync_version, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?6)",
                params![id, num, name, start, end, ts],
            )
            .map_err(|e| format!("初始化示例迭代失败：{e}"))?;
        }

        let l_bug = "default-label-bug".to_string();
        let l_feat = "default-label-feature".to_string();
        for (id, name, color) in [(&l_bug, "Bug", 6_i32), (&l_feat, "Feature", 0_i32)] {
            tx.execute(
                "INSERT INTO labels (id, name, color_index, sync_version, created_at, updated_at)
                 VALUES (?1, ?2, ?3, 1, ?4, ?4)",
                params![id, name, color, ts],
            )
            .map_err(|e| format!("初始化默认标签失败：{e}"))?;
        }

        let raw_issues: &[(&str, i32, &str, &str, &str, i32, &str, Option<&str>, &str)] = &[
            ("PAY-42", 42, "修复支付后订单状态不刷新", &p1_id, "in_progress", 3, "用户完成付款返回 App 后，主动查询订单状态。若银行仍在处理，允许用户手动刷新。", Some(&c26), &l_bug),
            ("ACC-18", 18, "接入新设备登录验证", &p2_id, "in_progress", 2, "新设备首次登录时验证身份，支持验证码超时后重新发送。", Some(&c26), &l_feat),
            ("FIN-09", 9, "对账单支持按结算日期筛选", &p3_id, "in_progress", 2, "增加开始和结束日期，筛选结果和导出条件保持一致。", Some(&c26), &l_feat),
            ("PAY-45", 45, "补充弱网下的支付异常提示", &p1_id, "todo", 3, "区分网络超时和付款失败，避免用户重复支付。", Some(&c26), &l_bug),
            ("ACC-21", 21, "新增可信设备管理入口", &p2_id, "todo", 2, "在安全设置中展示已验证的设备，支持移除。", Some(&c26), &l_feat),
            ("FIN-12", 12, "校验导出文件的金额精度", &p3_id, "todo", 1, "确认小数金额和退款金额在导出后保持一致。", Some(&c26), &l_bug),
            ("PAY-47", 47, "整理支付结果页验收清单", &p1_id, "todo", 1, "补全异常场景和预期提示。", Some(&c26), &l_feat),
            ("PAY-39", 39, "梳理支付回调的异常路径", &p1_id, "done", 2, "对齐各类支付结果对应的页面状态。", Some(&c26), &l_bug),
            ("FIN-06", 6, "统一账单下载文件名", &p3_id, "done", 1, "文件名包含结算月份和账单类型。", Some(&c26), &l_feat),
            ("ACC-16", 16, "修复验证码重发倒计时", &p2_id, "done", 2, "切换到后台再返回时保持准确的时间。", Some(&c26), &l_bug),
            ("ACC-24", 24, "评估短信验证的替代方案", &p2_id, "todo", 1, "对比不同验证方式的适用场景。", None, &l_feat),
            ("FIN-15", 15, "增加对账差异通知", &p3_id, "todo", 2, "支持按日汇总差异。", Some(&c27), &l_feat),
            ("PAY-30", 30, "重构支付结果页", &p1_id, "done", 2, "整合不同支付渠道的结果页面。", Some(&c25), &l_feat),
            ("ACC-12", 12, "优化登录验证流程", &p2_id, "done", 1, "整理设备和身份校验规则。", Some(&c25), &l_feat),
            ("FIN-03", 3, "补齐月度账单导出能力", &p3_id, "done", 2, "对齐账单下载格式。", Some(&c24), &l_feat),
        ];

        let mut issue_map: HashMap<&str, (String, String, String, String)> = HashMap::new();
        let total_seed = raw_issues.len();
        for (idx, (ident, seq, title, pid, status, prio, desc, cid, lid)) in
            raw_issues.iter().enumerate()
        {
            let iid = format!("demo-issue-{ident}");
            let created = format!("2026-12-01T09:{:02}:00+08:00", idx % 60);
            let sort_order = ((total_seed - idx) * 1000) as i32;
            tx.execute(
                "INSERT INTO issues (id, identifier, seq_num, title, description, project_id, cycle_id, status, priority, sort_order, sync_version, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11, ?11)",
                params![iid, ident, seq, title, desc, pid, cid, status, prio, sort_order, created],
            )
            .map_err(|e| format!("初始化示例任务失败：{e}"))?;
            tx.execute(
                "INSERT INTO issue_labels (issue_id, label_id, created_at) VALUES (?1, ?2, ?3)",
                params![iid, lid, created],
            )
            .map_err(|e| format!("关联示例标签失败：{e}"))?;

            let (res, sys) = if *pid == p1_id {
                (r1.clone(), s1.clone())
            } else if *pid == p2_id {
                (r2.clone(), "Identity".to_string())
            } else {
                (r3.clone(), "Ledger".to_string())
            };
            issue_map.insert(ident, (iid, (*pid).to_string(), res, sys));
        }

        let history: &[(u32, &str, &str, &str)] = &[
            (1, "FIN-03", "梳理账单字段", "确认字段映射"),
            (2, "FIN-03", "接入账单查询接口", "完成账单列表"),
            (3, "FIN-03", "开发账单下载功能", "支持下载月账单"),
            (4, "FIN-03", "核对导出金额", "金额校验通过"),
            (7, "PAY-30", "梳理支付渠道状态", "整理状态对照表"),
            (8, "PAY-30", "统一支付结果模型", "完成数据结构调整"),
            (9, "PAY-30", "接入回调接口", "回调数据已接通"),
            (10, "PAY-30", "实现支付成功页面", "完成成功页交互"),
            (11, "PAY-30", "补充失败和取消状态", "完成异常页交互"),
            (14, "ACC-12", "梳理旧设备识别条件", "确认设备识别规则"),
            (15, "ACC-12", "接入身份校验接口", "完成校验请求封装"),
            (16, "ACC-12", "调整登录页验证流程", "支持二次身份认证"),
            (17, "ACC-12", "完善验证码异常提示", "覆盖过期与错误场景"),
            (18, "ACC-12", "验证登录路径", "完成登录回归清单"),
            (21, "ACC-16", "修复后台倒计时偏差", "倒计时按系统时间刷新"),
            (22, "FIN-06", "调整账单文件名", "支持区分月份和类型"),
            (23, "PAY-39", "梳理重复回调路径", "完成异常状态清单"),
            (24, "PAY-39", "复现支付回调超时", "确认超时判断条件"),
            (25, "PAY-42", "排查返回页面的状态更新", "定位页面刷新时机"),
        ];

        let mut seq_order = 1_u32;
        let mut insert_log = |day: u32,
                              ident: &str,
                              minutes: i32,
                              activity: &str,
                              deliverable: &str,
                              wtype: &str,
                              follow: bool|
         -> Result<(), String> {
            let (iid, pid, res, sys) = issue_map.get(ident).unwrap();
            let date = format!("2026-12-{day:02}");
            let stamp = format!(
                "2026-12-{day:02}T{:02}:{:02}:00+08:00",
                9 + (seq_order % 10),
                seq_order % 60
            );
            let log_id = format!("demo-log-{seq_order:03}");
            seq_order += 1;
            tx.execute(
                "INSERT INTO work_logs (id, issue_id, project_id, work_date, duration_minutes, activity, deliverable, follow_activity, work_type, system_name, resource_code, sync_version, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 1, ?12, ?12)",
                params![
                    log_id,
                    iid,
                    pid,
                    date,
                    minutes,
                    activity,
                    deliverable,
                    i32::from(follow),
                    wtype,
                    sys,
                    res,
                    stamp
                ],
            )
            .map_err(|e| format!("初始化示例工时失败：{e}"))?;
            Ok(())
        };

        for (day, ident, work, result) in history {
            insert_log(*day, ident, 240, work, result, "系統開發", false)?;
            let verify_work = format!("验证「{work}」相关场景");
            insert_log(
                *day,
                ident,
                240,
                &verify_work,
                "记录验证结果",
                "系統整合測試 (SIT)",
                false,
            )?;
        }

        // 12/28: 5.5h (330m) auto-splits into 4h + 1.5h on export; 2.5h (150m) missing deliverable for review demo.
        insert_log(
            28,
            "PAY-42",
            330,
            "实现支付返回后的自动刷新",
            "完成订单状态查询与页面接入",
            "系統開發",
            false,
        )?;
        insert_log(28, "ACC-18", 150, "梳理新设备验证流程", "", "需求分析", false)?;

        // 12/29 (today in demo): 0.5h + 1.5h + 3.5h = 5.5h across 3 project colors.
        insert_log(
            29,
            "FIN-09",
            30,
            "确认结算日期筛选范围",
            "确认日期边界和时区",
            "需求分析",
            false,
        )?;
        insert_log(
            29,
            "ACC-18",
            90,
            "联调新设备验证码接口",
            "完成验证码收发验证",
            "系統整合測試 (SIT)",
            false,
        )?;
        insert_log(
            29,
            "PAY-42",
            210,
            "处理支付回调与刷新逻辑",
            "修复返回后页面状态滞后",
            "系統開發",
            false,
        )?;

        tx.execute(
            "INSERT INTO settings (key, value, updated_at) VALUES ('initialized', 'demo', ?1)
             ON CONFLICT(key) DO UPDATE SET value = 'demo', updated_at = excluded.updated_at",
            params![ts],
        )
        .map_err(|e| format!("标记示例初始化失败：{e}"))?;

        tx.commit()
            .map_err(|e| format!("提交示例数据失败：{e}"))?;
        Ok(())
    }

    pub fn list_projects(&self) -> Result<Vec<ProjectRecord>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, code, name, icon, color_index, color_hex, default_resource_code, default_system, budget_minutes, sort_order, is_pinned, sync_version, created_at, updated_at
                 FROM projects WHERE deleted_at IS NULL
                 ORDER BY is_pinned DESC, sort_order ASC, created_at ASC",
            )
            .map_err(|e| format!("查询项目失败：{e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok(ProjectRecord {
                    id: r.get(0)?,
                    code: r.get(1)?,
                    name: r.get(2)?,
                    icon: r.get(3)?,
                    color_index: r.get(4)?,
                    color_hex: r.get(5)?,
                    default_resource_code: r.get(6)?,
                    default_system: r.get(7)?,
                    budget_minutes: r.get(8)?,
                    sort_order: r.get(9)?,
                    is_pinned: r.get::<_, i32>(10)? != 0,
                    sync_version: r.get(11)?,
                    created_at: r.get(12)?,
                    updated_at: r.get(13)?,
                })
            })
            .map_err(|e| format!("读取项目列表失败：{e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("解析项目记录失败：{e}"))
    }

    pub fn list_cycles(&self) -> Result<Vec<CycleRecord>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, number, name, start_date, end_date, sync_version
                 FROM cycles WHERE deleted_at IS NULL
                 ORDER BY start_date DESC, number DESC",
            )
            .map_err(|e| format!("查询迭代失败：{e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok(CycleRecord {
                    id: r.get(0)?,
                    number: r.get(1)?,
                    name: r.get(2)?,
                    start_date: r.get(3)?,
                    end_date: r.get(4)?,
                    sync_version: r.get(5)?,
                })
            })
            .map_err(|e| format!("读取迭代列表失败：{e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("解析迭代记录失败：{e}"))
    }

    pub fn list_labels(&self) -> Result<Vec<LabelRecord>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, name, color_index FROM labels WHERE deleted_at IS NULL ORDER BY created_at ASC",
            )
            .map_err(|e| format!("查询标签失败：{e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok(LabelRecord {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    color_index: r.get(2)?,
                })
            })
            .map_err(|e| format!("读取标签列表失败：{e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("解析标签记录失败：{e}"))
    }

    pub fn list_issues(&self) -> Result<Vec<IssueRecord>, String> {
        let mut label_map: HashMap<String, Vec<String>> = HashMap::new();
        {
            let mut lstmt = self
                .conn
                .prepare(
                    "SELECT il.issue_id, il.label_id
                     FROM issue_labels il
                     JOIN labels l ON l.id = il.label_id AND l.deleted_at IS NULL
                     ORDER BY il.created_at ASC",
                )
                .map_err(|e| format!("查询任务标签关联失败：{e}"))?;
            let lrows = lstmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .map_err(|e| format!("读取任务标签关联失败：{e}"))?;
            for pair in lrows {
                let (iid, lid) = pair.map_err(|e| format!("解析任务标签失败：{e}"))?;
                label_map.entry(iid).or_default().push(lid);
            }
        }

        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, identifier, seq_num, title, description, project_id, cycle_id, status, priority, sort_order, sync_version, created_at, updated_at
                 FROM issues WHERE deleted_at IS NULL
                 ORDER BY sort_order ASC, updated_at DESC, seq_num DESC",
            )
            .map_err(|e| format!("查询任务失败：{e}"))?;
        let rows = stmt
            .query_map([], |r| {
                let id: String = r.get(0)?;
                let label_ids = label_map.remove(&id).unwrap_or_default();
                Ok(IssueRecord {
                    id,
                    identifier: r.get(1)?,
                    seq_num: r.get(2)?,
                    title: r.get(3)?,
                    description: r.get(4)?,
                    project_id: r.get(5)?,
                    cycle_id: r.get(6)?,
                    status: r.get(7)?,
                    priority: r.get(8)?,
                    sort_order: r.get(9)?,
                    label_ids,
                    sync_version: r.get(10)?,
                    created_at: r.get(11)?,
                    updated_at: r.get(12)?,
                })
            })
            .map_err(|e| format!("读取任务列表失败：{e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("解析任务记录失败：{e}"))
    }

    pub fn list_work_logs(&self) -> Result<Vec<WorkLogRecord>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT w.id, w.issue_id,
                        CASE WHEN w.issue_id = '__leave__' THEN 'LEAVE' ELSE COALESCE(i.identifier, 'TASK') END,
                        w.project_id, w.work_date,
                        w.duration_minutes, w.activity, w.deliverable, w.follow_activity,
                        w.work_type, w.system_name, w.resource_code, w.sync_version, w.created_at, w.updated_at
                 FROM work_logs w
                 LEFT JOIN issues i ON i.id = w.issue_id
                 WHERE w.deleted_at IS NULL
                 ORDER BY w.work_date DESC, w.created_at DESC, w.rowid DESC",
            )
            .map_err(|e| format!("查询工时记录失败：{e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok(WorkLogRecord {
                    id: r.get(0)?,
                    issue_id: r.get(1)?,
                    issue_identifier: r.get(2)?,
                    project_id: r.get(3)?,
                    work_date: r.get(4)?,
                    duration_minutes: r.get(5)?,
                    activity: r.get(6)?,
                    deliverable: r.get(7)?,
                    follow_activity: r.get::<_, i32>(8)? != 0,
                    work_type: r.get(9)?,
                    system_name: r.get(10)?,
                    resource_code: r.get(11)?,
                    sync_version: r.get(12)?,
                    created_at: r.get(13)?,
                    updated_at: r.get(14)?,
                })
            })
            .map_err(|e| format!("读取工时记录失败：{e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("解析工时记录失败：{e}"))
    }

    fn load_templates_internal(&self) -> Result<Vec<(TemplateSummary, ParsedWorkbook)>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, stored_path, is_active, parsed_json, imported_at
                 FROM timesheet_templates
                 ORDER BY is_active DESC, imported_at DESC",
            )
            .map_err(|e| format!("查询工时模板失败：{e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i32>(2)? != 0,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                ))
            })
            .map_err(|e| format!("读取工时模板失败：{e}"))?;

        let mut out = Vec::new();
        for item in rows {
            let (id, stored_path, is_active, parsed_json, imported_at) =
                item.map_err(|e| format!("解析模板行失败：{e}"))?;
            let wb: ParsedWorkbook = serde_json::from_str(&parsed_json)
                .map_err(|e| format!("解析已存模板元数据失败：{e}"))?;
            let summary = wb.to_summary(id, stored_path, is_active, imported_at);
            out.push((summary, wb));
        }
        Ok(out)
    }

    pub fn list_export_history(&self) -> Result<Vec<ExportHistoryRecord>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, template_id, template_name, month, output_path, row_count, total_minutes, sha256, created_at
                 FROM export_history ORDER BY created_at DESC LIMIT 30",
            )
            .map_err(|e| format!("查询导出历史失败：{e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok(ExportHistoryRecord {
                    id: r.get(0)?,
                    template_id: r.get(1)?,
                    template_name: r.get(2)?,
                    month: r.get(3)?,
                    output_path: r.get(4)?,
                    row_count: r.get(5)?,
                    total_minutes: r.get(6)?,
                    sha256: r.get(7)?,
                    created_at: r.get(8)?,
                })
            })
            .map_err(|e| format!("读取导出历史失败：{e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("解析导出历史失败：{e}"))
    }

    pub fn snapshot(&self) -> Result<WorkspaceSnapshot, String> {
        let projects = self.list_projects()?;
        let cycles = self.list_cycles()?;
        let issues = self.list_issues()?;
        let labels = self.list_labels()?;
        let ideas = self.list_ideas()?;
        let logs = self.list_work_logs()?;
        let templates_full = self.load_templates_internal()?;
        let export_history = self.list_export_history()?;

        let active_pair = templates_full.iter().find(|(s, _)| s.is_active).cloned();
        let templates: Vec<TemplateSummary> =
            templates_full.into_iter().map(|(s, _)| s).collect();

        let work_types = active_pair
            .as_ref()
            .map(|(_, wb)| wb.work_types.clone())
            .unwrap_or_else(|| {
                DEFAULT_WORK_TYPES
                    .iter()
                    .map(|s| (*s).to_string())
                    .collect()
            });

        let mut systems_set: Vec<String> = Vec::new();
        fn push_unique_system(list: &mut Vec<String>, val: &str) {
            let trimmed = val.trim();
            if !trimmed.is_empty() && !list.iter().any(|s| s == trimmed) {
                list.push(trimmed.to_string());
            }
        }
        if let Some((_, wb)) = &active_pair {
            for s in &wb.systems {
                push_unique_system(&mut systems_set, s);
            }
        }
        // When the template's system dropdown is empty (or no template is imported yet),
        // expose project & historical systems so selects remain ergonomic.
        if systems_set.is_empty() {
            for p in &projects {
                push_unique_system(&mut systems_set, &p.default_system);
            }
            for l in &logs {
                push_unique_system(&mut systems_set, &l.system_name);
            }
            for fallback in ["PayKit", "Identity", "Ledger", "Sail"] {
                push_unique_system(&mut systems_set, fallback);
            }
        }

        let appearance = self
            .get_setting("appearance")?
            .filter(|v| matches!(v.as_str(), "system" | "light" | "dark"))
            .unwrap_or_else(|| "system".to_string());
        let language = self
            .get_setting("language")?
            .filter(|v| matches!(v.as_str(), "system" | "zh-CN" | "zh-TW" | "en"))
            .unwrap_or_else(|| "en".to_string());
        let gitlab_links = self.list_gitlab_link_summaries()?;

        Ok(WorkspaceSnapshot {
            storage_dir: self.root_dir.to_string_lossy().to_string(),
            last_backup_date: self.last_backup_date.clone(),
            projects,
            cycles,
            issues,
            labels,
            ideas,
            logs,
            active_template: active_pair.map(|(s, _)| s),
            templates,
            export_history,
            work_types,
            systems: systems_set,
            appearance,
            language,
            gitlab_links,
        })
    }

    pub fn list_ideas(&self) -> Result<Vec<IdeaRecord>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, title, content, project_id, label_ids_json, checklist_json, images_json,
                        status, is_pinned, linked_issue_id, sync_version, created_at, updated_at
                 FROM ideas
                 WHERE deleted_at IS NULL
                 ORDER BY is_pinned DESC, updated_at DESC, created_at DESC",
            )
            .map_err(|e| format!("查询灵感列表失败：{e}"))?;
        let rows = stmt
            .query_map([], |r| {
                let label_json: String = r.get(4)?;
                let checklist_json: String = r.get(5)?;
                let images_json: String = r.get(6)?;
                let label_ids: Vec<String> = serde_json::from_str(&label_json).unwrap_or_default();
                let checklist: Vec<IdeaChecklistItem> =
                    serde_json::from_str(&checklist_json).unwrap_or_default();
                let images: Vec<IdeaImageAttachment> =
                    serde_json::from_str(&images_json).unwrap_or_default();
                Ok(IdeaRecord {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    content: r.get(2)?,
                    project_id: r.get(3)?,
                    label_ids,
                    checklist,
                    images,
                    status: r.get(7)?,
                    is_pinned: r.get::<_, i32>(8)? != 0,
                    linked_issue_id: r.get(9)?,
                    sync_version: r.get(10)?,
                    created_at: r.get(11)?,
                    updated_at: r.get(12)?,
                })
            })
            .map_err(|e| format!("读取灵感列表失败：{e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("解析灵感记录失败：{e}"))
    }

    pub fn save_idea(&mut self, input: IdeaInput) -> Result<IdeaRecord, String> {
        let title = input.title.trim().to_string();
        let content = input.content.trim().to_string();
        let project_id = input
            .project_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let linked_issue_id = input
            .linked_issue_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let label_ids: Vec<String> = input
            .label_ids
            .unwrap_or_default()
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        let checklist: Vec<IdeaChecklistItem> = input
            .checklist
            .unwrap_or_default()
            .into_iter()
            .filter_map(|item| {
                let text = item.text.trim().to_string();
                if text.is_empty() {
                    return None;
                }
                let id = if item.id.trim().is_empty() {
                    Uuid::new_v4().to_string()
                } else {
                    item.id.trim().to_string()
                };
                Some(IdeaChecklistItem {
                    id,
                    text,
                    checked: item.checked,
                })
            })
            .collect();
        let images: Vec<IdeaImageAttachment> = input
            .images
            .unwrap_or_default()
            .into_iter()
            .filter_map(|img| {
                let data_url = img.data_url.trim().to_string();
                if data_url.is_empty() {
                    return None;
                }
                let id = if img.id.trim().is_empty() {
                    Uuid::new_v4().to_string()
                } else {
                    img.id.trim().to_string()
                };
                Some(IdeaImageAttachment {
                    id,
                    name: img.name.trim().to_string(),
                    mime_type: img.mime_type.trim().to_string(),
                    data_url,
                })
            })
            .collect();

        if title.is_empty() && content.is_empty() && checklist.is_empty() && images.is_empty() {
            return Err("请填写灵感标题、正文、待办项或添加图片。".to_string());
        }

        let status = match input.status.as_deref().unwrap_or("active").trim() {
            "active" => "active",
            "converted" => "converted",
            "archived" => "archived",
            _ => "active",
        }
        .to_string();

        let label_ids_json =
            serde_json::to_string(&label_ids).map_err(|e| format!("序列化灵感标签失败：{e}"))?;
        let checklist_json =
            serde_json::to_string(&checklist).map_err(|e| format!("序列化待办清单失败：{e}"))?;
        let images_json =
            serde_json::to_string(&images).map_err(|e| format!("序列化图片附件失败：{e}"))?;
        let now = now_iso();

        if let Some(id) = input.id.filter(|s| !s.trim().is_empty()) {
            let existing = self
                .list_ideas()?
                .into_iter()
                .find(|it| it.id == id)
                .ok_or_else(|| "未找到要编辑的灵感。".to_string())?;
            let is_pinned = input.is_pinned.unwrap_or(existing.is_pinned);
            let final_status = input.status.map(|_| status).unwrap_or(existing.status);
            let final_linked = linked_issue_id.or(existing.linked_issue_id);
            let next_ver = existing.sync_version + 1;

            self.conn
                .execute(
                    "UPDATE ideas
                     SET title = ?1, content = ?2, project_id = ?3, label_ids_json = ?4,
                         checklist_json = ?5, images_json = ?6, status = ?7, is_pinned = ?8,
                         linked_issue_id = ?9, sync_version = ?10, updated_at = ?11
                     WHERE id = ?12",
                    params![
                        title,
                        content,
                        project_id,
                        label_ids_json,
                        checklist_json,
                        images_json,
                        final_status,
                        i32::from(is_pinned),
                        final_linked,
                        next_ver,
                        now,
                        id
                    ],
                )
                .map_err(|e| format!("更新灵感失败：{e}"))?;

            return Ok(IdeaRecord {
                id,
                title,
                content,
                project_id,
                label_ids,
                checklist,
                images,
                status: final_status,
                is_pinned,
                linked_issue_id: final_linked,
                sync_version: next_ver,
                created_at: existing.created_at,
                updated_at: now,
            });
        }

        let id = Uuid::new_v4().to_string();
        let is_pinned = input.is_pinned.unwrap_or(false);
        self.conn
            .execute(
                "INSERT INTO ideas (
                    id, title, content, project_id, label_ids_json, checklist_json, images_json,
                    status, is_pinned, linked_issue_id, sync_version, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11, ?11)",
                params![
                    id,
                    title,
                    content,
                    project_id,
                    label_ids_json,
                    checklist_json,
                    images_json,
                    status,
                    i32::from(is_pinned),
                    linked_issue_id,
                    now
                ],
            )
            .map_err(|e| format!("创建灵感失败：{e}"))?;

        Ok(IdeaRecord {
            id,
            title,
            content,
            project_id,
            label_ids,
            checklist,
            images,
            status,
            is_pinned,
            linked_issue_id,
            sync_version: 1,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn toggle_idea_checklist_item(
        &mut self,
        idea_id: &str,
        item_id: &str,
    ) -> Result<IdeaRecord, String> {
        let mut idea = self
            .list_ideas()?
            .into_iter()
            .find(|it| it.id == idea_id)
            .ok_or_else(|| "未找到该灵感。".to_string())?;
        let mut found = false;
        for item in &mut idea.checklist {
            if item.id == item_id {
                item.checked = !item.checked;
                found = true;
                break;
            }
        }
        if !found {
            return Err("未找到该待办项。".to_string());
        }
        let checklist_json = serde_json::to_string(&idea.checklist)
            .map_err(|e| format!("序列化待办清单失败：{e}"))?;
        let now = now_iso();
        let next_ver = idea.sync_version + 1;
        self.conn
            .execute(
                "UPDATE ideas SET checklist_json = ?1, sync_version = ?2, updated_at = ?3 WHERE id = ?4",
                params![checklist_json, next_ver, now, idea_id],
            )
            .map_err(|e| format!("更新待办项状态失败：{e}"))?;
        idea.sync_version = next_ver;
        idea.updated_at = now;
        Ok(idea)
    }

    pub fn set_idea_status(
        &mut self,
        id: &str,
        status: &str,
        linked_issue_id: Option<&str>,
    ) -> Result<IdeaRecord, String> {
        let normalized = match status.trim() {
            "active" => "active",
            "converted" => "converted",
            "archived" => "archived",
            _ => return Err("不支持的灵感状态。".to_string()),
        };
        let mut idea = self
            .list_ideas()?
            .into_iter()
            .find(|it| it.id == id)
            .ok_or_else(|| "未找到该灵感。".to_string())?;
        let now = now_iso();
        let next_ver = idea.sync_version + 1;
        let next_linked = match linked_issue_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(iid) => Some(iid.to_string()),
            None => idea.linked_issue_id.clone(),
        };
        self.conn
            .execute(
                "UPDATE ideas SET status = ?1, linked_issue_id = ?2, sync_version = ?3, updated_at = ?4 WHERE id = ?5",
                params![normalized, next_linked, next_ver, now, id],
            )
            .map_err(|e| format!("更新灵感状态失败：{e}"))?;
        idea.status = normalized.to_string();
        idea.linked_issue_id = next_linked;
        idea.sync_version = next_ver;
        idea.updated_at = now;
        Ok(idea)
    }

    pub fn set_idea_pinned(&mut self, id: &str, pinned: bool) -> Result<IdeaRecord, String> {
        let mut idea = self
            .list_ideas()?
            .into_iter()
            .find(|it| it.id == id)
            .ok_or_else(|| "未找到该灵感。".to_string())?;
        let now = now_iso();
        let next_ver = idea.sync_version + 1;
        self.conn
            .execute(
                "UPDATE ideas SET is_pinned = ?1, sync_version = ?2, updated_at = ?3 WHERE id = ?4",
                params![i32::from(pinned), next_ver, now, id],
            )
            .map_err(|e| format!("更新灵感置顶状态失败：{e}"))?;
        idea.is_pinned = pinned;
        idea.sync_version = next_ver;
        idea.updated_at = now;
        Ok(idea)
    }

    pub fn delete_idea(&mut self, id: &str) -> Result<bool, String> {
        let now = now_iso();
        let changed = self
            .conn
            .execute(
                "UPDATE ideas SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1
                 WHERE id = ?2 AND deleted_at IS NULL",
                params![now, id],
            )
            .map_err(|e| format!("删除灵感失败：{e}"))?;
        Ok(changed > 0)
    }

    pub fn save_project(&mut self, input: ProjectInput) -> Result<ProjectRecord, String> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err("请填写项目名称。".to_string());
        }
        let resource = input.default_resource_code.trim();
        let system = input.default_system.as_deref().unwrap_or("").trim();

        let existing_projects = self.list_projects()?;
        let now = now_iso();

        if let Some(id) = input.id.as_deref().filter(|s| !s.is_empty()) {
            let current = existing_projects
                .iter()
                .find(|p| p.id == id)
                .ok_or_else(|| "未找到要修改的项目。".to_string())?;
            let code = input
                .code
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_ascii_uppercase)
                .unwrap_or_else(|| current.code.clone());
            let icon = input
                .icon
                .as_deref()
                .filter(|s| !s.is_empty())
                .unwrap_or(&current.icon);
            let color = input.color_index.unwrap_or(current.color_index).rem_euclid(4);
            let color_hex = match input.color_hex.as_deref() {
                Some(raw) => raw.trim().to_string(),
                None => current.color_hex.clone(),
            };
            let budget = input.budget_minutes.unwrap_or(current.budget_minutes).max(30);

            self.conn
                .execute(
                    "UPDATE projects
                     SET code = ?1, name = ?2, icon = ?3, color_index = ?4, color_hex = ?5,
                         default_resource_code = ?6, default_system = ?7, budget_minutes = ?8,
                         sync_version = sync_version + 1, updated_at = ?9
                     WHERE id = ?10 AND deleted_at IS NULL",
                    params![code, name, icon, color, color_hex, resource, system, budget, now, id],
                )
                .map_err(|e| format!("更新项目失败：{e}"))?;

            self.list_projects()?
                .into_iter()
                .find(|p| p.id == id)
                .ok_or_else(|| "读取已更新项目失败。".to_string())
        } else {
            let next_idx = existing_projects.len() + 1;
            let raw_code = input
                .code
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_ascii_uppercase)
                .unwrap_or_else(|| derive_project_code(name, next_idx));
            let mut code = raw_code.clone();
            let mut suffix = 2;
            while existing_projects.iter().any(|p| p.code == code) {
                code = format!("{raw_code}{suffix}");
                suffix += 1;
            }
            let icon = input
                .icon
                .as_deref()
                .filter(|s| !s.is_empty())
                .unwrap_or("folder");
            let color = input
                .color_index
                .unwrap_or(((next_idx - 1) % 4) as i32)
                .rem_euclid(4);
            let color_hex = input
                .color_hex
                .as_deref()
                .map(str::trim)
                .unwrap_or("")
                .to_string();
            let budget = input.budget_minutes.unwrap_or(4800).max(30);
            let id = Uuid::new_v4().to_string();

            self.conn
                .execute(
                    "INSERT INTO projects (id, code, name, icon, color_index, color_hex, default_resource_code, default_system, budget_minutes, sort_order, sync_version, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11, ?11)",
                    params![
                        id,
                        code,
                        name,
                        icon,
                        color,
                        color_hex,
                        resource,
                        system,
                        budget,
                        next_idx as i32,
                        now
                    ],
                )
                .map_err(|e| format!("创建项目失败：{e}"))?;

            self.list_projects()?
                .into_iter()
                .find(|p| p.id == id)
                .ok_or_else(|| "读取新建项目失败。".to_string())
        }
    }

    pub fn rename_project(&mut self, id: &str, name: &str) -> Result<ProjectRecord, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("请填写项目名称。".to_string());
        }
        let now = now_iso();
        let changed = self
            .conn
            .execute(
                "UPDATE projects SET name = ?1, sync_version = sync_version + 1, updated_at = ?2 WHERE id = ?3 AND deleted_at IS NULL",
                params![trimmed, now, id],
            )
            .map_err(|e| format!("重命名项目失败：{e}"))?;
        if changed == 0 {
            return Err("未找到要重命名的项目。".to_string());
        }
        self.list_projects()?
            .into_iter()
            .find(|p| p.id == id)
            .ok_or_else(|| "读取重命名后的项目失败。".to_string())
    }

    pub fn set_project_pinned(&mut self, id: &str, pinned: bool) -> Result<ProjectRecord, String> {
        let now = now_iso();
        let min_order: i32 = self
            .conn
            .query_row(
                "SELECT COALESCE(MIN(sort_order), 1000) FROM projects WHERE deleted_at IS NULL AND is_pinned = ?1",
                params![i32::from(pinned)],
                |r| r.get(0),
            )
            .map_err(|e| format!("查询项目排序失败：{e}"))?;
        let next_order = min_order - 1000;
        let changed = self
            .conn
            .execute(
                "UPDATE projects SET is_pinned = ?1, sort_order = ?2, sync_version = sync_version + 1, updated_at = ?3 WHERE id = ?4 AND deleted_at IS NULL",
                params![i32::from(pinned), next_order, now, id],
            )
            .map_err(|e| format!("更新项目置顶状态失败：{e}"))?;
        if changed == 0 {
            return Err("未找到要置顶的项目。".to_string());
        }
        self.normalize_project_sort_orders()?;
        self.list_projects()?
            .into_iter()
            .find(|p| p.id == id)
            .ok_or_else(|| "读取置顶后的项目失败。".to_string())
    }

    fn normalize_project_sort_orders(&mut self) -> Result<(), String> {
        for pinned_flag in [1_i32, 0_i32] {
            let ids: Vec<String> = {
                let mut stmt = self
                    .conn
                    .prepare(
                        "SELECT id FROM projects WHERE deleted_at IS NULL AND is_pinned = ?1 ORDER BY sort_order ASC, created_at ASC",
                    )
                    .map_err(|e| format!("查询项目分组排序失败：{e}"))?;
                let rows = stmt
                    .query_map(params![pinned_flag], |r| r.get::<_, String>(0))
                    .map_err(|e| format!("读取项目分组排序失败：{e}"))?;
                rows.collect::<Result<Vec<_>, _>>()
                    .map_err(|e| format!("解析项目分组排序失败：{e}"))?
            };
            for (idx, pid) in ids.iter().enumerate() {
                let order = ((idx + 1) * 1000) as i32;
                self.conn
                    .execute(
                        "UPDATE projects SET sort_order = ?1 WHERE id = ?2",
                        params![order, pid],
                    )
                    .map_err(|e| format!("更新项目排序失败：{e}"))?;
            }
        }
        Ok(())
    }

    pub fn reorder_project(
        &mut self,
        id: &str,
        anchor_project_id: Option<&str>,
        place_before: bool,
    ) -> Result<Vec<ProjectRecord>, String> {
        let all = self.list_projects()?;
        let moving = all
            .iter()
            .find(|p| p.id == id)
            .ok_or_else(|| "未找到要排序的项目。".to_string())?;

        let target_pinned = match anchor_project_id
            .and_then(|aid| all.iter().find(|p| p.id == aid))
        {
            Some(anchor) => anchor.is_pinned,
            None => moving.is_pinned,
        };

        let mut ordered: Vec<String> = all
            .iter()
            .filter(|p| p.is_pinned == target_pinned && p.id != id)
            .map(|p| p.id.clone())
            .collect();

        let insert_idx = if let Some(aid) = anchor_project_id {
            if let Some(pos) = ordered.iter().position(|pid| pid == aid) {
                if place_before { pos } else { pos + 1 }
            } else if place_before {
                0
            } else {
                ordered.len()
            }
        } else if place_before {
            0
        } else {
            ordered.len()
        };
        ordered.insert(insert_idx, id.to_string());

        let now = now_iso();
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启项目排序事务失败：{e}"))?;
        tx.execute(
            "UPDATE projects SET is_pinned = ?1, sync_version = sync_version + 1, updated_at = ?2 WHERE id = ?3 AND deleted_at IS NULL",
            params![i32::from(target_pinned), now, id],
        )
        .map_err(|e| format!("更新项目置顶分组失败：{e}"))?;

        for (idx, pid) in ordered.iter().enumerate() {
            let order = ((idx + 1) * 1000) as i32;
            tx.execute(
                "UPDATE projects SET sort_order = ?1, updated_at = ?2 WHERE id = ?3 AND deleted_at IS NULL",
                params![order, now, pid],
            )
            .map_err(|e| format!("写入项目顺序失败：{e}"))?;
        }
        tx.commit().map_err(|e| format!("提交项目排序失败：{e}"))?;

        self.list_projects()
    }

    pub fn delete_project(&mut self, id: &str) -> Result<bool, String> {
        let projects = self.list_projects()?;
        if projects.len() <= 1 {
            return Err("至少需要保留一个项目。".to_string());
        }
        let now = now_iso();
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启删除项目事务失败：{e}"))?;
        tx.execute(
            "UPDATE gitlab_issue_links SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1
             WHERE deleted_at IS NULL AND issue_id IN (SELECT id FROM issues WHERE project_id = ?2)",
            params![now, id],
        )
        .map_err(|e| format!("软删除项目 GitLab 关联失败：{e}"))?;
        tx.execute(
            "UPDATE work_logs SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1
             WHERE deleted_at IS NULL AND (project_id = ?2 OR issue_id IN (SELECT id FROM issues WHERE project_id = ?2))",
            params![now, id],
        )
        .map_err(|e| format!("软删除项目工时记录失败：{e}"))?;
        tx.execute(
            "UPDATE issues SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1
             WHERE project_id = ?2 AND deleted_at IS NULL",
            params![now, id],
        )
        .map_err(|e| format!("软删除项目任务失败：{e}"))?;
        let changed = tx
            .execute(
                "UPDATE projects SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1
                 WHERE id = ?2 AND deleted_at IS NULL",
                params![now, id],
            )
            .map_err(|e| format!("删除项目失败：{e}"))?;
        tx.commit().map_err(|e| format!("提交删除项目失败：{e}"))?;
        let _ = self.prune_unreferenced_media_cache();
        Ok(changed > 0)
    }

    pub fn save_cycle(&mut self, input: CycleInput) -> Result<CycleRecord, String> {
        let name = input.name.trim();
        let start = input.start_date.trim();
        let end = input.end_date.trim();
        if name.is_empty() {
            return Err("请填写迭代名称。".to_string());
        }
        if start.len() != 10 || end.len() != 10 || start > end {
            return Err("请检查迭代起止日期（开始日期不能晚于结束日期）。".to_string());
        }

        let existing = self.list_cycles()?;
        let editing_id = input.id.as_deref().filter(|s| !s.is_empty());
        if existing.iter().any(|c| {
            Some(c.id.as_str()) != editing_id
                && c.start_date.as_str() <= end
                && c.end_date.as_str() >= start
        }) {
            return Err("与已有迭代日期重叠，请调整起止日期。".to_string());
        }

        let now = now_iso();
        if let Some(id) = editing_id {
            self.conn
                .execute(
                    "UPDATE cycles
                     SET name = ?1, start_date = ?2, end_date = ?3, sync_version = sync_version + 1, updated_at = ?4
                     WHERE id = ?5 AND deleted_at IS NULL",
                    params![name, start, end, now, id],
                )
                .map_err(|e| format!("更新迭代失败：{e}"))?;
            self.list_cycles()?
                .into_iter()
                .find(|c| c.id == id)
                .ok_or_else(|| "读取已更新迭代失败。".to_string())
        } else {
            let next_num = existing.iter().map(|c| c.number).max().unwrap_or(0) + 1;
            let id = Uuid::new_v4().to_string();
            self.conn
                .execute(
                    "INSERT INTO cycles (id, number, name, start_date, end_date, sync_version, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?6)",
                    params![id, next_num, name, start, end, now],
                )
                .map_err(|e| format!("创建迭代失败：{e}"))?;
            self.list_cycles()?
                .into_iter()
                .find(|c| c.id == id)
                .ok_or_else(|| "读取新建迭代失败。".to_string())
        }
    }

    pub fn delete_cycle(&mut self, id: &str) -> Result<bool, String> {
        let now = now_iso();
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启删除迭代事务失败：{e}"))?;
        tx.execute(
            "UPDATE issues SET cycle_id = NULL, updated_at = ?1, sync_version = sync_version + 1 WHERE cycle_id = ?2 AND deleted_at IS NULL",
            params![now, id],
        )
        .map_err(|e| format!("重置迭代任务排期失败：{e}"))?;
        let changed = tx
            .execute(
                "UPDATE cycles SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1 WHERE id = ?2 AND deleted_at IS NULL",
                params![now, id],
            )
            .map_err(|e| format!("删除迭代失败：{e}"))?;
        tx.commit().map_err(|e| format!("提交删除迭代失败：{e}"))?;
        Ok(changed > 0)
    }

    pub fn save_issue(&mut self, input: IssueInput) -> Result<IssueRecord, String> {
        let title = input.title.trim();
        if title.is_empty() {
            return Err("请填写任务标题。".to_string());
        }
        let status = match input.status.as_str() {
            "in_progress" | "todo" | "done" => input.status.as_str(),
            _ => return Err("任务状态无效。".to_string()),
        };
        let priority = input.priority.clamp(1, 3);
        let cycle_id = input
            .cycle_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let project: (String,) = self
            .conn
            .query_row(
                "SELECT code FROM projects WHERE id = ?1 AND deleted_at IS NULL",
                params![input.project_id],
                |r| Ok((r.get(0)?,)),
            )
            .map_err(|_| "请选择有效的所属项目。".to_string())?;

        let now = now_iso();
        let target_id = if let Some(id) = input.id.as_deref().filter(|s| !s.is_empty()) {
            let (old_project, old_status, old_sort): (String, String, i32) = self
                .conn
                .query_row(
                    "SELECT project_id, status, sort_order FROM issues WHERE id = ?1 AND deleted_at IS NULL",
                    params![id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .map_err(|_| "未找到要编辑的任务。".to_string())?;
            let next_sort = if old_status != status {
                self.next_top_sort_order(status)?
            } else {
                old_sort
            };

            if old_project != input.project_id {
                let (next_seq, ident) = self.next_issue_identifier(&project.0)?;
                self.conn
                    .execute(
                        "UPDATE issues
                         SET identifier = ?1, seq_num = ?2, title = ?3, description = ?4,
                             project_id = ?5, cycle_id = ?6, status = ?7, priority = ?8,
                             sort_order = ?9, sync_version = sync_version + 1, updated_at = ?10
                         WHERE id = ?11 AND deleted_at IS NULL",
                        params![
                            ident,
                            next_seq,
                            title,
                            input.description.trim(),
                            input.project_id,
                            cycle_id,
                            status,
                            priority,
                            next_sort,
                            now,
                            id
                        ],
                    )
                    .map_err(|e| format!("更新任务失败：{e}"))?;
            } else {
                self.conn
                    .execute(
                        "UPDATE issues
                         SET title = ?1, description = ?2, cycle_id = ?3, status = ?4, priority = ?5,
                             sort_order = ?6, sync_version = sync_version + 1, updated_at = ?7
                         WHERE id = ?8 AND deleted_at IS NULL",
                        params![
                            title,
                            input.description.trim(),
                            cycle_id,
                            status,
                            priority,
                            next_sort,
                            now,
                            id
                        ],
                    )
                    .map_err(|e| format!("更新任务失败：{e}"))?;
            }
            id.to_string()
        } else {
            let (next_seq, ident) = self.next_issue_identifier(&project.0)?;
            let next_sort = self.next_top_sort_order(status)?;
            let id = Uuid::new_v4().to_string();
            self.conn
                .execute(
                    "INSERT INTO issues (id, identifier, seq_num, title, description, project_id, cycle_id, status, priority, sort_order, sync_version, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11, ?11)",
                    params![
                        id,
                        ident,
                        next_seq,
                        title,
                        input.description.trim(),
                        input.project_id,
                        cycle_id,
                        status,
                        priority,
                        next_sort,
                        now
                    ],
                )
                .map_err(|e| format!("创建任务失败：{e}"))?;
            id
        };

        if let Some(label_ids) = input.label_ids {
            self.conn
                .execute(
                    "DELETE FROM issue_labels WHERE issue_id = ?1",
                    params![target_id],
                )
                .map_err(|e| format!("更新任务标签失败：{e}"))?;
            for lid in label_ids {
                if !lid.trim().is_empty() {
                    let _ = self.conn.execute(
                        "INSERT OR IGNORE INTO issue_labels (issue_id, label_id, created_at) VALUES (?1, ?2, ?3)",
                        params![target_id, lid.trim(), now],
                    );
                }
            }
        }

        self.list_issues()?
            .into_iter()
            .find(|i| i.id == target_id)
            .ok_or_else(|| "读取任务详情失败。".to_string())
    }

    fn next_issue_identifier(&self, prefix: &str) -> Result<(i32, String), String> {
        let like_pat = format!("{prefix}-%");
        let mut stmt = self
            .conn
            .prepare("SELECT identifier, seq_num FROM issues WHERE identifier LIKE ?1")
            .map_err(|e| format!("计算任务编号失败：{e}"))?;
        let rows = stmt
            .query_map(params![like_pat], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i32>(1)?))
            })
            .map_err(|e| format!("读取任务编号失败：{e}"))?;
        let mut max_seq = 0_i32;
        for row in rows {
            let (ident, seq) = row.map_err(|e| format!("解析任务编号失败：{e}"))?;
            max_seq = max_seq.max(seq);
            if let Some(tail) = ident.strip_prefix(&format!("{prefix}-"))
                && let Ok(parsed) = tail.parse::<i32>()
            {
                max_seq = max_seq.max(parsed);
            }
        }
        let next = max_seq + 1;
        Ok((next, format!("{prefix}-{next:02}")))
    }

    fn next_top_sort_order(&self, status: &str) -> Result<i32, String> {
        let min_order: Option<i32> = self
            .conn
            .query_row(
                "SELECT MIN(sort_order) FROM issues WHERE status = ?1 AND deleted_at IS NULL",
                params![status],
                |r| r.get(0),
            )
            .map_err(|e| format!("计算任务排序位置失败：{e}"))?;
        Ok(match min_order {
            Some(v) => v.saturating_sub(1000),
            None => 1000,
        })
    }

    pub fn set_issue_status(&mut self, id: &str, status: &str) -> Result<IssueRecord, String> {
        if !matches!(status, "in_progress" | "todo" | "done") {
            return Err("任务状态无效。".to_string());
        }
        let current_status: String = self
            .conn
            .query_row(
                "SELECT status FROM issues WHERE id = ?1 AND deleted_at IS NULL",
                params![id],
                |r| r.get(0),
            )
            .map_err(|_| "未找到该任务。".to_string())?;
        let now = now_iso();
        if current_status != status {
            let next_sort = self.next_top_sort_order(status)?;
            self.conn
                .execute(
                    "UPDATE issues SET status = ?1, sort_order = ?2, sync_version = sync_version + 1, updated_at = ?3 WHERE id = ?4 AND deleted_at IS NULL",
                    params![status, next_sort, now, id],
                )
                .map_err(|e| format!("更新任务状态失败：{e}"))?;
        }
        self.list_issues()?
            .into_iter()
            .find(|i| i.id == id)
            .ok_or_else(|| "未找到该任务。".to_string())
    }

    pub fn move_issue(
        &mut self,
        id: &str,
        status: &str,
        anchor_issue_id: Option<&str>,
        place_before: bool,
    ) -> Result<IssueRecord, String> {
        if !matches!(status, "in_progress" | "todo" | "done") {
            return Err("任务状态无效。".to_string());
        }

        let current_status: String = self
            .conn
            .query_row(
                "SELECT status FROM issues WHERE id = ?1 AND deleted_at IS NULL",
                params![id],
                |r| r.get(0),
            )
            .map_err(|_| "未找到该任务。".to_string())?;

        let existing_in_target: Vec<String> = {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT id FROM issues
                     WHERE status = ?1 AND deleted_at IS NULL
                     ORDER BY sort_order ASC, updated_at DESC, seq_num DESC",
                )
                .map_err(|e| format!("查询目标列任务顺序失败：{e}"))?;
            let rows = stmt
                .query_map(params![status], |r| r.get::<_, String>(0))
                .map_err(|e| format!("读取目标列任务顺序失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析目标列任务顺序失败：{e}"))?
        };

        let anchor = anchor_issue_id.map(str::trim).filter(|s| !s.is_empty());
        if current_status == status && anchor == Some(id) {
            return self
                .list_issues()?
                .into_iter()
                .find(|i| i.id == id)
                .ok_or_else(|| "未找到该任务。".to_string());
        }

        let mut ordered: Vec<String> = existing_in_target
            .iter()
            .filter(|existing_id| existing_id.as_str() != id)
            .cloned()
            .collect();

        let insert_idx = match anchor {
            Some(anchor_id) => match ordered.iter().position(|x| x == anchor_id) {
                Some(pos) => {
                    if place_before {
                        pos
                    } else {
                        pos + 1
                    }
                }
                None => ordered.len(),
            },
            None => {
                if place_before {
                    0
                } else {
                    ordered.len()
                }
            }
        };

        ordered.insert(insert_idx.min(ordered.len()), id.to_string());

        if current_status == status && ordered == existing_in_target {
            return self
                .list_issues()?
                .into_iter()
                .find(|i| i.id == id)
                .ok_or_else(|| "未找到该任务。".to_string());
        }

        let now = now_iso();
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启移动任务事务失败：{e}"))?;
        tx.execute(
            "UPDATE issues SET status = ?1, sync_version = sync_version + 1, updated_at = ?2 WHERE id = ?3 AND deleted_at IS NULL",
            params![status, now, id],
        )
        .map_err(|e| format!("更新任务状态失败：{e}"))?;
        for (idx, issue_id) in ordered.iter().enumerate() {
            let order = ((idx + 1) * 1000) as i32;
            tx.execute(
                "UPDATE issues SET sort_order = ?1 WHERE id = ?2 AND deleted_at IS NULL",
                params![order, issue_id],
            )
            .map_err(|e| format!("更新任务排序失败：{e}"))?;
        }
        tx.commit().map_err(|e| format!("提交移动任务失败：{e}"))?;

        self.list_issues()?
            .into_iter()
            .find(|i| i.id == id)
            .ok_or_else(|| "读取移动后任务失败。".to_string())
    }

    pub fn delete_issue(&mut self, id: &str) -> Result<bool, String> {
        let now = now_iso();
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启删除任务事务失败：{e}"))?;
        tx.execute(
            "UPDATE gitlab_issue_links SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1 WHERE issue_id = ?2 AND deleted_at IS NULL",
            params![now, id],
        )
        .map_err(|e| format!("软删除任务 GitLab 关联失败：{e}"))?;
        tx.execute(
            "UPDATE work_logs SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1 WHERE issue_id = ?2 AND deleted_at IS NULL",
            params![now, id],
        )
        .map_err(|e| format!("软删除任务工时记录失败：{e}"))?;
        let changed = tx
            .execute(
                "UPDATE issues SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1 WHERE id = ?2 AND deleted_at IS NULL",
                params![now, id],
            )
            .map_err(|e| format!("软删除任务失败：{e}"))?;
        tx.commit().map_err(|e| format!("提交删除任务失败：{e}"))?;
        let _ = self.prune_unreferenced_media_cache();
        Ok(changed > 0)
    }

    pub fn save_work_log(&mut self, input: WorkLogInput) -> Result<WorkLogRecord, String> {
        let is_leave_item = input.issue_id.trim() == "__leave__";
        let raw_activity = input.activity.trim();
        let activity: &str = if raw_activity.is_empty() {
            if is_leave_item || input.work_type.trim().contains("休假") {
                "休假"
            } else {
                return Err("请填写工作内容。".to_string());
            }
        } else {
            raw_activity
        };
        if !(30..=1440).contains(&input.duration_minutes) {
            return Err("单次记录工时需在 0.5 至 24 小时之间。".to_string());
        }
        let date = input.work_date.trim();
        if date.len() != 10
            || chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").is_err()
        {
            return Err("请选择有效的工作日期（YYYY-MM-DD）。".to_string());
        }

        let editing_id = input.id.as_deref().filter(|s| !s.is_empty());
        let same_day_other_minutes: i32 = match editing_id {
            Some(eid) => self.conn.query_row(
                "SELECT COALESCE(SUM(duration_minutes), 0) FROM work_logs WHERE work_date = ?1 AND id != ?2 AND deleted_at IS NULL",
                params![date, eid],
                |r| r.get(0),
            ),
            None => self.conn.query_row(
                "SELECT COALESCE(SUM(duration_minutes), 0) FROM work_logs WHERE work_date = ?1 AND deleted_at IS NULL",
                params![date],
                |r| r.get(0),
            ),
        }
        .map_err(|e| format!("核算当日工时失败：{e}"))?;

        if same_day_other_minutes + input.duration_minutes > 1440 {
            return Err("当天累计工时不能超过 24 小时。".to_string());
        }

        let (issue_id_final, issue_project_id, issue_status): (String, String, String) =
            if is_leave_item {
                ("__leave__".to_string(), String::new(), String::new())
            } else {
                let (pid, st): (String, String) = self
                    .conn
                    .query_row(
                        "SELECT project_id, status FROM issues WHERE id = ?1 AND deleted_at IS NULL",
                        params![input.issue_id],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .map_err(|_| "请选择有效的关联任务。".to_string())?;
                (input.issue_id.clone(), pid, st)
            };

        let now = now_iso();
        let raw_work_type = input.work_type.trim();
        let work_type: &str = if is_leave_item && !raw_work_type.contains("休假") {
            "P351-休假"
        } else {
            raw_work_type
        };
        let is_leave = is_leave_item || work_type.contains("休假");
        let deliverable = if is_leave { "" } else { input.deliverable.trim() };
        let resource_code = if is_leave {
            ""
        } else {
            input.resource_code.trim()
        };
        let system_name = if is_leave {
            ""
        } else {
            input.system_name.trim()
        };

        let saved_id = if let Some(eid) = editing_id {
            let existing: (String, String) = self
                .conn
                .query_row(
                    "SELECT issue_id, project_id FROM work_logs WHERE id = ?1 AND deleted_at IS NULL",
                    params![eid],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .map_err(|_| "未找到要编辑的工作记录。".to_string())?;

            // Preserve original project attribution unless the user switched work items.
            let log_project_id = if existing.0 == issue_id_final {
                existing.1
            } else {
                issue_project_id
            };

            self.conn
                .execute(
                    "UPDATE work_logs
                     SET issue_id = ?1, project_id = ?2, work_date = ?3, duration_minutes = ?4,
                         activity = ?5, deliverable = ?6, follow_activity = ?7,
                         work_type = ?8, system_name = ?9, resource_code = ?10,
                         sync_version = sync_version + 1, updated_at = ?11
                     WHERE id = ?12 AND deleted_at IS NULL",
                    params![
                        issue_id_final,
                        log_project_id,
                        date,
                        input.duration_minutes,
                        activity,
                        deliverable,
                        i32::from(input.follow_activity),
                        work_type,
                        system_name,
                        resource_code,
                        now,
                        eid
                    ],
                )
                .map_err(|e| format!("更新工作记录失败：{e}"))?;
            eid.to_string()
        } else {
            let id = Uuid::new_v4().to_string();
            self.conn
                .execute(
                    "INSERT INTO work_logs (id, issue_id, project_id, work_date, duration_minutes, activity, deliverable, follow_activity, work_type, system_name, resource_code, sync_version, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 1, ?12, ?12)",
                    params![
                        id,
                        issue_id_final,
                        issue_project_id,
                        date,
                        input.duration_minutes,
                        activity,
                        deliverable,
                        i32::from(input.follow_activity),
                        work_type,
                        system_name,
                        resource_code,
                        now
                    ],
                )
                .map_err(|e| format!("保存工作记录失败：{e}"))?;

            if !is_leave_item {
                if input.mark_done == Some(true) && issue_status != "done" {
                    let top_done = self.next_top_sort_order("done").unwrap_or(1000);
                    let _ = self.conn.execute(
                        "UPDATE issues SET status = 'done', sort_order = ?1, sync_version = sync_version + 1, updated_at = ?2 WHERE id = ?3 AND deleted_at IS NULL",
                        params![top_done, now, issue_id_final],
                    );
                } else if issue_status == "todo" {
                    let top_prog = self.next_top_sort_order("in_progress").unwrap_or(1000);
                    let _ = self.conn.execute(
                        "UPDATE issues SET status = 'in_progress', sort_order = ?1, sync_version = sync_version + 1, updated_at = ?2 WHERE id = ?3 AND deleted_at IS NULL",
                        params![top_prog, now, issue_id_final],
                    );
                }
            }
            id
        };

        self.list_work_logs()?
            .into_iter()
            .find(|l| l.id == saved_id)
            .ok_or_else(|| "读取已保存工作记录失败。".to_string())
    }

    pub fn delete_work_log(&mut self, id: &str) -> Result<bool, String> {
        let now = now_iso();
        let changed = self
            .conn
            .execute(
                "UPDATE work_logs SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1 WHERE id = ?2 AND deleted_at IS NULL",
                params![now, id],
            )
            .map_err(|e| format!("删除工时记录失败：{e}"))?;
        Ok(changed > 0)
    }

    pub fn import_template_path(&mut self, path: &str) -> Result<TemplateSummary, String> {
        let p = Path::new(path.trim());
        let file_name = p
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| "无效的模板文件路径。".to_string())?
            .to_string();
        let bytes = fs::read(p).map_err(|e| format!("无法读取模板文件：{e}"))?;
        self.import_template_bytes(&file_name, &bytes)
    }

    pub fn import_template_bytes(
        &mut self,
        file_name: &str,
        bytes: &[u8],
    ) -> Result<TemplateSummary, String> {
        let ref_date = today_iso();
        let parsed = load_workbook(bytes, file_name, &ref_date)?;
        let sha = parsed.sha256.clone();
        let short_sha = &sha[..12];
        let safe_name = sanitize_filename(file_name);
        let stored_path = self
            .root_dir
            .join("templates")
            .join(format!("{short_sha}_{safe_name}"));

        fs::write(&stored_path, bytes)
            .map_err(|e| format!("无法保存模板副本到本地工作区：{e}"))?;

        let parsed_json = serde_json::to_string(&parsed)
            .map_err(|e| format!("序列化模板配置失败：{e}"))?;
        let now = now_iso();
        let stored_str = stored_path.to_string_lossy().to_string();

        let existing_id: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM timesheet_templates WHERE sha256 = ?1",
                params![sha],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("查询已有模板失败：{e}"))?;

        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启模板导入事务失败：{e}"))?;
        tx.execute("UPDATE timesheet_templates SET is_active = 0", [])
            .map_err(|e| format!("切换活动模板失败：{e}"))?;

        let tid = if let Some(id) = existing_id {
            tx.execute(
                "UPDATE timesheet_templates
                 SET file_name = ?1, stored_path = ?2, is_active = 1, parsed_json = ?3, imported_at = ?4
                 WHERE id = ?5",
                params![file_name, stored_str, parsed_json, now, id],
            )
            .map_err(|e| format!("更新模板记录失败：{e}"))?;
            id
        } else {
            let id = Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO timesheet_templates (id, file_name, stored_path, sha256, is_active, parsed_json, imported_at)
                 VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6)",
                params![id, file_name, stored_str, sha, parsed_json, now],
            )
            .map_err(|e| format!("保存模板记录失败：{e}"))?;
            id
        };
        tx.commit().map_err(|e| format!("提交模板导入失败：{e}"))?;

        Ok(parsed.to_summary(tid, stored_str, true, now))
    }

    pub fn activate_template(&mut self, template_id: &str) -> Result<TemplateSummary, String> {
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启切换模板事务失败：{e}"))?;
        tx.execute("UPDATE timesheet_templates SET is_active = 0", [])
            .map_err(|e| format!("重置模板状态失败：{e}"))?;
        let changed = tx
            .execute(
                "UPDATE timesheet_templates SET is_active = 1 WHERE id = ?1",
                params![template_id],
            )
            .map_err(|e| format!("激活模板失败：{e}"))?;
        if changed == 0 {
            return Err("未找到指定的工时模板。".to_string());
        }
        tx.commit().map_err(|e| format!("提交模板切换失败：{e}"))?;

        let all = self.load_templates_internal()?;
        all.into_iter()
            .find(|(s, _)| s.id == template_id)
            .map(|(s, _)| s)
            .ok_or_else(|| "读取激活后的模板失败。".to_string())
    }

    pub fn apply_project_mapping(
        &mut self,
        project_id: &str,
        resource_code: &str,
        system_name: &str,
        update_month_logs: Option<&str>,
    ) -> Result<WorkspaceSnapshot, String> {
        let res = resource_code.trim();
        let sys = system_name.trim();
        let now = now_iso();
        let active_tid: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM timesheet_templates WHERE is_active = 1 LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("读取当前模板失败：{e}"))?;

        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启项目映射事务失败：{e}"))?;

        let updated = tx
            .execute(
                "UPDATE projects
                 SET default_resource_code = ?1,
                     default_system = CASE WHEN ?2 = '' THEN default_system ELSE ?2 END,
                     sync_version = sync_version + 1,
                     updated_at = ?3
                 WHERE id = ?4 AND deleted_at IS NULL",
                params![res, sys, now, project_id],
            )
            .map_err(|e| format!("更新项目映射失败：{e}"))?;
        if updated == 0 {
            return Err("未找到要映射的项目。".to_string());
        }

        tx.execute(
            "INSERT INTO timesheet_mappings (id, project_id, template_id, resource_code, system_name, default_work_type, sync_version, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, '系統開發', 1, ?6)
             ON CONFLICT(project_id) DO UPDATE SET
               template_id = excluded.template_id,
               resource_code = excluded.resource_code,
               system_name = CASE WHEN excluded.system_name = '' THEN timesheet_mappings.system_name ELSE excluded.system_name END,
               sync_version = timesheet_mappings.sync_version + 1,
               updated_at = excluded.updated_at",
            params![Uuid::new_v4().to_string(), project_id, active_tid, res, sys, now],
        )
        .map_err(|e| format!("保存映射关系失败：{e}"))?;

        if let Some(month) = update_month_logs.map(str::trim).filter(|m| !m.is_empty()) {
            let prefix = format!("{month}-%");
            tx.execute(
                "UPDATE work_logs
                 SET resource_code = ?1,
                     system_name = CASE WHEN ?2 = '' THEN system_name ELSE ?2 END,
                     sync_version = sync_version + 1,
                     updated_at = ?3
                 WHERE project_id = ?4
                   AND work_date LIKE ?5
                   AND work_type NOT LIKE '%休假%'
                   AND deleted_at IS NULL",
                params![res, sys, now, project_id, prefix],
            )
            .map_err(|e| format!("同步更新当月工时记录失败：{e}"))?;
        }

        tx.commit().map_err(|e| format!("提交映射失败：{e}"))?;
        self.snapshot()
    }

    /// Maps all active projects (and optionally unmapped/demo logs in `month`) to `resource_code`.
    pub fn apply_resource_to_all_projects(
        &mut self,
        resource_code: &str,
        system_name: Option<&str>,
        update_month_logs: Option<&str>,
    ) -> Result<WorkspaceSnapshot, String> {
        let projects = self.list_projects()?;
        let sys = system_name.unwrap_or("").trim();
        for p in projects {
            self.apply_project_mapping(&p.id, resource_code, sys, update_month_logs)?;
        }
        self.snapshot()
    }

    pub fn preview_month(&self, month: &str) -> Result<MonthPreview, String> {
        let m = month.trim();
        if m.len() != 7 || !m.contains('-') {
            return Err("月份格式应为 YYYY-MM。".to_string());
        }

        let projects = self.list_projects()?;
        let project_by_id: HashMap<String, ProjectRecord> =
            projects.into_iter().map(|p| (p.id.clone(), p)).collect();

        let all_logs = self.list_work_logs()?;
        let mut month_logs: Vec<WorkLogRecord> = all_logs
            .into_iter()
            .filter(|l| l.work_date.starts_with(m))
            .collect();
        // Chronological order (oldest date first) for Excel row appending & cumulative Q quota tracking.
        month_logs.sort_by(|a, b| {
            a.work_date
                .cmp(&b.work_date)
                .then_with(|| a.created_at.cmp(&b.created_at))
                .then_with(|| a.id.cmp(&b.id))
        });

        let templates = self.load_templates_internal()?;
        let active_wb = templates.iter().find(|(s, _)| s.is_active).map(|(_, wb)| wb);
        let month_sheet = active_wb.and_then(|wb| wb.months.get(m));

        let existing_sheet_rows = month_sheet
            .map(|ms| ms.existing_rows.len() as i32)
            .unwrap_or(0);
        let existing_sheet_minutes = month_sheet
            .map(|ms| ms.existing_total_minutes)
            .unwrap_or(0);
        let start_excel_row = 21 + existing_sheet_rows;

        // Track remaining resource capacity across rows.
        let mut running_quota: HashMap<String, i32> = HashMap::new();
        if let Some(wb) = active_wb {
            for alloc in &wb.allocations {
                if let Some(q) = wb.initial_quota_minutes(m, &alloc.id) {
                    running_quota.insert(alloc.id.clone(), q);
                }
            }
        } else {
            for p in project_by_id.values() {
                if !p.default_resource_code.is_empty() {
                    running_quota
                        .entry(p.default_resource_code.clone())
                        .or_insert(p.budget_minutes);
                }
            }
        }

        let total_minutes: i32 = month_logs.iter().map(|l| l.duration_minutes).sum();
        let active_days = month_logs
            .iter()
            .map(|l| l.work_date.as_str())
            .collect::<BTreeSet<_>>()
            .len() as i32;

        let mut validations: Vec<LogValidation> = Vec::with_capacity(month_logs.len());
        let mut rows: Vec<ExportRowPreview> = Vec::new();
        let mut blocking_log_count = 0_i32;
        let mut warning_log_count = 0_i32;

        for log in &month_logs {
            let is_leave = log.work_type.contains("休假");
            let parts = split_minutes(log.duration_minutes, is_leave);
            let mut blocking = Vec::new();
            let mut advisories = Vec::new();

            if log.duration_minutes < 30 {
                blocking.push("工时不足 0.5 h".to_string());
            }
            if log.activity.trim().is_empty() {
                blocking.push("缺少工作内容".to_string());
            }
            if log.work_type.trim().is_empty() {
                blocking.push("未选工作类型".to_string());
            }

            if is_leave {
                if !log.resource_code.trim().is_empty() {
                    blocking.push("休假记录不可填资源编号".to_string());
                }
            } else {
                if log.deliverable.trim().is_empty() {
                    blocking.push("缺少交付成果".to_string());
                }
                if log.resource_code.trim().is_empty() {
                    blocking.push("缺少资源编号".to_string());
                }
            }

            if let Some(wb) = active_wb {
                if !log.work_type.trim().is_empty()
                    && !wb.work_types.iter().any(|t| t == log.work_type.trim())
                {
                    blocking.push("工作类型不在模板清单内".to_string());
                }
                if let Some(ms) = month_sheet
                    && (log.work_date.as_str() < ms.from_date.as_str()
                        || log.work_date.as_str() > ms.to_date.as_str())
                {
                    blocking.push(format!(
                        "日期超出模板月度区间（{}~{}）",
                        ms.from_date, ms.to_date
                    ));
                }
                if !is_leave {
                    if !wb.systems.is_empty()
                        && !log.system_name.trim().is_empty()
                        && !wb.systems.iter().any(|s| s == log.system_name.trim())
                    {
                        blocking.push("系统不在模板下拉清单内".to_string());
                    }
                    if !log.resource_code.trim().is_empty() {
                        if let Some(alloc) =
                            wb.allocations.iter().find(|a| a.id == log.resource_code)
                        {
                            if log.work_date.as_str() < alloc.from_date.as_str()
                                || log.work_date.as_str() > alloc.to_date.as_str()
                            {
                                advisories.push(format!(
                                    "资源有效期 {} 至 {}",
                                    alloc.from_date, alloc.to_date
                                ));
                            }
                        } else {
                            blocking.push(format!(
                                "资源「{}」未在当前模板分配给 {}",
                                log.resource_code, wb.staff_id
                            ));
                        }
                    }
                }
            }

            let mut part_quotas: Vec<Option<i32>> = Vec::with_capacity(parts.len());
            let mut quota_exceeded = false;
            for &part_min in &parts {
                if !is_leave
                    && let Some(rem) = running_quota.get_mut(&log.resource_code)
                {
                    *rem -= part_min;
                    part_quotas.push(Some(*rem));
                    if *rem < 0 {
                        quota_exceeded = true;
                    }
                } else {
                    part_quotas.push(None);
                }
            }
            if quota_exceeded {
                blocking.push("超过资源可填工时额度".to_string());
            }

            if !blocking.is_empty() {
                blocking_log_count += 1;
            }
            if !advisories.is_empty() {
                warning_log_count += 1;
            }

            let part_count = parts.len() as i32;
            for (p_idx, &part_min) in parts.iter().enumerate() {
                let excel_row = start_excel_row + (rows.len() as i32);
                rows.push(ExportRowPreview {
                    excel_row,
                    log_id: log.id.clone(),
                    issue_identifier: log.issue_identifier.clone(),
                    part_index: p_idx as i32,
                    part_count,
                    col_h_date: log.work_date.replace('-', ""),
                    col_i_resource: if is_leave {
                        String::new()
                    } else {
                        log.resource_code.clone()
                    },
                    col_r_system: log.system_name.clone(),
                    col_s_work_type: log.work_type.clone(),
                    col_t_activity: log.activity.clone(),
                    col_u_deliverable: log.deliverable.clone(),
                    col_v_minutes: part_min,
                    col_v_hours_text: minutes_to_hours_text(part_min),
                    remaining_quota_minutes: part_quotas[p_idx],
                    blocking_errors: blocking.clone(),
                    advisory_warnings: advisories.clone(),
                });
            }

            validations.push(LogValidation {
                log_id: log.id.clone(),
                split_parts_minutes: parts,
                blocking_errors: blocking,
                advisory_warnings: advisories,
            });
        }

        let export_row_count = rows.len() as i32;
        let export_blocker = if month_logs.is_empty() {
            Some("本月暂无工作记录，请先记录进展与工时。".to_string())
        } else if active_wb.is_none() {
            Some("尚未导入 PM 下发的 .xlsm 工时模板，请先导入模板后导出。".to_string())
        } else if month_sheet.is_none() {
            Some(format!(
                "当前激活的模板不包含 {} 月表，请导入对应年份的模板。",
                m.replace('-', "")
            ))
        } else if existing_sheet_rows + export_row_count > 979 {
            Some("超出月表可写入行数上限（979 行）。".to_string())
        } else if blocking_log_count > 0 {
            Some(format!(
                "仍有 {blocking_log_count} 条记录待核对（缺项、资源未匹配或超出可填工时）。"
            ))
        } else {
            None
        };

        Ok(MonthPreview {
            month: m.to_string(),
            total_minutes,
            active_days,
            log_count: month_logs.len() as i32,
            export_row_count,
            blocking_log_count,
            warning_log_count,
            existing_sheet_rows,
            existing_sheet_minutes,
            start_excel_row,
            can_export: export_blocker.is_none(),
            export_blocker,
            validations,
            rows,
        })
    }

    pub fn export_month(
        &mut self,
        month: &str,
        custom_output_path: Option<&str>,
    ) -> Result<ExportHistoryRecord, String> {
        let preview = self.preview_month(month)?;
        if !preview.can_export {
            return Err(preview
                .export_blocker
                .unwrap_or_else(|| "当前月份未通过导出前核对。".to_string()));
        }

        let templates = self.load_templates_internal()?;
        let (summary, wb) = templates
            .into_iter()
            .find(|(s, _)| s.is_active)
            .ok_or_else(|| "请先导入并激活 PM 的 .xlsm 工时模板。".to_string())?;

        let template_bytes = fs::read(&summary.stored_path).map_err(|e| {
            format!(
                "无法读取已导入的本地模板副本（{}）：{e}。请重新导入模板。",
                summary.stored_path
            )
        })?;

        let write_rows: Vec<XlsmRowToWrite> = preview
            .rows
            .iter()
            .map(|r| XlsmRowToWrite {
                work_date: format!(
                    "{}-{}-{}",
                    &r.col_h_date[0..4],
                    &r.col_h_date[4..6],
                    &r.col_h_date[6..8]
                ),
                resource_code: r.col_i_resource.clone(),
                system_name: r.col_r_system.clone(),
                work_type: r.col_s_work_type.clone(),
                activity: r.col_t_activity.clone(),
                deliverable: r.col_u_deliverable.clone(),
                minutes: r.col_v_minutes,
            })
            .collect();

        let output_bytes = write_month_rows(&wb, &template_bytes, month, &write_rows)?;
        let out_sha = sha256_hex(&output_bytes);

        let yyyymm = month.replace('-', "");
        let out_path = match custom_output_path.map(str::trim).filter(|s| !s.is_empty()) {
            Some(p) => PathBuf::from(p),
            None => self.root_dir.join("exports").join(format!(
                "Timesheet_{}_{}.xlsm",
                wb.staff_id, yyyymm
            )),
        };
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("无法创建导出目录：{e}"))?;
        }
        fs::write(&out_path, &output_bytes)
            .map_err(|e| format!("无法写入导出文件：{e}"))?;

        let record = ExportHistoryRecord {
            id: Uuid::new_v4().to_string(),
            template_id: summary.id,
            template_name: summary.file_name,
            month: month.to_string(),
            output_path: out_path.to_string_lossy().to_string(),
            row_count: preview.export_row_count,
            total_minutes: preview.total_minutes,
            sha256: out_sha,
            created_at: now_iso(),
        };

        self.conn
            .execute(
                "INSERT INTO export_history (id, template_id, template_name, month, output_path, row_count, total_minutes, sha256, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    record.id,
                    record.template_id,
                    record.template_name,
                    record.month,
                    record.output_path,
                    record.row_count,
                    record.total_minutes,
                    record.sha256,
                    record.created_at
                ],
            )
            .map_err(|e| format!("记录导出历史失败：{e}"))?;

        Ok(record)
    }

    /// Exports all syncable SQLite entities (including soft-deleted tombstones) as a JSON payload.
    pub fn export_sync_payload_json(&self) -> Result<String, String> {
        let projects: Vec<SyncProjectRow> = {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT id, code, name, icon, color_index, color_hex, default_resource_code,
                            default_system, budget_minutes, sort_order, is_pinned, sync_version,
                            created_at, updated_at, deleted_at
                     FROM projects",
                )
                .map_err(|e| format!("导出同步项目失败：{e}"))?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(SyncProjectRow {
                        id: r.get(0)?,
                        code: r.get(1)?,
                        name: r.get(2)?,
                        icon: r.get(3)?,
                        color_index: r.get(4)?,
                        color_hex: r.get(5)?,
                        default_resource_code: r.get(6)?,
                        default_system: r.get(7)?,
                        budget_minutes: r.get(8)?,
                        sort_order: r.get(9)?,
                        is_pinned: r.get::<_, i32>(10)? != 0,
                        sync_version: r.get(11)?,
                        created_at: r.get(12)?,
                        updated_at: r.get(13)?,
                        deleted_at: r.get(14)?,
                    })
                })
                .map_err(|e| format!("读取同步项目失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析同步项目失败：{e}"))?
        };

        let cycles: Vec<SyncCycleRow> = {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT id, number, name, start_date, end_date, sync_version, created_at, updated_at, deleted_at
                     FROM cycles",
                )
                .map_err(|e| format!("导出同步迭代失败：{e}"))?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(SyncCycleRow {
                        id: r.get(0)?,
                        number: r.get(1)?,
                        name: r.get(2)?,
                        start_date: r.get(3)?,
                        end_date: r.get(4)?,
                        sync_version: r.get(5)?,
                        created_at: r.get(6)?,
                        updated_at: r.get(7)?,
                        deleted_at: r.get(8)?,
                    })
                })
                .map_err(|e| format!("读取同步迭代失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析同步迭代失败：{e}"))?
        };

        let issues: Vec<SyncIssueRow> = {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT id, identifier, seq_num, title, description, project_id, cycle_id,
                            status, priority, sort_order, sync_version, created_at, updated_at, deleted_at
                     FROM issues",
                )
                .map_err(|e| format!("导出同步任务失败：{e}"))?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(SyncIssueRow {
                        id: r.get(0)?,
                        identifier: r.get(1)?,
                        seq_num: r.get(2)?,
                        title: r.get(3)?,
                        description: r.get(4)?,
                        project_id: r.get(5)?,
                        cycle_id: r.get(6)?,
                        status: r.get(7)?,
                        priority: r.get(8)?,
                        sort_order: r.get(9)?,
                        sync_version: r.get(10)?,
                        created_at: r.get(11)?,
                        updated_at: r.get(12)?,
                        deleted_at: r.get(13)?,
                    })
                })
                .map_err(|e| format!("读取同步任务失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析同步任务失败：{e}"))?
        };

        let labels: Vec<SyncLabelRow> = {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT id, name, color_index, sync_version, created_at, updated_at, deleted_at
                     FROM labels",
                )
                .map_err(|e| format!("导出同步标签失败：{e}"))?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(SyncLabelRow {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        color_index: r.get(2)?,
                        sync_version: r.get(3)?,
                        created_at: r.get(4)?,
                        updated_at: r.get(5)?,
                        deleted_at: r.get(6)?,
                    })
                })
                .map_err(|e| format!("读取同步标签失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析同步标签失败：{e}"))?
        };

        let issue_labels: Vec<SyncIssueLabelRow> = {
            let mut stmt = self
                .conn
                .prepare("SELECT issue_id, label_id, created_at FROM issue_labels")
                .map_err(|e| format!("导出任务标签关联失败：{e}"))?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(SyncIssueLabelRow {
                        issue_id: r.get(0)?,
                        label_id: r.get(1)?,
                        created_at: r.get(2)?,
                    })
                })
                .map_err(|e| format!("读取任务标签关联失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析任务标签关联失败：{e}"))?
        };

        let work_logs: Vec<SyncWorkLogRow> = {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT id, issue_id, project_id, work_date, duration_minutes, activity,
                            deliverable, follow_activity, work_type, system_name, resource_code,
                            sync_version, created_at, updated_at, deleted_at
                     FROM work_logs",
                )
                .map_err(|e| format!("导出同步工时记录失败：{e}"))?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(SyncWorkLogRow {
                        id: r.get(0)?,
                        issue_id: r.get(1)?,
                        project_id: r.get(2)?,
                        work_date: r.get(3)?,
                        duration_minutes: r.get(4)?,
                        activity: r.get(5)?,
                        deliverable: r.get(6)?,
                        follow_activity: r.get::<_, i32>(7)? != 0,
                        work_type: r.get(8)?,
                        system_name: r.get(9)?,
                        resource_code: r.get(10)?,
                        sync_version: r.get(11)?,
                        created_at: r.get(12)?,
                        updated_at: r.get(13)?,
                        deleted_at: r.get(14)?,
                    })
                })
                .map_err(|e| format!("读取同步工时记录失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析同步工时记录失败：{e}"))?
        };

        let ideas: Vec<SyncIdeaRow> = {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT id, title, content, project_id, label_ids_json, checklist_json, images_json,
                            status, is_pinned, linked_issue_id, sync_version, created_at, updated_at, deleted_at
                     FROM ideas",
                )
                .map_err(|e| format!("导出同步灵感失败：{e}"))?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(SyncIdeaRow {
                        id: r.get(0)?,
                        title: r.get(1)?,
                        content: r.get(2)?,
                        project_id: r.get(3)?,
                        label_ids_json: r.get(4)?,
                        checklist_json: r.get(5)?,
                        images_json: r.get(6)?,
                        status: r.get(7)?,
                        is_pinned: r.get::<_, i32>(8)? != 0,
                        linked_issue_id: r.get(9)?,
                        sync_version: r.get(10)?,
                        created_at: r.get(11)?,
                        updated_at: r.get(12)?,
                        deleted_at: r.get(13)?,
                    })
                })
                .map_err(|e| format!("读取同步灵感失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析同步灵感失败：{e}"))?
        };

        let gitlab_issue_links: Vec<SyncGitLabIssueLinkRow> = {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT id, issue_id, instance_base_url, project_id, iid, project_path, web_url,
                            remote_title, description_md, remote_state, remote_updated_at,
                            remote_labels_json, remote_assignees_json, fetched_at,
                            created_at, updated_at, sync_version, deleted_at
                     FROM gitlab_issue_links",
                )
                .map_err(|e| format!("导出同步 GitLab 关联失败：{e}"))?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(SyncGitLabIssueLinkRow {
                        id: r.get(0)?,
                        issue_id: r.get(1)?,
                        instance_base_url: r.get(2)?,
                        project_id: r.get(3)?,
                        iid: r.get(4)?,
                        project_path: r.get(5)?,
                        web_url: r.get(6)?,
                        remote_title: r.get(7)?,
                        description_md: r.get(8)?,
                        remote_state: r.get(9)?,
                        remote_updated_at: r.get(10)?,
                        remote_labels_json: r.get(11)?,
                        remote_assignees_json: r.get(12)?,
                        fetched_at: r.get(13)?,
                        created_at: r.get(14)?,
                        updated_at: r.get(15)?,
                        sync_version: r.get(16)?,
                        deleted_at: r.get(17)?,
                    })
                })
                .map_err(|e| format!("读取同步 GitLab 关联失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析同步 GitLab 关联失败：{e}"))?
        };

        let persisted_v2 = self
            .get_setting("sync_schema_version")?
            .as_deref()
            == Some("2");
        let schema_version = if persisted_v2 || !gitlab_issue_links.is_empty() {
            2
        } else {
            1
        };

        let payload = SyncPayload {
            schema_version,
            exported_at: now_iso(),
            projects,
            cycles,
            issues,
            labels,
            issue_labels,
            ideas,
            work_logs,
            gitlab_issue_links,
        };
        serde_json::to_string(&payload).map_err(|e| format!("序列化同步数据包失败：{e}"))
    }

    /// Merges a remote JSON `SyncPayload` (v1 or v2) into SQLite using per-record LWW (`updated_at`, `sync_version`)
    /// and deterministic unique-key conflict resolution for GitLab Issue links.
    pub fn merge_sync_payload_json(&mut self, payload_json: &str) -> Result<SyncMergeReport, String> {
        let payload: SyncPayload =
            serde_json::from_str(payload_json).map_err(|e| format!("解析云端同步数据包失败：{e}"))?;
        if payload.schema_version != 1 && payload.schema_version != 2 {
            return Err(format!(
                "不支持的同步数据格式版本：v{}",
                payload.schema_version
            ));
        }

        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启同步合并事务失败：{e}"))?;

        let mut applied_projects = 0_i32;
        for row in &payload.projects {
            let local: Option<(String, i32)> = tx
                .query_row(
                    "SELECT updated_at, sync_version FROM projects WHERE id = ?1",
                    params![row.id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| format!("查询本地项目同步状态失败：{e}"))?;
            let should_apply = match local {
                None => true,
                Some((local_updated, local_ver)) => {
                    is_incoming_newer(&row.updated_at, row.sync_version, &local_updated, local_ver)
                }
            };
            if should_apply {
                tx.execute(
                    "INSERT INTO projects (
                        id, code, name, icon, color_index, color_hex, default_resource_code,
                        default_system, budget_minutes, sort_order, is_pinned, sync_version,
                        created_at, updated_at, deleted_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
                     ON CONFLICT(id) DO UPDATE SET
                        code = excluded.code,
                        name = excluded.name,
                        icon = excluded.icon,
                        color_index = excluded.color_index,
                        color_hex = excluded.color_hex,
                        default_resource_code = excluded.default_resource_code,
                        default_system = excluded.default_system,
                        budget_minutes = excluded.budget_minutes,
                        sort_order = excluded.sort_order,
                        is_pinned = excluded.is_pinned,
                        sync_version = excluded.sync_version,
                        created_at = excluded.created_at,
                        updated_at = excluded.updated_at,
                        deleted_at = excluded.deleted_at",
                    params![
                        row.id,
                        row.code,
                        row.name,
                        row.icon,
                        row.color_index,
                        row.color_hex,
                        row.default_resource_code,
                        row.default_system,
                        row.budget_minutes,
                        row.sort_order,
                        i32::from(row.is_pinned),
                        row.sync_version,
                        row.created_at,
                        row.updated_at,
                        row.deleted_at
                    ],
                )
                .map_err(|e| format!("合并项目失败：{e}"))?;
                applied_projects += 1;
            }
        }

        let mut applied_cycles = 0_i32;
        for row in &payload.cycles {
            let local: Option<(String, i32)> = tx
                .query_row(
                    "SELECT updated_at, sync_version FROM cycles WHERE id = ?1",
                    params![row.id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| format!("查询本地迭代同步状态失败：{e}"))?;
            let should_apply = match local {
                None => true,
                Some((local_updated, local_ver)) => {
                    is_incoming_newer(&row.updated_at, row.sync_version, &local_updated, local_ver)
                }
            };
            if should_apply {
                tx.execute(
                    "INSERT INTO cycles (
                        id, number, name, start_date, end_date, sync_version, created_at, updated_at, deleted_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                     ON CONFLICT(id) DO UPDATE SET
                        number = excluded.number,
                        name = excluded.name,
                        start_date = excluded.start_date,
                        end_date = excluded.end_date,
                        sync_version = excluded.sync_version,
                        created_at = excluded.created_at,
                        updated_at = excluded.updated_at,
                        deleted_at = excluded.deleted_at",
                    params![
                        row.id,
                        row.number,
                        row.name,
                        row.start_date,
                        row.end_date,
                        row.sync_version,
                        row.created_at,
                        row.updated_at,
                        row.deleted_at
                    ],
                )
                .map_err(|e| format!("合并迭代失败：{e}"))?;
                applied_cycles += 1;
            }
        }

        let mut applied_labels = 0_i32;
        for row in &payload.labels {
            let local: Option<(String, i32)> = tx
                .query_row(
                    "SELECT updated_at, sync_version FROM labels WHERE id = ?1",
                    params![row.id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| format!("查询本地标签同步状态失败：{e}"))?;
            let should_apply = match local {
                None => true,
                Some((local_updated, local_ver)) => {
                    is_incoming_newer(&row.updated_at, row.sync_version, &local_updated, local_ver)
                }
            };
            if should_apply {
                tx.execute(
                    "INSERT INTO labels (
                        id, name, color_index, sync_version, created_at, updated_at, deleted_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                     ON CONFLICT(id) DO UPDATE SET
                        name = excluded.name,
                        color_index = excluded.color_index,
                        sync_version = excluded.sync_version,
                        created_at = excluded.created_at,
                        updated_at = excluded.updated_at,
                        deleted_at = excluded.deleted_at",
                    params![
                        row.id,
                        row.name,
                        row.color_index,
                        row.sync_version,
                        row.created_at,
                        row.updated_at,
                        row.deleted_at
                    ],
                )
                .map_err(|e| format!("合并标签失败：{e}"))?;
                applied_labels += 1;
            }
        }

        let mut applied_issues = 0_i32;
        let mut winning_issue_ids: BTreeSet<String> = BTreeSet::new();
        for row in &payload.issues {
            let local: Option<(String, i32)> = tx
                .query_row(
                    "SELECT updated_at, sync_version FROM issues WHERE id = ?1",
                    params![row.id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| format!("查询本地任务同步状态失败：{e}"))?;
            let should_apply = match local {
                None => true,
                Some((local_updated, local_ver)) => {
                    is_incoming_newer(&row.updated_at, row.sync_version, &local_updated, local_ver)
                }
            };
            if should_apply {
                tx.execute(
                    "INSERT INTO issues (
                        id, identifier, seq_num, title, description, project_id, cycle_id,
                        status, priority, sort_order, sync_version, created_at, updated_at, deleted_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
                     ON CONFLICT(id) DO UPDATE SET
                        identifier = excluded.identifier,
                        seq_num = excluded.seq_num,
                        title = excluded.title,
                        description = excluded.description,
                        project_id = excluded.project_id,
                        cycle_id = excluded.cycle_id,
                        status = excluded.status,
                        priority = excluded.priority,
                        sort_order = excluded.sort_order,
                        sync_version = excluded.sync_version,
                        created_at = excluded.created_at,
                        updated_at = excluded.updated_at,
                        deleted_at = excluded.deleted_at",
                    params![
                        row.id,
                        row.identifier,
                        row.seq_num,
                        row.title,
                        row.description,
                        row.project_id,
                        row.cycle_id,
                        row.status,
                        row.priority,
                        row.sort_order,
                        row.sync_version,
                        row.created_at,
                        row.updated_at,
                        row.deleted_at
                    ],
                )
                .map_err(|e| format!("合并任务失败：{e}"))?;
                winning_issue_ids.insert(row.id.clone());
                applied_issues += 1;
            }
        }

        for iid in &winning_issue_ids {
            tx.execute(
                "DELETE FROM issue_labels WHERE issue_id = ?1",
                params![iid],
            )
            .map_err(|e| format!("清理任务旧标签失败：{e}"))?;
        }
        for rel in &payload.issue_labels {
            if winning_issue_ids.contains(&rel.issue_id) {
                tx.execute(
                    "INSERT OR IGNORE INTO issue_labels (issue_id, label_id, created_at) VALUES (?1, ?2, ?3)",
                    params![rel.issue_id, rel.label_id, rel.created_at],
                )
                .map_err(|e| format!("合并任务标签关联失败：{e}"))?;
            }
        }

        let mut applied_logs = 0_i32;
        for row in &payload.work_logs {
            let local: Option<(String, i32)> = tx
                .query_row(
                    "SELECT updated_at, sync_version FROM work_logs WHERE id = ?1",
                    params![row.id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| format!("查询本地工时同步状态失败：{e}"))?;
            let should_apply = match local {
                None => true,
                Some((local_updated, local_ver)) => {
                    is_incoming_newer(&row.updated_at, row.sync_version, &local_updated, local_ver)
                }
            };
            if should_apply {
                tx.execute(
                    "INSERT INTO work_logs (
                        id, issue_id, project_id, work_date, duration_minutes, activity,
                        deliverable, follow_activity, work_type, system_name, resource_code,
                        sync_version, created_at, updated_at, deleted_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
                     ON CONFLICT(id) DO UPDATE SET
                        issue_id = excluded.issue_id,
                        project_id = excluded.project_id,
                        work_date = excluded.work_date,
                        duration_minutes = excluded.duration_minutes,
                        activity = excluded.activity,
                        deliverable = excluded.deliverable,
                        follow_activity = excluded.follow_activity,
                        work_type = excluded.work_type,
                        system_name = excluded.system_name,
                        resource_code = excluded.resource_code,
                        sync_version = excluded.sync_version,
                        created_at = excluded.created_at,
                        updated_at = excluded.updated_at,
                        deleted_at = excluded.deleted_at",
                    params![
                        row.id,
                        row.issue_id,
                        row.project_id,
                        row.work_date,
                        row.duration_minutes,
                        row.activity,
                        row.deliverable,
                        i32::from(row.follow_activity),
                        row.work_type,
                        row.system_name,
                        row.resource_code,
                        row.sync_version,
                        row.created_at,
                        row.updated_at,
                        row.deleted_at
                    ],
                )
                .map_err(|e| format!("合并工时记录失败：{e}"))?;
                applied_logs += 1;
            }
        }

        let mut applied_ideas = 0_i32;
        for row in &payload.ideas {
            let local: Option<(String, i32)> = tx
                .query_row(
                    "SELECT updated_at, sync_version FROM ideas WHERE id = ?1",
                    params![row.id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| format!("查询本地灵感同步状态失败：{e}"))?;
            let should_apply = match local {
                None => true,
                Some((local_updated, local_ver)) => {
                    is_incoming_newer(&row.updated_at, row.sync_version, &local_updated, local_ver)
                }
            };
            if should_apply {
                tx.execute(
                    "INSERT INTO ideas (
                        id, title, content, project_id, label_ids_json, checklist_json, images_json,
                        status, is_pinned, linked_issue_id, sync_version, created_at, updated_at, deleted_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
                     ON CONFLICT(id) DO UPDATE SET
                        title = excluded.title,
                        content = excluded.content,
                        project_id = excluded.project_id,
                        label_ids_json = excluded.label_ids_json,
                        checklist_json = excluded.checklist_json,
                        images_json = excluded.images_json,
                        status = excluded.status,
                        is_pinned = excluded.is_pinned,
                        linked_issue_id = excluded.linked_issue_id,
                        sync_version = excluded.sync_version,
                        created_at = excluded.created_at,
                        updated_at = excluded.updated_at,
                        deleted_at = excluded.deleted_at",
                    params![
                        row.id,
                        row.title,
                        row.content,
                        row.project_id,
                        row.label_ids_json,
                        row.checklist_json,
                        row.images_json,
                        row.status,
                        i32::from(row.is_pinned),
                        row.linked_issue_id,
                        row.sync_version,
                        row.created_at,
                        row.updated_at,
                        row.deleted_at
                    ],
                )
                .map_err(|e| format!("合并灵感记录失败：{e}"))?;
                applied_ideas += 1;
            }
        }

        let mut applied_gitlab_links = 0_i32;
        let mut resolved_gitlab_conflicts = 0_i32;
        if payload.schema_version >= 2 || !payload.gitlab_issue_links.is_empty() {
            tx.execute(
                "INSERT INTO settings (key, value, updated_at) VALUES ('sync_schema_version', '2', ?1)
                 ON CONFLICT(key) DO UPDATE SET value = '2', updated_at = excluded.updated_at",
                params![now_iso()],
            )
            .map_err(|e| format!("更新同步协议版本为 v2 失败：{e}"))?;
        }

        if !payload.gitlab_issue_links.is_empty() {
            let mut by_id: HashMap<String, SyncGitLabIssueLinkRow> = {
                let mut stmt = tx
                    .prepare(
                        "SELECT id, issue_id, instance_base_url, project_id, iid, project_path, web_url,
                                remote_title, description_md, remote_state, remote_updated_at,
                                remote_labels_json, remote_assignees_json, fetched_at,
                                created_at, updated_at, sync_version, deleted_at
                         FROM gitlab_issue_links",
                    )
                    .map_err(|e| format!("读取本地 GitLab 关联失败：{e}"))?;
                let rows = stmt
                    .query_map([], |r| {
                        Ok(SyncGitLabIssueLinkRow {
                            id: r.get(0)?,
                            issue_id: r.get(1)?,
                            instance_base_url: r.get(2)?,
                            project_id: r.get(3)?,
                            iid: r.get(4)?,
                            project_path: r.get(5)?,
                            web_url: r.get(6)?,
                            remote_title: r.get(7)?,
                            description_md: r.get(8)?,
                            remote_state: r.get(9)?,
                            remote_updated_at: r.get(10)?,
                            remote_labels_json: r.get(11)?,
                            remote_assignees_json: r.get(12)?,
                            fetched_at: r.get(13)?,
                            created_at: r.get(14)?,
                            updated_at: r.get(15)?,
                            sync_version: r.get(16)?,
                            deleted_at: r.get(17)?,
                        })
                    })
                    .map_err(|e| format!("扫描本地 GitLab 关联失败：{e}"))?;
                let mut map = HashMap::new();
                for item in rows {
                    let row = item.map_err(|e| format!("解析本地 GitLab 关联失败：{e}"))?;
                    map.insert(row.id.clone(), row);
                }
                map
            };

            let mut dirty_ids: BTreeSet<String> = BTreeSet::new();
            for incoming in &payload.gitlab_issue_links {
                let should_apply = match by_id.get(&incoming.id) {
                    None => true,
                    Some(local) => should_apply_gitlab_link(incoming, local),
                };
                if should_apply {
                    by_id.insert(incoming.id.clone(), incoming.clone());
                    dirty_ids.insert(incoming.id.clone());
                    applied_gitlab_links += 1;
                }
            }

            // Deterministic unique-key conflict resolution before writing to SQLite:
            // 1) Active links sharing `(instance_base_url, project_id, iid)`
            let mut by_remote: HashMap<(String, i64, i64), Vec<String>> = HashMap::new();
            for row in by_id.values() {
                if row.deleted_at.is_none() {
                    by_remote
                        .entry((row.instance_base_url.clone(), row.project_id, row.iid))
                        .or_default()
                        .push(row.id.clone());
                }
            }
            for mut ids in by_remote.into_values() {
                if ids.len() <= 1 {
                    continue;
                }
                ids.sort_by(|a, b| {
                    let ra = &by_id[a];
                    let rb = &by_id[b];
                    ra.created_at
                        .cmp(&rb.created_at)
                        .then_with(|| ra.id.cmp(&rb.id))
                });
                let max_ts = ids
                    .iter()
                    .map(|id| by_id[id].updated_at.as_str())
                    .max()
                    .unwrap_or("")
                    .to_string();
                let max_ver = ids
                    .iter()
                    .map(|id| by_id[id].sync_version)
                    .max()
                    .unwrap_or(1);
                let tombstone_ts = bump_rfc3339_one_second(&max_ts);
                for loser_id in ids.into_iter().skip(1) {
                    if let Some(loser) = by_id.get_mut(&loser_id) {
                        loser.deleted_at = Some(tombstone_ts.clone());
                        loser.updated_at = tombstone_ts.clone();
                        loser.sync_version = max_ver + 1;
                        dirty_ids.insert(loser_id);
                        resolved_gitlab_conflicts += 1;
                    }
                }
            }

            // 2) Active links sharing `issue_id`
            let mut by_issue: HashMap<String, Vec<String>> = HashMap::new();
            for row in by_id.values() {
                if row.deleted_at.is_none() {
                    by_issue
                        .entry(row.issue_id.clone())
                        .or_default()
                        .push(row.id.clone());
                }
            }
            for mut ids in by_issue.into_values() {
                if ids.len() <= 1 {
                    continue;
                }
                ids.sort_by(|a, b| {
                    let ra = &by_id[a];
                    let rb = &by_id[b];
                    ra.created_at
                        .cmp(&rb.created_at)
                        .then_with(|| ra.id.cmp(&rb.id))
                });
                let max_ts = ids
                    .iter()
                    .map(|id| by_id[id].updated_at.as_str())
                    .max()
                    .unwrap_or("")
                    .to_string();
                let max_ver = ids
                    .iter()
                    .map(|id| by_id[id].sync_version)
                    .max()
                    .unwrap_or(1);
                let tombstone_ts = bump_rfc3339_one_second(&max_ts);
                for loser_id in ids.into_iter().skip(1) {
                    if let Some(loser) = by_id.get_mut(&loser_id) {
                        loser.deleted_at = Some(tombstone_ts.clone());
                        loser.updated_at = tombstone_ts.clone();
                        loser.sync_version = max_ver + 1;
                        dirty_ids.insert(loser_id);
                        resolved_gitlab_conflicts += 1;
                    }
                }
            }

            // Persist tombstones first to release partial unique indexes before writing active winners.
            let mut write_order: Vec<&SyncGitLabIssueLinkRow> = dirty_ids
                .iter()
                .filter_map(|id| by_id.get(id))
                .collect();
            write_order.sort_by_key(|r| i32::from(r.deleted_at.is_none()));

            for row in write_order {
                tx.execute(
                    "INSERT INTO gitlab_issue_links (
                        id, issue_id, instance_base_url, project_id, iid, project_path, web_url,
                        remote_title, description_md, remote_state, remote_updated_at,
                        remote_labels_json, remote_assignees_json, fetched_at,
                        created_at, updated_at, sync_version, deleted_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
                     ON CONFLICT(id) DO UPDATE SET
                        issue_id = excluded.issue_id,
                        instance_base_url = excluded.instance_base_url,
                        project_id = excluded.project_id,
                        iid = excluded.iid,
                        project_path = excluded.project_path,
                        web_url = excluded.web_url,
                        remote_title = excluded.remote_title,
                        description_md = excluded.description_md,
                        remote_state = excluded.remote_state,
                        remote_updated_at = excluded.remote_updated_at,
                        remote_labels_json = excluded.remote_labels_json,
                        remote_assignees_json = excluded.remote_assignees_json,
                        fetched_at = excluded.fetched_at,
                        created_at = excluded.created_at,
                        updated_at = excluded.updated_at,
                        sync_version = excluded.sync_version,
                        deleted_at = excluded.deleted_at",
                    params![
                        row.id,
                        row.issue_id,
                        row.instance_base_url,
                        row.project_id,
                        row.iid,
                        row.project_path,
                        row.web_url,
                        row.remote_title,
                        row.description_md,
                        row.remote_state,
                        row.remote_updated_at,
                        row.remote_labels_json,
                        row.remote_assignees_json,
                        row.fetched_at,
                        row.created_at,
                        row.updated_at,
                        row.sync_version,
                        row.deleted_at
                    ],
                )
                .map_err(|e| format!("合并 GitLab 关联记录失败：{e}"))?;
            }
        }

        Self::deduplicate_seeded_copies_in_tx(&tx)?;
        tx.commit().map_err(|e| format!("提交同步合并事务失败：{e}"))?;

        let total_applied = applied_projects
            + applied_cycles
            + applied_issues
            + applied_labels
            + applied_ideas
            + applied_logs
            + applied_gitlab_links;
        Ok(SyncMergeReport {
            applied_projects,
            applied_cycles,
            applied_issues,
            applied_labels,
            applied_ideas,
            applied_logs,
            applied_gitlab_links,
            resolved_gitlab_conflicts,
            total_applied,
        })
    }

    // --- GitLab Configuration, Issue Links & Local Media Cache ---

    /// Reads local-only GitLab instance and account metadata (token is checked in Keychain without revealing it).
    pub fn get_gitlab_config(&self) -> Result<GitLabConfigState, String> {
        let instance_base_url = self
            .get_setting("gitlab_instance_base_url")?
            .unwrap_or_default();
        let username = self.get_setting("gitlab_username")?.unwrap_or_default();
        let display_name = self.get_setting("gitlab_display_name")?.unwrap_or_default();
        let connected_at = self.get_setting("gitlab_connected_at")?.unwrap_or_default();
        let has_token = if !instance_base_url.is_empty() && !username.is_empty() {
            gitlab_keychain::has_token(&instance_base_url, &username)
        } else {
            false
        };
        Ok(GitLabConfigState {
            instance_base_url,
            username,
            display_name,
            connected_at,
            has_token,
        })
    }

    /// Saves verified local-only GitLab instance and account metadata (never stores the token in SQLite).
    pub fn save_gitlab_config(
        &mut self,
        instance_base_url: &str,
        username: &str,
        display_name: &str,
    ) -> Result<GitLabConfigState, String> {
        let now = now_iso();
        self.set_setting("gitlab_instance_base_url", instance_base_url.trim())?;
        self.set_setting("gitlab_username", username.trim())?;
        self.set_setting("gitlab_display_name", display_name.trim())?;
        self.set_setting("gitlab_connected_at", &now)?;
        self.get_gitlab_config()
    }

    /// Clears local GitLab instance/account metadata without affecting imported tasks or work logs.
    pub fn clear_gitlab_config(&mut self) -> Result<GitLabConfigState, String> {
        for key in [
            "gitlab_instance_base_url",
            "gitlab_username",
            "gitlab_display_name",
            "gitlab_connected_at",
        ] {
            self.set_setting(key, "")?;
        }
        self.get_gitlab_config()
    }

    /// Lists lightweight summaries of all active GitLab Issue links (without loading `description_md`).
    pub fn list_gitlab_link_summaries(&self) -> Result<Vec<GitLabIssueLinkSummary>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, issue_id, instance_base_url, project_id, iid, project_path, web_url, remote_state, fetched_at
                 FROM gitlab_issue_links
                 WHERE deleted_at IS NULL
                 ORDER BY updated_at DESC",
            )
            .map_err(|e| format!("查询 GitLab 关联摘要失败：{e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok(GitLabIssueLinkSummary {
                    id: r.get(0)?,
                    issue_id: r.get(1)?,
                    instance_base_url: r.get(2)?,
                    project_id: r.get(3)?,
                    iid: r.get(4)?,
                    project_path: r.get(5)?,
                    web_url: r.get(6)?,
                    remote_state: r.get(7)?,
                    fetched_at: r.get(8)?,
                })
            })
            .map_err(|e| format!("读取 GitLab 关联摘要失败：{e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("解析 GitLab 关联摘要失败：{e}"))
    }

    /// Loads the full active GitLab Issue link (including unmodified `description_md`) for `issue_id`.
    pub fn get_gitlab_issue_link(&self, issue_id: &str) -> Result<Option<GitLabIssueLinkRecord>, String> {
        self.conn
            .query_row(
                "SELECT id, issue_id, instance_base_url, project_id, iid, project_path, web_url,
                        remote_title, description_md, remote_state, remote_updated_at,
                        remote_labels_json, remote_assignees_json, fetched_at,
                        created_at, updated_at, sync_version
                 FROM gitlab_issue_links
                 WHERE issue_id = ?1 AND deleted_at IS NULL",
                params![issue_id],
                |r| {
                    let labels_json: String = r.get(11)?;
                    let assignees_json: String = r.get(12)?;
                    Ok(GitLabIssueLinkRecord {
                        id: r.get(0)?,
                        issue_id: r.get(1)?,
                        instance_base_url: r.get(2)?,
                        project_id: r.get(3)?,
                        iid: r.get(4)?,
                        project_path: r.get(5)?,
                        web_url: r.get(6)?,
                        remote_title: r.get(7)?,
                        description_md: r.get(8)?,
                        remote_state: r.get(9)?,
                        remote_updated_at: r.get(10)?,
                        remote_labels: serde_json::from_str(&labels_json).unwrap_or_default(),
                        remote_assignees: serde_json::from_str(&assignees_json).unwrap_or_default(),
                        fetched_at: r.get(13)?,
                        created_at: r.get(14)?,
                        updated_at: r.get(15)?,
                        sync_version: r.get(16)?,
                    })
                },
            )
            .optional()
            .map_err(|e| format!("查询任务关联的 GitLab Issue 失败：{e}"))
    }

    /// Checks whether a known canonical `web_url` is already linked to an active Dayfold issue.
    pub fn find_gitlab_duplicate_by_url(
        &self,
        canonical_web_url: &str,
    ) -> Result<Option<GitLabDuplicateMatch>, String> {
        let trimmed = canonical_web_url.trim().trim_end_matches('/');
        if trimmed.is_empty() {
            return Ok(None);
        }
        self.conn
            .query_row(
                "SELECT l.id, i.id, i.identifier, i.title
                 FROM gitlab_issue_links l
                 INNER JOIN issues i ON i.id = l.issue_id AND i.deleted_at IS NULL
                 WHERE l.deleted_at IS NULL AND RTRIM(l.web_url, '/') = ?1
                 LIMIT 1",
                params![trimmed],
                |r| {
                    Ok(GitLabDuplicateMatch {
                        link_id: r.get(0)?,
                        issue_id: r.get(1)?,
                        issue_identifier: r.get(2)?,
                        issue_title: r.get(3)?,
                    })
                },
            )
            .optional()
            .map_err(|e| format!("检查重复 GitLab 链接失败：{e}"))
    }

    /// Checks whether `(instance_base_url, project_id, iid)` is already linked to an active Dayfold issue.
    pub fn find_gitlab_duplicate_by_remote(
        &self,
        instance_base_url: &str,
        project_id: i64,
        iid: i64,
    ) -> Result<Option<GitLabDuplicateMatch>, String> {
        self.conn
            .query_row(
                "SELECT l.id, i.id, i.identifier, i.title
                 FROM gitlab_issue_links l
                 INNER JOIN issues i ON i.id = l.issue_id AND i.deleted_at IS NULL
                 WHERE l.deleted_at IS NULL
                   AND l.instance_base_url = ?1
                   AND l.project_id = ?2
                   AND l.iid = ?3
                 LIMIT 1",
                params![instance_base_url.trim(), project_id, iid],
                |r| {
                    Ok(GitLabDuplicateMatch {
                        link_id: r.get(0)?,
                        issue_id: r.get(1)?,
                        issue_identifier: r.get(2)?,
                        issue_title: r.get(3)?,
                    })
                },
            )
            .optional()
            .map_err(|e| format!("检查重复 GitLab Issue 失败：{e}"))
    }

    /// Atomically creates a new Dayfold issue and its `gitlab_issue_links` record in a single SQLite transaction.
    /// Any validation or duplicate-constraint failure rolls back both writes cleanly.
    pub fn create_issue_with_gitlab_link(
        &mut self,
        issue_input: IssueInput,
        link_input: GitLabIssueLinkInput,
    ) -> Result<IssueRecord, String> {
        let title = issue_input.title.trim();
        if title.is_empty() {
            return Err("请填写任务标题。".to_string());
        }
        let status = match issue_input.status.as_str() {
            "in_progress" | "todo" | "done" => issue_input.status.as_str(),
            _ => return Err("任务状态无效。".to_string()),
        };
        let priority = issue_input.priority.clamp(1, 3);
        let cycle_id = issue_input
            .cycle_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        if link_input.instance_base_url.trim().is_empty()
            || link_input.project_id <= 0
            || link_input.iid <= 0
        {
            return Err("GitLab Issue 元数据无效。".to_string());
        }

        let now = now_iso();
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启创建任务并关联 GitLab 事务失败：{e}"))?;

        // Check duplicate remote inside transaction before creating any issue row.
        let dup: Option<String> = tx
            .query_row(
                "SELECT i.identifier
                 FROM gitlab_issue_links l
                 INNER JOIN issues i ON i.id = l.issue_id AND i.deleted_at IS NULL
                 WHERE l.deleted_at IS NULL
                   AND l.instance_base_url = ?1
                   AND l.project_id = ?2
                   AND l.iid = ?3
                 LIMIT 1",
                params![
                    link_input.instance_base_url.trim(),
                    link_input.project_id,
                    link_input.iid
                ],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("检查重复 GitLab 关联失败：{e}"))?;
        if let Some(existing_ident) = dup {
            return Err(format!("该 GitLab Issue 已关联到任务 {existing_ident}。"));
        }

        let project_code: String = tx
            .query_row(
                "SELECT code FROM projects WHERE id = ?1 AND deleted_at IS NULL",
                params![issue_input.project_id],
                |r| r.get(0),
            )
            .map_err(|_| "请选择有效的所属项目。".to_string())?;

        let max_seq: i32 = tx
            .query_row(
                "SELECT COALESCE(MAX(seq_num), 0) FROM issues WHERE identifier LIKE ?1",
                params![format!("{project_code}-%")],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let next_seq = max_seq + 1;
        let ident = format!("{project_code}-{next_seq:02}");

        let min_sort: Option<i32> = tx
            .query_row(
                "SELECT MIN(sort_order) FROM issues WHERE deleted_at IS NULL AND status = ?1",
                params![status],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("计算任务排序失败：{e}"))?
            .flatten();
        let next_sort = min_sort.map(|v| v - 10).unwrap_or(0);

        let issue_id = Uuid::new_v4().to_string();
        tx.execute(
            "INSERT INTO issues (id, identifier, seq_num, title, description, project_id, cycle_id, status, priority, sort_order, sync_version, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11, ?11)",
            params![
                issue_id,
                ident,
                next_seq,
                title,
                issue_input.description.trim(),
                issue_input.project_id,
                cycle_id,
                status,
                priority,
                next_sort,
                now
            ],
        )
        .map_err(|e| format!("创建任务失败：{e}"))?;

        if let Some(label_ids) = issue_input.label_ids {
            for lid in label_ids {
                let clean = lid.trim();
                if !clean.is_empty() {
                    tx.execute(
                        "INSERT OR IGNORE INTO issue_labels (issue_id, label_id, created_at) VALUES (?1, ?2, ?3)",
                        params![issue_id, clean, now],
                    )
                    .map_err(|e| format!("保存任务标签失败：{e}"))?;
                }
            }
        }

        let link_id = Uuid::new_v4().to_string();
        let labels_json =
            serde_json::to_string(&link_input.remote_labels).unwrap_or_else(|_| "[]".to_string());
        let assignees_json = serde_json::to_string(&link_input.remote_assignees)
            .unwrap_or_else(|_| "[]".to_string());
        let fetched_at = if link_input.fetched_at.trim().is_empty() {
            now.clone()
        } else {
            link_input.fetched_at.clone()
        };

        tx.execute(
            "INSERT INTO gitlab_issue_links (
                id, issue_id, instance_base_url, project_id, iid, project_path, web_url,
                remote_title, description_md, remote_state, remote_updated_at,
                remote_labels_json, remote_assignees_json, fetched_at,
                created_at, updated_at, sync_version, deleted_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15, 1, NULL)",
            params![
                link_id,
                issue_id,
                link_input.instance_base_url.trim(),
                link_input.project_id,
                link_input.iid,
                link_input.project_path.trim(),
                link_input.web_url.trim(),
                link_input.remote_title,
                link_input.description_md,
                link_input.remote_state.trim(),
                link_input.remote_updated_at.trim(),
                labels_json,
                assignees_json,
                fetched_at,
                now
            ],
        )
        .map_err(|e| format!("写入 GitLab Issue 关联失败：{e}"))?;

        tx.execute(
            "INSERT INTO settings (key, value, updated_at) VALUES ('sync_schema_version', '2', ?1)
             ON CONFLICT(key) DO UPDATE SET value = '2', updated_at = excluded.updated_at",
            params![now],
        )
        .map_err(|e| format!("升级同步协议版本失败：{e}"))?;

        tx.commit()
            .map_err(|e| format!("提交创建任务并关联 GitLab 事务失败：{e}"))?;

        self.list_issues()?
            .into_iter()
            .find(|i| i.id == issue_id)
            .ok_or_else(|| "读取新建任务失败。".to_string())
    }

    /// Links an existing Dayfold task to a GitLab Issue without overwriting local title/description/fields.
    pub fn link_existing_issue_to_gitlab(
        &mut self,
        issue_id: &str,
        link_input: GitLabIssueLinkInput,
        replace_existing: bool,
    ) -> Result<GitLabIssueLinkRecord, String> {
        if link_input.instance_base_url.trim().is_empty()
            || link_input.project_id <= 0
            || link_input.iid <= 0
        {
            return Err("GitLab Issue 元数据无效。".to_string());
        }
        let now = now_iso();
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启关联 GitLab 事务失败：{e}"))?;

        let issue_exists: Option<String> = tx
            .query_row(
                "SELECT id FROM issues WHERE id = ?1 AND deleted_at IS NULL",
                params![issue_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("检查任务存在性失败：{e}"))?;
        if issue_exists.is_none() {
            return Err("未找到要关联的本地任务。".to_string());
        }

        // Check if remote issue is already linked to a different active task.
        let dup_other: Option<(String, String)> = tx
            .query_row(
                "SELECT l.issue_id, i.identifier
                 FROM gitlab_issue_links l
                 INNER JOIN issues i ON i.id = l.issue_id AND i.deleted_at IS NULL
                 WHERE l.deleted_at IS NULL
                   AND l.instance_base_url = ?1
                   AND l.project_id = ?2
                   AND l.iid = ?3
                 LIMIT 1",
                params![
                    link_input.instance_base_url.trim(),
                    link_input.project_id,
                    link_input.iid
                ],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("检查 GitLab 重复关联失败：{e}"))?;
        if let Some((other_issue_id, other_ident)) = dup_other {
            if other_issue_id != issue_id {
                return Err(format!("该 GitLab Issue 已关联到任务 {other_ident}。"));
            }
        }

        // Check if this task already has an active link.
        let current_link: Option<(String, String, i64, i64)> = tx
            .query_row(
                "SELECT id, instance_base_url, project_id, iid
                 FROM gitlab_issue_links
                 WHERE issue_id = ?1 AND deleted_at IS NULL",
                params![issue_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .map_err(|e| format!("查询任务已有 GitLab 关联失败：{e}"))?;

        let labels_json =
            serde_json::to_string(&link_input.remote_labels).unwrap_or_else(|_| "[]".to_string());
        let assignees_json = serde_json::to_string(&link_input.remote_assignees)
            .unwrap_or_else(|_| "[]".to_string());
        let fetched_at = if link_input.fetched_at.trim().is_empty() {
            now.clone()
        } else {
            link_input.fetched_at.clone()
        };

        if let Some((existing_id, cur_inst, cur_pid, cur_iid)) = current_link {
            let same_remote = cur_inst == link_input.instance_base_url.trim()
                && cur_pid == link_input.project_id
                && cur_iid == link_input.iid;
            if same_remote {
                tx.execute(
                    "UPDATE gitlab_issue_links
                     SET project_path = ?1, web_url = ?2, remote_title = ?3, description_md = ?4,
                         remote_state = ?5, remote_updated_at = ?6, remote_labels_json = ?7,
                         remote_assignees_json = ?8, fetched_at = ?9, updated_at = ?10,
                         sync_version = sync_version + 1
                     WHERE id = ?11 AND deleted_at IS NULL",
                    params![
                        link_input.project_path.trim(),
                        link_input.web_url.trim(),
                        link_input.remote_title,
                        link_input.description_md,
                        link_input.remote_state.trim(),
                        link_input.remote_updated_at.trim(),
                        labels_json,
                        assignees_json,
                        fetched_at,
                        now,
                        existing_id
                    ],
                )
                .map_err(|e| format!("更新 GitLab 关联快照失败：{e}"))?;
            } else if !replace_existing {
                return Err("该任务已关联另一条 GitLab Issue，请确认是否替换关联。".to_string());
            } else {
                tx.execute(
                    "UPDATE gitlab_issue_links
                     SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1
                     WHERE id = ?2 AND deleted_at IS NULL",
                    params![now, existing_id],
                )
                .map_err(|e| format!("解绑原 GitLab 关联失败：{e}"))?;
                let link_id = Uuid::new_v4().to_string();
                tx.execute(
                    "INSERT INTO gitlab_issue_links (
                        id, issue_id, instance_base_url, project_id, iid, project_path, web_url,
                        remote_title, description_md, remote_state, remote_updated_at,
                        remote_labels_json, remote_assignees_json, fetched_at,
                        created_at, updated_at, sync_version, deleted_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15, 1, NULL)",
                    params![
                        link_id,
                        issue_id,
                        link_input.instance_base_url.trim(),
                        link_input.project_id,
                        link_input.iid,
                        link_input.project_path.trim(),
                        link_input.web_url.trim(),
                        link_input.remote_title,
                        link_input.description_md,
                        link_input.remote_state.trim(),
                        link_input.remote_updated_at.trim(),
                        labels_json,
                        assignees_json,
                        fetched_at,
                        now
                    ],
                )
                .map_err(|e| format!("写入新 GitLab 关联失败：{e}"))?;
            }
        } else {
            let link_id = Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO gitlab_issue_links (
                    id, issue_id, instance_base_url, project_id, iid, project_path, web_url,
                    remote_title, description_md, remote_state, remote_updated_at,
                    remote_labels_json, remote_assignees_json, fetched_at,
                    created_at, updated_at, sync_version, deleted_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15, 1, NULL)",
                params![
                    link_id,
                    issue_id,
                    link_input.instance_base_url.trim(),
                    link_input.project_id,
                    link_input.iid,
                    link_input.project_path.trim(),
                    link_input.web_url.trim(),
                    link_input.remote_title,
                    link_input.description_md,
                    link_input.remote_state.trim(),
                    link_input.remote_updated_at.trim(),
                    labels_json,
                    assignees_json,
                    fetched_at,
                    now
                ],
            )
            .map_err(|e| format!("写入 GitLab 关联失败：{e}"))?;
        }

        tx.execute(
            "INSERT INTO settings (key, value, updated_at) VALUES ('sync_schema_version', '2', ?1)
             ON CONFLICT(key) DO UPDATE SET value = '2', updated_at = excluded.updated_at",
            params![now],
        )
        .map_err(|e| format!("升级同步协议版本失败：{e}"))?;

        tx.commit().map_err(|e| format!("提交关联 GitLab 事务失败：{e}"))?;

        self.get_gitlab_issue_link(issue_id)?
            .ok_or_else(|| "读取新关联记录失败。".to_string())
    }

    /// Updates ONLY the remote GitLab snapshot fields for an active linked issue.
    /// Never overwrites local issue title, description, status, labels, or work logs.
    /// Ignores stale responses whose `remote_updated_at` is older than the stored snapshot.
    pub fn refresh_gitlab_issue_link(
        &mut self,
        issue_id: &str,
        link_input: GitLabIssueLinkInput,
    ) -> Result<GitLabIssueLinkRecord, String> {
        let existing = self
            .get_gitlab_issue_link(issue_id)?
            .ok_or_else(|| "该任务尚未关联或已解绑 GitLab Issue。".to_string())?;

        // Guard against out-of-order / stale responses overwriting a newer snapshot.
        if !existing.remote_updated_at.is_empty()
            && !link_input.remote_updated_at.is_empty()
            && is_rfc3339_strictly_older(&link_input.remote_updated_at, &existing.remote_updated_at)
        {
            return Ok(existing);
        }

        let now = now_iso();
        let fetched_at = if link_input.fetched_at.trim().is_empty() {
            now.clone()
        } else {
            link_input.fetched_at.clone()
        };
        let labels_json =
            serde_json::to_string(&link_input.remote_labels).unwrap_or_else(|_| "[]".to_string());
        let assignees_json = serde_json::to_string(&link_input.remote_assignees)
            .unwrap_or_else(|_| "[]".to_string());

        // Check whether actual remote content changed so repeating identical refresh does not churn sync_version unnecessarily.
        let content_changed = existing.project_path != link_input.project_path.trim()
            || existing.web_url != link_input.web_url.trim()
            || existing.remote_title != link_input.remote_title
            || existing.description_md != link_input.description_md
            || existing.remote_state != link_input.remote_state.trim()
            || existing.remote_updated_at != link_input.remote_updated_at.trim()
            || existing.remote_labels != link_input.remote_labels
            || existing.remote_assignees != link_input.remote_assignees;

        if content_changed {
            self.conn
                .execute(
                    "UPDATE gitlab_issue_links
                     SET project_path = ?1, web_url = ?2, remote_title = ?3, description_md = ?4,
                         remote_state = ?5, remote_updated_at = ?6, remote_labels_json = ?7,
                         remote_assignees_json = ?8, fetched_at = ?9, updated_at = ?10,
                         sync_version = sync_version + 1
                     WHERE id = ?11 AND deleted_at IS NULL",
                    params![
                        link_input.project_path.trim(),
                        link_input.web_url.trim(),
                        link_input.remote_title,
                        link_input.description_md,
                        link_input.remote_state.trim(),
                        link_input.remote_updated_at.trim(),
                        labels_json,
                        assignees_json,
                        fetched_at,
                        now,
                        existing.id
                    ],
                )
                .map_err(|e| format!("刷新 GitLab 快照失败：{e}"))?;
        } else {
            self.conn
                .execute(
                    "UPDATE gitlab_issue_links
                     SET fetched_at = ?1
                     WHERE id = ?2 AND deleted_at IS NULL",
                    params![fetched_at, existing.id],
                )
                .map_err(|e| format!("更新 GitLab 检查时间失败：{e}"))?;
        }

        self.get_gitlab_issue_link(issue_id)?
            .ok_or_else(|| "读取刷新后的 GitLab 快照失败。".to_string())
    }

    /// Soft-deletes the active GitLab Issue link for `issue_id` (preserving the local task and work logs)
    /// and prunes unreferenced non-offline media cache files.
    pub fn unlink_gitlab_issue(&mut self, issue_id: &str) -> Result<bool, String> {
        let now = now_iso();
        let changed = self
            .conn
            .execute(
                "UPDATE gitlab_issue_links
                 SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1
                 WHERE issue_id = ?2 AND deleted_at IS NULL",
                params![now, issue_id],
            )
            .map_err(|e| format!("解绑 GitLab Issue 失败：{e}"))?;
        if changed > 0 {
            let _ = self.prune_unreferenced_media_cache();
        }
        Ok(changed > 0)
    }

    /// Looks up a locally cached or offline-saved GitLab media file by `cache_key` and updates LRU access time.
    pub fn get_gitlab_media_cache(
        &mut self,
        cache_key: &str,
    ) -> Result<Option<GitLabMediaCacheRecord>, String> {
        let rec: Option<GitLabMediaCacheRecord> = self
            .conn
            .query_row(
                "SELECT cache_key, instance_base_url, project_id, resource_path, filename,
                        mime_type, size_bytes, local_path, pinned_offline, last_accessed_at
                 FROM gitlab_media_cache
                 WHERE cache_key = ?1",
                params![cache_key],
                |r| {
                    let local_path: String = r.get(7)?;
                    let exists = Path::new(&local_path).is_file();
                    let file_url = if exists {
                        gitlab_media::path_to_file_url(Path::new(&local_path)).unwrap_or_default()
                    } else {
                        String::new()
                    };
                    Ok(GitLabMediaCacheRecord {
                        cache_key: r.get(0)?,
                        instance_base_url: r.get(1)?,
                        project_id: r.get(2)?,
                        resource_path: r.get(3)?,
                        filename: r.get(4)?,
                        mime_type: r.get(5)?,
                        size_bytes: r.get(6)?,
                        local_path,
                        file_url,
                        pinned_offline: r.get::<_, i32>(8)? != 0,
                        last_accessed_at: r.get(9)?,
                        exists_on_disk: exists,
                    })
                },
            )
            .optional()
            .map_err(|e| format!("查询本地媒体缓存失败：{e}"))?;

        if let Some(found) = &rec {
            if found.exists_on_disk {
                let _ = self.conn.execute(
                    "UPDATE gitlab_media_cache SET last_accessed_at = ?1 WHERE cache_key = ?2",
                    params![now_iso(), cache_key],
                );
            } else {
                // Missing file on disk: clean stale index row without hurting issue body.
                let _ = self.conn.execute(
                    "DELETE FROM gitlab_media_cache WHERE cache_key = ?1",
                    params![cache_key],
                );
                return Ok(None);
            }
        }
        Ok(rec)
    }

    /// Inserts or updates a local media cache index row and runs LRU eviction on unpinned cache entries.
    #[allow(clippy::too_many_arguments)]
    pub fn upsert_gitlab_media_cache(
        &mut self,
        cache_key: &str,
        instance_base_url: &str,
        project_id: i64,
        resource_path: &str,
        filename: &str,
        mime_type: &str,
        size_bytes: i64,
        local_path: &str,
        pinned_offline: bool,
    ) -> Result<GitLabMediaCacheRecord, String> {
        let now = now_iso();
        // If previously cached at a different path (e.g., promoted from cache -> offline), remove old file cleanly.
        let prev_path: Option<String> = self
            .conn
            .query_row(
                "SELECT local_path FROM gitlab_media_cache WHERE cache_key = ?1",
                params![cache_key],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None);

        self.conn
            .execute(
                "INSERT INTO gitlab_media_cache (
                    cache_key, instance_base_url, project_id, resource_path, filename,
                    mime_type, size_bytes, local_path, pinned_offline, last_accessed_at, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)
                 ON CONFLICT(cache_key) DO UPDATE SET
                    mime_type = excluded.mime_type,
                    size_bytes = excluded.size_bytes,
                    local_path = excluded.local_path,
                    pinned_offline = MAX(gitlab_media_cache.pinned_offline, excluded.pinned_offline),
                    last_accessed_at = excluded.last_accessed_at",
                params![
                    cache_key,
                    instance_base_url,
                    project_id,
                    resource_path,
                    filename,
                    mime_type,
                    size_bytes,
                    local_path,
                    i32::from(pinned_offline),
                    now
                ],
            )
            .map_err(|e| format!("写入本地媒体缓存索引失败：{e}"))?;

        if let Some(old_p) = prev_path {
            if old_p != local_path {
                let _ = fs::remove_file(&old_p);
            }
        }

        let _ = self.evict_lru_media_cache(gitlab_media::MAX_CACHE_TOTAL_BYTES);

        self.get_gitlab_media_cache(cache_key)?
            .ok_or_else(|| "读取本地媒体缓存记录失败。".to_string())
    }

    /// Evicts oldest unpinned cache entries until total temporary cache bytes fit within `max_bytes`.
    pub fn evict_lru_media_cache(&mut self, max_bytes: i64) -> Result<i32, String> {
        let mut total: i64 = self
            .conn
            .query_row(
                "SELECT COALESCE(SUM(size_bytes), 0) FROM gitlab_media_cache WHERE pinned_offline = 0",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if total <= max_bytes {
            return Ok(0);
        }

        let candidates: Vec<(String, String, i64)> = {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT cache_key, local_path, size_bytes
                     FROM gitlab_media_cache
                     WHERE pinned_offline = 0
                     ORDER BY last_accessed_at ASC",
                )
                .map_err(|e| format!("读取缓存淘汰列表失败：{e}"))?;
            let rows = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .map_err(|e| format!("遍历缓存淘汰列表失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析缓存淘汰列表失败：{e}"))?
        };

        let mut evicted = 0_i32;
        for (key, path, size) in candidates {
            if total <= max_bytes {
                break;
            }
            let _ = fs::remove_file(&path);
            let _ = self.conn.execute(
                "DELETE FROM gitlab_media_cache WHERE cache_key = ?1",
                params![key],
            );
            total = (total - size).max(0);
            evicted += 1;
        }
        Ok(evicted)
    }

    /// Removes unpinned cached media for projects that no longer have any active GitLab Issue link.
    pub fn prune_unreferenced_media_cache(&mut self) -> Result<i32, String> {
        let orphans: Vec<(String, String)> = {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT m.cache_key, m.local_path
                     FROM gitlab_media_cache m
                     WHERE m.pinned_offline = 0
                       AND NOT EXISTS (
                           SELECT 1 FROM gitlab_issue_links l
                           WHERE l.deleted_at IS NULL
                             AND l.instance_base_url = m.instance_base_url
                             AND l.project_id = m.project_id
                       )",
                )
                .map_err(|e| format!("查询未引用媒体缓存失败：{e}"))?;
            let rows = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(|e| format!("读取未引用媒体缓存失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析未引用媒体缓存失败：{e}"))?
        };
        let mut removed = 0_i32;
        for (key, path) in orphans {
            let _ = fs::remove_file(&path);
            let _ = self.conn.execute(
                "DELETE FROM gitlab_media_cache WHERE cache_key = ?1",
                params![key],
            );
            removed += 1;
        }
        Ok(removed)
    }

    /// Returns local media cache and offline storage counts and sizes.
    pub fn gitlab_media_cache_stats(&self) -> Result<GitLabMediaCacheStats, String> {
        let (cache_count, cache_bytes): (i32, i64) = self
            .conn
            .query_row(
                "SELECT COUNT(*), COALESCE(SUM(size_bytes), 0) FROM gitlab_media_cache WHERE pinned_offline = 0",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap_or((0, 0));
        let (offline_count, offline_bytes): (i32, i64) = self
            .conn
            .query_row(
                "SELECT COUNT(*), COALESCE(SUM(size_bytes), 0) FROM gitlab_media_cache WHERE pinned_offline = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap_or((0, 0));
        Ok(GitLabMediaCacheStats {
            cache_count,
            cache_bytes,
            offline_count,
            offline_bytes,
        })
    }

    /// Clears temporary media cache (and optionally explicitly saved offline files) without affecting tasks or links.
    pub fn clear_gitlab_media_cache(
        &mut self,
        include_offline: bool,
    ) -> Result<GitLabMediaCacheStats, String> {
        let sql_select = if include_offline {
            "SELECT cache_key, local_path FROM gitlab_media_cache"
        } else {
            "SELECT cache_key, local_path FROM gitlab_media_cache WHERE pinned_offline = 0"
        };
        let items: Vec<(String, String)> = {
            let mut stmt = self
                .conn
                .prepare(sql_select)
                .map_err(|e| format!("读取媒体缓存清理列表失败：{e}"))?;
            let rows = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(|e| format!("遍历媒体缓存失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析媒体缓存失败：{e}"))?
        };
        for (key, path) in items {
            let _ = fs::remove_file(&path);
            let _ = self.conn.execute(
                "DELETE FROM gitlab_media_cache WHERE cache_key = ?1",
                params![key],
            );
        }
        gitlab_media::cleanup_stale_temp_files(&gitlab_media::resolve_cache_dir(&self.root_dir));
        if include_offline {
            gitlab_media::cleanup_stale_temp_files(&gitlab_media::resolve_offline_dir(
                &self.root_dir,
            ));
        }
        self.gitlab_media_cache_stats()
    }

    /// Collapses legacy duplicate demo-seeded rows created when different devices previously seeded
    /// random UUIDs before syncing. Re-points dependent foreign keys to the winning row and marks
    /// duplicates with `deleted_at` tombstones so the cleanup propagates across all synced devices.
    /// Never touches user-created records whose `created_at` does not match demo seed timestamps.
    fn deduplicate_seeded_copies_in_tx(tx: &rusqlite::Transaction<'_>) -> Result<(), String> {
        let now = now_iso();
        const DEMO_TS: &str = "2026-12-29T09:00:00+08:00";

        // 1. Deduplicate demo-seeded projects sharing `(code, name, created_at = DEMO_TS)`
        let demo_projects: Vec<(String, String, String, String, i32, String)> = {
            let mut stmt = tx
                .prepare(
                    "SELECT id, code, name, default_resource_code, sync_version, updated_at
                     FROM projects
                     WHERE deleted_at IS NULL AND created_at = ?1",
                )
                .map_err(|e| format!("检查重复示例项目失败：{e}"))?;
            let rows = stmt
                .query_map(params![DEMO_TS], |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                })
                .map_err(|e| format!("读取重复示例项目失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析重复示例项目失败：{e}"))?
        };
        let mut proj_groups: HashMap<(String, String), Vec<(String, String, i32, String)>> =
            HashMap::new();
        for (id, code, name, res, ver, upd) in demo_projects {
            proj_groups
                .entry((code, name))
                .or_default()
                .push((id, res, ver, upd));
        }
        for (_, mut group) in proj_groups {
            if group.len() <= 1 {
                continue;
            }
            group.sort_by(|a, b| {
                let a_real_res = !a.1.is_empty() && !a.1.starts_with("DEMO-");
                let b_real_res = !b.1.is_empty() && !b.1.starts_with("DEMO-");
                b_real_res
                    .cmp(&a_real_res)
                    .then_with(|| b.2.cmp(&a.2))
                    .then_with(|| b.3.cmp(&a.3))
                    .then_with(|| b.0.starts_with("demo-").cmp(&a.0.starts_with("demo-")))
            });
            let winner_id = group[0].0.clone();
            for (dup_id, _, _, _) in group.into_iter().skip(1) {
                tx.execute(
                    "UPDATE issues SET project_id = ?1 WHERE project_id = ?2",
                    params![winner_id, dup_id],
                )
                .map_err(|e| format!("迁移重复项目任务失败：{e}"))?;
                tx.execute(
                    "UPDATE work_logs SET project_id = ?1 WHERE project_id = ?2",
                    params![winner_id, dup_id],
                )
                .map_err(|e| format!("迁移重复项目工时失败：{e}"))?;
                tx.execute(
                    "UPDATE projects SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1 WHERE id = ?2",
                    params![now, dup_id],
                )
                .map_err(|e| format!("清理重复示例项目失败：{e}"))?;
            }
        }

        // 2. Deduplicate demo-seeded cycles sharing `(number, name, start_date, end_date, created_at = DEMO_TS)`
        let demo_cycles: Vec<(String, i32, String, String, String, i32, String)> = {
            let mut stmt = tx
                .prepare(
                    "SELECT id, number, name, start_date, end_date, sync_version, updated_at
                     FROM cycles
                     WHERE deleted_at IS NULL AND created_at = ?1",
                )
                .map_err(|e| format!("检查重复示例迭代失败：{e}"))?;
            let rows = stmt
                .query_map(params![DEMO_TS], |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                    ))
                })
                .map_err(|e| format!("读取重复示例迭代失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析重复示例迭代失败：{e}"))?
        };
        let mut cycle_groups: HashMap<(i32, String, String, String), Vec<(String, i32, String)>> =
            HashMap::new();
        for (id, num, name, start, end, ver, upd) in demo_cycles {
            cycle_groups
                .entry((num, name, start, end))
                .or_default()
                .push((id, ver, upd));
        }
        for (_, mut group) in cycle_groups {
            if group.len() <= 1 {
                continue;
            }
            group.sort_by(|a, b| {
                b.1.cmp(&a.1)
                    .then_with(|| b.2.cmp(&a.2))
                    .then_with(|| b.0.starts_with("demo-").cmp(&a.0.starts_with("demo-")))
            });
            let winner_id = group[0].0.clone();
            for (dup_id, _, _) in group.into_iter().skip(1) {
                tx.execute(
                    "UPDATE issues SET cycle_id = ?1 WHERE cycle_id = ?2",
                    params![winner_id, dup_id],
                )
                .map_err(|e| format!("迁移重复迭代任务失败：{e}"))?;
                tx.execute(
                    "UPDATE cycles SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1 WHERE id = ?2",
                    params![now, dup_id],
                )
                .map_err(|e| format!("清理重复示例迭代失败：{e}"))?;
            }
        }

        // 3. Deduplicate demo-seeded labels sharing `(name, created_at = DEMO_TS)`
        let demo_labels: Vec<(String, String, i32, String)> = {
            let mut stmt = tx
                .prepare(
                    "SELECT id, name, sync_version, updated_at
                     FROM labels
                     WHERE deleted_at IS NULL AND created_at = ?1",
                )
                .map_err(|e| format!("检查重复示例标签失败：{e}"))?;
            let rows = stmt
                .query_map(params![DEMO_TS], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                })
                .map_err(|e| format!("读取重复示例标签失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析重复示例标签失败：{e}"))?
        };
        let mut label_groups: HashMap<String, Vec<(String, i32, String)>> = HashMap::new();
        for (id, name, ver, upd) in demo_labels {
            label_groups.entry(name).or_default().push((id, ver, upd));
        }
        for (_, mut group) in label_groups {
            if group.len() <= 1 {
                continue;
            }
            group.sort_by(|a, b| {
                b.1.cmp(&a.1)
                    .then_with(|| b.2.cmp(&a.2))
                    .then_with(|| b.0.starts_with("demo-").cmp(&a.0.starts_with("demo-")))
            });
            let winner_id = group[0].0.clone();
            for (dup_id, _, _) in group.into_iter().skip(1) {
                tx.execute(
                    "INSERT OR IGNORE INTO issue_labels (issue_id, label_id, created_at)
                     SELECT issue_id, ?1, created_at FROM issue_labels WHERE label_id = ?2",
                    params![winner_id, dup_id],
                )
                .map_err(|e| format!("迁移重复标签关联失败：{e}"))?;
                tx.execute(
                    "DELETE FROM issue_labels WHERE label_id = ?1",
                    params![dup_id],
                )
                .map_err(|e| format!("删除重复标签关联失败：{e}"))?;
                tx.execute(
                    "UPDATE labels SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1 WHERE id = ?2",
                    params![now, dup_id],
                )
                .map_err(|e| format!("清理重复示例标签失败：{e}"))?;
            }
        }

        // 4. Deduplicate demo-seeded issues sharing `(identifier, title, created_at)`
        let demo_issues: Vec<(String, String, String, String, i32, String)> = {
            let mut stmt = tx
                .prepare(
                    "SELECT id, identifier, title, created_at, sync_version, updated_at
                     FROM issues
                     WHERE deleted_at IS NULL AND created_at LIKE '2026-12-01T09:%:00+08:00'",
                )
                .map_err(|e| format!("检查重复示例任务失败：{e}"))?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                })
                .map_err(|e| format!("读取重复示例任务失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析重复示例任务失败：{e}"))?
        };
        let mut issue_groups: HashMap<(String, String, String), Vec<(String, i32, String)>> =
            HashMap::new();
        for (id, ident, title, created, ver, upd) in demo_issues {
            issue_groups
                .entry((ident, title, created))
                .or_default()
                .push((id, ver, upd));
        }
        for (_, mut group) in issue_groups {
            if group.len() <= 1 {
                continue;
            }
            group.sort_by(|a, b| {
                b.1.cmp(&a.1)
                    .then_with(|| b.2.cmp(&a.2))
                    .then_with(|| b.0.starts_with("demo-").cmp(&a.0.starts_with("demo-")))
            });
            let winner_id = group[0].0.clone();
            for (dup_id, _, _) in group.into_iter().skip(1) {
                tx.execute(
                    "UPDATE work_logs SET issue_id = ?1 WHERE issue_id = ?2",
                    params![winner_id, dup_id],
                )
                .map_err(|e| format!("迁移重复任务工时失败：{e}"))?;
                tx.execute(
                    "INSERT OR IGNORE INTO issue_labels (issue_id, label_id, created_at)
                     SELECT ?1, label_id, created_at FROM issue_labels WHERE issue_id = ?2",
                    params![winner_id, dup_id],
                )
                .map_err(|e| format!("迁移重复任务标签失败：{e}"))?;
                tx.execute(
                    "DELETE FROM issue_labels WHERE issue_id = ?1",
                    params![dup_id],
                )
                .map_err(|e| format!("删除重复任务标签失败：{e}"))?;
                tx.execute(
                    "UPDATE issues SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1 WHERE id = ?2",
                    params![now, dup_id],
                )
                .map_err(|e| format!("清理重复示例任务失败：{e}"))?;
            }
        }

        // 5. Deduplicate demo-seeded work logs sharing `(work_date, duration_minutes, activity, work_type, created_at)`
        let demo_logs: Vec<(String, String, i32, String, String, String, String, i32, String)> = {
            let mut stmt = tx
                .prepare(
                    "SELECT id, work_date, duration_minutes, activity, work_type, created_at,
                            resource_code, sync_version, updated_at
                     FROM work_logs
                     WHERE deleted_at IS NULL AND created_at LIKE '2026-12-%T%:%:00+08:00'",
                )
                .map_err(|e| format!("检查重复示例工时失败：{e}"))?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                        r.get(7)?,
                        r.get(8)?,
                    ))
                })
                .map_err(|e| format!("读取重复示例工时失败：{e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("解析重复示例工时失败：{e}"))?
        };
        let mut log_groups: HashMap<
            (String, i32, String, String, String),
            Vec<(String, String, i32, String)>,
        > = HashMap::new();
        for (id, date, mins, act, wtype, created, res, ver, upd) in demo_logs {
            log_groups
                .entry((date, mins, act, wtype, created))
                .or_default()
                .push((id, res, ver, upd));
        }
        for (_, mut group) in log_groups {
            if group.len() <= 1 {
                continue;
            }
            group.sort_by(|a, b| {
                let a_real_res = !a.1.is_empty() && !a.1.starts_with("DEMO-");
                let b_real_res = !b.1.is_empty() && !b.1.starts_with("DEMO-");
                b_real_res
                    .cmp(&a_real_res)
                    .then_with(|| b.2.cmp(&a.2))
                    .then_with(|| b.3.cmp(&a.3))
                    .then_with(|| b.0.starts_with("demo-").cmp(&a.0.starts_with("demo-")))
            });
            for (dup_id, _, _, _) in group.into_iter().skip(1) {
                tx.execute(
                    "UPDATE work_logs SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1 WHERE id = ?2",
                    params![now, dup_id],
                )
                .map_err(|e| format!("清理重复示例工时失败：{e}"))?;
            }
        }

        Ok(())
    }
}

fn is_incoming_newer(
    incoming_updated: &str,
    incoming_ver: i32,
    local_updated: &str,
    local_ver: i32,
) -> bool {
    match (
        chrono::DateTime::parse_from_rfc3339(incoming_updated),
        chrono::DateTime::parse_from_rfc3339(local_updated),
    ) {
        (Ok(inc), Ok(loc)) => {
            if inc != loc {
                inc > loc
            } else {
                incoming_ver > local_ver
            }
        }
        _ => {
            if incoming_updated != local_updated {
                incoming_updated > local_updated
            } else {
                incoming_ver > local_ver
            }
        }
    }
}

fn is_rfc3339_strictly_older(candidate: &str, reference: &str) -> bool {
    match (
        chrono::DateTime::parse_from_rfc3339(candidate),
        chrono::DateTime::parse_from_rfc3339(reference),
    ) {
        (Ok(c), Ok(r)) => c < r,
        _ => candidate < reference,
    }
}

fn bump_rfc3339_one_second(ts: &str) -> String {
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(ts) {
        (dt + chrono::Duration::seconds(1))
            .with_timezone(&chrono::Utc)
            .to_rfc3339()
    } else {
        now_iso()
    }
}

fn should_apply_gitlab_link(
    incoming: &SyncGitLabIssueLinkRow,
    local: &SyncGitLabIssueLinkRow,
) -> bool {
    match (&incoming.deleted_at, &local.deleted_at) {
        // Both active: prefer fresher `remote_updated_at` so stale refreshes never overwrite newer snapshots.
        (None, None) => {
            if !incoming.remote_updated_at.is_empty() && !local.remote_updated_at.is_empty() {
                if is_rfc3339_strictly_older(&local.remote_updated_at, &incoming.remote_updated_at) {
                    return true;
                }
                if is_rfc3339_strictly_older(&incoming.remote_updated_at, &local.remote_updated_at) {
                    return false;
                }
            }
            is_incoming_newer(
                &incoming.updated_at,
                incoming.sync_version,
                &local.updated_at,
                local.sync_version,
            )
        }
        // Any tombstone vs active or tombstone vs tombstone: strict LWW so deletions are never resurrected by stale responses.
        _ => is_incoming_newer(
            &incoming.updated_at,
            incoming.sync_version,
            &local.updated_at,
            local.sync_version,
        ),
    }
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncPayload {
    schema_version: u32,
    exported_at: String,
    #[serde(default)]
    projects: Vec<SyncProjectRow>,
    #[serde(default)]
    cycles: Vec<SyncCycleRow>,
    #[serde(default)]
    issues: Vec<SyncIssueRow>,
    #[serde(default)]
    labels: Vec<SyncLabelRow>,
    #[serde(default)]
    issue_labels: Vec<SyncIssueLabelRow>,
    #[serde(default)]
    ideas: Vec<SyncIdeaRow>,
    #[serde(default)]
    work_logs: Vec<SyncWorkLogRow>,
    #[serde(default)]
    gitlab_issue_links: Vec<SyncGitLabIssueLinkRow>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncGitLabIssueLinkRow {
    id: String,
    issue_id: String,
    instance_base_url: String,
    project_id: i64,
    iid: i64,
    project_path: String,
    web_url: String,
    remote_title: String,
    description_md: Option<String>,
    remote_state: String,
    remote_updated_at: String,
    #[serde(default = "default_json_array")]
    remote_labels_json: String,
    #[serde(default = "default_json_array")]
    remote_assignees_json: String,
    fetched_at: String,
    created_at: String,
    updated_at: String,
    sync_version: i32,
    deleted_at: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncProjectRow {
    id: String,
    code: String,
    name: String,
    icon: String,
    color_index: i32,
    #[serde(default)]
    color_hex: String,
    default_resource_code: String,
    default_system: String,
    budget_minutes: i32,
    #[serde(default)]
    sort_order: i32,
    #[serde(default)]
    is_pinned: bool,
    sync_version: i32,
    created_at: String,
    updated_at: String,
    deleted_at: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncCycleRow {
    id: String,
    number: i32,
    name: String,
    start_date: String,
    end_date: String,
    sync_version: i32,
    created_at: String,
    updated_at: String,
    deleted_at: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncIssueRow {
    id: String,
    identifier: String,
    seq_num: i32,
    title: String,
    description: String,
    project_id: String,
    cycle_id: Option<String>,
    status: String,
    priority: i32,
    #[serde(default)]
    sort_order: i32,
    sync_version: i32,
    created_at: String,
    updated_at: String,
    deleted_at: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncLabelRow {
    id: String,
    name: String,
    color_index: i32,
    sync_version: i32,
    created_at: String,
    updated_at: String,
    deleted_at: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncIssueLabelRow {
    issue_id: String,
    label_id: String,
    created_at: String,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncIdeaRow {
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    content: String,
    project_id: Option<String>,
    #[serde(default = "default_json_array")]
    label_ids_json: String,
    #[serde(default = "default_json_array")]
    checklist_json: String,
    #[serde(default = "default_json_array")]
    images_json: String,
    #[serde(default = "default_idea_status")]
    status: String,
    #[serde(default)]
    is_pinned: bool,
    linked_issue_id: Option<String>,
    sync_version: i32,
    created_at: String,
    updated_at: String,
    deleted_at: Option<String>,
}

fn default_json_array() -> String {
    "[]".to_string()
}

fn default_idea_status() -> String {
    "active".to_string()
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncWorkLogRow {
    id: String,
    issue_id: String,
    project_id: String,
    work_date: String,
    duration_minutes: i32,
    activity: String,
    deliverable: String,
    follow_activity: bool,
    work_type: String,
    system_name: String,
    resource_code: String,
    sync_version: i32,
    created_at: String,
    updated_at: String,
    deleted_at: Option<String>,
}
