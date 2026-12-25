import { create } from "zustand";
import {
  checkAppUpdateApi,
  getAppUpdateInfoApi,
  installPendingUpdateApi,
  isTauriRuntime,
  listenUpdateProgress,
  type AppUpdateMeta,
  type UpdateCheckResult,
  type UpdateProgressEvent,
} from "@/services/tauriApi";
import { useSettingsStore } from "@/store/useSettingsStore";

export type UpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "up_to_date"
  | "no_release_yet"
  | "downloading"
  | "installing"
  | "error";

interface UpdaterStoreState {
  meta: AppUpdateMeta | null;
  status: UpdateStatus;
  availableUpdate: UpdateCheckResult | null;
  progress: UpdateProgressEvent | null;
  lastCheckedAt: string | null;
  errorMessage: string | null;
  promptOpen: boolean;
  hasUnseenBadge: boolean;
  startupChecked: boolean;

  loadMeta: () => Promise<void>;
  checkForUpdates: (opts?: { silent?: boolean }) => Promise<void>;
  installUpdate: () => Promise<void>;
  remindLater: () => void;
  skipCurrentVersion: () => void;
  openPrompt: () => void;
  closePrompt: () => void;
  dismissError: () => void;
}

const FALLBACK_META: AppUpdateMeta = {
  currentVersion: "0.1.0",
  defaultEndpoint:
    "https://github.com/Mars-Atopos/loomtree/releases/latest/download/latest.json",
  repoUrl: "https://github.com/Mars-Atopos/loomtree",
};

function formatNowTime(): string {
  try {
    return new Date().toLocaleTimeString("zh-CN", {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return new Date().toISOString().slice(11, 19);
  }
}

export const useUpdaterStore = create<UpdaterStoreState>((set, get) => ({
  meta: null,
  status: "idle",
  availableUpdate: null,
  progress: null,
  lastCheckedAt: null,
  errorMessage: null,
  promptOpen: false,
  hasUnseenBadge: false,
  startupChecked: false,

  loadMeta: async () => {
    if (!isTauriRuntime()) {
      set({ meta: FALLBACK_META });
      return;
    }
    try {
      const meta = await getAppUpdateInfoApi();
      set({ meta: meta ?? FALLBACK_META });
    } catch {
      set({ meta: FALLBACK_META });
    }
  },

  checkForUpdates: async (opts) => {
    const silent = Boolean(opts?.silent);
    const current = get();
    if (
      current.status === "checking" ||
      current.status === "downloading" ||
      current.status === "installing"
    ) {
      return;
    }
    if (silent && current.startupChecked) return;
    if (silent) {
      set({ startupChecked: true });
    }

    if (!isTauriRuntime()) {
      set({
        meta: current.meta ?? FALLBACK_META,
        status: silent ? "idle" : "error",
        lastCheckedAt: formatNowTime(),
        errorMessage: silent
          ? null
          : "当前为浏览器预览环境，在线更新仅在桌面端应用中可用。",
      });
      return;
    }

    set({
      status: "checking",
      errorMessage: null,
    });

    const { customEndpoint, skippedVersion } = useSettingsStore.getState().updates;
    try {
      const res = await checkAppUpdateApi(customEndpoint);
      const checkedAt = formatNowTime();

      if (res.noReleaseYet) {
        set({
          status: "no_release_yet",
          availableUpdate: null,
          lastCheckedAt: checkedAt,
          errorMessage: null,
          hasUnseenBadge: false,
          promptOpen: false,
        });
        return;
      }

      if (!res.available) {
        set({
          status: "up_to_date",
          availableUpdate: null,
          lastCheckedAt: checkedAt,
          errorMessage: null,
          hasUnseenBadge: false,
          promptOpen: false,
        });
        return;
      }

      const isSkipped =
        Boolean(skippedVersion) && res.latestVersion === skippedVersion;
      const shouldOpenPrompt = !silent || !isSkipped;

      set({
        status: "available",
        availableUpdate: res,
        lastCheckedAt: checkedAt,
        errorMessage: null,
        hasUnseenBadge: !isSkipped,
        promptOpen: shouldOpenPrompt,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({
        status: silent ? "idle" : "error",
        lastCheckedAt: formatNowTime(),
        errorMessage: silent ? null : msg,
      });
    }
  },

  installUpdate: async () => {
    const current = get();
    if (
      !current.availableUpdate ||
      current.status === "downloading" ||
      current.status === "installing"
    ) {
      return;
    }
    if (!isTauriRuntime()) {
      set({
        status: "error",
        errorMessage: "当前为浏览器预览环境，无法执行桌面安装包更新。",
      });
      return;
    }

    set({
      status: "downloading",
      errorMessage: null,
      progress: {
        stage: "started",
        downloadedBytes: 0,
        totalBytes: null,
        percent: 0,
        message: "正在连接更新源...",
      },
      promptOpen: true,
    });

    const unlisten = await listenUpdateProgress((evt) => {
      if (evt.stage === "installing" || evt.stage === "restarting") {
        set({ status: "installing", progress: evt });
      } else if (evt.stage === "error") {
        set({
          status: "error",
          progress: evt,
          errorMessage: evt.message ?? "下载或安装更新失败，请重试",
        });
      } else {
        set({ status: "downloading", progress: evt });
      }
    });

    try {
      await installPendingUpdateApi();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({
        status: "error",
        errorMessage: msg,
      });
    } finally {
      unlisten();
    }
  },

  remindLater: () => {
    set((state) => ({
      promptOpen: false,
      hasUnseenBadge: Boolean(state.availableUpdate),
    }));
  },

  skipCurrentVersion: () => {
    const latest = get().availableUpdate?.latestVersion;
    if (latest) {
      useSettingsStore.getState().updateUpdates({ skippedVersion: latest });
    }
    set({
      promptOpen: false,
      hasUnseenBadge: false,
    });
  },

  openPrompt: () => {
    if (get().availableUpdate) {
      set({ promptOpen: true });
    }
  },

  closePrompt: () => {
    const st = get().status;
    if (st === "downloading" || st === "installing") return;
    set((state) => ({
      promptOpen: false,
      hasUnseenBadge: Boolean(state.availableUpdate),
    }));
  },

  dismissError: () => {
    set((state) => ({
      errorMessage: null,
      status: state.availableUpdate ? "available" : "idle",
    }));
  },
}));
