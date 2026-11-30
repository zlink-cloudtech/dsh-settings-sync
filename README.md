# dsh-settings-sync

A DeepSeek Harness plugin that keeps one profile's configuration in a git repository, so several machines can upload and download it.

同步范围是 **profile 配置**：`package.json`（bundle 与依赖）、`cordis.patch.yml`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`。凭据、会话、日志、`node_modules` 都不进仓库。

## 使用

1. 安装本 bundle（Plugin Manager 里添加本地目录，或 `install_bundle`），重启 DSH。
2. 打开 **设置 → 配置同步**，填入远端地址与分支（例如 `git@github.com:me/dsh-config.git`、`main`），保存。
3. 在 A 设备点 **上传**：把本机配置提交并推送。
4. 在 B 设备安装本插件后点 **下载并应用**：备份、对齐快照（多出的同步文件会被删除）、写入，然后按提示重启 DSH 生效；不满意可点 **回滚** 退回下载前。
5. 需要自动同步时打开 **自动上传**（本机改配置文件后去抖上传）与 **启动时检查**。

## 语义

- **上传**：本机改过的文件覆盖仓库；本机没动过的文件保留远端合并结果，所以旧副本不会把别的设备的改动回退掉。
- **下载**：仓库成为本机的唯一真相。先把四个文件全量备份到 `$DSH_HOME/settings-sync/backups/<时间戳>/` 并校验，**备份成功后才开始写入**；随后本机对齐快照：快照里有的文件写入，快照里没有的同步文件 **删除**，避免两套配置交叉污染。全程只碰白名单里的四个文件。会覆盖或删除本机未同步的修改时先拒绝并要求确认；仓库没有配置快照时直接拒绝。
- **首次下载确认**：如果本机已经有自己的配置（`cordis.patch.yml` 里有配置行，或装了仓库里没有的插件），而本机从没和这个仓库同步过，点「下载并应用」不会直接执行——先弹确认框，列出**将会写入**和**将会删除**的文件，以及识别到的本机配置（配置行数、本机独有插件），要你点「确认覆盖并应用」才继续。干净的初始 profile（模板 `[]`、无额外插件）不弹。已经同步过的设备正常更新也不弹，只有本机改动过才走漂移确认。
- **回滚**：每次下载都会留下一个回滚点（保留最近 5 个），页面上的 **回滚** 按钮把 profile 恢复成下载前的样子：被覆盖的文件写回原字节、被下载新建的文件删除、被删掉的文件重新出现，然后自动 `pnpm install`。回滚点用掉即作废：再点会回滚到更早一次下载之前，没有更早的点时提示没有可回滚的内容。
- **冲突**：`cordis.patch.yml` 按每行的 `id` 合并（这正是 Loader 的寻址方式），`package.json` 按结构合并（依赖并集、bundle 保序并集），lockfile 只取一侧再由 `pnpm install` 重生成。任何冲突都会在页面上列出来，不会写入 `<<<<<<<` 标记。
- **安全**：文件白名单 + 提交前凭据扫描（疑似 API Key / Bearer / 私钥会拒绝上传）。

## 结构

| 路径 | 作用 |
| --- | --- |
| `index.js` | Host 插件：绑定 profile、注册 HTTP 路由、目录监听与去抖自动上传 |
| `client.js` | 设置页（`settings.section`），只与本插件的同源路由通信 |
| `lib/engine.js` | 同步引擎：快照、reconcile、镜像应用（写入/删除）、备份点与回滚、anchor 漂移检测 |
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
