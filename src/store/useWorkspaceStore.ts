import { create } from "zustand";
import { produce } from "immer";
import type {
  ArtifactContent,
  CreateNodeInput,
  CreateWorkspaceInput,
  MergeNodesInput,
  NodeStatus,
  Position,
  SavedProjectSummary,
  UpdateNodeInput,
  UpsertPhaseInput,
  ViewportState,
  WorkflowNodeMeta,
  WorkspaceChangeEvent,
  WorkspaceLayoutState,
  WorkspaceSnapshot,
  WorkspaceSyncStatus,
} from "@/types/schema";
import { normalizeNodeStatus } from "@/types/schema";
import {
  createNewWorkspaceApi,
  createWorkflowNodeApi,
  deleteMarkdownItemApi,
  deleteWorkflowNodeApi,
  deleteWorkspacePhaseApi,
  getDefaultWorkspacePath,
  getWorkspaceSyncStatusApi,
  isTauriRuntime,
  listSavedProjectsApi,
  loadWorkspaceSnapshot,
  mergeWorkflowNodesApi,
  pickWorkspaceDirectory,
  pushSyncToOrcaBotApi,
  readNodeArtifact,
  registerSavedProjectApi,
  removeSavedProjectApi,
  reparentWorkflowNodeApi,
  resetSyncSessionBindingApi,
  saveLastWorkspacePath,
  saveWorkspaceLayout,
  startWatchingWorkspace,
  subscribeWorkspaceChanges,
  toggleWorkspaceCheckbox,
  unmergeWorkflowNodeApi,
  updateWorkflowNodeApi,
  updateWorkspaceConfigApi,
  upsertMarkdownItemApi,
  upsertWorkspacePhaseApi,
} from "@/services/tauriApi";
import { useSettingsStore } from "@/store/useSettingsStore";
import { analyzeTreeHierarchy, computeGraphLayout } from "@/utils/dagreLayout";

export type CanvasMode = "view" | "edit";

export type WorkspaceUndoAction =
  | {
      kind: "update_node";
      label: string;
      before: UpdateNodeInput;
      after: UpdateNodeInput;
    }
  | {
      kind: "move_node";
      label: string;
      nodeId: string;
      before: Position;
      after: Position;
    }
  | {
      kind: "reparent";
      label: string;
      nodeId: string;
      beforeParentId: string | null;
      beforeAttachMerged: boolean;
      afterParentId: string | null;
      afterAttachMerged: boolean;
      beforeExpandedHosts: string[];
      afterExpandedHosts: string[];
    }
  | {
      kind: "merge_into_existing";
      label: string;
      hostNodeId: string;
      sourceStates: Array<{
        nodeId: string;
        prevParentId: string | null;
        prevMergedHostId: string | null;
      }>;
      hostBefore: { title: string; status: NodeStatus; distilledSummary: string };
      hostAfterSummary: string | null;
      expandedHostsBefore: string[];
    }
  | {
      kind: "unmerge";
      label: string;
      hostNodeId: string;
      childIds: string[];
    };

const MAX_UNDO_STACK = 30;

function pushUndoEntry(
  stack: WorkspaceUndoAction[],
  entry: WorkspaceUndoAction
): WorkspaceUndoAction[] {
  const next = [...stack, entry];
  return next.length > MAX_UNDO_STACK ? next.slice(next.length - MAX_UNDO_STACK) : next;
}

const SCRIPT_DOC_EXT_RE = /\.(md|markdown|sql|py|csv|tsv|json|yaml|yml|sh|ps1|ts|tsx|js|jsx|txt)$/i;

/** 归一化本地路径（兼容 Windows 盘符大小写、斜杠方向与 \\?\ 前缀） */
function normalizeFsPath(p: string): string {
  let s = p.trim().replace(/\\/g, "/");
  if (s.startsWith("//?/")) s = s.slice(4);
  while (s.length > 1 && s.endsWith("/")) s = s.slice(0, -1);
  return s.toLowerCase();
}

function findMergedHostId(
  nodes: WorkflowNodeMeta[],
  childId: string
): string | null {
  for (const n of nodes) {
    if (n.id !== childId && n.mergedChildIds.includes(childId)) {
      return n.id;
    }
  }
  return null;
}

let layoutSaveTimer: ReturnType<typeof setTimeout> | null = null;
let unlistenWatcher: (() => void) | null = null;

const LEFT_NODE_DRAWER_WIDTH_KEY = "loomtree.leftNodeDrawerWidth";
const CHAT_PANEL_WIDTH_KEY = "loomtree.chatPanelWidth";
const MIN_NODE_DRAWER_WIDTH = 360;
const MAX_NODE_DRAWER_WIDTH = 720;
const MIN_CHAT_PANEL_WIDTH = 360;
const MAX_CHAT_PANEL_WIDTH = 680;

function readInitialChatPanelWidth(): number {
  try {
    const raw = window.localStorage.getItem(CHAT_PANEL_WIDTH_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.round(Math.min(MAX_CHAT_PANEL_WIDTH, Math.max(MIN_CHAT_PANEL_WIDTH, parsed)));
      }
    }
  } catch {
    // 忽略受限存储
  }
  return 420;
}

function clampNodeDrawerWidth(width: number): number {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
  const maxAllowed = Math.max(
    MIN_NODE_DRAWER_WIDTH,
    Math.min(MAX_NODE_DRAWER_WIDTH, vw - 360)
  );
  return Math.round(Math.min(maxAllowed, Math.max(MIN_NODE_DRAWER_WIDTH, width)));
}

function readInitialNodeDrawerWidth(): number {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
  const fallback = vw >= 1280 ? 440 : 380;
  try {
    const raw = window.localStorage.getItem(LEFT_NODE_DRAWER_WIDTH_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) {
        return clampNodeDrawerWidth(parsed);
      }
    }
  } catch {
    // 忽略受限存储
  }
  return clampNodeDrawerWidth(fallback);
}

interface WorkspaceStoreState {
  runtimeReady: boolean;
  isTauri: boolean;
  workspacePath: string | null;
  snapshot: WorkspaceSnapshot | null;
  layout: WorkspaceLayoutState;
  loading: boolean;
  refreshing: boolean;
  error: string | null;

  // 实时文件监听与 Bot 同步状态
  watching: boolean;
  lastEvent: WorkspaceChangeEvent | null;
  reloadCount: number;
  syncStatus: WorkspaceSyncStatus | null;
  syncingToBot: boolean;
  lastSyncToast: { ok: boolean; text: string } | null;

  // 多项目管理状态
  savedProjects: SavedProjectSummary[];
  savedProjectsLoading: boolean;
  projectSwitcherOpen: boolean;

  // 右侧 AI / Orca 对话面板状态
  chatPanelOpen: boolean;
  chatPanelWidth: number;

  // 选中与视图过滤状态
  selectedNodeId: string | null;
  selectedArtifactFile: string | null;
  artifactContent: ArtifactContent | null;
  artifactLoading: boolean;
  artifactError: string | null;

  nodeDrawerOpen: boolean;
  nodeDrawerWidth: number;
  inspectorStageExpanded: boolean;
  canvasMode: CanvasMode;
  expandedStepHostIds: string[];
  expandedNestedStepIds: string[];
  inlineRenameNodeId: string | null;
  undoStack: WorkspaceUndoAction[];
  redoStack: WorkspaceUndoAction[];
  statusFilter: NodeStatus | "ALL";
  showFalsified: boolean;
  focusRequest: { nodeId: string; nonce: number } | null;

  // 两层分期钻取视图状态（null 表示 L0 项目总览层）
  activePhaseId: string | null;
  layerTransitionKind: "in" | "out" | null;
  layerTransitionNonce: number;

  // 新建/编辑阶段弹窗状态
  phaseModal: {
    open: boolean;
    mode: "create" | "edit";
    phaseId?: string | null;
    defaultUpstreamPhaseIds?: string[];
  };

  // 新建/编辑节点弹窗状态
  nodeModal: {
    open: boolean;
    mode: "create" | "edit";
    nodeId?: string;
    defaultParentId?: string | null;
    defaultPhaseId?: string | null;
    defaultUpstreamIds?: string[];
  };

  // 合并归档弹窗状态
  mergeModal: {
    open: boolean;
    sourceNodeIds: string[];
    defaultTargetId?: string | null;
    defaultMode?: "into_existing" | "create_group";
    confirmHint?: string | null;
  };

  // 动作
  bootstrap: () => Promise<void>;
  openWorkspace: (path: string) => Promise<void>;
  browseAndOpenWorkspace: () => Promise<void>;
  openProjectSwitcher: () => void;
  closeProjectSwitcher: () => void;
  refreshSavedProjects: () => Promise<void>;
  importExistingProject: () => Promise<void>;
  createNewProject: (
    input: CreateWorkspaceInput
  ) => Promise<{ ok: boolean; error?: string }>;
  removeProjectFromList: (path: string) => Promise<void>;
  reloadWorkspace: (
    reasonEvent?: WorkspaceChangeEvent,
    options?: { manual?: boolean }
  ) => Promise<void>;
  refreshCurrentArtifact: () => Promise<void>;
  selectNode: (
    nodeId: string | null,
    focusCanvas?: boolean,
    openDrawer?: boolean
  ) => Promise<void>;
  selectArtifact: (
    nodeId: string,
    fileName: string,
    options?: { silentLoading?: boolean }
  ) => Promise<void>;
  setNodeDrawerWidth: (width: number) => void;
  closeNodeDrawer: () => void;
  setInspectorStageExpanded: (expanded: boolean) => void;
  setCanvasMode: (mode: CanvasMode) => void;
  toggleCanvasMode: () => void;
  toggleHostSteps: (hostId: string, multi?: boolean) => void;
  toggleNestedSteps: (stepId: string) => void;
  expandHostSteps: (hostId: string, additive?: boolean) => void;
  collapseAllSteps: () => void;
  clearInlineRenameRequest: () => void;
  setStatusFilter: (status: NodeStatus | "ALL") => void;
  toggleShowFalsified: () => void;
  openChatPanel: () => void;
  closeChatPanel: () => void;
  toggleChatPanel: () => void;
  setChatPanelWidth: (width: number) => void;
  updateNodePosition: (nodeId: string, position: Position) => void;
  updateViewport: (viewport: ViewportState) => void;
  resetAutoLayout: () => void;
  toggleCheckbox: (
    fileKind: "roadmap" | "todos",
    lineIndex: number,
    checked: boolean
  ) => Promise<void>;
  updateWorkspaceConfig: (payload: {
    name: string;
    goal: string;
    globalAnchor: string;
  }) => Promise<boolean>;
  upsertMarkdownItem: (
    fileKind: "roadmap" | "todos",
    lineIndex: number | null,
    checked: boolean,
    contentText: string
  ) => Promise<boolean>;
  deleteMarkdownItem: (
    fileKind: "roadmap" | "todos",
    lineIndex: number
  ) => Promise<boolean>;
  openCreateNodeModal: (
    defaultParentId?: string | null,
    defaultPhaseId?: string | null,
    defaultUpstreamIds?: string[]
  ) => void;
  openEditNodeModal: (nodeId: string) => void;
  closeNodeModal: () => void;
  enterPhase: (phaseId: string) => void;
  exitPhaseToOverview: () => void;
  openCreatePhaseModal: (defaultUpstreamPhaseIds?: string[]) => void;
  openEditPhaseModal: (phaseId: string) => void;
  closePhaseModal: () => void;
  upsertPhase: (input: UpsertPhaseInput) => Promise<boolean>;
  deletePhase: (
    phaseId: string,
    moveNodesToPhaseId?: string | null
  ) => Promise<boolean>;
  openMergeModal: (
    sourceNodeIds: string[],
    defaultTargetId?: string | null,
    defaultMode?: "into_existing" | "create_group",
    confirmHint?: string | null
  ) => void;
  closeMergeModal: () => void;
  createNode: (input: CreateNodeInput) => Promise<WorkflowNodeMeta | null>;
  updateNode: (input: UpdateNodeInput, skipHistory?: boolean) => Promise<WorkflowNodeMeta | null>;
  renameNodeTitle: (nodeId: string, newTitle: string) => Promise<boolean>;
  commitNodeMove: (nodeId: string, before: Position, after: Position) => void;
  reparentNode: (nodeId: string, targetHostId: string) => Promise<boolean>;
  inlineMergeSiblingSteps: (sourceStepId: string, targetStepId: string) => Promise<boolean>;
  deleteNode: (nodeId: string) => Promise<boolean>;
  mergeNodes: (input: MergeNodesInput) => Promise<boolean>;
  unmergeNodes: (hostNodeId: string, childNodeIds?: string[]) => Promise<boolean>;
  undo: () => Promise<string | null>;
  redo: () => Promise<string | null>;
  refreshSyncStatus: () => Promise<void>;
  pushSyncToBot: () => Promise<boolean>;
  resetSyncSessionBinding: (scope: "project" | "bot" | "all") => Promise<void>;
  dismissSyncToast: () => void;
  dismissError: () => void;
}

function normalizeSnapshot(raw: WorkspaceSnapshot): WorkspaceSnapshot {
  return {
    ...raw,
    nodes: raw.nodes.map((n) => ({
      ...n,
      status: normalizeNodeStatus(n.status),
      upstreamIds: Array.isArray(n.upstreamIds) ? n.upstreamIds : [],
      mergedChildIds: Array.isArray(n.mergedChildIds) ? n.mergedChildIds : [],
      artifacts: Array.isArray(n.artifacts) ? n.artifacts : [],
      pinnedFacts: Array.isArray(n.pinnedFacts) ? n.pinnedFacts : [],
    })),
  };
}

/**
 * 容错合并：若热刷新时某个节点的 meta.yaml 临时写坏出现在 warnings 中，
 * 保留该节点上一次的有效快照，不让画布节点凭空消失。
 */
function mergeNodesWithFallback(
  prevNodes: WorkflowNodeMeta[] | undefined,
  nextSnapshot: WorkspaceSnapshot
): WorkspaceSnapshot {
  if (!prevNodes || prevNodes.length === 0 || nextSnapshot.warnings.length === 0) {
    return nextSnapshot;
  }

  const nextIdSet = new Set(nextSnapshot.nodes.map((n) => n.id));
  const brokenNodeIds = new Set<string>();
  for (const w of nextSnapshot.warnings) {
    const match = w.path.match(/^nodes\/([^/]+)\/meta\.yaml$/);
    if (match) brokenNodeIds.add(match[1]);
  }

  const preserved = prevNodes.filter(
    (n) => brokenNodeIds.has(n.id) && !nextIdSet.has(n.id)
  );
  if (preserved.length === 0) return nextSnapshot;

  return {
    ...nextSnapshot,
    nodes: [...nextSnapshot.nodes, ...preserved],
  };
}

function scheduleLayoutPersist(rootPath: string | null, layout: WorkspaceLayoutState) {
  if (!rootPath || !isTauriRuntime()) return;
  if (layoutSaveTimer) clearTimeout(layoutSaveTimer);
  layoutSaveTimer = setTimeout(() => {
    void saveWorkspaceLayout(rootPath, layout).catch((err) => {
      console.error("保存布局失败:", err);
    });
  }, 350);
}

export const useWorkspaceStore = create<WorkspaceStoreState>((set, get) => ({
  runtimeReady: false,
  isTauri: isTauriRuntime(),
  workspacePath: null,
  snapshot: null,
  layout: { nodes: {} },
  loading: false,
  refreshing: false,
  error: null,

  watching: false,
  lastEvent: null,
  reloadCount: 0,
  syncStatus: null,
  syncingToBot: false,
  lastSyncToast: null,

  savedProjects: [],
  savedProjectsLoading: false,
  projectSwitcherOpen: false,

  chatPanelOpen: false,
  chatPanelWidth: readInitialChatPanelWidth(),

  selectedNodeId: null,
  selectedArtifactFile: null,
  artifactContent: null,
  artifactLoading: false,
  artifactError: null,

  nodeDrawerOpen: false,
  nodeDrawerWidth: readInitialNodeDrawerWidth(),
  inspectorStageExpanded: false,
  canvasMode: "view",
  expandedStepHostIds: [],
  expandedNestedStepIds: [],
  inlineRenameNodeId: null,
  undoStack: [],
  redoStack: [],
  statusFilter: "ALL",
  showFalsified: true,
  focusRequest: null,
  activePhaseId: null,
  layerTransitionKind: null,
  layerTransitionNonce: 0,
  phaseModal: { open: false, mode: "create", phaseId: null },
  nodeModal: { open: false, mode: "create" },
  mergeModal: { open: false, sourceNodeIds: [] },

  bootstrap: async () => {
    const inTauri = isTauriRuntime();
    set({ isTauri: inTauri });

    if (inTauri) {
      if (unlistenWatcher) {
        unlistenWatcher();
        unlistenWatcher = null;
      }
      unlistenWatcher = await subscribeWorkspaceChanges((evt) => {
        const currentPath = get().workspacePath;
        if (currentPath && normalizeFsPath(evt.rootPath) === normalizeFsPath(currentPath)) {
          void get().reloadWorkspace(evt);
        }
      });

      const defaultPath = await getDefaultWorkspacePath();
      set({ runtimeReady: true });
      if (defaultPath) {
        await get().openWorkspace(defaultPath);
      } else {
        await get().refreshSavedProjects();
      }
    } else {
      set({
        runtimeReady: true,
        error:
          "当前处于纯浏览器预览模式，请通过 `pnpm tauri dev` 启动桌面端以访问本地共享文件夹与实时文件监听。",
      });
    }
  },

  openWorkspace: async (path: string) => {
    set({ loading: true, error: null });
    try {
      const raw = await loadWorkspaceSnapshot(path);
      const snap = normalizeSnapshot(raw);
      const { positions } = computeGraphLayout(snap.nodes, snap.layout, false);

      const mergedLayout: WorkspaceLayoutState = {
        viewport: snap.layout.viewport,
        layoutDirection: "TB_TIMELINE",
        nodes: { ...snap.layout.nodes },
      };
      for (const [id, pos] of Object.entries(positions)) {
        mergedLayout.nodes[id] = {
          ...(mergedLayout.nodes[id] ?? {}),
          position: pos,
        };
      }
      if (snap.layout.layoutDirection !== "TB_TIMELINE") {
        scheduleLayoutPersist(path, mergedLayout);
      }

      await startWatchingWorkspace(path);
      // 记录最近打开的工作区路径（存入系统应用配置目录，不随 exe 升级丢失）
      try {
        await saveLastWorkspacePath(path);
      } catch (err) {
        console.warn("记录上次工作区路径失败:", err);
      }

      // 打开工作区默认收起左侧节点抽屉与右侧展开步骤，把最大视野留给大框架树状画布
      set({
        workspacePath: path,
        snapshot: snap,
        layout: mergedLayout,
        loading: false,
        watching: true,
        lastEvent: null,
        selectedNodeId: null,
        selectedArtifactFile: null,
        artifactContent: null,
        artifactError: null,
        nodeDrawerOpen: false,
        inspectorStageExpanded: false,
        canvasMode: "view",
        expandedStepHostIds: [],
        expandedNestedStepIds: [],
        inlineRenameNodeId: null,
        activePhaseId: null,
        layerTransitionKind: null,
        undoStack: [],
        redoStack: [],
      });

      void get().refreshSyncStatus();
      void get().refreshSavedProjects();
    } catch (err) {
      set({
        loading: false,
        watching: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  browseAndOpenWorkspace: async () => {
    const picked = await pickWorkspaceDirectory();
    if (picked) {
      await get().openWorkspace(picked);
    }
  },

  openProjectSwitcher: () => {
    set({ projectSwitcherOpen: true });
    void get().refreshSavedProjects();
  },

  closeProjectSwitcher: () => set({ projectSwitcherOpen: false }),

  refreshSavedProjects: async () => {
    if (!isTauriRuntime()) return;
    set({ savedProjectsLoading: true });
    try {
      const list = await listSavedProjectsApi(get().workspacePath);
      set({ savedProjects: list, savedProjectsLoading: false });
    } catch {
      set({ savedProjectsLoading: false });
    }
  },

  importExistingProject: async () => {
    const picked = await pickWorkspaceDirectory();
    if (!picked) return;
    try {
      await registerSavedProjectApi(picked);
      await get().openWorkspace(picked);
      set({ projectSwitcherOpen: false });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  createNewProject: async (input) => {
    try {
      const createdPath = await createNewWorkspaceApi(input);
      await get().openWorkspace(createdPath);
      await get().refreshSavedProjects();
      set({
        projectSwitcherOpen: false,
        lastSyncToast: {
          ok: true,
          text: `已新建项目「${input.name.trim()}」`,
        },
      });
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, error: msg };
    }
  },

  removeProjectFromList: async (path) => {
    try {
      const next = await removeSavedProjectApi(path, get().workspacePath);
      set({
        savedProjects: next,
        lastSyncToast: {
          ok: true,
          text: "已从项目列表移出（未删除磁盘文件）",
        },
      });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  reloadWorkspace: async (reasonEvent, options) => {
    const {
      workspacePath,
      snapshot: prevSnapshot,
      layout: prevLayout,
      selectedNodeId,
      selectedArtifactFile,
      refreshing,
    } = get();
    if (!workspacePath) return;

    const isManual = Boolean(options?.manual);
    if (isManual && refreshing) return;

    const startedAt = Date.now();
    set({ refreshing: true, ...(isManual ? { error: null } : {}) });

    try {
      const raw = await loadWorkspaceSnapshot(workspacePath);
      const normalized = normalizeSnapshot(raw);
      const snap = mergeNodesWithFallback(prevSnapshot?.nodes, normalized);

      // 为新增节点计算自动位置，老节点保持当前内存坐标不跳动
      const baseLayout: WorkspaceLayoutState = {
        viewport: prevLayout.viewport ?? snap.layout.viewport,
        layoutDirection:
          prevLayout.layoutDirection ??
          snap.layout.layoutDirection ??
          "TB_TIMELINE",
        nodes: { ...snap.layout.nodes, ...prevLayout.nodes },
      };
      const { positions } = computeGraphLayout(snap.nodes, baseLayout, false);
      const nextLayout: WorkspaceLayoutState = {
        viewport: baseLayout.viewport,
        layoutDirection: "TB_TIMELINE",
        nodes: {},
      };
      for (const node of snap.nodes) {
        nextLayout.nodes[node.id] = {
          ...(baseLayout.nodes[node.id] ?? {}),
          position: positions[node.id] ?? { x: 0, y: 0 },
        };
      }

      // 判断当前选中节点是否仍存在
      const prevNode = prevSnapshot?.nodes.find((n) => n.id === selectedNodeId) ?? null;
      const prevArtifactNames = new Set(prevNode?.artifacts.map((a) => a.fileName) ?? []);
      const currentNode = snap.nodes.find((n) => n.id === selectedNodeId) ?? null;

      // 保持当前阅读文件原地刷新；仅当未选中文件或新出现脚本文档时自动切换
      let nextArtifactFile = selectedArtifactFile;
      if (currentNode) {
        const artifactNames = new Set(currentNode.artifacts.map((a) => a.fileName));
        if (!nextArtifactFile || !artifactNames.has(nextArtifactFile)) {
          nextArtifactFile = currentNode.artifacts[0]?.fileName ?? null;
        }
        if (reasonEvent) {
          const prefix = `nodes/${currentNode.id}/`;
          const newlyAddedDoc = reasonEvent.changedPaths
            .map((p) => p.replace(/\\/g, "/"))
            .find((p) => {
              if (!p.startsWith(prefix)) return false;
              const fname = p.slice(prefix.length);
              return (
                !fname.includes("/") &&
                SCRIPT_DOC_EXT_RE.test(fname) &&
                artifactNames.has(fname) &&
                !prevArtifactNames.has(fname)
              );
            });
          if (newlyAddedDoc) {
            nextArtifactFile = newlyAddedDoc.slice(prefix.length);
          }
        }
      } else {
        nextArtifactFile = null;
      }

      set((state) => ({
        snapshot: snap,
        layout: nextLayout,
        lastEvent: reasonEvent ?? state.lastEvent,
        reloadCount: state.reloadCount + 1,
        selectedArtifactFile: nextArtifactFile,
        error: null,
      }));

      if (currentNode && nextArtifactFile) {
        const sameFile =
          nextArtifactFile === selectedArtifactFile &&
          Boolean(get().artifactContent);
        await get().selectArtifact(currentNode.id, nextArtifactFile, {
          silentLoading: sameFile,
        });
      } else {
        set({ artifactContent: null, artifactError: null });
      }

      void get().refreshSyncStatus();

      if (isManual) {
        set({
          lastSyncToast: {
            ok: true,
            text:
              currentNode && nextArtifactFile
                ? `已刷新工作区（${snap.nodes.length} 个节点）与 ${nextArtifactFile}`
                : `已刷新工作区（${snap.nodes.length} 个节点）`,
          },
        });
      }
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (isManual) {
        const elapsed = Date.now() - startedAt;
        if (elapsed < 240) {
          await new Promise((resolve) => window.setTimeout(resolve, 240 - elapsed));
        }
      }
      set({ refreshing: false });
    }
  },

  refreshCurrentArtifact: async () => {
    await get().reloadWorkspace(undefined, { manual: true });
  },

  selectNode: async (nodeId, focusCanvas = false, openDrawer = true) => {
    const snap = get().snapshot;
    if (!nodeId || !snap) {
      set({
        selectedNodeId: null,
        nodeDrawerOpen: false,
        inspectorStageExpanded: false,
        selectedArtifactFile: null,
        artifactContent: null,
        artifactError: null,
      });
      return;
    }

    const target = snap.nodes.find((n) => n.id === nodeId);
    if (!target) return;

    // 若外部定位目标是一个收起的步骤节点，或位于不同分期大框内，自动切到目标分期并展开宿主
    const phases = snap.config.phases ?? [];
    const hasPhases = phases.length > 0;
    const overviewNodeId = snap.config.overviewNodeId;
    let nextActivePhaseId = get().activePhaseId;
    let nextTransitionKind = get().layerTransitionKind;
    let nextTransitionNonce = get().layerTransitionNonce;
    if (
      focusCanvas &&
      hasPhases &&
      target.id !== overviewNodeId &&
      target.phaseId &&
      phases.some((p) => p.id === target.phaseId) &&
      nextActivePhaseId !== target.phaseId
    ) {
      nextActivePhaseId = target.phaseId;
      nextTransitionKind = "in";
      nextTransitionNonce += 1;
    }

    let nextExpandedHosts = get().expandedStepHostIds;
    if (focusCanvas) {
      const scopeNodes =
        hasPhases && nextActivePhaseId
          ? snap.nodes.filter(
              (n) =>
                n.id !== overviewNodeId && n.phaseId === nextActivePhaseId
            )
          : snap.nodes;
      const hierarchy = analyzeTreeHierarchy(scopeNodes, {
        foldFromDepth: hasPhases && nextActivePhaseId ? 1 : 2,
      });
      const hostId = hierarchy.foldedHostOf[nodeId];
      if (hostId && !nextExpandedHosts.includes(hostId)) {
        nextExpandedHosts = [hostId];
      }
    }

    const firstArtifact = target.artifacts[0]?.fileName ?? null;
    set((state) => ({
      selectedNodeId: nodeId,
      nodeDrawerOpen: openDrawer ? true : state.nodeDrawerOpen,
      activePhaseId: nextActivePhaseId,
      layerTransitionKind: nextTransitionKind,
      layerTransitionNonce: nextTransitionNonce,
      expandedStepHostIds: nextExpandedHosts,
      // 外部定位跳转时收起扩散大阅读器，方便看清画布目标节点
      inspectorStageExpanded: focusCanvas ? false : state.inspectorStageExpanded,
      // 外部定位跳转时，若目标节点正被证伪隐藏或状态筛选置灰，则自动放开以防定位不到
      showFalsified:
        focusCanvas && target.status === "FALSIFIED"
          ? true
          : state.showFalsified,
      statusFilter:
        focusCanvas &&
        state.statusFilter !== "ALL" &&
        state.statusFilter !== target.status
          ? "ALL"
          : state.statusFilter,
      selectedArtifactFile: firstArtifact,
      artifactContent: firstArtifact ? state.artifactContent : null,
      artifactError: null,
      focusRequest: focusCanvas
        ? { nodeId, nonce: Date.now() }
        : state.focusRequest,
    }));

    if (firstArtifact) {
      await get().selectArtifact(nodeId, firstArtifact);
    }
  },

  selectArtifact: async (nodeId, fileName, options) => {
    const rootPath = get().workspacePath;
    if (!rootPath) return;

    const silentLoading = Boolean(options?.silentLoading);
    set((state) => ({
      selectedNodeId: nodeId,
      selectedArtifactFile: fileName,
      artifactLoading: silentLoading ? state.artifactLoading : true,
      artifactError: null,
    }));

    try {
      const content = await readNodeArtifact(rootPath, nodeId, fileName);
      // 避免并发切换产生竞态覆盖
      if (
        get().selectedNodeId === nodeId &&
        get().selectedArtifactFile === fileName
      ) {
        set({ artifactContent: content, artifactLoading: false });
      }
    } catch (err) {
      set({
        artifactLoading: false,
        artifactContent: null,
        artifactError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  setNodeDrawerWidth: (width) => {
    const clamped = clampNodeDrawerWidth(width);
    try {
      window.localStorage.setItem(LEFT_NODE_DRAWER_WIDTH_KEY, String(clamped));
    } catch {
      // 忽略受限存储
    }
    set({ nodeDrawerWidth: clamped });
  },
  closeNodeDrawer: () =>
    set({
      nodeDrawerOpen: false,
      inspectorStageExpanded: false,
      selectedNodeId: null,
      selectedArtifactFile: null,
      artifactContent: null,
      artifactError: null,
    }),
  setInspectorStageExpanded: (expanded) => set({ inspectorStageExpanded: expanded }),
  setCanvasMode: (mode) =>
    set((state) => {
      if (mode === "view") {
        return {
          canvasMode: "view",
          mergeModal: { ...state.mergeModal, open: false },
          nodeModal:
            state.nodeModal.mode === "create"
              ? { ...state.nodeModal, open: false }
              : state.nodeModal,
        };
      }
      return { canvasMode: "edit" };
    }),
  toggleCanvasMode: () => {
    const next: CanvasMode = get().canvasMode === "edit" ? "view" : "edit";
    get().setCanvasMode(next);
  },
  toggleHostSteps: (hostId, multi = false) =>
    set((state) => {
      const exists = state.expandedStepHostIds.includes(hostId);
      if (exists) {
        return {
          expandedStepHostIds: state.expandedStepHostIds.filter((id) => id !== hostId),
        };
      }
      return {
        expandedStepHostIds: multi ? [...state.expandedStepHostIds, hostId] : [hostId],
      };
    }),
  toggleNestedSteps: (stepId) =>
    set((state) => ({
      expandedNestedStepIds: state.expandedNestedStepIds.includes(stepId)
        ? state.expandedNestedStepIds.filter((id) => id !== stepId)
        : [...state.expandedNestedStepIds, stepId],
    })),
  expandHostSteps: (hostId, additive = false) =>
    set((state) => {
      if (state.expandedStepHostIds.includes(hostId)) return state;
      return {
        expandedStepHostIds: additive
          ? [...state.expandedStepHostIds, hostId]
          : [hostId],
      };
    }),
  collapseAllSteps: () =>
    set({ expandedStepHostIds: [], expandedNestedStepIds: [] }),
  clearInlineRenameRequest: () => set({ inlineRenameNodeId: null }),
  setStatusFilter: (status) => set({ statusFilter: status }),
  toggleShowFalsified: () =>
    set((state) => ({ showFalsified: !state.showFalsified })),
  openChatPanel: () => set({ chatPanelOpen: true }),
  closeChatPanel: () => set({ chatPanelOpen: false }),
  toggleChatPanel: () => set((state) => ({ chatPanelOpen: !state.chatPanelOpen })),
  setChatPanelWidth: (width) => {
    const clamped = Math.round(
      Math.min(MAX_CHAT_PANEL_WIDTH, Math.max(MIN_CHAT_PANEL_WIDTH, width))
    );
    try {
      window.localStorage.setItem(CHAT_PANEL_WIDTH_KEY, String(clamped));
    } catch {
      // 忽略受限存储
    }
    set({ chatPanelWidth: clamped });
  },

  updateNodePosition: (nodeId, position) => {
    const nextLayout = produce(get().layout, (draft) => {
      draft.nodes[nodeId] = {
        ...(draft.nodes[nodeId] ?? {}),
        position: {
          x: Math.round(position.x),
          y: Math.round(position.y),
        },
      };
    });
    set({ layout: nextLayout });
    scheduleLayoutPersist(get().workspacePath, nextLayout);
  },

  updateViewport: (viewport) => {
    const nextLayout = produce(get().layout, (draft) => {
      draft.viewport = viewport;
    });
    set({ layout: nextLayout });
    scheduleLayoutPersist(get().workspacePath, nextLayout);
  },

  resetAutoLayout: () => {
    const snap = get().snapshot;
    if (!snap) return;
    const hasPhases = (snap.config.phases?.length ?? 0) > 0;
    const activePhaseId = get().activePhaseId;
    const overviewNodeId = snap.config.overviewNodeId;
    const scopedNodes =
      hasPhases && activePhaseId
        ? snap.nodes.filter(
            (n) => n.id !== overviewNodeId && n.phaseId === activePhaseId
          )
        : snap.nodes;
    const { positions } = computeGraphLayout(scopedNodes, get().layout, true, {
      foldFromDepth: hasPhases && activePhaseId ? 1 : 2,
    });
    const nextLayout = produce(get().layout, (draft) => {
      draft.layoutDirection = "TB_TIMELINE";
      for (const [id, pos] of Object.entries(positions)) {
        draft.nodes[id] = {
          ...(draft.nodes[id] ?? {}),
          position: pos,
        };
      }
    });
    set({ layout: nextLayout });
    scheduleLayoutPersist(get().workspacePath, nextLayout);
  },

  toggleCheckbox: async (fileKind, lineIndex, checked) => {
    const rootPath = get().workspacePath;
    if (!rootPath) return;
    try {
      const updated = await toggleWorkspaceCheckbox(
        rootPath,
        fileKind,
        lineIndex,
        checked
      );
      set((state) => {
        if (!state.snapshot) return state;
        return {
          snapshot: {
            ...state.snapshot,
            roadmapMd:
              fileKind === "roadmap" ? updated : state.snapshot.roadmapMd,
            todosMd: fileKind === "todos" ? updated : state.snapshot.todosMd,
          },
        };
      });
      void get().refreshSyncStatus();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  updateWorkspaceConfig: async ({ name, goal, globalAnchor }) => {
    const rootPath = get().workspacePath;
    if (!rootPath) return false;
    try {
      const cfg = await updateWorkspaceConfigApi(rootPath, name, goal, globalAnchor);
      set((state) => {
        if (!state.snapshot) return state;
        return {
          snapshot: {
            ...state.snapshot,
            config: cfg,
          },
          error: null,
        };
      });
      void get().refreshSyncStatus();
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  upsertMarkdownItem: async (fileKind, lineIndex, checked, contentText) => {
    const rootPath = get().workspacePath;
    if (!rootPath) return false;
    try {
      const updated = await upsertMarkdownItemApi(
        rootPath,
        fileKind,
        lineIndex,
        checked,
        contentText
      );
      set((state) => {
        if (!state.snapshot) return state;
        return {
          snapshot: {
            ...state.snapshot,
            roadmapMd:
              fileKind === "roadmap" ? updated : state.snapshot.roadmapMd,
            todosMd: fileKind === "todos" ? updated : state.snapshot.todosMd,
          },
          error: null,
        };
      });
      void get().refreshSyncStatus();
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  deleteMarkdownItem: async (fileKind, lineIndex) => {
    const rootPath = get().workspacePath;
    if (!rootPath) return false;
    try {
      const updated = await deleteMarkdownItemApi(rootPath, fileKind, lineIndex);
      set((state) => {
        if (!state.snapshot) return state;
        return {
          snapshot: {
            ...state.snapshot,
            roadmapMd:
              fileKind === "roadmap" ? updated : state.snapshot.roadmapMd,
            todosMd: fileKind === "todos" ? updated : state.snapshot.todosMd,
          },
          error: null,
        };
      });
      void get().refreshSyncStatus();
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  openCreateNodeModal: (
    defaultParentId = null,
    defaultPhaseId,
    defaultUpstreamIds
  ) =>
    set((state) => ({
      nodeModal: {
        open: true,
        mode: "create",
        defaultParentId,
        defaultPhaseId:
          defaultPhaseId !== undefined ? defaultPhaseId : state.activePhaseId,
        defaultUpstreamIds,
      },
    })),

  openEditNodeModal: (nodeId) =>
    set({
      nodeModal: { open: true, mode: "edit", nodeId },
    }),

  closeNodeModal: () =>
    set((state) => ({
      nodeModal: { ...state.nodeModal, open: false },
    })),

  enterPhase: (phaseId) =>
    set((state) => ({
      activePhaseId: phaseId,
      nodeDrawerOpen: false,
      inspectorStageExpanded: false,
      selectedNodeId: null,
      selectedArtifactFile: null,
      artifactContent: null,
      artifactError: null,
      expandedStepHostIds: [],
      expandedNestedStepIds: [],
      layerTransitionKind: "in",
      layerTransitionNonce: state.layerTransitionNonce + 1,
    })),

  exitPhaseToOverview: () =>
    set((state) => ({
      activePhaseId: null,
      nodeDrawerOpen: false,
      inspectorStageExpanded: false,
      selectedNodeId: null,
      selectedArtifactFile: null,
      artifactContent: null,
      artifactError: null,
      expandedStepHostIds: [],
      expandedNestedStepIds: [],
      layerTransitionKind: "out",
      layerTransitionNonce: state.layerTransitionNonce + 1,
    })),

  openCreatePhaseModal: (defaultUpstreamPhaseIds) =>
    set({
      phaseModal: {
        open: true,
        mode: "create",
        phaseId: null,
        defaultUpstreamPhaseIds: Array.isArray(defaultUpstreamPhaseIds)
          ? defaultUpstreamPhaseIds
          : undefined,
      },
    }),

  openEditPhaseModal: (phaseId) =>
    set({ phaseModal: { open: true, mode: "edit", phaseId } }),

  closePhaseModal: () =>
    set((state) => ({ phaseModal: { ...state.phaseModal, open: false } })),

  upsertPhase: async (input) => {
    const rootPath = get().workspacePath;
    const prevSnapshot = get().snapshot;
    if (!rootPath || !prevSnapshot) return false;
    try {
      const cfg = await upsertWorkspacePhaseApi(rootPath, input);
      const isEdit = Boolean(input.id?.trim());
      set({
        snapshot: {
          ...prevSnapshot,
          config: cfg,
        },
        lastSyncToast: {
          ok: true,
          text: `${isEdit ? "已更新" : "已新建"}阶段「${input.title.trim()}」`,
        },
        error: null,
      });
      void get().refreshSyncStatus();
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  deletePhase: async (phaseId, moveNodesToPhaseId = null) => {
    const rootPath = get().workspacePath;
    const prevSnapshot = get().snapshot;
    if (!rootPath || !prevSnapshot) return false;
    try {
      const cfg = await deleteWorkspacePhaseApi(
        rootPath,
        phaseId,
        moveNodesToPhaseId
      );
      const targetPhase = moveNodesToPhaseId?.trim() || null;
      const nextNodes = prevSnapshot.nodes.map((n) =>
        n.phaseId === phaseId ? { ...n, phaseId: targetPhase } : n
      );
      const leavingActive = get().activePhaseId === phaseId;
      set((state) => ({
        snapshot: {
          ...prevSnapshot,
          config: cfg,
          nodes: nextNodes,
        },
        activePhaseId: leavingActive ? null : state.activePhaseId,
        layerTransitionKind: leavingActive ? "out" : state.layerTransitionKind,
        layerTransitionNonce: leavingActive
          ? state.layerTransitionNonce + 1
          : state.layerTransitionNonce,
        lastSyncToast: {
          ok: true,
          text: "已移除阶段大框，所有节点与产物文件已无损保留",
        },
        error: null,
      }));
      void get().refreshSyncStatus();
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  openMergeModal: (
    sourceNodeIds,
    defaultTargetId = null,
    defaultMode,
    confirmHint = null
  ) =>
    set({
      mergeModal: {
        open: true,
        sourceNodeIds: Array.from(new Set(sourceNodeIds)),
        defaultTargetId,
        defaultMode,
        confirmHint,
      },
    }),

  closeMergeModal: () =>
    set((state) => ({
      mergeModal: { ...state.mergeModal, open: false },
    })),

  createNode: async (input) => {
    const rootPath = get().workspacePath;
    const prevSnapshot = get().snapshot;
    if (!rootPath || !prevSnapshot) return null;
    try {
      const createdRaw = await createWorkflowNodeApi(rootPath, input);
      const created: WorkflowNodeMeta = {
        ...createdRaw,
        status: normalizeNodeStatus(createdRaw.status),
        upstreamIds: Array.isArray(createdRaw.upstreamIds) ? createdRaw.upstreamIds : [],
        mergedChildIds: Array.isArray(createdRaw.mergedChildIds) ? createdRaw.mergedChildIds : [],
        artifacts: Array.isArray(createdRaw.artifacts) ? createdRaw.artifacts : [],
        pinnedFacts: Array.isArray(createdRaw.pinnedFacts) ? createdRaw.pinnedFacts : [],
      };
      const nextNodes = [...prevSnapshot.nodes, created];
      const baseLayout = get().layout;
      const hasPhases = (prevSnapshot.config.phases?.length ?? 0) > 0;
      const overviewNodeId = prevSnapshot.config.overviewNodeId;
      const targetPhaseId = created.phaseId ?? null;
      const layoutScopeNodes =
        hasPhases && targetPhaseId
          ? nextNodes.filter(
              (n) => n.id !== overviewNodeId && n.phaseId === targetPhaseId
            )
          : nextNodes;
      const { positions } = computeGraphLayout(layoutScopeNodes, baseLayout, false, {
        foldFromDepth: hasPhases && targetPhaseId ? 1 : 2,
      });
      const nextLayout = produce(baseLayout, (draft) => {
        for (const [id, pos] of Object.entries(positions)) {
          draft.nodes[id] = {
            ...(draft.nodes[id] ?? {}),
            position: pos,
          };
        }
      });

      set({
        snapshot: {
          ...prevSnapshot,
          nodes: nextNodes,
        },
        layout: nextLayout,
        error: null,
      });
      scheduleLayoutPersist(rootPath, nextLayout);
      await get().selectNode(created.id, true);
      void get().refreshSyncStatus();
      return created;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  updateNode: async (input, skipHistory = false) => {
    const rootPath = get().workspacePath;
    const prevSnapshot = get().snapshot;
    if (!rootPath || !prevSnapshot) return null;
    const prevMeta = prevSnapshot.nodes.find((n) => n.id === input.id) ?? null;
    try {
      const updatedRaw = await updateWorkflowNodeApi(rootPath, input);
      const updated: WorkflowNodeMeta = {
        ...updatedRaw,
        status: normalizeNodeStatus(updatedRaw.status),
        upstreamIds: Array.isArray(updatedRaw.upstreamIds) ? updatedRaw.upstreamIds : [],
        mergedChildIds: Array.isArray(updatedRaw.mergedChildIds) ? updatedRaw.mergedChildIds : [],
        artifacts: Array.isArray(updatedRaw.artifacts) ? updatedRaw.artifacts : [],
        pinnedFacts: Array.isArray(updatedRaw.pinnedFacts) ? updatedRaw.pinnedFacts : [],
      };
      const nextNodes = prevSnapshot.nodes.map((n) =>
        n.id === updated.id ? updated : n
      );
      set((state) => ({
        snapshot: {
          ...prevSnapshot,
          nodes: nextNodes,
        },
        undoStack:
          !skipHistory && prevMeta
            ? pushUndoEntry(state.undoStack, {
                kind: "update_node",
                label:
                  prevMeta.title !== updated.title
                    ? `重命名「${prevMeta.title}」→「${updated.title}」`
                    : `编辑「${updated.title}」`,
                before: {
                  id: prevMeta.id,
                  title: prevMeta.title,
                  status: prevMeta.status,
                  parentId: prevMeta.parentId,
                  phaseId: prevMeta.phaseId ?? null,
                  upstreamIds: prevMeta.upstreamIds,
                  distilledSummary: prevMeta.distilledSummary,
                  blockerReason: prevMeta.blockerReason ?? null,
                },
                after: {
                  id: updated.id,
                  title: updated.title,
                  status: updated.status,
                  parentId: updated.parentId,
                  phaseId: updated.phaseId ?? null,
                  upstreamIds: updated.upstreamIds,
                  distilledSummary: updated.distilledSummary,
                  blockerReason: updated.blockerReason ?? null,
                },
              })
            : state.undoStack,
        redoStack: skipHistory ? state.redoStack : [],
        error: null,
      }));
      void get().refreshSyncStatus();
      return updated;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  renameNodeTitle: async (nodeId, newTitle) => {
    const trimmed = newTitle.trim();
    const target = get().snapshot?.nodes.find((n) => n.id === nodeId);
    if (!target || !trimmed || trimmed === target.title) return false;
    const updated = await get().updateNode({
      id: target.id,
      title: trimmed,
      status: target.status,
      parentId: target.parentId,
      phaseId: target.phaseId ?? null,
      upstreamIds: target.upstreamIds,
      distilledSummary: target.distilledSummary,
      blockerReason: target.blockerReason ?? null,
    });
    return Boolean(updated);
  },

  commitNodeMove: (nodeId, before, after) => {
    const dx = Math.abs(Math.round(after.x) - Math.round(before.x));
    const dy = Math.abs(Math.round(after.y) - Math.round(before.y));
    if (dx < 2 && dy < 2) return;
    const title = get().snapshot?.nodes.find((n) => n.id === nodeId)?.title ?? nodeId;
    set((state) => ({
      undoStack: pushUndoEntry(state.undoStack, {
        kind: "move_node",
        label: `移动「${title}」`,
        nodeId,
        before: { x: Math.round(before.x), y: Math.round(before.y) },
        after: { x: Math.round(after.x), y: Math.round(after.y) },
      }),
      redoStack: [],
    }));
  },

  reparentNode: async (nodeId, targetHostId) => {
    const rootPath = get().workspacePath;
    const snap = get().snapshot;
    if (!rootPath || !snap || nodeId === targetHostId) return false;
    const movingNode = snap.nodes.find((n) => n.id === nodeId);
    const targetHost = snap.nodes.find((n) => n.id === targetHostId);
    if (!movingNode || !targetHost) return false;

    const hierarchy = analyzeTreeHierarchy(snap.nodes);
    const targetDepth = hierarchy.depthMap[targetHostId] ?? 0;
    // 移入顶层根节点时作为已合并分支挂入，移入一级子节点时作为该子节点的孙子节点
    const attachAsMerged = targetDepth === 0;
    const prevParentId = movingNode.parentId;
    const prevMergedHostId = findMergedHostId(snap.nodes, nodeId);
    const beforeExpandedHosts = get().expandedStepHostIds.slice();

    try {
      await reparentWorkflowNodeApi(rootPath, {
        nodeId,
        newParentId: targetHostId,
        attachAsMerged,
      });
      await get().reloadWorkspace();
      set((state) => ({
        expandedStepHostIds: [targetHostId],
        undoStack: pushUndoEntry(state.undoStack, {
          kind: "reparent",
          label: `移入「${movingNode.title}」→「${targetHost.title}」`,
          nodeId,
          beforeParentId: prevParentId,
          beforeAttachMerged: Boolean(prevMergedHostId),
          afterParentId: targetHostId,
          afterAttachMerged: attachAsMerged,
          beforeExpandedHosts,
          afterExpandedHosts: [targetHostId],
        }),
        redoStack: [],
        lastSyncToast: {
          ok: true,
          text: `已将「${movingNode.title}」移至「${targetHost.title}」下（Ctrl+Z 可撤销）`,
        },
        error: null,
      }));
      void get().refreshSyncStatus();
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  inlineMergeSiblingSteps: async (sourceStepId, targetStepId) => {
    const rootPath = get().workspacePath;
    const snap = get().snapshot;
    if (!rootPath || !snap || sourceStepId === targetStepId) return false;
    const sourceNode = snap.nodes.find((n) => n.id === sourceStepId);
    const targetNode = snap.nodes.find((n) => n.id === targetStepId);
    if (!sourceNode || !targetNode) return false;

    const expandedHostsBefore = get().expandedStepHostIds.slice();
    const prevParentId = sourceNode.parentId;
    const prevMergedHostId = findMergedHostId(snap.nodes, sourceStepId);

    try {
      await mergeWorkflowNodesApi(rootPath, {
        mode: "into_existing",
        sourceNodeIds: [sourceStepId],
        targetNodeId: targetStepId,
        distilledSummary: null,
      });
      await get().reloadWorkspace();
      const updatedSnap = get().snapshot;
      const nextHosts = updatedSnap
        ? (() => {
            const h = analyzeTreeHierarchy(updatedSnap.nodes);
            const hostId = h.foldedHostOf[targetStepId];
            return hostId
              ? Array.from(new Set([...expandedHostsBefore, hostId]))
              : expandedHostsBefore;
          })()
        : expandedHostsBefore;

      set((state) => ({
        expandedStepHostIds: nextHosts,
        inlineRenameNodeId: targetStepId,
        undoStack: pushUndoEntry(state.undoStack, {
          kind: "merge_into_existing",
          label: `原地合并「${sourceNode.title}」→「${targetNode.title}」`,
          hostNodeId: targetStepId,
          sourceStates: [
            {
              nodeId: sourceStepId,
              prevParentId,
              prevMergedHostId,
            },
          ],
          hostBefore: {
            title: targetNode.title,
            status: targetNode.status,
            distilledSummary: targetNode.distilledSummary,
          },
          hostAfterSummary: null,
          expandedHostsBefore,
        }),
        redoStack: [],
        lastSyncToast: {
          ok: true,
          text: "已原地合并，可直接输入新标题（Ctrl+Z 可撤销）",
        },
        error: null,
      }));
      void get().refreshSyncStatus();
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  deleteNode: async (nodeId) => {
    const rootPath = get().workspacePath;
    const prevSnapshot = get().snapshot;
    if (!rootPath || !prevSnapshot) return false;
    try {
      await deleteWorkflowNodeApi(rootPath, nodeId);
      const nextNodes = prevSnapshot.nodes
        .filter((n) => n.id !== nodeId)
        .map((n) => ({
          ...n,
          parentId: n.parentId === nodeId ? null : n.parentId,
          upstreamIds: n.upstreamIds.filter((u) => u !== nodeId),
          mergedChildIds: n.mergedChildIds.filter((c) => c !== nodeId),
        }));
      const nextLayout = produce(get().layout, (draft) => {
        delete draft.nodes[nodeId];
      });
      const wasSelected = get().selectedNodeId === nodeId;
      const nextSelected = wasSelected ? null : get().selectedNodeId;

      set({
        snapshot: {
          ...prevSnapshot,
          nodes: nextNodes,
        },
        layout: nextLayout,
        selectedNodeId: nextSelected,
        nodeDrawerOpen: wasSelected ? false : get().nodeDrawerOpen,
        selectedArtifactFile: wasSelected ? null : get().selectedArtifactFile,
        artifactContent: wasSelected ? null : get().artifactContent,
        inspectorStageExpanded: wasSelected ? false : get().inspectorStageExpanded,
        error: null,
      });
      void get().refreshSyncStatus();
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  mergeNodes: async (input) => {
    const rootPath = get().workspacePath;
    const prevSnap = get().snapshot;
    if (!rootPath || !prevSnap) return false;
    const expandedHostsBefore = get().expandedStepHostIds.slice();
    const hostBeforeMeta =
      input.mode === "into_existing" && input.targetNodeId
        ? prevSnap.nodes.find((n) => n.id === input.targetNodeId) ?? null
        : null;
    const sourceStates = input.sourceNodeIds
      .filter((id) => id !== input.targetNodeId)
      .map((id) => ({
        nodeId: id,
        prevParentId: prevSnap.nodes.find((n) => n.id === id)?.parentId ?? null,
        prevMergedHostId: findMergedHostId(prevSnap.nodes, id),
      }));

    try {
      const res = await mergeWorkflowNodesApi(rootPath, input);
      await get().reloadWorkspace();
      const updatedSnap = get().snapshot;
      if (updatedSnap) {
        const hierarchy = analyzeTreeHierarchy(updatedSnap.nodes);
        const hostId = hierarchy.foldedHostOf[res.hostNode.id] ?? res.hostNode.id;
        set((state) => ({
          selectedNodeId: hostId,
          expandedStepHostIds: [hostId],
          undoStack:
            input.mode === "into_existing" && hostBeforeMeta
              ? pushUndoEntry(state.undoStack, {
                  kind: "merge_into_existing",
                  label: `合并 ${res.updatedChildIds.length} 项 →「${res.hostNode.title}」`,
                  hostNodeId: hostBeforeMeta.id,
                  sourceStates,
                  hostBefore: {
                    title: hostBeforeMeta.title,
                    status: hostBeforeMeta.status,
                    distilledSummary: hostBeforeMeta.distilledSummary,
                  },
                  hostAfterSummary: input.distilledSummary?.trim() || null,
                  expandedHostsBefore,
                })
              : state.undoStack,
          redoStack: [],
          lastSyncToast: {
            ok: true,
            text: `已无损合并 ${res.updatedChildIds.length} 个节点至「${res.hostNode.title}」`,
          },
          error: null,
        }));
      }
      void get().refreshSyncStatus();
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  unmergeNodes: async (hostNodeId, childNodeIds = []) => {
    const rootPath = get().workspacePath;
    const prevSnap = get().snapshot;
    if (!rootPath || !prevSnap) return false;
    const hostPrev = prevSnap.nodes.find((n) => n.id === hostNodeId);
    const actualChildren =
      childNodeIds.length > 0 ? childNodeIds : hostPrev?.mergedChildIds ?? [];
    try {
      const res = await unmergeWorkflowNodeApi(rootPath, {
        hostNodeId,
        childNodeIds,
      });
      await get().reloadWorkspace();
      get().resetAutoLayout();
      set((state) => ({
        undoStack:
          actualChildren.length > 0
            ? pushUndoEntry(state.undoStack, {
                kind: "unmerge",
                label: `从「${res.hostNode.title}」拆出 ${res.updatedChildIds.length} 项`,
                hostNodeId,
                childIds: res.updatedChildIds,
              })
            : state.undoStack,
        redoStack: [],
        lastSyncToast: {
          ok: true,
          text: `已从「${res.hostNode.title}」拆出 ${res.updatedChildIds.length} 个节点恢复独立层级`,
        },
        error: null,
      }));
      void get().refreshSyncStatus();
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  undo: async () => {
    const rootPath = get().workspacePath;
    const stack = get().undoStack;
    if (!rootPath || stack.length === 0) return null;
    const action = stack[stack.length - 1];
    const remainingUndo = stack.slice(0, -1);

    try {
      if (action.kind === "update_node") {
        await get().updateNode(action.before, true);
      } else if (action.kind === "move_node") {
        get().updateNodePosition(action.nodeId, action.before);
      } else if (action.kind === "reparent") {
        await reparentWorkflowNodeApi(rootPath, {
          nodeId: action.nodeId,
          newParentId: action.beforeParentId,
          attachAsMerged: action.beforeAttachMerged,
        });
        await get().reloadWorkspace();
        set({ expandedStepHostIds: action.beforeExpandedHosts });
        void get().refreshSyncStatus();
      } else if (action.kind === "merge_into_existing") {
        await unmergeWorkflowNodeApi(rootPath, {
          hostNodeId: action.hostNodeId,
          childNodeIds: action.sourceStates.map((s) => s.nodeId),
        });
        for (const src of action.sourceStates) {
          await reparentWorkflowNodeApi(rootPath, {
            nodeId: src.nodeId,
            newParentId: src.prevMergedHostId ?? src.prevParentId,
            attachAsMerged: Boolean(src.prevMergedHostId),
          });
        }
        const snapNow = get().snapshot;
        const hostNow = snapNow?.nodes.find((n) => n.id === action.hostNodeId);
        if (
          hostNow &&
          (hostNow.title !== action.hostBefore.title ||
            hostNow.distilledSummary !== action.hostBefore.distilledSummary)
        ) {
          await updateWorkflowNodeApi(rootPath, {
            id: hostNow.id,
            title: action.hostBefore.title,
            status: action.hostBefore.status,
            parentId: hostNow.parentId,
            upstreamIds: hostNow.upstreamIds,
            distilledSummary: action.hostBefore.distilledSummary,
            blockerReason: hostNow.blockerReason ?? null,
          });
        }
        await get().reloadWorkspace();
        set({ expandedStepHostIds: action.expandedHostsBefore });
        void get().refreshSyncStatus();
      } else if (action.kind === "unmerge") {
        await mergeWorkflowNodesApi(rootPath, {
          mode: "into_existing",
          sourceNodeIds: action.childIds,
          targetNodeId: action.hostNodeId,
        });
        await get().reloadWorkspace();
        void get().refreshSyncStatus();
      }

      set((state) => ({
        undoStack: remainingUndo,
        redoStack: pushUndoEntry(state.redoStack, action),
        error: null,
      }));
      return `已撤销：${action.label}`;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  redo: async () => {
    const rootPath = get().workspacePath;
    const stack = get().redoStack;
    if (!rootPath || stack.length === 0) return null;
    const action = stack[stack.length - 1];
    const remainingRedo = stack.slice(0, -1);

    try {
      if (action.kind === "update_node") {
        await get().updateNode(action.after, true);
      } else if (action.kind === "move_node") {
        get().updateNodePosition(action.nodeId, action.after);
      } else if (action.kind === "reparent") {
        await reparentWorkflowNodeApi(rootPath, {
          nodeId: action.nodeId,
          newParentId: action.afterParentId,
          attachAsMerged: action.afterAttachMerged,
        });
        await get().reloadWorkspace();
        set({ expandedStepHostIds: action.afterExpandedHosts });
        void get().refreshSyncStatus();
      } else if (action.kind === "merge_into_existing") {
        await mergeWorkflowNodesApi(rootPath, {
          mode: "into_existing",
          sourceNodeIds: action.sourceStates.map((s) => s.nodeId),
          targetNodeId: action.hostNodeId,
          distilledSummary: action.hostAfterSummary,
        });
        await get().reloadWorkspace();
        void get().refreshSyncStatus();
      } else if (action.kind === "unmerge") {
        await unmergeWorkflowNodeApi(rootPath, {
          hostNodeId: action.hostNodeId,
          childNodeIds: action.childIds,
        });
        await get().reloadWorkspace();
        get().resetAutoLayout();
        void get().refreshSyncStatus();
      }

      set((state) => ({
        redoStack: remainingRedo,
        undoStack: pushUndoEntry(state.undoStack, action),
        error: null,
      }));
      return `已重做：${action.label}`;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  refreshSyncStatus: async () => {
    const rootPath = get().workspacePath;
    if (!rootPath || !isTauriRuntime()) return;
    try {
      const status = await getWorkspaceSyncStatusApi(rootPath);
      set({ syncStatus: status });
    } catch {
      // 忽略静默查询异常
    }
  },

  pushSyncToBot: async () => {
    const rootPath = get().workspacePath;
    if (!rootPath || get().syncingToBot) return false;
    const {
      targetBot,
      syncMode,
      orcaCliPath,
      sessionStrategy,
      projectDirOverride,
    } = useSettingsStore.getState().sync;
    if (syncMode === "brief_only") {
      await get().refreshSyncStatus();
      set({
        lastSyncToast: {
          ok: true,
          text: "当前为「仅本地摘要」模式，.loomtree/agent_brief.md 已更新",
        },
      });
      return true;
    }

    if (sessionStrategy !== "project_dedicated" && !targetBot.trim()) {
      set({
        lastSyncToast: {
          ok: false,
          text: "请先在「设置 → Orca 同步」中填入你自己的 Orca Bot 名称",
        },
      });
      useSettingsStore.getState().openSettings("sync");
      return false;
    }

    set({ syncingToBot: true, error: null });
    try {
      const res = await pushSyncToOrcaBotApi(
        rootPath,
        targetBot,
        orcaCliPath,
        sessionStrategy,
        projectDirOverride
      );
      const actionHint =
        res.sessionStrategy === "bot_home"
          ? `已同步至主会话「${res.sessionTitle}」`
          : res.reusedSession
            ? `已复用专属会话「${res.sessionTitle}」`
            : `已新建并绑定专属会话「${res.sessionTitle}」`;
      set({
        syncingToBot: false,
        syncStatus: res.status,
        lastSyncToast: {
          ok: true,
          text:
            res.sentCount > 0
              ? `${actionHint}（${res.sentCount} 条增量变更）`
              : `${actionHint}（最新快照）`,
        },
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({
        syncingToBot: false,
        lastSyncToast: { ok: false, text: `同步失败：${msg}` },
        error: msg,
      });
      return false;
    }
  },

  resetSyncSessionBinding: async (scope) => {
    const rootPath = get().workspacePath;
    if (!rootPath || !isTauriRuntime()) return;
    try {
      const status = await resetSyncSessionBindingApi(rootPath, scope);
      set({
        syncStatus: status,
        lastSyncToast: {
          ok: true,
          text: "已解绑专属会话，下次同步将重新匹配或新建",
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ error: msg });
    }
  },

  dismissSyncToast: () => set({ lastSyncToast: null }),
  dismissError: () => set({ error: null }),
}));
