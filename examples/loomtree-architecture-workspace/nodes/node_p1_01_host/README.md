# 桌面宿主底座与本地文件监听引擎

- **状态**：已完成（v0.1.0）
- **核心能力**：
  - 使用 Tauri v2 原生读写 `workspace.json`、`roadmap.md`、`todos.md`、`knowledge_board.md` 与 `nodes/<id>/meta.yaml`。
  - 写入统一走临时文件 + 原子替换，防止中途异常损坏项目文件。
  - 提供独立的文件变更通知通道，外部编辑器或协作 Agent 更新文本后自动同步回画布。
