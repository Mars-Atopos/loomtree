import { create } from "zustand";

export type PrismThemeId =
  | "obsidian-dark"
  | "warm-dark"
  | "daylight-crystal"
  | "warm-alabaster";

export interface PrismThemeMeta {
  id: PrismThemeId;
  label: string;
  shortLabel: string;
  isDark: boolean;
  swatchBg: string;
  swatchAccent: string;
}

export const PRISM_THEMES: PrismThemeMeta[] = [
  {
    id: "obsidian-dark",
    label: "黑曜石深色",
    shortLabel: "黑曜石",
    isDark: true,
    swatchBg: "#0e0e11",
    swatchAccent: "#669df6",
  },
  {
    id: "warm-dark",
    label: "暖炭黑陶土",
    shortLabel: "暖炭黑",
    isDark: true,
    swatchBg: "#141413",
    swatchAccent: "#d97757",
  },
  {
    id: "daylight-crystal",
    label: "冷晶浅色",
    shortLabel: "冷晶浅",
    isDark: false,
    swatchBg: "#f4f7fb",
    swatchAccent: "#2563eb",
  },
  {
    id: "warm-alabaster",
    label: "暖纸浅色",
    shortLabel: "暖纸浅",
    isDark: false,
    swatchBg: "#f6f4ee",
    swatchAccent: "#c25934",
  },
];

const THEME_STORAGE_KEY = "loomtree.prismTheme";

function isValidThemeId(raw: string | null): raw is PrismThemeId {
  return (
    raw === "obsidian-dark" ||
    raw === "warm-dark" ||
    raw === "daylight-crystal" ||
    raw === "warm-alabaster"
  );
}

function readInitialTheme(): PrismThemeId {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidThemeId(saved)) return saved;
  } catch {
    // 忽略受限存储
  }
  return "obsidian-dark";
}

export function applyThemeToDom(themeId: PrismThemeId): void {
  if (typeof document === "undefined") return;
  const meta = PRISM_THEMES.find((t) => t.id === themeId) ?? PRISM_THEMES[0];
  const root = document.documentElement;
  root.dataset.prismTheme = meta.id;
  root.classList.toggle("dark", meta.isDark);
  root.style.colorScheme = meta.isDark ? "dark" : "light";
}

interface ThemeStoreState {
  theme: PrismThemeId;
  isDark: boolean;
  setTheme: (theme: PrismThemeId) => void;
}

const initialTheme = readInitialTheme();
applyThemeToDom(initialTheme);

export const useThemeStore = create<ThemeStoreState>((set) => ({
  theme: initialTheme,
  isDark: PRISM_THEMES.find((t) => t.id === initialTheme)?.isDark ?? true,
  setTheme: (theme) => {
    const meta = PRISM_THEMES.find((t) => t.id === theme) ?? PRISM_THEMES[0];
    applyThemeToDom(meta.id);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, meta.id);
    } catch {
      // 忽略受限存储
    }
    set({ theme: meta.id, isDark: meta.isDark });
  },
}));
