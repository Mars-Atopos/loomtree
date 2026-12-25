import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Layers, Trash2, X } from "lucide-react";
import {
  ALL_NODE_STATUSES,
  NODE_STATUS_META,
  type NodeStatus,
} from "@/types/schema";
import { useWorkspaceStore } from "@/store/useWorkspaceStore";
import { PrismRimOverlay } from "@/components/effects/PrismRimOverlay";
import { springAnimate } from "@/utils/springMotion";

export function PhaseEditorModal() {
  const phaseModal = useWorkspaceStore((s) => s.phaseModal);
  const snapshot = useWorkspaceStore((s) => s.snapshot);
  const closePhaseModal = useWorkspaceStore((s) => s.closePhaseModal);
  const upsertPhase = useWorkspaceStore((s) => s.upsertPhase);
  const deletePhase = useWorkspaceStore((s) => s.deletePhase);

  const phases = snapshot?.config.phases ?? [];
  const isEdit = phaseModal.mode === "edit";
  const editingPhase =
    isEdit && phaseModal.phaseId
      ? phases.find((p) => p.id === phaseModal.phaseId) ?? null
      : null;

  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [status, setStatus] = useState<NodeStatus>("PLANNING");
  const [upstreamPhaseIds, setUpstreamPhaseIds] = useState<string[]>([]);
  const [moveTargetId, setMoveTargetId] = useState<string>("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!phaseModal.open) return;
    openerRef.current = document.activeElement as HTMLElement | null;
    setLocalError(null);
    setConfirmDelete(false);
    setSubmitting(false);

    if (isEdit && editingPhase) {
      setCode(editingPhase.code);
      setTitle(editingPhase.title);
      setSummary(editingPhase.summary);
      setStatus(editingPhase.status);
      setUpstreamPhaseIds(editingPhase.upstreamPhaseIds ?? []);
      const firstOther = phases.find((p) => p.id !== editingPhase.id);
      setMoveTargetId(firstOther?.id ?? "");
    } else {
      const nextNum =
        phases.reduce((max, p) => Math.max(max, p.order || 0), 0) + 1;
      setCode(`PHASE ${String(nextNum).padStart(2, "0")}`);
      setTitle("");
      setSummary("");
      setStatus("PLANNING");
      const lastPhase = phases[phases.length - 1];
      setUpstreamPhaseIds(
        phaseModal.defaultUpstreamPhaseIds !== undefined
          ? phaseModal.defaultUpstreamPhaseIds
          : lastPhase
            ? [lastPhase.id]
            : []
      );
      setMoveTargetId("");
    }

    const frame = window.requestAnimationFrame(() => {
      titleInputRef.current?.focus();
      springAnimate(
        dialogRef.current,
        [
          { opacity: 0, transform: "translate3d(0, 10px, 0) scale(0.96)" },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        ],
        { preset: "snappy", slot: "phase-modal-enter" }
      );
    });

    return () => {
      window.cancelAnimationFrame(frame);
      if (openerRef.current && document.body.contains(openerRef.current)) {
        openerRef.current.focus();
      }
    };
  }, [
    editingPhase,
    isEdit,
    phaseModal.defaultUpstreamPhaseIds,
    phaseModal.open,
    phaseModal.phaseId,
    phases.length,
  ]);

  useEffect(() => {
    if (!phaseModal.open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closePhaseModal();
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
  }, [closePhaseModal, phaseModal.open]);

  if (!phaseModal.open) return null;

  const otherPhases = phases.filter((p) =>
    isEdit && editingPhase ? p.id !== editingPhase.id : true
  );
  const memberCount =
    isEdit && editingPhase
      ? (snapshot?.nodes ?? []).filter((n) => n.phaseId === editingPhase.id)
          .length
      : 0;

  const toggleUpstream = (id: string) => {
    setUpstreamPhaseIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setLocalError("请输入阶段标题");
      titleInputRef.current?.focus();
      return;
    }
    setLocalError(null);
    setSubmitting(true);
    const ok = await upsertPhase({
      id: isEdit && editingPhase ? editingPhase.id : null,
      code: code.trim() || null,
      title: trimmedTitle,
      summary: summary.trim(),
      status,
      order: isEdit && editingPhase ? editingPhase.order : null,
      upstreamPhaseIds,
    });
    setSubmitting(false);
    if (ok) {
      closePhaseModal();
    } else {
      setLocalError("保存阶段失败，请检查顶部提示");
    }
  };

  const handleDelete = async () => {
    if (!editingPhase) return;
    setSubmitting(true);
    const ok = await deletePhase(editingPhase.id, moveTargetId || null);
    setSubmitting(false);
    if (ok) {
      closePhaseModal();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{
        backgroundColor: "var(--prism-scrim)",
        backdropFilter: "blur(6px)",
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closePhaseModal();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="phase-modal-title"
        className="relative w-[500px] max-w-[92vw] overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: "var(--prism-bg-canvas)",
          borderColor: "var(--prism-border-strong)",
          boxShadow: "var(--prism-specular), var(--prism-shadow-popover)",
        }}
      >
        <PrismRimOverlay borderRadius={16} radius={220} strokeWidth={1.25} />

        <div
          className="relative z-10 flex items-center justify-between border-b px-5 py-3.5"
          style={{
            borderColor: "var(--prism-border-default)",
            backgroundColor: "var(--prism-bg-sidebar)",
          }}
        >
          <div className="flex items-center gap-2">
            <Layers
              className="h-4 w-4"
              style={{ color: "var(--prism-accent)" }}
              aria-hidden="true"
            />
            <h2
              id="phase-modal-title"
              className="m-0 text-sm font-semibold"
              style={{ color: "var(--prism-text-primary)" }}
            >
              {isEdit ? "编辑阶段大框" : "新建阶段大框"}
            </h2>
          </div>
          <button
            type="button"
            onClick={closePhaseModal}
            aria-label="关闭阶段弹窗"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border transition-colors hover:opacity-90"
            style={{
              borderColor: "var(--prism-border-default)",
              backgroundColor: "var(--prism-bg-card)",
              color: "var(--prism-text-muted)",
            }}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="relative z-10 flex flex-col gap-3.5 px-5 py-4 text-xs"
        >
          {localError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border px-3 py-2"
              style={{
                borderColor: "var(--prism-st-blocked-bd)",
                backgroundColor: "var(--prism-st-blocked-bg)",
                color: "var(--prism-st-blocked-fg)",
              }}
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{localError}</span>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <label className="flex flex-col gap-1.5">
              <span style={{ color: "var(--prism-text-secondary)" }}>
                阶段编号
              </span>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="PHASE 03"
                className="prism-input font-mono-heading h-8 px-2.5 text-xs"
              />
            </label>
            <label className="col-span-2 flex flex-col gap-1.5">
              <span style={{ color: "var(--prism-text-secondary)" }}>
                阶段状态
              </span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as NodeStatus)}
                className="prism-input h-8 px-2.5 text-xs"
              >
                {ALL_NODE_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {NODE_STATUS_META[st].label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="flex flex-col gap-1.5">
            <span style={{ color: "var(--prism-text-secondary)" }}>
              阶段标题 *
            </span>
            <input
              ref={titleInputRef}
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：三期 · 多仓推广与实时看板集成"
              className="prism-input h-9 px-3 text-xs"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span style={{ color: "var(--prism-text-secondary)" }}>
              阶段目标说明
            </span>
            <textarea
              rows={3}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="简要说明本阶段解决什么问题、做到什么算收尾"
              className="prism-input resize-none px-3 py-2 text-xs leading-relaxed"
            />
          </label>

          {otherPhases.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span style={{ color: "var(--prism-text-secondary)" }}>
                前置阶段（决定阶段大框的上下连线顺序）
              </span>
              <div className="flex flex-wrap gap-1.5">
                {otherPhases.map((p) => {
                  const checked = upstreamPhaseIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleUpstream(p.id)}
                      className="cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] transition-colors"
                      style={{
                        borderColor: checked
                          ? "var(--prism-accent-border)"
                          : "var(--prism-border-default)",
                        backgroundColor: checked
                          ? "var(--prism-accent-soft)"
                          : "var(--prism-bg-card)",
                        color: checked
                          ? "var(--prism-accent-text)"
                          : "var(--prism-text-secondary)",
                      }}
                    >
                      <span className="font-mono-heading mr-1 text-[10px]">
                        {p.code}
                      </span>
                      <span>{p.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {isEdit && editingPhase && confirmDelete && (
            <div
              className="flex flex-col gap-2 rounded-xl border p-3"
              style={{
                borderColor: "var(--prism-st-blocked-bd)",
                backgroundColor: "var(--prism-st-blocked-bg)",
                color: "var(--prism-st-blocked-fg)",
              }}
            >
              <div className="text-[11px] font-medium">
                确认移除「{editingPhase.title}」？（仅删除阶段框，绝不删除任何节点文件）
              </div>
              {memberCount > 0 && (
                <label className="flex items-center gap-2 text-[11px]">
                  <span>将 {memberCount} 个节点迁至：</span>
                  <select
                    value={moveTargetId}
                    onChange={(e) => setMoveTargetId(e.target.value)}
                    className="prism-input h-7 flex-1 px-2 text-[11px]"
                  >
                    {otherPhases.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} · {p.title}
                      </option>
                    ))}
                    <option value="">暂不归属任何阶段</option>
                  </select>
                </label>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleDelete()}
                  className="cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-semibold"
                  style={{
                    backgroundColor: "var(--prism-st-blocked-hex)",
                    color: "#fff",
                  }}
                >
                  确认移除阶段
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="cursor-pointer rounded-md px-2 py-1 text-[11px]"
                  style={{ color: "var(--prism-text-secondary)" }}
                >
                  取消
                </button>
              </div>
            </div>
          )}

          <div
            className="mt-1 flex items-center justify-between border-t pt-3"
            style={{ borderColor: "var(--prism-border-default)" }}
          >
            <div>
              {isEdit && editingPhase && !confirmDelete && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] transition-opacity hover:opacity-90"
                  style={{ color: "var(--prism-st-blocked-fg)" }}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>移除阶段</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={closePhaseModal}
                className="h-8 cursor-pointer rounded-lg border px-3 text-xs transition-colors hover:opacity-90"
                style={{
                  borderColor: "var(--prism-border-default)",
                  backgroundColor: "var(--prism-bg-card)",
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
                {isEdit ? "保存修改" : "创建阶段"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
