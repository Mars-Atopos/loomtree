import { useEffect, useRef } from "react";
import { useThemeStore, type PrismThemeId } from "@/store/useThemeStore";
import {
  targetFpsToMinGapMs,
  useSettingsStore,
} from "@/store/useSettingsStore";
import { isReducedMotionPreferred } from "@/utils/springMotion";

interface PrismRimOverlayProps {
  /** 触发近场流光的指针距离（px） */
  radius?: number;
  /** 与宿主容器匹配的圆角半径（px） */
  borderRadius?: number;
  /** 描边粗细（CSS px） */
  strokeWidth?: number;
  /** 是否启用（用于仅对当前选中节点启用） */
  active?: boolean;
  className?: string;
}

const RIM_STOPS: Record<PrismThemeId, Array<[number, string]>> = {
  "obsidian-dark": [
    [0, "rgba(255, 255, 255, 0.92)"],
    [0.24, "#4285F4"],
    [0.52, "#9B72CB"],
    [0.76, "#EA4335"],
    [0.94, "#FBBC04"],
    [1, "rgba(251, 188, 4, 0)"],
  ],
  "warm-dark": [
    [0, "rgba(255, 246, 238, 0.92)"],
    [0.28, "#F6BD60"],
    [0.56, "#F0A37E"],
    [0.82, "#D97757"],
    [1, "rgba(217, 119, 87, 0)"],
  ],
  "daylight-crystal": [
    [0, "#0EA5E9"],
    [0.26, "#2563EB"],
    [0.56, "#7C3AED"],
    [0.82, "#E11D48"],
    [1, "rgba(225, 29, 72, 0)"],
  ],
  "warm-alabaster": [
    [0, "#F59E0B"],
    [0.28, "#D97706"],
    [0.58, "#EA580C"],
    [0.84, "#C25934"],
    [1, "rgba(194, 89, 52, 0)"],
  ],
};

const IDLE_RECLAIM_MS = 15000;

function distanceToRect(x: number, y: number, w: number, h: number): number {
  const dx = x < 0 ? -x : x > w ? x - w : 0;
  const dy = y < 0 ? -y : y > h ? y - h : 0;
  return Math.hypot(dx, dy);
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const cr = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, cr);
    return;
  }
  ctx.moveTo(x + cr, y);
  ctx.arcTo(x + w, y, x + w, y + h, cr);
  ctx.arcTo(x + w, y + h, x, y + h, cr);
  ctx.arcTo(x, y + h, x, y, cr);
  ctx.arcTo(x, y, x + w, y, cr);
  ctx.closePath();
}

/**
 * GPU Canvas 鼠标近场棱镜流光描边（原创实现）。
 * 支持帧率节流（native / 180 / 120 / 60 fps）、微弱玻璃光标倒影与 15s 空闲释放显存缓冲。
 */
export function PrismRimOverlay({
  radius = 180,
  borderRadius = 12,
  strokeWidth = 1.4,
  active = true,
  className = "",
}: PrismRimOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const theme = useThemeStore((s) => s.theme);
  const isDark = useThemeStore((s) => s.isDark);
  const {
    motionTier,
    targetFps,
    prismRimEnabled,
    prismRimIntensity,
    prismRimReflection,
    idleReclaimCanvas,
  } = useSettingsStore((s) => s.appearance);

  const effectivelyEnabled = active && prismRimEnabled && motionTier !== "off";

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !effectivelyEnabled) return;

    let idleTimer: ReturnType<typeof setTimeout> | null = null;

    const clearIdleTimer = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const reclaimBuffer = () => {
      clearIdleTimer();
      if (canvas.width > 0 || canvas.height > 0) {
        canvas.width = 0;
        canvas.height = 0;
      }
      canvas.style.display = "none";
      canvas.style.opacity = "0";
    };

    const clearCanvas = () => {
      const ctx = canvas.getContext("2d");
      if (ctx && canvas.width > 0 && canvas.height > 0) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      canvas.style.opacity = "0";
      if (idleReclaimCanvas && (canvas.width > 0 || canvas.height > 0) && !idleTimer) {
        idleTimer = setTimeout(reclaimBuffer, IDLE_RECLAIM_MS);
      }
    };

    if (isReducedMotionPreferred()) {
      reclaimBuffer();
      return;
    }

    let rafId = 0;
    let lastDrawAt = 0;
    let pointerX = -9999;
    let pointerY = -9999;
    let windowFocused = !document.hidden;
    let isLit = false;
    const minGapMs = targetFpsToMinGapMs(targetFps);

    const drawFrame = (nowTs: number) => {
      rafId = 0;
      if (!windowFocused || pointerX < -2000) {
        if (isLit) {
          clearCanvas();
          isLit = false;
        }
        return;
      }

      if (minGapMs > 0 && lastDrawAt > 0 && nowTs - lastDrawAt < minGapMs - 0.8) {
        rafId = window.requestAnimationFrame(drawFrame);
        return;
      }
      lastDrawAt = nowTs;

      const host = canvas.parentElement;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) return;

      const lx = pointerX - rect.left;
      const ly = pointerY - rect.top;
      const dist = distanceToRect(lx, ly, rect.width, rect.height);

      if (dist >= radius) {
        if (isLit) {
          clearCanvas();
          isLit = false;
        }
        return;
      }

      clearIdleTimer();
      if (canvas.style.display === "none") {
        canvas.style.display = "block";
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const targetW = Math.max(4, Math.round(rect.width * dpr));
      const targetH = Math.max(4, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.clearRect(0, 0, targetW, targetH);

      const gx = lx * dpr;
      const gy = ly * dpr;
      const gr = radius * dpr;
      const strength = Math.max(0.18, 1 - dist / radius) * prismRimIntensity;

      const inset = 0.75 * dpr;
      const rw = Math.max(2, targetW - inset * 2);
      const rh = Math.max(2, targetH - inset * 2);
      const rr = Math.max(0, borderRadius - 0.5) * dpr;

      // 可选：容器内部微弱玻璃光标倒影光斑（小面积时启用，避免大面板过曝）
      if (prismRimReflection && dist <= 40 && rect.width * rect.height <= 140000) {
        ctx.save();
        traceRoundedRect(ctx, inset, inset, rw, rh, rr);
        ctx.clip();
        const reflR = 56 * dpr;
        const reflG = ctx.createRadialGradient(gx, gy, 0, gx, gy, reflR);
        if (isDark) {
          reflG.addColorStop(0, `rgba(244, 248, 255, ${(0.085 * strength).toFixed(4)})`);
          reflG.addColorStop(0.5, `rgba(196, 218, 250, ${(0.03 * strength).toFixed(4)})`);
          reflG.addColorStop(1, "rgba(196, 218, 250, 0)");
        } else {
          reflG.addColorStop(0, `rgba(37, 99, 235, ${(0.07 * strength).toFixed(4)})`);
          reflG.addColorStop(0.5, `rgba(124, 58, 237, ${(0.025 * strength).toFixed(4)})`);
          reflG.addColorStop(1, "rgba(37, 99, 235, 0)");
        }
        ctx.fillStyle = reflG;
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.restore();
      }

      const stops = RIM_STOPS[theme] ?? RIM_STOPS["obsidian-dark"];
      const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      for (const [offset, color] of stops) {
        grad.addColorStop(offset, color);
      }

      ctx.globalAlpha = Math.min(0.95, strength * 0.95);
      ctx.lineWidth = strokeWidth * dpr;
      ctx.strokeStyle = grad;
      traceRoundedRect(ctx, inset, inset, rw, rh, rr);
      ctx.stroke();

      canvas.style.opacity = "1";
      isLit = true;
    };

    const scheduleDraw = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      pointerX = e.clientX;
      pointerY = e.clientY;
      scheduleDraw();
    };

    const onPointerLeave = () => {
      pointerX = -9999;
      pointerY = -9999;
      scheduleDraw();
    };

    const onVisibilityOrBlur = () => {
      windowFocused = !document.hidden;
      if (!windowFocused) {
        reclaimBuffer();
        isLit = false;
      }
    };

    const onFocus = () => {
      windowFocused = true;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("pointerleave", onPointerLeave, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityOrBlur);
    window.addEventListener("blur", onVisibilityOrBlur);
    window.addEventListener("focus", onFocus);

    return () => {
      clearIdleTimer();
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibilityOrBlur);
      window.removeEventListener("blur", onVisibilityOrBlur);
      window.removeEventListener("focus", onFocus);
      reclaimBuffer();
    };
  }, [
    borderRadius,
    effectivelyEnabled,
    idleReclaimCanvas,
    isDark,
    prismRimIntensity,
    prismRimReflection,
    radius,
    strokeWidth,
    targetFps,
    theme,
  ]);

  if (!effectivelyEnabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 z-20 h-full w-full transition-opacity duration-150 ${className}`}
      style={{ opacity: 0, borderRadius: `${borderRadius}px` }}
    />
  );
}
