import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useViewport,
  type Edge,
  type NodeMouseHandler,
  type OnNodeDrag,
  type OnSelectionChangeParams,
  type Viewport,
} from "@xyflow/react";
import {
  BoxSelect,
  ChevronRight,
  Edit3,
  Eye,
  FolderGit2,
  Hand,
  Layers,
  LayoutGrid,
  Maximize2,
  Mouse,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Unlink2,
  X,
} from "lucide-react";
import {
  ALL_NODE_STATUSES,
  NODE_STATUS_META,
  type NodeStatus,
  type WorkflowNodeMeta,
} from "@/types/schema";
import {
  useWorkspaceStore,
  type CanvasMode,
} from "@/store/useWorkspaceStore";
import { useThemeStore } from "@/store/useThemeStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useInboxStore } from "@/store/useInboxStore";
import {
  animateLayerDrillIn,
  animateLayerDrillOut,
  glideIndicator,
} from "@/utils/springMotion";
import {
  extractPrimaryEdgeTitle,
  formatEdgeAriaLabel,
} from "@/utils/edgeLabel";
import {
  CustomNode,
  type WorkflowFlowNode,
  type WorkflowNodeData,
} from "@/components/canvas/CustomNode";
import {
  ProjectHeroNode,
  type ProjectHeroFlowNode,
} from "@/components/canvas/ProjectHeroNode";
import {
  PhaseContainerNode,
  type PhaseContainerFlowNode,
  type PhasePreviewItem,
} from "@/components/canvas/PhaseContainerNode";
import {
  AddPhaseGhostNode,
  type AddPhaseGhostFlowNode,
} from "@/components/canvas/AddPhaseGhostNode";
import { PhaseBreadcrumbBar } from "@/components/canvas/PhaseBreadcrumbBar";
import {
  NODE_CARD_HEIGHT,
  NODE_CARD_WIDTH,
  STEP_CARD_HEIGHT,
  STEP_CARD_WIDTH,
  analyzeTreeHierarchy,
  computeExpandedStepOverlay,
  computeGraphLayout,
  computeOverviewLayout,
  getFrameworkFlowPredecessors,
  type StepOverlayLayout,
  type TreeHierarchyInfo,
} from "@/utils/dagreLayout";
import {
  useCanvasGestures,
  type CanvasInputMode,
} from "@/hooks/useCanvasGestures";

type AnyFlowNode =
  | WorkflowFlowNode
  | ProjectHeroFlowNode
  | PhaseContainerFlowNode
  | AddPhaseGhostFlowNode;

const nodeTypes = {
  workflowNode: CustomNode,
  projectHero: ProjectHeroNode,
  phaseContainer: PhaseContainerNode,
  addPhaseGhost: AddPhaseGhostNode,
};

interface ContextMenuState {
  kind: "pane" | "node";
  x: number;
  y: number;
  nodeId?: string;
}

function nodeHasDisplayableInfo(meta: WorkflowNodeMeta): boolean {
  return (
    meta.artifacts.length > 0 ||
    meta.distilledSummary.trim().length > 0 ||
    meta.pinnedFacts.length > 0 ||
    Boolean(meta.blockerReason?.trim())
  );
}

interface EdgeHoverMeta {
  statusLabel: string;
  statusHex: string;
  sourceLabel: string;
  targetLabel: string;
  edgeKind: "flow" | "step" | "phase" | "overview";
}

function buildCombinedEdges(
  frameworkNodes: WorkflowNodeMeta[],
  hierarchy: TreeHierarchyInfo,
  stepLayouts: Record<string, StepOverlayLayout>,
  exitingHostSet: Set<string>,
  nodeById: Map<string, WorkflowNodeMeta>
): Edge[] {
  const fwIds = hierarchy.frameworkNodeIds;
  const edges: Edge[] = [];
  const dedupe = new Set<string>();

  // 1. 大框架纵向时间主线边（bottom -> top，按前置依赖流向串联，不跨层重复拉 parentId 长线）
  for (const node of frameworkNodes) {
    const statusMeta = NODE_STATUS_META[node.status];
    const statusHex = statusMeta?.hex ?? "#7a8396";
    const statusLabel = statusMeta?.label ?? "未开始";
    const isActive = node.status === "IN_PROGRESS";
    const preds = getFrameworkFlowPredecessors(node, fwIds);

    for (const predId of preds) {
      const key = `${predId}->${node.id}`;
      if (dedupe.has(key)) continue;
      dedupe.add(key);
      const sourceLabel = extractPrimaryEdgeTitle(
        nodeById.get(predId)?.title ?? "",
        predId
      );
      const targetLabel = extractPrimaryEdgeTitle(node.title, node.id);
      const hoverMeta: EdgeHoverMeta = {
        statusLabel,
        statusHex,
        sourceLabel,
        targetLabel,
        edgeKind: "flow",
      };
      edges.push({
        id: `flow:${key}`,
        source: predId,
        target: node.id,
        sourceHandle: "bottom",
        targetHandle: "top",
        type: "smoothstep",
        animated: isActive,
        interactionWidth: 22,
        ariaLabel: formatEdgeAriaLabel(statusLabel, sourceLabel, targetLabel),
        data: { hoverMeta },
        style: {
          stroke: statusHex,
          strokeWidth: isActive ? 2.2 : 1.85,
          opacity: node.status === "FALSIFIED" ? 0.45 : 0.88,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: statusHex,
          width: 15,
          height: 15,
        },
      });
    }
  }

  // 2. 右侧弹出步骤横向连线（right -> left，带逐笔描边绘制动效）
  for (const [stepId, layout] of Object.entries(stepLayouts)) {
    const stepMeta = nodeById.get(stepId);
    if (!stepMeta) continue;
    const statusMeta = NODE_STATUS_META[stepMeta.status];
    const statusHex = statusMeta?.hex ?? "#7a8396";
    const statusLabel = statusMeta?.label ?? "未开始";
    const isExiting = exitingHostSet.has(layout.hostId);
    const sourceLabel = extractPrimaryEdgeTitle(
      nodeById.get(layout.immediateParentId)?.title ?? "",
      layout.immediateParentId
    );
    const targetLabel = extractPrimaryEdgeTitle(stepMeta.title, stepMeta.id);
    const hoverMeta: EdgeHoverMeta = {
      statusLabel,
      statusHex,
      sourceLabel,
      targetLabel,
      edgeKind: "step",
    };
    edges.push({
      id: `step:${layout.immediateParentId}->${stepId}`,
      source: layout.immediateParentId,
      target: stepId,
      sourceHandle: "right",
      targetHandle: "left",
      type: "default",
      interactionWidth: 20,
      ariaLabel: formatEdgeAriaLabel(statusLabel, sourceLabel, targetLabel),
      data: { hoverMeta },
      className: isExiting
        ? "loom-step-edge loom-step-edge-exiting"
        : "loom-step-edge",
      style: {
        stroke: statusHex,
        strokeWidth: stepMeta.status === "IN_PROGRESS" ? 2.1 : 1.75,
        strokeDasharray: stepMeta.status === "FALSIFIED" ? "5 4" : undefined,
        opacity: stepMeta.status === "FALSIFIED" ? 0.52 : 0.9,
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: statusHex,
        width: 13,
        height: 13,
      },
    });
  }

  return edges;
}

const INPUT_MODES: Array<{
  id: CanvasInputMode;
  label: string;
  title: string;
}> = [
  { id: "auto", label: "自动", title: "自动识别触摸板双指滑动/捏合与鼠标滚轮" },
  {
    id: "trackpad",
    label: "触摸板",
    title: "双指滑动或按住左键平移；双击画布左半区放大、右半区缩小；双指轻拍缩回全图",
  },
  { id: "mouse", label: "鼠标", title: "滚轮直接缩放，左键拖拽平移" },
];

function WorkflowCanvasInner() {
  const snapshot = useWorkspaceStore((s) => s.snapshot);
  const workspacePath = useWorkspaceStore((s) => s.workspacePath);
  const layout = useWorkspaceStore((s) => s.layout);
  const inboxDrafts = useInboxStore((s) => s.drafts);
  const recentlyAdoptedNodeIds = useInboxStore((s) => s.recentlyAdoptedNodeIds);

  const pendingDraftCountByNode = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const d of inboxDrafts) {
      if (d.status !== "pending" || !d.targetNodeId) continue;
      if (
        workspacePath &&
        d.targetWorkspacePath &&
        d.targetWorkspacePath.toLowerCase() !== workspacePath.toLowerCase()
      ) {
        continue;
      }
      counts[d.targetNodeId] = (counts[d.targetNodeId] ?? 0) + 1;
    }
    return counts;
  }, [inboxDrafts, workspacePath]);
  const selectedNodeId = useWorkspaceStore((s) => s.selectedNodeId);
  const nodeDrawerOpen = useWorkspaceStore((s) => s.nodeDrawerOpen);
  const nodeDrawerWidth = useWorkspaceStore((s) => s.nodeDrawerWidth);
  const stageExpanded = useWorkspaceStore((s) => s.inspectorStageExpanded);
  const expandedStepHostIds = useWorkspaceStore((s) => s.expandedStepHostIds);
  const expandedNestedStepIds = useWorkspaceStore((s) => s.expandedNestedStepIds);
  const inlineRenameNodeId = useWorkspaceStore((s) => s.inlineRenameNodeId);
  const canvasMode = useWorkspaceStore((s) => s.canvasMode);
  const isEditMode = canvasMode === "edit";
  const statusFilter = useWorkspaceStore((s) => s.statusFilter);
  const showFalsified = useWorkspaceStore((s) => s.showFalsified);
  const focusRequest = useWorkspaceStore((s) => s.focusRequest);
  const activePhaseId = useWorkspaceStore((s) => s.activePhaseId);
  const layerTransitionKind = useWorkspaceStore((s) => s.layerTransitionKind);
  const layerTransitionNonce = useWorkspaceStore((s) => s.layerTransitionNonce);

  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const closeNodeDrawer = useWorkspaceStore((s) => s.closeNodeDrawer);
  const enterPhase = useWorkspaceStore((s) => s.enterPhase);
  const exitPhaseToOverview = useWorkspaceStore((s) => s.exitPhaseToOverview);
  const openCreatePhaseModal = useWorkspaceStore((s) => s.openCreatePhaseModal);
  const openEditPhaseModal = useWorkspaceStore((s) => s.openEditPhaseModal);
  const deletePhase = useWorkspaceStore((s) => s.deletePhase);
  const setCanvasMode = useWorkspaceStore((s) => s.setCanvasMode);
  const toggleCanvasMode = useWorkspaceStore((s) => s.toggleCanvasMode);
  const toggleHostSteps = useWorkspaceStore((s) => s.toggleHostSteps);
  const toggleNestedSteps = useWorkspaceStore((s) => s.toggleNestedSteps);
  const expandHostSteps = useWorkspaceStore((s) => s.expandHostSteps);
  const clearInlineRenameRequest = useWorkspaceStore(
    (s) => s.clearInlineRenameRequest
  );
  const collapseAllSteps = useWorkspaceStore((s) => s.collapseAllSteps);
  const updateNodePosition = useWorkspaceStore((s) => s.updateNodePosition);
  const commitNodeMove = useWorkspaceStore((s) => s.commitNodeMove);
  const renameNodeTitle = useWorkspaceStore((s) => s.renameNodeTitle);
  const reparentNode = useWorkspaceStore((s) => s.reparentNode);
  const inlineMergeSiblingSteps = useWorkspaceStore(
    (s) => s.inlineMergeSiblingSteps
  );
  const updateViewport = useWorkspaceStore((s) => s.updateViewport);
  const resetAutoLayout = useWorkspaceStore((s) => s.resetAutoLayout);
  const openCreateNodeModal = useWorkspaceStore((s) => s.openCreateNodeModal);
  const openEditNodeModal = useWorkspaceStore((s) => s.openEditNodeModal);
  const openMergeModal = useWorkspaceStore((s) => s.openMergeModal);
  const updateNode = useWorkspaceStore((s) => s.updateNode);
  const deleteNode = useWorkspaceStore((s) => s.deleteNode);
  const unmergeNodes = useWorkspaceStore((s) => s.unmergeNodes);
  const undo = useWorkspaceStore((s) => s.undo);
  const redo = useWorkspaceStore((s) => s.redo);

  const theme = useThemeStore((s) => s.theme);
  const isDark = useThemeStore((s) => s.isDark);
  const touchpadDoubleClickZoom = useSettingsStore(
    (s) => s.canvas.touchpadDoubleClickZoom
  );
  const touchpadTwoFingerTapFitView = useSettingsStore(
    (s) => s.canvas.touchpadTwoFingerTapFitView
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasStageRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const prevExpandedRef = useRef<string[]>([]);
  const modeGroupRef = useRef<HTMLDivElement | null>(null);
  const modeBtnRefs = useRef<Record<CanvasMode, HTMLButtonElement | null>>({
    view: null,
    edit: null,
  });
  const modeIndicatorRef = useRef<HTMLSpanElement | null>(null);
  const prevModeRectRef = useRef<DOMRect | null>(null);

  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [gestureToast, setGestureToast] = useState<string | null>(null);
  const [exitingHosts, setExitingHosts] = useState<string[]>([]);
  const [selectBoxMode, setSelectBoxMode] = useState(false);
  const [multiSelectedIds, setMultiSelectedIds] = useState<string[]>([]);
  const [hoveredEdge, setHoveredEdge] = useState<{
    id: string;
    meta: EdgeHoverMeta;
  } | null>(null);
  const edgeTooltipRef = useRef<HTMLDivElement | null>(null);
  const hoverEdgePosRef = useRef<{ x: number; y: number } | null>(null);

  const positionEdgeTooltip = useCallback((clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const rawX = clientX - rect.left;
    const rawY = clientY - rect.top;
    const clampedX = Math.min(Math.max(rawX, 140), Math.max(140, rect.width - 140));
    const clampedY = Math.min(Math.max(rawY, 56), Math.max(56, rect.height - 16));
    hoverEdgePosRef.current = { x: clampedX, y: clampedY };
    if (edgeTooltipRef.current) {
      edgeTooltipRef.current.style.transform = `translate3d(${clampedX}px, ${clampedY - 14}px, 0) translate(-50%, -100%)`;
    }
  }, []);

  useLayoutEffect(() => {
    if (!hoveredEdge || !edgeTooltipRef.current || !hoverEdgePosRef.current) {
      return;
    }
    const { x, y } = hoverEdgePosRef.current;
    edgeTooltipRef.current.style.transform = `translate3d(${x}px, ${y - 14}px, 0) translate(-50%, -100%)`;
  }, [hoveredEdge]);
  const [dropHint, setDropHint] = useState<{
    id: string;
    kind: "move" | "merge" | "merge_cross";
  } | null>(null);
  const dragStartBasePosRef = useRef<Record<string, { x: number; y: number }>>({});

  const { setCenter, fitView, getViewport, setViewport } = useReactFlow();
  const { zoom } = useViewport();
  const drawerOffset = nodeDrawerOpen && !stageExpanded ? nodeDrawerWidth : 0;

  const flashGestureToast = useCallback((text: string) => {
    setGestureToast(text);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setGestureToast(null);
    }, 1150);
  }, []);

  useEffect(() => {
    const timers = exitTimersRef.current;
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);

  // 维护步骤收起加速退场队列（约 185ms），途中重开立即取消定时无缝衔接
  useEffect(() => {
    const prev = prevExpandedRef.current;
    const currSet = new Set(expandedStepHostIds);
    const removed = prev.filter((id) => !currSet.has(id));

    for (const reopenedId of expandedStepHostIds) {
      const pending = exitTimersRef.current.get(reopenedId);
      if (pending) {
        clearTimeout(pending);
        exitTimersRef.current.delete(reopenedId);
        setExitingHosts((old) => old.filter((id) => id !== reopenedId));
      }
    }

    if (removed.length > 0) {
      setExitingHosts((old) => Array.from(new Set([...old, ...removed])));
      for (const hostId of removed) {
        const oldTimer = exitTimersRef.current.get(hostId);
        if (oldTimer) clearTimeout(oldTimer);
        const timer = setTimeout(() => {
          exitTimersRef.current.delete(hostId);
          setExitingHosts((old) => old.filter((id) => id !== hostId));
        }, 190);
        exitTimersRef.current.set(hostId, timer);
      }
    }

    prevExpandedRef.current = expandedStepHostIds;
  }, [expandedStepHostIds]);

  // 切回浏览模式时自动退出框选、清空多选并收起吸附提示与菜单
  useEffect(() => {
    if (!isEditMode) {
      setSelectBoxMode(false);
      setMultiSelectedIds([]);
      setDropHint(null);
      setCtxMenu(null);
    }
  }, [isEditMode]);

  // 全局 Ctrl+Z 撤销 / Ctrl+Shift+Z & Ctrl+Y 重做（不拦截输入框原生撤销）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          target.closest("[contenteditable='true']"))
      ) {
        return;
      }
      if (useSettingsStore.getState().settingsModalOpen) return;
      const ws = useWorkspaceStore.getState();
      if (ws.nodeModal.open || ws.mergeModal.open) return;

      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        void undo().then((msg) => {
          flashGestureToast(msg ?? "暂无可撤销操作");
        });
      } else if ((key === "z" && e.shiftKey) || key === "y") {
        e.preventDefault();
        void redo().then((msg) => {
          flashGestureToast(msg ?? "暂无可重做操作");
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flashGestureToast, redo, undo]);

  // 非输入态按 E 快速切换画布「浏览 / 编辑」模式
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() !== "e") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          target.closest("[contenteditable='true']"))
      ) {
        return;
      }
      if (useSettingsStore.getState().settingsModalOpen) return;
      const ws = useWorkspaceStore.getState();
      if (ws.nodeModal.open || ws.mergeModal.open) return;

      e.preventDefault();
      const next: CanvasMode = ws.canvasMode === "edit" ? "view" : "edit";
      toggleCanvasMode();
      flashGestureToast(
        next === "edit"
          ? "编辑模式 · 可拖动节点、新增与合并"
          : "浏览模式 · 已锁定节点不可拖动"
      );
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flashGestureToast, toggleCanvasMode]);

  // 画布模式分段胶囊 FLIP 240Hz 弹簧滑块
  useLayoutEffect(() => {
    const group = modeGroupRef.current;
    const btn = modeBtnRefs.current[canvasMode];
    const indicator = modeIndicatorRef.current;
    if (!group || !btn || !indicator) return;

    const groupRect = group.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const prevRect = prevModeRectRef.current;

    indicator.style.left = `${btnRect.left - groupRect.left}px`;
    indicator.style.top = `${btnRect.top - groupRect.top}px`;
    indicator.style.width = `${btnRect.width}px`;
    indicator.style.height = `${btnRect.height}px`;

    const nextRect = indicator.getBoundingClientRect();
    if (prevRect) {
      glideIndicator(indicator, prevRect, nextRect);
    }
    prevModeRectRef.current = nextRect;
  }, [canvasMode]);

  const handleViewportCommit = useCallback(
    (vp: Viewport) => {
      updateViewport(vp);
    },
    [updateViewport]
  );

  const {
    inputMode,
    setInputMode,
    detectedHint,
    spacePressed,
    zoomInAtClientPoint,
    zoomOutAtClientPoint,
  } = useCanvasGestures({
    containerRef,
    onViewportCommit: handleViewportCommit,
  });

  // 关闭右键菜单
  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => {
      setCtxMenu(null);
      setConfirmDeleteId(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [ctxMenu]);

  const phases = useMemo(
    () => snapshot?.config.phases ?? [],
    [snapshot?.config.phases]
  );
  const hasPhases = phases.length > 0;
  const overviewNodeId = snapshot?.config.overviewNodeId ?? null;
  const activePhase = useMemo(
    () =>
      hasPhases && activePhaseId
        ? phases.find((p) => p.id === activePhaseId) ?? null
        : null,
    [activePhaseId, hasPhases, phases]
  );
  const isOverviewLayer = hasPhases && !activePhase;
  const isPhaseLayer = hasPhases && Boolean(activePhase);
  const overviewMeta = useMemo(
    () =>
      overviewNodeId && snapshot
        ? snapshot.nodes.find((n) => n.id === overviewNodeId) ?? null
        : null,
    [overviewNodeId, snapshot]
  );
  const hasOverviewDoc = Boolean(overviewMeta && nodeHasDisplayableInfo(overviewMeta));

  const handleOpenOverviewDoc = useCallback(() => {
    if (!overviewNodeId) return;
    void selectNode(overviewNodeId, false, true);
  }, [overviewNodeId, selectNode]);

  // L1 分期层按 Esc 返回 L0 项目总览（无弹窗/抽屉/编辑输入焦点时触发）
  useEffect(() => {
    if (!isPhaseLayer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (ctxMenu || nodeDrawerOpen || stageExpanded) return;
      if (useSettingsStore.getState().settingsModalOpen) return;
      const ws = useWorkspaceStore.getState();
      if (ws.nodeModal.open || ws.mergeModal.open || ws.phaseModal.open) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      exitPhaseToOverview();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [ctxMenu, exitPhaseToOverview, isPhaseLayer, nodeDrawerOpen, stageExpanded]);

  const visibleMetaNodes = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.nodes.filter((n) => {
      if (!showFalsified && n.status === "FALSIFIED") return false;
      if (isPhaseLayer && activePhase) {
        if (overviewNodeId && n.id === overviewNodeId) return false;
        return n.phaseId === activePhase.id;
      }
      if (hasPhases && overviewNodeId && n.id === overviewNodeId) {
        return false;
      }
      return true;
    });
  }, [activePhase, hasPhases, isPhaseLayer, overviewNodeId, showFalsified, snapshot]);

  const nodeById = useMemo(() => {
    const map = new Map<string, WorkflowNodeMeta>();
    for (const n of visibleMetaNodes) map.set(n.id, n);
    return map;
  }, [visibleMetaNodes]);

  const hierarchy = useMemo(
    () =>
      analyzeTreeHierarchy(visibleMetaNodes, {
        foldFromDepth: isPhaseLayer ? 1 : 2,
      }),
    [isPhaseLayer, visibleMetaNodes]
  );

  const frameworkMetaNodes = useMemo(
    () => visibleMetaNodes.filter((n) => hierarchy.frameworkNodeIds.has(n.id)),
    [visibleMetaNodes, hierarchy.frameworkNodeIds]
  );

  const foldedStepTotal = Math.max(
    0,
    visibleMetaNodes.length - frameworkMetaNodes.length
  );

  const frameworkBasePositions = useMemo(() => {
    const map: Record<string, { x: number; y: number }> = {};
    if (isPhaseLayer) {
      // L1 分期视图按分期内最长路径重新计算基准坐标，保证首个节点精准居中在顶起点
      const phaseComputed = computeGraphLayout(
        visibleMetaNodes,
        layout,
        true,
        { foldFromDepth: 1 }
      );
      for (const meta of frameworkMetaNodes) {
        map[meta.id] = phaseComputed.positions[meta.id] ?? { x: 0, y: 0 };
      }
      return map;
    }
    for (const meta of frameworkMetaNodes) {
      map[meta.id] = layout.nodes[meta.id]?.position ?? { x: 0, y: 0 };
    }
    return map;
  }, [frameworkMetaNodes, isPhaseLayer, layout, visibleMetaNodes]);

  const activeHostIds = useMemo(
    () => Array.from(new Set([...expandedStepHostIds, ...exitingHosts])),
    [expandedStepHostIds, exitingHosts]
  );

  const expandedHostSet = useMemo(
    () => new Set(expandedStepHostIds),
    [expandedStepHostIds]
  );
  const exitingHostSet = useMemo(() => new Set(exitingHosts), [exitingHosts]);

  const overlay = useMemo(
    () =>
      computeExpandedStepOverlay(
        frameworkBasePositions,
        hierarchy,
        activeHostIds,
        expandedNestedStepIds
      ),
    [activeHostIds, expandedNestedStepIds, frameworkBasePositions, hierarchy]
  );

  const matchesFilter = useCallback(
    (meta: WorkflowNodeMeta): boolean =>
      statusFilter === "ALL" || meta.status === statusFilter,
    [statusFilter]
  );

  const panToShowHostPopup = useCallback(
    (hostId: string) => {
      const rect = containerRef.current?.getBoundingClientRect();
      const hostPos = frameworkBasePositions[hostId];
      const items = hierarchy.stepsByHost[hostId];
      if (!rect || !hostPos || !items || items.length === 0) return;

      const calc = computeExpandedStepOverlay(
        frameworkBasePositions,
        hierarchy,
        [hostId]
      );
      const bounds = calc.popupBoundsByHost[hostId];
      if (!bounds) return;

      // 计算包含步骤弹窗与被右移避让的右侧兄弟节点的完整右边界
      let worldRight = bounds.x + bounds.width;
      for (const [shiftedId, shiftX] of Object.entries(calc.frameworkShifts)) {
        if (shiftX <= 0) continue;
        const otherPos = frameworkBasePositions[shiftedId];
        if (!otherPos) continue;
        worldRight = Math.max(worldRight, otherPos.x + shiftX + NODE_CARD_WIDTH);
      }

      const vp = getViewport();
      const ws = useWorkspaceStore.getState();
      const currentDrawerOffset =
        ws.nodeDrawerOpen && !ws.inspectorStageExpanded
          ? ws.nodeDrawerWidth
          : 0;
      const safeLeft = currentDrawerOffset + 24;
      const safeRight = rect.width - 36;
      const safeTop = 64;
      const safeBottom = rect.height - 64;

      const hostScreenLeft = hostPos.x * vp.zoom + vp.x;
      const rightScreenEdge = worldRight * vp.zoom + vp.x;
      const topScreenEdge = bounds.y * vp.zoom + vp.y;
      const bottomScreenEdge = (bounds.y + bounds.height) * vp.zoom + vp.y;

      let nextX = vp.x;
      if (rightScreenEdge > safeRight) {
        nextX -= rightScreenEdge - safeRight;
      }
      if (hostScreenLeft + (nextX - vp.x) < safeLeft) {
        nextX += safeLeft - (hostScreenLeft + (nextX - vp.x));
      }

      let nextY = vp.y;
      if (topScreenEdge < safeTop) {
        nextY += safeTop - topScreenEdge;
      } else if (bottomScreenEdge > safeBottom) {
        nextY -= Math.min(bottomScreenEdge - safeBottom, topScreenEdge - safeTop);
      }

      if (Math.abs(nextX - vp.x) > 8 || Math.abs(nextY - vp.y) > 8) {
        void setViewport({ x: nextX, y: nextY, zoom: vp.zoom }, { duration: 300 });
      }
    },
    [frameworkBasePositions, getViewport, hierarchy, setViewport]
  );

  const handleToggleHostSteps = useCallback(
    (hostId: string, additive = false) => {
      // 点击含步骤的子节点时，立即收回并清空左侧此前展示的孙子节点信息框
      closeNodeDrawer();
      const wasOpen = expandedStepHostIds.includes(hostId);
      toggleHostSteps(hostId, additive);
      if (!wasOpen) {
        window.requestAnimationFrame(() => panToShowHostPopup(hostId));
      }
    },
    [closeNodeDrawer, expandedStepHostIds, panToShowHostPopup, toggleHostSteps]
  );

  const handleOpenNodeDetails = useCallback(
    (nodeId: string) => {
      const meta =
        nodeById.get(nodeId) ?? snapshot?.nodes.find((n) => n.id === nodeId);
      if (!meta || !nodeHasDisplayableInfo(meta)) {
        closeNodeDrawer();
        flashGestureToast("该节点暂无详情或产物文件");
        return;
      }

      void selectNode(nodeId, false, true);
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const pos =
        overlay.stepLayouts[nodeId]?.position ?? frameworkBasePositions[nodeId];
      if (!pos) return;
      const vp = getViewport();
      const drawerW = useWorkspaceStore.getState().nodeDrawerWidth;
      const safeLeft = drawerW + 28;
      const nodeScreenLeft = pos.x * vp.zoom + vp.x;
      if (nodeScreenLeft < safeLeft && rect.width > safeLeft + 140) {
        const shiftX = Math.min(safeLeft - nodeScreenLeft, rect.width * 0.65);
        void setViewport(
          { x: vp.x + shiftX, y: vp.y, zoom: vp.zoom },
          { duration: 300 }
        );
      }
    },
    [
      closeNodeDrawer,
      flashGestureToast,
      frameworkBasePositions,
      getViewport,
      nodeById,
      overlay.stepLayouts,
      selectNode,
      setViewport,
      snapshot?.nodes,
    ]
  );

  const handleUnmergeSingle = useCallback(
    (hostId: string, childId: string) => {
      void unmergeNodes(hostId, [childId]);
    },
    [unmergeNodes]
  );

  const computedFlowNodes = useMemo<AnyFlowNode[]>(() => {
    if (isOverviewLayer && snapshot) {
      const ov = computeOverviewLayout(phases);
      const nonOverviewNodes = snapshot.nodes.filter(
        (n) => !overviewNodeId || n.id !== overviewNodeId
      );
      const heroNode: ProjectHeroFlowNode = {
        id: "__hero__",
        type: "projectHero",
        position: ov.heroPosition,
        draggable: false,
        selectable: false,
        data: {
          name: snapshot.config.name,
          goal: snapshot.config.goal,
          hasOverviewDoc,
          editable: isEditMode,
          stats: {
            phaseCount: phases.length,
            nodeCount: nonOverviewNodes.length,
            doneCount: nonOverviewNodes.filter((n) => n.status === "DONE").length,
            inProgressCount: nonOverviewNodes.filter(
              (n) => n.status === "IN_PROGRESS"
            ).length,
            blockedCount: nonOverviewNodes.filter((n) => n.status === "BLOCKED")
              .length,
            planningCount: nonOverviewNodes.filter(
              (n) => n.status === "PLANNING"
            ).length,
          },
          onOpenOverview: hasOverviewDoc ? handleOpenOverviewDoc : undefined,
          onCreatePhase: () => openCreatePhaseModal(),
        },
      };

      const phaseNodes: PhaseContainerFlowNode[] = phases.map((phase) => {
        const members = nonOverviewNodes.filter((n) => n.phaseId === phase.id);
        const pHierarchy = analyzeTreeHierarchy(members, { foldFromDepth: 1 });
        const fwList = members.filter((n) =>
          pHierarchy.frameworkNodeIds.has(n.id)
        );
        const fwComputed = computeGraphLayout(
          members,
          { nodes: {} },
          true,
          { foldFromDepth: 1 }
        );
        const sortedFw = fwList.slice().sort((a, b) => {
          const ay = fwComputed.positions[a.id]?.y ?? 0;
          const by = fwComputed.positions[b.id]?.y ?? 0;
          if (ay !== by) return ay - by;
          const ax = fwComputed.positions[a.id]?.x ?? 0;
          const bx = fwComputed.positions[b.id]?.x ?? 0;
          return ax - bx;
        });

        const previewItems: PhasePreviewItem[] = sortedFw
          .slice(0, 4)
          .map((item) => ({
            id: item.id,
            title: item.title,
            status: item.status,
            stepCount: pHierarchy.stepSummaryByHost[item.id]?.total ?? 0,
          }));

        return {
          id: `phase:${phase.id}`,
          type: "phaseContainer",
          position: ov.phasePositions[phase.id] ?? { x: 0, y: 260 },
          draggable: false,
          selectable: false,
          data: {
            phase,
            totalNodes: members.length,
            doneNodes: members.filter((n) => n.status === "DONE").length,
            frameworkCount: fwList.length,
            previewItems,
            onEnterPhase: enterPhase,
            onEditPhase: openEditPhaseModal,
            onDeletePhase: (phaseId) => {
              void deletePhase(phaseId, null);
            },
            onAddNextPhase: (phaseId) => {
              openCreatePhaseModal([phaseId]);
            },
            onAddParallelPhase: (phaseId) => {
              const target = phases.find((p) => p.id === phaseId);
              openCreatePhaseModal(target?.upstreamPhaseIds ?? []);
            },
          },
        };
      });

      const nextNum =
        phases.reduce((max, p) => Math.max(max, p.order || 0), 0) + 1;
      const ghostNode: AddPhaseGhostFlowNode = {
        id: "__add_phase_ghost__",
        type: "addPhaseGhost",
        position: ov.ghostPosition,
        draggable: false,
        selectable: false,
        data: {
          nextCode: `PHASE ${String(nextNum).padStart(2, "0")}`,
          onCreatePhase: () => {
            openCreatePhaseModal(
              ov.ghostSourceIds.filter((id) => id !== "__hero__")
            );
          },
        },
      };

      return [heroNode, ...phaseNodes, ghostNode];
    }

    const fwFlowNodes: WorkflowFlowNode[] = frameworkMetaNodes.map((meta) => {
      const basePos = frameworkBasePositions[meta.id] ?? { x: 0, y: 0 };
      const shiftX = overlay.frameworkShifts[meta.id] ?? 0;
      const summary = hierarchy.stepSummaryByHost[meta.id];
      const stepCount = summary?.total ?? 0;
      return {
        id: meta.id,
        type: "workflowNode",
        position: { x: basePos.x + shiftX, y: basePos.y },
        selected:
          meta.id === selectedNodeId ||
          (isEditMode && multiSelectedIds.includes(meta.id)),
        draggable: isEditMode,
        className: "loom-framework-node-reflow",
        data: {
          meta,
          dimmed: !matchesFilter(meta),
          role: "framework",
          depth: hierarchy.depthMap[meta.id] ?? 0,
          stepCount,
          stepStatuses: summary?.statuses ?? [],
          stepsExpanded: expandedHostSet.has(meta.id),
          dropHintKind:
            isEditMode && dropHint?.id === meta.id ? dropHint.kind : null,
          pendingDraftCount: pendingDraftCountByNode[meta.id] ?? 0,
          recentlyAdopted: Boolean(recentlyAdoptedNodeIds[meta.id]),
          editable: isEditMode,
          autoFocusRename: inlineRenameNodeId === meta.id,
          onToggleSteps: stepCount > 0 ? handleToggleHostSteps : undefined,
          onOpenDetails: handleOpenNodeDetails,
          onOpenDraftReview: (nid) => void selectNode(nid, false, true),
          onRenameTitle: renameNodeTitle,
          onConsumeAutoRename: clearInlineRenameRequest,
          onQuickAddBelow: (m) => {
            openCreateNodeModal(null, isPhaseLayer ? activePhaseId : null, [m.id]);
          },
          onQuickAddRight: (m) => {
            openCreateNodeModal(m.id, isPhaseLayer ? activePhaseId : null, [m.id]);
          },
        },
      };
    });

    // 算出每个宿主弹出步骤总数以便退场倒序收回
    const hostStepTotals = new Map<string, number>();
    for (const s of Object.values(overlay.stepLayouts)) {
      hostStepTotals.set(s.hostId, (hostStepTotals.get(s.hostId) ?? 0) + 1);
    }

    const expandedNestedSet = new Set(expandedNestedStepIds);
    const stepFlowNodes: WorkflowFlowNode[] = [];
    for (const [stepId, sLayout] of Object.entries(overlay.stepLayouts)) {
      const meta = nodeById.get(stepId);
      if (!meta) continue;
      const nestedCount = hierarchy.nestedStepCountByStep[stepId] ?? 0;
      stepFlowNodes.push({
        id: stepId,
        type: "workflowNode",
        position: sLayout.position,
        selected:
          stepId === selectedNodeId ||
          (isEditMode && multiSelectedIds.includes(stepId)),
        draggable: isEditMode,
        data: {
          meta,
          dimmed: !matchesFilter(meta),
          role: "step",
          depth: hierarchy.depthMap[stepId] ?? 2,
          stepCount: 0,
          stepOrderIndex: sLayout.index + 1,
          isMergedChild: sLayout.isMergedChild,
          nestedStepCount: nestedCount,
          nestedExpanded: expandedNestedSet.has(stepId),
          dropHintKind:
            isEditMode && dropHint?.id === stepId ? dropHint.kind : null,
          pendingDraftCount: pendingDraftCountByNode[stepId] ?? 0,
          recentlyAdopted: Boolean(recentlyAdoptedNodeIds[stepId]),
          editable: isEditMode,
          autoFocusRename: inlineRenameNodeId === stepId,
          hostId: sLayout.hostId,
          exiting:
            exitingHostSet.has(sLayout.hostId) &&
            !expandedHostSet.has(sLayout.hostId),
          popOrigin: {
            dx: sLayout.originDx,
            dy: sLayout.originDy,
            index: sLayout.index,
            total: hostStepTotals.get(sLayout.hostId) ?? 1,
          },
          onUnmergeSingle: handleUnmergeSingle,
          onToggleNestedSteps: nestedCount > 0 ? toggleNestedSteps : undefined,
          onOpenDraftReview: (nid) => void selectNode(nid, false, true),
          onRenameTitle: renameNodeTitle,
          onConsumeAutoRename: clearInlineRenameRequest,
          onQuickAddBelow: (m) => {
            openCreateNodeModal(
              sLayout.hostId,
              isPhaseLayer ? activePhaseId : null,
              [m.id]
            );
          },
        },
      });
    }

    return [...fwFlowNodes, ...stepFlowNodes];
  }, [
    clearInlineRenameRequest,
    deletePhase,
    dropHint,
    enterPhase,
    exitingHostSet,
    expandedHostSet,
    expandedNestedStepIds,
    frameworkBasePositions,
    frameworkMetaNodes,
    handleOpenNodeDetails,
    handleOpenOverviewDoc,
    handleToggleHostSteps,
    handleUnmergeSingle,
    hasOverviewDoc,
    hierarchy.depthMap,
    hierarchy.nestedStepCountByStep,
    hierarchy.stepSummaryByHost,
    inlineRenameNodeId,
    isEditMode,
    isOverviewLayer,
    matchesFilter,
    multiSelectedIds,
    nodeById,
    openCreateNodeModal,
    openCreatePhaseModal,
    openEditPhaseModal,
    activePhaseId,
    isPhaseLayer,
    overlay.frameworkShifts,
    overlay.stepLayouts,
    overviewNodeId,
    pendingDraftCountByNode,
    phases,
    recentlyAdoptedNodeIds,
    renameNodeTitle,
    selectNode,
    selectedNodeId,
    snapshot,
    toggleNestedSteps,
  ]);

  const computedEdges = useMemo(() => {
    if (isOverviewLayer) {
      const ov = computeOverviewLayout(phases);
      const phaseById = new Map(phases.map((p) => [p.id, p]));
      const phaseEdges = ov.edges.map((e) => {
        const sourcePhase = e.fromHero ? null : phaseById.get(e.source);
        const targetPhase = phaseById.get(e.target);
        const statusMeta =
          NODE_STATUS_META[targetPhase?.status ?? "PLANNING"];
        const statusHex = statusMeta?.hex ?? "#6b93ff";
        const isActive = targetPhase?.status === "IN_PROGRESS";
        const statusLabel = e.fromHero
          ? "阶段入口"
          : statusMeta?.label ?? "规划中";
        const sourceLabel = e.fromHero
          ? extractPrimaryEdgeTitle(snapshot?.config.name ?? "", "项目总览")
          : extractPrimaryEdgeTitle(sourcePhase?.title ?? "", e.source);
        const targetLabel = extractPrimaryEdgeTitle(
          targetPhase?.title ?? "",
          e.target
        );
        const hoverMeta: EdgeHoverMeta = {
          statusLabel,
          statusHex: e.fromHero ? "var(--prism-accent)" : statusHex,
          sourceLabel,
          targetLabel,
          edgeKind: e.fromHero ? "overview" : "phase",
        };
        return {
          id: `ov:${e.source}->${e.target}`,
          source: e.fromHero ? "__hero__" : `phase:${e.source}`,
          target: `phase:${e.target}`,
          sourceHandle: "bottom",
          targetHandle: "top",
          type: "smoothstep",
          animated: isActive,
          interactionWidth: 22,
          ariaLabel: formatEdgeAriaLabel(statusLabel, sourceLabel, targetLabel),
          data: { hoverMeta },
          style: {
            stroke: e.fromHero ? "var(--prism-accent)" : statusHex,
            strokeWidth: e.fromHero ? 2.2 : 2,
            opacity: 0.9,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: statusHex,
            width: 15,
            height: 15,
          },
        } as Edge;
      });

      const ghostEdges: Edge[] = ov.ghostSourceIds.map((srcId) => ({
        id: `ov:ghost:${srcId}`,
        source: srcId === "__hero__" ? "__hero__" : `phase:${srcId}`,
        target: "__add_phase_ghost__",
        sourceHandle: "bottom",
        targetHandle: "top",
        type: "smoothstep",
        style: {
          stroke: "var(--prism-border-strong)",
          strokeWidth: 1.5,
          strokeDasharray: "5 5",
          opacity: 0.72,
        },
      }));

      return [...phaseEdges, ...ghostEdges];
    }
    return buildCombinedEdges(
      frameworkMetaNodes,
      hierarchy,
      overlay.stepLayouts,
      exitingHostSet,
      nodeById
    );
  }, [
    exitingHostSet,
    frameworkMetaNodes,
    hierarchy,
    isOverviewLayer,
    nodeById,
    overlay.stepLayouts,
    phases,
    snapshot?.config.name,
  ]);

  const [nodes, setNodes, onNodesChange] = useNodesState<AnyFlowNode>(
    computedFlowNodes
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState(computedEdges);

  useEffect(() => {
    setNodes(computedFlowNodes);
  }, [computedFlowNodes, setNodes]);

  useEffect(() => {
    setEdges(computedEdges);
  }, [computedEdges, setEdges]);

  const displayEdges = useMemo(() => {
    if (!hoveredEdge) return edges;
    return edges.map((edge) => {
      if (edge.id !== hoveredEdge.id) return edge;
      const baseWidth =
        typeof edge.style?.strokeWidth === "number"
          ? edge.style.strokeWidth
          : 1.9;
      return {
        ...edge,
        zIndex: 20,
        style: {
          ...edge.style,
          strokeWidth: baseWidth + 1.1,
          opacity: 1,
        },
      };
    });
  }, [edges, hoveredEdge]);

  const handleEdgeMouseEnter = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      const data = edge.data as { hoverMeta?: EdgeHoverMeta } | undefined;
      if (!data?.hoverMeta) return;
      positionEdgeTooltip(event.clientX, event.clientY);
      setHoveredEdge({ id: edge.id, meta: data.hoverMeta });
    },
    [positionEdgeTooltip]
  );

  const handleEdgeMouseMove = useCallback(
    (event: React.MouseEvent) => {
      if (!hoveredEdge) return;
      positionEdgeTooltip(event.clientX, event.clientY);
    },
    [hoveredEdge, positionEdgeTooltip]
  );

  const handleEdgeMouseLeave = useCallback(() => {
    setHoveredEdge(null);
  }, []);

  // 切换工作区时自适应大框架树视口
  useEffect(() => {
    if (!snapshot?.rootPath) return;
    const timer = setTimeout(() => {
      void fitView({ padding: 0.16, duration: 300 });
    }, 80);
    return () => clearTimeout(timer);
  }, [snapshot?.rootPath, fitView]);

  // 两层视图下钻/返回 240Hz 物理弹簧过渡与自动居中
  useEffect(() => {
    if (layerTransitionNonce === 0) return;
    if (layerTransitionKind === "in") {
      animateLayerDrillIn(canvasStageRef.current);
    } else if (layerTransitionKind === "out") {
      animateLayerDrillOut(canvasStageRef.current);
    }
    const timer = window.setTimeout(() => {
      void fitView({
        padding: isPhaseLayer ? 0.22 : 0.18,
        duration: 280,
      });
    }, 45);
    return () => window.clearTimeout(timer);
  }, [fitView, isPhaseLayer, layerTransitionKind, layerTransitionNonce]);

  // 响应右侧待办 @node_id 或新建节点的定位请求（兼容定位收起步骤，避开左侧抽屉与左上图例）
  useEffect(() => {
    if (!focusRequest) return;
    const stepInfo = overlay.stepLayouts[focusRequest.nodeId];
    const pos = stepInfo?.position ?? layout.nodes[focusRequest.nodeId]?.position;
    if (!pos) return;
    const cardW = stepInfo ? STEP_CARD_WIDTH : NODE_CARD_WIDTH;
    const cardH = stepInfo ? STEP_CARD_HEIGHT : NODE_CARD_HEIGHT;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) {
      void setCenter(pos.x + cardW / 2, pos.y + cardH / 2, {
        zoom: stepInfo ? 0.8 : 1.0,
        duration: 300,
      });
      return;
    }

    const currentZoom = getViewport().zoom;
    const targetZoom = stepInfo
      ? Math.min(0.86, Math.max(0.68, currentZoom))
      : 1.0;
    const visibleLeft = useWorkspaceStore.getState().nodeDrawerOpen
      ? useWorkspaceStore.getState().nodeDrawerWidth
      : 0;
    const visibleW = Math.max(240, rect.width - visibleLeft);
    const targetScreenX = visibleLeft + visibleW * 0.5;
    const targetScreenY = rect.height * 0.52;

    let nextX = targetScreenX - (pos.x + cardW / 2) * targetZoom;
    let nextY = targetScreenY - (pos.y + cardH / 2) * targetZoom;

    // 若是步骤卡片，同时校验所属集群顶部不顶入左上角图例区域
    if (stepInfo) {
      const hostBounds = overlay.popupBoundsByHost[stepInfo.hostId];
      if (hostBounds) {
        const topScreen = hostBounds.y * targetZoom + nextY;
        const bottomScreen = (hostBounds.y + hostBounds.height) * targetZoom + nextY;
        const safeTop = 72;
        if (topScreen < safeTop) {
          nextY += safeTop - topScreen;
        } else if (bottomScreen > rect.height - 56 && topScreen > safeTop + 20) {
          nextY -= Math.min(bottomScreen - (rect.height - 56), topScreen - safeTop);
        }
      }
    }

    void setViewport(
      {
        x: nextX,
        y: nextY,
        zoom: targetZoom,
      },
      { duration: 320 }
    );
  }, [focusRequest, getViewport, layout.nodes, overlay.popupBoundsByHost, overlay.stepLayouts, setCenter, setViewport]);

  // 单击卡片交互（严格兑现 A1）：
  // - 含步骤的框架节点：在画布右侧弹出/收起步骤节点（不弹左侧详情遮挡画布）
  // - 不含步骤的框架节点或步骤卡片：滑出左侧详情抽屉（不收起已展开的右侧步骤）
  const handleNodeClick: NodeMouseHandler<AnyFlowNode> = useCallback(
    (event, node) => {
      setCtxMenu(null);
      if (
        node.type === "projectHero" ||
        node.type === "phaseContainer" ||
        node.type === "addPhaseGhost"
      ) {
        return;
      }
      if (isEditMode && (event.ctrlKey || event.metaKey || selectBoxMode)) {
        return;
      }
      if ((event.target as HTMLElement | null)?.closest("button")) {
        return;
      }

      const data = node.data as WorkflowNodeData;
      if (data.role === "framework" && data.stepCount > 0) {
        handleToggleHostSteps(node.id, isEditMode && event.shiftKey);
        return;
      }

      handleOpenNodeDetails(node.id);
    },
    [handleOpenNodeDetails, handleToggleHostSteps, isEditMode, selectBoxMode]
  );

  // 双击任意卡片直接打开左侧详情抽屉
  const handleNodeDoubleClick: NodeMouseHandler<AnyFlowNode> = useCallback(
    (_, node) => {
      if (
        node.type === "projectHero" ||
        node.type === "phaseContainer" ||
        node.type === "addPhaseGhost"
      ) {
        return;
      }
      setCtxMenu(null);
      handleOpenNodeDetails(node.id);
    },
    [handleOpenNodeDetails]
  );

  const handlePaneClick = useCallback(() => {
    setCtxMenu(null);
    setHoveredEdge(null);
    setMultiSelectedIds([]);
    if (nodeDrawerOpen && !stageExpanded) {
      closeNodeDrawer();
    }
    if (expandedStepHostIds.length > 0) {
      collapseAllSteps();
    }
  }, [
    closeNodeDrawer,
    collapseAllSteps,
    expandedStepHostIds.length,
    nodeDrawerOpen,
    stageExpanded,
  ]);

  // 多选框选监听（仅编辑模式）
  const handleSelectionChange = useCallback(
    ({ nodes: selNodes }: OnSelectionChangeParams) => {
      if (!isEditMode) return;
      const ids = selNodes.map((n) => n.id);
      if (ids.length >= 2) {
        setMultiSelectedIds(ids);
      } else if (ids.length === 0) {
        setMultiSelectedIds([]);
      }
    },
    [isEditMode]
  );

  // 纯画布拖拽重叠判定（免快捷键）：
  // - 孙子节点 -> 其他子节点：改挂归属（move）
  // - 孙子节点 -> 同子节点下另一孙子节点：直接原地合并（merge）
  // - 孙子节点 -> 跨子节点另一孙子节点：弹窗确认合并（merge_cross）
  // - 大框架节点 -> 另一大框架节点：弹窗确认合并（merge_cross）
  const findOverlapAction = useCallback(
    (
      dragNode: WorkflowFlowNode
    ): { id: string; kind: "move" | "merge" | "merge_cross" } | null => {
      const dragData = dragNode.data as WorkflowNodeData;
      const dw = dragData.role === "step" ? STEP_CARD_WIDTH : NODE_CARD_WIDTH;
      const dh = dragData.role === "step" ? STEP_CARD_HEIGHT : NODE_CARD_HEIGHT;
      const dLeft = dragNode.position.x;
      const dTop = dragNode.position.y;
      const dRight = dLeft + dw;
      const dBottom = dTop + dh;
      const dCx = dLeft + dw / 2;
      const dCy = dTop + dh / 2;

      let best: {
        id: string;
        kind: "move" | "merge" | "merge_cross";
        score: number;
      } | null = null;

      // 检查与其他可见步骤节点的重叠（仅当被拖节点是孙子节点）
      if (dragData.role === "step") {
        for (const [stepId, sLayout] of Object.entries(overlay.stepLayouts)) {
          if (stepId === dragNode.id) continue;
          const sLeft = sLayout.position.x;
          const sTop = sLayout.position.y;
          const sRight = sLeft + STEP_CARD_WIDTH;
          const sBottom = sTop + STEP_CARD_HEIGHT;
          const ix = Math.max(0, Math.min(dRight, sRight) - Math.max(dLeft, sLeft));
          const iy = Math.max(0, Math.min(dBottom, sBottom) - Math.max(dTop, sTop));
          const area = ix * iy;
          const centerInside =
            dCx >= sLeft && dCx <= sRight && dCy >= sTop && dCy <= sBottom;
          const ratio = area / (STEP_CARD_WIDTH * STEP_CARD_HEIGHT);
          if (!centerInside && ratio < 0.25) continue;
          const kind =
            sLayout.hostId === dragData.hostId ? "merge" : "merge_cross";
          if (!best || area > best.score) {
            best = { id: stepId, kind, score: area };
          }
        }
        if (best) return { id: best.id, kind: best.kind };
      }

      // 检查与大框架节点的重叠
      for (const meta of frameworkMetaNodes) {
        if (meta.id === dragNode.id) continue;
        if (dragData.role === "step" && meta.id === dragData.hostId) continue;
        const basePos = frameworkBasePositions[meta.id];
        if (!basePos) continue;
        const fLeft = basePos.x + (overlay.frameworkShifts[meta.id] ?? 0);
        const fTop = basePos.y;
        const fRight = fLeft + NODE_CARD_WIDTH;
        const fBottom = fTop + NODE_CARD_HEIGHT;
        const ix = Math.max(0, Math.min(dRight, fRight) - Math.max(dLeft, fLeft));
        const iy = Math.max(0, Math.min(dBottom, fBottom) - Math.max(dTop, fTop));
        const area = ix * iy;
        const centerInside =
          dCx >= fLeft && dCx <= fRight && dCy >= fTop && dCy <= fBottom;
        const minArea = Math.min(dw * dh, NODE_CARD_WIDTH * NODE_CARD_HEIGHT);
        if (!centerInside && area / minArea < 0.25) continue;
        const kind = dragData.role === "step" ? "move" : "merge_cross";
        if (!best || area > best.score) {
          best = { id: meta.id, kind, score: area };
        }
      }

      return best ? { id: best.id, kind: best.kind } : null;
    },
    [
      frameworkBasePositions,
      frameworkMetaNodes,
      overlay.frameworkShifts,
      overlay.stepLayouts,
    ]
  );

  const handleNodeDragStart: OnNodeDrag<AnyFlowNode> = useCallback(
    (_event, node) => {
      setHoveredEdge(null);
      if (!isEditMode || node.type !== "workflowNode") return;
      const shiftX = overlay.frameworkShifts[node.id] ?? 0;
      dragStartBasePosRef.current[node.id] = {
        x: Math.round(node.position.x - shiftX),
        y: Math.round(node.position.y),
      };
    },
    [isEditMode, overlay.frameworkShifts]
  );

  const handleNodeDrag: OnNodeDrag<AnyFlowNode> = useCallback(
    (_event, node) => {
      if (!isEditMode || node.type !== "workflowNode") return;
      setDropHint(findOverlapAction(node as WorkflowFlowNode));
    },
    [findOverlapAction, isEditMode]
  );

  const handleNodeDragStop: OnNodeDrag<AnyFlowNode> = useCallback(
    (_event, node) => {
      if (!isEditMode || node.type !== "workflowNode") return;
      const wfNode = node as WorkflowFlowNode;
      const data = wfNode.data;
      const hit = findOverlapAction(wfNode);
      setDropHint(null);

      if (data.role === "step") {
        if (!hit) {
          // 孙子节点拖到空白处自动弹回原步骤列，不散乱丢失
          setNodes(computedFlowNodes);
          return;
        }
        if (hit.kind === "move") {
          void reparentNode(node.id, hit.id);
          return;
        }
        if (hit.kind === "merge") {
          void inlineMergeSiblingSteps(node.id, hit.id);
          return;
        }
        openMergeModal(
          [node.id, hit.id],
          hit.id,
          "into_existing",
          "跨子节点合并确认：两个步骤归属于不同子节点，确认后将无损合并到目标步骤下。"
        );
        setNodes(computedFlowNodes);
        return;
      }

      if (hit && hit.kind === "merge_cross") {
        openMergeModal(
          [node.id],
          hit.id,
          "into_existing",
          "节点合并确认：将拖动节点无损并入目标节点。"
        );
        setNodes(computedFlowNodes);
        return;
      }

      // 大框架节点常规移动：减去临时避让偏移写盘并压入 Ctrl+Z 历史
      const shiftX = overlay.frameworkShifts[node.id] ?? 0;
      const nextPos = {
        x: Math.round(node.position.x - shiftX),
        y: Math.round(node.position.y),
      };
      const prevPos = dragStartBasePosRef.current[node.id];
      delete dragStartBasePosRef.current[node.id];
      updateNodePosition(node.id, nextPos);
      if (prevPos) {
        commitNodeMove(node.id, prevPos, nextPos);
      }
    },
    [
      commitNodeMove,
      computedFlowNodes,
      findOverlapAction,
      inlineMergeSiblingSteps,
      isEditMode,
      openMergeModal,
      overlay.frameworkShifts,
      reparentNode,
      setNodes,
      updateNodePosition,
    ]
  );

  // 触摸板态：画布空白处左半区双击平滑放大、右半区双击平滑缩小；双指轻拍缩回全图
  const handleCanvasDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!touchpadDoubleClickZoom) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          ".react-flow__node, .react-flow__controls, .react-flow__minimap, button, input, select, textarea, [role='menu']"
        )
      ) {
        return;
      }
      const allowTrackpadDbl =
        inputMode === "trackpad" ||
        (inputMode === "auto" && detectedHint !== "mouse");
      if (!allowTrackpadDbl) return;

      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const visibleLeft = rect.left + drawerOffset;
      const visibleMidX =
        visibleLeft + Math.max(0, rect.width - drawerOffset) / 2;

      if (e.clientX <= visibleMidX) {
        const nextZoom = zoomInAtClientPoint(e.clientX, e.clientY);
        flashGestureToast(`双击左侧 · 已放大至 ${Math.round(nextZoom * 100)}%`);
      } else {
        const nextZoom = zoomOutAtClientPoint(e.clientX, e.clientY);
        flashGestureToast(`双击右侧 · 已缩小至 ${Math.round(nextZoom * 100)}%`);
      }
    },
    [
      detectedHint,
      drawerOffset,
      flashGestureToast,
      inputMode,
      touchpadDoubleClickZoom,
      zoomInAtClientPoint,
      zoomOutAtClientPoint,
    ]
  );

  const handlePaneContextMenu = useCallback(
    (event: MouseEvent | React.MouseEvent) => {
      event.preventDefault();
      setHoveredEdge(null);
      const isTrackpadForRightClick =
        inputMode === "trackpad" ||
        (inputMode === "auto" && detectedHint === "trackpad");
      if (
        touchpadTwoFingerTapFitView &&
        isTrackpadForRightClick &&
        !event.shiftKey
      ) {
        setCtxMenu(null);
        void fitView({ padding: 0.14, duration: 240 });
        flashGestureToast("双指轻拍 · 已缩回全局");
        return;
      }

      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      setConfirmDeleteId(null);
      setCtxMenu({
        kind: "pane",
        x: Math.min(event.clientX - rect.left, Math.max(8, rect.width - 208)),
        y: Math.min(event.clientY - rect.top, Math.max(8, rect.height - 160)),
      });
    },
    [
      detectedHint,
      fitView,
      flashGestureToast,
      inputMode,
      touchpadTwoFingerTapFitView,
    ]
  );

  const handleNodeContextMenu: NodeMouseHandler<AnyFlowNode> = useCallback(
    (event, node) => {
      event.preventDefault();
      setHoveredEdge(null);
      if (node.type !== "workflowNode") return;
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      setConfirmDeleteId(null);
      void selectNode(node.id, false, false);
      setCtxMenu({
        kind: "node",
        nodeId: node.id,
        x: Math.min(event.clientX - rect.left, Math.max(8, rect.width - 236)),
        y: Math.min(event.clientY - rect.top, Math.max(8, rect.height - 340)),
      });
    },
    [selectNode]
  );

  const handleQuickStatus = useCallback(
    async (nodeId: string, status: NodeStatus) => {
      const target = snapshot?.nodes.find((n) => n.id === nodeId);
      if (!target) return;
      await updateNode({
        id: target.id,
        title: target.title,
        status,
        parentId: target.parentId,
        upstreamIds: target.upstreamIds,
        distilledSummary: target.distilledSummary,
        blockerReason: status === "BLOCKED" ? target.blockerReason ?? null : null,
      });
      setCtxMenu(null);
    },
    [snapshot?.nodes, updateNode]
  );

  const dotColor = useMemo(() => {
    switch (theme) {
      case "warm-dark":
        return "#2d2823";
      case "daylight-crystal":
        return "#cbd5e1";
      case "warm-alabaster":
        return "#d6cfc2";
      default:
        return "#252836";
    }
  }, [theme]);

  const ctxNode =
    ctxMenu?.kind === "node" && ctxMenu.nodeId
      ? snapshot?.nodes.find((n) => n.id === ctxMenu.nodeId) ?? null
      : null;

  const ctxIsFramework = ctxNode
    ? hierarchy.frameworkNodeIds.has(ctxNode.id)
    : false;
  const ctxStepCount = ctxNode
    ? hierarchy.stepSummaryByHost[ctxNode.id]?.total ?? 0
    : 0;
  const ctxFoldedHostId = ctxNode
    ? hierarchy.foldedHostOf[ctxNode.id] ?? null
    : null;
  const ctxMergedParentId = ctxNode
    ? hierarchy.mergedIntoHost[ctxNode.id] ?? null
    : null;
  const ctxDirectChildren = useMemo(() => {
    if (!ctxNode || !snapshot) return [];
    const mergedSet = new Set(ctxNode.mergedChildIds);
    return snapshot.nodes.filter(
      (n) => n.parentId === ctxNode.id && !mergedSet.has(n.id)
    );
  }, [ctxNode, snapshot]);

  return (
    <div
      ref={containerRef}
      onDoubleClick={handleCanvasDoubleClick}
      className={`loom-canvas-host relative h-full w-full ${
        spacePressed ? "cursor-grab" : selectBoxMode ? "cursor-crosshair" : ""
      }`}
      style={
        {
          backgroundColor: "var(--prism-bg-canvas)",
          "--loom-drawer-offset": `${drawerOffset}px`,
        } as CSSProperties
      }
    >
      <div ref={canvasStageRef} className="h-full w-full">
        <ReactFlow
          nodes={nodes}
          edges={displayEdges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onEdgeMouseEnter={handleEdgeMouseEnter}
          onEdgeMouseMove={handleEdgeMouseMove}
          onEdgeMouseLeave={handleEdgeMouseLeave}
          onMoveStart={() => setHoveredEdge(null)}
          onNodeClick={handleNodeClick}
          onNodeDoubleClick={handleNodeDoubleClick}
          onPaneClick={handlePaneClick}
          onNodeDragStart={handleNodeDragStart}
          onNodeDrag={handleNodeDrag}
          onNodeDragStop={handleNodeDragStop}
          onSelectionChange={handleSelectionChange}
          onPaneContextMenu={handlePaneContextMenu}
          onNodeContextMenu={handleNodeContextMenu}
          onMoveEnd={(_evt, vp) =>
            updateViewport({
              x: Math.round(vp.x),
              y: Math.round(vp.y),
              zoom: Number(vp.zoom.toFixed(3)),
            })
          }
          zoomOnScroll={false}
          panOnScroll={false}
          zoomOnPinch={false}
          zoomOnDoubleClick={false}
          preventScrolling={true}
          nodesDraggable={isEditMode && !isOverviewLayer}
          nodesConnectable={false}
          panOnDrag={isEditMode && !isOverviewLayer ? !selectBoxMode : true}
          selectionOnDrag={isEditMode && !isOverviewLayer && selectBoxMode}
          selectionKeyCode={isEditMode && !isOverviewLayer ? "Shift" : null}
          selectionMode={SelectionMode.Partial}
          multiSelectionKeyCode={
            isEditMode && !isOverviewLayer ? ["Control", "Meta", "Shift"] : null
          }
          fitView
          fitViewOptions={{ padding: 0.16 }}
          minZoom={0.2}
          maxZoom={2.5}
          proOptions={{ hideAttribution: true }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={22}
            size={1.25}
            color={dotColor}
          />
          <Controls position="bottom-left" showInteractive={false} />
          <MiniMap
            position="bottom-right"
            pannable
            zoomable
            maskColor={
              isDark ? "rgba(9, 9, 11, 0.72)" : "rgba(232, 238, 246, 0.65)"
            }
            nodeColor={(node) => {
              if (node.type === "addPhaseGhost") return "transparent";
              if (node.type === "projectHero") return "#6b93ff";
              if (node.type === "phaseContainer") {
                const pd = node.data as { phase: { status: NodeStatus } };
                return NODE_STATUS_META[pd.phase.status]?.hex ?? "#6b93ff";
              }
              const data = node.data as WorkflowNodeData | undefined;
              // 缩略图仅渲染大框架树结构，隐藏临时弹出的步骤节点
              if (!data?.meta || data.role === "step") return "transparent";
              return NODE_STATUS_META[data.meta.status]?.hex ?? "#7a8396";
            }}
          />
        </ReactFlow>
      </div>

      {/* 连线悬停状态与起终点浮标（指针跟随，仅进出边更新状态） */}
      {hoveredEdge && (
        <div
          ref={edgeTooltipRef}
          role="tooltip"
          className="pointer-events-none absolute left-0 top-0 z-40 flex max-w-[460px] items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] backdrop-blur-md"
          style={{
            borderColor: "var(--prism-border-strong)",
            backgroundColor: "var(--prism-bg-popover)",
            color: "var(--prism-text-primary)",
            boxShadow: "var(--prism-shadow-popover)",
          }}
        >
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: hoveredEdge.meta.statusHex }}
            aria-hidden="true"
          />
          <span
            className="shrink-0 font-semibold"
            style={{ color: "var(--prism-text-primary)" }}
          >
            {hoveredEdge.meta.statusLabel}
          </span>
          <span style={{ color: "var(--prism-text-muted)" }}>·</span>
          <span
            className="min-w-0 max-w-[180px] truncate"
            style={{ color: "var(--prism-text-secondary)" }}
          >
            {hoveredEdge.meta.sourceLabel}
          </span>
          <span
            className="shrink-0"
            style={{ color: "var(--prism-text-muted)" }}
          >
            →
          </span>
          <span
            className="min-w-0 max-w-[180px] truncate"
            style={{ color: "var(--prism-text-secondary)" }}
          >
            {hoveredEdge.meta.targetLabel}
          </span>
        </div>
      )}

      {/* L1 分期层置顶紧凑主题标题栏 */}
      {isPhaseLayer && activePhase && snapshot && (
        <PhaseBreadcrumbBar
          projectName={snapshot.config.name}
          phases={phases}
          activePhase={activePhase}
          hasOverviewDoc={hasOverviewDoc}
          drawerOffset={drawerOffset}
          onBackOverview={exitPhaseToOverview}
          onSelectPhase={enterPhase}
          onCreatePhase={() => openCreatePhaseModal()}
          onCreateNode={() => openCreateNodeModal(null, activePhase.id)}
          onOpenOverview={hasOverviewDoc ? handleOpenOverviewDoc : undefined}
        />
      )}

      {/* L1 空阶段引导卡片（例如刚创建的「二期 · Agent 开发」） */}
      {isPhaseLayer && activePhase && visibleMetaNodes.length === 0 && (
        <div
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6"
          style={{ paddingTop: "56px" }}
        >
          <div
            className="prism-glass-popover pointer-events-auto flex max-w-md flex-col items-center gap-3 rounded-2xl border border-dashed px-7 py-6 text-center"
            style={{
              borderColor: "var(--prism-accent-border)",
              boxShadow: "var(--prism-specular), var(--prism-shadow-popover)",
            }}
          >
            <span
              className="font-mono-heading rounded-md border px-2 py-0.5 text-[10px] font-bold tracking-wider"
              style={{
                borderColor: "var(--prism-accent-border)",
                backgroundColor: "var(--prism-accent-soft)",
                color: "var(--prism-accent-text)",
              }}
            >
              {activePhase.code}
            </span>
            <h2
              className="m-0 text-base font-semibold"
              style={{ color: "var(--prism-text-primary)" }}
            >
              {activePhase.title}
            </h2>
            <p
              className="m-0 text-xs leading-relaxed"
              style={{ color: "var(--prism-text-muted)" }}
            >
              {activePhase.summary.trim() ||
                "该阶段当前为空。点击下方按钮即可手动新增本阶段的第一个推演节点，后续所有步骤都会独立收敛在本阶段大框内。"}
            </p>
            <div className="mt-1 flex items-center gap-2">
              <button
                type="button"
                onClick={() => openCreateNodeModal(null, activePhase.id)}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-4 text-xs font-semibold transition-opacity hover:opacity-92"
                style={{
                  backgroundColor: "var(--prism-accent)",
                  color: "var(--prism-accent-fg)",
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>新建本阶段首个节点</span>
              </button>
              <button
                type="button"
                onClick={exitPhaseToOverview}
                className="h-8 cursor-pointer rounded-lg border px-3 text-xs transition-colors hover:opacity-90"
                style={{
                  borderColor: "var(--prism-border-default)",
                  backgroundColor: "var(--prism-bg-card)",
                  color: "var(--prism-text-secondary)",
                }}
              >
                返回项目总览
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 左上角：L0 总览层显示项目阶段概览 + 新建阶段；L1/无分期显示浏览/编辑双态胶囊 */}
      <div
        className="absolute left-3 z-10 flex items-center gap-2"
        style={{
          top: isPhaseLayer ? "64px" : "12px",
          transform: `translate3d(${drawerOffset}px, 0, 0)`,
          transition: "transform 320ms var(--prism-spring-snappy)",
        }}
      >
        {isOverviewLayer ? (
          <>
            <div
              className="prism-glass-bar inline-flex h-[30px] items-center gap-2 rounded-lg border px-3 text-[11px]"
              style={{
                borderColor: "var(--prism-border-default)",
                color: "var(--prism-text-secondary)",
                boxShadow: "var(--prism-specular)",
              }}
            >
              <Layers
                className="h-3.5 w-3.5"
                style={{ color: "var(--prism-accent)" }}
                aria-hidden="true"
              />
              <span className="font-medium">项目总览</span>
              <span
                className="font-mono-heading"
                style={{ color: "var(--prism-text-muted)" }}
              >
                · {phases.length} 个阶段 · 点击大框进入下层推演
              </span>
            </div>
            <button
              type="button"
              onClick={() => openCreatePhaseModal()}
              title="自定义新增三期、四期等阶段大框"
              className="inline-flex h-[30px] cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-semibold transition-opacity hover:opacity-92"
              style={{
                backgroundColor: "var(--prism-accent)",
                color: "var(--prism-accent-fg)",
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>新建阶段</span>
            </button>
          </>
        ) : (
          <>
        <div
          ref={modeGroupRef}
          role="group"
          aria-label="画布模式切换"
          className="prism-glass-bar relative flex items-center rounded-lg border p-0.5 text-[11px]"
          style={{
            borderColor: isEditMode
              ? "var(--prism-st-progress-bd)"
              : "var(--prism-border-default)",
            boxShadow: "var(--prism-specular)",
          }}
        >
          <span
            ref={modeIndicatorRef}
            aria-hidden="true"
            className="pointer-events-none absolute rounded-md border"
            style={{
              borderColor: isEditMode
                ? "var(--prism-st-progress-bd)"
                : "var(--prism-accent-border)",
              backgroundColor: isEditMode
                ? "var(--prism-st-progress-bg)"
                : "var(--prism-accent-soft)",
            }}
          />
          <button
            ref={(el) => {
              modeBtnRefs.current.view = el;
            }}
            type="button"
            aria-pressed={!isEditMode}
            title="浏览模式：锁定节点不可拖动，只能点击查看 (快捷键 E)"
            onClick={() => {
              if (!isEditMode) return;
              setCanvasMode("view");
              flashGestureToast("浏览模式 · 已锁定节点不可拖动");
            }}
            className="relative z-10 inline-flex h-6 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2.5 font-medium transition-colors"
            style={{
              color: !isEditMode
                ? "var(--prism-accent-text)"
                : "var(--prism-text-muted)",
            }}
          >
            <Eye className="h-3 w-3" aria-hidden="true" />
            <span>浏览</span>
          </button>
          <button
            ref={(el) => {
              modeBtnRefs.current.edit = el;
            }}
            type="button"
            aria-pressed={isEditMode}
            title="编辑模式：可拖动节点、增加节点与合并归档 (快捷键 E)"
            onClick={() => {
              if (isEditMode) return;
              setCanvasMode("edit");
              flashGestureToast("编辑模式 · 可拖动节点、新增与合并");
            }}
            className="relative z-10 inline-flex h-6 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2.5 font-medium transition-colors"
            style={{
              color: isEditMode
                ? "var(--prism-st-progress-fg)"
                : "var(--prism-text-muted)",
            }}
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
            <span>编辑</span>
          </button>
        </div>

        {isEditMode && (
          <button
            type="button"
            onClick={() => openCreateNodeModal(null)}
            title="在画布新增工作流节点"
            className="inline-flex h-[30px] cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-semibold transition-opacity hover:opacity-92"
            style={{
              backgroundColor: "var(--prism-accent)",
              color: "var(--prism-accent-fg)",
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>新建</span>
          </button>
        )}

        <div
          className="prism-glass-bar pointer-events-none flex items-center gap-3 rounded-lg border px-3 py-1.5 text-[11px]"
          style={{
            borderColor: "var(--prism-border-default)",
            color: "var(--prism-text-secondary)",
            boxShadow: "var(--prism-specular)",
          }}
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              className="h-3 w-0.5 rounded-full"
              style={{ backgroundColor: "var(--prism-st-done-hex)" }}
            />
            时间主线 (上→下)
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              className="h-0.5 w-3.5 rounded-full"
              style={{ backgroundColor: "var(--prism-accent)" }}
            />
            右侧弹出步骤
          </span>
          <span
            className="font-mono-heading whitespace-nowrap"
            style={{ color: "var(--prism-text-muted)" }}
          >
            {frameworkMetaNodes.length} 框架 · {foldedStepTotal} 收起步骤
          </span>
        </div>
          </>
        )}
      </div>

      {/* 多选合并浮动胶囊条（仅编辑模式） */}
      {isEditMode && multiSelectedIds.length >= 2 && (
        <div
          className="prism-glass-popover absolute bottom-14 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border px-3 py-1.5 text-xs"
          style={{
            borderColor: "var(--prism-accent-border)",
            boxShadow: "var(--prism-specular), var(--prism-shadow-popover)",
          }}
        >
          <span
            className="font-mono-heading font-medium"
            style={{ color: "var(--prism-text-primary)" }}
          >
            已选 {multiSelectedIds.length} 个节点
          </span>
          <button
            type="button"
            onClick={() => {
              const hostSet = new Set(
                multiSelectedIds.map(
                  (id) => hierarchy.foldedHostOf[id] ?? id
                )
              );
              const crossHint =
                hostSet.size > 1
                  ? `批量合并确认：已选中 ${multiSelectedIds.length} 个跨子节点/分支的节点，请确认合并方式与标题。`
                  : `批量合并确认：已选中 ${multiSelectedIds.length} 个节点，请确认合并方式与标题。`;
              openMergeModal(multiSelectedIds, null, "create_group", crossHint);
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold transition-opacity hover:opacity-92"
            style={{
              backgroundColor: "var(--prism-accent)",
              color: "var(--prism-accent-fg)",
            }}
          >
            <Layers className="h-3 w-3" aria-hidden="true" />
            <span>合并归档…</span>
          </button>
          <button
            type="button"
            onClick={() => setMultiSelectedIds([])}
            aria-label="取消多选"
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-[var(--prism-bg-hover)]"
            style={{ color: "var(--prism-text-muted)" }}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 左下角控件旁：输入模式切换 + 框选合并开关 + 缩放比例 */}
      <div
        className="absolute bottom-3.5 left-14 z-10 flex items-center gap-1.5"
        style={{
          transform: `translate3d(${drawerOffset}px, 0, 0)`,
          transition: "transform 320ms var(--prism-spring-snappy)",
        }}
      >
        <div
          className="prism-glass-bar flex items-center gap-0.5 rounded-lg border p-0.5 text-[11px]"
          style={{
            borderColor: "var(--prism-border-default)",
            boxShadow: "var(--prism-specular)",
          }}
        >
          {INPUT_MODES.map((m) => {
            const active = inputMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                title={m.title}
                onClick={() => setInputMode(m.id)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 transition-colors"
                style={{
                  backgroundColor: active
                    ? "var(--prism-accent-soft)"
                    : "transparent",
                  color: active
                    ? "var(--prism-accent-text)"
                    : "var(--prism-text-muted)",
                  fontWeight: active ? 600 : 400,
                }}
              >
                {m.id === "auto" ? (
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                ) : m.id === "trackpad" ? (
                  <Hand className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <Mouse className="h-3 w-3" aria-hidden="true" />
                )}
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>

        {isEditMode && (
          <button
            type="button"
            aria-pressed={selectBoxMode}
            onClick={() => {
              setSelectBoxMode((v) => !v);
              flashGestureToast(
                !selectBoxMode
                  ? "框选合并已开启 · 拖动框选节点"
                  : "已恢复画布平移"
              );
            }}
            title="开启后可直接拖框多选批量合并（也可直接拖动步骤卡片叠放合并或移动归属）"
            className="prism-glass-bar inline-flex h-[30px] cursor-pointer items-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition-colors"
            style={{
              borderColor: selectBoxMode
                ? "var(--prism-accent)"
                : "var(--prism-border-default)",
              backgroundColor: selectBoxMode
                ? "var(--prism-accent-soft)"
                : undefined,
              color: selectBoxMode
                ? "var(--prism-accent-text)"
                : "var(--prism-text-secondary)",
              boxShadow: "var(--prism-specular)",
            }}
          >
            <BoxSelect className="h-3 w-3" aria-hidden="true" />
            <span>框选合并</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => void fitView({ padding: 0.14, duration: 240 })}
          title="点击适配全图 (Ctrl+0)"
          className="prism-glass-bar font-mono-heading inline-flex h-[30px] cursor-pointer items-center gap-1 rounded-lg border px-2 text-[11px] transition-colors hover:opacity-90"
          style={{
            borderColor: "var(--prism-border-default)",
            color: "var(--prism-text-secondary)",
            boxShadow: "var(--prism-specular)",
          }}
        >
          <Maximize2 className="h-3 w-3" aria-hidden="true" />
          <span>{Math.round(zoom * 100)}%</span>
        </button>

        {inputMode === "auto" && detectedHint && (
          <span
            className="hidden rounded-md px-1.5 py-0.5 text-[10px] xl:inline"
            style={{ color: "var(--prism-text-muted)" }}
          >
            {detectedHint === "trackpad" ? "当前手势：触摸板" : "当前手势：鼠标"}
          </span>
        )}
      </div>

      {/* 手势反馈轻量提示胶囊 */}
      {gestureToast && (
        <div
          className="prism-glass-popover pointer-events-none absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-full border px-3 py-1 text-[11px] font-medium"
          style={{
            borderColor: "var(--prism-accent-border)",
            color: "var(--prism-accent-text)",
          }}
        >
          {gestureToast}
        </div>
      )}

      {/* 右键上下文菜单 */}
      {ctxMenu && (
        <div
          role="menu"
          onMouseDown={(e) => e.stopPropagation()}
          className="prism-glass-popover absolute z-40 w-56 rounded-xl border p-1.5 text-xs"
          style={{
            left: `${ctxMenu.x}px`,
            top: `${ctxMenu.y}px`,
            borderColor: "var(--prism-border-strong)",
          }}
        >
          {ctxMenu.kind === "pane" ? (
            <>
              {isOverviewLayer ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setCtxMenu(null);
                    openCreatePhaseModal();
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                  style={{ color: "var(--prism-text-primary)" }}
                >
                  <Plus
                    className="h-3.5 w-3.5"
                    style={{ color: "var(--prism-accent)" }}
                    aria-hidden="true"
                  />
                  <span>新建阶段大框</span>
                </button>
              ) : isEditMode ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCtxMenu(null);
                      openCreateNodeModal(null);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                    style={{ color: "var(--prism-text-primary)" }}
                  >
                    <Plus
                      className="h-3.5 w-3.5"
                      style={{ color: "var(--prism-accent)" }}
                      aria-hidden="true"
                    />
                    <span>新建节点</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCtxMenu(null);
                      resetAutoLayout();
                      window.setTimeout(
                        () => void fitView({ padding: 0.14, duration: 260 }),
                        50
                      );
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                    style={{ color: "var(--prism-text-secondary)" }}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>重新按时间主线排版</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setCtxMenu(null);
                    setCanvasMode("edit");
                    flashGestureToast("编辑模式 · 可拖动节点、新增与合并");
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                  style={{ color: "var(--prism-st-progress-fg)" }}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>切换到编辑模式</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCtxMenu(null);
                  void fitView({ padding: 0.14, duration: 240 });
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                style={{ color: "var(--prism-text-secondary)" }}
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>适配全图 (Ctrl+0)</span>
              </button>
            </>
          ) : ctxNode ? (
            <>
              {ctxIsFramework && ctxStepCount > 0 && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setCtxMenu(null);
                    handleToggleHostSteps(ctxNode.id);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                  style={{ color: "var(--prism-accent-text)" }}
                >
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {expandedHostSet.has(ctxNode.id)
                      ? "收起右侧步骤"
                      : `展开右侧步骤 (${ctxStepCount})`}
                  </span>
                </button>
              )}
              {isEditMode &&
                ctxIsFramework &&
                ctxStepCount > 0 &&
                expandedStepHostIds.length > 0 &&
                !expandedHostSet.has(ctxNode.id) && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const id = ctxNode.id;
                      setCtxMenu(null);
                      expandHostSteps(id, true);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                    style={{ color: "var(--prism-text-secondary)" }}
                  >
                    <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>同时展开此组步骤（方便互拖）</span>
                  </button>
                )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCtxMenu(null);
                  openEditNodeModal(ctxNode.id);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                style={{ color: "var(--prism-text-primary)" }}
              >
                <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>编辑节点</span>
              </button>
              {isEditMode ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCtxMenu(null);
                      openCreateNodeModal(ctxNode.id);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                    style={{ color: "var(--prism-text-secondary)" }}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>新建子节点</span>
                  </button>

                  <div
                    className="my-1 border-t"
                    style={{ borderColor: "var(--prism-border-subtle)" }}
                  />
                  <div
                    className="px-2 pb-1 text-[10px]"
                    style={{ color: "var(--prism-text-muted)" }}
                  >
                    节点合并 / 归档
                  </div>
                  {ctxDirectChildren.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const childIds = ctxDirectChildren.map((c) => c.id);
                        const targetId = ctxNode.id;
                        setCtxMenu(null);
                        openMergeModal(childIds, targetId, "into_existing");
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                      style={{ color: "var(--prism-text-primary)" }}
                    >
                      <FolderGit2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>合并下属子节点 ({ctxDirectChildren.length})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const id = ctxNode.id;
                      setCtxMenu(null);
                      openMergeModal([id], null, "into_existing");
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                    style={{ color: "var(--prism-text-secondary)" }}
                  >
                    <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>合并到其他节点…</span>
                  </button>
                  {ctxNode.isMergedGroup && ctxNode.mergedChildIds.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const id = ctxNode.id;
                        setCtxMenu(null);
                        void unmergeNodes(id, []);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                      style={{ color: "var(--prism-st-progress-fg)" }}
                    >
                      <Unlink2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>取消合并（全部拆回框架）</span>
                    </button>
                  )}
                  {ctxMergedParentId && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const hostId = ctxMergedParentId;
                        const childId = ctxNode.id;
                        setCtxMenu(null);
                        void unmergeNodes(hostId, [childId]);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                      style={{ color: "var(--prism-st-progress-fg)" }}
                    >
                      <Unlink2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>从此合并组拆出</span>
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setCtxMenu(null);
                    setCanvasMode("edit");
                    flashGestureToast("编辑模式 · 可拖动节点、新增与合并");
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                  style={{ color: "var(--prism-st-progress-fg)" }}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>切换到编辑模式以新增或合并</span>
                </button>
              )}
              {ctxFoldedHostId && !ctxMergedParentId && (
                <div
                  className="px-2.5 py-1 text-[10px]"
                  style={{ color: "var(--prism-text-muted)" }}
                >
                  所属宿主：{ctxFoldedHostId}
                </div>
              )}

              <div
                className="my-1 border-t"
                style={{ borderColor: "var(--prism-border-subtle)" }}
              />
              <div
                className="px-2 pb-1 text-[10px]"
                style={{ color: "var(--prism-text-muted)" }}
              >
                快速切换状态
              </div>
              <div className="grid grid-cols-3 gap-1 px-1 pb-1">
                {ALL_NODE_STATUSES.map((st) => {
                  const meta = NODE_STATUS_META[st];
                  const active = ctxNode.status === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => void handleQuickStatus(ctxNode.id, st)}
                      className="cursor-pointer rounded px-1 py-1 text-[10px] font-medium transition-opacity hover:opacity-90"
                      style={{
                        backgroundColor: active
                          ? meta.bgVar
                          : "var(--prism-bg-pill)",
                        color: active ? meta.fgVar : "var(--prism-text-muted)",
                      }}
                    >
                      {meta.shortLabel}
                    </button>
                  );
                })}
              </div>

              <div
                className="my-1 border-t"
                style={{ borderColor: "var(--prism-border-subtle)" }}
              />
              {confirmDeleteId === ctxNode.id ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const id = ctxNode.id;
                    setCtxMenu(null);
                    setConfirmDeleteId(null);
                    void deleteNode(id);
                  }}
                  className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                  style={{
                    backgroundColor: "var(--prism-st-blocked-bg)",
                    color: "var(--prism-st-blocked-fg)",
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>确认移至回收站</span>
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setConfirmDeleteId(ctxNode.id)}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                  style={{ color: "var(--prism-st-blocked-fg)" }}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>删除节点（软删除）</span>
                </button>
              )}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

export function WorkflowCanvas() {
  return (
    <ReactFlowProvider>
      <WorkflowCanvasInner />
    </ReactFlowProvider>
  );
}
