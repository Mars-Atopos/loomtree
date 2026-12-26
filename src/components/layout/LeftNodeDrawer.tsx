import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Database,
  Edit3,
  FileCode2,
  FileText,
  FolderCode,
  Loader2,
  Maximize2,
  Minimize2,
  Pin,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  ALL_NODE_STATUSES,
  NODE_STATUS_META,
  type ArtifactRef,
  type NodeStatus,
  type WorkflowNodeMeta,
} from "@/types/schema";
import { useWorkspaceStore } from "@/store/useWorkspaceStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useInboxStore } from "@/store/useInboxStore";
import { MarkdownViewer } from "@/components/viewers/MarkdownViewer";
import { SqlCodeViewer } from "@/components/viewers/SqlCodeViewer";
import { CsvTableViewer } from "@/components/viewers/CsvTableViewer";
import { ArtifactStagePreview } from "@/components/viewers/ArtifactStagePreview";
import { PrismRimOverlay } from "@/components/effects/PrismRimOverlay";
import { formatBytes } from "@/utils/markdownParsers";
import {
  animateContentSwap,
  animateDrawerExit,
  springAnimate,
  staggerEnter,
} from "@/utils/springMotion";

function ArtifactIcon({ type }: { type: ArtifactRef["type"] }) {
  const cls = "h-3.5 w-3.5 shrink-0";
  switch (type) {
    case "sql":
      return (
        <FileCode2
          className={cls}
          style={{ color: "var(--prism-st-progress-hex)" }}
          aria-hidden="true"
        />
      );
    case "data_table":
      return (
        <Database
          className={cls}
          style={{ color: "var(--prism-accent)" }}
          aria-hidden="true"
        />
      );
    case "markdown":
      return (
        <FileText
          className={cls}
          style={{ color: "var(--prism-st-done-hex)" }}
          aria-hidden="true"
        />
      );
    default:
      return (
        <FolderCode
          className={cls}
          style={{ color: "var(--prism-text-muted)" }}
          aria-hidden="true"
        />
      );
  }
}

const MIN_DRAWER_WIDTH = 360;
const MAX_DRAWER_WIDTH = 720;

function getInitialViewportWidth(): number {
  return typeof window !== "undefined" ? window.innerWidth : 1440;
}

function getDefaultDrawerWidth(viewportWidth: number): number {
  return viewportWidth >= 1280 ? 440 : 380;
}

function getMaxDrawerWidth(viewportWidth: number): number {
  return Math.max(
    MIN_DRAWER_WIDTH,
    Math.min(MAX_DRAWER_WIDTH, viewportWidth - 360)
  );
}

/**
 * 左侧浮层弹簧滑出节点详情抽屉：
 * - 平时默认收起，释放画布最大视野；点击画布节点或右侧待办 @node_id 时弹入；
 * - 进出场使用纯 GPU transform/opacity 与可随时打断的 slot 动画，双击文件继续向右扩散至大屏阅读态；
 * - 已隐藏「全局知识板」UI 入口（保留本地 knowledge_board.md 供 Orca Bot / Agent 读取）。
 */
export function LeftNodeDrawer() {
  const snapshot = useWorkspaceStore((s) => s.snapshot);
  const selectedNodeId = useWorkspaceStore((s) => s.selectedNodeId);
  const nodeDrawerOpen = useWorkspaceStore((s) => s.nodeDrawerOpen);
  const nodeDrawerWidth = useWorkspaceStore((s) => s.nodeDrawerWidth);
  const selectedArtifactFile = useWorkspaceStore((s) => s.selectedArtifactFile);
  const artifactContent = useWorkspaceStore((s) => s.artifactContent);
  const artifactLoading = useWorkspaceStore((s) => s.artifactLoading);
  const artifactError = useWorkspaceStore((s) => s.artifactError);
  const refreshing = useWorkspaceStore((s) => s.refreshing);
  const stageExpanded = useWorkspaceStore((s) => s.inspectorStageExpanded);

  const setNodeDrawerWidth = useWorkspaceStore((s) => s.setNodeDrawerWidth);
  const closeNodeDrawer = useWorkspaceStore((s) => s.closeNodeDrawer);
  const setStageExpanded = useWorkspaceStore((s) => s.setInspectorStageExpanded);
  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const selectArtifact = useWorkspaceStore((s) => s.selectArtifact);
  const refreshCurrentArtifact = useWorkspaceStore((s) => s.refreshCurrentArtifact);
  const reloadWorkspace = useWorkspaceStore((s) => s.reloadWorkspace);
  const openEditNodeModal = useWorkspaceStore((s) => s.openEditNodeModal);
  const updateNode = useWorkspaceStore((s) => s.updateNode);
  const deleteNode = useWorkspaceStore((s) => s.deleteNode);
  const workspacePath = useWorkspaceStore((s) => s.workspacePath);
  const inboxDrafts = useInboxStore((s) => s.drafts);
  const acceptDraft = useInboxStore((s) => s.acceptDraft);
  const rejectDraft = useInboxStore((s) => s.rejectDraft);
  const reassignDraft = useInboxStore((s) => s.reassignDraft);
  const handoffDraftToOrcaChat = useInboxStore((s) => s.handoffDraftToOrcaChat);

  const selectedNode =
    snapshot?.nodes.find((n) => n.id === selectedNodeId) ?? null;

  const shouldShow = nodeDrawerOpen && Boolean(selectedNode);
  const [mounted, setMounted] = useState(shouldShow);
  const [cachedNode, setCachedNode] = useState<WorkflowNodeMeta | null>(selectedNode);
  const [viewportWidth, setViewportWidth] = useState<number>(getInitialViewportWidth);
  const [isDragging, setIsDragging] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // 原位合稿审稿卡状态
  const [draftCursor, setDraftCursor] = useState(0);
  const [draftSummaryText, setDraftSummaryText] = useState("");
  const [draftFactsText, setDraftFactsText] = useState("");
  const [draftWriteDoc, setDraftWriteDoc] = useState(false);
  const [draftShowRaw, setDraftShowRaw] = useState(false);
  const [draftFeedback, setDraftFeedback] = useState("");
  const [draftRejectOpen, setDraftRejectOpen] = useState(false);
  const [draftRejectReason, setDraftRejectReason] = useState("");
  const [draftBusy, setDraftBusy] = useState(false);

  const panelRef = useRef<HTMLElement | null>(null);
  const contentWrapRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const artifactsRef = useRef<HTMLDivElement | null>(null);
  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const wasOpenRef = useRef(false);
  const prevNodeIdRef = useRef<string | null>(null);
  const prevStageExpandedRef = useRef(stageExpanded);
  const exitSeqRef = useRef(0);

  // 打开时保持挂载并更新缓存节点数据
  useEffect(() => {
    if (shouldShow && selectedNode) {
      exitSeqRef.current += 1;
      setCachedNode(selectedNode);
      setMounted(true);
    }
  }, [selectedNode, shouldShow]);

  // 进场、退场与卡片切换物理动效编排（可随时打断）
  useLayoutEffect(() => {
    if (!mounted) return;
    const panelEl = panelRef.current;

    if (shouldShow && selectedNode) {
      const openingFromClosed = !wasOpenRef.current;
      const nodeChanged = prevNodeIdRef.current !== selectedNode.id;

      if (openingFromClosed) {
        springAnimate(
          panelEl,
          [
            { transform: "translate3d(-104%, 0, 0) scale(0.985)", opacity: 0.72 },
            { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1 },
          ],
          { preset: "snappy", slot: "drawer-slide" }
        );
        staggerEnter(
          [headerRef.current, artifactsRef.current, stageWrapRef.current],
          26,
          120
        );
      } else if (nodeChanged) {
        animateContentSwap(contentWrapRef.current, "content-swap");
      }

      wasOpenRef.current = true;
      prevNodeIdRef.current = selectedNode.id;
    } else if (!shouldShow && wasOpenRef.current) {
      wasOpenRef.current = false;
      prevNodeIdRef.current = null;
      const mySeq = ++exitSeqRef.current;
      const anim = animateDrawerExit(
        panelEl,
        [
          { transform: "translate3d(0, 0, 0)", opacity: 1 },
          { transform: "translate3d(-104%, 0, 0)", opacity: 0.35 },
        ],
        185,
        "drawer-slide"
      );
      if (!anim) {
        setMounted(false);
        setCachedNode(null);
        return;
      }
      anim.finished
        .then(() => {
          if (exitSeqRef.current === mySeq) {
            setMounted(false);
            setCachedNode(null);
          }
        })
        .catch(() => {
          // 退场被新点击打断时忽略
        });
    }
  }, [mounted, selectedNode, shouldShow]);

  useEffect(() => {
    setConfirmDelete(false);
    setDraftCursor(0);
    setDraftRejectOpen(false);
    setDraftRejectReason("");
    setDraftFeedback("");
    setDraftShowRaw(false);
  }, [selectedNodeId]);

  const nodePendingDrafts = inboxDrafts.filter(
    (d) =>
      d.status === "pending" &&
      d.targetNodeId === selectedNodeId &&
      (!workspacePath ||
        !d.targetWorkspacePath ||
        d.targetWorkspacePath.toLowerCase() === workspacePath.toLowerCase())
  );
  const activeReviewDraft =
    nodePendingDrafts.length > 0
      ? nodePendingDrafts[Math.min(draftCursor, nodePendingDrafts.length - 1)]
      : null;

  useEffect(() => {
    if (!activeReviewDraft) return;
    setDraftSummaryText(activeReviewDraft.proposedSummary);
    setDraftFactsText(activeReviewDraft.proposedPinnedFacts.join("\n"));
    setDraftWriteDoc(Boolean(activeReviewDraft.proposedDocMarkdown));
    setDraftShowRaw(false);
    setDraftRejectOpen(false);
    setDraftRejectReason("");
    setDraftFeedback("");
  }, [activeReviewDraft?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const handleResize = () => {
      const nextVw = window.innerWidth;
      setViewportWidth(nextVw);
      setNodeDrawerWidth(nodeDrawerWidth);
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [nodeDrawerWidth, setNodeDrawerWidth]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  // 双击向右扩散 / 收回左侧抽屉的物理弹簧过渡
  useEffect(() => {
    if (prevStageExpandedRef.current === stageExpanded) return;
    prevStageExpandedRef.current = stageExpanded;
    const el = panelRef.current;
    if (!el || !shouldShow) return;

    if (stageExpanded) {
      springAnimate(
        el,
        [
          { transform: "translate3d(-44px, 0, 0)", opacity: 0.94 },
          { transform: "translate3d(0, 0, 0)", opacity: 1 },
        ],
        { preset: "snappy", slot: "drawer-expand" }
      );
    } else {
      springAnimate(
        el,
        [
          { transform: "translate3d(28px, 0, 0)", opacity: 0.96 },
          { transform: "translate3d(0, 0, 0)", opacity: 1 },
        ],
        { preset: "snappy", slot: "drawer-expand" }
      );
    }
  }, [shouldShow, stageExpanded]);

  // 两级 Esc 收回：先退回常规左侧抽屉，再完全收起抽屉回到全幅画布（不抢上层弹窗）
  useEffect(() => {
    if (!nodeDrawerOpen && !stageExpanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (useSettingsStore.getState().settingsModalOpen) return;
      if (useWorkspaceStore.getState().nodeModal.open) return;

      e.preventDefault();
      if (stageExpanded) {
        setStageExpanded(false);
      } else if (nodeDrawerOpen) {
        closeNodeDrawer();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeNodeDrawer, nodeDrawerOpen, setStageExpanded, stageExpanded]);

  const handleResizePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || stageExpanded) return;
      e.preventDefault();
      dragCleanupRef.current?.();

      const startX = e.clientX;
      const startWidth = nodeDrawerWidth;
      const prevUserSelect = document.body.style.userSelect;
      const prevCursor = document.body.style.cursor;

      setIsDragging(true);
      document.body.style.userSelect = "none";
      document.body.style.cursor = "col-resize";

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const delta = moveEvent.clientX - startX;
        setNodeDrawerWidth(startWidth + delta);
      };

      const finishDrag = () => {
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", finishDrag);
        window.removeEventListener("pointercancel", finishDrag);
        document.body.style.userSelect = prevUserSelect;
        document.body.style.cursor = prevCursor;
        setIsDragging(false);
        dragCleanupRef.current = null;
      };

      dragCleanupRef.current = finishDrag;
      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", finishDrag);
      window.addEventListener("pointercancel", finishDrag);
    },
    [nodeDrawerWidth, setNodeDrawerWidth, stageExpanded]
  );

  const handleResizeDoubleClick = useCallback(() => {
    setNodeDrawerWidth(getDefaultDrawerWidth(viewportWidth));
  }, [setNodeDrawerWidth, viewportWidth]);

  const handleResizeKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 64 : 24;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        setNodeDrawerWidth(nodeDrawerWidth + step);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setNodeDrawerWidth(nodeDrawerWidth - step);
      } else if (e.key === "Home") {
        e.preventDefault();
        setNodeDrawerWidth(getDefaultDrawerWidth(viewportWidth));
      } else if (e.key === "End") {
        e.preventDefault();
        setNodeDrawerWidth(getMaxDrawerWidth(viewportWidth));
      }
    },
    [nodeDrawerWidth, setNodeDrawerWidth, viewportWidth]
  );

  const activeNode = shouldShow && selectedNode ? selectedNode : cachedNode;
  if (!mounted || !activeNode) return null;

  const expandedWidth = Math.min(1320, Math.max(780, viewportWidth - 220));
  const effectiveWidth = stageExpanded ? expandedWidth : nodeDrawerWidth;

  const handleQuickStatusChange = async (nextStatus: NodeStatus) => {
    await updateNode({
      id: activeNode.id,
      title: activeNode.title,
      status: nextStatus,
      parentId: activeNode.parentId,
      upstreamIds: activeNode.upstreamIds,
      distilledSummary: activeNode.distilledSummary,
      blockerReason:
        nextStatus === "BLOCKED" ? activeNode.blockerReason ?? null : null,
    });
  };

  return (
    <>
      {/* 大屏扩散态磨砂背景遮罩 */}
      {stageExpanded && shouldShow && (
        <div
          onClick={() => setStageExpanded(false)}
          className="fixed inset-x-0 bottom-0 top-12 z-30 transition-opacity duration-200"
          style={{
            backgroundColor: "var(--prism-scrim)",
            backdropFilter: "blur(6px)",
          }}
          aria-label="点击收回大屏预览"
        />
      )}

      <aside
        ref={panelRef}
        aria-label="节点详情与文件"
        style={{
          width: `${effectiveWidth}px`,
          borderColor: stageExpanded
            ? "var(--prism-border-strong)"
            : "var(--prism-border-default)",
          backgroundColor: stageExpanded
            ? "var(--prism-bg-popover)"
            : "var(--prism-bg-sidebar)",
          boxShadow: "var(--prism-shadow-drawer-right)",
        }}
        className={`${
          stageExpanded
            ? "fixed bottom-0 left-0 top-12 z-40"
            : "absolute inset-y-0 left-0 z-30"
        } flex flex-col border-r ${isDragging ? "select-none" : ""}`}
      >
        <PrismRimOverlay
          active={true}
          borderRadius={0}
          radius={stageExpanded ? 260 : 220}
          strokeWidth={stageExpanded ? 1.55 : 1.35}
        />

        {/* 右边缘拖拽调宽手柄（仅常规抽屉态可用） */}
        {!stageExpanded && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="调整左侧节点详情宽度"
            aria-valuemin={MIN_DRAWER_WIDTH}
            aria-valuemax={getMaxDrawerWidth(viewportWidth)}
            aria-valuenow={nodeDrawerWidth}
            tabIndex={0}
            title="拖动调节详情抽屉宽度，双击恢复默认宽度"
            onPointerDown={handleResizePointerDown}
            onDoubleClick={handleResizeDoubleClick}
            onKeyDown={handleResizeKeyDown}
            className="group absolute inset-y-0 -right-1.5 z-20 flex w-3 cursor-col-resize touch-none items-center justify-center focus-visible:outline-none"
          >
            <span
              aria-hidden="true"
              className="h-full w-px transition-colors duration-150"
              style={{
                backgroundColor: isDragging
                  ? "var(--prism-accent)"
                  : "transparent",
              }}
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 h-12 w-1 -translate-y-1/2 rounded-full opacity-50 transition-opacity group-hover:opacity-100"
              style={{ backgroundColor: "var(--prism-accent)" }}
            />
          </div>
        )}

        {/* 顶部单行控制栏 */}
        <div
          className="relative z-10 flex h-10 shrink-0 items-center justify-between gap-2 border-b px-3"
          style={{ borderColor: "var(--prism-border-default)" }}
        >
          {stageExpanded ? (
            <div className="flex min-w-0 items-center gap-2 text-xs">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{
                  backgroundColor: NODE_STATUS_META[activeNode.status].hexVar,
                }}
              />
              <span
                className="truncate font-semibold"
                style={{ color: "var(--prism-text-primary)" }}
              >
                {activeNode.title}
              </span>
              <span
                className="font-mono-heading shrink-0 text-[10.5px]"
                style={{ color: "var(--prism-text-muted)" }}
              >
                nodes/{activeNode.id}
              </span>
            </div>
          ) : (
            <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold">
              <FileCode2
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: "var(--prism-accent)" }}
                aria-hidden="true"
              />
              <span
                className="truncate"
                style={{ color: "var(--prism-text-primary)" }}
              >
                节点详情与文件
              </span>
            </div>
          )}

          <div className="flex shrink-0 items-center gap-1">
            {stageExpanded && (
              <button
                type="button"
                onClick={() => openEditNodeModal(activeNode.id)}
                className="mr-1 inline-flex h-6 cursor-pointer items-center gap-1 rounded border px-2 text-[11px] hover:opacity-90"
                style={{
                  borderColor: "var(--prism-border-default)",
                  backgroundColor: "var(--prism-bg-pill)",
                  color: "var(--prism-text-secondary)",
                }}
              >
                <Edit3 className="h-3 w-3" aria-hidden="true" />
                <span>编辑节点</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setStageExpanded(!stageExpanded)}
              title={
                stageExpanded
                  ? "收回左侧抽屉 (Esc)"
                  : "向右扩散放大查看完整文件"
              }
              aria-label={stageExpanded ? "收回左侧抽屉" : "扩散放大预览"}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border transition-colors hover:opacity-90"
              style={{
                borderColor: stageExpanded
                  ? "var(--prism-accent-border)"
                  : "var(--prism-border-subtle)",
                backgroundColor: stageExpanded
                  ? "var(--prism-accent-soft)"
                  : "transparent",
                color: stageExpanded
                  ? "var(--prism-accent-text)"
                  : "var(--prism-text-muted)",
              }}
            >
              {stageExpanded ? (
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={closeNodeDrawer}
              title="关闭抽屉 (Esc)"
              aria-label="关闭节点详情抽屉"
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border transition-colors hover:opacity-90"
              style={{
                borderColor: "var(--prism-border-subtle)",
                backgroundColor: "transparent",
                color: "var(--prism-text-muted)",
              }}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* 内容切换容器 */}
        <div
          ref={contentWrapRef}
          className="relative z-10 flex min-h-0 flex-1 flex-col"
        >
          {/* 节点详情头（扩散态收起进顶栏，把最大面积留给文件） */}
          {!stageExpanded && (
            <div
              ref={headerRef}
              className="shrink-0 border-b px-4 py-3"
              style={{ borderColor: "var(--prism-border-subtle)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <select
                  aria-label="切换节点状态"
                  value={activeNode.status}
                  onChange={(e) =>
                    void handleQuickStatusChange(e.target.value as NodeStatus)
                  }
                  className="cursor-pointer rounded-md border px-2 py-0.5 text-[11px] font-medium focus:outline-none"
                  style={{
                    borderColor: NODE_STATUS_META[activeNode.status].bdVar,
                    backgroundColor: NODE_STATUS_META[activeNode.status].bgVar,
                    color: NODE_STATUS_META[activeNode.status].fgVar,
                  }}
                >
                  {ALL_NODE_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {NODE_STATUS_META[st].label}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openEditNodeModal(activeNode.id)}
                    title="编辑节点属性"
                    className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border px-1.5 text-[11px] transition-colors hover:opacity-90"
                    style={{
                      borderColor: "var(--prism-border-subtle)",
                      backgroundColor: "var(--prism-bg-pill)",
                      color: "var(--prism-text-secondary)",
                    }}
                  >
                    <Edit3 className="h-3 w-3" aria-hidden="true" />
                    <span>编辑</span>
                  </button>

                  {confirmDelete ? (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDelete(false);
                        void deleteNode(activeNode.id);
                      }}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border px-1.5 text-[11px] font-semibold"
                      style={{
                        borderColor: "var(--prism-st-blocked-bd)",
                        backgroundColor: "var(--prism-st-blocked-bg)",
                        color: "var(--prism-st-blocked-fg)",
                      }}
                    >
                      确认删除
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      title="删除节点（软删除至回收站）"
                      aria-label="删除节点"
                      className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border transition-colors hover:opacity-90"
                      style={{
                        borderColor: "var(--prism-border-subtle)",
                        backgroundColor: "var(--prism-bg-pill)",
                        color: "var(--prism-st-blocked-fg)",
                      }}
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              <h2
                className="mb-1 mt-2 text-sm font-semibold leading-snug"
                style={{ color: "var(--prism-text-primary)" }}
              >
                {activeNode.title}
              </h2>

              <div className="flex items-center justify-between gap-2">
                <span
                  className="font-mono-heading truncate text-[10.5px]"
                  style={{ color: "var(--prism-text-muted)" }}
                >
                  nodes/{activeNode.id}
                </span>
                <button
                  type="button"
                  onClick={() => setDetailsOpen((v) => !v)}
                  className="inline-flex cursor-pointer items-center gap-0.5 text-[11px] hover:opacity-90"
                  style={{ color: "var(--prism-text-muted)" }}
                >
                  {detailsOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>节点详情</span>
                </button>
              </div>

              {detailsOpen && (
                <div className="mt-2 flex flex-col gap-2">
                  {activeNode.status === "BLOCKED" && activeNode.blockerReason && (
                    <div
                      className="flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs"
                      style={{
                        borderColor: "var(--prism-st-blocked-bd)",
                        backgroundColor: "var(--prism-st-blocked-panel)",
                        color: "var(--prism-st-blocked-fg)",
                      }}
                    >
                      <AlertTriangle
                        className="mt-0.5 h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{activeNode.blockerReason}</span>
                    </div>
                  )}

                  {activeNode.distilledSummary && (
                    <p
                      className="m-0 rounded-md px-2.5 py-2 text-xs leading-relaxed"
                      style={{
                        backgroundColor: "var(--prism-bg-pill)",
                        color: "var(--prism-text-secondary)",
                      }}
                    >
                      {activeNode.distilledSummary}
                    </p>
                  )}

                  {activeNode.upstreamIds.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span style={{ color: "var(--prism-text-muted)" }}>
                        前置依赖:
                      </span>
                      {activeNode.upstreamIds.map((upId) => (
                        <button
                          key={upId}
                          type="button"
                          onClick={() => void selectNode(upId, true, true)}
                          className="inline-flex cursor-pointer items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono-heading text-[10px] transition-colors hover:opacity-90"
                          style={{
                            borderColor: "var(--prism-accent-border)",
                            backgroundColor: "var(--prism-accent-soft)",
                            color: "var(--prism-accent-text)",
                          }}
                        >
                          <span>{upId}</span>
                          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  )}

                  {activeNode.pinnedFacts.length > 0 && (
                    <div className="flex flex-col gap-1">
                      {activeNode.pinnedFacts.map((fact, idx) => (
                        <div
                          key={idx}
                          className="flex items-start gap-1.5 rounded border px-2 py-1 text-[11px]"
                          style={{
                            borderColor: "var(--prism-st-done-bd)",
                            backgroundColor: "var(--prism-st-done-bg)",
                            color: "var(--prism-st-done-fg)",
                          }}
                        >
                          <Pin
                            className="mt-0.5 h-3 w-3 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{fact}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 原位合稿审稿卡（仅当该节点有待审合稿时出现，直接预览删除旧口径后的最终成品） */}
              {activeReviewDraft && (
                <div
                  className="mt-2.5 flex flex-col gap-2 rounded-xl border p-2.5"
                  style={{
                    borderColor: "var(--prism-accent-border)",
                    backgroundColor: "var(--prism-accent-soft)",
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div
                        className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold"
                        style={{ color: "var(--prism-accent-text)" }}
                      >
                        <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          融合了：{activeReviewDraft.sourceFileName}
                        </span>
                        <span
                          className="rounded px-1 py-0.5 text-[9.5px] font-normal"
                          style={{
                            backgroundColor: "var(--prism-bg-card)",
                            color: "var(--prism-text-secondary)",
                          }}
                        >
                          {activeReviewDraft.synthesisMode === "ai" ? "AI 合稿" : "本地提取"}
                        </span>
                      </div>
                      {activeReviewDraft.changeSummary && (
                        <div
                          className="mt-0.5 text-[10.5px] leading-snug"
                          style={{ color: "var(--prism-text-secondary)" }}
                        >
                          {activeReviewDraft.changeSummary}
                        </div>
                      )}
                    </div>
                    {nodePendingDrafts.length > 1 && (
                      <div className="flex shrink-0 items-center gap-1 text-[10px]">
                        <button
                          type="button"
                          onClick={() =>
                            setDraftCursor(
                              (c) =>
                                (c - 1 + nodePendingDrafts.length) %
                                nodePendingDrafts.length
                            )
                          }
                          className="cursor-pointer rounded border px-1 py-0.5"
                          style={{
                            borderColor: "var(--prism-border-default)",
                            backgroundColor: "var(--prism-bg-card)",
                            color: "var(--prism-text-primary)",
                          }}
                        >
                          ‹
                        </button>
                        <span style={{ color: "var(--prism-text-secondary)" }}>
                          {Math.min(draftCursor, nodePendingDrafts.length - 1) + 1}/{nodePendingDrafts.length}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftCursor((c) => (c + 1) % nodePendingDrafts.length)
                          }
                          className="cursor-pointer rounded border px-1 py-0.5"
                          style={{
                            borderColor: "var(--prism-border-default)",
                            backgroundColor: "var(--prism-bg-card)",
                            color: "var(--prism-text-primary)",
                          }}
                        >
                          ›
                        </button>
                      </div>
                    )}
                  </div>

                  <label className="flex flex-col gap-1">
                    <span
                      className="text-[10px] font-medium"
                      style={{ color: "var(--prism-text-secondary)" }}
                    >
                      最终生效摘要（已去除过期口径，可直接微调）
                    </span>
                    <textarea
                      rows={3}
                      value={draftSummaryText}
                      onChange={(e) => setDraftSummaryText(e.target.value)}
                      className="prism-input w-full resize-y px-2 py-1.5 text-[11px] leading-relaxed"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span
                      className="text-[10px] font-medium"
                      style={{ color: "var(--prism-text-secondary)" }}
                    >
                      钉选关键事实（每行一条，可选）
                    </span>
                    <textarea
                      rows={2}
                      value={draftFactsText}
                      onChange={(e) => setDraftFactsText(e.target.value)}
                      placeholder="无则留空"
                      className="prism-input w-full resize-y px-2 py-1 text-[10.5px] leading-relaxed"
                    />
                  </label>

                  {activeReviewDraft.proposedDocMarkdown && (
                    <label
                      className="inline-flex cursor-pointer items-center gap-1.5 text-[10.5px]"
                      style={{ color: "var(--prism-text-secondary)" }}
                    >
                      <input
                        type="checkbox"
                        checked={draftWriteDoc}
                        onChange={(e) => setDraftWriteDoc(e.target.checked)}
                      />
                      <span className="truncate">
                        同时写入精炼结论文档 {activeReviewDraft.proposedDocTitle ?? "收件箱提炼结论"}.md
                      </span>
                    </label>
                  )}

                  {snapshot && workspacePath && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setDraftShowRaw((v) => !v)}
                        className="cursor-pointer underline hover:opacity-80"
                        style={{ color: "var(--prism-text-secondary)" }}
                      >
                        {draftShowRaw ? "收起预处理摘录" : "查看原始预处理摘录"}
                      </button>
                      <select
                        aria-label="改派草稿到其他节点"
                        value={activeReviewDraft.targetNodeId ?? ""}
                        onChange={(e) => {
                          const target = snapshot.nodes.find((n) => n.id === e.target.value);
                          if (!target) return;
                          void reassignDraft({
                            draft: activeReviewDraft,
                            nextWorkspacePath: workspacePath,
                            nextWorkspaceName: snapshot.config.name,
                            nextNodeId: target.id,
                            nextNodeTitle: target.title,
                          });
                        }}
                        className="prism-input h-6 max-w-[160px] px-1 text-[10px]"
                      >
                        {snapshot.nodes.map((n) => (
                          <option key={n.id} value={n.id}>
                            改派至：{n.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {draftShowRaw && (
                    <pre
                      className="font-mono-heading m-0 max-h-28 overflow-auto whitespace-pre-wrap break-words rounded-lg border p-2 text-[10px] leading-relaxed"
                      style={{
                        borderColor: "var(--prism-border-subtle)",
                        backgroundColor: "var(--prism-bg-code)",
                        color: "var(--prism-text-secondary)",
                      }}
                    >
                      {activeReviewDraft.extractedPreview}
                    </pre>
                  )}

                  {(draftSummaryText.trim() !== activeReviewDraft.proposedSummary.trim() ||
                    draftFactsText.trim() !==
                      activeReviewDraft.proposedPinnedFacts.join("\n").trim()) && (
                    <input
                      type="text"
                      value={draftFeedback}
                      onChange={(e) => setDraftFeedback(e.target.value)}
                      placeholder="可选：顺手记一句改稿原因给数字分身（如：别用缩写）"
                      className="prism-input h-7 px-2 text-[10.5px]"
                    />
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      disabled={draftBusy || !workspacePath || !draftSummaryText.trim()}
                      onClick={() => {
                        if (!workspacePath) return;
                        setDraftBusy(true);
                        void acceptDraft({
                          draftId: activeReviewDraft.id,
                          storageWorkspacePath:
                            activeReviewDraft.targetWorkspacePath ?? null,
                          targetWorkspacePath: workspacePath,
                          targetNodeId: activeNode.id,
                          finalSummary: draftSummaryText.trim(),
                          finalPinnedFacts: draftFactsText
                            .split(/\r?\n/)
                            .map((s) => s.trim())
                            .filter(Boolean),
                          finalStatus: activeReviewDraft.proposedStatus ?? null,
                          writeDoc: draftWriteDoc,
                          docTitle: activeReviewDraft.proposedDocTitle ?? null,
                          docMarkdown: activeReviewDraft.proposedDocMarkdown ?? null,
                          editFeedbackReason: draftFeedback.trim() || null,
                        }).finally(() => setDraftBusy(false));
                      }}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-[10.5px] font-semibold hover:opacity-92 disabled:opacity-45"
                      style={{
                        backgroundColor: "var(--prism-st-done-hex)",
                        color: "#091712",
                      }}
                    >
                      <span>{draftBusy ? "写入中..." : "采纳并覆盖旧口径"}</span>
                    </button>

                    {(activeReviewDraft.synthesisMode !== "ai" ||
                      activeReviewDraft.needsVision) && (
                      <button
                        type="button"
                        onClick={() => handoffDraftToOrcaChat(activeReviewDraft)}
                        className="inline-flex h-7 cursor-pointer items-center rounded-lg border px-2 text-[10.5px] hover:opacity-90"
                        style={{
                          borderColor: "var(--prism-border-default)",
                          backgroundColor: "var(--prism-bg-card)",
                          color: "var(--prism-text-primary)",
                        }}
                      >
                        发给 Orca 提炼
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setDraftRejectOpen((v) => !v)}
                      className="ml-auto cursor-pointer rounded-lg px-2 py-1 text-[10.5px] hover:opacity-90"
                      style={{ color: "var(--prism-st-blocked-fg)" }}
                    >
                      驳回
                    </button>
                  </div>

                  {draftRejectOpen && (
                    <div className="flex flex-col gap-1.5 rounded-lg border p-2" style={{ borderColor: "var(--prism-border-subtle)", backgroundColor: "var(--prism-bg-card)" }}>
                      <input
                        type="text"
                        value={draftRejectReason}
                        onChange={(e) => setDraftRejectReason(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            setDraftBusy(true);
                            void rejectDraft(activeReviewDraft, draftRejectReason).finally(
                              () => setDraftBusy(false)
                            );
                          }
                        }}
                        placeholder="可选：留一句驳回原因喂给习惯演化池"
                        className="prism-input h-7 px-2 text-[10.5px]"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDraftRejectOpen(false)}
                          className="cursor-pointer rounded px-2 py-0.5 text-[10px]"
                          style={{ color: "var(--prism-text-muted)" }}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={draftBusy}
                          onClick={() => {
                            setDraftBusy(true);
                            void rejectDraft(activeReviewDraft, draftRejectReason).finally(
                              () => setDraftBusy(false)
                            );
                          }}
                          className="cursor-pointer rounded border px-2 py-0.5 text-[10px] font-semibold"
                          style={{
                            borderColor: "var(--prism-st-blocked-bd)",
                            backgroundColor: "var(--prism-st-blocked-bg)",
                            color: "var(--prism-st-blocked-fg)",
                          }}
                        >
                          确认驳回
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 文件切换标签栏：单击切完整缩略预览，双击向右扩散放大 */}
          <div
            ref={artifactsRef}
            className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 py-2"
            style={{
              borderColor: "var(--prism-border-subtle)",
              backgroundColor: "var(--prism-bg-pill)",
            }}
          >
            {activeNode.artifacts.length === 0 ? (
              <span
                className="text-xs"
                style={{ color: "var(--prism-text-muted)" }}
              >
                该节点目录下暂无 .md / .sql / .py / .csv 等文档与脚本
              </span>
            ) : (
              activeNode.artifacts.map((art) => {
                const active = art.fileName === selectedArtifactFile;
                return (
                  <button
                    key={art.fileName}
                    type="button"
                    title="单击切换完整缩略预览，双击扩散放大"
                    onClick={() => void selectArtifact(activeNode.id, art.fileName)}
                    onDoubleClick={() => {
                      if (art.fileName === selectedArtifactFile) {
                        setStageExpanded(!stageExpanded);
                      } else {
                        void selectArtifact(activeNode.id, art.fileName);
                        setStageExpanded(true);
                      }
                    }}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors duration-150 hover:opacity-92"
                    style={{
                      borderColor: active
                        ? "var(--prism-accent-border)"
                        : "var(--prism-border-subtle)",
                      backgroundColor: active
                        ? "var(--prism-bg-card)"
                        : "transparent",
                      color: active
                        ? "var(--prism-text-primary)"
                        : "var(--prism-text-muted)",
                      fontWeight: active ? 600 : 400,
                      boxShadow: active ? "var(--prism-specular)" : "none",
                    }}
                  >
                    <ArtifactIcon type={art.type} />
                    <span className="font-mono-heading text-[11px]">
                      {art.fileName}
                    </span>
                    {art.sizeBytes !== undefined && (
                      <span className="text-[10px] opacity-65">
                        {formatBytes(art.sizeBytes)}
                      </span>
                    )}
                  </button>
                );
              })
            )}

            <button
              type="button"
              disabled={refreshing}
              aria-busy={refreshing}
              onClick={() => void reloadWorkspace(undefined, { manual: true })}
              title="重新扫描当前节点目录以加载最新文档与脚本"
              className="ml-auto inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 text-[10.5px] font-medium transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                borderColor: "var(--prism-border-default)",
                backgroundColor: "var(--prism-bg-card)",
                color: "var(--prism-text-secondary)",
              }}
            >
              <RefreshCw
                className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`}
                style={
                  refreshing ? { color: "var(--prism-st-done-hex)" } : undefined
                }
                aria-hidden="true"
              />
              <span>{refreshing ? "扫描中" : "重新扫描目录"}</span>
            </button>
          </div>

          {/* 文件两段式自适应缩放预览舞台 */}
          <div
            ref={stageWrapRef}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            {artifactLoading ? (
              <div
                className="flex h-36 items-center justify-center gap-2 text-xs"
                style={{ color: "var(--prism-text-muted)" }}
              >
                <Loader2
                  className="h-4 w-4 animate-spin"
                  style={{ color: "var(--prism-accent)" }}
                  aria-hidden="true"
                />
                <span>正在读取文件...</span>
              </div>
            ) : artifactError ? (
              <div
                className="m-4 rounded-lg border p-3 text-xs"
                style={{
                  borderColor: "var(--prism-st-blocked-bd)",
                  backgroundColor: "var(--prism-st-blocked-panel)",
                  color: "var(--prism-st-blocked-fg)",
                }}
              >
                读取文件失败：{artifactError}
              </div>
            ) : !artifactContent ? (
              <div
                className="m-4 flex h-40 flex-col items-center justify-center gap-2.5 rounded-lg border border-dashed px-4 text-center text-xs"
                style={{
                  borderColor: "var(--prism-border-default)",
                  color: "var(--prism-text-muted)",
                }}
              >
                <span>
                  在 nodes/{activeNode.id}/ 下新增 .md / .sql / .py / .csv 等文档与脚本后自动出现在此
                </span>
                <button
                  type="button"
                  disabled={refreshing}
                  aria-busy={refreshing}
                  onClick={() => void reloadWorkspace(undefined, { manual: true })}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  style={{
                    borderColor: "var(--prism-border-default)",
                    backgroundColor: "var(--prism-bg-card)",
                    color: "var(--prism-text-secondary)",
                  }}
                >
                  <RefreshCw
                    className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  <span>重新扫描目录</span>
                </button>
              </div>
            ) : (
              <ArtifactStagePreview
                artifactType={artifactContent.type}
                fileKey={`${artifactContent.nodeId}/${artifactContent.fileName}`}
                contentVersion={`${artifactContent.updatedAt}:${artifactContent.sizeBytes}`}
                mode={stageExpanded ? "expanded" : "thumbnail"}
                onRequestExpand={() => setStageExpanded(true)}
                onRequestCollapse={() => setStageExpanded(false)}
                onRefresh={() => void refreshCurrentArtifact()}
                refreshing={refreshing}
              >
                {artifactContent.truncated && (
                  <div
                    className="mb-3 rounded-md border px-2.5 py-1.5 text-[11px]"
                    style={{
                      borderColor: "var(--prism-warn-bd)",
                      backgroundColor: "var(--prism-warn-bg)",
                      color: "var(--prism-warn-fg)",
                    }}
                  >
                    文件大小超过 2 MB，已截断显示前 2 MB 内容。
                  </div>
                )}

                {artifactContent.type === "markdown" ? (
                  <MarkdownViewer content={artifactContent.content} />
                ) : artifactContent.type === "data_table" ? (
                  <CsvTableViewer
                    content={artifactContent.content}
                    fileName={artifactContent.fileName}
                    unboundedHeight={true}
                  />
                ) : (
                  <SqlCodeViewer
                    content={artifactContent.content}
                    language={
                      artifactContent.type === "sql"
                        ? "sql"
                        : artifactContent.type === "code"
                          ? "code"
                          : "other"
                    }
                    fileName={artifactContent.fileName}
                    unboundedHeight={true}
                  />
                )}
              </ArtifactStagePreview>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
