import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Folder,
  GitBranch,
  Inbox,
  LayoutGrid,
  MessageSquareText,
  Palette,
  Plus,
  Radio,
  RefreshCw,
  Settings,
} from "lucide-react";
import {
  ALL_NODE_STATUSES,
  NODE_STATUS_META,
  type NodeStatus,
} from "@/types/schema";
import { useWorkspaceStore } from "@/store/useWorkspaceStore";
import { PRISM_THEMES, useThemeStore } from "@/store/useThemeStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useInboxStore } from "@/store/useInboxStore";
import { useUpdaterStore } from "@/store/useUpdaterStore";
import { PrismRimOverlay } from "@/components/effects/PrismRimOverlay";
import { glideIndicator } from "@/utils/springMotion";

export function TopBar() {
  const snapshot = useWorkspaceStore((s) => s.snapshot);
  const workspacePath = useWorkspaceStore((s) => s.workspacePath);
  const watching = useWorkspaceStore((s) => s.watching);
  const lastEvent = useWorkspaceStore((s) => s.lastEvent);
  const loading = useWorkspaceStore((s) => s.loading);
  const refreshing = useWorkspaceStore((s) => s.refreshing);
  const statusFilter = useWorkspaceStore((s) => s.statusFilter);
  const showFalsified = useWorkspaceStore((s) => s.showFalsified);
  const canvasMode = useWorkspaceStore((s) => s.canvasMode);
  const isEditMode = canvasMode === "edit";
  const chatPanelOpen = useWorkspaceStore((s) => s.chatPanelOpen);
  const toggleChatPanel = useWorkspaceStore((s) => s.toggleChatPanel);
  const inboxPanelOpen = useInboxStore((s) => s.inboxPanelOpen);
  const toggleInboxPanel = useInboxStore((s) => s.toggleInboxPanel);
  const closeInboxPanel = useInboxStore((s) => s.closeInboxPanel);
  const pendingDraftCount = useInboxStore(
    (s) => s.drafts.filter((d) => d.status === "pending").length
  );

  const projectSwitcherOpen = useWorkspaceStore((s) => s.projectSwitcherOpen);
  const openProjectSwitcher = useWorkspaceStore((s) => s.openProjectSwitcher);
  const reloadWorkspace = useWorkspaceStore((s) => s.reloadWorkspace);
  const setStatusFilter = useWorkspaceStore((s) => s.setStatusFilter);
  const toggleShowFalsified = useWorkspaceStore((s) => s.toggleShowFalsified);
  const resetAutoLayout = useWorkspaceStore((s) => s.resetAutoLayout);
  const openCreateNodeModal = useWorkspaceStore((s) => s.openCreateNodeModal);
  const syncStatus = useWorkspaceStore((s) => s.syncStatus);

  const openSettings = useSettingsStore((s) => s.openSettings);
  const hasUnseenBadge = useUpdaterStore((s) => s.hasUnseenBadge);
  const availableUpdate = useUpdaterStore((s) => s.availableUpdate);
  const targetBot = useSettingsStore((s) => s.sync.targetBot);
  const syncMode = useSettingsStore((s) => s.sync.syncMode);
  const sessionStrategy = useSettingsStore((s) => s.sync.sessionStrategy);

  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement | null>(null);

  // 状态筛选 FLIP 滑动指示器
  const filterGroupRef = useRef<HTMLDivElement | null>(null);
  const filterBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const indicatorRef = useRef<HTMLSpanElement | null>(null);
  const prevIndicatorRectRef = useRef<DOMRect | null>(null);

  useLayoutEffect(() => {
    const group = filterGroupRef.current;
    const activeBtn = filterBtnRefs.current[statusFilter];
    const indicator = indicatorRef.current;
    if (!group || !activeBtn || !indicator) return;

    const groupRect = group.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    const prevRect = prevIndicatorRectRef.current;

    indicator.style.left = `${btnRect.left - groupRect.left}px`;
    indicator.style.top = `${btnRect.top - groupRect.top}px`;
    indicator.style.width = `${btnRect.width}px`;
    indicator.style.height = `${btnRect.height}px`;

    const nextRect = indicator.getBoundingClientRect();
    if (prevRect) {
      glideIndicator(indicator, prevRect, nextRect);
    }
    prevIndicatorRectRef.current = nextRect;
  }, [statusFilter, snapshot?.nodes.length]);

  // 点击外部或 Esc 关闭主题菜单
  useEffect(() => {
    if (!themeMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        themeMenuRef.current &&
        !themeMenuRef.current.contains(e.target as Node)
      ) {
        setThemeMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setThemeMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [themeMenuOpen]);

  const statusCounts = ALL_NODE_STATUSES.reduce<Record<NodeStatus, number>>(
    (acc, status) => {
      acc[status] =
        snapshot?.nodes.filter((n) => n.status === status).length ?? 0;
      return acc;
    },
    {
      UNSTARTED: 0,
      PLANNING: 0,
      IN_PROGRESS: 0,
      BLOCKED: 0,
      DONE: 0,
      FALSIFIED: 0,
    }
  );

  const lastPathHint = lastEvent?.changedPaths[0] ?? null;
  const activeThemeMeta =
    PRISM_THEMES.find((t) => t.id === theme) ?? PRISM_THEMES[0];
  const shortBotName = targetBot.trim().replace(/^bot:/i, "") || "未选Bot";
  const pendingCount = syncStatus?.pendingCount ?? 0;
  const boundSessionTitle =
    sessionStrategy === "project_dedicated"
      ? syncStatus?.projectSessionTitle
      : sessionStrategy === "bot_dedicated"
        ? syncStatus?.botSessionTitle
        : undefined;
  const chatBtnTitle =
    syncMode === "brief_only"
      ? `打开项目对话面板（Ctrl+J · 当前未同步 ${pendingCount} 条，可切换 OpenAI 兼容或 Orca 会话）`
      : sessionStrategy === "project_dedicated"
        ? `打开项目对话面板（Ctrl+J · 默认连接 Orca 项目独立会话${boundSessionTitle ? `「${boundSessionTitle}」` : ""}；画布改动实时写盘，发消息时自动附带 ${pendingCount} 条未同步变更）`
        : `打开项目对话面板（Ctrl+J · 默认连接 ${shortBotName}；画布改动实时写盘，发消息时自动附带 ${pendingCount} 条未同步变更）`;

  return (
    <header
      className="prism-glass-bar relative z-30 flex h-12 shrink-0 items-center justify-between gap-2.5 border-b px-3"
      style={{ borderColor: "var(--prism-border-default)" }}
    >
      <PrismRimOverlay borderRadius={0} radius={220} strokeWidth={1.1} />

      {/* 左侧：品牌 Logo（多项目切换入口）+ 当前项目名称（纯展示）+ 监听状态 */}
      <div className="relative z-10 flex min-w-0 items-center gap-2">
        <button
          id="loomtree-project-switcher-trigger"
          type="button"
          onClick={openProjectSwitcher}
          aria-haspopup="dialog"
          aria-expanded={projectSwitcherOpen}
          title="打开项目管理与切换（添加或新建项目）"
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-transparent px-1.5 py-1 transition-colors duration-150 hover:border-[var(--prism-border-default)] hover:bg-[var(--prism-bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-1"
          style={{ outlineColor: "var(--prism-ring)" }}
        >
          <div
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
            style={{
              borderColor: "var(--prism-accent-border)",
              backgroundColor: "var(--prism-accent-soft)",
              color: "var(--prism-accent)",
            }}
          >
            <GitBranch className="h-4 w-4" aria-hidden="true" />
          </div>
          <span
            className="font-mono-heading text-sm font-bold tracking-tight"
            style={{ color: "var(--prism-text-primary)" }}
          >
            LoomTree
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform duration-150 ${projectSwitcherOpen ? "rotate-180" : ""}`}
            style={{ color: "var(--prism-text-muted)" }}
            aria-hidden="true"
          />
        </button>

        <span style={{ color: "var(--prism-border-strong)" }}>/</span>

        <div
          title={workspacePath ? `当前工作区：${workspacePath}` : "尚未打开工作区（点击左侧 LoomTree 切换或新建）"}
          className="inline-flex max-w-[230px] select-none items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs"
          style={{
            borderColor: "var(--prism-border-default)",
            backgroundColor: "var(--prism-bg-card)",
            color: "var(--prism-text-primary)",
            boxShadow: "var(--prism-specular)",
          }}
        >
          <Folder
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: "var(--prism-st-done-hex)" }}
            aria-hidden="true"
          />
          <span className="truncate font-medium">
            {snapshot?.config.name ?? "未打开项目"}
          </span>
        </div>

        <div
          className="hidden items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] xl:inline-flex"
          style={{
            borderColor: watching
              ? "var(--prism-st-done-bd)"
              : "var(--prism-border-subtle)",
            backgroundColor: watching
              ? "var(--prism-st-done-bg)"
              : "var(--prism-bg-pill)",
            color: watching
              ? "var(--prism-st-done-fg)"
              : "var(--prism-text-muted)",
          }}
          title={
            lastPathHint
              ? `最近热更新: ${lastPathHint} (${lastEvent?.timestamp ?? ""})`
              : "文件系统监听状态"
          }
        >
          <Radio className="h-3 w-3" aria-hidden="true" />
          <span className="font-mono-heading max-w-[140px] truncate">
            {watching
              ? lastPathHint
                ? `同步 ${lastPathHint.split("/").slice(-2).join("/")}`
                : "实时监听中"
              : "未监听"}
          </span>
        </div>
      </div>

      {/* 中间：6 态筛选芯片（含 FLIP 物理弹簧滑块） */}
      <div
        ref={filterGroupRef}
        className="relative z-10 hidden shrink-0 items-center gap-0.5 rounded-lg border p-0.5 lg:flex"
        style={{
          borderColor: "var(--prism-border-default)",
          backgroundColor: "var(--prism-bg-pill)",
        }}
      >
        <span
          ref={indicatorRef}
          aria-hidden="true"
          className="pointer-events-none absolute rounded-md border"
          style={{
            borderColor: "var(--prism-border-strong)",
            backgroundColor: "var(--prism-bg-card)",
            boxShadow: "var(--prism-specular)",
          }}
        />
        <button
          ref={(el) => {
            filterBtnRefs.current.ALL = el;
          }}
          type="button"
          onClick={() => setStatusFilter("ALL")}
          className="relative z-10 shrink-0 cursor-pointer whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
          style={{
            color:
              statusFilter === "ALL"
                ? "var(--prism-text-primary)"
                : "var(--prism-text-muted)",
          }}
        >
          全部 {snapshot?.nodes.length ?? 0}
        </button>
        {ALL_NODE_STATUSES.map((st) => {
          const meta = NODE_STATUS_META[st];
          const count = statusCounts[st];
          const active = statusFilter === st;
          return (
            <button
              key={st}
              ref={(el) => {
                filterBtnRefs.current[st] = el;
              }}
              type="button"
              onClick={() => setStatusFilter(active ? "ALL" : st)}
              className="relative z-10 inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] transition-colors"
              style={{
                color: active ? meta.fgVar : "var(--prism-text-muted)",
                fontWeight: active ? 600 : 400,
              }}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: meta.hexVar }}
              />
              <span>{meta.shortLabel}</span>
              <span className="font-mono-heading text-[10px] opacity-80">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* 右侧：新建节点、同步给 Bot、搜索、主题、证伪显隐、重排、刷新、设置 */}
      <div className="relative z-10 flex items-center gap-1.5">
        {snapshot && isEditMode && (
          <button
            type="button"
            onClick={() => openCreateNodeModal(null)}
            title="新建工作流节点"
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-opacity hover:opacity-92"
            style={{
              backgroundColor: "var(--prism-accent)",
              color: "var(--prism-accent-fg)",
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden xl:inline">新建节点</span>
          </button>
        )}

        {snapshot && (
          <button
            type="button"
            onClick={toggleInboxPanel}
            aria-expanded={inboxPanelOpen}
            aria-label={
              pendingDraftCount > 0
                ? `打开收件箱（${pendingDraftCount} 份待审合稿）`
                : "打开收件箱"
            }
            title="打开收件箱与待审合稿（支持拖拽文件入窗）"
            className="relative inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition-colors hover:opacity-90"
            style={{
              borderColor: inboxPanelOpen
                ? "var(--prism-accent-border)"
                : pendingDraftCount > 0
                  ? "var(--prism-accent-border)"
                  : "var(--prism-border-default)",
              backgroundColor: inboxPanelOpen
                ? "var(--prism-accent-soft)"
                : pendingDraftCount > 0
                  ? "var(--prism-accent-soft)"
                  : "var(--prism-bg-card)",
              color:
                inboxPanelOpen || pendingDraftCount > 0
                  ? "var(--prism-accent-text)"
                  : "var(--prism-text-secondary)",
            }}
          >
            <Inbox className="h-3.5 w-3.5" aria-hidden="true" />
            <span>收件箱</span>
            {pendingDraftCount > 0 && (
              <span
                className="font-mono-heading inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold"
                style={{
                  backgroundColor: "var(--prism-accent)",
                  color: "var(--prism-accent-fg)",
                }}
              >
                {pendingDraftCount > 99 ? "99+" : pendingDraftCount}
              </span>
            )}
          </button>
        )}

        {snapshot && (
          <button
            type="button"
            onClick={() => {
              if (!chatPanelOpen) closeInboxPanel();
              toggleChatPanel();
            }}
            aria-expanded={chatPanelOpen}
            aria-label={chatPanelOpen ? "收起项目 AI 对话面板" : "打开项目 AI 对话面板"}
            title={chatBtnTitle}
            className="relative inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition-colors hover:opacity-90"
            style={{
              borderColor: chatPanelOpen
                ? "var(--prism-accent-border)"
                : pendingCount > 0
                  ? "var(--prism-st-progress-bd)"
                  : "var(--prism-border-default)",
              backgroundColor: chatPanelOpen
                ? "var(--prism-accent-soft)"
                : pendingCount > 0
                  ? "var(--prism-st-progress-bg)"
                  : "var(--prism-bg-card)",
              color: chatPanelOpen
                ? "var(--prism-accent-text)"
                : pendingCount > 0
                  ? "var(--prism-st-progress-fg)"
                  : "var(--prism-text-secondary)",
            }}
          >
            <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>AI 对话</span>
            {pendingCount > 0 && (
              <span
                className="font-mono-heading inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold"
                style={{
                  backgroundColor: "var(--prism-st-progress-hex)",
                  color: "#11100e",
                }}
              >
                {pendingCount > 99 ? "99+" : pendingCount}
              </span>
            )}
          </button>
        )}

        {/* 4 套 Obsidian Prism 主题切换器 */}
        <div ref={themeMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setThemeMenuOpen((v) => !v)}
            title={`切换配色主题（当前：${activeThemeMeta.label}）`}
            aria-label="切换配色主题"
            aria-expanded={themeMenuOpen}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-xs transition-colors hover:opacity-90"
            style={{
              borderColor: "var(--prism-border-default)",
              backgroundColor: "var(--prism-bg-card)",
              color: "var(--prism-text-secondary)",
            }}
          >
            <span
              className="h-2.5 w-2.5 rounded-full border"
              style={{
                backgroundColor: activeThemeMeta.swatchAccent,
                borderColor: "var(--prism-border-strong)",
              }}
            />
            <Palette className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          {themeMenuOpen && (
            <div
              role="menu"
              aria-label="Obsidian Prism 配色方案"
              className="prism-glass-popover absolute right-0 top-9 z-50 w-44 rounded-xl border p-1.5"
              style={{ borderColor: "var(--prism-border-strong)" }}
            >
              {PRISM_THEMES.map((item) => {
                const selected = item.id === theme;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={() => {
                      setTheme(item.id);
                      setThemeMenuOpen(false);
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors"
                    style={{
                      backgroundColor: selected
                        ? "var(--prism-accent-soft)"
                        : "transparent",
                      color: selected
                        ? "var(--prism-accent-text)"
                        : "var(--prism-text-secondary)",
                    }}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="inline-flex h-4 w-4 items-center justify-center rounded-full border"
                        style={{
                          backgroundColor: item.swatchBg,
                          borderColor: "var(--prism-border-strong)",
                        }}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: item.swatchAccent }}
                        />
                      </span>
                      <span className="font-medium">{item.label}</span>
                    </span>
                    {selected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={toggleShowFalsified}
          title={showFalsified ? "隐藏已证伪分支" : "显示已证伪分支"}
          aria-label={showFalsified ? "隐藏已证伪分支" : "显示已证伪分支"}
          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border transition-colors hover:opacity-90"
          style={{
            borderColor: showFalsified
              ? "var(--prism-border-default)"
              : "var(--prism-border-subtle)",
            backgroundColor: showFalsified
              ? "var(--prism-bg-card)"
              : "var(--prism-bg-pill)",
            color: showFalsified
              ? "var(--prism-text-secondary)"
              : "var(--prism-text-muted)",
          }}
        >
          {showFalsified ? (
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>

        {snapshot && isEditMode && (
          <button
            type="button"
            onClick={resetAutoLayout}
            title="重新按 Dagre 自动排版"
            aria-label="重新自动排版画布"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border transition-colors hover:opacity-90"
            style={{
              borderColor: "var(--prism-border-default)",
              backgroundColor: "var(--prism-bg-card)",
              color: "var(--prism-text-secondary)",
            }}
          >
            <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          onClick={() => void reloadWorkspace(undefined, { manual: true })}
          disabled={!workspacePath || loading || refreshing}
          aria-busy={refreshing}
          title="重新扫描工作区目录与当前脚本文本 (F5 / Ctrl+R)"
          aria-label="刷新工作区与脚本"
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          style={{
            borderColor: "var(--prism-border-default)",
            backgroundColor: "var(--prism-bg-card)",
            color: "var(--prism-text-secondary)",
          }}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading || refreshing ? "animate-spin" : ""}`}
            style={
              loading || refreshing
                ? { color: "var(--prism-st-done-hex)" }
                : undefined
            }
            aria-hidden="true"
          />
          <span>{refreshing ? "刷新中" : "刷新"}</span>
        </button>

        <button
          type="button"
          onClick={() => openSettings(hasUnseenBadge ? "updates" : undefined)}
          title={
            hasUnseenBadge && availableUpdate?.latestVersion
              ? `发现新版本 v${availableUpdate.latestVersion}（点击打开设置查看）`
              : "设置 (Ctrl+,)"
          }
          aria-label={
            hasUnseenBadge && availableUpdate?.latestVersion
              ? `打开设置（发现新版本 v${availableUpdate.latestVersion}）`
              : "打开设置"
          }
          className="relative inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border transition-colors hover:opacity-90"
          style={{
            borderColor: "var(--prism-border-default)",
            backgroundColor: "var(--prism-bg-card)",
            color: "var(--prism-text-secondary)",
          }}
        >
          <Settings className="h-3.5 w-3.5" aria-hidden="true" />
          {hasUnseenBadge && (
            <span
              aria-hidden="true"
              className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: "var(--prism-accent)" }}
            />
          )}
        </button>
      </div>
    </header>
  );
}
