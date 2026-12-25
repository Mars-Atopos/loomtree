import { useEffect, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  ArrowRight,
  Download,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useUpdaterStore } from "@/store/useUpdaterStore";
import { PrismRimOverlay } from "@/components/effects/PrismRimOverlay";
import { springAnimate } from "@/utils/springMotion";

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatPubDate(raw: string | null): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  try {
    return parsed.toLocaleString("zh-CN", { hour12: false });
  } catch {
    return raw;
  }
}

export function UpdatePromptModal() {
  const promptOpen = useUpdaterStore((s) => s.promptOpen);
  const status = useUpdaterStore((s) => s.status);
  const availableUpdate = useUpdaterStore((s) => s.availableUpdate);
  const progress = useUpdaterStore((s) => s.progress);
  const errorMessage = useUpdaterStore((s) => s.errorMessage);
  const installUpdate = useUpdaterStore((s) => s.installUpdate);
  const remindLater = useUpdaterStore((s) => s.remindLater);
  const skipCurrentVersion = useUpdaterStore((s) => s.skipCurrentVersion);
  const closePrompt = useUpdaterStore((s) => s.closePrompt);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const primaryBtnRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const isBusy = status === "downloading" || status === "installing";

  useEffect(() => {
    if (!promptOpen) return;
    openerRef.current = document.activeElement as HTMLElement | null;

    const frame = window.requestAnimationFrame(() => {
      primaryBtnRef.current?.focus();
      springAnimate(
        dialogRef.current,
        [
          { opacity: 0, transform: "translate3d(0, 12px, 0) scale(0.965)" },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        ],
        { preset: "snappy", slot: "update-prompt-enter" }
      );
    });

    return () => {
      window.cancelAnimationFrame(frame);
      if (openerRef.current && document.body.contains(openerRef.current)) {
        openerRef.current.focus();
      }
    };
  }, [promptOpen]);

  useEffect(() => {
    if (!promptOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (!isBusy) {
          e.preventDefault();
          closePrompt();
        }
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          "button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex='-1'])"
        )
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closePrompt, isBusy, promptOpen]);

  if (!promptOpen || !availableUpdate) return null;

  const percent =
    progress?.percent !== null && progress?.percent !== undefined
      ? Math.max(0, Math.min(100, Math.round(progress.percent)))
      : null;
  const pubDateLabel = formatPubDate(availableUpdate.pubDate);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{
        backgroundColor: "var(--prism-scrim)",
        backdropFilter: "blur(6px)",
      }}
      onMouseDown={(e) => {
        if (!isBusy && e.target === e.currentTarget) {
          closePrompt();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-modal-title"
        className="relative flex w-[520px] max-w-[92vw] flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: "var(--prism-bg-canvas)",
          borderColor: "var(--prism-border-strong)",
          boxShadow: "var(--prism-specular), var(--prism-shadow-popover)",
        }}
      >
        <PrismRimOverlay borderRadius={16} radius={220} strokeWidth={1.25} />

        {/* 头部 */}
        <div
          className="relative z-10 flex items-start justify-between gap-3 border-b px-5 py-4"
          style={{
            borderColor: "var(--prism-border-default)",
            backgroundColor: "var(--prism-bg-sidebar)",
          }}
        >
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
              style={{
                borderColor: "var(--prism-accent-border)",
                backgroundColor: "var(--prism-accent-soft)",
                color: "var(--prism-accent)",
              }}
            >
              <Sparkles className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="update-modal-title"
                className="m-0 text-sm font-semibold"
                style={{ color: "var(--prism-text-primary)" }}
              >
                发现新版本
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                <span
                  className="font-mono-heading rounded-md border px-1.5 py-0.5"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-pill)",
                    color: "var(--prism-text-muted)",
                  }}
                >
                  v{availableUpdate.currentVersion}
                </span>
                <ArrowRight
                  className="h-3 w-3 shrink-0"
                  style={{ color: "var(--prism-text-muted)" }}
                  aria-hidden="true"
                />
                <span
                  className="font-mono-heading rounded-md border px-1.5 py-0.5 font-semibold"
                  style={{
                    borderColor: "var(--prism-accent-border)",
                    backgroundColor: "var(--prism-accent-soft)",
                    color: "var(--prism-accent-text)",
                  }}
                >
                  v{availableUpdate.latestVersion}
                </span>
                {pubDateLabel && (
                  <span style={{ color: "var(--prism-text-muted)" }}>
                    · {pubDateLabel}
                  </span>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={closePrompt}
            aria-label="关闭更新提示"
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45"
            style={{
              borderColor: "var(--prism-border-default)",
              backgroundColor: "var(--prism-bg-card)",
              color: "var(--prism-text-muted)",
              outlineColor: "var(--prism-accent)",
            }}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* 内容区 */}
        <div className="relative z-10 flex flex-col gap-3 px-5 py-4">
          {status === "error" && errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed"
              style={{
                borderColor: "var(--prism-st-blocked-bd)",
                backgroundColor: "var(--prism-st-blocked-bg)",
                color: "var(--prism-st-blocked-fg)",
              }}
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">{errorMessage}</div>
            </div>
          )}

          {isBusy ? (
            <div
              className="flex flex-col gap-2.5 rounded-xl border p-4"
              style={{
                borderColor: "var(--prism-border-default)",
                backgroundColor: "var(--prism-bg-card)",
              }}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span
                  className="inline-flex items-center gap-2 font-medium"
                  style={{ color: "var(--prism-text-primary)" }}
                >
                  <RefreshCw
                    className="h-3.5 w-3.5 animate-spin"
                    style={{ color: "var(--prism-accent)" }}
                    aria-hidden="true"
                  />
                  {status === "installing"
                    ? progress?.message ?? "正在校验签名并覆盖安装..."
                    : "正在下载更新包..."}
                </span>
                <span
                  className="font-mono-heading text-[11px] font-semibold"
                  style={{ color: "var(--prism-accent-text)" }}
                >
                  {percent !== null ? `${percent}%` : "准备中"}
                </span>
              </div>

              <div
                role="progressbar"
                aria-label="更新下载进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent ?? undefined}
                className="h-2 w-full overflow-hidden rounded-full"
                style={{ backgroundColor: "var(--prism-bg-pill)" }}
              >
                <div
                  className="h-full rounded-full transition-all duration-150"
                  style={{
                    width: `${percent ?? 8}%`,
                    backgroundColor: "var(--prism-accent)",
                  }}
                />
              </div>

              <div
                className="flex items-center justify-between text-[11px]"
                style={{ color: "var(--prism-text-muted)" }}
              >
                <span className="font-mono-heading">
                  {progress && progress.totalBytes
                    ? `${formatMb(progress.downloadedBytes)} / ${formatMb(progress.totalBytes)}`
                    : progress && progress.downloadedBytes > 0
                      ? `已下载 ${formatMb(progress.downloadedBytes)}`
                      : "正在建立安全连接..."}
                </span>
                <span>完成后将自动重启，请勿关闭窗口</span>
              </div>
            </div>
          ) : (
            <div
              className="max-h-56 overflow-y-auto rounded-xl border px-3.5 py-3 text-xs leading-relaxed"
              style={{
                borderColor: "var(--prism-border-subtle)",
                backgroundColor: "var(--prism-bg-card)",
                color: "var(--prism-text-secondary)",
              }}
            >
              {availableUpdate.body?.trim() ? (
                <div className="prose prose-sm max-w-none [&_a]:underline [&_code]:rounded [&_code]:px-1 [&_h1]:text-sm [&_h2]:text-xs [&_h3]:text-xs [&_li]:my-0.5 [&_p]:my-1.5 [&_ul]:pl-4">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {availableUpdate.body}
                  </ReactMarkdown>
                </div>
              ) : (
                <p className="m-0" style={{ color: "var(--prism-text-muted)" }}>
                  此版本暂未附带详细更新说明，建议升级以获得最新功能与修复。
                </p>
              )}
            </div>
          )}

          <div
            className="flex items-center gap-2 text-[11px]"
            style={{ color: "var(--prism-text-muted)" }}
          >
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              更新包经过 Ed25519 签名校验，升级仅覆盖程序本体，不会改动你的本地工作区与设置。
            </span>
          </div>
        </div>

        {/* 底部按钮 */}
        <div
          className="relative z-10 flex items-center justify-between gap-2 border-t px-5 py-3"
          style={{
            borderColor: "var(--prism-border-default)",
            backgroundColor: "var(--prism-bg-sidebar)",
          }}
        >
          <button
            type="button"
            disabled={isBusy}
            onClick={skipCurrentVersion}
            className="cursor-pointer rounded-lg px-2 py-1.5 text-[11px] transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45"
            style={{
              color: "var(--prism-text-muted)",
              outlineColor: "var(--prism-accent)",
            }}
          >
            忽略此版本
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={remindLater}
              className="h-8 cursor-pointer rounded-lg border px-3 text-xs font-medium transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                borderColor: "var(--prism-border-default)",
                backgroundColor: "var(--prism-bg-card)",
                color: "var(--prism-text-secondary)",
                outlineColor: "var(--prism-accent)",
              }}
            >
              稍后提醒
            </button>
            <button
              ref={primaryBtnRef}
              type="button"
              disabled={isBusy}
              onClick={() => void installUpdate()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-opacity hover:opacity-92 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-55"
              style={{
                backgroundColor: "var(--prism-accent)",
                color: "var(--prism-accent-fg)",
                outlineColor: "var(--prism-accent)",
              }}
            >
              {status === "error" ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>重试更新</span>
                </>
              ) : isBusy ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>{status === "installing" ? "正在安装..." : "下载中..."}</span>
                </>
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>立即更新并重启</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
