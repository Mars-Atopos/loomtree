import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useReactFlow, type Viewport } from "@xyflow/react";
import { useSettingsStore } from "@/store/useSettingsStore";

export type CanvasInputMode = "auto" | "trackpad" | "mouse";

const STORAGE_KEY = "loomtree.canvasInputMode";
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2.5;
const GESTURE_LOCK_MS = 240;
const COMMIT_DEBOUNCE_MS = 320;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function readInitialMode(): CanvasInputMode {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "auto" || saved === "trackpad" || saved === "mouse") {
      return saved;
    }
  } catch {
    // 忽略受限存储
  }
  return "auto";
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest("[contenteditable='true']"));
}

function isInsideNoWheel(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(".nowheel"));
}

interface PendingOp {
  kind: "pan" | "zoom";
  dx?: number;
  dy?: number;
  factor?: number;
  px?: number;
  py?: number;
}

interface UseCanvasGesturesOptions {
  containerRef: RefObject<HTMLDivElement | null>;
  onViewportCommit: (viewport: Viewport) => void;
}

/**
 * 画布触摸板 + 鼠标自适应手势引擎。
 * - 修复 @xyflow/system 在 Windows 精密触摸板上缺失 10x 捏合缩放增益导致的卡住问题；
 * - 实时读取设置面板 pinchSensitivity；
 * - 提供触摸板专属「以指针为中心双击放大」方法 zoomInAtClientPoint；
 * - 同一帧内 rAF 合批调用 setViewport({ duration: 0 })，静止 320ms 后才提交 store 与写盘。
 */
export function useCanvasGestures({
  containerRef,
  onViewportCommit,
}: UseCanvasGesturesOptions) {
  const { getViewport, setViewport, fitView } = useReactFlow();
  const [inputMode, setInputModeState] = useState<CanvasInputMode>(readInitialMode);
  const [detectedHint, setDetectedHint] = useState<"trackpad" | "mouse" | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);

  const modeRef = useRef<CanvasInputMode>(inputMode);
  const commitRef = useRef(onViewportCommit);
  modeRef.current = inputMode;
  commitRef.current = onViewportCommit;

  const setInputMode = useCallback((next: CanvasInputMode) => {
    setInputModeState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // 忽略受限存储
    }
  }, []);

  // 与设置画板中的「默认输入模式」保持实时双向联动
  useEffect(() => {
    const onExternalModeChange = (e: Event) => {
      const next = (e as CustomEvent<CanvasInputMode>).detail;
      if (next === "auto" || next === "trackpad" || next === "mouse") {
        setInputModeState(next);
      }
    };
    window.addEventListener(
      "loomtree:canvas-input-mode-changed",
      onExternalModeChange
    );
    return () => {
      window.removeEventListener(
        "loomtree:canvas-input-mode-changed",
        onExternalModeChange
      );
    };
  }, []);

  const zoomInAtClientPoint = useCallback(
    (clientX: number, clientY: number): number => {
      const container = containerRef.current;
      if (!container) return getViewport().zoom;
      const rect = container.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const cur = getViewport();
      const nextZoom = clamp(cur.zoom * 1.32, MIN_ZOOM, MAX_ZOOM);
      const worldX = (px - cur.x) / cur.zoom;
      const worldY = (py - cur.y) / cur.zoom;
      const nextVp: Viewport = {
        x: px - worldX * nextZoom,
        y: py - worldY * nextZoom,
        zoom: nextZoom,
      };
      void setViewport(nextVp, { duration: 220 });
      window.setTimeout(() => {
        commitRef.current({
          x: Math.round(nextVp.x),
          y: Math.round(nextVp.y),
          zoom: Number(nextVp.zoom.toFixed(3)),
        });
      }, 260);
      return nextZoom;
    },
    [containerRef, getViewport, setViewport]
  );

  const zoomOutAtClientPoint = useCallback(
    (clientX: number, clientY: number): number => {
      const container = containerRef.current;
      if (!container) return getViewport().zoom;
      const rect = container.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const cur = getViewport();
      const nextZoom = clamp(cur.zoom / 1.32, MIN_ZOOM, MAX_ZOOM);
      const worldX = (px - cur.x) / cur.zoom;
      const worldY = (py - cur.y) / cur.zoom;
      const nextVp: Viewport = {
        x: px - worldX * nextZoom,
        y: py - worldY * nextZoom,
        zoom: nextZoom,
      };
      void setViewport(nextVp, { duration: 220 });
      window.setTimeout(() => {
        commitRef.current({
          x: Math.round(nextVp.x),
          y: Math.round(nextVp.y),
          zoom: Number(nextVp.zoom.toFixed(3)),
        });
      }, 260);
      return nextZoom;
    },
    [containerRef, getViewport, setViewport]
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let rafId = 0;
    let commitTimer: ReturnType<typeof setTimeout> | null = null;
    let stickyKind: "trackpad" | "mouse" | null = null;
    let stickyUntil = 0;
    const pendingOps: PendingOp[] = [];

    const scheduleCommit = (vp: Viewport) => {
      if (commitTimer) clearTimeout(commitTimer);
      commitTimer = setTimeout(() => {
        commitTimer = null;
        commitRef.current({
          x: Math.round(vp.x),
          y: Math.round(vp.y),
          zoom: Number(vp.zoom.toFixed(3)),
        });
      }, COMMIT_DEBOUNCE_MS);
    };

    const flushFrame = () => {
      rafId = 0;
      if (pendingOps.length === 0) return;

      const current = getViewport();
      let x = current.x;
      let y = current.y;
      let zoom = current.zoom;

      for (const op of pendingOps) {
        if (op.kind === "pan") {
          x -= op.dx ?? 0;
          y -= op.dy ?? 0;
        } else if (op.kind === "zoom" && op.factor && op.px !== undefined && op.py !== undefined) {
          const nextZoom = clamp(zoom * op.factor, MIN_ZOOM, MAX_ZOOM);
          if (nextZoom !== zoom) {
            const worldX = (op.px - x) / zoom;
            const worldY = (op.py - y) / zoom;
            x = op.px - worldX * nextZoom;
            y = op.py - worldY * nextZoom;
            zoom = nextZoom;
          }
        }
      }
      pendingOps.length = 0;

      const nextVp: Viewport = { x, y, zoom };
      void setViewport(nextVp, { duration: 0 });
      scheduleCommit(nextVp);
    };

    const scheduleFlush = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(flushFrame);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (isInsideNoWheel(e.target)) {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
        }
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const scaleUnit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 120 : 1;
      const dx = e.deltaX * scaleUnit;
      const dy = e.deltaY * scaleUnit;
      if (dx === 0 && dy === 0) return;

      const rect = container.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const pinchSens = clamp(
        useSettingsStore.getState().canvas.pinchSensitivity || 1,
        0.5,
        1.8
      );

      // 1. 双指捏合缩放 或 Ctrl/Cmd + 滚轮缩放
      if (e.ctrlKey || e.metaKey) {
        const isFinePinch =
          e.deltaMode === 0 && Math.abs(dy) < 40 && !Number.isInteger(dy / 100);
        const factor = isFinePinch
          ? Math.exp(-clamp(dy, -40, 40) * 0.012 * pinchSens)
          : Math.exp(-clamp(dy, -240, 240) * 0.0024 * pinchSens);
        pendingOps.push({ kind: "zoom", factor, px, py });
        setDetectedHint("trackpad");
        scheduleFlush();
        return;
      }

      // 2. 常规双指滑动 vs 鼠标滚轮分流
      const mode = modeRef.current;
      let resolved: "trackpad" | "mouse";
      if (mode === "trackpad" || mode === "mouse") {
        resolved = mode;
      } else {
        const now = performance.now();
        const looksLikeTrackpad =
          Math.abs(dx) > 0 ||
          (e.deltaMode === 0 && !Number.isInteger(e.deltaY)) ||
          (e.deltaMode === 0 && Math.abs(dy) > 0 && Math.abs(dy) < 48);

        if (looksLikeTrackpad) {
          stickyKind = "trackpad";
          stickyUntil = now + GESTURE_LOCK_MS;
          resolved = "trackpad";
        } else if (now < stickyUntil && stickyKind === "trackpad") {
          resolved = "trackpad";
        } else {
          stickyKind = "mouse";
          stickyUntil = now + GESTURE_LOCK_MS;
          resolved = "mouse";
        }
      }

      if (resolved === "trackpad") {
        const panDx = e.shiftKey && dx === 0 ? dy * 1.15 : dx * 1.15;
        const panDy = e.shiftKey && dx === 0 ? 0 : dy * 1.15;
        pendingOps.push({ kind: "pan", dx: panDx, dy: panDy });
      } else {
        if (e.shiftKey) {
          pendingOps.push({ kind: "pan", dx: dy * 0.9, dy: 0 });
        } else {
          const factor = Math.exp(-clamp(dy, -240, 240) * 0.0018);
          pendingOps.push({ kind: "zoom", factor, px, py });
        }
      }

      setDetectedHint(resolved);
      scheduleFlush();
    };

    const onWindowWheelGuard = (e: WheelEvent) => {
      if ((e.ctrlKey || e.metaKey) && !container.contains(e.target as Node)) {
        const target = e.target instanceof Element ? e.target : null;
        if (!target?.closest("[data-allow-stage-zoom='true']")) {
          e.preventDefault();
        }
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableElement(e.target)) return;

      if (e.code === "Space" && !e.repeat) {
        setSpacePressed(true);
        return;
      }

      if (!(e.ctrlKey || e.metaKey)) return;

      if (e.key === "0") {
        e.preventDefault();
        void fitView({ padding: 0.1, duration: 240 });
      } else if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        const rect = container.getBoundingClientRect();
        pendingOps.push({
          kind: "zoom",
          factor: 1.18,
          px: rect.width * 0.5,
          py: rect.height * 0.5,
        });
        scheduleFlush();
      } else if (e.key === "-") {
        e.preventDefault();
        const rect = container.getBoundingClientRect();
        pendingOps.push({
          kind: "zoom",
          factor: 1 / 1.18,
          px: rect.width * 0.5,
          py: rect.height * 0.5,
        });
        scheduleFlush();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePressed(false);
    };

    const onBlur = () => {
      setSpacePressed(false);
    };

    container.addEventListener("wheel", onWheel, { passive: false, capture: true });
    window.addEventListener("wheel", onWindowWheelGuard, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (commitTimer) clearTimeout(commitTimer);
      container.removeEventListener("wheel", onWheel, { capture: true });
      window.removeEventListener("wheel", onWindowWheelGuard);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [containerRef, fitView, getViewport, setViewport]);

  return {
    inputMode,
    setInputMode,
    detectedHint,
    spacePressed,
    zoomInAtClientPoint,
    zoomOutAtClientPoint,
  };
}
