import { memo } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { Plus } from "lucide-react";
import { GHOST_PHASE_HEIGHT, GHOST_PHASE_WIDTH } from "@/utils/dagreLayout";

export interface AddPhaseGhostNodeData extends Record<string, unknown> {
  nextCode: string;
  onCreatePhase: () => void;
}

export type AddPhaseGhostFlowNode = Node<
  AddPhaseGhostNodeData,
  "addPhaseGhost"
>;

function AddPhaseGhostNodeComponent({
  data,
}: NodeProps<AddPhaseGhostFlowNode>) {
  const { nextCode, onCreatePhase } = data;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onCreatePhase();
      }}
      style={{
        width: `${GHOST_PHASE_WIDTH}px`,
        height: `${GHOST_PHASE_HEIGHT}px`,
        borderColor: "var(--prism-border-strong)",
        backgroundColor: "var(--prism-bg-input)",
      }}
      className="nodrag nopan group relative flex cursor-pointer items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-5 text-left transition-all duration-150 hover:border-[var(--prism-accent)] hover:bg-[var(--prism-accent-soft)] focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      <Handle
        id="top"
        type="target"
        position={Position.Top}
        isConnectable={false}
        style={{
          width: 7,
          height: 7,
          border: "1.5px solid var(--prism-bg-canvas)",
          backgroundColor: "var(--prism-text-muted)",
        }}
      />

      <span
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-transform duration-150 group-hover:scale-110"
        style={{
          borderColor: "var(--prism-accent-border)",
          backgroundColor: "var(--prism-accent-soft)",
          color: "var(--prism-accent)",
        }}
      >
        <Plus className="h-5 w-5" aria-hidden="true" />
      </span>

      <div className="min-w-0">
        <div
          className="text-sm font-semibold"
          style={{ color: "var(--prism-text-primary)" }}
        >
          添加新阶段
        </div>
        <div
          className="mt-0.5 text-[11px]"
          style={{ color: "var(--prism-text-muted)" }}
        >
          <span className="font-mono-heading mr-1">{nextCode}</span>· 点击新建下一期大框
        </div>
      </div>
    </button>
  );
}

export const AddPhaseGhostNode = memo(AddPhaseGhostNodeComponent);
