/**
 * LoomTree 独立原创 240Hz 二阶阻尼物理弹簧求解器与 FLIP / 微交互动效工具。
 * 所有动画运行在浏览器合成器线程，随设置面板「动效档位」与系统 prefers-reduced-motion 动态响应。
 */
import { useSettingsStore, type MotionTier } from "@/store/useSettingsStore";

export interface SpringParams {
  stiffness: number;
  damping: number;
  mass: number;
}

export type SpringPresetName = "snappy" | "default" | "gentle" | "indicator" | "micro";

export const SPRING_PRESETS: Record<SpringPresetName, SpringParams> = {
  snappy: { stiffness: 420, damping: 30, mass: 0.9 },
  default: { stiffness: 380, damping: 26, mass: 1.0 },
  gentle: { stiffness: 260, damping: 26, mass: 1.05 },
  indicator: { stiffness: 430, damping: 32, mass: 0.9 },
  micro: { stiffness: 440, damping: 24, mass: 0.85 },
};

export interface SpringCurve {
  easing: string;
  durationMs: number;
}

const FALLBACK_BEZIER = "cubic-bezier(0.22, 1.25, 0.36, 1)";
const curveCache = new Map<string, SpringCurve>();
let supportsLinearCache: boolean | null = null;

function supportsCssLinear(): boolean {
  if (supportsLinearCache !== null) return supportsLinearCache;
  try {
    supportsLinearCache =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("animation-timing-function", "linear(0, 1)");
  } catch {
    supportsLinearCache = false;
  }
  return supportsLinearCache;
}

export function isReducedMotionPreferred(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    return false;
  }
}

export function resolveEffectiveMotionTier(): MotionTier {
  if (isReducedMotionPreferred()) return "off";
  try {
    return useSettingsStore.getState().appearance.motionTier;
  } catch {
    return "ultra";
  }
}

/**
 * 以 dt = 1/240s 数值求解二阶阻尼谐振子，采样 40 个停点生成 CSS linear(...)。
 */
export function getSpringCurve(
  presetOrParams: SpringPresetName | Partial<SpringParams> = "default",
  sampleCount = 40
): SpringCurve {
  const base =
    typeof presetOrParams === "string"
      ? SPRING_PRESETS[presetOrParams]
      : { ...SPRING_PRESETS.default, ...presetOrParams };

  const k = Math.max(20, Math.min(3000, base.stiffness));
  const c = Math.max(1, Math.min(400, base.damping));
  const m = Math.max(0.05, Math.min(20, base.mass));
  const n = Math.max(12, Math.min(64, Math.round(sampleCount)));

  const key = `${k}|${c}|${m}|${n}`;
  const cached = curveCache.get(key);
  if (cached) return cached;

  const w0 = Math.sqrt(k / m);
  const zeta = c / (2 * Math.sqrt(k * m));

  let pos: (t: number) => number;
  let vel: (t: number) => number;

  if (zeta < 1 - 1e-5) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const b = (-zeta * w0) / wd;
    pos = (t) =>
      t <= 0 ? 0 : 1 + Math.exp(-zeta * w0 * t) * (-Math.cos(wd * t) + b * Math.sin(wd * t));
    vel = (t) => {
      if (t <= 0) return 0;
      const cv = Math.cos(wd * t);
      const sv = Math.sin(wd * t);
      return Math.exp(-zeta * w0 * t) * (-zeta * w0 * (-cv + b * sv) + wd * sv + b * wd * cv);
    };
  } else if (zeta > 1 + 1e-5) {
    const g = w0 * Math.sqrt(zeta * zeta - 1);
    const r1 = -zeta * w0 + g;
    const r2 = -zeta * w0 - g;
    const c1 = r2 / (2 * g);
    const c2 = -1 - c1;
    pos = (t) => (t <= 0 ? 0 : 1 + c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t));
    vel = (t) => (t <= 0 ? 0 : c1 * r1 * Math.exp(r1 * t) + c2 * r2 * Math.exp(r2 * t));
  } else {
    pos = (t) => (t <= 0 ? 0 : 1 + Math.exp(-w0 * t) * (-1 - w0 * t));
    vel = (t) => (t <= 0 ? 0 : Math.exp(-w0 * t) * w0 * w0 * t);
  }

  const dt = 1 / 240;
  const restDelta = 0.0012;
  const restSpeed = 0.0015;
  let endT = 0.12;
  for (let t = dt; t <= 2.4; t += dt) {
    if (Math.abs(1 - pos(t)) > restDelta || Math.abs(vel(t)) > restSpeed) {
      endT = t;
    }
  }

  const totalSec = Math.max(0.12, Math.min(1.8, endT + dt));
  const samples = new Array<number>(n);
  samples[0] = 0;
  for (let i = 1; i < n - 1; i++) {
    samples[i] = Number(pos((i / (n - 1)) * totalSec).toFixed(4));
  }
  samples[n - 1] = 1;

  const curve: SpringCurve = {
    easing: supportsCssLinear() ? `linear(${samples.join(", ")})` : FALLBACK_BEZIER,
    durationMs: Math.round(totalSec * 1000),
  };
  curveCache.set(key, curve);
  return curve;
}

/** 将求解后的物理弹簧曲线注入根节点 CSS 变量，供纯 CSS 过渡复用 */
export function installSpringCssVars(): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement.style;
  root.setProperty("--prism-spring-snappy", getSpringCurve("snappy").easing);
  root.setProperty("--prism-spring-default", getSpringCurve("default").easing);
  root.setProperty("--prism-spring-gentle", getSpringCurve("gentle").easing);
}

const activeAnims = new WeakMap<Element, Map<string, Animation>>();

export interface SpringAnimateOptions {
  preset?: SpringPresetName;
  params?: Partial<SpringParams>;
  durationMs?: number;
  delay?: number;
  fill?: FillMode;
  slot?: string;
}

export function springAnimate(
  el: Element | null | undefined,
  keyframes: Keyframe[] | PropertyIndexedKeyframes,
  options: SpringAnimateOptions = {}
): Animation | null {
  if (!el || typeof (el as HTMLElement).animate !== "function") return null;

  const slot = options.slot ?? "default";
  let slotMap = activeAnims.get(el);
  if (!slotMap) {
    slotMap = new Map();
    activeAnims.set(el, slotMap);
  }
  const prev = slotMap.get(slot);
  if (prev) {
    try {
      prev.cancel();
    } catch {
      // 忽略已销毁动画
    }
    slotMap.delete(slot);
  }

  const tier = resolveEffectiveMotionTier();
  if (tier === "off") return null;

  const isSubtle = tier === "subtle";
  const isStandard = tier === "standard";
  const curve = isSubtle
    ? { easing: "ease-out", durationMs: 120 }
    : isStandard
      ? { easing: "cubic-bezier(0.22, 1, 0.36, 1)", durationMs: 220 }
      : getSpringCurve(options.params ?? options.preset ?? "default");
  const duration = options.durationMs ?? curve.durationMs;

  try {
    const anim = (el as HTMLElement).animate(keyframes, {
      duration,
      delay: Math.max(0, options.delay ?? 0),
      easing: curve.easing,
      fill: options.fill ?? "none",
    });
    slotMap.set(slot, anim);
    anim.finished
      .catch(() => {})
      .finally(() => {
        if (slotMap?.get(slot) === anim) {
          slotMap.delete(slot);
        }
      });
    return anim;
  } catch {
    return null;
  }
}

/** FLIP 滑动指示条：将共享高亮胶囊从 prevRect 平滑弹簧过渡到 nextRect */
export function glideIndicator(
  indicatorEl: HTMLElement | null | undefined,
  prevRect: DOMRect | null,
  nextRect: DOMRect | null
): void {
  if (!indicatorEl || !nextRect || nextRect.width <= 0 || nextRect.height <= 0) {
    return;
  }
  if (!prevRect || prevRect.width <= 0 || prevRect.height <= 0) {
    springAnimate(
      indicatorEl,
      [
        { opacity: 0, transform: "scale(0.92)" },
        { opacity: 1, transform: "scale(1)" },
      ],
      { preset: "indicator", slot: "glide" }
    );
    return;
  }

  const dx = prevRect.left - nextRect.left;
  const dy = prevRect.top - nextRect.top;
  const sx = prevRect.width / nextRect.width;
  const sy = prevRect.height / nextRect.height;

  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.02 && Math.abs(sy - 1) < 0.02) {
    return;
  }

  indicatorEl.style.transformOrigin = "0 0";
  springAnimate(
    indicatorEl,
    [
      {
        transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
      },
      { transform: "translate3d(0, 0, 0) scale(1, 1)" },
    ],
    { preset: "indicator", slot: "glide" }
  );
}

/** 列表项/新卡片轻量交错入场 */
export function staggerEnter(
  elements: ArrayLike<Element | null | undefined>,
  stepMs = 24,
  maxDelayMs = 160
): void {
  if (resolveEffectiveMotionTier() === "off") return;
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (!el) continue;
    springAnimate(
      el,
      [
        { opacity: 0, transform: "translate3d(0, 6px, 0)" },
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
      ],
      {
        preset: "snappy",
        delay: Math.min(maxDelayMs, i * stepMs),
        slot: "enter",
      }
    );
  }
}

/** 按钮/卡片轻按压微弹性回弹（仅合成器 transform） */
export function triggerMicroBounce(el: Element | null | undefined): void {
  if (!el || resolveEffectiveMotionTier() === "off") return;
  springAnimate(
    el,
    [
      { transform: "scale(0.972)" },
      { transform: "scale(1.012)", offset: 0.65 },
      { transform: "scale(1)" },
    ],
    { preset: "micro", slot: "micro-bounce" }
  );
}

/** SVG 路径描边绘制动画（例如复制成功变绿勾的逐笔绘制） */
export function drawStrokeAnimate(svgEl: Element | null | undefined): void {
  if (!svgEl || resolveEffectiveMotionTier() === "off") return;
  const shapes = svgEl.querySelectorAll("path, line, polyline, circle");
  shapes.forEach((node, idx) => {
    let len = 24;
    if (typeof (node as SVGGeometryElement).getTotalLength === "function") {
      try {
        const measured = (node as SVGGeometryElement).getTotalLength();
        if (measured > 0) len = measured;
      } catch {
        // 忽略测量异常
      }
    }
    const dash = `${Math.ceil(len + 1)}`;
    const style = (node as HTMLElement).style;
    style.strokeDasharray = dash;
    style.strokeDashoffset = dash;
    springAnimate(
      node,
      [
        { strokeDashoffset: dash, opacity: 0.35 },
        { strokeDashoffset: "0", opacity: 1 },
      ],
      {
        preset: "snappy",
        delay: idx * 35,
        fill: "forwards",
        slot: "stroke",
      }
    );
  });
}

/** 抽屉加速退场动画（exit-faster-than-enter，约入场时长 60%~65%，可随时打断） */
export function animateDrawerExit(
  el: Element | null | undefined,
  keyframes: Keyframe[] | PropertyIndexedKeyframes,
  durationMs = 185,
  slot = "drawer-slide"
): Animation | null {
  if (!el || typeof (el as HTMLElement).animate !== "function") return null;

  let slotMap = activeAnims.get(el);
  if (!slotMap) {
    slotMap = new Map();
    activeAnims.set(el, slotMap);
  }
  const prev = slotMap.get(slot);
  if (prev) {
    try {
      prev.cancel();
    } catch {
      // 忽略已销毁动画
    }
    slotMap.delete(slot);
  }

  const tier = resolveEffectiveMotionTier();
  if (tier === "off") return null;

  const actualDuration = tier === "subtle" ? Math.min(120, durationMs) : durationMs;
  try {
    const anim = (el as HTMLElement).animate(keyframes, {
      duration: actualDuration,
      easing: "cubic-bezier(0.4, 0, 1, 1)",
      fill: "forwards",
    });
    slotMap.set(slot, anim);
    anim.finished
      .catch(() => {})
      .finally(() => {
        if (slotMap?.get(slot) === anim) {
          slotMap.delete(slot);
        }
      });
    return anim;
  } catch {
    return null;
  }
}

/** 抽屉展开状态下切换节点卡片的轻量横向交叉淡入 */
export function animateContentSwap(
  el: Element | null | undefined,
  slot = "content-swap"
): Animation | null {
  return springAnimate(
    el,
    [
      { opacity: 0.35, transform: "translate3d(-8px, 0, 0)" },
      { opacity: 1, transform: "translate3d(0, 0, 0)" },
    ],
    { preset: "snappy", durationMs: 175, slot }
  );
}

/** 步骤节点从所属框架卡片右侧 240Hz 弹簧交错弹出 */
export function animateStepPopOut(
  el: Element | null | undefined,
  opts: { originDx: number; originDy: number; index: number }
): Animation | null {
  const dx = Math.max(-110, Math.min(-32, opts.originDx * 0.42));
  const dy = Math.max(-68, Math.min(68, opts.originDy * 0.34));
  return springAnimate(
    el,
    [
      {
        opacity: 0,
        transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(0.86)`,
      },
      { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
    ],
    {
      preset: "snappy",
      delay: Math.min(180, opts.index * 36),
      fill: "both",
      slot: "step-pop",
    }
  );
}

/** 步骤节点加速收回宿主卡片右侧边缘（exit-faster-than-enter，可打断） */
export function animateStepPopIn(
  el: Element | null | undefined,
  opts: { originDx: number; originDy: number; reverseIndex: number }
): Animation | null {
  const dx = Math.max(-96, Math.min(-28, opts.originDx * 0.36));
  const dy = Math.max(-52, Math.min(52, opts.originDy * 0.28));
  return animateDrawerExit(
    el,
    [
      { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
      {
        opacity: 0,
        transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(0.88)`,
      },
    ],
    155 + Math.min(45, opts.reverseIndex * 12),
    "step-pop"
  );
}

/** 纯合成器轻量光学点击涟漪（动画结束后自动移除 DOM，零内存残留） */
export function spawnOpticalRipple(
  hostEl: HTMLElement | null | undefined,
  clientX: number,
  clientY: number
): void {
  if (!hostEl) return;
  try {
    const cfg = useSettingsStore.getState().appearance;
    if (!cfg.clickRippleEnabled || resolveEffectiveMotionTier() === "off") {
      return;
    }
  } catch {
    return;
  }

  const rect = hostEl.getBoundingClientRect();
  if (rect.width < 8 || rect.height < 8) return;

  const size = Math.max(rect.width, rect.height) * 1.45;
  const x = clientX - rect.left;
  const y = clientY - rect.top;

  // 使用独立内层裁切容器承载涟漪，绝不改动 hostEl.style.overflow，
  // 避免连续快速点击时重入竞态把卡片锁死在 overflow: hidden 裁切边缘按钮。
  const mask = document.createElement("span");
  mask.setAttribute("aria-hidden", "true");
  mask.style.position = "absolute";
  mask.style.inset = "0";
  mask.style.overflow = "hidden";
  mask.style.pointerEvents = "none";
  mask.style.borderRadius = "inherit";
  mask.style.zIndex = "25";

  const ripple = document.createElement("span");
  ripple.setAttribute("aria-hidden", "true");
  ripple.style.position = "absolute";
  ripple.style.left = `${x - size / 2}px`;
  ripple.style.top = `${y - size / 2}px`;
  ripple.style.width = `${size}px`;
  ripple.style.height = `${size}px`;
  ripple.style.borderRadius = "9999px";
  ripple.style.pointerEvents = "none";
  ripple.style.background =
    "radial-gradient(circle, var(--prism-accent-soft) 0%, transparent 68%)";

  const prevPos = window.getComputedStyle(hostEl).position;
  if (prevPos === "static") hostEl.style.position = "relative";
  mask.appendChild(ripple);
  hostEl.appendChild(mask);

  const anim = springAnimate(
    ripple,
    [
      { opacity: 0.72, transform: "scale(0.18)" },
      { opacity: 0, transform: "scale(1)" },
    ],
    { preset: "gentle", durationMs: 420, slot: "ripple" }
  );

  const cleanup = () => {
    mask.remove();
  };
  if (anim) {
    anim.finished.catch(() => {}).finally(cleanup);
  } else {
    cleanup();
  }
}

/** 分期两层视图：下钻进入 L1 分期实操层（240Hz 物理弹簧缩放淡入） */
export function animateLayerDrillIn(el: Element | null | undefined): Animation | null {
  if (!el || resolveEffectiveMotionTier() === "off") return null;
  return springAnimate(
    el,
    [
      { opacity: 0.15, transform: "translate3d(0, 14px, 0) scale(0.955)" },
      { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
    ],
    { preset: "snappy", durationMs: 260, slot: "layer-drill" }
  );
}

/** 分期两层视图：从 L1 返回 L0 项目总览层（轻快缩回过渡） */
export function animateLayerDrillOut(el: Element | null | undefined): Animation | null {
  if (!el || resolveEffectiveMotionTier() === "off") return null;
  return springAnimate(
    el,
    [
      { opacity: 0.2, transform: "translate3d(0, -8px, 0) scale(1.03)" },
      { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
    ],
    { preset: "snappy", durationMs: 220, slot: "layer-drill" }
  );
}
