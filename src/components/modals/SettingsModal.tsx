import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Blocks,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileCode2,
  FolderCog,
  FolderOpen,
  HardDrive,
  KeyRound,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { PRISM_THEMES, useThemeStore } from "@/store/useThemeStore";
import {
  type MotionTier,
  type SettingsTabId,
  type TargetFps,
  useSettingsStore,
} from "@/store/useSettingsStore";
import { useUpdaterStore } from "@/store/useUpdaterStore";
import { useWorkspaceStore } from "@/store/useWorkspaceStore";
import {
  clearOpenAiApiKeyApi,
  configureGlobalInboxWatcherApi,
  exportPersonaSkillApi,
  hasOpenAiApiKeyApi,
  inspectWorkspaceTrashApi,
  isTauriRuntime,
  listLocalOrcaBotsApi,
  pickDirectoryWithTitle,
  previewPersonaSkillMarkdownApi,
  saveOpenAiApiKeyApi,
} from "@/services/tauriApi";
import { usePersonaStore } from "@/store/usePersonaStore";
import type {
  LocalOrcaBotInfo,
  SyncSessionStrategy,
  TrashSummary,
} from "@/types/schema";
import { PrismRimOverlay } from "@/components/effects/PrismRimOverlay";
import { AutopilotHostingCard } from "@/components/modals/AutopilotHostingCard";
import { glideIndicator, springAnimate } from "@/utils/springMotion";
import type { CanvasInputMode } from "@/hooks/useCanvasGestures";

const CANVAS_INPUT_MODE_KEY = "loomtree.canvasInputMode";
export const CANVAS_INPUT_MODE_EVENT = "loomtree:canvas-input-mode-changed";

interface NavItem {
  id: SettingsTabId;
  label: string;
  desc: string;
  icon: typeof Palette;
  badge?: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: "appearance", label: "外观与动效", desc: "主题、帧率与流光", icon: Palette },
  { id: "canvas", label: "画布与触摸板", desc: "手势与灵敏度", icon: SlidersHorizontal },
  { id: "storage", label: "工作区与存储", desc: "目录、缓存与回收站", icon: HardDrive },
  { id: "sync", label: "Orca 同步", desc: "独立会话与复用策略", icon: Bot },
  { id: "persona", label: "数字分身", desc: "口径、禁黑话与工作法", icon: UserCheck },
  { id: "updates", label: "软件更新", desc: "版本检查与更新源", icon: Download },
  { id: "api", label: "API 与模型", desc: "OpenAI 兼容与密钥", icon: KeyRound },
  { id: "plugins", label: "插件扩展", desc: "SPEC §8 插槽（预留）", icon: Blocks, badge: "预留" },
];

const MOTION_TIERS: Array<{ id: MotionTier; label: string; desc: string }> = [
  { id: "ultra", label: "物理弹簧", desc: "240Hz 二阶阻尼全开" },
  { id: "standard", label: "标准缓动", desc: "柔和流畅过渡" },
  { id: "subtle", label: "轻量微动", desc: "短时长极简反馈" },
  { id: "off", label: "关闭动效", desc: "零动画省电优先" },
];

const FPS_OPTIONS: Array<{ value: TargetFps; label: string; hint: string }> = [
  { value: "native", label: "原生", hint: "随屏幕刷新率（0ms）" },
  { value: 180, label: "180 fps", hint: "最小间隔 4.8ms" },
  { value: 120, label: "120 fps", hint: "最小间隔 7.5ms" },
  { value: 60, label: "60 fps", hint: "最小间隔 15.2ms" },
];

const INPUT_MODE_OPTIONS: Array<{ id: CanvasInputMode; label: string; desc: string }> = [
  { id: "auto", label: "自动识别", desc: "按输入特征实时分流" },
  { id: "trackpad", label: "触摸板优先", desc: "左放大 / 右缩小，双指轻拍回全图" },
  { id: "mouse", label: "鼠标优先", desc: "滚轮直接缩放，保留右键菜单" },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readCanvasInputMode(): CanvasInputMode {
  try {
    const raw = window.localStorage.getItem(CANVAS_INPUT_MODE_KEY);
    if (raw === "auto" || raw === "trackpad" || raw === "mouse") return raw;
  } catch {
    // 忽略受限存储
  }
  return "auto";
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div
      className="flex items-center justify-between gap-4 rounded-xl border px-3.5 py-2.5"
      style={{
        borderColor: "var(--prism-border-subtle)",
        backgroundColor: "var(--prism-bg-card)",
      }}
    >
      <div className="min-w-0">
        <div
          className="text-xs font-medium"
          style={{ color: "var(--prism-text-primary)" }}
        >
          {label}
        </div>
        <div
          className="mt-0.5 text-[11px] leading-snug"
          style={{ color: "var(--prism-text-muted)" }}
        >
          {description}
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors"
        style={{
          borderColor: checked
            ? "var(--prism-accent-border)"
            : "var(--prism-border-strong)",
          backgroundColor: checked
            ? "var(--prism-accent)"
            : "var(--prism-bg-pill)",
        }}
      >
        <span
          className="inline-block h-3.5 w-3.5 rounded-full transition-transform duration-150"
          style={{
            backgroundColor: checked
              ? "var(--prism-accent-fg)"
              : "var(--prism-text-muted)",
            transform: checked ? "translateX(17px)" : "translateX(3px)",
          }}
        />
      </button>
    </div>
  );
}

function SectionHeading({
  title,
  subtitle,
}: {
  title: string;
  subtitle: string;
}) {
  return (
    <div className="mb-3.5">
      <h3
        className="m-0 text-sm font-semibold"
        style={{ color: "var(--prism-text-primary)" }}
      >
        {title}
      </h3>
      <p
        className="m-0 mt-1 text-[11.5px] leading-relaxed"
        style={{ color: "var(--prism-text-muted)" }}
      >
        {subtitle}
      </p>
    </div>
  );
}

export function SettingsModal() {
  const open = useSettingsStore((s) => s.settingsModalOpen);
  const activeTab = useSettingsStore((s) => s.activeSettingsTab);
  const closeSettings = useSettingsStore((s) => s.closeSettings);
  const setActiveTab = useSettingsStore((s) => s.setActiveSettingsTab);
  const appearance = useSettingsStore((s) => s.appearance);
  const canvas = useSettingsStore((s) => s.canvas);
  const storage = useSettingsStore((s) => s.storage);
  const sync = useSettingsStore((s) => s.sync);
  const updates = useSettingsStore((s) => s.updates);
  const api = useSettingsStore((s) => s.api);
  const plugins = useSettingsStore((s) => s.plugins);
  const updateAppearance = useSettingsStore((s) => s.updateAppearance);
  const updateCanvas = useSettingsStore((s) => s.updateCanvas);
  const updateStorage = useSettingsStore((s) => s.updateStorage);
  const updateSync = useSettingsStore((s) => s.updateSync);
  const updateUpdates = useSettingsStore((s) => s.updateUpdates);
  const updateApi = useSettingsStore((s) => s.updateApi);
  const updatePlugins = useSettingsStore((s) => s.updatePlugins);
  const resetDefaults = useSettingsStore((s) => s.resetDefaults);

  const updateMeta = useUpdaterStore((s) => s.meta);
  const updateStatus = useUpdaterStore((s) => s.status);
  const availableUpdate = useUpdaterStore((s) => s.availableUpdate);
  const lastCheckedAt = useUpdaterStore((s) => s.lastCheckedAt);
  const updateErrorMessage = useUpdaterStore((s) => s.errorMessage);
  const hasUnseenBadge = useUpdaterStore((s) => s.hasUnseenBadge);
  const checkForUpdates = useUpdaterStore((s) => s.checkForUpdates);
  const openUpdatePrompt = useUpdaterStore((s) => s.openPrompt);

  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);

  const workspacePath = useWorkspaceStore((s) => s.workspacePath);
  const syncStatus = useWorkspaceStore((s) => s.syncStatus);
  const syncingToBot = useWorkspaceStore((s) => s.syncingToBot);
  const refreshSyncStatus = useWorkspaceStore((s) => s.refreshSyncStatus);
  const pushSyncToBot = useWorkspaceStore((s) => s.pushSyncToBot);
  const resetSyncSessionBinding = useWorkspaceStore(
    (s) => s.resetSyncSessionBinding
  );

  const [inputMode, setInputMode] = useState<CanvasInputMode>(readCanvasInputMode);
  const [trashSummary, setTrashSummary] = useState<TrashSummary | null>(null);
  const [trashLoading, setTrashLoading] = useState(false);
  const [localBots, setLocalBots] = useState<LocalOrcaBotInfo[]>([]);
  const [localBotsLoading, setLocalBotsLoading] = useState(false);
  const [hasOpenAiKey, setHasOpenAiKey] = useState(false);
  const [openAiKeyDraft, setOpenAiKeyDraft] = useState("");
  const [openAiKeyMsg, setOpenAiKeyMsg] = useState<string | null>(null);
  const [openAiKeyBusy, setOpenAiKeyBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const navGroupRef = useRef<HTMLDivElement | null>(null);
  const navBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const navIndicatorRef = useRef<HTMLSpanElement | null>(null);
  const prevNavRectRef = useRef<DOMRect | null>(null);
  const paneRef = useRef<HTMLDivElement | null>(null);

  // 打开时同步 inputMode、焦点管理与弹簧入场
  useEffect(() => {
    if (!open) {
      prevNavRectRef.current = null;
      setConfirmReset(false);
      return;
    }

    openerRef.current = document.activeElement as HTMLElement | null;
    setInputMode(readCanvasInputMode());

    const frame = window.requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
      springAnimate(
        dialogRef.current,
        [
          { opacity: 0, transform: "translate3d(0, 12px, 0) scale(0.965)" },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        ],
        { preset: "snappy", slot: "settings-enter" }
      );
    });

    return () => {
      window.cancelAnimationFrame(frame);
      if (openerRef.current && document.body.contains(openerRef.current)) {
        openerRef.current.focus();
      }
    };
  }, [open]);

  // 键盘 Esc 关闭与 Tab 焦点陷阱
  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeSettings();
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
  }, [closeSettings, open]);

  // 左侧导航 FLIP 滑动指示条
  useLayoutEffect(() => {
    if (!open) return;
    const group = navGroupRef.current;
    const activeBtn = navBtnRefs.current[activeTab];
    const indicator = navIndicatorRef.current;
    if (!group || !activeBtn || !indicator) return;

    const groupRect = group.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    const prevRect = prevNavRectRef.current;

    indicator.style.left = `${btnRect.left - groupRect.left}px`;
    indicator.style.top = `${btnRect.top - groupRect.top}px`;
    indicator.style.width = `${btnRect.width}px`;
    indicator.style.height = `${btnRect.height}px`;

    const nextRect = indicator.getBoundingClientRect();
    if (prevRect) {
      glideIndicator(indicator, prevRect, nextRect);
    }
    prevNavRectRef.current = nextRect;
  }, [activeTab, open]);

  // 切换分类时右侧内容轻柔入场
  useEffect(() => {
    if (!open || !paneRef.current) return;
    springAnimate(
      paneRef.current,
      [
        { opacity: 0.35, transform: "translate3d(0, 5px, 0)" },
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
      ],
      { preset: "snappy", durationMs: 180, slot: "tab-fade" }
    );
  }, [activeTab, open]);

  // 切换到存储栏时读取回收站信息
  useEffect(() => {
    if (!open || activeTab !== "storage" || !workspacePath || !isTauriRuntime()) {
      return;
    }
    let cancelled = false;
    setTrashLoading(true);
    inspectWorkspaceTrashApi(workspacePath)
      .then((res) => {
        if (!cancelled) {
          setTrashSummary(res);
          setTrashLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTrashSummary(null);
          setTrashLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, open, workspacePath]);

  const refreshLocalBots = async () => {
    if (!isTauriRuntime()) return;
    setLocalBotsLoading(true);
    try {
      const bots = await listLocalOrcaBotsApi(sync.orcaCliPath);
      setLocalBots(bots);
    } catch {
      setLocalBots([]);
    } finally {
      setLocalBotsLoading(false);
    }
  };

  // 切换到同步栏时刷新变更状态与本机 Orca Bot 列表
  useEffect(() => {
    if (open && activeTab === "sync") {
      void refreshSyncStatus();
      void refreshLocalBots();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, open, refreshSyncStatus, sync.orcaCliPath]);

  // 切换到软件更新栏时加载应用版本信息
  useEffect(() => {
    if (open && activeTab === "updates") {
      void useUpdaterStore.getState().loadMeta();
    }
    if (open && activeTab === "api") {
      setOpenAiKeyMsg(null);
      void hasOpenAiApiKeyApi().then((ok) => setHasOpenAiKey(ok));
    }
  }, [activeTab, open]);

  const activeNavMeta = useMemo(
    () => NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0],
    [activeTab]
  );

  if (!open) return null;

  const handleSelectInputMode = (next: CanvasInputMode) => {
    setInputMode(next);
    try {
      window.localStorage.setItem(CANVAS_INPUT_MODE_KEY, next);
    } catch {
      // 忽略受限存储
    }
    window.dispatchEvent(new CustomEvent(CANVAS_INPUT_MODE_EVENT, { detail: next }));
  };

  const handlePickProjectsDir = async () => {
    const dir = await pickDirectoryWithTitle("选择默认工作区根目录");
    if (dir) {
      updateStorage({ defaultProjectsDir: dir });
    }
  };

  const handlePickSyncProjectDir = async () => {
    const dir = await pickDirectoryWithTitle("选择独立会话关联的目标项目目录");
    if (dir) {
      updateSync({ projectDirOverride: dir });
    }
  };

  const shortBotName = sync.targetBot.trim().replace(/^bot:/i, "") || "Bot";
  const activeStrategy = sync.sessionStrategy ?? "project_dedicated";
  const activeBoundId =
    activeStrategy === "project_dedicated"
      ? syncStatus?.projectSessionId
      : activeStrategy === "bot_dedicated"
        ? syncStatus?.botSessionId
        : undefined;
  const activeBoundTitle =
    activeStrategy === "project_dedicated"
      ? syncStatus?.projectSessionTitle
      : activeStrategy === "bot_dedicated"
        ? syncStatus?.botSessionTitle
        : undefined;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{
        backgroundColor: "var(--prism-scrim)",
        backdropFilter: "blur(6px)",
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          closeSettings();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        className="relative flex h-[580px] max-h-[86vh] w-[860px] max-w-[92vw] overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: "var(--prism-bg-canvas)",
          borderColor: "var(--prism-border-strong)",
          boxShadow: "var(--prism-specular), var(--prism-shadow-popover)",
        }}
      >
        <PrismRimOverlay borderRadius={16} radius={240} strokeWidth={1.25} />

        {/* 左侧分类导航（不透明实体表面） */}
        <aside
          className="relative z-10 flex w-[224px] shrink-0 flex-col border-r p-3"
          style={{
            backgroundColor: "var(--prism-bg-sidebar)",
            borderColor: "var(--prism-border-default)",
          }}
        >
          <div className="mb-3 flex items-center gap-2 px-2 pt-1">
            <div
              className="flex h-7 w-7 items-center justify-center rounded-lg border"
              style={{
                borderColor: "var(--prism-accent-border)",
                backgroundColor: "var(--prism-accent-soft)",
                color: "var(--prism-accent)",
              }}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="settings-modal-title"
                className="m-0 text-xs font-semibold"
                style={{ color: "var(--prism-text-primary)" }}
              >
                偏好设置
              </h2>
              <div
                className="font-mono-heading text-[10px]"
                style={{ color: "var(--prism-text-muted)" }}
              >
                Ctrl+, 快速开关
              </div>
            </div>
          </div>

          <div ref={navGroupRef} className="relative flex flex-1 flex-col gap-1">
            <span
              ref={navIndicatorRef}
              aria-hidden="true"
              className="pointer-events-none absolute rounded-xl border"
              style={{
                borderColor: "var(--prism-accent-border)",
                backgroundColor: "var(--prism-accent-soft)",
              }}
            />
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const selected = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    navBtnRefs.current[item.id] = el;
                  }}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className="relative z-10 flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors"
                  style={{
                    color: selected
                      ? "var(--prism-accent-text)"
                      : "var(--prism-text-secondary)",
                  }}
                >
                  <Icon
                    className="h-4 w-4 shrink-0"
                    style={{
                      color: selected
                        ? "var(--prism-accent)"
                        : "var(--prism-text-muted)",
                    }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-medium">
                        {item.label}
                      </span>
                      {item.id === "updates" && hasUnseenBadge && (
                        <span
                          aria-label="有可用新版本"
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: "var(--prism-accent)" }}
                        />
                      )}
                      {item.badge && (
                        <span
                          className="rounded px-1 py-0.5 text-[9px] font-medium"
                          style={{
                            backgroundColor: "var(--prism-bg-pill)",
                            color: "var(--prism-text-muted)",
                          }}
                        >
                          {item.badge}
                        </span>
                      )}
                    </div>
                    <div
                      className="truncate text-[10px]"
                      style={{ color: "var(--prism-text-muted)" }}
                    >
                      {item.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <div
            className="mt-2 rounded-lg border px-2.5 py-2 text-[10.5px] leading-relaxed"
            style={{
              borderColor: "var(--prism-border-subtle)",
              backgroundColor: "var(--prism-bg-card)",
              color: "var(--prism-text-muted)",
            }}
          >
            改动自动实时保存至本地{" "}
            <code
              className="font-mono-heading rounded px-1"
              style={{
                backgroundColor: "var(--prism-inline-code-bg)",
                color: "var(--prism-inline-code-fg)",
              }}
            >
              app_settings.json
            </code>
          </div>
        </aside>

        {/* 右侧配置内容区（不透明实体表面） */}
        <div
          className="relative z-10 flex min-w-0 flex-1 flex-col"
          style={{ backgroundColor: "var(--prism-bg-canvas)" }}
        >
          {/* 顶栏 */}
          <div
            className="flex items-center justify-between border-b px-5 py-3"
            style={{ borderColor: "var(--prism-border-default)" }}
          >
            <div className="flex items-center gap-2">
              <activeNavMeta.icon
                className="h-4 w-4"
                style={{ color: "var(--prism-accent)" }}
                aria-hidden="true"
              />
              <span
                className="text-xs font-semibold"
                style={{ color: "var(--prism-text-primary)" }}
              >
                {activeNavMeta.label}
              </span>
            </div>
            <button
              ref={closeBtnRef}
              type="button"
              onClick={closeSettings}
              aria-label="关闭设置面板"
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

          {/* 滚动主体 */}
          <div ref={paneRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {activeTab === "appearance" && (
              <div className="flex flex-col gap-3">
                <SectionHeading
                  title="主题配色（与顶栏实时联动）"
                  subtitle="四套 Obsidian Prism 光学配色全部共用语义 Token，切换后主界面、代码高亮与本画板同步变色。"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  {PRISM_THEMES.map((item) => {
                    const selected = item.id === theme;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setTheme(item.id)}
                        className="flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors"
                        style={{
                          borderColor: selected
                            ? "var(--prism-accent-border)"
                            : "var(--prism-border-default)",
                          backgroundColor: selected
                            ? "var(--prism-accent-soft)"
                            : "var(--prism-bg-card)",
                        }}
                      >
                        <div className="flex items-center gap-2.5">
                          <span
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border"
                            style={{
                              backgroundColor: item.swatchBg,
                              borderColor: "var(--prism-border-strong)",
                            }}
                          >
                            <span
                              className="h-3 w-3 rounded-full"
                              style={{ backgroundColor: item.swatchAccent }}
                            />
                          </span>
                          <div>
                            <div
                              className="text-xs font-medium"
                              style={{ color: "var(--prism-text-primary)" }}
                            >
                              {item.label}
                            </div>
                            <div
                              className="text-[10.5px]"
                              style={{ color: "var(--prism-text-muted)" }}
                            >
                              {item.isDark ? "深色光学表面" : "浅色高对比"}
                            </div>
                          </div>
                        </div>
                        {selected && (
                          <Check
                            className="h-4 w-4 shrink-0"
                            style={{ color: "var(--prism-accent)" }}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2">
                  <div
                    className="mb-2 text-xs font-semibold"
                    style={{ color: "var(--prism-text-primary)" }}
                  >
                    动效物理档位
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {MOTION_TIERS.map((tier) => {
                      const active = appearance.motionTier === tier.id;
                      return (
                        <button
                          key={tier.id}
                          type="button"
                          onClick={() => updateAppearance({ motionTier: tier.id })}
                          className="cursor-pointer rounded-xl border px-3 py-2 text-left transition-colors"
                          style={{
                            borderColor: active
                              ? "var(--prism-accent-border)"
                              : "var(--prism-border-subtle)",
                            backgroundColor: active
                              ? "var(--prism-accent-soft)"
                              : "var(--prism-bg-card)",
                          }}
                        >
                          <div
                            className="text-xs font-medium"
                            style={{
                              color: active
                                ? "var(--prism-accent-text)"
                                : "var(--prism-text-primary)",
                            }}
                          >
                            {tier.label}
                          </div>
                          <div
                            className="mt-0.5 text-[10.5px]"
                            style={{ color: "var(--prism-text-muted)" }}
                          >
                            {tier.desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-1">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span
                      className="text-xs font-semibold"
                      style={{ color: "var(--prism-text-primary)" }}
                    >
                      棱镜流光帧率上限
                    </span>
                    <span
                      className="text-[10.5px]"
                      style={{ color: "var(--prism-text-muted)" }}
                    >
                      控制最小帧间隔用于省电，提高帧率几乎不增加内存占用
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {FPS_OPTIONS.map((opt) => {
                      const active = appearance.targetFps === opt.value;
                      return (
                        <button
                          key={String(opt.value)}
                          type="button"
                          onClick={() => updateAppearance({ targetFps: opt.value })}
                          title={opt.hint}
                          className="cursor-pointer rounded-xl border px-2 py-2 text-center transition-colors"
                          style={{
                            borderColor: active
                              ? "var(--prism-accent-border)"
                              : "var(--prism-border-subtle)",
                            backgroundColor: active
                              ? "var(--prism-accent-soft)"
                              : "var(--prism-bg-card)",
                          }}
                        >
                          <div
                            className="font-mono-heading text-xs font-semibold"
                            style={{
                              color: active
                                ? "var(--prism-accent-text)"
                                : "var(--prism-text-primary)",
                            }}
                          >
                            {opt.label}
                          </div>
                          <div
                            className="mt-0.5 text-[9.5px]"
                            style={{ color: "var(--prism-text-muted)" }}
                          >
                            {opt.value === "native" ? "不限间隔" : opt.hint.replace("最小间隔 ", "")}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-1 flex flex-col gap-2">
                  <ToggleRow
                    label="棱镜近场流光描边"
                    description="指针靠近顶栏、弹窗和选中节点时绘制主题色光谱描边。"
                    checked={appearance.prismRimEnabled}
                    onChange={(v) => updateAppearance({ prismRimEnabled: v })}
                  />

                  {appearance.prismRimEnabled && (
                    <div
                      className="rounded-xl border px-3.5 py-2.5"
                      style={{
                        borderColor: "var(--prism-border-subtle)",
                        backgroundColor: "var(--prism-bg-card)",
                      }}
                    >
                      <div className="mb-1.5 flex items-center justify-between text-xs">
                        <span style={{ color: "var(--prism-text-primary)" }}>
                          流光强度
                        </span>
                        <span
                          className="font-mono-heading text-[11px]"
                          style={{ color: "var(--prism-accent-text)" }}
                        >
                          {Math.round(appearance.prismRimIntensity * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.2}
                        max={1}
                        step={0.05}
                        value={appearance.prismRimIntensity}
                        onChange={(e) =>
                          updateAppearance({
                            prismRimIntensity: Number(e.target.value),
                          })
                        }
                        className="w-full cursor-pointer accent-[var(--prism-accent)]"
                      />
                    </div>
                  )}

                  <ToggleRow
                    label="玻璃光标倒影"
                    description="指针贴近卡片时在表面叠加微弱径向高光倒影（小面积容器生效）。"
                    checked={appearance.prismRimReflection}
                    onChange={(v) => updateAppearance({ prismRimReflection: v })}
                  />
                  <ToggleRow
                    label="点击光学涟漪"
                    description="左键按下画布节点时扩散轻柔光学涟漪，动画结束自动回收 DOM。"
                    checked={appearance.clickRippleEnabled}
                    onChange={(v) => updateAppearance({ clickRippleEnabled: v })}
                  />
                  <ToggleRow
                    label="15 秒空闲释放显存缓冲"
                    description="指针远离流光层超过 15 秒或窗口失焦时，将 Canvas 宽高归零释放显存。"
                    checked={appearance.idleReclaimCanvas}
                    onChange={(v) => updateAppearance({ idleReclaimCanvas: v })}
                  />
                </div>
              </div>
            )}

            {activeTab === "canvas" && (
              <div className="flex flex-col gap-3">
                <SectionHeading
                  title="输入设备与触摸板专属手势"
                  subtitle="只作用于触摸板模式（以及自动模式识别到触摸板时），不影响鼠标滚轮缩放和右键菜单。"
                />

                <div>
                  <div
                    className="mb-2 text-xs font-semibold"
                    style={{ color: "var(--prism-text-primary)" }}
                  >
                    默认输入模式（与画布左下角胶囊联动）
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {INPUT_MODE_OPTIONS.map((opt) => {
                      const active = inputMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleSelectInputMode(opt.id)}
                          className="cursor-pointer rounded-xl border px-3 py-2.5 text-left transition-colors"
                          style={{
                            borderColor: active
                              ? "var(--prism-accent-border)"
                              : "var(--prism-border-subtle)",
                            backgroundColor: active
                              ? "var(--prism-accent-soft)"
                              : "var(--prism-bg-card)",
                          }}
                        >
                          <div
                            className="text-xs font-medium"
                            style={{
                              color: active
                                ? "var(--prism-accent-text)"
                                : "var(--prism-text-primary)",
                            }}
                          >
                            {opt.label}
                          </div>
                          <div
                            className="mt-0.5 text-[10.5px] leading-snug"
                            style={{ color: "var(--prism-text-muted)" }}
                          >
                            {opt.desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <ToggleRow
                  label="空白处左键双击分区缩放"
                  description="触摸板模式下，双击画布左半区以指针为中心平滑放大（×1.32），双击右半区平滑缩小（÷1.32）。"
                  checked={canvas.touchpadDoubleClickZoom}
                  onChange={(v) => updateCanvas({ touchpadDoubleClickZoom: v })}
                />
                <ToggleRow
                  label="空白处双指轻拍缩回全局"
                  description="双指轻拍空白处恢复全图，按住 Shift 仍可弹出菜单；拖动支持按住左键或双指滑动。"
                  checked={canvas.touchpadTwoFingerTapFitView}
                  onChange={(v) =>
                    updateCanvas({ touchpadTwoFingerTapFitView: v })
                  }
                />

                <div
                  className="rounded-xl border px-3.5 py-2.5"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-card)",
                  }}
                >
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span style={{ color: "var(--prism-text-primary)" }}>
                      双指捏合 / Ctrl+滚轮灵敏度
                    </span>
                    <span
                      className="font-mono-heading text-[11px]"
                      style={{ color: "var(--prism-accent-text)" }}
                    >
                      {canvas.pinchSensitivity.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={1.8}
                    step={0.05}
                    value={canvas.pinchSensitivity}
                    onChange={(e) =>
                      updateCanvas({ pinchSensitivity: Number(e.target.value) })
                    }
                    className="w-full cursor-pointer accent-[var(--prism-accent)]"
                  />
                </div>

                <div
                  className="rounded-xl border p-3.5"
                  style={{
                    borderColor: "var(--prism-border-default)",
                    backgroundColor: "var(--prism-bg-card)",
                  }}
                >
                  <div
                    className="mb-2 text-xs font-semibold"
                    style={{ color: "var(--prism-text-primary)" }}
                  >
                    触摸板手势速查
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-[11px]">
                    {[
                      ["双指滑动", "自由平移查看画布"],
                      ["双指捏合", "以指针为中心无级缩放"],
                      ["左键双击空白", "以指针为中心平滑放大"],
                      ["双指轻拍空白", "缩回全局视图 (fitView)"],
                      ["Shift + 双指轻拍空白", "打开空白处新建/重排菜单"],
                      ["双指轻拍节点卡片", "保留节点快捷编辑与状态菜单"],
                    ].map(([k, v]) => (
                      <div key={k} className="flex items-baseline justify-between gap-2">
                        <span
                          className="font-mono-heading shrink-0 rounded px-1.5 py-0.5 text-[10px]"
                          style={{
                            backgroundColor: "var(--prism-bg-pill)",
                            color: "var(--prism-text-primary)",
                          }}
                        >
                          {k}
                        </span>
                        <span
                          className="truncate text-right"
                          style={{ color: "var(--prism-text-muted)" }}
                        >
                          {v}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {activeTab === "storage" && (
              <div className="flex flex-col gap-3">
                <SectionHeading
                  title="工作区目录与本地存储"
                  subtitle="所有业务数据直接保存在你选定的本地工作区文件夹内，界面偏好与运行时缓存独立存放。"
                />

                <div
                  className="rounded-xl border p-3.5"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-card)",
                  }}
                >
                  <div
                    className="mb-1 flex items-center gap-1.5 text-xs font-medium"
                    style={{ color: "var(--prism-text-primary)" }}
                  >
                    <FolderOpen
                      className="h-3.5 w-3.5"
                      style={{ color: "var(--prism-st-done-hex)" }}
                      aria-hidden="true"
                    />
                    <span>当前打开的工作区</span>
                  </div>
                  <div
                    className="font-mono-heading break-all rounded-lg px-2.5 py-1.5 text-[11px]"
                    style={{
                      backgroundColor: "var(--prism-bg-input)",
                      color: "var(--prism-text-secondary)",
                    }}
                  >
                    {workspacePath ?? "尚未打开工作区"}
                  </div>
                </div>

                <div
                  className="rounded-xl border p-3.5"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-card)",
                  }}
                >
                  <div
                    className="mb-1 flex items-center gap-1.5 text-xs font-medium"
                    style={{ color: "var(--prism-text-primary)" }}
                  >
                    <FolderCog
                      className="h-3.5 w-3.5"
                      style={{ color: "var(--prism-accent)" }}
                      aria-hidden="true"
                    />
                    <span>默认项目存放目录（预留快捷根路径）</span>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      type="text"
                      value={storage.defaultProjectsDir}
                      onChange={(e) =>
                        updateStorage({ defaultProjectsDir: e.target.value })
                      }
                      placeholder="例如：D:\Projects\LoomTree"
                      className="prism-input font-mono-heading h-8 min-w-0 flex-1 px-2.5 text-[11px]"
                    />
                    <button
                      type="button"
                      disabled={!isTauriRuntime()}
                      onClick={() => void handlePickProjectsDir()}
                      className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-xs transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                      style={{
                        borderColor: "var(--prism-border-default)",
                        backgroundColor: "var(--prism-bg-pill)",
                        color: "var(--prism-text-primary)",
                      }}
                    >
                      <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>浏览</span>
                    </button>
                    {storage.defaultProjectsDir && (
                      <button
                        type="button"
                        onClick={() => updateStorage({ defaultProjectsDir: "" })}
                        className="h-8 cursor-pointer rounded-lg border px-2 text-xs"
                        style={{
                          borderColor: "var(--prism-border-subtle)",
                          color: "var(--prism-text-muted)",
                        }}
                      >
                        清空
                      </button>
                    )}
                  </div>
                </div>

                <div
                  className="rounded-xl border p-3.5"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-card)",
                  }}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div
                      className="flex items-center gap-1.5 text-xs font-medium"
                      style={{ color: "var(--prism-text-primary)" }}
                    >
                      <Trash2
                        className="h-3.5 w-3.5"
                        style={{ color: "var(--prism-st-progress-hex)" }}
                        aria-hidden="true"
                      />
                      <span>软删除回收站（.loomtree/trash/）</span>
                    </div>
                    <span
                      className="font-mono-heading text-[11px]"
                      style={{ color: "var(--prism-text-secondary)" }}
                    >
                      {trashLoading
                        ? "统计中..."
                        : trashSummary
                          ? `${trashSummary.entryCount} 项 · ${formatBytes(trashSummary.totalBytes)}`
                          : "—"}
                    </span>
                  </div>
                  <div
                    className="text-[11px] leading-relaxed"
                    style={{ color: "var(--prism-text-muted)" }}
                  >
                    画布删除节点会先移至工作区{" "}
                    <code
                      className="font-mono-heading rounded px-1"
                      style={{
                        backgroundColor: "var(--prism-inline-code-bg)",
                        color: "var(--prism-inline-code-fg)",
                      }}
                    >
                      .loomtree/trash/
                    </code>{" "}
                    中，不会直接永久清空文件。
                  </div>
                  {trashSummary?.trashDir && (
                    <div
                      className="font-mono-heading mt-1.5 break-all text-[10.5px]"
                      style={{ color: "var(--prism-text-placeholder)" }}
                    >
                      {trashSummary.trashDir}
                    </div>
                  )}
                </div>

                <div
                  className="rounded-xl border p-3.5 text-[11px] leading-relaxed"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-card)",
                    color: "var(--prism-text-muted)",
                  }}
                >
                  <div
                    className="mb-1.5 text-xs font-medium"
                    style={{ color: "var(--prism-text-primary)" }}
                  >
                    .loomtree/ 运行时文件说明
                  </div>
                  <ul className="m-0 flex list-disc flex-col gap-1 pl-4">
                    <li>
                      <code className="font-mono-heading">layout.json</code>：节点坐标与视口缩放状态。
                    </li>
                    <li>
                      <code className="font-mono-heading">change_log.jsonl</code>：本地增删改追加式日志（供增量同步计算）。
                    </li>
                    <li>
                      <code className="font-mono-heading">agent_brief.md</code>：精简快照（&le; 2.5 KB），供外部 Agent 或 Bot 秒读。
                    </li>
                    <li>
                      <code className="font-mono-heading">sync_cursor.json</code>：记录上次已推送给 Bot 的变更序号水位线。
                    </li>
                  </ul>
                </div>
              </div>
            )}

            {activeTab === "sync" && (
              <div className="flex flex-col gap-3">
                <SectionHeading
                  title="Orca 独立会话同步与复用"
                  subtitle="默认在项目文件夹下单独开 1 个 Agent 会话并持续复用，不打扰你的 Bot 主会话；也可随时切换为目标 Bot 的独立子会话或主会话。"
                />

                {/* 当前连接状态直观说明 */}
                <div
                  className="rounded-xl border px-3.5 py-2.5 text-[11px] leading-relaxed"
                  style={{
                    borderColor: "var(--prism-accent-border)",
                    backgroundColor: "var(--prism-accent-soft)",
                    color: "var(--prism-text-secondary)",
                  }}
                >
                  <strong style={{ color: "var(--prism-text-primary)" }}>
                    当前项目同步目标：
                  </strong>
                  {activeStrategy === "project_dedicated"
                    ? activeBoundTitle
                      ? `项目独立会话「${activeBoundTitle}」（不连接私聊 Bot）`
                      : "项目独立会话（尚未首次推送，不连接私聊 Bot）"
                    : sync.targetBot.trim()
                      ? `${activeStrategy === "bot_dedicated" ? "Bot 独立子会话" : "Bot 主会话"}（${sync.targetBot.trim()}）`
                      : "尚未指定 Bot，请在下方输入或点选本机 Bot"}
                  。平时在 LoomTree 改节点/待办只记本地日志，点顶栏「纸飞机」才会推送给上述目标。
                </div>

                <div>
                  <div
                    className="mb-2 text-xs font-semibold"
                    style={{ color: "var(--prism-text-primary)" }}
                  >
                    同步会话策略
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        {
                          id: "project_dedicated",
                          label: "项目独立会话",
                          tag: "默认",
                          desc: "在项目目录单开 1 个会话并复用，不打扰 Bot 主聊",
                        },
                        {
                          id: "bot_dedicated",
                          label: "Bot 独立子会话",
                          desc: "在所填 Bot 名下单开专属标签并复用，保留 Bot 记忆",
                        },
                        {
                          id: "bot_home",
                          label: "Bot 主会话",
                          desc: "直接投递到所填 Bot 的 Home 主聊天窗口",
                        },
                      ] as Array<{
                        id: SyncSessionStrategy;
                        label: string;
                        tag?: string;
                        desc: string;
                      }>
                    ).map((opt) => {
                      const active = activeStrategy === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateSync({ sessionStrategy: opt.id })}
                          className="cursor-pointer rounded-xl border px-3 py-2 text-left transition-colors"
                          style={{
                            borderColor: active
                              ? "var(--prism-accent-border)"
                              : "var(--prism-border-subtle)",
                            backgroundColor: active
                              ? "var(--prism-accent-soft)"
                              : "var(--prism-bg-card)",
                          }}
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              className="text-xs font-medium"
                              style={{
                                color: active
                                  ? "var(--prism-accent-text)"
                                  : "var(--prism-text-primary)",
                              }}
                            >
                              {opt.label}
                            </span>
                            {opt.tag && (
                              <span
                                className="rounded px-1 py-0.5 text-[9px] font-medium"
                                style={{
                                  backgroundColor: active
                                    ? "var(--prism-accent)"
                                    : "var(--prism-bg-pill)",
                                  color: active
                                    ? "var(--prism-accent-fg)"
                                    : "var(--prism-text-muted)",
                                }}
                              >
                                {opt.tag}
                              </span>
                            )}
                          </div>
                          <div
                            className="mt-1 text-[10.5px] leading-snug"
                            style={{ color: "var(--prism-text-muted)" }}
                          >
                            {opt.desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {activeStrategy === "project_dedicated" ? (
                    <div className="col-span-2 flex flex-col gap-1.5">
                      <span
                        className="text-xs font-medium"
                        style={{ color: "var(--prism-text-secondary)" }}
                      >
                        目标项目目录（留空默认用当前 LoomTree 工作区）
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={sync.projectDirOverride}
                          onChange={(e) =>
                            updateSync({ projectDirOverride: e.target.value })
                          }
                          placeholder={workspacePath ?? "留空使用当前工作区目录"}
                          className="prism-input font-mono-heading h-8 min-w-0 flex-1 px-2.5 text-[11px]"
                        />
                        <button
                          type="button"
                          disabled={!isTauriRuntime()}
                          onClick={() => void handlePickSyncProjectDir()}
                          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-xs transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                          style={{
                            borderColor: "var(--prism-border-default)",
                            backgroundColor: "var(--prism-bg-pill)",
                            color: "var(--prism-text-primary)",
                          }}
                        >
                          <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>浏览</span>
                        </button>
                        {sync.projectDirOverride && (
                          <button
                            type="button"
                            onClick={() => updateSync({ projectDirOverride: "" })}
                            className="h-8 cursor-pointer rounded-lg border px-2 text-xs"
                            style={{
                              borderColor: "var(--prism-border-subtle)",
                              color: "var(--prism-text-muted)",
                            }}
                          >
                            清空
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="sync-target-bot-input"
                          className="text-xs font-medium"
                          style={{ color: "var(--prism-text-secondary)" }}
                        >
                          目标 Orca Bot
                        </label>
                        <button
                          type="button"
                          onClick={() => void refreshLocalBots()}
                          disabled={!isTauriRuntime() || localBotsLoading}
                          className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] transition-colors hover:opacity-90 disabled:opacity-45"
                          style={{ color: "var(--prism-accent-text)" }}
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${localBotsLoading ? "animate-spin" : ""}`}
                            aria-hidden="true"
                          />
                          <span>刷新本机 Bot</span>
                        </button>
                      </div>
                      <input
                        id="sync-target-bot-input"
                        type="text"
                        value={sync.targetBot}
                        onChange={(e) => updateSync({ targetBot: e.target.value })}
                        placeholder="例如：bot:my-bot（填你自己的 Orca Bot 名称）"
                        className="prism-input font-mono-heading h-8 px-2.5 text-xs"
                      />
                      {localBots.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {localBots.map((bot) => {
                            const addr = `bot:${bot.name}`;
                            const selected =
                              sync.targetBot.trim() === addr ||
                              sync.targetBot.trim() === bot.name;
                            return (
                              <button
                                key={bot.id}
                                type="button"
                                onClick={() => updateSync({ targetBot: addr })}
                                title={`点击选中 ${bot.name}（${bot.chatCount} 个对话${bot.paused ? " · 已暂停" : ""}）`}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] transition-colors hover:opacity-90"
                                style={{
                                  borderColor: selected
                                    ? "var(--prism-accent-border)"
                                    : "var(--prism-border-subtle)",
                                  backgroundColor: selected
                                    ? "var(--prism-accent-soft)"
                                    : "var(--prism-bg-card)",
                                  color: selected
                                    ? "var(--prism-accent-text)"
                                    : "var(--prism-text-secondary)",
                                }}
                              >
                                <Bot className="h-3 w-3" aria-hidden="true" />
                                <span>{bot.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {!sync.targetBot.trim() && localBots.length === 0 && (
                        <span
                          className="text-[10.5px] leading-snug"
                          style={{ color: "var(--prism-text-muted)" }}
                        >
                          每位使用者只需填写自己本地 Orca 的 Bot 名称即可连接。
                        </span>
                      )}
                    </div>
                  )}

                  <label
                    className={`flex flex-col gap-1.5 ${
                      activeStrategy === "project_dedicated" ? "col-span-2" : ""
                    }`}
                  >
                    <span
                      className="text-xs font-medium"
                      style={{ color: "var(--prism-text-secondary)" }}
                    >
                      推送模式
                    </span>
                    <select
                      value={sync.syncMode}
                      onChange={(e) =>
                        updateSync({
                          syncMode: e.target.value as "manual" | "brief_only",
                        })
                      }
                      className="prism-input h-8 px-2.5 text-xs"
                    >
                      <option value="manual">手动一键推送增量 diff</option>
                      <option value="brief_only">仅更新本地摘要文件</option>
                    </select>
                  </label>
                </div>

                {/* 当前专属会话绑定与复用状态 */}
                {activeStrategy !== "bot_home" && (
                  <div
                    className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
                    style={{
                      borderColor: "var(--prism-border-subtle)",
                      backgroundColor: "var(--prism-bg-card)",
                    }}
                  >
                    <div className="min-w-0">
                      <div
                        className="text-xs font-medium"
                        style={{ color: "var(--prism-text-primary)" }}
                      >
                        当前已绑定专属会话
                      </div>
                      <div
                        className="font-mono-heading mt-0.5 truncate text-[10.5px]"
                        style={{ color: "var(--prism-text-muted)" }}
                      >
                        {activeBoundId
                          ? `${activeBoundTitle ?? "LoomTree同步"} · 已绑定，下次直接复用`
                          : "尚未绑定 · 首次同步时自动创建并绑定，后续复用同一会话"}
                      </div>
                    </div>
                    {activeBoundId && (
                      <button
                        type="button"
                        onClick={() =>
                          void resetSyncSessionBinding(
                            activeStrategy === "project_dedicated"
                              ? "project"
                              : "bot"
                          )
                        }
                        className="h-7 shrink-0 cursor-pointer rounded-lg border px-2.5 text-[11px] transition-colors hover:opacity-90"
                        style={{
                          borderColor: "var(--prism-border-default)",
                          backgroundColor: "var(--prism-bg-pill)",
                          color: "var(--prism-text-secondary)",
                        }}
                      >
                        解绑（下次新建）
                      </button>
                    )}
                  </div>
                )}

                <label className="flex flex-col gap-1.5">
                  <span
                    className="text-xs font-medium"
                    style={{ color: "var(--prism-text-secondary)" }}
                  >
                    自定义 Orca CLI 路径（可选，留空自动探测）
                  </span>
                  <input
                    type="text"
                    value={sync.orcaCliPath}
                    onChange={(e) => updateSync({ orcaCliPath: e.target.value })}
                    placeholder="C:\Users\...\orca\resources\bin\orca.exe"
                    className="prism-input font-mono-heading h-8 px-2.5 text-[11px]"
                  />
                </label>

                <div
                  className="flex items-center justify-between gap-4 rounded-xl border px-3.5 py-2.5"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-card)",
                  }}
                >
                  <div className="min-w-0">
                    <div
                      className="text-xs font-medium"
                      style={{ color: "var(--prism-text-primary)" }}
                    >
                      写操作后自动刷新 agent_brief.md
                    </div>
                    <div
                      className="mt-0.5 text-[11px] leading-snug"
                      style={{ color: "var(--prism-text-muted)" }}
                    >
                      当前版本第一层本地摘要已默认常开，每次增删改目标、待办或节点都会自动写入。
                    </div>
                  </div>
                  <span
                    className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: "var(--prism-st-done-bg)",
                      color: "var(--prism-st-done-fg)",
                    }}
                  >
                    已常开
                  </span>
                </div>

                {/* 同步状态卡片 */}
                <div
                  className="rounded-xl border p-3.5"
                  style={{
                    borderColor: "var(--prism-border-default)",
                    backgroundColor: "var(--prism-bg-card)",
                  }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="text-xs font-semibold"
                          style={{ color: "var(--prism-text-primary)" }}
                        >
                          当前增量状态
                        </span>
                        <span
                          className="font-mono-heading rounded-full px-2 py-0.5 text-[10px] font-semibold"
                          style={{
                            backgroundColor:
                              (syncStatus?.pendingCount ?? 0) > 0
                                ? "var(--prism-st-progress-bg)"
                                : "var(--prism-st-done-bg)",
                            color:
                              (syncStatus?.pendingCount ?? 0) > 0
                                ? "var(--prism-st-progress-fg)"
                                : "var(--prism-st-done-fg)",
                          }}
                        >
                          {syncStatus?.pendingCount ?? 0} 条待同步
                        </span>
                        <span
                          className="font-mono-heading text-[10.5px]"
                          style={{ color: "var(--prism-text-muted)" }}
                        >
                          累计 {syncStatus?.totalChanges ?? 0} 条
                        </span>
                      </div>
                      <div
                        className="mt-1 text-[11px]"
                        style={{ color: "var(--prism-text-muted)" }}
                      >
                        {syncStatus?.lastSyncedAt
                          ? `上次同步：${syncStatus.lastSyncedAt}（${syncStatus.lastTargetBot ?? sync.targetBot}）`
                          : "尚未推送过增量变更"}
                      </div>
                      {syncStatus?.briefPath && (
                        <div
                          className="font-mono-heading mt-0.5 truncate text-[10.5px]"
                          style={{ color: "var(--prism-text-placeholder)" }}
                        >
                          摘要路径：{syncStatus.briefPath}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={!workspacePath || syncingToBot}
                      onClick={() => void pushSyncToBot()}
                      className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-92 disabled:cursor-not-allowed disabled:opacity-45"
                      style={{
                        backgroundColor: "var(--prism-accent)",
                        color: "var(--prism-accent-fg)",
                      }}
                    >
                      {syncingToBot ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {sync.syncMode === "brief_only"
                          ? "刷新本地摘要"
                          : activeStrategy === "project_dedicated"
                            ? "同步到项目会话"
                            : activeStrategy === "bot_dedicated"
                              ? `同步给${shortBotName}（独立）`
                              : `同步给${shortBotName}（主会话）`}
                      </span>
                    </button>
                  </div>

                  {/* 最近 12 条修改记录 */}
                  <div
                    className="mt-3 border-t pt-2.5"
                    style={{ borderColor: "var(--prism-border-subtle)" }}
                  >
                    <div
                      className="mb-1.5 text-[11px] font-medium"
                      style={{ color: "var(--prism-text-secondary)" }}
                    >
                      最近变更记录预览（最多 12 条）
                    </div>
                    {syncStatus && syncStatus.recentEntries.length > 0 ? (
                      <ul className="m-0 flex max-h-[150px] list-none flex-col gap-1 overflow-y-auto p-0">
                        {syncStatus.recentEntries.slice(0, 12).map((entry) => (
                          <li
                            key={entry.seq}
                            className="flex items-start gap-2 rounded-lg px-2 py-1 text-[11px]"
                            style={{ backgroundColor: "var(--prism-bg-input)" }}
                          >
                            <span
                              className="font-mono-heading shrink-0 text-[10px]"
                              style={{ color: "var(--prism-accent-text)" }}
                            >
                              #{entry.seq}
                            </span>
                            <span
                              className="min-w-0 flex-1 break-words"
                              style={{ color: "var(--prism-text-secondary)" }}
                            >
                              <strong style={{ color: "var(--prism-text-primary)" }}>
                                {entry.action}
                              </strong>{" "}
                              · {entry.summary}
                            </span>
                            <span
                              className="font-mono-heading shrink-0 text-[9.5px]"
                              style={{ color: "var(--prism-text-placeholder)" }}
                            >
                              {entry.timestamp.slice(11, 19) || entry.timestamp}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <div
                        className="rounded-lg px-3 py-2.5 text-center text-[11px]"
                        style={{
                          backgroundColor: "var(--prism-bg-input)",
                          color: "var(--prism-text-muted)",
                        }}
                      >
                        暂无人工修改记录，编辑目标、待办或节点后会自动记入此处。
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === "persona" && <PersonaSettingsPane />}

            {activeTab === "updates" && (
              <div className="flex flex-col gap-3">
                <SectionHeading
                  title="软件在线更新"
                  subtitle="基于 Tauri v2 官方签名更新器，从 GitHub Releases（或自定义 HTTPS 加速镜像）获取安装包并自动校验 Ed25519 签名。"
                />

                {/* 当前版本与检查状态卡片 */}
                <div
                  className="rounded-xl border p-3.5"
                  style={{
                    borderColor: "var(--prism-border-default)",
                    backgroundColor: "var(--prism-bg-card)",
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="text-xs font-semibold"
                          style={{ color: "var(--prism-text-primary)" }}
                        >
                          当前版本
                        </span>
                        <span
                          className="font-mono-heading rounded-md border px-2 py-0.5 text-[11px] font-semibold"
                          style={{
                            borderColor: "var(--prism-accent-border)",
                            backgroundColor: "var(--prism-accent-soft)",
                            color: "var(--prism-accent-text)",
                          }}
                        >
                          v{updateMeta?.currentVersion ?? "0.1.0"}
                        </span>
                      </div>
                      <div
                        className="mt-1.5 flex items-center gap-1.5 text-[11px]"
                        style={{
                          color:
                            updateStatus === "up_to_date"
                              ? "var(--prism-st-done-fg)"
                              : updateStatus === "error"
                                ? "var(--prism-st-blocked-fg)"
                                : updateStatus === "available"
                                  ? "var(--prism-accent-text)"
                                  : "var(--prism-text-muted)",
                        }}
                      >
                        {updateStatus === "up_to_date" && (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        )}
                        {updateStatus === "error" && (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        )}
                        <span>
                          {updateStatus === "checking"
                            ? "正在检查新版本..."
                            : updateStatus === "available" && availableUpdate?.latestVersion
                              ? `发现新版本 v${availableUpdate.latestVersion}`
                              : updateStatus === "up_to_date"
                                ? "当前已是最新版本"
                                : updateStatus === "no_release_yet"
                                  ? "仓库尚未发布首个在线更新版本（latest.json）"
                                  : updateStatus === "downloading"
                                    ? "正在后台下载更新包..."
                                    : updateStatus === "installing"
                                      ? "正在安装更新并准备重启..."
                                      : updateStatus === "error"
                                        ? "检查或安装失败，请查看下方说明"
                                        : "尚未执行更新检查"}
                        </span>
                        {lastCheckedAt && (
                          <span
                            className="font-mono-heading text-[10.5px]"
                            style={{ color: "var(--prism-text-placeholder)" }}
                          >
                            · 上次 {lastCheckedAt}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={
                        updateStatus === "checking" ||
                        updateStatus === "downloading" ||
                        updateStatus === "installing"
                      }
                      onClick={() => void checkForUpdates({ silent: false })}
                      className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-92 disabled:cursor-not-allowed disabled:opacity-50"
                      style={{
                        backgroundColor: "var(--prism-accent)",
                        color: "var(--prism-accent-fg)",
                      }}
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${updateStatus === "checking" ? "animate-spin" : ""}`}
                        aria-hidden="true"
                      />
                      <span>
                        {updateStatus === "checking" ? "检查中..." : "立即检查更新"}
                      </span>
                    </button>
                  </div>

                  {updateStatus === "error" && updateErrorMessage && (
                    <div
                      role="alert"
                      className="mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] leading-relaxed"
                      style={{
                        borderColor: "var(--prism-st-blocked-bd)",
                        backgroundColor: "var(--prism-st-blocked-bg)",
                        color: "var(--prism-st-blocked-fg)",
                      }}
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="min-w-0 flex-1 break-words">
                        {updateErrorMessage}
                      </span>
                    </div>
                  )}
                </div>

                {/* 可用新版本提醒卡 */}
                {availableUpdate && (
                  <div
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-3"
                    style={{
                      borderColor: "var(--prism-accent-border)",
                      backgroundColor: "var(--prism-accent-soft)",
                    }}
                  >
                    <div className="min-w-0">
                      <div
                        className="text-xs font-semibold"
                        style={{ color: "var(--prism-accent-text)" }}
                      >
                        新版本 v{availableUpdate.latestVersion} 已就绪
                      </div>
                      <div
                        className="mt-0.5 text-[11px]"
                        style={{ color: "var(--prism-text-secondary)" }}
                      >
                        点击右侧按钮查看更新日志并一键下载安装。
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        closeSettings();
                        openUpdatePrompt();
                      }}
                      className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-opacity hover:opacity-90"
                      style={{
                        borderColor: "var(--prism-accent-border)",
                        backgroundColor: "var(--prism-bg-card)",
                        color: "var(--prism-accent-text)",
                      }}
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>查看更新日志并升级</span>
                    </button>
                  </div>
                )}

                <ToggleRow
                  label="启动时自动静默检查更新"
                  description="应用启动约 2 秒后后台检查一次；离线、超时或尚无 Release 时不会弹窗打扰。"
                  checked={updates.autoCheckOnStartup}
                  onChange={(v) => updateUpdates({ autoCheckOnStartup: v })}
                />

                {/* 自定义 / 镜像更新源 */}
                <div
                  className="flex flex-col gap-2 rounded-xl border px-3.5 py-3"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-card)",
                  }}
                >
                  <label className="flex flex-col gap-1.5">
                    <span
                      className="text-xs font-medium"
                      style={{ color: "var(--prism-text-primary)" }}
                    >
                      自定义 / 镜像更新地址（latest.json，可选）
                    </span>
                    <div className="flex items-center gap-2">
                      <input
                        type="url"
                        value={updates.customEndpoint}
                        onChange={(e) =>
                          updateUpdates({ customEndpoint: e.target.value })
                        }
                        placeholder="留空使用默认 GitHub Releases 地址（仅支持 https://）"
                        className="prism-input font-mono-heading h-8 min-w-0 flex-1 px-2.5 text-[11px]"
                      />
                      {updates.customEndpoint && (
                        <button
                          type="button"
                          onClick={() => updateUpdates({ customEndpoint: "" })}
                          className="h-8 shrink-0 cursor-pointer rounded-lg border px-2.5 text-[11px]"
                          style={{
                            borderColor: "var(--prism-border-subtle)",
                            color: "var(--prism-text-muted)",
                          }}
                        >
                          清空
                        </button>
                      )}
                    </div>
                  </label>
                  <div
                    className="font-mono-heading break-all text-[10px]"
                    style={{ color: "var(--prism-text-placeholder)" }}
                  >
                    默认源：
                    {updateMeta?.defaultEndpoint ??
                      "https://github.com/Mars-Atopos/loomtree/releases/latest/download/latest.json"}
                  </div>
                </div>

                {/* 已忽略版本 */}
                {updates.skippedVersion && (
                  <div
                    className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
                    style={{
                      borderColor: "var(--prism-border-subtle)",
                      backgroundColor: "var(--prism-bg-card)",
                    }}
                  >
                    <div
                      className="text-xs"
                      style={{ color: "var(--prism-text-secondary)" }}
                    >
                      已忽略版本{" "}
                      <code
                        className="font-mono-heading rounded px-1"
                        style={{
                          backgroundColor: "var(--prism-inline-code-bg)",
                          color: "var(--prism-inline-code-fg)",
                        }}
                      >
                        v{updates.skippedVersion}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateUpdates({ skippedVersion: "" })}
                      className="h-7 cursor-pointer rounded-lg border px-2.5 text-[11px] transition-colors hover:opacity-90"
                      style={{
                        borderColor: "var(--prism-border-default)",
                        backgroundColor: "var(--prism-bg-pill)",
                        color: "var(--prism-text-primary)",
                      }}
                    >
                      取消忽略
                    </button>
                  </div>
                )}

                <div
                  className="flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[11px] leading-relaxed"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-card)",
                    color: "var(--prism-text-muted)",
                  }}
                >
                  <ShieldCheck
                    className="mt-0.5 h-4 w-4 shrink-0"
                    style={{ color: "var(--prism-st-done-hex)" }}
                    aria-hidden="true"
                  />
                  <span>
                    数据安全说明：在线更新仅覆盖程序本体（Windows NSIS passive 模式）。你的本地工作区目录（
                    <code className="font-mono-heading">workspace.json</code> /{" "}
                    <code className="font-mono-heading">nodes/</code> /{" "}
                    <code className="font-mono-heading">.loomtree/</code>）与{" "}
                    <code className="font-mono-heading">%APPDATA%</code> 下的应用设置均不会被修改或删除。
                  </span>
                </div>
              </div>
            )}

            {activeTab === "api" && (
              <div className="flex flex-col gap-3">
                <SectionHeading
                  title="API 与模型接入（OpenAI 兼容对话）"
                  subtitle="配置后可在右侧「AI 对话」面板切换到 OpenAI 兼容通道讨论方案；API Key 仅保存在本机应用目录 openai_secret.json，绝不写入工作区或 app_settings.json。"
                />

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="flex flex-col gap-1.5">
                    <span
                      className="text-xs font-medium"
                      style={{ color: "var(--prism-text-secondary)" }}
                    >
                      服务协议
                    </span>
                    <select
                      value={api.provider}
                      onChange={(e) =>
                        updateApi({
                          provider: e.target.value as
                            | "openai-compatible"
                            | "anthropic"
                            | "local-ollama",
                        })
                      }
                      className="prism-input h-8 px-2.5 text-xs"
                    >
                      <option value="openai-compatible">OpenAI 兼容接口</option>
                      <option value="local-ollama">本地 Ollama（免 Key）</option>
                      <option value="anthropic">Anthropic 协议（预留）</option>
                    </select>
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span
                      className="text-xs font-medium"
                      style={{ color: "var(--prism-text-secondary)" }}
                    >
                      默认模型名称
                    </span>
                    <input
                      type="text"
                      value={api.model}
                      onChange={(e) => updateApi({ model: e.target.value })}
                      placeholder="例如：gpt-4.1 / deepseek-chat / qwen2.5"
                      className="prism-input font-mono-heading h-8 px-2.5 text-xs"
                    />
                  </label>
                </div>

                <label className="flex flex-col gap-1.5">
                  <span
                    className="text-xs font-medium"
                    style={{ color: "var(--prism-text-secondary)" }}
                  >
                    接口 Base URL
                  </span>
                  <input
                    type="text"
                    value={api.baseUrl}
                    onChange={(e) => updateApi({ baseUrl: e.target.value })}
                    placeholder="https://api.openai.com/v1 或 http://localhost:11434/v1"
                    className="prism-input font-mono-heading h-8 px-2.5 text-xs"
                  />
                </label>

                <div
                  className="flex flex-col gap-2 rounded-xl border px-3.5 py-3"
                  style={{
                    borderColor: "var(--prism-border-default)",
                    backgroundColor: "var(--prism-bg-card)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="text-xs font-medium"
                      style={{ color: "var(--prism-text-primary)" }}
                    >
                      本机 API Key
                    </span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                      style={{
                        backgroundColor: hasOpenAiKey
                          ? "var(--prism-st-done-bg)"
                          : "var(--prism-bg-pill)",
                        color: hasOpenAiKey
                          ? "var(--prism-st-done-fg)"
                          : "var(--prism-text-muted)",
                      }}
                    >
                      {hasOpenAiKey ? "已保存在本机" : "未配置"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      value={openAiKeyDraft}
                      onChange={(e) => setOpenAiKeyDraft(e.target.value)}
                      placeholder={
                        hasOpenAiKey
                          ? "已保存密钥（输入新值并点击保存即可覆盖）"
                          : "输入 API Key，本地 Ollama 可留空"
                      }
                      aria-label="本机 OpenAI 兼容 API Key"
                      className="prism-input font-mono-heading h-8 min-w-0 flex-1 px-2.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={openAiKeyBusy || !openAiKeyDraft.trim() || !isTauriRuntime()}
                      onClick={() => {
                        setOpenAiKeyBusy(true);
                        void saveOpenAiApiKeyApi(openAiKeyDraft.trim())
                          .then(() => {
                            setHasOpenAiKey(true);
                            setOpenAiKeyDraft("");
                            setOpenAiKeyMsg("已保存至本机应用目录，不会随项目分享或 Git 泄露。");
                          })
                          .catch((err) =>
                            setOpenAiKeyMsg(err instanceof Error ? err.message : String(err))
                          )
                          .finally(() => setOpenAiKeyBusy(false));
                      }}
                      className="h-8 shrink-0 cursor-pointer rounded-lg px-3 text-xs font-semibold disabled:opacity-45"
                      style={{
                        backgroundColor: "var(--prism-accent)",
                        color: "var(--prism-accent-fg)",
                      }}
                    >
                      保存密钥
                    </button>
                    {hasOpenAiKey && (
                      <button
                        type="button"
                        disabled={openAiKeyBusy || !isTauriRuntime()}
                        onClick={() => {
                          setOpenAiKeyBusy(true);
                          void clearOpenAiApiKeyApi()
                            .then(() => {
                              setHasOpenAiKey(false);
                              setOpenAiKeyMsg("已清除本机保存的 API Key。");
                            })
                            .catch((err) =>
                              setOpenAiKeyMsg(err instanceof Error ? err.message : String(err))
                            )
                            .finally(() => setOpenAiKeyBusy(false));
                        }}
                        className="h-8 shrink-0 cursor-pointer rounded-lg border px-2.5 text-xs"
                        style={{
                          borderColor: "var(--prism-border-default)",
                          color: "var(--prism-st-blocked-fg)",
                        }}
                      >
                        清除密钥
                      </button>
                    )}
                  </div>
                  {openAiKeyMsg && (
                    <div
                      className="text-[11px]"
                      style={{ color: "var(--prism-text-muted)" }}
                    >
                      {openAiKeyMsg}
                    </div>
                  )}
                </div>

                <div
                  className="rounded-xl border px-3.5 py-2.5 text-[11px] leading-relaxed"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-card)",
                    color: "var(--prism-text-muted)",
                  }}
                >
                  密钥仅隔离保存在系统 <code className="font-mono-heading">%APPDATA%\dev.loomtree.desktop\openai_secret.json</code>，前端不会回显明文。通过 OpenAI 兼容接口对话仅用于问答和方案梳理；如需 AI 直接读写项目文件并实时更新画布，请在对话面板切换至 Orca 会话。
                </div>
              </div>
            )}

            {activeTab === "plugins" && (
              <div className="flex flex-col gap-3">
                <SectionHeading
                  title="插件与扩展插槽（SPEC §8 预留）"
                  subtitle="后续可用于挂载自定义文件渲染器、外部工具桥接和工作流校验脚本，目前仅保存开关偏好。"
                />

                <ToggleRow
                  label="UI 渲染器扩展（预留）"
                  description="允许注册新的产物预览组件（如 Parquet、DuckDB 交互面板、自定义图表）。"
                  checked={plugins.enableUiPlugins}
                  onChange={(v) => updatePlugins({ enableUiPlugins: v })}
                />
                <ToggleRow
                  label="本地桥接插件（预留）"
                  description="允许将画布动作转发到外部命令行、MCP 工具或本地脚本服务。"
                  checked={plugins.enableBridgePlugins}
                  onChange={(v) => updatePlugins({ enableBridgePlugins: v })}
                />

                <div
                  className="rounded-xl border p-3.5 text-[11px] leading-relaxed"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-card)",
                    color: "var(--prism-text-muted)",
                  }}
                >
                  当前已内置的原生阅读器：Markdown（含表格/引用排版）、SQL / 代码高亮（CodeMirror）、CSV/TSV 表格自适应视图与两段式扩散大屏舞台。
                </div>
              </div>
            )}
          </div>

          {/* 底部操作栏 */}
          <div
            className="flex items-center justify-between border-t px-5 py-2.5"
            style={{ borderColor: "var(--prism-border-default)" }}
          >
            <div>
              {confirmReset ? (
                <div className="flex items-center gap-2">
                  <span
                    className="text-[11px]"
                    style={{ color: "var(--prism-st-blocked-fg)" }}
                  >
                    确认恢复所有默认设置？
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      resetDefaults();
                      setConfirmReset(false);
                    }}
                    className="cursor-pointer rounded-md px-2 py-1 text-[11px] font-semibold"
                    style={{
                      backgroundColor: "var(--prism-st-blocked-bg)",
                      color: "var(--prism-st-blocked-fg)",
                    }}
                  >
                    确认重置
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="cursor-pointer rounded-md px-2 py-1 text-[11px]"
                    style={{ color: "var(--prism-text-muted)" }}
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] transition-colors hover:opacity-90"
                  style={{ color: "var(--prism-text-muted)" }}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>恢复默认设置</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={closeSettings}
              className="h-7 cursor-pointer rounded-lg border px-3.5 text-xs font-medium transition-colors hover:opacity-90"
              style={{
                borderColor: "var(--prism-border-default)",
                backgroundColor: "var(--prism-bg-card)",
                color: "var(--prism-text-primary)",
              }}
            >
              完成
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const SKILL_NAME_RE = /^[a-z0-9][a-z0-9_-]{1,47}$/;

function PersonaSettingsPane() {
  const profile = usePersonaStore((s) => s.profile);
  const saving = usePersonaStore((s) => s.saving);
  const saveError = usePersonaStore((s) => s.saveError);
  const updateProfile = usePersonaStore((s) => s.updateProfile);
  const setProfileDirect = usePersonaStore((s) => s.setProfileDirect);
  const saveNow = usePersonaStore((s) => s.saveNow);
  const promoteCandidate = usePersonaStore((s) => s.promoteCandidate);
  const dismissCandidate = usePersonaStore((s) => s.dismissCandidate);

  const storageCfg = useSettingsStore((s) => s.storage);
  const updateStorage = useSettingsStore((s) => s.updateStorage);
  const [globalInboxNotice, setGlobalInboxNotice] = useState<string | null>(null);

  const [newAvoid, setNewAvoid] = useState("");
  const [newPrefer, setNewPrefer] = useState("");
  const [newNote, setNewNote] = useState("");
  const [lexError, setLexError] = useState<string | null>(null);

  const [newMethod, setNewMethod] = useState("");
  const [newReport, setNewReport] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewText, setPreviewText] = useState("");
  const [previewBusy, setPreviewBusy] = useState(false);

  const [exportBusy, setExportBusy] = useState(false);
  const [exportNotice, setExportNotice] = useState<{
    ok: boolean;
    text: string;
    detail?: string;
  } | null>(null);

  const skillNameNormalized = profile.skillExport.skillName.trim().toLowerCase();
  const skillNameValid = SKILL_NAME_RE.test(skillNameNormalized);

  const handleAddLexicon = () => {
    const avoid = newAvoid.trim();
    const prefer = newPrefer.trim();
    const note = newNote.trim();
    if (!avoid && !prefer) {
      setLexError("至少填写“禁用词/缩写”或“改用大白话”其中一项");
      return;
    }
    setLexError(null);
    updateProfile((prev) => ({
      ...prev,
      lexiconRules: [
        ...prev.lexiconRules,
        { id: `lex-${Date.now()}`, avoid, prefer, note },
      ],
    }));
    setNewAvoid("");
    setNewPrefer("");
    setNewNote("");
  };

  const handleAddRule = (kind: "method" | "report") => {
    const raw = (kind === "method" ? newMethod : newReport).trim();
    if (!raw) return;
    const item = { id: `${kind}-${Date.now()}`, text: raw, enabled: true };
    updateProfile((prev) =>
      kind === "method"
        ? { ...prev, methodRules: [...prev.methodRules, item] }
        : { ...prev, reportStyleRules: [...prev.reportStyleRules, item] }
    );
    if (kind === "method") setNewMethod("");
    else setNewReport("");
  };

  const handlePickSkillsRoot = async () => {
    const picked = await pickDirectoryWithTitle("选择本机 Skills 根目录");
    if (!picked) return;
    setExportNotice(null);
    updateProfile((prev) => ({
      ...prev,
      skillExport: { ...prev.skillExport, skillsRootDir: picked },
    }));
  };

  const handleTogglePreview = async () => {
    if (previewOpen) {
      setPreviewOpen(false);
      return;
    }
    setPreviewBusy(true);
    setExportNotice(null);
    try {
      const md = await previewPersonaSkillMarkdownApi(profile);
      setPreviewText(md);
      setPreviewOpen(true);
    } catch (err) {
      setExportNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleExportSkill = async () => {
    if (!skillNameValid) {
      setExportNotice({
        ok: false,
        text: "Skill 名称仅支持 2~48 位小写字母、数字、'-' 与 '_'，且不能以 '-' 或 '.' 开头",
      });
      return;
    }
    if (!profile.skillExport.skillsRootDir.trim()) {
      setExportNotice({
        ok: false,
        text: "请先选择本机 Skills 根目录",
      });
      return;
    }
    setExportBusy(true);
    setExportNotice(null);
    try {
      const savedProfile = (await saveNow()) ?? profile;
      const res = await exportPersonaSkillApi(savedProfile);
      setProfileDirect({
        ...savedProfile,
        skillExport: {
          ...savedProfile.skillExport,
          lastExportedAt: res.exportedAt,
          lastExportedPath: res.skillFilePath,
        },
      });
      const details: string[] = [];
      if (res.registryMessage) details.push(res.registryMessage);
      if (res.syncScriptExecuted && res.syncScriptOutput) {
        details.push(`挂载脚本输出：${res.syncScriptOutput}`);
      }
      setExportNotice({
        ok: true,
        text: `已写入 ${res.skillFilePath}`,
        detail: details.length > 0 ? details.join(" · ") : undefined,
      });
    } catch (err) {
      setExportNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setExportBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3
            className="m-0 text-sm font-semibold"
            style={{ color: "var(--prism-text-primary)" }}
          >
            数字分身 · 个人口径与工作法
          </h3>
          <p
            className="m-0 mt-1 text-[11.5px] leading-relaxed"
            style={{ color: "var(--prism-text-muted)" }}
          >
            跨项目复用你的去黑话词表、判断红线与汇报风格。自动保存在本机应用目录，不会写入任何项目工作区或 Git 仓库。
          </p>
        </div>
        <span
          className="mt-0.5 shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px]"
          style={{
            borderColor: saveError
              ? "var(--prism-st-blocked-bd)"
              : "var(--prism-border-subtle)",
            backgroundColor: saveError
              ? "var(--prism-st-blocked-bg)"
              : "var(--prism-bg-pill)",
            color: saveError
              ? "var(--prism-st-blocked-fg)"
              : "var(--prism-text-muted)",
          }}
        >
          {saveError ? `保存失败：${saveError}` : saving ? "正在保存..." : "已自动保存至本机"}
        </span>
      </div>

      <ToggleRow
        label="对话与后续归档自动应用个人口径"
        description="开启后，右侧「项目对话」发出每条消息时都会携带这份精炼约束；可随时在对话输入框上方临时切换本轮开关。"
        checked={profile.enabled}
        onChange={(next) => updateProfile((prev) => ({ ...prev, enabled: next }))}
      />

      {/* 角色与定位 */}
      <div
        className="grid grid-cols-1 gap-2.5 rounded-xl border p-3.5 sm:grid-cols-2"
        style={{
          borderColor: "var(--prism-border-subtle)",
          backgroundColor: "var(--prism-bg-card)",
        }}
      >
        <label className="flex flex-col gap-1">
          <span
            className="text-[11px] font-medium"
            style={{ color: "var(--prism-text-secondary)" }}
          >
            档案名称
          </span>
          <input
            type="text"
            value={profile.displayName}
            onChange={(e) =>
              updateProfile((prev) => ({ ...prev, displayName: e.target.value }))
            }
            placeholder="例如：个人工作口径"
            className="prism-input h-8 px-2.5 text-xs"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span
            className="text-[11px] font-medium"
            style={{ color: "var(--prism-text-secondary)" }}
          >
            一句话角色定位（可选）
          </span>
          <input
            type="text"
            value={profile.roleSummary}
            onChange={(e) =>
              updateProfile((prev) => ({ ...prev, roleSummary: e.target.value }))
            }
            placeholder="例如：负责业务数据分析与流程推进，偏好直白表达"
            className="prism-input h-8 px-2.5 text-xs"
          />
        </label>
      </div>

      {/* 去黑话 / 禁缩写对照表 */}
      <div
        className="flex flex-col gap-2.5 rounded-xl border p-3.5"
        style={{
          borderColor: "var(--prism-border-subtle)",
          backgroundColor: "var(--prism-bg-card)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <div
              className="text-xs font-semibold"
              style={{ color: "var(--prism-text-primary)" }}
            >
              去黑话 / 禁缩写替换表
            </div>
            <div
              className="mt-0.5 text-[10.5px]"
              style={{ color: "var(--prism-text-muted)" }}
            >
              左侧多个禁用词可用 “/” 分隔；AI 回复中命中 2~10 字短词时，对话面板会自动标出并支持一键要求重写。
            </div>
          </div>
          <span
            className="shrink-0 rounded-full px-2 py-0.5 text-[10px]"
            style={{
              backgroundColor: "var(--prism-bg-pill)",
              color: "var(--prism-text-muted)",
            }}
          >
            {profile.lexiconRules.length} 条
          </span>
        </div>

        <div className="overflow-x-auto">
          <div className="flex w-full min-w-0 flex-col gap-1.5">
            {profile.lexiconRules.map((rule) => (
              <div
                key={rule.id}
                className="grid grid-cols-[minmax(0,1.05fr)_minmax(0,1.35fr)_minmax(0,0.8fr)_58px] items-center gap-1.5"
              >
                <input
                  type="text"
                  value={rule.avoid}
                  onChange={(e) =>
                    updateProfile((prev) => ({
                      ...prev,
                      lexiconRules: prev.lexiconRules.map((r) =>
                        r.id === rule.id ? { ...r, avoid: e.target.value } : r
                      ),
                    }))
                  }
                  aria-label="禁用词或缩写"
                  placeholder="禁用词/缩写"
                  className="prism-input h-7 w-full min-w-0 px-2 text-[11px]"
                />
                <input
                  type="text"
                  value={rule.prefer}
                  onChange={(e) =>
                    updateProfile((prev) => ({
                      ...prev,
                      lexiconRules: prev.lexiconRules.map((r) =>
                        r.id === rule.id ? { ...r, prefer: e.target.value } : r
                      ),
                    }))
                  }
                  aria-label="改用大白话"
                  placeholder="改用大白话"
                  className="prism-input h-7 w-full min-w-0 px-2 text-[11px]"
                />
                <input
                  type="text"
                  value={rule.note}
                  onChange={(e) =>
                    updateProfile((prev) => ({
                      ...prev,
                      lexiconRules: prev.lexiconRules.map((r) =>
                        r.id === rule.id ? { ...r, note: e.target.value } : r
                      ),
                    }))
                  }
                  aria-label="替换说明"
                  placeholder="说明（可选）"
                  className="prism-input h-7 w-full min-w-0 px-2 text-[11px]"
                />
                <button
                  type="button"
                  aria-label="删除该条替换规则"
                  onClick={() =>
                    updateProfile((prev) => ({
                      ...prev,
                      lexiconRules: prev.lexiconRules.filter(
                        (r) => r.id !== rule.id
                      ),
                    }))
                  }
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center justify-self-end rounded-lg border hover:opacity-85"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    color: "var(--prism-text-muted)",
                  }}
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            ))}

            <div className="mt-1 grid grid-cols-[minmax(0,1.05fr)_minmax(0,1.35fr)_minmax(0,0.8fr)_58px] items-center gap-1.5">
              <input
                type="text"
                value={newAvoid}
                onChange={(e) => {
                  setNewAvoid(e.target.value);
                  if (lexError) setLexError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleAddLexicon();
                }}
                aria-label="新增禁用词"
                placeholder="新增禁用词，如 生态/矩阵"
                className="prism-input h-7 w-full min-w-0 px-2 text-[11px]"
              />
              <input
                type="text"
                value={newPrefer}
                onChange={(e) => {
                  setNewPrefer(e.target.value);
                  if (lexError) setLexError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleAddLexicon();
                }}
                aria-label="新增大白话替换"
                placeholder="改为具体动作或常用词"
                className="prism-input h-7 w-full min-w-0 px-2 text-[11px]"
              />
              <input
                type="text"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleAddLexicon();
                }}
                aria-label="新增替换说明"
                placeholder="备注（可选）"
                className="prism-input h-7 w-full min-w-0 px-2 text-[11px]"
              />
              <button
                type="button"
                onClick={handleAddLexicon}
                className="inline-flex h-7 w-[58px] shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg border px-1.5 text-[11px] font-medium hover:opacity-90"
                style={{
                  borderColor: "var(--prism-accent-border)",
                  backgroundColor: "var(--prism-accent-soft)",
                  color: "var(--prism-accent-text)",
                }}
              >
                <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>添加</span>
              </button>
            </div>
          </div>
        </div>
        {lexError && (
          <div
            role="alert"
            className="text-[11px]"
            style={{ color: "var(--prism-st-blocked-fg)" }}
          >
            {lexError}
          </div>
        )}
      </div>

      {/* 工作法与汇报风格（单列全宽，完整显示整句规则） */}
      <div className="flex flex-col gap-2.5">
        {(
          [
            {
              kind: "method" as const,
              title: "工作法与判断红线",
              hint: "拿不准就删：只留会真正改变 AI 回答方式的短规则。",
              items: profile.methodRules,
              draft: newMethod,
              setDraft: setNewMethod,
              placeholder: "回车新增一条工作法红线...",
            },
            {
              kind: "report" as const,
              title: "汇报与沟通风格",
              hint: "例如结论前置、区分已实测与未验证、禁寒暄套话。",
              items: profile.reportStyleRules,
              draft: newReport,
              setDraft: setNewReport,
              placeholder: "回车新增一条汇报风格...",
            },
          ] as const
        ).map((group) => (
          <div
            key={group.kind}
            className="flex flex-col gap-2 rounded-xl border p-3.5"
            style={{
              borderColor: "var(--prism-border-subtle)",
              backgroundColor: "var(--prism-bg-card)",
            }}
          >
            <div>
              <div
                className="text-xs font-semibold"
                style={{ color: "var(--prism-text-primary)" }}
              >
                {group.title}
              </div>
              <div
                className="mt-0.5 text-[10.5px]"
                style={{ color: "var(--prism-text-muted)" }}
              >
                {group.hint}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              {group.items.map((item) => (
                <div key={item.id} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={item.enabled}
                    aria-label={`启用规则：${item.text}`}
                    onChange={(e) =>
                      updateProfile((prev) =>
                        group.kind === "method"
                          ? {
                              ...prev,
                              methodRules: prev.methodRules.map((r) =>
                                r.id === item.id
                                  ? { ...r, enabled: e.target.checked }
                                  : r
                              ),
                            }
                          : {
                              ...prev,
                              reportStyleRules: prev.reportStyleRules.map((r) =>
                                r.id === item.id
                                  ? { ...r, enabled: e.target.checked }
                                  : r
                              ),
                            }
                      )
                    }
                  />
                  <input
                    type="text"
                    value={item.text}
                    onChange={(e) =>
                      updateProfile((prev) =>
                        group.kind === "method"
                          ? {
                              ...prev,
                              methodRules: prev.methodRules.map((r) =>
                                r.id === item.id
                                  ? { ...r, text: e.target.value }
                                  : r
                              ),
                            }
                          : {
                              ...prev,
                              reportStyleRules: prev.reportStyleRules.map((r) =>
                                r.id === item.id
                                  ? { ...r, text: e.target.value }
                                  : r
                              ),
                            }
                      )
                    }
                    className="prism-input h-7 min-w-0 flex-1 px-2 text-[11px]"
                    style={{ opacity: item.enabled ? 1 : 0.55 }}
                  />
                  <button
                    type="button"
                    aria-label="删除规则"
                    onClick={() =>
                      updateProfile((prev) =>
                        group.kind === "method"
                          ? {
                              ...prev,
                              methodRules: prev.methodRules.filter(
                                (r) => r.id !== item.id
                              ),
                            }
                          : {
                              ...prev,
                              reportStyleRules: prev.reportStyleRules.filter(
                                (r) => r.id !== item.id
                              ),
                            }
                      )
                    }
                    className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border hover:opacity-85"
                    style={{
                      borderColor: "var(--prism-border-subtle)",
                      color: "var(--prism-text-muted)",
                    }}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={group.draft}
                onChange={(e) => group.setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleAddRule(group.kind);
                }}
                placeholder={group.placeholder}
                className="prism-input h-7 min-w-0 flex-1 px-2 text-[11px]"
              />
              <button
                type="button"
                onClick={() => handleAddRule(group.kind)}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[11px]"
                style={{
                  borderColor: "var(--prism-border-default)",
                  color: "var(--prism-text-secondary)",
                }}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>添加</span>
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* 全局 Skill 一键导出 / 同步 */}
      <div
        className="flex flex-col gap-2.5 rounded-xl border p-3.5"
        style={{
          borderColor: "var(--prism-border-default)",
          backgroundColor: "var(--prism-bg-card)",
        }}
      >
        <div>
          <div
            className="text-xs font-semibold"
            style={{ color: "var(--prism-text-primary)" }}
          >
            一键同步为本机全局 Skill（可选）
          </div>
          <div
            className="mt-0.5 text-[10.5px]"
            style={{ color: "var(--prism-text-muted)" }}
          >
            导出后将在你选定的 Skills 目录下生成{" "}
            <code className="font-mono-heading">&lt;skillName&gt;/SKILL.md</code>
            ，供其他 Orca 会话与 Bot 共用同一套口径。默认不预填任何路径。
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[180px_1fr]">
          <label className="flex flex-col gap-1">
            <span
              className="text-[11px] font-medium"
              style={{ color: "var(--prism-text-secondary)" }}
            >
              Skill 名称
            </span>
            <input
              type="text"
              value={profile.skillExport.skillName}
              onChange={(e) => {
                setExportNotice(null);
                updateProfile((prev) => ({
                  ...prev,
                  skillExport: {
                    ...prev.skillExport,
                    skillName: e.target.value,
                  },
                }));
              }}
              placeholder="my-work-style"
              className="prism-input font-mono-heading h-8 px-2.5 text-[11.5px]"
            />
            {!skillNameValid && (
              <span
                className="text-[10px]"
                style={{ color: "var(--prism-st-blocked-fg)" }}
              >
                需 2~48 位小写字母、数字、- 或 _
              </span>
            )}
          </label>

          <label className="flex flex-col gap-1">
            <span
              className="text-[11px] font-medium"
              style={{ color: "var(--prism-text-secondary)" }}
            >
              本机 Skills 根目录
            </span>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={profile.skillExport.skillsRootDir}
                onChange={(e) => {
                  setExportNotice(null);
                  updateProfile((prev) => ({
                    ...prev,
                    skillExport: {
                      ...prev.skillExport,
                      skillsRootDir: e.target.value,
                    },
                  }));
                }}
                placeholder="手动输入或点击右侧选择目录"
                className="prism-input font-mono-heading h-8 min-w-0 flex-1 px-2.5 text-[11px]"
              />
              <button
                type="button"
                disabled={!isTauriRuntime()}
                onClick={() => void handlePickSkillsRoot()}
                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-[11px] disabled:opacity-45"
                style={{
                  borderColor: "var(--prism-border-default)",
                  backgroundColor: "var(--prism-bg-pill)",
                  color: "var(--prism-text-primary)",
                }}
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>选择目录</span>
              </button>
            </div>
          </label>
        </div>

        {/* 高级挂载项（默认折叠） */}
        <div>
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium"
            style={{ color: "var(--prism-text-secondary)" }}
          >
            {advancedOpen ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>高级选项：登记簿更新与挂载脚本（可选）</span>
          </button>

          {advancedOpen && (
            <div
              className="mt-2 flex flex-col gap-2 rounded-lg border p-2.5"
              style={{
                borderColor: "var(--prism-border-subtle)",
                backgroundColor: "var(--prism-bg-input)",
              }}
            >
              <label className="inline-flex cursor-pointer items-center gap-2 text-[11px]" style={{ color: "var(--prism-text-secondary)" }}>
                <input
                  type="checkbox"
                  checked={profile.skillExport.autoUpdateRegistry}
                  onChange={(e) =>
                    updateProfile((prev) => ({
                      ...prev,
                      skillExport: {
                        ...prev.skillExport,
                        autoUpdateRegistry: e.target.checked,
                      },
                    }))
                  }
                />
                <span>若根目录存在 SKILLS-REGISTRY.md，同步更新「已登记」表格</span>
              </label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1.5fr_1fr]">
                <label className="flex flex-col gap-1">
                  <span
                    className="text-[10.5px]"
                    style={{ color: "var(--prism-text-muted)" }}
                  >
                    同步挂载脚本路径（支持 .ps1 / .cmd / .bat / .sh）
                  </span>
                  <input
                    type="text"
                    value={profile.skillExport.syncScriptPath}
                    onChange={(e) =>
                      updateProfile((prev) => ({
                        ...prev,
                        skillExport: {
                          ...prev.skillExport,
                          syncScriptPath: e.target.value,
                        },
                      }))
                    }
                    placeholder="留空则不执行脚本"
                    className="prism-input font-mono-heading h-7 px-2 text-[11px]"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span
                    className="text-[10.5px]"
                    style={{ color: "var(--prism-text-muted)" }}
                  >
                    脚本参数（空格分隔，可选）
                  </span>
                  <input
                    type="text"
                    value={profile.skillExport.syncScriptArgs}
                    onChange={(e) =>
                      updateProfile((prev) => ({
                        ...prev,
                        skillExport: {
                          ...prev.skillExport,
                          syncScriptArgs: e.target.value,
                        },
                      }))
                    }
                    placeholder="例如 -Target antigravity"
                    className="prism-input font-mono-heading h-7 px-2 text-[11px]"
                  />
                </label>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={previewBusy}
              onClick={() => void handleTogglePreview()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-medium hover:opacity-90 disabled:opacity-45"
              style={{
                borderColor: "var(--prism-border-default)",
                backgroundColor: "var(--prism-bg-pill)",
                color: "var(--prism-text-primary)",
              }}
            >
              <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{previewOpen ? "收起预览" : "预览 SKILL.md"}</span>
            </button>

            <button
              type="button"
              disabled={exportBusy || !isTauriRuntime()}
              onClick={() => void handleExportSkill()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[11.5px] font-semibold hover:opacity-92 disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                backgroundColor: "var(--prism-accent)",
                color: "var(--prism-accent-fg)",
              }}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{exportBusy ? "导出中..." : "一键导出 / 同步全局 Skill"}</span>
            </button>
          </div>

          {profile.skillExport.lastExportedAt && (
            <span
              className="font-mono-heading text-[10px]"
              style={{ color: "var(--prism-text-placeholder)" }}
            >
              上次同步：{profile.skillExport.lastExportedAt.slice(0, 19).replace("T", " ")}
            </span>
          )}
        </div>

        {exportNotice && (
          <div
            role={exportNotice.ok ? "status" : "alert"}
            className="rounded-lg border px-2.5 py-2 text-[11px] leading-snug"
            style={{
              borderColor: exportNotice.ok
                ? "var(--prism-st-done-bd)"
                : "var(--prism-st-blocked-bd)",
              backgroundColor: exportNotice.ok
                ? "var(--prism-st-done-bg)"
                : "var(--prism-st-blocked-bg)",
              color: exportNotice.ok
                ? "var(--prism-st-done-fg)"
                : "var(--prism-st-blocked-fg)",
            }}
          >
            <div className="break-all font-medium">{exportNotice.text}</div>
            {exportNotice.detail && (
              <div className="mt-0.5 break-words opacity-90">{exportNotice.detail}</div>
            )}
          </div>
        )}

        {previewOpen && (
          <pre
            className="font-mono-heading m-0 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border p-2.5 text-[10.5px] leading-relaxed"
            style={{
              borderColor: "var(--prism-border-subtle)",
              backgroundColor: "var(--prism-bg-code)",
              color: "var(--prism-text-secondary)",
            }}
          >
            {previewText}
          </pre>
        )}
      </div>

      {/* 自动收件箱与归档设置 */}
      <div
        className="flex flex-col gap-2.5 rounded-xl border p-3.5"
        style={{
          borderColor: "var(--prism-border-default)",
          backgroundColor: "var(--prism-bg-card)",
        }}
      >
        <div>
          <div
            className="text-xs font-semibold"
            style={{ color: "var(--prism-text-primary)" }}
          >
            自动收件箱与归档设置
          </div>
          <div
            className="mt-0.5 text-[10.5px]"
            style={{ color: "var(--prism-text-muted)" }}
          >
            每个项目默认自带 <code className="font-mono-heading">inbox/</code>；这里可额外指定一个全局收件箱（不挑项目直接丢资料）。原文件采纳或驳回后统一移入{" "}
            <code className="font-mono-heading">.processed/</code> 留底，不写入节点目录。
          </div>
        </div>

        <label className="flex flex-col gap-1">
          <span
            className="text-[11px] font-medium"
            style={{ color: "var(--prism-text-secondary)" }}
          >
            本机全局收件箱目录（可选，默认空）
          </span>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={storageCfg.globalInboxDir}
              onChange={(e) => {
                const next = e.target.value;
                updateStorage({ globalInboxDir: next });
                setGlobalInboxNotice(null);
              }}
              onBlur={() => {
                if (!isTauriRuntime()) return;
                void configureGlobalInboxWatcherApi(storageCfg.globalInboxDir.trim())
                  .then(() =>
                    setGlobalInboxNotice(
                      storageCfg.globalInboxDir.trim()
                        ? "已启用全局收件箱实时监听"
                        : "已停止全局收件箱监听"
                    )
                  )
                  .catch((err) =>
                    setGlobalInboxNotice(
                      err instanceof Error ? err.message : String(err)
                    )
                  );
              }}
              placeholder="点击右侧选择目录，留空则仅使用项目收件箱"
              className="prism-input font-mono-heading h-8 min-w-0 flex-1 px-2.5 text-[11px]"
            />
            <button
              type="button"
              disabled={!isTauriRuntime()}
              onClick={() => {
                void pickDirectoryWithTitle("选择本机全局收件箱目录").then((picked) => {
                  if (!picked) return;
                  updateStorage({ globalInboxDir: picked });
                  void configureGlobalInboxWatcherApi(picked)
                    .then(() => setGlobalInboxNotice("已启用全局收件箱实时监听"))
                    .catch((err) =>
                      setGlobalInboxNotice(
                        err instanceof Error ? err.message : String(err)
                      )
                    );
                });
              }}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-[11px] disabled:opacity-45"
              style={{
                borderColor: "var(--prism-border-default)",
                backgroundColor: "var(--prism-bg-pill)",
                color: "var(--prism-text-primary)",
              }}
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>选择目录</span>
            </button>
            {storageCfg.globalInboxDir && (
              <button
                type="button"
                onClick={() => {
                  updateStorage({ globalInboxDir: "" });
                  void configureGlobalInboxWatcherApi("");
                  setGlobalInboxNotice("已清空并停止全局收件箱监听");
                }}
                className="h-8 shrink-0 cursor-pointer rounded-lg border px-2 text-[11px]"
                style={{
                  borderColor: "var(--prism-border-subtle)",
                  color: "var(--prism-text-muted)",
                }}
              >
                清空
              </button>
            )}
          </div>
          {globalInboxNotice && (
            <span
              className="text-[10.5px]"
              style={{ color: "var(--prism-text-muted)" }}
            >
              {globalInboxNotice}
            </span>
          )}
        </label>

        <ToggleRow
          label="新文件落盘时自动扫描并生成待审合稿"
          description="关闭后仅在点击「收件箱 → 立即扫描」或手动拖拽文件时处理。"
          checked={storageCfg.inboxAutoProcess}
          onChange={(next) => updateStorage({ inboxAutoProcess: next })}
        />

        <label className="flex flex-col gap-1">
          <span
            className="text-[11px] font-medium"
            style={{ color: "var(--prism-text-secondary)" }}
          >
            合稿提炼引擎偏好
          </span>
          <select
            value={storageCfg.inboxEngineMode}
            onChange={(e) =>
              updateStorage({
                inboxEngineMode: e.target.value as "auto" | "openai" | "local_only",
              })
            }
            className="prism-input h-8 px-2.5 text-xs"
          >
            <option value="auto">自动（优先 OpenAI 兼容接口，未配或离线时本地提取）</option>
            <option value="local_only">仅本地离线提取（零网络 / 零 Token）</option>
          </select>
        </label>
      </div>

      {/* 后台无人值守收件托管（Orca Precheck） */}
      <AutopilotHostingCard />

      {/* 习惯演化候选池 */}
      <div
        className="flex flex-col gap-2.5 rounded-xl border p-3.5"
        style={{
          borderColor: "var(--prism-border-default)",
          backgroundColor: "var(--prism-bg-card)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <div
              className="text-xs font-semibold"
              style={{ color: "var(--prism-text-primary)" }}
            >
              习惯演化候选池
            </div>
            <div
              className="mt-0.5 text-[10.5px]"
              style={{ color: "var(--prism-text-muted)" }}
            >
              在审稿卡驳回或改稿时留一句原因，同类习惯出现 2 次以上会标记「高频推荐升级」，经你确认才写入正式规则。
            </div>
          </div>
          <span
            className="shrink-0 rounded-full px-2 py-0.5 text-[10px]"
            style={{
              backgroundColor: "var(--prism-bg-pill)",
              color: "var(--prism-text-muted)",
            }}
          >
            {profile.pendingRules.length} 条
          </span>
        </div>

        {profile.pendingRules.length === 0 ? (
          <div
            className="rounded-lg border border-dashed px-3 py-4 text-center text-[11px]"
            style={{
              borderColor: "var(--prism-border-subtle)",
              color: "var(--prism-text-muted)",
            }}
          >
            暂无待升级候选。后续在节点合稿或收件箱里驳回/修改草稿并留一句原因，系统会自动在此归拢频次。
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {profile.pendingRules.map((cand) => {
              const hot = cand.count >= 2;
              return (
                <div
                  key={cand.id}
                  className="flex flex-col gap-1.5 rounded-lg border p-2.5"
                  style={{
                    borderColor: hot
                      ? "var(--prism-st-progress-bd)"
                      : "var(--prism-border-subtle)",
                    backgroundColor: hot
                      ? "var(--prism-st-progress-bg)"
                      : "var(--prism-bg-input)",
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span
                      className="text-xs font-medium"
                      style={{ color: "var(--prism-text-primary)" }}
                    >
                      {cand.text}
                    </span>
                    <span
                      className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{
                        backgroundColor: hot
                          ? "var(--prism-st-progress-hex)"
                          : "var(--prism-bg-pill)",
                        color: hot ? "#11100e" : "var(--prism-text-muted)",
                      }}
                    >
                      {hot ? `高频 ×${cand.count} · 推荐升级` : `出现 ×${cand.count}`}
                    </span>
                  </div>
                  {cand.examples.length > 0 && (
                    <div
                      className="text-[10px]"
                      style={{ color: "var(--prism-text-muted)" }}
                    >
                      来源示例：{cand.examples.join(" / ")}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {(
                      [
                        { kind: "lexicon" as const, label: "升为禁词" },
                        { kind: "method" as const, label: "升为工作法" },
                        { kind: "report" as const, label: "升为汇报风格" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.kind}
                        type="button"
                        onClick={() =>
                          void promoteCandidate({
                            candidateId: cand.id,
                            targetKind: opt.kind,
                            avoidTerm: cand.avoidTerm || undefined,
                            preferTerm: cand.preferTerm || undefined,
                            ruleText: cand.text,
                          })
                        }
                        className="cursor-pointer rounded-md border px-2 py-0.5 text-[10.5px] font-medium hover:opacity-90"
                        style={{
                          borderColor:
                            cand.suggestedKind === opt.kind
                              ? "var(--prism-accent-border)"
                              : "var(--prism-border-default)",
                          backgroundColor:
                            cand.suggestedKind === opt.kind
                              ? "var(--prism-accent-soft)"
                              : "var(--prism-bg-card)",
                          color:
                            cand.suggestedKind === opt.kind
                              ? "var(--prism-accent-text)"
                              : "var(--prism-text-secondary)",
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => void dismissCandidate(cand.id)}
                      className="ml-auto cursor-pointer rounded-md px-2 py-0.5 text-[10.5px] hover:opacity-90"
                      style={{ color: "var(--prism-text-muted)" }}
                    >
                      忽略
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
