import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  AcceptDraftInput,
  AcceptDraftResult,
  ArtifactContent,
  CreateNodeInput,
  CreateWorkspaceInput,
  InboxAutopilotStatus,
  InboxDraft,
  InboxDraftsChangedEvent,
  InboxFilesDetectedEvent,
  InboxScanOptions,
  InboxScanResult,
  LocalOrcaBotInfo,
  MergeNodesInput,
  MergeNodesResult,
  OpenAiChatRequestInput,
  OpenAiChatResponse,
  OrcaAgentCatalogEntry,
  OrcaBotRuntimeUpdateResult,
  OrcaChatHistory,
  OrcaChatSendResult,
  PersonaSkillExportResult,
  PersonalPersonaProfile,
  PrecheckTestResult,
  ReparentNodeInput,
  ReparentNodeResult,
  SavedProjectSummary,
  SyncPushResult,
  SyncSessionStrategy,
  TrashSummary,
  UnmergeNodesInput,
  UpdateNodeInput,
  UpsertAutopilotInput,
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
  includePersona?: boolean;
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
    includePersona: params.includePersona ?? true,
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
  return invoke<OpenAiChatResponse>("send_openai_chat_message", {
    input: {
      ...input,
      includePersona: input.includePersona ?? true,
    },
  });
}

const PERSONA_STORAGE_KEY = "loomtree.personaProfile.v1";

function buildBrowserPreviewSkillMarkdown(profile: PersonalPersonaProfile): string {
  const skillName = (profile.skillExport.skillName || "my-work-style")
    .trim()
    .toLowerCase();
  const title = profile.displayName.trim() || "个人工作口径与风格";
  const lines = [
    "---",
    `name: ${skillName}`,
    `description: "遵守用户的${title}：包含禁黑话与口径替换表、工作法红线和汇报风格。"`,
    "---",
    "",
    `# ${title}`,
    "",
  ];
  if (profile.roleSummary.trim()) {
    lines.push("## 角色定位", "", profile.roleSummary.trim(), "");
  }
  if (profile.lexiconRules.length > 0) {
    lines.push("## 禁词与口径替换表", "", "| 避免使用 | 改用表达 | 说明 |", "| --- | --- | --- |");
    for (const r of profile.lexiconRules) {
      if (!r.avoid.trim() && !r.prefer.trim()) continue;
      lines.push(
        `| ${r.avoid.trim() || "-"} | ${r.prefer.trim() || "-"} | ${r.note.trim() || "-"} |`
      );
    }
    lines.push("");
  }
  const methods = profile.methodRules.filter((r) => r.enabled && r.text.trim());
  if (methods.length > 0) {
    lines.push("## 工作法与判断红线", "");
    methods.forEach((r) => lines.push(`- ${r.text.trim()}`));
    lines.push("");
  }
  const reports = profile.reportStyleRules.filter((r) => r.enabled && r.text.trim());
  if (reports.length > 0) {
    lines.push("## 汇报与沟通风格", "");
    reports.forEach((r) => lines.push(`- ${r.text.trim()}`));
    lines.push("");
  }
  return lines.join("\n");
}

export async function loadPersonaProfileApi(): Promise<PersonalPersonaProfile | null> {
  if (!isTauriRuntime()) {
    try {
      const raw = window.localStorage.getItem(PERSONA_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as PersonalPersonaProfile) : null;
    } catch {
      return null;
    }
  }
  return invoke<PersonalPersonaProfile>("load_persona_profile");
}

export async function savePersonaProfileApi(
  profile: PersonalPersonaProfile
): Promise<PersonalPersonaProfile> {
  if (!isTauriRuntime()) {
    const next = { ...profile, updatedAt: new Date().toISOString() };
    try {
      window.localStorage.setItem(PERSONA_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // 忽略受限存储
    }
    return next;
  }
  return invoke<PersonalPersonaProfile>("save_persona_profile", { profile });
}

export async function previewPersonaSkillMarkdownApi(
  profile: PersonalPersonaProfile
): Promise<string> {
  if (!isTauriRuntime()) {
    return buildBrowserPreviewSkillMarkdown(profile);
  }
  return invoke<string>("preview_persona_skill_markdown", { profile });
}

export async function exportPersonaSkillApi(
  profile: PersonalPersonaProfile
): Promise<PersonaSkillExportResult> {
  if (!isTauriRuntime()) {
    throw new Error("当前为浏览器预览模式，仅桌面版支持写入本地 Skill 文件");
  }
  return invoke<PersonaSkillExportResult>("export_persona_skill", { profile });
}

export async function recordPersonaFeedbackApi(
  reason: string,
  contextHint?: string
): Promise<PersonalPersonaProfile> {
  if (!isTauriRuntime()) {
    throw new Error("当前为浏览器预览模式，暂不支持记录反馈");
  }
  return invoke<PersonalPersonaProfile>("record_persona_feedback", {
    reason,
    contextHint: contextHint ?? null,
  });
}

export async function promotePersonaCandidateApi(params: {
  candidateId: string;
  targetKind: "lexicon" | "method" | "report";
  avoidTerm?: string;
  preferTerm?: string;
  ruleText?: string;
}): Promise<PersonalPersonaProfile> {
  return invoke<PersonalPersonaProfile>("promote_persona_candidate", {
    candidateId: params.candidateId,
    targetKind: params.targetKind,
    avoidTerm: params.avoidTerm ?? null,
    preferTerm: params.preferTerm ?? null,
    ruleText: params.ruleText ?? null,
  });
}

export async function dismissPersonaCandidateApi(
  candidateId: string
): Promise<PersonalPersonaProfile> {
  return invoke<PersonalPersonaProfile>("dismiss_persona_candidate", {
    candidateId,
  });
}

export async function pickInboxFilesApi(): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  const selected = await open({
    multiple: true,
    directory: false,
    title: "选择要投递到收件箱的资料文件",
    filters: [
      {
        name: "支持的资料文件",
        extensions: [
          "md",
          "txt",
          "docx",
          "pdf",
          "csv",
          "tsv",
          "xlsx",
          "png",
          "jpg",
          "jpeg",
          "webp",
          "json",
          "yaml",
          "yml",
          "log",
        ],
      },
    ],
  });
  if (Array.isArray(selected)) return selected;
  return [];
}

export async function listInboxDraftsApi(
  currentWorkspacePath?: string | null
): Promise<InboxDraft[]> {
  if (!isTauriRuntime()) return [];
  return invoke<InboxDraft[]>("list_inbox_drafts", {
    currentWorkspacePath: currentWorkspacePath ?? null,
  });
}

export async function ingestInboxFilesApi(
  targetInboxDir: string,
  sourcePaths: string[]
): Promise<string[]> {
  return invoke<string[]>("ingest_inbox_files", {
    targetInboxDir,
    sourcePaths,
  });
}

export async function scanInboxDirectoriesApi(
  options: InboxScanOptions
): Promise<InboxScanResult> {
  return invoke<InboxScanResult>("scan_inbox_directories", { options });
}

export async function acceptInboxDraftApi(
  input: AcceptDraftInput
): Promise<AcceptDraftResult> {
  return invoke<AcceptDraftResult>("accept_inbox_draft", { input });
}

export async function rejectInboxDraftApi(params: {
  storageWorkspacePath?: string | null;
  draftId: string;
  reason?: string;
}): Promise<boolean> {
  return invoke<boolean>("reject_inbox_draft", {
    storageWorkspacePath: params.storageWorkspacePath ?? null,
    draftId: params.draftId,
    reason: params.reason ?? null,
  });
}

export async function reassignInboxDraftApi(params: {
  fromWorkspacePath?: string | null;
  draftId: string;
  nextWorkspacePath: string;
  nextWorkspaceName?: string | null;
  nextNodeId: string;
  nextNodeTitle?: string | null;
}): Promise<InboxDraft> {
  return invoke<InboxDraft>("reassign_inbox_draft", {
    fromWorkspacePath: params.fromWorkspacePath ?? null,
    draftId: params.draftId,
    nextWorkspacePath: params.nextWorkspacePath,
    nextWorkspaceName: params.nextWorkspaceName ?? null,
    nextNodeId: params.nextNodeId,
    nextNodeTitle: params.nextNodeTitle ?? null,
  });
}

export async function configureGlobalInboxWatcherApi(
  globalInboxDir: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("configure_global_inbox_watcher", { globalInboxDir });
}

export async function subscribeInboxFilesDetected(
  handler: (event: InboxFilesDetectedEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<InboxFilesDetectedEvent>("inbox://files-detected", (evt) => {
    handler(evt.payload);
  });
}

export async function subscribeInboxDraftsChanged(
  handler: (event: InboxDraftsChangedEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<InboxDraftsChangedEvent>("inbox://drafts-changed", (evt) => {
    handler(evt.payload);
  });
}

export async function getInboxAutopilotStatusApi(params: {
  workspacePath: string;
  globalInboxDir?: string | null;
  customOrcaCli?: string | null;
}): Promise<InboxAutopilotStatus> {
  return invoke<InboxAutopilotStatus>("get_inbox_autopilot_status", {
    workspacePath: params.workspacePath,
    globalInboxDir: params.globalInboxDir ?? null,
    customOrcaCli: params.customOrcaCli ?? null,
  });
}

export async function upsertInboxAutopilotApi(
  input: UpsertAutopilotInput
): Promise<InboxAutopilotStatus> {
  return invoke<InboxAutopilotStatus>("upsert_inbox_autopilot", { input });
}

export async function toggleInboxAutopilotApi(params: {
  workspacePath: string;
  enabled: boolean;
  globalInboxDir?: string | null;
  customOrcaCli?: string | null;
}): Promise<InboxAutopilotStatus> {
  return invoke<InboxAutopilotStatus>("toggle_inbox_autopilot", {
    workspacePath: params.workspacePath,
    enabled: params.enabled,
    globalInboxDir: params.globalInboxDir ?? null,
    customOrcaCli: params.customOrcaCli ?? null,
  });
}

export async function removeInboxAutopilotApi(params: {
  workspacePath: string;
  globalInboxDir?: string | null;
  customOrcaCli?: string | null;
}): Promise<InboxAutopilotStatus> {
  return invoke<InboxAutopilotStatus>("remove_inbox_autopilot", {
    workspacePath: params.workspacePath,
    globalInboxDir: params.globalInboxDir ?? null,
    customOrcaCli: params.customOrcaCli ?? null,
  });
}

export async function testInboxPrecheckApi(params: {
  workspacePath: string;
  includeGlobalInbox: boolean;
  globalInboxDir?: string | null;
}): Promise<PrecheckTestResult> {
  return invoke<PrecheckTestResult>("test_inbox_precheck", {
    workspacePath: params.workspacePath,
    includeGlobalInbox: params.includeGlobalInbox,
    globalInboxDir: params.globalInboxDir ?? null,
  });
}

export async function triggerInboxAutopilotNowApi(params: {
  workspacePath: string;
  globalInboxDir?: string | null;
  customOrcaCli?: string | null;
}): Promise<InboxAutopilotStatus> {
  return invoke<InboxAutopilotStatus>("trigger_inbox_autopilot_now", {
    workspacePath: params.workspacePath,
    globalInboxDir: params.globalInboxDir ?? null,
    customOrcaCli: params.customOrcaCli ?? null,
  });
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
