import { useEffect, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Check, ChevronDown, Plus } from "lucide-react";
import { NODE_STATUS_META, type WorkspacePhase } from "@/types/schema";

interface PhaseBreadcrumbBarProps {
  projectName: string;
  phases: WorkspacePhase[];
  activePhase: WorkspacePhase;
  hasOverviewDoc: boolean;
  drawerOffset: number;
  onBackOverview: () => void;
  onSelectPhase: (phaseId: string) => void;
  onCreatePhase: () => void;
  onCreateNode: () => void;
  onOpenOverview?: () => void;
}

export function PhaseBreadcrumbBar({
  projectName,
  phases,
  activePhase,
  hasOverviewDoc,
  drawerOffset,
  onBackOverview,
  onSelectPhase,
  onCreatePhase,
  onCreateNode,
  onOpenOverview,
}: PhaseBreadcrumbBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const visual =
    NODE_STATUS_META[activePhase.status] ?? NODE_STATUS_META.PLANNING;

  return (
    <div
      className="prism-glass-bar absolute left-3 right-3 top-3 z-20 flex h-[42px] items-center justify-between gap-2 rounded-xl border px-2.5"
      style={{
        left: `${12 + drawerOffset}px`,
        borderColor: "var(--prism-border-default)",
        boxShadow: "var(--prism-specular), var(--prism-shadow-card)",
        transition: "left 320ms var(--prism-spring-snappy)",
      }}
    >
      {/* 左侧：返回总览 + 缩小版项目主题面包屑 */}
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onBackOverview}
          title="返回项目总览 (Esc)"
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors hover:opacity-90"
          style={{
            borderColor: "var(--prism-border-default)",
            backgroundColor: "var(--prism-bg-card)",
            color: "var(--prism-text-primary)",
          }}
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>返回总览</span>
        </button>

        <div className="hidden min-w-0 items-center gap-1.5 text-xs md:flex">
          <button
            type="button"
            onClick={hasOverviewDoc && onOpenOverview ? onOpenOverview : onBackOverview}
            title={hasOverviewDoc ? "查看项目总纲文档" : "返回项目总览"}
            className="inline-flex max-w-[200px] cursor-pointer items-center gap-1 truncate rounded px-1 py-0.5 transition-colors hover:opacity-85"
            style={{ color: "var(--prism-text-muted)" }}
          >
            {hasOverviewDoc && <BookOpen className="h-3 w-3 shrink-0" aria-hidden="true" />}
            <span className="truncate">{projectName}</span>
          </button>
          <span style={{ color: "var(--prism-border-strong)" }}>/</span>
        </div>

        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="font-mono-heading shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold tracking-wider"
            style={{
              borderColor: visual.bdVar,
              backgroundColor: visual.bgVar,
              color: visual.fgVar,
            }}
          >
            {activePhase.code}
          </span>
          <span
            className="truncate text-xs font-semibold"
            style={{ color: "var(--prism-text-primary)" }}
          >
            {activePhase.title}
          </span>
        </div>
      </div>

      {/* 右侧：切换阶段下拉 + 新建节点 */}
      <div className="flex shrink-0 items-center gap-1.5">
        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2 text-xs transition-colors hover:opacity-90"
            style={{
              borderColor: "var(--prism-border-default)",
              backgroundColor: "var(--prism-bg-card)",
              color: "var(--prism-text-secondary)",
            }}
          >
            <span>切换阶段</span>
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="prism-glass-popover absolute right-0 top-9 z-40 w-64 rounded-xl border p-1.5 text-xs"
              style={{ borderColor: "var(--prism-border-strong)" }}
            >
              {phases.map((p) => {
                const selected = p.id === activePhase.id;
                const pv = NODE_STATUS_META[p.status] ?? NODE_STATUS_META.PLANNING;
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={() => {
                      setMenuOpen(false);
                      if (!selected) onSelectPhase(p.id);
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                    style={{
                      backgroundColor: selected
                        ? "var(--prism-accent-soft)"
                        : "transparent",
                      color: selected
                        ? "var(--prism-accent-text)"
                        : "var(--prism-text-secondary)",
                    }}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: pv.hexVar }}
                      />
                      <span className="font-mono-heading shrink-0 text-[10px] opacity-80">
                        {p.code}
                      </span>
                      <span className="truncate">{p.title}</span>
                    </div>
                    {selected && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                  </button>
                );
              })}

              <div
                className="my-1 border-t"
                style={{ borderColor: "var(--prism-border-subtle)" }}
              />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onCreatePhase();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--prism-bg-hover)]"
                style={{ color: "var(--prism-accent-text)" }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>新建阶段大框…</span>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onCreateNode}
          title="在当前阶段新建节点"
          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-opacity hover:opacity-92"
          style={{
            backgroundColor: "var(--prism-accent)",
            color: "var(--prism-accent-fg)",
          }}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>新建节点</span>
        </button>
      </div>
    </div>
  );
}
