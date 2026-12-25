import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RefreshCw,
  ScanSearch,
} from "lucide-react";
import type { ArtifactType } from "@/types/schema";

interface ArtifactStagePreviewProps {
  artifactType: ArtifactType;
  fileKey: string;
  contentVersion?: string;
  mode: "thumbnail" | "expanded";
  onRequestExpand: () => void;
  onRequestCollapse: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  children: ReactNode;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function defaultNaturalWidth(type: ArtifactType): number {
  if (type === "data_table") return 960;
  if (type === "markdown") return 820;
  return 820;
}

/**
 * 两段式自适应倍率文件预览画布：
 * - thumbnail（单击正常打开）：以完整自然版面宽度渲染后等比缩放，保证窄栏内也能看全宽度；
 * - expanded（双击文件或画布）：右栏扩散后自动提升倍率（超宽表自动适配完整宽度，普通文档升至 100%）。
 */
export function ArtifactStagePreview({
  artifactType,
  fileKey,
  contentVersion,
  mode,
  onRequestExpand,
  onRequestCollapse,
  onRefresh,
  refreshing = false,
  children,
}: ArtifactStagePreviewProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const [availW, setAvailW] = useState(380);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>(() => ({
    w: defaultNaturalWidth(artifactType),
    h: 520,
  }));
  const [userScaleOverride, setUserScaleOverride] = useState<number | null>(null);

  // 切换文件或切换两段模式时重置手动微调倍率
  useEffect(() => {
    setUserScaleOverride(null);
  }, [fileKey, mode]);

  const measureSizes = useCallback(() => {
    const vp = viewportRef.current;
    const inner = contentRef.current;
    if (!vp) return;

    const nextAvailW = Math.max(220, Math.floor(vp.clientWidth - 16));
    setAvailW((prev) => (Math.abs(prev - nextAvailW) >= 2 ? nextAvailW : prev));

    if (!inner) return;
    const baseW = defaultNaturalWidth(artifactType);
    let targetW = baseW;

    if (artifactType === "data_table") {
      const table = inner.querySelector("table");
      if (table) {
        targetW = clamp(Math.ceil(table.scrollWidth + 24), 780, 1800);
      }
    } else if (artifactType === "markdown") {
      const tables = inner.querySelectorAll(".loom-markdown table");
      let widest = baseW;
      tables.forEach((tbl) => {
        if (tbl.scrollWidth + 40 > widest) {
          widest = tbl.scrollWidth + 40;
        }
      });
      targetW = clamp(Math.ceil(widest), baseW, 1400);
    }

    const nextH = Math.max(120, Math.ceil(inner.scrollHeight));
    setNaturalSize((prev) =>
      Math.abs(prev.w - targetW) >= 4 || Math.abs(prev.h - nextH) >= 4
        ? { w: targetW, h: nextH }
        : prev
    );
  }, [artifactType]);

  // 首次切换文件或模式后立即测一次
  useLayoutEffect(() => {
    const raf = window.requestAnimationFrame(measureSizes);
    const timer = window.setTimeout(measureSizes, 140);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [fileKey, mode, measureSizes]);

  // 内容原地刷新后重新测量尺寸，不重置用户手动倍率
  useEffect(() => {
    if (!contentVersion) return;
    const raf = window.requestAnimationFrame(measureSizes);
    return () => window.cancelAnimationFrame(raf);
  }, [contentVersion, measureSizes]);

  // 监听视口和内容尺寸变化（rAF 合批避免 ResizeObserver loop）
  useEffect(() => {
    const vp = viewportRef.current;
    const inner = contentRef.current;
    if (!vp && !inner) return;

    let rafId = 0;
    const schedule = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          measureSizes();
        });
      }
    };

    const ro = new ResizeObserver(schedule);
    if (vp) ro.observe(vp);
    if (inner) ro.observe(inner);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [measureSizes]);

  // 扩散阅读态支持 Ctrl + 滚轮微调倍率（50%~180%）
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || mode !== "expanded") return;

    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();

      const autoScale =
        naturalSize.w <= availW ? 1 : clamp(availW / naturalSize.w, 0.62, 1);
      const base = userScaleOverride ?? autoScale;
      const step = Math.exp(-clamp(e.deltaY, -120, 120) * 0.0022);
      const next = clamp(Number((base * step).toFixed(2)), 0.5, 1.8);
      setUserScaleOverride(next);
    };

    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, [availW, mode, naturalSize.w, userScaleOverride]);

  const autoScale =
    mode === "thumbnail"
      ? clamp((availW - 4) / naturalSize.w, 0.3, 0.9)
      : naturalSize.w <= availW
        ? 1
        : clamp((availW - 4) / naturalSize.w, 0.62, 1);

  const scale = userScaleOverride ?? autoScale;
  const pct = Math.round(scale * 100);
  const scaledW = Math.ceil(naturalSize.w * scale);
  const scaledH = Math.ceil(naturalSize.h * scale);

  const adjustScale = (delta: number) => {
    const next = clamp(Number((scale + delta).toFixed(2)), 0.4, 1.8);
    setUserScaleOverride(next);
  };

  return (
    <div
      data-allow-stage-zoom="true"
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      {/* 顶部极简倍率信息与控制栏 */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
        style={{
          borderColor: "var(--prism-border-subtle)",
          backgroundColor: "var(--prism-bg-pill)",
          color: "var(--prism-text-muted)",
        }}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <ScanSearch
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: "var(--prism-accent)" }}
            aria-hidden="true"
          />
          <span className="font-mono-heading font-medium" style={{ color: "var(--prism-text-secondary)" }}>
            {pct}%
          </span>
          <span className="truncate">
            {mode === "thumbnail"
              ? "完整适配 · 双击文件或预览区放大"
              : userScaleOverride !== null
                ? "手动倍率（Ctrl+滚轮微调）"
                : naturalSize.w <= availW
                  ? "大屏 1:1 完整展示"
                  : "超宽表已自动适配全部列"}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onRefresh && (
            <button
              type="button"
              disabled={refreshing}
              aria-busy={refreshing}
              onClick={onRefresh}
              title="重新从磁盘读取当前脚本与节点文件"
              aria-label="刷新当前脚本与节点文件"
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border px-2 text-[10.5px] font-medium transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                borderColor: "var(--prism-border-default)",
                backgroundColor: "var(--prism-bg-card)",
                color: "var(--prism-text-secondary)",
              }}
            >
              <RefreshCw
                className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`}
                style={
                  refreshing ? { color: "var(--prism-st-done-hex)" } : undefined
                }
                aria-hidden="true"
              />
              <span>{refreshing ? "刷新中" : "刷新"}</span>
            </button>
          )}
          {mode === "expanded" ? (
            <>
              <button
                type="button"
                onClick={() => adjustScale(-0.1)}
                title="缩小 10%"
                aria-label="缩小预览"
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border transition-colors hover:opacity-90"
                style={{
                  borderColor: "var(--prism-border-default)",
                  backgroundColor: "var(--prism-bg-card)",
                  color: "var(--prism-text-secondary)",
                }}
              >
                <Minus className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setUserScaleOverride(null)}
                title="自动适配完整宽度"
                className="h-6 cursor-pointer rounded border px-1.5 text-[10.5px] font-medium transition-colors hover:opacity-90"
                style={{
                  borderColor:
                    userScaleOverride === null
                      ? "var(--prism-accent-border)"
                      : "var(--prism-border-default)",
                  backgroundColor:
                    userScaleOverride === null
                      ? "var(--prism-accent-soft)"
                      : "var(--prism-bg-card)",
                  color:
                    userScaleOverride === null
                      ? "var(--prism-accent-text)"
                      : "var(--prism-text-secondary)",
                }}
              >
                适配
              </button>
              <button
                type="button"
                onClick={() => setUserScaleOverride(1)}
                title="恢复 100% 原始尺寸"
                className="h-6 cursor-pointer rounded border px-1.5 font-mono-heading text-[10.5px] transition-colors hover:opacity-90"
                style={{
                  borderColor:
                    Math.abs(scale - 1) < 0.01
                      ? "var(--prism-accent-border)"
                      : "var(--prism-border-default)",
                  backgroundColor:
                    Math.abs(scale - 1) < 0.01
                      ? "var(--prism-accent-soft)"
                      : "var(--prism-bg-card)",
                  color:
                    Math.abs(scale - 1) < 0.01
                      ? "var(--prism-accent-text)"
                      : "var(--prism-text-secondary)",
                }}
              >
                100%
              </button>
              <button
                type="button"
                onClick={() => adjustScale(0.1)}
                title="放大 10%"
                aria-label="放大预览"
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border transition-colors hover:opacity-90"
                style={{
                  borderColor: "var(--prism-border-default)",
                  backgroundColor: "var(--prism-bg-card)",
                  color: "var(--prism-text-secondary)",
                }}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onRequestCollapse}
                title="收回缩略视图 (Esc)"
                className="ml-1 inline-flex h-6 cursor-pointer items-center gap-1 rounded border px-2 text-[10.5px] font-medium transition-colors hover:opacity-90"
                style={{
                  borderColor: "var(--prism-border-default)",
                  backgroundColor: "var(--prism-bg-card)",
                  color: "var(--prism-text-primary)",
                }}
              >
                <Minimize2 className="h-3 w-3" aria-hidden="true" />
                <span>收回</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onRequestExpand}
              title="扩散放大查看完整内容"
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border px-2 text-[10.5px] font-medium transition-colors hover:opacity-90"
              style={{
                borderColor: "var(--prism-accent-border)",
                backgroundColor: "var(--prism-accent-soft)",
                color: "var(--prism-accent-text)",
              }}
            >
              <Maximize2 className="h-3 w-3" aria-hidden="true" />
              <span>放大</span>
            </button>
          )}
        </div>
      </div>

      {/* 自适应缩放舞台 */}
      <div
        ref={viewportRef}
        onDoubleClick={() => {
          if (mode === "thumbnail") {
            onRequestExpand();
          }
        }}
        title={mode === "thumbnail" ? "双击扩散放大查看完整内容" : undefined}
        className={`min-h-0 flex-1 overflow-auto p-2 ${
          mode === "thumbnail" ? "cursor-zoom-in" : ""
        }`}
      >
        <div
          className="mx-auto overflow-hidden rounded-lg border"
          style={{
            width: `${scaledW}px`,
            height: `${scaledH}px`,
            borderColor: "var(--prism-border-subtle)",
            backgroundColor: "var(--prism-bg-card)",
            boxShadow:
              mode === "thumbnail"
                ? "var(--prism-specular), 0 4px 14px -4px rgba(0, 0, 0, 0.25)"
                : "var(--prism-specular), var(--prism-shadow-card)",
            transition:
              "width 180ms var(--prism-spring-snappy), height 180ms var(--prism-spring-snappy)",
          }}
        >
          <div
            ref={contentRef}
            className="p-4"
            style={{
              width: `${naturalSize.w}px`,
              transform: `scale(${scale})`,
              transformOrigin: "top left",
              willChange: "transform",
            }}
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
