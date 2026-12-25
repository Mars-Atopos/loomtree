import { memo, useRef, useState } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import {
  ArrowRight,
  Edit3,
  FolderPlus,
  Plus,
  Trash2,
} from "lucide-react";
import {
  NODE_STATUS_META,
  type WorkflowNodeMeta,
  type WorkspacePhase,
} from "@/types/schema";
import { PrismRimOverlay } from "@/components/effects/PrismRimOverlay";
import { PHASE_CARD_WIDTH } from "@/utils/dagreLayout";
import { triggerMicroBounce } from "@/utils/springMotion";

export interface PhasePreviewItem {
  id: string;
  title: string;
  status: WorkflowNodeMeta["status"];
  stepCount: number;
}

export interface PhaseContainerNodeData extends Record<string, unknown> {
  phase: WorkspacePhase;
  totalNodes: number;
  doneNodes: number;
  frameworkCount: number;
  previewItems: PhasePreviewItem[];
  onEnterPhase: (phaseId: string) => void;
  onEditPhase: (phaseId: string) => void;
  onDeletePhase: (phaseId: string) => void;
  onAddNextPhase?: (phaseId: string) => void;
  onAddParallelPhase?: (phaseId: string) => void;
}

export type PhaseContainerFlowNode = Node<
  PhaseContainerNodeData,
  "phaseContainer"
>;

function PhaseContainerNodeComponent({
  data,
}: NodeProps<PhaseContainerFlowNode>) {
  const {
    phase,
    totalNodes,
    doneNodes,
    frameworkCount,
    previewItems,
    onEnterPhase,
    onEditPhase,
    onDeletePhase,
    onAddNextPhase,
    onAddParallelPhase,
  } = data;

  const cardRef = useRef<HTMLDivElement | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const visual = NODE_STATUS_META[phase.status] ?? NODE_STATUS_META.PLANNING;
  const pct = totalNodes > 0 ? Math.round((doneNodes / totalNodes) * 100) : 0;
  const extraCount = Math.max(0, frameworkCount - previewItems.length);
  const isEmpty = totalNodes === 0;

  return (
    <div
      style={{ width: `${PHASE_CARD_WIDTH}px` }}
      className="group relative"
    >
      <div
        ref={cardRef}
        role="button"
        tabIndex={0}
        aria-label={`进入阶段 ${phase.code} ${phase.title}`}
        onClick={() => {
          if (confirmDelete) return;
          triggerMicroBounce(cardRef.current);
          onEnterPhase(phase.id);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onEnterPhase(phase.id);
          }
        }}
        style={{
          backgroundColor: "var(--prism-bg-card)",
          borderColor: visual.bdVar,
          boxShadow: "var(--prism-specular), var(--prism-shadow-card)",
        }}
        className="relative cursor-pointer overflow-hidden rounded-2xl border-[1.5px] p-4 transition-transform duration-150 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <PrismRimOverlay borderRadius={16} radius={220} strokeWidth={1.2} />

      <Handle
        id="top"
        type="target"
        position={Position.Top}
        isConnectable={false}
        style={{
          width: 8,
          height: 8,
          border: "1.5px solid var(--prism-bg-canvas)",
          backgroundColor: visual.hexVar,
        }}
      />

      {/* 顶行：阶段编号徽章 + 状态 + 编辑/删除 */}
      <div className="relative z-10 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="font-mono-heading shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-bold tracking-wider"
            style={{
              borderColor: visual.bdVar,
              backgroundColor: visual.bgVar,
              color: visual.fgVar,
            }}
          >
            {phase.code}
          </span>
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
            style={{
              backgroundColor: "var(--prism-bg-pill)",
              color: visual.fgVar,
            }}
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: visual.hexVar }}
            />
            <span>{visual.label}</span>
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            title="编辑阶段信息与前置关系"
            aria-label={`编辑 ${phase.title}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onEditPhase(phase.id);
            }}
            className="nodrag nopan inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border transition-colors hover:opacity-90"
            style={{
              borderColor: "var(--prism-border-subtle)",
              backgroundColor: "var(--prism-bg-pill)",
              color: "var(--prism-text-muted)",
            }}
          >
            <Edit3 className="h-3 w-3" aria-hidden="true" />
          </button>

          {confirmDelete ? (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                setConfirmDelete(false);
                onDeletePhase(phase.id);
              }}
              title="仅删除此阶段大框，内部节点与文件全部无损保留"
              className="nodrag nopan inline-flex h-6 cursor-pointer items-center rounded-md border px-1.5 text-[10px] font-semibold"
              style={{
                borderColor: "var(--prism-st-blocked-bd)",
                backgroundColor: "var(--prism-st-blocked-bg)",
                color: "var(--prism-st-blocked-fg)",
              }}
            >
              确认移除
            </button>
          ) : (
            <button
              type="button"
              title="移除阶段大框（不删除节点文件）"
              aria-label={`移除 ${phase.title}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                setConfirmDelete(true);
                window.setTimeout(() => setConfirmDelete(false), 3200);
              }}
              className="nodrag nopan inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border transition-colors hover:opacity-90"
              style={{
                borderColor: "var(--prism-border-subtle)",
                backgroundColor: "var(--prism-bg-pill)",
                color: "var(--prism-text-muted)",
              }}
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* 标题与说明 */}
      <div className="relative z-10 mt-2.5">
        <h2
          className="m-0 truncate text-[14.5px] font-semibold leading-snug"
          style={{ color: "var(--prism-text-primary)" }}
        >
          {phase.title}
        </h2>
        {phase.summary.trim() && (
          <p
            className="m-0 mt-1 line-clamp-2 text-[11.5px] leading-relaxed"
            style={{ color: "var(--prism-text-muted)" }}
          >
            {phase.summary}
          </p>
        )}
      </div>

      {/* 虚线大内框：骨干节点骨架预览区 */}
      <div
        className="relative z-10 mt-3 flex min-h-[108px] flex-col justify-center gap-1.5 rounded-xl border border-dashed p-2.5"
        style={{
          borderColor: isEmpty ? "var(--prism-accent-border)" : "var(--prism-border-strong)",
          backgroundColor: "var(--prism-bg-input)",
        }}
      >
        {isEmpty ? (
          <div className="flex flex-col items-center justify-center gap-1.5 py-2 text-center">
            <FolderPlus
              className="h-5 w-5 opacity-70"
              style={{ color: "var(--prism-accent)" }}
              aria-hidden="true"
            />
            <span
              className="text-[11px] leading-snug"
              style={{ color: "var(--prism-text-muted)" }}
            >
              本阶段暂无节点 · 点击进入后手动新建首个节点
            </span>
          </div>
        ) : (
          <>
            {previewItems.map((item, idx) => {
              const st = NODE_STATUS_META[item.status] ?? NODE_STATUS_META.UNSTARTED;
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-2 rounded-lg border px-2 py-1 text-[11px]"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-card)",
                  }}
                >
                  <span
                    className="font-mono-heading shrink-0 text-[9.5px]"
                    style={{ color: "var(--prism-text-placeholder)" }}
                  >
                    {String(idx + 1).padStart(2, "0")}
                  </span>
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: st.hexVar }}
                  />
                  <span
                    className="min-w-0 flex-1 truncate"
                    style={{ color: "var(--prism-text-secondary)" }}
                  >
                    {item.title}
                  </span>
                  {item.stepCount > 0 && (
                    <span
                      className="font-mono-heading shrink-0 rounded px-1 text-[9.5px]"
                      style={{
                        backgroundColor: "var(--prism-bg-pill)",
                        color: "var(--prism-text-muted)",
                      }}
                    >
                      +{item.stepCount}步
                    </span>
                  )}
                </div>
              );
            })}
            {extraCount > 0 && (
              <div
                className="px-1 text-center font-mono-heading text-[10px]"
                style={{ color: "var(--prism-text-placeholder)" }}
              >
                + 其余 {extraCount} 个骨干节点
              </div>
            )}
          </>
        )}
      </div>

      {/* 底栏：进度条 + 进入本阶段按钮 */}
      <div className="relative z-10 mt-3 flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div
            className="h-1.5 flex-1 overflow-hidden rounded-full"
            style={{ backgroundColor: "var(--prism-bg-pill)" }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${pct}%`,
                backgroundColor: visual.hexVar,
              }}
            />
          </div>
          <span
            className="font-mono-heading shrink-0 text-[10.5px]"
            style={{ color: "var(--prism-text-muted)" }}
          >
            {isEmpty ? "待添加" : `${doneNodes}/${totalNodes}`}
          </span>
        </div>

        <span
          className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-transform group-hover:translate-x-0.5"
          style={{
            borderColor: "var(--prism-accent-border)",
            backgroundColor: "var(--prism-accent-soft)",
            color: "var(--prism-accent-text)",
          }}
        >
          <span>进入本阶段</span>
          <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </span>
      </div>

      <Handle
        id="bottom"
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        style={{
          width: 8,
          height: 8,
          border: "1.5px solid var(--prism-bg-canvas)",
          backgroundColor: visual.hexVar,
        }}
      />
      </div>

      {/* 底边悬停图形 +：在下方接续新建下一阶段 */}
      {onAddNextPhase && (
        <button
          type="button"
          title="在下方接续新建下一阶段"
          aria-label={`在 ${phase.title} 下方新建下一阶段`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onAddNextPhase(phase.id);
          }}
          className="nodrag nopan absolute -bottom-3.5 left-1/2 z-30 flex h-7 w-7 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full border opacity-0 shadow-md transition-all duration-150 hover:scale-110 hover:border-[var(--prism-accent)] hover:bg-[var(--prism-accent)] hover:text-[var(--prism-accent-fg)] group-hover:opacity-100 focus-visible:opacity-100"
          style={{
            borderColor: "var(--prism-accent-border)",
            backgroundColor: "var(--prism-bg-card)",
            color: "var(--prism-accent)",
          }}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}

      {/* 右边悬停图形 +：在右侧新建并行阶段 */}
      {onAddParallelPhase && (
        <button
          type="button"
          title="在右侧新建并行阶段"
          aria-label={`在 ${phase.title} 右侧新建并行阶段`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onAddParallelPhase(phase.id);
          }}
          className="nodrag nopan absolute -right-3.5 top-1/2 z-30 flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border opacity-0 shadow-md transition-all duration-150 hover:scale-110 hover:border-[var(--prism-accent)] hover:bg-[var(--prism-accent)] hover:text-[var(--prism-accent-fg)] group-hover:opacity-100 focus-visible:opacity-100"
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

export const PhaseContainerNode = memo(PhaseContainerNodeComponent);
