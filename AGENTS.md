# AGENTS.md — dsh-settings-sync

DSH（DeepSeek Harness）bundle：把一个 profile 的配置存进 git 仓库，让多台设备之间上传与下载。
同步范围是四个白名单文件，加上用户在设置页里挑选的插件数据路径（文件或目录）；凭据、会话、日志、
`node_modules` 不在默认清单里，加入需要用户明确确认。

## 仓库结构

| 路径 | 作用 |
| --- | --- |
| `index.js` | Host 半区：绑定 profile、注册 `/settings-sync/api`、监听 profile 目录并去抖自动上传 |
| `client.js` | Client 半区：设置页 `settings.section`，只与本插件同源路由通信 |
| `lib/engine.js` | 同步引擎：快照、reconcile、镜像应用、备份/回滚、版本历史与回溯、漂移锚点 |
| `lib/compat.js` | 插件兼容性：按 `engines.dsh` / DSH peer / 平台限制判定快照是否能在本机运行 |
| `lib/semver.js` | DSH 兼容性所需的 SemVer 范围解析与匹配（无运行时依赖） |
| `lib/data.js` | 插件数据路径：清单校验、目录树摘要、复制与镜像恢复、浏览列表（不 import DSH 包） |
| `lib/git.js` | git 子进程封装（非交互、超时、远端探测） |
| `lib/merge.js` | 按文件语义的合并（patch 行、package.json、lockfile） |
| `lib/secrets.js` | 提交前凭据扫描 |
| `eslint.config.js` | ESLint 扁平配置；只声明代码真正用到的 Node / 浏览器全局 |
| `scripts/version-check.js` | `pnpm version:check <version>`：release 前校验 tag 与 `package.json` 版本一致 |
| `.github/workflows/` | `ci.yml`（main 的 PR/push：lint → tests）与 `release.yml`（`v*` tag 或手动重放：版本校验 → Release → npm） |
| `docs/DETAIL.md` | 行为说明（Plugin Manager 详情页使用） |
| `locale/` | bundle 元数据文案 |
| `pnpm-lock.yaml` | 锁定 pnpm 版本与 lint 的 devDependencies（没有运行时依赖）；不是被同步的 profile lockfile |
| `test/` | 全部测试；编写测试前必须读 `test/AGENTS.md` |

## 不变量

- `lib/engine.js` 不 import 任何 DSH 包，可在没有可用 profile 的机器上直接驱动。
- 配置文件只读写 `SYNCED_FILES` 白名单；插件数据只读写配置里 `dataPaths` 列出的路径，且路径必须是
  `$DSH_HOME` 内的相对路径。扩大任何一边的范围都等于改变产品语义，必须同批改测试与文档。
- 设置页只走本插件自己的同源路由，不依赖其他 Client 包。
- 不新增运行时依赖；devDependencies 只放 lint 工具（`eslint`、`@eslint/js`），测试仍不引入框架依赖（`node:test` 已够用）。
- 包管理器是 **pnpm**（版本见 `package.json` 的 `packageManager`）；脚本、文档与命令统一用 pnpm，
  不要用 npm/npx，也不要提交 npm 生成的 lockfile。
- 任何命令或测试不得写入用户真实的 `$HOME/.dsh` 或 profile；需要 profile 时使用临时 `DSH_HOME`。
- 不要执行会准备用户 profile 的 `dsh` 子命令。`dsh --version` 安全；`dsh web --help`、`dsh --dump-config`
  之类必须在显式 `DSH_HOME` 下运行。端测一律通过 `test/support/dsh.js` 启动。
- 不为了测试方便新增产品导出或放宽封装；确需改接口时先说明理由并同批记录到 `test/AGENTS.md`。

## 验证

- `pnpm lint`：ESLint（`eslint.config.js`，零 warning）；需要 Node ≥ 22.13（ESLint 10 的要求，运行时下限仍是 22.8）。
- `pnpm check`：`pnpm lint` + 单测 + 集成测（不需要 `dsh`）。
- `pnpm test:coverage`：覆盖率闸门（行 90 / 分支 80 / 函数 85）。
- `pnpm test:e2e`：真实 DSH 双设备端测（需要本机 `dsh`，显式运行，默认不跑）。
- `pnpm version:check <version>`：校验 `<version>`（tag，可带 `v`）与 `package.json` 的 `version` 完全一致。

## 发布

- 发布由 tag 触发：`.github/workflows/release.yml` 在 `v*` tag 上依次做版本一致性校验 → tag 在 `main` 上 → `pnpm check`
  → 创建 GitHub Release → `pnpm publish --no-git-checks`。正常流程不要手工 `pnpm publish`，否则会和自动发布重复。
- 已存在的 tag 可手动重放：`workflow_dispatch` 的 `tag` 输入（`gh workflow run release.yml -f tag=vX.Y.Z`）。
  用于 push 事件没发生（API / 网页建的 tag 不触发 `push`）或发布失败后的重试；重放会 checkout 那个 tag，
  门禁与自动发布完全一致。
- 包名是 `@zlink-cloudtech/dsh-settings-sync`；`publishConfig.access` 为 `public`，发布账号需要该 npm 组织的写权限。
- 版本只由 `pnpm version patch|minor|major` 提升（它同时提交并打 `vX.Y.Z` tag）；不要手改版本号后打 tag，CI 会拒绝。
- CI 用仓库 secret `NPM_TOKEN`（npm automation token，`@zlink-cloudtech` 写权限）发布；凭据只放 secret 或本机
  `~/.npmrc`，不写进仓库。预发布 tag（版本号带 `-`）发到 `next` dist-tag。
- 手工发布仍可用：只在干净的主分支上执行 `pnpm publish`（`prepublishOnly` 会先跑 `pnpm check`）；不用 `npm publish`。
- 发布前用 `pnpm pack --dry-run` 检查 `files` 白名单：`test/`、`scripts/`、`eslint.config.js`、`node_modules` 不得进入 tarball。
- `dsh.bundle.patch` 的 `name`、`client.js` 里 `__ModuleLoader__.load` 的 `id` 都必须等于包名（Loader 按包名找
  Host 行，Client 模块也按包名查找）；改包名时三处同批改。`test/unit/publish-manifest.test.js` 守着这些契约。
- 版本一旦发布不可覆盖；同一版本重复发布会失败，重试发布时重跑 workflow（Release 创建是幂等的）。

## 测试（强制）

编写、修改、审查任何测试用例，或改动 `test/**` 之前，**必须先读取并遵循 `test/AGENTS.md`**。
本文件不重复测试细则；命令、分层、fixture、稳定性与端测规则都以 `test/AGENTS.md` 为准。

## 文档同步

行为或对外结果变化时，同批更新 `README.md`、`docs/DETAIL.md`、`locale/*.json` 与相应测试；
只改代码不改文档视为未完成。
