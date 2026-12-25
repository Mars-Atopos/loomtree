import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, FilePlus2, X } from "lucide-react";
import {
  ALL_NODE_STATUSES,
  NODE_STATUS_META,
  type NodeStatus,
} from "@/types/schema";
import { useWorkspaceStore } from "@/store/useWorkspaceStore";
import { PrismRimOverlay } from "@/components/effects/PrismRimOverlay";
import { springAnimate } from "@/utils/springMotion";

export function NodeEditorModal() {
  const nodeModal = useWorkspaceStore((s) => s.nodeModal);
  const snapshot = useWorkspaceStore((s) => s.snapshot);
  const activePhaseId = useWorkspaceStore((s) => s.activePhaseId);
  const closeNodeModal = useWorkspaceStore((s) => s.closeNodeModal);
  const createNode = useWorkspaceStore((s) => s.createNode);
  const updateNode = useWorkspaceStore((s) => s.updateNode);

  const phases = snapshot?.config.phases ?? [];
  const overviewNodeId = snapshot?.config.overviewNodeId;
  const isEdit = nodeModal.mode === "edit";
  const editingNode =
    isEdit && nodeModal.nodeId
      ? snapshot?.nodes.find((n) => n.id === nodeModal.nodeId) ?? null
      : null;

  const [title, setTitle] = useState("");
  const [nodeId, setNodeId] = useState("");
  const [status, setStatus] = useState<NodeStatus>("PLANNING");
  const [phaseId, setPhaseId] = useState<string>("");
  const [parentId, setParentId] = useState<string>("");
  const [upstreamIds, setUpstreamIds] = useState<string[]>([]);
  const [distilledSummary, setDistilledSummary] = useState("");
  const [blockerReason, setBlockerReason] = useState("");
  const [initDocName, setInitDocName] = useState("");
  const [initDocContent, setInitDocContent] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [showAdvancedId, setShowAdvancedId] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!nodeModal.open) return;

    openerRef.current = document.activeElement as HTMLElement | null;
    setLocalError(null);
    setShowAdvancedId(false);
    setSubmitting(false);

    if (isEdit && editingNode) {
      setTitle(editingNode.title);
      setNodeId(editingNode.id);
      setStatus(editingNode.status);
      setPhaseId(editingNode.phaseId ?? "");
      setParentId(editingNode.parentId ?? "");
      setUpstreamIds(editingNode.upstreamIds);
      setDistilledSummary(editingNode.distilledSummary);
      setBlockerReason(editingNode.blockerReason ?? "");
      setInitDocName("");
      setInitDocContent("");
    } else {
      setTitle("");
      setNodeId("");
      setStatus("PLANNING");
      setPhaseId(
        nodeModal.defaultPhaseId ?? activePhaseId ?? phases[0]?.id ?? ""
      );
      setParentId(nodeModal.defaultParentId ?? "");
      setUpstreamIds(
        nodeModal.defaultUpstreamIds !== undefined
          ? nodeModal.defaultUpstreamIds
          : nodeModal.defaultParentId
            ? [nodeModal.defaultParentId]
            : []
      );
      setDistilledSummary("");
      setBlockerReason("");
      setInitDocName("");
      setInitDocContent("");
    }

    const frame = window.requestAnimationFrame(() => {
      titleInputRef.current?.focus();
      springAnimate(
        dialogRef.current,
        [
          { opacity: 0, transform: "translate3d(0, 10px, 0) scale(0.96)" },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        ],
        { preset: "snappy", slot: "modal-enter" }
      );
    });

    return () => {
      window.cancelAnimationFrame(frame);
      if (openerRef.current && document.body.contains(openerRef.current)) {
        openerRef.current.focus();
      }
    };
  }, [
    activePhaseId,
    editingNode,
    isEdit,
    nodeModal.defaultParentId,
    nodeModal.defaultPhaseId,
    nodeModal.defaultUpstreamIds,
    nodeModal.open,
    phases.length,
  ]);

  // 模态对话框焦点陷阱与 Esc 关闭
  useEffect(() => {
    if (!nodeModal.open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeNodeModal();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;

      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex='-1'])"
        )
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeNodeModal, nodeModal.open]);

  if (!nodeModal.open) return null;

  const candidateNodes = (snapshot?.nodes ?? []).filter((n) => {
    if (isEdit && editingNode && n.id === editingNode.id) return false;
    if (phases.length > 0 && n.id === overviewNodeId) return false;
    if (phases.length > 0 && phaseId && n.phaseId && n.phaseId !== phaseId) {
      return false;
    }
    return true;
  });

  const toggleUpstream = (id: string) => {
    setUpstreamIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setLocalError("请输入节点标题");
      titleInputRef.current?.focus();
      return;
    }

    if (!isEdit && nodeId.trim() && !/^[A-Za-z0-9_-]+$/.test(nodeId.trim())) {
      setLocalError("节点 ID 仅支持英文字母、数字、下划线和短横线");
      return;
    }

    setLocalError(null);
    setSubmitting(true);

    if (isEdit && editingNode) {
      const updated = await updateNode({
        id: editingNode.id,
        title: trimmedTitle,
        status,
        parentId: parentId || null,
        phaseId: phases.length > 0 ? phaseId : null,
        upstreamIds,
        distilledSummary: distilledSummary.trim(),
        blockerReason: status === "BLOCKED" ? blockerReason.trim() || null : null,
      });
      setSubmitting(false);
      if (updated) {
        closeNodeModal();
      } else {
        setLocalError("保存节点失败，请查看顶部提示");
      }
    } else {
      const created = await createNode({
        id: nodeId.trim() || undefined,
        title: trimmedTitle,
        status,
        parentId: parentId || null,
        phaseId: phases.length > 0 ? phaseId || null : null,
        upstreamIds,
        distilledSummary: distilledSummary.trim(),
        blockerReason: status === "BLOCKED" ? blockerReason.trim() || null : null,
        initialDocName: initDocName.trim() || undefined,
        initialDocContent: initDocName.trim() ? initDocContent : undefined,
      });
      setSubmitting(false);
      if (created) {
        closeNodeModal();
      } else {
        setLocalError("创建节点失败，请查看顶部提示");
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{
        backgroundColor: "var(--prism-scrim)",
        backdropFilter: "blur(8px)",
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          closeNodeModal();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="node-modal-title"
        className="prism-glass-popover relative flex max-h-[88vh] w-full max-w-[540px] flex-col overflow-hidden rounded-2xl border"
        style={{ borderColor: "var(--prism-border-strong)" }}
      >
        <PrismRimOverlay borderRadius={16} radius={220} />

        {/* 标题栏 */}
        <div
          className="relative z-10 flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: "var(--prism-border-subtle)" }}
        >
          <h2
            id="node-modal-title"
            className="m-0 text-sm font-semibold"
            style={{ color: "var(--prism-text-primary)" }}
          >
            {isEdit ? "编辑工作流节点" : "新建工作流节点"}
          </h2>
          <button
            type="button"
            onClick={closeNodeModal}
            aria-label="关闭弹窗"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors hover:opacity-90"
            style={{
              backgroundColor: "var(--prism-bg-pill)",
              color: "var(--prism-text-muted)",
            }}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="relative z-10 flex min-h-0 flex-1 flex-col"
        >
          <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-5 py-4 text-xs">
            {localError && (
              <div
                className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs"
                style={{
                  borderColor: "var(--prism-st-blocked-bd)",
                  backgroundColor: "var(--prism-st-blocked-panel)",
                  color: "var(--prism-st-blocked-fg)",
                }}
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{localError}</span>
              </div>
            )}

            <label className="flex flex-col gap-1.5">
              <span
                className="font-medium"
                style={{ color: "var(--prism-text-secondary)" }}
              >
                节点标题 *
              </span>
              <input
                ref={titleInputRef}
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：Q3 核心转化漏斗归因与实验复盘"
                className="prism-input h-9 px-3 text-xs"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1.5">
                <span
                  className="font-medium"
                  style={{ color: "var(--prism-text-secondary)" }}
                >
                  当前状态
                </span>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as NodeStatus)}
                  className="prism-input h-9 px-2.5 text-xs"
                >
                  {ALL_NODE_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {NODE_STATUS_META[st].label}
                    </option>
                  ))}
                </select>
              </label>

              {!isEdit ? (
                <div className="flex flex-col justify-end">
                  <button
                    type="button"
                    onClick={() => setShowAdvancedId((v) => !v)}
                    className="h-9 cursor-pointer rounded-lg border px-2.5 text-left text-[11px] transition-colors hover:opacity-90"
                    style={{
                      borderColor: "var(--prism-border-subtle)",
                      backgroundColor: "var(--prism-bg-input)",
                      color: "var(--prism-text-muted)",
                    }}
                  >
                    {showAdvancedId
                      ? "收起高级：自定义文件夹 ID"
                      : "高级：自定义文件夹 ID（可选）"}
                  </button>
                </div>
              ) : (
                <div className="flex flex-col justify-end">
                  <div
                    className="font-mono-heading flex h-9 items-center truncate rounded-lg border px-2.5 text-[10.5px]"
                    title={nodeId}
                    style={{
                      borderColor: "var(--prism-border-subtle)",
                      backgroundColor: "var(--prism-bg-input)",
                      color: "var(--prism-text-muted)",
                    }}
                  >
                    目录：{nodeId}
                  </div>
                </div>
              )}
            </div>

            {!isEdit && showAdvancedId && (
              <label className="flex flex-col gap-1.5">
                <span
                  className="font-medium"
                  style={{ color: "var(--prism-text-secondary)" }}
                >
                  自定义文件夹 ID（仅英文字母、数字、下划线和短横线）
                </span>
                <input
                  type="text"
                  value={nodeId}
                  onChange={(e) => setNodeId(e.target.value)}
                  placeholder="留空自动生成"
                  className="prism-input font-mono-heading h-9 px-3 text-xs"
                />
              </label>
            )}

            {status === "BLOCKED" && (
              <label className="flex flex-col gap-1.5">
                <span
                  className="font-medium"
                  style={{ color: "var(--prism-st-blocked-fg)" }}
                >
                  阻塞卡点原因
                </span>
                <input
                  type="text"
                  value={blockerReason}
                  onChange={(e) => setBlockerReason(e.target.value)}
                  placeholder="例如：等待财务张工确认退款口径"
                  className="prism-input h-9 px-3 text-xs"
                />
              </label>
            )}

            {phases.length > 0 && (
              <label className="flex flex-col gap-1.5">
                <span
                  className="font-medium"
                  style={{ color: "var(--prism-text-secondary)" }}
                >
                  所属阶段大框
                </span>
                <select
                  value={phaseId}
                  onChange={(e) => {
                    setPhaseId(e.target.value);
                    setParentId("");
                    setUpstreamIds([]);
                  }}
                  className="prism-input h-9 px-2.5 text-xs"
                >
                  {phases.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} · {p.title}
                    </option>
                  ))}
                  <option value="">暂不归属阶段</option>
                </select>
              </label>
            )}

            <label className="flex flex-col gap-1.5">
              <span
                className="font-medium"
                style={{ color: "var(--prism-text-secondary)" }}
              >
                逻辑父节点（树形归属）
              </span>
              <select
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
                className="prism-input h-9 px-2.5 text-xs"
              >
                <option value="">无（顶层主干节点）</option>
                {candidateNodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.title} ({n.id})
                  </option>
                ))}
              </select>
            </label>

            {candidateNodes.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <span
                  className="font-medium"
                  style={{ color: "var(--prism-text-secondary)" }}
                >
                  前置依赖节点（DAG 连线）
                </span>
                <div
                  className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-lg border p-2"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-input)",
                  }}
                >
                  {candidateNodes.map((n) => {
                    const active = upstreamIds.includes(n.id);
                    return (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => toggleUpstream(n.id)}
                        className="cursor-pointer rounded-md border px-2 py-1 text-[11px] transition-colors"
                        style={{
                          borderColor: active
                            ? "var(--prism-accent-border)"
                            : "var(--prism-border-subtle)",
                          backgroundColor: active
                            ? "var(--prism-accent-soft)"
                            : "var(--prism-bg-pill)",
                          color: active
                            ? "var(--prism-accent-text)"
                            : "var(--prism-text-muted)",
                        }}
                      >
                        {n.title}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <label className="flex flex-col gap-1.5">
              <span
                className="font-medium"
                style={{ color: "var(--prism-text-secondary)" }}
              >
                节点说明 / 核心结论
              </span>
              <textarea
                rows={3}
                value={distilledSummary}
                onChange={(e) => setDistilledSummary(e.target.value)}
                placeholder="记录本节点的目标、口径要点或已完成结论..."
                className="prism-input resize-y px-3 py-2 text-xs leading-relaxed"
              />
            </label>

            {!isEdit && (
              <div
                className="flex flex-col gap-2 rounded-lg border p-3"
                style={{
                  borderColor: "var(--prism-border-subtle)",
                  backgroundColor: "var(--prism-bg-pill)",
                }}
              >
                <div
                  className="flex items-center gap-1.5 text-[11px] font-medium"
                  style={{ color: "var(--prism-text-secondary)" }}
                >
                  <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>同步创建初始产物文件（可选）</span>
                </div>
                <input
                  type="text"
                  value={initDocName}
                  onChange={(e) => setInitDocName(e.target.value)}
                  placeholder="例如：notes.md 或 query.sql"
                  className="prism-input font-mono-heading h-8 px-2.5 text-xs"
                />
                {initDocName.trim() && (
                  <textarea
                    rows={3}
                    value={initDocContent}
                    onChange={(e) => setInitDocContent(e.target.value)}
                    placeholder="填写初始文件内容..."
                    className="prism-input font-mono-heading resize-y px-2.5 py-2 text-xs"
                  />
                )}
              </div>
            )}
          </div>

          <div
            className="flex items-center justify-end gap-2 border-t px-5 py-3"
            style={{ borderColor: "var(--prism-border-subtle)" }}
          >
            <button
              type="button"
              onClick={closeNodeModal}
              className="h-8 cursor-pointer rounded-lg border px-3.5 text-xs font-medium transition-colors hover:opacity-90"
              style={{
                borderColor: "var(--prism-border-default)",
                backgroundColor: "var(--prism-bg-pill)",
                color: "var(--prism-text-secondary)",
              }}
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-8 cursor-pointer rounded-lg px-4 text-xs font-semibold transition-opacity hover:opacity-92 disabled:opacity-50"
              style={{
                backgroundColor: "var(--prism-accent)",
                color: "var(--prism-accent-fg)",
              }}
            >
              {submitting ? "保存中..." : isEdit ? "保存修改" : "创建节点"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
