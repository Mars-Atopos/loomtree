import { create } from "zustand";
import {
  acceptInboxDraftApi,
  ingestInboxFilesApi,
  isTauriRuntime,
  listInboxDraftsApi,
  reassignInboxDraftApi,
  rejectInboxDraftApi,
  scanInboxDirectoriesApi,
} from "@/services/tauriApi";
import type { AcceptDraftInput, InboxDraft } from "@/types/schema";
import { useSettingsStore } from "@/store/useSettingsStore";
import { usePersonaStore } from "@/store/usePersonaStore";
import { useWorkspaceStore } from "@/store/useWorkspaceStore";

interface InboxStoreState {
  drafts: InboxDraft[];
  inboxPanelOpen: boolean;
  scanning: boolean;
  lastScanMessage: string | null;
  lastScanError: string | null;
  recentlyAdoptedNodeIds: Record<string, number>;
  chatDraftPrefill: string | null;

  openInboxPanel: () => void;
  closeInboxPanel: () => void;
  toggleInboxPanel: () => void;
  clearNotices: () => void;
  consumeChatDraftPrefill: () => string | null;
  handoffDraftToOrcaChat: (draft: InboxDraft) => void;

  refreshDrafts: (workspacePath?: string | null) => Promise<void>;
  ingestAndScan: (
    workspacePath: string | null,
    sourcePaths: string[],
    targetInboxDir?: string
  ) => Promise<string | null>;
  scanNow: (workspacePath: string | null) => Promise<string | null>;
  acceptDraft: (input: AcceptDraftInput) => Promise<boolean>;
  rejectDraft: (draft: InboxDraft, reason?: string) => Promise<boolean>;
  reassignDraft: (params: {
    draft: InboxDraft;
    nextWorkspacePath: string;
    nextWorkspaceName?: string | null;
    nextNodeId: string;
    nextNodeTitle?: string | null;
  }) => Promise<boolean>;
}

const adoptTimers = new Map<string, ReturnType<typeof setTimeout>>();

export const useInboxStore = create<InboxStoreState>((set, get) => ({
  drafts: [],
  inboxPanelOpen: false,
  scanning: false,
  lastScanMessage: null,
  lastScanError: null,
  recentlyAdoptedNodeIds: {},
  chatDraftPrefill: null,

  openInboxPanel: () => {
    useWorkspaceStore.getState().closeChatPanel();
    set({ inboxPanelOpen: true });
  },

  closeInboxPanel: () => set({ inboxPanelOpen: false }),

  toggleInboxPanel: () => {
    const next = !get().inboxPanelOpen;
    if (next) {
      useWorkspaceStore.getState().closeChatPanel();
    }
    set({ inboxPanelOpen: next });
  },

  clearNotices: () => set({ lastScanMessage: null, lastScanError: null }),

  consumeChatDraftPrefill: () => {
    const text = get().chatDraftPrefill;
    if (text !== null) {
      set({ chatDraftPrefill: null });
    }
    return text;
  },

  handoffDraftToOrcaChat: (draft) => {
    const targetHint = draft.targetNodeId
      ? `节点「${draft.targetNodeTitle ?? draft.targetNodeId}」（${draft.targetNodeId}）`
      : "当前项目中最匹配的节点";
    const modeHint = draft.needsVision
      ? "这是图片或扫描 PDF，请你先读取原图/原文件提取要点。"
      : "请你结合预处理内容提炼最新结论，并直接删除已经过期的旧口径。";
    const text = [
      `请帮我把已归档资料「${draft.sourceFileName}」整理成最终生效结论，并写入 ${targetHint}：`,
      `已归档原文件路径：\`${draft.processedFilePath}\``,
      modeHint,
      "完成后请直接更新该节点的 meta.yaml 摘要与钉选事实（不要把原始文件复制进节点目录，也不要写“旧口径改为新口径”的对比句）。",
    ].join("\n");
    set({ inboxPanelOpen: false, chatDraftPrefill: text });
    useWorkspaceStore.getState().openChatPanel();
  },

  refreshDrafts: async (workspacePath) => {
    if (!isTauriRuntime()) return;
    const effective = workspacePath ?? useWorkspaceStore.getState().workspacePath;
    try {
      const list = await listInboxDraftsApi(effective);
      set({ drafts: list });
    } catch {
      // 静默忽略读取错误，避免打断主流程
    }
  },

  ingestAndScan: async (workspacePath, sourcePaths, targetInboxDir) => {
    if (!isTauriRuntime() || sourcePaths.length === 0) return null;
    const settings = useSettingsStore.getState();
    const inboxDir =
      targetInboxDir?.trim() ||
      (workspacePath ? `${workspacePath}\\inbox` : settings.storage.globalInboxDir.trim());
    if (!inboxDir) {
      const msg = "请先打开一个项目工作区，或在「设置 → 数字分身」配置全局收件箱目录";
      set({ lastScanError: msg });
      return msg;
    }
    try {
      const copied = await ingestInboxFilesApi(inboxDir, sourcePaths);
      if (copied.length === 0) {
        const msg = "未检测到可投递的本地文件";
        set({ lastScanError: msg });
        return msg;
      }
      const scanMsg = await get().scanNow(workspacePath);
      return scanMsg ?? `已投递 ${copied.length} 份文件到收件箱`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ lastScanError: msg });
      return msg;
    }
  },

  scanNow: async (workspacePath) => {
    if (!isTauriRuntime() || get().scanning) return null;
    const settings = useSettingsStore.getState();
    set({ scanning: true, lastScanError: null });
    try {
      const res = await scanInboxDirectoriesApi({
        currentWorkspacePath: workspacePath,
        globalInboxDir: settings.storage.globalInboxDir || null,
        engineMode: settings.storage.inboxEngineMode,
        openaiBaseUrl: settings.api.baseUrl,
        openaiModel: settings.api.model,
        reasoningEffort: settings.api.reasoningEffort || null,
      });
      await get().refreshDrafts(workspacePath);
      const parts: string[] = [];
      if (res.createdDrafts.length > 0) {
        parts.push(`生成 ${res.createdDrafts.length} 份待审合稿`);
      }
      if (res.skippedDuplicates > 0) {
        parts.push(`跳过 ${res.skippedDuplicates} 份重复文件`);
      }
      if (res.scannedFiles === 0 && res.errors.length === 0) {
        parts.push("收件箱暂无新文件");
      }
      const message = parts.length > 0 ? parts.join(" · ") : "扫描完成";
      set({
        scanning: false,
        lastScanMessage: message,
        lastScanError: res.errors.length > 0 ? res.errors.join("；") : null,
      });
      return message;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ scanning: false, lastScanError: msg });
      return msg;
    }
  },

  acceptDraft: async (input) => {
    if (!isTauriRuntime()) return false;
    try {
      const res = await acceptInboxDraftApi(input);
      const now = Date.now();
      const prevTimer = adoptTimers.get(res.targetNodeId);
      if (prevTimer) clearTimeout(prevTimer);
      set((state) => ({
        recentlyAdoptedNodeIds: {
          ...state.recentlyAdoptedNodeIds,
          [res.targetNodeId]: now,
        },
        lastScanMessage: res.writtenDocName
          ? `已采纳并更新节点，同时写入 ${res.writtenDocName}`
          : "已采纳并覆盖为最新结论",
        lastScanError: null,
      }));
      const timer = setTimeout(() => {
        adoptTimers.delete(res.targetNodeId);
        set((state) => {
          const next = { ...state.recentlyAdoptedNodeIds };
          delete next[res.targetNodeId];
          return { recentlyAdoptedNodeIds: next };
        });
      }, 900);
      adoptTimers.set(res.targetNodeId, timer);

      const ws = useWorkspaceStore.getState();
      await Promise.all([
        get().refreshDrafts(ws.workspacePath),
        ws.reloadWorkspace(undefined, { manual: false }),
        res.personaUpdated ? usePersonaStore.getState().hydrateFromDisk() : Promise.resolve(),
      ]);
      return true;
    } catch (err) {
      set({ lastScanError: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  rejectDraft: async (draft, reason) => {
    if (!isTauriRuntime()) return false;
    try {
      const personaUpdated = await rejectInboxDraftApi({
        storageWorkspacePath: draft.targetWorkspacePath ?? null,
        draftId: draft.id,
        reason,
      });
      const ws = useWorkspaceStore.getState();
      await Promise.all([
        get().refreshDrafts(ws.workspacePath),
        personaUpdated ? usePersonaStore.getState().hydrateFromDisk() : Promise.resolve(),
      ]);
      set({
        lastScanMessage: personaUpdated
          ? "已驳回（原文件留在已处理目录），原因已记入习惯候选池"
          : "已驳回（原文件保留在收件箱已处理目录）",
        lastScanError: null,
      });
      return true;
    } catch (err) {
      set({ lastScanError: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  reassignDraft: async (params) => {
    if (!isTauriRuntime()) return false;
    try {
      await reassignInboxDraftApi({
        fromWorkspacePath: params.draft.targetWorkspacePath ?? null,
        draftId: params.draft.id,
        nextWorkspacePath: params.nextWorkspacePath,
        nextWorkspaceName: params.nextWorkspaceName ?? null,
        nextNodeId: params.nextNodeId,
        nextNodeTitle: params.nextNodeTitle ?? null,
      });
      await get().refreshDrafts(useWorkspaceStore.getState().workspacePath);
      set({ lastScanMessage: "已改派草稿归属节点", lastScanError: null });
      return true;
    } catch (err) {
      set({ lastScanError: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },
}));
