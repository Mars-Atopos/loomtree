import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, FolderOpen, Upload, X } from "lucide-react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useWorkspaceStore } from "@/store/useWorkspaceStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { usePersonaStore } from "@/store/usePersonaStore";
import { useInboxStore } from "@/store/useInboxStore";
import { useUpdaterStore } from "@/store/useUpdaterStore";
import {
  configureGlobalInboxWatcherApi,
  isTauriRuntime,
  subscribeInboxDraftsChanged,
  subscribeInboxFilesDetected,
} from "@/services/tauriApi";
import { TopBar } from "@/components/layout/TopBar";
import { RightProjectSidebar } from "@/components/layout/RightProjectSidebar";
import { LeftNodeDrawer } from "@/components/layout/LeftNodeDrawer";
import { ProjectChatPanel } from "@/components/panels/ProjectChatPanel";
import { InboxPanel } from "@/components/panels/InboxPanel";
import { WorkflowCanvas } from "@/components/canvas/WorkflowCanvas";
import { NodeEditorModal } from "@/components/modals/NodeEditorModal";
import { NodeMergeModal } from "@/components/modals/NodeMergeModal";
import { PhaseEditorModal } from "@/components/modals/PhaseEditorModal";
import { ProjectSwitcherModal } from "@/components/modals/ProjectSwitcherModal";
import { SettingsModal } from "@/components/modals/SettingsModal";
import { UpdatePromptModal } from "@/components/modals/UpdatePromptModal";

export function App() {
  const bootstrap = useWorkspaceStore((s) => s.bootstrap);
  const workspacePath = useWorkspaceStore((s) => s.workspacePath);
  const snapshot = useWorkspaceStore((s) => s.snapshot);
  const isTauri = useWorkspaceStore((s) => s.isTauri);
  const globalInboxDir = useSettingsStore((s) => s.storage.globalInboxDir);
  const [dragHovering, setDragHovering] = useState(false);
  const [inboxToast, setInboxToast] = useState<string | null>(null);
  const error = useWorkspaceStore((s) => s.error);
  const dismissError = useWorkspaceStore((s) => s.dismissError);
  const lastSyncToast = useWorkspaceStore((s) => s.lastSyncToast);
  const dismissSyncToast = useWorkspaceStore((s) => s.dismissSyncToast);
  const openProjectSwitcher = useWorkspaceStore((s) => s.openProjectSwitcher);
  const browseAndOpenWorkspace = useWorkspaceStore(
    (s) => s.browseAndOpenWorkspace
  );

  useEffect(() => {
    void bootstrap();
    let timer: number | undefined;
    let cancelled = false;
    void (async () => {
      await Promise.all([
        useSettingsStore.getState().hydrateFromDisk(),
        usePersonaStore.getState().hydrateFromDisk(),
      ]);
      if (cancelled) return;
      await useUpdaterStore.getState().loadMeta();
      if (cancelled) return;
      if (useSettingsStore.getState().updates.autoCheckOnStartup) {
        timer = window.setTimeout(() => {
          void useUpdaterStore.getState().checkForUpdates({ silent: true });
        }, 2000);
      }
    })();
    return () => {
      cancelled = true;
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
    };
  }, [bootstrap]);

  // 全局快捷键：Ctrl+, 开关设置画板；F5 / Ctrl+R 原地无白屏刷新工作区与脚本
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable ||
            target.closest("[contenteditable='true']"))
      );
      if (inEditable) return;

      const isRefreshKey =
        e.key === "F5" ||
        ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "r");
      if (isRefreshKey) {
        const ws = useWorkspaceStore.getState();
        if (!ws.workspacePath) return;
        e.preventDefault();
        void ws.reloadWorkspace(undefined, { manual: true });
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "j") {
        const ws = useWorkspaceStore.getState();
        if (!ws.snapshot) return;
        e.preventDefault();
        ws.toggleChatPanel();
        return;
      }

      if (!(e.ctrlKey || e.metaKey) || e.key !== ",") return;
      e.preventDefault();
      const store = useSettingsStore.getState();
      if (store.settingsModalOpen) {
        store.closeSettings();
      } else {
        store.openSettings();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // 切换工作区时刷新收件箱草稿列表
  useEffect(() => {
    void useInboxStore.getState().refreshDrafts(workspacePath);
  }, [workspacePath]);

  // 同步全局收件箱监听目录
  useEffect(() => {
    if (!isTauriRuntime()) return;
    void configureGlobalInboxWatcherApi(globalInboxDir.trim()).catch(() => {});
  }, [globalInboxDir]);

  // 监听项目/全局收件箱新文件与草稿变更
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let autoTimer: number | undefined;
    const unsubs: Array<() => void> = [];

    void subscribeInboxFilesDetected(() => {
      if (disposed) return;
      if (!useSettingsStore.getState().storage.inboxAutoProcess) return;
      if (autoTimer !== undefined) window.clearTimeout(autoTimer);
      autoTimer = window.setTimeout(() => {
        const ws = useWorkspaceStore.getState().workspacePath;
        void useInboxStore.getState().scanNow(ws).then((msg) => {
          if (msg && msg.includes("待审合稿")) {
            setInboxToast(msg);
          }
        });
      }, 650);
    }).then((u) => {
      if (disposed) u();
      else unsubs.push(u);
    });

    void subscribeInboxDraftsChanged(() => {
      if (disposed) return;
      void useInboxStore
        .getState()
        .refreshDrafts(useWorkspaceStore.getState().workspacePath);
    }).then((u) => {
      if (disposed) u();
      else unsubs.push(u);
    });

    return () => {
      disposed = true;
      if (autoTimer !== undefined) window.clearTimeout(autoTimer);
      unsubs.forEach((fn) => fn());
    };
  }, []);

  // Tauri v2 窗口级文件拖拽投递到收件箱
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (disposed) return;
        const p = event.payload;
        if (p.type === "over" || p.type === "enter") {
          setDragHovering(true);
        } else if (p.type === "leave") {
          setDragHovering(false);
        } else if (p.type === "drop") {
          setDragHovering(false);
          if (p.paths && p.paths.length > 0) {
            const ws = useWorkspaceStore.getState().workspacePath;
            void useInboxStore
              .getState()
              .ingestAndScan(ws, p.paths)
              .then((msg) => {
                if (msg) setInboxToast(msg);
              });
          }
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!inboxToast) return;
    const t = window.setTimeout(() => setInboxToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [inboxToast]);

  // 同步结果 Toast 3.5 秒自动关闭
  useEffect(() => {
    if (!lastSyncToast) return;
    const timer = window.setTimeout(() => {
      dismissSyncToast();
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [dismissSyncToast, lastSyncToast]);

  const warnings = snapshot?.warnings ?? [];

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden"
      style={{
        backgroundColor: "var(--prism-bg-canvas)",
        color: "var(--prism-text-primary)",
      }}
    >
      <TopBar />

      {/* 非阻塞错误或 YAML 解析告警条 */}
      {(error || warnings.length > 0) && (
        <div
          className="flex items-center justify-between gap-3 border-b px-4 py-1.5 text-xs"
          style={{
            borderColor: "var(--prism-warn-bd)",
            backgroundColor: "var(--prism-warn-bg)",
            color: "var(--prism-warn-fg)",
          }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {error ??
                `扫描工作区时存在 ${warnings.length} 条告警（${warnings[0].path}: ${warnings[0].message}）`}
            </span>
          </div>
          {error && (
            <button
              type="button"
              onClick={dismissError}
              aria-label="关闭提示"
              className="cursor-pointer rounded p-0.5 hover:opacity-80"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* 常态两栏工作台：左+中全幅画布 + 右侧常驻项目栏；左侧节点详情按需浮层弹簧弹出 */}
      {snapshot ? (
        <main className="flex min-h-0 flex-1 overflow-hidden">
          <section className="relative min-w-0 flex-1 overflow-hidden">
            <WorkflowCanvas />
            <LeftNodeDrawer />
            <ProjectChatPanel />
            <InboxPanel />
          </section>
          <RightProjectSidebar />
        </main>
      ) : (
        <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
          <div
            className="flex h-14 w-14 items-center justify-center rounded-2xl border"
            style={{
              borderColor: "var(--prism-accent-border)",
              backgroundColor: "var(--prism-accent-soft)",
              color: "var(--prism-accent)",
            }}
          >
            <FolderOpen className="h-7 w-7" aria-hidden="true" />
          </div>
          <div className="max-w-md">
            <h1
              className="m-0 text-lg font-semibold"
              style={{ color: "var(--prism-text-primary)" }}
            >
              打开本地共享工作区
            </h1>
            <p
              className="mt-2 text-xs leading-relaxed"
              style={{ color: "var(--prism-text-muted)" }}
            >
              选择一个包含{" "}
              <code
                className="font-mono-heading rounded px-1 py-0.5"
                style={{
                  backgroundColor: "var(--prism-inline-code-bg)",
                  color: "var(--prism-inline-code-fg)",
                }}
              >
                workspace.json
              </code>{" "}
              与{" "}
              <code
                className="font-mono-heading rounded px-1 py-0.5"
                style={{
                  backgroundColor: "var(--prism-inline-code-bg)",
                  color: "var(--prism-inline-code-fg)",
                }}
              >
                nodes/
              </code>{" "}
              的本地目录，LoomTree 将实时监听外部 Agent 的文件更新并渲染渐进式复合工作流。
            </p>
          </div>
          {isTauri && (
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={openProjectSwitcher}
                className="inline-flex cursor-pointer items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-92"
                style={{
                  backgroundColor: "var(--prism-accent)",
                  color: "var(--prism-accent-fg)",
                }}
              >
                <FolderOpen className="h-4 w-4" aria-hidden="true" />
                <span>打开项目管理 / 新建项目</span>
              </button>
              <button
                type="button"
                onClick={() => void browseAndOpenWorkspace()}
                className="inline-flex cursor-pointer items-center gap-2 rounded-lg border px-4 py-2 text-xs font-medium transition-colors hover:opacity-90"
                style={{
                  borderColor: "var(--prism-border-default)",
                  backgroundColor: "var(--prism-bg-card)",
                  color: "var(--prism-text-primary)",
                }}
              >
                <span>直接选择已有目录</span>
              </button>
            </div>
          )}
        </main>
      )}

      {/* 全窗口文件拖拽投递遮罩 */}
      {dragHovering && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-8"
          style={{
            backgroundColor: "var(--prism-scrim)",
            backdropFilter: "blur(6px)",
          }}
        >
          <div
            className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-10 py-8 text-center"
            style={{
              borderColor: "var(--prism-accent)",
              backgroundColor: "var(--prism-bg-popover)",
              color: "var(--prism-text-primary)",
              boxShadow: "var(--prism-shadow-popover)",
            }}
          >
            <Upload
              className="h-8 w-8"
              style={{ color: "var(--prism-accent)" }}
              aria-hidden="true"
            />
            <div className="text-sm font-semibold">
              松手投递到收件箱并自动预处理
            </div>
            <div
              className="text-xs"
              style={{ color: "var(--prism-text-muted)" }}
            >
              支持 Markdown / txt / docx / pdf / csv / xlsx / 图片；原文件自动归入 .processed/ 留底
            </div>
          </div>
        </div>
      )}

      {/* 收件箱处理结果轻量提示 */}
      {inboxToast && (
        <div
          role="status"
          className="prism-glass-popover fixed bottom-16 right-4 z-50 flex max-w-[380px] items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
          style={{
            borderColor: "var(--prism-accent-border)",
            color: "var(--prism-accent-text)",
          }}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 leading-snug">{inboxToast}</span>
          <button
            type="button"
            onClick={() => setInboxToast(null)}
            aria-label="关闭收件箱提示"
            className="cursor-pointer rounded p-0.5 hover:opacity-80"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 同步结果轻量提示浮层 */}
      {lastSyncToast && (
        <div
          role="status"
          className="prism-glass-popover fixed bottom-4 right-4 z-50 flex max-w-[380px] items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
          style={{
            borderColor: lastSyncToast.ok
              ? "var(--prism-st-done-bd)"
              : "var(--prism-st-blocked-bd)",
            color: lastSyncToast.ok
              ? "var(--prism-st-done-fg)"
              : "var(--prism-st-blocked-fg)",
          }}
        >
          {lastSyncToast.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1 leading-snug">{lastSyncToast.text}</span>
          <button
            type="button"
            onClick={dismissSyncToast}
            aria-label="关闭同步提示"
            className="cursor-pointer rounded p-0.5 hover:opacity-80"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <NodeEditorModal />
      <NodeMergeModal />
      <PhaseEditorModal />
      <ProjectSwitcherModal />
      <SettingsModal />
      <UpdatePromptModal />
    </div>
  );
}

export default App;
