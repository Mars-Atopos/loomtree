import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Anchor,
  CalendarClock,
  Check,
  CheckSquare,
  ChevronDown,
  Crosshair,
  Edit3,
  ListTodo,
  Plus,
  Square,
  Target,
  Trash2,
  X,
} from "lucide-react";
import { useWorkspaceStore } from "@/store/useWorkspaceStore";
import {
  classifyDueUrgency,
  compareChecklistNaturalAsc,
  parseRoadmapChecklist,
  parseTodosMarkdown,
} from "@/utils/markdownParsers";
import { glideIndicator, staggerEnter } from "@/utils/springMotion";

type ChecklistFilterTab = "pending" | "done";
type SidebarSectionId = "goal" | "roadmap" | "todos";

interface SidebarLayoutPrefs {
  weights: Record<SidebarSectionId, number>;
  collapsed: Record<SidebarSectionId, boolean>;
}

const SECTION_ORDER: SidebarSectionId[] = ["goal", "roadmap", "todos"];
const SIDEBAR_LAYOUT_KEY = "loomtree.rightSidebarLayout.v2";
const MIN_OPEN_SECTION_PX = 96;
const DEFAULT_WEIGHTS: Record<SidebarSectionId, number> = {
  goal: 33,
  roadmap: 30,
  todos: 37,
};
const DEFAULT_COLLAPSED: Record<SidebarSectionId, boolean> = {
  goal: false,
  roadmap: false,
  todos: false,
};

function loadSidebarLayout(): SidebarLayoutPrefs {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_LAYOUT_KEY);
    if (!raw) {
      return {
        weights: { ...DEFAULT_WEIGHTS },
        collapsed: { ...DEFAULT_COLLAPSED },
      };
    }
    const parsed = JSON.parse(raw) as Partial<SidebarLayoutPrefs>;
    const w = parsed.weights;
    const c = parsed.collapsed;
    return {
      weights: {
        goal:
          typeof w?.goal === "number" && Number.isFinite(w.goal) && w.goal > 0
            ? w.goal
            : DEFAULT_WEIGHTS.goal,
        roadmap:
          typeof w?.roadmap === "number" &&
          Number.isFinite(w.roadmap) &&
          w.roadmap > 0
            ? w.roadmap
            : DEFAULT_WEIGHTS.roadmap,
        todos:
          typeof w?.todos === "number" &&
          Number.isFinite(w.todos) &&
          w.todos > 0
            ? w.todos
            : DEFAULT_WEIGHTS.todos,
      },
      collapsed: {
        goal: Boolean(c?.goal),
        roadmap: Boolean(c?.roadmap),
        todos: Boolean(c?.todos),
      },
    };
  } catch {
    return {
      weights: { ...DEFAULT_WEIGHTS },
      collapsed: { ...DEFAULT_COLLAPSED },
    };
  }
}

function saveSidebarLayout(prefs: SidebarLayoutPrefs): void {
  try {
    window.localStorage.setItem(SIDEBAR_LAYOUT_KEY, JSON.stringify(prefs));
  } catch {
    // 忽略受限存储
  }
}

interface SegmentedFilterBarProps {
  ariaLabel: string;
  active: ChecklistFilterTab;
  pendingLabel: string;
  pendingCount: number;
  doneLabel: string;
  doneCount: number;
  onChange: (next: ChecklistFilterTab) => void;
}

/** 侧栏双项分段筛选胶囊（240Hz FLIP 弹簧滑块，适配 296px 窄栏） */
function SegmentedFilterBar({
  ariaLabel,
  active,
  pendingLabel,
  pendingCount,
  doneLabel,
  doneCount,
  onChange,
}: SegmentedFilterBarProps) {
  const groupRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<ChecklistFilterTab, HTMLButtonElement | null>>({
    pending: null,
    done: null,
  });
  const indicatorRef = useRef<HTMLSpanElement | null>(null);
  const prevRectRef = useRef<DOMRect | null>(null);

  useLayoutEffect(() => {
    const group = groupRef.current;
    const btn = btnRefs.current[active];
    const indicator = indicatorRef.current;
    if (!group || !btn || !indicator) return;

    const groupRect = group.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const prevRect = prevRectRef.current;

    indicator.style.left = `${btnRect.left - groupRect.left}px`;
    indicator.style.top = `${btnRect.top - groupRect.top}px`;
    indicator.style.width = `${btnRect.width}px`;
    indicator.style.height = `${btnRect.height}px`;

    const nextRect = indicator.getBoundingClientRect();
    if (prevRect) {
      glideIndicator(indicator, prevRect, nextRect);
    }
    prevRectRef.current = nextRect;
  }, [active, pendingCount, doneCount]);

  const items: Array<{ id: ChecklistFilterTab; label: string; count: number }> = [
    { id: "pending", label: pendingLabel, count: pendingCount },
    { id: "done", label: doneLabel, count: doneCount },
  ];

  return (
    <div
      ref={groupRef}
      role="group"
      aria-label={ariaLabel}
      className="relative mx-3 mb-2 grid grid-cols-2 rounded-lg border p-0.5"
      style={{
        borderColor: "var(--prism-border-subtle)",
        backgroundColor: "var(--prism-bg-pill)",
      }}
    >
      <span
        ref={indicatorRef}
        aria-hidden="true"
        className="pointer-events-none absolute rounded-md border"
        style={{
          borderColor: "var(--prism-accent-border)",
          backgroundColor: "var(--prism-bg-card-active)",
          boxShadow: "var(--prism-specular)",
        }}
      />
      {items.map((item) => {
        const isActive = active === item.id;
        return (
          <button
            key={item.id}
            ref={(el) => {
              btnRefs.current[item.id] = el;
            }}
            type="button"
            aria-pressed={isActive}
            onClick={() => onChange(item.id)}
            className="relative z-10 inline-flex h-6 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 text-[11px] font-medium transition-colors"
            style={{
              color: isActive
                ? "var(--prism-text-primary)"
                : "var(--prism-text-muted)",
            }}
          >
            <span>{item.label}</span>
            <span
              className="font-mono-heading rounded px-1 text-[10px]"
              style={{
                backgroundColor: isActive
                  ? item.id === "done"
                    ? "var(--prism-st-done-bg)"
                    : "var(--prism-accent-soft)"
                  : "transparent",
                color: isActive
                  ? item.id === "done"
                    ? "var(--prism-st-done-fg)"
                    : "var(--prism-accent-text)"
                  : "var(--prism-text-muted)",
              }}
            >
              {item.count}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function renderInlineCodeText(text: string) {
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="mx-0.5 rounded px-1 py-0.5 font-mono-heading text-[11px]"
          style={{
            backgroundColor: "var(--prism-inline-code-bg)",
            color: "var(--prism-inline-code-fg)",
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function formatDateYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getFridayDateStr(): string {
  const d = new Date();
  const day = d.getDay();
  const delta = day === 0 ? 5 : day <= 5 ? 5 - day : 6;
  d.setDate(d.getDate() + delta);
  return formatDateYmd(d);
}

function composeTodoLine(text: string, nodeId: string, dueDate: string): string {
  const parts = [text.trim()];
  if (nodeId.trim()) parts.push(`@${nodeId.trim()}`);
  if (dueDate.trim()) parts.push(`due:${dueDate.trim()}`);
  return parts.filter(Boolean).join(" ");
}

/**
 * 右侧常驻项目栏：承载主干目标与红线锚点、路线图（roadmap.md）与外部对接待办（todos.md）。
 */
export function RightProjectSidebar() {
  const snapshot = useWorkspaceStore((s) => s.snapshot);
  const selectedNodeId = useWorkspaceStore((s) => s.selectedNodeId);
  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const toggleCheckbox = useWorkspaceStore((s) => s.toggleCheckbox);
  const updateWorkspaceConfig = useWorkspaceStore((s) => s.updateWorkspaceConfig);
  const upsertMarkdownItem = useWorkspaceStore((s) => s.upsertMarkdownItem);
  const deleteMarkdownItem = useWorkspaceStore((s) => s.deleteMarkdownItem);

  // ── 1. 主要任务 / 全局目标编辑态 ──
  const [goalEditing, setGoalEditing] = useState(false);
  const [goalName, setGoalName] = useState("");
  const [goalText, setGoalText] = useState("");
  const [goalAnchor, setGoalAnchor] = useState("");

  // ── 2. 路线图新增 / 行内编辑 / 分类态 ──
  const [roadmapTab, setRoadmapTab] = useState<ChecklistFilterTab>("pending");
  const [roadmapAdding, setRoadmapAdding] = useState(false);
  const [roadmapDraft, setRoadmapDraft] = useState("");
  const [roadmapEditIdx, setRoadmapEditIdx] = useState<number | null>(null);
  const [roadmapEditText, setRoadmapEditText] = useState("");
  const [roadmapEditChecked, setRoadmapEditChecked] = useState(false);

  // ── 3. 外部对接待办新增 / 编辑 / 分类态 ──
  const [todoTab, setTodoTab] = useState<ChecklistFilterTab>("pending");
  const [todoFormOpen, setTodoFormOpen] = useState(false);
  const [todoEditIdx, setTodoEditIdx] = useState<number | null>(null);
  const [todoEditChecked, setTodoEditChecked] = useState(false);
  const [todoText, setTodoText] = useState("");
  const [todoDue, setTodoDue] = useState("");
  const [todoNodeId, setTodoNodeId] = useState("");

  const asideRef = useRef<HTMLElement | null>(null);
  const sectionRefs = useRef<Record<SidebarSectionId, HTMLElement | null>>({
    goal: null,
    roadmap: null,
    todos: null,
  });
  const [sidebarPrefs, setSidebarPrefs] = useState<SidebarLayoutPrefs>(loadSidebarLayout);
  const [resizingPair, setResizingPair] = useState<string | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    saveSidebarLayout(sidebarPrefs);
  }, [sidebarPrefs]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const toggleSectionCollapsed = useCallback((id: SidebarSectionId) => {
    setSidebarPrefs((prev) => ({
      ...prev,
      collapsed: {
        ...prev.collapsed,
        [id]: !prev.collapsed[id],
      },
    }));
  }, []);

  const ensureSectionExpanded = useCallback((id: SidebarSectionId) => {
    setSidebarPrefs((prev) => {
      if (!prev.collapsed[id]) return prev;
      return {
        ...prev,
        collapsed: {
          ...prev.collapsed,
          [id]: false,
        },
      };
    });
  }, []);

  const resetSectionWeights = useCallback(() => {
    setSidebarPrefs((prev) => ({
      ...prev,
      weights: { ...DEFAULT_WEIGHTS },
    }));
  }, []);

  const getNextOpenSection = useCallback(
    (id: SidebarSectionId): SidebarSectionId | null => {
      const idx = SECTION_ORDER.indexOf(id);
      for (let i = idx + 1; i < SECTION_ORDER.length; i++) {
        const candidate = SECTION_ORDER[i];
        if (!sidebarPrefs.collapsed[candidate]) return candidate;
      }
      return null;
    },
    [sidebarPrefs.collapsed]
  );

  const startResizeSections = useCallback(
    (
      e: ReactPointerEvent<HTMLDivElement>,
      upperId: SidebarSectionId,
      lowerId: SidebarSectionId
    ) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const upperEl = sectionRefs.current[upperId];
      const lowerEl = sectionRefs.current[lowerId];
      if (!upperEl || !lowerEl) return;

      const startY = e.clientY;
      const startUpperH = upperEl.getBoundingClientRect().height;
      const startLowerH = lowerEl.getBoundingClientRect().height;
      const pairHeight = startUpperH + startLowerH;
      if (pairHeight < MIN_OPEN_SECTION_PX * 2) return;

      const startUpperW = sidebarPrefs.weights[upperId];
      const startLowerW = sidebarPrefs.weights[lowerId];
      const pairSum = startUpperW + startLowerW;
      const pairKey = `${upperId}:${lowerId}`;

      setResizingPair(pairKey);
      const handleEl = e.currentTarget;
      handleEl.setPointerCapture(e.pointerId);

      const onMove = (ev: PointerEvent) => {
        const dy = ev.clientY - startY;
        const clampedUpperH = Math.min(
          pairHeight - MIN_OPEN_SECTION_PX,
          Math.max(MIN_OPEN_SECTION_PX, startUpperH + dy)
        );
        const ratio = clampedUpperH / pairHeight;
        const nextUpperW = Number((pairSum * ratio).toFixed(3));
        const nextLowerW = Number((pairSum - nextUpperW).toFixed(3));
        setSidebarPrefs((prev) => ({
          ...prev,
          weights: {
            ...prev.weights,
            [upperId]: nextUpperW,
            [lowerId]: nextLowerW,
          },
        }));
      };

      const finish = () => {
        setResizingPair(null);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        dragCleanupRef.current = null;
      };

      dragCleanupRef.current?.();
      dragCleanupRef.current = finish;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
    [sidebarPrefs.weights]
  );

  const nudgeResizeSections = useCallback(
    (
      e: ReactKeyboardEvent<HTMLDivElement>,
      upperId: SidebarSectionId,
      lowerId: SidebarSectionId
    ) => {
      if (e.key === "Home") {
        e.preventDefault();
        resetSectionWeights();
        return;
      }
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      const upperEl = sectionRefs.current[upperId];
      const lowerEl = sectionRefs.current[lowerId];
      if (!upperEl || !lowerEl) return;

      const startUpperH = upperEl.getBoundingClientRect().height;
      const startLowerH = lowerEl.getBoundingClientRect().height;
      const pairHeight = startUpperH + startLowerH;
      if (pairHeight < MIN_OPEN_SECTION_PX * 2) return;

      const delta = e.key === "ArrowDown" ? 24 : -24;
      const clampedUpperH = Math.min(
        pairHeight - MIN_OPEN_SECTION_PX,
        Math.max(MIN_OPEN_SECTION_PX, startUpperH + delta)
      );
      const ratio = clampedUpperH / pairHeight;
      setSidebarPrefs((prev) => {
        const pairSum = prev.weights[upperId] + prev.weights[lowerId];
        const nextUpperW = Number((pairSum * ratio).toFixed(3));
        return {
          ...prev,
          weights: {
            ...prev.weights,
            [upperId]: nextUpperW,
            [lowerId]: Number((pairSum - nextUpperW).toFixed(3)),
          },
        };
      });
    },
    [resetSectionWeights]
  );

  const roadmapListRef = useRef<HTMLUListElement | null>(null);
  const todoListRef = useRef<HTMLUListElement | null>(null);
  const roadmapJustAddedRef = useRef(false);
  const todoJustAddedRef = useRef(false);

  const roadmapItems = useMemo(
    () => parseRoadmapChecklist(snapshot?.roadmapMd ?? ""),
    [snapshot?.roadmapMd]
  );

  const todoItems = useMemo(
    () => parseTodosMarkdown(snapshot?.todosMd ?? ""),
    [snapshot?.todosMd]
  );

  const pendingRoadmapItems = useMemo(
    () => roadmapItems.filter((i) => !i.checked).sort(compareChecklistNaturalAsc),
    [roadmapItems]
  );
  const doneRoadmapItems = useMemo(
    () => roadmapItems.filter((i) => i.checked).sort(compareChecklistNaturalAsc),
    [roadmapItems]
  );
  const visibleRoadmapItems =
    roadmapTab === "pending" ? pendingRoadmapItems : doneRoadmapItems;

  const pendingTodoItems = useMemo(
    () => todoItems.filter((i) => !i.checked).sort(compareChecklistNaturalAsc),
    [todoItems]
  );
  const doneTodoItems = useMemo(
    () => todoItems.filter((i) => i.checked).sort(compareChecklistNaturalAsc),
    [todoItems]
  );
  const visibleTodoItems = todoTab === "pending" ? pendingTodoItems : doneTodoItems;

  useEffect(() => {
    if (!roadmapJustAddedRef.current) return;
    roadmapJustAddedRef.current = false;
    const last = roadmapListRef.current?.lastElementChild;
    if (last) staggerEnter([last], 24, 160);
  }, [roadmapItems.length]);

  useEffect(() => {
    if (!todoJustAddedRef.current) return;
    todoJustAddedRef.current = false;
    const last = todoListRef.current?.lastElementChild;
    if (last) staggerEnter([last], 24, 160);
  }, [todoItems.length]);

  useEffect(() => {
    const children = roadmapListRef.current?.children;
    if (children && children.length > 0) staggerEnter(children, 18, 120);
  }, [roadmapTab]);

  useEffect(() => {
    const children = todoListRef.current?.children;
    if (children && children.length > 0) staggerEnter(children, 18, 120);
  }, [todoTab]);

  const nodeTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    snapshot?.nodes.forEach((n) => map.set(n.id, n.title));
    return map;
  }, [snapshot?.nodes]);

  const completedRoadmap = doneRoadmapItems.length;
  const roadmapPct =
    roadmapItems.length > 0
      ? Math.round((completedRoadmap / roadmapItems.length) * 100)
      : 0;
  const openTodos = pendingTodoItems.length;
  const hasOverdueTodos = useMemo(
    () =>
      pendingTodoItems.some(
        (t) => classifyDueUrgency(t.dueDate, t.checked) === "overdue"
      ),
    [pendingTodoItems]
  );

  const startEditGoal = () => {
    ensureSectionExpanded("goal");
    setGoalName(snapshot?.config.name ?? "");
    setGoalText(snapshot?.config.goal ?? "");
    setGoalAnchor(snapshot?.config.globalAnchor ?? "");
    setGoalEditing(true);
  };

  const saveGoal = async () => {
    if (!goalName.trim()) return;
    const ok = await updateWorkspaceConfig({
      name: goalName.trim(),
      goal: goalText.trim(),
      globalAnchor: goalAnchor.trim(),
    });
    if (ok) setGoalEditing(false);
  };

  const submitAddRoadmap = async () => {
    if (!roadmapDraft.trim()) return;
    roadmapJustAddedRef.current = true;
    const ok = await upsertMarkdownItem("roadmap", null, false, roadmapDraft.trim());
    if (ok) {
      setRoadmapDraft("");
      setRoadmapAdding(false);
      setRoadmapTab("pending");
    } else {
      roadmapJustAddedRef.current = false;
    }
  };

  const submitEditRoadmap = async () => {
    if (roadmapEditIdx === null || !roadmapEditText.trim()) return;
    const ok = await upsertMarkdownItem(
      "roadmap",
      roadmapEditIdx,
      roadmapEditChecked,
      roadmapEditText.trim()
    );
    if (ok) {
      setRoadmapEditIdx(null);
      setRoadmapEditText("");
    }
  };

  const openAddTodo = () => {
    ensureSectionExpanded("todos");
    setTodoEditIdx(null);
    setTodoEditChecked(false);
    setTodoText("");
    setTodoDue("");
    setTodoNodeId(selectedNodeId ?? "");
    setTodoFormOpen(true);
  };

  const openEditTodo = (item: {
    lineIndex: number;
    checked: boolean;
    text: string;
    nodeId?: string;
    dueDate?: string;
  }) => {
    setTodoEditIdx(item.lineIndex);
    setTodoEditChecked(item.checked);
    setTodoText(item.text);
    setTodoDue(item.dueDate ?? "");
    setTodoNodeId(item.nodeId ?? "");
    setTodoFormOpen(true);
  };

  const submitTodoForm = async () => {
    if (!todoText.trim()) return;
    const composed = composeTodoLine(todoText, todoNodeId, todoDue);
    const isCreate = todoEditIdx === null;
    if (isCreate) todoJustAddedRef.current = true;
    const ok = await upsertMarkdownItem(
      "todos",
      todoEditIdx,
      todoEditChecked,
      composed
    );
    if (ok) {
      setTodoFormOpen(false);
      setTodoEditIdx(null);
      setTodoText("");
      setTodoDue("");
      setTodoNodeId("");
      if (isCreate) setTodoTab("pending");
    } else if (isCreate) {
      todoJustAddedRef.current = false;
    }
  };

  const goalCollapsed = sidebarPrefs.collapsed.goal;
  const roadmapCollapsed = sidebarPrefs.collapsed.roadmap;
  const todosCollapsed = sidebarPrefs.collapsed.todos;

  const goalNextOpen = !goalCollapsed ? getNextOpenSection("goal") : null;
  const roadmapNextOpen = !roadmapCollapsed ? getNextOpenSection("roadmap") : null;

  const renderResizeHandle = (
    upperId: SidebarSectionId,
    lowerId: SidebarSectionId,
    label: string
  ) => {
    const active = resizingPair === `${upperId}:${lowerId}`;
    return (
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={label}
        tabIndex={0}
        title="上下拖动调节两块高度占比，双击恢复默认比例"
        onPointerDown={(e) => startResizeSections(e, upperId, lowerId)}
        onDoubleClick={resetSectionWeights}
        onKeyDown={(e) => nudgeResizeSections(e, upperId, lowerId)}
        className="group relative z-20 flex h-2 shrink-0 cursor-row-resize touch-none items-center justify-center focus-visible:outline-none"
        style={{ backgroundColor: "var(--prism-bg-sidebar)" }}
      >
        <span
          aria-hidden="true"
          className="h-px w-full transition-colors duration-150"
          style={{
            backgroundColor: active
              ? "var(--prism-accent)"
              : "var(--prism-border-default)",
          }}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute h-[3px] w-10 rounded-full opacity-45 transition-all duration-150 group-hover:w-14 group-hover:opacity-100"
          style={{
            backgroundColor: active
              ? "var(--prism-accent)"
              : "var(--prism-text-muted)",
          }}
        />
      </div>
    );
  };

  return (
    <aside
      ref={asideRef}
      aria-label="项目目标与待办"
      className={`flex h-full w-[296px] shrink-0 flex-col border-l xl:w-[340px] ${
        resizingPair ? "select-none" : ""
      }`}
      style={{
        borderColor: "var(--prism-border-default)",
        backgroundColor: "var(--prism-bg-sidebar)",
      }}
    >
      {/* 1. 主要任务 / 全局主干目标（支持收缩缩览 + 上下调高 + 增改） */}
      <section
        ref={(el) => {
          sectionRefs.current.goal = el;
        }}
        className={`flex flex-col overflow-hidden ${
          goalCollapsed ? "shrink-0 border-b" : "min-h-0"
        }`}
        style={{
          borderColor: "var(--prism-border-default)",
          ...(goalCollapsed
            ? {}
            : {
                flexGrow: sidebarPrefs.weights.goal,
                flexShrink: 1,
                flexBasis: 0,
                minHeight: MIN_OPEN_SECTION_PX,
              }),
        }}
      >
        <div
          onClick={() => toggleSectionCollapsed("goal")}
          className={`flex shrink-0 cursor-pointer items-center justify-between gap-2 px-3 ${
            goalCollapsed ? "h-10" : "pb-1.5 pt-2.5"
          }`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <button
              type="button"
              aria-expanded={!goalCollapsed}
              aria-label={goalCollapsed ? "展开主要任务与目标" : "收起主要任务与目标"}
              onClick={(e) => {
                e.stopPropagation();
                toggleSectionCollapsed("goal");
              }}
              className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded transition-colors hover:bg-[var(--prism-bg-hover)]"
              style={{ color: "var(--prism-text-muted)" }}
            >
              <ChevronDown
                className="h-3.5 w-3.5 transition-transform duration-200"
                style={{
                  transform: goalCollapsed ? "rotate(-90deg)" : "rotate(0deg)",
                }}
                aria-hidden="true"
              />
            </button>
            <div
              className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: "var(--prism-st-done-hex)" }}
            >
              <Target className="h-3.5 w-3.5" aria-hidden="true" />
              <span>主要任务与目标</span>
            </div>
            {goalCollapsed && snapshot?.config.goal && (
              <span
                className="min-w-0 flex-1 truncate text-[11px]"
                style={{ color: "var(--prism-text-muted)" }}
              >
                {snapshot.config.goal}
              </span>
            )}
          </div>
          {snapshot && !goalEditing && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                startEditGoal();
              }}
              title="编辑项目名称、主要任务与红线锚点"
              className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 text-[11px] transition-colors hover:opacity-90"
              style={{
                backgroundColor: "var(--prism-bg-pill)",
                color: "var(--prism-text-muted)",
              }}
            >
              <Edit3 className="h-3 w-3" aria-hidden="true" />
              <span>编辑</span>
            </button>
          )}
        </div>

        {!goalCollapsed && (
          <div className="min-h-0 flex-1 overflow-y-auto px-3.5 pb-3 pt-0.5">
            {goalEditing ? (
          <div
            className="flex flex-col gap-2"
            onKeyDown={(e) => {
              if (e.key === "Escape") setGoalEditing(false);
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void saveGoal();
            }}
          >
            <input
              type="text"
              value={goalName}
              onChange={(e) => setGoalName(e.target.value)}
              placeholder="项目名称"
              className="prism-input h-7 px-2 text-xs"
            />
            <textarea
              rows={3}
              value={goalText}
              onChange={(e) => setGoalText(e.target.value)}
              placeholder="全局主干目标 / 主要任务..."
              className="prism-input resize-y px-2 py-1.5 text-xs leading-relaxed"
            />
            <textarea
              rows={2}
              value={goalAnchor}
              onChange={(e) => setGoalAnchor(e.target.value)}
              placeholder="红线锚点 / 核心约束（可选）"
              className="prism-input resize-y px-2 py-1.5 text-[11px] leading-relaxed"
            />
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setGoalEditing(false)}
                className="h-6 cursor-pointer rounded border px-2 text-[11px]"
                style={{
                  borderColor: "var(--prism-border-default)",
                  color: "var(--prism-text-muted)",
                }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void saveGoal()}
                className="h-6 cursor-pointer rounded px-2.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: "var(--prism-accent)",
                  color: "var(--prism-accent-fg)",
                }}
              >
                保存
              </button>
            </div>
          </div>
        ) : (
          <>
            <p
              className="m-0 text-xs leading-relaxed"
              style={{ color: "var(--prism-text-primary)" }}
            >
              {snapshot?.config.goal || "点击右上角「编辑」填写主要任务目标"}
            </p>
            {snapshot?.config.globalAnchor && (
              <div
                className="mt-2 flex items-start gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] leading-relaxed"
                style={{
                  borderColor: "var(--prism-border-subtle)",
                  backgroundColor: "var(--prism-bg-card)",
                  color: "var(--prism-text-secondary)",
                }}
              >
                <Anchor
                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                  style={{ color: "var(--prism-accent)" }}
                  aria-hidden="true"
                />
                <span>{snapshot.config.globalAnchor}</span>
              </div>
            )}
          </>
        )}
          </div>
        )}
      </section>

      {goalNextOpen &&
        renderResizeHandle(
          "goal",
          goalNextOpen,
          "调整主要任务与下方模块高度"
        )}

      {/* 2. 路线图 roadmap.md（支持收缩缩览 + 上下调高 + 增删改查 + 勾选） */}
      <section
        ref={(el) => {
          sectionRefs.current.roadmap = el;
        }}
        className={`flex flex-col overflow-hidden ${
          roadmapCollapsed ? "shrink-0 border-b" : "min-h-0"
        }`}
        style={{
          borderColor: "var(--prism-border-default)",
          ...(roadmapCollapsed
            ? {}
            : {
                flexGrow: sidebarPrefs.weights.roadmap,
                flexShrink: 1,
                flexBasis: 0,
                minHeight: MIN_OPEN_SECTION_PX,
              }),
        }}
      >
        <div
          onClick={() => toggleSectionCollapsed("roadmap")}
          className={`flex shrink-0 cursor-pointer items-center justify-between gap-2 px-3 ${
            roadmapCollapsed ? "h-10" : "py-2"
          }`}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              aria-expanded={!roadmapCollapsed}
              aria-label={roadmapCollapsed ? "展开路线图" : "收起路线图"}
              onClick={(e) => {
                e.stopPropagation();
                toggleSectionCollapsed("roadmap");
              }}
              className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded transition-colors hover:bg-[var(--prism-bg-hover)]"
              style={{ color: "var(--prism-text-muted)" }}
            >
              <ChevronDown
                className="h-3.5 w-3.5 transition-transform duration-200"
                style={{
                  transform: roadmapCollapsed ? "rotate(-90deg)" : "rotate(0deg)",
                }}
                aria-hidden="true"
              />
            </button>
            <div
              className="flex min-w-0 items-center gap-1.5 text-xs font-semibold"
              style={{ color: "var(--prism-text-primary)" }}
            >
              <ListTodo
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: "var(--prism-accent)" }}
                aria-hidden="true"
              />
              <span className="truncate">
                {roadmapCollapsed ? "路线图" : "路线图 (roadmap.md)"}
              </span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {roadmapCollapsed && (
              <div
                className="h-1.5 w-11 overflow-hidden rounded-full"
                style={{ backgroundColor: "var(--prism-bg-pill)" }}
                title={`完成进度 ${roadmapPct}%`}
              >
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${roadmapPct}%`,
                    backgroundColor: "var(--prism-st-done-hex)",
                  }}
                />
              </div>
            )}
            <span
              className="font-mono-heading text-[11px]"
              style={{ color: "var(--prism-text-muted)" }}
            >
              {completedRoadmap}/{roadmapItems.length}
            </span>
            {snapshot && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  ensureSectionExpanded("roadmap");
                  setRoadmapAdding((v) => (roadmapCollapsed ? true : !v));
                }}
                title="新增路线图里程碑"
                aria-label="新增路线图里程碑"
                className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded border transition-colors hover:opacity-90"
                style={{
                  borderColor: "var(--prism-border-default)",
                  backgroundColor: roadmapAdding
                    ? "var(--prism-accent-soft)"
                    : "var(--prism-bg-pill)",
                  color: roadmapAdding
                    ? "var(--prism-accent-text)"
                    : "var(--prism-text-secondary)",
                }}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {!roadmapCollapsed && (
          <>
            <div
              className="mx-3.5 mb-2 h-1.5 shrink-0 overflow-hidden rounded-full"
              style={{ backgroundColor: "var(--prism-bg-pill)" }}
            >
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${roadmapPct}%`,
                  backgroundColor: "var(--prism-st-done-hex)",
                }}
              />
            </div>

            <SegmentedFilterBar
          ariaLabel="路线图分类筛选"
          active={roadmapTab}
          pendingLabel="待完成"
          pendingCount={pendingRoadmapItems.length}
          doneLabel="已完成"
          doneCount={doneRoadmapItems.length}
          onChange={setRoadmapTab}
        />

        {roadmapAdding && (
          <div className="mx-2.5 mb-2 flex items-center gap-1.5">
            <input
              type="text"
              autoFocus
              value={roadmapDraft}
              onChange={(e) => setRoadmapDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submitAddRoadmap();
                if (e.key === "Escape") {
                  setRoadmapAdding(false);
                  setRoadmapDraft("");
                }
              }}
              placeholder="输入新里程碑，回车添加..."
              className="prism-input h-7 min-w-0 flex-1 px-2 text-xs"
            />
            <button
              type="button"
              onClick={() => void submitAddRoadmap()}
              aria-label="确认添加里程碑"
              className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md"
              style={{
                backgroundColor: "var(--prism-accent)",
                color: "var(--prism-accent-fg)",
              }}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-2.5 pb-2.5">
          {roadmapItems.length === 0 ? (
            <div
              className="px-2 py-4 text-center text-xs"
              style={{ color: "var(--prism-text-muted)" }}
            >
              暂无路线图条目，点右上角 + 新增
            </div>
          ) : visibleRoadmapItems.length === 0 ? (
            <div
              className="px-2 py-4 text-center text-xs"
              style={{ color: "var(--prism-text-muted)" }}
            >
              {roadmapTab === "pending"
                ? "暂无待完成里程碑，全部已达成"
                : "暂无已完成里程碑"}
            </div>
          ) : (
            <ul ref={roadmapListRef} className="m-0 flex list-none flex-col gap-1 p-0">
              {visibleRoadmapItems.map((item) => {
                const isEditing = roadmapEditIdx === item.lineIndex;
                return (
                  <li
                    key={item.lineIndex}
                    className="group flex items-start gap-1.5 rounded-md px-1.5 py-1 transition-colors hover:bg-[var(--prism-bg-hover)]"
                  >
                    {isEditing ? (
                      <div className="flex w-full items-center gap-1">
                        <input
                          type="text"
                          autoFocus
                          value={roadmapEditText}
                          onChange={(e) => setRoadmapEditText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void submitEditRoadmap();
                            if (e.key === "Escape") setRoadmapEditIdx(null);
                          }}
                          className="prism-input h-7 min-w-0 flex-1 px-2 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => void submitEditRoadmap()}
                          aria-label="保存修改"
                          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded"
                          style={{ color: "var(--prism-st-done-hex)" }}
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRoadmapEditIdx(null)}
                          aria-label="取消修改"
                          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded"
                          style={{ color: "var(--prism-text-muted)" }}
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void toggleCheckbox(
                              "roadmap",
                              item.lineIndex,
                              !item.checked
                            )
                          }
                          aria-label={item.checked ? "标为未完成" : "标为已完成"}
                          className="mt-0.5 shrink-0 cursor-pointer"
                        >
                          {item.checked ? (
                            <CheckSquare
                              className="h-3.5 w-3.5"
                              style={{ color: "var(--prism-st-done-hex)" }}
                              aria-hidden="true"
                            />
                          ) : (
                            <Square
                              className="h-3.5 w-3.5"
                              style={{ color: "var(--prism-text-muted)" }}
                              aria-hidden="true"
                            />
                          )}
                        </button>

                        <span
                          onDoubleClick={() => {
                            setRoadmapEditIdx(item.lineIndex);
                            setRoadmapEditChecked(item.checked);
                            setRoadmapEditText(item.text);
                          }}
                          title="双击修改"
                          className={`min-w-0 flex-1 cursor-text text-xs leading-snug ${
                            item.checked ? "line-through opacity-55" : ""
                          }`}
                          style={{ color: "var(--prism-text-primary)" }}
                        >
                          {item.text}
                        </span>

                        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <button
                            type="button"
                            onClick={() => {
                              setRoadmapEditIdx(item.lineIndex);
                              setRoadmapEditChecked(item.checked);
                              setRoadmapEditText(item.text);
                            }}
                            title="编辑"
                            aria-label="编辑里程碑"
                            className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded hover:opacity-90"
                            style={{ color: "var(--prism-text-muted)" }}
                          >
                            <Edit3 className="h-3 w-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void deleteMarkdownItem("roadmap", item.lineIndex)
                            }
                            title="删除"
                            aria-label="删除里程碑"
                            className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded hover:opacity-90"
                            style={{ color: "var(--prism-st-blocked-fg)" }}
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
          </>
        )}
      </section>

      {roadmapNextOpen &&
        renderResizeHandle(
          "roadmap",
          roadmapNextOpen,
          "调整路线图与待办模块高度"
        )}

      {/* 3. 外部对接待办 todos.md（支持收缩缩览 + 上下调高 + 增删改查 + 日期/关联节点选择器） */}
      <section
        ref={(el) => {
          sectionRefs.current.todos = el;
        }}
        className={`flex flex-col overflow-hidden ${
          todosCollapsed ? "shrink-0 border-b" : "min-h-0"
        }`}
        style={{
          borderColor: "var(--prism-border-default)",
          ...(todosCollapsed
            ? {}
            : {
                flexGrow: sidebarPrefs.weights.todos,
                flexShrink: 1,
                flexBasis: 0,
                minHeight: MIN_OPEN_SECTION_PX,
              }),
        }}
      >
        <div
          onClick={() => toggleSectionCollapsed("todos")}
          className={`flex shrink-0 cursor-pointer items-center justify-between gap-2 px-3 ${
            todosCollapsed ? "h-10" : "py-2"
          }`}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              aria-expanded={!todosCollapsed}
              aria-label={todosCollapsed ? "展开外部对接待办" : "收起外部对接待办"}
              onClick={(e) => {
                e.stopPropagation();
                toggleSectionCollapsed("todos");
              }}
              className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded transition-colors hover:bg-[var(--prism-bg-hover)]"
              style={{ color: "var(--prism-text-muted)" }}
            >
              <ChevronDown
                className="h-3.5 w-3.5 transition-transform duration-200"
                style={{
                  transform: todosCollapsed ? "rotate(-90deg)" : "rotate(0deg)",
                }}
                aria-hidden="true"
              />
            </button>
            <div
              className="flex min-w-0 items-center gap-1.5 text-xs font-semibold"
              style={{ color: "var(--prism-text-primary)" }}
            >
              <CalendarClock
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: "var(--prism-st-progress-hex)" }}
                aria-hidden="true"
              />
              <span className="truncate">
                {todosCollapsed ? "外部对接待办" : "外部对接待办 (todos.md)"}
              </span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono-heading text-[10px] font-medium"
              style={{
                backgroundColor: "var(--prism-st-progress-bg)",
                color: "var(--prism-st-progress-fg)",
              }}
            >
              {hasOverdueTodos && (
                <span
                  aria-label="含逾期事项"
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: "var(--prism-st-blocked-hex)" }}
                />
              )}
              <span>{openTodos} 待办</span>
            </span>
            {snapshot && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openAddTodo();
                }}
                title="新增外部对接待办"
                aria-label="新增外部对接待办"
                className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded border transition-colors hover:opacity-90"
                style={{
                  borderColor: "var(--prism-border-default)",
                  backgroundColor:
                    todoFormOpen && todoEditIdx === null
                      ? "var(--prism-accent-soft)"
                      : "var(--prism-bg-pill)",
                  color:
                    todoFormOpen && todoEditIdx === null
                      ? "var(--prism-accent-text)"
                      : "var(--prism-text-secondary)",
                }}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {!todosCollapsed && (
          <>
            <SegmentedFilterBar
          ariaLabel="待办事项分类筛选"
          active={todoTab}
          pendingLabel="未完成"
          pendingCount={pendingTodoItems.length}
          doneLabel="已完成"
          doneCount={doneTodoItems.length}
          onChange={setTodoTab}
        />

        {todoFormOpen && (
          <div
            className="mx-2.5 mb-2 flex flex-col gap-2 rounded-lg border p-2.5 text-xs"
            style={{
              borderColor: "var(--prism-accent-border)",
              backgroundColor: "var(--prism-bg-card)",
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") setTodoFormOpen(false);
            }}
          >
            <input
              type="text"
              autoFocus
              value={todoText}
              onChange={(e) => setTodoText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submitTodoForm();
              }}
              placeholder="例如：周五找财务张工核对口径..."
              className="prism-input h-7 px-2 text-xs"
            />
            <div className="flex flex-wrap items-center gap-1">
              <input
                type="date"
                value={todoDue}
                onChange={(e) => setTodoDue(e.target.value)}
                aria-label="截止日期"
                className="prism-input h-6 px-1.5 font-mono-heading text-[10.5px]"
              />
              <button
                type="button"
                onClick={() => setTodoDue(formatDateYmd(new Date()))}
                className="cursor-pointer rounded px-1.5 py-0.5 text-[10px]"
                style={{
                  backgroundColor: "var(--prism-bg-pill)",
                  color: "var(--prism-text-secondary)",
                }}
              >
                今天
              </button>
              <button
                type="button"
                onClick={() => {
                  const d = new Date();
                  d.setDate(d.getDate() + 1);
                  setTodoDue(formatDateYmd(d));
                }}
                className="cursor-pointer rounded px-1.5 py-0.5 text-[10px]"
                style={{
                  backgroundColor: "var(--prism-bg-pill)",
                  color: "var(--prism-text-secondary)",
                }}
              >
                明天
              </button>
              <button
                type="button"
                onClick={() => setTodoDue(getFridayDateStr())}
                className="cursor-pointer rounded px-1.5 py-0.5 text-[10px]"
                style={{
                  backgroundColor: "var(--prism-bg-pill)",
                  color: "var(--prism-text-secondary)",
                }}
              >
                本周五
              </button>
              {todoDue && (
                <button
                  type="button"
                  onClick={() => setTodoDue("")}
                  className="cursor-pointer rounded px-1 py-0.5 text-[10px]"
                  style={{ color: "var(--prism-text-muted)" }}
                >
                  清空
                </button>
              )}
            </div>
            <select
              value={todoNodeId}
              onChange={(e) => setTodoNodeId(e.target.value)}
              aria-label="关联画布节点"
              className="prism-input h-7 px-2 text-[11px]"
            >
              <option value="">不关联节点</option>
              {(snapshot?.nodes ?? []).map((n) => (
                <option key={n.id} value={n.id}>
                  @{n.id} · {n.title}
                </option>
              ))}
            </select>
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setTodoFormOpen(false)}
                className="h-6 cursor-pointer rounded border px-2 text-[11px]"
                style={{
                  borderColor: "var(--prism-border-default)",
                  color: "var(--prism-text-muted)",
                }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void submitTodoForm()}
                className="h-6 cursor-pointer rounded px-2.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: "var(--prism-accent)",
                  color: "var(--prism-accent-fg)",
                }}
              >
                {todoEditIdx !== null ? "保存" : "添加"}
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-2.5 pb-3">
          {todoItems.length === 0 ? (
            <div
              className="px-2 py-4 text-center text-xs"
              style={{ color: "var(--prism-text-muted)" }}
            >
              暂无待办项，点右上角 + 新增
            </div>
          ) : visibleTodoItems.length === 0 ? (
            <div
              className="px-2 py-4 text-center text-xs"
              style={{ color: "var(--prism-text-muted)" }}
            >
              {todoTab === "pending"
                ? "暂无未完成待办，轻松一会"
                : "暂无已完成待办"}
            </div>
          ) : (
            <ul ref={todoListRef} className="m-0 flex list-none flex-col gap-1.5 p-0">
              {visibleTodoItems.map((todo) => {
                const urgency = classifyDueUrgency(todo.dueDate, todo.checked);
                const linkedExists = Boolean(
                  todo.nodeId && nodeTitleMap.has(todo.nodeId)
                );
                const isSelectedTarget =
                  Boolean(todo.nodeId) && todo.nodeId === selectedNodeId;

                return (
                  <li
                    key={todo.lineIndex}
                    className="group rounded-lg border p-2 transition-colors duration-150"
                    style={{
                      borderColor: isSelectedTarget
                        ? "var(--prism-accent-border)"
                        : "var(--prism-border-subtle)",
                      backgroundColor: isSelectedTarget
                        ? "var(--prism-accent-soft)"
                        : "var(--prism-bg-card)",
                    }}
                  >
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void toggleCheckbox(
                            "todos",
                            todo.lineIndex,
                            !todo.checked
                          )
                        }
                        aria-label={todo.checked ? "标为未完成" : "标为已完成"}
                        className="mt-0.5 shrink-0 cursor-pointer"
                      >
                        {todo.checked ? (
                          <CheckSquare
                            className="h-3.5 w-3.5"
                            style={{ color: "var(--prism-st-done-hex)" }}
                            aria-hidden="true"
                          />
                        ) : (
                          <Square
                            className="h-3.5 w-3.5"
                            style={{ color: "var(--prism-text-muted)" }}
                            aria-hidden="true"
                          />
                        )}
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-1">
                          <p
                            className={`m-0 text-xs leading-snug ${
                              todo.checked ? "line-through opacity-55" : ""
                            }`}
                            style={{ color: "var(--prism-text-primary)" }}
                          >
                            {renderInlineCodeText(todo.text)}
                          </p>
                          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                            <button
                              type="button"
                              onClick={() => openEditTodo(todo)}
                              title="编辑待办"
                              aria-label="编辑待办"
                              className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded hover:opacity-90"
                              style={{ color: "var(--prism-text-muted)" }}
                            >
                              <Edit3 className="h-3 w-3" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void deleteMarkdownItem("todos", todo.lineIndex)
                              }
                              title="删除待办"
                              aria-label="删除待办"
                              className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded hover:opacity-90"
                              style={{ color: "var(--prism-st-blocked-fg)" }}
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        {(todo.dueDate || todo.nodeId) && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            {todo.dueDate && (
                              <span
                                className="rounded px-1.5 py-0.5 font-mono-heading text-[10px]"
                                style={{
                                  backgroundColor:
                                    urgency === "overdue"
                                      ? "var(--prism-st-blocked-bg)"
                                      : urgency === "today"
                                        ? "var(--prism-st-progress-bg)"
                                        : "var(--prism-bg-pill)",
                                  color:
                                    urgency === "overdue"
                                      ? "var(--prism-st-blocked-fg)"
                                      : urgency === "today"
                                        ? "var(--prism-st-progress-fg)"
                                        : "var(--prism-text-muted)",
                                }}
                              >
                                {urgency === "overdue"
                                  ? `已逾期 ${todo.dueDate}`
                                  : urgency === "today"
                                    ? `今日 ${todo.dueDate}`
                                    : todo.dueDate}
                              </span>
                            )}

                            {todo.nodeId && (
                              <button
                                type="button"
                                disabled={!linkedExists}
                                onClick={() =>
                                  todo.nodeId && void selectNode(todo.nodeId, true)
                                }
                                title={
                                  linkedExists
                                    ? `定位画布节点并弹出左侧详情：${nodeTitleMap.get(todo.nodeId)}`
                                    : `未找到节点 ${todo.nodeId}`
                                }
                                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-mono-heading text-[10px] transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                                style={{
                                  backgroundColor: linkedExists
                                    ? "var(--prism-accent-soft)"
                                    : "var(--prism-bg-pill)",
                                  color: linkedExists
                                    ? "var(--prism-accent-text)"
                                    : "var(--prism-text-muted)",
                                }}
                              >
                                <Crosshair
                                  className="h-2.5 w-2.5"
                                  aria-hidden="true"
                                />
                                <span>@{todo.nodeId}</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
          </>
        )}
      </section>
    </aside>
  );
}
