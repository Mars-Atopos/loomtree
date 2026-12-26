import { create } from "zustand";
import {
  isTauriRuntime,
  loadAppSettingsApi,
  saveAppSettingsApi,
} from "@/services/tauriApi";
import type { SyncSessionStrategy } from "@/types/schema";

export type MotionTier = "ultra" | "standard" | "subtle" | "off";
export type TargetFps = "native" | 180 | 120 | 60;
export type SettingsTabId =
  | "appearance"
  | "canvas"
  | "storage"
  | "sync"
  | "persona"
  | "updates"
  | "api"
  | "plugins";

export interface AppearanceSettings {
  motionTier: MotionTier;
  targetFps: TargetFps;
  prismRimEnabled: boolean;
  prismRimIntensity: number; // 0.2 ~ 1.0
  prismRimReflection: boolean;
  clickRippleEnabled: boolean;
  idleReclaimCanvas: boolean;
}

export interface CanvasSettings {
  touchpadDoubleClickZoom: boolean;
  touchpadTwoFingerTapFitView: boolean;
  pinchSensitivity: number; // 0.5 ~ 1.8
}

export interface StorageSettings {
  defaultProjectsDir: string;
  globalInboxDir: string;
  inboxAutoProcess: boolean;
  inboxEngineMode: "auto" | "openai" | "local_only";
}

export interface SyncSettings {
  targetBot: string;
  autoGenerateBrief: boolean;
  syncMode: "manual" | "brief_only";
  orcaCliPath: string;
  sessionStrategy: SyncSessionStrategy;
  projectDirOverride: string;
  preferredAgent: string;
  preferredModel: string;
  preferredEffort: string;
}

export interface UpdateSettings {
  autoCheckOnStartup: boolean;
  customEndpoint: string;
  skippedVersion: string;
}

export interface ApiSettingsPlaceholder {
  provider: "openai-compatible" | "anthropic" | "local-ollama";
  baseUrl: string;
  model: string;
  reasoningEffort: "" | "low" | "medium" | "high";
  hasLocalKeyPlaceholder: boolean;
}

export interface PluginSettingsPlaceholder {
  enableUiPlugins: boolean;
  enableBridgePlugins: boolean;
}

export interface AppSettingsData {
  appearance: AppearanceSettings;
  canvas: CanvasSettings;
  storage: StorageSettings;
  sync: SyncSettings;
  updates: UpdateSettings;
  api: ApiSettingsPlaceholder;
  plugins: PluginSettingsPlaceholder;
}

export const DEFAULT_APP_SETTINGS: AppSettingsData = {
  appearance: {
    motionTier: "ultra",
    targetFps: "native",
    prismRimEnabled: true,
    prismRimIntensity: 0.9,
    prismRimReflection: true,
    clickRippleEnabled: true,
    idleReclaimCanvas: true,
  },
  canvas: {
    touchpadDoubleClickZoom: true,
    touchpadTwoFingerTapFitView: true,
    pinchSensitivity: 1.0,
  },
  storage: {
    defaultProjectsDir: "",
    globalInboxDir: "",
    inboxAutoProcess: true,
    inboxEngineMode: "auto",
  },
  sync: {
    targetBot: "",
    autoGenerateBrief: true,
    syncMode: "manual",
    orcaCliPath: "",
    sessionStrategy: "project_dedicated",
    projectDirOverride: "",
    preferredAgent: "",
    preferredModel: "",
    preferredEffort: "",
  },
  updates: {
    autoCheckOnStartup: true,
    customEndpoint: "",
    skippedVersion: "",
  },
  api: {
    provider: "openai-compatible",
    baseUrl: "",
    model: "",
    reasoningEffort: "",
    hasLocalKeyPlaceholder: false,
  },
  plugins: {
    enableUiPlugins: false,
    enableBridgePlugins: false,
  },
};

const STORAGE_KEY = "loomtree.appSettings.v1";
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function mergeSettings(raw: unknown): AppSettingsData {
  if (!raw || typeof raw !== "object") return DEFAULT_APP_SETTINGS;
  const src = raw as Partial<AppSettingsData>;
  return {
    appearance: {
      ...DEFAULT_APP_SETTINGS.appearance,
      ...(src.appearance ?? {}),
    },
    canvas: {
      ...DEFAULT_APP_SETTINGS.canvas,
      ...(src.canvas ?? {}),
    },
    storage: {
      ...DEFAULT_APP_SETTINGS.storage,
      ...(src.storage ?? {}),
    },
    sync: {
      ...DEFAULT_APP_SETTINGS.sync,
      ...(src.sync ?? {}),
    },
    updates: {
      ...DEFAULT_APP_SETTINGS.updates,
      ...(src.updates ?? {}),
    },
    api: {
      ...DEFAULT_APP_SETTINGS.api,
      ...(src.api ?? {}),
    },
    plugins: {
      ...DEFAULT_APP_SETTINGS.plugins,
      ...(src.plugins ?? {}),
    },
  };
}

function readLocalSettings(): AppSettingsData {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_APP_SETTINGS;
    return mergeSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

function schedulePersist(settings: AppSettingsData): void {
  const serialized = JSON.stringify(settings, null, 2);
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    // 忽略受限存储
  }
  if (!isTauriRuntime()) return;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void saveAppSettingsApi(serialized).catch((err) => {
      console.warn("保存应用设置失败:", err);
    });
  }, 400);
}

/** 帧率策略对应的最小帧间隔（ms） */
export function targetFpsToMinGapMs(fps: TargetFps): number {
  switch (fps) {
    case 60:
      return 15.2;
    case 120:
      return 7.5;
    case 180:
      return 4.8;
    default:
      return 0;
  }
}

interface SettingsStoreState extends AppSettingsData {
  settingsModalOpen: boolean;
  activeSettingsTab: SettingsTabId;
  openSettings: (tab?: SettingsTabId) => void;
  closeSettings: () => void;
  setActiveSettingsTab: (tab: SettingsTabId) => void;
  hydrateFromDisk: () => Promise<void>;
  updateAppearance: (patch: Partial<AppearanceSettings>) => void;
  updateCanvas: (patch: Partial<CanvasSettings>) => void;
  updateStorage: (patch: Partial<StorageSettings>) => void;
  updateSync: (patch: Partial<SyncSettings>) => void;
  updateUpdates: (patch: Partial<UpdateSettings>) => void;
  updateApi: (patch: Partial<ApiSettingsPlaceholder>) => void;
  updatePlugins: (patch: Partial<PluginSettingsPlaceholder>) => void;
  resetDefaults: () => void;
}

const initialSettings = readLocalSettings();

function extractData(state: SettingsStoreState): AppSettingsData {
  return {
    appearance: state.appearance,
    canvas: state.canvas,
    storage: state.storage,
    sync: state.sync,
    updates: state.updates,
    api: state.api,
    plugins: state.plugins,
  };
}

export const useSettingsStore = create<SettingsStoreState>((set, get) => ({
  ...initialSettings,
  settingsModalOpen: false,
  activeSettingsTab: "appearance",

  openSettings: (tab) =>
    set((state) => ({
      settingsModalOpen: true,
      activeSettingsTab: tab ?? state.activeSettingsTab,
    })),

  closeSettings: () => set({ settingsModalOpen: false }),

  setActiveSettingsTab: (tab) => set({ activeSettingsTab: tab }),

  hydrateFromDisk: async () => {
    if (!isTauriRuntime()) return;
    try {
      const raw = await loadAppSettingsApi();
      if (!raw || !raw.trim()) return;
      const merged = mergeSettings(JSON.parse(raw));
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
      } catch {
        // 忽略受限存储
      }
      set(merged);
    } catch {
      // 首次无配置文件时静默使用默认值
    }
  },

  updateAppearance: (patch) => {
    set((state) => ({ appearance: { ...state.appearance, ...patch } }));
    schedulePersist(extractData(get()));
  },

  updateCanvas: (patch) => {
    set((state) => ({ canvas: { ...state.canvas, ...patch } }));
    schedulePersist(extractData(get()));
  },

  updateStorage: (patch) => {
    set((state) => ({ storage: { ...state.storage, ...patch } }));
    schedulePersist(extractData(get()));
  },

  updateSync: (patch) => {
    set((state) => ({ sync: { ...state.sync, ...patch } }));
    schedulePersist(extractData(get()));
  },

  updateUpdates: (patch) => {
    set((state) => ({ updates: { ...state.updates, ...patch } }));
    schedulePersist(extractData(get()));
  },

  updateApi: (patch) => {
    set((state) => ({ api: { ...state.api, ...patch } }));
    schedulePersist(extractData(get()));
  },

  updatePlugins: (patch) => {
    set((state) => ({ plugins: { ...state.plugins, ...patch } }));
    schedulePersist(extractData(get()));
  },

  resetDefaults: () => {
    set({ ...DEFAULT_APP_SETTINGS });
    schedulePersist(DEFAULT_APP_SETTINGS);
  },
}));
