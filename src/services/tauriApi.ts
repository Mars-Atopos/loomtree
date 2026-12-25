import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  ArtifactContent,
  CreateNodeInput,
  CreateWorkspaceInput,
  LocalOrcaBotInfo,
  MergeNodesInput,
  MergeNodesResult,
  OpenAiChatRequestInput,
  OpenAiChatResponse,
  OrcaAgentCatalogEntry,
  OrcaBotRuntimeUpdateResult,
  OrcaChatHistory,
  OrcaChatSendResult,
  ReparentNodeInput,
  ReparentNodeResult,
  SavedProjectSummary,
  SyncPushResult,
  SyncSessionStrategy,
  TrashSummary,
  UnmergeNodesInput,
  UpdateNodeInput,
  UpsertPhaseInput,
  WorkflowNodeMeta,
  WorkspaceChangeEvent,
  WorkspaceConfig,
  WorkspaceLayoutState,
  WorkspaceSnapshot,
  WorkspaceSyncStatus,
} from "@/types/schema";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

export async function getDefaultWorkspacePath(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("get_default_workspace");
}

export async function saveLastWorkspacePath(rootPath: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_last_workspace", { rootPath });
}

export async function listSavedProjectsApi(
  currentWorkspacePath?: string | null
): Promise<SavedProjectSummary[]> {
  if (!isTauriRuntime()) return [];
  return invoke<SavedProjectSummary[]>("list_saved_projects", {
    currentWorkspacePath: currentWorkspacePath ?? null,
  });
}

export async function registerSavedProjectApi(
  rootPath: string
): Promise<SavedProjectSummary[]> {
  if (!isTauriRuntime()) return [];
  return invoke<SavedProjectSummary[]>("register_saved_project", { rootPath });
}

export async function removeSavedProjectApi(
  rootPath: string,
  currentWorkspacePath?: string | null
): Promise<SavedProjectSummary[]> {
  if (!isTauriRuntime()) return [];
  return invoke<SavedProjectSummary[]>("remove_saved_project", {
    rootPath,
    currentWorkspacePath: currentWorkspacePath ?? null,
  });
}

export async function createNewWorkspaceApi(
  input: CreateWorkspaceInput
): Promise<string> {
  return invoke<string>("create_new_workspace", { input });
}

export async function listLocalOrcaBotsApi(
  customOrcaCli?: string
): Promise<LocalOrcaBotInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<LocalOrcaBotInfo[]>("list_local_orca_bots", {
    customOrcaCli: customOrcaCli?.trim() ? customOrcaCli.trim() : null,
  });
}

export async function listLocalOrcaAgentsAndModelsApi(
  customOrcaCli?: string
): Promise<OrcaAgentCatalogEntry[]> {
  if (!isTauriRuntime()) return [];
  return invoke<OrcaAgentCatalogEntry[]>("list_local_orca_agents_and_models", {
    customOrcaCli: customOrcaCli?.trim() ? customOrcaCli.trim() : null,
  });
}

export async function updateOrcaBotRuntimeConfigApi(params: {
  targetBot: string;
  agent?: string;
  model?: string;
  effort?: string;
  customOrcaCli?: string;
}): Promise<OrcaBotRuntimeUpdateResult> {
  return invoke<OrcaBotRuntimeUpdateResult>("update_orca_bot_runtime_config", {
    targetBot: params.targetBot,
    agent: params.agent?.trim() ? params.agent.trim() : null,
    model: params.model?.trim() ? params.model.trim() : null,
    effort: params.effort?.trim() ? params.effort.trim() : null,
    customOrcaCli: params.customOrcaCli?.trim() ? params.customOrcaCli.trim() : null,
  });
}

export async function readOrcaChatHistoryApi(params: {
  rootPath: string;
  targetBot: string;
  customOrcaCli?: string;
  sessionStrategy: SyncSessionStrategy;
  projectDirOverride?: string;
  limit?: number;
}): Promise<OrcaChatHistory> {
  return invoke<OrcaChatHistory>("read_orca_chat_history", {
    rootPath: params.rootPath,
    targetBot: params.targetBot,
    customOrcaCli: params.customOrcaCli?.trim() ? params.customOrcaCli.trim() : null,
    sessionStrategy: params.sessionStrategy,
    projectDirOverride: params.projectDirOverride?.trim()
      ? params.projectDirOverride.trim()
      : null,
    limit: params.limit ?? 30,
  });
}

export async function sendOrcaChatMessageApi(params: {
  rootPath: string;
  message: string;
  attachPendingChanges: boolean;
  targetBot: string;
  customOrcaCli?: string;
  sessionStrategy: SyncSessionStrategy;
  projectDirOverride?: string;
  agentOverride?: string;
  modelOverride?: string;
  effortOverride?: string;
  startNewSession?: boolean;
}): Promise<OrcaChatSendResult> {
  return invoke<OrcaChatSendResult>("send_orca_chat_message", {
    rootPath: params.rootPath,
    message: params.message,
    attachPendingChanges: params.attachPendingChanges,
    targetBot: params.targetBot,
    customOrcaCli: params.customOrcaCli?.trim() ? params.customOrcaCli.trim() : null,
    sessionStrategy: params.sessionStrategy,
    projectDirOverride: params.projectDirOverride?.trim()
      ? params.projectDirOverride.trim()
      : null,
    agentOverride: params.agentOverride?.trim() ? params.agentOverride.trim() : null,
    modelOverride: params.modelOverride?.trim() ? params.modelOverride.trim() : null,
    effortOverride: params.effortOverride?.trim() ? params.effortOverride.trim() : null,
    startNewSession: Boolean(params.startNewSession),
  });
}

export async function hasOpenAiApiKeyApi(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("has_openai_api_key");
}

export async function saveOpenAiApiKeyApi(apiKey: string): Promise<void> {
  await invoke("save_openai_api_key", { apiKey });
}

export async function clearOpenAiApiKeyApi(): Promise<void> {
  await invoke("clear_openai_api_key");
}

export async function sendOpenAiChatMessageApi(
  input: OpenAiChatRequestInput
): Promise<OpenAiChatResponse> {
  return invoke<OpenAiChatResponse>("send_openai_chat_message", { input });
}

export async function pickWorkspaceDirectory(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await open({
    directory: true,
    multiple: false,
    title: "选择 LoomTree 本地共享工作区文件夹",
  });
  if (typeof selected === "string" && selected.trim()) {
    return selected;
  }
  return null;
}

export async function loadWorkspaceSnapshot(rootPath: string): Promise<WorkspaceSnapshot> {
  return invoke<WorkspaceSnapshot>("load_workspace", { rootPath });
}

export async function readNodeArtifact(
  rootPath: string,
  nodeId: string,
  fileName: string
): Promise<ArtifactContent> {
  return invoke<ArtifactContent>("read_artifact", {
    rootPath,
    nodeId,
    fileName,
  });
}

export async function saveWorkspaceLayout(
  rootPath: string,
  layout: WorkspaceLayoutState
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("save_layout", { rootPath, layout });
}

export async function toggleWorkspaceCheckbox(
  rootPath: string,
  fileKind: "roadmap" | "todos",
  lineIndex: number,
  checked: boolean
): Promise<string> {
  return invoke<string>("toggle_markdown_checkbox", {
    rootPath,
    fileKind,
    lineIndex,
    checked,
  });
}

export async function updateWorkspaceConfigApi(
  rootPath: string,
  name: string,
  goal: string,
  globalAnchor: string
): Promise<WorkspaceConfig> {
  return invoke<WorkspaceConfig>("update_workspace_config", {
    rootPath,
    name,
    goal,
    globalAnchor,
  });
}

export async function upsertWorkspacePhaseApi(
  rootPath: string,
  input: UpsertPhaseInput
): Promise<WorkspaceConfig> {
  return invoke<WorkspaceConfig>("upsert_workspace_phase", {
    rootPath,
    input,
  });
}

export async function deleteWorkspacePhaseApi(
  rootPath: string,
  phaseId: string,
  moveNodesToPhaseId?: string | null
): Promise<WorkspaceConfig> {
  return invoke<WorkspaceConfig>("delete_workspace_phase", {
    rootPath,
    phaseId,
    moveNodesToPhaseId: moveNodesToPhaseId ?? null,
  });
}

export async function upsertMarkdownItemApi(
  rootPath: string,
  fileKind: "roadmap" | "todos",
  lineIndex: number | null,
  checked: boolean,
  contentText: string
): Promise<string> {
  return invoke<string>("upsert_markdown_item", {
    rootPath,
    fileKind,
    lineIndex,
    checked,
    contentText,
  });
}

export async function deleteMarkdownItemApi(
  rootPath: string,
  fileKind: "roadmap" | "todos",
  lineIndex: number
): Promise<string> {
  return invoke<string>("delete_markdown_item", {
    rootPath,
    fileKind,
    lineIndex,
  });
}

export async function createWorkflowNodeApi(
  rootPath: string,
  input: CreateNodeInput
): Promise<WorkflowNodeMeta> {
  return invoke<WorkflowNodeMeta>("create_workflow_node", {
    rootPath,
    input,
  });
}

export async function updateWorkflowNodeApi(
  rootPath: string,
  input: UpdateNodeInput
): Promise<WorkflowNodeMeta> {
  return invoke<WorkflowNodeMeta>("update_workflow_node", {
    rootPath,
    input,
  });
}

export async function deleteWorkflowNodeApi(
  rootPath: string,
  nodeId: string
): Promise<string[]> {
  return invoke<string[]>("delete_workflow_node", {
    rootPath,
    nodeId,
  });
}

export async function mergeWorkflowNodesApi(
  rootPath: string,
  input: MergeNodesInput
): Promise<MergeNodesResult> {
  return invoke<MergeNodesResult>("merge_workflow_nodes", {
    rootPath,
    input,
  });
}

export async function unmergeWorkflowNodeApi(
  rootPath: string,
  input: UnmergeNodesInput
): Promise<MergeNodesResult> {
  return invoke<MergeNodesResult>("unmerge_workflow_node", {
    rootPath,
    input,
  });
}

export async function reparentWorkflowNodeApi(
  rootPath: string,
  input: ReparentNodeInput
): Promise<ReparentNodeResult> {
  return invoke<ReparentNodeResult>("reparent_workflow_node", {
    rootPath,
    input,
  });
}

export async function pickDirectoryWithTitle(
  title: string
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await open({
    directory: true,
    multiple: false,
    title,
  });
  if (typeof selected === "string" && selected.trim()) {
    return selected;
  }
  return null;
}

export async function getWorkspaceSyncStatusApi(
  rootPath: string
): Promise<WorkspaceSyncStatus> {
  return invoke<WorkspaceSyncStatus>("get_workspace_sync_status", { rootPath });
}

export async function pushSyncToOrcaBotApi(
  rootPath: string,
  targetBot: string,
  customOrcaCli?: string,
  sessionStrategy?: SyncSessionStrategy,
  projectDirOverride?: string
): Promise<SyncPushResult> {
  return invoke<SyncPushResult>("push_sync_to_orca_bot", {
    rootPath,
    targetBot,
    customOrcaCli: customOrcaCli?.trim() ? customOrcaCli.trim() : null,
    sessionStrategy: sessionStrategy ?? "project_dedicated",
    projectDirOverride: projectDirOverride?.trim()
      ? projectDirOverride.trim()
      : null,
  });
}

export async function resetSyncSessionBindingApi(
  rootPath: string,
  scope: "project" | "bot" | "all"
): Promise<WorkspaceSyncStatus> {
  return invoke<WorkspaceSyncStatus>("reset_sync_session_binding", {
    rootPath,
    scope,
  });
}

export async function inspectWorkspaceTrashApi(
  rootPath: string
): Promise<TrashSummary> {
  return invoke<TrashSummary>("inspect_workspace_trash", { rootPath });
}

export async function loadAppSettingsApi(): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("load_app_settings");
}

export async function saveAppSettingsApi(rawJson: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("save_app_settings", { rawJson });
}

export async function startWatchingWorkspace(rootPath: string): Promise<string> {
  if (!isTauriRuntime()) return rootPath;
  return invoke<string>("start_watching_workspace", { rootPath });
}

export async function stopWatchingWorkspace(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("stop_watching_workspace");
}

export async function subscribeWorkspaceChanges(
  handler: (event: WorkspaceChangeEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<WorkspaceChangeEvent>("workspace://changed", (evt) => {
    handler(evt.payload);
  });
}

export interface AppUpdateMeta {
  currentVersion: string;
  defaultEndpoint: string;
  repoUrl: string;
}

export interface UpdateCheckResult {
  available: boolean;
  currentVersion: string;
  latestVersion: string | null;
  pubDate: string | null;
  body: string | null;
  endpointUsed: string;
  noReleaseYet: boolean;
}

export interface UpdateProgressEvent {
  stage: "started" | "downloading" | "installing" | "restarting" | "error";
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  message: string | null;
}

export async function getAppUpdateInfoApi(): Promise<AppUpdateMeta | null> {
  if (!isTauriRuntime()) return null;
  return invoke<AppUpdateMeta>("get_app_update_info");
}

export async function checkAppUpdateApi(
  customEndpoint?: string
): Promise<UpdateCheckResult> {
  return invoke<UpdateCheckResult>("check_app_update", {
    customEndpoint: customEndpoint?.trim() ? customEndpoint.trim() : null,
  });
}

export async function installPendingUpdateApi(): Promise<void> {
  await invoke("install_pending_update");
}

export async function listenUpdateProgress(
  handler: (event: UpdateProgressEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<UpdateProgressEvent>("loomtree://update-progress", (evt) => {
    handler(evt.payload);
  });
}
