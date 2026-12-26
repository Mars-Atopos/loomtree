use crate::chat_bridge::{build_openai_completions_url, load_openai_api_key};
use crate::persona_store::{self, load_persona_profile, render_persona_prompt_block};
use crate::workspace_io::{
    atomic_write_string, list_saved_projects, load_workspace, record_workspace_change,
    WorkflowNodeMeta,
};
use base64::Engine;
use chrono::Utc;
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;
use zip::ZipArchive;

const MAX_EXTRACTED_CHARS: usize = 12_000;
const MAX_IMAGE_INLINE_BYTES: u64 = 6 * 1024 * 1024;
const MAX_CSV_SAMPLE_ROWS: usize = 25;
const MAX_XLSX_SAMPLE_ROWS: usize = 20;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxDraft {
    pub id: String,
    pub source_scope: String, // "project" | "global"
    pub source_file_name: String,
    pub processed_file_path: String,
    pub file_kind: String, // "markdown_text" | "docx" | "spreadsheet" | "pdf" | "image"
    pub file_sha256: String,
    #[serde(default)]
    pub needs_vision: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_workspace_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_workspace_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_node_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_node_title: Option<String>,
    #[serde(default = "default_confidence")]
    pub confidence: String, // "high" | "medium" | "low"
    #[serde(default = "default_synthesis_mode")]
    pub synthesis_mode: String, // "ai" | "local_extract"
    #[serde(default)]
    pub change_summary: String,
    #[serde(default)]
    pub proposed_summary: String,
    #[serde(default)]
    pub proposed_pinned_facts: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposed_status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposed_doc_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposed_doc_markdown: Option<String>,
    #[serde(default)]
    pub extracted_preview: String,
    #[serde(default = "default_pending")]
    pub status: String, // "pending" | "accepted" | "rejected"
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolved_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reject_reason: Option<String>,
}

fn default_confidence() -> String {
    "low".to_string()
}

fn default_synthesis_mode() -> String {
    "local_extract".to_string()
}

fn default_pending() -> String {
    "pending".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxScanOptions {
    #[serde(default)]
    pub current_workspace_path: Option<String>,
    #[serde(default)]
    pub global_inbox_dir: Option<String>,
    #[serde(default = "default_engine_mode")]
    pub engine_mode: String, // "auto" | "openai" | "local_only"
    #[serde(default)]
    pub openai_base_url: String,
    #[serde(default)]
    pub openai_model: String,
    #[serde(default)]
    pub reasoning_effort: Option<String>,
}

fn default_engine_mode() -> String {
    "auto".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxScanResult {
    pub scanned_files: usize,
    pub created_drafts: Vec<InboxDraft>,
    pub skipped_duplicates: usize,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptDraftInput {
    pub draft_id: String,
    #[serde(default)]
    pub storage_workspace_path: Option<String>,
    pub target_workspace_path: String,
    pub target_node_id: String,
    pub final_summary: String,
    #[serde(default)]
    pub final_pinned_facts: Vec<String>,
    #[serde(default)]
    pub final_status: Option<String>,
    #[serde(default)]
    pub write_doc: bool,
    #[serde(default)]
    pub doc_title: Option<String>,
    #[serde(default)]
    pub doc_markdown: Option<String>,
    #[serde(default)]
    pub edit_feedback_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptDraftResult {
    pub draft_id: String,
    pub target_workspace_path: String,
    pub target_node_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub written_doc_name: Option<String>,
    pub persona_updated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ProcessedIndexEntry {
    file_name: String,
    processed_file_name: String,
    processed_at: String,
}

#[derive(Debug, Clone)]
struct CandidateNodeRef {
    workspace_path: String,
    workspace_name: String,
    workspace_goal: String,
    node_id: String,
    node_title: String,
    node_status: String,
    distilled_summary: String,
    pinned_facts: Vec<String>,
}

#[derive(Debug, Clone)]
struct ExtractedPayload {
    file_kind: String,
    text: String,
    needs_vision: bool,
}

fn strip_bom(raw: &str) -> &str {
    raw.strip_prefix('\u{feff}').unwrap_or(raw)
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let prefix: String = text.chars().take(max_chars).collect();
    format!("{prefix}…")
}

fn sanitize_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').to_string();
    if trimmed.is_empty() {
        "inbox_item".to_string()
    } else {
        truncate_chars(&trimmed, 120)
    }
}

fn project_drafts_file(workspace_path: &Path) -> PathBuf {
    workspace_path.join(".loomtree").join("inbox_drafts.json")
}

fn load_drafts_file(path: &Path) -> Vec<InboxDraft> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<InboxDraft>>(strip_bom(&raw)).unwrap_or_default()
}

fn save_drafts_file(path: &Path, drafts: &[InboxDraft]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(drafts)
        .map_err(|e| format!("序列化收件箱草稿失败: {e}"))?;
    atomic_write_string(path, &json).map_err(|e| format!("保存收件箱草稿失败: {e}"))
}

fn load_processed_index(processed_dir: &Path) -> HashMap<String, ProcessedIndexEntry> {
    let index_file = processed_dir.join(".index.json");
    let Ok(raw) = fs::read_to_string(index_file) else {
        return HashMap::new();
    };
    serde_json::from_str::<HashMap<String, ProcessedIndexEntry>>(strip_bom(&raw))
        .unwrap_or_default()
}

fn save_processed_index(
    processed_dir: &Path,
    index: &HashMap<String, ProcessedIndexEntry>,
) -> Result<(), String> {
    let index_file = processed_dir.join(".index.json");
    let json = serde_json::to_string_pretty(index)
        .map_err(|e| format!("序列化去重索引失败: {e}"))?;
    atomic_write_string(&index_file, &json).map_err(|e| format!("保存去重索引失败: {e}"))
}

fn compute_file_sha256(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("打开文件失败: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 8192];
    loop {
        let n = file.read(&mut buf).map_err(|e| format!("读取文件失败: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

fn should_skip_inbox_entry(path: &Path) -> bool {
    if !path.is_file() {
        return true;
    }
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return true;
    };
    if name.starts_with('.') || name.starts_with("~$") {
        return true;
    }
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".tmp") || lower.ends_with(".part") || lower.ends_with(".crdownload")
}

fn move_file_safely(src: &Path, dst_dir: &Path, preferred_name: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(dst_dir).map_err(|e| format!("创建已处理目录失败: {e}"))?;
    let sanitized = sanitize_filename(preferred_name);
    let mut candidate = dst_dir.join(&sanitized);
    if candidate.exists() {
        let p = Path::new(&sanitized);
        let stem = p
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("file");
        let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
        for idx in 1..1000 {
            let next_name = if ext.is_empty() {
                format!("{stem}_{idx}")
            } else {
                format!("{stem}_{idx}.{ext}")
            };
            let try_path = dst_dir.join(next_name);
            if !try_path.exists() {
                candidate = try_path;
                break;
            }
        }
    }
    match fs::rename(src, &candidate) {
        Ok(()) => Ok(candidate),
        Err(_) => {
            fs::copy(src, &candidate).map_err(|e| format!("复制文件至已处理目录失败: {e}"))?;
            fs::remove_file(src).map_err(|e| format!("清理收件箱原文件失败: {e}"))?;
            Ok(candidate)
        }
    }
}

fn extract_markdown_text(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| format!("读取文本文件失败: {e}"))?;
    let text = String::from_utf8_lossy(&bytes);
    Ok(truncate_chars(strip_bom(&text).trim(), MAX_EXTRACTED_CHARS))
}

fn local_name_ends_with(raw_name: &str, suffix: &str) -> bool {
    raw_name == suffix
        || (raw_name.len() > suffix.len()
            && raw_name.ends_with(suffix)
            && raw_name.as_bytes()[raw_name.len() - suffix.len() - 1] == b':')
}

pub fn extract_docx_text(path: &Path) -> Result<String, String> {
    let file = File::open(path).map_err(|e| format!("打开 docx 失败: {e}"))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("解析 docx 压缩包失败: {e}"))?;
    let mut doc_xml = String::new();
    archive
        .by_name("word/document.xml")
        .map_err(|_| "docx 中未找到 word/document.xml".to_string())?
        .read_to_string(&mut doc_xml)
        .map_err(|e| format!("读取 docx 正文 XML 失败: {e}"))?;

    let mut reader = Reader::from_str(&doc_xml);
    reader.config_mut().trim_text(false);
    let mut out = String::new();
    let mut in_text = false;
    loop {
        match reader.read_event() {
            Ok(Event::Start(ref e)) => {
                if local_name_ends_with(e.name().as_ref(), "t") {
                    in_text = true;
                }
            }
            Ok(Event::Text(e)) if in_text => {
                out.push_str(&e.xml10_content());
            }
            Ok(Event::GeneralRef(e)) if in_text => {
                if let Ok(Some(ch)) = e.resolve_char_ref() {
                    out.push(ch);
                } else {
                    match e.as_ref() {
                        "lt" => out.push('<'),
                        "gt" => out.push('>'),
                        "amp" => out.push('&'),
                        "quot" => out.push('"'),
                        "apos" => out.push('\''),
                        _ => {}
                    }
                }
            }
            Ok(Event::End(ref e)) => {
                let name = e.name();
                if local_name_ends_with(name.as_ref(), "t") {
                    in_text = false;
                } else if local_name_ends_with(name.as_ref(), "tc") {
                    out.push_str(" | ");
                } else if local_name_ends_with(name.as_ref(), "p")
                    || local_name_ends_with(name.as_ref(), "tr")
                {
                    if !out.ends_with('\n') {
                        out.push('\n');
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("解析 docx XML 出错: {e}")),
            _ => {}
        }
        if out.chars().count() >= MAX_EXTRACTED_CHARS {
            break;
        }
    }

    let cleaned = out
        .lines()
        .map(|l| l.trim().trim_end_matches('|').trim())
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    Ok(truncate_chars(&cleaned, MAX_EXTRACTED_CHARS))
}

fn extract_csv_summary(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| format!("读取表格文件失败: {e}"))?;
    let raw = String::from_utf8_lossy(&bytes);
    let cleaned = strip_bom(&raw);
    let lines: Vec<&str> = cleaned
        .lines()
        .map(str::trim_end)
        .filter(|l| !l.trim().is_empty())
        .collect();
    if lines.is_empty() {
        return Ok("空表格文件".to_string());
    }
    let sep = if path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.eq_ignore_ascii_case("tsv"))
        .unwrap_or(false)
        || lines[0].matches('\t').count() > lines[0].matches(',').count()
    {
        "TSV"
    } else {
        "CSV"
    };
    let mut out = Vec::new();
    out.push(format!(
        "表格格式：{sep}，总行数：{}（含表头）",
        lines.len()
    ));
    out.push(format!("表头：{}", truncate_chars(lines[0], 300)));
    if lines.len() > 1 {
        out.push("前若干行样本：".to_string());
        for row in lines.iter().skip(1).take(MAX_CSV_SAMPLE_ROWS) {
            out.push(format!("- {}", truncate_chars(row, 260)));
        }
    }
    Ok(truncate_chars(&out.join("\n"), MAX_EXTRACTED_CHARS))
}

fn read_xlsx_shared_strings(archive: &mut ZipArchive<File>) -> Vec<String> {
    let mut xml = String::new();
    let Ok(mut entry) = archive.by_name("xl/sharedStrings.xml") else {
        return Vec::new();
    };
    if entry.read_to_string(&mut xml).is_err() {
        return Vec::new();
    }
    let mut reader = Reader::from_str(&xml);
    let mut items = Vec::new();
    let mut in_si = false;
    let mut in_t = false;
    let mut buf = String::new();
    loop {
        match reader.read_event() {
            Ok(Event::Start(ref e)) => {
                if local_name_ends_with(e.name().as_ref(), "si") {
                    in_si = true;
                    buf.clear();
                } else if in_si && local_name_ends_with(e.name().as_ref(), "t") {
                    in_t = true;
                }
            }
            Ok(Event::Text(e)) if in_si && in_t => {
                buf.push_str(&e.xml10_content());
            }
            Ok(Event::End(ref e)) => {
                if local_name_ends_with(e.name().as_ref(), "t") {
                    in_t = false;
                } else if local_name_ends_with(e.name().as_ref(), "si") {
                    items.push(buf.trim().to_string());
                    in_si = false;
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    items
}

pub fn extract_xlsx_summary(path: &Path) -> Result<String, String> {
    let file = File::open(path).map_err(|e| format!("打开 xlsx 失败: {e}"))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("解析 xlsx 压缩包失败: {e}"))?;
    let shared = read_xlsx_shared_strings(&mut archive);

    let mut sections = Vec::new();
    for sheet_idx in 1..=3 {
        let sheet_name = format!("xl/worksheets/sheet{sheet_idx}.xml");
        let mut xml = String::new();
        let Ok(mut sheet_entry) = archive.by_name(&sheet_name) else {
            continue;
        };
        if sheet_entry.read_to_string(&mut xml).is_err() {
            continue;
        }
        let mut reader = Reader::from_str(&xml);
        let mut rows: Vec<Vec<String>> = Vec::new();
        let mut current_row: Vec<String> = Vec::new();
        let mut current_cell_type = String::new();
        let mut current_val = String::new();
        let mut in_val = false;
        let mut in_inline_t = false;

        loop {
            match reader.read_event() {
                Ok(Event::Start(ref e)) => {
                    let n = e.name();
                    if local_name_ends_with(n.as_ref(), "row") {
                        current_row.clear();
                    } else if local_name_ends_with(n.as_ref(), "c") {
                        current_cell_type.clear();
                        current_val.clear();
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == "t" {
                                current_cell_type = attr.value.as_ref().to_string();
                            }
                        }
                    } else if local_name_ends_with(n.as_ref(), "v") {
                        in_val = true;
                    } else if local_name_ends_with(n.as_ref(), "t") {
                        in_inline_t = true;
                    }
                }
                Ok(Event::Text(e)) if in_val || in_inline_t => {
                    current_val.push_str(&e.xml10_content());
                }
                Ok(Event::End(ref e)) => {
                    let n = e.name();
                    if local_name_ends_with(n.as_ref(), "v") {
                        in_val = false;
                    } else if local_name_ends_with(n.as_ref(), "t") {
                        in_inline_t = false;
                    } else if local_name_ends_with(n.as_ref(), "c") {
                        let resolved = if current_cell_type == "s" {
                            current_val
                                .trim()
                                .parse::<usize>()
                                .ok()
                                .and_then(|idx| shared.get(idx).cloned())
                                .unwrap_or_else(|| current_val.trim().to_string())
                        } else {
                            current_val.trim().to_string()
                        };
                        if !resolved.is_empty() {
                            current_row.push(resolved);
                        }
                    } else if local_name_ends_with(n.as_ref(), "row") {
                        if !current_row.is_empty() {
                            rows.push(current_row.clone());
                        }
                    }
                }
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }

        if rows.is_empty() {
            continue;
        }
        let mut s = Vec::new();
        s.push(format!("工作表 sheet{sheet_idx}（非空行：{}）", rows.len()));
        s.push(format!("表头：{}", truncate_chars(&rows[0].join(" | "), 300)));
        for row in rows.iter().skip(1).take(MAX_XLSX_SAMPLE_ROWS) {
            s.push(format!("- {}", truncate_chars(&row.join(" | "), 260)));
        }
        sections.push(s.join("\n"));
    }

    if sections.is_empty() {
        return Ok("Excel 文件未提取到可读文本行".to_string());
    }
    Ok(truncate_chars(&sections.join("\n\n"), MAX_EXTRACTED_CHARS))
}

fn extract_pdf_best_effort(path: &Path) -> (String, bool) {
    let Ok(bytes) = fs::read(path) else {
        return ("无法读取 PDF 文件".to_string(), true);
    };
    let mut chunks = Vec::new();
    let mut cur = Vec::new();
    let mut in_paren = false;
    let mut escaped = false;
    for &b in bytes.iter().take(2 * 1024 * 1024) {
        if !in_paren {
            if b == b'(' {
                in_paren = true;
                cur.clear();
            }
            continue;
        }
        if escaped {
            cur.push(b);
            escaped = false;
            continue;
        }
        if b == b'\\' {
            escaped = true;
            continue;
        }
        if b == b')' {
            in_paren = false;
            if cur.len() >= 2 && cur.len() <= 400 {
                if let Ok(s) = std::str::from_utf8(&cur) {
                    let clean: String = s
                        .chars()
                        .filter(|c| !c.is_control() || *c == ' ')
                        .collect();
                    let trimmed = clean.trim();
                    if trimmed
                        .chars()
                        .filter(|c| c.is_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(c))
                        .count()
                        >= 2
                    {
                        chunks.push(trimmed.to_string());
                    }
                }
            }
            cur.clear();
        } else {
            cur.push(b);
        }
    }
    let joined = chunks.join(" ");
    let readable_count = joined
        .chars()
        .filter(|c| c.is_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(c))
        .count();
    if readable_count < 40 {
        (
            "该 PDF 为扫描件、压缩流或复杂排版，本地纯文本提取不足；可通过多模态模型或转交 Orca Gemini 提取要点。".to_string(),
            true,
        )
    } else {
        (truncate_chars(&joined, MAX_EXTRACTED_CHARS), false)
    }
}

fn preprocess_file(path: &Path) -> Result<ExtractedPayload, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "md" | "txt" | "json" | "yaml" | "yml" | "log" => Ok(ExtractedPayload {
            file_kind: "markdown_text".to_string(),
            text: extract_markdown_text(path)?,
            needs_vision: false,
        }),
        "docx" => Ok(ExtractedPayload {
            file_kind: "docx".to_string(),
            text: extract_docx_text(path)?,
            needs_vision: false,
        }),
        "csv" | "tsv" => Ok(ExtractedPayload {
            file_kind: "spreadsheet".to_string(),
            text: extract_csv_summary(path)?,
            needs_vision: false,
        }),
        "xlsx" => Ok(ExtractedPayload {
            file_kind: "spreadsheet".to_string(),
            text: extract_xlsx_summary(path)?,
            needs_vision: false,
        }),
        "pdf" => {
            let (text, needs_vision) = extract_pdf_best_effort(path);
            Ok(ExtractedPayload {
                file_kind: "pdf".to_string(),
                text,
                needs_vision,
            })
        }
        "png" | "jpg" | "jpeg" | "webp" => Ok(ExtractedPayload {
            file_kind: "image".to_string(),
            text: "图片素材已归档就绪，可通过多模态模型或转交 Orca Gemini 识图提取要点。"
                .to_string(),
            needs_vision: true,
        }),
        _ => Err(format!("暂不支持的文件类型: .{ext}")),
    }
}

fn extract_search_tokens(text: &str) -> HashSet<String> {
    let mut tokens = HashSet::new();
    let lower = text.to_lowercase();
    let mut ascii_word = String::new();
    let mut han_buf: Vec<char> = Vec::new();
    for ch in lower.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            ascii_word.push(ch);
            if han_buf.len() >= 2 {
                for w in han_buf.windows(2) {
                    tokens.insert(w.iter().collect());
                }
            }
            han_buf.clear();
        } else if ('\u{4e00}'..='\u{9fff}').contains(&ch) {
            if ascii_word.len() >= 2 {
                tokens.insert(ascii_word.clone());
            }
            ascii_word.clear();
            han_buf.push(ch);
        } else {
            if ascii_word.len() >= 2 {
                tokens.insert(ascii_word.clone());
            }
            ascii_word.clear();
            if han_buf.len() >= 2 {
                for w in han_buf.windows(2) {
                    tokens.insert(w.iter().collect());
                }
            }
            han_buf.clear();
        }
    }
    if ascii_word.len() >= 2 {
        tokens.insert(ascii_word);
    }
    if han_buf.len() >= 2 {
        for w in han_buf.windows(2) {
            tokens.insert(w.iter().collect());
        }
    }
    tokens
}

fn collect_candidates(
    state_file: &Path,
    scope: &str,
    current_workspace_path: Option<&str>,
) -> Vec<CandidateNodeRef> {
    let mut workspace_paths: Vec<String> = Vec::new();
    if scope == "project" {
        if let Some(p) = current_workspace_path
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            workspace_paths.push(p.to_string());
        }
    } else {
        for proj in list_saved_projects(state_file, current_workspace_path) {
            if proj.exists && !workspace_paths.contains(&proj.path) {
                workspace_paths.push(proj.path);
            }
        }
        if let Some(p) = current_workspace_path
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if !workspace_paths.iter().any(|x| x.eq_ignore_ascii_case(p)) {
                workspace_paths.push(p.to_string());
            }
        }
    }

    let mut out = Vec::new();
    for wp in workspace_paths {
        let Ok(snap) = load_workspace(&wp) else {
            continue;
        };
        for node in snap.nodes {
            out.push(CandidateNodeRef {
                workspace_path: wp.clone(),
                workspace_name: snap.config.name.clone(),
                workspace_goal: snap.config.goal.clone(),
                node_id: node.id,
                node_title: node.title,
                node_status: node.status,
                distilled_summary: node.distilled_summary,
                pinned_facts: node.pinned_facts,
            });
        }
    }
    out
}

fn pick_best_candidate<'a>(
    file_name: &str,
    extracted_text: &str,
    candidates: &'a [CandidateNodeRef],
) -> (Option<&'a CandidateNodeRef>, String) {
    if candidates.is_empty() {
        return (None, "low".to_string());
    }
    let query_tokens = extract_search_tokens(&format!("{file_name} {}", truncate_chars(extracted_text, 2000)));
    if query_tokens.is_empty() {
        return (Some(&candidates[0]), "low".to_string());
    }

    let mut best: Option<(&CandidateNodeRef, usize)> = None;
    for cand in candidates {
        let title_tokens = extract_search_tokens(&cand.node_title);
        let body_tokens = extract_search_tokens(&format!(
            "{} {} {}",
            cand.workspace_name, cand.workspace_goal, cand.distilled_summary
        ));
        let title_hits = query_tokens.intersection(&title_tokens).count();
        let body_hits = query_tokens.intersection(&body_tokens).count();
        let score = title_hits * 3 + body_hits;
        if let Some((_, best_score)) = best {
            if score > best_score {
                best = Some((cand, score));
            }
        } else {
            best = Some((cand, score));
        }
    }

    match best {
        Some((cand, score)) if score >= 8 => (Some(cand), "high".to_string()),
        Some((cand, score)) if score >= 3 => (Some(cand), "medium".to_string()),
        Some((cand, _)) => (Some(cand), "low".to_string()),
        None => (None, "low".to_string()),
    }
}

fn build_local_fallback_summary(
    matched: Option<&CandidateNodeRef>,
    file_name: &str,
    payload: &ExtractedPayload,
    fallback_note: Option<&str>,
) -> (String, Vec<String>, String) {
    let key_lines: Vec<String> = payload
        .text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("```"))
        .take(4)
        .map(|l| truncate_chars(l, 120))
        .collect();
    let snippet = if key_lines.is_empty() {
        "（暂无可读文本摘录）".to_string()
    } else {
        key_lines.join("；")
    };
    let proposed_summary = match matched {
        Some(c) if !c.distilled_summary.trim().is_empty() => format!(
            "{}\n\n待融合新资料（{file_name}）：{snippet}",
            c.distilled_summary.trim()
        ),
        _ => format!("来自资料「{file_name}」的要点：{snippet}"),
    };
    let pinned = matched
        .map(|c| c.pinned_facts.clone())
        .unwrap_or_default();
    let note = fallback_note
        .map(|s| format!("本地离线提取（{s}）"))
        .unwrap_or_else(|| "已由本地脚本离线提取，确认或微调后即可覆盖写入节点。".to_string());
    (proposed_summary, pinned, note)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AiSynthesisJson {
    #[serde(default)]
    target_node_id: Option<String>,
    #[serde(default)]
    target_workspace_name: Option<String>,
    #[serde(default)]
    confidence: Option<String>,
    #[serde(default)]
    change_summary: Option<String>,
    #[serde(default)]
    proposed_summary: String,
    #[serde(default)]
    proposed_pinned_facts: Vec<String>,
    #[serde(default)]
    proposed_status: Option<String>,
    #[serde(default)]
    proposed_doc_title: Option<String>,
    #[serde(default)]
    proposed_doc_markdown: Option<String>,
}

fn extract_json_object(raw: &str) -> Option<&str> {
    let trimmed = raw.trim();
    let stripped = if let Some(rest) = trimmed.strip_prefix("```json") {
        rest.trim().strip_suffix("```").unwrap_or(rest).trim()
    } else if let Some(rest) = trimmed.strip_prefix("```") {
        rest.trim().strip_suffix("```").unwrap_or(rest).trim()
    } else {
        trimmed
    };
    let start = stripped.find('{')?;
    let end = stripped.rfind('}')?;
    if end > start {
        Some(&stripped[start..=end])
    } else {
        None
    }
}

fn is_local_endpoint(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.starts_with("http://localhost")
        || lower.starts_with("http://127.0.0.1")
        || lower.starts_with("http://[::1]")
}

async fn try_synthesize_with_openai(
    secret_file: &Path,
    persona_prompt: Option<&str>,
    opts: &InboxScanOptions,
    file_name: &str,
    processed_path: &Path,
    payload: &ExtractedPayload,
    candidates: &[CandidateNodeRef],
    local_best: Option<&CandidateNodeRef>,
) -> Result<AiSynthesisJson, String> {
    if opts.engine_mode == "local_only" {
        return Err("已选择仅本地离线提取".to_string());
    }
    let model = opts.openai_model.trim();
    if model.is_empty() {
        return Err("未配置 OpenAI 兼容模型".to_string());
    }
    let endpoint = build_openai_completions_url(&opts.openai_base_url)?;
    let api_key = load_openai_api_key(secret_file);
    if api_key.is_none() && !is_local_endpoint(&endpoint) {
        return Err("未配置本机 API Key".to_string());
    }

    let mut cand_catalog = String::new();
    for c in candidates.iter().take(40) {
        cand_catalog.push_str(&format!(
            "- 项目「{}」| 节点ID `{}` | 标题「{}」| 状态 `{}` | 现有摘要：{}\n",
            c.workspace_name,
            c.node_id,
            c.node_title,
            c.node_status,
            truncate_chars(&c.distilled_summary.replace('\n', " "), 120)
        ));
    }

    let current_context = if let Some(best) = local_best {
        format!(
            "当前本地预判最相关节点：项目「{}」/ `{}`（{}）\n现有摘要：{}\n现有钉选事实：{}",
            best.workspace_name,
            best.node_id,
            best.node_title,
            best.distilled_summary,
            if best.pinned_facts.is_empty() {
                "（无）".to_string()
            } else {
                best.pinned_facts.join("；")
            }
        )
    } else {
        "尚未预判到明确节点。".to_string()
    };

    let persona_section = persona_prompt
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|p| format!("\n\n{p}"))
        .unwrap_or_default();

    let system_prompt = format!(
        "你是 LoomTree 的原位合稿整理助手。请根据新资料，从候选节点中选出最匹配的目标节点，并产出**最新生效的最终成品结论**。\n\
硬性规则：\n\
1. 减法优先：用新资料补充旧细节，**直接删除已经过期的旧口径**；绝不要写“旧口径改为新口径”“此前为 X 现改为 Y”等对照句。\n\
2. 禁止编造任何未出现在资料或旧摘要中的数字、日期、表名。\n\
3. 只输出一个合法 JSON 对象，字段如下：\n\
{{\"targetWorkspaceName\":\"...\",\"targetNodeId\":\"...\",\"confidence\":\"high|medium|low\",\"changeSummary\":\"一句极短说明补了什么/删了什么旧口径\",\"proposedSummary\":\"最终生效的完整简洁摘要\",\"proposedPinnedFacts\":[\"关键钉选事实\"],\"proposedStatus\":\"可选: UNSTARTED|PLANNING|IN_PROGRESS|BLOCKED|DONE|FALSIFIED\",\"proposedDocTitle\":\"可选简洁文档名不含.md\",\"proposedDocMarkdown\":\"可选精炼结论Markdown\"}}{persona_section}"
    );

    let user_text = format!(
        "新资料文件名：{file_name}\n文件类型：{}\n\n{current_context}\n\n候选节点清单：\n{cand_catalog}\n\n预处理内容：\n{}",
        payload.file_kind,
        truncate_chars(&payload.text, 7000)
    );

    let mut user_content: serde_json::Value = serde_json::json!(user_text);
    if payload.file_kind == "image" {
        if let Ok(meta) = fs::metadata(processed_path) {
            if meta.len() <= MAX_IMAGE_INLINE_BYTES {
                if let Ok(bytes) = fs::read(processed_path) {
                    let ext = processed_path
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(|s| s.to_ascii_lowercase())
                        .unwrap_or_else(|| "png".to_string());
                    let mime = match ext.as_str() {
                        "jpg" | "jpeg" => "image/jpeg",
                        "webp" => "image/webp",
                        _ => "image/png",
                    };
                    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
                    user_content = serde_json::json!([
                        { "type": "text", "text": user_text },
                        { "type": "image_url", "image_url": { "url": format!("data:{mime};base64,{b64}") } }
                    ]);
                }
            }
        }
    }

    let mut body = serde_json::json!({
        "model": model,
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_content }
        ]
    });
    if let Some(eff) = opts
        .reasoning_effort
        .as_deref()
        .map(str::trim)
        .filter(|s| matches!(*s, "low" | "medium" | "high" | "minimal" | "xhigh"))
    {
        if let Some(obj) = body.as_object_mut() {
            obj.insert("reasoning_effort".to_string(), serde_json::json!(eff));
        }
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))?;
    let mut req = client.post(&endpoint).json(&body);
    if let Some(k) = api_key {
        req = req.bearer_auth(k);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("调用模型失败: {e}"))?;
    let status = resp.status();
    let resp_text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("模型返回 HTTP {}", status.as_u16()));
    }
    let parsed: serde_json::Value =
        serde_json::from_str(&resp_text).map_err(|e| format!("解析模型响应失败: {e}"))?;
    let content = parsed
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|i| i.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| "模型未返回有效内容".to_string())?;
    let json_slice = extract_json_object(content).ok_or_else(|| "模型输出非 JSON 格式".to_string())?;
    let syn: AiSynthesisJson =
        serde_json::from_str(json_slice).map_err(|e| format!("解析合稿 JSON 失败: {e}"))?;
    if syn.proposed_summary.trim().is_empty() {
        return Err("模型返回的 proposedSummary 为空".to_string());
    }
    Ok(syn)
}

fn save_draft_to_bucket(
    global_drafts_file: &Path,
    target_workspace_path: Option<&str>,
    draft: InboxDraft,
) -> Result<(), String> {
    let storage_file = match target_workspace_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(wp) => project_drafts_file(Path::new(wp)),
        None => global_drafts_file.to_path_buf(),
    };
    let mut list = load_drafts_file(&storage_file);
    list.push(draft);
    save_drafts_file(&storage_file, &list)
}

pub async fn scan_inbox_directories(
    state_file: &Path,
    secret_file: &Path,
    persona_file: &Path,
    global_drafts_file: &Path,
    opts: InboxScanOptions,
) -> Result<InboxScanResult, String> {
    let mut result = InboxScanResult {
        scanned_files: 0,
        created_drafts: Vec::new(),
        skipped_duplicates: 0,
        errors: Vec::new(),
    };

    let persona_profile = load_persona_profile(persona_file);
    let persona_prompt = render_persona_prompt_block(&persona_profile);

    let mut targets: Vec<(String, PathBuf)> = Vec::new();
    if let Some(ws) = opts
        .current_workspace_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let ws_inbox = PathBuf::from(ws).join("inbox");
        if ws_inbox.is_dir() {
            targets.push(("project".to_string(), ws_inbox));
        }
    }
    if let Some(g) = opts
        .global_inbox_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let g_path = PathBuf::from(g);
        if g_path.is_dir() {
            let dup_dir = targets.iter().any(|(_, p)| {
                p.to_string_lossy()
                    .eq_ignore_ascii_case(&g_path.to_string_lossy())
            });
            if !dup_dir {
                targets.push(("global".to_string(), g_path));
            }
        }
    }

    for (scope, inbox_dir) in targets {
        let Ok(entries) = fs::read_dir(&inbox_dir) else {
            continue;
        };
        let processed_dir = inbox_dir.join(".processed");
        let mut index = load_processed_index(&processed_dir);
        let candidates = collect_candidates(
            state_file,
            &scope,
            opts.current_workspace_path.as_deref(),
        );

        let mut files: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| !should_skip_inbox_entry(p))
            .collect();
        files.sort();

        for file_path in files {
            result.scanned_files += 1;
            let orig_name = file_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("file")
                .to_string();
            let ts = Utc::now().format("%Y%m%d_%H%M%S").to_string();

            let sha256 = match compute_file_sha256(&file_path) {
                Ok(h) => h,
                Err(e) => {
                    result.errors.push(format!("{orig_name}: {e}"));
                    continue;
                }
            };

            if index.contains_key(&sha256) {
                let dup_name = format!("dup_{ts}_{orig_name}");
                if let Err(e) = move_file_safely(&file_path, &processed_dir, &dup_name) {
                    result.errors.push(format!("{orig_name}: {e}"));
                } else {
                    result.skipped_duplicates += 1;
                }
                continue;
            }

            let payload = match preprocess_file(&file_path) {
                Ok(p) => p,
                Err(e) => {
                    result.errors.push(format!("{orig_name}: {e}"));
                    continue;
                }
            };

            let processed_pref = format!("{ts}_{orig_name}");
            let processed_path = match move_file_safely(&file_path, &processed_dir, &processed_pref)
            {
                Ok(p) => p,
                Err(e) => {
                    result.errors.push(format!("{orig_name}: {e}"));
                    continue;
                }
            };

            let now_rfc = Utc::now().to_rfc3339();
            let processed_file_name = processed_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(&processed_pref)
                .to_string();
            index.insert(
                sha256.clone(),
                ProcessedIndexEntry {
                    file_name: orig_name.clone(),
                    processed_file_name,
                    processed_at: now_rfc.clone(),
                },
            );
            let _ = save_processed_index(&processed_dir, &index);

            let (local_best, local_conf) =
                pick_best_candidate(&orig_name, &payload.text, &candidates);

            let ai_res = try_synthesize_with_openai(
                secret_file,
                persona_prompt.as_deref(),
                &opts,
                &orig_name,
                &processed_path,
                &payload,
                &candidates,
                local_best,
            )
            .await;

            let (
                matched_ref,
                confidence,
                synthesis_mode,
                change_summary,
                proposed_summary,
                proposed_pinned_facts,
                proposed_status,
                proposed_doc_title,
                proposed_doc_markdown,
            ) = match ai_res {
                Ok(ai) => {
                    let chosen = ai
                        .target_node_id
                        .as_deref()
                        .and_then(|nid| {
                            candidates.iter().find(|c| {
                                c.node_id == nid
                                    && ai
                                        .target_workspace_name
                                        .as_deref()
                                        .map(|wn| wn.trim().is_empty() || c.workspace_name == wn)
                                        .unwrap_or(true)
                            })
                        })
                        .or(local_best);
                    let conf = match ai.confidence.as_deref() {
                        Some("high") => "high".to_string(),
                        Some("medium") => "medium".to_string(),
                        Some("low") => "low".to_string(),
                        _ => local_conf.clone(),
                    };
                    let valid_status = ai.proposed_status.and_then(|s| {
                        let up = s.trim().to_ascii_uppercase();
                        if matches!(
                            up.as_str(),
                            "UNSTARTED" | "PLANNING" | "IN_PROGRESS" | "BLOCKED" | "DONE" | "FALSIFIED"
                        ) {
                            Some(up)
                        } else {
                            None
                        }
                    });
                    (
                        chosen,
                        conf,
                        "ai".to_string(),
                        ai.change_summary
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or_else(|| "已由 AI 融合新资料并生成最新结论草稿".to_string()),
                        ai.proposed_summary.trim().to_string(),
                        ai.proposed_pinned_facts
                            .into_iter()
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .collect(),
                        valid_status,
                        ai.proposed_doc_title
                            .map(|s| sanitize_filename(s.trim().trim_end_matches(".md")))
                            .filter(|s| !s.is_empty()),
                        ai.proposed_doc_markdown
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty()),
                    )
                }
                Err(reason) => {
                    let (summary, pinned, note) = build_local_fallback_summary(
                        local_best,
                        &orig_name,
                        &payload,
                        Some(&reason),
                    );
                    (
                        local_best,
                        local_conf,
                        "local_extract".to_string(),
                        note,
                        summary,
                        pinned,
                        None,
                        None,
                        None,
                    )
                }
            };

            let target_ws_path = if scope == "project" {
                opts.current_workspace_path
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .or_else(|| matched_ref.map(|c| c.workspace_path.clone()))
            } else {
                matched_ref.map(|c| c.workspace_path.clone())
            };

            let draft_id = format!(
                "draft-{}-{}",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0),
                &sha256[..6]
            );
            let draft = InboxDraft {
                id: draft_id,
                source_scope: scope.clone(),
                source_file_name: orig_name,
                processed_file_path: processed_path.to_string_lossy().to_string(),
                file_kind: payload.file_kind,
                file_sha256: sha256,
                needs_vision: payload.needs_vision,
                target_workspace_path: target_ws_path.clone(),
                target_workspace_name: matched_ref.map(|c| c.workspace_name.clone()),
                target_node_id: matched_ref.map(|c| c.node_id.clone()),
                target_node_title: matched_ref.map(|c| c.node_title.clone()),
                confidence,
                synthesis_mode,
                change_summary,
                proposed_summary,
                proposed_pinned_facts,
                proposed_status,
                proposed_doc_title,
                proposed_doc_markdown,
                extracted_preview: truncate_chars(&payload.text, 1600),
                status: "pending".to_string(),
                created_at: now_rfc,
                resolved_at: None,
                reject_reason: None,
            };

            if let Err(e) = save_draft_to_bucket(
                global_drafts_file,
                target_ws_path.as_deref(),
                draft.clone(),
            ) {
                result.errors.push(e);
            } else {
                result.created_drafts.push(draft);
            }
        }
    }

    Ok(result)
}

pub fn list_inbox_drafts(
    current_workspace_path: Option<&str>,
    global_drafts_file: &Path,
) -> Vec<InboxDraft> {
    let mut merged: Vec<InboxDraft> = Vec::new();
    let mut seen_ids = HashSet::new();

    if let Some(ws) = current_workspace_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        for d in load_drafts_file(&project_drafts_file(Path::new(ws))) {
            if seen_ids.insert(d.id.clone()) {
                merged.push(d);
            }
        }
    }
    for d in load_drafts_file(global_drafts_file) {
        if seen_ids.insert(d.id.clone()) {
            merged.push(d);
        }
    }

    merged.sort_by(|a, b| {
        let a_pending = a.status == "pending";
        let b_pending = b.status == "pending";
        b_pending
            .cmp(&a_pending)
            .then_with(|| b.created_at.cmp(&a.created_at))
    });
    merged
}

pub fn ingest_files_to_inbox(
    target_inbox_dir: &Path,
    source_paths: &[String],
) -> Result<Vec<String>, String> {
    fs::create_dir_all(target_inbox_dir).map_err(|e| format!("创建收件箱目录失败: {e}"))?;
    let mut copied = Vec::new();
    for raw in source_paths {
        let src = Path::new(raw.trim());
        if !src.is_file() {
            continue;
        }
        let name = src
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file");
        let sanitized = sanitize_filename(name);
        let mut dst = target_inbox_dir.join(&sanitized);
        if dst.exists() {
            let p = Path::new(&sanitized);
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
            let ts = Utc::now().format("%Y%m%d_%H%M%S").to_string();
            let alt = if ext.is_empty() {
                format!("{stem}_{ts}")
            } else {
                format!("{stem}_{ts}.{ext}")
            };
            dst = target_inbox_dir.join(alt);
        }
        fs::copy(src, &dst).map_err(|e| format!("投递文件到收件箱失败（{name}）: {e}"))?;
        copied.push(dst.to_string_lossy().to_string());
    }
    Ok(copied)
}

fn find_and_take_draft(
    global_drafts_file: &Path,
    storage_workspace_path: Option<&str>,
    draft_id: &str,
) -> Result<(PathBuf, Vec<InboxDraft>, usize), String> {
    let primary_file = match storage_workspace_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(wp) => project_drafts_file(Path::new(wp)),
        None => global_drafts_file.to_path_buf(),
    };
    let primary_list = load_drafts_file(&primary_file);
    if let Some(pos) = primary_list.iter().position(|d| d.id == draft_id) {
        return Ok((primary_file, primary_list, pos));
    }
    if primary_file != global_drafts_file {
        let global_list = load_drafts_file(global_drafts_file);
        if let Some(pos) = global_list.iter().position(|d| d.id == draft_id) {
            return Ok((global_drafts_file.to_path_buf(), global_list, pos));
        }
    }
    Err("未找到对应的收件箱草稿".to_string())
}

pub fn accept_inbox_draft<F>(
    persona_file: &Path,
    global_drafts_file: &Path,
    input: AcceptDraftInput,
    mark_self_write: F,
) -> Result<AcceptDraftResult, String>
where
    F: Fn(PathBuf),
{
    let target_ws = PathBuf::from(input.target_workspace_path.trim());
    let meta_path = target_ws
        .join("nodes")
        .join(input.target_node_id.trim())
        .join("meta.yaml");
    if !meta_path.is_file() {
        return Err(format!("目标节点 meta.yaml 不存在: {}", meta_path.display()));
    }

    let (src_file, mut src_list, pos) = find_and_take_draft(
        global_drafts_file,
        input.storage_workspace_path.as_deref(),
        &input.draft_id,
    )?;
    let mut draft = src_list.remove(pos);

    // 原位覆盖节点正式真值（旧口径直接清除，不留旧->新噪音）
    let raw_yaml = fs::read_to_string(&meta_path).map_err(|e| format!("读取节点元数据失败: {e}"))?;
    let mut meta: WorkflowNodeMeta = serde_yaml_ng::from_str(strip_bom(&raw_yaml))
        .map_err(|e| format!("解析节点 YAML 失败: {e}"))?;
    let now = Utc::now().to_rfc3339();
    meta.distilled_summary = input.final_summary.trim().to_string();
    meta.pinned_facts = input
        .final_pinned_facts
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if let Some(st) = input.final_status.as_deref() {
        let up = st.trim().to_ascii_uppercase();
        if matches!(
            up.as_str(),
            "UNSTARTED" | "PLANNING" | "IN_PROGRESS" | "BLOCKED" | "DONE" | "FALSIFIED"
        ) {
            meta.status = up.clone();
            if up == "DONE" && meta.completed_at.is_none() {
                meta.completed_at = Some(now.clone());
            }
        }
    }
    meta.updated_at = now.clone();
    let yaml_out =
        serde_yaml_ng::to_string(&meta).map_err(|e| format!("序列化节点 YAML 失败: {e}"))?;
    mark_self_write(meta_path.clone());
    atomic_write_string(&meta_path, &yaml_out).map_err(|e| format!("写入节点元数据失败: {e}"))?;

    // 仅可选写入提炼后的精炼 .md 文档，绝不把原文件塞进 nodes/<id>/
    let mut written_doc_name = None;
    if input.write_doc {
        if let Some(md) = input
            .doc_markdown
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let raw_title = input
                .doc_title
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("收件箱提炼结论");
            let file_name = format!(
                "{}.md",
                sanitize_filename(raw_title.trim_end_matches(".md"))
            );
            let doc_path = target_ws
                .join("nodes")
                .join(input.target_node_id.trim())
                .join(&file_name);
            mark_self_write(doc_path.clone());
            atomic_write_string(&doc_path, md)
                .map_err(|e| format!("写入精炼结论文档失败: {e}"))?;
            written_doc_name = Some(file_name);
        }
    }

    let _ = record_workspace_change(
        input.target_workspace_path.trim(),
        "inbox_accept",
        input.target_node_id.trim(),
        &format!("采纳收件箱草稿「{}」并原位更新结论", draft.source_file_name),
    );

    draft.status = "accepted".to_string();
    draft.resolved_at = Some(now);
    draft.target_workspace_path = Some(input.target_workspace_path.trim().to_string());
    draft.target_node_id = Some(input.target_node_id.trim().to_string());
    draft.target_node_title = Some(meta.title.clone());
    draft.proposed_summary = meta.distilled_summary.clone();
    draft.proposed_pinned_facts = meta.pinned_facts.clone();

    let dst_file = project_drafts_file(&target_ws);
    if src_file == dst_file {
        src_list.push(draft);
        mark_self_write(src_file.clone());
        save_drafts_file(&src_file, &src_list)?;
    } else {
        save_drafts_file(&src_file, &src_list)?;
        let mut dst_list = load_drafts_file(&dst_file);
        dst_list.push(draft);
        mark_self_write(dst_file.clone());
        save_drafts_file(&dst_file, &dst_list)?;
    }

    let mut persona_updated = false;
    if let Some(reason) = input
        .edit_feedback_reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if persona_store::record_persona_feedback(persona_file, reason, Some(&meta.title)).is_ok() {
            persona_updated = true;
        }
    }

    Ok(AcceptDraftResult {
        draft_id: input.draft_id,
        target_workspace_path: input.target_workspace_path,
        target_node_id: input.target_node_id,
        written_doc_name,
        persona_updated,
    })
}

pub fn reject_inbox_draft(
    persona_file: &Path,
    global_drafts_file: &Path,
    storage_workspace_path: Option<&str>,
    draft_id: &str,
    reason: Option<&str>,
) -> Result<bool, String> {
    let (src_file, mut src_list, pos) =
        find_and_take_draft(global_drafts_file, storage_workspace_path, draft_id)?;
    let source_name = src_list[pos].source_file_name.clone();
    src_list[pos].status = "rejected".to_string();
    src_list[pos].resolved_at = Some(Utc::now().to_rfc3339());
    src_list[pos].reject_reason = reason
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    save_drafts_file(&src_file, &src_list)?;

    let mut persona_updated = false;
    if let Some(r) = reason.map(str::trim).filter(|s| !s.is_empty()) {
        if persona_store::record_persona_feedback(persona_file, r, Some(&source_name)).is_ok() {
            persona_updated = true;
        }
    }
    Ok(persona_updated)
}

pub fn reassign_inbox_draft(
    global_drafts_file: &Path,
    from_workspace_path: Option<&str>,
    draft_id: &str,
    next_workspace_path: &str,
    next_workspace_name: Option<&str>,
    next_node_id: &str,
    next_node_title: Option<&str>,
) -> Result<InboxDraft, String> {
    let (src_file, mut src_list, pos) =
        find_and_take_draft(global_drafts_file, from_workspace_path, draft_id)?;
    let mut draft = src_list.remove(pos);
    draft.target_workspace_path = Some(next_workspace_path.trim().to_string());
    if let Some(wn) = next_workspace_name.map(str::trim).filter(|s| !s.is_empty()) {
        draft.target_workspace_name = Some(wn.to_string());
    }
    draft.target_node_id = Some(next_node_id.trim().to_string());
    draft.target_node_title = next_node_title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let dst_file = project_drafts_file(Path::new(next_workspace_path.trim()));
    if src_file == dst_file {
        src_list.push(draft.clone());
        save_drafts_file(&src_file, &src_list)?;
    } else {
        save_drafts_file(&src_file, &src_list)?;
        let mut dst_list = load_drafts_file(&dst_file);
        dst_list.push(draft.clone());
        save_drafts_file(&dst_file, &dst_list)?;
    }
    Ok(draft)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let d = std::env::temp_dir().join(format!("loomtree_inbox_{tag}_{nanos}"));
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn seed_workspace(root: &Path, node_id: &str, title: &str, summary: &str) {
        fs::create_dir_all(root.join(".loomtree")).unwrap();
        fs::create_dir_all(root.join("nodes").join(node_id)).unwrap();
        fs::create_dir_all(root.join("inbox")).unwrap();
        let ws_json = serde_json::json!({
            "id": "ws-test",
            "name": "测试项目",
            "goal": "整理需求与文档",
            "globalAnchor": "测试红线",
            "createdAt": "2026-01-01T00:00:00Z",
            "updatedAt": "2026-01-01T00:00:00Z"
        });
        fs::write(
            root.join("workspace.json"),
            serde_json::to_string_pretty(&ws_json).unwrap(),
        )
        .unwrap();
        let meta = format!(
            "id: {node_id}\ntitle: \"{title}\"\nstatus: IN_PROGRESS\nparentId: null\nupstreamIds: []\nisMergedGroup: false\nmergedChildIds: []\ndistilledSummary: \"{summary}\"\nartifacts: []\npinnedFacts:\n  - \"旧事实1\"\ncreatedAt: \"2026-01-01T00:00:00Z\"\nupdatedAt: \"2026-01-01T00:00:00Z\"\n"
        );
        fs::write(root.join("nodes").join(node_id).join("meta.yaml"), meta).unwrap();
    }

    #[test]
    fn extract_docx_and_xlsx_from_minimal_zip() {
        let dir = temp_dir("office");

        let docx_path = dir.join("meeting.docx");
        {
            let f = File::create(&docx_path).unwrap();
            let mut z = ZipWriter::new(f);
            z.start_file("word/document.xml", SimpleFileOptions::default())
                .unwrap();
            z.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?><w:document><w:body><w:p><w:r><w:t>First line</w:t></w:r></w:p><w:p><w:r><w:t>Decision: use option B</w:t></w:r></w:p></w:body></w:document>"#,
            )
            .unwrap();
            z.finish().unwrap();
        }
        let doc_text = extract_docx_text(&docx_path).unwrap();
        assert!(doc_text.contains("First line"));
        assert!(doc_text.contains("Decision: use option B"));

        let xlsx_path = dir.join("metrics.xlsx");
        {
            let f = File::create(&xlsx_path).unwrap();
            let mut z = ZipWriter::new(f);
            z.start_file("xl/sharedStrings.xml", SimpleFileOptions::default())
                .unwrap();
            z.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?><sst><si><t>Metric</t></si><si><t>Value</t></si><si><t>Rate</t></si></sst>"#,
            )
            .unwrap();
            z.start_file("xl/worksheets/sheet1.xml", SimpleFileOptions::default())
                .unwrap();
            z.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>98</v></c></row></sheetData></worksheet>"#,
            )
            .unwrap();
            z.finish().unwrap();
        }
        let xls_text = extract_xlsx_summary(&xlsx_path).unwrap();
        assert!(xls_text.contains("Metric | Value"));
        assert!(xls_text.contains("Rate | 98"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn extract_csv_and_sha256_dedup_moves_files_to_processed() {
        let dir = temp_dir("dedup");
        let ws = dir.join("ws");
        seed_workspace(&ws, "n1", "数据核对", "初始摘要");
        let state_file = dir.join("app_state.json");
        let secret_file = dir.join("openai_secret.json");
        let persona_file = dir.join("persona.json");
        let global_drafts = dir.join("global_drafts.json");

        let csv_content = "name,count\nalpha,10\nbeta,20\n";
        fs::write(ws.join("inbox").join("a.csv"), csv_content).unwrap();

        let opts = InboxScanOptions {
            current_workspace_path: Some(ws.to_string_lossy().to_string()),
            global_inbox_dir: None,
            engine_mode: "local_only".to_string(),
            openai_base_url: String::new(),
            openai_model: String::new(),
            reasoning_effort: None,
        };
        let r1 = tauri::async_runtime::block_on(scan_inbox_directories(
            &state_file,
            &secret_file,
            &persona_file,
            &global_drafts,
            opts.clone(),
        ))
        .unwrap();
        assert_eq!(r1.scanned_files, 1);
        assert_eq!(r1.created_drafts.len(), 1);
        assert_eq!(r1.skipped_duplicates, 0);
        assert!(r1.created_drafts[0].extracted_preview.contains("alpha,10"));
        assert!(!ws.join("inbox").join("a.csv").exists());

        // 投放相同内容但不同文件名，应被 SHA-256 去重
        fs::write(ws.join("inbox").join("a_copy.csv"), csv_content).unwrap();
        let r2 = tauri::async_runtime::block_on(scan_inbox_directories(
            &state_file,
            &secret_file,
            &persona_file,
            &global_drafts,
            opts,
        ))
        .unwrap();
        assert_eq!(r2.scanned_files, 1);
        assert_eq!(r2.created_drafts.len(), 0);
        assert_eq!(r2.skipped_duplicates, 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn scan_and_accept_draft_updates_node_meta_without_copying_raw_file() {
        let dir = temp_dir("accept");
        let ws = dir.join("ws");
        seed_workspace(&ws, "node_plan", "周会计划梳理", "旧版临时口径");
        let state_file = dir.join("app_state.json");
        let secret_file = dir.join("openai_secret.json");
        let persona_file = dir.join("persona.json");
        let global_drafts = dir.join("global_drafts.json");

        fs::write(
            ws.join("inbox").join("周会纪要.md"),
            "周会计划梳理：本周确认改用方案二，删除旧口径。",
        )
        .unwrap();

        let scan = tauri::async_runtime::block_on(scan_inbox_directories(
            &state_file,
            &secret_file,
            &persona_file,
            &global_drafts,
            InboxScanOptions {
                current_workspace_path: Some(ws.to_string_lossy().to_string()),
                global_inbox_dir: None,
                engine_mode: "local_only".to_string(),
                openai_base_url: String::new(),
                openai_model: String::new(),
                reasoning_effort: None,
            },
        ))
        .unwrap();
        let draft = &scan.created_drafts[0];
        let processed_exists = Path::new(&draft.processed_file_path).is_file();
        assert!(processed_exists);

        let res = accept_inbox_draft(
            &persona_file,
            &global_drafts,
            AcceptDraftInput {
                draft_id: draft.id.clone(),
                storage_workspace_path: Some(ws.to_string_lossy().to_string()),
                target_workspace_path: ws.to_string_lossy().to_string(),
                target_node_id: "node_plan".to_string(),
                final_summary: "最终生效口径：采用方案二，按周二节点推进。".to_string(),
                final_pinned_facts: vec!["已确认采用方案二".to_string()],
                final_status: Some("IN_PROGRESS".to_string()),
                write_doc: false,
                doc_title: None,
                doc_markdown: None,
                edit_feedback_reason: Some("把方案B改成方案二".to_string()),
            },
            |_| {},
        )
        .unwrap();
        assert!(res.persona_updated);
        assert!(res.written_doc_name.is_none());

        let meta_after = fs::read_to_string(ws.join("nodes/node_plan/meta.yaml")).unwrap();
        assert!(meta_after.contains("最终生效口径：采用方案二"));
        assert!(!meta_after.contains("旧版临时口径"));
        assert!(!ws.join("nodes/node_plan/周会纪要.md").exists());
        assert!(Path::new(&draft.processed_file_path).is_file());

        let persona = load_persona_profile(&persona_file);
        assert_eq!(persona.pending_rules.len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reject_draft_keeps_processed_file_and_records_persona_feedback() {
        let dir = temp_test_dir_local("reject");
        let ws = dir.join("ws");
        seed_workspace(&ws, "node_a", "汇报整理", "原摘要");
        let state_file = dir.join("app_state.json");
        let secret_file = dir.join("openai_secret.json");
        let persona_file = dir.join("persona.json");
        let global_drafts = dir.join("global_drafts.json");

        fs::write(ws.join("inbox").join("draft_note.txt"), "待审文字内容").unwrap();
        let scan = tauri::async_runtime::block_on(scan_inbox_directories(
            &state_file,
            &secret_file,
            &persona_file,
            &global_drafts,
            InboxScanOptions {
                current_workspace_path: Some(ws.to_string_lossy().to_string()),
                global_inbox_dir: None,
                engine_mode: "local_only".to_string(),
                openai_base_url: String::new(),
                openai_model: String::new(),
                reasoning_effort: None,
            },
        ))
        .unwrap();
        let draft = &scan.created_drafts[0];
        let updated = reject_inbox_draft(
            &persona_file,
            &global_drafts,
            Some(&ws.to_string_lossy()),
            &draft.id,
            Some("别用英文缩写"),
        )
        .unwrap();
        assert!(updated);
        assert!(Path::new(&draft.processed_file_path).is_file());

        let list = list_inbox_drafts(Some(&ws.to_string_lossy()), &global_drafts);
        assert_eq!(list[0].status, "rejected");
        assert_eq!(list[0].reject_reason.as_deref(), Some("别用英文缩写"));

        let persona = load_persona_profile(&persona_file);
        assert_eq!(persona.pending_rules.len(), 1);
        assert_eq!(persona.pending_rules[0].avoid_term, "英文缩写");

        let _ = fs::remove_dir_all(&dir);
    }

    fn temp_test_dir_local(tag: &str) -> PathBuf {
        temp_dir(tag)
    }
}
