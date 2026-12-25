import { memo, useRef } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { BookOpen, Compass, Layers, Plus } from "lucide-react";
import { PrismRimOverlay } from "@/components/effects/PrismRimOverlay";
import { HERO_CARD_WIDTH } from "@/utils/dagreLayout";
import { triggerMicroBounce } from "@/utils/springMotion";

export interface ProjectHeroStats {
  phaseCount: number;
  nodeCount: number;
  doneCount: number;
  inProgressCount: number;
  blockedCount: number;
  planningCount: number;
}

export interface ProjectHeroNodeData extends Record<string, unknown> {
  name: string;
  goal: string;
  stats: ProjectHeroStats;
  hasOverviewDoc: boolean;
  editable: boolean;
  onOpenOverview?: () => void;
  onCreatePhase?: () => void;
}

export type ProjectHeroFlowNode = Node<ProjectHeroNodeData, "projectHero">;

function ProjectHeroNodeComponent({ data }: NodeProps<ProjectHeroFlowNode>) {
  const { name, goal, stats, hasOverviewDoc, editable, onOpenOverview, onCreatePhase } =
    data;
  const cardRef = useRef<HTMLDivElement | null>(null);
  const progressPct =
    stats.nodeCount > 0
      ? Math.round((stats.doneCount / stats.nodeCount) * 100)
      : 0;

  return (
    <div
      ref={cardRef}
      style={{
        width: `${HERO_CARD_WIDTH}px`,
        background:
          "linear-gradient(155deg, var(--prism-accent-soft) 0%, var(--prism-bg-card) 38%, var(--prism-bg-card) 100%)",
        borderColor: "var(--prism-accent-border)",
        boxShadow:
          "var(--prism-specular), 0 18px 44px -18px var(--prism-accent-glow, rgba(59, 130, 246, 0.35)), var(--prism-shadow-popover)",
      }}
      className="group relative overflow-hidden rounded-2xl border-[1.5px] px-5 pb-4 pt-5"
    >
      {/* 顶部强调色光谱光带 */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[3px]"
        style={{
          background:
            "linear-gradient(90deg, var(--prism-accent) 0%, var(--prism-st-done-hex) 52%, var(--prism-accent) 100%)",
        }}
      />

      <PrismRimOverlay borderRadius={16} radius={280} strokeWidth={1.35} />

      {/* 顶行：PROJECT 徽章 + 汇总计数 + 快捷按钮 */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono-heading text-[10px] font-bold tracking-wider"
            style={{
              borderColor: "var(--prism-accent-border)",
              backgroundColor: "var(--prism-accent-soft)",
              color: "var(--prism-accent-text)",
            }}
          >
            <Compass className="h-3 w-3" aria-hidden="true" />
            <span>PROJECT</span>
          </span>
          <span
            className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px]"
            style={{
              borderColor: "var(--prism-border-subtle)",
              backgroundColor: "var(--prism-bg-pill)",
              color: "var(--prism-text-secondary)",
            }}
          >
            <Layers className="h-3 w-3" aria-hidden="true" />
            <span className="font-mono-heading">
              {stats.phaseCount} 阶段 · {stats.nodeCount} 节点
            </span>
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {hasOverviewDoc && onOpenOverview && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                triggerMicroBounce(cardRef.current);
                onOpenOverview();
              }}
              className="nodrag nopan inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border px-2 text-[10.5px] font-medium transition-colors hover:opacity-90"
              style={{
                borderColor: "var(--prism-border-default)",
                backgroundColor: "var(--prism-bg-pill)",
                color: "var(--prism-text-primary)",
              }}
            >
              <BookOpen className="h-3 w-3" aria-hidden="true" />
              <span>总纲</span>
            </button>
          )}
          {onCreatePhase && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onCreatePhase();
              }}
              title="新增自定义阶段大框（三期、四期…）"
              className="nodrag nopan inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[10.5px] font-semibold transition-opacity hover:opacity-92"
              style={{
                backgroundColor: editable
                  ? "var(--prism-accent)"
                  : "var(--prism-accent-soft)",
                color: editable
                  ? "var(--prism-accent-fg)"
                  : "var(--prism-accent-text)",
                border: editable ? "none" : "1px solid var(--prism-accent-border)",
              }}
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
              <span>新建阶段</span>
            </button>
          )}
        </div>
      </div>

      {/* 中部：项目主标题与核心目标 */}
      <div className="relative z-10 mt-3">
        <h1
          className="m-0 text-[17px] font-bold leading-snug tracking-tight"
          style={{ color: "var(--prism-text-primary)" }}
        >
          {name}
        </h1>
        {goal.trim() && (
          <p
            className="m-0 mt-1.5 line-clamp-2 text-[12px] leading-relaxed"
            style={{ color: "var(--prism-text-secondary)" }}
          >
            {goal}
          </p>
        )}
      </div>

      {/* 底部：整体进度条与状态汇总 */}
      <div className="relative z-10 mt-3.5 flex items-center gap-3">
        <div
          className="h-1.5 flex-1 overflow-hidden rounded-full"
          style={{ backgroundColor: "var(--prism-bg-pill)" }}
        >
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{
              width: `${progressPct}%`,
              background:
                "linear-gradient(90deg, var(--prism-accent) 0%, var(--prism-st-done-hex) 100%)",
            }}
          />
        </div>
        <div
          className="font-mono-heading flex shrink-0 items-center gap-2 text-[10.5px]"
          style={{ color: "var(--prism-text-muted)" }}
        >
          <span
            className="font-semibold"
            style={{ color: "var(--prism-st-done-fg)" }}
          >
            {stats.doneCount}/{stats.nodeCount} 完成 ({progressPct}%)
          </span>
          {stats.inProgressCount > 0 && (
            <span style={{ color: "var(--prism-st-progress-fg)" }}>
              · 进行 {stats.inProgressCount}
            </span>
          )}
          {stats.blockedCount > 0 && (
            <span style={{ color: "var(--prism-st-blocked-fg)" }}>
              · 阻塞 {stats.blockedCount}
            </span>
          )}
        </div>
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
          backgroundColor: "var(--prism-accent)",
        }}
      />
    </div>
  );
}

export const ProjectHeroNode = memo(ProjectHeroNodeComponent);
