# dsh-settings-sync

A DeepSeek Harness plugin that keeps one profile's configuration in a git repository, so several machines can upload and download it.

同步范围是 **profile 配置**：`package.json`（bundle 与依赖）、`cordis.patch.yml`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`。凭据、会话、日志、`node_modules` 都不进仓库。

## 使用

1. 安装本 bundle（Plugin Manager 里添加本地目录，或 `install_bundle`），重启 DSH。
2. 打开 **设置 → 配置同步**，填入远端地址与分支（例如 `git@github.com:me/dsh-config.git`、`main`），保存。
3. 在 A 设备点 **上传**：把本机配置提交并推送。
4. 在 B 设备安装本插件后点 **下载并应用**：合并、备份、写入，然后按提示重启 DSH 生效。
5. 需要自动同步时打开 **自动上传**（本机改配置文件后去抖上传）与 **启动时检查**。

## 语义

- **上传**：本机改过的文件覆盖仓库；本机没动过的文件保留远端合并结果，所以旧副本不会把别的设备的改动回退掉。
- **下载**：仓库写入本机，先把四个文件全部备份到 `$DSH_HOME/settings-sync/backups/<时间戳>/`；如果会覆盖本机未同步的修改，会先拒绝并要求确认。仓库没有配置快照时直接拒绝，并且**从不删除本机文件**（仓库缺哪个文件就保持本机原样并提示）。
- **冲突**：`cordis.patch.yml` 按每行的 `id` 合并（这正是 Loader 的寻址方式），`package.json` 按结构合并（依赖并集、bundle 保序并集），lockfile 只取一侧再由 `pnpm install` 重生成。任何冲突都会在页面上列出来，不会写入 `<<<<<<<` 标记。
- **安全**：文件白名单 + 提交前凭据扫描（疑似 API Key / Bearer / 私钥会拒绝上传）。

## 结构

| 路径 | 作用 |
| --- | --- |
| `index.js` | Host 插件：绑定 profile、注册 HTTP 路由、目录监听与去抖自动上传 |
| `client.js` | 设置页（`settings.section`），只与本插件的同源路由通信 |
| `lib/engine.js` | 同步引擎：快照、reconcile、apply、备份、anchor 漂移检测 |
| `lib/merge.js` | 按文件语义的三方合并 |
| `lib/secrets.js` | 提交前凭据扫描 |
| `lib/git.js` | git 子进程封装（非交互、超时） |
| `docs/DETAIL.md` | 完整行为说明（Plugin Manager 详情页也用这份） |

引擎不 import 任何 DSH 包，可以在没有可用 profile 的机器上直接 `node` 驱动。

## 测试

```bash
node --test test/*.test.js
```

17 个用例覆盖合并规则、凭据扫描、双设备上传/下载、漂移确认、路由与同源校验。
