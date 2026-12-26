import { create } from "zustand";
import {
  dismissPersonaCandidateApi,
  isTauriRuntime,
  loadPersonaProfileApi,
  promotePersonaCandidateApi,
  recordPersonaFeedbackApi,
  savePersonaProfileApi,
} from "@/services/tauriApi";
import type { PersonalPersonaProfile } from "@/types/schema";

const STORAGE_KEY = "loomtree.personaProfile.v1";
let persistTimer: ReturnType<typeof setTimeout> | null = null;

export const DEFAULT_PERSONA_PROFILE: PersonalPersonaProfile = {
  enabled: true,
  displayName: "个人工作口径",
  roleSummary: "",
  lexiconRules: [
    {
      id: "lex-1",
      avoid: "赋能/抓手/闭环/颗粒度",
      prefer: "直接写清楚具体做什么动作、产什么结果",
      note: "常见空泛黑话",
    },
    {
      id: "lex-2",
      avoid: "底层逻辑/降维打击",
      prefer: "原因、规则或具体做法",
      note: "避免装腔词",
    },
    {
      id: "lex-3",
      avoid: "对齐/拉通/透传",
      prefer: "确认、同步、通知",
      note: "使用日常中文动词",
    },
  ],
  methodRules: [
    {
      id: "mth-1",
      text: "拿不准的事实和数字直接标注未确认，不靠推测补齐。",
      enabled: true,
    },
    {
      id: "mth-2",
      text: "首次出现英文缩写时用中文解释清楚，能写中文名就直接写中文名。",
      enabled: true,
    },
  ],
  reportStyleRules: [
    {
      id: "rep-1",
      text: "结论放第一句，再列依据和下一步；不写寒暄和总结套话。",
      enabled: true,
    },
  ],
  pendingRules: [],
  skillExport: {
    skillName: "my-work-style",
    skillsRootDir: "",
    syncScriptPath: "",
    syncScriptArgs: "",
    autoUpdateRegistry: false,
  },
  updatedAt: "",
};

function mergeProfile(raw: unknown): PersonalPersonaProfile {
  if (!raw || typeof raw !== "object") return DEFAULT_PERSONA_PROFILE;
  const src = raw as Partial<PersonalPersonaProfile>;
  return {
    enabled:
      typeof src.enabled === "boolean"
        ? src.enabled
        : DEFAULT_PERSONA_PROFILE.enabled,
    displayName:
      typeof src.displayName === "string"
        ? src.displayName
        : DEFAULT_PERSONA_PROFILE.displayName,
    roleSummary: typeof src.roleSummary === "string" ? src.roleSummary : "",
    lexiconRules: Array.isArray(src.lexiconRules)
      ? src.lexiconRules
      : DEFAULT_PERSONA_PROFILE.lexiconRules,
    methodRules: Array.isArray(src.methodRules)
      ? src.methodRules
      : DEFAULT_PERSONA_PROFILE.methodRules,
    reportStyleRules: Array.isArray(src.reportStyleRules)
      ? src.reportStyleRules
      : DEFAULT_PERSONA_PROFILE.reportStyleRules,
    pendingRules: Array.isArray(src.pendingRules) ? src.pendingRules : [],
    skillExport: {
      ...DEFAULT_PERSONA_PROFILE.skillExport,
      ...(src.skillExport ?? {}),
    },
    updatedAt: typeof src.updatedAt === "string" ? src.updatedAt : "",
  };
}

function readLocalProfile(): PersonalPersonaProfile {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PERSONA_PROFILE;
    return mergeProfile(JSON.parse(raw));
  } catch {
    return DEFAULT_PERSONA_PROFILE;
  }
}

function writeLocalCache(profile: PersonalPersonaProfile): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // 忽略受限存储
  }
}

/** 统计当前有效注入到对话中的口径条目数 */
export function countActivePersonaRules(profile: PersonalPersonaProfile): number {
  const lexCount = profile.lexiconRules.filter(
    (r) => r.avoid.trim().length > 0 || r.prefer.trim().length > 0
  ).length;
  const methodCount = profile.methodRules.filter(
    (r) => r.enabled && r.text.trim().length > 0
  ).length;
  const reportCount = profile.reportStyleRules.filter(
    (r) => r.enabled && r.text.trim().length > 0
  ).length;
  const roleCount = profile.roleSummary.trim().length > 0 ? 1 : 0;
  return lexCount + methodCount + reportCount + roleCount;
}

/** 提取用于前端确定性回复自检的精确短禁词（0 Token） */
export function extractAvoidTerms(profile: PersonalPersonaProfile): string[] {
  if (!profile.enabled) return [];
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const rule of profile.lexiconRules) {
    const parts = rule.avoid.split(/[/、,，｜|;；]+/);
    for (const raw of parts) {
      const term = raw.trim();
      if (term.length < 2 || term.length > 10) continue;
      if (seen.has(term.toLowerCase())) continue;
      seen.add(term.toLowerCase());
      terms.push(term);
    }
  }
  return terms;
}

interface PersonaStoreState {
  profile: PersonalPersonaProfile;
  loaded: boolean;
  saving: boolean;
  saveError: string | null;
  hydrateFromDisk: () => Promise<void>;
  updateProfile: (
    updater: (prev: PersonalPersonaProfile) => PersonalPersonaProfile
  ) => void;
  setProfileDirect: (next: PersonalPersonaProfile) => void;
  saveNow: () => Promise<PersonalPersonaProfile | null>;
  recordFeedback: (reason: string, contextHint?: string) => Promise<void>;
  promoteCandidate: (params: {
    candidateId: string;
    targetKind: "lexicon" | "method" | "report";
    avoidTerm?: string;
    preferTerm?: string;
    ruleText?: string;
  }) => Promise<boolean>;
  dismissCandidate: (candidateId: string) => Promise<void>;
}

const initialProfile = readLocalProfile();

export const usePersonaStore = create<PersonaStoreState>((set, get) => ({
  profile: initialProfile,
  loaded: false,
  saving: false,
  saveError: null,

  hydrateFromDisk: async () => {
    try {
      const remote = await loadPersonaProfileApi();
      if (!remote) {
        set({ loaded: true });
        return;
      }
      const merged = mergeProfile(remote);
      writeLocalCache(merged);
      set({ profile: merged, loaded: true, saveError: null });
    } catch (err) {
      set({
        loaded: true,
        saveError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  updateProfile: (updater) => {
    const next = updater(get().profile);
    writeLocalCache(next);
    set({ profile: next, saveError: null });
    if (persistTimer) clearTimeout(persistTimer);
    if (!isTauriRuntime()) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      void get().saveNow();
    }, 350);
  },

  setProfileDirect: (next) => {
    const merged = mergeProfile(next);
    writeLocalCache(merged);
    set({ profile: merged, saveError: null });
  },

  saveNow: async () => {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    set({ saving: true, saveError: null });
    try {
      const saved = await savePersonaProfileApi(get().profile);
      const merged = mergeProfile(saved);
      writeLocalCache(merged);
      set({ profile: merged, saving: false, saveError: null });
      return merged;
    } catch (err) {
      set({
        saving: false,
        saveError: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  },

  recordFeedback: async (reason, contextHint) => {
    if (!isTauriRuntime() || !reason.trim()) return;
    try {
      const updated = await recordPersonaFeedbackApi(reason, contextHint);
      const merged = mergeProfile(updated);
      writeLocalCache(merged);
      set({ profile: merged, saveError: null });
    } catch (err) {
      set({ saveError: err instanceof Error ? err.message : String(err) });
    }
  },

  promoteCandidate: async (params) => {
    if (!isTauriRuntime()) return false;
    try {
      const updated = await promotePersonaCandidateApi(params);
      const merged = mergeProfile(updated);
      writeLocalCache(merged);
      set({ profile: merged, saveError: null });
      return true;
    } catch (err) {
      set({ saveError: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  dismissCandidate: async (candidateId) => {
    if (!isTauriRuntime()) return;
    try {
      const updated = await dismissPersonaCandidateApi(candidateId);
      const merged = mergeProfile(updated);
      writeLocalCache(merged);
      set({ profile: merged, saveError: null });
    } catch (err) {
      set({ saveError: err instanceof Error ? err.message : String(err) });
    }
  },
}));
