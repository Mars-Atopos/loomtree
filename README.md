# LoomTree

Local-First 渐进式复合图个人工作流桌面端（Tauri v2 + React + TypeScript + React Flow v12）。

详细架构与迭代规范见 [docs/SPEC.md](docs/SPEC.md)。

## 快速开始

### 1. 前置环境（Windows）
- Node.js 18+ / pnpm
- Rust (`rustup` + `stable-x86_64-pc-windows-msvc`)
- Visual Studio 2022 Build Tools（需勾选“使用 C++ 的桌面开发” / `Microsoft.VisualStudio.Workload.VCTools`）
- Microsoft Edge WebView2 Runtime（Windows 11 默认内置）

### 2. 开发启动
```powershell
pnpm install
pnpm tauri dev
```

启动后将自动加载内置演示工作区 `examples/demo-workspace/`，并开启文件系统实时监听：
- 在 `examples/demo-workspace/nodes/<node_id>/` 下修改 `meta.yaml` 状态或新增 `.sql` / `.md` / `.csv` 文件，画布与右侧预览将在 1 秒内热刷新。
- 点击顶栏工作区按钮可切换任意本地共享工作区文件夹。

### 3. 前端类型检查与构建
```powershell
pnpm build
```
