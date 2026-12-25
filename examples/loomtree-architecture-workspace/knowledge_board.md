# LoomTree 核心架构速查

## 技术栈
| 层级 | 选型 | 说明 |
| --- | --- | --- |
| 桌面宿主 | Tauri v2 (Rust) | 原生文件读写、原子替换、实时监听与签名更新 |
| 前端界面 | React 18 + TypeScript + TailwindCSS v4 | 语义 Token 驱动 4 套 Obsidian Prism 配色 |
| 画布引擎 | React Flow v12 + Dagre | L0 项目总览与 L1 分期实操双层布局 |
| 状态管理 | Zustand + Immer | 支持撤销/重做栈与无闪烁热刷新 |

## 标准工作区文件契约
- `workspace.json`：项目名、主目标、红线约束、`phases` 分期定义与 `overviewNodeId`
- `roadmap.md` / `todos.md` / `knowledge_board.md`：右侧常驻项目面板与全局知识文档
- `nodes/<node_id>/meta.yaml`：节点标题、状态、所属阶段、前置连线、合并关系
- `.loomtree/`：运行时缓存（`layout.json`、`change_log.jsonl`、`agent_brief.md`、`sync_cursor.json`、`trash/`）
