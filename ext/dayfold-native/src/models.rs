//! Domain records and JavaScript-bridged payloads for Dayfold.

use nsh_core::prelude::*;
use serde::{Deserialize, Serialize};

/// A project in Dayfold, mapped to default company timesheet resource and system fields.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct ProjectRecord {
    /// Stable UUID primary key.
    pub id: String,
    /// Short issue identifier prefix (e.g. `"PAY"`).
    pub code: String,
    /// Display name of the project.
    pub name: String,
    /// Lucide icon identifier (retained for backward compatibility).
    pub icon: String,
    /// Project palette slot (`0..=3`) fallback when `color_hex` is empty.
    pub color_index: i32,
    /// User-selected hex color (e.g. `"#676fdd"`); empty falls back to `color_index`.
    pub color_hex: String,
    /// Default company `資源分配編號` applied to new work logs.
    pub default_resource_code: String,
    /// Legacy optional `系統` column value (empty by default).
    pub default_system: String,
    /// Legacy fallback budget in integer minutes.
    pub budget_minutes: i32,
    /// Display order in the sidebar (ascending within pinned/unpinned groups).
    pub sort_order: i32,
    /// Whether the project is pinned to the top of the sidebar project list.
    pub is_pinned: bool,
    /// Monotonic sync version for future multi-device synchronization.
    pub sync_version: i32,
    /// ISO-8601 creation timestamp.
    pub created_at: String,
    /// ISO-8601 last update timestamp.
    pub updated_at: String,
}

/// Input payload for creating or updating a project.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct ProjectInput {
    /// Existing project UUID when editing; omit when creating.
    pub id: Option<String>,
    /// Display name of the project.
    pub name: String,
    /// Optional short issue prefix (`"PAY"`); derived automatically when omitted.
    pub code: Option<String>,
    /// Optional legacy icon key.
    pub icon: Option<String>,
    /// Optional project palette slot (`0..=3`).
    pub color_index: Option<i32>,
    /// Optional custom hex color (e.g. `"#676fdd"`).
    pub color_hex: Option<String>,
    /// Default company `資源分配編號`.
    pub default_resource_code: String,
    /// Optional legacy `系統` value (defaults to empty string).
    pub default_system: Option<String>,
    /// Optional legacy budget in integer minutes (defaults to 4800).
    pub budget_minutes: Option<i32>,
}

/// A two-week (or custom) iteration cycle for scheduling issues.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct CycleRecord {
    /// Stable UUID primary key.
    pub id: String,
    /// Sequential cycle number (e.g. `26`).
    pub number: i32,
    /// Display title (e.g. `"Cycle 26"`).
    pub name: String,
    /// Inclusive start date (`YYYY-MM-DD`).
    pub start_date: String,
    /// Inclusive end date (`YYYY-MM-DD`).
    pub end_date: String,
    /// Monotonic sync version.
    pub sync_version: i32,
}

/// Input payload for creating or updating an iteration cycle.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct CycleInput {
    /// Existing cycle UUID when editing; omit when creating.
    pub id: Option<String>,
    /// Display title.
    pub name: String,
    /// Inclusive start date (`YYYY-MM-DD`).
    pub start_date: String,
    /// Inclusive end date (`YYYY-MM-DD`).
    pub end_date: String,
}

/// A reusable issue label.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct LabelRecord {
    /// Stable UUID primary key.
    pub id: String,
    /// Label display name.
    pub name: String,
    /// Palette color index (`0..=3`).
    pub color_index: i32,
}

/// An issue (task, bug, or deliverable) tracked in Linear style.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct IssueRecord {
    /// Stable UUID primary key.
    pub id: String,
    /// Human-readable key (`"PAY-42"`).
    pub identifier: String,
    /// Sequence number within the project prefix.
    pub seq_num: i32,
    /// Issue title.
    pub title: String,
    /// Markdown / plain text description.
    pub description: String,
    /// Owning project UUID.
    pub project_id: String,
    /// Optional scheduled cycle UUID (`None` = backlog / `待排期`).
    pub cycle_id: Option<String>,
    /// Workflow status: `"in_progress"`, `"todo"`, or `"done"`.
    pub status: String,
    /// Priority tier: `3` (high), `2` (medium), `1` (low).
    pub priority: i32,
    /// Position within its status column (ascending).
    pub sort_order: i32,
    /// Attached label UUIDs.
    pub label_ids: Vec<String>,
    /// Monotonic sync version.
    pub sync_version: i32,
    /// ISO-8601 creation timestamp.
    pub created_at: String,
    /// ISO-8601 last update timestamp.
    pub updated_at: String,
}

/// Input payload for creating or updating an issue.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct IssueInput {
    /// Existing issue UUID when editing; omit when creating.
    pub id: Option<String>,
    /// Issue title (required, non-empty).
    pub title: String,
    /// Optional description.
    pub description: String,
    /// Owning project UUID.
    pub project_id: String,
    /// Optional cycle UUID (`None` or empty string = backlog).
    pub cycle_id: Option<String>,
    /// Workflow status (`"in_progress"`, `"todo"`, `"done"`).
    pub status: String,
    /// Priority tier (`1..=3`).
    pub priority: i32,
    /// Optional attached label UUIDs.
    pub label_ids: Option<Vec<String>>,
}

/// A single checklist item inside an Idea (Spark).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct IdeaChecklistItem {
    /// Stable item UUID.
    pub id: String,
    /// Checklist item text.
    pub text: String,
    /// Completion state.
    pub checked: bool,
}

/// An inline image attachment stored with an Idea (Spark).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct IdeaImageAttachment {
    /// Stable attachment UUID.
    pub id: String,
    /// Original file name.
    pub name: String,
    /// MIME type (e.g. `"image/jpeg"`, `"image/png"`).
    pub mime_type: String,
    /// Compact `data:<mime>;base64,...` URI for immediate local rendering and cross-device sync.
    pub data_url: String,
}

/// A quick work idea / spark capturing fleeting thoughts with optional title, body, checklist, and images.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct IdeaRecord {
    /// Stable UUID primary key.
    pub id: String,
    /// Optional concise title (may be empty for quick single-note capture).
    pub title: String,
    /// Multi-line body content.
    pub content: String,
    /// Optional linked project UUID.
    pub project_id: Option<String>,
    /// Attached label UUIDs (reuses workspace `labels`).
    pub label_ids: Vec<String>,
    /// Embedded checklist items.
    pub checklist: Vec<IdeaChecklistItem>,
    /// Embedded image attachments.
    pub images: Vec<IdeaImageAttachment>,
    /// Lifecycle status: `"active"`, `"converted"`, or `"archived"`.
    pub status: String,
    /// Whether pinned to the top of the ideas stream.
    pub is_pinned: bool,
    /// Linked issue UUID when converted to a formal issue.
    pub linked_issue_id: Option<String>,
    /// Monotonic sync version.
    pub sync_version: i32,
    /// ISO-8601 creation timestamp.
    pub created_at: String,
    /// ISO-8601 last update timestamp.
    pub updated_at: String,
}

/// Input payload for creating or updating an Idea (Spark).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct IdeaInput {
    /// Existing idea UUID when editing; omit when creating.
    pub id: Option<String>,
    /// Optional concise title.
    pub title: String,
    /// Multi-line body content.
    pub content: String,
    /// Optional linked project UUID (`None` or empty string = none).
    pub project_id: Option<String>,
    /// Optional attached label UUIDs.
    pub label_ids: Option<Vec<String>>,
    /// Optional checklist items.
    pub checklist: Option<Vec<IdeaChecklistItem>>,
    /// Optional image attachments.
    pub images: Option<Vec<IdeaImageAttachment>>,
    /// Optional lifecycle status (`"active"`, `"converted"`, `"archived"`).
    pub status: Option<String>,
    /// Optional pin state.
    pub is_pinned: Option<bool>,
    /// Optional linked issue UUID.
    pub linked_issue_id: Option<String>,
}

/// A single work progress and time entry (the single source of truth for daily & monthly timesheets).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct WorkLogRecord {
    /// Stable UUID primary key.
    pub id: String,
    /// Linked issue UUID.
    pub issue_id: String,
    /// Snapshot issue identifier (`"PAY-42"`) for rapid display.
    pub issue_identifier: String,
    /// Owning project UUID captured at log time (preserved if the issue later moves).
    pub project_id: String,
    /// Work date (`YYYY-MM-DD`).
    pub work_date: String,
    /// Actual duration in integer minutes (e.g. `330` = `5.5h`).
    pub duration_minutes: i32,
    /// Work content (`工作內容`).
    pub activity: String,
    /// Deliverable (`交付成果`).
    pub deliverable: String,
    /// Whether deliverable tracks `activity` automatically during editing.
    pub follow_activity: bool,
    /// Company work type (`工作類型`).
    pub work_type: String,
    /// Company system name (`系統`).
    pub system_name: String,
    /// Company resource allocation code (`資源分配編號`).
    pub resource_code: String,
    /// Monotonic sync version.
    pub sync_version: i32,
    /// ISO-8601 creation timestamp.
    pub created_at: String,
    /// ISO-8601 last update timestamp.
    pub updated_at: String,
}

/// Input payload for logging progress and actual hours.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct WorkLogInput {
    /// Existing work log UUID when editing; omit when creating.
    pub id: Option<String>,
    /// Linked issue UUID.
    pub issue_id: String,
    /// Work date (`YYYY-MM-DD`).
    pub work_date: String,
    /// Actual duration in integer minutes (`30..=1440`).
    pub duration_minutes: i32,
    /// Work content (`工作內容`).
    pub activity: String,
    /// Deliverable (`交付成果`).
    pub deliverable: String,
    /// Whether deliverable mirrors `activity`.
    pub follow_activity: bool,
    /// Company work type (`工作類型`).
    pub work_type: String,
    /// Company system (`系統`).
    pub system_name: String,
    /// Company resource allocation code (`資源分配編號`).
    pub resource_code: String,
    /// When creating a log, optionally mark the linked issue `"done"`.
    pub mark_done: Option<bool>,
}

/// A project entry from the PM workbook's `參數設置` catalog (`J:M`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct TemplateCatalogProject {
    /// Project code (`項目編號`, e.g. `"P443-H25AY"`).
    pub code: String,
    /// Project name (`項目名稱`).
    pub name: String,
    /// Resource start date (`YYYY-MM-DD`).
    pub from_date: String,
    /// Resource end date (`YYYY-MM-DD`).
    pub to_date: String,
    /// Whether this catalog project is currently assigned to the workbook's employee in `資源分配`.
    pub assigned_to_staff: bool,
}

/// A resource allocation row assigned to the workbook's employee in `資源分配`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct ResourceAllocation {
    /// Resource allocation ID (`資源分配編號`, column `F`).
    pub id: String,
    /// Employee ID (`員工編號`, column `A`).
    pub staff_id: String,
    /// Effort code (`人力投放代碼`, column `G`).
    pub project_code: String,
    /// Project name (`項目名稱`, column `H`).
    pub project_name: String,
    /// Start date (`YYYY-MM-DD`, column `J`).
    pub from_date: String,
    /// End date (`YYYY-MM-DD`, column `K`).
    pub to_date: String,
    /// Total allocated capacity in integer minutes (`已分配人日 * 480`, column `O`).
    pub capacity_minutes: i32,
    /// Minutes already recorded in `個人Timesheet匯總` across all months.
    pub summary_used_minutes: i32,
    /// Minutes already filled directly across monthly worksheets (`202601..202612`) in the workbook.
    pub sheets_used_minutes: i32,
}

/// Summary of one `YYYY-MM` monthly worksheet inside an imported `.xlsm` template.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct MonthSheetSummary {
    /// Month key (`YYYY-MM`).
    pub month: String,
    /// Allowed period start (`YYYY-MM-DD`).
    pub from_date: String,
    /// Allowed period end (`YYYY-MM-DD`).
    pub to_date: String,
    /// Number of existing filled rows starting at row 21.
    pub existing_row_count: i32,
    /// Sum of existing filled hours in integer minutes.
    pub existing_minutes: i32,
}

/// Metadata of an imported PM `.xlsm` workbook template.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct TemplateSummary {
    /// Stable template UUID in Dayfold.
    pub id: String,
    /// Original file name (`"Timesheet_V02766_Y2026_V3.0.xlsm"`).
    pub file_name: String,
    /// Stored immutable copy path inside Dayfold's `templates/` folder.
    pub stored_path: String,
    /// SHA-256 hex digest of the original `.xlsm` bytes.
    pub sha256: String,
    /// Whether this template is currently active for validation and export.
    pub is_active: bool,
    /// Employee ID (`員工編號`, e.g. `"V02766"`).
    pub staff_id: String,
    /// Employee name (`中文姓名`, e.g. `"劉粵"`), if listed in `參數設置`.
    pub staff_name: String,
    /// Team/group name (`組別`, e.g. `"基礎架構組"`), if listed.
    pub team_name: String,
    /// Covered `YYYY-MM` month keys sorted ascending.
    pub months: Vec<String>,
    /// Detailed per-month worksheet info.
    pub month_sheets: Vec<MonthSheetSummary>,
    /// Full PM project catalog from `參數設置` (`J:M`).
    pub catalog_projects: Vec<TemplateCatalogProject>,
    /// Resource allocations assigned specifically to `staff_id` in `資源分配`.
    pub allocations: Vec<ResourceAllocation>,
    /// System dropdown options from `參數設置!O` (may be empty if PM left it blank).
    pub systems: Vec<String>,
    /// Work type dropdown options from `參數設置!Q`.
    pub work_types: Vec<String>,
    /// High-level template advisories (e.g. empty system list or expired allocations).
    pub advisories: Vec<String>,
    /// ISO-8601 import timestamp.
    pub imported_at: String,
}

/// Per-log validation status for a given month.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct LogValidation {
    /// Work log UUID.
    pub log_id: String,
    /// Split row durations in integer minutes (each `30..=240` for regular work).
    pub split_parts_minutes: Vec<i32>,
    /// Blocking errors that must be resolved before `.xlsm` export.
    pub blocking_errors: Vec<String>,
    /// Non-blocking warnings (such as expired allocation end date or empty template system list).
    pub advisory_warnings: Vec<String>,
}

/// One flattened `.xlsm` row ready to be written into row `21..=999` of a monthly worksheet.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct ExportRowPreview {
    /// Target Excel row number (`21..=999`).
    pub excel_row: i32,
    /// Originating work log UUID.
    pub log_id: String,
    /// Originating issue identifier (`"PAY-42"`).
    pub issue_identifier: String,
    /// 0-based part index when a >4h work log splits across multiple Excel rows.
    pub part_index: i32,
    /// Total parts this work log was split into.
    pub part_count: i32,
    /// Column `H`: `YYYYMMDD` date string.
    pub col_h_date: String,
    /// Column `I`: `資源分配編號` (empty for leave).
    pub col_i_resource: String,
    /// Column `R`: `系統`.
    pub col_r_system: String,
    /// Column `S`: `工作類型`.
    pub col_s_work_type: String,
    /// Column `T`: `工作內容`.
    pub col_t_activity: String,
    /// Column `U`: `交付成果`.
    pub col_u_deliverable: String,
    /// Column `V`: duration of this row in integer minutes (`30..=240`, or up to `480` for leave).
    pub col_v_minutes: i32,
    /// Formatted hours text written to column `V` (`"4"`, `"1.5"`, `"0.5"`).
    pub col_v_hours_text: String,
    /// Estimated remaining `可填寫工時` (`Q` column) in integer minutes after prior rows, when known.
    pub remaining_quota_minutes: Option<i32>,
    /// Blocking errors on this row's source log.
    pub blocking_errors: Vec<String>,
    /// Advisory warnings on this row's source log.
    pub advisory_warnings: Vec<String>,
}

/// Full monthly timesheet review and `.xlsm` export preview.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct MonthPreview {
    /// Target month (`YYYY-MM`).
    pub month: String,
    /// Total logged duration in integer minutes for this month.
    pub total_minutes: i32,
    /// Number of distinct dates with work logs.
    pub active_days: i32,
    /// Number of work log records in this month.
    pub log_count: i32,
    /// Number of flattened `.xlsm` export rows after 4-hour splitting.
    pub export_row_count: i32,
    /// Number of logs with blocking validation errors.
    pub blocking_log_count: i32,
    /// Number of logs with advisory warnings.
    pub warning_log_count: i32,
    /// Existing rows already present in the active template's monthly sheet.
    pub existing_sheet_rows: i32,
    /// Existing minutes already present in the active template's monthly sheet.
    pub existing_sheet_minutes: i32,
    /// First Excel row where new records will be appended (`21 + existing_sheet_rows`).
    pub start_excel_row: i32,
    /// Whether an `.xlsm` template covering `month` is active and zero blocking errors remain.
    pub can_export: bool,
    /// Human-readable reason when `can_export` is `false`.
    pub export_blocker: Option<String>,
    /// Per-log validation details.
    pub validations: Vec<LogValidation>,
    /// Flattened `.xlsm` row preview in export order.
    pub rows: Vec<ExportRowPreview>,
}

/// Record of a completed `.xlsm` monthly timesheet export.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct ExportHistoryRecord {
    /// Stable UUID primary key.
    pub id: String,
    /// Source template UUID.
    pub template_id: String,
    /// Source template filename.
    pub template_name: String,
    /// Exported month (`YYYY-MM`).
    pub month: String,
    /// Absolute path of the written `.xlsm` file.
    pub output_path: String,
    /// Number of rows appended to the monthly worksheet.
    pub row_count: i32,
    /// Total exported minutes across appended rows.
    pub total_minutes: i32,
    /// SHA-256 hex digest of the exported `.xlsm` file.
    pub sha256: String,
    /// ISO-8601 export timestamp.
    pub created_at: String,
}

/// Complete snapshot of the local Dayfold SQLite workspace.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct WorkspaceSnapshot {
    /// Root storage folder (`~/Library/Application Support/Dayfold`).
    pub storage_dir: String,
    /// Date (`YYYY-MM-DD`) of the latest automatic SQLite backup, if any.
    pub last_backup_date: Option<String>,
    /// Active projects ordered by sort order.
    pub projects: Vec<ProjectRecord>,
    /// Active iteration cycles ordered newest first.
    pub cycles: Vec<CycleRecord>,
    /// Active issues ordered by status/priority/recency.
    pub issues: Vec<IssueRecord>,
    /// Active issue labels.
    pub labels: Vec<LabelRecord>,
    /// Active work ideas / sparks ordered by pinned then recency.
    pub ideas: Vec<IdeaRecord>,
    /// Active work logs ordered by date descending, then recency.
    pub logs: Vec<WorkLogRecord>,
    /// Currently active PM `.xlsm` template, if imported.
    pub active_template: Option<TemplateSummary>,
    /// All imported PM `.xlsm` templates.
    pub templates: Vec<TemplateSummary>,
    /// Recent `.xlsm` export records.
    pub export_history: Vec<ExportHistoryRecord>,
    /// Available company work types (`工作類型`).
    pub work_types: Vec<String>,
    /// Available company systems (`系統`).
    pub systems: Vec<String>,
    /// Persisted UI appearance preference: `"system"`, `"light"`, or `"dark"`.
    pub appearance: String,
    /// Persisted UI language preference: `"system"`, `"zh-CN"`, `"zh-TW"`, or `"en"`.
    pub language: String,
    /// Lightweight active GitLab Issue link summaries (full `description_md` is loaded on demand).
    pub gitlab_links: Vec<GitLabIssueLinkSummary>,
}

/// Local-only GitLab connection metadata (token is stored exclusively in Apple Keychain).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct GitLabConfigState {
    /// Configured normalized HTTPS GitLab instance base URL (empty when disconnected).
    pub instance_base_url: String,
    /// Authenticated GitLab username (`username`).
    pub username: String,
    /// Authenticated GitLab display name (`name`).
    pub display_name: String,
    /// ISO-8601 timestamp when credentials were last saved.
    pub connected_at: String,
    /// Whether this device's Keychain currently holds a token for this instance and user.
    pub has_token: bool,
}

/// Lightweight GitLab link metadata exposed in `WorkspaceSnapshot` (excludes long Markdown body).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct GitLabIssueLinkSummary {
    /// Stable link UUID.
    pub id: String,
    /// Linked Dayfold issue UUID.
    pub issue_id: String,
    /// Normalized GitLab instance base URL.
    pub instance_base_url: String,
    /// Numeric GitLab project ID.
    pub project_id: i64,
    /// Project-scoped GitLab issue IID.
    pub iid: i64,
    /// Decoded GitLab project path (`"forms/buildpack/xbk_vue_romulus"`).
    pub project_path: String,
    /// Canonical GitLab issue web URL.
    pub web_url: String,
    /// Remote issue state (`"opened"` or `"closed"`).
    pub remote_state: String,
    /// Local ISO-8601 timestamp of the latest successful fetch from GitLab.
    pub fetched_at: String,
}

/// Full GitLab Issue source snapshot linked to a Dayfold task (loaded on demand for detail view).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct GitLabIssueLinkRecord {
    /// Stable link UUID.
    pub id: String,
    /// Linked Dayfold issue UUID.
    pub issue_id: String,
    /// Normalized GitLab instance base URL.
    pub instance_base_url: String,
    /// Numeric GitLab project ID.
    pub project_id: i64,
    /// Project-scoped GitLab issue IID.
    pub iid: i64,
    /// Decoded GitLab project path.
    pub project_path: String,
    /// Canonical GitLab issue web URL.
    pub web_url: String,
    /// Unmodified remote GitLab title.
    pub remote_title: String,
    /// Unmodified raw GitLab Markdown description (`None` when GitLab returned null).
    pub description_md: Option<String>,
    /// Remote issue state (`"opened"` or `"closed"`).
    pub remote_state: String,
    /// Remote `updated_at` ISO-8601 timestamp from GitLab.
    pub remote_updated_at: String,
    /// Remote GitLab labels.
    pub remote_labels: Vec<String>,
    /// Remote GitLab assignees.
    pub remote_assignees: Vec<String>,
    /// Local ISO-8601 timestamp of the latest successful fetch from GitLab.
    pub fetched_at: String,
    /// Local ISO-8601 creation timestamp.
    pub created_at: String,
    /// Local ISO-8601 update timestamp.
    pub updated_at: String,
    /// Monotonic sync version.
    pub sync_version: i32,
}

/// Input payload for creating, linking, or refreshing a GitLab Issue source snapshot.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct GitLabIssueLinkInput {
    /// Normalized GitLab instance base URL.
    pub instance_base_url: String,
    /// Numeric GitLab project ID.
    pub project_id: i64,
    /// Project-scoped GitLab issue IID.
    pub iid: i64,
    /// Decoded GitLab project path.
    pub project_path: String,
    /// Canonical GitLab issue web URL.
    pub web_url: String,
    /// Unmodified remote GitLab title.
    pub remote_title: String,
    /// Unmodified raw GitLab Markdown description (`None` when GitLab returned null).
    pub description_md: Option<String>,
    /// Remote issue state (`"opened"` or `"closed"`).
    pub remote_state: String,
    /// Remote `updated_at` ISO-8601 timestamp.
    pub remote_updated_at: String,
    /// Remote GitLab labels.
    pub remote_labels: Vec<String>,
    /// Remote GitLab assignees.
    pub remote_assignees: Vec<String>,
    /// Local ISO-8601 timestamp when fetched.
    pub fetched_at: String,
}

/// Existing Dayfold task that is already linked to a given GitLab Issue.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct GitLabDuplicateMatch {
    /// Existing Dayfold issue UUID.
    pub issue_id: String,
    /// Existing Dayfold issue identifier (`"PAY-42"`).
    pub issue_identifier: String,
    /// Existing Dayfold issue title.
    pub issue_title: String,
    /// Existing active link UUID.
    pub link_id: String,
}

/// Local-only cached or saved-offline GitLab media attachment index entry (never synced).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct GitLabMediaCacheRecord {
    /// Deterministic SHA-256 cache key.
    pub cache_key: String,
    /// Normalized GitLab instance base URL.
    pub instance_base_url: String,
    /// Numeric GitLab project ID.
    pub project_id: i64,
    /// Upload resource path (`<secret>/<filename>`).
    pub resource_path: String,
    /// Display filename.
    pub filename: String,
    /// Verified MIME type.
    pub mime_type: String,
    /// File size in bytes.
    pub size_bytes: i64,
    /// Local filesystem path on this device.
    pub local_path: String,
    /// `file://` URI ready for NSH `<Image>` / `<Video>`.
    pub file_url: String,
    /// Whether explicitly saved for persistent offline viewing.
    pub pinned_offline: bool,
    /// ISO-8601 last access timestamp for LRU eviction.
    pub last_accessed_at: String,
    /// Whether the underlying file currently exists on disk.
    pub exists_on_disk: bool,
}

/// Local media cache storage usage summary.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct GitLabMediaCacheStats {
    /// Number of temporary cached files.
    pub cache_count: i32,
    /// Total bytes of temporary cached files.
    pub cache_bytes: i64,
    /// Number of explicitly saved offline files.
    pub offline_count: i32,
    /// Total bytes of explicitly saved offline files.
    pub offline_bytes: i64,
}

/// Summary returned after merging a remote multi-device sync payload into local SQLite.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct SyncMergeReport {
    /// Number of remote project rows inserted or updated locally.
    pub applied_projects: i32,
    /// Number of remote cycle rows inserted or updated locally.
    pub applied_cycles: i32,
    /// Number of remote issue rows inserted or updated locally.
    pub applied_issues: i32,
    /// Number of remote label rows inserted or updated locally.
    pub applied_labels: i32,
    /// Number of remote idea rows inserted or updated locally.
    pub applied_ideas: i32,
    /// Number of remote work log rows inserted or updated locally.
    pub applied_logs: i32,
    /// Number of remote GitLab Issue link rows inserted or updated locally.
    pub applied_gitlab_links: i32,
    /// Number of duplicate GitLab Issue link conflicts resolved deterministically while preserving both local tasks.
    pub resolved_gitlab_conflicts: i32,
    /// Total rows applied across all synced entities.
    pub total_applied: i32,
}
