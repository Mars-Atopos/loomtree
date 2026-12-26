use crate::workspace_io::{
    atomic_write_string, ensure_project_worktree, resolve_default_agent_id, resolve_orca_cli_path,
    run_orca_cli,
};
use base64::Engine;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Instant;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const DEFAULT_PRECHECK_TIMEOUT_SECS: u32 = 30;
const MIN_PRECHECK_TIMEOUT_SECS: u32 = 5;
const MAX_PRECHECK_TIMEOUT_SECS: u32 = 120;
const RECENT_RUNS_LIMIT: usize = 6;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedAutopilotRecord {
    pub workspace_path: String,
    pub workspace_name: String,
    pub automation_id: String,
    pub automation_name: String,
    pub trigger_cron: String,
    pub provider_agent: String,
    #[serde(default)]
    pub include_global_inbox: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub global_inbox_dir: Option<String>,
    #[serde(default)]
    pub watch_dirs: Vec<String>,
    pub script_path: String,
    pub precheck_command: String,
    #[serde(default = "default_precheck_timeout")]
    pub precheck_timeout_secs: u32,
    pub created_at: String,
    pub updated_at: String,
}

fn default_precheck_timeout() -> u32 {
    DEFAULT_PRECHECK_TIMEOUT_SECS
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutopilotRunItem {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_number: Option<u64>,
    pub status: String,
    pub trigger: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scheduled_for: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedAutopilotView {
    pub automation_id: String,
    pub automation_name: String,
    pub enabled: bool,
    pub orphaned_in_orca: bool,
    pub trigger_cron: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orca_rrule: Option<String>,
    pub provider_agent: String,
    pub include_global_inbox: bool,
    pub watch_dirs: Vec<String>,
    pub script_path: String,
    pub precheck_command: String,
    pub precheck_timeout_secs: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_run_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_run_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_run_status: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxAutopilotStatus {
    pub orca_cli_available: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orca_cli_path: Option<String>,
    pub orca_runtime_ready: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diagnostic: Option<String>,
    pub workspace_path: String,
    pub pending_files: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub managed: Option<ManagedAutopilotView>,
    pub recent_runs: Vec<AutopilotRunItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertAutopilotInput {
    pub workspace_path: String,
    #[serde(default)]
    pub workspace_name: Option<String>,
    #[serde(default)]
    pub include_global_inbox: bool,
    #[serde(default)]
    pub global_inbox_dir: Option<String>,
    pub trigger_cron: String,
    #[serde(default)]
    pub provider_agent: Option<String>,
    #[serde(default)]
    pub precheck_timeout_secs: Option<u32>,
    #[serde(default)]
    pub custom_orca_cli: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrecheckTestResult {
    pub would_trigger: bool,
    pub exit_code: i32,
    pub pending_files: Vec<String>,
    pub watch_dirs: Vec<String>,
    pub duration_ms: u64,
    pub command_preview: String,
    pub stdout: String,
    pub stderr: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct AutopilotStateFile {
    #[serde(default)]
    records: HashMap<String, ManagedAutopilotRecord>,
}

#[derive(Debug, Clone)]
struct OrcaAutomationEntry {
    enabled: bool,
    agent_id: Option<String>,
    rrule: Option<String>,
    next_run_at: Option<i64>,
    last_run_at: Option<i64>,
    last_run_status: Option<String>,
}

fn strip_bom(raw: &str) -> &str {
    raw.strip_prefix('\u{feff}').unwrap_or(raw)
}

fn normalize_path_key(raw: &str) -> String {
    let normalized = raw.trim().replace('/', "\\");
    let trimmed = normalized.trim_end_matches(['\\', '/']);
    #[cfg(windows)]
    {
        trimmed.to_ascii_lowercase()
    }
    #[cfg(not(windows))]
    {
        trimmed.to_string()
    }
}

fn workspace_hash(workspace_path: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(normalize_path_key(workspace_path).as_bytes());
    let digest = hasher.finalize();
    digest
        .iter()
        .take(6)
        .map(|b| format!("{b:02x}"))
        .collect::<String>()
}

fn autopilot_dir(app_config_dir: &Path) -> PathBuf {
    app_config_dir.join("autopilot")
}

fn state_file_path(app_config_dir: &Path) -> PathBuf {
    autopilot_dir(app_config_dir).join("autopilot_state.json")
}

fn precheck_script_path(app_config_dir: &Path, workspace_path: &str) -> PathBuf {
    let hash = workspace_hash(workspace_path);
    #[cfg(windows)]
    {
        autopilot_dir(app_config_dir).join(format!("precheck_{hash}.ps1"))
    }
    #[cfg(not(windows))]
    {
        autopilot_dir(app_config_dir).join(format!("precheck_{hash}.sh"))
    }
}

fn load_state_file(app_config_dir: &Path) -> AutopilotStateFile {
    let path = state_file_path(app_config_dir);
    let Ok(raw) = fs::read_to_string(path) else {
        return AutopilotStateFile::default();
    };
    serde_json::from_str::<AutopilotStateFile>(strip_bom(&raw)).unwrap_or_default()
}

fn save_state_file(app_config_dir: &Path, state: &AutopilotStateFile) -> Result<(), String> {
    let dir = autopilot_dir(app_config_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("创建托管状态目录失败: {e}"))?;
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| format!("序列化托管状态失败: {e}"))?;
    atomic_write_string(&state_file_path(app_config_dir), &json)
        .map_err(|e| format!("保存托管状态失败: {e}"))
}

pub fn validate_trigger_cron(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("巡检频率不能为空".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if matches!(lower.as_str(), "hourly" | "daily" | "weekdays" | "weekly") {
        return Ok(lower);
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_digit() || matches!(b, b'*' | b'/' | b',' | b'-' | b' '))
    {
        return Err("巡检频率仅支持预设词或标准 5 段 Cron 表达式".to_string());
    }
    let fields: Vec<&str> = trimmed.split_whitespace().collect();
    if fields.len() != 5 {
        return Err("Cron 表达式必须包含 5 个字段（分 时 日 月 周）".to_string());
    }
    Ok(fields.join(" "))
}

pub fn validate_provider_agent(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 32 {
        return Err("Agent 标识长度需在 1~32 字符之间".to_string());
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("Agent 标识仅支持字母、数字、'-' 与 '_'".to_string());
    }
    Ok(trimmed.to_string())
}

fn clamp_timeout(raw: Option<u32>) -> u32 {
    raw.unwrap_or(DEFAULT_PRECHECK_TIMEOUT_SECS)
        .clamp(MIN_PRECHECK_TIMEOUT_SECS, MAX_PRECHECK_TIMEOUT_SECS)
}

pub fn collect_watch_dirs(
    workspace_path: &str,
    include_global: bool,
    global_inbox_dir: Option<&str>,
) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let mut seen = HashSet::new();

    let project_inbox = PathBuf::from(workspace_path.trim()).join("inbox");
    let project_key = normalize_path_key(&project_inbox.to_string_lossy());
    if seen.insert(project_key) {
        dirs.push(project_inbox);
    }

    if include_global {
        if let Some(raw_global) = global_inbox_dir.map(str::trim).filter(|s| !s.is_empty()) {
            let global_path = PathBuf::from(raw_global);
            let global_key = normalize_path_key(&global_path.to_string_lossy());
            if seen.insert(global_key) {
                dirs.push(global_path);
            }
        }
    }

    dirs
}

fn should_skip_inbox_file_name(name: &str) -> bool {
    if name.starts_with('.') || name.starts_with("~$") {
        return true;
    }
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".tmp") || lower.ends_with(".part") || lower.ends_with(".crdownload")
}

pub fn scan_pending_inbox_files(watch_dirs: &[PathBuf]) -> Vec<String> {
    let mut files = Vec::new();
    for dir in watch_dirs {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            if should_skip_inbox_file_name(name) {
                continue;
            }
            files.push(path.to_string_lossy().to_string());
        }
    }
    files.sort();
    files
}

fn build_ps1_script(watch_dirs: &[PathBuf]) -> String {
    // 目录路径使用 UTF-8 Base64 编码，确保脚本本体为纯 ASCII，规避 Windows PowerShell 5.1 无 BOM 中文路径解码问题
    let mut encoded_lines = Vec::with_capacity(watch_dirs.len());
    for dir in watch_dirs {
        let raw = dir.to_string_lossy();
        let b64 = base64::engine::general_purpose::STANDARD.encode(raw.as_bytes());
        encoded_lines.push(format!("  '{b64}'"));
    }
    let array_body = encoded_lines.join(",\n");
    format!(
        "$ErrorActionPreference = 'SilentlyContinue'\n\
$encodedDirs = @(\n\
{array_body}\n\
)\n\
$count = 0\n\
foreach ($b64 in $encodedDirs) {{\n\
  $dir = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($b64))\n\
  if (Test-Path -LiteralPath $dir -PathType Container) {{\n\
    $items = Get-ChildItem -LiteralPath $dir -File -Force -ErrorAction SilentlyContinue\n\
    foreach ($it in $items) {{\n\
      $n = $it.Name\n\
      if ($n.StartsWith('.') -or $n.StartsWith('~$')) {{ continue }}\n\
      $low = $n.ToLowerInvariant()\n\
      if ($low.EndsWith('.tmp') -or $low.EndsWith('.part') -or $low.EndsWith('.crdownload')) {{ continue }}\n\
      $count++\n\
    }}\n\
  }}\n\
}}\n\
if ($count -ge 1) {{\n\
  Write-Output \"HAS_NEW_FILES:$count\"\n\
  exit 0\n\
}}\n\
Write-Output 'NO_NEW_FILES'\n\
exit 1\n"
    )
}

#[cfg(not(windows))]
fn build_sh_script(watch_dirs: &[PathBuf]) -> String {
    let mut lines = vec![
        "#!/bin/sh".to_string(),
        "count=0".to_string(),
        "check_dir() {".to_string(),
        "  d=\"$1\"".to_string(),
        "  [ -d \"$d\" ] || return 0".to_string(),
        "  for f in \"$d\"/*; do".to_string(),
        "    [ -f \"$f\" ] || continue".to_string(),
        "    name=\"$(basename \"$f\")\"".to_string(),
        "    case \"$name\" in".to_string(),
        "      .*|~\\$*|*.tmp|*.part|*.crdownload|*.TMP|*.PART|*.CRDOWNLOAD) continue ;;".to_string(),
        "    esac".to_string(),
        "    count=$((count + 1))".to_string(),
        "  done".to_string(),
        "}".to_string(),
    ];
    for dir in watch_dirs {
        let escaped = dir.to_string_lossy().replace('\'', "'\\''");
        lines.push(format!("check_dir '{escaped}'"));
    }
    lines.push("if [ \"$count\" -ge 1 ]; then".to_string());
    lines.push("  echo \"HAS_NEW_FILES:$count\"".to_string());
    lines.push("  exit 0".to_string());
    lines.push("fi".to_string());
    lines.push("echo \"NO_NEW_FILES\"".to_string());
    lines.push("exit 1".to_string());
    lines.join("\n") + "\n"
}

fn build_precheck_command(script_path: &Path) -> String {
    let path_str = script_path.to_string_lossy();
    #[cfg(windows)]
    {
        format!("powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"{path_str}\"")
    }
    #[cfg(not(windows))]
    {
        format!("sh \"{path_str}\"")
    }
}

fn write_precheck_script(
    app_config_dir: &Path,
    workspace_path: &str,
    watch_dirs: &[PathBuf],
) -> Result<(PathBuf, String), String> {
    let dir = autopilot_dir(app_config_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("创建预检脚本目录失败: {e}"))?;
    let script_path = precheck_script_path(app_config_dir, workspace_path);
    #[cfg(windows)]
    let script_content = build_ps1_script(watch_dirs);
    #[cfg(not(windows))]
    let script_content = build_sh_script(watch_dirs);
    atomic_write_string(&script_path, &script_content)
        .map_err(|e| format!("写入预检脚本失败: {e}"))?;
    let command = build_precheck_command(&script_path);
    Ok((script_path, command))
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let prefix: String = text.chars().take(max_chars).collect();
    format!("{prefix}…")
}

pub fn build_autopilot_prompt(
    workspace_path: &str,
    workspace_name: &str,
    watch_dirs: &[PathBuf],
    app_config_dir: &Path,
    include_global_inbox: bool,
) -> String {
    let persona_path = app_config_dir.join("persona_profile.json");
    let drafts_path = Path::new(workspace_path).join(".loomtree").join("inbox_drafts.json");
    let global_note = if include_global_inbox {
        format!(
            "若文件来自全局收件箱，请匹配最相关项目（如无法判断则写入 `{}` 并在 confidence 标 \"low\"）。",
            drafts_path.display()
        )
    } else {
        "本次仅监控当前项目自带收件箱，sourceScope 统一填 \"project\"。".to_string()
    };

    let dirs_list = watch_dirs
        .iter()
        .enumerate()
        .map(|(i, p)| format!("  {}. {}", i + 1, p.display()))
        .collect::<Vec<_>>()
        .join("\n");

    format!(
        "你是 LoomTree 后台无人值守收件箱整理助手，仅处理项目「{workspace_name}」的待审草稿预处理，不要打扰任何用户 Bot 主会话。\n\
工作区根目录：{workspace_path}\n\
待扫描收件箱目录（仅扫顶层文件，忽略 `.` / `~$` 开头与 `.tmp`/`.part`/`.crdownload` 临时文件）：\n\
{dirs_list}\n\
个人口径档案（若存在且 enabled=true，务必遵守其中禁用词、工作法与汇报风格）：{}\n\
\n\
请严格按以下 5 步执行：\n\
1. 若所有收件箱顶层都没有新文件，直接输出「无新文件」并结束，不修改任何文件。\n\
2. 逐个读取新文件并计算 SHA-256，核对对应收件箱 `.processed/.index.json` 去重；无论是否重复或匹配到节点，处理完一律把原文件移入对应收件箱 `.processed/` 留底并更新 `.index.json`，严禁把原文件复制进 `nodes/<id>/`。\n\
3. 阅读项目 `workspace.json` 与相关 `nodes/*/meta.yaml`；若为图片或扫描 PDF 无法直接提取文本，设 `needsVision: true` 并留简短摘要提醒人工转交。\n\
4. 采用「减法优先、原位合稿」方式生成建议结论：直接把新细节融合进最新状态并删除过期旧口径，禁止写“由旧口径改为新口径”的对比句。\n\
5. 仅以 UTF-8 无 BOM 原子追加写入待审草稿数组到 `{}`（{global_note}）。每条草稿须包含 camelCase 字段：`id`, `sourceScope`, `sourceFileName`, `processedFilePath`, `fileKind`, `fileSha256`, `needsVision`, `targetWorkspacePath`, `targetWorkspaceName`, `targetNodeId`, `targetNodeTitle`, `confidence`, `synthesisMode`（固定 \"ai\"）, `changeSummary`, `proposedSummary`, `proposedPinnedFacts`, `extractedPreview`, `status`（固定 \"pending\"）, `createdAt`。\n\
硬性红线：严禁直接修改任何 `nodes/<id>/meta.yaml`，所有变更必须停留在待审草稿区等待用户确认采纳。",
        persona_path.display(),
        drafts_path.display()
    )
}

fn parse_orca_error(stdout: &str, stderr: &str, prefix: &str) -> String {
    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(stdout) {
        if let Some(msg) = parsed
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return format!("{prefix}: {msg}");
        }
    }
    let detail = if !stderr.trim().is_empty() {
        stderr.trim()
    } else {
        stdout.trim()
    };
    if detail.is_empty() {
        prefix.to_string()
    } else {
        format!("{prefix}: {}", truncate_chars(detail, 240))
    }
}

fn parse_automations_list_json(
    stdout: &str,
) -> Result<HashMap<String, OrcaAutomationEntry>, String> {
    let parsed: serde_json::Value =
        serde_json::from_str(stdout).map_err(|e| format!("解析 Orca 托管列表失败: {e}"))?;
    if parsed.get("ok").and_then(|v| v.as_bool()) == Some(false) {
        return Err(parse_orca_error(stdout, "", "读取 Orca 托管列表失败"));
    }
    let result = parsed.get("result").unwrap_or(&parsed);
    let mut usage_status_map: HashMap<String, String> = HashMap::new();
    if let Some(items) = result.get("items").and_then(|v| v.as_array()) {
        for item in items {
            let Some(aid) = item.get("automationId").and_then(|v| v.as_str()) else {
                continue;
            };
            if let Some(status) = item
                .get("usageSummary")
                .and_then(|u| u.get("lastRunStatus"))
                .and_then(|v| v.as_str())
            {
                usage_status_map.insert(aid.to_string(), status.to_string());
            }
        }
    }
    let mut map = HashMap::new();
    if let Some(arr) = result.get("automations").and_then(|v| v.as_array()) {
        for item in arr {
            let Some(id) = item.get("id").and_then(|v| v.as_str()).map(str::trim) else {
                continue;
            };
            if id.is_empty() {
                continue;
            }
            let entry = OrcaAutomationEntry {
                enabled: item.get("enabled").and_then(|v| v.as_bool()).unwrap_or(false),
                agent_id: item
                    .get("agentId")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty()),
                rrule: item
                    .get("rrule")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty()),
                next_run_at: item.get("nextRunAt").and_then(|v| v.as_i64()),
                last_run_at: item.get("lastRunAt").and_then(|v| v.as_i64()),
                last_run_status: usage_status_map.get(id).cloned(),
            };
            map.insert(id.to_string(), entry);
        }
    }
    Ok(map)
}

fn parse_automation_runs_json(stdout: &str) -> Result<Vec<AutopilotRunItem>, String> {
    let parsed: serde_json::Value =
        serde_json::from_str(stdout).map_err(|e| format!("解析运行历史失败: {e}"))?;
    if parsed.get("ok").and_then(|v| v.as_bool()) == Some(false) {
        return Err(parse_orca_error(stdout, "", "读取运行历史失败"));
    }
    let Some(arr) = parsed
        .get("result")
        .and_then(|r| r.get("runs"))
        .and_then(|v| v.as_array())
    else {
        return Ok(Vec::new());
    };
    let mut runs = Vec::with_capacity(arr.len());
    for item in arr {
        let Some(id) = item.get("id").and_then(|v| v.as_str()) else {
            continue;
        };
        let status = item
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("unknown")
            .to_string();
        let trigger = item
            .get("trigger")
            .and_then(|v| v.as_str())
            .unwrap_or("scheduled")
            .to_string();
        let summary = item
            .get("outputSnapshot")
            .and_then(|o| o.get("content"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| truncate_chars(s, 140));
        let error = item
            .get("error")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.get("message").and_then(|m| m.as_str()).map(str::to_string))
            })
            .map(|s| truncate_chars(s.trim(), 160))
            .filter(|s| !s.is_empty());
        runs.push(AutopilotRunItem {
            id: id.to_string(),
            run_number: item.get("runNumber").and_then(|v| v.as_u64()),
            status,
            trigger,
            scheduled_for: item.get("scheduledFor").and_then(|v| v.as_i64()),
            started_at: item
                .get("startedAt")
                .and_then(|v| v.as_i64())
                .or_else(|| item.get("createdAt").and_then(|v| v.as_i64())),
            summary,
            error,
        });
    }
    Ok(runs)
}

fn extract_created_automation_id(stdout: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(stdout).ok()?;
    let result = parsed.get("result").unwrap_or(&parsed);
    result
        .get("automation")
        .and_then(|a| a.get("id"))
        .and_then(|v| v.as_str())
        .or_else(|| result.get("id").and_then(|v| v.as_str()))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn build_automation_name(workspace_name: &str, workspace_path: &str) -> String {
    let fallback = Path::new(workspace_path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("项目");
    let clean = workspace_name.trim();
    let label = if clean.is_empty() { fallback } else { clean };
    format!("LoomTree 收件托管 · {}", truncate_chars(label, 24))
}

fn query_orca_automations(
    cli_path: &Path,
) -> Result<HashMap<String, OrcaAutomationEntry>, String> {
    let out = run_orca_cli(cli_path, &["automations", "list", "--json"])
        .map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    if !out.status.success() {
        return Err(parse_orca_error(&stdout, &stderr, "查询 Orca 托管列表失败"));
    }
    parse_automations_list_json(&stdout)
}

fn query_orca_runs(cli_path: &Path, automation_id: &str) -> Vec<AutopilotRunItem> {
    let limit_str = RECENT_RUNS_LIMIT.to_string();
    let Ok(out) = run_orca_cli(
        cli_path,
        &[
            "automations",
            "runs",
            "--id",
            automation_id,
            "--limit",
            &limit_str,
            "--json",
        ],
    ) else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    parse_automation_runs_json(&stdout).unwrap_or_default()
}

pub fn get_inbox_autopilot_status(
    app_config_dir: &Path,
    workspace_path: &str,
    global_inbox_dir: Option<&str>,
    custom_orca_cli: Option<&str>,
) -> Result<InboxAutopilotStatus, String> {
    let ws_trimmed = workspace_path.trim().to_string();
    let state = load_state_file(app_config_dir);
    let key = normalize_path_key(&ws_trimmed);
    let record = state.records.get(&key).cloned();

    let watch_dirs = if let Some(ref rec) = record {
        collect_watch_dirs(
            &ws_trimmed,
            rec.include_global_inbox,
            rec.global_inbox_dir.as_deref().or(global_inbox_dir),
        )
    } else {
        collect_watch_dirs(&ws_trimmed, false, global_inbox_dir)
    };
    let pending_files = scan_pending_inbox_files(&watch_dirs);

    let cli_path = resolve_orca_cli_path(custom_orca_cli);
    let Some(cli) = cli_path else {
        let managed = record.map(|rec| ManagedAutopilotView {
            automation_id: rec.automation_id,
            automation_name: rec.automation_name,
            enabled: false,
            orphaned_in_orca: false,
            trigger_cron: rec.trigger_cron,
            orca_rrule: None,
            provider_agent: rec.provider_agent,
            include_global_inbox: rec.include_global_inbox,
            watch_dirs: rec.watch_dirs,
            script_path: rec.script_path,
            precheck_command: rec.precheck_command,
            precheck_timeout_secs: rec.precheck_timeout_secs,
            next_run_at: None,
            last_run_at: None,
            last_run_status: None,
            updated_at: rec.updated_at,
        });
        return Ok(InboxAutopilotStatus {
            orca_cli_available: false,
            orca_cli_path: None,
            orca_runtime_ready: false,
            diagnostic: Some("未检测到本机 Orca CLI，可在「设置 → Orca 同步」手动指定路径".to_string()),
            workspace_path: ws_trimmed,
            pending_files,
            managed,
            recent_runs: Vec::new(),
        });
    };

    let cli_str = cli.to_string_lossy().to_string();
    match query_orca_automations(&cli) {
        Ok(map) => {
            let (managed, recent_runs) = if let Some(rec) = record {
                if let Some(entry) = map.get(&rec.automation_id) {
                    let runs = query_orca_runs(&cli, &rec.automation_id);
                    (
                        Some(ManagedAutopilotView {
                            automation_id: rec.automation_id,
                            automation_name: rec.automation_name,
                            enabled: entry.enabled,
                            orphaned_in_orca: false,
                            trigger_cron: rec.trigger_cron,
                            orca_rrule: entry.rrule.clone(),
                            provider_agent: entry
                                .agent_id
                                .clone()
                                .unwrap_or(rec.provider_agent),
                            include_global_inbox: rec.include_global_inbox,
                            watch_dirs: rec.watch_dirs,
                            script_path: rec.script_path,
                            precheck_command: rec.precheck_command,
                            precheck_timeout_secs: rec.precheck_timeout_secs,
                            next_run_at: entry.next_run_at,
                            last_run_at: entry.last_run_at,
                            last_run_status: entry.last_run_status.clone(),
                            updated_at: rec.updated_at,
                        }),
                        runs,
                    )
                } else {
                    (
                        Some(ManagedAutopilotView {
                            automation_id: rec.automation_id,
                            automation_name: rec.automation_name,
                            enabled: false,
                            orphaned_in_orca: true,
                            trigger_cron: rec.trigger_cron,
                            orca_rrule: None,
                            provider_agent: rec.provider_agent,
                            include_global_inbox: rec.include_global_inbox,
                            watch_dirs: rec.watch_dirs,
                            script_path: rec.script_path,
                            precheck_command: rec.precheck_command,
                            precheck_timeout_secs: rec.precheck_timeout_secs,
                            next_run_at: None,
                            last_run_at: None,
                            last_run_status: None,
                            updated_at: rec.updated_at,
                        }),
                        Vec::new(),
                    )
                }
            } else {
                (None, Vec::new())
            };

            Ok(InboxAutopilotStatus {
                orca_cli_available: true,
                orca_cli_path: Some(cli_str),
                orca_runtime_ready: true,
                diagnostic: None,
                workspace_path: ws_trimmed,
                pending_files,
                managed,
                recent_runs,
            })
        }
        Err(err) => {
            let managed = record.map(|rec| ManagedAutopilotView {
                automation_id: rec.automation_id,
                automation_name: rec.automation_name,
                enabled: false,
                orphaned_in_orca: false,
                trigger_cron: rec.trigger_cron,
                orca_rrule: None,
                provider_agent: rec.provider_agent,
                include_global_inbox: rec.include_global_inbox,
                watch_dirs: rec.watch_dirs,
                script_path: rec.script_path,
                precheck_command: rec.precheck_command,
                precheck_timeout_secs: rec.precheck_timeout_secs,
                next_run_at: None,
                last_run_at: None,
                last_run_status: None,
                updated_at: rec.updated_at,
            });
            Ok(InboxAutopilotStatus {
                orca_cli_available: true,
                orca_cli_path: Some(cli_str),
                orca_runtime_ready: false,
                diagnostic: Some(format!("Orca 运行时暂不可用：{err}")),
                workspace_path: ws_trimmed,
                pending_files,
                managed,
                recent_runs: Vec::new(),
            })
        }
    }
}

pub fn upsert_inbox_autopilot(
    app_config_dir: &Path,
    input: UpsertAutopilotInput,
) -> Result<InboxAutopilotStatus, String> {
    let ws_path = input.workspace_path.trim().to_string();
    if ws_path.is_empty() || !Path::new(&ws_path).is_dir() {
        return Err("请先打开一个有效的本地项目工作区目录".to_string());
    }
    let trigger_cron = validate_trigger_cron(&input.trigger_cron)?;
    let timeout_secs = clamp_timeout(input.precheck_timeout_secs);
    let global_dir = input
        .global_inbox_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let include_global = input.include_global_inbox && global_dir.is_some();

    let cli_path = resolve_orca_cli_path(input.custom_orca_cli.as_deref())
        .ok_or_else(|| "未检测到本机 Orca CLI，无法注册后台托管任务".to_string())?;

    let provider_agent = match input
        .provider_agent
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(raw) => validate_provider_agent(raw)?,
        None => resolve_default_agent_id(&cli_path),
    };

    let ws_name = input
        .workspace_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            Path::new(&ws_path)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("项目")
                .to_string()
        });
    let automation_name = build_automation_name(&ws_name, &ws_path);

    let watch_dirs = collect_watch_dirs(&ws_path, include_global, global_dir.as_deref());
    let (script_path, precheck_command) =
        write_precheck_script(app_config_dir, &ws_path, &watch_dirs)?;
    let prompt = build_autopilot_prompt(
        &ws_path,
        &ws_name,
        &watch_dirs,
        app_config_dir,
        include_global,
    );

    let (_wt_id, wt_selector) = ensure_project_worktree(&cli_path, &ws_path)
        .map_err(|e| format!("在 Orca 注册项目目录失败：{e}"))?;

    let mut state = load_state_file(app_config_dir);
    let key = normalize_path_key(&ws_path);
    let existing_record = state.records.get(&key).cloned();
    let live_map = query_orca_automations(&cli_path)?;
    let live_entry = existing_record
        .as_ref()
        .and_then(|rec| live_map.get(&rec.automation_id))
        .cloned();

    let timeout_str = timeout_secs.to_string();
    let now = Utc::now().to_rfc3339();
    let mut created_at = existing_record
        .as_ref()
        .map(|r| r.created_at.clone())
        .unwrap_or_else(|| now.clone());

    let automation_id = if let (Some(rec), Some(live)) = (existing_record.as_ref(), live_entry) {
        let same_agent = live
            .agent_id
            .as_deref()
            .map(|a| a.eq_ignore_ascii_case(&provider_agent))
            .unwrap_or(true);
        if same_agent {
            let out = run_orca_cli(
                &cli_path,
                &[
                    "automations",
                    "edit",
                    "--id",
                    &rec.automation_id,
                    "--name",
                    &automation_name,
                    "--trigger",
                    &trigger_cron,
                    "--precheck",
                    &precheck_command,
                    "--precheck-timeout",
                    &timeout_str,
                    "--prompt",
                    &prompt,
                    "--json",
                ],
            )
            .map_err(|e| e.to_string())?;
            let stdout = String::from_utf8_lossy(&out.stdout).to_string();
            let stderr = String::from_utf8_lossy(&out.stderr).to_string();
            if !out.status.success() {
                return Err(parse_orca_error(&stdout, &stderr, "更新后台托管任务失败"));
            }
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&stdout) {
                if parsed.get("ok").and_then(|v| v.as_bool()) == Some(false) {
                    return Err(parse_orca_error(&stdout, &stderr, "更新后台托管任务失败"));
                }
            }
            rec.automation_id.clone()
        } else {
            // Orca 非 Bot 自动化任务更改 provider 时需删除后重建，并沿用原启停状态
            let _ = run_orca_cli(
                &cli_path,
                &["automations", "remove", "--id", &rec.automation_id, "--json"],
            );
            let enable_flag = if live.enabled { "--enabled" } else { "--disabled" };
            let out = run_orca_cli(
                &cli_path,
                &[
                    "automations",
                    "create",
                    "--name",
                    &automation_name,
                    "--trigger",
                    &trigger_cron,
                    "--provider",
                    &provider_agent,
                    "--workspace",
                    &wt_selector,
                    "--precheck",
                    &precheck_command,
                    "--precheck-timeout",
                    &timeout_str,
                    "--prompt",
                    &prompt,
                    enable_flag,
                    "--json",
                ],
            )
            .map_err(|e| e.to_string())?;
            let stdout = String::from_utf8_lossy(&out.stdout).to_string();
            let stderr = String::from_utf8_lossy(&out.stderr).to_string();
            if !out.status.success() {
                return Err(parse_orca_error(&stdout, &stderr, "重建后台托管任务失败"));
            }
            created_at = now.clone();
            extract_created_automation_id(&stdout)
                .ok_or_else(|| format!("重建托管任务成功但未返回任务 ID：{stdout}"))?
        }
    } else {
        let out = run_orca_cli(
            &cli_path,
            &[
                "automations",
                "create",
                "--name",
                &automation_name,
                "--trigger",
                &trigger_cron,
                "--provider",
                &provider_agent,
                "--workspace",
                &wt_selector,
                "--precheck",
                &precheck_command,
                "--precheck-timeout",
                &timeout_str,
                "--prompt",
                &prompt,
                "--enabled",
                "--json",
            ],
        )
        .map_err(|e| e.to_string())?;
        let stdout = String::from_utf8_lossy(&out.stdout).to_string();
        let stderr = String::from_utf8_lossy(&out.stderr).to_string();
        if !out.status.success() {
            return Err(parse_orca_error(&stdout, &stderr, "注册后台托管任务失败"));
        }
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&stdout) {
            if parsed.get("ok").and_then(|v| v.as_bool()) == Some(false) {
                return Err(parse_orca_error(&stdout, &stderr, "注册后台托管任务失败"));
            }
        }
        created_at = now.clone();
        extract_created_automation_id(&stdout)
            .ok_or_else(|| format!("创建托管任务成功但未返回任务 ID：{stdout}"))?
    };

    let record = ManagedAutopilotRecord {
        workspace_path: ws_path.clone(),
        workspace_name: ws_name,
        automation_id,
        automation_name,
        trigger_cron,
        provider_agent,
        include_global_inbox: include_global,
        global_inbox_dir: global_dir.clone(),
        watch_dirs: watch_dirs
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect(),
        script_path: script_path.to_string_lossy().to_string(),
        precheck_command,
        precheck_timeout_secs: timeout_secs,
        created_at,
        updated_at: now,
    };
    state.records.insert(key, record);
    save_state_file(app_config_dir, &state)?;

    get_inbox_autopilot_status(
        app_config_dir,
        &ws_path,
        global_dir.as_deref(),
        input.custom_orca_cli.as_deref(),
    )
}

pub fn toggle_inbox_autopilot(
    app_config_dir: &Path,
    workspace_path: &str,
    enabled: bool,
    global_inbox_dir: Option<&str>,
    custom_orca_cli: Option<&str>,
) -> Result<InboxAutopilotStatus, String> {
    let ws_path = workspace_path.trim();
    let state = load_state_file(app_config_dir);
    let key = normalize_path_key(ws_path);
    let rec = state
        .records
        .get(&key)
        .ok_or_else(|| "当前项目尚未注册后台托管任务".to_string())?;
    let cli_path = resolve_orca_cli_path(custom_orca_cli)
        .ok_or_else(|| "未检测到本机 Orca CLI".to_string())?;
    let flag = if enabled { "--enabled" } else { "--disabled" };
    let out = run_orca_cli(
        &cli_path,
        &["automations", "edit", "--id", &rec.automation_id, flag, "--json"],
    )
    .map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    if !out.status.success() {
        return Err(parse_orca_error(&stdout, &stderr, "切换后台托管状态失败"));
    }
    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&stdout) {
        if parsed.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            return Err(parse_orca_error(&stdout, &stderr, "切换后台托管状态失败"));
        }
    }
    get_inbox_autopilot_status(app_config_dir, ws_path, global_inbox_dir, custom_orca_cli)
}

pub fn remove_inbox_autopilot(
    app_config_dir: &Path,
    workspace_path: &str,
    global_inbox_dir: Option<&str>,
    custom_orca_cli: Option<&str>,
) -> Result<InboxAutopilotStatus, String> {
    let ws_path = workspace_path.trim();
    let mut state = load_state_file(app_config_dir);
    let key = normalize_path_key(ws_path);
    if let Some(rec) = state.records.remove(&key) {
        if let Some(cli_path) = resolve_orca_cli_path(custom_orca_cli) {
            if let Ok(live) = query_orca_automations(&cli_path) {
                if live.contains_key(&rec.automation_id) {
                    let out = run_orca_cli(
                        &cli_path,
                        &["automations", "remove", "--id", &rec.automation_id, "--json"],
                    )
                    .map_err(|e| e.to_string())?;
                    if !out.status.success() {
                        let stdout = String::from_utf8_lossy(&out.stdout);
                        let stderr = String::from_utf8_lossy(&out.stderr);
                        return Err(parse_orca_error(&stdout, &stderr, "从 Orca 移除托管任务失败"));
                    }
                }
            }
        }
        let script = PathBuf::from(&rec.script_path);
        if script.is_file() {
            let _ = fs::remove_file(script);
        }
        save_state_file(app_config_dir, &state)?;
    }
    get_inbox_autopilot_status(app_config_dir, ws_path, global_inbox_dir, custom_orca_cli)
}

fn execute_precheck_script(script_path: &Path) -> Result<(i32, String, String, u64), String> {
    let started = Instant::now();
    #[cfg(windows)]
    let mut cmd = {
        let mut c = Command::new("powershell");
        c.args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(script_path);
        c.creation_flags(CREATE_NO_WINDOW);
        c
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let mut c = Command::new("sh");
        c.arg(script_path);
        c
    };

    let output = cmd
        .output()
        .map_err(|e| format!("执行预检脚本失败: {e}"))?;
    let elapsed_ms = started.elapsed().as_millis() as u64;
    let exit_code = output.status.code().unwrap_or(-1);
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Ok((exit_code, stdout, stderr, elapsed_ms))
}

pub fn test_inbox_precheck(
    app_config_dir: &Path,
    workspace_path: &str,
    include_global_inbox: bool,
    global_inbox_dir: Option<&str>,
) -> Result<PrecheckTestResult, String> {
    let ws_path = workspace_path.trim();
    if ws_path.is_empty() {
        return Err("请先打开一个本地项目工作区".to_string());
    }
    let watch_dirs = collect_watch_dirs(ws_path, include_global_inbox, global_inbox_dir);
    let pending_files = scan_pending_inbox_files(&watch_dirs);
    let (script_path, command_preview) =
        write_precheck_script(app_config_dir, ws_path, &watch_dirs)?;
    let (exit_code, stdout, stderr, duration_ms) = execute_precheck_script(&script_path)?;
    Ok(PrecheckTestResult {
        would_trigger: exit_code == 0,
        exit_code,
        pending_files,
        watch_dirs: watch_dirs
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect(),
        duration_ms,
        command_preview,
        stdout,
        stderr,
    })
}

pub fn trigger_inbox_autopilot_now(
    app_config_dir: &Path,
    workspace_path: &str,
    global_inbox_dir: Option<&str>,
    custom_orca_cli: Option<&str>,
) -> Result<InboxAutopilotStatus, String> {
    let ws_path = workspace_path.trim();
    let state = load_state_file(app_config_dir);
    let key = normalize_path_key(ws_path);
    let rec = state
        .records
        .get(&key)
        .ok_or_else(|| "当前项目尚未注册后台托管任务".to_string())?;
    let cli_path = resolve_orca_cli_path(custom_orca_cli)
        .ok_or_else(|| "未检测到本机 Orca CLI".to_string())?;
    let out = run_orca_cli(
        &cli_path,
        &["automations", "run", "--id", &rec.automation_id, "--json"],
    )
    .map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    if !out.status.success() {
        return Err(parse_orca_error(&stdout, &stderr, "立即试跑后台托管任务失败"));
    }
    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&stdout) {
        if parsed.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            return Err(parse_orca_error(&stdout, &stderr, "立即试跑后台托管任务失败"));
        }
    }
    get_inbox_autopilot_status(app_config_dir, ws_path, global_inbox_dir, custom_orca_cli)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(prefix: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("{prefix}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn validate_trigger_cron_and_agent_rules() {
        assert_eq!(validate_trigger_cron("*/30 * * * *").unwrap(), "*/30 * * * *");
        assert_eq!(validate_trigger_cron("0 9-19 * * 1-5").unwrap(), "0 9-19 * * 1-5");
        assert_eq!(validate_trigger_cron("Daily").unwrap(), "daily");
        assert!(validate_trigger_cron("").is_err());
        assert!(validate_trigger_cron("*/5 * * *").is_err());
        assert!(validate_trigger_cron("*/5 * * * *; calc").is_err());

        assert_eq!(validate_provider_agent("antigravity").unwrap(), "antigravity");
        assert_eq!(validate_provider_agent("codex_cli-1").unwrap(), "codex_cli-1");
        assert!(validate_provider_agent("").is_err());
        assert!(validate_provider_agent("bad agent!").is_err());
    }

    #[test]
    fn precheck_script_real_execution_zero_token_skip_and_trigger() {
        let root = make_temp_dir("loomtree_precheck_test");
        let app_cfg = root.join("app_cfg");
        let ws = root.join("中文项目工作区");
        let proj_inbox = ws.join("inbox");
        let proj_processed = proj_inbox.join(".processed");
        let global_inbox = root.join("全局收件箱");
        fs::create_dir_all(&proj_processed).unwrap();
        fs::create_dir_all(&global_inbox).unwrap();

        let ws_str = ws.to_string_lossy().to_string();
        let global_str = global_inbox.to_string_lossy().to_string();

        // 1) 空收件箱 -> exit 1（零 Token 跳过）
        let r1 = test_inbox_precheck(&app_cfg, &ws_str, true, Some(&global_str)).unwrap();
        assert!(!r1.would_trigger);
        assert_eq!(r1.exit_code, 1);
        assert!(r1.stdout.contains("NO_NEW_FILES"));
        assert!(r1.pending_files.is_empty());

        // 2) 仅 .processed/旧文件、隐藏文件、锁文件、临时文件 -> 仍 exit 1
        fs::write(proj_processed.join("old.md"), "done").unwrap();
        fs::write(proj_inbox.join(".gitkeep"), "").unwrap();
        fs::write(proj_inbox.join("~$draft.docx"), "lock").unwrap();
        fs::write(proj_inbox.join("download.tmp"), "tmp").unwrap();
        fs::write(proj_inbox.join("upload.part"), "part").unwrap();
        let r2 = test_inbox_precheck(&app_cfg, &ws_str, true, Some(&global_str)).unwrap();
        assert!(!r2.would_trigger);
        assert_eq!(r2.exit_code, 1);
        assert!(r2.pending_files.is_empty());

        // 3) 放入真实新文件 -> exit 0 放行
        fs::write(proj_inbox.join("会议纪要.md"), "新结论").unwrap();
        let r3 = test_inbox_precheck(&app_cfg, &ws_str, false, Some(&global_str)).unwrap();
        assert!(r3.would_trigger);
        assert_eq!(r3.exit_code, 0);
        assert!(r3.stdout.contains("HAS_NEW_FILES:1"));
        assert_eq!(r3.pending_files.len(), 1);

        // 4) 项目收件箱清空，仅全局收件箱有新文件 -> 开启全局时 exit 0，关闭时 exit 1
        fs::remove_file(proj_inbox.join("会议纪要.md")).unwrap();
        fs::write(global_inbox.join("需求说明.txt"), "待归档").unwrap();
        let r4_off = test_inbox_precheck(&app_cfg, &ws_str, false, Some(&global_str)).unwrap();
        assert!(!r4_off.would_trigger);
        let r4_on = test_inbox_precheck(&app_cfg, &ws_str, true, Some(&global_str)).unwrap();
        assert!(r4_on.would_trigger);
        assert!(r4_on.stdout.contains("HAS_NEW_FILES:1"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn parse_orca_automations_list_and_runs_with_skipped_precheck() {
        let list_json = r#"{
          "ok": true,
          "result": {
            "automations": [
              {
                "id": "auto-1",
                "enabled": true,
                "agentId": "antigravity",
                "rrule": "FREQ=HOURLY;BYMINUTE=0,30",
                "nextRunAt": 1798300000000,
                "lastRunAt": 1798298200000
              }
            ],
            "items": [
              {
                "automationId": "auto-1",
                "usageSummary": {
                  "lastRunStatus": "skipped_precheck"
                }
              }
            ]
          }
        }"#;
        let map = parse_automations_list_json(list_json).unwrap();
        let entry = map.get("auto-1").unwrap();
        assert!(entry.enabled);
        assert_eq!(entry.agent_id.as_deref(), Some("antigravity"));
        assert_eq!(entry.last_run_status.as_deref(), Some("skipped_precheck"));

        let runs_json = r#"{
          "ok": true,
          "result": {
            "runs": [
              {
                "id": "run-1",
                "runNumber": 4,
                "status": "skipped_precheck",
                "trigger": "scheduled",
                "scheduledFor": 1798298200000,
                "createdAt": 1798298200100,
                "outputSnapshot": null,
                "error": null
              },
              {
                "id": "run-2",
                "runNumber": 3,
                "status": "completed",
                "trigger": "manual",
                "startedAt": 1798296400000,
                "outputSnapshot": { "content": "已生成 1 份待审草稿" },
                "error": null
              }
            ]
          }
        }"#;
        let runs = parse_automation_runs_json(runs_json).unwrap();
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[0].status, "skipped_precheck");
        assert_eq!(runs[1].summary.as_deref(), Some("已生成 1 份待审草稿"));
    }

    #[test]
    fn autopilot_registry_save_load_and_remove_roundtrip() {
        let root = make_temp_dir("loomtree_autopilot_store");
        let mut state = AutopilotStateFile::default();
        let ws = "D:\\Projects\\Demo";
        let key = normalize_path_key(ws);
        state.records.insert(
            key.clone(),
            ManagedAutopilotRecord {
                workspace_path: ws.to_string(),
                workspace_name: "Demo".to_string(),
                automation_id: "auto-demo".to_string(),
                automation_name: "LoomTree 收件托管 · Demo".to_string(),
                trigger_cron: "*/30 * * * *".to_string(),
                provider_agent: "antigravity".to_string(),
                include_global_inbox: false,
                global_inbox_dir: None,
                watch_dirs: vec!["D:\\Projects\\Demo\\inbox".to_string()],
                script_path: "precheck_demo.ps1".to_string(),
                precheck_command: "powershell -File precheck_demo.ps1".to_string(),
                precheck_timeout_secs: 30,
                created_at: "2026-12-26T00:00:00Z".to_string(),
                updated_at: "2026-12-26T00:00:00Z".to_string(),
            },
        );
        save_state_file(&root, &state).unwrap();

        let loaded = load_state_file(&root);
        assert_eq!(loaded.records.get(&key).unwrap().automation_id, "auto-demo");

        let mut next = loaded;
        next.records.remove(&key);
        save_state_file(&root, &next).unwrap();
        assert!(load_state_file(&root).records.is_empty());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn build_autopilot_prompt_contains_draft_contract_and_no_private_paths() {
        let cfg = PathBuf::from("/tmp/app_config");
        let ws = "/tmp/demo_ws";
        let dirs = collect_watch_dirs(ws, false, None);
        let prompt = build_autopilot_prompt(ws, "示例项目", &dirs, &cfg, false);
        assert!(prompt.contains(".processed/.index.json"));
        assert!(prompt.contains("inbox_drafts.json"));
        assert!(prompt.contains("严禁直接修改任何 `nodes/<id>/meta.yaml`"));
        assert!(prompt.contains("synthesisMode"));
        assert!(prompt.contains("减法优先"));
        assert!(!prompt.contains("C:\\Users\\"));
        assert!(!prompt.contains("sk-"));
    }
}
