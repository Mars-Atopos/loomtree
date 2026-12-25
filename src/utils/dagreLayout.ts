import type {
  NodeStatus,
  Position,
  WorkflowNodeMeta,
  WorkspaceLayoutState,
  WorkspacePhase,
} from "@/types/schema";

export const NODE_CARD_WIDTH = 288;
export const NODE_CARD_HEIGHT = 128;
export const STEP_CARD_WIDTH = 276;
export const STEP_CARD_HEIGHT = 104;
export const STEP_OFFSET_X = 72;
export const STEP_GAP_X = 56;
export const STEP_GAP_Y = 12;

// L0 项目总览几何基准
export const HERO_CARD_WIDTH = 540;
export const HERO_CARD_HEIGHT = 192;
export const PHASE_CARD_WIDTH = 364;
export const PHASE_CARD_HEIGHT = 326;
export const GHOST_PHASE_WIDTH = 364;
export const GHOST_PHASE_HEIGHT = 104;
export const OVERVIEW_HERO_TOP_Y = 32;
export const OVERVIEW_RANK_GAP_Y = 64;
export const OVERVIEW_COL_GAP_X = 72;

export interface OverviewLayoutResult {
  heroPosition: Position;
  phasePositions: Record<string, Position>;
  edges: Array<{ source: string; target: string; fromHero: boolean }>;
  ghostPosition: Position;
  ghostSourceIds: string[];
}

// 纵向时间主线几何基准：单节点居中落在中轴线，并行节点对称分布在左右两侧
export const SPINE_CENTER_X = 520;
export const TIMELINE_TOP_Y = 44;
export const TIMELINE_RANK_GAP_Y = 76;
export const TIMELINE_PARALLEL_GAP_X = 112;

export interface ComputedGraphLayout {
  positions: Record<string, Position>;
}

export interface FoldedStepItem {
  node: WorkflowNodeMeta;
  hostId: string;
  immediateParentId: string;
  stepColumn: number;
  orderInCol: number;
  isMergedChild: boolean;
}

export interface StepSummary {
  total: number;
  mergedCount: number;
  statuses: NodeStatus[];
}

export interface TreeHierarchyInfo {
  depthMap: Record<string, number>;
  mergedIntoHost: Record<string, string>;
  frameworkNodeIds: Set<string>;
  foldedHostOf: Record<string, string>;
  stepsByHost: Record<string, FoldedStepItem[]>;
  stepSummaryByHost: Record<string, StepSummary>;
  nestedStepCountByStep: Record<string, number>;
}

export interface StepOverlayLayout {
  position: Position;
  originDx: number;
  originDy: number;
  column: number;
  orderInCol: number;
  index: number;
  hostId: string;
  immediateParentId: string;
  isMergedChild: boolean;
}

export interface ExpandedStepOverlayResult {
  stepLayouts: Record<string, StepOverlayLayout>;
  frameworkShifts: Record<string, number>;
  popupBoundsByHost: Record<
    string,
    { x: number; y: number; width: number; height: number }
  >;
}

function compareNodeIdNatural(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

function compareTimelineSiblings(a: WorkflowNodeMeta, b: WorkflowNodeMeta): number {
  const ta = Date.parse(a.createdAt || "");
  const tb = Date.parse(b.createdAt || "");
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
    return ta - tb;
  }
  return compareNodeIdNatural(a.id, b.id);
}

/**
 * 解析大框架节点的「时间主线前置节点」：
 * - 优先使用显式 upstreamIds 中属于大框架的节点，准确体现业务执行先后顺序；
 * - 若无框架内 upstreamIds，再回退到框架内 parentId；
 * - 都没有则视为时间线起点层（Rank 0）。
 */
export function getFrameworkFlowPredecessors(
  node: WorkflowNodeMeta,
  frameworkIds: Set<string>
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const up of node.upstreamIds ?? []) {
    if (up && up !== node.id && frameworkIds.has(up) && !seen.has(up)) {
      seen.add(up);
      result.push(up);
    }
  }
  if (result.length > 0) return result;

  if (node.parentId && node.parentId !== node.id && frameworkIds.has(node.parentId)) {
    return [node.parentId];
  }
  return [];
}

/**
 * 拆解工作流树层级：
 * - depth 0（顶层父节点）与 depth 1（一级子节点）且未被并入他处的节点，构成常态「大框架」；
 * - depth >= 2（孙子及更下层节点）以及被并入 `mergedChildIds` 的节点，全部收进对应大框架宿主节点内。
 */
export function analyzeTreeHierarchy(
  nodes: WorkflowNodeMeta[],
  options?: { foldFromDepth?: number }
): TreeHierarchyInfo {
  const foldFromDepth = options?.foldFromDepth ?? 2;
  const maxFrameworkDepth = Math.max(0, foldFromDepth - 1);
  const nodeMap = new Map<string, WorkflowNodeMeta>();
  for (const n of nodes) nodeMap.set(n.id, n);

  // 1. 记录 mergedChildIds 直接归属
  const mergedIntoHost: Record<string, string> = {};
  for (const n of nodes) {
    if (!n.mergedChildIds || n.mergedChildIds.length === 0) continue;
    for (const cid of n.mergedChildIds) {
      if (cid !== n.id && nodeMap.has(cid) && !mergedIntoHost[cid]) {
        mergedIntoHost[cid] = n.id;
      }
    }
  }

  // 2. 计算逻辑深度（带 visited 防环）
  const depthMap: Record<string, number> = {};
  const computeDepth = (id: string, stack = new Set<string>()): number => {
    if (depthMap[id] !== undefined) return depthMap[id];
    const node = nodeMap.get(id);
    if (!node || !node.parentId || !nodeMap.has(node.parentId) || stack.has(id)) {
      depthMap[id] = 0;
      return 0;
    }
    stack.add(id);
    const parentDepth = computeDepth(node.parentId, stack);
    stack.delete(id);
    depthMap[id] = parentDepth + 1;
    return depthMap[id];
  };
  for (const n of nodes) {
    computeDepth(n.id);
  }

  // 3. 判定大框架节点集合
  const frameworkNodeIds = new Set<string>();
  for (const n of nodes) {
    const isMerged = Boolean(mergedIntoHost[n.id]);
    if (!isMerged && (depthMap[n.id] ?? 0) <= maxFrameworkDepth) {
      frameworkNodeIds.add(n.id);
    }
  }
  if (frameworkNodeIds.size === 0 && nodes.length > 0) {
    for (const n of nodes) frameworkNodeIds.add(n.id);
  }

  // 4. 找到每个折叠节点对应的直接父级与最终大框架宿主
  const immediateParentOf: Record<string, string> = {};
  for (const n of nodes) {
    if (frameworkNodeIds.has(n.id)) continue;
    if (mergedIntoHost[n.id]) {
      immediateParentOf[n.id] = mergedIntoHost[n.id];
    } else if (n.parentId && nodeMap.has(n.parentId) && n.parentId !== n.id) {
      immediateParentOf[n.id] = n.parentId;
    }
  }

  const foldedHostOf: Record<string, string> = {};
  const stepColumnOf: Record<string, number> = {};

  const resolveHost = (
    id: string,
    stack = new Set<string>()
  ): { host: string; col: number } | null => {
    if (frameworkNodeIds.has(id)) return { host: id, col: -1 };
    const parentId = immediateParentOf[id];
    if (!parentId || !nodeMap.has(parentId) || stack.has(id)) return null;
    stack.add(id);
    const upper = resolveHost(parentId, stack);
    stack.delete(id);
    if (!upper) return null;
    return { host: upper.host, col: upper.col + 1 };
  };

  for (const n of nodes) {
    if (frameworkNodeIds.has(n.id)) continue;
    const resolved = resolveHost(n.id);
    if (resolved) {
      foldedHostOf[n.id] = resolved.host;
      stepColumnOf[n.id] = resolved.col;
    } else {
      frameworkNodeIds.add(n.id);
    }
  }

  // 5. 按宿主聚合并按列与自然 ID 排序
  const stepsByHost: Record<string, FoldedStepItem[]> = {};
  const stepSummaryByHost: Record<string, StepSummary> = {};

  const bucketsByHost: Record<string, Map<number, WorkflowNodeMeta[]>> = {};
  for (const n of nodes) {
    const hostId = foldedHostOf[n.id];
    if (!hostId) continue;
    const col = stepColumnOf[n.id] ?? 0;
    if (!bucketsByHost[hostId]) bucketsByHost[hostId] = new Map();
    const list = bucketsByHost[hostId].get(col) ?? [];
    list.push(n);
    bucketsByHost[hostId].set(col, list);
  }

  for (const [hostId, colMap] of Object.entries(bucketsByHost)) {
    const sortedCols = Array.from(colMap.keys()).sort((a, b) => a - b);
    const items: FoldedStepItem[] = [];
    let mergedCount = 0;

    for (const col of sortedCols) {
      const colNodes = (colMap.get(col) ?? []).slice().sort((a, b) => {
        const aMerged = mergedIntoHost[a.id] ? 0 : 1;
        const bMerged = mergedIntoHost[b.id] ? 0 : 1;
        if (aMerged !== bMerged) return aMerged - bMerged;
        return compareNodeIdNatural(a.id, b.id);
      });

      colNodes.forEach((node, orderInCol) => {
        const isMergedChild = Boolean(mergedIntoHost[node.id]);
        if (isMergedChild) mergedCount += 1;
        items.push({
          node,
          hostId,
          immediateParentId: immediateParentOf[node.id] ?? hostId,
          stepColumn: col,
          orderInCol,
          isMergedChild,
        });
      });
    }

    stepsByHost[hostId] = items;
    stepSummaryByHost[hostId] = {
      total: items.length,
      mergedCount,
      statuses: items.slice(0, 5).map((item) => item.node.status),
    };
  }

  // 统计每个折叠步骤内部合并/嵌套收纳的直接子步骤数量
  const nestedStepCountByStep: Record<string, number> = {};
  for (const items of Object.values(stepsByHost)) {
    for (const item of items) {
      if (item.stepColumn >= 1) {
        nestedStepCountByStep[item.immediateParentId] =
          (nestedStepCountByStep[item.immediateParentId] ?? 0) + 1;
      }
    }
  }

  return {
    depthMap,
    mergedIntoHost,
    frameworkNodeIds,
    foldedHostOf,
    stepsByHost,
    stepSummaryByHost,
    nestedStepCountByStep,
  };
}

/**
 * 纵向时间主线 + 并行左右严格对称布局：
 * - 依据大框架前置依赖（upstreamIds 优先，其次 parentId）计算时间层 Rank（最长路径深度）；
 * - 单节点层居中落在主干纵轴 SPINE_CENTER_X 上，呈现清晰的自上而下线性推进顺序；
 * - 并行 2 节点（及以上）层水平齐平，严格对称分布在主干轴线的左右两侧；
 * - 若旧缓存 layoutDirection !== "TB_TIMELINE"，自动按新时间主线重排一次。
 */
export function computeGraphLayout(
  nodes: WorkflowNodeMeta[],
  savedLayout: WorkspaceLayoutState,
  ignoreSaved = false,
  options?: { foldFromDepth?: number }
): ComputedGraphLayout {
  const hierarchy = analyzeTreeHierarchy(nodes, options);
  const frameworkNodes = nodes.filter((n) => hierarchy.frameworkNodeIds.has(n.id));
  const frameworkIds = hierarchy.frameworkNodeIds;
  const fwById = new Map<string, WorkflowNodeMeta>();
  for (const n of frameworkNodes) fwById.set(n.id, n);

  const predsById = new Map<string, string[]>();
  for (const n of frameworkNodes) {
    predsById.set(n.id, getFrameworkFlowPredecessors(n, frameworkIds));
  }

  // 最长前置路径深度（带 visiting 防环），保证每个节点均严格排在所有前置步骤下方
  const rankMap = new Map<string, number>();
  const computeRank = (id: string, visiting = new Set<string>()): number => {
    const cached = rankMap.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;

    visiting.add(id);
    const preds = predsById.get(id) ?? [];
    let maxPredRank = -1;
    for (const p of preds) {
      if (!fwById.has(p) || visiting.has(p)) continue;
      maxPredRank = Math.max(maxPredRank, computeRank(p, visiting));
    }
    visiting.delete(id);

    const rank = maxPredRank + 1;
    rankMap.set(id, rank);
    return rank;
  };

  for (const n of frameworkNodes) {
    computeRank(n.id);
  }

  const ranks = new Map<number, WorkflowNodeMeta[]>();
  for (const n of frameworkNodes) {
    const r = rankMap.get(n.id) ?? 0;
    const list = ranks.get(r) ?? [];
    list.push(n);
    ranks.set(r, list);
  }

  const autoPositions: Record<string, Position> = {};
  const sortedRanks = Array.from(ranks.keys()).sort((a, b) => a - b);

  for (const rank of sortedRanks) {
    const row = (ranks.get(rank) ?? []).slice().sort(compareTimelineSiblings);
    const y = Math.round(
      TIMELINE_TOP_Y + rank * (NODE_CARD_HEIGHT + TIMELINE_RANK_GAP_Y)
    );

    if (row.length === 1) {
      autoPositions[row[0].id] = {
        x: Math.round(SPINE_CENTER_X - NODE_CARD_WIDTH / 2),
        y,
      };
    } else if (row.length === 2) {
      autoPositions[row[0].id] = {
        x: Math.round(
          SPINE_CENTER_X - TIMELINE_PARALLEL_GAP_X / 2 - NODE_CARD_WIDTH
        ),
        y,
      };
      autoPositions[row[1].id] = {
        x: Math.round(SPINE_CENTER_X + TIMELINE_PARALLEL_GAP_X / 2),
        y,
      };
    } else {
      const totalW =
        row.length * NODE_CARD_WIDTH +
        (row.length - 1) * TIMELINE_PARALLEL_GAP_X;
      const startX = SPINE_CENTER_X - totalW / 2;
      row.forEach((node, idx) => {
        autoPositions[node.id] = {
          x: Math.round(startX + idx * (NODE_CARD_WIDTH + TIMELINE_PARALLEL_GAP_X)),
          y,
        };
      });
    }
  }

  const shouldIgnoreSaved =
    ignoreSaved || savedLayout.layoutDirection !== "TB_TIMELINE";

  const positions: Record<string, Position> = {};
  for (const node of frameworkNodes) {
    const savedPos = savedLayout.nodes[node.id]?.position;
    if (
      !shouldIgnoreSaved &&
      savedPos &&
      Number.isFinite(savedPos.x) &&
      Number.isFinite(savedPos.y)
    ) {
      positions[node.id] = { x: savedPos.x, y: savedPos.y };
      continue;
    }
    positions[node.id] = autoPositions[node.id] ?? { x: 0, y: 0 };
  }

  // 收起步骤节点写入宿主右侧兜底坐标（实际弹出由 computeExpandedStepOverlay 动态计算）
  for (const node of nodes) {
    if (positions[node.id]) continue;
    const hostId = hierarchy.foldedHostOf[node.id];
    const hostPos = hostId ? positions[hostId] : undefined;
    positions[node.id] = hostPos
      ? { x: hostPos.x + NODE_CARD_WIDTH + STEP_OFFSET_X, y: hostPos.y }
      : { x: 0, y: 0 };
  }

  return { positions };
}

/**
 * 计算当前展开宿主右侧弹出的步骤节点坐标、弹簧起点相对偏移与右侧框架节点平滑避让偏移。
 */
export function computeExpandedStepOverlay(
  frameworkPositions: Record<string, Position>,
  hierarchy: TreeHierarchyInfo,
  expandedHostIds: string[],
  expandedNestedStepIds: string[] = []
): ExpandedStepOverlayResult {
  const stepLayouts: Record<string, StepOverlayLayout> = {};
  const frameworkShifts: Record<string, number> = {};
  const popupBoundsByHost: Record<
    string,
    { x: number; y: number; width: number; height: number }
  > = {};

  if (expandedHostIds.length === 0) {
    return { stepLayouts, frameworkShifts, popupBoundsByHost };
  }

  const expandedNestedSet = new Set(expandedNestedStepIds);

  for (const hostId of expandedHostIds) {
    const items = hierarchy.stepsByHost[hostId];
    const hostPos = frameworkPositions[hostId];
    if (!items || items.length === 0 || !hostPos) continue;

    // 仅展开直接步骤（stepColumn === 0），更深层合并步骤默认收在宿主步骤卡片内按需展开
    const visibleItemById = new Map<string, FoldedStepItem>();
    const colGroups = new Map<number, FoldedStepItem[]>();
    const sortedByCol = items.slice().sort((a, b) => a.stepColumn - b.stepColumn);
    for (const item of sortedByCol) {
      if (item.stepColumn === 0) {
        visibleItemById.set(item.node.id, item);
        const list = colGroups.get(0) ?? [];
        list.push(item);
        colGroups.set(0, list);
      } else if (
        visibleItemById.has(item.immediateParentId) &&
        expandedNestedSet.has(item.immediateParentId)
      ) {
        visibleItemById.set(item.node.id, item);
        const list = colGroups.get(item.stepColumn) ?? [];
        list.push(item);
        colGroups.set(item.stepColumn, list);
      }
    }

    const anchorRightX = hostPos.x + NODE_CARD_WIDTH;
    const anchorCenterY = hostPos.y + NODE_CARD_HEIGHT / 2;

    const sortedCols = Array.from(colGroups.keys()).sort((a, b) => a - b);
    let maxRight = anchorRightX;
    let minTop = anchorCenterY;
    let maxBottom = anchorCenterY;
    let globalIdx = 0;

    for (const col of sortedCols) {
      const group = colGroups.get(col) ?? [];
      const colHeight =
        group.length * STEP_CARD_HEIGHT +
        Math.max(0, group.length - 1) * STEP_GAP_Y;
      const rawStartY = Math.round(anchorCenterY - colHeight / 2);
      // 3 步以内尽量贴近宿主同层避免触碰上层中轴节点；长列表允许向上借用右侧留白避开下方连线
      const upperLimit = group.length >= 4 ? TIMELINE_TOP_Y : Math.max(TIMELINE_TOP_Y, hostPos.y - 40);
      const startY = Math.max(upperLimit, rawStartY);
      const colX = Math.round(
        anchorRightX + STEP_OFFSET_X + col * (STEP_CARD_WIDTH + STEP_GAP_X)
      );

      group.forEach((item, orderInCol) => {
        const y = startY + orderInCol * (STEP_CARD_HEIGHT + STEP_GAP_Y);
        const cardCenterY = y + STEP_CARD_HEIGHT / 2;
        stepLayouts[item.node.id] = {
          position: { x: colX, y },
          originDx: anchorRightX - colX,
          originDy: anchorCenterY - cardCenterY,
          column: col,
          orderInCol,
          index: globalIdx,
          hostId,
          immediateParentId: item.immediateParentId,
          isMergedChild: item.isMergedChild,
        };
        globalIdx += 1;
        minTop = Math.min(minTop, y);
        maxBottom = Math.max(maxBottom, y + STEP_CARD_HEIGHT);
      });

      maxRight = Math.max(maxRight, colX + STEP_CARD_WIDTH);
    }

    const popupLeft = anchorRightX + 12;
    const popupRight = maxRight;
    const popupTop = minTop - 4;
    const popupBottom = maxBottom + 4;

    popupBoundsByHost[hostId] = {
      x: anchorRightX + STEP_OFFSET_X - 16,
      y: minTop - 16,
      width: maxRight - (anchorRightX + STEP_OFFSET_X) + 32,
      height: maxBottom - minTop + 32,
    };

    // 右侧框架节点自动避让：仅推开真正与步骤卡片重叠的同行/偏右节点，不推偏上层中轴节点
    const safeGap = 52;
    for (const otherId of hierarchy.frameworkNodeIds) {
      if (otherId === hostId) continue;
      const otherPos = frameworkPositions[otherId];
      if (!otherPos) continue;
      if (otherPos.x <= hostPos.x + 24) continue;
      if (otherPos.y + NODE_CARD_HEIGHT <= hostPos.y + 8) continue;
      const otherTop = otherPos.y;
      const otherBottom = otherPos.y + NODE_CARD_HEIGHT;
      const overlapsY = otherBottom >= popupTop && otherTop <= popupBottom;
      if (
        overlapsY &&
        otherPos.x < popupRight + safeGap &&
        otherPos.x + NODE_CARD_WIDTH > popupLeft
      ) {
        const pushX = Math.round(popupRight + safeGap - otherPos.x);
        frameworkShifts[otherId] = Math.max(frameworkShifts[otherId] ?? 0, pushX);
      }
    }
  }

  return { stepLayouts, frameworkShifts, popupBoundsByHost };
}

/**
 * 计算 L0 项目总览层布局：
 * - 顶部居中放置项目主题 Hero 主卡；
 * - 下方按 upstreamPhaseIds 计算拓扑层 Rank，同层按 order 从左到右对称居中排列。
 */
export function computeOverviewLayout(
  phases: WorkspacePhase[]
): OverviewLayoutResult {
  const heroPosition: Position = {
    x: Math.round(SPINE_CENTER_X - HERO_CARD_WIDTH / 2),
    y: OVERVIEW_HERO_TOP_Y,
  };

  if (phases.length === 0) {
    return {
      heroPosition,
      phasePositions: {},
      edges: [],
      ghostPosition: {
        x: Math.round(SPINE_CENTER_X - GHOST_PHASE_WIDTH / 2),
        y: OVERVIEW_HERO_TOP_Y + HERO_CARD_HEIGHT + OVERVIEW_RANK_GAP_Y,
      },
      ghostSourceIds: ["__hero__"],
    };
  }

  const phaseIds = new Set(phases.map((p) => p.id));
  const phaseById = new Map<string, WorkspacePhase>();
  for (const p of phases) phaseById.set(p.id, p);

  const validPreds = new Map<string, string[]>();
  for (const p of phases) {
    const preds = (p.upstreamPhaseIds ?? []).filter(
      (id) => id && id !== p.id && phaseIds.has(id)
    );
    validPreds.set(p.id, Array.from(new Set(preds)));
  }

  const rankMap = new Map<string, number>();
  const getRank = (id: string, visiting = new Set<string>()): number => {
    const cached = rankMap.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let maxPred = -1;
    for (const predId of validPreds.get(id) ?? []) {
      if (!phaseById.has(predId) || visiting.has(predId)) continue;
      maxPred = Math.max(maxPred, getRank(predId, visiting));
    }
    visiting.delete(id);
    const rank = maxPred + 1;
    rankMap.set(id, rank);
    return rank;
  };

  for (const p of phases) getRank(p.id);

  const ranks = new Map<number, WorkspacePhase[]>();
  for (const p of phases) {
    const r = rankMap.get(p.id) ?? 0;
    const list = ranks.get(r) ?? [];
    list.push(p);
    ranks.set(r, list);
  }

  const phasePositions: Record<string, Position> = {};
  const firstRowY = OVERVIEW_HERO_TOP_Y + HERO_CARD_HEIGHT + OVERVIEW_RANK_GAP_Y;
  const sortedRanks = Array.from(ranks.keys()).sort((a, b) => a - b);

  for (const rank of sortedRanks) {
    const row = (ranks.get(rank) ?? []).slice().sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order;
      return compareNodeIdNatural(a.id, b.id);
    });
    const y = Math.round(
      firstRowY + rank * (PHASE_CARD_HEIGHT + OVERVIEW_RANK_GAP_Y)
    );
    const totalW =
      row.length * PHASE_CARD_WIDTH +
      Math.max(0, row.length - 1) * OVERVIEW_COL_GAP_X;
    const startX = SPINE_CENTER_X - totalW / 2;
    row.forEach((p, idx) => {
      phasePositions[p.id] = {
        x: Math.round(startX + idx * (PHASE_CARD_WIDTH + OVERVIEW_COL_GAP_X)),
        y,
      };
    });
  }

  const edges: OverviewLayoutResult["edges"] = [];
  for (const p of phases) {
    const preds = validPreds.get(p.id) ?? [];
    if (preds.length === 0) {
      edges.push({ source: "__hero__", target: p.id, fromHero: true });
    } else {
      for (const predId of preds) {
        edges.push({ source: predId, target: p.id, fromHero: false });
      }
    }
  }

  const lastRank = sortedRanks[sortedRanks.length - 1];
  const lastRow = ranks.get(lastRank) ?? [];
  const lastRowY =
    firstRowY + lastRank * (PHASE_CARD_HEIGHT + OVERVIEW_RANK_GAP_Y);
  const ghostPosition: Position = {
    x: Math.round(SPINE_CENTER_X - GHOST_PHASE_WIDTH / 2),
    y: Math.round(lastRowY + PHASE_CARD_HEIGHT + OVERVIEW_RANK_GAP_Y),
  };
  const ghostSourceIds = lastRow.map((p) => p.id);

  return { heroPosition, phasePositions, edges, ghostPosition, ghostSourceIds };
}
