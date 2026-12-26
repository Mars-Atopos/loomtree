# 本机 Orca Agents/Bots 动态探测与推理强度透传

- **状态**：已完成（v0.3.0）
- **核心能力**：
  - 只读探测本机 Orca CLI 可用的 Agent 类型、模型与 Bot 列表，不硬编码任何个人标识。
  - 支持在对话抽屉直接切换 Agent / 模型与推理强度档位（OpenAI 通道传 `reasoning_effort`，Orca 通道透传对应参数）。
  - 对话发送失败或未安装 CLI 时给出可读提示，不阻塞画布浏览与编辑。
