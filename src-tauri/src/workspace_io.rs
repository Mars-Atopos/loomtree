use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use thiserror::Error;

/// 单文件最大预览上限（2 MB），避免超大 CSV/日志导致前端卡死
const MAX_ARTIFACT_PREVIEW_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Error)]
pub enum IoError {
    #[error("工作区路径不存在或不是目录: {0}")]
    InvalidWorkspace(String),
    #[error("非法文件路径访问: {0}")]
    InvalidPath(String),
    #[error("非法输入: {0}")]
    InvalidInput(String),
    #[error("节点已存在: {0}")]
    Conflict(String),
    #[error("YAML 序列化或解析失败: {0}")]
    Yaml(String),
    #[error("外部同步执行失败: {0}")]
    Sync(String),
    #[error("文件读写失败: {0}")]
    Fs(#[from] std::io::Error),
    #[error("JSON 序列化失败: {0}")]
    Json(#[from] serde_json::Error),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePhase {
    pub id: String,
    pub code: String,
    pub title: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default)]
    pub order: u32,
    #[serde(default)]
    pub upstream_phase_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceConfig {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub goal: String,
    #[serde(default)]
    pub global_anchor: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub phases: Vec<WorkspacePhase>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overview_node_id: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactRef {
    pub file_name: String,
    #[serde(rename = "type")]
    pub artifact_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowNodeMeta {
    pub id: String,
    pub title: String,
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase_id: Option<String>,
    #[serde(default)]
    pub upstream_ids: Vec<String>,
    #[serde(default)]
    pub is_merged_group: bool,
    #[serde(default)]
    pub merged_child_ids: Vec<String>,
    #[serde(default)]
    pub distilled_summary: String,
    #[serde(default)]
    pub artifacts: Vec<ArtifactRef>,
    #[serde(default)]
    pub pinned_facts: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocker_reason: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<String>,
}

fn default_status() -> String {
    "UNSTARTED".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Position {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewportState {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeLayoutEntry {
    pub position: Position,
    #[serde(default)]
    pub is_expanded: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLayoutState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub viewport: Option<ViewportState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout_direction: Option<String>,
    #[serde(default)]
    pub nodes: HashMap<String, NodeLayoutEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceWarning {
    pub path: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSnapshot {
    pub root_path: String,
    pub config: WorkspaceConfig,
    pub roadmap_md: String,
    pub todos_md: String,
    pub knowledge_board_md: String,
    pub nodes: Vec<WorkflowNodeMeta>,
    pub layout: WorkspaceLayoutState,
    pub warnings: Vec<WorkspaceWarning>,
    pub loaded_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactContent {
    pub node_id: String,
    pub file_name: String,
    #[serde(rename = "type")]
    pub artifact_type: String,
    pub content: String,
    pub truncated: bool,
    pub size_bytes: u64,
    pub updated_at: String,
}

/// 推断产物类型（与 SPEC §5.1 对齐）
pub fn infer_artifact_type(file_name: &str) -> &'static str {
    let ext = Path::new(file_name)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    match ext.as_str() {
        "md" | "markdown" => "markdown",
        "sql" => "sql",
        "csv" | "tsv" => "data_table",
        "json" | "yaml" | "yml" | "py" | "ts" | "tsx" | "js" | "jsx" | "rs" | "sh" | "ps1" => {
            "code"
        }
        _ => "other",
    }
}

/// 原子写入文本文件：先写同目录临时文件再 rename 替换，避免半写读取
pub fn atomic_write_string(target_path: &Path, content: &str) -> Result<(), IoError> {
    if let Some(parent) = target_path.parent() {
        fs::create_dir_all(parent)?;
    }

    let file_name = target_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("tmp");
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_path = target_path.with_file_name(format!(".{file_name}.{nanos}.tmp"));

    fs::write(&tmp_path, content.as_bytes())?;

    // Windows 上目标文件已存在时，std::fs::rename 可能因覆盖限制失败，先尝试 rename 再回退处理
    if let Err(err) = fs::rename(&tmp_path, target_path) {
        if target_path.exists() {
            let _ = fs::remove_file(target_path);
            fs::rename(&tmp_path, target_path).map_err(|e| {
                let _ = fs::remove_file(&tmp_path);
                IoError::Fs(e)
            })?;
        } else {
            let _ = fs::remove_file(&tmp_path);
            return Err(IoError::Fs(err));
        }
    }

    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedProjectRecord {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alias_name: Option<String>,
    #[serde(default)]
    pub added_at: String,
    #[serde(default)]
    pub last_opened_at: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_workspace_path: Option<String>,
    #[serde(default)]
    pub projects: Vec<SavedProjectRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedProjectSummary {
    pub path: String,
    pub name: String,
    pub goal: String,
    pub exists: bool,
    pub has_workspace_json: bool,
    pub phase_count: usize,
    pub node_count: usize,
    pub done_node_count: usize,
    pub pending_sync_count: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bound_project_session_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bound_bot_session_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bound_bot_target: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_synced_at: Option<String>,
    pub last_opened_at: String,
    pub is_current: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateWorkspaceInput {
    pub target_dir: String,
    pub name: String,
    #[serde(default)]
    pub goal: String,
    #[serde(default)]
    pub global_anchor: String,
    #[serde(default)]
    pub first_phase_title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalOrcaBotInfo {
    pub id: String,
    pub name: String,
    pub agent: String,
    pub paused: bool,
    pub chat_count: usize,
}

/// 读取用户配置目录中的 app_state.json
pub fn load_app_state(state_file: &Path) -> AppState {
    match fs::read_to_string(state_file) {
        Ok(raw) => serde_json::from_str::<AppState>(strip_utf8_bom(&raw)).unwrap_or_default(),
        Err(_) => AppState::default(),
    }
}

fn save_app_state(state_file: &Path, state: &AppState) -> Result<(), IoError> {
    let json = serde_json::to_string_pretty(state)?;
    atomic_write_string(state_file, &json)
}

fn upsert_project_record(state: &mut AppState, workspace_path: &str, update_opened_at: bool) -> bool {
    let trimmed = workspace_path.trim();
    if trimmed.is_empty() {
        return false;
    }
    let key = normalize_dir_key(trimmed);
    let now = Utc::now().to_rfc3339();
    if let Some(existing) = state
        .projects
        .iter_mut()
        .find(|p| normalize_dir_key(&p.path) == key)
    {
        existing.path = trimmed.to_string();
        if existing.added_at.trim().is_empty() {
            existing.added_at = now.clone();
        }
        if update_opened_at || existing.last_opened_at.trim().is_empty() {
            existing.last_opened_at = now;
        }
        return false;
    }
    state.projects.push(SavedProjectRecord {
        path: trimmed.to_string(),
        alias_name: None,
        added_at: now.clone(),
        last_opened_at: now,
    });
    true
}

/// 原子保存上次打开的工作区路径到 app_state.json，并保留/去重已注册项目列表
pub fn save_last_workspace_path(state_file: &Path, workspace_path: &str) -> Result<(), IoError> {
    let trimmed = workspace_path.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    let mut state = load_app_state(state_file);
    state.last_workspace_path = Some(trimmed.to_string());
    upsert_project_record(&mut state, trimmed, true);
    save_app_state(state_file, &state)
}

fn count_workspace_nodes_summary(root_path: &Path, overview_node_id: Option<&str>) -> (usize, usize) {
    let nodes_dir = root_path.join("nodes");
    if !nodes_dir.is_dir() {
        return (0, 0);
    }
    let mut total = 0usize;
    let mut done = 0usize;
    let Ok(entries) = fs::read_dir(&nodes_dir) else {
        return (0, 0);
    };
    for entry in entries.flatten() {
        let node_dir = entry.path();
        if !node_dir.is_dir() {
            continue;
        }
        let folder_name = node_dir
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or_default();
        if folder_name.starts_with('.') {
            continue;
        }
        let meta_path = node_dir.join("meta.yaml");
        if !meta_path.is_file() {
            continue;
        }
        let Ok(raw_yaml) = fs::read_to_string(&meta_path) else {
            continue;
        };
        let Ok(meta) = serde_yaml_ng::from_str::<WorkflowNodeMeta>(strip_utf8_bom(&raw_yaml)) else {
            continue;
        };
        let resolved_id = if meta.id.trim().is_empty() {
            folder_name
        } else {
            meta.id.trim()
        };
        if overview_node_id.is_some_and(|oid| oid == resolved_id) {
            continue;
        }
        total += 1;
        if meta.status.trim().eq_ignore_ascii_case("DONE") {
            done += 1;
        }
    }
    (total, done)
}

fn build_saved_project_summary(
    record: &SavedProjectRecord,
    current_key: Option<&str>,
) -> SavedProjectSummary {
    let root_path = PathBuf::from(&record.path);
    let exists = root_path.is_dir();
    let ws_json = root_path.join("workspace.json");
    let has_workspace_json = exists && ws_json.is_file();

    let fallback_name = record
        .alias_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| {
            root_path
                .file_name()
                .and_then(|s| s.to_str())
                .map(|s| s.to_string())
        })
        .unwrap_or_else(|| record.path.clone());

    let (name, goal, phase_count, overview_node_id) = if has_workspace_json {
        match fs::read_to_string(&ws_json)
            .ok()
            .and_then(|raw| serde_json::from_str::<WorkspaceConfig>(strip_utf8_bom(&raw)).ok())
        {
            Some(cfg) => (
                if cfg.name.trim().is_empty() {
                    fallback_name
                } else {
                    cfg.name
                },
                cfg.goal,
                cfg.phases.len(),
                cfg.overview_node_id,
            ),
            None => (fallback_name, String::new(), 0, None),
        }
    } else {
        (fallback_name, String::new(), 0, None)
    };

    let (node_count, done_node_count) = if exists {
        count_workspace_nodes_summary(&root_path, overview_node_id.as_deref())
    } else {
        (0, 0)
    };

    let (
        pending_sync_count,
        bound_project_session_title,
        bound_bot_session_title,
        bound_bot_target,
        last_synced_at,
    ) = if exists {
        let cursor = read_sync_cursor(&root_path);
        let entries = read_change_log(&root_path);
        let pending = entries
            .iter()
            .filter(|e| e.seq > cursor.last_synced_seq)
            .count();
        (
            pending,
            cursor.project_session_title,
            cursor.bot_session_title,
            cursor.bot_session_target,
            cursor.last_synced_at,
        )
    } else {
        (0, None, None, None, None)
    };

    let is_current = current_key
        .map(|ck| normalize_dir_key(&record.path) == ck)
        .unwrap_or(false);

    SavedProjectSummary {
        path: record.path.clone(),
        name,
        goal,
        exists,
        has_workspace_json,
        phase_count,
        node_count,
        done_node_count,
        pending_sync_count,
        bound_project_session_title,
        bound_bot_session_title,
        bound_bot_target,
        last_synced_at,
        last_opened_at: record.last_opened_at.clone(),
        is_current,
    }
}

fn build_project_summaries(
    state: &AppState,
    current_workspace_path: Option<&str>,
) -> Vec<SavedProjectSummary> {
    let current_key = current_workspace_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(normalize_dir_key);
    let mut items: Vec<SavedProjectSummary> = state
        .projects
        .iter()
        .map(|rec| build_saved_project_summary(rec, current_key.as_deref()))
        .collect();
    items.sort_by(|a, b| {
        b.is_current
            .cmp(&a.is_current)
            .then_with(|| b.last_opened_at.cmp(&a.last_opened_at))
    });
    items
}

/// 列出已保存的所有项目摘要（兼容旧版单字段 app_state.json，自动补录 lastWorkspacePath 与当前打开项目）
pub fn list_saved_projects(
    state_file: &Path,
    current_workspace_path: Option<&str>,
) -> Vec<SavedProjectSummary> {
    let mut state = load_app_state(state_file);
    let mut dirty = false;

    if let Some(last) = state.last_workspace_path.clone() {
        if Path::new(&last).is_dir() && upsert_project_record(&mut state, &last, false) {
            dirty = true;
        }
    }
    if let Some(cur) = current_workspace_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if Path::new(cur).is_dir() && upsert_project_record(&mut state, cur, false) {
            dirty = true;
        }
    }

    if dirty {
        let _ = save_app_state(state_file, &state);
    }

    build_project_summaries(&state, current_workspace_path)
}

/// 将已有工作区路径登记到已保存项目列表
pub fn register_saved_project(
    state_file: &Path,
    workspace_path: &str,
) -> Result<Vec<SavedProjectSummary>, IoError> {
    let trimmed = workspace_path.trim();
    if trimmed.is_empty() || !Path::new(trimmed).is_dir() {
        return Err(IoError::InvalidWorkspace(workspace_path.to_string()));
    }
    let mut state = load_app_state(state_file);
    upsert_project_record(&mut state, trimmed, true);
    state.last_workspace_path = Some(trimmed.to_string());
    save_app_state(state_file, &state)?;
    Ok(build_project_summaries(&state, Some(trimmed)))
}

/// 从项目列表中移除记录（仅修改 app_state.json，绝不删除磁盘目录或任何文件）
pub fn remove_saved_project(
    state_file: &Path,
    workspace_path: &str,
    current_workspace_path: Option<&str>,
) -> Result<Vec<SavedProjectSummary>, IoError> {
    let target_key = normalize_dir_key(workspace_path);
    let mut state = load_app_state(state_file);
    state
        .projects
        .retain(|p| normalize_dir_key(&p.path) != target_key);
    if state
        .last_workspace_path
        .as_deref()
        .is_some_and(|p| normalize_dir_key(p) == target_key)
    {
        state.last_workspace_path = state.projects.first().map(|p| p.path.clone());
    }
    save_app_state(state_file, &state)?;
    Ok(build_project_summaries(&state, current_workspace_path))
}

/// 在指定空目录初始化标准 LoomTree 空白工作区并注册到项目列表（绝不覆盖已有 workspace.json）
pub fn create_new_workspace(
    state_file: &Path,
    input: CreateWorkspaceInput,
) -> Result<String, IoError> {
    let target_dir = input.target_dir.trim();
    let name = input.name.trim();
    if target_dir.is_empty() {
        return Err(IoError::InvalidInput("项目文件夹路径不能为空".to_string()));
    }
    if name.is_empty() {
        return Err(IoError::InvalidInput("项目名称不能为空".to_string()));
    }

    let root = PathBuf::from(target_dir);
    let ws_json_path = root.join("workspace.json");
    if ws_json_path.exists() {
        return Err(IoError::InvalidInput(
            "该目录已存在 workspace.json，请改用「打开已有文件夹」或更换空目录".to_string(),
        ));
    }

    fs::create_dir_all(root.join("nodes"))?;

    let now = Utc::now().to_rfc3339();
    let ws_id = format!("ws_{}", Utc::now().timestamp_millis());
    let first_phase_title = input
        .first_phase_title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("一期 · 核心架构与首批交付")
        .to_string();

    let goal = input.goal.trim().to_string();
    let global_anchor = input.global_anchor.trim().to_string();

    let config = WorkspaceConfig {
        id: ws_id,
        name: name.to_string(),
        goal: goal.clone(),
        global_anchor: global_anchor.clone(),
        phases: vec![WorkspacePhase {
            id: "phase_1".to_string(),
            code: "PHASE 01".to_string(),
            title: first_phase_title.clone(),
            summary: "项目的首个执行阶段，进入后可按需新建节点并逐步拆解验证。".to_string(),
            status: "PLANNING".to_string(),
            order: 1,
            upstream_phase_ids: Vec::new(),
        }],
        overview_node_id: None,
        created_at: now.clone(),
        updated_at: now,
    };

    atomic_write_string(&ws_json_path, &serde_json::to_string_pretty(&config)?)?;

    let roadmap_md = format!(
        "# 路线图\n\n## 待完成\n- [ ] M1: 完成「{first_phase_title}」核心节点拆解\n- [ ] M2: 产出首版可验证文档或代码结果\n"
    );
    let todos_md = format!(
        "# 外部对接与待办\n\n## 未完成\n- [ ] 明确「{name}」的关键目标、范围与验收标准\n"
    );
    let knowledge_md = format!(
        "# 全局知识板\n\n## 项目主目标\n{}\n\n## 核心原则与红线\n{}\n",
        if goal.is_empty() {
            "（点击右侧主项目说明编辑补充）"
        } else {
            &goal
        },
        if global_anchor.is_empty() {
            "（暂无，可随时补充关键口径或约束）"
        } else {
            &global_anchor
        }
    );

    if !root.join("roadmap.md").exists() {
        atomic_write_string(&root.join("roadmap.md"), &roadmap_md)?;
    }
    if !root.join("todos.md").exists() {
        atomic_write_string(&root.join("todos.md"), &todos_md)?;
    }
    if !root.join("knowledge_board.md").exists() {
        atomic_write_string(&root.join("knowledge_board.md"), &knowledge_md)?;
    }

    let final_path = root.to_string_lossy().to_string();
    save_last_workspace_path(state_file, &final_path)?;
    Ok(final_path)
}

/// 启动时决定默认打开的工作区：有效历史路径优先，否则回退内置演示工作区
pub fn resolve_startup_workspace_path(state_file: &Path) -> Option<String> {
    let state = load_app_state(state_file);
    if let Some(last) = state.last_workspace_path {
        let candidate = PathBuf::from(&last);
        if candidate.is_dir() {
            return Some(last);
        }
    }
    resolve_default_workspace_path()
}

/// 寻找默认内置演示工作区（开发期从当前目录或父级定位 examples/demo-workspace）
pub fn resolve_default_workspace_path() -> Option<String> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("examples").join("demo-workspace"));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join("examples").join("demo-workspace"));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("examples").join("demo-workspace"));
        }
    }

    for path in candidates {
        if path.is_dir() && path.join("workspace.json").is_file() {
            return Some(path.to_string_lossy().to_string());
        }
    }
    None
}

fn format_modified_time(meta: &fs::Metadata) -> String {
    meta.modified()
        .ok()
        .map(|t| DateTime::<Utc>::from(t).to_rfc3339())
        .unwrap_or_else(|| Utc::now().to_rfc3339())
}

fn strip_utf8_bom(s: &str) -> &str {
    s.strip_prefix('\u{feff}').unwrap_or(s)
}

fn read_text_optional(path: &Path) -> String {
    fs::read_to_string(path)
        .map(|s| strip_utf8_bom(&s).to_string())
        .unwrap_or_default()
}

/// 加载整个本地共享工作区快照（具备单节点解析容错能力）
pub fn load_workspace(root_path_str: &str) -> Result<WorkspaceSnapshot, IoError> {
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }

    let mut warnings: Vec<WorkspaceWarning> = Vec::new();

    // 1. workspace.json
    let ws_json_path = root_path.join("workspace.json");
    let config = match fs::read_to_string(&ws_json_path) {
        Ok(raw) => match serde_json::from_str::<WorkspaceConfig>(strip_utf8_bom(&raw)) {
            Ok(cfg) => cfg,
            Err(err) => {
                warnings.push(WorkspaceWarning {
                    path: "workspace.json".to_string(),
                    message: format!("workspace.json 解析失败，已使用兜底配置: {err}"),
                });
                fallback_workspace_config(&root_path)
            }
        },
        Err(_) => {
            warnings.push(WorkspaceWarning {
                path: "workspace.json".to_string(),
                message: "未找到 workspace.json，已使用目录名作为默认项目配置".to_string(),
            });
            fallback_workspace_config(&root_path)
        }
    };

    // 2. 侧边栏共享 Markdown 文档
    let roadmap_md = read_text_optional(&root_path.join("roadmap.md"));
    let todos_md = read_text_optional(&root_path.join("todos.md"));
    let knowledge_board_md = read_text_optional(&root_path.join("knowledge_board.md"));

    // 3. 扫描 nodes/*/meta.yaml 并自动发现目录下产物文件
    let mut nodes: Vec<WorkflowNodeMeta> = Vec::new();
    let nodes_dir = root_path.join("nodes");
    if nodes_dir.is_dir() {
        let mut node_dirs: Vec<PathBuf> = fs::read_dir(&nodes_dir)?
            .filter_map(|e| e.ok().map(|entry| entry.path()))
            .filter(|p| p.is_dir())
            .collect();
        node_dirs.sort();

        for node_dir in node_dirs {
            let folder_name = node_dir
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .to_string();
            if folder_name.starts_with('.') {
                continue;
            }

            let meta_path = node_dir.join("meta.yaml");
            if !meta_path.is_file() {
                warnings.push(WorkspaceWarning {
                    path: format!("nodes/{folder_name}/meta.yaml"),
                    message: "节点目录缺少 meta.yaml，已跳过".to_string(),
                });
                continue;
            }

            let raw_yaml = match fs::read_to_string(&meta_path) {
                Ok(s) => s,
                Err(err) => {
                    warnings.push(WorkspaceWarning {
                        path: format!("nodes/{folder_name}/meta.yaml"),
                        message: format!("读取失败: {err}"),
                    });
                    continue;
                }
            };

            let mut node_meta: WorkflowNodeMeta =
                match serde_yaml_ng::from_str(strip_utf8_bom(&raw_yaml)) {
                Ok(meta) => meta,
                Err(err) => {
                    warnings.push(WorkspaceWarning {
                        path: format!("nodes/{folder_name}/meta.yaml"),
                        message: format!("YAML 解析失败（可能正在写入中）: {err}"),
                    });
                    continue;
                }
            };

            if node_meta.id.trim().is_empty() {
                node_meta.id = folder_name.clone();
            }

            // 合并 meta.yaml 中手动填写的描述与目录自动扫描发现的产物
            node_meta.artifacts = discover_node_artifacts(&node_dir, &node_meta.artifacts);
            nodes.push(node_meta);
        }
    }

    // 4. 加载本地视图布局 .loomtree/layout.json
    let layout_path = root_path.join(".loomtree").join("layout.json");
    let layout = match fs::read_to_string(&layout_path) {
        Ok(raw) => {
            serde_json::from_str::<WorkspaceLayoutState>(strip_utf8_bom(&raw)).unwrap_or_default()
        }
        Err(_) => WorkspaceLayoutState::default(),
    };

    Ok(WorkspaceSnapshot {
        root_path: root_path.to_string_lossy().to_string(),
        config,
        roadmap_md,
        todos_md,
        knowledge_board_md,
        nodes,
        layout,
        warnings,
        loaded_at: Utc::now().to_rfc3339(),
    })
}

fn fallback_workspace_config(root_path: &Path) -> WorkspaceConfig {
    let name = root_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("未命名工作区")
        .to_string();
    let now = Utc::now().to_rfc3339();
    WorkspaceConfig {
        id: format!("ws_{}", name.to_ascii_lowercase().replace(' ', "_")),
        name,
        goal: String::new(),
        global_anchor: String::new(),
        phases: Vec::new(),
        overview_node_id: None,
        created_at: now.clone(),
        updated_at: now,
    }
}

/// 自动扫描节点目录下的所有产物，并保留 meta.yaml 中的可选备注
fn discover_node_artifacts(node_dir: &Path, declared: &[ArtifactRef]) -> Vec<ArtifactRef> {
    let declared_map: HashMap<&str, &ArtifactRef> = declared
        .iter()
        .map(|item| (item.file_name.as_str(), item))
        .collect();

    let mut discovered: Vec<ArtifactRef> = Vec::new();
    let Ok(entries) = fs::read_dir(node_dir) else {
        return discovered;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(file_name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if file_name == "meta.yaml" || file_name.starts_with('.') {
            continue;
        }

        let meta = entry.metadata().ok();
        let size_bytes = meta.as_ref().map(|m| m.len());
        let updated_at = meta
            .as_ref()
            .map(format_modified_time)
            .unwrap_or_else(|| Utc::now().to_rfc3339());
        let manual = declared_map.get(file_name);

        discovered.push(ArtifactRef {
            file_name: file_name.to_string(),
            artifact_type: manual
                .map(|m| m.artifact_type.clone())
                .filter(|t| !t.is_empty())
                .unwrap_or_else(|| infer_artifact_type(file_name).to_string()),
            description: manual.and_then(|m| m.description.clone()),
            size_bytes,
            updated_at,
        });
    }

    // 排序：Markdown 优先，其次 SQL，再数据表、代码，同类按文件名排序
    discovered.sort_by(|a, b| {
        let rank = |t: &str| match t {
            "markdown" => 0,
            "sql" => 1,
            "data_table" => 2,
            "code" => 3,
            _ => 4,
        };
        rank(&a.artifact_type)
            .cmp(&rank(&b.artifact_type))
            .then_with(|| a.file_name.cmp(&b.file_name))
    });

    discovered
}

fn validate_single_segment(segment: &str) -> Result<(), IoError> {
    if segment.is_empty() {
        return Err(IoError::InvalidPath("路径段不能为空".to_string()));
    }
    let path = Path::new(segment);
    let mut comps = path.components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(_)), None) => Ok(()),
        _ => Err(IoError::InvalidPath(segment.to_string())),
    }
}

/// 读取节点下某个产物文件正文（防目录穿越 + 超大文件截断保护）
pub fn read_artifact_content(
    root_path_str: &str,
    node_id: &str,
    file_name: &str,
) -> Result<ArtifactContent, IoError> {
    validate_single_segment(node_id)?;
    validate_single_segment(file_name)?;

    let root_path = PathBuf::from(root_path_str);
    let target = root_path.join("nodes").join(node_id).join(file_name);
    if !target.is_file() {
        return Err(IoError::InvalidPath(target.to_string_lossy().to_string()));
    }

    let meta = fs::metadata(&target)?;
    let size_bytes = meta.len();
    let updated_at = format_modified_time(&meta);
    let raw_bytes = fs::read(&target)?;

    let (content, truncated) = if raw_bytes.len() > MAX_ARTIFACT_PREVIEW_BYTES {
        let slice = &raw_bytes[..MAX_ARTIFACT_PREVIEW_BYTES];
        let text = String::from_utf8_lossy(slice);
        (strip_utf8_bom(&text).to_string(), true)
    } else {
        let text = String::from_utf8_lossy(&raw_bytes);
        (strip_utf8_bom(&text).to_string(), false)
    };

    Ok(ArtifactContent {
        node_id: node_id.to_string(),
        file_name: file_name.to_string(),
        artifact_type: infer_artifact_type(file_name).to_string(),
        content,
        truncated,
        size_bytes,
        updated_at,
    })
}

/// 原子保存画布本地布局 .loomtree/layout.json（与业务 meta.yaml 完全解耦）
pub fn save_layout_state(
    root_path_str: &str,
    layout: &WorkspaceLayoutState,
) -> Result<(), IoError> {
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }
    let layout_path = root_path.join(".loomtree").join("layout.json");
    let json = serde_json::to_string_pretty(layout)?;
    atomic_write_string(&layout_path, &json)
}

/// 原子切换 roadmap.md 或 todos.md 指定行的 Markdown Checkbox 状态
pub fn toggle_markdown_checkbox(
    root_path_str: &str,
    file_kind: &str,
    line_index: usize,
    checked: bool,
) -> Result<String, IoError> {
    let file_name = match file_kind {
        "roadmap" => "roadmap.md",
        "todos" => "todos.md",
        other => return Err(IoError::InvalidPath(other.to_string())),
    };

    let root_path = PathBuf::from(root_path_str);
    let target = root_path.join(file_name);
    let raw = fs::read_to_string(&target)?;
    let uses_crlf = raw.contains("\r\n");
    let mut lines: Vec<String> = raw.lines().map(|l| l.to_string()).collect();

    if let Some(line) = lines.get_mut(line_index) {
        let replacement = if checked { "- [x] " } else { "- [ ] " };
        if let Some(pos) = line.find("- [ ] ") {
            line.replace_range(pos..pos + 6, replacement);
        } else if let Some(pos) = line.find("- [x] ") {
            line.replace_range(pos..pos + 6, replacement);
        } else if let Some(pos) = line.find("- [X] ") {
            line.replace_range(pos..pos + 6, replacement);
        }
    }

    let sep = if uses_crlf { "\r\n" } else { "\n" };
    let mut updated = lines.join(sep);
    if raw.ends_with('\n') {
        updated.push_str(sep);
    }
    atomic_write_string(&target, &updated)?;
    Ok(updated)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateNodeInput {
    #[serde(default)]
    pub id: Option<String>,
    pub title: String,
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub phase_id: Option<String>,
    #[serde(default)]
    pub upstream_ids: Vec<String>,
    #[serde(default)]
    pub distilled_summary: String,
    #[serde(default)]
    pub blocker_reason: Option<String>,
    #[serde(default)]
    pub initial_doc_name: Option<String>,
    #[serde(default)]
    pub initial_doc_content: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNodeInput {
    pub id: String,
    pub title: String,
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub phase_id: Option<String>,
    #[serde(default)]
    pub upstream_ids: Vec<String>,
    #[serde(default)]
    pub distilled_summary: String,
    #[serde(default)]
    pub blocker_reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertPhaseInput {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub code: Option<String>,
    pub title: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default)]
    pub order: Option<u32>,
    #[serde(default)]
    pub upstream_phase_ids: Vec<String>,
}

fn normalize_status_str(raw: &str) -> &'static str {
    match raw.trim().to_ascii_uppercase().as_str() {
        "UNSTARTED" => "UNSTARTED",
        "PLANNING" => "PLANNING",
        "IN_PROGRESS" => "IN_PROGRESS",
        "BLOCKED" => "BLOCKED",
        "DONE" => "DONE",
        "FALSIFIED" => "FALSIFIED",
        _ => "UNSTARTED",
    }
}

fn validate_node_id_chars(node_id: &str) -> Result<(), IoError> {
    validate_single_segment(node_id)?;
    let valid = node_id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if !valid {
        return Err(IoError::InvalidInput(format!(
            "节点 ID 仅支持英文字母、数字、下划线和短横线: {node_id}"
        )));
    }
    Ok(())
}

fn dedupe_upstream_ids(self_id: &str, ids: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for raw in ids {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed == self_id {
            continue;
        }
        if !out.iter().any(|x| x == trimmed) {
            out.push(trimmed.to_string());
        }
    }
    out
}

fn clean_single_line_text(raw: &str) -> String {
    raw.replace("\r\n", " ")
        .replace('\n', " ")
        .replace('\r', " ")
        .trim()
        .to_string()
}

/// 原子更新 workspace.json 中的项目名称、全局主干目标与红线锚点
pub fn update_workspace_config(
    root_path_str: &str,
    name: String,
    goal: String,
    global_anchor: String,
) -> Result<WorkspaceConfig, IoError> {
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }

    let trimmed_name = name.trim();
    if trimmed_name.is_empty() {
        return Err(IoError::InvalidInput("项目名称不能为空".to_string()));
    }

    let ws_json_path = root_path.join("workspace.json");
    let mut cfg = match fs::read_to_string(&ws_json_path) {
        Ok(raw) => serde_json::from_str::<WorkspaceConfig>(strip_utf8_bom(&raw))
            .unwrap_or_else(|_| fallback_workspace_config(&root_path)),
        Err(_) => fallback_workspace_config(&root_path),
    };

    cfg.name = trimmed_name.to_string();
    cfg.goal = goal.trim().to_string();
    cfg.global_anchor = global_anchor.trim().to_string();
    cfg.updated_at = Utc::now().to_rfc3339();

    let json = serde_json::to_string_pretty(&cfg)?;
    atomic_write_string(&ws_json_path, &json)?;
    Ok(cfg)
}

fn phase_upstream_creates_cycle(phases: &[WorkspacePhase], target_id: &str, candidate_upstreams: &[String]) -> bool {
    let up_map: HashMap<&str, Vec<&str>> = phases
        .iter()
        .map(|p| {
            let ups = if p.id == target_id {
                candidate_upstreams.iter().map(String::as_str).collect()
            } else {
                p.upstream_phase_ids.iter().map(String::as_str).collect()
            };
            (p.id.as_str(), ups)
        })
        .collect();

    let mut stack: Vec<&str> = candidate_upstreams.iter().map(String::as_str).collect();
    let mut visited = std::collections::HashSet::new();
    while let Some(cur) = stack.pop() {
        if cur == target_id {
            return true;
        }
        if !visited.insert(cur) {
            continue;
        }
        if let Some(prevs) = up_map.get(cur) {
            stack.extend(prevs.iter().copied());
        }
    }
    false
}

/// 新增或更新项目分期（阶段大框），原子写回 workspace.json
pub fn upsert_workspace_phase(
    root_path_str: &str,
    input: UpsertPhaseInput,
) -> Result<WorkspaceConfig, IoError> {
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err(IoError::InvalidInput("阶段标题不能为空".to_string()));
    }

    let ws_json_path = root_path.join("workspace.json");
    let mut cfg = match fs::read_to_string(&ws_json_path) {
        Ok(raw) => serde_json::from_str::<WorkspaceConfig>(strip_utf8_bom(&raw))
            .unwrap_or_else(|_| fallback_workspace_config(&root_path)),
        Err(_) => fallback_workspace_config(&root_path),
    };

    let req_id = input
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let existing_idx = req_id
        .as_ref()
        .and_then(|id| cfg.phases.iter().position(|p| &p.id == id));

    let phase_id = match req_id {
        Some(id) => {
            validate_node_id_chars(&id)?;
            id
        }
        None => {
            let max_num = cfg
                .phases
                .iter()
                .filter_map(|p| p.id.strip_prefix("phase_").and_then(|s| s.parse::<u32>().ok()))
                .max()
                .unwrap_or(0);
            let mut next = max_num + 1;
            let mut candidate = format!("phase_{next}");
            while cfg.phases.iter().any(|p| p.id == candidate) {
                next += 1;
                candidate = format!("phase_{next}");
            }
            candidate
        }
    };

    let next_order = input.order.unwrap_or_else(|| {
        if let Some(idx) = existing_idx {
            cfg.phases[idx].order
        } else {
            cfg.phases.iter().map(|p| p.order).max().unwrap_or(0) + 1
        }
    });

    let code = input
        .code
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            if let Some(idx) = existing_idx {
                cfg.phases[idx].code.clone()
            } else {
                format!("PHASE {:02}", next_order)
            }
        });

    let valid_ids: std::collections::HashSet<String> =
        cfg.phases.iter().map(|p| p.id.clone()).collect();
    let upstreams: Vec<String> = dedupe_upstream_ids(&phase_id, input.upstream_phase_ids)
        .into_iter()
        .filter(|u| valid_ids.contains(u))
        .collect();

    if existing_idx.is_some() && phase_upstream_creates_cycle(&cfg.phases, &phase_id, &upstreams) {
        return Err(IoError::InvalidInput("阶段前置依赖不能形成循环".to_string()));
    }

    let phase = WorkspacePhase {
        id: phase_id.clone(),
        code,
        title,
        summary: input.summary.trim().to_string(),
        status: normalize_status_str(&input.status).to_string(),
        order: next_order,
        upstream_phase_ids: upstreams,
    };

    if let Some(idx) = existing_idx {
        cfg.phases[idx] = phase;
    } else {
        cfg.phases.push(phase);
    }

    cfg.phases.sort_by(|a, b| a.order.cmp(&b.order).then_with(|| a.id.cmp(&b.id)));
    cfg.updated_at = Utc::now().to_rfc3339();

    let json = serde_json::to_string_pretty(&cfg)?;
    atomic_write_string(&ws_json_path, &json)?;
    Ok(cfg)
}

/// 删除指定阶段大框（绝不删除任何节点目录与产物文件），将阶段内节点安全迁移至目标阶段或取消分组
pub fn delete_workspace_phase(
    root_path_str: &str,
    phase_id: &str,
    move_nodes_to_phase_id: Option<String>,
) -> Result<WorkspaceConfig, IoError> {
    let trimmed_id = phase_id.trim();
    validate_node_id_chars(trimmed_id)?;
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }

    let ws_json_path = root_path.join("workspace.json");
    let raw = fs::read_to_string(&ws_json_path)?;
    let mut cfg = serde_json::from_str::<WorkspaceConfig>(strip_utf8_bom(&raw))?;

    let prev_len = cfg.phases.len();
    cfg.phases.retain(|p| p.id != trimmed_id);
    if cfg.phases.len() == prev_len {
        return Err(IoError::InvalidPath(format!("阶段不存在: {trimmed_id}")));
    }

    for p in &mut cfg.phases {
        p.upstream_phase_ids.retain(|u| u != trimmed_id);
    }

    let move_target = move_nodes_to_phase_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != trimmed_id)
        .filter(|s| cfg.phases.iter().any(|p| p.id == *s))
        .map(str::to_string);

    let nodes_dir = root_path.join("nodes");
    if nodes_dir.is_dir() {
        let now = Utc::now().to_rfc3339();
        let all_nodes = load_all_node_metas(&nodes_dir);
        for (folder_id, mut meta) in all_nodes {
            if meta.phase_id.as_deref() == Some(trimmed_id) {
                meta.phase_id = move_target.clone();
                meta.updated_at = now.clone();
                let _ = write_node_meta(&nodes_dir, &folder_id, &meta);
            }
        }
    }

    cfg.updated_at = Utc::now().to_rfc3339();
    let json = serde_json::to_string_pretty(&cfg)?;
    atomic_write_string(&ws_json_path, &json)?;
    Ok(cfg)
}

/// 新增或修改 roadmap.md / todos.md 的指定 checklist 行（严格保留非匹配行与原行尾风格）
pub fn upsert_markdown_item(
    root_path_str: &str,
    file_kind: &str,
    line_index: Option<usize>,
    checked: bool,
    content_text: String,
) -> Result<String, IoError> {
    let (file_name, default_heading) = match file_kind {
        "roadmap" => ("roadmap.md", "# 项目路线图"),
        "todos" => ("todos.md", "# 外部对接与时间待办"),
        other => return Err(IoError::InvalidPath(other.to_string())),
    };

    let cleaned = clean_single_line_text(&content_text);
    if cleaned.is_empty() {
        return Err(IoError::InvalidInput("条目内容不能为空".to_string()));
    }

    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }

    let target = root_path.join(file_name);
    let raw = fs::read_to_string(&target)
        .map(|s| strip_utf8_bom(&s).to_string())
        .unwrap_or_else(|_| format!("{default_heading}\n\n"));
    let uses_crlf = raw.contains("\r\n");
    let had_trailing_nl = raw.ends_with('\n');
    let mut lines: Vec<String> = if raw.is_empty() {
        vec![default_heading.to_string(), String::new()]
    } else {
        raw.lines().map(|l| l.to_string()).collect()
    };

    let formatted = format!("- [{}] {}", if checked { "x" } else { " " }, cleaned);
    match line_index {
        Some(idx) if idx < lines.len() => {
            lines[idx] = formatted;
        }
        _ => {
            lines.push(formatted);
        }
    }

    let sep = if uses_crlf { "\r\n" } else { "\n" };
    let mut updated = lines.join(sep);
    if had_trailing_nl || line_index.is_none() {
        updated.push_str(sep);
    }
    atomic_write_string(&target, &updated)?;
    Ok(updated)
}

/// 删除 roadmap.md / todos.md 指定行，保留其余内容与原行尾风格
pub fn delete_markdown_item(
    root_path_str: &str,
    file_kind: &str,
    line_index: usize,
) -> Result<String, IoError> {
    let file_name = match file_kind {
        "roadmap" => "roadmap.md",
        "todos" => "todos.md",
        other => return Err(IoError::InvalidPath(other.to_string())),
    };

    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }

    let target = root_path.join(file_name);
    let raw = strip_utf8_bom(&fs::read_to_string(&target)?).to_string();
    let uses_crlf = raw.contains("\r\n");
    let had_trailing_nl = raw.ends_with('\n');
    let mut lines: Vec<String> = raw.lines().map(|l| l.to_string()).collect();

    if line_index >= lines.len() {
        return Err(IoError::InvalidInput(format!("行索引越界: {line_index}")));
    }
    lines.remove(line_index);

    let sep = if uses_crlf { "\r\n" } else { "\n" };
    let mut updated = lines.join(sep);
    if had_trailing_nl && !lines.is_empty() {
        updated.push_str(sep);
    }
    atomic_write_string(&target, &updated)?;
    Ok(updated)
}

/// 创建新节点目录与 meta.yaml（可选同步创建初始产物文件）
pub fn create_workflow_node(
    root_path_str: &str,
    input: CreateNodeInput,
) -> Result<WorkflowNodeMeta, IoError> {
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }

    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err(IoError::InvalidInput("节点标题不能为空".to_string()));
    }

    let nodes_dir = root_path.join("nodes");
    fs::create_dir_all(&nodes_dir)?;

    let node_id = match input.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(custom_id) => {
            validate_node_id_chars(custom_id)?;
            if nodes_dir.join(custom_id).exists() {
                return Err(IoError::Conflict(custom_id.to_string()));
            }
            custom_id.to_string()
        }
        None => {
            let base = format!("node_{}", Utc::now().format("%Y%m%d_%H%M%S"));
            let mut candidate = base.clone();
            let mut seq = 2usize;
            while nodes_dir.join(&candidate).exists() {
                candidate = format!("{base}_{seq}");
                seq += 1;
            }
            candidate
        }
    };

    let node_dir = nodes_dir.join(&node_id);
    fs::create_dir_all(&node_dir)?;

    let status = normalize_status_str(&input.status).to_string();
    let now = Utc::now().to_rfc3339();
    let parent_id = input
        .parent_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s != &node_id);
    let phase_id = input
        .phase_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let upstream_ids = dedupe_upstream_ids(&node_id, input.upstream_ids);
    let blocker_reason = input
        .blocker_reason
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let mut meta = WorkflowNodeMeta {
        id: node_id.clone(),
        title,
        status: status.clone(),
        parent_id,
        phase_id,
        upstream_ids,
        is_merged_group: false,
        merged_child_ids: Vec::new(),
        distilled_summary: input.distilled_summary.trim().to_string(),
        artifacts: Vec::new(),
        pinned_facts: Vec::new(),
        blocker_reason,
        created_at: now.clone(),
        updated_at: now.clone(),
        completed_at: if status == "DONE" { Some(now) } else { None },
    };

    let yaml = serde_yaml_ng::to_string(&meta).map_err(|e| IoError::Yaml(e.to_string()))?;
    atomic_write_string(&node_dir.join("meta.yaml"), &yaml)?;

    if let Some(doc_name_raw) = input.initial_doc_name {
        let doc_name = doc_name_raw.trim();
        if !doc_name.is_empty() {
            validate_single_segment(doc_name)?;
            if doc_name == "meta.yaml" || doc_name.starts_with('.') {
                return Err(IoError::InvalidInput(format!(
                    "初始产物文件名不能为 meta.yaml 或隐藏文件: {doc_name}"
                )));
            }
            let content = input.initial_doc_content.unwrap_or_default();
            atomic_write_string(&node_dir.join(doc_name), &content)?;
        }
    }

    meta.artifacts = discover_node_artifacts(&node_dir, &meta.artifacts);
    Ok(meta)
}

/// 更新节点 meta.yaml（保留既有 artifacts 备注、pinned_facts、合并组信息与 created_at）
pub fn update_workflow_node(
    root_path_str: &str,
    input: UpdateNodeInput,
) -> Result<WorkflowNodeMeta, IoError> {
    validate_node_id_chars(&input.id)?;
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err(IoError::InvalidInput("节点标题不能为空".to_string()));
    }

    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }

    let node_dir = root_path.join("nodes").join(&input.id);
    let meta_path = node_dir.join("meta.yaml");
    if !meta_path.is_file() {
        return Err(IoError::InvalidPath(meta_path.to_string_lossy().to_string()));
    }

    let raw_yaml = fs::read_to_string(&meta_path)?;
    let mut meta: WorkflowNodeMeta = serde_yaml_ng::from_str(strip_utf8_bom(&raw_yaml))
        .map_err(|e| IoError::Yaml(e.to_string()))?;

    let status = normalize_status_str(&input.status).to_string();
    let now = Utc::now().to_rfc3339();

    meta.id = input.id.clone();
    meta.title = title;
    meta.status = status.clone();
    meta.parent_id = input
        .parent_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s != &input.id);
    // 未传 phase_id（None）时保留原归属阶段；显式传 Some("") 则清空
    if let Some(raw_phase) = input.phase_id {
        let trimmed = raw_phase.trim();
        meta.phase_id = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        };
    }
    meta.upstream_ids = dedupe_upstream_ids(&input.id, input.upstream_ids);
    meta.distilled_summary = input.distilled_summary.trim().to_string();
    meta.blocker_reason = input
        .blocker_reason
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    meta.updated_at = now.clone();
    if status == "DONE" && meta.completed_at.is_none() {
        meta.completed_at = Some(now);
    }

    let yaml = serde_yaml_ng::to_string(&meta).map_err(|e| IoError::Yaml(e.to_string()))?;
    atomic_write_string(&meta_path, &yaml)?;

    meta.artifacts = discover_node_artifacts(&node_dir, &meta.artifacts);
    Ok(meta)
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), IoError> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let dst_path = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_recursive(&entry.path(), &dst_path)?;
        } else {
            fs::copy(entry.path(), dst_path)?;
        }
    }
    Ok(())
}

/// 安全软删除节点：移动到 `.loomtree/trash/<id>_<millis>/`，清理关联节点引用与 layout.json，
/// 并返回被同步改写 meta.yaml 的关联节点 ID 列表
pub fn delete_workflow_node(
    root_path_str: &str,
    node_id: &str,
) -> Result<Vec<String>, IoError> {
    validate_single_segment(node_id)?;
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }

    let nodes_dir = root_path.join("nodes");
    let target_dir = nodes_dir.join(node_id);
    if !target_dir.is_dir() {
        return Err(IoError::InvalidPath(
            target_dir.to_string_lossy().to_string(),
        ));
    }

    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let trash_dir = root_path
        .join(".loomtree")
        .join("trash")
        .join(format!("{node_id}_{millis}"));
    if let Some(parent) = trash_dir.parent() {
        fs::create_dir_all(parent)?;
    }

    if fs::rename(&target_dir, &trash_dir).is_err() {
        copy_dir_recursive(&target_dir, &trash_dir)?;
        fs::remove_dir_all(&target_dir)?;
    }

    // 清理其余节点 meta.yaml 对已删节点的 parent_id / upstream_ids / merged_child_ids 引用
    let mut updated_siblings: Vec<String> = Vec::new();
    if let Ok(entries) = fs::read_dir(&nodes_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let meta_path = path.join("meta.yaml");
            if !meta_path.is_file() {
                continue;
            }
            let Ok(raw_yaml) = fs::read_to_string(&meta_path) else {
                continue;
            };
            let Ok(mut meta) =
                serde_yaml_ng::from_str::<WorkflowNodeMeta>(strip_utf8_bom(&raw_yaml))
            else {
                continue;
            };

            let mut changed = false;
            if meta.parent_id.as_deref() == Some(node_id) {
                meta.parent_id = None;
                changed = true;
            }
            let prev_up_len = meta.upstream_ids.len();
            meta.upstream_ids.retain(|u| u != node_id);
            if meta.upstream_ids.len() != prev_up_len {
                changed = true;
            }
            let prev_mc_len = meta.merged_child_ids.len();
            meta.merged_child_ids.retain(|c| c != node_id);
            if meta.merged_child_ids.len() != prev_mc_len {
                changed = true;
            }

            if changed {
                meta.updated_at = Utc::now().to_rfc3339();
                if let Ok(yaml) = serde_yaml_ng::to_string(&meta) {
                    if atomic_write_string(&meta_path, &yaml).is_ok() {
                        updated_siblings.push(
                            path.file_name()
                                .and_then(|s| s.to_str())
                                .unwrap_or(&meta.id)
                                .to_string(),
                        );
                    }
                }
            }
        }
    }

    // 同步清理 layout.json 中该节点的坐标条目（容错忽略失败）
    let layout_path = root_path.join(".loomtree").join("layout.json");
    if let Ok(raw) = fs::read_to_string(&layout_path) {
        if let Ok(mut layout) =
            serde_json::from_str::<WorkspaceLayoutState>(strip_utf8_bom(&raw))
        {
            if layout.nodes.remove(node_id).is_some() {
                let _ = save_layout_state(root_path_str, &layout);
            }
        }
    }

    Ok(updated_siblings)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeNodesInput {
    pub mode: String,
    #[serde(default)]
    pub source_node_ids: Vec<String>,
    #[serde(default)]
    pub target_node_id: Option<String>,
    #[serde(default)]
    pub new_group_title: Option<String>,
    #[serde(default)]
    pub new_group_status: Option<String>,
    #[serde(default)]
    pub new_group_parent_id: Option<String>,
    #[serde(default)]
    pub distilled_summary: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnmergeNodesInput {
    pub host_node_id: String,
    #[serde(default)]
    pub child_node_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeNodesResult {
    pub host_node: WorkflowNodeMeta,
    pub updated_child_ids: Vec<String>,
    pub touched_node_ids: Vec<String>,
}

fn load_all_node_metas(nodes_dir: &Path) -> HashMap<String, WorkflowNodeMeta> {
    let mut map = HashMap::new();
    let Ok(entries) = fs::read_dir(nodes_dir) else {
        return map;
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let meta_path = dir.join("meta.yaml");
        if !meta_path.is_file() {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&meta_path) else {
            continue;
        };
        if let Ok(meta) = serde_yaml_ng::from_str::<WorkflowNodeMeta>(strip_utf8_bom(&raw)) {
            let folder_id = dir
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or(&meta.id)
                .to_string();
            let mut normalized = meta;
            if normalized.id.trim().is_empty() {
                normalized.id = folder_id.clone();
            }
            map.insert(folder_id, normalized);
        }
    }
    map
}

fn write_node_meta(nodes_dir: &Path, node_id: &str, meta: &WorkflowNodeMeta) -> Result<(), IoError> {
    let meta_path = nodes_dir.join(node_id).join("meta.yaml");
    let yaml = serde_yaml_ng::to_string(meta).map_err(|e| IoError::Yaml(e.to_string()))?;
    atomic_write_string(&meta_path, &yaml)
}

fn infer_group_status(sources: &[&WorkflowNodeMeta]) -> String {
    if sources.iter().any(|n| normalize_status_str(&n.status) == "BLOCKED") {
        return "BLOCKED".to_string();
    }
    if !sources.is_empty() && sources.iter().all(|n| normalize_status_str(&n.status) == "DONE") {
        return "DONE".to_string();
    }
    if sources.iter().any(|n| normalize_status_str(&n.status) == "IN_PROGRESS") {
        return "IN_PROGRESS".to_string();
    }
    "PLANNING".to_string()
}

fn dedupe_preserve_order(ids: Vec<String>) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for raw in ids {
        let trimmed = raw.trim().to_string();
        if trimmed.is_empty() {
            continue;
        }
        if seen.insert(trimmed.clone()) {
            out.push(trimmed);
        }
    }
    out
}

/// 合并多个节点到既有宿主节点或新建汇总组（完全无损，保留所有子节点目录与文件）
pub fn merge_workflow_nodes(
    root_path_str: &str,
    input: MergeNodesInput,
) -> Result<MergeNodesResult, IoError> {
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }
    let nodes_dir = root_path.join("nodes");
    if !nodes_dir.is_dir() {
        return Err(IoError::InvalidWorkspace("工作区缺少 nodes 目录".to_string()));
    }

    let source_ids = dedupe_preserve_order(input.source_node_ids);
    for id in &source_ids {
        validate_node_id_chars(id)?;
        if !nodes_dir.join(id).join("meta.yaml").is_file() {
            return Err(IoError::InvalidPath(format!("节点不存在: {id}")));
        }
    }

    let mut all_nodes = load_all_node_metas(&nodes_dir);
    let now = Utc::now().to_rfc3339();
    let mut touched_set = std::collections::HashSet::new();

    let (host_id, child_ids, mut host_meta) = match input.mode.trim() {
        "into_existing" => {
            let target_id = input
                .target_node_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| IoError::InvalidInput("请选择合并目标宿主节点".to_string()))?
                .to_string();
            validate_node_id_chars(&target_id)?;
            if !nodes_dir.join(&target_id).join("meta.yaml").is_file() {
                return Err(IoError::InvalidPath(format!("宿主节点不存在: {target_id}")));
            }
            let filtered_children: Vec<String> = source_ids
                .into_iter()
                .filter(|id| id != &target_id)
                .collect();
            if filtered_children.is_empty() {
                return Err(IoError::InvalidInput("请至少选择一个待合并节点".to_string()));
            }

            // 防环检查：沿着宿主 parent_id 链向上走，不允许把宿主的父级/祖先合并进来
            let child_set: std::collections::HashSet<&str> =
                filtered_children.iter().map(String::as_str).collect();
            let mut visited = std::collections::HashSet::new();
            let mut cursor = all_nodes.get(&target_id).and_then(|n| n.parent_id.clone());
            while let Some(anc_id) = cursor {
                if !visited.insert(anc_id.clone()) {
                    break;
                }
                if child_set.contains(anc_id.as_str()) {
                    return Err(IoError::InvalidInput(
                        "不能将父级或祖先节点合并到其子节点中".to_string(),
                    ));
                }
                cursor = all_nodes.get(&anc_id).and_then(|n| n.parent_id.clone());
            }

            let mut host = all_nodes
                .get(&target_id)
                .cloned()
                .ok_or_else(|| IoError::InvalidPath(format!("无法读取宿主节点: {target_id}")))?;
            if let Some(summary) = input
                .distilled_summary
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                host.distilled_summary = summary.to_string();
            }
            if let Some(status_raw) = input
                .new_group_status
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let norm = normalize_status_str(status_raw).to_string();
                host.status = norm.clone();
                if norm == "DONE" && host.completed_at.is_none() {
                    host.completed_at = Some(now.clone());
                }
            }
            (target_id, filtered_children, host)
        }
        "create_group" => {
            if source_ids.len() < 2 {
                return Err(IoError::InvalidInput(
                    "新建汇总组至少需要选择 2 个节点".to_string(),
                ));
            }
            let title = input
                .new_group_title
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| IoError::InvalidInput("请输入汇总组标题".to_string()))?
                .to_string();

            let base = format!("node_group_{}", Utc::now().format("%Y%m%d_%H%M%S"));
            let mut candidate = base.clone();
            let mut seq = 2usize;
            while nodes_dir.join(&candidate).exists() {
                candidate = format!("{base}_{seq}");
                seq += 1;
            }

            let source_refs: Vec<&WorkflowNodeMeta> = source_ids
                .iter()
                .filter_map(|id| all_nodes.get(id))
                .collect();

            let inherited_parent = match input.new_group_parent_id {
                Some(ref raw) => {
                    let trimmed = raw.trim();
                    if trimmed.is_empty() {
                        None
                    } else {
                        validate_node_id_chars(trimmed)?;
                        if source_ids.iter().any(|s| s == trimmed) {
                            return Err(IoError::InvalidInput(
                                "汇总组的父节点不能是待合并节点自身".to_string(),
                            ));
                        }
                        Some(trimmed.to_string())
                    }
                }
                None => {
                    let first_parent = source_refs.first().and_then(|n| n.parent_id.clone());
                    if first_parent.is_some()
                        && source_refs.iter().all(|n| n.parent_id == first_parent)
                    {
                        first_parent
                    } else {
                        None
                    }
                }
            };

            let status = match input
                .new_group_status
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(raw) => normalize_status_str(raw).to_string(),
                None => infer_group_status(&source_refs),
            };

            let summary = match input
                .distilled_summary
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(raw) => raw.to_string(),
                None => {
                    let joined = source_refs
                        .iter()
                        .map(|n| n.distilled_summary.trim())
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                        .join("；");
                    truncate_chars(&joined, 220)
                }
            };

            let inherited_phase_id = source_refs.first().and_then(|n| n.phase_id.clone());

            fs::create_dir_all(nodes_dir.join(&candidate))?;
            let host = WorkflowNodeMeta {
                id: candidate.clone(),
                title,
                status: status.clone(),
                parent_id: inherited_parent,
                phase_id: inherited_phase_id,
                upstream_ids: Vec::new(),
                is_merged_group: true,
                merged_child_ids: Vec::new(),
                distilled_summary: summary,
                artifacts: Vec::new(),
                pinned_facts: Vec::new(),
                blocker_reason: None,
                created_at: now.clone(),
                updated_at: now.clone(),
                completed_at: if status == "DONE" {
                    Some(now.clone())
                } else {
                    None
                },
            };
            (candidate, source_ids, host)
        }
        other => {
            return Err(IoError::InvalidInput(format!("不支持的合并模式: {other}")));
        }
    };

    // 从旧宿主的 merged_child_ids 中清理被转移走的节点，保持单归属清晰
    let child_id_set: std::collections::HashSet<&str> =
        child_ids.iter().map(String::as_str).collect();
    let other_host_ids: Vec<String> = all_nodes
        .iter()
        .filter(|(id, meta)| {
            *id != &host_id
                && meta
                    .merged_child_ids
                    .iter()
                    .any(|cid| child_id_set.contains(cid.as_str()))
        })
        .map(|(id, _)| id.clone())
        .collect();

    for old_host_id in other_host_ids {
        if let Some(old_host) = all_nodes.get_mut(&old_host_id) {
            old_host
                .merged_child_ids
                .retain(|cid| !child_id_set.contains(cid.as_str()));
            if old_host.merged_child_ids.is_empty() {
                old_host.is_merged_group = false;
            }
            old_host.updated_at = now.clone();
            write_node_meta(&nodes_dir, &old_host_id, old_host)?;
            touched_set.insert(old_host_id);
        }
    }

    // 更新宿主 meta.yaml
    let mut merged_ids = host_meta.merged_child_ids.clone();
    merged_ids.extend(child_ids.iter().cloned());
    host_meta.merged_child_ids = dedupe_preserve_order(merged_ids);
    host_meta.merged_child_ids.retain(|cid| cid != &host_id);
    host_meta.is_merged_group = !host_meta.merged_child_ids.is_empty();
    host_meta.updated_at = now.clone();
    write_node_meta(&nodes_dir, &host_id, &host_meta)?;
    touched_set.insert(host_id.clone());

    // 更新每个被并入子节点的 meta.yaml（无损保留目录与全部产物）
    let mut updated_child_ids = Vec::new();
    for cid in &child_ids {
        let Some(child_meta) = all_nodes.get_mut(cid) else {
            continue;
        };
        child_meta.parent_id = Some(host_id.clone());
        child_meta.upstream_ids.retain(|u| u != cid);
        child_meta.updated_at = now.clone();
        write_node_meta(&nodes_dir, cid, child_meta)?;
        updated_child_ids.push(cid.clone());
        touched_set.insert(cid.clone());
    }

    host_meta.artifacts = discover_node_artifacts(&nodes_dir.join(&host_id), &host_meta.artifacts);
    let mut touched_node_ids: Vec<String> = touched_set.into_iter().collect();
    touched_node_ids.sort();

    Ok(MergeNodesResult {
        host_node: host_meta,
        updated_child_ids,
        touched_node_ids,
    })
}

/// 取消合并 / 拆出节点：从宿主 merged_child_ids 移除并将子节点提升回宿主同层（无损保留全部产物）
pub fn unmerge_workflow_node(
    root_path_str: &str,
    input: UnmergeNodesInput,
) -> Result<MergeNodesResult, IoError> {
    validate_node_id_chars(&input.host_node_id)?;
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }
    let nodes_dir = root_path.join("nodes");
    let host_meta_path = nodes_dir.join(&input.host_node_id).join("meta.yaml");
    if !host_meta_path.is_file() {
        return Err(IoError::InvalidPath(format!(
            "宿主节点不存在: {}",
            input.host_node_id
        )));
    }

    let raw_host = fs::read_to_string(&host_meta_path)?;
    let mut host_meta: WorkflowNodeMeta = serde_yaml_ng::from_str(strip_utf8_bom(&raw_host))
        .map_err(|e| IoError::Yaml(e.to_string()))?;
    if host_meta.id.trim().is_empty() {
        host_meta.id = input.host_node_id.clone();
    }

    let target_children: Vec<String> = if input.child_node_ids.is_empty() {
        host_meta.merged_child_ids.clone()
    } else {
        let req_set: std::collections::HashSet<String> =
            dedupe_preserve_order(input.child_node_ids)
                .into_iter()
                .collect();
        host_meta
            .merged_child_ids
            .iter()
            .filter(|cid| req_set.contains(*cid))
            .cloned()
            .collect()
    };

    if target_children.is_empty() {
        return Err(IoError::InvalidInput("当前宿主没有可拆出的已合并子节点".to_string()));
    }

    let detach_set: std::collections::HashSet<&str> =
        target_children.iter().map(String::as_str).collect();
    let now = Utc::now().to_rfc3339();
    let promoted_parent = host_meta.parent_id.clone();

    host_meta
        .merged_child_ids
        .retain(|cid| !detach_set.contains(cid.as_str()));
    host_meta.is_merged_group = !host_meta.merged_child_ids.is_empty();
    host_meta.updated_at = now.clone();
    write_node_meta(&nodes_dir, &input.host_node_id, &host_meta)?;

    let mut touched_set = std::collections::HashSet::new();
    touched_set.insert(input.host_node_id.clone());
    let mut updated_child_ids = Vec::new();

    for cid in &target_children {
        if validate_node_id_chars(cid).is_err() {
            continue;
        }
        let child_meta_path = nodes_dir.join(cid).join("meta.yaml");
        if !child_meta_path.is_file() {
            continue;
        }
        let Ok(raw_child) = fs::read_to_string(&child_meta_path) else {
            continue;
        };
        let Ok(mut child_meta) =
            serde_yaml_ng::from_str::<WorkflowNodeMeta>(strip_utf8_bom(&raw_child))
        else {
            continue;
        };
        child_meta.parent_id = promoted_parent.clone();
        child_meta.updated_at = now.clone();
        write_node_meta(&nodes_dir, cid, &child_meta)?;
        updated_child_ids.push(cid.clone());
        touched_set.insert(cid.clone());
    }

    host_meta.artifacts =
        discover_node_artifacts(&nodes_dir.join(&input.host_node_id), &host_meta.artifacts);
    let mut touched_node_ids: Vec<String> = touched_set.into_iter().collect();
    touched_node_ids.sort();

    Ok(MergeNodesResult {
        host_node: host_meta,
        updated_child_ids,
        touched_node_ids,
    })
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReparentNodeInput {
    pub node_id: String,
    #[serde(default)]
    pub new_parent_id: Option<String>,
    #[serde(default)]
    pub attach_as_merged: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReparentNodeResult {
    pub node: WorkflowNodeMeta,
    pub touched_node_ids: Vec<String>,
}

/// 无损改挂节点归属（用于将孙子节点拖到其他子节点下，或撤销合并/改挂）：
/// 自动清理旧宿主的 merged_child_ids 引用，更新 parent_id，按需挂入新宿主 merged_child_ids。
pub fn reparent_workflow_node(
    root_path_str: &str,
    input: ReparentNodeInput,
) -> Result<ReparentNodeResult, IoError> {
    validate_node_id_chars(&input.node_id)?;
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }
    let nodes_dir = root_path.join("nodes");
    let node_meta_path = nodes_dir.join(&input.node_id).join("meta.yaml");
    if !node_meta_path.is_file() {
        return Err(IoError::InvalidPath(format!("节点不存在: {}", input.node_id)));
    }

    let normalized_new_parent = input
        .new_parent_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    if let Some(ref pid) = normalized_new_parent {
        validate_node_id_chars(pid)?;
        if pid == &input.node_id {
            return Err(IoError::InvalidInput("不能将节点移动到自身下面".to_string()));
        }
        if !nodes_dir.join(pid).join("meta.yaml").is_file() {
            return Err(IoError::InvalidPath(format!("目标父节点不存在: {pid}")));
        }
    }

    let mut all_nodes = load_all_node_metas(&nodes_dir);

    // 防环检查：沿新父节点 parent_id 链向上走，若遇到 node_id 说明试图把祖先移入后代
    if let Some(ref target_pid) = normalized_new_parent {
        let mut visited = std::collections::HashSet::new();
        let mut cursor = Some(target_pid.clone());
        while let Some(cur) = cursor {
            if cur == input.node_id {
                return Err(IoError::InvalidInput(
                    "不能将节点移动到其自身的子节点下".to_string(),
                ));
            }
            if !visited.insert(cur.clone()) {
                break;
            }
            cursor = all_nodes.get(&cur).and_then(|n| n.parent_id.clone());
        }
    }

    let now = Utc::now().to_rfc3339();
    let mut touched_set = std::collections::HashSet::new();

    // 清理旧宿主 merged_child_ids 对该节点的引用
    let prev_hosts: Vec<String> = all_nodes
        .iter()
        .filter(|(id, meta)| {
            *id != &input.node_id
                && meta.merged_child_ids.iter().any(|c| c == &input.node_id)
        })
        .map(|(id, _)| id.clone())
        .collect();

    for old_host_id in prev_hosts {
        let keep_in_same_target = input.attach_as_merged
            && normalized_new_parent.as_deref() == Some(old_host_id.as_str());
        if keep_in_same_target {
            continue;
        }
        if let Some(old_host) = all_nodes.get_mut(&old_host_id) {
            old_host.merged_child_ids.retain(|c| c != &input.node_id);
            if old_host.merged_child_ids.is_empty() {
                old_host.is_merged_group = false;
            }
            old_host.updated_at = now.clone();
            write_node_meta(&nodes_dir, &old_host_id, old_host)?;
            touched_set.insert(old_host_id);
        }
    }

    // 更新目标节点 parent_id（绝不移动或删除目录与文件）；若新父节点有 phase_id 则同步对齐
    let target_phase_id = normalized_new_parent
        .as_ref()
        .and_then(|pid| all_nodes.get(pid))
        .and_then(|n| n.phase_id.clone());
    let mut moved_meta = all_nodes
        .get(&input.node_id)
        .cloned()
        .ok_or_else(|| IoError::InvalidPath(format!("无法读取节点: {}", input.node_id)))?;
    moved_meta.parent_id = normalized_new_parent.clone();
    if target_phase_id.is_some() {
        moved_meta.phase_id = target_phase_id;
    }
    moved_meta.upstream_ids.retain(|u| u != &input.node_id);
    moved_meta.updated_at = now.clone();
    write_node_meta(&nodes_dir, &input.node_id, &moved_meta)?;
    touched_set.insert(input.node_id.clone());

    // 若需要作为 merged_child_ids 挂入新宿主（例如移入根节点或撤销还原）
    if input.attach_as_merged {
        if let Some(ref pid) = normalized_new_parent {
            if let Some(new_host) = all_nodes.get_mut(pid) {
                if !new_host.merged_child_ids.iter().any(|c| c == &input.node_id) {
                    new_host.merged_child_ids.push(input.node_id.clone());
                }
                new_host.is_merged_group = true;
                new_host.updated_at = now;
                write_node_meta(&nodes_dir, pid, new_host)?;
                touched_set.insert(pid.clone());
            }
        }
    }

    moved_meta.artifacts =
        discover_node_artifacts(&nodes_dir.join(&input.node_id), &moved_meta.artifacts);
    let mut touched_node_ids: Vec<String> = touched_set.into_iter().collect();
    touched_node_ids.sort();

    Ok(ReparentNodeResult {
        node: moved_meta,
        touched_node_ids,
    })
}
pub fn load_app_settings_json(settings_file: &Path) -> String {
    fs::read_to_string(settings_file)
        .map(|s| strip_utf8_bom(&s).to_string())
        .unwrap_or_default()
}

pub fn save_app_settings_json(settings_file: &Path, raw_json: &str) -> Result<(), IoError> {
    // 先校验为合法 JSON 对象，避免损坏配置文件
    let parsed: serde_json::Value = serde_json::from_str(strip_utf8_bom(raw_json))?;
    let pretty = serde_json::to_string_pretty(&parsed)?;
    atomic_write_string(settings_file, &pretty)
}

/// ── 增量变更日志、Agent 精简摘要与 Orca Bot 一键同步 ──
const MAX_CHANGE_LOG_ENTRIES: usize = 300;
const RECENT_LOG_LIMIT: usize = 12;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeLogEntry {
    pub seq: u64,
    pub timestamp: String,
    pub action: String,
    pub target: String,
    pub summary: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncCursor {
    #[serde(default)]
    pub last_synced_seq: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_synced_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_target_bot: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_session_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_session_dir: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_session_agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_session_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_session_effort: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot_session_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot_session_target: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSyncStatus {
    pub pending_count: usize,
    pub total_changes: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_synced_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_target_bot: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_session_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_session_dir: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot_session_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot_session_target: Option<String>,
    pub brief_path: String,
    pub recent_entries: Vec<ChangeLogEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPushResult {
    pub sent_count: usize,
    pub target_bot: String,
    pub subject: String,
    pub synced_at: String,
    pub cli_output: String,
    pub session_strategy: String,
    pub session_id: String,
    pub session_title: String,
    pub reused_session: bool,
    pub status: WorkspaceSyncStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashSummary {
    pub trash_dir: String,
    pub entry_count: usize,
    pub total_bytes: u64,
}

fn read_change_log(root_path: &Path) -> Vec<ChangeLogEntry> {
    let log_path = root_path.join(".loomtree").join("change_log.jsonl");
    let Ok(raw) = fs::read_to_string(&log_path) else {
        return Vec::new();
    };
    raw.lines()
        .filter_map(|line| {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                None
            } else {
                serde_json::from_str::<ChangeLogEntry>(trimmed).ok()
            }
        })
        .collect()
}

fn read_sync_cursor(root_path: &Path) -> SyncCursor {
    let cursor_path = root_path.join(".loomtree").join("sync_cursor.json");
    fs::read_to_string(&cursor_path)
        .ok()
        .and_then(|raw| serde_json::from_str::<SyncCursor>(strip_utf8_bom(&raw)).ok())
        .unwrap_or_default()
}

fn write_sync_cursor(root_path: &Path, cursor: &SyncCursor) -> Result<(), IoError> {
    let cursor_path = root_path.join(".loomtree").join("sync_cursor.json");
    let json = serde_json::to_string_pretty(cursor)?;
    atomic_write_string(&cursor_path, &json)
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    let mut out: String = text.chars().take(max_chars).collect();
    if text.chars().count() > max_chars {
        out.push('…');
    }
    out
}

/// 生成 <= 2.5 KB 的极简工作区快照供 Orca Bot 直接读取对齐上下文
pub fn write_agent_brief(root_path: &Path, entries: &[ChangeLogEntry]) -> Result<PathBuf, IoError> {
    let snap = load_workspace(&root_path.to_string_lossy())?;
    let brief_path = root_path.join(".loomtree").join("agent_brief.md");

    let mut counts: HashMap<&str, usize> = HashMap::new();
    for node in &snap.nodes {
        *counts.entry(node.status.as_str()).or_insert(0) += 1;
    }

    let mut md = String::new();
    md.push_str(&format!("# {} · Agent 同步摘要\n\n", snap.config.name));
    md.push_str(&format!("- 更新时间：`{}`\n", Utc::now().to_rfc3339()));
    md.push_str(&format!("- 工作区路径：`{}`\n", root_path.to_string_lossy()));
    if !snap.config.goal.trim().is_empty() {
        md.push_str(&format!(
            "- 主干目标：{}\n",
            truncate_chars(&clean_single_line_text(&snap.config.goal), 260)
        ));
    }
    if !snap.config.global_anchor.trim().is_empty() {
        md.push_str(&format!(
            "- 红线锚点：{}\n",
            truncate_chars(&clean_single_line_text(&snap.config.global_anchor), 240)
        ));
    }

    md.push_str(&format!(
        "\n## 节点状态概览（共 {} 个）\n",
        snap.nodes.len()
    ));
    md.push_str(&format!(
        "- 进行中 {} · 阻塞 {} · 规划 {} · 完成 {} · 未开始 {} · 已证伪 {}\n",
        counts.get("IN_PROGRESS").copied().unwrap_or(0),
        counts.get("BLOCKED").copied().unwrap_or(0),
        counts.get("PLANNING").copied().unwrap_or(0),
        counts.get("DONE").copied().unwrap_or(0),
        counts.get("UNSTARTED").copied().unwrap_or(0),
        counts.get("FALSIFIED").copied().unwrap_or(0),
    ));

    let active_nodes: Vec<&WorkflowNodeMeta> = snap
        .nodes
        .iter()
        .filter(|n| n.status == "IN_PROGRESS" || n.status == "BLOCKED")
        .take(8)
        .collect();
    if !active_nodes.is_empty() {
        md.push_str("\n## 当前活跃 / 阻塞节点\n");
        for n in active_nodes {
            let reason = n
                .blocker_reason
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .map(|s| format!("（卡点：{}）", truncate_chars(&clean_single_line_text(s), 80)))
                .unwrap_or_default();
            md.push_str(&format!("- [{}] `{}` {}{}\n", n.status, n.id, n.title, reason));
        }
    }

    let open_todos: Vec<&str> = snap
        .todos_md
        .lines()
        .map(str::trim)
        .filter(|l| l.starts_with("- [ ] "))
        .take(8)
        .collect();
    if !open_todos.is_empty() {
        md.push_str("\n## 未完成外部对接待办\n");
        for line in open_todos {
            md.push_str(&format!("{}\n", truncate_chars(line, 120)));
        }
    }

    if !entries.is_empty() {
        md.push_str("\n## 最近人工修改记录\n");
        for entry in entries.iter().rev().take(10) {
            md.push_str(&format!(
                "- #{} `{}` `{}`：{}\n",
                entry.seq,
                entry.action,
                entry.target,
                truncate_chars(&clean_single_line_text(&entry.summary), 100)
            ));
        }
    }

    atomic_write_string(&brief_path, &md)?;
    Ok(brief_path)
}

fn build_sync_status(root_path: &Path, entries: &[ChangeLogEntry]) -> WorkspaceSyncStatus {
    let cursor = read_sync_cursor(root_path);
    let pending_count = entries
        .iter()
        .filter(|e| e.seq > cursor.last_synced_seq)
        .count();
    let recent_entries: Vec<ChangeLogEntry> = entries
        .iter()
        .rev()
        .take(RECENT_LOG_LIMIT)
        .cloned()
        .collect();
    let brief_path = root_path
        .join(".loomtree")
        .join("agent_brief.md")
        .to_string_lossy()
        .to_string();

    WorkspaceSyncStatus {
        pending_count,
        total_changes: entries.len(),
        last_synced_at: cursor.last_synced_at,
        last_target_bot: cursor.last_target_bot,
        project_session_id: cursor.project_session_id,
        project_session_title: cursor.project_session_title,
        project_session_dir: cursor.project_session_dir,
        bot_session_id: cursor.bot_session_id,
        bot_session_title: cursor.bot_session_title,
        bot_session_target: cursor.bot_session_target,
        brief_path,
        recent_entries,
    }
}

/// 追加一条增量变更记录并刷新 `.loomtree/agent_brief.md`
pub fn record_workspace_change(
    root_path_str: &str,
    action: &str,
    target: &str,
    summary: &str,
) -> Result<WorkspaceSyncStatus, IoError> {
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }

    let mut entries = read_change_log(&root_path);
    let next_seq = entries.last().map(|e| e.seq + 1).unwrap_or(1);
    entries.push(ChangeLogEntry {
        seq: next_seq,
        timestamp: Utc::now().to_rfc3339(),
        action: action.to_string(),
        target: target.to_string(),
        summary: clean_single_line_text(summary),
    });

    if entries.len() > MAX_CHANGE_LOG_ENTRIES {
        let drop_cnt = entries.len() - MAX_CHANGE_LOG_ENTRIES;
        entries.drain(0..drop_cnt);
    }

    let mut lines = String::new();
    for entry in &entries {
        if let Ok(line) = serde_json::to_string(entry) {
            lines.push_str(&line);
            lines.push('\n');
        }
    }
    atomic_write_string(&root_path.join(".loomtree").join("change_log.jsonl"), &lines)?;
    let _ = write_agent_brief(&root_path, &entries);
    Ok(build_sync_status(&root_path, &entries))
}

/// 查询同步状态（若尚未生成 agent_brief.md 则顺手补一份初始摘要）
pub fn get_workspace_sync_status(root_path_str: &str) -> Result<WorkspaceSyncStatus, IoError> {
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }
    let entries = read_change_log(&root_path);
    let brief_path = root_path.join(".loomtree").join("agent_brief.md");
    if !brief_path.is_file() {
        let _ = write_agent_brief(&root_path, &entries);
    }
    Ok(build_sync_status(&root_path, &entries))
}

/// 组装待推送消息：优先发送未同步增量记录，若无增量则附带当前 agent_brief.md 快照
pub fn build_pending_sync_message(
    root_path_str: &str,
) -> Result<(String, String, u64, usize), IoError> {
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }
    let entries = read_change_log(&root_path);
    let cursor = read_sync_cursor(&root_path);
    let brief_path = write_agent_brief(&root_path, &entries)?;
    let brief_md = read_text_optional(&brief_path);

    let pending: Vec<&ChangeLogEntry> = entries
        .iter()
        .filter(|e| e.seq > cursor.last_synced_seq)
        .collect();
    let max_seq = entries.last().map(|e| e.seq).unwrap_or(cursor.last_synced_seq);

    if pending.is_empty() {
        let subject = "LoomTree 工作区当前状态快照同步".to_string();
        let body = format!(
            "当前没有新增的未同步变更，以下是最新工作区快照供对齐：\n\n{brief_md}"
        );
        return Ok((subject, body, max_seq, 0));
    }

    let count = pending.len();
    let subject = format!("LoomTree 工作区增量变更同步（{count} 条）");
    let mut body = String::new();
    body.push_str(&format!(
        "我在 LoomTree 桌面端做了 {count} 处本地更新（工作区：`{}`），请对齐以下增量变更与最新快照：\n\n## 本次增量变更\n",
        root_path.to_string_lossy()
    ));
    for e in pending {
        body.push_str(&format!(
            "- #{} [{}] `{}` `{}`：{}\n",
            e.seq, e.timestamp, e.action, e.target, e.summary
        ));
    }
    body.push_str(&format!("\n---\n\n{brief_md}"));
    Ok((subject, body, max_seq, count))
}

fn normalize_bot_address(raw: &str) -> Result<String, IoError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(IoError::InvalidInput("目标 Bot 名称不能为空".to_string()));
    }
    if trimmed.starts_with("orca_session_id:") || trimmed.starts_with("bot:") {
        Ok(trimmed.to_string())
    } else {
        Ok(format!("bot:{trimmed}"))
    }
}

pub fn resolve_orca_cli_path(custom_path: Option<&str>) -> Option<PathBuf> {
    if let Some(custom) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(custom);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Ok(env_cmd) = std::env::var("ORCA_CLI_COMMAND") {
        let trimmed = env_cmd.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    if cfg!(windows) {
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            let default_exe = PathBuf::from(local_app_data)
                .join("Programs")
                .join("orca")
                .join("resources")
                .join("bin")
                .join("orca.exe");
            if default_exe.is_file() {
                return Some(default_exe);
            }
        }
    }
    Some(PathBuf::from("orca"))
}

pub(crate) fn run_orca_cli(cli_path: &Path, args: &[&str]) -> Result<std::process::Output, IoError> {
    let mut cmd = std::process::Command::new(cli_path);
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.output().map_err(|e| {
        IoError::Sync(format!(
            "无法调用 orca CLI（{}）: {e}。可在设置中手动指定路径",
            cli_path.display()
        ))
    })
}

fn extract_bot_home_chat_id(json_text: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(json_text).ok()?;
    let chats = parsed.get("result")?.get("chats")?.as_array()?;
    let mut fallback: Option<String> = None;
    for chat in chats {
        let closed = chat.get("closed").and_then(|v| v.as_bool()).unwrap_or(false);
        if closed {
            continue;
        }
        let id = chat
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())?;
        let is_home = chat.get("home").and_then(|v| v.as_bool()).unwrap_or(false);
        if is_home {
            return Some(id.to_string());
        }
        if fallback.is_none() {
            fallback = Some(id.to_string());
        }
    }
    fallback
}

fn extract_agent_session_id_for_bot(json_text: &str, bot_name: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(json_text).ok()?;
    let agents = parsed.get("result")?.get("agents")?.as_array()?;
    for agent in agents {
        let kind = agent.get("kind").and_then(|v| v.as_str()).unwrap_or("");
        if kind != "chat" {
            continue;
        }
        let workspace = agent.get("workspace").and_then(|v| v.as_str()).unwrap_or("");
        let title = agent.get("title").and_then(|v| v.as_str()).unwrap_or("");
        if workspace == bot_name || title == bot_name {
            let sid = agent
                .get("orcaSessionId")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())?;
            return Some(sid.to_string());
        }
    }
    None
}

fn resolve_bot_session_id(cli_path: &Path, target_bot: &str) -> Result<String, IoError> {
    if target_bot.starts_with("orca_session_id:") {
        return Ok(target_bot.to_string());
    }
    let short_name = target_bot
        .strip_prefix("bot:")
        .unwrap_or(target_bot)
        .trim();

    if let Ok(out) = run_orca_cli(cli_path, &["bot", "chats", "--bot", short_name, "--json"]) {
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            if let Some(chat_id) = extract_bot_home_chat_id(&stdout) {
                return Ok(format!("orca_session_id:{chat_id}"));
            }
        }
    }

    if let Ok(out) = run_orca_cli(cli_path, &["agent", "list", "--json"]) {
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            if let Some(sid) = extract_agent_session_id_for_bot(&stdout, short_name) {
                return Ok(format!("orca_session_id:{sid}"));
            }
        }
    }

    Err(IoError::Sync(format!(
        "未找到 Bot「{short_name}」可用的活跃对话，请先在 Orca 中打开该 Bot 主会话"
    )))
}

fn normalize_dir_key(raw: &str) -> String {
    let mut s = raw.trim().replace('\\', "/");
    while s.len() > 1 && s.ends_with('/') {
        // 保留 Windows 盘符根目录如 C:/
        if s.len() == 3 && s.as_bytes()[1] == b':' {
            break;
        }
        s.pop();
    }
    if cfg!(windows) {
        s.to_lowercase()
    } else {
        s
    }
}

fn build_dedicated_session_title(workspace_name: &str) -> String {
    let cleaned = clean_single_line_text(workspace_name);
    let label = if cleaned.is_empty() {
        "工作区".to_string()
    } else {
        truncate_chars(&cleaned, 32)
    };
    format!("LoomTree同步 · {label}")
}

fn ensure_session_id_prefix(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with("orca_session_id:") {
        trimmed.to_string()
    } else {
        format!("orca_session_id:{trimmed}")
    }
}

fn extract_default_agent_id(json_text: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(json_text).ok()?;
    let agents = parsed.get("result")?.get("agents")?.as_array()?;
    let mut first_id: Option<String> = None;
    for agent in agents {
        let id = agent
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())?;
        if first_id.is_none() {
            first_id = Some(id.to_string());
        }
        if agent.get("default").and_then(|v| v.as_bool()) == Some(true) {
            return Some(id.to_string());
        }
    }
    first_id
}

fn extract_bot_agent_id(json_text: &str, bot_name: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(json_text).ok()?;
    let bots = parsed.get("result")?.get("bots")?.as_array()?;
    for bot in bots {
        let name = bot.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
        if name == bot_name {
            return bot
                .get("agent")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string());
        }
    }
    None
}

/// 从 `orca bot list --json` 输出中提取本机可用 Bot 列表
pub fn extract_local_orca_bots(json_text: &str) -> Vec<LocalOrcaBotInfo> {
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(json_text) else {
        return Vec::new();
    };
    let Some(bots) = parsed
        .get("result")
        .and_then(|r| r.get("bots"))
        .and_then(|v| v.as_array())
    else {
        return Vec::new();
    };

    let mut result = Vec::new();
    for bot in bots {
        let name = bot
            .get("name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        if name.is_empty() {
            continue;
        }
        let id = bot
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or(&name)
            .to_string();
        let agent = bot
            .get("agent")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        let paused = bot.get("paused").and_then(|v| v.as_bool()).unwrap_or(false);
        let chat_count = bot
            .get("chats")
            .and_then(|c| c.get("count"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as usize;

        result.push(LocalOrcaBotInfo {
            id,
            name,
            agent,
            paused,
            chat_count,
        });
    }
    result
}

/// 只读探测本机 Orca 中已配置的 Bot 列表（失败或未安装 CLI 时安全返回空列表）
pub fn list_local_orca_bots(custom_orca_cli: Option<&str>) -> Vec<LocalOrcaBotInfo> {
    let Some(cli_path) = resolve_orca_cli_path(custom_orca_cli) else {
        return Vec::new();
    };
    match run_orca_cli(&cli_path, &["bot", "list", "--json"]) {
        Ok(out) if out.status.success() => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            extract_local_orca_bots(&stdout)
        }
        _ => Vec::new(),
    }
}

fn extract_worktree_info(json_text: &str) -> Option<(String, String)> {
    let parsed: serde_json::Value = serde_json::from_str(json_text).ok()?;
    let wt = parsed.get("result")?.get("worktree")?;
    let id = wt
        .get("id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())?;
    let selector = wt
        .get("address")
        .and_then(|a| a.get("worktree"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(id);
    Some((id.to_string(), selector.to_string()))
}

fn extract_existing_sync_chat_for_worktree(
    json_text: &str,
    worktree_id: &str,
    expected_title: &str,
) -> Option<(String, String)> {
    let parsed: serde_json::Value = serde_json::from_str(json_text).ok()?;
    let agents = parsed.get("result")?.get("agents")?.as_array()?;
    let mut best: Option<(i64, bool, String, String)> = None;
    for agent in agents {
        if agent.get("kind").and_then(|v| v.as_str()).unwrap_or("") != "chat" {
            continue;
        }
        if agent.get("worktreeId").and_then(|v| v.as_str()).unwrap_or("") != worktree_id {
            continue;
        }
        let title = agent.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
        let exact = title == expected_title;
        if !exact && !title.starts_with("LoomTree同步") {
            continue;
        }
        let Some(sid) = agent
            .get("orcaSessionId")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let updated_at = agent.get("updatedAt").and_then(|v| v.as_i64()).unwrap_or(0);
        let replace = match &best {
            None => true,
            Some((best_ts, best_exact, _, _)) => {
                (exact && !*best_exact) || (exact == *best_exact && updated_at > *best_ts)
            }
        };
        if replace {
            best = Some((updated_at, exact, ensure_session_id_prefix(sid), title.to_string()));
        }
    }
    best.map(|(_, _, sid, title)| (sid, title))
}

fn extract_existing_bot_dedicated_chat(
    json_text: &str,
    expected_title: &str,
) -> Option<(String, String)> {
    let parsed: serde_json::Value = serde_json::from_str(json_text).ok()?;
    let chats = parsed.get("result")?.get("chats")?.as_array()?;
    let mut fallback: Option<(String, String)> = None;
    for chat in chats {
        let closed = chat.get("closed").and_then(|v| v.as_bool()).unwrap_or(false);
        let is_home = chat.get("home").and_then(|v| v.as_bool()).unwrap_or(false);
        if closed || is_home {
            continue;
        }
        let title = chat.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
        let Some(id) = chat
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        if title == expected_title {
            return Some((ensure_session_id_prefix(id), title.to_string()));
        }
        if title.starts_with("LoomTree同步") && fallback.is_none() {
            fallback = Some((ensure_session_id_prefix(id), title.to_string()));
        }
    }
    fallback
}

fn extract_bot_worktree_id(json_text: &str, bot_name: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(json_text).ok()?;
    let agents = parsed.get("result")?.get("agents")?.as_array()?;
    for agent in agents {
        let workspace = agent.get("workspace").and_then(|v| v.as_str()).unwrap_or("").trim();
        let title = agent.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
        if workspace == bot_name || title == bot_name {
            if let Some(wt_id) = agent
                .get("worktreeId")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                return Some(wt_id.to_string());
            }
        }
    }
    None
}

fn extract_launched_session_id(json_text: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(json_text).ok()?;
    let result = parsed.get("result")?;
    let candidates = [
        result.get("orcaSessionId"),
        result.get("sessionId"),
        result.get("chat").and_then(|c| c.get("orcaSessionId")),
        result.get("chat").and_then(|c| c.get("id")),
        result.get("outcome").and_then(|o| o.get("orcaSessionId")),
        result.get("outcome").and_then(|o| o.get("sessionId")),
        result.get("agent").and_then(|a| a.get("orcaSessionId")),
    ];
    for val in candidates.into_iter().flatten() {
        if let Some(s) = val.as_str().map(str::trim).filter(|s| !s.is_empty()) {
            return Some(ensure_session_id_prefix(s));
        }
    }
    None
}

fn send_to_existing_session(
    cli_path: &Path,
    session_id: &str,
    message: &str,
) -> Result<String, IoError> {
    let output = run_orca_cli(
        cli_path,
        &["agent", "send", "--id", session_id, "--text", message, "--json"],
    )?;
    let stdout_str = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr_str = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if !output.status.success() {
        let detail = if !stderr_str.is_empty() {
            stderr_str
        } else {
            stdout_str
        };
        return Err(IoError::Sync(format!(
            "orca agent send 执行失败（exit={}）: {}",
            output.status, detail
        )));
    }
    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&stdout_str) {
        if parsed.get("ok").and_then(|b| b.as_bool()) == Some(false) {
            let err_msg = parsed
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(|m| m.as_str())
                .unwrap_or(&stdout_str);
            return Err(IoError::Sync(format!("orca agent send 返回失败: {err_msg}")));
        }
    }
    Ok(stdout_str)
}

pub(crate) fn ensure_project_worktree(cli_path: &Path, target_dir: &str) -> Result<(String, String), IoError> {
    let path_selector = format!("path:{target_dir}");
    if let Ok(out) = run_orca_cli(cli_path, &["worktree", "show", "--worktree", &path_selector, "--json"]) {
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            if let Some(info) = extract_worktree_info(&stdout) {
                return Ok(info);
            }
        }
    }

    let kind = if Path::new(target_dir).join(".git").exists() {
        "git"
    } else {
        "folder"
    };
    let add_out = run_orca_cli(cli_path, &["repo", "add", "--path", target_dir, "--kind", kind, "--json"])?;
    if !add_out.status.success() {
        let stderr = String::from_utf8_lossy(&add_out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&add_out.stdout).trim().to_string();
        return Err(IoError::Sync(format!(
            "无法将项目目录注册到 Orca（{target_dir}）: {}",
            if !stderr.is_empty() { stderr } else { stdout }
        )));
    }

    let retry = run_orca_cli(cli_path, &["worktree", "show", "--worktree", &path_selector, "--json"])?;
    let retry_stdout = String::from_utf8_lossy(&retry.stdout).trim().to_string();
    if retry.status.success() {
        if let Some(info) = extract_worktree_info(&retry_stdout) {
            return Ok(info);
        }
    }
    Err(IoError::Sync(format!(
        "已在 Orca 注册目录但未能获取 worktree 句柄（{target_dir}）: {retry_stdout}"
    )))
}

fn extract_latest_chat_for_worktree(json_text: &str, worktree_id: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(json_text).ok()?;
    let agents = parsed.get("result")?.get("agents")?.as_array()?;
    let mut best: Option<(i64, String)> = None;
    for agent in agents {
        if agent.get("kind").and_then(|v| v.as_str()).unwrap_or("") != "chat" {
            continue;
        }
        if agent.get("worktreeId").and_then(|v| v.as_str()).unwrap_or("") != worktree_id {
            continue;
        }
        let Some(sid) = agent
            .get("orcaSessionId")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let ts = agent.get("updatedAt").and_then(|v| v.as_i64()).unwrap_or(0);
        if best.as_ref().map(|(b, _)| ts > *b).unwrap_or(true) {
            best = Some((ts, ensure_session_id_prefix(sid)));
        }
    }
    best.map(|(_, sid)| sid)
}

fn launch_and_name_dedicated_chat(
    cli_path: &Path,
    agent_id: &str,
    model_id: Option<&str>,
    effort: Option<&str>,
    worktree_selector: &str,
    worktree_id: &str,
    title: &str,
    first_message: &str,
) -> Result<(String, String), IoError> {
    let mut owned_args: Vec<String> = vec![
        "agent".to_string(),
        "launch".to_string(),
        "--agent".to_string(),
        agent_id.to_string(),
        "--worktree".to_string(),
        worktree_selector.to_string(),
        "--surface".to_string(),
        "chat".to_string(),
    ];

    let trimmed_model = model_id.map(str::trim).filter(|s| !s.is_empty());
    let trimmed_effort = effort.map(str::trim).filter(|s| !s.is_empty());
    if let Some(m) = trimmed_model {
        owned_args.push("--model".to_string());
        owned_args.push(m.to_string());
        // Orca CLI 硬约束：--effort 必须与 --model 同时传递
        if let Some(ef) = trimmed_effort {
            owned_args.push("--effort".to_string());
            owned_args.push(ef.to_string());
        }
    }

    owned_args.push("--prompt".to_string());
    owned_args.push(first_message.to_string());
    owned_args.push("--json".to_string());

    let arg_refs: Vec<&str> = owned_args.iter().map(String::as_str).collect();
    let out = run_orca_cli(cli_path, &arg_refs)?;
    let stdout_str = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let stderr_str = String::from_utf8_lossy(&out.stderr).trim().to_string();

    if !out.status.success() {
        let detail = if !stderr_str.is_empty() {
            stderr_str
        } else {
            stdout_str
        };
        return Err(IoError::Sync(format!(
            "新建专属会话失败（exit={}）: {detail}",
            out.status
        )));
    }
    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&stdout_str) {
        if parsed.get("ok").and_then(|b| b.as_bool()) == Some(false) {
            let err_msg = parsed
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(|m| m.as_str())
                .unwrap_or(&stdout_str);
            return Err(IoError::Sync(format!("新建专属会话返回失败: {err_msg}")));
        }
    }

    let mut session_id = extract_launched_session_id(&stdout_str);
    if session_id.is_none() {
        if let Ok(list_out) = run_orca_cli(cli_path, &["agent", "list", "--json"]) {
            if list_out.status.success() {
                let list_stdout = String::from_utf8_lossy(&list_out.stdout);
                session_id = extract_latest_chat_for_worktree(&list_stdout, worktree_id);
            }
        }
    }

    let sid = session_id.ok_or_else(|| {
        IoError::Sync(format!(
            "已启动新会话但未能解析会话 ID，请检查返回体：{stdout_str}"
        ))
    })?;

    // 尽力命名标签页，方便用户在 Orca 里一眼识别专属交接会话
    let _ = run_orca_cli(
        cli_path,
        &["chat", "rename", "--session", &sid, "--name", title, "--json"],
    );

    Ok((sid, stdout_str))
}

pub(crate) fn resolve_default_agent_id(cli_path: &Path) -> String {
    if let Ok(out) = run_orca_cli(cli_path, &["agent", "installed", "--json"]) {
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            if let Some(id) = extract_default_agent_id(&stdout) {
                return id;
            }
        }
    }
    "antigravity".to_string()
}

/// 解绑当前工作区记录的专属同步会话（下次同步时将重新匹配或新建）
pub fn reset_sync_session_binding(
    root_path_str: &str,
    scope: &str,
) -> Result<WorkspaceSyncStatus, IoError> {
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }
    let mut cursor = read_sync_cursor(&root_path);
    match scope.trim() {
        "project" => {
            cursor.project_session_id = None;
            cursor.project_session_title = None;
            cursor.project_session_dir = None;
        }
        "bot" => {
            cursor.bot_session_id = None;
            cursor.bot_session_title = None;
            cursor.bot_session_target = None;
        }
        _ => {
            cursor.project_session_id = None;
            cursor.project_session_title = None;
            cursor.project_session_dir = None;
            cursor.bot_session_id = None;
            cursor.bot_session_title = None;
            cursor.bot_session_target = None;
        }
    }
    write_sync_cursor(&root_path, &cursor)?;
    get_workspace_sync_status(root_path_str)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrcaEffortOption {
    pub value: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrcaModelInfo {
    pub id: String,
    pub label: String,
    pub is_default: bool,
    pub efforts: Vec<OrcaEffortOption>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_effort: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrcaAgentCatalogEntry {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    pub models: Vec<OrcaModelInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrcaBotRuntimeUpdateResult {
    pub bot_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    pub message: String,
}

fn parse_effort_array(val: Option<&serde_json::Value>) -> Vec<OrcaEffortOption> {
    let Some(arr) = val.and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in arr {
        let Some(value) = item
            .get("value")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let label = item
            .get("label")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(value);
        out.push(OrcaEffortOption {
            value: value.to_string(),
            label: label.to_string(),
        });
    }
    out
}

fn parse_models_array(val: Option<&serde_json::Value>) -> Vec<OrcaModelInfo> {
    let Some(arr) = val.and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    let mut models = Vec::new();
    for item in arr {
        let Some(id) = item
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let label = item
            .get("label")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(id);
        let is_default = item
            .get("isDefault")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        // 优先取 efforts；若为空则回退读取 chatEfforts（兼容仅提供 chatEfforts 的 Agent）
        let mut efforts = parse_effort_array(item.get("efforts"));
        if efforts.is_empty() {
            efforts = parse_effort_array(item.get("chatEfforts"));
        }
        let default_effort = item
            .get("defaultEffort")
            .or_else(|| item.get("declaredDefaultEffort"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());

        models.push(OrcaModelInfo {
            id: id.to_string(),
            label: label.to_string(),
            is_default,
            efforts,
            default_effort,
        });
    }
    models
}

/// 合并解析 `orca agent installed --json` 与 `orca agent models --json` 输出
pub fn extract_orca_agent_catalog(
    installed_json: &str,
    models_json: &str,
) -> Vec<OrcaAgentCatalogEntry> {
    let mut models_by_agent: HashMap<String, Vec<OrcaModelInfo>> = HashMap::new();
    if let Ok(parsed_models) = serde_json::from_str::<serde_json::Value>(models_json) {
        if let Some(arr) = parsed_models.get("result").and_then(|v| v.as_array()) {
            for entry in arr {
                let Some(agent_id) = entry
                    .get("agent")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                else {
                    continue;
                };
                models_by_agent.insert(
                    agent_id.to_string(),
                    parse_models_array(entry.get("models")),
                );
            }
        }
    }

    let mut catalog = Vec::new();
    if let Ok(parsed_installed) = serde_json::from_str::<serde_json::Value>(installed_json) {
        if let Some(agents) = parsed_installed
            .get("result")
            .and_then(|r| r.get("agents"))
            .and_then(|v| v.as_array())
        {
            for agent in agents {
                let Some(id) = agent
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                else {
                    continue;
                };
                let name = agent
                    .get("name")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(id);
                let is_default = agent
                    .get("default")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let models = models_by_agent.remove(id).unwrap_or_default();
                catalog.push(OrcaAgentCatalogEntry {
                    id: id.to_string(),
                    name: name.to_string(),
                    is_default,
                    models,
                });
            }
        }
    }

    catalog
}

/// 只读探测本机已安装 Agent、可用模型与推理强度档位（失败时安全返回空列表）
pub fn list_local_orca_agents_and_models(
    custom_orca_cli: Option<&str>,
) -> Vec<OrcaAgentCatalogEntry> {
    let Some(cli_path) = resolve_orca_cli_path(custom_orca_cli) else {
        return Vec::new();
    };
    let installed_stdout = match run_orca_cli(&cli_path, &["agent", "installed", "--json"]) {
        Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout).to_string(),
        _ => return Vec::new(),
    };
    let models_stdout = match run_orca_cli(&cli_path, &["agent", "models", "--json"]) {
        Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout).to_string(),
        _ => String::new(),
    };
    extract_orca_agent_catalog(&installed_stdout, &models_stdout)
}

fn resolve_default_model_id_for_agent(cli_path: &Path, agent_id: &str) -> Option<String> {
    let out = run_orca_cli(cli_path, &["agent", "models", "--agent", agent_id, "--json"]).ok()?;
    if !out.status.success() {
        return None;
    }
    let parsed: serde_json::Value = serde_json::from_str(&String::from_utf8_lossy(&out.stdout)).ok()?;
    let models = parse_models_array(parsed.get("result").and_then(|r| r.get("models")));
    models
        .iter()
        .find(|m| m.is_default)
        .or_else(|| models.first())
        .map(|m| m.id.clone())
}

/// 修改已有 Orca Bot 的默认 Agent、模型或推理强度（调用 `orca bot set`）
pub fn update_orca_bot_runtime_config(
    target_bot_raw: &str,
    agent: Option<&str>,
    model: Option<&str>,
    effort: Option<&str>,
    custom_orca_cli: Option<&str>,
) -> Result<OrcaBotRuntimeUpdateResult, IoError> {
    let target_bot = normalize_bot_address(target_bot_raw)?;
    let short_name = target_bot
        .strip_prefix("bot:")
        .unwrap_or(&target_bot)
        .trim()
        .to_string();
    if short_name.is_empty() {
        return Err(IoError::InvalidInput("目标 Bot 名称不能为空".to_string()));
    }

    let agent_clean = agent.map(str::trim).filter(|s| !s.is_empty());
    let model_clean = model.map(str::trim).filter(|s| !s.is_empty());
    let effort_clean = effort.map(str::trim).filter(|s| !s.is_empty());
    if agent_clean.is_none() && model_clean.is_none() && effort_clean.is_none() {
        return Err(IoError::InvalidInput(
            "请至少选择一项要应用的 Agent、模型或推理强度".to_string(),
        ));
    }

    let cli_path = resolve_orca_cli_path(custom_orca_cli)
        .ok_or_else(|| IoError::Sync("未找到可用的 orca CLI 可执行文件".to_string()))?;

    let mut args: Vec<&str> = vec!["bot", "set", "--bot", &short_name];
    if let Some(a) = agent_clean {
        args.push("--agent");
        args.push(a);
    }
    if let Some(m) = model_clean {
        args.push("--model");
        args.push(m);
    }
    if let Some(e) = effort_clean {
        args.push("--effort");
        args.push(e);
    }
    args.push("--json");

    let out = run_orca_cli(&cli_path, &args)?;
    let stdout_str = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let stderr_str = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if !out.status.success() {
        let detail = if !stderr_str.is_empty() {
            stderr_str
        } else {
            stdout_str
        };
        return Err(IoError::Sync(format!(
            "更新 Bot「{short_name}」配置失败（exit={}）: {detail}",
            out.status
        )));
    }
    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&stdout_str) {
        if parsed.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let msg = parsed
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(|m| m.as_str())
                .unwrap_or(&stdout_str);
            return Err(IoError::Sync(format!("更新 Bot 配置失败: {msg}")));
        }
    }

    Ok(OrcaBotRuntimeUpdateResult {
        bot_name: short_name.clone(),
        agent: agent_clean.map(str::to_string),
        model: model_clean.map(str::to_string),
        effort: effort_clean.map(str::to_string),
        message: format!("已更新 Bot「{short_name}」默认运行配置（后续及支持同步的下一轮生效）"),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrcaChatEntry {
    pub role: String,
    pub text: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrcaChatHistory {
    pub bound: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    pub state: String,
    pub entries: Vec<OrcaChatEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrcaChatSendResult {
    pub session_id: String,
    pub session_title: String,
    pub reused_session: bool,
    pub attached_change_count: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    pub status: WorkspaceSyncStatus,
}

/// 从 `orca agent read <sid> --limit <n> --json` 输出中提取聊天历史与状态
pub fn extract_orca_chat_history(json_text: &str) -> (Option<String>, String, Vec<OrcaChatEntry>) {
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(json_text) else {
        return (None, "unknown".to_string(), Vec::new());
    };
    let Some(result) = parsed.get("result") else {
        return (None, "unknown".to_string(), Vec::new());
    };
    let agent = result
        .get("agent")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let state = result
        .get("state")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("unknown")
        .to_string();

    let mut entries = Vec::new();
    if let Some(arr) = result.get("entries").and_then(|v| v.as_array()) {
        for item in arr {
            let role = item
                .get("role")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .unwrap_or("")
                .to_string();
            let text = item
                .get("text")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .unwrap_or("")
                .to_string();
            if text.is_empty() || (role != "user" && role != "assistant") {
                continue;
            }
            let kind = item
                .get("kind")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .unwrap_or("message")
                .to_string();
            entries.push(OrcaChatEntry { role, text, kind });
        }
    }
    (agent, state, entries)
}

fn extract_request_id(json_text: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(json_text).ok()?;
    let result = parsed.get("result")?;
    for key in ["requestId", "id"] {
        if let Some(val) = result
            .get(key)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return Some(val.to_string());
        }
    }
    None
}

fn resolve_existing_orca_session_readonly(
    root_path: &Path,
    cli_path: &Path,
    strategy: &str,
    dedicated_title: &str,
    target_bot_raw: &str,
    project_dir_override: Option<&str>,
) -> Option<(String, String)> {
    let cursor = read_sync_cursor(root_path);
    if strategy == "project_dedicated" {
        let override_dir = project_dir_override.map(str::trim).filter(|s| !s.is_empty());
        let target_dir = override_dir.unwrap_or_else(|| root_path.to_str().unwrap_or(""));
        let dir_key = normalize_dir_key(target_dir);
        let bound_match = cursor
            .project_session_dir
            .as_deref()
            .map(|d| normalize_dir_key(d) == dir_key)
            .unwrap_or(false);
        if bound_match {
            if let Some(sid) = cursor.project_session_id {
                let title = cursor
                    .project_session_title
                    .unwrap_or_else(|| dedicated_title.to_string());
                return Some((sid, title));
            }
        }
        // 只读检查同 worktree 是否已有专属同步会话
        let path_selector = format!("path:{target_dir}");
        if let Ok(wt_out) = run_orca_cli(
            cli_path,
            &["worktree", "show", "--worktree", &path_selector, "--json"],
        ) {
            if wt_out.status.success() {
                if let Some((wt_id, _)) =
                    extract_worktree_info(&String::from_utf8_lossy(&wt_out.stdout))
                {
                    if let Ok(list_out) = run_orca_cli(cli_path, &["agent", "list", "--json"]) {
                        if list_out.status.success() {
                            return extract_existing_sync_chat_for_worktree(
                                &String::from_utf8_lossy(&list_out.stdout),
                                &wt_id,
                                dedicated_title,
                            );
                        }
                    }
                }
            }
        }
        None
    } else if strategy == "bot_dedicated" {
        let target_bot = normalize_bot_address(target_bot_raw).ok()?;
        let short_name = target_bot.strip_prefix("bot:").unwrap_or(&target_bot).trim();
        if cursor.bot_session_target.as_deref() == Some(&target_bot) {
            if let Some(sid) = cursor.bot_session_id {
                let title = cursor
                    .bot_session_title
                    .unwrap_or_else(|| dedicated_title.to_string());
                return Some((sid, title));
            }
        }
        if let Ok(chats_out) =
            run_orca_cli(cli_path, &["bot", "chats", "--bot", short_name, "--json"])
        {
            if chats_out.status.success() {
                return extract_existing_bot_dedicated_chat(
                    &String::from_utf8_lossy(&chats_out.stdout),
                    dedicated_title,
                );
            }
        }
        None
    } else {
        let target_bot = normalize_bot_address(target_bot_raw).ok()?;
        let short_name = target_bot.strip_prefix("bot:").unwrap_or(&target_bot).trim();
        let sid = resolve_bot_session_id(cli_path, &target_bot).ok()?;
        Some((sid, format!("{short_name} · Home")))
    }
}

/// 只读拉取当前项目或 Bot 绑定 Orca 会话的最近对话历史（绝不自动新建会话）
pub fn read_orca_chat_history(
    root_path_str: &str,
    target_bot_raw: &str,
    custom_orca_cli: Option<&str>,
    session_strategy_raw: Option<&str>,
    project_dir_override: Option<&str>,
    limit: usize,
) -> Result<OrcaChatHistory, IoError> {
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }
    let strategy = match session_strategy_raw.map(str::trim).unwrap_or("project_dedicated") {
        "bot_dedicated" => "bot_dedicated",
        "bot_home" => "bot_home",
        _ => "project_dedicated",
    };

    let cli_path = resolve_orca_cli_path(custom_orca_cli)
        .ok_or_else(|| IoError::Sync("未找到可用的 orca CLI 可执行文件".to_string()))?;

    let snap = load_workspace(root_path_str)?;
    let dedicated_title = build_dedicated_session_title(&snap.config.name);

    let Some((session_id, session_title)) = resolve_existing_orca_session_readonly(
        &root_path,
        &cli_path,
        strategy,
        &dedicated_title,
        target_bot_raw,
        project_dir_override,
    ) else {
        return Ok(OrcaChatHistory {
            bound: false,
            session_id: None,
            session_title: None,
            agent: None,
            model: None,
            effort: None,
            state: "unbound".to_string(),
            entries: Vec::new(),
        });
    };

    let clamped = limit.clamp(4, 100);
    let limit_str = clamped.to_string();
    let out = run_orca_cli(
        &cli_path,
        &["agent", "read", &session_id, "--limit", &limit_str, "--json"],
    )?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(IoError::Sync(format!(
            "读取 Orca 会话失败：{}",
            if stderr.is_empty() {
                "会话可能已关闭或暂不可用".to_string()
            } else {
                stderr
            }
        )));
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    let (agent, state, entries) = extract_orca_chat_history(&stdout);
    let cursor = read_sync_cursor(&root_path);
    let (saved_model, saved_effort) = if strategy == "project_dedicated"
        && cursor.project_session_id.as_deref() == Some(session_id.as_str())
    {
        (cursor.project_session_model, cursor.project_session_effort)
    } else {
        (None, None)
    };

    Ok(OrcaChatHistory {
        bound: true,
        session_id: Some(session_id),
        session_title: Some(session_title),
        agent,
        model: saved_model,
        effort: saved_effort,
        state,
        entries,
    })
}

/// 在项目对话面板中直接向 Orca 会话发送指令（可选附带未同步变更或按新配置新开会话）
#[allow(clippy::too_many_arguments)]
pub fn send_orca_chat_message(
    root_path_str: &str,
    user_message: &str,
    attach_pending_changes: bool,
    target_bot_raw: &str,
    custom_orca_cli: Option<&str>,
    session_strategy_raw: Option<&str>,
    project_dir_override: Option<&str>,
    agent_override: Option<&str>,
    model_override: Option<&str>,
    effort_override: Option<&str>,
    start_new_session: bool,
    persona_prompt: Option<&str>,
) -> Result<OrcaChatSendResult, IoError> {
    let trimmed_msg = user_message.trim();
    if trimmed_msg.is_empty() {
        return Err(IoError::InvalidInput("发送内容不能为空".to_string()));
    }
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }

    let strategy = match session_strategy_raw.map(str::trim).unwrap_or("project_dedicated") {
        "bot_dedicated" => "bot_dedicated",
        "bot_home" => "bot_home",
        _ => "project_dedicated",
    };

    let snap = load_workspace(root_path_str)?;
    let dedicated_title = build_dedicated_session_title(&snap.config.name);
    let cli_path = resolve_orca_cli_path(custom_orca_cli)
        .ok_or_else(|| IoError::Sync("未找到可用的 orca CLI 可执行文件".to_string()))?;

    let mut cursor = read_sync_cursor(&root_path);
    let entries = read_change_log(&root_path);
    let pending: Vec<&ChangeLogEntry> = entries
        .iter()
        .filter(|e| e.seq > cursor.last_synced_seq)
        .collect();
    let max_seq = entries
        .last()
        .map(|e| e.seq)
        .unwrap_or(cursor.last_synced_seq);

    let mut attached_change_count = 0usize;
    let mut full_message = format!(
        "[LoomTree 对话 · 项目「{}」 · 工作区：`{}`]\n{}\n\n（如需修改节点、阶段、路线图或待办，请直接编辑该工作区下的文件，LoomTree 会自动实时刷新画布。）",
        snap.config.name,
        root_path.to_string_lossy(),
        trimmed_msg
    );

    if start_new_session && strategy == "project_dedicated" {
        if let Ok(brief_path) = write_agent_brief(&root_path, &entries) {
            full_message.push_str(&format!(
                "\n\n（本轮按新 Agent/模型/推理强度开启了新会话，项目最新摘要：`{}`，请先结合摘要快速衔接上下文。）",
                brief_path.display()
            ));
        }
    }

    if attach_pending_changes && !pending.is_empty() {
        attached_change_count = pending.len();
        let brief_path = write_agent_brief(&root_path, &entries)?;
        let mut diff_section = String::new();
        for e in pending.iter().take(20) {
            diff_section.push_str(&format!(
                "- #{} `{}` `{}`：{}\n",
                e.seq, e.action, e.target, e.summary
            ));
        }
        full_message.push_str(&format!(
            "\n\n---\n顺带附带 {attached_change_count} 条我刚在本地画布做的未同步变更：\n{diff_section}（最新项目摘要：`{}`）",
            brief_path.display()
        ));
    }
    if let Some(persona) = persona_prompt.map(str::trim).filter(|s| !s.is_empty()) {
        full_message.push_str(&format!("\n\n---\n{persona}"));
    }
    if full_message.chars().count() > 12000 {
        full_message = format!(
            "{}\n\n（内容较长已截断）",
            truncate_chars(&full_message, 11800)
        );
    }

    let (session_id, session_title, reused_session, cli_output, effective_target) =
        deliver_message_to_orca_target(
            root_path_str,
            &cli_path,
            strategy,
            target_bot_raw,
            project_dir_override,
            &dedicated_title,
            &full_message,
            &mut cursor,
            agent_override,
            model_override,
            effort_override,
            start_new_session,
        )?;

    if attached_change_count > 0 {
        cursor.last_synced_seq = max_seq;
        cursor.last_synced_at = Some(Utc::now().to_rfc3339());
        cursor.last_target_bot = Some(effective_target);
    }
    write_sync_cursor(&root_path, &cursor)?;

    let request_id = extract_request_id(&cli_output);
    let status = get_workspace_sync_status(root_path_str)?;
    Ok(OrcaChatSendResult {
        session_id,
        session_title,
        reused_session,
        attached_change_count,
        request_id,
        status,
    })
}

#[allow(clippy::too_many_arguments)]
fn deliver_message_to_orca_target(
    root_path_str: &str,
    cli_path: &Path,
    strategy: &str,
    target_bot_raw: &str,
    project_dir_override: Option<&str>,
    dedicated_title: &str,
    full_message: &str,
    cursor: &mut SyncCursor,
    agent_override: Option<&str>,
    model_override: Option<&str>,
    effort_override: Option<&str>,
    start_new_session: bool,
) -> Result<(String, String, bool, String, String), IoError> {
    let session_id: String;
    let session_title: String;
    let reused_session: bool;
    let cli_output: String;
    let effective_target: String;

    if strategy == "project_dedicated" {
        let override_dir = project_dir_override.map(str::trim).filter(|s| !s.is_empty());
        let target_dir = if let Some(custom) = override_dir {
            if !Path::new(custom).is_dir() {
                return Err(IoError::Sync(format!("指定的目标项目目录不存在: {custom}")));
            }
            custom
        } else {
            root_path_str
        };
        let dir_key = normalize_dir_key(target_dir);
        let dir_label = Path::new(target_dir)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(target_dir);
        effective_target = format!("project:{dir_label}");

        let bound_match = cursor
            .project_session_dir
            .as_deref()
            .map(|d| normalize_dir_key(d) == dir_key)
            .unwrap_or(false);
        let mut reused_result: Option<(String, String, String)> = None;
        if !start_new_session && bound_match {
            if let Some(bound_sid) = cursor.project_session_id.clone() {
                if let Ok(out) = send_to_existing_session(cli_path, &bound_sid, full_message) {
                    let title = cursor
                        .project_session_title
                        .clone()
                        .unwrap_or_else(|| dedicated_title.to_string());
                    reused_result = Some((bound_sid, title, out));
                }
            }
        }

        if let Some((sid, title, out)) = reused_result {
            session_id = sid;
            session_title = title;
            cli_output = out;
            reused_session = true;
        } else {
            let (worktree_id, worktree_selector) = ensure_project_worktree(cli_path, target_dir)?;
            let mut found_existing: Option<(String, String, String)> = None;
            if !start_new_session {
                if let Ok(list_out) = run_orca_cli(cli_path, &["agent", "list", "--json"]) {
                    if list_out.status.success() {
                        let list_stdout = String::from_utf8_lossy(&list_out.stdout);
                        if let Some((existing_sid, existing_title)) =
                            extract_existing_sync_chat_for_worktree(
                                &list_stdout,
                                &worktree_id,
                                dedicated_title,
                            )
                        {
                            if let Ok(out) =
                                send_to_existing_session(cli_path, &existing_sid, full_message)
                            {
                                found_existing = Some((existing_sid, existing_title, out));
                            }
                        }
                    }
                }
            }

            if let Some((sid, title, out)) = found_existing {
                session_id = sid;
                session_title = title;
                cli_output = out;
                reused_session = true;
            } else {
                let agent_id = agent_override
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .unwrap_or_else(|| resolve_default_agent_id(cli_path));
                let mut model_resolved = model_override
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                let effort_resolved = effort_override
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                if model_resolved.is_none() && effort_resolved.is_some() {
                    model_resolved = resolve_default_model_id_for_agent(cli_path, &agent_id);
                }
                let final_effort = if model_resolved.is_some() {
                    effort_resolved
                } else {
                    None
                };
                let (new_sid, out) = launch_and_name_dedicated_chat(
                    cli_path,
                    &agent_id,
                    model_resolved.as_deref(),
                    final_effort.as_deref(),
                    &worktree_selector,
                    &worktree_id,
                    dedicated_title,
                    full_message,
                )?;
                session_id = new_sid;
                session_title = dedicated_title.to_string();
                cli_output = out;
                reused_session = false;
                cursor.project_session_agent = Some(agent_id);
                cursor.project_session_model = model_resolved;
                cursor.project_session_effort = final_effort;
            }

            cursor.project_session_id = Some(session_id.clone());
            cursor.project_session_title = Some(session_title.clone());
            cursor.project_session_dir = Some(target_dir.to_string());
        }
    } else if strategy == "bot_dedicated" {
        let target_bot = normalize_bot_address(target_bot_raw)?;
        let short_name = target_bot.strip_prefix("bot:").unwrap_or(&target_bot).trim();
        effective_target = target_bot.clone();

        let mut reused_result: Option<(String, String, String)> = None;
        if cursor.bot_session_target.as_deref() == Some(&target_bot) {
            if let Some(bound_sid) = cursor.bot_session_id.clone() {
                if let Ok(out) = send_to_existing_session(cli_path, &bound_sid, full_message) {
                    let title = cursor
                        .bot_session_title
                        .clone()
                        .unwrap_or_else(|| dedicated_title.to_string());
                    reused_result = Some((bound_sid, title, out));
                }
            }
        }

        if let Some((sid, title, out)) = reused_result {
            session_id = sid;
            session_title = title;
            cli_output = out;
            reused_session = true;
        } else {
            let mut found_existing: Option<(String, String, String)> = None;
            if let Ok(chats_out) =
                run_orca_cli(cli_path, &["bot", "chats", "--bot", short_name, "--json"])
            {
                if chats_out.status.success() {
                    let chats_stdout = String::from_utf8_lossy(&chats_out.stdout);
                    if let Some((existing_sid, existing_title)) =
                        extract_existing_bot_dedicated_chat(&chats_stdout, dedicated_title)
                    {
                        if let Ok(out) =
                            send_to_existing_session(cli_path, &existing_sid, full_message)
                        {
                            found_existing = Some((existing_sid, existing_title, out));
                        } else {
                            let raw_id = existing_sid
                                .strip_prefix("orca_session_id:")
                                .unwrap_or(&existing_sid);
                            let _ = run_orca_cli(
                                cli_path,
                                &["bot", "chats", "open", raw_id, "--bot", short_name, "--json"],
                            );
                            if let Ok(out) =
                                send_to_existing_session(cli_path, &existing_sid, full_message)
                            {
                                found_existing = Some((existing_sid, existing_title, out));
                            }
                        }
                    }
                }
            }

            if let Some((sid, title, out)) = found_existing {
                session_id = sid;
                session_title = title;
                cli_output = out;
                reused_session = true;
            } else {
                let list_out = run_orca_cli(cli_path, &["agent", "list", "--json"])?;
                let list_stdout = String::from_utf8_lossy(&list_out.stdout);
                let bot_wt_id = extract_bot_worktree_id(&list_stdout, short_name).ok_or_else(
                    || {
                        IoError::Sync(format!(
                            "未找到 Bot「{short_name}」的工作区句柄，请先在 Orca 打开该 Bot，或在设置中切回「项目独立会话」"
                        ))
                    },
                )?;
                let bot_agent = run_orca_cli(cli_path, &["bot", "list", "--json"])
                    .ok()
                    .and_then(|o| {
                        extract_bot_agent_id(&String::from_utf8_lossy(&o.stdout), short_name)
                    })
                    .unwrap_or_else(|| resolve_default_agent_id(cli_path));

                let (new_sid, out) = launch_and_name_dedicated_chat(
                    cli_path,
                    &bot_agent,
                    None,
                    None,
                    &bot_wt_id,
                    &bot_wt_id,
                    dedicated_title,
                    full_message,
                )
                .map_err(|e| {
                    IoError::Sync(format!(
                        "{e}。若 Orca 限制外部直接为 Bot 新建标签，请在设置中切换为「项目独立会话」"
                    ))
                })?;
                session_id = new_sid;
                session_title = dedicated_title.to_string();
                cli_output = out;
                reused_session = false;
            }

            cursor.bot_session_id = Some(session_id.clone());
            cursor.bot_session_title = Some(session_title.clone());
            cursor.bot_session_target = Some(target_bot);
        }
    } else {
        let target_bot = normalize_bot_address(target_bot_raw)?;
        let short_name = target_bot.strip_prefix("bot:").unwrap_or(&target_bot).trim();
        session_id = resolve_bot_session_id(cli_path, &target_bot)?;
        cli_output = send_to_existing_session(cli_path, &session_id, full_message)?;
        session_title = format!("{short_name} · Home");
        reused_session = true;
        effective_target = target_bot;
    }

    Ok((session_id, session_title, reused_session, cli_output, effective_target))
}

/// 主动调用本机 orca CLI 推送同步消息：优先复用当前工作区已绑定的专属会话，无会话时才新建并绑定
pub fn push_sync_to_orca_bot(
    root_path_str: &str,
    target_bot_raw: &str,
    custom_orca_cli: Option<&str>,
    session_strategy_raw: Option<&str>,
    project_dir_override: Option<&str>,
) -> Result<SyncPushResult, IoError> {
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }

    let strategy = match session_strategy_raw.map(str::trim).unwrap_or("project_dedicated") {
        "bot_dedicated" => "bot_dedicated",
        "bot_home" => "bot_home",
        _ => "project_dedicated",
    };

    let snap = load_workspace(root_path_str)?;
    let dedicated_title = build_dedicated_session_title(&snap.config.name);
    let (subject, body, max_seq, sent_count) = build_pending_sync_message(root_path_str)?;

    let payload_path = root_path.join(".loomtree").join("last_sync_payload.md");
    atomic_write_string(&payload_path, &body)?;

    let cli_path = resolve_orca_cli_path(custom_orca_cli)
        .ok_or_else(|| IoError::Sync("未找到可用的 orca CLI 可执行文件".to_string()))?;

    let mut full_message = format!(
        "【{subject}】\n\n{body}\n\n（完整快照文件：`{}`）",
        payload_path.display()
    );
    if full_message.chars().count() > 12000 {
        full_message = format!(
            "{}\n\n（内容较长已截断，请直接读取完整快照文件）",
            truncate_chars(&full_message, 11800)
        );
    }

    let mut cursor = read_sync_cursor(&root_path);
    let (session_id, session_title, reused_session, cli_output, effective_target) =
        deliver_message_to_orca_target(
            root_path_str,
            &cli_path,
            strategy,
            target_bot_raw,
            project_dir_override,
            &dedicated_title,
            &full_message,
            &mut cursor,
            None,
            None,
            None,
            false,
        )?;

    let synced_at = Utc::now().to_rfc3339();
    cursor.last_synced_seq = max_seq;
    cursor.last_synced_at = Some(synced_at.clone());
    cursor.last_target_bot = Some(effective_target.clone());
    write_sync_cursor(&root_path, &cursor)?;

    let status = get_workspace_sync_status(root_path_str)?;
    Ok(SyncPushResult {
        sent_count,
        target_bot: effective_target,
        subject,
        synced_at,
        cli_output,
        session_strategy: strategy.to_string(),
        session_id,
        session_title,
        reused_session,
        status,
    })
}

fn dir_total_bytes(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            total += dir_total_bytes(&p);
        } else if let Ok(meta) = p.metadata() {
            total += meta.len();
        }
    }
    total
}

/// 统计 `.loomtree/trash/` 下的软删除节点数量与体积
pub fn inspect_workspace_trash(root_path_str: &str) -> Result<TrashSummary, IoError> {
    let root_path = PathBuf::from(root_path_str);
    if !root_path.is_dir() {
        return Err(IoError::InvalidWorkspace(root_path_str.to_string()));
    }
    let trash_path = root_path.join(".loomtree").join("trash");
    let (entry_count, total_bytes) = if trash_path.is_dir() {
        let count = fs::read_dir(&trash_path)
            .map(|it| it.flatten().filter(|e| e.path().is_dir()).count())
            .unwrap_or(0);
        let bytes = dir_total_bytes(&trash_path);
        (count, bytes)
    } else {
        (0, 0)
    };
    Ok(TrashSummary {
        trash_dir: trash_path.to_string_lossy().to_string(),
        entry_count,
        total_bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn infer_types_matches_spec() {
        assert_eq!(infer_artifact_type("analysis.md"), "markdown");
        assert_eq!(infer_artifact_type("query.SQL"), "sql");
        assert_eq!(infer_artifact_type("result.csv"), "data_table");
        assert_eq!(infer_artifact_type("script.py"), "code");
        assert_eq!(infer_artifact_type("readme.bin"), "other");
    }

    #[test]
    fn reject_path_traversal_segments() {
        assert!(validate_single_segment("../secret").is_err());
        assert!(validate_single_segment("a/b").is_err());
        assert!(validate_single_segment("").is_err());
        assert!(validate_single_segment("query_orders.sql").is_ok());
    }

    #[test]
    fn load_demo_workspace_and_discover_artifacts() {
        let demo = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("examples")
            .join("demo-workspace");
        let snap = load_workspace(demo.to_str().unwrap()).expect("加载演示工作区失败");
        assert!(snap.warnings.is_empty(), "不应有解析告警: {:?}", snap.warnings);
        assert_eq!(snap.nodes.len(), 7);

        let sql_node = snap
            .nodes
            .iter()
            .find(|n| n.id == "node_sql_reconcile")
            .expect("缺少 node_sql_reconcile");
        assert_eq!(sql_node.status, "IN_PROGRESS");
        assert!(sql_node
            .artifacts
            .iter()
            .any(|a| a.file_name == "reconcile_revenue.sql" && a.artifact_type == "sql"));
        assert!(sql_node
            .artifacts
            .iter()
            .any(|a| a.file_name == "diff_sample.csv" && a.artifact_type == "data_table"));
    }

    #[test]
    fn phase1_external_write_status_and_sql_autodiscovery() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp_root = std::env::temp_dir().join(format!("loomtree_phase1_test_{nanos}"));
        let node_dir = tmp_root.join("nodes").join("node_live_001");
        fs::create_dir_all(&node_dir).unwrap();

        fs::write(
            tmp_root.join("workspace.json"),
            r#"{"id":"ws_test","name":"Live Test","goal":"验收","globalAnchor":""}"#,
        )
        .unwrap();
        fs::write(
            node_dir.join("meta.yaml"),
            "id: node_live_001\ntitle: 测试实时节点\nstatus: UNSTARTED\nparentId: null\n",
        )
        .unwrap();

        let snap1 = load_workspace(tmp_root.to_str().unwrap()).unwrap();
        assert_eq!(snap1.nodes[0].status, "UNSTARTED");
        assert!(snap1.nodes[0].artifacts.is_empty());

        // 模拟外部 Agent（含 Windows PowerShell 带 UTF-8 BOM 写入）改写状态为 IN_PROGRESS 并直接写入 .sql
        fs::write(
            node_dir.join("meta.yaml"),
            "\u{feff}id: node_live_001\ntitle: 测试实时节点\nstatus: IN_PROGRESS\nparentId: null\n",
        )
        .unwrap();
        fs::write(
            node_dir.join("live_probe.sql"),
            "\u{feff}SELECT COUNT(*) FROM dwd_orders;",
        )
        .unwrap();

        let snap2 = load_workspace(tmp_root.to_str().unwrap()).unwrap();
        assert!(snap2.warnings.is_empty(), "带 UTF-8 BOM 不应触发解析告警: {:?}", snap2.warnings);
        assert_eq!(snap2.nodes[0].status, "IN_PROGRESS");
        assert!(snap2.nodes[0]
            .artifacts
            .iter()
            .any(|a| a.file_name == "live_probe.sql" && a.artifact_type == "sql"));

        let content =
            read_artifact_content(tmp_root.to_str().unwrap(), "node_live_001", "live_probe.sql")
                .unwrap();
        assert_eq!(content.artifact_type, "sql");
        assert!(!content.content.starts_with('\u{feff}'));
        assert!(content.content.contains("SELECT COUNT(*)"));

        let _ = fs::remove_dir_all(&tmp_root);
    }

    #[test]
    fn remember_last_workspace_persists_and_falls_back() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp_root = std::env::temp_dir().join(format!("loomtree_app_state_test_{nanos}"));
        let state_file = tmp_root.join("app_state.json");
        let ws_dir = tmp_root.join("my_project");
        fs::create_dir_all(&ws_dir).unwrap();

        save_last_workspace_path(&state_file, ws_dir.to_str().unwrap()).unwrap();
        assert_eq!(
            resolve_startup_workspace_path(&state_file).as_deref(),
            Some(ws_dir.to_str().unwrap())
        );

        // 目录被移除后不应返回失效路径
        fs::remove_dir_all(&ws_dir).unwrap();
        let fallback = resolve_startup_workspace_path(&state_file);
        assert_ne!(fallback.as_deref(), Some(ws_dir.to_str().unwrap()));

        let _ = fs::remove_dir_all(&tmp_root);
    }

    #[test]
    fn load_demo_workspace_zero_warnings() {
        let ws = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("examples")
            .join("demo-workspace");
        assert!(ws.is_dir(), "仓库应包含示例工作区 examples/demo-workspace");
        let snap = load_workspace(ws.to_str().unwrap()).expect("加载示例工作区失败");
        assert!(snap.warnings.is_empty(), "不应有解析告警: {:?}", snap.warnings);
        assert!(!snap.nodes.is_empty(), "示例工作区应包含至少一个节点");
    }

    #[test]
    fn crud_workspace_config_markdown_and_nodes_soft_delete() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp_root = std::env::temp_dir().join(format!("loomtree_crud_test_{nanos}"));
        fs::create_dir_all(tmp_root.join("nodes")).unwrap();
        let root_str = tmp_root.to_str().unwrap();

        fs::write(
            tmp_root.join("workspace.json"),
            r#"{"id":"ws_crud","name":"Init","goal":"g0","globalAnchor":"a0","createdAt":"2026-12-01T00:00:00Z","updatedAt":"2026-12-01T00:00:00Z"}"#,
        )
        .unwrap();
        fs::write(
            tmp_root.join("todos.md"),
            "# 待办\r\n\r\n普通备注行\r\n- [ ] 旧任务 due:2026-12-26\r\n",
        )
        .unwrap();

        // 1. 更新 workspace.json
        let cfg = update_workspace_config(
            root_str,
            "新项目名".into(),
            "新主干目标".into(),
            "新红线锚点".into(),
        )
        .unwrap();
        assert_eq!(cfg.id, "ws_crud");
        assert_eq!(cfg.name, "新项目名");
        assert_eq!(cfg.goal, "新主干目标");
        assert_eq!(cfg.global_anchor, "新红线锚点");

        // 2. 新增、修改、删除 todos.md（校验保留非 checklist 行与 CRLF）
        let added = upsert_markdown_item(
            root_str,
            "todos",
            None,
            false,
            "找王工确认表权限 @node_a\ndue:2026-12-28".into(),
        )
        .unwrap();
        assert!(added.contains("普通备注行\r\n"));
        assert!(added.contains("- [ ] 找王工确认表权限 @node_a due:2026-12-28\r\n"));

        let edited = upsert_markdown_item(
            root_str,
            "todos",
            Some(3),
            true,
            "已修改旧任务".into(),
        )
        .unwrap();
        assert!(edited.contains("- [x] 已修改旧任务\r\n"));

        let deleted_md = delete_markdown_item(root_str, "todos", 3).unwrap();
        assert!(!deleted_md.contains("已修改旧任务"));
        assert!(deleted_md.contains("普通备注行"));

        // 3. 创建两个节点并校验初始文档自动发现
        let n1 = create_workflow_node(
            root_str,
            CreateNodeInput {
                id: Some("node_a".into()),
                title: "节点 A".into(),
                status: "in_progress".into(),
                parent_id: None,
                phase_id: None,
                upstream_ids: vec![],
                distilled_summary: "初始说明".into(),
                blocker_reason: None,
                initial_doc_name: Some("probe.sql".into()),
                initial_doc_content: Some("SELECT 1;".into()),
            },
        )
        .unwrap();
        assert_eq!(n1.id, "node_a");
        assert_eq!(n1.status, "IN_PROGRESS");
        assert_eq!(n1.artifacts.len(), 1);
        assert_eq!(n1.artifacts[0].file_name, "probe.sql");

        let _n2 = create_workflow_node(
            root_str,
            CreateNodeInput {
                id: Some("node_b".into()),
                title: "节点 B".into(),
                status: "PLANNING".into(),
                parent_id: Some("node_a".into()),
                phase_id: None,
                upstream_ids: vec!["node_a".into()],
                distilled_summary: String::new(),
                blocker_reason: None,
                initial_doc_name: None,
                initial_doc_content: None,
            },
        )
        .unwrap();

        // 4. 更新节点 A 为 DONE，自动写入 completed_at
        let n1_updated = update_workflow_node(
            root_str,
            UpdateNodeInput {
                id: "node_a".into(),
                title: "节点 A（完成）".into(),
                status: "DONE".into(),
                parent_id: None,
                phase_id: None,
                upstream_ids: vec!["node_a".into()],
                distilled_summary: "已完成".into(),
                blocker_reason: None,
            },
        )
        .unwrap();
        assert_eq!(n1_updated.status, "DONE");
        assert!(n1_updated.upstream_ids.is_empty());
        assert!(n1_updated.completed_at.is_some());

        // 5. 软删除节点 A，校验进入 .loomtree/trash/ 且节点 B 引用被清理
        let updated_siblings = delete_workflow_node(root_str, "node_a").unwrap();
        assert_eq!(updated_siblings, vec!["node_b".to_string()]);
        assert!(!tmp_root.join("nodes").join("node_a").exists());
        let trash_entries: Vec<_> = fs::read_dir(tmp_root.join(".loomtree").join("trash"))
            .unwrap()
            .flatten()
            .collect();
        assert_eq!(trash_entries.len(), 1);

        let snap_after = load_workspace(root_str).unwrap();
        assert!(snap_after.warnings.is_empty());
        assert_eq!(snap_after.nodes.len(), 1);
        assert_eq!(snap_after.nodes[0].parent_id, None);
        assert!(snap_after.nodes[0].upstream_ids.is_empty());

        let _ = fs::remove_dir_all(&tmp_root);
    }

    #[test]
    fn sync_change_log_brief_and_cursor_flow() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp_root = std::env::temp_dir().join(format!("loomtree_sync_test_{nanos}"));
        fs::create_dir_all(tmp_root.join("nodes")).unwrap();
        let root_str = tmp_root.to_str().unwrap();

        fs::write(
            tmp_root.join("workspace.json"),
            r#"{"id":"ws_sync","name":"同步测试","goal":"验证增量同步","globalAnchor":"不发送真消息"}"#,
        )
        .unwrap();
        fs::write(
            tmp_root.join("todos.md"),
            "# 待办\n- [ ] 找 demo-bot 核对摘要\n",
        )
        .unwrap();

        let _ = create_workflow_node(
            root_str,
            CreateNodeInput {
                id: Some("node_s1".into()),
                title: "卡点测试节点".into(),
                status: "BLOCKED".into(),
                parent_id: None,
                phase_id: None,
                upstream_ids: vec![],
                distilled_summary: "等待数据表".into(),
                blocker_reason: Some("等授权".into()),
                initial_doc_name: None,
                initial_doc_content: None,
            },
        )
        .unwrap();

        let st1 = record_workspace_change(root_str, "node.create", "node_s1", "新建卡点测试节点")
            .unwrap();
        assert_eq!(st1.pending_count, 1);
        assert_eq!(st1.total_changes, 1);

        let brief_text = fs::read_to_string(tmp_root.join(".loomtree").join("agent_brief.md"))
            .expect("应已自动生成 agent_brief.md");
        assert!(brief_text.contains("同步测试"));
        assert!(brief_text.contains("node_s1"));
        assert!(brief_text.contains("找 demo-bot 核对摘要"));

        let st2 = record_workspace_change(root_str, "todos.upsert", "todos.md", "补充待办")
            .unwrap();
        assert_eq!(st2.pending_count, 2);

        let (subject, body, max_seq, cnt) = build_pending_sync_message(root_str).unwrap();
        assert!(subject.contains("2"));
        assert_eq!(cnt, 2);
        assert_eq!(max_seq, 2);
        assert!(body.contains("node.create"));
        assert!(body.contains("todos.upsert"));

        // 模拟推送成功后推进水位线
        write_sync_cursor(
            &tmp_root,
            &SyncCursor {
                last_synced_seq: max_seq,
                last_synced_at: Some(Utc::now().to_rfc3339()),
                last_target_bot: Some("bot:demo-bot".into()),
                ..SyncCursor::default()
            },
        )
        .unwrap();
        let st3 = get_workspace_sync_status(root_str).unwrap();
        assert_eq!(st3.pending_count, 0);
        assert_eq!(st3.last_target_bot.as_deref(), Some("bot:demo-bot"));

        // 校验软删除回收站统计
        let _ = delete_workflow_node(root_str, "node_s1").unwrap();
        let trash = inspect_workspace_trash(root_str).unwrap();
        assert_eq!(trash.entry_count, 1);
        assert!(trash.total_bytes > 0);

        // 校验全局应用设置 JSON 读写
        let settings_file = tmp_root.join("app_settings.json");
        save_app_settings_json(&settings_file, r#"{"appearance":{"targetFps":120}}"#).unwrap();
        let loaded = load_app_settings_json(&settings_file);
        assert!(loaded.contains("120"));

        let _ = fs::remove_dir_all(&tmp_root);
    }

    #[test]
    fn extract_bot_home_chat_id_prefers_open_home_chat() {
        let chats_json = r#"{
            "ok": true,
            "result": {
                "chats": [
                    { "id": "closed-home", "home": true, "closed": true },
                    { "id": "other-open", "home": false, "closed": false },
                    { "id": "open-home", "home": true, "closed": false }
                ]
            }
        }"#;
        assert_eq!(
            extract_bot_home_chat_id(chats_json).as_deref(),
            Some("open-home")
        );

        let fallback_json = r#"{
            "ok": true,
            "result": {
                "chats": [
                    { "id": "closed-home", "home": true, "closed": true },
                    { "id": "only-open", "home": false, "closed": false }
                ]
            }
        }"#;
        assert_eq!(
            extract_bot_home_chat_id(fallback_json).as_deref(),
            Some("only-open")
        );

        let agents_json = r#"{
            "ok": true,
            "result": {
                "agents": [
                    { "kind": "terminal", "workspace": "demo-bot", "title": "demo-bot", "orcaSessionId": "term-1" },
                    { "kind": "chat", "workspace": "其他", "title": "其他", "orcaSessionId": "chat-other" },
                    { "kind": "chat", "workspace": "demo-bot", "title": "demo-bot", "orcaSessionId": "chat-demo" }
                ]
            }
        }"#;
        assert_eq!(
            extract_agent_session_id_for_bot(agents_json, "demo-bot").as_deref(),
            Some("chat-demo")
        );
    }

    #[test]
    fn sync_session_helpers_and_reset_binding() {
        assert_eq!(
            normalize_dir_key(r"D:\foo\bar\"),
            if cfg!(windows) { "d:/foo/bar" } else { "D:/foo/bar" }
        );
        assert_eq!(
            build_dedicated_session_title("sample-project"),
            "LoomTree同步 · sample-project"
        );

        let installed = r#"{
            "ok": true,
            "result": {
                "agents": [
                    { "id": "codebuddy", "default": false },
                    { "id": "antigravity", "default": true }
                ]
            }
        }"#;
        assert_eq!(extract_default_agent_id(installed).as_deref(), Some("antigravity"));

        let wt_json = r#"{
            "ok": true,
            "result": {
                "worktree": {
                    "id": "repo::D:\\proj",
                    "address": { "worktree": "id:repo::D:\\proj" }
                }
            }
        }"#;
        assert_eq!(
            extract_worktree_info(wt_json),
            Some(("repo::D:\\proj".into(), "id:repo::D:\\proj".into()))
        );

        let agents_json = r#"{
            "ok": true,
            "result": {
                "agents": [
                    { "kind": "chat", "worktreeId": "wt1", "title": "其他会话", "orcaSessionId": "s0", "updatedAt": 999 },
                    { "kind": "chat", "worktreeId": "wt1", "title": "LoomTree同步 · 旧", "orcaSessionId": "s1", "updatedAt": 100 },
                    { "kind": "chat", "worktreeId": "wt1", "title": "LoomTree同步 · 项目A", "orcaSessionId": "s2", "updatedAt": 50 }
                ]
            }
        }"#;
        assert_eq!(
            extract_existing_sync_chat_for_worktree(agents_json, "wt1", "LoomTree同步 · 项目A"),
            Some(("orca_session_id:s2".into(), "LoomTree同步 · 项目A".into()))
        );

        let bot_chats_json = r#"{
            "ok": true,
            "result": {
                "chats": [
                    { "id": "home-1", "title": "LoomTree同步 · 项目A", "home": true, "closed": false },
                    { "id": "closed-1", "title": "LoomTree同步 · 项目A", "home": false, "closed": true },
                    { "id": "ded-1", "title": "LoomTree同步 · 项目A", "home": false, "closed": false }
                ]
            }
        }"#;
        assert_eq!(
            extract_existing_bot_dedicated_chat(bot_chats_json, "LoomTree同步 · 项目A"),
            Some(("orca_session_id:ded-1".into(), "LoomTree同步 · 项目A".into()))
        );

        let launched_nested = r#"{ "ok": true, "result": { "outcome": { "orcaSessionId": "abc-123" } } }"#;
        assert_eq!(
            extract_launched_session_id(launched_nested).as_deref(),
            Some("orca_session_id:abc-123")
        );

        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp = std::env::temp_dir().join(format!("loomtree_reset_bind_{nanos}"));
        fs::create_dir_all(tmp.join(".loomtree")).unwrap();
        let root_str = tmp.to_str().unwrap();
        write_sync_cursor(
            &tmp,
            &SyncCursor {
                last_synced_seq: 3,
                last_synced_at: Some("2026-12-25T00:00:00Z".into()),
                last_target_bot: Some("project:demo".into()),
                project_session_id: Some("orca_session_id:p1".into()),
                project_session_title: Some("LoomTree同步 · demo".into()),
                project_session_dir: Some(root_str.into()),
                project_session_agent: None,
                project_session_model: None,
                project_session_effort: None,
                bot_session_id: Some("orca_session_id:b1".into()),
                bot_session_title: Some("LoomTree同步 · demo".into()),
                bot_session_target: Some("bot:demo-bot".into()),
            },
        )
        .unwrap();

        let after_proj = reset_sync_session_binding(root_str, "project").unwrap();
        assert!(after_proj.project_session_id.is_none());
        assert_eq!(after_proj.bot_session_id.as_deref(), Some("orca_session_id:b1"));

        let after_all = reset_sync_session_binding(root_str, "all").unwrap();
        assert!(after_all.bot_session_id.is_none());
        assert_eq!(after_all.last_target_bot.as_deref(), Some("project:demo"));

        let _ = fs::remove_dir_all(&tmp);
    }

    fn make_test_node(root: &Path, id: &str, title: &str, status: &str, parent_id: Option<&str>, summary: &str) {
        let dir = root.join("nodes").join(id);
        fs::create_dir_all(&dir).unwrap();
        let meta = WorkflowNodeMeta {
            id: id.to_string(),
            title: title.to_string(),
            status: status.to_string(),
            parent_id: parent_id.map(str::to_string),
            phase_id: None,
            upstream_ids: Vec::new(),
            is_merged_group: false,
            merged_child_ids: Vec::new(),
            distilled_summary: summary.to_string(),
            artifacts: Vec::new(),
            pinned_facts: Vec::new(),
            blocker_reason: None,
            created_at: "2026-12-25T00:00:00Z".to_string(),
            updated_at: "2026-12-25T00:00:00Z".to_string(),
            completed_at: None,
        };
        let yaml = serde_yaml_ng::to_string(&meta).unwrap();
        fs::write(dir.join("meta.yaml"), yaml).unwrap();
    }

    #[test]
    fn merge_into_existing_preserves_artifacts_and_updates_parent() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp = std::env::temp_dir().join(format!("loomtree_merge_exist_{nanos}"));
        fs::create_dir_all(tmp.join("nodes")).unwrap();
        make_test_node(&tmp, "host_a", "宿主阶段", "IN_PROGRESS", None, "主阶段");
        make_test_node(&tmp, "step_1", "步骤1", "DONE", None, "完成数据拉取");
        make_test_node(&tmp, "step_2", "步骤2", "PLANNING", None, "待核验口径");
        fs::write(tmp.join("nodes").join("step_1").join("notes.md"), "保留内容").unwrap();

        let res = merge_workflow_nodes(
            tmp.to_str().unwrap(),
            MergeNodesInput {
                mode: "into_existing".to_string(),
                source_node_ids: vec!["step_1".into(), "step_2".into(), "host_a".into()],
                target_node_id: Some("host_a".into()),
                new_group_title: None,
                new_group_status: None,
                new_group_parent_id: None,
                distilled_summary: Some("合并后的阶段摘要".into()),
            },
        )
        .unwrap();

        assert!(res.host_node.is_merged_group);
        assert_eq!(res.host_node.merged_child_ids, vec!["step_1", "step_2"]);
        assert_eq!(res.host_node.distilled_summary, "合并后的阶段摘要");
        assert_eq!(
            fs::read_to_string(tmp.join("nodes").join("step_1").join("notes.md")).unwrap(),
            "保留内容"
        );
        let child_yaml = fs::read_to_string(tmp.join("nodes").join("step_1").join("meta.yaml")).unwrap();
        let child_meta: WorkflowNodeMeta = serde_yaml_ng::from_str(&child_yaml).unwrap();
        assert_eq!(child_meta.parent_id.as_deref(), Some("host_a"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn merge_create_group_and_unmerge_restores_framework_level() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp = std::env::temp_dir().join(format!("loomtree_merge_group_{nanos}"));
        fs::create_dir_all(tmp.join("nodes")).unwrap();
        make_test_node(&tmp, "root_0", "根节点", "IN_PROGRESS", None, "");
        make_test_node(&tmp, "a", "节点A", "DONE", Some("root_0"), "结论A");
        make_test_node(&tmp, "b", "节点B", "BLOCKED", Some("root_0"), "卡点B");

        let merged = merge_workflow_nodes(
            tmp.to_str().unwrap(),
            MergeNodesInput {
                mode: "create_group".to_string(),
                source_node_ids: vec!["a".into(), "b".into()],
                target_node_id: None,
                new_group_title: Some("合并汇总组".into()),
                new_group_status: None,
                new_group_parent_id: None,
                distilled_summary: None,
            },
        )
        .unwrap();

        assert_eq!(merged.host_node.parent_id.as_deref(), Some("root_0"));
        assert_eq!(merged.host_node.status, "BLOCKED");
        assert!(merged.host_node.distilled_summary.contains("结论A"));
        assert!(merged.host_node.distilled_summary.contains("卡点B"));
        assert_eq!(merged.host_node.merged_child_ids, vec!["a", "b"]);

        let unmerged = unmerge_workflow_node(
            tmp.to_str().unwrap(),
            UnmergeNodesInput {
                host_node_id: merged.host_node.id.clone(),
                child_node_ids: vec!["a".into()],
            },
        )
        .unwrap();
        assert!(unmerged.host_node.is_merged_group);
        assert_eq!(unmerged.host_node.merged_child_ids, vec!["b"]);
        let a_yaml = fs::read_to_string(tmp.join("nodes").join("a").join("meta.yaml")).unwrap();
        let a_meta: WorkflowNodeMeta = serde_yaml_ng::from_str(&a_yaml).unwrap();
        assert_eq!(a_meta.parent_id.as_deref(), Some("root_0"));

        let unmerged_rest = unmerge_workflow_node(
            tmp.to_str().unwrap(),
            UnmergeNodesInput {
                host_node_id: merged.host_node.id.clone(),
                child_node_ids: vec![],
            },
        )
        .unwrap();
        assert!(!unmerged_rest.host_node.is_merged_group);
        assert!(unmerged_rest.host_node.merged_child_ids.is_empty());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn merge_rejects_ancestor_cycle() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp = std::env::temp_dir().join(format!("loomtree_merge_cycle_{nanos}"));
        fs::create_dir_all(tmp.join("nodes")).unwrap();
        make_test_node(&tmp, "root", "父节点", "DONE", None, "");
        make_test_node(&tmp, "child", "子节点", "IN_PROGRESS", Some("root"), "");
        make_test_node(&tmp, "grand", "孙节点", "PLANNING", Some("child"), "");

        let err = merge_workflow_nodes(
            tmp.to_str().unwrap(),
            MergeNodesInput {
                mode: "into_existing".to_string(),
                source_node_ids: vec!["root".into()],
                target_node_id: Some("grand".into()),
                new_group_title: None,
                new_group_status: None,
                new_group_parent_id: None,
                distilled_summary: None,
            },
        )
        .unwrap_err();
        assert!(err.to_string().contains("祖先节点"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn reparent_moves_step_between_hosts_and_cleans_old_merged_ref() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp = std::env::temp_dir().join(format!("loomtree_reparent_{nanos}"));
        fs::create_dir_all(tmp.join("nodes")).unwrap();
        make_test_node(&tmp, "root", "总干", "IN_PROGRESS", None, "");
        make_test_node(&tmp, "host_a", "阶段A", "DONE", Some("root"), "");
        make_test_node(&tmp, "host_b", "阶段B", "PLANNING", Some("root"), "");
        make_test_node(&tmp, "step_x", "步骤X", "DONE", Some("host_a"), "产物完好");
        fs::write(tmp.join("nodes").join("step_x").join("a.md"), "keep").unwrap();

        // 先将 step_x 并入 host_a 的 merged_child_ids
        merge_workflow_nodes(
            tmp.to_str().unwrap(),
            MergeNodesInput {
                mode: "into_existing".to_string(),
                source_node_ids: vec!["step_x".into()],
                target_node_id: Some("host_a".into()),
                new_group_title: None,
                new_group_status: None,
                new_group_parent_id: None,
                distilled_summary: None,
            },
        )
        .unwrap();

        // 改挂到 host_b（普通孙子节点，不进 merged_child_ids）
        let moved = reparent_workflow_node(
            tmp.to_str().unwrap(),
            ReparentNodeInput {
                node_id: "step_x".into(),
                new_parent_id: Some("host_b".into()),
                attach_as_merged: false,
            },
        )
        .unwrap();
        assert_eq!(moved.node.parent_id.as_deref(), Some("host_b"));
        assert_eq!(
            fs::read_to_string(tmp.join("nodes").join("step_x").join("a.md")).unwrap(),
            "keep"
        );
        let host_a: WorkflowNodeMeta = serde_yaml_ng::from_str(
            &fs::read_to_string(tmp.join("nodes").join("host_a").join("meta.yaml")).unwrap(),
        )
        .unwrap();
        assert!(!host_a.is_merged_group);
        assert!(host_a.merged_child_ids.is_empty());

        // 模拟撤销还原回 host_a 且恢复 merged_child_ids
        reparent_workflow_node(
            tmp.to_str().unwrap(),
            ReparentNodeInput {
                node_id: "step_x".into(),
                new_parent_id: Some("host_a".into()),
                attach_as_merged: true,
            },
        )
        .unwrap();
        let host_a_restored: WorkflowNodeMeta = serde_yaml_ng::from_str(
            &fs::read_to_string(tmp.join("nodes").join("host_a").join("meta.yaml")).unwrap(),
        )
        .unwrap();
        assert!(host_a_restored.is_merged_group);
        assert_eq!(host_a_restored.merged_child_ids, vec!["step_x"]);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn reparent_rejects_descendant_cycle() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp = std::env::temp_dir().join(format!("loomtree_reparent_cycle_{nanos}"));
        fs::create_dir_all(tmp.join("nodes")).unwrap();
        make_test_node(&tmp, "root", "父节点", "DONE", None, "");
        make_test_node(&tmp, "child", "子节点", "IN_PROGRESS", Some("root"), "");
        make_test_node(&tmp, "grand", "孙节点", "PLANNING", Some("child"), "");

        let err = reparent_workflow_node(
            tmp.to_str().unwrap(),
            ReparentNodeInput {
                node_id: "root".into(),
                new_parent_id: Some("grand".into()),
                attach_as_merged: false,
            },
        )
        .unwrap_err();
        assert!(err.to_string().contains("自身的子节点"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn upsert_and_delete_workspace_phase_preserves_nodes() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp = std::env::temp_dir().join(format!("loomtree_phase_test_{nanos}"));
        fs::create_dir_all(tmp.join("nodes")).unwrap();
        let root_str = tmp.to_str().unwrap();

        fs::write(
            tmp.join("workspace.json"),
            r#"{"id":"ws_phase","name":"分期测试","goal":"测试阶段增删改","globalAnchor":""}"#,
        )
        .unwrap();

        // 1. 新增两个阶段（自动分配 phase_1 / phase_2 与 PHASE 01 / PHASE 02）
        let cfg1 = upsert_workspace_phase(
            root_str,
            UpsertPhaseInput {
                id: None,
                code: None,
                title: "一期 · 数据底座".into(),
                summary: "底表盘点".into(),
                status: "IN_PROGRESS".into(),
                order: None,
                upstream_phase_ids: vec![],
            },
        )
        .unwrap();
        assert_eq!(cfg1.phases.len(), 1);
        assert_eq!(cfg1.phases[0].id, "phase_1");
        assert_eq!(cfg1.phases[0].code, "PHASE 01");

        let cfg2 = upsert_workspace_phase(
            root_str,
            UpsertPhaseInput {
                id: None,
                code: None,
                title: "二期 · Agent 开发".into(),
                summary: "智能体编排".into(),
                status: "PLANNING".into(),
                order: None,
                upstream_phase_ids: vec!["phase_1".into()],
            },
        )
        .unwrap();
        assert_eq!(cfg2.phases.len(), 2);
        assert_eq!(cfg2.phases[1].id, "phase_2");
        assert_eq!(cfg2.phases[1].upstream_phase_ids, vec!["phase_1"]);

        // 2. 在 phase_1 下建节点并校验 update_node 传 None 不覆盖 phase_id
        let node = create_workflow_node(
            root_str,
            CreateNodeInput {
                id: Some("node_p1".into()),
                title: "底表整理".into(),
                status: "DONE".into(),
                parent_id: None,
                phase_id: Some("phase_1".into()),
                upstream_ids: vec![],
                distilled_summary: "".into(),
                blocker_reason: None,
                initial_doc_name: Some("note.md".into()),
                initial_doc_content: Some("hello".into()),
            },
        )
        .unwrap();
        assert_eq!(node.phase_id.as_deref(), Some("phase_1"));

        let renamed = update_workflow_node(
            root_str,
            UpdateNodeInput {
                id: "node_p1".into(),
                title: "10张底表整理".into(),
                status: "DONE".into(),
                parent_id: None,
                phase_id: None,
                upstream_ids: vec![],
                distilled_summary: "".into(),
                blocker_reason: None,
            },
        )
        .unwrap();
        assert_eq!(renamed.phase_id.as_deref(), Some("phase_1"));

        // 3. 删除 phase_1 并迁移节点至 phase_2：节点与文档保留，phase_2 前置引用被清理
        let cfg_after =
            delete_workspace_phase(root_str, "phase_1", Some("phase_2".into())).unwrap();
        assert_eq!(cfg_after.phases.len(), 1);
        assert_eq!(cfg_after.phases[0].id, "phase_2");
        assert!(cfg_after.phases[0].upstream_phase_ids.is_empty());

        let snap = load_workspace(root_str).unwrap();
        assert_eq!(snap.nodes.len(), 1);
        assert_eq!(snap.nodes[0].phase_id.as_deref(), Some("phase_2"));
        assert!(tmp.join("nodes").join("node_p1").join("note.md").is_file());

        let _ = fs::remove_dir_all(&tmp);
    }

    fn make_temp_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("loomtree_{tag}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn saved_projects_register_list_and_remove_without_deleting_files() {
        let tmp = make_temp_dir("multi_projects_crud");
        let state_file = tmp.join("app_state.json");
        let ws_a = tmp.join("ws_alpha");
        let ws_b = tmp.join("ws_beta");
        fs::create_dir_all(&ws_a).unwrap();
        fs::create_dir_all(&ws_b).unwrap();

        // 模拟旧版单字段 app_state.json（向下兼容）
        atomic_write_string(
            &state_file,
            &serde_json::json!({ "lastWorkspacePath": ws_a.to_string_lossy() }).to_string(),
        )
        .unwrap();

        // 初始化 ws_a：2 个节点（含 1 个 DONE 与 1 个总览节点，总览节点不应计入进度）
        atomic_write_string(
            &ws_a.join("workspace.json"),
            r#"{"id":"ws_a","name":"项目甲","goal":"目标甲","globalAnchor":"","overviewNodeId":"node_root","phases":[{"id":"p1","code":"PHASE 01","title":"一期","summary":"","status":"IN_PROGRESS","order":1,"upstreamPhaseIds":[]}]}"#,
        )
        .unwrap();
        create_workflow_node(
            ws_a.to_str().unwrap(),
            CreateNodeInput {
                id: Some("node_root".into()),
                title: "总览".into(),
                status: "IN_PROGRESS".into(),
                parent_id: None,
                phase_id: None,
                upstream_ids: vec![],
                distilled_summary: "".into(),
                blocker_reason: None,
                initial_doc_name: None,
                initial_doc_content: None,
            },
        )
        .unwrap();
        create_workflow_node(
            ws_a.to_str().unwrap(),
            CreateNodeInput {
                id: Some("node_a1".into()),
                title: "已完成步骤".into(),
                status: "DONE".into(),
                parent_id: None,
                phase_id: Some("p1".into()),
                upstream_ids: vec![],
                distilled_summary: "".into(),
                blocker_reason: None,
                initial_doc_name: None,
                initial_doc_content: None,
            },
        )
        .unwrap();

        let listed = list_saved_projects(&state_file, ws_a.to_str());
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].name, "项目甲");
        assert_eq!(listed[0].phase_count, 1);
        assert_eq!(listed[0].node_count, 1);
        assert_eq!(listed[0].done_node_count, 1);
        assert!(listed[0].is_current);

        // 注册第二个项目
        let listed2 = register_saved_project(&state_file, ws_b.to_str().unwrap()).unwrap();
        assert_eq!(listed2.len(), 2);
        assert_eq!(listed2[0].path, ws_b.to_string_lossy());
        assert!(listed2[0].is_current);

        // 仅从列表移除 ws_b，绝不能删除磁盘目录
        let remaining =
            remove_saved_project(&state_file, ws_b.to_str().unwrap(), ws_a.to_str()).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].path, ws_a.to_string_lossy());
        assert!(ws_b.is_dir());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn create_new_workspace_initializes_structure_and_blocks_overwrite() {
        let tmp = make_temp_dir("create_new_ws");
        let state_file = tmp.join("app_state.json");
        let ws_dir = tmp.join("brand_new_project");

        let created_path = create_new_workspace(
            &state_file,
            CreateWorkspaceInput {
                target_dir: ws_dir.to_string_lossy().to_string(),
                name: "新项目架构".into(),
                goal: "验证空白工作区初始化".into(),
                global_anchor: "绝不覆盖已有目录".into(),
                first_phase_title: Some("一期 · 骨架搭建".into()),
            },
        )
        .unwrap();

        assert_eq!(PathBuf::from(&created_path), ws_dir);
        assert!(ws_dir.join("workspace.json").is_file());
        assert!(ws_dir.join("roadmap.md").is_file());
        assert!(ws_dir.join("todos.md").is_file());
        assert!(ws_dir.join("knowledge_board.md").is_file());
        assert!(ws_dir.join("nodes").is_dir());

        let snap = load_workspace(&created_path).unwrap();
        assert_eq!(snap.config.name, "新项目架构");
        assert_eq!(snap.config.phases.len(), 1);
        assert_eq!(snap.config.phases[0].title, "一期 · 骨架搭建");

        // 再次对已有 workspace.json 的目录执行创建应被拒绝
        let err = create_new_workspace(
            &state_file,
            CreateWorkspaceInput {
                target_dir: ws_dir.to_string_lossy().to_string(),
                name: "覆盖尝试".into(),
                goal: "".into(),
                global_anchor: "".into(),
                first_phase_title: None,
            },
        )
        .unwrap_err();
        assert!(err.to_string().contains("workspace.json"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn extract_local_orca_bots_parses_standard_json() {
        let sample = r#"{
            "ok": true,
            "result": {
                "bots": [
                    { "id": "b1", "name": "alpha-bot", "agent": "antigravity", "paused": false, "chats": { "count": 4, "home": true } },
                    { "id": "b2", "name": "beta-reviewer", "agent": "claude", "paused": true, "chats": { "count": 0, "home": false } }
                ]
            }
        }"#;
        let bots = extract_local_orca_bots(sample);
        assert_eq!(bots.len(), 2);
        assert_eq!(bots[0].name, "alpha-bot");
        assert_eq!(bots[0].chat_count, 4);
        assert!(!bots[0].paused);
        assert_eq!(bots[1].name, "beta-reviewer");
        assert_eq!(bots[1].agent, "claude");
        assert!(bots[1].paused);
        assert!(extract_local_orca_bots("{invalid json").is_empty());
    }

    #[test]
    fn extract_orca_agent_catalog_merges_efforts_and_chat_efforts() {
        let installed = r#"{
            "ok": true,
            "result": {
                "agents": [
                    { "id": "agent-a", "name": "Alpha Agent", "default": true },
                    { "id": "agent-b", "name": "Beta Agent", "default": false }
                ]
            }
        }"#;
        let models = r#"{
            "ok": true,
            "result": [
                {
                    "agent": "agent-a",
                    "models": [
                        {
                            "id": "m1",
                            "label": "Model One",
                            "isDefault": true,
                            "efforts": [
                                { "value": "low", "label": "Low" },
                                { "value": "high", "label": "High" }
                            ],
                            "defaultEffort": "high"
                        }
                    ]
                },
                {
                    "agent": "agent-b",
                    "models": [
                        {
                            "id": "m2",
                            "label": "Model Two",
                            "isDefault": false,
                            "efforts": [],
                            "chatEfforts": [
                                { "value": "medium", "label": "Medium" },
                                { "value": "max", "label": "Max" }
                            ]
                        }
                    ]
                }
            ]
        }"#;
        let catalog = extract_orca_agent_catalog(installed, models);
        assert_eq!(catalog.len(), 2);
        assert_eq!(catalog[0].id, "agent-a");
        assert!(catalog[0].is_default);
        assert_eq!(catalog[0].models.len(), 1);
        assert_eq!(catalog[0].models[0].efforts.len(), 2);
        assert_eq!(catalog[0].models[0].default_effort.as_deref(), Some("high"));

        assert_eq!(catalog[1].id, "agent-b");
        assert_eq!(catalog[1].models[0].efforts.len(), 2);
        assert_eq!(catalog[1].models[0].efforts[0].value, "medium");
        assert_eq!(catalog[1].models[0].efforts[1].value, "max");
    }

    #[test]
    fn extract_orca_chat_history_parses_entries_and_state() {
        let sample = r#"{
            "ok": true,
            "result": {
                "agent": "antigravity",
                "state": "done",
                "entries": [
                    { "kind": "message", "role": "user", "text": "帮我梳理下一步" },
                    { "kind": "tool", "role": "system", "text": "ignored" },
                    { "kind": "message", "role": "assistant", "text": "已整理完成" },
                    { "kind": "message", "role": "assistant", "text": "   " }
                ]
            }
        }"#;
        let (agent, state, entries) = extract_orca_chat_history(sample);
        assert_eq!(agent.as_deref(), Some("antigravity"));
        assert_eq!(state, "done");
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].role, "user");
        assert_eq!(entries[0].text, "帮我梳理下一步");
        assert_eq!(entries[1].role, "assistant");
        assert_eq!(entries[1].text, "已整理完成");

        let (a2, s2, e2) = extract_orca_chat_history("{broken");
        assert!(a2.is_none());
        assert_eq!(s2, "unknown");
        assert!(e2.is_empty());
    }

    #[test]
    fn save_last_workspace_path_preserves_existing_projects_and_dedups() {
        let tmp = make_temp_dir("save_last_dedup");
        let state_file = tmp.join("app_state.json");
        let p1 = tmp.join("proj_1");
        let p2 = tmp.join("proj_2");
        fs::create_dir_all(&p1).unwrap();
        fs::create_dir_all(&p2).unwrap();

        save_last_workspace_path(&state_file, p1.to_str().unwrap()).unwrap();
        save_last_workspace_path(&state_file, p2.to_str().unwrap()).unwrap();
        // 再次保存 p1（带尾斜杠），应去重且保留 p2
        let p1_with_slash = format!("{}\\", p1.to_string_lossy());
        save_last_workspace_path(&state_file, &p1_with_slash).unwrap();

        let state = load_app_state(&state_file);
        assert_eq!(state.projects.len(), 2);
        assert_eq!(
            state.last_workspace_path.as_deref(),
            Some(p1_with_slash.as_str())
        );

        let _ = fs::remove_dir_all(&tmp);
    }
}
