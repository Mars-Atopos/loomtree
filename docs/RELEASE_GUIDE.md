# LoomTree 发版与在线更新指南

LoomTree 使用 Tauri v2 官方 `tauri-plugin-updater` 与 GitHub Releases 配合完成在线更新，所有安装包都经过 Ed25519 非对称签名验真。

- GitHub 仓库：`https://github.com/Mars-Atopos/loomtree`
- 默认更新清单：`https://github.com/Mars-Atopos/loomtree/releases/latest/download/latest.json`
- 更新模式：Windows NSIS（`passive`，自动完成覆盖安装并重启，不改动本地工作区和 `%APPDATA%` 设置）

## 一、首次分发说明

首次把软件发给其他人时，直接发送 **NSIS 安装包**（例如 `LoomTree_0.1.0_x64-setup.exe`），而不是免装单文件 exe。安装完成后，用户后续只要打开软件就能收到新版本提醒，无需再手动下载安装包。

## 二、后续一键迭代发版（推荐走 GitHub Actions）

1. 运行版本号同步脚本：
   ```powershell
   .\scripts\release.ps1 -Version 0.2.0
   ```
   该脚本会同时更新 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`。

2. 提交改动并推送 `v0.2.0` Tag：
   ```powershell
   git add package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml
   git commit -m "chore(release): v0.2.0"
   git tag v0.2.0
   git push origin main v0.2.0
   ```

3. 等待 GitHub Actions（`.github/workflows/release.yml`）运行完成：
   - 会自动跑完 `cargo test` 与 `pnpm build`；
   - 使用仓库 Secrets 中的签名私钥产出 `LoomTree_0.2.0_x64-setup.exe`、`.sig` 签名文件与 `latest.json`；
   - 自动发布为 GitHub Release，建议随后在网页端补充该版本的中文更新日志。

## 三、本地带签名打包（可选）

如果你需要在本机直接打出带签名的 NSIS 安装包：

```powershell
.\scripts\release.ps1 -Version 0.2.0 -LocalBuild
```

脚本会读取 `%USERPROFILE%\.tauri\loomtree.key` 注入当前进程环境变量（不会把私钥写入仓库或终端日志），完成后在 `src-tauri\target\release\bundle\nsis\` 输出安装包与 `.sig` 文件。

## 四、签名私钥备份与安全说明

- 公钥已写入 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`。
- 私钥保存在你本机 `%USERPROFILE%\.tauri\loomtree.key`，并已同步存入 GitHub 仓库 Secrets（`TAURI_SIGNING_PRIVATE_KEY`）。
- **务必自行离线备份私钥**：一旦丢失，以后发布的新安装包将无法通过旧客户端的签名校验。
- `.gitignore` 已拦截 `*.key`、`*.key.pub` 和 `examples/workcond-agent-workspace/`，请勿强制 `git add -f`。

## 五、国内网络加速镜像（可选）

若部分使用者访问 GitHub Releases 较慢，可让对方打开「设置 → 软件更新」，在「自定义 / 镜像更新地址（`latest.json`，可选）」填入支持 HTTPS 的加速地址或公司内网镜像地址即可生效。

## 六、其他使用者的 Orca Bot 接入说明

公开仓库不包含任何个人 Bot 名称、会话绑定记录或私有业务工作区。其他使用者安装后，默认使用「项目独立会话」同步；如需连到自己的 Orca Bot，在「设置 → Orca 同步」切到 Bot 会话策略并填入自己的 `bot:<名称>` 即可。
