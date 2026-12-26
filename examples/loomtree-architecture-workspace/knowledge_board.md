# LoomTree 核心架构速查

## 技术栈
| 层级 | 选型 | 说明 |
| --- | --- | --- |
| 桌面宿主 | Tauri v2 (Rust) | 原生文件读写、原子替换、实时监听、收件箱解析与签名更新 |
| 前端界面 | React 18 + TypeScript + TailwindCSS v4 | 语义 Token 驱动 4 套 Obsidian Prism 配色 |
| 画布引擎 | React Flow v12 + Dagre | L0 项目总览与 L1 分期实操双层布局、连线悬停浮标 |
| 状态管理 | Zustand + Immer | 支持撤销/重做栈、无闪烁热刷新与多商店解耦 |

## 标准工作区文件契约
- `workspace.json`：项目名、主目标、红线约束、`phases` 分期定义与 `overviewNodeId`
- `roadmap.md` / `todos.md` / `knowledge_board.md`：右侧常驻项目面板与全局知识文档
- `nodes/<node_id>/meta.yaml`：节点标题、状态、所属阶段、前置连线、合并关系与精炼摘要
- `inbox/` 与 `inbox/.processed/`：项目级收件箱入口；无论采纳或驳回，原文件统一移入 `.processed/` 留底，绝不塞进 `nodes/<node_id>/`
- `.loomtree/`：运行时缓存（`layout.json`、`inbox_drafts.json`、`change_log.jsonl`、`agent_brief.md`、`sync_cursor.json`、`trash/`）

## 二期数字分身数据隔离边界
| 数据类别 | 存储位置 | 是否随项目共享 |
| --- | --- | --- |
| 项目结构与节点结论 | `<workspace>/workspace.json`、`nodes/` | 随工作区目录流转 |
| 收件箱待审草稿与原文件留底 | `<workspace>/.loomtree/inbox_drafts.json`、`inbox/.processed/` | 仅本地工作区 |
| 个人口径、禁用词与习惯候选池 | `%APPDATA%/dev.loomtree.desktop/persona_profile.json` | 仅本机隔离保存，不入库 |
| 对话通道配置、API Key 与项目列表 | `%APPDATA%/dev.loomtree.desktop/chat_config.json`、`app_state.json` | 仅本机隔离保存，不入库 |
