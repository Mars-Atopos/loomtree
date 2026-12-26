# 切片 2C：Orca --precheck 后台无人值守收件托管

- **状态**：已随 v0.4.0 正式发布（46/46 单测 0 警告通过，Orca CLI 烟雾测试与实机截屏验收通过）
- **核心能力**：
  - 设置页「数字分身」提供后台托管卡片，收件箱面板顶栏同步提供快捷跳转图标。
  - 生成极速零依赖预检脚本（Windows `.ps1` 以 UTF-8 Base64 嵌入目录确保纯 ASCII，避免中文路径乱码；Unix `.sh`）：顶层无新文件返回 `exit 1` 秒退零 Token，有新文件才返回 `exit 0` 放行。
  - 联动本机 Orca CLI 原生 `automations create/edit/remove/run --precheck`，绑定项目独立目录与所选 Agent，不打扰个人 Bot 主聊。
  - 后台 Agent 仅追加写入 `.loomtree/inbox_drafts.json` 待审草稿并留底 `.processed/`，严禁直接修改正式节点 `meta.yaml`。
  - 提供「试测 Precheck（零 Token）」、折叠式「跳过预检立即试跑一次」以及最近 6 条运行记录（含 `skipped_precheck` 状态展示）。
