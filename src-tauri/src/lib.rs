mod chat_bridge;
mod fs_watcher;
mod updater;
mod workspace_io;

use chat_bridge::{OpenAiChatRequestInput, OpenAiChatResponse};
use fs_watcher::WorkspaceWatcherManager;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, State};
use workspace_io::{
    ArtifactContent, CreateNodeInput, CreateWorkspaceInput, LocalOrcaBotInfo, MergeNodesInput,
    MergeNodesResult, OrcaAgentCatalogEntry, OrcaBotRuntimeUpdateResult, OrcaChatHistory,
    OrcaChatSendResult, ReparentNodeInput, ReparentNodeResult, SavedProjectSummary, SyncPushResult,
    TrashSummary, UnmergeNodesInput, UpdateNodeInput, UpsertPhaseInput, WorkflowNodeMeta,
    WorkspaceConfig, WorkspaceLayoutState, WorkspaceSnapshot, WorkspaceSyncStatus,
};

fn openai_secret_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("获取应用配置目录失败: {e}"))?;
    Ok(dir.join("openai_secret.json"))
}

fn app_settings_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("获取应用配置目录失败: {e}"))?;
    Ok(dir.join("app_settings.json"))
}

fn log_change_best_effort(root_path: &str, action: &str, target: &str, summary: &str) {
    let _ = workspace_io::record_workspace_change(root_path, action, target, summary);
}

fn app_state_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("获取应用配置目录失败: {e}"))?;
    Ok(dir.join("app_state.json"))
}

#[tauri::command]
fn get_default_workspace(app: AppHandle) -> Option<String> {
    match app_state_file_path(&app) {
        Ok(state_file) => workspace_io::resolve_startup_workspace_path(&state_file),
        Err(_) => workspace_io::resolve_default_workspace_path(),
    }
}

#[tauri::command]
fn set_last_workspace(app: AppHandle, root_path: String) -> Result<(), String> {
    let state_file = app_state_file_path(&app)?;
    workspace_io::save_last_workspace_path(&state_file, &root_path).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_saved_projects(
    app: AppHandle,
    current_workspace_path: Option<String>,
) -> Result<Vec<SavedProjectSummary>, String> {
    let state_file = app_state_file_path(&app)?;
    Ok(workspace_io::list_saved_projects(
        &state_file,
        current_workspace_path.as_deref(),
    ))
}

#[tauri::command]
fn register_saved_project(
    app: AppHandle,
    root_path: String,
) -> Result<Vec<SavedProjectSummary>, String> {
    let state_file = app_state_file_path(&app)?;
    workspace_io::register_saved_project(&state_file, &root_path).map_err(|e| e.to_string())
}

#[tauri::command]
fn remove_saved_project(
    app: AppHandle,
    root_path: String,
    current_workspace_path: Option<String>,
) -> Result<Vec<SavedProjectSummary>, String> {
    let state_file = app_state_file_path(&app)?;
    workspace_io::remove_saved_project(&state_file, &root_path, current_workspace_path.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn create_new_workspace(app: AppHandle, input: CreateWorkspaceInput) -> Result<String, String> {
    let state_file = app_state_file_path(&app)?;
    workspace_io::create_new_workspace(&state_file, input).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_local_orca_bots(custom_orca_cli: Option<String>) -> Vec<LocalOrcaBotInfo> {
    workspace_io::list_local_orca_bots(custom_orca_cli.as_deref())
}

#[tauri::command]
fn list_local_orca_agents_and_models(
    custom_orca_cli: Option<String>,
) -> Vec<OrcaAgentCatalogEntry> {
    workspace_io::list_local_orca_agents_and_models(custom_orca_cli.as_deref())
}

#[tauri::command]
fn update_orca_bot_runtime_config(
    target_bot: String,
    agent: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    custom_orca_cli: Option<String>,
) -> Result<OrcaBotRuntimeUpdateResult, String> {
    workspace_io::update_orca_bot_runtime_config(
        &target_bot,
        agent.as_deref(),
        model.as_deref(),
        effort.as_deref(),
        custom_orca_cli.as_deref(),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn read_orca_chat_history(
    root_path: String,
    target_bot: String,
    custom_orca_cli: Option<String>,
    session_strategy: Option<String>,
    project_dir_override: Option<String>,
    limit: Option<usize>,
) -> Result<OrcaChatHistory, String> {
    workspace_io::read_orca_chat_history(
        &root_path,
        &target_bot,
        custom_orca_cli.as_deref(),
        session_strategy.as_deref(),
        project_dir_override.as_deref(),
        limit.unwrap_or(30),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn send_orca_chat_message(
    root_path: String,
    message: String,
    attach_pending_changes: bool,
    target_bot: String,
    custom_orca_cli: Option<String>,
    session_strategy: Option<String>,
    project_dir_override: Option<String>,
    agent_override: Option<String>,
    model_override: Option<String>,
    effort_override: Option<String>,
    start_new_session: Option<bool>,
) -> Result<OrcaChatSendResult, String> {
    workspace_io::send_orca_chat_message(
        &root_path,
        &message,
        attach_pending_changes,
        &target_bot,
        custom_orca_cli.as_deref(),
        session_strategy.as_deref(),
        project_dir_override.as_deref(),
        agent_override.as_deref(),
        model_override.as_deref(),
        effort_override.as_deref(),
        start_new_session.unwrap_or(false),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn has_openai_api_key(app: AppHandle) -> bool {
    openai_secret_file_path(&app)
        .ok()
        .and_then(|p| chat_bridge::load_openai_api_key(&p))
        .is_some()
}

#[tauri::command]
fn save_openai_api_key(app: AppHandle, api_key: String) -> Result<(), String> {
    let file = openai_secret_file_path(&app)?;
    chat_bridge::save_openai_api_key(&file, &api_key)
}

#[tauri::command]
fn clear_openai_api_key(app: AppHandle) -> Result<(), String> {
    let file = openai_secret_file_path(&app)?;
    chat_bridge::clear_openai_api_key(&file)
}

#[tauri::command]
async fn send_openai_chat_message(
    app: AppHandle,
    input: OpenAiChatRequestInput,
) -> Result<OpenAiChatResponse, String> {
    let file = openai_secret_file_path(&app)?;
    chat_bridge::send_openai_chat_message(&file, input).await
}

#[tauri::command]
fn load_workspace(root_path: String) -> Result<WorkspaceSnapshot, String> {
    workspace_io::load_workspace(&root_path).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_artifact(
    root_path: String,
    node_id: String,
    file_name: String,
) -> Result<ArtifactContent, String> {
    workspace_io::read_artifact_content(&root_path, &node_id, &file_name)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn save_layout(
    root_path: String,
    layout: WorkspaceLayoutState,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<(), String> {
    let layout_path = PathBuf::from(&root_path)
        .join(".loomtree")
        .join("layout.json");
    watcher.mark_self_write(layout_path);
    workspace_io::save_layout_state(&root_path, &layout).map_err(|e| e.to_string())
}

#[tauri::command]
fn toggle_markdown_checkbox(
    root_path: String,
    file_kind: String,
    line_index: usize,
    checked: bool,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<String, String> {
    let file_name = if file_kind == "roadmap" {
        "roadmap.md"
    } else {
        "todos.md"
    };
    watcher.mark_self_write(PathBuf::from(&root_path).join(file_name));
    let updated = workspace_io::toggle_markdown_checkbox(&root_path, &file_kind, line_index, checked)
        .map_err(|e| e.to_string())?;
    log_change_best_effort(
        &root_path,
        &format!("{file_kind}.toggle"),
        file_name,
        &format!("第 {} 行设为{}", line_index + 1, if checked { "已完成" } else { "未完成" }),
    );
    Ok(updated)
}

#[tauri::command]
fn update_workspace_config(
    root_path: String,
    name: String,
    goal: String,
    global_anchor: String,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<WorkspaceConfig, String> {
    watcher.mark_self_write(PathBuf::from(&root_path).join("workspace.json"));
    let cfg = workspace_io::update_workspace_config(&root_path, name.clone(), goal.clone(), global_anchor)
        .map_err(|e| e.to_string())?;
    log_change_best_effort(
        &root_path,
        "workspace.config.update",
        "workspace.json",
        &format!("更新项目「{name}」目标/红线"),
    );
    Ok(cfg)
}

#[tauri::command]
fn upsert_workspace_phase(
    root_path: String,
    input: UpsertPhaseInput,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<WorkspaceConfig, String> {
    watcher.mark_self_write(PathBuf::from(&root_path).join("workspace.json"));
    let title = input.title.clone();
    let is_edit = input.id.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false);
    let cfg = workspace_io::upsert_workspace_phase(&root_path, input).map_err(|e| e.to_string())?;
    log_change_best_effort(
        &root_path,
        if is_edit {
            "workspace.phase.update"
        } else {
            "workspace.phase.create"
        },
        "workspace.json",
        &format!("{}阶段「{title}」", if is_edit { "更新" } else { "新建" }),
    );
    Ok(cfg)
}

#[tauri::command]
fn delete_workspace_phase(
    root_path: String,
    phase_id: String,
    move_nodes_to_phase_id: Option<String>,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<WorkspaceConfig, String> {
    let root = PathBuf::from(&root_path);
    watcher.mark_self_write(root.join("workspace.json"));
    watcher.mark_self_write(root.join("nodes"));
    let cfg = workspace_io::delete_workspace_phase(&root_path, &phase_id, move_nodes_to_phase_id)
        .map_err(|e| e.to_string())?;
    log_change_best_effort(
        &root_path,
        "workspace.phase.delete",
        &phase_id,
        "移除阶段大框（保留所有节点与产物文件）",
    );
    Ok(cfg)
}

#[tauri::command]
fn upsert_markdown_item(
    root_path: String,
    file_kind: String,
    line_index: Option<usize>,
    checked: bool,
    content_text: String,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<String, String> {
    let file_name = if file_kind == "roadmap" {
        "roadmap.md"
    } else {
        "todos.md"
    };
    watcher.mark_self_write(PathBuf::from(&root_path).join(file_name));
    let updated = workspace_io::upsert_markdown_item(
        &root_path,
        &file_kind,
        line_index,
        checked,
        content_text.clone(),
    )
    .map_err(|e| e.to_string())?;
    let verb = if line_index.is_some() { "修改" } else { "新增" };
    log_change_best_effort(
        &root_path,
        &format!("{file_kind}.upsert"),
        file_name,
        &format!("{verb}：{content_text}"),
    );
    Ok(updated)
}

#[tauri::command]
fn delete_markdown_item(
    root_path: String,
    file_kind: String,
    line_index: usize,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<String, String> {
    let file_name = if file_kind == "roadmap" {
        "roadmap.md"
    } else {
        "todos.md"
    };
    watcher.mark_self_write(PathBuf::from(&root_path).join(file_name));
    let updated = workspace_io::delete_markdown_item(&root_path, &file_kind, line_index)
        .map_err(|e| e.to_string())?;
    log_change_best_effort(
        &root_path,
        &format!("{file_kind}.delete"),
        file_name,
        &format!("删除第 {} 行条目", line_index + 1),
    );
    Ok(updated)
}

#[tauri::command]
fn create_workflow_node(
    root_path: String,
    input: CreateNodeInput,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<WorkflowNodeMeta, String> {
    watcher.mark_self_write(PathBuf::from(&root_path).join("nodes"));
    let created =
        workspace_io::create_workflow_node(&root_path, input).map_err(|e| e.to_string())?;
    watcher.mark_self_write(PathBuf::from(&root_path).join("nodes").join(&created.id));
    log_change_best_effort(
        &root_path,
        "node.create",
        &created.id,
        &format!("新建节点「{}」[{}]", created.title, created.status),
    );
    Ok(created)
}

#[tauri::command]
fn update_workflow_node(
    root_path: String,
    input: UpdateNodeInput,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<WorkflowNodeMeta, String> {
    watcher.mark_self_write(
        PathBuf::from(&root_path)
            .join("nodes")
            .join(&input.id)
            .join("meta.yaml"),
    );
    let updated =
        workspace_io::update_workflow_node(&root_path, input).map_err(|e| e.to_string())?;
    log_change_best_effort(
        &root_path,
        "node.update",
        &updated.id,
        &format!("更新节点「{}」[{}]", updated.title, updated.status),
    );
    Ok(updated)
}

#[tauri::command]
fn delete_workflow_node(
    root_path: String,
    node_id: String,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<Vec<String>, String> {
    let root = PathBuf::from(&root_path);
    watcher.mark_self_write(root.join("nodes").join(&node_id));
    watcher.mark_self_write(root.join(".loomtree").join("layout.json"));
    watcher.mark_self_write(root.join("nodes"));
    let siblings = workspace_io::delete_workflow_node(&root_path, &node_id)
        .map_err(|e| e.to_string())?;
    for sib in &siblings {
        watcher.mark_self_write(root.join("nodes").join(sib).join("meta.yaml"));
    }
    log_change_best_effort(
        &root_path,
        "node.delete",
        &node_id,
        &format!("软删除节点（已移至 .loomtree/trash/），同步清理 {} 个引用", siblings.len()),
    );
    Ok(siblings)
}

#[tauri::command]
fn merge_workflow_nodes(
    root_path: String,
    input: MergeNodesInput,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<MergeNodesResult, String> {
    let root = PathBuf::from(&root_path);
    watcher.mark_self_write(root.join("nodes"));
    let res = workspace_io::merge_workflow_nodes(&root_path, input).map_err(|e| e.to_string())?;
    for id in &res.touched_node_ids {
        watcher.mark_self_write(root.join("nodes").join(id).join("meta.yaml"));
    }
    log_change_best_effort(
        &root_path,
        "node.merge",
        &res.host_node.id,
        &format!(
            "将 {} 个节点合并归档至「{}」",
            res.updated_child_ids.len(),
            res.host_node.title
        ),
    );
    Ok(res)
}

#[tauri::command]
fn unmerge_workflow_node(
    root_path: String,
    input: UnmergeNodesInput,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<MergeNodesResult, String> {
    let root = PathBuf::from(&root_path);
    watcher.mark_self_write(root.join("nodes"));
    let res = workspace_io::unmerge_workflow_node(&root_path, input).map_err(|e| e.to_string())?;
    for id in &res.touched_node_ids {
        watcher.mark_self_write(root.join("nodes").join(id).join("meta.yaml"));
    }
    log_change_best_effort(
        &root_path,
        "node.unmerge",
        &res.host_node.id,
        &format!(
            "从「{}」拆出 {} 个节点恢复独立层级",
            res.host_node.title,
            res.updated_child_ids.len()
        ),
    );
    Ok(res)
}

#[tauri::command]
fn reparent_workflow_node(
    root_path: String,
    input: ReparentNodeInput,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<ReparentNodeResult, String> {
    let root = PathBuf::from(&root_path);
    watcher.mark_self_write(root.join("nodes"));
    let res =
        workspace_io::reparent_workflow_node(&root_path, input).map_err(|e| e.to_string())?;
    for id in &res.touched_node_ids {
        watcher.mark_self_write(root.join("nodes").join(id).join("meta.yaml"));
    }
    log_change_best_effort(
        &root_path,
        "node.reparent",
        &res.node.id,
        &format!(
            "调整节点「{}」归属至 {}",
            res.node.title,
            res.node.parent_id.as_deref().unwrap_or("顶层")
        ),
    );
    Ok(res)
}

#[tauri::command]
fn get_workspace_sync_status(root_path: String) -> Result<WorkspaceSyncStatus, String> {
    workspace_io::get_workspace_sync_status(&root_path).map_err(|e| e.to_string())
}

#[tauri::command]
fn push_sync_to_orca_bot(
    root_path: String,
    target_bot: String,
    custom_orca_cli: Option<String>,
    session_strategy: Option<String>,
    project_dir_override: Option<String>,
) -> Result<SyncPushResult, String> {
    workspace_io::push_sync_to_orca_bot(
        &root_path,
        &target_bot,
        custom_orca_cli.as_deref(),
        session_strategy.as_deref(),
        project_dir_override.as_deref(),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn reset_sync_session_binding(
    root_path: String,
    scope: String,
) -> Result<WorkspaceSyncStatus, String> {
    workspace_io::reset_sync_session_binding(&root_path, &scope).map_err(|e| e.to_string())
}

#[tauri::command]
fn inspect_workspace_trash(root_path: String) -> Result<TrashSummary, String> {
    workspace_io::inspect_workspace_trash(&root_path).map_err(|e| e.to_string())
}

#[tauri::command]
fn load_app_settings(app: AppHandle) -> Result<String, String> {
    let file = app_settings_file_path(&app)?;
    Ok(workspace_io::load_app_settings_json(&file))
}

#[tauri::command]
fn save_app_settings(app: AppHandle, raw_json: String) -> Result<(), String> {
    let file = app_settings_file_path(&app)?;
    workspace_io::save_app_settings_json(&file, &raw_json).map_err(|e| e.to_string())
}

#[tauri::command]
fn start_watching_workspace(
    app: AppHandle,
    root_path: String,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<String, String> {
    watcher.watch(app, &root_path)?;
    Ok(watcher.current_root().unwrap_or(root_path))
}

#[tauri::command]
fn stop_watching_workspace(watcher: State<'_, WorkspaceWatcherManager>) {
    watcher.stop();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(WorkspaceWatcherManager::default())
        .manage(updater::UpdaterState::default())
        .invoke_handler(tauri::generate_handler![
            get_default_workspace,
            set_last_workspace,
            list_saved_projects,
            register_saved_project,
            remove_saved_project,
            create_new_workspace,
            list_local_orca_bots,
            list_local_orca_agents_and_models,
            update_orca_bot_runtime_config,
            read_orca_chat_history,
            send_orca_chat_message,
            has_openai_api_key,
            save_openai_api_key,
            clear_openai_api_key,
            send_openai_chat_message,
            load_workspace,
            read_artifact,
            save_layout,
            toggle_markdown_checkbox,
            update_workspace_config,
            upsert_workspace_phase,
            delete_workspace_phase,
            upsert_markdown_item,
            delete_markdown_item,
            create_workflow_node,
            update_workflow_node,
            delete_workflow_node,
            merge_workflow_nodes,
            unmerge_workflow_node,
            reparent_workflow_node,
            get_workspace_sync_status,
            push_sync_to_orca_bot,
            reset_sync_session_binding,
            inspect_workspace_trash,
            load_app_settings,
            save_app_settings,
            start_watching_workspace,
            stop_watching_workspace,
            updater::get_app_update_info,
            updater::check_app_update,
            updater::install_pending_update,
        ])
        .run(tauri::generate_context!())
        .expect("启动 LoomTree Tauri 应用失败");
}
