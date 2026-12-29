//! Lossless company `.xlsm` Timesheet template parser, validator, and surgical XML writer.
//!
//! Reads the PM workbook strictly as data (never executing VBA or following external links).
//! On export, copies every unchanged ZIP entry raw byte-for-byte (`raw_copy_file`) and patches
//! only the self-closing unlocked blank input cells (`H, I, R, S, T, U, V`) in rows `21..=999`
//! of the target `YYYYMM` worksheet, then verifies readback integrity before returning.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Cursor, Read, Write};

use roxmltree::{Document, Node};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

use crate::models::{
    MonthSheetSummary, ResourceAllocation, TemplateCatalogProject, TemplateSummary,
};

const INPUT_COLS: [&str; 7] = ["H", "I", "R", "S", "T", "U", "V"];
const FORMULA_COLS: [&str; 7] = ["J", "K", "M", "N", "O", "P", "Q"];

/// Standard default work types matching the company `參數設置!Q` specification.
pub const DEFAULT_WORK_TYPES: &[&str] = &[
    "系統開發",
    "系統整合測試 (SIT)",
    "需求分析",
    "系統設計",
    "驗收測試 (UAT)",
    "投產準備",
    "壓力測試",
    "獨立評估",
    "滲透測試",
    "應用/代碼掃描",
    "項目管理",
    "採購工作",
    "生產故障",
    "IT部內例會",
    "與業務單位例會",
    "POC",
    "供應商管理",
    "QA問卷回覆",
    "P352-TRN (培訓)",
    "P351-休假",
    "其他",
];

/// Detailed parsed metadata for a single `YYYY-MM` monthly sheet, persisted inside SQLite JSON.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedMonthSheet {
    pub month: String,
    pub sheet_name: String,
    pub zip_path: String,
    pub staff_id: String,
    pub from_date: String,
    pub to_date: String,
    /// Existing rows (`[H, I, R, S, T, U, V]`) already filled at `21..21+len`.
    pub existing_rows: Vec<[String; 7]>,
    /// Existing minutes per `resource_code` in this sheet.
    pub existing_by_resource: BTreeMap<String, i32>,
    pub existing_total_minutes: i32,
}

/// Complete parsed workbook structure persisted alongside the stored template file.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedWorkbook {
    pub sha256: String,
    pub file_name: String,
    pub staff_id: String,
    pub staff_name: String,
    pub team_name: String,
    pub catalog_projects: Vec<TemplateCatalogProject>,
    pub allocations: Vec<ResourceAllocation>,
    pub systems: Vec<String>,
    pub work_types: Vec<String>,
    /// `個人Timesheet匯總` entries: `(resource_id, yyyymm, minutes)`.
    pub summary_entries: Vec<(String, String, i32)>,
    pub months: BTreeMap<String, ParsedMonthSheet>,
    pub advisories: Vec<String>,
}

/// One row to append during `.xlsm` export.
#[derive(Debug, Clone)]
pub struct XlsmRowToWrite {
    /// `YYYY-MM-DD`.
    pub work_date: String,
    /// Column `I`: `資源分配編號` (empty for leave).
    pub resource_code: String,
    /// Column `R`: `系統`.
    pub system_name: String,
    /// Column `S`: `工作類型`.
    pub work_type: String,
    /// Column `T`: `工作內容`.
    pub activity: String,
    /// Column `U`: `交付成果`.
    pub deliverable: String,
    /// Column `V`: integer minutes (`30..=240`).
    pub minutes: i32,
}

/// Splits an actual work-log duration (in integer minutes) into compliant `<= 4.0h` (`240 min`)
/// rows while ensuring no remainder row drops below `0.5h` (`30 min`).
pub fn split_minutes(minutes: i32, _is_leave: bool) -> Vec<i32> {
    if minutes <= 0 {
        return Vec::new();
    }
    let mut remaining = minutes;
    let mut parts = Vec::new();
    while remaining > 240 {
        let part = 240.min(remaining - 30);
        parts.push(part);
        remaining -= part;
    }
    parts.push(remaining);
    parts
}

/// Formats integer minutes as exact decimal hours without unit (`240` -> `"4"`, `90` -> `"1.5"`).
pub fn minutes_to_hours_text(minutes: i32) -> String {
    let sign = if minutes < 0 { "-" } else { "" };
    let abs = minutes.unsigned_abs();
    let hundredths = (abs * 100 + 30) / 60;
    let whole = hundredths / 100;
    let frac = hundredths % 100;
    if frac == 0 {
        format!("{sign}{whole}")
    } else if frac % 10 == 0 {
        format!("{sign}{whole}.{}", frac / 10)
    } else {
        format!("{sign}{whole}.{frac:02}")
    }
}

/// Formats integer minutes for UI display (`330` -> `"5.5 h"`).
pub fn format_hours_display(minutes: i32) -> String {
    format!("{} h", minutes_to_hours_text(minutes))
}

/// Computes SHA-256 hex digest of bytes.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

impl ParsedWorkbook {
    /// Converts into a JS-friendly [`TemplateSummary`].
    pub fn to_summary(
        &self,
        id: String,
        stored_path: String,
        is_active: bool,
        imported_at: String,
    ) -> TemplateSummary {
        let months: Vec<String> = self.months.keys().cloned().collect();
        let month_sheets = self
            .months
            .values()
            .map(|m| MonthSheetSummary {
                month: m.month.clone(),
                from_date: m.from_date.clone(),
                to_date: m.to_date.clone(),
                existing_row_count: m.existing_rows.len() as i32,
                existing_minutes: m.existing_total_minutes,
            })
            .collect();
        TemplateSummary {
            id,
            file_name: self.file_name.clone(),
            stored_path,
            sha256: self.sha256.clone(),
            is_active,
            staff_id: self.staff_id.clone(),
            staff_name: self.staff_name.clone(),
            team_name: self.team_name.clone(),
            months,
            month_sheets,
            catalog_projects: self.catalog_projects.clone(),
            allocations: self.allocations.clone(),
            systems: self.systems.clone(),
            work_types: self.work_types.clone(),
            advisories: self.advisories.clone(),
            imported_at,
        }
    }

    /// Computes initial `可填寫工時` (`Q` column) in integer minutes at the start of `month`
    /// for `resource_code`, matching Excel's `(O - P) * 8 - existing_in_month` formula.
    pub fn initial_quota_minutes(&self, month: &str, resource_code: &str) -> Option<i32> {
        let alloc = self.allocations.iter().find(|a| a.id == resource_code)?;
        let yyyymm = month.replace('-', "");
        let prior_summary_minutes: i32 = self
            .summary_entries
            .iter()
            .filter(|(res_id, m, _)| res_id == resource_code && m.as_str() < yyyymm.as_str())
            .map(|(_, _, mins)| *mins)
            .sum();
        let existing_month_minutes = self
            .months
            .get(month)
            .and_then(|m| m.existing_by_resource.get(resource_code))
            .copied()
            .unwrap_or(0);
        Some(alloc.capacity_minutes - prior_summary_minutes - existing_month_minutes)
    }
}

fn ensure(cond: bool, msg: impl Into<String>) -> Result<(), String> {
    if cond {
        Ok(())
    } else {
        Err(msg.into())
    }
}

fn parse_xml<'a>(raw: &'a str, expected_root: &str) -> Result<Document<'a>, String> {
    let upper = raw.to_ascii_uppercase();
    ensure(
        !upper.contains("<!DOCTYPE") && !upper.contains("<!ENTITY"),
        "请使用不含外部实体的标准 Excel 模板。",
    )?;
    let doc = Document::parse(raw)
        .map_err(|_| format!("无法识别模板中的 {expected_root} 结构。"))?;
    ensure(
        doc.root_element().tag_name().name() == expected_root,
        format!("无法识别模板中的 {expected_root} 结构。"),
    )?;
    Ok(doc)
}

fn read_zip_utf8(zip: &mut ZipArchive<Cursor<&[u8]>>, path: &str) -> Result<String, String> {
    let mut entry = zip
        .by_name(path)
        .map_err(|_| format!("模板缺少部件：{path}"))?;
    let mut bytes = Vec::with_capacity(entry.size() as usize);
    entry
        .read_to_end(&mut bytes)
        .map_err(|_| format!("无法读取模板部件：{path}"))?;
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        bytes.drain(..3);
    }
    String::from_utf8(bytes).map_err(|_| format!("模板部件编码不是有效 UTF-8：{path}"))
}

/// Decodes Excel's `_xHHHH_` hexadecimal escapes in shared/inline strings.
fn decode_excel_escapes(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut idx = 0;
    while idx < bytes.len() {
        if idx + 7 <= bytes.len()
            && bytes[idx] == b'_'
            && (bytes[idx + 1] == b'x' || bytes[idx + 1] == b'X')
            && bytes[idx + 6] == b'_'
        {
            let hex = &input[idx + 2..idx + 6];
            if hex.chars().all(|c| c.is_ascii_hexdigit())
                && let Ok(code) = u32::from_str_radix(hex, 16)
                && let Some(ch) = char::from_u32(code)
            {
                out.push(ch);
                idx += 7;
                continue;
            }
        }
        let ch = input[idx..].chars().next().unwrap();
        out.push(ch);
        idx += ch.len_utf8();
    }
    out
}

/// Encodes plain string content for Excel `<is><t xml:space="preserve">...</t></is>`.
fn encode_excel_inline_text(input: &str) -> String {
    // First escape literal `_xHHHH_` sequences so Excel does not decode user text.
    let bytes = input.as_bytes();
    let mut guarded = String::with_capacity(input.len() + 8);
    let mut idx = 0;
    while idx < bytes.len() {
        if idx + 7 <= bytes.len()
            && bytes[idx] == b'_'
            && (bytes[idx + 1] == b'x' || bytes[idx + 1] == b'X')
            && bytes[idx + 6] == b'_'
            && input[idx + 2..idx + 6]
                .chars()
                .all(|c| c.is_ascii_hexdigit())
        {
            guarded.push_str("_x005F_");
            guarded.push_str(&input[idx + 1..idx + 7]);
            idx += 7;
            continue;
        }
        let ch = input[idx..].chars().next().unwrap();
        guarded.push(ch);
        idx += ch.len_utf8();
    }

    let mut escaped = String::with_capacity(guarded.len() + 16);
    for ch in guarded.chars() {
        match ch {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&#39;"),
            '\r' => escaped.push_str("&#13;"),
            _ => escaped.push(ch),
        }
    }
    escaped
}

fn has_illegal_excel_chars(s: &str) -> bool {
    s.chars().count() > 32_767
        || s.chars().any(|c| {
            let u = c as u32;
            matches!(u, 0x00..=0x08 | 0x0B | 0x0C | 0x0E..=0x1F | 0xFFFE | 0xFFFF)
        })
}

fn extract_rich_text(node: Node<'_, '_>) -> String {
    let mut buf = String::new();
    for desc in node.descendants() {
        if desc.is_element() && desc.tag_name().name() == "t" {
            let in_phonetic = desc
                .ancestors()
                .any(|a| a.is_element() && a.tag_name().name() == "rPh");
            if !in_phonetic && let Some(txt) = desc.text() {
                buf.push_str(txt);
            }
        }
    }
    decode_excel_escapes(&buf)
}

fn excel_serial_to_iso_date(raw: &str, offset: i64) -> String {
    let Ok(num) = raw.trim().parse::<f64>() else {
        return String::new();
    };
    if !(num > 0.0 && num < 100_000.0) {
        return String::new();
    }
    let days = (num.floor() as i64) - offset;
    let secs = days.saturating_mul(86_400);
    chrono::DateTime::from_timestamp(secs, 0)
        .map(|dt| dt.format("%Y-%m-%d").to_string())
        .unwrap_or_default()
}

fn split_cell_ref(cell_ref: &str) -> Result<(&str, u32), String> {
    let split_at = cell_ref
        .find(|c: char| c.is_ascii_digit())
        .ok_or_else(|| format!("工作表的单元格引用无效：{cell_ref}"))?;
    let (col, row_str) = cell_ref.split_at(split_at);
    ensure(
        !col.is_empty()
            && col.chars().all(|c| c.is_ascii_uppercase())
            && !row_str.is_empty()
            && row_str.chars().all(|c| c.is_ascii_digit()),
        format!("工作表的行列引用发生变化：{cell_ref}"),
    )?;
    let row = row_str
        .parse::<u32>()
        .map_err(|_| format!("工作表的行号无效：{cell_ref}"))?;
    Ok((col, row))
}

fn col_to_index(col: &str) -> u32 {
    col.bytes()
        .fold(0_u32, |acc, b| acc * 26 + u32::from(b - b'A' + 1))
}

#[derive(Debug, Clone)]
struct CellInfo {
    value: String,
    style: String,
    has_formula: bool,
}

type SheetGrid = BTreeMap<u32, HashMap<String, CellInfo>>;

fn cell_value_from_node(cell: Node<'_, '_>, shared_strings: &[String]) -> Result<String, String> {
    let kind = cell.attribute("t").unwrap_or("");
    if kind == "inlineStr" {
        return Ok(extract_rich_text(cell));
    }
    let raw = cell
        .children()
        .find(|n| n.is_element() && n.tag_name().name() == "v")
        .and_then(|v| v.text())
        .unwrap_or("");
    if kind == "s" {
        let idx = raw
            .parse::<usize>()
            .map_err(|_| "模板有无法解析的文本索引。".to_string())?;
        let s = shared_strings
            .get(idx)
            .ok_or_else(|| "模板有越界的文本索引。".to_string())?;
        return Ok(s.clone());
    }
    Ok(raw.to_string())
}

fn parse_sheet_grid<F>(
    doc: &Document<'_>,
    shared_strings: &[String],
    mut keep: F,
) -> Result<SheetGrid, String>
where
    F: FnMut(&str, u32) -> bool,
{
    let sheet_data = doc
        .root_element()
        .children()
        .find(|n| n.is_element() && n.tag_name().name() == "sheetData")
        .ok_or_else(|| "工作表缺少 sheetData。".to_string())?;

    let mut rows: SheetGrid = BTreeMap::new();
    for row_node in sheet_data
        .children()
        .filter(|n| n.is_element() && n.tag_name().name() == "row")
    {
        let row_num = row_node
            .attribute("r")
            .and_then(|r| r.parse::<u32>().ok())
            .filter(|&n| n > 0)
            .ok_or_else(|| "工作表存在重复或无效行号。".to_string())?;
        ensure(!rows.contains_key(&row_num), "工作表存在重复或无效行号。")?;

        let mut row_map = HashMap::new();
        for cell in row_node
            .children()
            .filter(|n| n.is_element() && n.tag_name().name() == "c")
        {
            let r_attr = cell.attribute("r").unwrap_or("");
            let (col, r_parsed) = split_cell_ref(r_attr)?;
            ensure(r_parsed == row_num, "工作表的行列引用发生变化。")?;
            if keep(col, row_num) {
                ensure(
                    !row_map.contains_key(col),
                    "工作表存在重复的单元格引用。",
                )?;
                let has_formula = cell
                    .children()
                    .any(|c| c.is_element() && c.tag_name().name() == "f");
                let style = cell.attribute("s").unwrap_or("").to_string();
                let value = cell_value_from_node(cell, shared_strings)?;
                row_map.insert(
                    col.to_string(),
                    CellInfo {
                        value,
                        style,
                        has_formula,
                    },
                );
            }
        }
        rows.insert(row_num, row_map);
    }
    Ok(rows)
}

fn expect_headers(
    rows: &SheetGrid,
    row_num: u32,
    expected: &[(&str, &str)],
    label: &str,
) -> Result<(), String> {
    let row = rows.get(&row_num);
    for (col, prefix) in expected {
        let actual = row
            .and_then(|r| r.get(*col))
            .map(|c| c.value.trim())
            .unwrap_or("");
        ensure(
            actual.starts_with(prefix),
            format!("{label} 的 {col}{row_num} 应为「{prefix}」，已停止导入。"),
        )?;
    }
    Ok(())
}

fn distinct_column_strings(rows: &SheetGrid, col: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for (&row_num, row) in rows {
        if row_num <= 1 {
            continue;
        }
        if let Some(val) = row.get(col).map(|c| c.value.trim()).filter(|s| !s.is_empty())
            && seen.insert(val.to_string())
        {
            out.push(val.to_string());
        }
    }
    out
}

fn parse_monthly_sheet(
    raw: &str,
    month_key: &str,
    zip_path: &str,
    shared_strings: &[String],
    unlocked_styles: &HashSet<String>,
    period_from: &str,
    period_to: &str,
) -> Result<ParsedMonthSheet, String> {
    let tag = month_key.replace('-', "");
    ensure(
        !raw.contains("<![CDATA[") && !raw.contains("<!--"),
        format!("{tag} 月表含特殊标记，无法安全定位写入区。"),
    )?;
    let doc = parse_xml(raw, "worksheet")?;
    let rows = parse_sheet_grid(&doc, shared_strings, |col, r| {
        r <= 20
            || matches!(
                col,
                "H" | "I" | "J" | "K" | "M" | "N" | "O" | "P" | "Q" | "R" | "S" | "T" | "U" | "V"
            )
    })?;

    expect_headers(
        &rows,
        20,
        &[
            ("H", "日期"),
            ("I", "資源分配編號"),
            ("J", "項目編號"),
            ("K", "項目名稱"),
            ("Q", "可填寫工時"),
            ("R", "系統"),
            ("S", "工作類型"),
            ("T", "工作內容"),
            ("U", "交付成果"),
            ("V", "投入工作時數"),
        ],
        &tag,
    )?;

    let staff_id = rows
        .get(&2)
        .and_then(|r| r.get("J"))
        .map(|c| c.value.trim().to_string())
        .unwrap_or_default();
    let sheet_month = rows
        .get(&4)
        .and_then(|r| r.get("J"))
        .map(|c| c.value.trim().to_string())
        .unwrap_or_default();
    ensure(
        !staff_id.is_empty() && (sheet_month.is_empty() || sheet_month == tag),
        format!("{tag} 月表的员工或月份不匹配。"),
    )?;

    // Check Excel dataValidation rules on S, R, I, V.
    let validations: Vec<(String, String)> = doc
        .descendants()
        .filter(|n| n.is_element() && n.tag_name().name() == "dataValidation")
        .map(|dv| {
            let sqref = dv.attribute("sqref").unwrap_or("").to_string();
            let f1 = dv
                .children()
                .find(|c| c.is_element() && c.tag_name().name() == "formula1")
                .and_then(|c| c.text())
                .unwrap_or("")
                .trim_start_matches('=')
                .to_string();
            (sqref, f1)
        })
        .collect();

    for (col, expected_formula) in [
        ("S", "工作類型"),
        ("R", "系統"),
        ("I", "資源分配編號"),
        ("V", "V21<=Q21"),
    ] {
        let target_sqref = format!("{col}21:{col}999");
        let ok = validations
            .iter()
            .any(|(sqref, f1)| sqref == &target_sqref && f1 == expected_formula);
        ensure(ok, format!("{tag} 月表 {col} 列的校验规则已变更。"))?;
    }

    // Check merged cells do not touch input columns in rows 21..=999.
    let input_col_indices: Vec<u32> = INPUT_COLS.iter().map(|c| col_to_index(c)).collect();
    for merge in doc
        .descendants()
        .filter(|n| n.is_element() && n.tag_name().name() == "mergeCell")
    {
        let r = merge.attribute("ref").unwrap_or("");
        let parts: Vec<&str> = r.split(':').collect();
        ensure(parts.len() == 2, "存在无法识别的合并单元格。")?;
        let (c_start, r_start) = split_cell_ref(parts[0])?;
        let (c_end, r_end) = split_cell_ref(parts[1])?;
        if r_end >= 21 && r_start <= 999 {
            let cs = col_to_index(c_start);
            let ce = col_to_index(c_end);
            let overlaps = input_col_indices.iter().any(|&ic| ic >= cs && ic <= ce);
            ensure(!overlaps, format!("{tag} 月表的输入区存在合并单元格。"))?;
        }
    }

    let mut existing_rows: Vec<[String; 7]> = Vec::new();
    let mut existing_by_resource: BTreeMap<String, i32> = BTreeMap::new();
    let mut existing_total_minutes = 0_i32;

    for n in 21..=999_u32 {
        let row = rows
            .get(&n)
            .ok_or_else(|| format!("{tag} 第 {n} 行缺失，与模板不符。"))?;
        let mut vals: [String; 7] = Default::default();
        for (idx, icol) in INPUT_COLS.iter().enumerate() {
            let cell = row.get(*icol).ok_or_else(|| {
                format!("{tag} 的 {icol}{n} 缺失、受保护或有公式，无法安全写入。")
            })?;
            ensure(
                !cell.has_formula && unlocked_styles.contains(&cell.style),
                format!("{tag} 的 {icol}{n} 缺失、受保护或有公式，无法安全写入。"),
            )?;
            vals[idx] = cell.value.clone();
        }

        let is_filled = vals.iter().any(|v| !v.is_empty());
        if !is_filled {
            // Every blank candidate row where Dayfold may append must carry all 7 intact formulas.
            for fcol in FORMULA_COLS {
                let has_f = row.get(fcol).map(|c| c.has_formula).unwrap_or(false);
                ensure(
                    has_f,
                    format!("{tag} 第 {n} 行的公式区与模板不符。"),
                )?;
            }
        } else {
            // Already-filled historical rows are never modified, but Q (quota) formula must remain intact.
            let has_q = row.get("Q").map(|c| c.has_formula).unwrap_or(false);
            ensure(has_q, format!("{tag} 第 {n} 行的可填写工时公式缺失。"))?;
            let expected_row = (existing_rows.len() as u32) + 21;
            let date_present = !vals[0].trim().is_empty();
            let hours = vals[6].trim().parse::<f64>().unwrap_or(0.0);
            ensure(
                n == expected_row && date_present && hours > 0.0,
                format!("{tag} 第 {n} 行前有空行，或已有记录缺少日期/工时。请先在 Excel 核对。"),
            )?;
            let mins = (hours * 60.0).round() as i32;
            existing_total_minutes += mins;
            let res = vals[1].trim();
            if !res.is_empty() {
                *existing_by_resource.entry(res.to_string()).or_insert(0) += mins;
            }
            existing_rows.push(vals);
        }
    }

    Ok(ParsedMonthSheet {
        month: month_key.to_string(),
        sheet_name: tag,
        zip_path: zip_path.to_string(),
        staff_id,
        from_date: period_from.to_string(),
        to_date: period_to.to_string(),
        existing_rows,
        existing_by_resource,
        existing_total_minutes,
    })
}

/// Parses and validates a company `.xlsm` workbook from raw bytes.
pub fn load_workbook(bytes: &[u8], file_name: &str, reference_date: &str) -> Result<ParsedWorkbook, String> {
    ensure(
        file_name.to_ascii_lowercase().ends_with(".xlsm"),
        "请使用 PM 发来的 .xlsm 文件。",
    )?;

    let mut zip = ZipArchive::new(Cursor::new(bytes))
        .map_err(|_| "无法解压 .xlsm 文件，请检查文件是否损坏。".to_string())?;

    let mut zip_names = Vec::with_capacity(zip.len());
    let mut name_set = HashSet::with_capacity(zip.len());
    for i in 0..zip.len() {
        let entry = zip
            .by_index_raw(i)
            .map_err(|_| "无法读取 .xlsm 压缩条目。".to_string())?;
        let name = entry.name().to_string();
        ensure(name_set.insert(name.clone()), "压缩包内存在重复条目。")?;
        zip_names.push(name);
    }

    let content_types = read_zip_utf8(&mut zip, "[Content_Types].xml")?;
    ensure(
        name_set.contains("xl/vbaProject.bin")
            && content_types.contains("macroEnabled.main+xml"),
        "请选择含有 VBA 的原始 .xlsm 工时模板。",
    )?;

    let workbook_raw = read_zip_utf8(&mut zip, "xl/workbook.xml")?;
    let workbook_doc = parse_xml(&workbook_raw, "workbook")?;
    let rels_raw = read_zip_utf8(&mut zip, "xl/_rels/workbook.xml.rels")?;
    let rels_doc = parse_xml(&rels_raw, "Relationships")?;

    let mut rel_paths: HashMap<String, String> = HashMap::new();
    for rel in rels_doc
        .root_element()
        .children()
        .filter(|n| n.is_element() && n.tag_name().name() == "Relationship")
    {
        let rtype = rel.attribute("Type").unwrap_or("");
        let mode = rel.attribute("TargetMode").unwrap_or("");
        if !rtype.ends_with("/worksheet") || mode == "External" {
            continue;
        }
        let target = rel
            .attribute("Target")
            .unwrap_or("")
            .trim_start_matches("/xl/")
            .trim_start_matches("xl/");
        let valid_path = target.starts_with("worksheets/")
            && target.ends_with(".xml")
            && target["worksheets/".len()..target.len() - 4]
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'));
        ensure(valid_path, "工作表路径与标准 Excel 模板不一致。")?;
        let id = rel.attribute("Id").unwrap_or("").to_string();
        rel_paths.insert(id, format!("xl/{target}"));
    }

    let mut sheets: BTreeMap<String, String> = BTreeMap::new();
    let mut used_paths: HashSet<String> = HashSet::new();
    for sh in workbook_doc
        .descendants()
        .filter(|n| n.is_element() && n.tag_name().name() == "sheet")
    {
        let label = sh.attribute("name").unwrap_or("").to_string();
        let rid = sh
            .attributes()
            .find(|a| a.name() == "id")
            .map(|a| a.value())
            .unwrap_or("");
        let Some(path) = rel_paths.get(rid) else {
            continue;
        };
        ensure(
            !sheets.contains_key(&label) && used_paths.insert(path.clone()),
            "有重复的工作表名称或路径。",
        )?;
        sheets.insert(label, path.clone());
    }

    for required in ["參數設置", "資源分配", "個人Timesheet匯總"] {
        ensure(
            sheets.contains_key(required),
            format!("未找到「{required}」，请检查模板版本。"),
        )?;
    }

    let defined_names: Vec<(String, String)> = workbook_doc
        .descendants()
        .filter(|n| n.is_element() && n.tag_name().name() == "definedName")
        .map(|n| {
            (
                n.attribute("name").unwrap_or("").to_string(),
                n.text().unwrap_or("").replace('\'', ""),
            )
        })
        .collect();

    for (name, sheet_title, col) in [
        ("工作類型", "參數設置", "Q"),
        ("系統", "參數設置", "O"),
        ("資源分配編號", "資源分配", "F"),
    ] {
        let needle = format!("{sheet_title}!${col}$");
        let matched: Vec<_> = defined_names.iter().filter(|(n, _)| n == name).collect();
        ensure(
            matched.len() == 1 && matched[0].1.contains(&needle),
            format!("「{name}」下拉来源已变更，无法核实项目配置。"),
        )?;
    }

    let date_offset = workbook_doc
        .descendants()
        .find(|n| n.is_element() && n.tag_name().name() == "workbookPr")
        .and_then(|n| n.attribute("date1904"))
        .map(|v| if matches!(v, "1" | "true") { 24_107 } else { 25_569 })
        .unwrap_or(25_569);

    let shared_strings = if name_set.contains("xl/sharedStrings.xml") {
        let ss_raw = read_zip_utf8(&mut zip, "xl/sharedStrings.xml")?;
        let ss_doc = parse_xml(&ss_raw, "sst")?;
        ss_doc
            .root_element()
            .children()
            .filter(|n| n.is_element() && n.tag_name().name() == "si")
            .map(extract_rich_text)
            .collect()
    } else {
        Vec::new()
    };

    let styles_raw = read_zip_utf8(&mut zip, "xl/styles.xml")?;
    let styles_doc = parse_xml(&styles_raw, "styleSheet")?;
    let cell_xfs = styles_doc
        .root_element()
        .children()
        .find(|n| n.is_element() && n.tag_name().name() == "cellXfs")
        .ok_or_else(|| "模板样式表缺少 cellXfs。".to_string())?;
    let mut unlocked_styles = HashSet::new();
    for (idx, xf) in cell_xfs
        .children()
        .filter(|n| n.is_element() && n.tag_name().name() == "xf")
        .enumerate()
    {
        let apply_prot = xf.attribute("applyProtection").unwrap_or("1");
        let locked = xf
            .children()
            .find(|c| c.is_element() && c.tag_name().name() == "protection")
            .and_then(|p| p.attribute("locked"))
            .unwrap_or("1");
        if matches!(locked, "0" | "false") && !matches!(apply_prot, "0" | "false") {
            unlocked_styles.insert(idx.to_string());
        }
    }

    let params_raw = read_zip_utf8(&mut zip, &sheets["參數設置"])?;
    let params_doc = parse_xml(&params_raw, "worksheet")?;
    let params_grid = parse_sheet_grid(&params_doc, &shared_strings, |_, _| true)?;

    let resources_raw = read_zip_utf8(&mut zip, &sheets["資源分配"])?;
    let resources_doc = parse_xml(&resources_raw, "worksheet")?;
    let resources_grid = parse_sheet_grid(&resources_doc, &shared_strings, |_, _| true)?;

    let summary_raw = read_zip_utf8(&mut zip, &sheets["個人Timesheet匯總"])?;
    let summary_doc = parse_xml(&summary_raw, "worksheet")?;
    let summary_grid = parse_sheet_grid(&summary_doc, &shared_strings, |col, _| {
        matches!(col, "F" | "I" | "V")
    })?;

    expect_headers(
        &params_grid,
        1,
        &[
            ("J", "項目編號"),
            ("K", "項目名稱"),
            ("O", "系統"),
            ("Q", "工作類型"),
            ("S", "Timesheet月份"),
        ],
        "參數設置",
    )?;
    expect_headers(
        &resources_grid,
        1,
        &[
            ("A", "員工編號"),
            ("F", "資源分配編號"),
            ("G", "人力投放代碼"),
            ("H", "項目名稱"),
            ("J", "資源開始日期"),
            ("K", "資源結束日期"),
            ("O", "已分配人日"),
        ],
        "資源分配",
    )?;
    expect_headers(
        &summary_grid,
        1,
        &[
            ("F", "填報年月"),
            ("I", "資源分配編號"),
            ("V", "投入工作時數"),
        ],
        "個人Timesheet匯總",
    )?;

    let systems = distinct_column_strings(&params_grid, "O");
    let work_types = distinct_column_strings(&params_grid, "Q");
    ensure(!work_types.is_empty(), "模板的工作类型清单为空。")?;

    let mut staff_directory: HashMap<String, (String, String)> = HashMap::new();
    let mut raw_catalog: Vec<(String, String, String, String)> = Vec::new();
    let mut calendar: HashMap<String, (String, String)> = HashMap::new();

    for (&row_num, row) in &params_grid {
        if row_num < 2 {
            continue;
        }
        if let Some(emp_id) = row.get("A").map(|c| c.value.trim()).filter(|s| !s.is_empty()) {
            let emp_name = row
                .get("B")
                .map(|c| c.value.trim().to_string())
                .unwrap_or_default();
            let team = row
                .get("D")
                .map(|c| c.value.trim().to_string())
                .unwrap_or_default();
            staff_directory.insert(emp_id.to_string(), (emp_name, team));
        }
        if let Some(code) = row.get("J").map(|c| c.value.trim()).filter(|s| !s.is_empty()) {
            let name = row
                .get("K")
                .map(|c| c.value.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or(code)
                .to_string();
            let from_date = row
                .get("L")
                .map(|c| excel_serial_to_iso_date(&c.value, date_offset))
                .unwrap_or_default();
            let to_date = row
                .get("M")
                .map(|c| excel_serial_to_iso_date(&c.value, date_offset))
                .unwrap_or_default();
            raw_catalog.push((code.to_string(), name, from_date, to_date));
        }
        if let Some(m) = row.get("S").map(|c| c.value.trim()).filter(|s| !s.is_empty()) {
            let from_date = row
                .get("T")
                .map(|c| excel_serial_to_iso_date(&c.value, date_offset))
                .unwrap_or_default();
            let to_date = row
                .get("U")
                .map(|c| excel_serial_to_iso_date(&c.value, date_offset))
                .unwrap_or_default();
            calendar.insert(m.to_string(), (from_date, to_date));
        }
    }

    let mut summary_entries: Vec<(String, String, i32)> = Vec::new();
    for (&row_num, row) in &summary_grid {
        if row_num < 2 {
            continue;
        }
        let res_id = row.get("I").map(|c| c.value.trim()).unwrap_or("");
        let ym = row.get("F").map(|c| c.value.trim()).unwrap_or("");
        let hrs = row
            .get("V")
            .and_then(|c| c.value.trim().parse::<f64>().ok())
            .unwrap_or(0.0);
        if !res_id.is_empty() && !ym.is_empty() && hrs > 0.0 {
            summary_entries.push((res_id.to_string(), ym.to_string(), (hrs * 60.0).round() as i32));
        }
    }

    let mut months: BTreeMap<String, ParsedMonthSheet> = BTreeMap::new();
    for (title, path) in &sheets {
        let is_yyyymm = title.len() == 6
            && title.starts_with("20")
            && title.chars().all(|c| c.is_ascii_digit())
            && matches!(title[4..6].parse::<u32>(), Ok(1..=12));
        if !is_yyyymm {
            continue;
        }
        let month_key = format!("{}-{}", &title[0..4], &title[4..6]);
        let (p_from, p_to) = calendar
            .get(title)
            .cloned()
            .unwrap_or_default();
        ensure(
            p_from.starts_with(&month_key)
                && p_to.starts_with(&month_key)
                && p_from <= p_to,
            format!("「參數設置」中 {title} 的月度起止日期不匹配。"),
        )?;
        let raw_sheet = read_zip_utf8(&mut zip, path)?;
        let parsed = parse_monthly_sheet(
            &raw_sheet,
            &month_key,
            path,
            &shared_strings,
            &unlocked_styles,
            &p_from,
            &p_to,
        )?;
        months.insert(month_key, parsed);
    }

    let first_staff = months
        .values()
        .next()
        .map(|m| m.staff_id.clone())
        .unwrap_or_default();
    ensure(
        !first_staff.is_empty() && months.values().all(|m| m.staff_id == first_staff),
        "未找到一致的员工编号或有效的 YYYYMM 月表。",
    )?;

    let (staff_name, team_name) = staff_directory
        .get(&first_staff)
        .cloned()
        .unwrap_or_default();

    let mut all_allocations: Vec<ResourceAllocation> = Vec::new();
    for (&row_num, row) in &resources_grid {
        if row_num < 2 {
            continue;
        }
        let id = row
            .get("F")
            .map(|c| c.value.trim())
            .unwrap_or("")
            .to_string();
        if id.is_empty() {
            continue;
        }
        let staff = row
            .get("A")
            .map(|c| c.value.trim())
            .unwrap_or("")
            .to_string();
        let code = row
            .get("G")
            .map(|c| c.value.trim())
            .unwrap_or("")
            .to_string();
        let name = row
            .get("H")
            .map(|c| c.value.trim())
            .unwrap_or("")
            .to_string();
        let from_date = row
            .get("J")
            .map(|c| excel_serial_to_iso_date(&c.value, date_offset))
            .unwrap_or_default();
        let to_date = row
            .get("K")
            .map(|c| excel_serial_to_iso_date(&c.value, date_offset))
            .unwrap_or_default();
        let cap_days = row
            .get("O")
            .and_then(|c| c.value.trim().parse::<f64>().ok())
            .unwrap_or(f64::NAN);

        ensure(
            !staff.is_empty()
                && !code.is_empty()
                && !name.is_empty()
                && !from_date.is_empty()
                && !to_date.is_empty()
                && to_date >= from_date
                && cap_days.is_finite()
                && cap_days >= 0.0,
            format!("资源分配第 {row_num} 行缺少员工、项目、有效日期或人日。"),
        )?;

        let capacity_minutes = (cap_days * 480.0).round() as i32;
        let summary_used_minutes: i32 = summary_entries
            .iter()
            .filter(|(rid, _, _)| rid == &id)
            .map(|(_, _, mins)| *mins)
            .sum();
        let sheets_used_minutes: i32 = months
            .values()
            .filter_map(|m| m.existing_by_resource.get(&id).copied())
            .sum();

        all_allocations.push(ResourceAllocation {
            id,
            staff_id: staff,
            project_code: code,
            project_name: name,
            from_date,
            to_date,
            capacity_minutes,
            summary_used_minutes,
            sheets_used_minutes,
        });
    }

    let mine: Vec<ResourceAllocation> = all_allocations
        .into_iter()
        .filter(|a| a.staff_id == first_staff)
        .collect();
    let mut seen_alloc_ids = HashSet::new();
    for a in &mine {
        ensure(
            seen_alloc_ids.insert(a.id.clone()),
            "资源编号重复，无法确认公式对应的项目。",
        )?;
    }

    let assigned_codes: HashSet<&str> = mine
        .iter()
        .flat_map(|a| [a.id.as_str(), a.project_code.as_str()])
        .collect();
    let catalog_projects: Vec<TemplateCatalogProject> = raw_catalog
        .into_iter()
        .map(|(code, name, from_date, to_date)| {
            let assigned = assigned_codes.contains(code.as_str());
            TemplateCatalogProject {
                code,
                name,
                from_date,
                to_date,
                assigned_to_staff: assigned,
            }
        })
        .collect();

    let mut advisories = Vec::new();
    if mine.is_empty() {
        advisories.push(format!(
            "「資源分配」中暂无分配给员工 {first_staff} 的可用资源编号。"
        ));
    }
    for a in &mine {
        if !reference_date.is_empty() && a.to_date.as_str() < reference_date {
            advisories.push(format!(
                "可用资源 {}（{}）有效期截至 {}，如本月继续投入请确认组长是否已下发新版模板。",
                a.id, a.project_name, a.to_date
            ));
        }
    }

    Ok(ParsedWorkbook {
        sha256: sha256_hex(bytes),
        file_name: file_name.to_string(),
        staff_id: first_staff,
        staff_name,
        team_name,
        catalog_projects,
        allocations: mine,
        systems,
        work_types,
        summary_entries,
        months,
        advisories,
    })
}

/// Patches only the unlocked blank `<c r="COLROW" .../>` cells in `original_xml`.
fn patch_worksheet_xml(
    original_xml: &str,
    changes: &HashMap<String, (String, bool)>,
) -> Result<String, String> {
    let mut remaining: HashSet<String> = changes.keys().cloned().collect();
    let bytes = original_xml.as_bytes();
    let mut out = String::with_capacity(original_xml.len() + changes.len() * 96);
    let mut cursor = 0_usize;

    while let Some(rel_start) = original_xml[cursor..].find("<c") {
        let tag_start = cursor + rel_start;
        let after_c = bytes.get(tag_start + 2).copied().unwrap_or(0);
        if !matches!(after_c, b' ' | b'\t' | b'\r' | b'\n') {
            out.push_str(&original_xml[cursor..tag_start + 2]);
            cursor = tag_start + 2;
            continue;
        }
        let Some(rel_end) = original_xml[tag_start..].find('>') else {
            break;
        };
        let tag_end = tag_start + rel_end;
        let tag_slice = &original_xml[tag_start..=tag_end];

        // Only inspect self-closing `<c .../>` elements with no nested `<` inside attrs.
        if tag_slice.ends_with("/>") && !tag_slice[2..tag_slice.len() - 2].contains('<') {
            let attrs = tag_slice[2..tag_slice.len() - 2].trim_end();
            if let Some(cell_ref) = extract_xml_attr(attrs, "r")
                && let Some((val, is_number)) = changes.get(cell_ref)
            {
                ensure(
                    remaining.remove(cell_ref),
                    format!("重复的目标单元格引用：{cell_ref}"),
                )?;
                ensure(
                    validate_blank_cell_attrs(attrs),
                    format!("无法安全识别 {cell_ref} 的格式。"),
                )?;
                let cleaned_attrs = strip_t_attr(attrs);
                out.push_str(&original_xml[cursor..tag_start]);
                if *is_number {
                    out.push_str("<c");
                    out.push_str(&cleaned_attrs);
                    out.push_str("><v>");
                    out.push_str(val);
                    out.push_str("</v></c>");
                } else {
                    out.push_str("<c");
                    out.push_str(&cleaned_attrs);
                    out.push_str(" t=\"inlineStr\"><is><t xml:space=\"preserve\">");
                    out.push_str(&encode_excel_inline_text(val));
                    out.push_str("</t></is></c>");
                }
                cursor = tag_end + 1;
                continue;
            }
        }

        out.push_str(&original_xml[cursor..=tag_end]);
        cursor = tag_end + 1;
    }

    out.push_str(&original_xml[cursor..]);
    ensure(
        remaining.is_empty(),
        "目标单元格不是空白输入格，已停止写入。",
    )?;
    Ok(out)
}

fn extract_xml_attr<'a>(attrs: &'a str, key: &str) -> Option<&'a str> {
    let pattern = format!("{key}=\"");
    for token in attrs.split_whitespace() {
        if let Some(rest) = token.strip_prefix(&pattern)
            && let Some(val) = rest.strip_suffix('"')
        {
            return Some(val);
        }
    }
    None
}

fn validate_blank_cell_attrs(attrs: &str) -> bool {
    let tokens: Vec<&str> = attrs.split_whitespace().collect();
    if tokens.len() < 2 || tokens.len() > 3 {
        return false;
    }
    let Some(r_val) = tokens[0].strip_prefix("r=\"").and_then(|s| s.strip_suffix('"')) else {
        return false;
    };
    if split_cell_ref(r_val).is_err() {
        return false;
    }
    let Some(s_val) = tokens[1].strip_prefix("s=\"").and_then(|s| s.strip_suffix('"')) else {
        return false;
    };
    if s_val.is_empty() || !s_val.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    if tokens.len() == 3 {
        let Some(t_val) = tokens[2].strip_prefix("t=\"").and_then(|s| s.strip_suffix('"')) else {
            return false;
        };
        if !matches!(t_val, "n" | "s" | "str" | "inlineStr") {
            return false;
        }
    }
    true
}

fn strip_t_attr(attrs: &str) -> String {
    let mut kept = Vec::new();
    for token in attrs.split_whitespace() {
        if !token.starts_with("t=\"") {
            kept.push(token);
        }
    }
    format!(" {}", kept.join(" "))
}

/// Appends validated `rows` into `month` (`YYYY-MM`) on a lossless copy of `template_bytes`.
pub fn write_month_rows(
    book: &ParsedWorkbook,
    template_bytes: &[u8],
    month: &str,
    rows: &[XlsmRowToWrite],
) -> Result<Vec<u8>, String> {
    let target = book
        .months
        .get(month)
        .ok_or_else(|| format!("当前模板不包含 {month} 月表。"))?;
    ensure(!rows.is_empty(), "本月没有可导出的工时记录。")?;
    ensure(
        target.existing_rows.len() + rows.len() <= 979,
        "月表没有足够的空行（最多 979 行），未写入。",
    )?;

    let mut running_quota: HashMap<String, i32> = HashMap::new();
    for alloc in &book.allocations {
        if let Some(q) = book.initial_quota_minutes(month, &alloc.id) {
            running_quota.insert(alloc.id.clone(), q);
        }
    }

    let mut changes: HashMap<String, (String, bool)> = HashMap::new();
    for (idx, item) in rows.iter().enumerate() {
        let excel_row = 21 + (target.existing_rows.len() as u32) + (idx as u32);
        ensure(
            item.work_date.as_str() >= target.from_date.as_str()
                && item.work_date.as_str() <= target.to_date.as_str(),
            format!("第 {} 条记录日期 {} 超出月表允许范围。", idx + 1, item.work_date),
        )?;
        ensure(
            (30..=240).contains(&item.minutes),
            "单行导出工时必须在 0.5 至 4 小时之间。",
        )?;
        ensure(
            book.work_types.iter().any(|t| t == &item.work_type),
            format!("工作类型「{}」不在当前模板清单内。", item.work_type),
        )?;

        let is_leave = item.work_type.contains("休假");
        if is_leave {
            ensure(
                item.resource_code.trim().is_empty(),
                "休假记录的「資源分配編號」必须留空。",
            )?;
        } else {
            ensure(
                book.allocations.iter().any(|a| a.id == item.resource_code),
                format!("资源分配编号「{}」未分配给当前模板员工 {}。", item.resource_code, book.staff_id),
            )?;
            ensure(
                item.system_name.trim().is_empty()
                    || book.systems.is_empty()
                    || book.systems.iter().any(|s| s == &item.system_name),
                format!("系统「{}」不在当前模板系统清单内。", item.system_name),
            )?;
            ensure(
                !item.activity.trim().is_empty() && !item.deliverable.trim().is_empty(),
                "非休假记录的工作内容与交付成果不能为空。",
            )?;

            if let Some(rem) = running_quota.get_mut(&item.resource_code) {
                *rem -= item.minutes;
                ensure(
                    *rem >= 0,
                    format!("资源「{}」累计工时超过模板可填写工时（Q 列上限）。", item.resource_code),
                )?;
            }
        }

        let date_digits = item.work_date.replace('-', "");
        let hours_str = minutes_to_hours_text(item.minutes);
        let row_values: [(&str, String, bool); 7] = [
            ("H", date_digits, true),
            ("I", item.resource_code.trim().to_string(), false),
            ("R", item.system_name.trim().to_string(), false),
            ("S", item.work_type.trim().to_string(), false),
            ("T", item.activity.trim().to_string(), false),
            ("U", item.deliverable.trim().to_string(), false),
            ("V", hours_str, true),
        ];

        for (col, val, is_num) in row_values {
            if val.is_empty() {
                continue;
            }
            ensure(
                !has_illegal_excel_chars(&val),
                "记录中含有 Excel 不支持的字符或超长文本。",
            )?;
            changes.insert(format!("{col}{excel_row}"), (val, is_num));
        }
    }

    // Read original target sheet XML and patch only the target self-closing cells.
    let mut source_zip = ZipArchive::new(Cursor::new(template_bytes))
        .map_err(|_| "无法读取原模板文件。".to_string())?;
    let original_sheet_xml = read_zip_utf8(&mut source_zip, &target.zip_path)?;
    let patched_sheet_xml = patch_worksheet_xml(&original_sheet_xml, &changes)?;
    let patched_bytes = patched_sheet_xml.as_bytes();

    // Build output ZIP preserving exact entry order and raw compressed streams of all unchanged parts.
    let mut out_cursor = Cursor::new(Vec::with_capacity(template_bytes.len() + 4096));
    {
        let mut writer = ZipWriter::new(&mut out_cursor);
        for i in 0..source_zip.len() {
            let entry = source_zip
                .by_index_raw(i)
                .map_err(|_| "无法复制原模板压缩条目。".to_string())?;
            let entry_name = entry.name().to_string();
            if entry_name == target.zip_path {
                let options = SimpleFileOptions::default()
                    .compression_method(entry.compression());
                drop(entry);
                writer
                    .start_file(&entry_name, options)
                    .map_err(|_| "无法写入月表条目。".to_string())?;
                writer
                    .write_all(patched_bytes)
                    .map_err(|_| "无法写入月表内容。".to_string())?;
            } else {
                writer
                    .raw_copy_file(entry)
                    .map_err(|_| format!("无法无损复制模板部件：{entry_name}"))?;
            }
        }
        writer
            .finish()
            .map_err(|_| "无法完成 .xlsm 文件封装。".to_string())?;
    }

    let output = out_cursor.into_inner();
    verify_written_workbook(template_bytes, &output, &target.zip_path, patched_bytes, &changes)?;
    Ok(output)
}

fn verify_written_workbook(
    original_bytes: &[u8],
    output_bytes: &[u8],
    target_path: &str,
    expected_sheet_bytes: &[u8],
    changes: &HashMap<String, (String, bool)>,
) -> Result<(), String> {
    let mut src = ZipArchive::new(Cursor::new(original_bytes))
        .map_err(|_| "校验失败：无法重读原模板。".to_string())?;
    let mut dst = ZipArchive::new(Cursor::new(output_bytes))
        .map_err(|_| "校验失败：无法重读导出文件。".to_string())?;

    ensure(src.len() == dst.len(), "导出部件清单发生变化。")?;
    for i in 0..src.len() {
        let mut s_file = src
            .by_index(i)
            .map_err(|_| "校验失败：原部件不可读。".to_string())?;
        let mut d_file = dst
            .by_index(i)
            .map_err(|_| "校验失败：导出部件不可读。".to_string())?;
        ensure(
            s_file.name() == d_file.name(),
            "导出部件顺序或名称发生变化。",
        )?;
        let name = s_file.name().to_string();
        let mut d_buf = Vec::with_capacity(d_file.size() as usize);
        d_file
            .read_to_end(&mut d_buf)
            .map_err(|_| "校验失败：无法读取导出字节。".to_string())?;
        if name == target_path {
            ensure(
                d_buf.as_slice() == expected_sheet_bytes,
                "未通过月表字节完整性校验，已停止导出。",
            )?;
        } else {
            let mut s_buf = Vec::with_capacity(s_file.size() as usize);
            s_file
                .read_to_end(&mut s_buf)
                .map_err(|_| "校验失败：无法读取原模板字节。".to_string())?;
            ensure(
                s_buf == d_buf,
                format!("未通过文件完整性校验（部件 {name} 发生变化），已停止导出。"),
            )?;
        }
    }

    let readback_str = std::str::from_utf8(expected_sheet_bytes)
        .map_err(|_| "校验失败：导出月表不是有效 UTF-8。".to_string())?;
    let doc = parse_xml(readback_str, "worksheet")?;
    let mut verified = HashSet::new();
    for cell in doc
        .descendants()
        .filter(|n| n.is_element() && n.tag_name().name() == "c")
    {
        let r = cell.attribute("r").unwrap_or("");
        let Some((expected_val, _)) = changes.get(r) else {
            continue;
        };
        let has_f = cell
            .children()
            .any(|c| c.is_element() && c.tag_name().name() == "f");
        let actual_val = cell_value_from_node(cell, &[])?;
        ensure(
            !has_f && &actual_val == expected_val,
            format!("回读 {r} 与预览不符，已停止导出。"),
        )?;
        verified.insert(r.to_string());
    }
    ensure(
        verified.len() == changes.len(),
        "导出单元格数量与预览不符。",
    )?;
    Ok(())
}
