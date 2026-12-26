import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  Clock,
  FileSpreadsheet,
  FileText,
  FolderInput,
  Image as ImageIcon,
  Inbox,
  Loader2,
  RefreshCw,
  Settings2,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { useInboxStore } from "@/store/useInboxStore";
import { useWorkspaceStore } from "@/store/useWorkspaceStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import {
  isTauriRuntime,
  listSavedProjectsApi,
  pickInboxFilesApi,
} from "@/services/tauriApi";
import type { InboxDraft, SavedProjectSummary } from "@/types/schema";
import { PrismRimOverlay } from "@/components/effects/PrismRimOverlay";
import { animateDrawerExit, springAnimate } from "@/utils/springMotion";

const MIN_WIDTH = 360;
const MAX_WIDTH = 640;
const DEFAULT_WIDTH = 420;

function fileKindLabel(kind: string): string {
  switch (kind) {
    case "docx":
      return "Word";
    case "spreadsheet":
      return "表格";
    case "pdf":
      return "PDF";
    case "image":
      return "图片";
    default:
      return "文本";
  }
}

function FileKindIcon({ kind }: { kind: string }) {
  const cls = "h-3.5 w-3.5 shrink-0";
  if (kind === "spreadsheet") {
    return (
      <FileSpreadsheet
        className={cls}
        style={{ color: "var(--prism-st-done-hex)" }}
        aria-hidden="true"
      />
    );
  }
  if (kind === "image") {
    return (
      <ImageIcon
        className={cls}
        style={{ color: "var(--prism-st-progress-hex)" }}
        aria-hidden="true"
      />
    );
  }
  return (
    <FileText
      className={cls}
      style={{ color: "var(--prism-accent)" }}
      aria-hidden="true"
    />
  );
}

function confidenceMeta(conf: string): { label: string; colorVar: string; bgVar: string } {
  if (conf === "high") {
    return {
      label: "高匹配",
      colorVar: "var(--prism-st-done-fg)",
      bgVar: "var(--prism-st-done-bg)",
    };
  }
  if (conf === "medium") {
    return {
      label: "中匹配",
      colorVar: "var(--prism-st-progress-fg)",
      bgVar: "var(--prism-st-progress-bg)",
    };
  }
  return {
    label: "待确认",
    colorVar: "var(--prism-text-muted)",
    bgVar: "var(--prism-bg-pill)",
  };
}

export function InboxPanel() {
  const open = useInboxStore((s) => s.inboxPanelOpen);
  const drafts = useInboxStore((s) => s.drafts);
  const scanning = useInboxStore((s) => s.scanning);
  const lastScanMessage = useInboxStore((s) => s.lastScanMessage);
  const lastScanError = useInboxStore((s) => s.lastScanError);
  const closeInboxPanel = useInboxStore((s) => s.closeInboxPanel);
  const scanNow = useInboxStore((s) => s.scanNow);
  const ingestAndScan = useInboxStore((s) => s.ingestAndScan);
  const acceptDraft = useInboxStore((s) => s.acceptDraft);
  const rejectDraft = useInboxStore((s) => s.rejectDraft);
  const reassignDraft = useInboxStore((s) => s.reassignDraft);
  const handoffDraftToOrcaChat = useInboxStore((s) => s.handoffDraftToOrcaChat);
  const clearNotices = useInboxStore((s) => s.clearNotices);

  const workspacePath = useWorkspaceStore((s) => s.workspacePath);
  const snapshot = useWorkspaceStore((s) => s.snapshot);
  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const openSettings = useSettingsStore((s) => s.openSettings);
  const globalInboxDir = useSettingsStore((s) => s.storage.globalInboxDir);

  const [mounted, setMounted] = useState(open);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [isDragging, setIsDragging] = useState(false);
  const [tab, setTab] = useState<"pending" | "resolved">("pending");
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [busyDraftId, setBusyDraftId] = useState<string | null>(null);
  const [savedProjects, setSavedProjects] = useState<SavedProjectSummary[]>([]);

  const panelRef = useRef<HTMLElement | null>(null);
  const exitSeqRef = useRef(0);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (open) {
      exitSeqRef.current += 1;
      setMounted(true);
      const frame = window.requestAnimationFrame(() => {
        springAnimate(
          panelRef.current,
          [
            { opacity: 0.25, transform: "translate3d(28px, 0, 0)" },
            { opacity: 1, transform: "translate3d(0, 0, 0)" },
          ],
          { preset: "snappy", durationMs: 240, slot: "inbox-drawer" }
        );
      });
      void listSavedProjectsApi(workspacePath).then((list) => setSavedProjects(list));
      return () => window.cancelAnimationFrame(frame);
    }

    if (!mounted) return;
    const seq = ++exitSeqRef.current;
    const anim = animateDrawerExit(
      panelRef.current,
      [
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
        { opacity: 0, transform: "translate3d(28px, 0, 0)" },
      ],
      180,
      "inbox-drawer"
    );
    if (anim) {
      anim.finished.catch(() => {}).finally(() => {
        if (exitSeqRef.current === seq) setMounted(false);
      });
    } else {
      setMounted(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, workspacePath]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && panelRef.current?.contains(document.activeElement)) {
        e.preventDefault();
        closeInboxPanel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeInboxPanel, open]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const handleResizeStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    setIsDragging(true);
    const onMove = (ev: PointerEvent) => {
      setWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startW + (startX - ev.clientX))));
    };
    const cleanup = () => {
      setIsDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", cleanup);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", cleanup);
  };

  const handlePickFiles = useCallback(async () => {
    const paths = await pickInboxFilesApi();
    if (paths.length === 0) return;
    await ingestAndScan(workspacePath, paths);
  }, [ingestAndScan, workspacePath]);

  const handleQuickAccept = async (draft: InboxDraft) => {
    if (!draft.targetWorkspacePath || !draft.targetNodeId) return;
    setBusyDraftId(draft.id);
    await acceptDraft({
      draftId: draft.id,
      storageWorkspacePath: draft.targetWorkspacePath ?? null,
      targetWorkspacePath: draft.targetWorkspacePath,
      targetNodeId: draft.targetNodeId,
      finalSummary: draft.proposedSummary,
      finalPinnedFacts: draft.proposedPinnedFacts,
      finalStatus: draft.proposedStatus ?? null,
      writeDoc: false,
      docTitle: draft.proposedDocTitle ?? null,
      docMarkdown: draft.proposedDocMarkdown ?? null,
      editFeedbackReason: null,
    });
    setBusyDraftId(null);
  };

  const handleConfirmReject = async (draft: InboxDraft) => {
    setBusyDraftId(draft.id);
    await rejectDraft(draft, rejectReason);
    setRejectingId(null);
    setRejectReason("");
    setBusyDraftId(null);
  };

  const pendingDrafts = useMemo(
    () => drafts.filter((d) => d.status === "pending"),
    [drafts]
  );
  const resolvedDrafts = useMemo(
    () => drafts.filter((d) => d.status !== "pending"),
    [drafts]
  );
  const visibleList = tab === "pending" ? pendingDrafts : resolvedDrafts;

  if (!mounted) return null;

  return (
    <aside
      ref={panelRef}
      role="complementary"
      aria-label="收件箱与待审合稿面板"
      style={{
        width: `${width}px`,
        maxWidth: "calc(100% - 24px)",
        borderColor: "var(--prism-border-strong)",
        backgroundColor: "var(--prism-bg-canvas)",
        boxShadow: "var(--prism-shadow-drawer)",
      }}
      className={[
        "absolute bottom-0 right-0 top-0 z-30 flex flex-col overflow-hidden border-l",
        isDragging ? "select-none" : "",
      ].join(" ")}
    >
      <PrismRimOverlay borderRadius={0} radius={220} strokeWidth={1.1} />

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="拖拽调整收件箱面板宽度"
        title="拖拽调整宽度，双击恢复默认宽度"
        onPointerDown={handleResizeStart}
        onDoubleClick={() => setWidth(DEFAULT_WIDTH)}
        className="absolute bottom-0 left-0 top-0 z-40 w-1.5 cursor-col-resize transition-colors hover:bg-[var(--prism-accent-border)]"
      />

      {/* 顶栏 */}
      <div
        className="relative z-10 flex items-center justify-between gap-2 border-b px-3.5 py-2.5"
        style={{
          borderColor: "var(--prism-border-default)",
          backgroundColor: "var(--prism-bg-topbar)",
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <div
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
            style={{
              borderColor: "var(--prism-accent-border)",
              backgroundColor: "var(--prism-accent-soft)",
              color: "var(--prism-accent)",
            }}
          >
            <Inbox className="h-3.5 w-3.5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                className="text-xs font-semibold"
                style={{ color: "var(--prism-text-primary)" }}
              >
                收件箱与合稿
              </span>
              {pendingDrafts.length > 0 && (
                <span
                  className="font-mono-heading rounded-full px-1.5 py-0.5 text-[10px] font-bold"
                  style={{
                    backgroundColor: "var(--prism-accent-soft)",
                    color: "var(--prism-accent-text)",
                  }}
                >
                  {pendingDrafts.length} 待审
                </span>
              )}
            </div>
            <div
              className="truncate text-[10.5px]"
              style={{ color: "var(--prism-text-muted)" }}
            >
              原文件自动移入 .processed/ 留底
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              closeInboxPanel();
              openSettings("persona");
            }}
            title="设置后台无人值守收件托管（Orca Precheck）"
            aria-label="后台托管设置"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border hover:opacity-90"
            style={{
              borderColor: "var(--prism-border-subtle)",
              color: "var(--prism-text-muted)",
            }}
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => openSettings("persona")}
            title="配置全局收件箱与习惯演化池"
            aria-label="设置收件箱"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border hover:opacity-90"
            style={{
              borderColor: "var(--prism-border-subtle)",
              color: "var(--prism-text-muted)",
            }}
          >
            <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={closeInboxPanel}
            title="关闭收件箱面板 (Esc)"
            aria-label="关闭收件箱面板"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border hover:opacity-90"
            style={{
              borderColor: "var(--prism-border-subtle)",
              color: "var(--prism-text-muted)",
            }}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* 操作工具条与分类 Tab */}
      <div
        className="relative z-10 flex flex-col gap-2 border-b px-3 py-2"
        style={{
          borderColor: "var(--prism-border-subtle)",
          backgroundColor: "var(--prism-bg-pill)",
        }}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!isTauriRuntime() || scanning}
            onClick={() => void handlePickFiles()}
            className="inline-flex h-7 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold hover:opacity-92 disabled:opacity-45"
            style={{
              backgroundColor: "var(--prism-accent)",
              color: "var(--prism-accent-fg)",
            }}
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>选择文件投递</span>
          </button>
          <button
            type="button"
            disabled={!isTauriRuntime() || scanning}
            onClick={() => void scanNow(workspacePath)}
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium hover:opacity-90 disabled:opacity-45"
            style={{
              borderColor: "var(--prism-border-default)",
              backgroundColor: "var(--prism-bg-card)",
              color: "var(--prism-text-primary)",
            }}
          >
            {scanning ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
            )}
            <span>{scanning ? "扫描中" : "立即扫描"}</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {(
              [
                { id: "pending", label: `待审 (${pendingDrafts.length})` },
                { id: "resolved", label: `已处理 (${resolvedDrafts.length})` },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className="cursor-pointer rounded-md border px-2 py-0.5 text-[10.5px] font-medium transition-colors"
                style={{
                  borderColor:
                    tab === item.id
                      ? "var(--prism-accent-border)"
                      : "var(--prism-border-subtle)",
                  backgroundColor:
                    tab === item.id ? "var(--prism-accent-soft)" : "transparent",
                  color:
                    tab === item.id
                      ? "var(--prism-accent-text)"
                      : "var(--prism-text-muted)",
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
          <span
            className="truncate text-[10px]"
            style={{ color: "var(--prism-text-placeholder)" }}
          >
            {globalInboxDir.trim() ? "双收件箱已就绪" : "支持拖拽文件入窗"}
          </span>
        </div>
      </div>

      {/* 状态反馈条 */}
      {(lastScanMessage || lastScanError) && (
        <div
          role={lastScanError ? "alert" : "status"}
          className="relative z-10 mx-3 mt-2.5 flex items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]"
          style={{
            borderColor: lastScanError
              ? "var(--prism-st-blocked-bd)"
              : "var(--prism-st-done-bd)",
            backgroundColor: lastScanError
              ? "var(--prism-st-blocked-bg)"
              : "var(--prism-st-done-bg)",
            color: lastScanError
              ? "var(--prism-st-blocked-fg)"
              : "var(--prism-st-done-fg)",
          }}
        >
          <span className="min-w-0 flex-1 break-words">
            {lastScanError ?? lastScanMessage}
          </span>
          <button
            type="button"
            onClick={clearNotices}
            aria-label="关闭通知"
            className="cursor-pointer opacity-75 hover:opacity-100"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 草稿列表 */}
      <div className="relative z-10 min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {visibleList.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2.5 px-4 py-12 text-center">
            <FolderInput
              className="h-8 w-8"
              style={{ color: "var(--prism-text-placeholder)" }}
              aria-hidden="true"
            />
            <div
              className="text-xs font-medium"
              style={{ color: "var(--prism-text-secondary)" }}
            >
              {tab === "pending" ? "暂无待审合稿" : "暂无已处理记录"}
            </div>
            <p
              className="m-0 max-w-[260px] text-[11px] leading-relaxed"
              style={{ color: "var(--prism-text-muted)" }}
            >
              {tab === "pending"
                ? "把会议纪要、文档、表格或截图拖到窗口里，或点击上方「选择文件投递」，系统会预处理并生成原位合稿草稿。"
                : "采纳或驳回后的草稿会保留在这里备查，原始文件始终存放在收件箱 .processed/ 目录。"}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {visibleList.map((draft) => {
              const conf = confidenceMeta(draft.confidence);
              const isCurrentWs =
                Boolean(workspacePath) &&
                Boolean(draft.targetWorkspacePath) &&
                draft.targetWorkspacePath!.toLowerCase() ===
                  workspacePath!.toLowerCase();
              const needsProjectAssign = !draft.targetWorkspacePath;
              const isBusy = busyDraftId === draft.id;

              return (
                <article
                  key={draft.id}
                  className="flex flex-col gap-2 rounded-xl border p-3"
                  style={{
                    borderColor: needsProjectAssign
                      ? "var(--prism-st-progress-bd)"
                      : "var(--prism-border-default)",
                    backgroundColor: "var(--prism-bg-card)",
                  }}
                >
                  {/* 文件头与标签 */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <FileKindIcon kind={draft.fileKind} />
                      <span
                        className="truncate text-xs font-semibold"
                        title={draft.sourceFileName}
                        style={{ color: "var(--prism-text-primary)" }}
                      >
                        {draft.sourceFileName}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span
                        className="rounded px-1.5 py-0.5 text-[9.5px]"
                        style={{
                          backgroundColor: "var(--prism-bg-pill)",
                          color: "var(--prism-text-muted)",
                        }}
                      >
                        {fileKindLabel(draft.fileKind)}
                      </span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[9.5px] font-medium"
                        style={{
                          backgroundColor: conf.bgVar,
                          color: conf.colorVar,
                        }}
                      >
                        {conf.label}
                      </span>
                    </div>
                  </div>

                  {/* 提炼模式与归属提示 */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                    <span
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5"
                      style={{
                        backgroundColor:
                          draft.synthesisMode === "ai"
                            ? "var(--prism-accent-soft)"
                            : "var(--prism-bg-pill)",
                        color:
                          draft.synthesisMode === "ai"
                            ? "var(--prism-accent-text)"
                            : "var(--prism-text-secondary)",
                      }}
                    >
                      <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                      <span>
                        {draft.synthesisMode === "ai" ? "AI 原位合稿" : "本地离线提取"}
                      </span>
                    </span>
                    {draft.needsVision && (
                      <span
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5"
                        style={{
                          backgroundColor: "var(--prism-warn-bg)",
                          color: "var(--prism-warn-fg)",
                        }}
                      >
                        <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>需识图提炼</span>
                      </span>
                    )}
                    {draft.status !== "pending" && (
                      <span
                        className="ml-auto rounded px-1.5 py-0.5 font-medium"
                        style={{
                          backgroundColor:
                            draft.status === "accepted"
                              ? "var(--prism-st-done-bg)"
                              : "var(--prism-st-blocked-bg)",
                          color:
                            draft.status === "accepted"
                              ? "var(--prism-st-done-fg)"
                              : "var(--prism-st-blocked-fg)",
                        }}
                      >
                        {draft.status === "accepted" ? "已采纳" : "已驳回"}
                      </span>
                    )}
                  </div>

                  {/* 目标节点指派 */}
                  <div
                    className="flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-[10.5px]"
                    style={{
                      borderColor: "var(--prism-border-subtle)",
                      backgroundColor: "var(--prism-bg-input)",
                    }}
                  >
                    <span
                      className="min-w-0 truncate"
                      style={{ color: "var(--prism-text-secondary)" }}
                    >
                      {needsProjectAssign
                        ? "待指派目标项目与节点"
                        : `${draft.targetWorkspaceName ?? "当前项目"} / ${draft.targetNodeTitle ?? draft.targetNodeId ?? "待选节点"}`}
                    </span>
                    {draft.status === "pending" && isCurrentWs && snapshot && (
                      <select
                        aria-label="改派目标节点"
                        value={draft.targetNodeId ?? ""}
                        onChange={(e) => {
                          const node = snapshot.nodes.find((n) => n.id === e.target.value);
                          if (!node || !workspacePath) return;
                          void reassignDraft({
                            draft,
                            nextWorkspacePath: workspacePath,
                            nextWorkspaceName: snapshot.config.name,
                            nextNodeId: node.id,
                            nextNodeTitle: node.title,
                          });
                        }}
                        className="prism-input h-6 max-w-[140px] px-1 text-[10px]"
                      >
                        <option value="" disabled>
                          选择节点
                        </option>
                        {snapshot.nodes.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.title}
                          </option>
                        ))}
                      </select>
                    )}
                    {draft.status === "pending" && needsProjectAssign && savedProjects.length > 0 && (
                      <select
                        aria-label="指派目标项目"
                        defaultValue=""
                        onChange={(e) => {
                          const proj = savedProjects.find((p) => p.path === e.target.value);
                          if (!proj) return;
                          void reassignDraft({
                            draft,
                            nextWorkspacePath: proj.path,
                            nextWorkspaceName: proj.name,
                            nextNodeId: draft.targetNodeId ?? "",
                            nextNodeTitle: draft.targetNodeTitle ?? null,
                          });
                        }}
                        className="prism-input h-6 max-w-[140px] px-1 text-[10px]"
                      >
                        <option value="" disabled>
                          指派项目
                        </option>
                        {savedProjects
                          .filter((p) => p.exists)
                          .map((p) => (
                            <option key={p.path} value={p.path}>
                              {p.name}
                            </option>
                          ))}
                      </select>
                    )}
                  </div>

                  {/* 改动摘要与成品预览 */}
                  {draft.changeSummary && (
                    <div
                      className="text-[10.5px] leading-snug"
                      style={{ color: "var(--prism-text-muted)" }}
                    >
                      {draft.changeSummary}
                    </div>
                  )}
                  <div
                    className="line-clamp-3 whitespace-pre-wrap rounded-lg px-2 py-1.5 text-[11px] leading-relaxed"
                    style={{
                      backgroundColor: "var(--prism-bg-pill)",
                      color: "var(--prism-text-primary)",
                    }}
                  >
                    {draft.proposedSummary || draft.extractedPreview}
                  </div>

                  {draft.rejectReason && (
                    <div
                      className="text-[10.5px]"
                      style={{ color: "var(--prism-st-blocked-fg)" }}
                    >
                      驳回原因：{draft.rejectReason}
                    </div>
                  )}

                  {/* 待审动作区 */}
                  {draft.status === "pending" && (
                    <>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {isCurrentWs && draft.targetNodeId && (
                          <button
                            type="button"
                            onClick={() => {
                              closeInboxPanel();
                              void selectNode(draft.targetNodeId!, true, true);
                            }}
                            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[10.5px] font-medium hover:opacity-90"
                            style={{
                              borderColor: "var(--prism-border-default)",
                              backgroundColor: "var(--prism-bg-pill)",
                              color: "var(--prism-text-primary)",
                            }}
                          >
                            <span>定位审稿</span>
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          </button>
                        )}
                        {draft.targetWorkspacePath && draft.targetNodeId && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleQuickAccept(draft)}
                            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-[10.5px] font-semibold hover:opacity-92 disabled:opacity-45"
                            style={{
                              backgroundColor: "var(--prism-st-done-hex)",
                              color: "#091712",
                            }}
                          >
                            <Check className="h-3 w-3" aria-hidden="true" />
                            <span>直接采纳</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handoffDraftToOrcaChat(draft)}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[10.5px] hover:opacity-90"
                          style={{
                            borderColor: "var(--prism-accent-border)",
                            backgroundColor: "var(--prism-accent-soft)",
                            color: "var(--prism-accent-text)",
                          }}
                        >
                          <Bot className="h-3 w-3" aria-hidden="true" />
                          <span>转交 Orca</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectingId(rejectingId === draft.id ? null : draft.id);
                            setRejectReason("");
                          }}
                          className="ml-auto cursor-pointer rounded-lg px-2 py-1 text-[10.5px] hover:opacity-90"
                          style={{ color: "var(--prism-st-blocked-fg)" }}
                        >
                          驳回
                        </button>
                      </div>

                      {rejectingId === draft.id && (
                        <div className="flex flex-col gap-1.5 rounded-lg border p-2" style={{ borderColor: "var(--prism-border-subtle)", backgroundColor: "var(--prism-bg-input)" }}>
                          <input
                            type="text"
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void handleConfirmReject(draft);
                            }}
                            placeholder="可选：留一句原因喂给习惯演化池（如：别用缩写）"
                            className="prism-input h-7 px-2 text-[11px]"
                          />
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setRejectingId(null)}
                              className="cursor-pointer rounded px-2 py-0.5 text-[10.5px]"
                              style={{ color: "var(--prism-text-muted)" }}
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleConfirmReject(draft)}
                              className="cursor-pointer rounded border px-2 py-0.5 text-[10.5px] font-semibold"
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
                    </>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
