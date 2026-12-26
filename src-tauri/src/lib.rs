mod autopilot_bridge;
mod chat_bridge;
mod fs_watcher;
mod inbox_engine;
mod persona_store;
mod updater;
mod workspace_io;

use autopilot_bridge::{
    InboxAutopilotStatus, PrecheckTestResult, UpsertAutopilotInput,
};
use chat_bridge::{OpenAiChatRequestInput, OpenAiChatResponse};
use fs_watcher::{GlobalInboxWatcherManager, WorkspaceWatcherManager};
use inbox_engine::{AcceptDraftInput, AcceptDraftResult, InboxDraft, InboxScanOptions, InboxScanResult};
use persona_store::{PersonaSkillExportResult, PersonalPersonaProfile};
use std::path::PathBuf;
use tauri::{AppHandle, Manager, State};
use workspace_io::{
    ArtifactContent, CreateNodeInput, CreateWorkspaceInput, LocalOrcaBotInfo, MergeNodesInput,
    MergeNodesResult, OrcaAgentCatalogEntry, OrcaBotRuntimeUpdateResult, OrcaChatHistory,
    OrcaChatSendResult, ReparentNodeInput, ReparentNodeResult, SavedProjectSummary, SyncPushResult,
    TrashSummary, UnmergeNodesInput, UpdateNodeInput, UpsertPhaseInput, WorkflowNodeMeta,
    WorkspaceConfig, WorkspaceLayoutState, WorkspaceSnapshot, WorkspaceSyncStatus,
};

fn app_config_dir_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|e| format!("获取应用配置目录失败: {e}"))
}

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

fn persona_profile_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("获取应用配置目录失败: {e}"))?;
    Ok(dir.join("persona_profile.json"))
}

fn global_inbox_drafts_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("获取应用配置目录失败: {e}"))?;
    Ok(dir.join("global_inbox_drafts.json"))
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
    app: AppHandle,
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
    include_persona: Option<bool>,
) -> Result<OrcaChatSendResult, String> {
    let persona_prompt = if include_persona.unwrap_or(true) {
        persona_profile_file_path(&app)
            .ok()
            .and_then(|p| persona_store::render_persona_prompt_block(&persona_store::load_persona_profile(&p)))
    } else {
        None
    };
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
        persona_prompt.as_deref(),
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
    let persona_prompt = if input.include_persona {
        persona_profile_file_path(&app)
            .ok()
            .and_then(|p| persona_store::render_persona_prompt_block(&persona_store::load_persona_profile(&p)))
    } else {
        None
    };
    chat_bridge::send_openai_chat_message(&file, persona_prompt.as_deref(), input).await
}

#[tauri::command]
fn load_persona_profile(app: AppHandle) -> Result<PersonalPersonaProfile, String> {
    let file = persona_profile_file_path(&app)?;
    Ok(persona_store::load_persona_profile(&file))
}

#[tauri::command]
fn save_persona_profile(
    app: AppHandle,
    mut profile: PersonalPersonaProfile,
) -> Result<PersonalPersonaProfile, String> {
    let file = persona_profile_file_path(&app)?;
    persona_store::save_persona_profile(&file, &mut profile)
}

#[tauri::command]
fn preview_persona_skill_markdown(profile: PersonalPersonaProfile) -> Result<String, String> {
    persona_store::render_persona_skill_markdown(&profile)
}

#[tauri::command]
fn export_persona_skill(
    app: AppHandle,
    mut profile: PersonalPersonaProfile,
) -> Result<PersonaSkillExportResult, String> {
    let file = persona_profile_file_path(&app)?;
    persona_store::export_persona_skill(&file, &mut profile)
}

#[tauri::command]
fn record_persona_feedback(
    app: AppHandle,
    reason: String,
    context_hint: Option<String>,
) -> Result<PersonalPersonaProfile, String> {
    let file = persona_profile_file_path(&app)?;
    persona_store::record_persona_feedback(&file, &reason, context_hint.as_deref())
}

#[tauri::command]
fn promote_persona_candidate(
    app: AppHandle,
    candidate_id: String,
    target_kind: String,
    avoid_term: Option<String>,
    prefer_term: Option<String>,
    rule_text: Option<String>,
) -> Result<PersonalPersonaProfile, String> {
    let file = persona_profile_file_path(&app)?;
    persona_store::promote_persona_candidate(
        &file,
        &candidate_id,
        &target_kind,
        avoid_term.as_deref(),
        prefer_term.as_deref(),
        rule_text.as_deref(),
    )
}

#[tauri::command]
fn dismiss_persona_candidate(
    app: AppHandle,
    candidate_id: String,
) -> Result<PersonalPersonaProfile, String> {
    let file = persona_profile_file_path(&app)?;
    persona_store::dismiss_persona_candidate(&file, &candidate_id)
}

#[tauri::command]
fn list_inbox_drafts(
    app: AppHandle,
    current_workspace_path: Option<String>,
) -> Result<Vec<InboxDraft>, String> {
    let global_file = global_inbox_drafts_file_path(&app)?;
    Ok(inbox_engine::list_inbox_drafts(
        current_workspace_path.as_deref(),
        &global_file,
    ))
}

#[tauri::command]
fn ingest_inbox_files(
    target_inbox_dir: String,
    source_paths: Vec<String>,
) -> Result<Vec<String>, String> {
    inbox_engine::ingest_files_to_inbox(std::path::Path::new(&target_inbox_dir), &source_paths)
}

#[tauri::command]
async fn get_inbox_autopilot_status(
    app: AppHandle,
    workspace_path: String,
    global_inbox_dir: Option<String>,
    custom_orca_cli: Option<String>,
) -> Result<InboxAutopilotStatus, String> {
    let cfg_dir = app_config_dir_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        autopilot_bridge::get_inbox_autopilot_status(
            &cfg_dir,
            &workspace_path,
            global_inbox_dir.as_deref(),
            custom_orca_cli.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("后台任务执行异常: {e}"))?
}

#[tauri::command]
async fn upsert_inbox_autopilot(
    app: AppHandle,
    input: UpsertAutopilotInput,
) -> Result<InboxAutopilotStatus, String> {
    let cfg_dir = app_config_dir_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        autopilot_bridge::upsert_inbox_autopilot(&cfg_dir, input)
    })
    .await
    .map_err(|e| format!("后台任务执行异常: {e}"))?
}

#[tauri::command]
async fn toggle_inbox_autopilot(
    app: AppHandle,
    workspace_path: String,
    enabled: bool,
    global_inbox_dir: Option<String>,
    custom_orca_cli: Option<String>,
) -> Result<InboxAutopilotStatus, String> {
    let cfg_dir = app_config_dir_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        autopilot_bridge::toggle_inbox_autopilot(
            &cfg_dir,
            &workspace_path,
            enabled,
            global_inbox_dir.as_deref(),
            custom_orca_cli.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("后台任务执行异常: {e}"))?
}

#[tauri::command]
async fn remove_inbox_autopilot(
    app: AppHandle,
    workspace_path: String,
    global_inbox_dir: Option<String>,
    custom_orca_cli: Option<String>,
) -> Result<InboxAutopilotStatus, String> {
    let cfg_dir = app_config_dir_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        autopilot_bridge::remove_inbox_autopilot(
            &cfg_dir,
            &workspace_path,
            global_inbox_dir.as_deref(),
            custom_orca_cli.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("后台任务执行异常: {e}"))?
}

#[tauri::command]
async fn test_inbox_precheck(
    app: AppHandle,
    workspace_path: String,
    include_global_inbox: bool,
    global_inbox_dir: Option<String>,
) -> Result<PrecheckTestResult, String> {
    let cfg_dir = app_config_dir_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        autopilot_bridge::test_inbox_precheck(
            &cfg_dir,
            &workspace_path,
            include_global_inbox,
            global_inbox_dir.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("后台任务执行异常: {e}"))?
}

#[tauri::command]
async fn trigger_inbox_autopilot_now(
    app: AppHandle,
    workspace_path: String,
    global_inbox_dir: Option<String>,
    custom_orca_cli: Option<String>,
) -> Result<InboxAutopilotStatus, String> {
    let cfg_dir = app_config_dir_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        autopilot_bridge::trigger_inbox_autopilot_now(
            &cfg_dir,
            &workspace_path,
            global_inbox_dir.as_deref(),
            custom_orca_cli.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("后台任务执行异常: {e}"))?
}

#[tauri::command]
async fn scan_inbox_directories(
    app: AppHandle,
    options: InboxScanOptions,
) -> Result<InboxScanResult, String> {
    let state_file = app_state_file_path(&app)?;
    let secret_file = openai_secret_file_path(&app)?;
    let persona_file = persona_profile_file_path(&app)?;
    let global_drafts = global_inbox_drafts_file_path(&app)?;
    inbox_engine::scan_inbox_directories(
        &state_file,
        &secret_file,
        &persona_file,
        &global_drafts,
        options,
    )
    .await
}

#[tauri::command]
fn accept_inbox_draft(
    app: AppHandle,
    input: AcceptDraftInput,
    watcher: State<'_, WorkspaceWatcherManager>,
) -> Result<AcceptDraftResult, String> {
    let persona_file = persona_profile_file_path(&app)?;
    let global_drafts = global_inbox_drafts_file_path(&app)?;
    inbox_engine::accept_inbox_draft(&persona_file, &global_drafts, input, |p| {
        watcher.mark_self_write(p);
    })
}

#[tauri::command]
fn reject_inbox_draft(
    app: AppHandle,
    storage_workspace_path: Option<String>,
    draft_id: String,
    reason: Option<String>,
) -> Result<bool, String> {
    let persona_file = persona_profile_file_path(&app)?;
    let global_drafts = global_inbox_drafts_file_path(&app)?;
    inbox_engine::reject_inbox_draft(
        &persona_file,
        &global_drafts,
        storage_workspace_path.as_deref(),
        &draft_id,
        reason.as_deref(),
    )
}

#[tauri::command]
fn reassign_inbox_draft(
    app: AppHandle,
    from_workspace_path: Option<String>,
    draft_id: String,
    next_workspace_path: String,
    next_workspace_name: Option<String>,
    next_node_id: String,
    next_node_title: Option<String>,
) -> Result<InboxDraft, String> {
    let global_drafts = global_inbox_drafts_file_path(&app)?;
    inbox_engine::reassign_inbox_draft(
        &global_drafts,
        from_workspace_path.as_deref(),
        &draft_id,
        &next_workspace_path,
        next_workspace_name.as_deref(),
        &next_node_id,
        next_node_title.as_deref(),
    )
}

#[tauri::command]
fn configure_global_inbox_watcher(
    app: AppHandle,
    global_inbox_dir: String,
    global_watcher: State<'_, GlobalInboxWatcherManager>,
) -> Result<(), String> {
    global_watcher.watch(app, &global_inbox_dir)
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
        .manage(GlobalInboxWatcherManager::default())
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
            load_persona_profile,
            save_persona_profile,
            preview_persona_skill_markdown,
            export_persona_skill,
            record_persona_feedback,
            promote_persona_candidate,
            dismiss_persona_candidate,
            list_inbox_drafts,
            ingest_inbox_files,
            scan_inbox_directories,
            accept_inbox_draft,
            reject_inbox_draft,
            reassign_inbox_draft,
            configure_global_inbox_watcher,
            get_inbox_autopilot_status,
            upsert_inbox_autopilot,
            toggle_inbox_autopilot,
            remove_inbox_autopilot,
            test_inbox_precheck,
            trigger_inbox_autopilot_now,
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
