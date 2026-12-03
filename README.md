# dsh-settings-sync

A DeepSeek Harness plugin that keeps one profile's configuration in a git repository, so several machines can upload and download it.

同步范围分两部分。一是 **profile 配置**：`package.json`（bundle 与依赖）、`cordis.patch.yml`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`。二是 **插件数据**：你在设置页里挑选的文件与目录，例如 `storages/workspace.json`（工作区列表）或 `dsh-ssh.json`（远程主机）。插件源码不进来，`node_modules` 仍由包管理器按 `package.json` 重新安装。

应用配置前会先检查插件与当前 DSH 是否兼容：版本历史里每个版本都会标出 **正常**、**冲突** 或 **未知**，冲突可以展开查看是哪个插件、哪条版本要求不满足；仍然要回溯或下载时需要再次确认（强制应用）。

## 安装

前置条件：已安装 DSH；`PATH` 里有 `git`。插件安装由 DSH 的插件管理器完成，过程中还会用到 `pnpm`（启动器自带的包管理器优先，没有时取 `PATH` 里的 pnpm）。

本插件发布在 npm 上，包名是 `@zlink-cloudtech/dsh-settings-sync`，安装时由插件管理器从 registry 取包。

1. 安装 bundle，下面三种方式效果相同，任选一种：
   - **Web**：侧边栏 **插件** → **添加插件**，填入 `@zlink-cloudtech/dsh-settings-sync`（要钉住版本就写成 `@zlink-cloudtech/dsh-settings-sync@0.3.0`），安装完成后点 **立即启用**。
   - **会话**：让 agent 调用 `plugin_manager` 的 `install_bundle`，`target` 传同一个包名。
   - **命令行**：`dsh plugin --profile web add @zlink-cloudtech/dsh-settings-sync`。
   改本仓库自身时把包名换成仓库的绝对路径（或 `link:/绝对路径/dsh-settings-sync`），这样安装的是本地 checkout，改动立刻生效；升级已装版本时重跑上面的命令并写 `@zlink-cloudtech/dsh-settings-sync@latest`。
2. 按安装结果提示重启 DSH。没有启用 HMR 时结果是 `restart-required`，重启后 Host 半区和设置页才会加载本插件。
3. 重启后 **设置 → 配置同步** 出现入口，继续看下面的 [使用](#使用)。

安装只写当前 profile 的依赖与 `dsh.profile.bundles`，不会改动被同步的四个配置文件；卸载在 **插件** 页对本插件操作即可。

## 使用

1. 打开 **设置 → 配置同步**，填入远端地址与分支（例如 `git@github.com:me/dsh-config.git`、`main`），保存。
2. 在 A 设备点 **上传**：把本机配置提交并推送。仓库是新建的空仓库时也一样——第一次上传会创建配置分支并写入快照。
3. 在 B 设备按上面 [安装](#安装) 一节装好本插件，再点 **下载并应用**：备份、对齐快照（多出的同步文件会被删除）、写入，然后按提示重启 DSH 生效；不满意可点 **回滚** 退回下载前。
4. 需要自动同步时打开 **自动上传**（本机改配置文件后去抖上传）与 **启动时检查**。

### 版本历史

设置页的 **版本历史** 列出仓库里最近的 20 个提交：时间、短哈希、说明、这个版本改动过的同步文件，以及它和本机 DSH 的 **插件兼容性**（正常 / 冲突 / 未知）。每行的 **回溯** 先展示会写入、删除哪些文件，确认后把该版本的配置写回本机。版本与当前 DSH 冲突时，确认框会列出不满足的插件要求，必须勾选风险确认、再点 **强制回溯** 才会执行；当回溯会改动 `package.json` / lockfile 时，后端在没有 `acceptCompatibility` 时会直接拒绝（`blocked: compatibility`）。先备份当前 profile（所以 **回滚** 能退回回溯前），文件按版本镜像——版本里没有的同步文件会被删除；数据路径按该版本的清单恢复，版本从未记录过的路径保持原样，恢复出来的数据路径也不会自动加进本机的 **插件数据** 清单。分支最新提交和同步工作树都不动，回溯后的下一次上传仍记录本机当前状态；也正因为如此，回溯不刷新同步锚点，下一次下载会提示有差异。

只接受当前分支历史里的版本：别的分支上的提交、仓库里不存在的哈希、没有配置快照的提交都会被拒绝，且不会改动 profile。另一个设备刚推上来的版本要先 **检查** 或下载，才会出现在列表里。

### 插件数据

设置页的 **插件数据** 一节列出插件保存在 `$DSH_HOME` 下的文件与目录。一条路径可以是单个文件，也可以是一个目录。

1. 点 **浏览…** 打开选择框：目录点进去，文件点一下选中，底部 **选择当前目录** 把整条目录加进清单。
2. 清单可以随时增删。首次安装时预置一条 `storages/workspace.json`，其余常用路径在 **参考清单** 里，一键即可加入。
3. 添加 `.credentials.yaml`、`sessions/`、`storages/mcp_connector.json` 这类路径时会先弹窗说明后果，确认后照常添加——决定权在用户。
4. 数据路径只在点 **上传** 时收集，不参与去抖自动上传。

恢复时，目录按 **这条目录以仓库为准** 处理：快照里有的文件写入，快照里没有的文件删除。但若整条路径在快照里都不存在，本机内容保持原样——这通常意味着上传那台设备没有选它，删掉会毁掉数据。

## 语义

- **上传**：本机改过的文件覆盖仓库；本机没动过的文件保留远端合并结果，所以旧副本不会把别的设备的改动回退掉。
- **空仓库**：远端还没有这个分支时（新建的空仓库，或只有别的分支）不算错误，上传会创建该分支并写入快照，结果里带 `seeded`。仓库有没有分支是直接问远端（`ls-remote`）得到的，不依赖 git 错误文案，所以 SSH、HTTPS、自建服务表现一致。仓库有提交但没有 DSH 配置快照时上传会说明原因并保持原样，不会强推覆盖别人的历史。
- **下载**：仓库成为本机的唯一真相。先把四个文件全量备份到 `$DSH_HOME/settings-sync/backups/<时间戳>/` 并校验，**备份成功后才开始写入**；随后本机对齐快照：快照里有的文件写入，快照里没有的同步文件 **删除**，避免两套配置交叉污染。全程只碰白名单里的四个文件。会覆盖或删除本机未同步的修改时先拒绝并要求确认；仓库没有配置快照（包括空仓库）时直接拒绝，并区分「仓库是空的」和「仓库有内容但没有配置」。
- **首次下载确认**：如果本机已经有自己的配置（`cordis.patch.yml` 里有配置行，或装了仓库里没有的插件），而本机从没和这个仓库同步过，点「下载并应用」不会直接执行——先弹确认框，列出**将会写入**和**将会删除**的文件，以及识别到的本机配置（配置行数、本机独有插件），要你点「确认覆盖并应用」才继续。干净的初始 profile（模板 `[]`、无额外插件）不弹。已经同步过的设备正常更新也不弹，只有本机改动过才走漂移确认。
- **回滚**：每次下载都会留下一个回滚点（保留最近 5 个），页面上的 **回滚** 按钮把 profile 恢复成下载前的样子：被覆盖的文件写回原字节、被下载新建的文件删除、被删掉的文件重新出现，然后自动 `pnpm install`。回滚点用掉即作废：再点会回滚到更早一次下载之前，没有更早的点时提示没有可回滚的内容。
- **版本历史**：每次上传和合并都是一个提交。回溯把某个历史版本的配置写回本机（先备份；同步文件按版本镜像；数据路径按该版本清单恢复），不动分支指针；当前分支历史之外的版本会被拒绝，仓库里不存在的哈希也一样。
- **冲突**：`cordis.patch.yml` 按每行的 `id` 合并（这正是 Loader 的寻址方式），`package.json` 按结构合并（依赖并集、bundle 保序并集），lockfile 只取一侧再由 `pnpm install` 重生成。任何冲突都会在页面上列出来，不会写入 `<<<<<<<` 标记。
- **安全**：文件白名单 + 提交前凭据扫描（疑似 API Key / Bearer / 私钥会拒绝上传）。
- **插件数据**：清单存在配置里（`dataPaths`），路径一律相对 `$DSH_HOME` 保存，换设备后按新的主目录重新拼出绝对路径。还原依据是仓库里的清单，所以一台从没配置过的设备也能恢复别人上传的数据。数据文件不做逐行合并，两边都改过时要求确认后整份替换。
- **插件兼容性**：每次上传会把仓库快照里各 bundle、以及 profile patch 行引用的直接依赖的 DSH 版本要求（`engines.dsh`，没有时取 `@deepseek-ai/dsh*` 的 peerDependencies，以及 `os` / `cpu` 平台限制）写进 `manifest.json` 的 `compatibility` 段。版本历史和状态卡片用本机正在运行的 DSH 版本逐条判断，显示 **正常 / 冲突 / 未知**；冲突会列出插件、要求范围和本机版本。当一次下载或回溯会改动 `package.json` / lockfile 时，冲突版本默认被拒绝（`blocked: compatibility`），确认风险后分别用「仍然下载」或「强制回溯」继续；只改 patch 或插件数据时仍会在回溯确认框里提示并要求勾选，但不需要强制同意。旧版本没有这段记录时，只有本机安装的插件版本与快照 lockfile 完全一致才会校验，否则显示 **未知**，不会当成正常。

## 结构

| 路径 | 作用 |
| --- | --- |
| `index.js` | Host 插件：绑定 profile、注册 HTTP 路由、目录监听与去抖自动上传 |
| `client.js` | 设置页（`settings.section`），只与本插件的同源路由通信 |
| `lib/engine.js` | 同步引擎：快照、reconcile、镜像应用（写入/删除）、备份点与回滚、版本历史与回溯、anchor 漂移检测 |
| `lib/data.js` | 插件数据路径：清单校验、目录树摘要、复制与镜像恢复、浏览列表 |
| `lib/compat.js` | 插件兼容性判定：`engines.dsh` / DSH peer、平台限制、本机豁免与旧版本回退 |
| `lib/semver.js` | DSH 兼容性所需的 SemVer 范围匹配子集（无运行时依赖） |
| `lib/merge.js` | 按文件语义的三方合并 |
| `lib/secrets.js` | 提交前凭据扫描 |
| `lib/git.js` | git 子进程封装（非交互、超时） |
| `docs/DETAIL.md` | 完整行为说明（Plugin Manager 详情页也用这份） |

引擎不 import 任何 DSH 包，可以在没有可用 profile 的机器上直接 `node` 驱动。

## 测试

测试集中在 `test/`，分 unit / integration / e2e 三层；编写或修改测试前先读 [`test/AGENTS.md`](test/AGENTS.md)。

本项目使用 **pnpm**（版本见 `package.json` 的 `packageManager`），请用下面的 pnpm 命令，不要用 npm 运行脚本。
运行测试只需 Node ≥ 22.8、pnpm 与本机 git；`pnpm lint` 另需 Node ≥ 22.13（ESLint 10 的要求，运行时下限仍是 22.8）。端测另需可执行的 `dsh`。
根目录的 `pnpm-lock.yaml` 锁定 pnpm 工具版本与 lint 的 devDependencies（本项目没有运行时依赖），与被同步的 profile lockfile 无关。

| 命令 | 作用 |
| --- | --- |
| `pnpm lint` | ESLint（`eslint.config.js`，零 warning） |
| `pnpm test` | 单测 + 集成测（不需要 `dsh`，不碰 `~/.dsh`） |
| `pnpm test:unit` | 纯函数、导出面、设置页静态契约 |
| `pnpm test:integration` | 真实 git + 临时 profile + 假 Host 上下文 |
| `pnpm test:e2e` | 真实 DSH 双设备端测（需要本机 `dsh`） |
| `pnpm test:coverage` | 覆盖率闸门（行 90 / 分支 80 / 函数 85） |
| `pnpm check` | lint + `pnpm test` |

186 个单测/集成用例 + 9 个端测用例覆盖合并规则、凭据扫描、插件兼容性、双设备上传/下载、空仓库播种、漂移确认、回滚、版本历史与回溯、路由与同源校验。
端测默认跳过；`DSH_E2E_KEEP=1 pnpm test:e2e` 会保留两个隔离实例，便于按 `test/AGENTS.md` 的清单做页面人工验证。

## 发布

发布由 GitHub Actions 完成：推 `vX.Y.Z` tag 触发 release workflow，依次做**版本一致性校验 → lint/测试闸门 → 创建 GitHub Release → 发布 npm**。本地只负责升版本和推 tag。

一次性配置：在仓库 **Settings → Secrets and variables → Actions** 添加 `NPM_TOKEN`，值是 npm automation token；账号需要在 npm 上属于 `@zlink-cloudtech` 组织且对该 scope 有写权限（`publishConfig.access` 已是 `public`，会发成公开包）。凭据只放 secret（本机手工发布时放 `~/.npmrc`），仓库不保存。

1. 在干净的 `main` 上升版本：`pnpm version patch`（或 `minor`、`major`）。它改 `package.json`、提交并打 `vX.Y.Z` tag。
2. 推送提交和 tag：`git push --follow-tags`。它只带 **annotated** tag，而 `pnpm version` 打的正是 annotated tag；
   手工 `git tag vX.Y.Z` 生成的是 lightweight tag，不会被带上，必须显式 `git push origin vX.Y.Z`。
3. workflow 用 `pnpm version:check "$GITHUB_REF_NAME"` 校验 tag 与 `package.json` 一致（`v0.3.0` 和 `0.3.0` 都认，其余不一致直接失败，不会建 Release 也不会发 npm）。
4. 校验 tag 指向的提交已在 `main` 上，再跑 `pnpm check`（lint + 单测 + 集成测）。这道门禁比对的是远端
   `origin/main`：tag 打在没推上去的提交上时会失败，并打印 tag → 提交、`origin/main` 的提交以及修复命令
   （`git push origin main`，再推 tag 重跑 workflow）。
5. 创建 GitHub Release（自动生成 release notes），然后 `pnpm publish --no-git-checks` 发 npm；`prepublishOnly` 会在 upload 前再跑一次 `pnpm check`。
6. 预发布 tag（如 `v0.4.0-next.1`，版本号带 `-`）发到 `next` dist-tag，不占用 `latest`。

- 已发布版本不能覆盖；重复发布同一版本会被 registry 拒绝，所以正常流程只走 tag，不要既手工 `pnpm publish` 又推 tag。
- 发布失败要重试时直接重跑 workflow：Release 创建是幂等的（已存在就跳过），只会重试后面的 npm publish。push 事件从没
  发生过（tag 是用 API / 网页建的就不会触发 `push`）或要手动补发时，在 Actions 里选 **Release → Run workflow** 填 tag 名，
  或 `gh workflow run release.yml -f tag=v0.3.0`：它会 checkout 那个 tag，跑同一套门禁，不会把 main 的 HEAD 当发布物。
- 手工发布仍可用（`pnpm publish` / `pnpm publish:dry`），但要求工作区干净、在 `main` 上，并且不会自动打 tag。
- 想生成 provenance 证明时，给 release workflow 加 `id-token: write` 和 `pnpm publish --provenance`；当前未启用。
- 自动发布前的本地检查：`pnpm lint`、`pnpm check`、`pnpm test:coverage`，以及 `pnpm version:check "v$(node -p 'require("./package.json").version')"`。
- `pnpm pack --dry-run` 确认 tarball 只含 `files` 白名单：`scripts/`、`eslint.config.js`、`test/` 都不会进入。

发布始终用 `pnpm publish`，不要用 `npm publish`，也不要在仓库里留 npm 生成的 lockfile。手工发布开了 2FA 时加 `--otp <code>`。DSH 从包名安装：`dsh.bundle.patch` 的 `name`、`client.js` 的模块 id，以及 `files`/`exports` 都必须与包名对得上；`test/unit/publish-manifest.test.js` 会在改坏其中任何一处时失败。
