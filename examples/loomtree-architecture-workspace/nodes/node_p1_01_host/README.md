# Tauri v2 读写与热监听

- 使用临时文件 + rename 实现原子写入，避免外部 Agent 半写被前端读到。
- `nodes/` 下任何 Markdown / SQL / Python / CSV 变更都会自动发现并触发无闪烁刷新。
