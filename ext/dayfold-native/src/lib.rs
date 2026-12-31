//! Native Rust backend for Dayfold: SQLite persistence, daily backups, and lossless `.xlsm` Timesheet engine.

mod db;
mod gitlab;
mod models;
mod xlsm;

#[cfg(target_os = "macos")]
use std::process::Command;

use nsh_core::prelude::*;

use crate::db::Database;
pub use crate::gitlab::markdown::{
    GitLabMarkdownSegment, GitLabMediaAttachment, GitLabResolvedLink,
};
pub use crate::gitlab::{
    GitLabClient, GitLabConnectionResult, GitLabMediaDownloadResult, GitLabParsedUrlInfo,
    GitLabRemoteIssueSnapshot,
};
pub use crate::models::{
    CycleInput, CycleRecord, ExportHistoryRecord, ExportRowPreview, GitLabConfigState,
    GitLabDuplicateMatch, GitLabIssueLinkInput, GitLabIssueLinkRecord, GitLabIssueLinkSummary,
    GitLabMediaCacheRecord, GitLabMediaCacheStats, IdeaChecklistItem, IdeaImageAttachment,
    IdeaInput, IdeaRecord, IssueInput, IssueRecord, LabelRecord, LogValidation, MonthPreview,
    MonthSheetSummary, ProjectInput, ProjectRecord, ResourceAllocation, SyncMergeReport,
    TemplateCatalogProject, TemplateSummary, WorkLogInput, WorkLogRecord, WorkspaceSnapshot,
};

/// Registers Dayfold's native Rust exports under `dayfold-native`.
#[native_module("dayfold-native")]
fn native(registry: &mut Registry) {
    registry
        .module::<DayfoldFormat>()
        .module::<GitLabClient>()
        .class::<DayfoldStore>();
}

/// Pure formatting and company timesheet row-splitting rules shared between Rust and TSX.
#[module]
pub struct DayfoldFormat;

#[module]
impl DayfoldFormat {
    /// Splits `minutes` into compliant `0.5h..=4.0h` (`30..=240` min) Excel rows.
    pub fn split_minutes(minutes: i32, is_leave: bool) -> Vec<i32> {
        xlsm::split_minutes(minutes, is_leave)
    }

    /// Formats integer minutes as compact decimal hours without unit (`330` -> `"5.5"`).
    pub fn hours_number(minutes: i32) -> String {
        xlsm::minutes_to_hours_text(minutes)
    }

    /// Formats integer minutes for UI labels (`330` -> `"5.5 h"`).
    pub fn format_hours(minutes: i32) -> String {
        xlsm::format_hours_display(minutes)
    }
}

/// Persistent SQLite workspace and `.xlsm` timesheet controller for Dayfold.
#[class]
pub struct DayfoldStore {
    db: Database,
}

#[class]
impl DayfoldStore {
    /// Opens (or initializes and migrates) the Dayfold SQLite database in `custom_dir`
    /// or `~/Library/Application Support/Dayfold`.
    pub fn new(custom_dir: Option<String>) -> Result<Self, String> {
        let db = Database::open(custom_dir)?;
        Ok(Self { db })
    }

    /// Returns a complete snapshot of projects, cycles, issues, work logs, templates, and export history.
    pub fn snapshot(&self) -> Result<WorkspaceSnapshot, String> {
        self.db.snapshot()
    }

    /// Creates or updates a project and returns the saved record.
    pub fn save_project(&mut self, input: ProjectInput) -> Result<ProjectRecord, String> {
        self.db.save_project(input)
    }

    /// Renames a project and returns the updated record.
    pub fn rename_project(&mut self, id: String, name: String) -> Result<ProjectRecord, String> {
        self.db.rename_project(&id, &name)
    }

    /// Pins or unpins a project at the top of the sidebar list.
    pub fn set_project_pinned(&mut self, id: String, pinned: bool) -> Result<ProjectRecord, String> {
        self.db.set_project_pinned(&id, pinned)
    }

    /// Reorders a project before or after `anchor_project_id` and returns the updated list.
    pub fn reorder_project(
        &mut self,
        id: String,
        anchor_project_id: Option<String>,
        place_before: Option<bool>,
    ) -> Result<Vec<ProjectRecord>, String> {
        self.db.reorder_project(
            &id,
            anchor_project_id.as_deref(),
            place_before.unwrap_or(false),
        )
    }

    /// Soft-deletes a project and its associated issues/logs (requires at least one remaining project).
    pub fn delete_project(&mut self, id: String) -> Result<bool, String> {
        self.db.delete_project(&id)
    }

    /// Creates or updates an iteration cycle, enforcing non-overlapping date ranges.
    pub fn save_cycle(&mut self, input: CycleInput) -> Result<CycleRecord, String> {
        self.db.save_cycle(input)
    }

    /// Soft-deletes an iteration cycle and moves its issues back to backlog.
    pub fn delete_cycle(&mut self, id: String) -> Result<bool, String> {
        self.db.delete_cycle(&id)
    }

    /// Creates or updates an issue (`PAY-42`) and returns the saved record.
    pub fn save_issue(&mut self, input: IssueInput) -> Result<IssueRecord, String> {
        self.db.save_issue(input)
    }

    /// Updates an issue's workflow status (`"in_progress"`, `"todo"`, `"done"`).
    pub fn set_issue_status(&mut self, id: String, status: String) -> Result<IssueRecord, String> {
        self.db.set_issue_status(&id, &status)
    }

    /// Moves an issue to `status` and optionally positions it before or after `anchor_issue_id`.
    pub fn move_issue(
        &mut self,
        id: String,
        status: String,
        anchor_issue_id: Option<String>,
        place_before: Option<bool>,
    ) -> Result<IssueRecord, String> {
        self.db.move_issue(
            &id,
            &status,
            anchor_issue_id.as_deref(),
            place_before.unwrap_or(false),
        )
    }

    /// Soft-deletes an issue and its associated work logs.
    pub fn delete_issue(&mut self, id: String) -> Result<bool, String> {
        self.db.delete_issue(&id)
    }

    /// Creates or updates a quick work idea / spark (with optional title, body, checklist, and images).
    pub fn save_idea(&mut self, input: IdeaInput) -> Result<IdeaRecord, String> {
        self.db.save_idea(input)
    }

    /// Toggles a single checklist item inside an idea and returns the updated record.
    pub fn toggle_idea_checklist_item(
        &mut self,
        idea_id: String,
        item_id: String,
    ) -> Result<IdeaRecord, String> {
        self.db.toggle_idea_checklist_item(&idea_id, &item_id)
    }

    /// Updates an idea's lifecycle status (`"active"`, `"converted"`, `"archived"`) and optional linked issue ID.
    pub fn set_idea_status(
        &mut self,
        id: String,
        status: String,
        linked_issue_id: Option<String>,
    ) -> Result<IdeaRecord, String> {
        self.db
            .set_idea_status(&id, &status, linked_issue_id.as_deref())
    }

    /// Pins or unpins an idea at the top of the ideas stream.
    pub fn set_idea_pinned(&mut self, id: String, pinned: bool) -> Result<IdeaRecord, String> {
        self.db.set_idea_pinned(&id, pinned)
    }

    /// Soft-deletes an idea with a sync tombstone.
    pub fn delete_idea(&mut self, id: String) -> Result<bool, String> {
        self.db.delete_idea(&id)
    }

    /// Creates or updates a reusable issue label (`Bug`, `Feature`, or custom).
    pub fn save_label(
        &mut self,
        id: Option<String>,
        name: String,
        color_index: i32,
    ) -> Result<LabelRecord, String> {
        self.db.save_label(id, name, color_index)
    }

    /// Soft-deletes a label and detaches it from issues.
    pub fn delete_label(&mut self, id: String) -> Result<bool, String> {
        self.db.delete_label(&id)
    }

    /// Creates or updates a work log entry (`duration_minutes` stored as integer minutes).
    pub fn save_work_log(&mut self, input: WorkLogInput) -> Result<WorkLogRecord, String> {
        self.db.save_work_log(input)
    }

    /// Soft-deletes a work log entry.
    pub fn delete_work_log(&mut self, id: String) -> Result<bool, String> {
        self.db.delete_work_log(&id)
    }

    /// Validates, stores, and activates an imported PM `.xlsm` template from raw bytes.
    pub fn import_template_bytes(
        &mut self,
        file_name: String,
        bytes: Vec<u8>,
    ) -> Result<TemplateSummary, String> {
        self.db.import_template_bytes(&file_name, &bytes)
    }

    /// Validates, stores, and activates an imported PM `.xlsm` template from a local filesystem path.
    pub fn import_template_path(&mut self, path: String) -> Result<TemplateSummary, String> {
        self.db.import_template_path(&path)
    }

    /// Switches the active `.xlsm` template by UUID.
    pub fn activate_template(&mut self, template_id: String) -> Result<TemplateSummary, String> {
        self.db.activate_template(&template_id)
    }

    /// Maps a Dayfold project to a company `資源分配編號` and `系統`, optionally updating non-leave logs in `month`.
    pub fn apply_project_mapping(
        &mut self,
        project_id: String,
        resource_code: String,
        system_name: String,
        update_month_logs: Option<String>,
    ) -> Result<WorkspaceSnapshot, String> {
        self.db.apply_project_mapping(
            &project_id,
            &resource_code,
            &system_name,
            update_month_logs.as_deref(),
        )
    }

    /// Maps all active projects (and optionally logs in `month`) to a single `資源分配編號`.
    pub fn apply_resource_to_all_projects(
        &mut self,
        resource_code: String,
        system_name: Option<String>,
        update_month_logs: Option<String>,
    ) -> Result<WorkspaceSnapshot, String> {
        self.db.apply_resource_to_all_projects(
            &resource_code,
            system_name.as_deref(),
            update_month_logs.as_deref(),
        )
    }

    /// Computes validation status and flattened `<= 4h` `.xlsm` row preview for `month` (`YYYY-MM`).
    pub fn preview_month(&self, month: String) -> Result<MonthPreview, String> {
        self.db.preview_month(&month)
    }

    /// Exports `month` (`YYYY-MM`) onto a lossless copy of the active `.xlsm` template and records history.
    pub fn export_month(
        &mut self,
        month: String,
        custom_output_path: Option<String>,
    ) -> Result<ExportHistoryRecord, String> {
        self.db.export_month(&month, custom_output_path.as_deref())
    }

    /// Persists the user's appearance preference (`"system"`, `"light"`, or `"dark"`).
    pub fn set_appearance(&mut self, mode: String) -> Result<String, String> {
        self.db.set_appearance(&mode)
    }

    /// Persists the user's interface language preference (`"system"`, `"zh-CN"`, `"zh-TW"`, or `"en"`).
    pub fn set_language(&mut self, language: String) -> Result<String, String> {
        self.db.set_language(&language)
    }

    /// Resets issues, projects, cycles, and work logs back to the built-in sample dataset.
    pub fn reset_demo_data(&mut self) -> Result<WorkspaceSnapshot, String> {
        self.db.reset_demo_data()
    }

    /// Clears all domain tables for starting a clean personal workspace.
    pub fn clear_workspace_data(&mut self) -> Result<WorkspaceSnapshot, String> {
        self.db.clear_workspace_data()
    }

    /// Exports all syncable workspace entities (including tombstones) as a JSON string for cloud sync.
    pub fn export_sync_payload_json(&self) -> Result<String, String> {
        self.db.export_sync_payload_json()
    }

    /// Merges a remote JSON sync payload into SQLite using per-record LWW (`updated_at`, `sync_version`).
    pub fn merge_sync_payload_json(&mut self, payload_json: String) -> Result<SyncMergeReport, String> {
        self.db.merge_sync_payload_json(&payload_json)
    }

    /// Reads local-only GitLab connection metadata (instance URL, username, Keychain status; never returns tokens).
    pub fn get_gitlab_config(&self) -> Result<GitLabConfigState, String> {
        self.db.get_gitlab_config()
    }

    /// Saves verified local-only GitLab instance and account metadata (token lives in Apple Keychain).
    pub fn save_gitlab_config(
        &mut self,
        instance_base_url: String,
        username: String,
        display_name: String,
    ) -> Result<GitLabConfigState, String> {
        self.db
            .save_gitlab_config(&instance_base_url, &username, &display_name)
    }

    /// Clears local GitLab instance/account metadata without deleting imported tasks or work logs.
    pub fn clear_gitlab_config(&mut self) -> Result<GitLabConfigState, String> {
        self.db.clear_gitlab_config()
    }

    /// Loads the full active GitLab Issue source snapshot (including raw Markdown) for `issue_id`.
    pub fn get_gitlab_issue_link(
        &self,
        issue_id: String,
    ) -> Result<Option<GitLabIssueLinkRecord>, String> {
        self.db.get_gitlab_issue_link(&issue_id)
    }

    /// Checks whether a canonical GitLab Issue web URL is already linked to an active Dayfold task.
    pub fn find_gitlab_duplicate_by_url(
        &self,
        canonical_web_url: String,
    ) -> Result<Option<GitLabDuplicateMatch>, String> {
        self.db.find_gitlab_duplicate_by_url(&canonical_web_url)
    }

    /// Checks whether `(instance_base_url, project_id, iid)` is already linked to an active Dayfold task.
    pub fn find_gitlab_duplicate_by_remote(
        &self,
        instance_base_url: String,
        project_id: i64,
        iid: i64,
    ) -> Result<Option<GitLabDuplicateMatch>, String> {
        self.db
            .find_gitlab_duplicate_by_remote(&instance_base_url, project_id, iid)
    }

    /// Atomically creates a new Dayfold task and writes its GitLab Issue link in one SQLite transaction.
    pub fn create_issue_with_gitlab_link(
        &mut self,
        issue_input: IssueInput,
        link_input: GitLabIssueLinkInput,
    ) -> Result<IssueRecord, String> {
        self.db
            .create_issue_with_gitlab_link(issue_input, link_input)
    }

    /// Links an existing Dayfold task to a GitLab Issue without overwriting local title, notes, or work logs.
    pub fn link_existing_issue_to_gitlab(
        &mut self,
        issue_id: String,
        link_input: GitLabIssueLinkInput,
        replace_existing: Option<bool>,
    ) -> Result<GitLabIssueLinkRecord, String> {
        self.db.link_existing_issue_to_gitlab(
            &issue_id,
            link_input,
            replace_existing.unwrap_or(false),
        )
    }

    /// Refreshes ONLY the remote GitLab Issue snapshot fields while preserving all local task fields and work logs.
    pub fn refresh_gitlab_issue_link(
        &mut self,
        issue_id: String,
        link_input: GitLabIssueLinkInput,
    ) -> Result<GitLabIssueLinkRecord, String> {
        self.db.refresh_gitlab_issue_link(&issue_id, link_input)
    }

    /// Soft-deletes the active GitLab Issue link for `issue_id` (preserving the task and work logs) and prunes cache.
    pub fn unlink_gitlab_issue(&mut self, issue_id: String) -> Result<bool, String> {
        self.db.unlink_gitlab_issue(&issue_id)
    }

    /// Looks up a locally cached or offline-saved GitLab media file by `cache_key`.
    pub fn get_gitlab_media_cache(
        &mut self,
        cache_key: String,
    ) -> Result<Option<GitLabMediaCacheRecord>, String> {
        self.db.get_gitlab_media_cache(&cache_key)
    }

    /// Records a downloaded or offline-promoted GitLab media file in the local-only cache index and enforces LRU budget.
    #[allow(clippy::too_many_arguments)]
    pub fn upsert_gitlab_media_cache(
        &mut self,
        cache_key: String,
        instance_base_url: String,
        project_id: i64,
        resource_path: String,
        filename: String,
        mime_type: String,
        size_bytes: i64,
        local_path: String,
        pinned_offline: bool,
    ) -> Result<GitLabMediaCacheRecord, String> {
        self.db.upsert_gitlab_media_cache(
            &cache_key,
            &instance_base_url,
            project_id,
            &resource_path,
            &filename,
            &mime_type,
            size_bytes,
            &local_path,
            pinned_offline,
        )
    }

    /// Returns local GitLab media cache and saved-offline storage statistics.
    pub fn gitlab_media_cache_stats(&self) -> Result<GitLabMediaCacheStats, String> {
        self.db.gitlab_media_cache_stats()
    }

    /// Clears local temporary GitLab media cache (and optionally offline-saved files) without affecting tasks or links.
    pub fn clear_gitlab_media_cache(
        &mut self,
        include_offline: Option<bool>,
    ) -> Result<GitLabMediaCacheStats, String> {
        self.db
            .clear_gitlab_media_cache(include_offline.unwrap_or(false))
    }

    /// Reveals a generated `.xlsm` file or storage folder in Finder on macOS.
    pub fn reveal_in_finder(&self, path: String) -> Result<bool, String> {
        let p = std::path::Path::new(path.trim());
        if !p.exists() {
            return Err("目标文件或目录不存在。".to_string());
        }
        #[cfg(target_os = "macos")]
        {
            let status = if p.is_dir() {
                Command::new("open").arg(p).status()
            } else {
                Command::new("open").arg("-R").arg(p).status()
            };
            return status
                .map(|s| s.success())
                .map_err(|e| format!("无法打开访达：{e}"));
        }
        #[cfg(not(target_os = "macos"))]
        {
            Ok(false)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_test_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "dayfold_test_{tag}_{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn splits_hours_within_half_to_four_hour_bounds() {
        assert_eq!(DayfoldFormat::split_minutes(330, false), vec![240, 90]);
        assert_eq!(DayfoldFormat::split_minutes(255, false), vec![225, 30]);
        assert_eq!(DayfoldFormat::split_minutes(480, false), vec![240, 240]);
        assert_eq!(DayfoldFormat::split_minutes(150, false), vec![150]);
        assert_eq!(DayfoldFormat::format_hours(330), "5.5 h");
        assert_eq!(DayfoldFormat::hours_number(240), "4");
    }

    #[test]
    fn sqlite_crud_backup_and_persistence_work() {
        let dir = temp_test_dir("crud");
        let dir_str = dir.to_string_lossy().to_string();

        {
            let mut store = DayfoldStore::new(Some(dir_str.clone())).unwrap();
            let snap = store.snapshot().unwrap();
            assert_eq!(snap.projects.len(), 3);
            assert_eq!(snap.issues.len(), 15);
            assert!(snap.last_backup_date.is_some());

            let created_project = store
                .save_project(ProjectInput {
                    id: None,
                    name: "Mobile Wallet".to_string(),
                    code: Some("WAL".to_string()),
                    icon: None,
                    color_index: None,
                    color_hex: Some("#3b82f6".to_string()),
                    default_resource_code: "DEMO-04".to_string(),
                    default_system: None,
                    budget_minutes: None,
                })
                .unwrap();
            assert_eq!(created_project.color_hex, "#3b82f6");
            assert_eq!(created_project.default_system, "");

            let pay_project = snap.projects[0].id.clone();
            let created_issue = store
                .save_issue(IssueInput {
                    id: None,
                    title: "新增支付状态轮询回退策略".to_string(),
                    description: "兼容银行通道延迟".to_string(),
                    project_id: pay_project,
                    cycle_id: Some(snap.cycles[0].id.clone()),
                    status: "todo".to_string(),
                    priority: 3,
                    label_ids: None,
                })
                .unwrap();
            assert_eq!(created_issue.identifier, "PAY-48");

            let log = store
                .save_work_log(WorkLogInput {
                    id: None,
                    issue_id: created_issue.id.clone(),
                    work_date: "2026-12-30".to_string(),
                    duration_minutes: 330,
                    activity: "实现支付轮询退避机制".to_string(),
                    deliverable: "完成轮询模块与单测".to_string(),
                    follow_activity: false,
                    work_type: "系統開發".to_string(),
                    system_name: "PayKit".to_string(),
                    resource_code: "DEMO-01".to_string(),
                    mark_done: Some(false),
                })
                .unwrap();
            assert_eq!(log.duration_minutes, 330);

            // Standalone leave work item (`__leave__`) stores cleanly without an issue row or resource code
            let leave_log = store
                .save_work_log(WorkLogInput {
                    id: None,
                    issue_id: "__leave__".to_string(),
                    work_date: "2026-12-31".to_string(),
                    duration_minutes: 480,
                    activity: "年假".to_string(),
                    deliverable: String::new(),
                    follow_activity: false,
                    work_type: "P351-休假".to_string(),
                    system_name: String::new(),
                    resource_code: "SHOULD-BE-CLEARED".to_string(),
                    mark_done: None,
                })
                .unwrap();
            assert_eq!(leave_log.issue_id, "__leave__");
            assert_eq!(leave_log.issue_identifier, "LEAVE");
            assert_eq!(leave_log.resource_code, "");
            assert_eq!(leave_log.work_type, "P351-休假");
            let dec_preview = store.preview_month("2026-12".to_string()).unwrap();
            let leave_val = dec_preview
                .validations
                .iter()
                .find(|v| v.log_id == leave_log.id)
                .unwrap();
            assert!(leave_val.blocking_errors.is_empty());
            let leave_rows: Vec<_> = dec_preview
                .rows
                .iter()
                .filter(|r| r.log_id == leave_log.id)
                .collect();
            assert_eq!(leave_rows.len(), 2);
            assert_eq!(leave_rows[0].col_v_minutes, 240);
            assert_eq!(leave_rows[1].col_v_minutes, 240);
        }

        // Re-open from disk to prove SQLite durability & auto-transition todo -> in_progress.
        let mut store2 = DayfoldStore::new(Some(dir_str.clone())).unwrap();
        assert_eq!(store2.snapshot().unwrap().language, "en");
        assert_eq!(store2.set_appearance("light".to_string()).unwrap(), "light");
        assert_eq!(store2.set_language("zh-CN".to_string()).unwrap(), "zh-CN");

        let store3 = DayfoldStore::new(Some(dir_str)).unwrap();
        let snap2 = store3.snapshot().unwrap();
        assert_eq!(snap2.appearance, "light");
        assert_eq!(snap2.language, "zh-CN");
        let pay48 = snap2
            .issues
            .iter()
            .find(|i| i.identifier == "PAY-48")
            .unwrap();
        assert_eq!(pay48.status, "in_progress");
        assert!(snap2.logs.iter().any(|l| l.issue_identifier == "PAY-48" && l.duration_minutes == 330));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn project_pin_rename_reorder_and_delete_work() {
        let dir = temp_test_dir("project_ops");
        let dir_str = dir.to_string_lossy().to_string();

        let mut store = DayfoldStore::new(Some(dir_str.clone())).unwrap();
        let initial = store.snapshot().unwrap().projects;
        assert_eq!(initial.len(), 3);
        let p0 = initial[0].id.clone();
        let p1 = initial[1].id.clone();
        let p2 = initial[2].id.clone();

        // Rename p1
        let renamed = store.rename_project(p1.clone(), "安全中心".to_string()).unwrap();
        assert_eq!(renamed.name, "安全中心");

        // Pin p2 -> moves to index 0
        let pinned = store.set_project_pinned(p2.clone(), true).unwrap();
        assert!(pinned.is_pinned);
        let after_pin = store.snapshot().unwrap().projects;
        assert_eq!(after_pin[0].id, p2);
        assert!(after_pin[0].is_pinned);

        // Reorder unpinned p1 before unpinned p0
        let reordered = store
            .reorder_project(p1.clone(), Some(p0.clone()), Some(true))
            .unwrap();
        assert_eq!(reordered[0].id, p2);
        assert_eq!(reordered[1].id, p1);
        assert_eq!(reordered[2].id, p0);

        // Unpin p2 and delete it (even though it has demo issues)
        let unpinned = store.set_project_pinned(p2.clone(), false).unwrap();
        assert!(!unpinned.is_pinned);
        assert!(store.delete_project(p2.clone()).unwrap());
        let after_del = store.snapshot().unwrap().projects;
        assert_eq!(after_del.len(), 2);
        assert!(after_del.iter().all(|p| p.id != p2));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn multi_device_sync_payload_export_and_lww_merge_work() {
        let dir_a = temp_test_dir("sync_dev_a");
        let dir_b = temp_test_dir("sync_dev_b");

        let mut dev_a = DayfoldStore::new(Some(dir_a.to_string_lossy().to_string())).unwrap();
        let mut dev_b = DayfoldStore::new(Some(dir_b.to_string_lossy().to_string())).unwrap();

        // Create a fresh project & issue on Device A, then sync A -> B
        let custom_proj = dev_a
            .save_project(ProjectInput {
                id: None,
                name: "Sync Alpha".to_string(),
                code: Some("ALP".to_string()),
                icon: None,
                color_index: Some(1),
                color_hex: None,
                default_resource_code: String::new(),
                default_system: None,
                budget_minutes: None,
            })
            .unwrap();
        let payload_a0 = dev_a.export_sync_payload_json().unwrap();
        let rep_b0 = dev_b.merge_sync_payload_json(payload_a0).unwrap();
        assert!(rep_b0.applied_projects >= 1);
        assert!(dev_b
            .snapshot()
            .unwrap()
            .projects
            .iter()
            .any(|p| p.id == custom_proj.id));

        // Concurrent edits on A and B
        let snap_a = dev_a.snapshot().unwrap();
        let proj0 = snap_a.projects[0].id.clone();
        let proj1 = snap_a.projects[1].id.clone();
        let issue_a = dev_a
            .save_issue(IssueInput {
                id: None,
                title: "Device A offline task".to_string(),
                description: String::new(),
                project_id: proj0.clone(),
                cycle_id: None,
                status: "in_progress".to_string(),
                priority: 3,
                label_ids: None,
            })
            .unwrap();
        let log_to_delete = snap_a.logs[0].id.clone();
        dev_a.delete_work_log(log_to_delete.clone()).unwrap();

        std::thread::sleep(std::time::Duration::from_millis(20));

        dev_b.set_project_pinned(proj1.clone(), true).unwrap();
        let issue_b = dev_b
            .save_issue(IssueInput {
                id: None,
                title: "Device B mobile task".to_string(),
                description: String::new(),
                project_id: proj1.clone(),
                cycle_id: None,
                status: "todo".to_string(),
                priority: 2,
                label_ids: None,
            })
            .unwrap();

        // Bi-directional sync: A -> B then B -> A
        let payload_a1 = dev_a.export_sync_payload_json().unwrap();
        let rep_b1 = dev_b.merge_sync_payload_json(payload_a1).unwrap();
        assert!(rep_b1.applied_issues >= 1);
        assert!(rep_b1.applied_logs >= 1);

        let payload_b1 = dev_b.export_sync_payload_json().unwrap();
        let rep_a1 = dev_a.merge_sync_payload_json(payload_b1).unwrap();
        assert!(rep_a1.applied_projects >= 1);
        assert!(rep_a1.applied_issues >= 1);

        // Both devices converge on projects, pin state, both issues, and tombstone deletion
        let final_a = dev_a.snapshot().unwrap();
        let final_b = dev_b.snapshot().unwrap();
        assert_eq!(final_a.projects[0].id, proj1);
        assert_eq!(final_b.projects[0].id, proj1);
        assert!(final_a.projects[0].is_pinned && final_b.projects[0].is_pinned);
        assert!(final_a.issues.iter().any(|i| i.id == issue_a.id));
        assert!(final_a.issues.iter().any(|i| i.id == issue_b.id));
        assert!(final_b.issues.iter().any(|i| i.id == issue_a.id));
        assert!(final_b.issues.iter().any(|i| i.id == issue_b.id));
        assert!(final_a.logs.iter().all(|l| l.id != log_to_delete));
        assert!(final_b.logs.iter().all(|l| l.id != log_to_delete));

        let _ = std::fs::remove_dir_all(&dir_a);
        let _ = std::fs::remove_dir_all(&dir_b);
    }

    #[test]
    fn sync_prevents_and_cleans_duplicate_demo_seeds() {
        let dir_a = temp_test_dir("dedup_a");
        let dir_b = temp_test_dir("dedup_b");

        // Two freshly initialized devices both seed deterministic demo IDs -> zero duplicates on merge
        let mut dev_a = DayfoldStore::new(Some(dir_a.to_string_lossy().to_string())).unwrap();
        let mut dev_b = DayfoldStore::new(Some(dir_b.to_string_lossy().to_string())).unwrap();

        let user_proj = dev_a
            .save_project(ProjectInput {
                id: None,
                name: "MBK问题修复".to_string(),
                code: Some("MBK".to_string()),
                icon: None,
                color_index: Some(3),
                color_hex: None,
                default_resource_code: "P443-H25AY".to_string(),
                default_system: None,
                budget_minutes: None,
            })
            .unwrap();

        let payload_a = dev_a.export_sync_payload_json().unwrap();
        dev_b.merge_sync_payload_json(payload_a).unwrap();
        let snap_b = dev_b.snapshot().unwrap();
        assert_eq!(snap_b.projects.len(), 4);
        assert_eq!(snap_b.cycles.len(), 4);
        assert_eq!(snap_b.issues.len(), 15);
        assert_eq!(snap_b.logs.len(), 43);
        assert!(snap_b.projects.iter().any(|p| p.id == user_proj.id));

        // Simulate a legacy remote payload whose demo records used random UUIDs (from before fix)
        let mut legacy_json: serde_json::Value =
            serde_json::from_str(&dev_a.export_sync_payload_json().unwrap()).unwrap();
        for key in ["projects", "cycles", "labels", "issues", "workLogs"] {
            if let Some(arr) = legacy_json.get_mut(key).and_then(|v| v.as_array_mut()) {
                for item in arr.iter_mut() {
                    if let Some(id) = item.get("id").and_then(|v| v.as_str())
                        && id.starts_with("demo-")
                    {
                        item["id"] = serde_json::Value::String(format!("legacy-rand-{id}"));
                    }
                }
            }
        }
        dev_b
            .merge_sync_payload_json(legacy_json.to_string())
            .unwrap();
        let cleaned = dev_b.snapshot().unwrap();
        assert_eq!(cleaned.projects.len(), 4);
        assert_eq!(cleaned.cycles.len(), 4);
        assert_eq!(cleaned.issues.len(), 15);
        assert_eq!(cleaned.logs.len(), 43);
        assert!(cleaned.projects.iter().any(|p| p.name == "MBK问题修复"));

        let _ = std::fs::remove_dir_all(&dir_a);
        let _ = std::fs::remove_dir_all(&dir_b);
    }

    #[test]
    fn clear_workspace_data_writes_tombstones_that_prevent_sync_resurrection() {
        let dir_a = temp_test_dir("clear_tombstone_a");
        let dir_b = temp_test_dir("clear_tombstone_b");

        let mut dev_a = DayfoldStore::new(Some(dir_a.to_string_lossy().to_string())).unwrap();
        let mut dev_b = DayfoldStore::new(Some(dir_b.to_string_lossy().to_string())).unwrap();

        // Stale remote snapshot captured before Device B cleared its workspace
        let stale_remote = dev_a.export_sync_payload_json().unwrap();

        std::thread::sleep(std::time::Duration::from_millis(20));

        // Clear workspace on Device B -> should keep Bug & Feature default labels, 0 projects/issues/logs
        let cleared = dev_b.clear_workspace_data().unwrap();
        assert!(cleared.projects.is_empty());
        assert!(cleared.cycles.is_empty());
        assert!(cleared.issues.is_empty());
        assert!(cleared.logs.is_empty());
        assert!(cleared.labels.iter().any(|l| l.name == "Bug"));
        assert!(cleared.labels.iter().any(|l| l.name == "Feature"));

        // Merging the stale remote snapshot MUST NOT resurrect any cleared test records!
        dev_b.merge_sync_payload_json(stale_remote).unwrap();
        let after_merge = dev_b.snapshot().unwrap();
        assert!(after_merge.projects.is_empty());
        assert!(after_merge.cycles.is_empty());
        assert!(after_merge.issues.is_empty());
        assert!(after_merge.logs.is_empty());

        // Pushing Device B's tombstones to Device A also clears Device A cleanly
        let tombstones = dev_b.export_sync_payload_json().unwrap();
        dev_a.merge_sync_payload_json(tombstones).unwrap();
        let snap_a = dev_a.snapshot().unwrap();
        assert!(snap_a.projects.is_empty());
        assert!(snap_a.issues.is_empty());
        assert!(snap_a.logs.is_empty());

        let _ = std::fs::remove_dir_all(&dir_a);
        let _ = std::fs::remove_dir_all(&dir_b);
    }

    #[test]
    fn real_pm_xlsm_import_validation_and_lossless_export_work() {
        let sample_xlsm = PathBuf::from("/Users/aa/i/sail-signature/Timesheet_V02766_Y2026_V3.0.xlsm");
        if !sample_xlsm.exists() {
            return;
        }
        let dir = temp_test_dir("xlsm");
        let mut store = DayfoldStore::new(Some(dir.to_string_lossy().to_string())).unwrap();

        let summary = store
            .import_template_path(sample_xlsm.to_string_lossy().to_string())
            .unwrap();
        assert_eq!(summary.staff_id, "V02766");
        assert_eq!(summary.staff_name, "劉粵");
        assert_eq!(summary.catalog_projects.len(), 6);
        assert_eq!(summary.allocations.len(), 1);
        assert_eq!(summary.allocations[0].id, "P443-H25AY");
        assert!(summary.systems.is_empty());
        assert!(!summary.advisories.is_empty());

        // Before mapping DEMO-01 -> P443-H25AY and fixing ACC-18's missing deliverable, export is blocked.
        let preview_before = store.preview_month("2026-12".to_string()).unwrap();
        assert!(!preview_before.can_export);
        assert!(preview_before.blocking_log_count > 0);

        // Map all demo projects + December logs to P443-H25AY, and fix the 1 intentional missing deliverable on ACC-18.
        let snap = store
            .apply_resource_to_all_projects(
                "P443-H25AY".to_string(),
                Some("Sail".to_string()),
                Some("2026-12".to_string()),
            )
            .unwrap();
        let missing = snap
            .logs
            .iter()
            .find(|l| l.work_date.starts_with("2026-12") && l.deliverable.is_empty())
            .unwrap();
        store
            .save_work_log(WorkLogInput {
                id: Some(missing.id.clone()),
                issue_id: missing.issue_id.clone(),
                work_date: missing.work_date.clone(),
                duration_minutes: missing.duration_minutes,
                activity: missing.activity.clone(),
                deliverable: "输出新设备登录验证流程图与接口清单".to_string(),
                follow_activity: false,
                work_type: missing.work_type.clone(),
                system_name: missing.system_name.clone(),
                resource_code: "P443-H25AY".to_string(),
                mark_done: None,
            })
            .unwrap();

        let preview_after = store.preview_month("2026-12".to_string()).unwrap();
        assert!(preview_after.can_export, "Blocker: {:?}", preview_after.export_blocker);
        assert_eq!(preview_after.blocking_log_count, 0);
        // 5.5h log on 12/28 splits into 2 rows, so export_row_count == log_count + 1!
        assert_eq!(preview_after.export_row_count, preview_after.log_count + 1);

        let exported = store.export_month("2026-12".to_string(), None).unwrap();
        assert!(std::path::Path::new(&exported.output_path).exists());
        assert_eq!(exported.row_count, preview_after.export_row_count);

        // Verify with independent Python XML/VBA roundtrip verifier if present.
        let verifier = PathBuf::from("/Users/aa/Documents/Codex/2026-12-29/li/work/check-roundtrip.py");
        if verifier.exists() {
            let output = std::process::Command::new("python3")
                .arg(&verifier)
                .arg(&sample_xlsm)
                .arg(&exported.output_path)
                .arg("2026-12")
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "check-roundtrip.py failed: {}",
                String::from_utf8_lossy(&output.stderr)
            );
        }

        // Also test appending onto 2026-11 (which already has 43 filled rows!) + special XML characters + leave row.
        let first_issue_id = snap.issues[0].id.clone();
        store
            .save_work_log(WorkLogInput {
                id: None,
                issue_id: first_issue_id.clone(),
                work_date: "2026-11-30".to_string(),
                duration_minutes: 330,
                activity: "特殊字符 &_x000A_ <> '测试'".to_string(),
                deliverable: "=1+1 交付报告".to_string(),
                follow_activity: false,
                work_type: "系統開發".to_string(),
                system_name: "Sail".to_string(),
                resource_code: "P443-H25AY".to_string(),
                mark_done: None,
            })
            .unwrap();
        store
            .save_work_log(WorkLogInput {
                id: None,
                issue_id: first_issue_id,
                work_date: "2026-11-27".to_string(),
                duration_minutes: 240,
                activity: "年假半天".to_string(),
                deliverable: "".to_string(),
                follow_activity: false,
                work_type: "P351-休假".to_string(),
                system_name: "".to_string(),
                resource_code: "".to_string(),
                mark_done: None,
            })
            .unwrap();
        let nov_preview = store.preview_month("2026-11".to_string()).unwrap();
        assert_eq!(nov_preview.existing_sheet_rows, 43);
        assert_eq!(nov_preview.start_excel_row, 64);
        assert!(nov_preview.can_export, "Nov blocker: {:?}", nov_preview.export_blocker);
        let nov_export = store.export_month("2026-11".to_string(), None).unwrap();
        assert_eq!(nov_export.row_count, 3);
        if verifier.exists() {
            let output = std::process::Command::new("python3")
                .arg(&verifier)
                .arg(&sample_xlsm)
                .arg(&nov_export.output_path)
                .arg("2026-11")
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "check-roundtrip.py 2026-11 failed: {}",
                String::from_utf8_lossy(&output.stderr)
            );
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_invalid_or_tampered_xlsm_files() {
        let dir = temp_test_dir("tamper");
        let mut store = DayfoldStore::new(Some(dir.to_string_lossy().to_string())).unwrap();

        let err_ext = store
            .import_template_bytes("bad.xlsx".to_string(), vec![1, 2, 3])
            .unwrap_err();
        assert!(err_ext.contains(".xlsm"));

        let err_corrupt = store
            .import_template_bytes("corrupt.xlsm".to_string(), b"not-a-zip".to_vec())
            .unwrap_err();
        assert!(err_corrupt.contains("无法解压"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn move_issue_updates_status_reorders_and_persists() {
        let dir = temp_test_dir("move_issue");
        let dir_str = dir.to_string_lossy().to_string();

        {
            let mut store = DayfoldStore::new(Some(dir_str.clone())).unwrap();
            let snap = store.snapshot().unwrap();
            let in_prog: Vec<IssueRecord> = snap
                .issues
                .iter()
                .filter(|i| i.status == "in_progress")
                .cloned()
                .collect();
            let todo: Vec<IssueRecord> = snap
                .issues
                .iter()
                .filter(|i| i.status == "todo")
                .cloned()
                .collect();
            assert!(in_prog.len() >= 3);
            assert!(!todo.is_empty());

            let first = in_prog[0].clone();
            let third = in_prog[2].clone();
            let moved_todo = todo[0].clone();

            // Intra-column reorder: move first item after third item.
            store
                .move_issue(
                    first.id.clone(),
                    "in_progress".to_string(),
                    Some(third.id.clone()),
                    Some(false),
                )
                .unwrap();

            let after_reorder: Vec<String> = store
                .snapshot()
                .unwrap()
                .issues
                .into_iter()
                .filter(|i| i.status == "in_progress")
                .map(|i| i.id)
                .collect();
            assert_eq!(after_reorder[2], first.id);

            // Cross-column drop: insert todo[0] before the new top item of in_progress.
            let new_top = after_reorder[0].clone();
            let moved = store
                .move_issue(
                    moved_todo.id.clone(),
                    "in_progress".to_string(),
                    Some(new_top),
                    Some(true),
                )
                .unwrap();
            assert_eq!(moved.status, "in_progress");
        }

        // Re-open from SQLite to verify sort_order & status persisted cleanly.
        let store2 = DayfoldStore::new(Some(dir_str)).unwrap();
        let persisted_in_prog: Vec<String> = store2
            .snapshot()
            .unwrap()
            .issues
            .into_iter()
            .filter(|i| i.status == "in_progress")
            .map(|i| i.identifier)
            .collect();
        assert_eq!(persisted_in_prog.len(), 4);
        assert_eq!(persisted_in_prog[0], "FIN-15");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn idea_crud_checklist_images_and_sync_work() {
        let dir_a = std::env::temp_dir().join(format!("dayfold_idea_a_{}", uuid::Uuid::new_v4()));
        let dir_b = std::env::temp_dir().join(format!("dayfold_idea_b_{}", uuid::Uuid::new_v4()));
        let mut store_a = DayfoldStore::new(Some(dir_a.to_string_lossy().to_string())).unwrap();
        let mut store_b = DayfoldStore::new(Some(dir_b.to_string_lossy().to_string())).unwrap();

        let snap = store_a.snapshot().unwrap();
        let proj_id = snap.projects[0].id.clone();

        let saved = store_a
            .save_idea(IdeaInput {
                id: None,
                title: "优化本地同步体积".to_string(),
                content: "图片压缩到 1280px 以内，避免大文件拖慢同步".to_string(),
                project_id: Some(proj_id.clone()),
                label_ids: Some(vec!["default-label-feature".to_string()]),
                checklist: Some(vec![
                    IdeaChecklistItem {
                        id: "chk-1".to_string(),
                        text: "验证 Picker 压缩参数".to_string(),
                        checked: false,
                    },
                    IdeaChecklistItem {
                        id: "chk-2".to_string(),
                        text: "补充多端合并测试".to_string(),
                        checked: true,
                    },
                ]),
                images: Some(vec![IdeaImageAttachment {
                    id: "img-1".to_string(),
                    name: "sketch.png".to_string(),
                    mime_type: "image/png".to_string(),
                    data_url: "data:image/png;base64,iVBORw0KGgo=".to_string(),
                }]),
                status: None,
                is_pinned: Some(true),
                linked_issue_id: None,
            })
            .unwrap();

        assert_eq!(saved.title, "优化本地同步体积");
        assert!(saved.is_pinned);
        assert_eq!(saved.checklist.len(), 2);
        assert_eq!(saved.images.len(), 1);

        let toggled = store_a
            .toggle_idea_checklist_item(saved.id.clone(), "chk-1".to_string())
            .unwrap();
        assert!(toggled.checklist[0].checked);

        let converted = store_a
            .set_idea_status(
                saved.id.clone(),
                "converted".to_string(),
                Some(snap.issues[0].id.clone()),
            )
            .unwrap();
        assert_eq!(converted.status, "converted");
        assert_eq!(
            converted.linked_issue_id.as_deref(),
            Some(snap.issues[0].id.as_str())
        );

        let payload = store_a.export_sync_payload_json().unwrap();
        let report = store_b.merge_sync_payload_json(payload).unwrap();
        assert_eq!(report.applied_ideas, 1);

        let snap_b = store_b.snapshot().unwrap();
        assert_eq!(snap_b.ideas.len(), 1);
        assert_eq!(snap_b.ideas[0].title, "优化本地同步体积");
        assert_eq!(snap_b.ideas[0].checklist[0].checked, true);
        assert_eq!(snap_b.ideas[0].images[0].name, "sketch.png");

        // Soft delete propagates tombstone across sync.
        assert!(store_a.delete_idea(saved.id.clone()).unwrap());
        let payload_del = store_a.export_sync_payload_json().unwrap();
        store_b.merge_sync_payload_json(payload_del).unwrap();
        assert!(store_b.snapshot().unwrap().ideas.is_empty());

        let _ = std::fs::remove_dir_all(&dir_a);
        let _ = std::fs::remove_dir_all(&dir_b);
    }
}
