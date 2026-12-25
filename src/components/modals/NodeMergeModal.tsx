import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AlertCircle, FolderGit2, Layers, ShieldCheck, X } from "lucide-react";
import {
  ALL_NODE_STATUSES,
  NODE_STATUS_META,
  type NodeStatus,
} from "@/types/schema";
import { useWorkspaceStore } from "@/store/useWorkspaceStore";
import { analyzeTreeHierarchy } from "@/utils/dagreLayout";
import { PrismRimOverlay } from "@/components/effects/PrismRimOverlay";
import { springAnimate } from "@/utils/springMotion";

export function NodeMergeModal() {
  const mergeModal = useWorkspaceStore((s) => s.mergeModal);
  const snapshot = useWorkspaceStore((s) => s.snapshot);
  const closeMergeModal = useWorkspaceStore((s) => s.closeMergeModal);
  const mergeNodes = useWorkspaceStore((s) => s.mergeNodes);

  const [mode, setMode] = useState<"into_existing" | "create_group">("into_existing");
  const [targetNodeId, setTargetNodeId] = useState("");
  const [newGroupTitle, setNewGroupTitle] = useState("");
  const [newGroupStatus, setNewGroupStatus] = useState<NodeStatus>("PLANNING");
  const [newGroupParentId, setNewGroupParentId] = useState("");
  const [summary, setSummary] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const firstInputRef = useRef<HTMLInputElement | HTMLSelectElement | null>(null);

  const allNodes = snapshot?.nodes ?? [];
  const hierarchy = useMemo(() => analyzeTreeHierarchy(allNodes), [allNodes]);

  const sourceNodes = useMemo(
    () =>
      mergeModal.sourceNodeIds
        .map((id) => allNodes.find((n) => n.id === id))
        .filter((n): n is NonNullable<typeof n> => Boolean(n)),
    [allNodes, mergeModal.sourceNodeIds]
  );

  // 可作为「并入目标」的宿主节点列表（排除自身全部且避免祖先环）
  const hostCandidates = useMemo(() => {
    const sourceSet = new Set(mergeModal.sourceNodeIds);
    const allFramework = allNodes.filter((n) => hierarchy.frameworkNodeIds.has(n.id));
    const list = allFramework.length > 0 ? allFramework : allNodes;
    // 先放所选节点本身（若为宿主场景），再放其他大框架节点
    const picked = list.filter((n) => sourceSet.has(n.id));
    const others = list.filter((n) => !sourceSet.has(n.id));
    return [...picked, ...others];
  }, [allNodes, hierarchy.frameworkNodeIds, mergeModal.sourceNodeIds]);

  const parentCandidates = useMemo(() => {
    const sourceSet = new Set(mergeModal.sourceNodeIds);
    return allNodes.filter(
      (n) => hierarchy.frameworkNodeIds.has(n.id) && !sourceSet.has(n.id)
    );
  }, [allNodes, hierarchy.frameworkNodeIds, mergeModal.sourceNodeIds]);

  useEffect(() => {
    if (!mergeModal.open) return;

    setLocalError(null);
    setSubmitting(false);

    const nextMode =
      mergeModal.defaultMode ??
      (mergeModal.defaultTargetId ? "into_existing" : sourceNodes.length >= 2 ? "create_group" : "into_existing");
    setMode(nextMode);

    const defaultTarget =
      mergeModal.defaultTargetId ??
      hostCandidates.find((n) => !mergeModal.sourceNodeIds.includes(n.id))?.id ??
      hostCandidates[0]?.id ??
      "";
    setTargetNodeId(defaultTarget);

    setNewGroupTitle(
      sourceNodes.length >= 2
        ? `${sourceNodes[0].title.slice(0, 12)}等 ${sourceNodes.length} 项合并`
        : "合并汇总组"
    );

    const hasBlocked = sourceNodes.some((n) => n.status === "BLOCKED");
    const allDone =
      sourceNodes.length > 0 && sourceNodes.every((n) => n.status === "DONE");
    const hasProgress = sourceNodes.some((n) => n.status === "IN_PROGRESS");
    setNewGroupStatus(
      hasBlocked ? "BLOCKED" : allDone ? "DONE" : hasProgress ? "IN_PROGRESS" : "PLANNING"
    );

    const firstParent = sourceNodes[0]?.parentId ?? "";
    const sameParent =
      Boolean(firstParent) &&
      sourceNodes.every((n) => (n.parentId ?? "") === firstParent);
    setNewGroupParentId(sameParent ? firstParent : "");

    const joinedSummary = sourceNodes
      .map((n) => n.distilledSummary.trim())
      .filter(Boolean)
      .join("；")
      .slice(0, 220);
    // 并入已有节点时默认留空，防止误覆盖宿主节点原有摘要
    setSummary(nextMode === "create_group" ? joinedSummary : "");

    const frame = window.requestAnimationFrame(() => {
      firstInputRef.current?.focus();
      springAnimate(
        dialogRef.current,
        [
          { opacity: 0, transform: "translate3d(0, 10px, 0) scale(0.96)" },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        ],
        { preset: "snappy", slot: "modal-enter" }
      );
    });
    return () => window.cancelAnimationFrame(frame);
  }, [hostCandidates, mergeModal, sourceNodes]);

  useEffect(() => {
    if (!mergeModal.open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMergeModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeMergeModal, mergeModal.open]);

  if (!mergeModal.open) return null;

  const effectiveSourceIds =
    mode === "into_existing"
      ? mergeModal.sourceNodeIds.filter((id) => id !== targetNodeId)
      : mergeModal.sourceNodeIds;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (mode === "into_existing") {
      if (!targetNodeId) {
        setLocalError("请选择要并入的宿主节点");
        return;
      }
      if (effectiveSourceIds.length === 0) {
        setLocalError("请至少保留 1 个待并入节点（不能全部只选宿主本身）");
        return;
      }
    } else {
      if (sourceNodes.length < 2) {
        setLocalError("新建汇总组至少需要选择 2 个节点");
        return;
      }
      if (!newGroupTitle.trim()) {
        setLocalError("请输入汇总组标题");
        return;
      }
    }

    setSubmitting(true);
    const ok = await mergeNodes({
      mode,
      sourceNodeIds: effectiveSourceIds,
      targetNodeId: mode === "into_existing" ? targetNodeId : null,
      newGroupTitle: mode === "create_group" ? newGroupTitle.trim() : null,
      newGroupStatus: mode === "create_group" ? newGroupStatus : null,
      newGroupParentId:
        mode === "create_group" ? newGroupParentId || "" : null,
      distilledSummary: summary.trim() || null,
    });
    setSubmitting(false);
    if (ok) {
      closeMergeModal();
    } else {
      setLocalError("合并失败，请查看顶部错误提示");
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
        if (e.target === e.currentTarget) closeMergeModal();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="merge-modal-title"
        className="prism-glass-popover relative flex max-h-[88vh] w-full max-w-[540px] flex-col overflow-hidden rounded-2xl border"
        style={{ borderColor: "var(--prism-border-strong)" }}
      >
        <PrismRimOverlay borderRadius={16} radius={220} />

        {/* 标题栏 */}
        <div
          className="relative z-10 flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: "var(--prism-border-subtle)" }}
        >
          <div className="flex items-center gap-2">
            <Layers
              className="h-4 w-4"
              style={{ color: "var(--prism-accent)" }}
              aria-hidden="true"
            />
            <h2
              id="merge-modal-title"
              className="m-0 text-sm font-semibold"
              style={{ color: "var(--prism-text-primary)" }}
            >
              合并归档节点（Merge Commit）
            </h2>
          </div>
          <button
            type="button"
            onClick={closeMergeModal}
            aria-label="关闭合并弹窗"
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
            {mergeModal.confirmHint && (
              <div
                className="flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] leading-relaxed"
                style={{
                  borderColor: "var(--prism-st-progress-bd)",
                  backgroundColor: "var(--prism-st-progress-bg)",
                  color: "var(--prism-st-progress-fg)",
                }}
              >
                <Layers className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{mergeModal.confirmHint}</span>
              </div>
            )}

            {localError && (
              <div
                className="flex items-center gap-2 rounded-lg border px-3 py-2"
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

            {/* 模式切换 */}
            <div
              role="group"
              aria-label="合并模式"
              className="grid grid-cols-2 gap-2"
            >
              <button
                type="button"
                aria-pressed={mode === "into_existing"}
                onClick={() => {
                  const defaultJoined = sourceNodes
                    .map((n) => n.distilledSummary.trim())
                    .filter(Boolean)
                    .join("；")
                    .slice(0, 220);
                  setMode("into_existing");
                  if (summary === defaultJoined) {
                    setSummary("");
                  }
                }}
                className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-2 font-medium transition-colors"
                style={{
                  borderColor:
                    mode === "into_existing"
                      ? "var(--prism-accent-border)"
                      : "var(--prism-border-default)",
                  backgroundColor:
                    mode === "into_existing"
                      ? "var(--prism-accent-soft)"
                      : "var(--prism-bg-pill)",
                  color:
                    mode === "into_existing"
                      ? "var(--prism-accent-text)"
                      : "var(--prism-text-secondary)",
                }}
              >
                <FolderGit2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>并入已有节点</span>
              </button>
              <button
                type="button"
                aria-pressed={mode === "create_group"}
                disabled={sourceNodes.length < 2}
                onClick={() => {
                  setMode("create_group");
                  if (!summary.trim()) {
                    const defaultJoined = sourceNodes
                      .map((n) => n.distilledSummary.trim())
                      .filter(Boolean)
                      .join("；")
                      .slice(0, 220);
                    setSummary(defaultJoined);
                  }
                }}
                className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-2 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                style={{
                  borderColor:
                    mode === "create_group"
                      ? "var(--prism-accent-border)"
                      : "var(--prism-border-default)",
                  backgroundColor:
                    mode === "create_group"
                      ? "var(--prism-accent-soft)"
                      : "var(--prism-bg-pill)",
                  color:
                    mode === "create_group"
                      ? "var(--prism-accent-text)"
                      : "var(--prism-text-secondary)",
                }}
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                <span>新建汇总组节点</span>
              </button>
            </div>

            {mode === "into_existing" ? (
              <label className="flex flex-col gap-1.5">
                <span
                  className="font-medium"
                  style={{ color: "var(--prism-text-secondary)" }}
                >
                  目标宿主节点（其余所选节点将收进它的右侧步骤栏）
                </span>
                <select
                  ref={(el) => {
                    firstInputRef.current = el;
                  }}
                  value={targetNodeId}
                  onChange={(e) => setTargetNodeId(e.target.value)}
                  className="prism-input h-9 px-2.5 text-xs"
                >
                  <option value="">请选择宿主节点</option>
                  {hostCandidates.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.title} ({n.id})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <>
                <label className="flex flex-col gap-1.5">
                  <span
                    className="font-medium"
                    style={{ color: "var(--prism-text-secondary)" }}
                  >
                    新建汇总组标题 *
                  </span>
                  <input
                    ref={(el) => {
                      firstInputRef.current = el;
                    }}
                    type="text"
                    value={newGroupTitle}
                    onChange={(e) => setNewGroupTitle(e.target.value)}
                    placeholder="例如：数据底座与盲测验证汇总"
                    className="prism-input h-9 px-3 text-xs"
                  />
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1.5">
                    <span
                      className="font-medium"
                      style={{ color: "var(--prism-text-secondary)" }}
                    >
                      汇总状态
                    </span>
                    <select
                      value={newGroupStatus}
                      onChange={(e) => setNewGroupStatus(e.target.value as NodeStatus)}
                      className="prism-input h-9 px-2.5 text-xs"
                    >
                      {ALL_NODE_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {NODE_STATUS_META[st].label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span
                      className="font-medium"
                      style={{ color: "var(--prism-text-secondary)" }}
                    >
                      上级父节点
                    </span>
                    <select
                      value={newGroupParentId}
                      onChange={(e) => setNewGroupParentId(e.target.value)}
                      className="prism-input h-9 px-2.5 text-xs"
                    >
                      <option value="">无（顶层主干）</option>
                      {parentCandidates.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.title}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </>
            )}

            {/* 待归档节点清单 */}
            <div className="flex flex-col gap-1.5">
              <span
                className="font-medium"
                style={{ color: "var(--prism-text-secondary)" }}
              >
                待合并归档节点（{effectiveSourceIds.length} 项）
              </span>
              <div
                className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-lg border p-2"
                style={{
                  borderColor: "var(--prism-border-subtle)",
                  backgroundColor: "var(--prism-bg-input)",
                }}
              >
                {effectiveSourceIds.length === 0 ? (
                  <span style={{ color: "var(--prism-text-muted)" }}>
                    当前无待并入节点，请切换目标宿主节点
                  </span>
                ) : (
                  effectiveSourceIds.map((id) => {
                    const node = allNodes.find((n) => n.id === id);
                    if (!node) return null;
                    const st = NODE_STATUS_META[node.status];
                    return (
                      <span
                        key={id}
                        className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]"
                        style={{
                          borderColor: st.bdVar,
                          backgroundColor: st.bgVar,
                          color: st.fgVar,
                        }}
                      >
                        <span className="max-w-[200px] truncate">{node.title}</span>
                      </span>
                    );
                  })
                )}
              </div>
            </div>

            <label className="flex flex-col gap-1.5">
              <span
                className="font-medium"
                style={{ color: "var(--prism-text-secondary)" }}
              >
                {mode === "into_existing" ? "更新宿主摘要（留空保留原摘要）" : "汇总组说明 / 结论"}
              </span>
              <textarea
                rows={3}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="提炼这些合并步骤的核心结论..."
                className="prism-input resize-y px-3 py-2 text-xs leading-relaxed"
              />
            </label>

            <div
              className="flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] leading-relaxed"
              style={{
                borderColor: "var(--prism-st-done-bd)",
                backgroundColor: "var(--prism-st-done-bg)",
                color: "var(--prism-st-done-fg)",
              }}
            >
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                无损归档：仅更新节点 meta.yaml 层级关系，所有本地 Markdown / SQL / CSV 文件完整保留，随时可点击宿主展开或取消合并拆出。
              </span>
            </div>
          </div>

          <div
            className="flex items-center justify-end gap-2 border-t px-5 py-3"
            style={{ borderColor: "var(--prism-border-subtle)" }}
          >
            <button
              type="button"
              onClick={closeMergeModal}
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
              disabled={submitting || effectiveSourceIds.length === 0}
              className="h-8 cursor-pointer rounded-lg px-4 text-xs font-semibold transition-opacity hover:opacity-92 disabled:opacity-50"
              style={{
                backgroundColor: "var(--prism-accent)",
                color: "var(--prism-accent-fg)",
              }}
            >
              {submitting ? "归档中..." : "确认合并归档"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
