import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  FolderOpen,
  FolderPlus,
  Layers,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { useWorkspaceStore } from "@/store/useWorkspaceStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { isTauriRuntime, pickDirectoryWithTitle } from "@/services/tauriApi";
import type { SavedProjectSummary } from "@/types/schema";
import { PrismRimOverlay } from "@/components/effects/PrismRimOverlay";
import { springAnimate } from "@/utils/springMotion";

function slugifyFolderName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || "loomtree-project";
}

function joinPath(parentDir: string, childName: string): string {
  const base = parentDir.trim().replace(/[\\/]+$/, "");
  const sep = base.includes("\\") ? "\\" : "/";
  return `${base}${sep}${childName}`;
}

function formatSyncBadge(project: SavedProjectSummary): {
  label: string;
  isBound: boolean;
  title: string;
} {
  if (project.boundProjectSessionTitle) {
    return {
      label: `项目独立会话 · 已绑定`,
      isBound: true,
      title: `复用会话「${project.boundProjectSessionTitle}」${project.lastSyncedAt ? ` · 上次同步 ${project.lastSyncedAt}` : ""}`,
    };
  }
  if (project.boundBotSessionTitle || project.boundBotTarget) {
    const shortBot = (project.boundBotTarget ?? "")
      .replace(/^bot:/i, "")
      .trim();
    return {
      label: shortBot ? `已连 Bot: ${shortBot}` : "Bot 专属会话 · 已绑定",
      isBound: true,
      title: `复用会话「${project.boundBotSessionTitle ?? shortBot}」${project.lastSyncedAt ? ` · 上次同步 ${project.lastSyncedAt}` : ""}`,
    };
  }
  return {
    label: "默认项目独立会话（尚未同步）",
    isBound: false,
    title: "平时修改仅记本地日志，首次点击顶栏纸飞机才会在该项目下创建独立 Orca 会话并绑定。",
  };
}

export function ProjectSwitcherModal() {
  const open = useWorkspaceStore((s) => s.projectSwitcherOpen);
  const closeProjectSwitcher = useWorkspaceStore((s) => s.closeProjectSwitcher);
  const savedProjects = useWorkspaceStore((s) => s.savedProjects);
  const savedProjectsLoading = useWorkspaceStore((s) => s.savedProjectsLoading);
  const refreshSavedProjects = useWorkspaceStore((s) => s.refreshSavedProjects);
  const openWorkspace = useWorkspaceStore((s) => s.openWorkspace);
  const importExistingProject = useWorkspaceStore((s) => s.importExistingProject);
  const createNewProject = useWorkspaceStore((s) => s.createNewProject);
  const removeProjectFromList = useWorkspaceStore((s) => s.removeProjectFromList);
  const defaultProjectsDir = useSettingsStore((s) => s.storage.defaultProjectsDir);

  const [mode, setMode] = useState<"list" | "create">("list");
  const [confirmRemovePath, setConfirmRemovePath] = useState<string | null>(null);
  const [switchingPath, setSwitchingPath] = useState<string | null>(null);

  // 新建项目表单
  const [newName, setNewName] = useState("");
  const [newParentDir, setNewParentDir] = useState("");
  const [newGoal, setNewGoal] = useState("");
  const [newFirstPhase, setNewFirstPhase] = useState("一期 · 核心架构与首批交付");
  const [newAnchor, setNewAnchor] = useState("");
  const [createAsSubdir, setCreateAsSubdir] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const primaryActionRef = useRef<HTMLButtonElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const resolvedTargetDir = useMemo(() => {
    const base = newParentDir.trim();
    if (!base) return "";
    if (!createAsSubdir) return base;
    return joinPath(base, slugifyFolderName(newName));
  }, [createAsSubdir, newName, newParentDir]);

  useEffect(() => {
    if (!open) {
      setMode("list");
      setConfirmRemovePath(null);
      setFormError(null);
      setSubmitting(false);
      return;
    }

    openerRef.current = document.activeElement as HTMLElement | null;
    if (!newParentDir && defaultProjectsDir.trim()) {
      setNewParentDir(defaultProjectsDir.trim());
    }
    void refreshSavedProjects();

    const frame = window.requestAnimationFrame(() => {
      primaryActionRef.current?.focus();
      springAnimate(
        dialogRef.current,
        [
          { opacity: 0, transform: "translate3d(0, 10px, 0) scale(0.968)" },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        ],
        { preset: "snappy", slot: "project-switcher-enter" }
      );
    });

    return () => {
      window.cancelAnimationFrame(frame);
      if (openerRef.current && document.body.contains(openerRef.current)) {
        openerRef.current.focus();
      } else {
        document.getElementById("loomtree-project-switcher-trigger")?.focus();
      }
    };
  }, [defaultProjectsDir, open, refreshSavedProjects]);

  useEffect(() => {
    if (open && mode === "create") {
      window.requestAnimationFrame(() => nameInputRef.current?.focus());
    }
  }, [mode, open]);

  // Esc 关闭与 Tab 焦点陷阱
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (mode === "create") {
          setMode("list");
        } else {
          closeProjectSwitcher();
        }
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
  }, [closeProjectSwitcher, mode, open]);

  if (!open) return null;

  const handleSwitchProject = async (project: SavedProjectSummary) => {
    if (!project.exists) return;
    if (project.isCurrent) {
      closeProjectSwitcher();
      return;
    }
    setSwitchingPath(project.path);
    try {
      await openWorkspace(project.path);
      closeProjectSwitcher();
    } finally {
      setSwitchingPath(null);
    }
  };

  const handlePickTargetDir = async () => {
    const dir = await pickDirectoryWithTitle(
      createAsSubdir ? "选择存放新项目的父文件夹" : "选择用于初始化的空文件夹"
    );
    if (dir) {
      setNewParentDir(dir);
      setFormError(null);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      setFormError("请先填写项目名称");
      nameInputRef.current?.focus();
      return;
    }
    if (!resolvedTargetDir) {
      setFormError("请选择项目存放文件夹");
      return;
    }

    setSubmitting(true);
    setFormError(null);
    const res = await createNewProject({
      targetDir: resolvedTargetDir,
      name: newName.trim(),
      goal: newGoal.trim(),
      globalAnchor: newAnchor.trim(),
      firstPhaseTitle: newFirstPhase.trim() || null,
    });
    setSubmitting(false);

    if (res.ok) {
      setNewName("");
      setNewGoal("");
      setNewAnchor("");
      setMode("list");
    } else {
      setFormError(res.error ?? "创建项目失败");
    }
  };

  const inTauri = isTauriRuntime();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--prism-scrim)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeProjectSwitcher();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="项目管理与切换"
        className="prism-glass-popover relative flex max-h-[82vh] w-full max-w-[680px] flex-col overflow-hidden rounded-2xl border"
        style={{
          borderColor: "var(--prism-border-strong)",
          backgroundColor: "var(--prism-bg-canvas)",
        }}
      >
        <PrismRimOverlay borderRadius={16} radius={260} strokeWidth={1.15} />

        {/* 顶部标题与双核心入口 */}
        <div
          className="relative z-10 flex flex-wrap items-center justify-between gap-2.5 border-b px-5 py-3.5"
          style={{ borderColor: "var(--prism-border-default)" }}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2
                className="m-0 text-sm font-semibold"
                style={{ color: "var(--prism-text-primary)" }}
              >
                {mode === "list" ? "项目管理" : "新建项目工作区"}
              </h2>
              {mode === "list" && (
                <span
                  className="font-mono-heading rounded-full border px-2 py-0.5 text-[10.5px]"
                  style={{
                    borderColor: "var(--prism-border-default)",
                    backgroundColor: "var(--prism-bg-pill)",
                    color: "var(--prism-text-muted)",
                  }}
                >
                  共 {savedProjects.length} 个项目
                </span>
              )}
            </div>
            <p
              className="m-0 mt-0.5 text-[11px]"
              style={{ color: "var(--prism-text-muted)" }}
            >
              {mode === "list"
                ? "每个项目对应独立本地文件夹与 Orca 独立会话，互不串台。"
                : "在空目录初始化标准 workspace.json、路线图、待办与首个阶段。"}
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            {mode === "list" && (
              <>
                <button
                  type="button"
                  onClick={() => void refreshSavedProjects()}
                  title="刷新项目列表与进度"
                  aria-label="刷新项目列表"
                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-1"
                  style={{
                    borderColor: "var(--prism-border-default)",
                    backgroundColor: "var(--prism-bg-card)",
                    color: "var(--prism-text-muted)",
                    outlineColor: "var(--prism-ring)",
                  }}
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${savedProjectsLoading ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                </button>
                <button
                  ref={primaryActionRef}
                  type="button"
                  disabled={!inTauri}
                  onClick={() => void importExistingProject()}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-45"
                  style={{
                    borderColor: "var(--prism-border-default)",
                    backgroundColor: "var(--prism-bg-card)",
                    color: "var(--prism-text-primary)",
                    outlineColor: "var(--prism-ring)",
                  }}
                >
                  <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>打开已有文件夹</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFormError(null);
                    setMode("create");
                  }}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-92 focus-visible:outline-2 focus-visible:outline-offset-1"
                  style={{
                    backgroundColor: "var(--prism-accent)",
                    color: "var(--prism-accent-fg)",
                    outlineColor: "var(--prism-ring)",
                  }}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>新建项目</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={closeProjectSwitcher}
              aria-label="关闭项目管理弹窗"
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-1"
              style={{
                borderColor: "var(--prism-border-default)",
                backgroundColor: "var(--prism-bg-card)",
                color: "var(--prism-text-muted)",
                outlineColor: "var(--prism-ring)",
              }}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* 主体内容 */}
        <div className="relative z-10 min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {mode === "list" ? (
            savedProjects.length === 0 ? (
              <div
                className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center"
                style={{
                  borderColor: "var(--prism-border-strong)",
                  backgroundColor: "var(--prism-bg-card)",
                }}
              >
                <FolderPlus
                  className="h-8 w-8"
                  style={{ color: "var(--prism-accent)" }}
                  aria-hidden="true"
                />
                <div>
                  <div
                    className="text-xs font-semibold"
                    style={{ color: "var(--prism-text-primary)" }}
                  >
                    还没有已登记的项目
                  </div>
                  <div
                    className="mt-1 text-[11px]"
                    style={{ color: "var(--prism-text-muted)" }}
                  >
                    点击右上角「新建项目」创建空白工作区，或点击「打开已有文件夹」导入目录。
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {savedProjects.map((proj) => {
                  const syncBadge = formatSyncBadge(proj);
                  const pct =
                    proj.nodeCount > 0
                      ? Math.round((proj.doneNodeCount / proj.nodeCount) * 100)
                      : 0;
                  const isConfirmingRemove = confirmRemovePath === proj.path;
                  const isSwitching = switchingPath === proj.path;

                  return (
                    <div
                      key={proj.path}
                      className="rounded-xl border p-3.5 transition-colors"
                      style={{
                        borderColor: proj.isCurrent
                          ? "var(--prism-accent-border)"
                          : !proj.exists
                            ? "var(--prism-warn-bd)"
                            : "var(--prism-border-default)",
                        backgroundColor: proj.isCurrent
                          ? "var(--prism-bg-card-active)"
                          : "var(--prism-bg-card)",
                        boxShadow: "var(--prism-specular)",
                      }}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <button
                          type="button"
                          disabled={!proj.exists || isSwitching}
                          onClick={() => void handleSwitchProject(proj)}
                          className="min-w-0 flex-1 cursor-pointer rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed"
                          style={{ outlineColor: "var(--prism-ring)" }}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="truncate text-sm font-semibold"
                              style={{ color: "var(--prism-text-primary)" }}
                            >
                              {proj.name}
                            </span>
                            {proj.isCurrent && (
                              <span
                                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: "var(--prism-accent-soft)",
                                  color: "var(--prism-accent-text)",
                                }}
                              >
                                <Check className="h-3 w-3" aria-hidden="true" />
                                <span>当前打开</span>
                              </span>
                            )}
                            {!proj.exists && (
                              <span
                                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                                style={{
                                  backgroundColor: "var(--prism-warn-bg)",
                                  color: "var(--prism-warn-fg)",
                                }}
                              >
                                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                <span>目录已移动或不存在</span>
                              </span>
                            )}
                            {proj.pendingSyncCount > 0 && proj.exists && (
                              <span
                                className="font-mono-heading rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: "var(--prism-st-progress-bg)",
                                  color: "var(--prism-st-progress-fg)",
                                }}
                              >
                                {proj.pendingSyncCount} 待同步
                              </span>
                            )}
                          </div>

                          {proj.goal && (
                            <p
                              className="m-0 mt-1 line-clamp-2 text-[11.5px] leading-relaxed"
                              style={{ color: "var(--prism-text-secondary)" }}
                            >
                              {proj.goal}
                            </p>
                          )}

                          <div
                            title={proj.path}
                            className="font-mono-heading mt-1.5 truncate text-[10.5px]"
                            style={{ color: "var(--prism-text-placeholder)" }}
                          >
                            {proj.path}
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center gap-2">
                            <span
                              className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px]"
                              style={{
                                borderColor: "var(--prism-border-subtle)",
                                backgroundColor: "var(--prism-bg-pill)",
                                color: "var(--prism-text-secondary)",
                              }}
                            >
                              <Layers className="h-3 w-3" aria-hidden="true" />
                              <span>
                                {proj.phaseCount} 阶段 · 完成 {proj.doneNodeCount}/{proj.nodeCount} 节点
                                {proj.nodeCount > 0 ? ` (${pct}%)` : ""}
                              </span>
                            </span>

                            <span
                              title={syncBadge.title}
                              className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px]"
                              style={{
                                borderColor: syncBadge.isBound
                                  ? "var(--prism-st-done-bd)"
                                  : "var(--prism-border-subtle)",
                                backgroundColor: syncBadge.isBound
                                  ? "var(--prism-st-done-bg)"
                                  : "var(--prism-bg-pill)",
                                color: syncBadge.isBound
                                  ? "var(--prism-st-done-fg)"
                                  : "var(--prism-text-muted)",
                              }}
                            >
                              <Bot className="h-3 w-3" aria-hidden="true" />
                              <span>{syncBadge.label}</span>
                            </span>
                          </div>
                        </button>

                        {/* 右侧操作：切换 / 移出列表 */}
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          {!proj.isCurrent && proj.exists && (
                            <button
                              type="button"
                              disabled={isSwitching}
                              onClick={() => void handleSwitchProject(proj)}
                              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold transition-opacity hover:opacity-92 focus-visible:outline-2 focus-visible:outline-offset-1"
                              style={{
                                backgroundColor: "var(--prism-accent)",
                                color: "var(--prism-accent-fg)",
                                outlineColor: "var(--prism-ring)",
                              }}
                            >
                              {isSwitching ? (
                                <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <span>切换</span>
                              )}
                            </button>
                          )}

                          {isConfirmingRemove ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  void removeProjectFromList(proj.path);
                                  setConfirmRemovePath(null);
                                }}
                                className="h-6 cursor-pointer rounded px-2 text-[10.5px] font-semibold"
                                style={{
                                  backgroundColor: "var(--prism-st-blocked-bg)",
                                  color: "var(--prism-st-blocked-fg)",
                                }}
                              >
                                确认移出
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRemovePath(null)}
                                className="h-6 cursor-pointer rounded px-1.5 text-[10.5px]"
                                style={{ color: "var(--prism-text-muted)" }}
                              >
                                取消
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRemovePath(proj.path)}
                              title="仅从项目管理列表移出，不删除磁盘文件夹或任何文件"
                              aria-label={`从列表移出 ${proj.name}`}
                              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[10.5px] transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-1"
                              style={{
                                color: "var(--prism-text-muted)",
                                outlineColor: "var(--prism-ring)",
                              }}
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                              <span>移出</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {isConfirmingRemove && (
                        <div
                          className="mt-2 rounded-lg border px-2.5 py-1.5 text-[10.5px]"
                          style={{
                            borderColor: "var(--prism-warn-bd)",
                            backgroundColor: "var(--prism-warn-bg)",
                            color: "var(--prism-warn-fg)",
                          }}
                        >
                          仅从 LoomTree 列表中移出记录，不会删除磁盘上的任何文件或文件夹。
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <form onSubmit={(e) => void handleCreateSubmit(e)} className="flex flex-col gap-3">
              <label className="flex flex-col gap-1.5">
                <span
                  className="text-xs font-medium"
                  style={{ color: "var(--prism-text-primary)" }}
                >
                  项目名称 <span style={{ color: "var(--prism-st-blocked-hex)" }}>*</span>
                </span>
                <input
                  ref={nameInputRef}
                  type="text"
                  value={newName}
                  onChange={(e) => {
                    setNewName(e.target.value);
                    setFormError(null);
                  }}
                  placeholder="例如：LoomTree 二期插件生态"
                  className="prism-input h-9 px-3 text-xs"
                />
              </label>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-xs font-medium"
                    style={{ color: "var(--prism-text-primary)" }}
                  >
                    存放目录 <span style={{ color: "var(--prism-st-blocked-hex)" }}>*</span>
                  </span>
                  <label
                    className="inline-flex cursor-pointer items-center gap-1.5 text-[11px]"
                    style={{ color: "var(--prism-text-muted)" }}
                  >
                    <input
                      type="checkbox"
                      checked={createAsSubdir}
                      onChange={(e) => setCreateAsSubdir(e.target.checked)}
                    />
                    <span>在父目录下自动建同名子文件夹</span>
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newParentDir}
                    onChange={(e) => {
                      setNewParentDir(e.target.value);
                      setFormError(null);
                    }}
                    placeholder={
                      createAsSubdir
                        ? "例如：D:\\Projects\\LoomTree"
                        : "请选择一个空的本地文件夹"
                    }
                    className="prism-input font-mono-heading h-9 min-w-0 flex-1 px-3 text-[11.5px]"
                  />
                  <button
                    type="button"
                    disabled={!inTauri}
                    onClick={() => void handlePickTargetDir()}
                    className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                    style={{
                      borderColor: "var(--prism-border-default)",
                      backgroundColor: "var(--prism-bg-card)",
                      color: "var(--prism-text-primary)",
                    }}
                  >
                    <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>选择目录</span>
                  </button>
                </div>
                {resolvedTargetDir && (
                  <div
                    className="font-mono-heading break-all text-[10.5px]"
                    style={{ color: "var(--prism-text-placeholder)" }}
                  >
                    将创建于：{resolvedTargetDir}
                  </div>
                )}
              </div>

              <label className="flex flex-col gap-1.5">
                <span
                  className="text-xs font-medium"
                  style={{ color: "var(--prism-text-secondary)" }}
                >
                  首期阶段名称（可选）
                </span>
                <input
                  type="text"
                  value={newFirstPhase}
                  onChange={(e) => setNewFirstPhase(e.target.value)}
                  placeholder="一期 · 核心架构与首批交付"
                  className="prism-input h-8 px-3 text-xs"
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span
                  className="text-xs font-medium"
                  style={{ color: "var(--prism-text-secondary)" }}
                >
                  项目主目标（可选）
                </span>
                <textarea
                  rows={2}
                  value={newGoal}
                  onChange={(e) => setNewGoal(e.target.value)}
                  placeholder="一句话描述这个项目最终要交付的结果..."
                  className="prism-input resize-none px-3 py-2 text-xs leading-relaxed"
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span
                  className="text-xs font-medium"
                  style={{ color: "var(--prism-text-secondary)" }}
                >
                  核心原则 / 红线（可选）
                </span>
                <textarea
                  rows={2}
                  value={newAnchor}
                  onChange={(e) => setNewAnchor(e.target.value)}
                  placeholder="记录不能违反的约束或口径原则..."
                  className="prism-input resize-none px-3 py-2 text-xs leading-relaxed"
                />
              </label>

              {formError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs"
                  style={{
                    borderColor: "var(--prism-st-blocked-bd)",
                    backgroundColor: "var(--prism-st-blocked-bg)",
                    color: "var(--prism-st-blocked-fg)",
                  }}
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="mt-1 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode("list");
                    setFormError(null);
                  }}
                  className="h-8 cursor-pointer rounded-lg border px-3.5 text-xs transition-colors hover:opacity-90"
                  style={{
                    borderColor: "var(--prism-border-default)",
                    backgroundColor: "var(--prism-bg-card)",
                    color: "var(--prism-text-secondary)",
                  }}
                >
                  返回列表
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-4 text-xs font-semibold transition-opacity hover:opacity-92 disabled:cursor-not-allowed disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--prism-accent)",
                    color: "var(--prism-accent-fg)",
                  }}
                >
                  {submitting ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{submitting ? "创建中..." : "创建并打开"}</span>
                </button>
              </div>
            </form>
          )}
        </div>

        {/* 底部说明 */}
        {mode === "list" && (
          <div
            className="relative z-10 flex items-center justify-between border-t px-5 py-2.5 text-[11px]"
            style={{
              borderColor: "var(--prism-border-default)",
              color: "var(--prism-text-muted)",
            }}
          >
            <span>点击项目卡片即可切换工作区；移出仅清除列表记录，不删除磁盘文件。</span>
            <button
              type="button"
              onClick={closeProjectSwitcher}
              className="h-7 shrink-0 cursor-pointer rounded-lg border px-3 text-xs font-medium transition-colors hover:opacity-90"
              style={{
                borderColor: "var(--prism-border-default)",
                backgroundColor: "var(--prism-bg-card)",
                color: "var(--prism-text-primary)",
              }}
            >
              关闭
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
