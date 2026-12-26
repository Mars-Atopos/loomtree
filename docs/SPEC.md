# LoomTree (暂定名) — 渐进式复合图个人工作流桌面端架构与开发规范

> **文档用途**：本文档为开源桌面端工作流工具的**主设计规范（Master Specification）**，指导工程初始化、核心模块开发与迭代调优。
> **核心理念**：`Local-First`（本地文件夹即事实源） + `Git-Merge 语义的渐进式复合图` + `双层解耦插件架构`。
> **版本记录**：v1.2（新增 §6.5 画布连线悬停浮标与主标题提炼规范：悬停浮标仅展示起终点简短主标题，不夹带说明与简介文字）。
> v1.1（基于初始草案完成工程评审修订：业务元数据与画布视图态分离、原子写入与监听容错、产物目录自动发现、`todos.md` 机器解析格式、6 态口径统一、ORCA CLI 对接与本地 Bridge 鉴权）。

---

## 1. 产品定位与核心设计思路

### 1.1 解决的核心痛点
1. **逻辑链路庞杂易遗忘**：在数据开发（多部门数据表关联、口径对齐、SQL 调试）与 Agent 研发等高复杂度任务中，分支极多，容易遗忘“拉取过哪些表”“验证过哪些假设”“当前项目推进到哪一层”。
2. **传统思维导图维护崩溃**：前期画大树成本太高，后期改不动；且纯树形结构无法表达“多前置任务收敛合并”。
3. **过程与资产混杂**：执行过程（找谁对接、排查空值）需要完结后折叠降噪，但沉淀出的静态资产（表字段映射关系、口径定义、有效 SQL）需要常驻置顶、随时可查。
4. **深层上下文失忆**：节点增多后，AI 容易丢失全局目标或被无关细节淹没。
5. **工具割裂**：日常干活在外部工具（如 ORCA 聊天与 Bot 协作）中，结果需要低摩擦同步到进度与知识画布中。

### 1.2 核心交互范式（四大支柱）
* **规划是线性的，画布是“干出来”的**：接到需求先由 Agent 生成粗略的线性路线图（Markdown 清单）；每实际推进一个步骤，才在画布上长出真实节点，拒绝前期过度画图。
* **拖拽合并即提交（Merge Commit & Roll-up）**：同属一个父节点的多个子步骤完成后，通过**框选或拖拽合并**归档进父节点。合并时触发 Agent **结论蒸馏**，生成简明摘要挂载在父节点上；双击已合并的绿色父节点，可原地展开回溯所有历史子分支、Markdown 笔记与 SQL 产物。
* **确定性路径上下文（Deterministic Path Context）**：V1 放弃重型 Graph RAG，直接利用画布本身的拓扑结构组装上下文（`全局主干目标 + 祖先节点蒸馏摘要 + 同级兄弟节点产出 + 按需 SQLite FTS5 局部检索`）。
* **过程归档，资产钉选（Pin to Knowledge Board）**：分支完结时，支持将关键数据结论（如数据表关系字典）一键钉选至项目级全局知识板，避免随分支折叠而被埋没。

---

## 2. 项目全链路思维导图

```mermaid
mindmap
  root((LoomTree<br/>个人工作流桌面端))
    核心交互模型
      左栏: 规划与待办
        Agent 初始粗略路线图
        时间敏感对接待办(谁/何时/关联节点)
      中栏: 渐进式复合画布
        主干推进与动态分叉
        6态节点(5种活跃色标+证伪折叠态)
        子分支拖拽合并(Merge Commit)
        双击原地展开历史分支
      右栏: 详情与资产沉淀
        Markdown 链路文档预览/编辑
        SQL 脚本与召回结果表格预览
        全局知识板(Pin 数据字典/核心结论)
    底层技术架构
      Tauri v2 (Rust 内核)
        File Watcher (notify) 防抖监听与自写回环抑制
        SQLite + FTS5 (bundled) 本地拓扑与全文索引
        Local RPC / MCP / WebSocket Bridge (含 Token 鉴权)
      React + TS (前端画布)
        React Flow v12 (复合节点/拖拽碰撞)
        Zustand + Immer (画布与待办双向状态同步)
        CodeMirror 6 (SQL/代码) + Markdown/CSV 渲染
    数据与存储规范
      Local-First 本地文件夹即数据库
        workspace.json (项目元信息与全局目标)
        nodes/ (节点目录: meta.yaml 业务元数据 + 自动发现产物)
        todos.md (结构化外部对接与时间待办)
        knowledge_board.md (钉选的全局数据字典)
        .loomtree/ (layout.json 视图坐标 + index.db 缓存索引)
    开源插件与 ORCA 生态
      前端 UI 插件 (受信任本地 TS/JS 插件)
        自定义节点卡片 / 结果渲染器 / 右键菜单
      后端协议插件 (WebSocket JSON-RPC / MCP)
        ORCA Bridge (直接桥接本机 orca CLI)
        未来扩展: Claude Code / Cursor / 数据库直连
```

---

## 3. 系统整体分层架构

```mermaid
flowchart TB
    subgraph UI["表现与交互层 (React + TypeScript + TailwindCSS v4)"]
        direction LR
        LeftPane["左侧: 路线图 & 对接待办栏"]
        Canvas["中间: React Flow 复合画布<br/>(拖拽合并 / 展开折叠 / 6态色标)"]
        RightPane["右侧: 节点详情 (MD/SQL/CSV 预览)<br/>& 全局数据字典板"]
        UIPluginHost["UI 插件宿主 (受信任本地插件加载)"]
    end

    subgraph State["前端状态与业务逻辑层 (TypeScript)"]
        Zustand["Zustand Store (图拓扑 / 选中态 / 待办)"]
        BackendClient["BackendAdapter (Tauri IPC 封装)"]
        ContextEngine["确定性路径上下文组装器"]
        MergeLogic["分支合并与摘要蒸馏调度器"]
    end

    subgraph Core["桌面端本地内核层 (Tauri v2 / Rust 胶水层)"]
        direction LR
        IPC["Tauri Commands & Events (IPC)"]
        Watcher["File Watcher (notify + 防抖/自写忽略)"]
        DB["SQLite + FTS5 (rusqlite bundled)"]
        BridgeMgr["外部进程与协议管理器<br/>(WS JSON-RPC + Token 鉴权 / MCP)"]
    end

    subgraph Storage["事实源 (Local-First 共享工作区文件夹)"]
        FS[("本地项目目录<br/>Markdown / SQL / YAML / CSV<br/>+ .loomtree/layout.json")]
    end

    subgraph External["外部生态与后端插件 (独立进程，语言无关)"]
        ORCA["ORCA Bridge Adapter<br/>(封装本机 orca CLI / Bot 联动)"]
        OtherPlugins["社区插件 (Python / Node / Go)<br/>数据库连接器 / 其他 Agent 适配器"]
    end

    UI <--> State
    State <--> IPC
    IPC <--> Watcher
    IPC <--> DB
    IPC <--> BridgeMgr
    Watcher <--> FS
    DB -.-> FS
    BridgeMgr <--> ORCA
    BridgeMgr <--> OtherPlugins
    ORCA <--> FS
```

---

## 4. 技术栈选型与职责边界

### 4.1 明确的技术栈清单

| 层级 | 推荐选型 | 选型理由 |
| :--- | :--- | :--- |
| **桌面端框架** | **Tauri v2** (Rust 2021+) | 包体小、待机内存低、原生文件监听与 SQLite 性能佳。 |
| **前端框架** | **React 18+ / TypeScript 5+ / Vite** | 生态成熟，适合复杂画布与未来社区扩展 UI 插件。 |
| **核心画布引擎** | **@xyflow/react (React Flow v12)** | 原生支持复合分组节点（Sub-flows）、自定义节点卡片、视口虚拟化与拖拽碰撞检测。 |
| **自动排版** | **@dagrejs/dagre** | 轻量稳定的有向图层次布局，用于初始排版与 Group 展开重排。 |
| **状态管理** | **Zustand + Immer** | 与 React Flow 契合，便于画布与左右侧栏双向联动。 |
| **代码与文本组件** | **CodeMirror 6** + **react-markdown (remark-gfm)** | 轻量支持 SQL 语法高亮、折叠、Markdown 表格及扩展 CSV 表格渲染。 |
| **样式方案** | **Tailwind CSS v4 (`@tailwindcss/vite`)** + 轻量 Radix UI 原语 + `lucide-react` | 暗色/亮色设计 Token 集中管理，避免不必要的重型组件库依赖。 |
| **本地数据库** | **rusqlite (`features = ["bundled"]`)** | Phase 2 启用，内嵌 SQLite3 + FTS5，避免 Windows 缺失系统库依赖。 |
| **YAML 序列化** | **serde_yaml_ng** (Rust 活跃维护分支) | 替代已归档的 `serde_yaml`。 |
| **文件监听** | **notify (Rust crate)** | 跨平台系统级文件系统事件监听，搭配 200ms 路径防抖与自写哈希过滤。 |

### 4.2 Rust 端与 TypeScript 端的严格边界
* **Rust 端（只写胶水与重 IO，控制在 800-1500 行内）**：
  1. 扫描与读写本地工作区文件（`workspace.json`、`nodes/*/meta.yaml`、产物文件、`roadmap.md`、`todos.md`、`knowledge_board.md`、`.loomtree/layout.json`）。
  2. 所有写操作采用**原子写入**（写临时文件后 `rename`），防止半写状态被外部或自身读到。
  3. 运行 `notify` 文件监听器，执行 200ms 路径级防抖，忽略本进程近期写入导致的事件回环，再通过 Tauri Event 推送给前端。
  4. Phase 2 维护 `.loomtree/index.db`（SQLite + FTS5），提供全文检索 Command。
  5. Phase 3 运行带随机 Token 鉴权的本地 WebSocket Server 及外部插件子进程生命周期管理。
* **TypeScript 端（承载 90% 业务逻辑）**：
  1. 复合图自动排版、拖拽合并碰撞判定、展开/折叠视图转换与局部坐标计算。
  2. 节点状态机流转、侧边待办结构化解析与双向跳转绑定。
  3. 确定性路径上下文组装与摘要蒸馏编排。
  4. 受信任本地前端插件的动态加载。

---

## 5. 本地共享目录规范（Workspace File Protocol）

为了避免画布拖拽视图态与外部 Agent 写业务状态产生并发覆盖，**业务事实与画布视图态严格分层存储**：

```text
my-data-agent-project/                 # 项目根目录（与 ORCA 共享的文件夹）
├── workspace.json                     # 项目级配置：名称、主干目标、全局锚点(<=300字)
├── roadmap.md                         # 左侧栏上半区：初始线性路线图（标准 Markdown Checklist）
├── todos.md                           # 左侧栏下半区：时间敏感的外部对接待办（支持 @node_id 与 due:YYYY-MM-DD）
├── knowledge_board.md                 # 右侧栏全局板：从各分支 Pin 出来的核心事实（数据字典/口径）
├── nodes/                             # 所有工作流节点的实体目录
│   ├── node_root_001/                 # 主干节点目录
│   │   ├── meta.yaml                  # 仅存业务元数据（不含 x/y 坐标与 UI 展开态）
│   │   └── summary.md                 # 合并后蒸馏出的核心结论文档
│   ├── node_step_002/                 # 子分支节点
│   │   ├── meta.yaml
│   │   ├── analysis.md                # 自动发现的 Markdown 链路文档
│   │   ├── query_orders.sql           # 自动发现的 SQL 脚本
│   │   └── recall_result.csv          # 自动发现的召回结果表
│   └── node_step_003/
│       ├── meta.yaml
│       └── finance_rules.md
└── .loomtree/                         # 隐藏目录（加入 .gitignore，纯本地状态/缓存，可安全丢弃重建）
    ├── layout.json                    # 节点坐标 (x,y)、Group 展开态 (isExpanded)、画布视口 (viewport)
    ├── index.db                       # Phase 2: SQLite 拓扑缓存与 FTS5 全文索引
    ├── bridge.lock                    # Phase 3: 本地 WS Bridge 端口与随机鉴权 Token
    └── plugin_state.json              # Phase 4: 插件启用与授权状态
```

### 5.1 产物发现策略（自动扫描为主）
* 扫描 `nodes/{node_id}/` 时，后端自动收集目录内除 `meta.yaml` 和隐藏文件（`.` 开头）以外的所有常规文件，按扩展名推断类型：
  * `.md` / `.markdown` -> `markdown`
  * `.sql` -> `sql`
  * `.csv` / `.tsv` -> `data_table`
  * `.json` / `.yaml` / `.yml` / `.py` / `.ts` / `.tsx` / `.js` / `.rs` / `.sh` -> `code`
  * 其他 -> `other`
* `meta.yaml` 中的 `artifacts` 字段为**可选项**，仅用于补充人工描述（`description`）或自定义排序，即使外部 Bot 直接新建 `.sql` 而未改写 `artifacts` 列表，桌面端也能立即发现并预览。

### 5.2 `todos.md` 结构化语法约定
为了兼顾人类手写与机器双向联动，定义如下轻量行内语法：
```markdown
- [ ] 找财务张工确认退款口径 @node_step_003 due:2026-12-26
- [x] 拉取供应链订单底表权限 @node_step_002 due:2026-12-24
- [ ] 补充常规备注（无 @node_id 或无 due 的行也正常展示，写回时原样保留非匹配行）
```
* 勾选状态：`- [ ]`（未完成）/ `- [x]` 或 `- [X]`（已完成）
* 关联节点：`@([A-Za-z0-9_-]+)`（点击可在画布中定位并选中该节点）
* 截止日期：`due:(\d{4}-\d{2}-\d{2})`（用于到期高亮排序）

---

## 6. 核心数据结构与状态机设计

### 6.1 节点状态机（5 种活跃态 + 1 种证伪归档态，共 6 态）

| 状态枚举 (`status`) | 画布色标 | 业务含义 | 允许流转的下一状态 |
| :--- | :--- | :--- | :--- |
| `UNSTARTED` | **岩灰** (`#64748b`) | 已拆解出占位，尚未开始推进 | `PLANNING`, `IN_PROGRESS` |
| `PLANNING` | **钴蓝** (`#3b82f6`) | 正在与 Agent 探讨方案或细化子步骤 | `IN_PROGRESS`, `BLOCKED` |
| `IN_PROGRESS` | **琥珀黄** (`#eab308`) | 正在干活（写 SQL、跑数据、整理文档） | `BLOCKED`, `DONE`, `FALSIFIED` |
| `BLOCKED` | **告警红脉冲边框** (`#ef4444`) | 卡点态（等别人给表、等审批、等会议口径） | `IN_PROGRESS`, `FALSIFIED` |
| `DONE` | **翡翠绿** (`#22c55e`) | 已完成 / 已通过合并归档（Merge Commit） | `IN_PROGRESS` (返工重开) |
| `FALSIFIED` | **暗灰删除线折叠态** (`#475569`) | 证伪/死胡同分支：视觉降噪，顶栏可开关显隐，保留供避坑检索 | `IN_PROGRESS` (极少重开) |

### 6.2 节点业务元数据与视图态分离定义

```typescript
export type NodeStatus =
  | 'UNSTARTED'
  | 'PLANNING'
  | 'IN_PROGRESS'
  | 'BLOCKED'
  | 'DONE'
  | 'FALSIFIED';

export type ArtifactType = 'markdown' | 'sql' | 'code' | 'data_table' | 'other';

export interface ArtifactRef {
  fileName: string;              // 相对节点目录的文件名，如 "query_orders.sql"
  type: ArtifactType;
  description?: string;
  sizeBytes?: number;
  updatedAt: string;             // ISO 8601
}

/** 存于 nodes/{node_id}/meta.yaml 的纯业务事实源 */
export interface WorkflowNodeMeta {
  id: string;
  title: string;
  status: NodeStatus;
  parentId: string | null;       // 逻辑父节点 ID（构成树/复合分组）
  upstreamIds: string[];         // DAG 跨分支前置依赖 ID

  // 合并归档语义
  isMergedGroup: boolean;
  mergedChildIds: string[];
  distilledSummary: string;

  // 产物补充信息与资产沉淀
  artifacts?: ArtifactRef[];     // 可选覆盖；运行时与目录自动扫描结果合并
  pinnedFacts: string[];

  // 阻塞与时间追踪
  blockerReason?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

/** 存于 .loomtree/layout.json 的纯本地视图态 */
export interface WorkspaceLayoutState {
  viewport?: { x: number; y: number; zoom: number };
  nodes: Record<
    string,
    {
      position: { x: number; y: number };
      isExpanded?: boolean;
    }
  >;
}
```

### 6.3 解析容错约定
* 单个 `nodes/{id}/meta.yaml` 若在外部编辑中途出现语法错误，后端不中断整个工作区扫描，而是将该路径加入 `warnings: WorkspaceWarning[]` 返回给前端，同时前端保留该节点上一次有效快照并在顶部弹出可关闭的非阻塞告警条。

### 6.4 SQLite 索引表结构 (Phase 2: `.loomtree/index.db`)

```sql
CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY,
    parent_id TEXT,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    is_merged_group INTEGER DEFAULT 0,
    distilled_summary TEXT DEFAULT '',
    blocker_reason TEXT DEFAULT '',
    dir_path TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS edges (
    source_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    edge_type TEXT DEFAULT 'dependency', -- 'hierarchy' | 'dependency' | 'merge'
    PRIMARY KEY (source_id, target_id)
);

CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
    node_id UNINDEXED,
    file_name UNINDEXED,
    title,
    content,
    tokenize='unicode61'
);
```

### 6.5 画布连线悬停浮标与主标题提炼规范
* **展示契约**：所有层级画布连线（L0 总览与阶段间连线、L1 主干时间线边、右侧弹出步骤边）的悬停浮标与无障碍 `ariaLabel` 统一为 `状态 · 起点主标题 → 终点主标题`（无障碍格式：`状态：起点主标题 → 终点主标题`）。
* **严禁夹带内容**：连线浮标与连线 `ariaLabel` **不得**拼接节点 `distilledSummary`、阶段 `summary`、项目 `goal`、阻塞原因 `blockerReason`，也不保留标题内附带的说明尾巴。
* **确定性主标题提炼规则**（实现于 `src/utils/edgeLabel.ts` 的 `extractPrimaryEdgeTitle`）：
  1. **归一化**：折叠连续空白/换行为单空格，空标题回退节点/阶段 ID 或兜底名。
  2. **剥离尾部成对括号备注**：循环剥离末尾的 `（...）`、`(...)`、`【...】`、`[...]`（仅在剩余文本非空时生效，避免清空纯占位标题）。
  3. **按说明分隔符截断**：遇到左侧至少 2 字的 `：`、非 URL `://` 且非时间 `08:30` 的 `:`、`——` / `—`、两侧带空格的 ` - `、`｜` / `|` 时，仅保留左侧并再次剥离尾部括号（不误切 `v0.1.0`、`--precheck`、`SQL-E1` 等词内连字符）。
  4. **中点 `·` / `•` 区分处理**：
     - 左侧为期次前缀（如 `一期`、`二期`、`阶段 1`、`PHASE 01`）：右侧无枚举标点（`、` `，` `,` `;` `；` `与` `及`）且长度 ≤ 8 字时保留 `左侧 · 右侧`（如 `二期 · 个人数字分身`），否则仅保留 `左侧`（如 `一期`）。
     - 左侧长度 ≥ 4 字：视为完整主标题，仅保留 `左侧`（如 `配件计划员智能体 · 服务配件全链路总纲` → `配件计划员智能体`）。
     - 左侧长度 ≤ 3 字：视为短分类前缀（如 `基底层 · 数据系统对接与内网工具包`），取右侧并重复规则 2、3。
* **浮标布局约束**：浮标容器使用单行 `whitespace-nowrap`（最大宽度 `460px`），起终点标签各自 `min-w-0 max-w-[180px] truncate`，防止超长主标题撑破画布。
* **卡片命名推荐**：新建节点与阶段时，`title` 字段优先写简短主名称，具体口径、范围与补充说明统一填入 `distilledSummary` / `summary`。

---

## 7. 核心机制详细设计

### 7.1 拖拽合并（Merge Commit）与原地展开逻辑（Phase 2）
1. **触发方式**：框选同属一个父节点的 2 个及以上子分支点击 `合并归档 (Merge)`，或拖拽子分支到同级兄弟/父节点容器触发包围盒碰撞确认气泡。
2. **执行流程**：读取待合并子分支的 `meta.yaml` 与核心 `.md`/`.sql`，经 Bridge 或本地配置 LLM 蒸馏 `distilledSummary`（<=150 字）与 `suggestedPinnedFacts`；用户确认后更新父节点 `status = 'DONE'`、`isMergedGroup = true`、`mergedChildIds`，画布隐藏子分支，父节点切换为紧凑的绿色里程碑卡片。
3. **原地展开与嵌套约束**：
   * 构造 React Flow `nodes` 数组时严格执行**拓扑排序（父节点永远排在子节点之前）**。
   * 双击绿色里程碑卡片将 `.loomtree/layout.json` 中对应节点的 `isExpanded` 置为 `true`；使用 `dagre` 自动计算 Group 内部子节点局部坐标并撑开 Group 宽高，同时对外部兄弟节点做轻量避让。
   * 遇到“里程碑内部还嵌套已合并子里程碑”的深层结构时，提供顶部面包屑下钻视图，避免单层画布无限膨胀。

### 7.2 确定性路径上下文组装算法（Phase 3）
按严格优先级组装 Context Payload（默认 <= 8K Tokens）：
1. **Level 1 - 全局锚点**：`workspace.json` 主干目标与约束。
2. **Level 2 - 血缘摘要链路**：沿 `parentId` 回溯至根节点，仅提取祖先 `title + distilledSummary`。
3. **Level 3 - 全局核心事实**：`knowledge_board.md` 钉选内容。
4. **Level 4 - 当前与同级详情**：当前节点全部关联 `.md`/`.sql` 及同级已完成兄弟节点的 `distilledSummary`。
5. **Level 5 - 历史避坑检索**：通过 `search_fts` 匹配相关 `FALSIFIED` 节点，附加失败原因警示。

---

## 8. 双层解耦插件架构与 ORCA 桥接规范

### 8.1 后端协议层与 ORCA Bridge（Phase 3）
* **本地 WebSocket JSON-RPC 2.0**：Rust 内核启动 `ws://127.0.0.1:19820/bridge`（端口冲突时递增回退），每次启动生成随机鉴权 Token 写入 `.loomtree/bridge.lock`，握手时校验 `Authorization: Bearer <token>` 与 `Origin`，防止浏览器跨站访问本地工作区。
* **官方 ORCA Bridge Adapter**：直接封装调用本机 `orca` CLI（`orca agent list --json`、`orca agent launch`、`orca agent send`、`orca agent wait`、`orca agent read`、`orca file open`），无需依赖未公开私有接口，实现：
  * `bridge.openContext`：下发确定性路径上下文至指定 Orca Agent 会话。
  * `bridge.requestDistill`：请求 Agent 对合并子分支生成结构化摘要。
  * `workspace.nodeUpsert` / `workspace.todoAdd` / `workspace.statusPing`：回传节点进度与待办。

### 8.2 前端 UI 插件层（Phase 4）
* 前端暴露 `window.LoomTreeSDK`（`registerNodeRenderer`、`registerArtifactViewer`、`registerContextMenu`）。
* 安全定位：前端插件运行于主渲染进程，与核心应用共享 DOM 与上下文，采用**用户显式授权启用的受信任本地插件机制**，不对外宣称浏览器级硬沙箱隔离。

---

## 9. 分阶段实施路线图

> **执行准则**：每个阶段必须保证 `pnpm tauri dev` 可编译运行并通过实测验收标准。

### Phase 1: V0.1 最小可用闭环（只读可视化 + 共享目录实时联动）
* **目标**：在本地打开共享工作区目录，渲染三栏界面与复合画布，外部工具（如 ORCA Bot）改动文件时 1 秒内实时刷新。
* **验收标准**：手动或由 Agent 在 `nodes/` 下新建一个 `.sql` 文件并修改 `meta.yaml` 状态为 `IN_PROGRESS`，桌面端画布 1 秒内自动变黄并可在右侧自动发现和预览该 SQL。

### Phase 2: V0.2 交互核心（拖拽合并 + 原地展开 + 资产钉选 + 全文检索）
* **目标**：实现框选/拖拽合并归档、绿色里程碑双击原地展开、一键 Pin 至 `knowledge_board.md`、`rusqlite` FTS5 索引与 `Ctrl/Cmd + K` 全局搜索。

### Phase 3: V0.3 ORCA 双向通信与智能蒸馏
* **目标**：实现带鉴权的本地 WS JSON-RPC 服务、5 级路径上下文组装器，以及基于 `orca` CLI 的 `adapters/orca-bridge`。

### Phase 4: V1.0 开源打磨与插件生态
* **目标**：暴露 `window.LoomTreeSDK`、补充 MCP 兼容层、支持结项工作区脱敏导出 SOP 骨架模板。
