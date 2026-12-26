# 右侧「项目对话」三通道面板与推理强度控制（v0.3.0）

- **状态**：已完成（v0.3.0，已签名发布至 GitHub Releases）
- **核心能力**：
  - 统一本地文件与实时同步语义，保留项目级独立对话抽屉随时向协作对象下发需求。
  - 三条通道自由切换：项目独立 Orca 会话、指定本机 Orca Bot、自定义 OpenAI 兼容 API。
  - 所有 API Key 与对话通道配置隔离存储在 `%APPDATA%/dev.loomtree.desktop/chat_config.json`，不进入项目仓库。
