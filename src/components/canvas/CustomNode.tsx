import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import {
  AlertOctagon,
  Ban,
  CheckCircle2,
  ChevronRight,
  CircleDashed,
  Compass,
  Database,
  FileCode2,
  FileText,
  Layers,
  PanelLeftOpen,
  Pin,
  PlayCircle,
  Plus,
  Sparkles,
  Unlink2,
} from "lucide-react";
import { NODE_STATUS_META, type NodeStatus, type WorkflowNodeMeta } from "@/types/schema";
import { PrismRimOverlay } from "@/components/effects/PrismRimOverlay";
import {
  animateStepPopIn,
  animateStepPopOut,
  spawnOpticalRipple,
  triggerMicroBounce,
} from "@/utils/springMotion";

export interface WorkflowNodeData extends Record<string, unknown> {
  meta: WorkflowNodeMeta;
  dimmed: boolean;
  role: "framework" | "step";
  depth: number;
  stepCount: number;
  stepStatuses?: NodeStatus[];
  stepsExpanded?: boolean;
  stepOrderIndex?: number;
  isMergedChild?: boolean;
  nestedStepCount?: number;
  nestedExpanded?: boolean;
  popOrigin?: { dx: number; dy: number; index: number; total: number };
  exiting?: boolean;
  dropHintKind?: "move" | "merge" | "merge_cross" | null;
  pendingDraftCount?: number;
  recentlyAdopted?: boolean;
  editable?: boolean;
  autoFocusRename?: boolean;
  hostId?: string;
  onToggleSteps?: (hostId: string, additive?: boolean) => void;
  onToggleNestedSteps?: (stepId: string) => void;
  onOpenDetails?: (nodeId: string) => void;
  onOpenDraftReview?: (nodeId: string) => void;
  onUnmergeSingle?: (hostId: string, childId: string) => void;
  onRenameTitle?: (nodeId: string, nextTitle: string) => Promise<boolean> | void;
  onConsumeAutoRename?: () => void;
  onQuickAddBelow?: (meta: WorkflowNodeMeta) => void;
  onQuickAddRight?: (meta: WorkflowNodeMeta) => void;
}

export type WorkflowFlowNode = Node<WorkflowNodeData, "workflowNode">;

function StatusIcon({ status }: { status: NodeStatus }) {
  const cls = "h-3.5 w-3.5 shrink-0";
  const color = NODE_STATUS_META[status]?.hexVar ?? "var(--prism-st-unstarted-hex)";
  switch (status) {
    case "DONE":
      return <CheckCircle2 className={cls} style={{ color }} aria-hidden="true" />;
    case "IN_PROGRESS":
      return <PlayCircle className={cls} style={{ color }} aria-hidden="true" />;
    case "BLOCKED":
      return <AlertOctagon className={cls} style={{ color }} aria-hidden="true" />;
    case "PLANNING":
      return <Compass className={cls} style={{ color }} aria-hidden="true" />;
    case "FALSIFIED":
      return <Ban className={cls} style={{ color }} aria-hidden="true" />;
    default:
      return <CircleDashed className={cls} style={{ color }} aria-hidden="true" />;
  }
}

function CustomNodeComponent({ data, selected }: NodeProps<WorkflowFlowNode>) {
  const {
    meta,
    dimmed,
    role,
    stepCount,
    stepStatuses = [],
    stepsExpanded = false,
    stepOrderIndex = 1,
    isMergedChild = false,
    nestedStepCount = 0,
    nestedExpanded = false,
    popOrigin,
    exiting = false,
    dropHintKind = null,
    pendingDraftCount = 0,
    recentlyAdopted = false,
    editable = false,
    autoFocusRename = false,
    hostId,
    onToggleSteps,
    onToggleNestedSteps,
    onOpenDetails,
    onOpenDraftReview,
    onUnmergeSingle,
    onRenameTitle,
    onConsumeAutoRename,
    onQuickAddBelow,
    onQuickAddRight,
  } = data;

  const visual = NODE_STATUS_META[meta.status] ?? NODE_STATUS_META.UNSTARTED;
  const isBlocked = meta.status === "BLOCKED";
  const isFalsified = meta.status === "FALSIFIED";
  const isStep = role === "step";
  const cardRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const cancelRenameRef = useRef(false);
  const popOutPlayedRef = useRef(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(meta.title);

  useEffect(() => {
    if (!editingTitle) {
      setDraftTitle(meta.title);
    }
  }, [editingTitle, meta.title]);

  useEffect(() => {
    if (!autoFocusRename) return;
    cancelRenameRef.current = false;
    setDraftTitle(meta.title);
    setEditingTitle(true);
    onConsumeAutoRename?.();
  }, [autoFocusRename, meta.title, onConsumeAutoRename]);

  useEffect(() => {
    if (!editingTitle) return;
    const frame = window.requestAnimationFrame(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editingTitle]);

  const commitRename = () => {
    if (cancelRenameRef.current) {
      cancelRenameRef.current = false;
      setEditingTitle(false);
      setDraftTitle(meta.title);
      return;
    }
    const trimmed = draftTitle.trim();
    setEditingTitle(false);
    if (!trimmed || trimmed === meta.title) {
      setDraftTitle(meta.title);
      return;
    }
    void onRenameTitle?.(meta.id, trimmed);
  };

  // 步骤卡片挂载弹出 & 退场加速收拢（240Hz 弹簧，可随时打断）
  useLayoutEffect(() => {
    if (!isStep || !cardRef.current || !popOrigin) return;
    if (exiting) {
      animateStepPopIn(cardRef.current, {
        originDx: popOrigin.dx,
        originDy: popOrigin.dy,
        reverseIndex: Math.max(0, popOrigin.total - 1 - popOrigin.index),
      });
      popOutPlayedRef.current = false;
      return;
    }
    if (!popOutPlayedRef.current) {
      popOutPlayedRef.current = true;
      animateStepPopOut(cardRef.current, {
        originDx: popOrigin.dx,
        originDy: popOrigin.dy,
        index: popOrigin.index,
      });
    }
  }, [exiting, isStep, popOrigin]);

  const sqlCount = meta.artifacts.filter((a) => a.type === "sql").length;
  const mdCount = meta.artifacts.filter((a) => a.type === "markdown").length;
  const tableCount = meta.artifacts.filter((a) => a.type === "data_table").length;

  const isDropActive = Boolean(dropHintKind);
  const isDropMerge = dropHintKind === "merge" || dropHintKind === "merge_cross";
  const dropAccentVar = isDropMerge
    ? "var(--prism-st-progress-hex)"
    : "var(--prism-accent)";

  const borderColor = isDropActive
    ? dropAccentVar
    : selected
      ? "var(--prism-accent)"
      : stepsExpanded && !isStep
        ? "var(--prism-accent-border)"
        : visual.bdVar;

  const boxShadow = isDropActive
    ? `0 0 0 2px ${dropAccentVar}, 0 0 28px var(--prism-ring-soft), var(--prism-shadow-card)`
    : selected
      ? "0 0 0 1px var(--prism-accent), 0 0 22px var(--prism-ring-soft), var(--prism-shadow-card)"
      : stepsExpanded && !isStep
        ? "0 0 0 1px var(--prism-accent-border), var(--prism-specular), var(--prism-shadow-card)"
        : "var(--prism-specular), var(--prism-shadow-card)";

  const dropBadgeLabel =
    dropHintKind === "move"
      ? "松手移入此节点"
      : dropHintKind === "merge"
        ? "松手原地合并"
        : dropHintKind === "merge_cross"
          ? "松手确认跨节点合并"
          : "";

  return (
    <div
      ref={cardRef}
      onPointerDown={(e) => {
        if (e.button === 0 && !editingTitle) {
          triggerMicroBounce(e.currentTarget);
          spawnOpticalRipple(e.currentTarget, e.clientX, e.clientY);
        }
      }}
      className={[
        "prism-surface group relative rounded-xl border text-left transition-colors duration-150",
        editable && !editingTitle ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        isStep ? "w-[276px]" : "w-[288px]",
        !isStep && stepCount > 0 ? "loom-node-stack-hint" : "",
        isStep && nestedStepCount > 0 ? "loom-node-stack-hint" : "",
        isFalsified ? "border-dashed opacity-72 hover:opacity-95" : "",
        isBlocked ? "node-blocked-pulse" : "",
        recentlyAdopted ? "loom-node-adopted-flash" : "",
        dimmed ? "opacity-25" : "",
        exiting ? "pointer-events-none" : "",
      ].join(" ")}
      style={{
        borderColor,
        backgroundColor: selected
          ? "var(--prism-bg-card-active)"
          : "var(--prism-bg-card)",
        boxShadow,
      }}
    >
      {/* 仅在当前选中或吸附目标节点启用单实例棱镜流光描边 */}
      <PrismRimOverlay
        active={Boolean(selected || isDropActive)}
        borderRadius={12}
        radius={170}
      />

      {/* 左侧状态色条 */}
      <div
        className="absolute bottom-2.5 left-0 top-2.5 w-1 rounded-r-full"
        style={{ backgroundColor: visual.hexVar }}
      />

      {/* 双轴四向连接点：top/bottom 走竖向主干树，left/right 走横向右侧步骤弹出 */}
      <Handle
        id="top"
        type="target"
        position={Position.Top}
        className={isStep ? "!h-1 !w-1 !border-0 !opacity-0" : "!h-2 !w-2 !border-2"}
        style={{
          borderColor: "var(--prism-bg-canvas)",
          backgroundColor: "var(--prism-text-muted)",
        }}
      />
      <Handle
        id="left"
        type="target"
        position={Position.Left}
        className={isStep ? "!h-2 !w-2 !border-2" : "!h-1 !w-1 !border-0 !opacity-0"}
        style={{
          borderColor: "var(--prism-bg-canvas)",
          backgroundColor: "var(--prism-accent)",
        }}
      />

      <div className={`relative z-10 flex flex-col ${isStep ? "gap-1.5 px-3 py-2" : "gap-2 px-3.5 py-2.5"}`}>
        {/* 顶行：状态 / 步骤序号 + 合并徽标 + 节点 ID / 详情图标 */}
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1">
            {isStep && (
              <span
                className="font-mono-heading rounded px-1 py-0.5 text-[9.5px] font-semibold"
                style={{
                  backgroundColor: "var(--prism-bg-pill)",
                  color: "var(--prism-text-muted)",
                }}
              >
                {String(stepOrderIndex).padStart(2, "0")}
              </span>
            )}
            <span
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium"
              style={{
                backgroundColor: visual.bgVar,
                color: visual.fgVar,
              }}
            >
              <StatusIcon status={meta.status} />
              <span>{isStep ? visual.shortLabel : visual.label}</span>
            </span>
            {!isStep && meta.isMergedGroup && (
              <span
                title={`已合并归档 ${meta.mergedChildIds.length} 个分支`}
                className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-mono-heading text-[10px] font-medium"
                style={{
                  backgroundColor: "var(--prism-st-done-bg)",
                  color: "var(--prism-st-done-fg)",
                }}
              >
                <Layers className="h-2.5 w-2.5" aria-hidden="true" />
                <span>+{meta.mergedChildIds.length}</span>
              </span>
            )}
            {isStep && isMergedChild && (
              <span
                title="此步骤通过合并归档收在当前宿主下"
                className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[9.5px] font-medium"
                style={{
                  backgroundColor: "var(--prism-st-done-bg)",
                  color: "var(--prism-st-done-fg)",
                }}
              >
                <Layers className="h-2.5 w-2.5" aria-hidden="true" />
                <span>已合并</span>
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {pendingDraftCount > 0 && (
              <button
                type="button"
                title={`有 ${pendingDraftCount} 份待审合稿，点击打开审稿`}
                aria-label={`查看待审合稿（${pendingDraftCount} 份）`}
                onClick={(e) => {
                  e.stopPropagation();
                  (onOpenDraftReview ?? onOpenDetails)?.(meta.id);
                }}
                className="nodrag nopan loom-draft-badge-pulse inline-flex h-5 cursor-pointer items-center gap-0.5 rounded-full border px-1.5 text-[9.5px] font-semibold"
                style={{
                  borderColor: "var(--prism-accent-border)",
                  backgroundColor: "var(--prism-accent-soft)",
                  color: "var(--prism-accent-text)",
                }}
              >
                <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                <span>{pendingDraftCount} 份合稿</span>
              </button>
            )}
            {editable && isStep && isMergedChild && hostId && onUnmergeSingle ? (
              <button
                type="button"
                title="从合并组拆出为独立节点"
                aria-label="拆出步骤节点"
                onClick={(e) => {
                  e.stopPropagation();
                  onUnmergeSingle(hostId, meta.id);
                }}
                className="nodrag nopan inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded opacity-0 transition-opacity hover:bg-[var(--prism-bg-hover)] group-hover:opacity-100 focus-visible:opacity-100"
                style={{ color: "var(--prism-text-muted)" }}
              >
                <Unlink2 className="h-3 w-3" aria-hidden="true" />
              </button>
            ) : !isStep ? (
              <>
                {onOpenDetails && (
                  <button
                    type="button"
                    title={`打开左侧详情与文件抽屉 (${meta.id})`}
                    aria-label="打开节点详情"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenDetails(meta.id);
                    }}
                    className="nodrag nopan inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded transition-colors hover:bg-[var(--prism-bg-hover)]"
                    style={{ color: "var(--prism-text-muted)" }}
                  >
                    <PanelLeftOpen className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </>
            ) : null}
          </div>
        </div>

        {/* 标题（双击直接原地重命名，回车或失焦保存，Esc 取消） */}
        {editingTitle ? (
          <input
            ref={titleInputRef}
            type="text"
            value={draftTitle}
            aria-label="重命名节点标题"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onChange={(e) => setDraftTitle(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") {
                e.preventDefault();
                cancelRenameRef.current = false;
                titleInputRef.current?.blur();
              } else if (e.key === "Escape") {
                e.preventDefault();
                cancelRenameRef.current = true;
                titleInputRef.current?.blur();
              }
            }}
            className={`nodrag nopan prism-input w-full px-2 py-1 font-semibold leading-snug ${
              isStep ? "text-[12px]" : "text-[13px]"
            }`}
          />
        ) : (
          <div
            title="双击标题直接重命名"
            onDoubleClick={(e) => {
              e.stopPropagation();
              cancelRenameRef.current = false;
              setDraftTitle(meta.title);
              setEditingTitle(true);
            }}
            className={`line-clamp-2 cursor-text font-semibold leading-snug ${
              isStep ? "text-[12px]" : "text-[13px]"
            } ${isFalsified ? "line-through" : ""}`}
            style={{
              color: isFalsified
                ? "var(--prism-text-muted)"
                : "var(--prism-text-primary)",
            }}
          >
            {meta.title}
          </div>
        )}

        {/* 阻塞原因或摘要 */}
        {!isStep &&
          (isBlocked && meta.blockerReason ? (
            <div
              className="line-clamp-2 rounded-md border px-2 py-1 text-[11px] leading-relaxed"
              style={{
                borderColor: "var(--prism-st-blocked-bd)",
                backgroundColor: "var(--prism-st-blocked-panel)",
                color: "var(--prism-st-blocked-fg)",
              }}
            >
              {meta.blockerReason}
            </div>
          ) : meta.distilledSummary ? (
            <p
              className="m-0 line-clamp-2 text-[11px] leading-relaxed"
              style={{ color: "var(--prism-text-secondary)" }}
            >
              {meta.distilledSummary}
            </p>
          ) : (
            <p
              className="m-0 text-[11px] italic"
              style={{ color: "var(--prism-text-placeholder)" }}
            >
              {editable ? "暂无说明，右键或双击可编辑" : "暂无说明"}
            </p>
          ))}

        {/* 底行：产物计数 + 钉选 / 右侧步骤收纳胶囊 */}
        <div
          className="flex items-center justify-between gap-2 border-t pt-1.5 text-[10.5px]"
          style={{
            borderColor: "var(--prism-border-subtle)",
            color: "var(--prism-text-muted)",
          }}
        >
          <div className="flex items-center gap-2 font-mono-heading">
            <span className="inline-flex items-center gap-0.5" title="Markdown 文档数">
              <FileText className="h-3 w-3" aria-hidden="true" />
              {mdCount}
            </span>
            <span
              className="inline-flex items-center gap-0.5"
              style={sqlCount > 0 ? { color: "var(--prism-st-progress-fg)" } : undefined}
              title="SQL 脚本数"
            >
              <FileCode2 className="h-3 w-3" aria-hidden="true" />
              {sqlCount}
            </span>
            <span
              className="inline-flex items-center gap-0.5"
              style={tableCount > 0 ? { color: "var(--prism-accent-text)" } : undefined}
              title="数据表召回结果数"
            >
              <Database className="h-3 w-3" aria-hidden="true" />
              {tableCount}
            </span>
            {!isStep && meta.pinnedFacts.length > 0 && (
              <span
                title={`已钉选 ${meta.pinnedFacts.length} 条事实`}
                className="inline-flex items-center gap-0.5"
                style={{ color: "var(--prism-st-done-hex)" }}
              >
                <Pin className="h-3 w-3" aria-hidden="true" />
                {meta.pinnedFacts.length}
              </span>
            )}
          </div>

          {!isStep && stepCount > 0 && onToggleSteps ? (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onToggleSteps(meta.id, e.shiftKey);
              }}
              aria-expanded={stepsExpanded}
              title={stepsExpanded ? "收起右侧步骤节点" : "在画布右侧弹出步骤节点"}
              className="nodrag nopan inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors hover:opacity-92"
              style={{
                borderColor: stepsExpanded
                  ? "var(--prism-accent)"
                  : "var(--prism-accent-border)",
                backgroundColor: stepsExpanded
                  ? "var(--prism-accent)"
                  : "var(--prism-accent-soft)",
                color: stepsExpanded
                  ? "var(--prism-accent-fg)"
                  : "var(--prism-accent-text)",
              }}
            >
              {!stepsExpanded && stepStatuses.length > 0 && (
                <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                  {stepStatuses.slice(0, 4).map((st, idx) => (
                    <span
                      key={`${st}-${idx}`}
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: NODE_STATUS_META[st]?.hexVar }}
                    />
                  ))}
                </span>
              )}
              <span>{stepsExpanded ? `收起 ${stepCount}` : `${stepCount} 步`}</span>
              <ChevronRight
                className="h-3 w-3 transition-transform duration-200"
                style={{
                  transform: stepsExpanded ? "rotate(180deg)" : "rotate(0deg)",
                }}
                aria-hidden="true"
              />
            </button>
          ) : isStep && nestedStepCount > 0 && onToggleNestedSteps ? (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onToggleNestedSteps(meta.id);
              }}
              aria-expanded={nestedExpanded}
              title={nestedExpanded ? "收起已合并步骤" : "向右展开已合并的子步骤"}
              className="nodrag nopan inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 font-mono-heading text-[10px] font-medium transition-colors hover:opacity-92"
              style={{
                borderColor: nestedExpanded
                  ? "var(--prism-accent)"
                  : "var(--prism-st-done-bd)",
                backgroundColor: nestedExpanded
                  ? "var(--prism-accent)"
                  : "var(--prism-st-done-bg)",
                color: nestedExpanded
                  ? "var(--prism-accent-fg)"
                  : "var(--prism-st-done-fg)",
              }}
            >
              <Layers className="h-2.5 w-2.5" aria-hidden="true" />
              <span>{nestedExpanded ? `收起 ${nestedStepCount}` : `+${nestedStepCount}`}</span>
              <ChevronRight
                className="h-2.5 w-2.5 transition-transform duration-200"
                style={{
                  transform: nestedExpanded ? "rotate(180deg)" : "rotate(0deg)",
                }}
                aria-hidden="true"
              />
            </button>
          ) : null}
        </div>
      </div>

      {/* 拖拽归属 / 合并吸附角标 */}
      {isDropActive && (
        <div
          className="pointer-events-none absolute -top-2.5 right-3 z-20 rounded-full px-2 py-0.5 text-[10px] font-semibold"
          style={{
            backgroundColor: dropAccentVar,
            color: isDropMerge ? "#11100e" : "var(--prism-accent-fg)",
          }}
        >
          {dropBadgeLabel}
        </div>
      )}

      <Handle
        id="bottom"
        type="source"
        position={Position.Bottom}
        className={isStep ? "!h-1 !w-1 !border-0 !opacity-0" : "!h-2 !w-2 !border-2"}
        style={{
          borderColor: "var(--prism-bg-canvas)",
          backgroundColor: "var(--prism-text-muted)",
        }}
      />
      <Handle
        id="right"
        type="source"
        position={Position.Right}
        className={
          !isStep && stepCount > 0
            ? "!h-2 !w-2 !border-2"
            : isStep
              ? "!h-1.5 !w-1.5 !border-0 !opacity-50"
              : "!h-1 !w-1 !border-0 !opacity-0"
        }
        style={{
          borderColor: "var(--prism-bg-canvas)",
          backgroundColor: stepsExpanded
            ? "var(--prism-accent)"
            : "var(--prism-text-muted)",
        }}
      />

      {/* 编辑模式下节点边缘悬停图形 + 快捷按钮 */}
      {editable && !editingTitle && !exiting && onQuickAddBelow && (
        <button
          type="button"
          title={isStep ? "在同组下方新增步骤" : "向下新建后续节点（自动连前置线）"}
          aria-label={isStep ? `在 ${meta.title} 下方新增步骤` : `在 ${meta.title} 下方新建节点`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onQuickAddBelow(meta);
          }}
          className="nodrag nopan absolute -bottom-3.5 left-1/2 z-30 flex h-6 w-6 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full border opacity-0 shadow-md transition-all duration-150 hover:scale-110 hover:border-[var(--prism-accent)] hover:bg-[var(--prism-accent)] hover:text-[var(--prism-accent-fg)] group-hover:opacity-100 focus-visible:opacity-100"
          style={{
            borderColor: "var(--prism-accent-border)",
            backgroundColor: "var(--prism-bg-card)",
            color: "var(--prism-accent)",
          }}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
      {editable && !editingTitle && !exiting && !isStep && onQuickAddRight && (
        <button
          type="button"
          title="向右新建步骤子节点"
          aria-label={`在 ${meta.title} 右侧新建步骤子节点`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onQuickAddRight(meta);
          }}
          className="nodrag nopan absolute -right-3.5 top-1/2 z-30 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border opacity-0 shadow-md transition-all duration-150 hover:scale-110 hover:border-[var(--prism-accent)] hover:bg-[var(--prism-accent)] hover:text-[var(--prism-accent-fg)] group-hover:opacity-100 focus-visible:opacity-100"
          style={{
            borderColor: "var(--prism-accent-border)",
            backgroundColor: "var(--prism-bg-card)",
            color: "var(--prism-accent)",
          }}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export const CustomNode = memo(CustomNodeComponent);
