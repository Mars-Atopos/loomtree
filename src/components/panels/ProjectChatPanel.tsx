import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  Bot,
  ChevronDown,
  ChevronRight,
  KeyRound,
  Loader2,
  MessageSquareText,
  Pencil,
  RefreshCw,
  Send,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { useWorkspaceStore } from "@/store/useWorkspaceStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import {
  countActivePersonaRules,
  extractAvoidTerms,
  usePersonaStore,
} from "@/store/usePersonaStore";
import { useInboxStore } from "@/store/useInboxStore";
import {
  clearOpenAiApiKeyApi,
  hasOpenAiApiKeyApi,
  isTauriRuntime,
  listLocalOrcaAgentsAndModelsApi,
  listLocalOrcaBotsApi,
  readOrcaChatHistoryApi,
  saveOpenAiApiKeyApi,
  sendOpenAiChatMessageApi,
  sendOrcaChatMessageApi,
  updateOrcaBotRuntimeConfigApi,
} from "@/services/tauriApi";
import type {
  ChatChannelMode,
  LocalOrcaBotInfo,
  OpenAiChatMessage,
  OrcaAgentCatalogEntry,
  OrcaChatEntry,
  SyncSessionStrategy,
} from "@/types/schema";
import { PrismRimOverlay } from "@/components/effects/PrismRimOverlay";
import { animateDrawerExit, springAnimate } from "@/utils/springMotion";

const MIN_CHAT_WIDTH = 360;
const MAX_CHAT_WIDTH = 680;
const DEFAULT_CHAT_WIDTH = 420;
const POLL_INTERVAL_MS = 1800;
const POLL_MAX_MS = 120_000;

function openaiHistoryKey(workspacePath: string | null): string {
  const slug = (workspacePath ?? "default").replace(/\\/g, "/").toLowerCase();
  return `loomtree.openaiChat.v1:${slug}`;
}

function readOpenAiHistory(workspacePath: string | null): OpenAiChatMessage[] {
  try {
    const raw = window.localStorage.getItem(openaiHistoryKey(workspacePath));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m): m is OpenAiChatMessage =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string"
    );
  } catch {
    return [];
  }
}

function writeOpenAiHistory(
  workspacePath: string | null,
  messages: OpenAiChatMessage[]
) {
  try {
    window.localStorage.setItem(
      openaiHistoryKey(workspacePath),
      JSON.stringify(messages.slice(-40))
    );
  } catch {
    // 忽略受限存储
  }
}

function isBulkSyncMessage(text: string): boolean {
  return (
    text.includes("【LoomTree 工作区增量变更同步") ||
    text.includes("【LoomTree 工作区当前状态快照同步")
  );
}

function extractSyncSummaryTitle(text: string): string {
  const m = text.match(/【([^】]+)】/);
  return m ? m[1] : "工作区同步摘要";
}

function stripContextHeader(text: string): string {
  const withoutTail = text.replace(
    /\n\n---\n【个人工作口径与表达约束（务必遵守）】[\s\S]*$/,
    ""
  );
  const m = withoutTail.match(/^\[LoomTree 对话[^\]]*\]\n([\s\S]*)$/);
  if (!m) return withoutTail.trim();
  return m[1]
    .replace(
      /\n\n（如需修改节点、阶段、路线图或待办，请直接编辑该工作区下的文件，LoomTree 会自动实时刷新画布。）\s*$/,
      ""
    )
    .trim();
}

function findHitAvoidTerms(text: string, terms: string[]): string[] {
  if (!text || terms.length === 0) return [];
  const lower = text.toLowerCase();
  const hits: string[] = [];
  for (const t of terms) {
    if (lower.includes(t.toLowerCase())) hits.push(t);
    if (hits.length >= 4) break;
  }
  return hits;
}

function MessageMarkdown({ content }: { content: string }) {
  return (
    <div className="markdown-body max-w-full overflow-x-hidden break-words text-[12px] leading-relaxed [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:p-2 [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  );
}

function CollapsibleSyncBubble({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const title = extractSyncSummaryTitle(text);
  return (
    <div
      className="rounded-xl border px-3 py-2 text-[11px]"
      style={{
        borderColor: "var(--prism-border-subtle)",
        backgroundColor: "var(--prism-bg-pill)",
        color: "var(--prism-text-muted)",
      }}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full cursor-pointer items-center gap-1.5 text-left font-medium"
        style={{ color: "var(--prism-text-secondary)" }}
      >
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
        <span className="truncate">{title}</span>
        <span className="ml-auto shrink-0 text-[10px] opacity-75">
          {expanded ? "收起" : "展开详情"}
        </span>
      </button>
      {expanded && (
        <pre
          className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-lg p-2 text-[10.5px] leading-relaxed"
          style={{
            backgroundColor: "var(--prism-bg-code)",
            color: "var(--prism-text-secondary)",
          }}
        >
          {text}
        </pre>
      )}
    </div>
  );
}

export function ProjectChatPanel() {
  const open = useWorkspaceStore((s) => s.chatPanelOpen);
  const chatPanelWidth = useWorkspaceStore((s) => s.chatPanelWidth);
  const setChatPanelWidth = useWorkspaceStore((s) => s.setChatPanelWidth);
  const closeChatPanel = useWorkspaceStore((s) => s.closeChatPanel);
  const workspacePath = useWorkspaceStore((s) => s.workspacePath);
  const snapshot = useWorkspaceStore((s) => s.snapshot);
  const syncStatus = useWorkspaceStore((s) => s.syncStatus);
  const syncingToBot = useWorkspaceStore((s) => s.syncingToBot);
  const pushSyncToBot = useWorkspaceStore((s) => s.pushSyncToBot);
  const reloadWorkspace = useWorkspaceStore((s) => s.reloadWorkspace);
  const refreshSyncStatus = useWorkspaceStore((s) => s.refreshSyncStatus);

  const syncCfg = useSettingsStore((s) => s.sync);
  const apiCfg = useSettingsStore((s) => s.api);
  const updateSync = useSettingsStore((s) => s.updateSync);
  const updateApi = useSettingsStore((s) => s.updateApi);
  const openSettings = useSettingsStore((s) => s.openSettings);

  const personaProfile = usePersonaStore((s) => s.profile);
  const chatDraftPrefill = useInboxStore((s) => s.chatDraftPrefill);
  const consumeChatDraftPrefill = useInboxStore((s) => s.consumeChatDraftPrefill);
  const [usePersonaInChat, setUsePersonaInChat] = useState(true);
  const activePersonaRuleCount = useMemo(
    () => countActivePersonaRules(personaProfile),
    [personaProfile]
  );
  const avoidTerms = useMemo(
    () => extractAvoidTerms(personaProfile),
    [personaProfile]
  );
  const personaEffective =
    personaProfile.enabled && usePersonaInChat && activePersonaRuleCount > 0;

  const handleRequestPlainRewrite = useCallback((hits: string[]) => {
    const quoted = hits.map((h) => `「${h}」`).join("");
    setDraft(
      `请把上面回复里的${quoted}按我的口径改成大白话重写一遍，不要用缩写和套话。`
    );
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const [mounted, setMounted] = useState(open);
  const [channel, setChannel] = useState<ChatChannelMode>("orca_project");
  const [botSubMode, setBotSubMode] = useState<"bot_dedicated" | "bot_home">(
    "bot_dedicated"
  );
  const [localBots, setLocalBots] = useState<LocalOrcaBotInfo[]>([]);
  const [botsLoading, setBotsLoading] = useState(false);

  // Agent / 模型 / 推理强度目录与状态
  const [agentCatalog, setAgentCatalog] = useState<OrcaAgentCatalogEntry[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [startNewWithConfig, setStartNewWithConfig] = useState(true);
  const [botApplyBusy, setBotApplyBusy] = useState(false);
  const [botApplyNotice, setBotApplyNotice] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // Orca 历史与轮询状态
  const [orcaEntries, setOrcaEntries] = useState<OrcaChatEntry[]>([]);
  const [orcaBound, setOrcaBound] = useState(false);
  const [orcaSessionTitle, setOrcaSessionTitle] = useState<string | null>(null);
  const [orcaSessionAgent, setOrcaSessionAgent] = useState<string | null>(null);
  const [orcaSessionModel, setOrcaSessionModel] = useState<string | null>(null);
  const [orcaSessionEffort, setOrcaSessionEffort] = useState<string | null>(null);
  const [orcaState, setOrcaState] = useState<string>("unknown");
  const [orcaLoading, setOrcaLoading] = useState(false);
  const [orcaError, setOrcaError] = useState<string | null>(null);
  const [polling, setPolling] = useState(false);
  const [attachChanges, setAttachChanges] = useState(true);

  // OpenAI 兼容通道状态
  const [openAiMessages, setOpenAiMessages] = useState<OpenAiChatMessage[]>([]);
  const [openAiError, setOpenAiError] = useState<string | null>(null);
  const [openAiConfigOpen, setOpenAiConfigOpen] = useState(false);
  const [hasKey, setHasKey] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  const [keySaving, setKeySaving] = useState(false);

  // 输入与发送状态
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const panelRef = useRef<HTMLElement | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollStartedAtRef = useRef<number>(0);
  const prevAssistantCountRef = useRef<number>(0);
  const exitSeqRef = useRef(0);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const effectiveStrategy: SyncSessionStrategy =
    channel === "orca_project" ? "project_dedicated" : botSubMode;

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setPolling(false);
  }, []);

  // 滑入 / 滑出弹簧动效与卸载清理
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
          { preset: "snappy", durationMs: 240, slot: "chat-drawer" }
        );
        inputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(frame);
    }

    stopPolling();
    if (!mounted) return;
    const seq = ++exitSeqRef.current;
    const anim = animateDrawerExit(
      panelRef.current,
      [
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
        { opacity: 0, transform: "translate3d(28px, 0, 0)" },
      ],
      180,
      "chat-drawer"
    );
    if (anim) {
      anim.finished.catch(() => {}).finally(() => {
        if (exitSeqRef.current === seq) setMounted(false);
      });
    } else {
      setMounted(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, stopPolling]);

  // 清理拖拽监听与轮询
  useEffect(() => {
    return () => {
      stopPolling();
      dragCleanupRef.current?.();
    };
  }, [stopPolling]);

  // 消费来自收件箱「转交 Orca 提炼」的预填指令（仅填入输入框，不自动发送）
  useEffect(() => {
    if (!open || !chatDraftPrefill) return;
    const text = consumeChatDraftPrefill();
    if (text) {
      setChannel("orca_project");
      setDraft(text);
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [chatDraftPrefill, consumeChatDraftPrefill, open]);

  // 加载 OpenAI 本地历史与密钥状态
  useEffect(() => {
    if (!open) return;
    setOpenAiMessages(readOpenAiHistory(workspacePath));
    void hasOpenAiApiKeyApi().then((ok) => setHasKey(ok));
  }, [open, workspacePath]);

  // 拉取本机 Bot 列表（切换到 orca_bot 通道时）
  const loadLocalBots = useCallback(async () => {
    if (!isTauriRuntime()) return;
    setBotsLoading(true);
    try {
      const bots = await listLocalOrcaBotsApi(syncCfg.orcaCliPath);
      setLocalBots(bots);
    } catch {
      setLocalBots([]);
    } finally {
      setBotsLoading(false);
    }
  }, [syncCfg.orcaCliPath]);

  useEffect(() => {
    if (open && channel === "orca_bot") {
      void loadLocalBots();
    }
  }, [channel, loadLocalBots, open]);

  // 拉取本机 Agent / 模型 / 推理强度目录
  const loadAgentCatalog = useCallback(async () => {
    if (!isTauriRuntime()) return;
    setCatalogLoading(true);
    try {
      const list = await listLocalOrcaAgentsAndModelsApi(syncCfg.orcaCliPath);
      setAgentCatalog(list);
    } catch {
      setAgentCatalog([]);
    } finally {
      setCatalogLoading(false);
    }
  }, [syncCfg.orcaCliPath]);

  useEffect(() => {
    if (open && channel !== "openai" && agentCatalog.length === 0) {
      void loadAgentCatalog();
    }
  }, [agentCatalog.length, channel, loadAgentCatalog, open]);

  // 根据当前选中的 Agent/模型解析联动选项
  const selectedAgentEntry = useMemo(() => {
    const picked = syncCfg.preferredAgent.trim();
    if (picked) {
      return agentCatalog.find((a) => a.id === picked) ?? null;
    }
    return agentCatalog.find((a) => a.isDefault) ?? agentCatalog[0] ?? null;
  }, [agentCatalog, syncCfg.preferredAgent]);

  const availableModels = selectedAgentEntry?.models ?? [];

  const selectedModelEntry = useMemo(() => {
    const picked = syncCfg.preferredModel.trim();
    if (picked) {
      return availableModels.find((m) => m.id === picked) ?? null;
    }
    return availableModels.find((m) => m.isDefault) ?? availableModels[0] ?? null;
  }, [availableModels, syncCfg.preferredModel]);

  const availableEfforts = selectedModelEntry?.efforts ?? [];

  const hasPendingProjectConfigChange = useMemo(() => {
    if (channel !== "orca_project" || !orcaBound) return false;
    const pickedAgent = syncCfg.preferredAgent.trim();
    const pickedModel = syncCfg.preferredModel.trim();
    const pickedEffort = syncCfg.preferredEffort.trim();
    if (pickedAgent && orcaSessionAgent && pickedAgent !== orcaSessionAgent) {
      return true;
    }
    if (pickedModel && pickedModel !== (orcaSessionModel ?? "")) {
      return true;
    }
    if (pickedEffort && pickedEffort !== (orcaSessionEffort ?? "")) {
      return true;
    }
    return false;
  }, [
    channel,
    orcaBound,
    orcaSessionAgent,
    orcaSessionEffort,
    orcaSessionModel,
    syncCfg.preferredAgent,
    syncCfg.preferredEffort,
    syncCfg.preferredModel,
  ]);

  const handleSelectAgent = (nextAgent: string) => {
    setBotApplyNotice(null);
    updateSync({
      preferredAgent: nextAgent,
      preferredModel: "",
      preferredEffort: "",
    });
  };

  const handleSelectModel = (nextModel: string) => {
    setBotApplyNotice(null);
    const modelObj = availableModels.find((m) => m.id === nextModel);
    const effortStillValid = modelObj?.efforts.some(
      (ef) => ef.value === syncCfg.preferredEffort
    );
    updateSync({
      preferredModel: nextModel,
      preferredEffort: effortStillValid ? syncCfg.preferredEffort : "",
    });
  };

  const handleSelectEffort = (nextEffort: string) => {
    setBotApplyNotice(null);
    updateSync({ preferredEffort: nextEffort });
  };

  const handleApplyToBot = async () => {
    const bot = syncCfg.targetBot.trim();
    if (!bot || botApplyBusy) return;
    if (
      !syncCfg.preferredAgent.trim() &&
      !syncCfg.preferredModel.trim() &&
      !syncCfg.preferredEffort.trim()
    ) {
      setBotApplyNotice({
        ok: false,
        text: "请先选择要应用的 Agent、模型或推理强度",
      });
      return;
    }
    setBotApplyBusy(true);
    setBotApplyNotice(null);
    try {
      const res = await updateOrcaBotRuntimeConfigApi({
        targetBot: bot,
        agent: syncCfg.preferredAgent,
        model: syncCfg.preferredModel,
        effort: syncCfg.preferredEffort,
        customOrcaCli: syncCfg.orcaCliPath,
      });
      setBotApplyNotice({ ok: true, text: res.message });
    } catch (err) {
      setBotApplyNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBotApplyBusy(false);
    }
  };

  // 读取 Orca 会话历史
  const loadOrcaHistory = useCallback(
    async (opts?: { silent?: boolean; checkPollDone?: boolean }) => {
      if (!workspacePath || !isTauriRuntime() || channel === "openai") return;
      if (channel === "orca_bot" && !syncCfg.targetBot.trim()) {
        setOrcaEntries([]);
        setOrcaBound(false);
        setOrcaSessionTitle(null);
        setOrcaState("unbound");
        setOrcaError(null);
        return;
      }

      if (!opts?.silent) setOrcaLoading(true);
      try {
        const res = await readOrcaChatHistoryApi({
          rootPath: workspacePath,
          targetBot: syncCfg.targetBot,
          customOrcaCli: syncCfg.orcaCliPath,
          sessionStrategy: effectiveStrategy,
          projectDirOverride: syncCfg.projectDirOverride,
          limit: 30,
        });
        setOrcaBound(res.bound);
        setOrcaSessionTitle(res.sessionTitle ?? null);
        setOrcaSessionAgent(res.agent ?? null);
        setOrcaSessionModel(res.model ?? null);
        setOrcaSessionEffort(res.effort ?? null);
        setOrcaState(res.state);
        setOrcaEntries(res.entries);
        setOrcaError(null);

        if (opts?.checkPollDone) {
          const assistantCount = res.entries.filter(
            (e) => e.role === "assistant"
          ).length;
          if (
            res.state === "done" &&
            assistantCount > prevAssistantCountRef.current
          ) {
            stopPolling();
            void reloadWorkspace();
          } else if (Date.now() - pollStartedAtRef.current > POLL_MAX_MS) {
            stopPolling();
          }
        }
      } catch (err) {
        if (!opts?.silent) {
          setOrcaError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!opts?.silent) setOrcaLoading(false);
      }
    },
    [
      channel,
      effectiveStrategy,
      reloadWorkspace,
      stopPolling,
      syncCfg.orcaCliPath,
      syncCfg.projectDirOverride,
      syncCfg.targetBot,
      workspacePath,
    ]
  );

  // 打开面板、切换项目或通道时拉取历史
  useEffect(() => {
    stopPolling();
    if (!open || channel === "openai") return;
    void refreshSyncStatus();
    void loadOrcaHistory();
  }, [
    botSubMode,
    channel,
    loadOrcaHistory,
    open,
    refreshSyncStatus,
    stopPolling,
    syncCfg.targetBot,
    workspacePath,
  ]);

  // 自动滚动到最新消息
  useEffect(() => {
    if (!open) return;
    const id = window.requestAnimationFrame(() => {
      listEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    });
    return () => window.cancelAnimationFrame(id);
  }, [channel, open, openAiMessages.length, orcaEntries.length, sending]);

  // 面板内 Esc 关闭
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && panelRef.current?.contains(document.activeElement)) {
        e.preventDefault();
        closeChatPanel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeChatPanel, open]);

  const startPollingForReply = useCallback(
    (assistantCountBefore: number) => {
      stopPolling();
      prevAssistantCountRef.current = assistantCountBefore;
      pollStartedAtRef.current = Date.now();
      setPolling(true);
      setOrcaState("working");
      pollTimerRef.current = setInterval(() => {
        void loadOrcaHistory({ silent: true, checkPollDone: true });
      }, POLL_INTERVAL_MS);
    },
    [loadOrcaHistory, stopPolling]
  );

  // 左侧边缘拖拽调整宽度
  const handleResizeStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = chatPanelWidth;
    setIsDragging(true);

    const onMove = (ev: PointerEvent) => {
      const next = Math.min(
        MAX_CHAT_WIDTH,
        Math.max(MIN_CHAT_WIDTH, startWidth + (startX - ev.clientX))
      );
      setChatPanelWidth(next);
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

  const handleSaveOpenAiKey = async () => {
    if (!keyDraft.trim()) return;
    setKeySaving(true);
    try {
      await saveOpenAiApiKeyApi(keyDraft.trim());
      setHasKey(true);
      setKeyDraft("");
      setOpenAiError(null);
    } catch (err) {
      setOpenAiError(err instanceof Error ? err.message : String(err));
    } finally {
      setKeySaving(false);
    }
  };

  const handleClearOpenAiKey = async () => {
    try {
      await clearOpenAiApiKeyApi();
      setHasKey(false);
    } catch (err) {
      setOpenAiError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSend = async (presetText?: string) => {
    const text = (presetText ?? draft).trim();
    if (!text || sending || !workspacePath) return;

    if (channel === "openai") {
      if (!apiCfg.model.trim()) {
        setOpenAiConfigOpen(true);
        setOpenAiError("请先填写模型名称（例如 gpt-4.1、deepseek-chat 或本地 Ollama 模型）");
        return;
      }
      const nextMsgs: OpenAiChatMessage[] = [
        ...openAiMessages,
        { role: "user", content: text },
      ];
      setOpenAiMessages(nextMsgs);
      writeOpenAiHistory(workspacePath, nextMsgs);
      setDraft("");
      setSending(true);
      setOpenAiError(null);
      try {
        const resp = await sendOpenAiChatMessageApi({
          rootPath: workspacePath,
          baseUrl: apiCfg.baseUrl,
          model: apiCfg.model,
          reasoningEffort: apiCfg.reasoningEffort || null,
          messages: nextMsgs.slice(-16),
          includeWorkspaceBrief: true,
          includePersona: personaEffective,
        });
        const updated: OpenAiChatMessage[] = [
          ...nextMsgs,
          { role: "assistant", content: resp.reply },
        ];
        setOpenAiMessages(updated);
        writeOpenAiHistory(workspacePath, updated);
      } catch (err) {
        setOpenAiError(err instanceof Error ? err.message : String(err));
      } finally {
        setSending(false);
      }
      return;
    }

    // Orca 会话通道（项目独立会话 / 指定 Bot）
    if (channel === "orca_bot" && !syncCfg.targetBot.trim()) {
      setOrcaError("请先在上方点选或输入你要对话的本机 Orca Bot");
      return;
    }

    const assistantBefore = orcaEntries.filter(
      (e) => e.role === "assistant"
    ).length;
    setSending(true);
    setOrcaError(null);
    setDraft("");
    setOrcaEntries((prev) => [...prev, { role: "user", text, kind: "message" }]);

    const shouldStartNew =
      channel === "orca_project" &&
      hasPendingProjectConfigChange &&
      startNewWithConfig;

    try {
      const res = await sendOrcaChatMessageApi({
        rootPath: workspacePath,
        message: text,
        attachPendingChanges: attachChanges,
        targetBot: syncCfg.targetBot,
        customOrcaCli: syncCfg.orcaCliPath,
        sessionStrategy: effectiveStrategy,
        projectDirOverride: syncCfg.projectDirOverride,
        agentOverride:
          channel === "orca_project" ? syncCfg.preferredAgent : undefined,
        modelOverride:
          channel === "orca_project" ? syncCfg.preferredModel : undefined,
        effortOverride:
          channel === "orca_project" ? syncCfg.preferredEffort : undefined,
        startNewSession: shouldStartNew,
        includePersona: personaEffective,
      });
      setOrcaBound(true);
      setOrcaSessionTitle(res.sessionTitle);
      if (shouldStartNew) {
        setOrcaSessionAgent(
          syncCfg.preferredAgent.trim() || selectedAgentEntry?.id || null
        );
        setOrcaSessionModel(syncCfg.preferredModel.trim() || null);
        setOrcaSessionEffort(syncCfg.preferredEffort.trim() || null);
      }
      void refreshSyncStatus();
      startPollingForReply(assistantBefore);
    } catch (err) {
      setOrcaError(err instanceof Error ? err.message : String(err));
      void loadOrcaHistory({ silent: true });
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const pendingCount = syncStatus?.pendingCount ?? 0;

  const quickPrompts = useMemo(
    () => [
      "帮我梳理当前阶段的下一步重点",
      "帮我检查未完成待办和阻塞卡点",
    ],
    []
  );

  if (!mounted) return null;

  return (
    <aside
      ref={panelRef}
      role="complementary"
      aria-label="项目 AI 对话面板"
      style={{
        width: `${chatPanelWidth}px`,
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

      {/* 左侧边缘拖拽调宽手柄 */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="拖拽调整对话面板宽度"
        title="拖拽调整宽度，双击恢复默认宽度"
        onPointerDown={handleResizeStart}
        onDoubleClick={() => setChatPanelWidth(DEFAULT_CHAT_WIDTH)}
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
            <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                className="text-xs font-semibold"
                style={{ color: "var(--prism-text-primary)" }}
              >
                项目对话
              </span>
              {(polling || orcaState === "working") && channel !== "openai" && (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9.5px] font-medium"
                  style={{
                    backgroundColor: "var(--prism-st-progress-bg)",
                    color: "var(--prism-st-progress-fg)",
                  }}
                >
                  <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                  <span>思考中</span>
                </span>
              )}
            </div>
            <div
              className="truncate text-[10.5px]"
              style={{ color: "var(--prism-text-muted)" }}
            >
              {snapshot?.config.name ?? "未打开项目"}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {channel !== "openai" ? (
            <button
              type="button"
              onClick={() => void loadOrcaHistory()}
              disabled={orcaLoading}
              title="刷新 Orca 会话记录"
              aria-label="刷新对话记录"
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border transition-colors hover:opacity-90 disabled:opacity-45"
              style={{
                borderColor: "var(--prism-border-default)",
                backgroundColor: "var(--prism-bg-card)",
                color: "var(--prism-text-secondary)",
              }}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${orcaLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setOpenAiMessages([]);
                writeOpenAiHistory(workspacePath, []);
              }}
              title="清空当前项目的 OpenAI 聊天记录"
              aria-label="清空聊天记录"
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border transition-colors hover:opacity-90"
              style={{
                borderColor: "var(--prism-border-default)",
                backgroundColor: "var(--prism-bg-card)",
                color: "var(--prism-text-muted)",
              }}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={closeChatPanel}
            aria-label="关闭项目对话面板"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border transition-colors hover:opacity-90"
            style={{
              borderColor: "var(--prism-border-default)",
              backgroundColor: "var(--prism-bg-card)",
              color: "var(--prism-text-muted)",
            }}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* 3 通道分段切换 */}
      <div
        className="relative z-10 border-b px-3 py-2"
        style={{
          borderColor: "var(--prism-border-subtle)",
          backgroundColor: "var(--prism-bg-sidebar)",
        }}
      >
        <div
          className="grid grid-cols-3 gap-1 rounded-lg border p-0.5"
          style={{
            borderColor: "var(--prism-border-default)",
            backgroundColor: "var(--prism-bg-pill)",
          }}
        >
          {(
            [
              { id: "orca_project", label: "Orca 项目会话" },
              { id: "orca_bot", label: "Orca Bot" },
              { id: "openai", label: "OpenAI 兼容" },
            ] as Array<{ id: ChatChannelMode; label: string }>
          ).map((tab) => {
            const active = channel === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setChannel(tab.id)}
                className="cursor-pointer whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
                style={{
                  backgroundColor: active
                    ? "var(--prism-bg-card)"
                    : "transparent",
                  color: active
                    ? "var(--prism-text-primary)"
                    : "var(--prism-text-muted)",
                  boxShadow: active ? "var(--prism-specular)" : "none",
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* 通道上下文条 */}
        {channel === "orca_project" && (
          <div className="mt-2 flex flex-col gap-1.5">
            <div
              className="flex items-center justify-between gap-2 text-[10.5px]"
              style={{ color: "var(--prism-text-muted)" }}
            >
              <span className="truncate">
                {orcaBound && orcaSessionTitle
                  ? `已绑定「${orcaSessionTitle}」${orcaSessionAgent ? ` · ${orcaSessionAgent}` : ""}${orcaSessionEffort ? ` (${orcaSessionEffort})` : ""}`
                  : "首次发送自动新建项目独立会话（不打扰私聊 Bot）"}
              </span>
              <button
                type="button"
                onClick={() => void loadAgentCatalog()}
                disabled={catalogLoading}
                title="刷新本机 Agent 与模型列表"
                className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 text-[10px] hover:opacity-90 disabled:opacity-45"
                style={{ color: "var(--prism-accent-text)" }}
              >
                <RefreshCw
                  className={`h-2.5 w-2.5 ${catalogLoading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>刷新模型</span>
              </button>
            </div>

            {/* Agent / 模型 / 推理强度 三联选择器 */}
            <div className="grid grid-cols-3 gap-1.5">
              <select
                value={syncCfg.preferredAgent}
                onChange={(e) => handleSelectAgent(e.target.value)}
                aria-label="选择 Agent"
                title="选择 Orca Agent（新会话生效）"
                className="prism-input h-7 min-w-0 px-1.5 text-[10.5px]"
              >
                <option value="">
                  {selectedAgentEntry
                    ? `默认 (${selectedAgentEntry.name})`
                    : "默认 Agent"}
                </option>
                {agentCatalog.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </select>

              <select
                value={syncCfg.preferredModel}
                onChange={(e) => handleSelectModel(e.target.value)}
                disabled={availableModels.length === 0}
                aria-label="选择模型"
                title="选择模型（新会话生效）"
                className="prism-input h-7 min-w-0 px-1.5 text-[10.5px] disabled:opacity-50"
              >
                <option value="">
                  {selectedModelEntry
                    ? `默认 (${selectedModelEntry.label})`
                    : "默认模型"}
                </option>
                {availableModels.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.label}
                  </option>
                ))}
              </select>

              <select
                value={syncCfg.preferredEffort}
                onChange={(e) => handleSelectEffort(e.target.value)}
                disabled={availableEfforts.length === 0}
                aria-label="选择推理强度"
                title={
                  availableEfforts.length === 0
                    ? "当前模型无独立推理强度档位"
                    : "选择推理强度（新会话生效）"
                }
                className="prism-input h-7 min-w-0 px-1.5 text-[10.5px] disabled:opacity-50"
              >
                <option value="">
                  {selectedModelEntry?.defaultEffort
                    ? `默认 (${selectedModelEntry.defaultEffort})`
                    : "默认强度"}
                </option>
                {availableEfforts.map((ef) => (
                  <option key={ef.value} value={ef.value}>
                    {ef.label}
                  </option>
                ))}
              </select>
            </div>

            {hasPendingProjectConfigChange && (
              <div
                className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border px-2 py-1 text-[10px]"
                style={{
                  borderColor: "var(--prism-accent-border)",
                  backgroundColor: "var(--prism-accent-soft)",
                  color: "var(--prism-accent-text)",
                }}
              >
                <label className="inline-flex cursor-pointer items-center gap-1">
                  <input
                    type="checkbox"
                    checked={startNewWithConfig}
                    onChange={(e) => setStartNewWithConfig(e.target.checked)}
                  />
                  <span>新配置需开新会话生效（下条消息自动衔接摘要）</span>
                </label>
                <button
                  type="button"
                  onClick={() =>
                    updateSync({
                      preferredAgent: "",
                      preferredModel: "",
                      preferredEffort: "",
                    })
                  }
                  className="cursor-pointer underline hover:opacity-80"
                >
                  恢复沿用旧会话
                </button>
              </div>
            )}
          </div>
        )}

        {channel === "orca_bot" && (
          <div className="mt-2 flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {(["bot_dedicated", "bot_home"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setBotSubMode(m)}
                    className="cursor-pointer rounded border px-1.5 py-0.5 text-[10px]"
                    style={{
                      borderColor:
                        botSubMode === m
                          ? "var(--prism-accent-border)"
                          : "var(--prism-border-subtle)",
                      backgroundColor:
                        botSubMode === m
                          ? "var(--prism-accent-soft)"
                          : "transparent",
                      color:
                        botSubMode === m
                          ? "var(--prism-accent-text)"
                          : "var(--prism-text-muted)",
                    }}
                  >
                    {m === "bot_dedicated" ? "独立子会话" : "Bot 主会话"}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  void loadLocalBots();
                  void loadAgentCatalog();
                }}
                disabled={botsLoading || catalogLoading}
                className="inline-flex cursor-pointer items-center gap-1 text-[10px]"
                style={{ color: "var(--prism-accent-text)" }}
              >
                <RefreshCw
                  className={`h-2.5 w-2.5 ${botsLoading || catalogLoading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>刷新 Bot</span>
              </button>
            </div>

            {localBots.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {localBots.map((bot) => {
                  const addr = `bot:${bot.name}`;
                  const active =
                    syncCfg.targetBot.trim() === addr ||
                    syncCfg.targetBot.trim() === bot.name;
                  return (
                    <button
                      key={bot.id}
                      type="button"
                      onClick={() => {
                        setBotApplyNotice(null);
                        updateSync({ targetBot: addr });
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px]"
                      style={{
                        borderColor: active
                          ? "var(--prism-accent-border)"
                          : "var(--prism-border-subtle)",
                        backgroundColor: active
                          ? "var(--prism-accent-soft)"
                          : "var(--prism-bg-card)",
                        color: active
                          ? "var(--prism-accent-text)"
                          : "var(--prism-text-secondary)",
                      }}
                    >
                      <Bot className="h-2.5 w-2.5" aria-hidden="true" />
                      <span>{bot.name}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div
                className="text-[10.5px]"
                style={{ color: "var(--prism-text-muted)" }}
              >
                {botsLoading ? "正在读取本机 Orca Bot..." : "未探测到本机 Bot，请先确认 Orca 正在运行。"}
              </div>
            )}

            {/* 选中 Bot 后可直接修改其默认 Agent / 模型 / 推理强度 */}
            {syncCfg.targetBot.trim() && (
              <div className="flex flex-col gap-1 pt-0.5">
                <div className="grid grid-cols-3 gap-1">
                  <select
                    value={syncCfg.preferredAgent}
                    onChange={(e) => handleSelectAgent(e.target.value)}
                    aria-label="Bot Agent"
                    className="prism-input h-6 min-w-0 px-1 text-[10px]"
                  >
                    <option value="">Agent (不变)</option>
                    {agentCatalog.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={syncCfg.preferredModel}
                    onChange={(e) => handleSelectModel(e.target.value)}
                    disabled={availableModels.length === 0}
                    aria-label="Bot 模型"
                    className="prism-input h-6 min-w-0 px-1 text-[10px] disabled:opacity-50"
                  >
                    <option value="">模型 (不变)</option>
                    {availableModels.map((model) => (
                      <option key={model.id} value={model.id}>
                        {model.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={syncCfg.preferredEffort}
                    onChange={(e) => handleSelectEffort(e.target.value)}
                    disabled={availableEfforts.length === 0}
                    aria-label="Bot 推理强度"
                    className="prism-input h-6 min-w-0 px-1 text-[10px] disabled:opacity-50"
                  >
                    <option value="">强度 (不变)</option>
                    {availableEfforts.map((ef) => (
                      <option key={ef.value} value={ef.value}>
                        {ef.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="truncate text-[10px]"
                    style={{
                      color: botApplyNotice
                        ? botApplyNotice.ok
                          ? "var(--prism-st-done-fg)"
                          : "var(--prism-st-blocked-fg)"
                        : "var(--prism-text-placeholder)",
                    }}
                  >
                    {botApplyNotice
                      ? botApplyNotice.text
                      : "应用后更新该 Bot 默认运行配置"}
                  </span>
                  <button
                    type="button"
                    disabled={botApplyBusy}
                    onClick={() => void handleApplyToBot()}
                    className="shrink-0 cursor-pointer rounded border px-2 py-0.5 text-[10px] font-medium hover:opacity-90 disabled:opacity-45"
                    style={{
                      borderColor: "var(--prism-accent-border)",
                      backgroundColor: "var(--prism-accent-soft)",
                      color: "var(--prism-accent-text)",
                    }}
                  >
                    {botApplyBusy ? "应用中..." : "应用到该 Bot"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {channel === "openai" && (
          <div className="mt-2 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 text-[10.5px]">
              <span
                className="truncate"
                style={{ color: "var(--prism-text-muted)" }}
              >
                模型：{apiCfg.model.trim() || "未配置"} ·{" "}
                {hasKey ? "本机 Key 已就绪" : "本地 Ollama 可免 Key"}
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <select
                  value={apiCfg.reasoningEffort}
                  onChange={(e) =>
                    updateApi({
                      reasoningEffort: e.target.value as
                        | ""
                        | "low"
                        | "medium"
                        | "high",
                    })
                  }
                  aria-label="OpenAI 推理强度"
                  title="默认不传 reasoning_effort 参数以兼容普通模型"
                  className="prism-input h-6 px-1.5 text-[10px]"
                >
                  <option value="">推理：默认</option>
                  <option value="low">推理：低 (low)</option>
                  <option value="medium">推理：中 (medium)</option>
                  <option value="high">推理：高 (high)</option>
                </select>
                <button
                  type="button"
                  onClick={() => setOpenAiConfigOpen((v) => !v)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 text-[10px]"
                  style={{
                    borderColor: "var(--prism-border-default)",
                    backgroundColor: "var(--prism-bg-card)",
                    color: "var(--prism-text-secondary)",
                  }}
                >
                  <Settings2 className="h-2.5 w-2.5" aria-hidden="true" />
                  <span>{openAiConfigOpen ? "收起配置" : "配置接口"}</span>
                </button>
              </div>
            </div>

            {openAiConfigOpen && (
              <div
                className="flex flex-col gap-2 rounded-lg border p-2.5 text-[11px]"
                style={{
                  borderColor: "var(--prism-border-default)",
                  backgroundColor: "var(--prism-bg-card)",
                }}
              >
                <input
                  type="text"
                  value={apiCfg.baseUrl}
                  onChange={(e) => updateApi({ baseUrl: e.target.value })}
                  placeholder="Base URL，如 https://api.openai.com/v1"
                  aria-label="OpenAI 兼容接口 Base URL"
                  className="prism-input font-mono-heading h-7 px-2 text-[11px]"
                />
                <input
                  type="text"
                  value={apiCfg.model}
                  onChange={(e) => updateApi({ model: e.target.value })}
                  placeholder="模型名，如 gpt-4.1 / deepseek-chat"
                  aria-label="模型名称"
                  className="prism-input font-mono-heading h-7 px-2 text-[11px]"
                />
                <div className="flex items-center gap-1.5">
                  <KeyRound
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: "var(--prism-text-muted)" }}
                    aria-hidden="true"
                  />
                  <input
                    type="password"
                    value={keyDraft}
                    onChange={(e) => setKeyDraft(e.target.value)}
                    placeholder={hasKey ? "已保存本机 Key（留空不变）" : "输入 API Key 存至本机配置目录"}
                    aria-label="本机 API Key"
                    className="prism-input font-mono-heading h-7 min-w-0 flex-1 px-2 text-[11px]"
                  />
                  <button
                    type="button"
                    disabled={keySaving || !keyDraft.trim()}
                    onClick={() => void handleSaveOpenAiKey()}
                    className="h-7 shrink-0 cursor-pointer rounded-md px-2 text-[10.5px] font-semibold disabled:opacity-45"
                    style={{
                      backgroundColor: "var(--prism-accent)",
                      color: "var(--prism-accent-fg)",
                    }}
                  >
                    保存
                  </button>
                  {hasKey && (
                    <button
                      type="button"
                      onClick={() => void handleClearOpenAiKey()}
                      className="h-7 shrink-0 cursor-pointer rounded-md border px-2 text-[10.5px]"
                      style={{
                        borderColor: "var(--prism-border-subtle)",
                        color: "var(--prism-st-blocked-fg)",
                      }}
                    >
                      清除
                    </button>
                  )}
                </div>
                <div
                  className="text-[10px] leading-snug"
                  style={{ color: "var(--prism-text-placeholder)" }}
                >
                  API Key 仅保存至本机应用目录，不会写入工作区或 Git。纯模型接口仅用于问答建议，如需直接改文件请切回 Orca 会话。
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 消息列表区 */}
      <div className="relative z-10 min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-3">
        {(channel !== "openai" ? orcaError : openAiError) && (
          <div
            role="alert"
            className="mb-2.5 flex items-start gap-2 rounded-xl border px-3 py-2 text-[11px] leading-snug"
            style={{
              borderColor: "var(--prism-st-blocked-bd)",
              backgroundColor: "var(--prism-st-blocked-bg)",
              color: "var(--prism-st-blocked-fg)",
            }}
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 break-words">
              {channel !== "openai" ? orcaError : openAiError}
            </span>
          </div>
        )}

        {channel !== "openai" ? (
          orcaLoading && orcaEntries.length === 0 ? (
            <div
              className="flex h-36 items-center justify-center gap-2 text-xs"
              style={{ color: "var(--prism-text-muted)" }}
            >
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>正在读取 Orca 会话历史...</span>
            </div>
          ) : orcaEntries.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 px-4 py-10 text-center">
              <Sparkles
                className="h-7 w-7"
                style={{ color: "var(--prism-accent)" }}
                aria-hidden="true"
              />
              <div
                className="text-xs font-semibold"
                style={{ color: "var(--prism-text-primary)" }}
              >
                直接向当前项目发送指令
              </div>
              <p
                className="m-0 text-[11px] leading-relaxed"
                style={{ color: "var(--prism-text-muted)" }}
              >
                AI 可以直接读写该工作区下的节点、路线图和待办文件；修改后画布会自动实时刷新。
              </p>
              <div className="mt-1 flex w-full flex-col gap-1.5">
                {quickPrompts.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => void handleSend(p)}
                    className="cursor-pointer rounded-lg border px-3 py-2 text-left text-[11px] transition-colors hover:opacity-90"
                    style={{
                      borderColor: "var(--prism-border-default)",
                      backgroundColor: "var(--prism-bg-card)",
                      color: "var(--prism-text-secondary)",
                    }}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {orcaEntries.map((entry, idx) => {
                if (entry.role === "user" && isBulkSyncMessage(entry.text)) {
                  return <CollapsibleSyncBubble key={idx} text={entry.text} />;
                }
                const isUser = entry.role === "user";
                const displayText = isUser
                  ? stripContextHeader(entry.text)
                  : entry.text;
                const avoidHits = isUser
                  ? []
                  : findHitAvoidTerms(displayText, avoidTerms);
                return (
                  <div
                    key={idx}
                    className={`flex flex-col gap-1 ${isUser ? "items-end" : "items-start"}`}
                  >
                    <div
                      className="max-w-[92%] overflow-x-hidden break-words rounded-2xl border px-3 py-2 text-[12px] leading-relaxed"
                      style={
                        isUser
                          ? {
                              borderColor: "var(--prism-accent-border)",
                              backgroundColor: "var(--prism-accent-soft)",
                              color: "var(--prism-text-primary)",
                            }
                          : {
                              borderColor: "var(--prism-border-default)",
                              backgroundColor: "var(--prism-bg-card)",
                              color: "var(--prism-text-primary)",
                            }
                      }
                    >
                      {isUser ? (
                        <div className="whitespace-pre-wrap">{displayText}</div>
                      ) : (
                        <MessageMarkdown content={displayText} />
                      )}
                    </div>
                    {avoidHits.length > 0 && (
                      <div
                        className="flex max-w-[92%] flex-wrap items-center gap-1.5 rounded-lg border px-2 py-1 text-[10px]"
                        style={{
                          borderColor: "var(--prism-warn-bd)",
                          backgroundColor: "var(--prism-warn-bg)",
                          color: "var(--prism-warn-fg)",
                        }}
                      >
                        <span>
                          命中禁用词：{avoidHits.map((h) => `「${h}」`).join("")}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRequestPlainRewrite(avoidHits)}
                          className="cursor-pointer font-semibold underline hover:opacity-85"
                        >
                          改说人话
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              {polling && (
                <div
                  className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[11px]"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-pill)",
                    color: "var(--prism-text-muted)",
                  }}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>等待 Orca AI 回复并自动刷新画布...</span>
                  </span>
                  <button
                    type="button"
                    onClick={stopPolling}
                    title="停止自动等待"
                    className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10px]"
                    style={{ color: "var(--prism-text-secondary)" }}
                  >
                    <Square className="h-2.5 w-2.5" aria-hidden="true" />
                    <span>停止</span>
                  </button>
                </div>
              )}
            </div>
          )
        ) : openAiMessages.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-4 py-10 text-center">
            <Sparkles
              className="h-7 w-7"
              style={{ color: "var(--prism-accent)" }}
              aria-hidden="true"
            />
            <div
              className="text-xs font-semibold"
              style={{ color: "var(--prism-text-primary)" }}
            >
              OpenAI 兼容问答助手
            </div>
            <p
              className="m-0 text-[11px] leading-relaxed"
              style={{ color: "var(--prism-text-muted)" }}
            >
              每次提问会自动附带当前项目的精简摘要作为上下文，适合快速梳理思路与讨论方案。
            </p>
            <div className="mt-1 flex w-full flex-col gap-1.5">
              {quickPrompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => void handleSend(p)}
                  className="cursor-pointer rounded-lg border px-3 py-2 text-left text-[11px] transition-colors hover:opacity-90"
                  style={{
                    borderColor: "var(--prism-border-default)",
                    backgroundColor: "var(--prism-bg-card)",
                    color: "var(--prism-text-secondary)",
                  }}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {openAiMessages.map((msg, idx) => {
              const isUser = msg.role === "user";
              const avoidHits = isUser
                ? []
                : findHitAvoidTerms(msg.content, avoidTerms);
              return (
                <div
                  key={idx}
                  className={`flex flex-col gap-1 ${isUser ? "items-end" : "items-start"}`}
                >
                  <div
                    className="max-w-[92%] overflow-x-hidden break-words rounded-2xl border px-3 py-2 text-[12px] leading-relaxed"
                    style={
                      isUser
                        ? {
                            borderColor: "var(--prism-accent-border)",
                            backgroundColor: "var(--prism-accent-soft)",
                            color: "var(--prism-text-primary)",
                          }
                        : {
                            borderColor: "var(--prism-border-default)",
                            backgroundColor: "var(--prism-bg-card)",
                            color: "var(--prism-text-primary)",
                          }
                    }
                  >
                    {isUser ? (
                      <div className="whitespace-pre-wrap">{msg.content}</div>
                    ) : (
                      <MessageMarkdown content={msg.content} />
                    )}
                  </div>
                  {avoidHits.length > 0 && (
                    <div
                      className="flex max-w-[92%] flex-wrap items-center gap-1.5 rounded-lg border px-2 py-1 text-[10px]"
                      style={{
                        borderColor: "var(--prism-warn-bd)",
                        backgroundColor: "var(--prism-warn-bg)",
                        color: "var(--prism-warn-fg)",
                      }}
                    >
                      <span>
                        命中禁用词：{avoidHits.map((h) => `「${h}」`).join("")}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRequestPlainRewrite(avoidHits)}
                        className="cursor-pointer font-semibold underline hover:opacity-85"
                      >
                        改说人话
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {sending && (
              <div
                className="inline-flex items-center gap-1.5 self-start rounded-xl border px-3 py-2 text-[11px]"
                style={{
                  borderColor: "var(--prism-border-subtle)",
                  backgroundColor: "var(--prism-bg-pill)",
                  color: "var(--prism-text-muted)",
                }}
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>模型思考中...</span>
              </div>
            )}
          </div>
        )}
        <div ref={listEndRef} />
      </div>

      {/* 底部输入区 */}
      <div
        className="relative z-10 border-t px-3 py-2.5"
        style={{
          borderColor: "var(--prism-border-default)",
          backgroundColor: "var(--prism-bg-topbar)",
        }}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1">
            <button
              type="button"
              disabled={!personaProfile.enabled}
              onClick={() => setUsePersonaInChat((v) => !v)}
              title={
                !personaProfile.enabled
                  ? "全局个人口径已关闭，点击右侧按钮前往开启"
                  : personaEffective
                    ? "点击本轮暂不附带个人口径"
                    : "点击本轮附带个人口径与禁黑话约束"
              }
              className="inline-flex h-6 min-w-0 cursor-pointer items-center gap-1 rounded-full border px-2 text-[10px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-55"
              style={{
                borderColor: personaEffective
                  ? "var(--prism-accent-border)"
                  : "var(--prism-border-subtle)",
                backgroundColor: personaEffective
                  ? "var(--prism-accent-soft)"
                  : "var(--prism-bg-pill)",
                color: personaEffective
                  ? "var(--prism-accent-text)"
                  : "var(--prism-text-muted)",
              }}
            >
              <UserCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {!personaProfile.enabled
                  ? "全局口径已关"
                  : personaEffective
                    ? `口径已开启（${activePersonaRuleCount} 条）`
                    : "本轮未带口径"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => openSettings("persona")}
              aria-label="编辑个人口径档案"
              title="编辑个人口径与禁黑话档案"
              className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors hover:opacity-90"
              style={{
                borderColor: "var(--prism-border-subtle)",
                backgroundColor: "var(--prism-bg-pill)",
                color: "var(--prism-text-secondary)",
              }}
            >
              <Pencil className="h-2.5 w-2.5" aria-hidden="true" />
            </button>
          </div>
          <span
            className="hidden shrink-0 text-[10px] sm:inline"
            style={{ color: "var(--prism-text-placeholder)" }}
          >
            禁词回复自动标出
          </span>
        </div>

        {channel !== "openai" && pendingCount > 0 && (
          <div
            className="mb-2 flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[10.5px]"
            style={{
              borderColor: "var(--prism-st-progress-bd)",
              backgroundColor: "var(--prism-st-progress-bg)",
              color: "var(--prism-st-progress-fg)",
            }}
          >
            <label className="inline-flex min-w-0 cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={attachChanges}
                onChange={(e) => setAttachChanges(e.target.checked)}
              />
              <span className="truncate">
                发送时附带 {pendingCount} 条本地画布变更
              </span>
            </label>
            <button
              type="button"
              disabled={syncingToBot}
              onClick={() => void pushSyncToBot().then(() => void loadOrcaHistory({ silent: true }))}
              className="shrink-0 cursor-pointer rounded border px-1.5 py-0.5 text-[10px] font-medium hover:opacity-90 disabled:opacity-50"
              style={{
                borderColor: "var(--prism-st-progress-bd)",
                backgroundColor: "var(--prism-bg-card)",
                color: "var(--prism-text-primary)",
              }}
            >
              {syncingToBot ? "同步中..." : "仅同步变更"}
            </button>
          </div>
        )}

        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              channel === "openai"
                ? "输入问题（Enter 发送，Shift+Enter 换行）..."
                : "输入修改要求或问题，直接发给 Orca AI..."
            }
            aria-label="输入对话消息"
            className="prism-input min-h-[42px] max-h-32 min-w-0 flex-1 resize-none px-3 py-2 text-xs leading-relaxed"
          />
          <button
            type="button"
            disabled={sending || !draft.trim() || !workspacePath}
            onClick={() => void handleSend()}
            aria-label="发送消息"
            className="inline-flex h-[42px] w-[42px] shrink-0 cursor-pointer items-center justify-center rounded-xl transition-opacity hover:opacity-92 disabled:cursor-not-allowed disabled:opacity-45"
            style={{
              backgroundColor: "var(--prism-accent)",
              color: "var(--prism-accent-fg)",
            }}
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </aside>
  );
}
