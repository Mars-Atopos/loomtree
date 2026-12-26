export type NodeStatus =
  | "UNSTARTED"
  | "PLANNING"
  | "IN_PROGRESS"
  | "BLOCKED"
  | "DONE"
  | "FALSIFIED";

export type ArtifactType = "markdown" | "sql" | "code" | "data_table" | "other";

export interface ArtifactRef {
  fileName: string;
  type: ArtifactType;
  description?: string;
  sizeBytes?: number;
  updatedAt: string;
}

export interface WorkspacePhase {
  id: string;
  code: string;
  title: string;
  summary: string;
  status: NodeStatus;
  order: number;
  upstreamPhaseIds: string[];
}

export interface UpsertPhaseInput {
  id?: string | null;
  code?: string | null;
  title: string;
  summary: string;
  status: NodeStatus;
  order?: number | null;
  upstreamPhaseIds: string[];
}

export interface WorkflowNodeMeta {
  id: string;
  title: string;
  status: NodeStatus;
  parentId: string | null;
  phaseId?: string | null;
  upstreamIds: string[];
  isMergedGroup: boolean;
  mergedChildIds: string[];
  distilledSummary: string;
  artifacts: ArtifactRef[];
  pinnedFacts: string[];
  blockerReason?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface Position {
  x: number;
  y: number;
}

export interface ViewportState {
  x: number;
  y: number;
  zoom: number;
}

export interface NodeLayoutEntry {
  position: Position;
  isExpanded?: boolean;
}

export interface WorkspaceLayoutState {
  viewport?: ViewportState;
  layoutDirection?: "TB_TIMELINE" | "TB" | "LR";
  nodes: Record<string, NodeLayoutEntry>;
}

export interface WorkspaceConfig {
  id: string;
  name: string;
  goal: string;
  globalAnchor: string;
  phases?: WorkspacePhase[];
  overviewNodeId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceWarning {
  path: string;
  message: string;
}

export interface WorkspaceSnapshot {
  rootPath: string;
  config: WorkspaceConfig;
  roadmapMd: string;
  todosMd: string;
  knowledgeBoardMd: string;
  nodes: WorkflowNodeMeta[];
  layout: WorkspaceLayoutState;
  warnings: WorkspaceWarning[];
  loadedAt: string;
}

export interface ArtifactContent {
  nodeId: string;
  fileName: string;
  type: ArtifactType;
  content: string;
  truncated: boolean;
  sizeBytes: number;
  updatedAt: string;
}

export interface WorkspaceChangeEvent {
  rootPath: string;
  changedPaths: string[];
  timestamp: string;
}

export interface CreateNodeInput {
  id?: string;
  title: string;
  status: NodeStatus;
  parentId: string | null;
  phaseId?: string | null;
  upstreamIds: string[];
  distilledSummary: string;
  blockerReason?: string | null;
  initialDocName?: string;
  initialDocContent?: string;
}

export interface UpdateNodeInput {
  id: string;
  title: string;
  status: NodeStatus;
  parentId: string | null;
  phaseId?: string | null;
  upstreamIds: string[];
  distilledSummary: string;
  blockerReason?: string | null;
}

export interface MergeNodesInput {
  mode: "into_existing" | "create_group";
  sourceNodeIds: string[];
  targetNodeId?: string | null;
  newGroupTitle?: string | null;
  newGroupStatus?: NodeStatus | null;
  newGroupParentId?: string | null;
  distilledSummary?: string | null;
}

export interface UnmergeNodesInput {
  hostNodeId: string;
  childNodeIds: string[];
}

export interface MergeNodesResult {
  hostNode: WorkflowNodeMeta;
  updatedChildIds: string[];
  touchedNodeIds: string[];
}

export interface ReparentNodeInput {
  nodeId: string;
  newParentId: string | null;
  attachAsMerged?: boolean;
}

export interface ReparentNodeResult {
  node: WorkflowNodeMeta;
  touchedNodeIds: string[];
}

export interface StatusVisualMeta {
  status: NodeStatus;
  label: string;
  shortLabel: string;
  hex: string;
  hexVar: string;
  bgVar: string;
  fgVar: string;
  bdVar: string;
  borderClass: string;
  badgeBgClass: string;
  badgeTextClass: string;
  barClass: string;
}

export const NODE_STATUS_META: Record<NodeStatus, StatusVisualMeta> = {
  UNSTARTED: {
    status: "UNSTARTED",
    label: "未开始",
    shortLabel: "未开始",
    hex: "#7a8396",
    hexVar: "var(--prism-st-unstarted-hex)",
    bgVar: "var(--prism-st-unstarted-bg)",
    fgVar: "var(--prism-st-unstarted-fg)",
    bdVar: "var(--prism-st-unstarted-bd)",
    borderClass: "border-slate-500/60",
    badgeBgClass: "bg-slate-500/15",
    badgeTextClass: "text-slate-300",
    barClass: "bg-slate-500",
  },
  PLANNING: {
    status: "PLANNING",
    label: "规划中",
    shortLabel: "规划",
    hex: "#669df6",
    hexVar: "var(--prism-st-planning-hex)",
    bgVar: "var(--prism-st-planning-bg)",
    fgVar: "var(--prism-st-planning-fg)",
    bdVar: "var(--prism-st-planning-bd)",
    borderClass: "border-blue-500/75",
    badgeBgClass: "bg-blue-500/15",
    badgeTextClass: "text-blue-300",
    barClass: "bg-blue-500",
  },
  IN_PROGRESS: {
    status: "IN_PROGRESS",
    label: "进行中",
    shortLabel: "进行中",
    hex: "#f2b84b",
    hexVar: "var(--prism-st-progress-hex)",
    bgVar: "var(--prism-st-progress-bg)",
    fgVar: "var(--prism-st-progress-fg)",
    bdVar: "var(--prism-st-progress-bd)",
    borderClass: "border-yellow-500/85",
    badgeBgClass: "bg-yellow-500/15",
    badgeTextClass: "text-yellow-300",
    barClass: "bg-yellow-500",
  },
  BLOCKED: {
    status: "BLOCKED",
    label: "阻塞卡点",
    shortLabel: "阻塞",
    hex: "#ef5a52",
    hexVar: "var(--prism-st-blocked-hex)",
    bgVar: "var(--prism-st-blocked-bg)",
    fgVar: "var(--prism-st-blocked-fg)",
    bdVar: "var(--prism-st-blocked-bd)",
    borderClass: "border-red-500",
    badgeBgClass: "bg-red-500/20",
    badgeTextClass: "text-red-300",
    barClass: "bg-red-500",
  },
  DONE: {
    status: "DONE",
    label: "已完成",
    shortLabel: "完成",
    hex: "#34d399",
    hexVar: "var(--prism-st-done-hex)",
    bgVar: "var(--prism-st-done-bg)",
    fgVar: "var(--prism-st-done-fg)",
    bdVar: "var(--prism-st-done-bd)",
    borderClass: "border-emerald-500/80",
    badgeBgClass: "bg-emerald-500/15",
    badgeTextClass: "text-emerald-300",
    barClass: "bg-emerald-500",
  },
  FALSIFIED: {
    status: "FALSIFIED",
    label: "已证伪",
    shortLabel: "证伪",
    hex: "#565d6e",
    hexVar: "var(--prism-st-falsified-hex)",
    bgVar: "var(--prism-st-falsified-bg)",
    fgVar: "var(--prism-st-falsified-fg)",
    bdVar: "var(--prism-st-falsified-bd)",
    borderClass: "border-slate-600/60 border-dashed",
    badgeBgClass: "bg-slate-700/40",
    badgeTextClass: "text-slate-400",
    barClass: "bg-slate-600",
  },
};

export const ALL_NODE_STATUSES: NodeStatus[] = [
  "IN_PROGRESS",
  "BLOCKED",
  "PLANNING",
  "DONE",
  "UNSTARTED",
  "FALSIFIED",
];

export interface ChangeLogEntry {
  seq: number;
  timestamp: string;
  action: string;
  target: string;
  summary: string;
}

export type SyncSessionStrategy = "project_dedicated" | "bot_dedicated" | "bot_home";

export interface WorkspaceSyncStatus {
  pendingCount: number;
  totalChanges: number;
  lastSyncedAt?: string;
  lastTargetBot?: string;
  projectSessionId?: string;
  projectSessionTitle?: string;
  projectSessionDir?: string;
  botSessionId?: string;
  botSessionTitle?: string;
  botSessionTarget?: string;
  briefPath: string;
  recentEntries: ChangeLogEntry[];
}

export interface SyncPushResult {
  sentCount: number;
  targetBot: string;
  subject: string;
  syncedAt: string;
  cliOutput: string;
  sessionStrategy: SyncSessionStrategy;
  sessionId: string;
  sessionTitle: string;
  reusedSession: boolean;
  status: WorkspaceSyncStatus;
}

export interface TrashSummary {
  trashDir: string;
  entryCount: number;
  totalBytes: number;
}

export interface SavedProjectSummary {
  path: string;
  name: string;
  goal: string;
  exists: boolean;
  hasWorkspaceJson: boolean;
  phaseCount: number;
  nodeCount: number;
  doneNodeCount: number;
  pendingSyncCount: number;
  boundProjectSessionTitle?: string;
  boundBotSessionTitle?: string;
  boundBotTarget?: string;
  lastSyncedAt?: string;
  lastOpenedAt: string;
  isCurrent: boolean;
}

export interface CreateWorkspaceInput {
  targetDir: string;
  name: string;
  goal: string;
  globalAnchor: string;
  firstPhaseTitle?: string | null;
}

export interface LocalOrcaBotInfo {
  id: string;
  name: string;
  agent: string;
  paused: boolean;
  chatCount: number;
}

export type ChatChannelMode = "orca_project" | "orca_bot" | "openai";

export interface OrcaChatEntry {
  role: "user" | "assistant" | string;
  text: string;
  kind: string;
}

export interface OrcaEffortOption {
  value: string;
  label: string;
}

export interface OrcaModelInfo {
  id: string;
  label: string;
  isDefault: boolean;
  efforts: OrcaEffortOption[];
  defaultEffort?: string;
}

export interface OrcaAgentCatalogEntry {
  id: string;
  name: string;
  isDefault: boolean;
  models: OrcaModelInfo[];
}

export interface OrcaBotRuntimeUpdateResult {
  botName: string;
  agent?: string;
  model?: string;
  effort?: string;
  message: string;
}

export interface OrcaChatHistory {
  bound: boolean;
  sessionId?: string;
  sessionTitle?: string;
  agent?: string;
  model?: string;
  effort?: string;
  state: "done" | "working" | "unbound" | "unknown" | string;
  entries: OrcaChatEntry[];
}

export interface OrcaChatSendResult {
  sessionId: string;
  sessionTitle: string;
  reusedSession: boolean;
  attachedChangeCount: number;
  requestId?: string;
  status: WorkspaceSyncStatus;
}

export interface OpenAiChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface OpenAiChatRequestInput {
  rootPath?: string | null;
  baseUrl: string;
  model: string;
  apiKeyOverride?: string | null;
  reasoningEffort?: string | null;
  messages: OpenAiChatMessage[];
  includeWorkspaceBrief: boolean;
  includePersona?: boolean;
}

export interface OpenAiChatResponse {
  reply: string;
  model: string;
  totalTokens?: number;
}

export interface LexiconRule {
  id: string;
  avoid: string;
  prefer: string;
  note: string;
}

export interface PersonaRuleItem {
  id: string;
  text: string;
  enabled: boolean;
}

export interface SkillExportConfig {
  skillName: string;
  skillsRootDir: string;
  syncScriptPath: string;
  syncScriptArgs: string;
  autoUpdateRegistry: boolean;
  lastExportedAt?: string;
  lastExportedPath?: string;
}

export interface PersonaCandidateRule {
  id: string;
  text: string;
  suggestedKind: "lexicon" | "method" | "report" | string;
  avoidTerm: string;
  preferTerm: string;
  count: number;
  examples: string[];
  lastSeenAt: string;
}

export interface PersonalPersonaProfile {
  enabled: boolean;
  displayName: string;
  roleSummary: string;
  lexiconRules: LexiconRule[];
  methodRules: PersonaRuleItem[];
  reportStyleRules: PersonaRuleItem[];
  pendingRules: PersonaCandidateRule[];
  skillExport: SkillExportConfig;
  updatedAt: string;
}

export interface PersonaSkillExportResult {
  skillFilePath: string;
  registryUpdated: boolean;
  registryMessage?: string;
  syncScriptExecuted: boolean;
  syncScriptOutput?: string;
  exportedAt: string;
}

export interface InboxDraft {
  id: string;
  sourceScope: "project" | "global" | string;
  sourceFileName: string;
  processedFilePath: string;
  fileKind: "markdown_text" | "docx" | "spreadsheet" | "pdf" | "image" | string;
  fileSha256: string;
  needsVision: boolean;
  targetWorkspacePath?: string;
  targetWorkspaceName?: string;
  targetNodeId?: string;
  targetNodeTitle?: string;
  confidence: "high" | "medium" | "low" | string;
  synthesisMode: "ai" | "local_extract" | string;
  changeSummary: string;
  proposedSummary: string;
  proposedPinnedFacts: string[];
  proposedStatus?: string;
  proposedDocTitle?: string;
  proposedDocMarkdown?: string;
  extractedPreview: string;
  status: "pending" | "accepted" | "rejected" | string;
  createdAt: string;
  resolvedAt?: string;
  rejectReason?: string;
}

export interface InboxScanOptions {
  currentWorkspacePath?: string | null;
  globalInboxDir?: string | null;
  engineMode: "auto" | "openai" | "local_only";
  openaiBaseUrl: string;
  openaiModel: string;
  reasoningEffort?: string | null;
}

export interface InboxScanResult {
  scannedFiles: number;
  createdDrafts: InboxDraft[];
  skippedDuplicates: number;
  errors: string[];
}

export interface AcceptDraftInput {
  draftId: string;
  storageWorkspacePath?: string | null;
  targetWorkspacePath: string;
  targetNodeId: string;
  finalSummary: string;
  finalPinnedFacts: string[];
  finalStatus?: string | null;
  writeDoc: boolean;
  docTitle?: string | null;
  docMarkdown?: string | null;
  editFeedbackReason?: string | null;
}

export interface AcceptDraftResult {
  draftId: string;
  targetWorkspacePath: string;
  targetNodeId: string;
  writtenDocName?: string;
  personaUpdated: boolean;
}

export interface InboxFilesDetectedEvent {
  scope: "project" | "global" | string;
  inboxDir: string;
  workspacePath?: string;
  paths: string[];
  timestamp: string;
}

export interface InboxDraftsChangedEvent {
  workspacePath: string;
  timestamp: string;
}

export interface AutopilotRunItem {
  id: string;
  runNumber?: number;
  status: string;
  trigger: string;
  scheduledFor?: number;
  startedAt?: number;
  summary?: string;
  error?: string;
}

export interface ManagedAutopilotView {
  automationId: string;
  automationName: string;
  enabled: boolean;
  orphanedInOrca: boolean;
  triggerCron: string;
  orcaRrule?: string;
  providerAgent: string;
  includeGlobalInbox: boolean;
  watchDirs: string[];
  scriptPath: string;
  precheckCommand: string;
  precheckTimeoutSecs: number;
  nextRunAt?: number;
  lastRunAt?: number;
  lastRunStatus?: string;
  updatedAt: string;
}

export interface InboxAutopilotStatus {
  orcaCliAvailable: boolean;
  orcaCliPath?: string;
  orcaRuntimeReady: boolean;
  diagnostic?: string;
  workspacePath: string;
  pendingFiles: string[];
  managed?: ManagedAutopilotView;
  recentRuns: AutopilotRunItem[];
}

export interface UpsertAutopilotInput {
  workspacePath: string;
  workspaceName?: string | null;
  includeGlobalInbox: boolean;
  globalInboxDir?: string | null;
  triggerCron: string;
  providerAgent?: string | null;
  precheckTimeoutSecs?: number | null;
  customOrcaCli?: string | null;
}

export interface PrecheckTestResult {
  wouldTrigger: boolean;
  exitCode: number;
  pendingFiles: string[];
  watchDirs: string[];
  durationMs: number;
  commandPreview: string;
  stdout: string;
  stderr: string;
}

export function normalizeNodeStatus(raw: string): NodeStatus {
  const upper = raw.trim().toUpperCase();
  if (
    upper === "UNSTARTED" ||
    upper === "PLANNING" ||
    upper === "IN_PROGRESS" ||
    upper === "BLOCKED" ||
    upper === "DONE" ||
    upper === "FALSIFIED"
  ) {
    return upper;
  }
  return "UNSTARTED";
}
